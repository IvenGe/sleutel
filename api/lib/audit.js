'use strict';
// The sandbox log: per user, a file with one line for every command that ran in their sandbox and for every time
// a sandbox was stopped, so they can see afterwards what was done on the server in their name. Here: what is
// written down, keeping the file from growing without end, reading it back, taking the commands out when the user
// turns encryption on, and the routes /sandbox/audit. Not here: passing the requests on to the runner (sandbox.js).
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
      // above 1 MB the older half goes
      try { if (fs.statSync(f).size > 1024 * 1024) { const l = fs.readFileSync(f, 'utf8').split('\n'); fs.writeFileSync(f, l.slice(Math.floor(l.length / 2)).join('\n'), { mode: 0o600 }); } } catch {}
      fs.appendFileSync(f, JSON.stringify(e) + '\n', { mode: 0o600 });
    } catch (err) { log('sandbox log', err.message); }
  }
  // The last 300 lines, the newest first.
  function read(dir) {
    try { return linesOf(fs.readFileSync(auditFile(dir), 'utf8')).slice(-300).map(entryOf).filter(Boolean).reverse(); } catch { return []; }
  }
  // Takes the commands out of what the log holds; everything else stays. For when encryption is on: what was written
  // down before must not stay readable on the server. A line that cannot be read goes as a whole, because it may
  // hold part of a command. A log without commands is left as it is.
  function forgetCommands(dir) {
    try {
      const f = auditFile(dir); let text; try { text = fs.readFileSync(f, 'utf8'); } catch { return; }      // no log, nothing to take out
      if (!text.includes('"cmd"')) return;
      const kept = linesOf(text).map(entryOf).filter(Boolean).map(({ cmd, ...e }) => JSON.stringify(e) + '\n');
      fs.writeFileSync(f + '.tmp', kept.join(''), { mode: 0o600 }); fs.renameSync(f + '.tmp', f);      // in one step: never half a log
    } catch (err) { log('sandbox log', err.message); }
  }
  // Told of every save of the settings (see storage.js). Settings with a lock in them mean that encryption is on.
  function settingsSaved(a, data) { if (data && data.lock) forgetCommands(a.dir); }

  const routes = [
    ['GET', '/sandbox/audit', ({ account: a, reply }) => {
      const text = !locked(a.dir);
      // With encryption on no command is shown, whatever the file holds: also a log from before the server took
      // the commands out by itself is put right here.
      if (!text) forgetCommands(a.dir);
      return reply(200, { entries: text ? read(a.dir) : read(a.dir).map(({ cmd, ...e }) => e), text });
    }],
    ['DELETE', '/sandbox/audit', ({ account: a, reply }) => { try { fs.unlinkSync(auditFile(a.dir)); } catch {} return reply(200, { ok: true }); }],
  ];
  return { record, read, settingsSaved, routes };
};
