'use strict';
// One command of the user, from the request to its answer (lib/run.js): what is asked of the other parts and in
// which order, how the command is started and stopped, and what the answer says when things went another way.
// The other parts only write down that they were asked, and say what the test tells them to.
const test = require('node:test');
const assert = require('node:assert/strict');
const createRun = require('../../lib/run');
const { PLAIN_PATH_SH } = createRun;
const createNets = require('../../lib/nets');
const createNotes = require('../../lib/notes');
const { boxName } = require('../../lib/sandbox');
const { fail } = require('../../lib/util');
const { fakeClock, fakeExec, fakeEgress, settle, aSpec } = require('./fakes');

const ANN = 'aaaaaaaa1111', MARK = 'abababababababab', PID_FILE = '/tmp/.sleutel/cmd.pid';
const START = `{ echo "${MARK} $$" > ${PID_FILE}; } 2>/dev/null; exec timeout -k 3 "$0" bash -lc "$1"`;
const STOP = `i=0; p=
while [ $i -lt 30 ]; do { read -r m p < "$1"; } 2>/dev/null; [ "$m" = "$2" ] && break; p=; sleep 0.1; i=$((i+1)); done
case "$p" in ''|*[!0-9]*) exit 0;; esac
kill -TERM "-$p" 2>/dev/null || kill -TERM "$p" 2>/dev/null
exit 0`;
// r.did: what the other parts were asked, in order. What they say: r.built (the image with extra software; r.builtFor
// says for which environment and user it was asked), r.boot (how the scripts stand), r.afterWait (how they stand after
// waiting, which takes r.waited ms), r.crowded (the sandbox is out of processes), r.missed (what putting the files in
// has to say), r.out (the files the command left) and r.outNote (what listing them has to say), r.ensure (a function,
// when making sure of the sandbox has to do something else than give it).
function setup() {
  const clock = fakeClock(), exec = fakeExec(), egress = fakeEgress(), notes = createNotes(), did = [];
  const r = { clock, exec, egress, notes, did, built: null, builtFor: [], boot: { state: 'ok', log: '' }, afterWait: { state: 'ok', log: '' }, waited: 0, crowded: false, missed: '', out: [], outNote: '', ensure: null };
  r.parts = { exec, nets: createNets({ ALLOW_OPEN: true, NET: 'sleutel_sandbox', egress }), userEnv: spec => [`SLEUTEL_ENV=${spec.id}`],
    disks: notes.disks, started: notes.started, lastUse: notes.lastUse, replaced: notes.replaced, clock, randomHex: n => 'ab'.repeat(n),
    ensure: async (owner, session, spec, how = {}) => { did.push(how.plain ? 'ensure plain' : 'ensure'); if (r.ensure) await r.ensure(); return { name: boxName(owner, spec, session), gen: 'files-1', up: 'start-1' }; },
    boot: async (name, spec, how = {}) => { did.push(how.plain ? 'boot plain' : 'boot'); return ''; },
    builtReady: async (spec, owner) => { did.push('builtReady'); r.builtFor.push([spec.id, owner]); return r.built; },
    bootState: async () => { did.push('bootState'); return r.boot; },
    waitBoot: async (name, ms) => { did.push(`waitBoot ${ms}`); clock.tick(r.waited); return r.afterWait; },
    putFiles: async (name, files) => { did.push(`putFiles ${files.map(f => f.name)}`); return r.missed; },
    outFiles: async () => { did.push('outFiles'); if (r.out instanceof Error) throw r.out; return { files: r.out, ...(r.outNote ? { note: r.outNote } : {}) }; },
    diskReport: async w => { did.push('diskReport'); return { usedMb: w.used, limitMb: w.quota }; },
    diskWhy: w => w.killed === 'quota' ? 'its workspace went over the disk limit' : 'the disk of the server is nearly full',
    crowded: async () => { did.push('crowded'); return r.crowded; },
    sweep: async (name, spec, how = {}) => { did.push(how.plain ? 'sweep plain' : 'sweep'); } };
  r.run = createRun(r.parts);
  r.commands = () => exec.ran('timeout -k 3');
  return r;
}
const ask = (over = {}) => ({ owner: ANN, session: 'chat-1', command: 'echo hi', ...over });
const NAME = boxName(ANN, aSpec(), 'chat-1'), ABOUT = { box: NAME, env: 'default', gen: 'files-1', up: 'start-1' };
const refused = (promise, code, text) => assert.rejects(promise, e => { assert.equal(e.code, code, e.message); assert.equal(e.message, text); return true; });

test('a command runs in the sandbox of its chat, and the answer says how it went', async () => {
  const r = setup();
  r.exec.answer('timeout -k 3', () => { r.clock.tick(1500); return { stdout: 'hi\n', stderr: 'a warning\n' }; });
  r.out = [{ path: 'plot.png', size: 2048 }];
  assert.deepEqual(await r.run(ask(), aSpec()), { ...ABOUT, stdout: 'hi\n', stderr: 'a warning\n', exit: 0, timedOut: false, cut: false, ms: 1500, files: [{ path: 'plot.png', size: 2048 }] });
  assert.deepEqual(r.did, ['ensure', 'outFiles']);
  // The shell writes down who it is and then becomes "timeout", which runs the command as the user would in a terminal.
  assert.deepEqual(r.exec.calls.map(c => [c.name, c.cmd, c.how]), [[NAME, ['sh', '-c', START, '60', 'echo hi'], { timeoutMs: 75000, env: ['SLEUTEL_ENV=default'] }]]);
  assert.equal(r.notes.lastUse.get(NAME), r.clock(), 'the sandbox counts as used when the command ended');
});

