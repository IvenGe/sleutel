'use strict';
// The sandbox log (lib/audit.js), in a temporary folder: what is written down for a command and for a stop,
// what is left out, the size limit, reading it back, what goes when encryption is switched on, and the two routes.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs'), os = require('os'), path = require('path');
const createAudit = require('../../lib/audit');
const { fakeClock, call } = require('./fakes');

// A user folder in a temporary place (removed when the test ends), a clock, settings the test can change, and
// what was written to the server's own error log.
function setup(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sleutel-audit-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const clock = fakeClock(1700000000000), settings = {}, logged = [], reads = [];
  const audit = createAudit({ settingsOf: d => { reads.push(d); return settings; }, now: clock.now, log: (...a) => logged.push(a) });
  const file = path.join(dir, 'sandbox-log.jsonl');
  return { dir, clock, settings, logged, reads, audit, file, lines: () => fs.readFileSync(file, 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l)) };
}
const answer = o => Buffer.from(JSON.stringify(o));
const run = (more = {}) => ({ owner: 'o', session: 'chat-1', command: 'ls -la', timeout: 60, ...more });

test('a command that ran is written down with what the runner said about it', t => {
  const { dir, audit, lines, logged } = setup(t);
  audit.record(dir, 'run', run({ env: { id: 'python' } }), 200, answer({ env: 'python', box: 'box-1', exit: 0, ms: 42, blocked: ['example.com'], disk: { killed: true } }));
  assert.deepEqual(lines(), [{ t: 1700000000000, what: 'run', chat: 'chat-1', env: 'python', box: 'box-1', cmd: 'ls -la', exit: 0, ms: 42, blocked: ['example.com'], killed: true }]);
  assert.deepEqual(logged, []);
});

test('the environment is the one the runner names, else the one that was asked for, else "default"', t => {
  const { dir, audit, lines } = setup(t);
  audit.record(dir, 'run', run({ env: { id: 'asked' } }), 200, answer({ env: 'named', exit: 0 }));
  audit.record(dir, 'run', run({ env: { id: 'x'.repeat(50) } }), 200, answer({ exit: 0 }));
  audit.record(dir, 'run', run({ env: { id: 5 } }), 200, answer({ exit: 0 }));
  audit.record(dir, 'run', run(), 200, answer({ exit: 0 }));
  assert.deepEqual(lines().map(l => l.env), ['named', 'x'.repeat(40), 'default', 'default']);
});

test('a long command is cut to 2000 characters', t => {
  const { dir, audit, lines } = setup(t);
  audit.record(dir, 'run', run({ command: 'x'.repeat(5000) }), 200, answer({ exit: 0 }));
  assert.equal(lines()[0].cmd.length, 2000);
});

test('a command that timed out, failed at the runner, or whose setup failed', t => {
  const { dir, audit, lines } = setup(t);
  audit.record(dir, 'run', run(), 200, answer({ exit: 124, ms: 60000, timedOut: true }));
  audit.record(dir, 'run', run(), 400, answer({ error: 'No such environment.' }));
  audit.record(dir, 'run', run(), 500, Buffer.from('<html>not json</html>'));
  audit.record(dir, 'run', run(), 200, answer({ setup: 'failed', code: 3 }));
  audit.record(dir, 'run', run(), 499, answer({ error: 'cancelled before it ended' }));
  const l = lines();
  assert.deepEqual([l[0].exit, l[0].timedOut, l[0].error], [124, true, undefined]);
  assert.deepEqual([l[1].error, l[1].exit], ['No such environment.', undefined]);
  assert.equal(l[2].error, '500');
  assert.equal(l[3].error, 'setup failed with exit code 3');
  assert.equal(l[4].error, 'cancelled before it ended');
  audit.record(dir, 'run', run(), 400, answer({ error: 'e'.repeat(1000) }));
  assert.equal(lines()[5].error.length, 300);
});

test('a command that did not run yet is not written down', t => {
  const { dir, audit, file } = setup(t);
  audit.record(dir, 'run', run(), 200, answer({ resend: true }));
  audit.record(dir, 'run', run(), 200, answer({ setup: 'running' }));
  audit.record(dir, 'run', run(), 200, answer({ setup: 'ready' }));
  // A kept command the sandbox did not run, as the scripts of its environment would have to start first (the page
  // then asks about it, runner/lib/run.js): it is written down once it ran, not as an exit code of nothing.
  audit.record(dir, 'run', run(), 200, answer({ ask: 'scripts', box: 'box-1' }));
  assert.equal(fs.existsSync(file), false);
});

