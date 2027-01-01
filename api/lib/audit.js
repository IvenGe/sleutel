'use strict';
// The sandbox log: per user, a file with one line for every command that ran in their sandbox and for every time
// a sandbox was stopped, and one for every job a paired device did, so they can see afterwards what was done in their name. Here: what is
// written down, keeping the file from growing without end, reading it back, taking the commands out when the user
// turns encryption on, and the routes /sandbox/audit. Not here: passing the requests on to the runner (sandbox.js).
const fs = require('fs');
const path = require('path');

// What is written down for each kind of request, next to the time and the kind. A kind that is not here is not
// logged. fwd: what was sent to the runner; status, buf: what the runner answered; locked(): does this user keep
// their chats encrypted? Gives the fields of the line, or null when there is nothing to write down.
// The three errors of a run that the API writes itself (sandbox.js): a command given up, one without an answer in time,
// and one whose runner stopped answering after it took it. They hold nothing of the command, so a private chat's run keeps
// them, and so does a run while encryption is on; any other error text can quote the command.
const OWN_ERROR = /^(cancelled before it ended|no answer within \d+ seconds; it may have run in part|no answer from the sandbox; it may have run in part)$/;
// What an error of a hidden run says (a private chat's, or one while encryption is on): one of those texts, or only its status.
const hiddenError = (status, error) => (OWN_ERROR.test(String(error)) ? error : `failed (status ${status})`);
// The error texts of a line that say nothing of the run: the API's own, a status, the exit code of a failed setup.
const BARE_ERROR = /^(failed \(status \d+\)|setup failed with exit code -?\d+)$/;
// A line as the log keeps it while encryption is on, also one written before it was turned on: without the command and the
// hosts it was refused, and with an error that says nothing but that it failed. The lines of paired devices hold no error
// and no refused hosts (their reason is a code word): of them only the command goes, as it always did.
function bare({ cmd, blocked, ...e }) {
  if (typeof e.error === 'string' && !OWN_ERROR.test(e.error) && !BARE_ERROR.test(e.error)) e.error = 'failed';
  else if (e.error !== undefined && typeof e.error !== 'string') e.error = 'failed';
  return e;
}
const ENTRIES = {
  stop: fwd => ({ box: fwd.box, env: fwd.env, wipe: fwd.wipe || undefined }),
  // A private chat (fwd.private, sandbox.js) leaves nothing of itself here: its runs are written with chat 'private',
  // without the command, the hosts the network list refused it and the runner's error text, as its device jobs are
  // (paired below). When, where and how it ended stay: the box is a hash of account, environment and chat. While
  // encryption is on (locked), a run leaves out the same, but keeps its chat: an id, nothing of what was said.
  run(fwd, status, buf, locked) {
    let j = {}; try { j = JSON.parse(buf.toString('utf8')); } catch {}
    if (j.resend || j.ask || j.setup === 'running' || j.setup === 'ready') return null;  // the command did not run yet
    const own = !!fwd.private, hidden = own || locked();
    const e = { chat: own ? 'private' : fwd.session, env: j.env || (fwd.env && typeof fwd.env.id === 'string' ? fwd.env.id.slice(0, 40) : 'default'), box: j.box, cmd: hidden ? undefined : fwd.command.slice(0, 2000) };
    if (status !== 200) e.error = !hidden ? String(j.error || status).slice(0, 300) : hiddenError(status, j.error);
    else if (j.setup === 'failed') e.error = 'setup failed with exit code ' + j.code;
    else Object.assign(e, { exit: j.exit, ms: j.ms, timedOut: j.timedOut || undefined, blocked: hidden ? undefined : j.blocked, killed: (j.disk && j.disk.killed) || undefined });
    return e;
  },
  // Paired devices (paired.js): a line for each job when it ended, and for pairing, confirming, cancelling, renaming,
  // unpairing, a new key, two programs with one key, a restart during a job and Pause all. fwd: { dev, name, chat, private,
  // act, result } or { dev, name, event, more }. Typed text is never written, only its length; the command only while
  // encryption is off and the chat is not private; the id of a private chat never.
  paired(fwd, status, buf, locked) {
    const e = {};
    if (fwd.dev) e.dev = String(fwd.dev).slice(0, 40);
    if (fwd.name) e.name = String(fwd.name).slice(0, 60);
    if (fwd.event) {
      e.do = String(fwd.event).slice(0, 30);
      for (const [k, v] of Object.entries(fwd.more || {})) if (['osText', 'why', 'by', 'on', 'jobs'].includes(k) && v !== undefined && v !== '') e[k] = typeof v === 'string' ? v.slice(0, 60) : v;
      return e;
    }
    const act = fwd.act || {}, r = fwd.result || {}, out = r.output || {};
    e.chat = fwd.private ? 'private' : (typeof fwd.chat === 'string' ? fwd.chat.slice(0, 64) : undefined);
    e.do = typeof act.do === 'string' ? act.do.slice(0, 30) : undefined;
    if (act.do === 'run' && !fwd.private && !locked()) e.cmd = String(act.command || '').slice(0, 2000);
    if (act.do === 'batch' && Array.isArray(act.steps)) {
      e.acts = act.steps.slice(0, 50).map(s => String((s && s.do) || '').slice(0, 30));
      const typed = act.steps.reduce((n, s) => n + (s && s.do === 'type' && typeof s.text === 'string' ? [...s.text].length : 0), 0);
      if (typed) e.typed = typed;
    }
    e.status = typeof r.status === 'string' ? r.status : undefined;
    if (r.decision) e.decision = r.decision;
    if (r.reason) e.reason = r.reason;
    if (Number.isSafeInteger(out.exit)) e.exit = out.exit;
    if (Number.isSafeInteger(out.ms)) e.ms = out.ms;
    if (out.timedOut) e.timedOut = true;
    if (out.left) e.left = out.left;
    if (r.image && Number.isSafeInteger(r.image.w) && typeof r.image.data === 'string') { e.px = [r.image.w, r.image.h]; e.kb = Math.round(r.image.data.length * 3 / 4 / 1024); }
    // A batch's screenshots and closer looks: how many, the size of the last, and their bytes together.
    const pics = Array.isArray(r.steps) ? r.steps.filter(x => x && x.image && Number.isSafeInteger(x.image.w) && Number.isSafeInteger(x.image.h) && typeof x.image.data === 'string') : [];
    if (pics.length) { const last = pics[pics.length - 1].image; e.shots = pics.length; e.px = [last.w, last.h]; e.kb = Math.round(pics.reduce((n, x) => n + x.image.data.length * 3 / 4, 0) / 1024); }
    return e;
  },
};