// A command the page let through without a question, because it starts with words kept in the environment (plain: true,
// web/app/sandbox/tool.js), runs without the login profile and the start files of bash, with the PATH of its image
// without the folders the sandbox can write, and without the variables that make a program load or run other files
// (LD_PRELOAD, BASH_ENV, SHELLOPTS …): what an earlier command planted (a program of the same name in ~/.local/bin, a
// function in ~/.bash_profile, a library in /workspace) does not run in its place. Every program on the way is named by
// its folder. The PATH of the image comes from the settings of the sandbox (boxEnv, what Docker says it was made
// with), as a command starts with the PATH of the system (exec.js) and only the login profile put the image's back.
test('a command a kept prefix let through runs without the login profile, the folders of the sandbox or loader variables', async () => {
  const r = setup(), asked = [];
  const IMAGE_PATH = 'PATH=/home/sandbox/go/bin:/usr/local/go/bin:/home/sandbox/.local/bin:/workspace/bin:/usr/local/bin:/usr/bin:/bin';
  r.run = createRun({ ...r.parts, boxEnv: async name => { asked.push(name); return ['HOME=/home/sandbox', IMAGE_PATH]; },
    userEnv: () => ['SLEUTEL_ENV=default', 'FOO=bar', 'LD_PRELOAD=/workspace/p.so', 'LD_LIBRARY_PATH=/workspace/lib', 'LD_AUDIT=/x', 'GCONV_PATH=/x', 'BASH_ENV=/x', 'ENV=/x', 'SHELLOPTS=xtrace', 'BASHOPTS=x', 'PS4=$(id)', 'BASH_XTRACEFD=7', 'IFS=/', 'PATH=/home/sandbox/bin:/usr/bin'] });
  await r.run(ask({ command: 'ls -la', plain: true }), aSpec({ workdir: '/workspace/app' }));
  const [c] = r.commands();
  assert.deepEqual(c.cmd, ['/bin/sh', '-c', `{ echo "${MARK} $$" > ${PID_FILE}; } 2>/dev/null; ${PLAIN_PATH_SH}exec /usr/bin/timeout -k 3 "$0" /usr/bin/env -u BASH_ENV -u ENV PATH="\${P:-/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin}" /bin/bash --noprofile --norc -c "$1"`,
    '60', "cd '/workspace/app' 2>/dev/null\nls -la", '/usr/local/go/bin:/usr/local/bin:/usr/bin:/bin']);
  assert.deepEqual(c.how, { timeoutMs: 75000, env: ['SLEUTEL_ENV=default', 'FOO=bar', 'PATH=/home/sandbox/bin:/usr/bin'] });
  assert.deepEqual(asked, [NAME]);
  // Only true counts: anything else runs as every command does, with every variable, and nothing is asked of Docker.
  for (const plain of [false, 'true', 1, {}, null]) {
    await r.run(ask({ plain }), aSpec());
    const x = r.commands().pop();
    assert.deepEqual(x.cmd.slice(0, 3), ['sh', '-c', START], JSON.stringify(plain));
    assert.equal(x.cmd.length, 5, JSON.stringify(plain));
    assert.equal(x.how.env.length, 14, JSON.stringify(plain));
  }
  assert.deepEqual(asked, [NAME]);
});

// When Docker does not say (the sandbox went in between, an answer without a PATH), the run takes the folders of Debian.
test('a plain run whose sandbox settings say no PATH looks programs up in the folders of Debian', async () => {
  for (const boxEnv of [async () => { throw new Error('gone'); }, async () => [], async () => null, async () => ['PATH=/home/sandbox/bin:/tmp']]) {
    const r = setup();
    r.run = createRun({ ...r.parts, boxEnv });
    await r.run(ask({ plain: true }), aSpec());
    const [c] = r.commands();
    assert.equal(c.cmd[5], '');
  }
});

// What the shell keeps of that PATH, as the user of the sandbox (nobody here when the tests run as root, who can write
// everywhere): the folders of the image, as the dev image's /usr/local/go/bin, and none the user can write or owns (an
// owner can make a folder writable again), nor one in a folder of which that holds (the user could rename it and make
// it again), nor a name that is not a whole folder or names one of the sandbox's own (/tmp, /proc/self/cwd …).
test('the PATH of a plain run keeps the folders of the image and drops those the sandbox can change', t => {
  const { execFileSync } = require('node:child_process'), fs = require('node:fs'), path = require('node:path');
  const { plainPathOf, plainSh } = createRun;
  const root = process.getuid() === 0, runuser = ['/usr/sbin/runuser', '/sbin/runuser'].find(f => fs.existsSync(f));
  if (root) assert.ok(runuser, 'runuser is needed to run the shell as another user than root');
  const pathOf = (list, sh = PLAIN_PATH_SH) => (root
    ? execFileSync(runuser, ['-u', 'nobody', '--', '/bin/sh', '-c', sh + 'printf %s "$P"', 'sh', '', list], { cwd: '/', env: { PATH: '/usr/bin:/bin' } })
    : execFileSync('/bin/sh', ['-c', sh + 'printf %s "$P"', 'sh', '', list], { cwd: '/', env: { PATH: '/usr/bin:/bin' } })).toString();
  const IMAGE = '/usr/local/go/bin:/usr/lib/postgresql/16/bin:/usr/local/bin:/usr/bin:/bin';
  assert.equal(pathOf(IMAGE), IMAGE);
  assert.equal(pathOf(`/tmp/x:/home/sandbox/bin:.:/usr/../tmp:/proc/self/cwd:/proc/1/root/usr/bin:${IMAGE}`), IMAGE, 'by name');
  // The walk alone (no names cut first), on folders made for it in one only root can write.
  if (root) {
    const base = fs.mkdtempSync('/var/lib/sleutel-plain-test-'); fs.chmodSync(base, 0o755);
    t.after(() => { for (const d of ['own', 'free', '']) try { fs.chmodSync(path.join(base, d), 0o755); } catch {} fs.rmSync(base, { recursive: true, force: true }); });
    const dir = (name, mode, owner) => { const d = path.join(base, name); fs.mkdirSync(d); if (owner) fs.chownSync(d, owner, owner); fs.chmodSync(d, mode); return d; };
    const sys = dir('sys', 0o755), free = dir('free', 0o777), inFree = path.join(free, 'bin'); fs.mkdirSync(inFree); fs.chmodSync(inFree, 0o755);
    const own = dir('own', 0o555, 65534);
    const walk = list => pathOf(list, plainSh(false));
    assert.equal(walk(`${sys}:${IMAGE}`), `${sys}:${IMAGE}`, 'a folder only root can write stays');
    assert.equal(walk(`${free}:${IMAGE}`), IMAGE, 'a folder the user can write');
    assert.equal(walk(`${inFree}:${IMAGE}`), IMAGE, 'a folder in one the user can write');
    assert.equal(walk(`${free}/not-yet`), '', 'a folder that is not there yet, in one the user can write');
    assert.equal(walk(`${own}:${IMAGE}`), IMAGE, 'a folder the user owns, though not writable now');
  }
  // The settings of the sandbox are cut down first, by name (plainPathOf): the home, /workspace, /tmp and the like.
  assert.equal(plainPathOf(['PATH=/home/sandbox/.local/bin:/home/sandbox/.npm-global/bin:/usr/local/go/bin:/usr/lib/postgresql/16/bin:/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin']),
    '/usr/local/go/bin:/usr/lib/postgresql/16/bin:/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin');
  assert.equal(plainPathOf(['PATH=/workspace/bin:/workspace:/tmp/x:/tmp:/var/tmp/y:/dev/shm:/run/user/1000:/home:.:bin::/usr/../home/sandbox:/opt/tool/bin:/opt/tool/bin']), '/opt/tool/bin');
  assert.equal(plainPathOf(['PATH=/home/sandbox/bin']), '');
  // Other spellings of the same folders meet the same rule: they are read as the folder they name.
  assert.equal(plainPathOf(['PATH=//home/sandbox/.local/bin:/usr//bin:/proc/self/root/home/sandbox/bin:/proc/1/cwd:/usr/local/bin/']), '/usr/bin:/usr/local/bin');
  assert.equal(plainPathOf(['HOME=/x', 'PATHS=/opt/a']), '');
  assert.equal(plainPathOf(undefined), '');
  // The shell checks the list again by name too.
  assert.equal(pathOf('/tmp/x:/home/sandbox/bin:.:/usr/../tmp:/usr/bin'), '/usr/bin');
});