test('stopping a sandbox is written down too', t => {
  const { dir, audit, lines } = setup(t);
  audit.record(dir, 'stop', { owner: 'o', box: 'box-1', env: 'python', wipe: true }, 200, answer({ ok: true }));
  audit.record(dir, 'stop', { owner: 'o', box: undefined, env: undefined, wipe: false }, 200, answer({ ok: true }));
  assert.deepEqual(lines(), [{ t: 1700000000000, what: 'stop', box: 'box-1', env: 'python', wipe: true }, { t: 1700000000000, what: 'stop' }]);
});

test('a kind of request that the log has no entry for is not written down', t => {
  const { dir, audit, file, logged } = setup(t);
  audit.record(dir, 'status', { owner: 'o' }, 200, answer({}));
  audit.record(dir, 'constructor', { owner: 'o' }, 200, answer({}));
  assert.equal(fs.existsSync(file), false); assert.deepEqual(logged, []);
});

test('with encryption on, the command itself is left out', t => {
  const { dir, audit, lines, settings } = setup(t);
  settings.lock = { salt: 'x' };
  audit.record(dir, 'run', run(), 200, answer({ exit: 0 }));
  assert.deepEqual(lines(), [{ t: 1700000000000, what: 'run', chat: 'chat-1', env: 'default', exit: 0 }]);
});

test('whether encryption is on is looked up for every command, so the first command after it is switched on is left out already', t => {
  const { dir, audit, lines, settings, reads } = setup(t);
  audit.record(dir, 'run', run(), 200, answer({ exit: 0 }));
  settings.lock = { salt: 'x' };                                   // the user turns encryption on,
  audit.record(dir, 'run', run(), 200, answer({ exit: 0 }));        // and runs a command in the same second
  assert.equal(reads.length, 2); assert.equal(lines()[0].cmd, 'ls -la'); assert.equal('cmd' in lines()[1], false);
  delete settings.lock;                                             // and off again: commands are kept again
  audit.record(dir, 'run', run(), 200, answer({ exit: 0 }));
  assert.equal(lines()[2].cmd, 'ls -la');
  audit.record(dir + '-other', 'stop', {}, 200, answer({}));       // a stop never needs it
  assert.equal(reads.length, 3);
});

test('nothing is kept per user between two commands', t => {
  // The answer used to be kept for half a minute per folder, in a list that only grew. Now the settings are the only memory.
  const { dir, audit, lines, settings, clock } = setup(t);
  for (let n = 0; n < 3; n++) { settings.lock = n % 2 ? { salt: 'x' } : undefined; audit.record(dir, 'run', run(), 200, answer({ exit: 0 })); clock.tick(1); }
  assert.deepEqual(lines().map(l => l.cmd), ['ls -la', undefined, 'ls -la']);
});

// Since IMPROVE2 the error text of the runner goes too (it can quote the command): it becomes 'failed' (below).
test('when the settings are saved with encryption on, the commands that are in the log go and everything else stays', t => {
  const { dir, audit, lines, file, logged } = setup(t);
  audit.record(dir, 'run', run({ command: 'cat secret.txt' }), 200, answer({ box: 'box-1', exit: 0, ms: 7 }));
  audit.record(dir, 'stop', { box: 'box-1' }, 200, answer({}));
  audit.record(dir, 'run', run({ command: 'rm secret.txt' }), 400, answer({ error: 'No such environment.' }));
  fs.appendFileSync(file, '{"t":1,"what":"run","cmd":"echo half a li\n');      // a line that was cut off: it cannot be read, and it holds part of a command
  audit.settingsSaved({ dir }, { theme: 'dark' });                  // settings without a lock change nothing
  assert.match(fs.readFileSync(file, 'utf8'), /cat secret\.txt/);
  audit.settingsSaved({ dir }, { lock: { salt: 'x' }, sealed: 'v1:all the rest' });
  const text = fs.readFileSync(file, 'utf8');
  assert.ok(!/secret|echo half/.test(text), text);
  assert.deepEqual(lines(), [{ t: 1700000000000, what: 'run', chat: 'chat-1', env: 'default', box: 'box-1', exit: 0, ms: 7 }, { t: 1700000000000, what: 'stop', box: 'box-1' },
    { t: 1700000000000, what: 'run', chat: 'chat-1', env: 'default', error: 'failed' }]);
  assert.equal(fs.statSync(file).mode & 0o777, 0o600); assert.deepEqual(fs.readdirSync(dir), ['sandbox-log.jsonl']); assert.deepEqual(logged, []);
  audit.record(dir, 'stop', { box: 'box-2' }, 200, answer({}));     // and the log goes on after it
  assert.equal(lines().length, 4);
});

