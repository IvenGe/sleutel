'use strict';
// What can be asked of the runner, as a table: one entry per route. An entry checks what the request says, as far
// as the part behind it does not do that itself, and hands it to that part. Something new to ask for is a new entry.
//   /status  what this server offers, and the sandboxes and workspaces of a user
//   /stop    removes sandboxes of a user: one (box), those of one environment (env), those of one chat (session; with
//            env, that chat's one in that environment), or all
//   /file    one file that a command left in /workspace/out
//   /log     what the setup and start scripts of a sandbox wrote
//   /run     runs a command in the sandbox of a chat, one command at a time per sandbox
// Who may ask, and how the answer travels, is not decided here (see http.js).
const { BOX, boxName, commandSec } = require('./sandbox');

const SESSION = /^[A-Za-z0-9_-]{4,64}$/, ENV_ID = /^[A-Za-z0-9_-]{1,40}$/;
// A command waits for the one before it in the same sandbox, but only as long as it can still run in full after that
// within the time the API gives a request (110 seconds): at most 20 seconds, less for a long command. Then it is not
// run, and the answer says so the way it does while the scripts of an environment run: the page asks again a moment
// later. gen 'none' because nothing of this request reached the sandbox: a page that took the files it sent along as
// being there now sends them again, as run.js asks for them when the gen it is given is not the one of the sandbox.
const turnWait = b => Math.max(0, Math.min(20000, 90000 - commandSec(b) * 1000));
const notYet = spec => ({ env: spec.id, setup: 'running', step: 'queue', gen: 'none', log: 'Another command is still running in this sandbox. This one runs when it is done.' });
// Large bodies (over LARGE, as http.js counts them) are read one at a time into one buffer that they share (http.js), so
// the next one is only read once the route gives its turn back (bodyDone): from then on nothing may read the files of the
// one before. A command with files whose sandbox has work would keep that turn for as long as it waits in its sandbox's
// line, and the commands with files of every other sandbox would wait behind it. So such a command's files are copied
// out of the shared buffer into their own (at most the 20 MB a command may carry), and the turn is given back before it
// waits. The copies that wait take at most COPY_MOST bytes at once on the whole runner (what the files keep in memory
// while they wait: their bytes, and the texts of short ones). A command for which there is no room lets its files go and
// gives the turn back too, waits without them until its sandbox is free (at most as long as it could wait for its turn),
// and is then told notYet: the page asks again, files included, as it does for the step 'queue', once they can be taken,
// not again and again meanwhile. A command whose body was small never took the turn: it waits with its files as before,
// and takes no room.
const LARGE = 1048576, COPY_MOST = 40 * 1048576;
const bytesOf = f => (!f ? 0 : Buffer.isBuffer(f.b64) ? f.b64.length : typeof f.b64 === 'string' ? f.b64.length : 0);
// At the least how long the body of a command was: its command and the base64 of its files (a Buffer is a long base64
// text decoded in the body, body.js: four letters for three bytes). Over LARGE, it came in the shared buffer.
const sentAtLeast = b => b.command.length + b.files.reduce((n, f) => n + (f && Buffer.isBuffer(f.b64) ? Math.ceil(f.b64.length * 4 / 3) : bytesOf(f)), 0);
const ownFiles = files => files.map(f => (f && Buffer.isBuffer(f.b64) ? { ...f, b64: Buffer.from(f.b64) } : f));
const nothing = async () => {};

// status, stop, readFile, bootLog: the parts behind the routes (status.js, boxes.js, files.js, setup.js).
// normSpec(env, legacyInternet): checks the environment of a command (spec.js). run(b, spec, ctl): runs it
// (run.js). queued(name, fn, how): one at a time per sandbox (queue.js), and busy.has(name): whether a sandbox has work
// (queue.js; without it, a sandbox is taken to have none). clock(): the time now. copyMost: the bytes of copies of files
// that may wait at once (COPY_MOST; a test gives fewer).
// Returns a Map of path -> route(b, answer). b: the body of the request, which names a valid owner.
// answer: { json(code, obj), download(size), onLeave(fn), bodyDone() }, see http.js.
module.exports = function createRoutes({ status, stop, readFile, bootLog, normSpec, run, queued, busy = { has: () => false }, clock, copyMost = COPY_MOST }) {
  let copied = 0;                                  // the bytes of the copies of files that wait in a line
  return new Map([
    ['/status', async (b, answer) => answer.json(200, await status(b))],
    ['/stop', async (b, answer) => {
      if (b.box != null && !BOX.test(b.box)) return answer.json(400, { error: 'box' });
      if (b.env != null && !ENV_ID.test(b.env)) return answer.json(400, { error: 'env' });
      // A chat that is named must be one: a stop meant for one chat must never become a stop of everything.
      if (b.session != null && (typeof b.session !== 'string' || !SESSION.test(b.session))) return answer.json(400, { error: 'session' });
      return answer.json(200, await stop(b));
    }],
    ['/file', async (b, answer) => {
      // An older page names the chat instead of the sandbox; that means the chat's sandbox of the default environment.
      if (b.box == null && SESSION.test(b.session || '')) b.box = boxName(b.owner, { id: 'default', scope: 'chat' }, b.session);
      return readFile(b, answer.download);
    }],
    ['/log', async (b, answer) => answer.json(200, await bootLog(b))],
    ['/run', async (b, answer) => {
      if (!SESSION.test(b.session || '')) return answer.json(400, { error: 'session' });
      if (typeof b.command !== 'string' || !b.command.trim() || b.command.length > 100000) return answer.json(400, { error: 'command' });
      const spec = await normSpec(b.env, !!b.internet);
      // The one who asked can leave while the command waits for its turn or runs: ctl tells run.js, which then
      // does not start the command, or stops it. run.js also says through it when the files that came along are in
      // the sandbox, so that the next request with files can be read.
      const ctl = { gone: false, stop: null, filesIn: answer.bodyDone, came: clock() };
      answer.onLeave(() => { ctl.gone = true; if (ctl.stop) ctl.stop(); });
      const name = boxName(b.owner, spec, b.session);
      const shared = Array.isArray(b.files) && b.files.length > 0 && busy.has(name) && sentAtLeast(b) > LARGE;
      let held = 0;
      if (shared) {
        const need = b.files.reduce((n, f) => n + bytesOf(f), 0);
        if (copied > 0 && copied + need > copyMost) {      // no room: its files go, and it waits for its sandbox without them
          b.files = null; answer.bodyDone();
          await queued(name, nothing, { waitMs: turnWait(b), late: () => null });
          return answer.json(200, notYet(spec));
        }
        held = need; copied += held; b.files = ownFiles(b.files); answer.bodyDone();
      }
      // A command that gave up waiting never runs, but its place in the line, and with it what it would have run, stays
      // until the command before it ends (queue.js): it lets its files go, so that the copies of a page that asks again
      // and again do not pile up behind a long command.
      const late = () => { b.files = null; return notYet(spec); };
      try { return answer.json(200, await queued(name, () => run(b, spec, ctl), { waitMs: turnWait(b), late })); }
      finally { copied -= held; }
    }],
  ]);
};