// The scripts of an environment run in a login shell (lib/setup.js), where what an earlier command put in ~/.bash_profile
// runs too. A plain run does not start them: a sandbox made or cleaned out for one has them noted as due (bootDue,
// lib/boxes.js and lib/sweep.js). The answer then asks the page to ask first (ask: 'scripts'), and nothing runs; the
// next command that is asked about starts them, and runs when they are ready, as after any start.
test('a kept command in a sandbox whose scripts are due runs nothing and asks to be asked about', async () => {
  const r = setup();
  r.notes.started.set(NAME, { since: 1, booted: false, bootDue: true });
  const a = await r.run(ask({ plain: true, files: [{ name: 'a.txt', b64: 'aGk=' }] }), aSpec());
  assert.deepEqual(a, { ...ABOUT, ask: 'scripts' });
  assert.deepEqual(r.commands(), [], 'nothing ran');
  assert.deepEqual(r.did, ['ensure plain', 'putFiles a.txt'], 'the files went in; the scripts were not started');
  assert.equal(r.notes.started.get(NAME).bootDue, true, 'still due');
});

// An answer that asks the page to ask first does not end the request (the page sends it again after the question), so
// a note on why the sandbox was replaced waits for the answer that does, as after resend.
test('an answer that asks to be asked about leaves the note on why the sandbox was replaced for the next one', async () => {
  const r = setup();
  r.notes.started.set(NAME, { since: 1, booted: false, bootDue: true });
  r.notes.replaced.set(NAME, { reason: 'idle', jobs: [] });
  const a = await r.run(ask({ plain: true }), aSpec());
  assert.equal(a.ask, 'scripts');
  assert.equal('replaced' in a, false);
  const b = await r.run(ask(), aSpec());
  assert.deepEqual(b.replaced, { reason: 'idle', jobs: [] });
});

test('a command that was asked about starts the scripts that are due, and runs when they are ready', async () => {
  const r = setup();
  r.notes.started.set(NAME, { since: 1, booted: false, bootDue: true });
  await r.run(ask(), aSpec());
  assert.deepEqual(r.did.slice(0, 3), ['ensure', 'boot', 'bootState']);
  assert.equal(r.notes.started.get(NAME).bootDue, false);
  assert.equal(r.commands().length, 1);
});

test('a plain run asks the sandbox and its cleaning out to leave the scripts alone', async () => {
  // Cleaned out after the command met a full process table (in runOnce) ...
  const r = setup();
  r.exec.answer('timeout -k 3', { exit: 1, stderr: 'bash: fork: Resource temporarily unavailable\n' }); r.crowded = true;
  r.notes.started.set(NAME, { since: 1, booted: true });
  await r.run(ask({ plain: true }), aSpec());
  assert.deepEqual(r.did.filter(d => /^(ensure|sweep)/.test(d)), ['ensure plain', 'sweep plain']);
  // ... and before it could start (in run).
  const q = setup(); q.crowded = true;
  q.notes.started.set(NAME, { since: 1, booted: true });
  q.run = createRun({ ...q.parts, ensure: async (...a) => { const x = await q.parts.ensure(...a); if (q.did.filter(d => d.startsWith('ensure')).length === 1) throw new Error('exec start failed: fork'); return x; } });
  await q.run(ask({ plain: true }), aSpec());
  assert.deepEqual(q.did.filter(d => /^(ensure|sweep)/.test(d)), ['ensure plain', 'sweep plain', 'ensure plain']);
});

// A command the full process table stopped before it started (timeout itself could not start it: exit 125) runs again
// after the sweep. A plain one whose scripts the sweep left due runs nothing then, and asks to be asked about.
test('a plain command the sweep stopped before it started asks to be asked about when the scripts are due', async () => {
  const r = setup();
  r.exec.answer('timeout -k 3', { exit: 125, stderr: 'timeout: fork: Resource temporarily unavailable\n' }); r.crowded = true;
  r.notes.started.set(NAME, { since: 1, booted: true });
  r.run = createRun({ ...r.parts, sweep: async (name, spec, how = {}) => { r.did.push('sweep'); if (how.plain) Object.assign(r.notes.started.get(name), { booted: false, bootDue: true }); } });
  const a = await r.run(ask({ plain: true }), aSpec());
  assert.deepEqual(a, { ...ABOUT, ask: 'scripts', swept: true });
  assert.equal(r.commands().length, 1, 'it was not run a second time');
});