test('settings that are saved again with encryption on leave a log without commands as it is', t => {
  const { dir, audit, file } = setup(t);
  audit.record(dir, 'stop', { box: 'box-1' }, 200, answer({}));
  const before = fs.statSync(file);
  audit.settingsSaved({ dir }, { lock: { salt: 'x' } });
  assert.equal(fs.statSync(file).ino, before.ino);                  // the very same file: not written again
  assert.doesNotThrow(() => audit.settingsSaved({ dir: path.join(dir, 'nobody') }, { lock: { salt: 'x' } }));      // no log at all
  for (const data of [null, undefined, 'text', 7, []]) assert.doesNotThrow(() => audit.settingsSaved({ dir }, data));      // settings of any kind
});

// Changed on purpose (IMPROVE4 note 6): the new file is written under the temporary name files.js gives its files
// (<file>.<pid>.<ms>.tmp), no longer sandbox-log.jsonl.tmp, so that is where the obstacle goes.
test('a log whose commands cannot be taken out is reported, and does not stop the save of the settings', t => {
  const { dir, audit, file, logged, clock } = setup(t);
  audit.record(dir, 'run', run(), 200, answer({ exit: 0 }));
  fs.mkdirSync(`${file}.${process.pid}.${clock.now()}.tmp`);       // something in the way of the new file
  assert.doesNotThrow(() => audit.settingsSaved({ dir }, { lock: { salt: 'x' } }));
  assert.equal(logged.length, 1); assert.equal(logged[0][0], 'sandbox log');
});

test('above 1 MB the older half of the log is dropped before the new line is added', t => {
  const { dir, audit, file } = setup(t);
  const line = n => JSON.stringify({ t: n, what: 'run', cmd: 'x'.repeat(1000) }) + '\n';
  let text = ''; for (let n = 0; n < 1100; n++) text += line(n);
  fs.writeFileSync(file, text);
  assert.ok(fs.statSync(file).size > 1024 * 1024);
  audit.record(dir, 'stop', { box: 'b' }, 200, answer({}));
  const kept = fs.readFileSync(file, 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l));
  assert.equal(kept.length, 551);                                   // 1100 lines and the empty end: the last 550, and the new one
  assert.equal(kept[0].t, 550); assert.equal(kept[549].t, 1099); assert.deepEqual(kept[550], { t: 1700000000000, what: 'stop', box: 'b' });
  audit.record(dir, 'stop', { box: 'c' }, 200, answer({}));         // now under the limit: nothing is dropped
  assert.equal(fs.readFileSync(file, 'utf8').split('\n').filter(Boolean).length, 552);
});

test('the log file can only be read by the server itself', t => {
  const { dir, audit, file } = setup(t);
  audit.record(dir, 'stop', {}, 200, answer({}));
  assert.equal(fs.statSync(file).mode & 0o777, 0o600);
});

test('a log that cannot be written is reported and does not stop anything', t => {
  const { dir, audit, logged } = setup(t);
  assert.doesNotThrow(() => audit.record(path.join(dir, 'no-such-folder'), 'stop', {}, 200, answer({})));
  assert.equal(logged.length, 1); assert.equal(logged[0][0], 'sandbox log'); assert.match(logged[0][1], /ENOENT/);
  assert.doesNotThrow(() => audit.record(dir, 'run', run(), 200, Buffer.from('null')));            // the runner answered "null"
  assert.equal(logged.length, 2); assert.equal(logged[1][0], 'sandbox log');
});

