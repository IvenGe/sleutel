'use strict';
// A sandbox that ran out of processes (lib/sweep.js): how the runner sees that, how it cleans the sandbox out, and
// what it does with an image that cannot clean itself.
const test = require('node:test');
const assert = require('node:assert/strict');
const createSweep = require('../../lib/sweep');
const { fakeClock, fakeLog, fakeDocker, fakeExec, dockerError, aSpec } = require('./fakes');

const BOX = 'sbx-0123456789abcdef0123';
// The one process that stops everything in the sandbox except what the runner started with the container.
const SWEEP = `import os, signal, time
me = os.getpid()
for _ in range(60):
    left = 0
    for p in os.listdir('/proc'):
        if not p.isdigit() or int(p) in (1, me): continue
        try:
            if int(open('/proc/' + p + '/stat').read().rsplit(')', 1)[1].split()[3]) == 1: continue
            os.kill(int(p), signal.SIGKILL); left += 1
        except Exception: pass
    if not left: break
    time.sleep(0.05)
`;
// did: what was done, in order: the programs in the sandbox by their first word, 'restart' and 'scripts'.
function setup({ stats } = {}) {
  const clock = fakeClock(), docker = fakeDocker({ clock }), programs = fakeExec(), log = fakeLog(), started = new Map(), did = [], boots = [];
  docker.box(BOX, { stats });
  const exec = async (...a) => { did.push(a[1][0]); return programs(...a); };
  const part = createSweep({ exec, started, log, boot: async (name, spec, how = {}) => { did.push('scripts'); boots.push([name, spec, how]); return how.plain && spec.start ? 'due' : ''; },
    docker: (method, path, ...more) => { if (path.includes('/restart')) did.push('restart'); return docker(method, path, ...more); } });
  return { docker, exec: programs, log, started, did, boots, ...part };
}

test('a sandbox is out of processes when it has all but two of the processes it may have', async () => {
  const full = async pids_stats => setup({ stats: { pids_stats } }).crowded(BOX);
  assert.equal(await full({ current: 254, limit: 256 }), true);
  assert.equal(await full({ current: 256, limit: 256 }), true);
  assert.equal(await full({ current: 253, limit: 256 }), false);
  assert.equal(await full({ current: 5, limit: 0 }), false, 'no limit, so never full');
  assert.equal(await full({ current: 5 }), false);
  assert.equal(await setup().crowded(BOX), false, 'Docker says nothing about its processes');
});

test('when Docker cannot be asked, the sandbox does not count as out of processes', async () => {
  const r = setup();
  assert.equal(await r.crowded('sbx-00000000000000000000'), false);
  r.docker.answer('GET', `/containers/${BOX}/stats`, dockerError(500, 'Docker is restarting'));
  assert.equal(await r.crowded(BOX), false);
  assert.deepEqual(r.docker.calls[0], { method: 'GET', path: '/containers/sbx-00000000000000000000/stats', query: { stream: 'false', 'one-shot': 'true' }, body: undefined }, 'one measurement, not a stream of them');
});

test('cleaning out: one process stops all others, and then the scripts of the environment are started again', async () => {
  const r = setup(), spec = aSpec({ id: 'work', start: 'redis-server --daemonize yes\n' }), st = { since: 1, booted: true };
  r.started.set(BOX, st);
  await r.sweep(BOX, spec);
  assert.deepEqual(r.did, ['python3', 'rm', 'scripts']);
  assert.deepEqual(r.exec.calls.map(c => [c.name, c.cmd, c.how]), [
    [BOX, ['python3', '-I', '-c', SWEEP], { limit: 256, timeoutMs: 20000, dir: '/' }],
    [BOX, ['rm', '-f', '/tmp/.sleutel/boot.pid', '/tmp/.sleutel/boot.exit', '/tmp/.sleutel/boot.told'], {}]]);          // what the start script had started is gone too
  assert.deepEqual(r.boots, [[BOX, spec, {}]]);
  assert.equal(st.booted, false, 'the next command waits for the scripts again');
  assert.equal(st.bootDue, false);
  assert.deepEqual(r.log.lines, [`sweep: ${BOX} was out of processes`]);
  assert.deepEqual(r.docker.calls, [], 'the container itself is left alone');
});

test('cleaning out a sandbox about which nothing is remembered works the same', async () => {
  const r = setup();
  await r.sweep(BOX, aSpec());
  assert.deepEqual([r.did, r.started.size], [['python3', 'rm', 'scripts'], 0]);
});

test('an image that cannot clean itself: the container is started again and the user is asked to run the command again', async () => {
  const text = 'The sandbox had run out of processes and was restarted. Run the command again.';
  for (const answer of [{ exit: 127, stderr: 'python3: not found' }, { exit: null, late: true }, new Error('exec start failed 500')]) {
    const r = setup(); r.started.set(BOX, { since: 1, booted: true });
    r.exec.answer('python3', answer);
    await assert.rejects(r.sweep(BOX, aSpec()), e => { assert.equal(e.code, 503); assert.equal(e.message, text); return true; });
    assert.deepEqual(r.did, ['python3', 'restart'], 'its scripts are not started here: the next command does that for the new start');
    assert.deepEqual(r.docker.calls, [{ method: 'POST', path: `/containers/${BOX}/restart`, query: { t: '1' }, body: undefined }]);
    assert.equal(r.started.has(BOX), false, 'what was known about this start is forgotten');
  }
});

test('when the container cannot be started again either, the user hears the same', async () => {
  const r = setup();
  r.exec.answer('python3', { exit: 1 });
  r.docker.answer('POST', `/containers/${BOX}/restart`, dockerError(500, 'cannot restart'));
  await assert.rejects(r.sweep(BOX, aSpec()), { code: 503 });
});

test('when the scripts cannot be started again after cleaning out, the command hears that', async () => {
  const r = setup();
  r.exec.answer('rm -f', new Error('exec start failed 409'));
  await assert.rejects(r.sweep(BOX, aSpec()), /exec start failed 409/);
  assert.deepEqual(r.did, ['python3', 'rm']);
});

// The sweep's Python starts isolated (-I: no folder of the user on its path, no user site, no PYTHON variables) and in
// /, so that a module a command put in /workspace (signal.py) or in ~/.local does not run in its place. After a sweep
// that a plain run came to (a command a kept prefix let through), the scripts are not started again: they run in a
// login shell. They are noted as due, and that command is asked about first (lib/run.js).
test('after a sweep for a plain run the scripts are noted as due, not started', async () => {
  const r = setup(), spec = aSpec({ id: 'work', start: 'redis-server --daemonize yes\n' }), st = { since: 1, booted: true };
  r.started.set(BOX, st);
  await r.sweep(BOX, spec, { plain: true });
  assert.deepEqual(r.boots, [[BOX, spec, { plain: true }]]);
  assert.deepEqual([st.booted, st.bootDue], [false, true]);
  assert.equal(r.exec.calls[0].cmd[1], '-I');
});
