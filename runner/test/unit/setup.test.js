'use strict';
// The setup and start scripts of an environment (lib/setup.js): when they are started and with which files, how
// the answer of the sandbox is read, how long is waited for them, and what the page gets to see of their log.
const test = require('node:test');
const assert = require('node:assert/strict');
const createSetup = require('../../lib/setup');
const createInventory = require('../../lib/inventory');
const { hash } = require('../../lib/util');
const { fakeClock, fakeSleep, fakeDocker, fakeExec, aSpec } = require('./fakes');

const ANN = 'aaaaaaaa1111', BOB = 'bbbbbbbb2222', BOX = 'sbx-0123456789abcdef0123', OTHER = 'sbx-000000000000000000b1';
// The script the runner writes into the sandbox, as it has always been.
const BOOT_SH = `# Written by the Sleutel runner: the setup script (once per workspace), then the start script (every start).
# Both run in a login shell and stop at the first command that fails.
cd /workspace || exit 1
K=/home/sandbox/.sleutel; T=/tmp/.sleutel
if [ -f $T/setup.todo ]; then
  echo "== Setting up this environment"
  bash -lc 'set -e; . "$0"' $K/setup.sh; rc=$?
  if [ $rc -ne 0 ]; then echo "== The setup script stopped with exit code $rc"; cp $T/boot.log $K/setup.log 2>/dev/null; exit $rc; fi
  cp $T/setup.todo $K/setup.sha; rm -f $T/setup.todo
  echo "== Setup finished"
  cp $T/boot.log $K/setup.log 2>/dev/null
fi
if [ -s $T/start.sh ]; then
  echo "== Running the start script"
  bash -lc 'set -e; . "$0"' $T/start.sh; rc=$?
  if [ $rc -ne 0 ]; then echo "== The start script stopped with exit code $rc"; exit $rc; fi
fi
exit 0
`;
const LOOK = '[ -f /tmp/.sleutel/boot.pid ] && echo started; cat /home/sandbox/.sleutel/setup.sha 2>/dev/null';
const GO = 'echo $$ > /tmp/.sleutel/boot.pid; timeout -k 10 3600 bash /tmp/.sleutel/boot.sh > /tmp/.sleutel/boot.log 2>&1; echo $? > /tmp/.sleutel/boot.exit';
const STATE = `cd /tmp/.sleutel 2>/dev/null || { echo none; exit 0; }
if [ ! -f boot.exit ] && [ -f boot.pid ] && ! kill -0 "$(cat boot.pid)" 2>/dev/null; then sleep 1; [ -f boot.exit ] || echo 137 > boot.exit; fi
if [ -f boot.exit ]; then echo "done $(cat boot.exit)"; elif [ -f boot.pid ]; then echo running; else echo none; fi
[ -f boot.told ] && echo told || echo untold
tail -c 3000 boot.log 2>/dev/null`;
// did: what was done in the sandbox, in order: 'look', 'write <file>', 'go', 'state', 'kept log'. files: what was
// written, by name. The scripts may take an hour on this server. Ann has a running sandbox, Bob has one too.
function setup() {
  const clock = fakeClock(), sleep = fakeSleep(clock), docker = fakeDocker({ clock }), exec = fakeExec(), did = [], files = new Map(), fails = new Set();
  docker.box(BOX, { labels: { 'sleutel.owner': ANN } }); docker.box(OTHER, { labels: { 'sleutel.owner': BOB } });
  const what = c => c.text.includes('setup.sha') ? 'look' : c.text.includes('boot.told') ? 'state' : c.text.includes('boot.sh >') ? 'go' : c.text.includes('setup.log') ? 'kept log' : c.text;
  const run = async (name, cmd, how) => { const r = await exec(name, cmd, how); did.push(what(exec.calls[exec.calls.length - 1])); return r; };
  const put = async (name, file, text) => { did.push(`write ${file}`); files.set(file, text); return { exit: fails.has(file) ? 1 : 0, stderr: Buffer.from(fails.has(file) ? 'sh: 1: cannot create: Permission denied\n' : '') }; };
  const due = new Set();
  const part = createSetup({ exec: run, put, userEnv: spec => [`SLEUTEL_ENV=${spec.id}`], owned: createInventory({ docker }).owned, isDue: name => due.has(name), SETUP_MAX_MIN: 60, clock, sleep });
  return { clock, sleep, docker, exec, did, files, fails, due, ...part };
}
const scripts = (over = {}) => aSpec({ id: 'work', setup: 'pip install pandas\n', start: 'redis-server --daemonize yes\n', ...over });
const refused = (promise, code, text) => assert.rejects(promise, e => { assert.equal(e.code, code, e.message); assert.equal(e.message, text); return true; });