test('reading gives the newest first, at most 300, and skips lines that are not JSON', t => {
  const { dir, audit, file, clock } = setup(t);
  assert.deepEqual(audit.read(dir), []);                             // no log yet
  for (let n = 0; n < 5; n++) { audit.record(dir, 'stop', { box: 'b' + n }, 200, answer({})); clock.tick(1000); }
  fs.appendFileSync(file, 'half a li\n\n');
  assert.deepEqual(audit.read(dir).map(e => e.box), ['b4', 'b3', 'b2', 'b1', 'b0']);
  for (let n = 5; n < 400; n++) audit.record(dir, 'stop', { box: 'b' + n }, 200, answer({}));
  const got = audit.read(dir);
  assert.equal(got.length, 300); assert.equal(got[0].box, 'b399'); assert.equal(got[299].box, 'b100');
});

test('GET /sandbox/audit gives the entries and whether commands are written in full', async t => {
  const { dir, audit, settings, clock } = setup(t);
  audit.record(dir, 'stop', { box: 'b' }, 200, answer({}));
  let r = await call(audit, 'GET', '/sandbox/audit', { account: { dir } });
  assert.equal(r.status, 200); assert.deepEqual(r.body, { entries: [{ t: 1700000000000, what: 'stop', box: 'b' }], text: true });
  settings.lock = null;                                              // encryption that was turned off again
  assert.equal((await call(audit, 'GET', '/sandbox/audit', { account: { dir } })).body.text, true);
  settings.lock = { salt: 'x' };
  r = await call(audit, 'GET', '/sandbox/audit', { account: { dir } });
  assert.equal(r.body.text, false); assert.equal(r.body.entries.length, 1);
});

test('GET /sandbox/audit with encryption on shows no command, also from a log of before the server took them out, and puts that log right', async t => {
  const { dir, audit, settings, file, clock } = setup(t);
  audit.record(dir, 'run', run({ command: 'cat secret.txt' }), 200, answer({ exit: 0 })); clock.tick(1000);
  audit.record(dir, 'run', run({ command: 'rm secret.txt' }), 200, answer({ exit: 1 }));
  settings.lock = { salt: 'x' };                                     // switched on while an older server ran: nobody took the commands out
  const r = await call(audit, 'GET', '/sandbox/audit', { account: { dir } });
  assert.deepEqual(r.body, { entries: [{ t: 1700000001000, what: 'run', chat: 'chat-1', env: 'default', exit: 1 }, { t: 1700000000000, what: 'run', chat: 'chat-1', env: 'default', exit: 0 }], text: false });
  assert.ok(!fs.readFileSync(file, 'utf8').includes('secret'));
  fs.mkdirSync(file + '.tmp'); fs.appendFileSync(file, JSON.stringify({ t: 5, what: 'run', cmd: 'echo still here' }) + '\n');      // even when the file cannot be put right,
  assert.deepEqual((await call(audit, 'GET', '/sandbox/audit', { account: { dir } })).body.entries[0], { t: 5, what: 'run' });        // the answer holds no command
});

test('DELETE /sandbox/audit throws the log away, and is fine when there is none', async t => {
  const { dir, audit, file } = setup(t);
  audit.record(dir, 'stop', {}, 200, answer({}));
  let r = await call(audit, 'DELETE', '/sandbox/audit', { account: { dir } });
  assert.equal(r.status, 200); assert.deepEqual(r.body, { ok: true }); assert.equal(fs.existsSync(file), false); assert.equal(r.bodyReads, 0);
  r = await call(audit, 'DELETE', '/sandbox/audit', { account: { dir } });
  assert.deepEqual(r.body, { ok: true });
});

test('settings the disk cannot read for one moment (accounts.settingsOf throws): no command is written down readable, and the log is not shown with its commands', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sleutel-audit-')), logged = [];
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const audit = createAudit({ settingsOf: () => { throw Object.assign(new Error('EIO: i/o error, read'), { code: 'EIO' }); }, now: () => 1700000000000, log: (...a) => logged.push(a) });
  audit.record(dir, 'run', run({ command: 'cat ~/secret-notes.txt' }), 200, answer({ exit: 0 }));
  assert.equal(fs.existsSync(path.join(dir, 'sandbox-log.jsonl')), false, 'no line with the command readable: encryption may be on');
  assert.match(logged.map(l => l.join(' ')).join('\n'), /sandbox log.*EIO/);
  fs.writeFileSync(path.join(dir, 'sandbox-log.jsonl'), JSON.stringify({ t: 1, what: 'run', cmd: 'ls' }) + '\n');
  await assert.rejects(call(audit, 'GET', '/sandbox/audit', { account: { dir } }), /EIO/, 'the route fails (500) rather than show the commands');
});

