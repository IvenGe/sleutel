'use strict';
// Why a sandbox was replaced, from the moment it goes to the answer that tells it: the real parts that remove and
// make sandboxes (boxes.js), the clean-up (cleanup.js) and the run of a command (run.js), on a Docker and sandbox
// shells that are fakes. Every kind of removal is told once, by the answer that ends the next request of the chat of
// that sandbox. A removal the user asked for herself is not told.
const test = require('node:test');
const assert = require('node:assert/strict');
const createBoxes = require('../../lib/boxes');
const createCleanup = require('../../lib/cleanup');
const createContainer = require('../../lib/container');
const createDisk = require('../../lib/disk');
const createInventory = require('../../lib/inventory');
const createNets = require('../../lib/nets');
const createNotes = require('../../lib/notes');
const createQueue = require('../../lib/queue');
const createRun = require('../../lib/run');
const createStorage = require('../../lib/storage');
const { boxName } = require('../../lib/sandbox');
const { fakeClock, endlessSleep, fakeLog, fakeDocker, fakeExec, fakeEgress, aSpec, settle } = require('./fakes');

const ANN = 'aaaaaaaa1111', MIN = 60000;
// How the runner asks a sandbox which background jobs of the "job" helper still run in it (boxes.js), and whether
// something still works in it (cleanup.js).
const JOBS = 'p in /tmp/.jobs/*.pid', ACTIVE = 'boot.pid /tmp/.jobs';
// A promise that ends when the test says so: hold().go().
const hold = () => { let go; const p = new Promise(done => { go = done; }); return Object.assign(p, { go }); };
// A runner: its parts put together as runner.js does, with what the tests do not look at left out. A second one on
// the same Docker and clock is the runner after a restart: it remembers nothing. r.free: what the server's disk has
// left, in MB; r.du: what a workspace on disk holds, in MB, as du says. The waits of the watch on workspaces never
// end: what they wait for (a measurement, a container that stops) is there at once. r.boot: how the scripts of a
// sandbox stand the next times they are asked about (then 'ok'). r.slow[name]: the command in that sandbox runs until
// the test lets this promise end. r.removed: every container that was removed, with whether a command was waiting
// for it or running in it then.
function setup({ MAX_PER_USER = 3, docker, clock = fakeClock() } = {}) {
  docker = docker || fakeDocker({ clock });
  const notes = createNotes(), egress = fakeEgress(), r = { clock, docker, notes, free: 50000, du: 10, boot: [], slow: {}, removed: [] };
  const { queued, busy } = createQueue({ sleep: endlessSleep() }), running = new Set();
  const logged = (method, path, ...more) => {
    const box = /^\/containers\/(sbx-[0-9a-f]{20})$/.exec(path.split('?')[0]);
    if (method === 'DELETE' && box) r.removed.push({ name: box[1], busy: busy.has(box[1]), running: running.has(box[1]) });
    return docker(method, path, ...more);
  };
  const exec = fakeExec().answer('du -sxm', () => ({ stdout: `${r.du}\t/workspace\n0\t/home/sandbox\n0\t/var/tmp\n` })).answer('/tmp/.jobs/', { exit: 1 })
    .answer('timeout -k 3', async c => { running.add(c.name); try { await r.slow[c.name]; return {}; } finally { running.delete(c.name); } });
  const { list, volumes } = createInventory({ docker: logged }), freeMb = () => r.free;
  const nets = createNets({ ALLOW_OPEN: true, NET: 'sleutel_sandbox', egress });
  const disk = createDisk({ docker: logged, exec, volumes, freeMb, busy, ...notes, MAX_USER_DISK: 30720, MAX_STORED: 8, MIN_FREE: 5120, clock, sleep: endlessSleep(), log: fakeLog() });
  const stores = createStorage({ docker: logged, freeMb, makeVolumes: disk.makeVolumes, armDisk: disk.armDisk, MAX_DISK: 10240 });
  const boxes = createBoxes({ docker: logged, exec, list, volumes, memLimits: async () => ({ one: 4096, total: 9600 }), nets, stores, boxConfig: createContainer({ nets, stores }),
    boot: async () => {}, egress, busy, ...notes, MAX_PER_USER, MEM: 512, clock });
  const boot = async () => ({ state: r.boot.length ? r.boot.shift() : 'ok', log: '' });
  const run = createRun({ exec, ensure: boxes.ensure, builtReady: async () => null, bootState: boot, waitBoot: boot,
    putFiles: async () => '', outFiles: async () => ({ files: [] }), diskReport: disk.diskReport, diskWhy: disk.diskWhy, crowded: async () => false, sweep: async () => {},
    nets, userEnv: () => [], disks: notes.disks, started: notes.started, lastUse: notes.lastUse, replaced: notes.replaced, clock, randomHex: n => 'ab'.repeat(n) });
  r.reap = createCleanup({ docker: logged, exec, list, volumes, removeBox: boxes.removeBox, forget: boxes.forget, armDisk: disk.armDisk, tidySoftware: async () => {}, egress, busy, ...notes,
    IDLE_MIN: 60, JOB_MAX_MIN: 120, clock });
  // A command of Ann in one of her chats, one at a time per sandbox as routes.js runs it. more: more of the request.
  r.ask = (session, spec = aSpec(), more = {}) => queued(boxName(ANN, spec, session), () => run({ owner: ANN, session, command: 'echo hi', ...more }, spec, { gone: false, stop: null, came: clock() }));
  // The same, and it takes a second.
  r.cmd = async (session, spec = aSpec()) => { const a = await r.ask(session, spec); clock.tick(1000); return a; };
  // A command as the page sends it (web/app/sandbox/tool.js): files that went along once are left out, and sent
  // again when the server asks for them (resend); while the scripts of the environment run or have just become
  // ready, it asks again. Only the last answer reaches the chat: final. answers: all of them.
  const pages = new Map();
  r.page = async (session, spec = aSpec(), files = []) => {
    const key = session + '|' + spec.id, known = pages.get(key) || { gen: '', sigs: new Set() }, answers = [];
    for (let again = 0; ;) {
      const send = files.filter(f => !known.sigs.has(f));
      const a = await r.ask(session, spec, { files: send.map(name => ({ name, b64: 'eA==' })), ...(known.gen && known.sigs.size ? { gen: known.gen, has: known.sigs.size } : {}) });
      answers.push(a); clock.tick(500);
      if (a.resend) { if (again++ >= 2) throw new Error('the sandbox was replaced while the command was on its way'); known.gen = a.gen; known.sigs.clear(); continue; }
      if (a.filesIn !== false) send.forEach(f => known.sigs.add(f));
      known.gen = a.gen; pages.set(key, known);
      if (a.setup !== 'running' && a.setup !== 'ready') return { final: a, answers };
    }
  };
  return Object.assign(r, { exec, busy, stop: boxes.stop, name: (session, spec = aSpec()) => boxName(ANN, spec, session) });
}