// settingsOf(dir): what the user of a folder saved in the app. pid: the id of this process, for the names of temporary files.
module.exports = function createAudit({ settingsOf, now, log, pid = process.pid }) {
  const auditFile = dir => path.join(dir, 'sandbox-log.jsonl');
  // Writes the whole of file f in one step: to a temporary file named as files.js names them (<f>.<pid>.<ms>.tmp, which the
  // repair's sweep of leftovers knows: accounts.js LEFTOVER), readable by the server only, then renamed onto f. A write
  // that fails removes the temporary file and throws: f stays as it was, never half of it.
  function writeWhole(f, text) {
    const tmp = `${f}.${pid}.${now()}.tmp`;
    try { fs.writeFileSync(tmp, text, { mode: 0o600 }); fs.renameSync(tmp, f); }
    catch (e) { try { fs.unlinkSync(tmp); } catch { /* not there */ } throw e; }
  }
  // With encryption on, the server keeps nothing readable of a chat, so the log leaves out the commands themselves.
  // The settings are read every time it matters. An answer that is kept for a while would still write commands
  // down as text just after encryption was switched on, and reading them is little work next to running a command.
  const locked = dir => !!settingsOf(dir).lock;
  const linesOf = text => text.split('\n').filter(Boolean);
  // The entry in a line; nothing for a line that cannot be read (cut off when the server stopped, say).
  const entryOf = line => { try { const e = JSON.parse(line); return e && typeof e === 'object' ? e : null; } catch { return null; } };
  // Adds one line to the log of the user in dir. A log that cannot be written never stops the request itself.
  function record(dir, what, fwd, status, buf) {
    try {
      if (!Object.hasOwn(ENTRIES, what)) return;
      const e = { t: now(), what }, more = ENTRIES[what](fwd, status, buf, () => locked(dir));
      if (!more) return;
      Object.assign(e, more);
      const f = auditFile(dir);
      // Above 1 MB the older half goes, in one step (writeWhole). A trim that fails is logged, and the new line is added to
      // the whole log as it was.
      let size = 0; try { size = fs.statSync(f).size; } catch { /* no log yet */ }
      if (size > 1024 * 1024) {
        try { const l = fs.readFileSync(f, 'utf8').split('\n'); writeWhole(f, l.slice(Math.floor(l.length / 2)).join('\n')); }
        catch (err) { log('sandbox log', 'could not be made shorter: ' + err.message); }
      }
      fs.appendFileSync(f, JSON.stringify(e) + '\n', { mode: 0o600 });
    } catch (err) { log('sandbox log', err.message); }
  }
  // The last 300 lines, the newest first.
  function read(dir) {
    try { return linesOf(fs.readFileSync(auditFile(dir), 'utf8')).slice(-300).map(entryOf).filter(Boolean).reverse(); } catch { return []; }
  }
  // Takes out of what the log holds the commands, the hosts they were refused and the error texts that are not the
  // API's own (they become 'failed'); everything else stays. For when encryption is on: what was written down before
  // must not stay readable on the server. A line that cannot be read goes as a whole, because it may hold part of a
  // command. A log that holds none of these is left as it is, and so is one in which nothing changes.
  function forgetCommands(dir) {
    try {
      const f = auditFile(dir); let text; try { text = fs.readFileSync(f, 'utf8'); } catch { return; }      // no log, nothing to take out
      if (!/"(cmd|blocked|error)"/.test(text)) return;
      const kept = linesOf(text).map(entryOf).filter(Boolean).map(e => JSON.stringify(bare(e)) + '\n').join('');
      if (kept === text) return;
      writeWhole(f, kept);      // in one step: never half a log
    } catch (err) { log('sandbox log', err.message); }
  }
  // Told of every save of the settings (see storage.js). Settings with a lock in them mean that encryption is on.
  function settingsSaved(a, data) { if (data && data.lock) forgetCommands(a.dir); }

  const routes = [
    ['GET', '/sandbox/audit', ({ account: a, reply }) => {
      const text = !locked(a.dir);
      // With encryption on no command, refused host or error text of the runner is shown, whatever the file holds: also
      // a log from before the server took them out by itself is put right here.
      if (!text) forgetCommands(a.dir);
      return reply(200, { entries: text ? read(a.dir) : read(a.dir).map(bare), text });
    }],
    ['DELETE', '/sandbox/audit', ({ account: a, reply }) => { try { fs.unlinkSync(auditFile(a.dir)); } catch {} return reply(200, { ok: true }); }],
  ];
  return { record, read, settingsSaved, routes };
};