// A sweep for a plain run leaves the scripts due (sweep.js): the answer says it swept also when it asks to be asked
// about, and one whose command ran (and met the full process table) says the scripts are due, so that the page does not
// tell the model the start script ran again.
test('after a sweep for a plain run, the answer says it swept and that the scripts are due', async () => {
  const markDue = r => createRun({ ...r.parts, sweep: async (name, spec, how = {}) => { r.did.push('sweep'); if (how.plain) Object.assign(r.notes.started.get(name), { booted: false, bootDue: true }); } });
  // Cleaned out before the command could start (run): asked to be asked about, and swept.
  const q = setup(); q.crowded = true;
  q.notes.started.set(NAME, { since: 1, booted: true });
  q.run = createRun({ ...markDue(q) && q.parts, sweep: async (name, spec, how = {}) => { q.did.push('sweep'); if (how.plain) Object.assign(q.notes.started.get(name), { booted: false, bootDue: true }); },
    ensure: async (...a) => { const x = await q.parts.ensure(...a); if (q.did.filter(d => d.startsWith('ensure')).length === 1) throw new Error('exec start failed: fork'); return x; } });
  assert.deepEqual(await q.run(ask({ plain: true }), aSpec()), { ...ABOUT, ask: 'scripts', swept: true });
  // The command ran and met the full process table (runOnce): its answer, swept, with the scripts due.
  const r = setup();
  r.exec.answer('timeout -k 3', { exit: 1, stdout: 'before\n', stderr: 'bash: fork: Resource temporarily unavailable\n' }); r.crowded = true;
  r.notes.started.set(NAME, { since: 1, booted: true });
  r.run = markDue(r);
  const a = await r.run(ask({ plain: true }), aSpec());
  assert.deepEqual([a.exit, a.swept, a.scriptsDue], [1, true, true]);
  // Without a plain run nothing is due afterwards, and nothing says so.
  const n = setup();
  n.exec.answer('timeout -k 3', { exit: 1, stdout: 'before\n', stderr: 'bash: fork: Resource temporarily unavailable\n' }); n.crowded = true;
  n.notes.started.set(NAME, { since: 1, booted: true });
  n.run = markDue(n);
  assert.equal('scriptsDue' in await n.run(ask(), aSpec()), false);
});

test('a command gets a minute when nothing else is asked, never less than a second or more than ten minutes', async () => {
  const r = setup(), limits = [];
  for (const timeout of [undefined, 0, 'soon', 5, '30', 0.2, -5, 600, 601]) { await r.run(ask({ timeout }), aSpec()); const c = r.commands().pop(); limits.push([c.cmd[3], c.how.timeoutMs]); }
  assert.deepEqual(limits, [['60', 75000], ['60', 75000], ['60', 75000], ['5', 20000], ['30', 45000], ['1', 16000], ['1', 16000], ['600', 615000], ['600', 615000]]);
});

test('the command starts in the start folder of the environment', async () => {
  const r = setup();
  await r.run(ask({ command: 'make test' }), aSpec({ workdir: '/workspace/app' }));
  await r.run(ask({ command: 42 }), aSpec());
  assert.deepEqual(r.commands().map(c => c.cmd[4]), ["cd '/workspace/app' 2>/dev/null\nmake test", '42']);
});

test('a command that ran out of time says so', async () => {
  const r = setup();
  r.exec.answer('timeout -k 3', { exit: 124, stdout: 'half' }, 1);
  assert.deepEqual(await r.run(ask(), aSpec()), { ...ABOUT, stdout: 'half', stderr: '', exit: 124, timedOut: true, cut: false, ms: 0, files: [] });
  r.exec.answer('timeout -k 3', { exit: null, late: true, cut: true }, 1);         // the sandbox did not even answer in time
  assert.deepEqual(await r.run(ask(), aSpec()), { ...ABOUT, stdout: '', stderr: '', exit: 124, timedOut: true, cut: true, ms: 0, files: [] });
  r.exec.answer('timeout -k 3', { exit: 3 }, 1);
  assert.deepEqual(await r.run(ask(), aSpec()), { ...ABOUT, stdout: '', stderr: '', exit: 3, timedOut: false, cut: false, ms: 0, files: [] });
});

// "timeout -k 3" kills a command that ignores TERM three seconds after its time; the page then told the model that
// the program needed more memory than the sandbox has.
test('a command that was killed because it did not stop when its time was up ran out of time; one killed before did not', async () => {
  const r = setup(), spec = aSpec();
  r.exec.answer('timeout -k 3', () => { r.clock.tick(63000); return { exit: 137 }; }, 1);
  assert.deepEqual(await r.run(ask(), spec), { ...ABOUT, stdout: '', stderr: '', exit: 137, timedOut: true, cut: false, ms: 63000, files: [] });
  r.exec.answer('timeout -k 3', () => { r.clock.tick(5000); return { exit: 137 }; }, 1);
  const r2 = await r.run(ask({ timeout: 10 }), spec);
  assert.deepEqual([r2.exit, r2.timedOut], [137, false], 'killed for its memory after five of its ten seconds');
});

test('files that came along are put in the sandbox before the command; when the files it left cannot be listed, there are none', async () => {
  const r = setup(); r.out = new Error('the sandbox does not answer');
  const answer = await r.run(ask({ files: [{ name: 'a.csv', b64: 'YQ==' }, { name: 'b.csv', b64: 'Yg==' }] }), aSpec());
  assert.deepEqual(r.did, ['ensure', 'putFiles a.csv,b.csv', 'outFiles']);
  assert.deepEqual(answer.files, []);
  r.did.length = 0; await r.run(ask({ files: [] }), aSpec());
  assert.deepEqual(r.did, ['ensure', 'outFiles'], 'an empty list is nothing to put');
});

// The files that came along take memory of the runner until they are in the sandbox; the next request with files
// waits for that (http.js). So they are let go of at once, also while the command still has to run.
test('once the files that came along are in the sandbox, they are let go of and the request says so', async () => {
  const r = setup(), b = ask({ files: [{ name: 'a.csv', b64: 'YQ==' }] }), told = [];
  r.exec.answer('timeout -k 3', () => { told.push(['the command runs', b.files]); return {}; });
  await r.run(b, aSpec(), { gone: false, stop: null, filesIn: () => told.push(['the files are in', b.files]) });
  assert.deepEqual(told, [['the files are in', null], ['the command runs', null]]);
  const none = ask(), also = [];
  await r.run(none, aSpec(), { gone: false, stop: null, filesIn: () => also.push('in') });
  assert.deepEqual(also, ['in'], 'a request without files is done with them at once');
});

test('files the page left out because it sent them before, to a workspace that is gone by now, are asked for again', async () => {
  const r = setup();
  assert.deepEqual(await r.run(ask({ has: 2, gen: 'files-0' }), aSpec()), { ...ABOUT, resend: true });
  assert.deepEqual(await r.run(ask({ has: '1' }), aSpec()), { ...ABOUT, resend: true }, 'a page that does not say which workspace it knew');
  assert.deepEqual([r.did, r.exec.calls], [['ensure', 'ensure'], []], 'nothing was run');
  assert.equal((await r.run(ask({ has: 2, gen: 'files-1' }), aSpec())).exit, 0, 'the workspace is the one the page knows');
  assert.equal((await r.run(ask({ has: 0, gen: 'files-0' }), aSpec())).exit, 0, 'nothing was left out');
});

