'use strict';
// The sandbox log (lib/audit.js), in a temporary folder: what is written down for a command and for a stop,
// what is left out, the size limit, reading it back, and the two routes.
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

test('whether encryption is on is looked up at most once in half a minute per user', t => {
  const { dir, audit, lines, settings, reads, clock } = setup(t);
  audit.record(dir, 'run', run(), 200, answer({ exit: 0 }));
  settings.lock = { salt: 'x' };                                   // the user turns encryption on
  clock.tick(29999); audit.record(dir, 'run', run(), 200, answer({ exit: 0 }));
  assert.equal(reads.length, 1); assert.equal(lines()[1].cmd, 'ls -la');      // still the old answer
  clock.tick(1); audit.record(dir, 'run', run(), 200, answer({ exit: 0 }));
  assert.equal(reads.length, 2); assert.equal(lines()[2].cmd, undefined);
  audit.record(dir + '-other', 'stop', {}, 200, answer({}));       // a stop never needs it
  assert.equal(reads.length, 2);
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
  settings.lock = null; clock.tick(30000);                           // encryption that was turned off again
  assert.equal((await call(audit, 'GET', '/sandbox/audit', { account: { dir } })).body.text, true);
  settings.lock = { salt: 'x' }; clock.tick(30000);
  r = await call(audit, 'GET', '/sandbox/audit', { account: { dir } });
  assert.equal(r.body.text, false); assert.equal(r.body.entries.length, 1);
});

test('DELETE /sandbox/audit throws the log away, and is fine when there is none', async t => {
  const { dir, audit, file } = setup(t);
  audit.record(dir, 'stop', {}, 200, answer({}));
  let r = await call(audit, 'DELETE', '/sandbox/audit', { account: { dir } });
  assert.equal(r.status, 200); assert.deepEqual(r.body, { ok: true }); assert.equal(fs.existsSync(file), false); assert.equal(r.bodyReads, 0);
  r = await call(audit, 'DELETE', '/sandbox/audit', { account: { dir } });
  assert.deepEqual(r.body, { ok: true });
});