/* ---------------- starting the scripts ---------------- */

test('a new workspace: the setup script and the start script are written into the sandbox and started in the background', async () => {
  const r = setup(), spec = scripts();
  await r.boot(BOX, spec);
  assert.deepEqual(r.did, ['look', 'write /home/sandbox/.sleutel/setup.sh', 'write /tmp/.sleutel/setup.todo', 'write /tmp/.sleutel/start.sh', 'write /tmp/.sleutel/boot.sh', 'go']);
  assert.deepEqual([...r.files], [['/home/sandbox/.sleutel/setup.sh', 'pip install pandas\n'], ['/tmp/.sleutel/setup.todo', hash('pip install pandas\n').slice(0, 16) + '\n'],
    ['/tmp/.sleutel/start.sh', 'redis-server --daemonize yes\n'], ['/tmp/.sleutel/boot.sh', BOOT_SH]]);
  const [look, go] = r.exec.calls;
  assert.deepEqual([look.name, look.cmd, look.how], [BOX, ['sh', '-c', LOOK], { limit: 4096 }]);
  // Not waited for, at most an hour, and with the variables of the environment: the scripts are the user's.
  assert.deepEqual([go.name, go.cmd, go.how], [BOX, ['bash', '-c', GO], { detach: true, env: ['SLEUTEL_ENV=work'] }]);
});

test('an environment without scripts starts nothing', async () => {
  const r = setup();
  await r.boot(BOX, aSpec());
  await r.boot(BOX, aSpec({ setup: '  \n', start: '\n\n' }));
  assert.deepEqual(r.did, ['look', 'look']);
});

test('the scripts are started once per start of the container', async () => {
  const r = setup();
  r.exec.answer('setup.sha', { stdout: 'started\n0123456789abcdef\n' });
  await r.boot(BOX, scripts());
  r.exec.answer('setup.sha', { stdout: 'started\n' });
  await r.boot(BOX, scripts());
  assert.deepEqual(r.did, ['look', 'look']);
});

test('a workspace that was set up before only gets its start script again', async () => {
  const r = setup();
  r.exec.answer('setup.sha', { stdout: '0123456789abcdef\n' });        // what the setup script left when it finished
  await r.boot(BOX, scripts());
  assert.deepEqual(r.did, ['look', 'write /tmp/.sleutel/start.sh', 'write /tmp/.sleutel/boot.sh', 'go']);
  r.did.length = 0;
  await r.boot(BOX, scripts({ setup: 'pip install polars\n' }));
  assert.ok(!r.did.includes('write /home/sandbox/.sleutel/setup.sh'), 'a changed setup script only runs in a new workspace');
  r.did.length = 0;
  await r.boot(BOX, scripts({ start: '' }));
  assert.deepEqual(r.did, ['look'], 'set up before and nothing to start');
});

test('with only a setup script, the start script is written empty, so that one of an earlier start is gone', async () => {
  const r = setup();
  await r.boot(BOX, scripts({ start: '   ' }));
  assert.deepEqual(r.did, ['look', 'write /home/sandbox/.sleutel/setup.sh', 'write /tmp/.sleutel/setup.todo', 'write /tmp/.sleutel/start.sh', 'write /tmp/.sleutel/boot.sh', 'go']);
  assert.equal(r.files.get('/tmp/.sleutel/start.sh'), '');
});