// A private chat leaves nothing of itself in the log (README): its runs name neither the chat nor the command, nor the
// hosts the network list refused it or what the runner said went wrong, which can quote the command. When, where and
// how it ended stay: the box is a hash of account, environment and chat, and the rest says nothing of what ran. The
// two texts of the API's own (a command given up, one without an answer in time) hold nothing of it either and stay.
test('a run of a private chat is written without its chat, its command, the hosts it was refused and the error text of the runner, also with encryption off', t => {
  for (const lock of [undefined, { salt: 'x' }]) {
    const { dir, audit, settings, lines, file } = setup(t);
    if (lock) settings.lock = lock;
    const mine = run({ command: 'cat ~/diary.txt', private: true, env: { id: 'python' } });
    audit.record(dir, 'run', mine, 200, answer({ env: 'python', box: 'box-1', exit: 0, ms: 42, blocked: ['diary.example.com'], disk: { killed: true } }));
    audit.record(dir, 'run', mine, 200, answer({ box: 'box-1', exit: 124, ms: 60000, timedOut: true }));
    audit.record(dir, 'run', mine, 400, answer({ error: 'No such file: cat ~/diary.txt' }));
    audit.record(dir, 'run', mine, 500, Buffer.from('<html>cat ~/diary.txt</html>'));
    audit.record(dir, 'run', mine, 200, answer({ box: 'box-1', setup: 'failed', code: 3, log: 'cat ~/diary.txt' }));
    audit.record(dir, 'run', mine, 499, answer({ error: 'cancelled before it ended' }));
    audit.record(dir, 'run', mine, 504, answer({ error: 'no answer within 110 seconds; it may have run in part' }));
    audit.record(dir, 'run', mine, 504, answer({ error: 'no answer: cat ~/diary.txt' }));
    const t0 = 1700000000000, of = more => ({ t: t0, what: 'run', chat: 'private', env: 'python', ...more });
    assert.deepEqual(lines(), [
      of({ box: 'box-1', exit: 0, ms: 42, killed: true }),
      of({ box: 'box-1', exit: 124, ms: 60000, timedOut: true }),
      of({ error: 'failed (status 400)' }),
      of({ error: 'failed (status 500)' }),
      of({ box: 'box-1', error: 'setup failed with exit code 3' }),
      of({ error: 'cancelled before it ended' }),
      of({ error: 'no answer within 110 seconds; it may have run in part' }),
      of({ error: 'failed (status 504)' })], lock ? 'with encryption on' : 'with encryption off');
    assert.ok(!/diary|chat-1/.test(fs.readFileSync(file, 'utf8')), 'nothing of the command or the chat is in the file');
  }
});

test('a run of a chat that is not private is written as before', t => {
  const { dir, audit, lines } = setup(t);
  for (const p of [undefined, false]) audit.record(dir, 'run', run({ private: p }), 400, answer({ error: 'No such environment.' }));
  audit.record(dir, 'run', run({ private: false }), 200, answer({ box: 'box-1', exit: 0, blocked: ['example.com'] }));
  const l = lines();
  assert.deepEqual(l.slice(0, 2).map(e => [e.chat, e.cmd, e.error]), Array(2).fill(['chat-1', 'ls -la', 'No such environment.']));
  assert.deepEqual(l[2], { t: 1700000000000, what: 'run', chat: 'chat-1', env: 'default', box: 'box-1', cmd: 'ls -la', exit: 0, blocked: ['example.com'] });
});