/* ---------------- the scripts of the environment come first ---------------- */

// The sandbox was started just now: its scripts have not been seen ready yet.
const fresh = r => { r.notes.started.set(NAME, { since: r.clock(), booted: false }); return r.notes.started.get(NAME); };

test('files that could not be put in do not stop the command; every answer says so, and that they are not in', async () => {
  const r = setup(), files = [{ name: 'a.csv', b64: 'YQ==' }];
  r.missed = 'The files that came along with this command could not be put in /workspace/data: a file of that name is in the way of the folder.';
  const a = await r.run(ask({ files }), aSpec());
  assert.deepEqual([a.exit, a.filesIn, a.notes], [0, false, [r.missed]]);
  assert.equal(r.commands().length, 1, 'the command ran');
  const s = setup(), st = fresh(s);                                                   // the scripts of the environment still run
  s.missed = r.missed; s.boot = { state: 'running', log: '' }; s.afterWait = { state: 'running', log: 'installing' }; s.waited = 20000;
  assert.deepEqual(await s.run(ask({ files }), aSpec()), { ...ABOUT, filesIn: false, notes: [r.missed], setup: 'running', log: 'installing' });
  assert.equal(st.booted, false);
});

test('what listing the files in /workspace/out has to say comes along with the answer', async () => {
  const r = setup();
  r.outNote = 'Files left in /workspace/out cannot be offered for download: a file of that name is in the way of the folder.';
  const a = await r.run(ask(), aSpec());
  assert.deepEqual([a.files, a.notes, 'filesIn' in a], [[], [r.outNote], false]);
  r.missed = 'Some files could not be put in.'; r.outNote = 'And none can come out.';
  assert.deepEqual((await r.run(ask({ files: [{ name: 'a.csv', b64: 'YQ==' }] }), aSpec())).notes, ['Some files could not be put in.', 'And none can come out.']);
});

test('a sandbox whose scripts are ready runs the command, and is not asked about them again', async () => {
  const r = setup(), st = fresh(r);
  assert.equal((await r.run(ask(), aSpec())).exit, 0);
  assert.deepEqual([r.did, st.booted], [['ensure', 'bootState', 'outFiles'], true]);
  r.did.length = 0; await r.run(ask(), aSpec());
  assert.deepEqual(r.did, ['ensure', 'outFiles']);
});

test('while the scripts run, the command waits for them for twenty seconds and is then left for the next request', async () => {
  const r = setup(), st = fresh(r);
  r.boot = { state: 'running', log: 'installing' }; r.afterWait = { state: 'running', log: 'installing more' }; r.waited = 20000;
  assert.deepEqual(await r.run(ask(), aSpec()), { ...ABOUT, setup: 'running', log: 'installing more' });
  assert.deepEqual([r.did, r.exec.calls, st.booted], [['ensure', 'bootState', 'waitBoot 20000'], [], false]);
  assert.equal(r.notes.lastUse.get(NAME), r.clock(), 'waiting counts as using the sandbox');
});

test('when the scripts get ready during the wait, the command runs if it still fits in the request', async () => {
  const r = setup(); fresh(r);
  r.boot = { state: 'running', log: '' }; r.afterWait = { state: 'ok', log: 'done' }; r.waited = 5000;
  assert.equal((await r.run(ask({ timeout: 80 }), aSpec())).exit, 0, '5 seconds of waiting and 80 for the command: 85 is the most');
  const s = setup(), st = fresh(s);
  s.boot = { state: 'running', log: '' }; s.afterWait = { state: 'ok', log: 'done' }; s.waited = 5001;
  assert.deepEqual(await s.run(ask({ timeout: 80 }), aSpec()), { ...ABOUT, setup: 'ready', log: 'done' }, 'the page asks again, and then it runs');
  assert.deepEqual([s.exec.calls, st.booted], [[], false]);
});

test('the time a request may take counts from when it came in, so also the time it waited for its turn', async () => {
  const r = setup(); fresh(r);
  r.boot = { state: 'running', log: '' }; r.afterWait = { state: 'ok', log: 'done' }; r.waited = 5000;
  const ctl = { gone: false, stop: null, came: r.clock() - 15000 };                  // it waited 15 seconds for another command
  assert.deepEqual(await r.run(ask({ timeout: 70 }), aSpec(), ctl), { ...ABOUT, setup: 'ready', log: 'done' }, '15 + 5 + 70 is more than 85');
  assert.deepEqual(r.exec.calls, []);
});

test('scripts that failed are reported once, with their exit code and what they wrote; after that commands run', async () => {
  const r = setup(), st = fresh(r);
  r.boot = { state: 'failed', code: 2, log: 'pip: no such package', told: false };
  assert.deepEqual(await r.run(ask(), aSpec()), { ...ABOUT, setup: 'failed', code: 2, log: 'pip: no such package' });
  assert.deepEqual(r.exec.calls.map(c => [c.name, c.cmd]), [[NAME, ['touch', '/tmp/.sleutel/boot.told']]], 'the sandbox remembers that it was told');
  assert.equal(st.booted, false);
  r.boot = { ...r.boot, told: true }; r.exec.forget();
  assert.equal((await r.run(ask(), aSpec())).exit, 0);
  assert.equal(st.booted, true);

  const s = setup(); fresh(s);                                  // they failed while the command waited for them
  s.boot = { state: 'running', log: '' }; s.afterWait = { state: 'failed', code: 1, log: 'no', told: false }; s.waited = 3000;
  assert.deepEqual(await s.run(ask(), aSpec()), { ...ABOUT, setup: 'failed', code: 1, log: 'no' });
});