/* ---------------- how the scripts stand ---------------- */

test('how the scripts stand is read from what the sandbox says: its state, whether a failure was told, and the end of the log', async () => {
  const r = setup(), says = async stdout => { r.exec.answer('boot.told', { stdout }, 1); return r.bootState(BOX); };
  assert.deepEqual(await says('none\nuntold\n'), { state: 'none', log: '' });
  assert.deepEqual(await says('none\n'), { state: 'none', log: '' }, 'the folder of the runner is not there yet');
  assert.deepEqual(await says(''), { state: 'none', log: '' }, 'the sandbox said nothing');
  assert.deepEqual(await says('running\nuntold\n== Setting up this environment\nCollecting pandas\n'), { state: 'running', log: '== Setting up this environment\nCollecting pandas\n' });
  assert.deepEqual(await says('done 0\nuntold\n== Setup finished\n'), { state: 'ok', log: '== Setup finished\n' });
  assert.deepEqual(await says('done 2\nuntold\n== The setup script stopped with exit code 2\n'), { state: 'failed', code: 2, log: '== The setup script stopped with exit code 2\n', told: false });
  assert.deepEqual(await says('done 137\ntold\n'), { state: 'failed', code: 137, log: '', told: true }, 'killed, and the user heard so before');
  assert.deepEqual(await says('done -1\nuntold\n'), { state: 'failed', code: -1, log: '', told: false });
  assert.deepEqual(await says('done\nuntold\nodd\n'), { state: 'none', log: 'odd\n' }, 'an exit code that cannot be read is no news');
  const [asked] = r.exec.calls;
  assert.deepEqual([asked.name, asked.cmd, asked.how], [BOX, ['sh', '-c', STATE], { limit: 8192 }]);
});

test('waiting for the scripts looks every second and a half, and stops when they are ready', async () => {
  const r = setup();
  r.exec.answer('boot.told', { stdout: 'done 0\nuntold\nready\n' }).answer('boot.told', { stdout: 'running\nuntold\n' }, 2);
  assert.deepEqual(await r.waitBoot(BOX, 20000), { state: 'ok', log: 'ready\n' });
  assert.deepEqual([r.did, r.sleep.waits], [['state', 'state', 'state'], [1500, 1500]]);
});

test('waiting stops when the time is up, with how the scripts stand then', async () => {
  const r = setup(), began = r.clock();
  r.exec.answer('boot.told', { stdout: 'running\nuntold\nstill busy\n' });
  assert.deepEqual(await r.waitBoot(BOX, 20000), { state: 'running', log: 'still busy\n' });
  assert.deepEqual([r.did.length, r.sleep.waits.length, r.clock() - began], [15, 14, 21000]);
  r.did.length = 0;
  assert.equal((await r.waitBoot(BOX, 0)).state, 'running');
  assert.deepEqual(r.did, ['state'], 'no time to wait: one look');
});

/* ---------------- the log, for the page ---------------- */

const wire = x => JSON.parse(JSON.stringify(x));                      // what the page gets: without what is not known

test('the log of the scripts of this start, with how they stand', async () => {
  const r = setup();
  r.exec.answer('boot.told', { stdout: 'done 3\ntold\n== The start script stopped with exit code 3\n' }, 1);
  assert.deepEqual(wire(await r.bootLog({ owner: ANN, box: BOX })), { state: 'failed', code: 3, log: '== The start script stopped with exit code 3\n' });
  r.exec.answer('boot.told', { stdout: 'running\nuntold\nCollecting pandas\n' }, 1);
  assert.deepEqual(wire(await r.bootLog({ owner: ANN, box: BOX })), { state: 'running', log: 'Collecting pandas\n' });
  assert.deepEqual(r.did, ['state', 'state']);
});

// Scripts a plain run left due (run.js) have not run since this start: their log says so, not what an earlier start wrote.
test('the log of a sandbox whose scripts are due says they are due', async () => {
  const r = setup(); r.due.add(BOX);
  assert.deepEqual(wire(await r.bootLog({ owner: ANN, box: BOX })), { state: 'due', log: '' });
  assert.deepEqual(r.did, [], 'nothing was asked of the sandbox');
});

