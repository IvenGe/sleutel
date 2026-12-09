'use strict';
// Why a sandbox was replaced, from the moment it goes to the answer that tells it: the real parts that remove and
// make sandboxes (boxes.js), the clean-up (cleanup.js) and the run of a command (run.js), on a Docker and sandbox
// shells that are fakes. Every kind of removal is told once, by the next answer to the chat of that sandbox.
const test = require('node:test');
const assert = require('node:assert/strict');
const createBoxes = require('../../lib/boxes');
const createCleanup = require('../../lib/cleanup');
const createContainer = require('../../lib/container');
const createDisk = require('../../lib/disk');
const createInventory = require('../../lib/inventory');
const createNets = require('../../lib/nets');
const createNotes = require('../../lib/notes');
const createRun = require('../../lib/run');
const createStorage = require('../../lib/storage');
const { boxName } = require('../../lib/sandbox');
const { fakeClock, endlessSleep, fakeLog, fakeDocker, fakeExec, fakeEgress, aSpec } = require('./fakes');

const ANN = 'aaaaaaaa1111', MIN = 60000;
// How the runner asks a sandbox which background jobs of the "job" helper still run in it.
const JOBS = 'p in /tmp/.jobs/*.pid';
// A runner: its parts put together as runner.js does, with what the tests do not look at left out. A second one on
// the same Docker and clock is the runner after a restart: it remembers nothing. r.free: what the server's disk has
// left, in MB; r.du: what a workspace on disk holds, in MB, as du says. The waits of the watch on workspaces never
// end: what they wait for (a measurement, a container that stops) is there at once.
function setup({ MAX_PER_USER = 3, docker, clock = fakeClock() } = {}) {
  docker = docker || fakeDocker({ clock });
  const notes = createNotes(), busy = new Set(), egress = fakeEgress(), r = { clock, docker, notes, free: 50000, du: 10 };
  const exec = fakeExec().answer('du -sxm', () => ({ stdout: `${r.du}\t/workspace\n0\t/home/sandbox\n0\t/var/tmp\n` })).answer('/tmp/.jobs/', { exit: 1 });
  const { list, volumes } = createInventory({ docker }), freeMb = () => r.free;
  const nets = createNets({ ALLOW_OPEN: true, NET: 'sleutel_sandbox', egress });
  const disk = createDisk({ docker, exec, volumes, freeMb, busy, ...notes, MAX_USER_DISK: 30720, MAX_STORED: 8, MIN_FREE: 5120, clock, sleep: endlessSleep(), log: fakeLog() });
  const stores = createStorage({ docker, freeMb, makeVolumes: disk.makeVolumes, armDisk: disk.armDisk, MAX_DISK: 10240 });
  const boxes = createBoxes({ docker, exec, list, volumes, memLimits: async () => ({ one: 4096, total: 9600 }), nets, stores, boxConfig: createContainer({ nets, stores }),
    boot: async () => {}, egress, busy, ...notes, MAX_PER_USER, MEM: 512, clock });
  const run = createRun({ exec, ensure: boxes.ensure, builtReady: async () => null, bootState: async () => ({ state: 'ok', log: '' }), waitBoot: async () => ({ state: 'ok', log: '' }),
    putFiles: async () => '', outFiles: async () => ({ files: [] }), diskReport: disk.diskReport, diskWhy: disk.diskWhy, crowded: async () => false, sweep: async () => {},
    nets, userEnv: () => [], disks: notes.disks, started: notes.started, lastUse: notes.lastUse, replaced: notes.replaced, clock, randomHex: n => 'ab'.repeat(n) });
  r.reap = createCleanup({ docker, exec, list, volumes, removeBox: boxes.removeBox, forget: boxes.forget, armDisk: disk.armDisk, tidySoftware: async () => {}, egress, busy, ...notes,
    IDLE_MIN: 60, JOB_MAX_MIN: 120, clock });
  // A command of Ann in one of her chats; it takes a second.
  r.cmd = async (session, spec = aSpec()) => { const a = await run({ owner: ANN, session, command: 'echo hi' }, spec); clock.tick(1000); return a; };
  return Object.assign(r, { exec, name: (session, spec = aSpec()) => boxName(ANN, spec, session) });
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