test('with the limited network, what the scripts could not reach comes with the news about them', async () => {
  const web = aSpec({ id: 'web', net: 'limited', hosts: ['example.com'] }), name = boxName(ANN, web, 'chat-1'), about = { ...ABOUT, box: name, env: 'web' };
  const r = setup(); r.notes.started.set(name, { since: r.clock(), booted: false });
  r.egress.refused.push({ name, at: r.clock() - 1, host: 'before.example' }, { name, at: r.clock(), host: 'pypi.org' }, { name: NAME, at: r.clock(), host: 'other-sandbox.example' });
  r.boot = { state: 'failed', code: 1, log: 'could not resolve', told: false };
  assert.deepEqual(await r.run(ask(), web), { ...about, setup: 'failed', code: 1, log: 'could not resolve', blocked: ['pypi.org'] });
  r.boot = { state: 'running', log: '' }; r.afterWait = { state: 'running', log: 'still' };
  assert.deepEqual(await r.run(ask(), web), { ...about, setup: 'running', log: 'still', blocked: ['pypi.org'] });
});

/* ---------------- what the answer adds ---------------- */

test('with the limited network, the answer names what the proxy refused while the command ran', async () => {
  const web = aSpec({ id: 'web', net: 'limited', hosts: ['example.com'] }), name = boxName(ANN, web, 'chat-1');
  const r = setup();
  r.egress.refused.push({ name, at: r.clock() - 1, host: 'earlier.example' });
  r.exec.answer('timeout -k 3', () => { r.clock.tick(10); r.egress.refused.push({ name, at: r.clock(), host: 'evil.example' }); return { exit: 6 }; });
  assert.deepEqual((await r.run(ask(), web)).blocked, ['evil.example']);
  assert.equal('blocked' in await r.run(ask(), aSpec({ net: 'open' })), false, 'the other networks have no proxy that refuses');
});

test('with a workspace on disk, the answer says where it stands', async () => {
  const r = setup(), disk = aSpec({ id: 'work', storage: 'disk', diskMb: 2048 }), name = boxName(ANN, disk, 'chat-1');
  r.notes.disks.set(name, { quota: 2048, used: 300, killed: '' });
  const answer = await r.run(ask(), disk);
  assert.deepEqual(answer.disk, { usedMb: 300, limitMb: 2048 });
  assert.deepEqual(r.did, ['ensure', 'diskReport', 'outFiles']);
  assert.equal('disk' in await r.run(ask(), aSpec()), false);
});

test('a command that was stopped because of the disk ends with 137, not as one that ran out of time, and lists no files', async () => {
  const r = setup(), disk = aSpec({ id: 'work', storage: 'disk', diskMb: 2048 }), name = boxName(ANN, disk, 'chat-1'), w = { quota: 2048, used: 2300, killed: '' };
  r.notes.disks.set(name, w);
  r.exec.answer('timeout -k 3', () => { w.killed = 'quota'; return { exit: null, late: true }; });
  const answer = await r.run(ask(), disk);
  assert.deepEqual([answer.exit, answer.timedOut, answer.files, answer.disk], [137, false, [], { usedMb: 2300, limitMb: 2048 }]);
  assert.deepEqual(r.did, ['ensure', 'diskReport']);
});

test('when the sandbox was stopped because of the disk before the command could start, the user hears why', async () => {
  const r = setup(), disk = aSpec({ id: 'work', storage: 'disk', diskMb: 2048 }), name = boxName(ANN, disk, 'chat-1');
  r.notes.disks.set(name, { quota: 2048, used: 2300, killed: 'quota' });
  r.ensure = () => { throw new Error('exec start failed 409'); };
  await refused(r.run(ask(), disk), 507, 'The sandbox was stopped because its workspace went over the disk limit. The files in it are kept.');
  assert.deepEqual(r.did, ['ensure'], 'it is not looked at for another reason');
});

/* ---------------- extra software ---------------- */

test('an environment with extra software waits for its image, and says how installing goes', async () => {
  const r = setup(), spec = aSpec({ id: 'tools', build: { apt: ['jq'], pip: [], npm: [], hash: 'h' } });
  r.built = { state: 'running', log: 'Unpacking jq' };
  assert.deepEqual(await r.run(ask(), spec), { env: 'tools', step: 'image', setup: 'running', log: 'Unpacking jq' });
  r.built = { state: 'waiting', log: '' };
  assert.deepEqual(await r.run(ask(), spec), { env: 'tools', step: 'image', setup: 'running', log: '' });
  r.built = { state: 'failed', code: 100, log: 'E: Unable to locate package' };
  assert.deepEqual(await r.run(ask(), spec), { env: 'tools', step: 'image', setup: 'failed', code: 100, log: 'E: Unable to locate package' });
  assert.deepEqual(r.did, ['builtReady', 'builtReady', 'builtReady'], 'no sandbox is made before its image is there');
  r.built = null;
  assert.equal((await r.run(ask(), spec)).exit, 0);
  r.did.length = 0; await r.run(ask(), aSpec());
  assert.deepEqual(r.did, ['ensure', 'outFiles'], 'without extra software there is nothing to ask');
});

// The line of installations counts per user (software.js).
test('the image is asked for on behalf of the user who sent the command', async () => {
  const r = setup(), spec = aSpec({ id: 'tools', build: { apt: ['jq'], pip: [], npm: [], hash: 'h' } });
  r.built = { state: 'running', log: '' };
  await r.run(ask(), spec); await r.run(ask({ owner: 'bbbbbbbb2222' }), spec);
  assert.deepEqual(r.builtFor, [['tools', ANN], ['tools', 'bbbbbbbb2222']]);
});

test('software that waits for its turn: the answer says its place in the line', async () => {
  const r = setup(), spec = aSpec({ id: 'tools', build: { apt: ['jq'], pip: [], npm: [], hash: 'h' } });
  r.built = { state: 'waiting', place: 3, log: 'Waiting until the software of other environments is installed. This one is number 3 in line.' };
  assert.deepEqual(await r.run(ask(), spec), { env: 'tools', step: 'image', setup: 'running', place: 3, log: 'Waiting until the software of other environments is installed. This one is number 3 in line.' });
  r.built = { state: 'running', log: 'Unpacking jq' };
  assert.equal('place' in await r.run(ask(), spec), false, 'once it is being installed there is no line');
});

/* ---------------- why the sandbox was replaced ---------------- */

// A note as boxes.js and cleanup.js leave it in notes.replaced.
const note = (reason, jobs = []) => ({ reason, jobs, at: 0, idleMin: 60 });