test('made room: the chat whose sandbox went hears why with its next answer, and which of its jobs stopped; once', async () => {
  const r = setup({ MAX_PER_USER: 2 });
  r.exec.answer(JOBS, c => ({ stdout: c.name === r.name('chat-1') ? 'web\n' : '' }));
  await r.cmd('chat-1'); await r.cmd('chat-2');
  const third = await r.cmd('chat-3');                                       // chat-1 was unused longest: its sandbox goes
  assert.equal(r.docker.containers.has(r.name('chat-1')), false);
  assert.equal('replaced' in third, false, 'the chat that needed the room has nothing to hear');
  assert.deepEqual((await r.cmd('chat-1')).replaced, { reason: 'room', jobs: ['web'] });
  assert.equal('replaced' in await r.cmd('chat-1'), false, 'and the answer after it says nothing');
  assert.deepEqual((await r.cmd('chat-2')).replaced, { reason: 'room', jobs: [] }, 'chat-1 coming back made room in its turn');
});

test('settings changed: the answer to the command that made the sandbox again says so, with the jobs it stopped; once', async () => {
  const r = setup();
  r.exec.answer(JOBS, { stdout: 'web\nbuild\n' });
  await r.cmd('chat-1');
  const bigger = aSpec({ memMb: 1024, hash: 'spec-2' });
  assert.deepEqual((await r.cmd('chat-1', bigger)).replaced, { reason: 'settings', jobs: ['web', 'build'] });
  assert.equal('replaced' in await r.cmd('chat-1', bigger), false);
});

test('idle: a sandbox the clean-up removed is told by the next answer to its chat; once', async () => {
  const r = setup();
  await r.cmd('chat-1');
  r.clock.tick(61 * MIN); await r.reap();
  assert.equal(r.docker.containers.size, 0);
  assert.deepEqual((await r.cmd('chat-1')).replaced, { reason: 'idle', jobs: [] });
  assert.equal('replaced' in await r.cmd('chat-1'), false);
});

test('disk: a sandbox the watch stopped for its workspace is started again, and the answer then says why; once', async () => {
  const r = setup(), work = aSpec({ id: 'work', storage: 'disk', diskMb: 2048 });
  await r.cmd('chat-1', work);
  r.exec.answer('timeout -k 3', () => { r.free -= 3000; r.du = 3000; return {}; }, 1);   // the command fills the workspace
  const full = await r.cmd('chat-1', work);
  assert.deepEqual(full.disk, { usedMb: 3000, quotaMb: 2048, killed: 'quota' });
  assert.equal(r.docker.containers.get(r.name('chat-1', work)).running, false, 'the watch stopped the sandbox');
  assert.equal('replaced' in full, false, 'that answer says so in its own words already');
  const next = await r.cmd('chat-1', work);
  assert.deepEqual(next.replaced, { reason: 'disk', jobs: [] });
  assert.equal(r.docker.containers.get(r.name('chat-1', work)).running, true);
  assert.equal('replaced' in await r.cmd('chat-1', work), false);
});

