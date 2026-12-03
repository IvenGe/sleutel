'use strict';
// The sandbox log: per user, a file with one line for every command that ran in their sandbox and for every time
// a sandbox was stopped, so they can see afterwards what was done on the server in their name. Here: what is
// written down, keeping the file from growing without end, reading it back, and the routes /sandbox/audit.
// Not here: passing the requests on to the runner (sandbox.js).
const fs = require('fs');
const path = require('path');

// What is written down for each kind of request, next to the time and the kind. A kind that is not here is not
// logged. fwd: what was sent to the runner; status, buf: what the runner answered; locked(): does this user keep
// their chats encrypted? Gives the fields of the line, or null when there is nothing to write down.
const ENTRIES = {
  stop: fwd => ({ box: fwd.box, env: fwd.env, wipe: fwd.wipe || undefined }),
  run(fwd, status, buf, locked) {
    let j = {}; try { j = JSON.parse(buf.toString('utf8')); } catch {}
    if (j.resend || j.setup === 'running' || j.setup === 'ready') return null;          // the command did not run yet
    const e = { chat: fwd.session, env: j.env || (fwd.env && typeof fwd.env.id === 'string' ? fwd.env.id.slice(0, 40) : 'default'), box: j.box, cmd: locked() ? undefined : fwd.command.slice(0, 2000) };
    if (status !== 200) e.error = String(j.error || status).slice(0, 300);
    else if (j.setup === 'failed') e.error = 'setup failed with exit code ' + j.code;
    else Object.assign(e, { exit: j.exit, ms: j.ms, timedOut: j.timedOut || undefined, blocked: j.blocked, killed: (j.disk && j.disk.killed) || undefined });
    return e;
  },
};

// settingsOf(dir): what the user of a folder saved in the app.
module.exports = function createAudit({ settingsOf, now, log }) {
  const auditFile = dir => path.join(dir, 'sandbox-log.jsonl');
  // With encryption on, the server keeps nothing readable of a chat, so the log leaves out the commands themselves.
  const lockSeen = new Map();   // per folder: the answer of the last half minute, so not every command reads the settings
  function locked(dir) {
    const c = lockSeen.get(dir); if (c && now() - c.at < 30000) return c.lock;
    const lock = !!settingsOf(dir).lock;
    lockSeen.set(dir, { at: now(), lock }); return lock;
  }
  // Adds one line to the log of the user in dir. A log that cannot be written never stops the request itself.
  function record(dir, what, fwd, status, buf) {
    try {
      if (!Object.hasOwn(ENTRIES, what)) return;
      const e = { t: now(), what }, more = ENTRIES[what](fwd, status, buf, () => locked(dir));
      if (!more) return;
      Object.assign(e, more);
      const f = auditFile(dir);
      // above 1 MB the older half goes
      try { if (fs.statSync(f).size > 1024 * 1024) { const l = fs.readFileSync(f, 'utf8').split('\n'); fs.writeFileSync(f, l.slice(Math.floor(l.length / 2)).join('\n'), { mode: 0o600 }); } } catch {}
      fs.appendFileSync(f, JSON.stringify(e) + '\n', { mode: 0o600 });
    } catch (err) { log('sandbox log', err.message); }
  }
  // The last 300 lines, the newest first.
  function read(dir) {
    try { return fs.readFileSync(auditFile(dir), 'utf8').split('\n').filter(Boolean).slice(-300).map(l => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean).reverse(); } catch { return []; }
  }

  const routes = [
    ['GET', '/sandbox/audit', ({ account: a, reply }) => reply(200, { entries: read(a.dir), text: !locked(a.dir) })],
    ['DELETE', '/sandbox/audit', ({ account: a, reply }) => { try { fs.unlinkSync(auditFile(a.dir)); } catch {} return reply(200, { ok: true }); }],
  ];
  return { record, read, routes };
};