test('the first answer after the sandbox of a chat was removed or made again says why, once', async () => {
  const r = setup();
  r.notes.replaced.set(NAME, note('room', ['web', 'build']));
  assert.deepEqual(await r.run(ask(), aSpec()), { ...ABOUT, stdout: '', stderr: '', exit: 0, timedOut: false, cut: false, ms: 0, files: [], replaced: { reason: 'room', jobs: ['web', 'build'] } });
  assert.equal(r.notes.replaced.has(NAME), false, 'then it is forgotten');
  assert.equal('replaced' in await r.run(ask(), aSpec()), false, 'the next answer does not say it again');
});

test('every reason is told as it was noted', async () => {
  for (const reason of ['room', 'settings', 'idle', 'disk', 'gone']) {
    const r = setup();
    r.notes.replaced.set(NAME, note(reason, reason === 'settings' ? ['web'] : []));
    assert.deepEqual((await r.run(ask(), aSpec())).replaced, { reason, jobs: reason === 'settings' ? ['web'] : [] }, reason);
  }
});

test('a sandbox made again for this very command says so in the answer to it', async () => {
  const r = setup();
  r.ensure = () => { r.notes.replaced.set(NAME, note('settings', ['web'])); };     // boxes.js: a setting changed
  assert.deepEqual((await r.run(ask(), aSpec())).replaced, { reason: 'settings', jobs: ['web'] });
  r.ensure = null;
  assert.equal('replaced' in await r.run(ask(), aSpec()), false);
});

// After these answers the page asks again at once and keeps only the last answer (web/app/sandbox/tool.js,
// terminal.js): a note on one of them would never be seen.
test('answers that do not end the request leave the note for the one that does: files asked for again, scripts still running or just ready', async () => {
  const r = setup();
  r.notes.replaced.set(NAME, note('idle'));
  assert.deepEqual(await r.run(ask({ has: 2, gen: 'files-0' }), aSpec()), { ...ABOUT, resend: true });
  assert.deepEqual((await r.run(ask({ has: 2, gen: 'files-1' }), aSpec())).replaced, { reason: 'idle', jobs: [] }, 'the page sent the files again: the command ran');
  const s = setup(); fresh(s);
  s.notes.replaced.set(NAME, note('room', ['web']));
  s.boot = { state: 'running', log: '' }; s.afterWait = { state: 'running', log: 'installing' }; s.waited = 20000;
  assert.deepEqual(await s.run(ask(), aSpec()), { ...ABOUT, setup: 'running', log: 'installing' });
  s.afterWait = { state: 'ok', log: 'done' }; s.waited = 5001;
  assert.deepEqual(await s.run(ask({ timeout: 80 }), aSpec()), { ...ABOUT, setup: 'ready', log: 'done' });
  s.boot = { state: 'ok', log: 'done' };
  assert.deepEqual((await s.run(ask(), aSpec())).replaced, { reason: 'room', jobs: ['web'] }, 'the command ran: its answer ends the request');
  assert.equal('replaced' in await s.run(ask(), aSpec()), false);
});

test('scripts that failed end the request: that answer carries the note', async () => {
  const r = setup(); fresh(r);
  r.notes.replaced.set(NAME, note('settings', ['web']));
  r.boot = { state: 'failed', code: 2, log: 'pip: no such package', told: false };
  assert.deepEqual(await r.run(ask(), aSpec()), { ...ABOUT, setup: 'failed', code: 2, log: 'pip: no such package', replaced: { reason: 'settings', jobs: ['web'] } });
  assert.equal(r.notes.replaced.has(NAME), false);
});

test('an answer that does not come from the sandbox leaves the note for the next one: the image is still being installed, or the request failed', async () => {
  const r = setup(), tools = aSpec({ id: 'tools', build: { apt: ['jq'], pip: [], npm: [], hash: 'h' } }), name = boxName(ANN, tools, 'chat-1');
  r.notes.replaced.set(name, note('room'));
  r.built = { state: 'waiting', place: 1, log: '' };
  assert.equal('replaced' in await r.run(ask(), tools), false);
  r.built = null; r.ensure = () => { throw fail(503, 'The server has no memory left for another sandbox right now. Try again in a few minutes.'); };
  await assert.rejects(r.run(ask(), tools), { code: 503 });
  assert.equal(r.notes.replaced.has(name), true);
  r.ensure = null;
  assert.deepEqual((await r.run(ask(), tools)).replaced, { reason: 'room', jobs: [] });
});

test('an answer the caller left before it came tells nobody: the note waits for the next one', async () => {
  const r = setup(), ctl = { gone: false, stop: null };
  r.notes.replaced.set(NAME, note('room', ['web']));
  let end; r.exec.answer('timeout -k 3', () => new Promise(done => { end = done; }), 1);
  const running = r.run(ask({ command: 'sleep 600' }), aSpec(), ctl);
  await settle();
  ctl.gone = true; ctl.stop(); end({ exit: 143 });                                  // the user pressed Stop: the page does not wait for this answer
  assert.equal('replaced' in await running, false);
  assert.deepEqual((await r.run(ask(), aSpec())).replaced, { reason: 'room', jobs: ['web'] });
});

// The chats of a user that pick a shared environment have one sandbox (boxes.js): its note goes to the first of them
// that runs a command there, also with jobs that another of those chats started.
test('a shared environment: the note goes to the first chat of its user that runs a command there, once', async () => {
  const r = setup(), shared = aSpec({ id: 'work', scope: 'shared' }), name = boxName(ANN, shared, 'chat-1');
  r.notes.replaced.set(name, note('room', ['started-by-chat-1']));
  assert.deepEqual((await r.run(ask({ session: 'chat-2' }), shared)).replaced, { reason: 'room', jobs: ['started-by-chat-1'] });
  assert.equal('replaced' in await r.run(ask({ session: 'chat-1' }), shared), false);
});

test('a note about one sandbox never goes with the answer of another', async () => {
  const r = setup(), other = boxName(ANN, aSpec(), 'chat-2');
  r.notes.replaced.set(other, note('room'));
  assert.equal('replaced' in await r.run(ask(), aSpec()), false);
  assert.equal('replaced' in await r.run(ask({ owner: 'bbbbbbbb2222', session: 'chat-2' }), aSpec()), false, 'nor with that of the same chat of somebody else');
  assert.deepEqual((await r.run(ask({ session: 'chat-2' }), aSpec())).replaced, { reason: 'room', jobs: [] });
});

/* ---------------- stopping ---------------- */