test('gone: a sandbox the runner finds stopped after the server was started again is told by the next answer; a restart of the runner alone replaces nothing', async () => {
  const r = setup();
  await r.cmd('chat-1'); await r.cmd('chat-2');
  const again = setup({ docker: r.docker, clock: r.clock });                 // the runner was started again: it remembers nothing
  assert.equal('replaced' in await again.cmd('chat-2'), false, 'its sandbox ran on, with its jobs');
  r.docker.containers.get(r.name('chat-1')).running = false;                 // the server was started again: Docker kept it, stopped
  const later = setup({ docker: r.docker, clock: r.clock });
  assert.deepEqual((await later.cmd('chat-1')).replaced, { reason: 'gone', jobs: [] });
  assert.equal('replaced' in await later.cmd('chat-1'), false);
});

test('the notes do not grow without bound: chats that never come back leave nothing once their sandboxes could have stayed unused', async () => {
  const r = setup({ MAX_PER_USER: 1 });
  for (let i = 1; i <= 20; i++) await r.cmd(`chat-${i}`);                   // each new chat makes room: the one before goes
  assert.equal(r.notes.replaced.size, 19);
  assert.deepEqual((await r.cmd('chat-1')).replaced, { reason: 'room', jobs: [] }, 'a chat that comes back takes its note');
  assert.equal(r.notes.replaced.size, 19, 'chat-1 took its note, and made room once more: chat-20 has one now');
  r.clock.tick(61 * MIN); await r.reap();
  assert.deepEqual([...r.notes.replaced].map(([n, x]) => [n, x.reason]), [[r.name('chat-1'), 'idle']], 'the notes for room are older than an hour: they go; the clean-up wrote one for chat-1');
  r.clock.tick(61 * MIN); await r.reap();
  assert.equal(r.notes.replaced.size, 0);
  for (const what of ['lastUse', 'idleMin', 'started', 'disks', 'usage']) assert.equal(r.notes[what].size, 0, what);
});

/* ---------------- what reaches the chat ---------------- */

test('a chat that had sent files: its sandbox went for room, the server asks for the files again, and the answer of the command says why', async () => {
  const r = setup({ MAX_PER_USER: 2 });
  r.exec.answer(JOBS, c => ({ stdout: c.name === r.name('chat-1') ? 'web\n' : '' }));
  await r.page('chat-1', aSpec(), ['data.csv']); await r.page('chat-2'); await r.page('chat-3');   // chat-1's sandbox goes
  const { final, answers } = await r.page('chat-1', aSpec(), ['data.csv']);
  assert.deepEqual(answers.map(a => [!!a.resend, !!a.replaced]), [[true, false], [false, true]], 'the answer that asks for the files does not take the note');
  assert.deepEqual(final.replaced, { reason: 'room', jobs: ['web'] });
});

test('the settings changed and the scripts of the new sandbox take a while: the answer of the command says why', async () => {
  const r = setup();
  r.exec.answer(JOBS, { stdout: 'web\n' });
  await r.page('chat-1');
  r.boot = ['running', 'running'];                                            // still running after the twenty seconds of waiting
  const { final, answers } = await r.page('chat-1', aSpec({ memMb: 1024, hash: 'spec-2' }));
  assert.deepEqual(answers.map(a => [a.setup || 'ran', !!a.replaced]), [['running', false], ['ran', true]]);
  assert.deepEqual(final.replaced, { reason: 'settings', jobs: ['web'] });
});

/* ---------------- a chat that comes back while its sandbox is about to go ---------------- */

test('a command that comes for the sandbox that is to make room, while its jobs are being listed, keeps it: another one goes', async () => {
  const r = setup({ MAX_PER_USER: 2 });
  await r.cmd('chat-1'); await r.cmd('chat-2');
  const one = r.name('chat-1'), listing = hold();
  r.exec.answer(JOBS, async c => { if (c.name === one) await listing; return { stdout: '' }; });
  r.slow[one] = hold();
  const third = r.ask('chat-3');                                              // needs room: chat-1 was unused longest
  await settle(10);
  const first = r.ask('chat-1');                                              // chat-1 sends a command meanwhile
  await settle(10);
  listing.go(); await third;
  r.slow[one].go();
  assert.equal('replaced' in await first, false);
  assert.deepEqual(r.removed, [{ name: r.name('chat-2'), busy: false, running: false }], 'nothing was removed while a command waited for it or ran in it');
  assert.deepEqual((await r.cmd('chat-2')).replaced, { reason: 'room', jobs: [] });
});

