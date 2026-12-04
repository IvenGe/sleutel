'use strict';
// What can be asked of the runner, as a table: one entry per route. An entry checks what the request says, as far
// as the part behind it does not do that itself, and hands it to that part. Something new to ask for is a new entry.
//   /status  what this server offers, and the sandboxes and workspaces of a user
//   /stop    removes sandboxes of a user: one (box), those of one environment (env), or all
//   /file    one file that a command left in /workspace/out
//   /log     what the setup and start scripts of a sandbox wrote
//   /run     runs a command in the sandbox of a chat, one command at a time per sandbox
// Who may ask, and how the answer travels, is not decided here (see http.js).
const { BOX, boxName } = require('./sandbox');

const SESSION = /^[A-Za-z0-9_-]{4,64}$/, ENV_ID = /^[A-Za-z0-9_-]{1,40}$/;

// status, stop, readFile, bootLog: the parts behind the routes (status.js, boxes.js, files.js, setup.js).
// normSpec(env, legacyInternet): checks the environment of a command (spec.js). run(b, spec, ctl): runs it
// (run.js). queued(name, fn): one at a time per sandbox (queue.js).
// Returns a Map of path -> route(b, answer). b: the body of the request, which names a valid owner.
// answer: { json(code, obj), download(size), onLeave(fn), bodyDone() }, see http.js.
module.exports = function createRoutes({ status, stop, readFile, bootLog, normSpec, run, queued }) {
  return new Map([
    ['/status', async (b, answer) => answer.json(200, await status(b))],
    ['/stop', async (b, answer) => {
      if (b.box != null && !BOX.test(b.box)) return answer.json(400, { error: 'box' });
      if (b.env != null && !ENV_ID.test(b.env)) return answer.json(400, { error: 'env' });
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
      const ctl = { gone: false, stop: null, filesIn: answer.bodyDone };
      answer.onLeave(() => { ctl.gone = true; if (ctl.stop) ctl.stop(); });
      return answer.json(200, await queued(boxName(b.owner, spec, b.session), () => run(b, spec, ctl)));
    }],
  ]);
};