test('when this start wrote nothing, the log that was kept of the setup is shown', async () => {
  const r = setup();
  r.exec.answer('boot.told', { stdout: 'none\nuntold\n' }).answer('setup.log', { stdout: '== Setup finished\n' });
  assert.deepEqual(await r.bootLog({ owner: ANN, box: BOX }), { state: 'none', log: '== Setup finished\n' });
  const kept = r.exec.calls[1];
  assert.deepEqual([kept.name, kept.cmd, kept.how], [BOX, ['sh', '-c', 'tail -c 3000 /home/sandbox/.sleutel/setup.log 2>/dev/null'], { limit: 8192 }]);
});

test('a sandbox that is stopped is not asked anything', async () => {
  const r = setup();
  r.docker.containers.get(BOX).running = false;
  assert.deepEqual(await r.bootLog({ owner: ANN, box: BOX }), { state: 'stopped', log: '' });
  assert.deepEqual(r.did, []);
});

test('nobody reads the log of the sandbox of somebody else', async () => {
  const r = setup();
  await refused(r.bootLog({ owner: ANN, box: OTHER }), 404, 'not found');
  await refused(r.bootLog({ owner: ANN, box: 'sbx-00000000000000000000' }), 404, 'not found');
  await refused(r.bootLog({ owner: ANN, box: '../' + BOX }), 400, 'box');
  await refused(r.bootLog({ owner: ANN }), 400, 'box');
  assert.deepEqual(r.did, []);
});

/* ---------------- a plain run and the scripts ---------------- */

// A command that a kept prefix let through runs as a plain run, without the login profile (lib/run.js). The scripts
// of its environment run in a login shell, where what an earlier command put in ~/.bash_profile runs too: a plain run
// does not start them. boot says they are due ('due'), and the command is then asked about (lib/run.js); one that is
// asked about starts them.
test('a plain run starts no scripts: when they would run, boot says they are due and writes nothing', async () => {
  const r = setup();
  assert.equal(await r.boot(BOX, scripts(), { plain: true }), 'due');
  assert.deepEqual(r.did, ['look'], 'only looked whether they would run');
  assert.equal(await r.boot(BOX, scripts({ setup: '' }), { plain: true }), 'due', 'a start script alone');
  assert.deepEqual(r.exec.calls.length, 2);
});

test('a plain run where no script would run goes on as before', async () => {
  const r = setup();
  assert.equal(await r.boot(BOX, aSpec({ id: 'plain' }), { plain: true }), '', 'an environment without scripts');
  r.exec.answer(LOOK, { stdout: hash('pip install pandas\n').slice(0, 16) + '\n' });
  assert.equal(await r.boot(BOX, scripts({ start: '' }), { plain: true }), '', 'set up before, and no start script');
  r.exec.answer(LOOK, { stdout: 'started\n' });
  assert.equal(await r.boot(BOX, scripts(), { plain: true }), '', 'this start of the container already has its scripts');
  assert.deepEqual(r.did, ['look', 'look', 'look'], 'nothing written, nothing started');
});

// The runner writes the scripts as the sandbox user, into folders of the sandbox: a command can have put a file there
// that cannot be written over (made read-only, or a folder of that name). The scripts of before must then not run as
// if they were the environment's: the start stops, and says so.
test('a script that cannot be written stops the start of the scripts, with a reason', async () => {
  for (const file of ['/tmp/.sleutel/start.sh', '/tmp/.sleutel/boot.sh', '/home/sandbox/.sleutel/setup.sh', '/tmp/.sleutel/setup.todo']) {
    const r = setup(); r.fails.add(file);
    await refused(r.boot(BOX, scripts()), 500, 'The sandbox could not get the scripts of its environment: something in its way could not be replaced. Stop the sandbox (Settings › Computer) to start it afresh.');
    assert.equal(r.did.includes('go'), false, file);
  }
});