// The API's own text for a command whose runner stopped answering after it took it (sandbox.js, a 502 with lost) holds
// nothing of the command either, so a private chat keeps it, as the two above; a text that only starts like it is the
// runner's and says nothing but its status.
test('a private run that lost its answer keeps the words that it may have run, and nothing else of the run', t => {
  for (const lock of [undefined, { salt: 'x' }]) {
    const { dir, audit, settings, lines, file } = setup(t);
    if (lock) settings.lock = lock;
    const mine = run({ command: 'cat ~/diary.txt', private: true, env: { id: 'python' } });
    audit.record(dir, 'run', mine, 502, answer({ error: 'no answer from the sandbox; it may have run in part' }));
    audit.record(dir, 'run', mine, 502, answer({ error: 'no answer from the sandbox; it may have run in part: cat ~/diary.txt' }));
    audit.record(dir, 'run', run(), 502, answer({ error: 'no answer from the sandbox; it may have run in part' }));
    const of = more => ({ t: 1700000000000, what: 'run', chat: 'private', env: 'python', ...more });
    assert.deepEqual(lines(), [of({ error: 'no answer from the sandbox; it may have run in part' }), of({ error: 'failed (status 502)' }),
      { t: 1700000000000, what: 'run', chat: 'chat-1', env: 'default', ...(lock ? {} : { cmd: 'ls -la' }), error: 'no answer from the sandbox; it may have run in part' }], lock ? 'with encryption on' : 'with encryption off');
    assert.ok(!/diary/.test(fs.readFileSync(file, 'utf8')), 'nothing of the private command is in the file');
  }
});

// With encryption on, the server keeps nothing readable of a chat (README): a line of a locked account names neither the
// command, nor the hosts the network list refused it (a host can say what the command was about), nor what the runner
// said went wrong (it can quote a path or the command); it says that it failed and with which status, as a private chat's
// line does. Its chat stays (an id, nothing of what was said), and so do the API's own texts, which hold nothing of the run.
test('with encryption on, a run keeps neither the hosts it was refused nor the error text of the runner', t => {
  const { dir, audit, settings, lines, file } = setup(t);
  settings.lock = { salt: 'x' };
  const fwd = run({ command: 'curl https://clinic.example.test/report' });
  audit.record(dir, 'run', fwd, 200, answer({ box: 'box-1', exit: 6, ms: 40, blocked: ['clinic.example.test:443'] }));
  audit.record(dir, 'run', fwd, 400, answer({ error: 'The sandbox could not run this: cannot write /workspace/data/report.pdf' }));
  audit.record(dir, 'run', fwd, 500, Buffer.from('<html>curl https://clinic.example.test/report</html>'));
  audit.record(dir, 'run', fwd, 504, answer({ error: 'no answer within 110 seconds; it may have run in part' }));
  audit.record(dir, 'run', fwd, 200, answer({ box: 'box-1', setup: 'failed', code: 3 }));
  const of = more => ({ t: 1700000000000, what: 'run', chat: 'chat-1', env: 'default', ...more });
  assert.deepEqual(lines(), [of({ box: 'box-1', exit: 6, ms: 40 }), of({ error: 'failed (status 400)' }), of({ error: 'failed (status 500)' }),
    of({ error: 'no answer within 110 seconds; it may have run in part' }), of({ box: 'box-1', error: 'setup failed with exit code 3' })]);
  assert.ok(!/clinic|report/.test(fs.readFileSync(file, 'utf8')), 'nothing of what the command did is in the file');
});

test('with encryption off, a run keeps the hosts it was refused and the error text of the runner, as before', t => {
  const { dir, audit, lines } = setup(t);
  audit.record(dir, 'run', run(), 200, answer({ box: 'box-1', exit: 6, blocked: ['clinic.example.test:443'] }));
  audit.record(dir, 'run', run(), 400, answer({ error: 'The sandbox could not run this: cannot write /workspace/data/report.pdf' }));
  assert.deepEqual(lines().map(l => [l.cmd, l.blocked, l.error]), [['ls -la', ['clinic.example.test:443'], undefined], ['ls -la', undefined, 'The sandbox could not run this: cannot write /workspace/data/report.pdf']]);
});