test('the clean-up leaves a sandbox whose chat came back while it was asked whether something still works in it', async () => {
  const r = setup();
  await r.cmd('chat-1');
  const one = r.name('chat-1'), asking = hold();
  r.exec.answer(ACTIVE, async c => { if (c.name === one) await asking; return { exit: 1 }; });   // nothing works in it any more
  r.slow[one] = hold();
  r.clock.tick(61 * MIN);
  const pass = r.reap(); await settle(10);
  const cmd = r.ask('chat-1'); await settle(10);                             // the chat comes back just then
  asking.go(); await pass;
  r.slow[one].go();
  assert.equal('replaced' in await cmd, false);
  assert.deepEqual(r.removed, []);
});

test('the clean-up leaves a sandbox that ran a command while it was asked whether something still works in it', async () => {
  const r = setup();
  await r.cmd('chat-1');
  const one = r.name('chat-1'), asking = hold();
  r.exec.answer(ACTIVE, async c => { if (c.name === one) await asking; return { exit: 1 }; });
  r.clock.tick(61 * MIN);
  const pass = r.reap(); await settle(10);
  await r.cmd('chat-1');                                                      // came, ran and ended before the answer
  asking.go(); await pass;
  assert.deepEqual(r.removed, []);
  assert.equal('replaced' in await r.cmd('chat-1'), false);
});

test('a sandbox removed a second time by a clean-up that began before the first removal keeps the reason it went for, and its jobs', async () => {
  const r = setup({ MAX_PER_USER: 2 }), shared = aSpec({ id: 'work', scope: 'shared', hash: 'spec-w' });
  await r.cmd('s-1', shared); await r.cmd('chat-2');
  const x = r.name('s-1', shared), asking = hold();
  r.exec.answer(JOBS, c => ({ stdout: c.name === x ? 'web\n' : '' }));
  r.exec.answer(ACTIVE, async c => { if (c.name === x) { await asking; if (!r.docker.containers.has(x)) throw new Error('docker: 404 No such container'); } return { exit: 0 }; });
  r.clock.tick(61 * MIN);                                                     // both unused for an hour; something works in them
  const pass = r.reap(); await settle(10);                                    // the clean-up asks x...
  await r.cmd('chat-3');                                                      // ...when chat-3 needs room: x goes, with its job
  asking.go(); await pass;                                                    // x does not answer any more: the clean-up removes it again
  assert.deepEqual((await r.cmd('s-1', shared)).replaced, { reason: 'room', jobs: ['web'] });
});

/* ---------------- what the user removed herself ---------------- */

test('a note is not told after the user removed that sandbox, or wiped its environment, herself', async () => {
  const r = setup({ MAX_PER_USER: 2 }), shared = aSpec({ id: 'work', scope: 'shared', storage: 'disk', diskMb: 1024, hash: 'spec-w' });
  await r.cmd('s-1', shared); await r.cmd('chat-2'); await r.cmd('chat-3');   // the shared sandbox goes for room: its workspace stays
  assert.equal(r.notes.replaced.get(r.name('s-1', shared)).reason, 'room');
  await r.stop({ owner: ANN, env: 'work', wipe: true });                     // she wipes that environment
  assert.equal('replaced' in await r.cmd('s-1', shared), false);
  r.docker.containers.get(r.name('chat-3')).running = false;                 // Docker was started again
  await r.cmd('chat-3');                                                      // ... and so the sandbox was started again, but she
  r.notes.replaced.set(r.name('chat-3'), { reason: 'gone', jobs: [], at: r.clock(), idleMin: 60 });   // removes it before the chat hears
  await r.stop({ owner: ANN, box: r.name('chat-3') });
  assert.equal('replaced' in await r.cmd('chat-3'), false);
});

test('a shared environment: the note goes to the first chat of that user that runs a command there, with the jobs of the others', async () => {
  const r = setup({ MAX_PER_USER: 2 }), shared = aSpec({ id: 'work', scope: 'shared', hash: 'spec-w' });
  r.exec.answer(JOBS, c => ({ stdout: c.name === r.name('any', shared) ? 'server-of-chat-a\n' : '' }));
  await r.cmd('chat-a', shared); await r.cmd('chat-b', shared); await r.cmd('chat-2'); await r.cmd('chat-3');
  const b = await r.cmd('chat-b', shared), a = await r.cmd('chat-a', shared);
  assert.deepEqual([b.replaced, a.replaced], [{ reason: 'room', jobs: ['server-of-chat-a'] }, undefined]);
});