test('a caller who left before the command started gets no command', async () => {
  const r = setup();
  await refused(r.run(ask(), aSpec(), { gone: true, stop: null }), 499, 'The request was cancelled.');
  assert.deepEqual(r.did, [], 'not even a sandbox is made');
  const ctl = { gone: false, stop: null };
  r.ensure = () => { ctl.gone = true; };                        // left while the sandbox was being made
  await refused(r.run(ask(), aSpec(), ctl), 499, 'The request was cancelled.');
  assert.deepEqual([r.did, r.exec.calls], [['ensure'], []]);
});

test('while the command runs it can be stopped: the whole group of its shell gets the signal, once', async () => {
  const r = setup(), ctl = { gone: false, stop: null };
  let end; r.exec.answer('timeout -k 3', () => new Promise(done => { end = done; }));
  const running = r.run(ask({ command: 'sleep 600' }), aSpec(), ctl);
  await settle();
  assert.equal(typeof ctl.stop, 'function');
  const stop = ctl.stop; stop();
  assert.equal(ctl.stop, null, 'it cannot be stopped twice');
  assert.deepEqual(r.exec.calls.slice(1).map(c => [c.name, c.cmd, c.how]), [[NAME, ['sh', '-c', STOP, '_', PID_FILE, MARK], { limit: 256, timeoutMs: 15000 }]]);
  end({ exit: 143 });
  assert.equal((await running).exit, 143);
  assert.equal(ctl.stop, null);
});

test('after the command there is nothing left to stop, also when it failed', async () => {
  const r = setup(), ctl = { gone: false, stop: null };
  await r.run(ask(), aSpec(), ctl);
  assert.equal(ctl.stop, null);
  r.exec.answer('timeout -k 3', new Error('exec start failed 500'));
  await assert.rejects(r.run(ask(), aSpec(), ctl), /exec start failed 500/);
  assert.equal(ctl.stop, null);
  r.exec.answer('sh -c i=0', new Error('the sandbox is gone'));                     // a stop that fails is nobody's problem
  let end; r.exec.answer('timeout -k 3', () => new Promise(done => { end = done; }));
  const running = r.run(ask(), aSpec(), ctl); await settle();
  ctl.stop(); await settle(); end({}); await running;
});

/* ---------------- a sandbox that is out of processes ---------------- */

const NO_FORK = 'bash: fork: retry: Resource temporarily unavailable\n';

test('a command that could not start because the sandbox is out of processes: the sandbox is cleaned out and the command runs again', async () => {
  const r = setup(); r.crowded = true;
  r.exec.answer('timeout -k 3', { exit: 125, stderr: NO_FORK }, 1);
  const answer = await r.run(ask(), aSpec());
  assert.deepEqual(r.did, ['ensure', 'crowded', 'sweep', 'outFiles']);
  assert.equal(r.commands().length, 2);
  assert.deepEqual([answer.exit, answer.stderr, answer.swept], [0, '', true]);
});

test('a command that did start is not run a second time, but the sandbox is cleaned out and the answer says so', async () => {
  const r = setup(); r.crowded = true;
  r.exec.answer('timeout -k 3', { exit: 1, stdout: 'step 1 done\n', stderr: NO_FORK });
  const answer = await r.run(ask(), aSpec());
  assert.equal(r.commands().length, 1);
  assert.deepEqual([answer.exit, answer.stdout, answer.swept], [1, 'step 1 done\n', true]);
  r.exec.forget(); r.exec.answer('timeout -k 3', { exit: 125, stdout: 'it wrote something', stderr: NO_FORK });
  await r.run(ask(), aSpec());
  assert.equal(r.commands().length, 1, '"timeout" could not start it, but something was written: not again');
  r.exec.forget(); r.exec.answer('timeout -k 3', { exit: 125, stderr: 'fork: Cannot allocate memory' });
  const ctl = { gone: false, stop: null }, sweep = r.did.length;
  r.exec.answer('timeout -k 3', () => { ctl.gone = true; return { exit: 125, stderr: NO_FORK }; }, 1);
  await r.run(ask(), aSpec(), ctl);
  assert.equal(r.commands().length, 1, 'nobody waits for the answer any more');
  assert.deepEqual(r.did.slice(sweep), ['ensure', 'crowded', 'sweep', 'outFiles']);
});

test('an error about processes in a sandbox that is not full is the business of the command', async () => {
  const r = setup();
  r.exec.answer('timeout -k 3', { exit: 1, stderr: NO_FORK });
  const answer = await r.run(ask(), aSpec());
  assert.deepEqual(r.did, ['ensure', 'crowded', 'outFiles']);
  assert.equal('swept' in answer, false);
  r.did.length = 0; r.crowded = true;
  for (const what of [{ exit: 0, stderr: NO_FORK }, { exit: 1, stderr: 'fork you' }, { exit: 1, stderr: 'Resource temporarily unavailable' }]) { r.exec.answer('timeout -k 3', what, 1); await r.run(ask(), aSpec()); }
  assert.ok(!r.did.includes('crowded'), 'only asked when the command failed and wrote that it could not start a process');
});

test('when the sandbox could not even be prepared because it is out of processes, it is cleaned out and everything is tried once more', async () => {
  const r = setup(); r.crowded = true;
  let failures = 1; r.ensure = () => { if (failures-- > 0) throw new Error('exec start failed 500'); };
  const answer = await r.run(ask(), aSpec());
  assert.deepEqual(r.did, ['ensure', 'crowded', 'sweep', 'ensure', 'outFiles']);
  assert.deepEqual([answer.exit, answer.swept], [0, true]);
  failures = 2; r.did.length = 0;
  await assert.rejects(r.run(ask(), aSpec()), /exec start failed 500/);
  assert.deepEqual(r.did, ['ensure', 'crowded', 'sweep', 'ensure'], 'only once');
});

test('an error that is an answer for the user, or one in a sandbox that is not full, goes to the user as it is', async () => {
  const r = setup(); r.crowded = true;
  r.ensure = () => { throw fail(429, 'All 3 of your sandboxes are running a command. Wait for one to finish.'); };
  await refused(r.run(ask(), aSpec()), 429, 'All 3 of your sandboxes are running a command. Wait for one to finish.');
  assert.deepEqual(r.did, ['ensure']);
  r.crowded = false; r.did.length = 0; r.ensure = () => { throw new Error('docker: 500 no space left on device'); };
  await assert.rejects(r.run(ask(), aSpec()), /no space left on device/);
  assert.deepEqual(r.did, ['ensure', 'crowded']);
});