// The lines written before encryption was turned on: when the lock is saved, the commands go (as before), and so do the
// hosts that were refused and every error text that is not the API's own; such a text becomes 'failed'. What says nothing
// of the run stays: the API's own texts, 'failed (status N)' and 'setup failed with exit code N'. The lines of paired
// devices are as they were but for their command (their reason is a code word).
test('when the lock is saved, the older lines lose their commands, the hosts they were refused and the error texts of the runner', t => {
  const { dir, audit, file, lines, logged } = setup(t);
  audit.record(dir, 'run', run({ command: 'curl https://clinic.example.test/a' }), 200, answer({ box: 'box-1', exit: 6, blocked: ['clinic.example.test:443'] }));
  audit.record(dir, 'run', run(), 400, answer({ error: 'The sandbox could not run this: cannot write /workspace/data/report.pdf' }));
  audit.record(dir, 'run', run(), 500, Buffer.from('not json'));
  audit.record(dir, 'run', run(), 504, answer({ error: 'no answer within 110 seconds; it may have run in part' }));
  audit.record(dir, 'run', run(), 200, answer({ setup: 'failed', code: 2 }));
  audit.record(dir, 'run', run({ private: true }), 400, answer({ error: 'anything' }));
  audit.record(dir, 'paired', { dev: 'dev-1', name: 'Laptop', chat: 'chat-1', act: { do: 'run', command: 'ls ~/clinic' }, result: { status: 'refused', reason: 'denied' } }, 200, answer({}));
  audit.record(dir, 'stop', { box: 'box-1' }, 200, answer({}));
  audit.settingsSaved({ dir }, { lock: { salt: 'x' } });
  const of = more => ({ t: 1700000000000, what: 'run', chat: 'chat-1', env: 'default', ...more });
  assert.deepEqual(lines(), [of({ box: 'box-1', exit: 6 }), of({ error: 'failed' }), of({ error: 'failed' }), of({ error: 'no answer within 110 seconds; it may have run in part' }),
    of({ error: 'setup failed with exit code 2' }), of({ chat: 'private', error: 'failed (status 400)' }),
    { t: 1700000000000, what: 'paired', dev: 'dev-1', name: 'Laptop', chat: 'chat-1', do: 'run', status: 'refused', reason: 'denied' }, { t: 1700000000000, what: 'stop', box: 'box-1' }]);
  assert.ok(!/clinic|report|not json/.test(fs.readFileSync(file, 'utf8')));
  assert.equal(fs.statSync(file).mode & 0o777, 0o600); assert.deepEqual(fs.readdirSync(dir), ['sandbox-log.jsonl']); assert.deepEqual(logged, []);
  const before = fs.statSync(file);
  audit.settingsSaved({ dir }, { lock: { salt: 'x' } });            // nothing left to take out: the file is not written again
  assert.equal(fs.statSync(file).ino, before.ino);
});

test('GET /sandbox/audit with encryption on shows no refused host and no error text of the runner, also when the file cannot be put right', async t => {
  const { dir, audit, settings, file } = setup(t);
  audit.record(dir, 'run', run(), 200, answer({ box: 'box-1', exit: 6, blocked: ['clinic.example.test:443'] }));
  audit.record(dir, 'run', run(), 400, answer({ error: 'cannot write /workspace/data/report.pdf' }));
  settings.lock = { salt: 'x' };                                     // switched on while an older server ran
  const of = more => ({ t: 1700000000000, what: 'run', chat: 'chat-1', env: 'default', ...more });
  let r = await call(audit, 'GET', '/sandbox/audit', { account: { dir } });
  assert.deepEqual(r.body, { entries: [of({ error: 'failed' }), of({ box: 'box-1', exit: 6 })], text: false });
  assert.ok(!/clinic|report/.test(fs.readFileSync(file, 'utf8')));
  fs.mkdirSync(file + '.tmp');                                       // the file cannot be put right now
  fs.appendFileSync(file, JSON.stringify({ t: 5, what: 'run', cmd: 'ls', blocked: ['clinic.example.test:443'], error: 'cannot write /workspace/x' }) + '\n');
  r = await call(audit, 'GET', '/sandbox/audit', { account: { dir } });
  assert.deepEqual(r.body.entries[0], { t: 5, what: 'run', error: 'failed' });
});

// IMPROVE4 (c4): above 1 MB the log is trimmed in one step: its newer half is written to a temporary file named as
// files.js names them (<file>.<pid>.<ms>.tmp, which the repair's sweep of leftovers knows: accounts.js LEFTOVER), mode
// 0600, and renamed onto the log. A write that fails removes the temporary file and is logged, and the new line is then
// added to the whole log as it was, never to half of one. forgetCommands writes the same way.
const LEFTOVER = /\.(\d+)\.(\d+)\.tmp$/;                  // as api/lib/accounts.js has it
const bigLog = file => { const line = n => JSON.stringify({ t: n, what: 'run', cmd: 'x'.repeat(1000) }) + '\n'; let text = ''; for (let n = 0; n < 1100; n++) text += line(n); fs.writeFileSync(file, text); return text; };
// writes(file, how): fs.writeFileSync of the log or of a file named after it goes through how(path, data, real); the
// paths it was asked for are kept. An append (fs.appendFileSync writes with the flag 'a') goes on as it would. Put back
// when the test ends.
function writes(t, file, how) {
  const real = fs.writeFileSync, asked = [];
  fs.writeFileSync = function (p, data, ...rest) {
    const append = rest[0] && typeof rest[0] === 'object' && rest[0].flag === 'a';
    if (typeof p === 'string' && p.startsWith(file) && !append) { asked.push(p); return how(p, data, (...a) => real.call(fs, ...a)); }
    return real.call(this, p, data, ...rest);
  };
  t.after(() => { fs.writeFileSync = real; });
  return asked;
}
test('a trim of the log that the disk stops half-way leaves the whole log and adds the new line to it; no temporary file is left, and the failure is logged', t => {
  const { dir, audit, file, logged } = setup(t), text = bigLog(file);
  const asked = writes(t, file, (p, data, real) => { real(p, String(data).slice(0, 100), { mode: 0o600 }); throw Object.assign(new Error('ENOSPC: no space left on device, write'), { code: 'ENOSPC' }); });
  audit.record(dir, 'stop', { box: 'b' }, 200, answer({}));
  assert.equal(asked.length, 1, 'the trim was tried');
  const now = fs.readFileSync(file, 'utf8');
  assert.equal(now, text + JSON.stringify({ t: 1700000000000, what: 'stop', box: 'b' }) + '\n', 'every line it had, and the new one');
  assert.deepEqual(fs.readdirSync(dir).filter(n => n !== 'sandbox-log.jsonl'), [], 'no temporary file is left');
  assert.ok(logged.some(l => l[0] === 'sandbox log' && /ENOSPC/.test(l.slice(1).join(' '))), JSON.stringify(logged));
});

test('the trim writes the newer half under a temporary name the repair knows, mode 0600, and renames it onto the log', t => {
  const { dir, audit, file } = setup(t);
  bigLog(file);
  const asked = writes(t, file, (p, data, real) => real(p, data, { mode: 0o600 }));
  audit.record(dir, 'stop', { box: 'b' }, 200, answer({}));
  assert.equal(asked.length, 1);
  assert.match(asked[0], LEFTOVER); assert.ok(asked[0].startsWith(file + '.' + process.pid + '.'), asked[0]);
  assert.equal(fs.readFileSync(file, 'utf8').split('\n').filter(Boolean).length, 551);
  assert.equal(fs.statSync(file).mode & 0o777, 0o600);
  assert.deepEqual(fs.readdirSync(dir), ['sandbox-log.jsonl']);
});

test('taking the commands out writes the log the same way: under a temporary name the repair knows, never sandbox-log.jsonl.tmp', t => {
  const { dir, audit, file, lines } = setup(t);
  audit.record(dir, 'run', run(), 200, answer({ exit: 0 }));
  let fail = false;
  const asked = writes(t, file, (p, data, real) => {
    if (!fail) return real(p, data, { mode: 0o600 });
    real(p, String(data).slice(0, 10)); throw Object.assign(new Error('EIO: i/o error, write'), { code: 'EIO' });
  });
  audit.settingsSaved({ dir }, { lock: { salt: 'x' } });
  assert.equal(asked.length, 1); assert.match(asked[0], LEFTOVER); assert.notEqual(asked[0], file + '.tmp');
  assert.equal(lines()[0].cmd, undefined);
  assert.deepEqual(fs.readdirSync(dir), ['sandbox-log.jsonl']);
  assert.equal(fs.statSync(file).mode & 0o777, 0o600);
  // A write that fails half-way leaves the log as it was, and no temporary file.
  audit.record(dir, 'run', run(), 200, answer({ exit: 0 }));
  const withCmd = fs.readFileSync(file, 'utf8');
  fail = true;
  audit.settingsSaved({ dir }, { lock: { salt: 'x' } });
  assert.equal(asked.length, 2);
  assert.equal(fs.readFileSync(file, 'utf8'), withCmd, 'the log as it was');
  assert.deepEqual(fs.readdirSync(dir), ['sandbox-log.jsonl']);
});
