'use strict';
// Workspaces on disk (lib/disk.js): how much a user may store, when a workspace is measured, and the decision to
// stop a sandbox that takes its workspace over the limit or keeps writing to a server disk that is nearly full.
const test = require('node:test');
const assert = require('node:assert/strict');
const createDisk = require('../../lib/disk');
const createInventory = require('../../lib/inventory');
const createNotes = require('../../lib/notes');
const { fakeClock, endlessSleep, settle, fakeLog, fakeDocker, fakeExec, dockerError, aSpec } = require('./fakes');

const ANN = 'aaaaaaaa1111', BOB = 'bbbbbbbb2222', NAME = 'sbx-0123456789abcdef0123', OTHER = 'sbx-000000000000000000a';
const DU = ['du', '-sxm', '/workspace', '/home/sandbox', '/var/tmp'];
// What du says about three folders that hold mb MB together.
const duSays = mb => ({ stdout: `${mb}\t/workspace\n0\t/home/sandbox\n0\t/var/tmp\n` });
// server.free: what the disk of the server has left, in MB. server.du: what measuring a workspace gives; a number
// of MB, '' when it cannot be measured, or an Error. The server's limits: 30 GB per user, 8 workspaces, 5 GB kept free.
function setup({ free = 50000, MAX_USER_DISK = 30720, MAX_STORED = 8, sleep = endlessSleep() } = {}) {
  const clock = fakeClock(), docker = fakeDocker({ clock }), notes = createNotes(), busy = new Set(), log = fakeLog(), server = { free, du: 300 };
  const exec = fakeExec().answer('du -sxm', () => server.du instanceof Error ? server.du : server.du === '' ? { stdout: '' } : duSays(server.du));
  const { volumes } = createInventory({ docker });
  const disk = createDisk({ docker, exec, volumes, freeMb: () => server.free, busy, disks: notes.disks, usage: notes.usage, started: notes.started,
    MAX_USER_DISK, MAX_STORED, MIN_FREE: 5120, clock, sleep, log });
  const measured = () => exec.ran('du -sxm').length;
  docker.box(NAME, { labels: { 'sleutel.owner': ANN } });
  return { clock, docker, exec, notes, busy, log, server, sleep, measured, ...disk };
}
// A workspace that is stored for a user, with the disk limit it was made with.
const stored = (r, name, owner, diskMb) => { for (const s of ['ws', 'home']) r.docker.volume(`${name}-${s}`, { 'sleutel.owner': owner, 'sleutel.disk': String(diskMb) }); };
const refused = (promise, text) => assert.rejects(promise, e => { assert.equal(e.code, 507, e.message); assert.equal(e.message, text); return true; });
const disk = (over = {}) => aSpec({ id: 'work', storage: 'disk', diskMb: 2048, ...over });
// The workspace of NAME with a limit of 2 GB, measured (300 MB) and ready for work. What Docker was asked for that is forgotten.
const armed = async r => { const w = await r.armDisk(NAME, ANN, 2048); r.docker.forget(); return w; };

/* ---------------- making a workspace ---------------- */

test('a new workspace is two volumes that say whose they are and what they were made with', async () => {
  const r = setup();
  assert.equal(await r.makeVolumes(NAME, ANN, disk()), false, 'it was not there before');
  assert.deepEqual(r.docker.asked(), ['GET /volumes', 'GET /volumes', 'GET /volumes', 'POST /volumes/create', 'POST /volumes/create']);
  assert.deepEqual(r.docker.calls.slice(3).map(c => c.body), ['ws', 'home'].map(s => ({ Name: `${NAME}-${s}`,
    Labels: { 'sleutel.sandbox': '1', 'sleutel.owner': ANN, 'sleutel.env': 'work', 'sleutel.scope': 'chat', 'sleutel.disk': '2048' } })));
});

test('a workspace that is there is used as it is, whatever the user has stored by now', async () => {
  const r = setup({ MAX_STORED: 1, MAX_USER_DISK: 1000, free: 100 });
  stored(r, NAME, ANN, 2048); stored(r, OTHER + '1', ANN, 4096);
  assert.equal(await r.makeVolumes(NAME, ANN, disk()), true);
});

test('a user can store so many workspaces and no more', async () => {
  const r = setup({ MAX_STORED: 2 });
  stored(r, OTHER + '1', ANN, 256); stored(r, OTHER + '2', ANN, 256); stored(r, OTHER + '3', BOB, 256);
  await refused(r.makeVolumes(NAME, ANN, disk()), 'You already have 2 workspaces stored on the server, which is the most allowed. Remove one in Settings first.');
  assert.ok(!r.docker.asked().includes('POST /volumes/create'));
  assert.equal(await r.makeVolumes(NAME, BOB, disk()), false, 'somebody else has room');
});

test('no new workspace when the disk of the server is nearly full, or cannot be read', async () => {
  const text = 'The disk of the server is nearly full, so no new workspace can be made right now.';
  await refused(setup({ free: 5120 + 255 }).makeVolumes(NAME, ANN, disk()), text);
  await refused(setup({ free: null }).makeVolumes(NAME, ANN, disk()), text);
  assert.equal(await setup({ free: 5120 + 256 }).makeVolumes(NAME, ANN, disk()), false);
});

test('all workspaces of a user together stay within what one user may store', async () => {
  const r = setup({ MAX_USER_DISK: 10000 });
  stored(r, OTHER + '1', ANN, 4000); stored(r, OTHER + '2', ANN, 4000); stored(r, OTHER + '3', BOB, 9000);
  await refused(r.makeVolumes(NAME, ANN, disk({ diskMb: 2048 })),
    'Your workspaces on the server may take 10000 MB together, and 8000 MB of that is given to your other workspaces. Remove a workspace in Settings or lower the disk limit of this environment.');
  assert.equal(await r.makeVolumes(NAME, ANN, disk({ diskMb: 2000 })), false, 'exactly what is left is fine');
});

test('another workspace counts with the limit that is in force now, not the one it was made with', async () => {
  const r = setup({ MAX_USER_DISK: 10000 });
  stored(r, OTHER + '1', ANN, 4000);
  r.notes.disks.set(OTHER + '1', { quota: 9000 });                    // its environment was given more since
  await refused(r.makeVolumes(NAME, ANN, disk()), 'Your workspaces on the server may take 10000 MB together, and 9000 MB of that is given to your other workspaces. Remove a workspace in Settings or lower the disk limit of this environment.');
});

test('the number of workspaces is looked at first, then the disk of the server, then the room of the user', async () => {
  const r = setup({ MAX_STORED: 1, MAX_USER_DISK: 100, free: 0 });
  stored(r, OTHER + '1', ANN, 4000);
  await refused(r.makeVolumes(NAME, ANN, disk()), 'You already have 1 workspaces stored on the server, which is the most allowed. Remove one in Settings first.');
  const s = setup({ MAX_USER_DISK: 100, free: 0 });
  await refused(s.makeVolumes(NAME, ANN, disk()), 'The disk of the server is nearly full, so no new workspace can be made right now.');
});

/* ---------------- before a sandbox gets work ---------------- */

test('the first time a workspace gets work, it is measured', async () => {
  const r = setup();
  const w = await r.armDisk(NAME, ANN, 2048);
  assert.deepEqual(r.exec.calls.map(c => [c.name, c.cmd, c.how]), [[NAME, DU, { limit: 4096, timeoutMs: 120000 }]], 'du itself, without a shell or a pipe that hides how it ended');
  assert.deepEqual({ ...w }, { name: NAME, quota: 2048, used: 300, free: 50000, at: r.clock(), duMs: 0, fails: 0, base: 300, cap: 2048 + 64, killed: '', off: false, stopping: null, du: null, doubt: false, armFree: 50000 });
  assert.equal(r.notes.disks.get(NAME), w);
  assert.equal(r.notes.usage.get(NAME), 300);
});

test('a measurement is used again for as long as it is good enough', async () => {
  const r = setup();
  await r.armDisk(NAME, ANN, 2048);
  r.clock.tick(5000); r.server.free -= 100;                             // the disk lost 100 MB: at most that much was added here
  const w = await r.armDisk(NAME, ANN, 2048);
  assert.equal(r.measured(), 1);
  assert.deepEqual([w.base, w.cap], [400, 2048 + 64]);
});

test('it is measured again when the guess comes near the limit, the server disk gets low, or ten minutes passed', async () => {
  const near = setup(); await near.armDisk(NAME, ANN, 2048);
  near.server.free -= 2048 - 256 - 300; await near.armDisk(NAME, ANN, 2048); assert.equal(near.measured(), 1, 'the guess is 256 MB under the limit');
  near.server.free -= 1; await near.armDisk(NAME, ANN, 2048); assert.equal(near.measured(), 2);

  const low = setup({ free: 5120 + 1024 }); await low.armDisk(NAME, ANN, 2048);
  await low.armDisk(NAME, ANN, 2048); assert.equal(low.measured(), 1);
  low.server.free -= 1; low.server.du = 301; await low.armDisk(NAME, ANN, 2048); assert.equal(low.measured(), 2);

  const old = setup(); await old.armDisk(NAME, ANN, 2048);
  old.clock.tick(600000); await old.armDisk(NAME, ANN, 2048); assert.equal(old.measured(), 1);
  old.clock.tick(1); await old.armDisk(NAME, ANN, 2048); assert.equal(old.measured(), 2);
});

test('a workspace over its limit can still get work, so that it can be cleaned up', async () => {
  const r = setup(); r.server.du = 3000;
  const w = await r.armDisk(NAME, ANN, 2048);
  assert.deepEqual([w.base, w.cap], [3000, 3000 + 64], 'but it may not grow further');
});

test('a workspace far over its limit gets no work', async () => {
  const r = setup(); r.server.du = 2048 * 2 + 1024 + 1;
  await refused(r.armDisk(NAME, ANN, 2048), 'This workspace holds 5121 MB, far more than its limit of 2048 MB. Raise the disk limit of the environment, or reset its workspace in Settings.');
  assert.equal(r.notes.disks.has(NAME), false);
  r.server.du = 2048 * 2 + 1024;
  assert.equal((await r.armDisk(NAME, ANN, 2048)).used, 5120);
});

test('a workspace that cannot be measured gets no work', async () => {
  const r = setup(); r.server.du = '';
  await assert.rejects(r.armDisk(NAME, ANN, 2048), /The size of the workspace could not be measured\./);
  const s = setup({ free: null });
  await assert.rejects(s.armDisk(NAME, ANN, 2048), /The size of the workspace could not be measured\./);
});

// du runs as the sandbox user and cannot read a folder of mode 000: what is in there would not count.
const UNREAD = { exit: 1, stdout: '3\t/workspace\n0\t/home/sandbox\n0\t/var/tmp\n', stderr: "du: cannot read directory '/workspace/h': Permission denied\n" };
const withVolumes = (r, mb) => {
  r.docker.box(NAME, { labels: { 'sleutel.owner': ANN }, mounts: [`${NAME}-ws`, `${NAME}-home`, 'anonymous-tmp'].map((Name, i) => ({ Type: 'volume', Name, Destination: ['/workspace', '/home/sandbox', '/var/tmp'][i] })) });
  r.docker.volume(`${NAME}-ws`, { 'sleutel.owner': ANN }, { size: mb * 1048576 }); r.docker.volume(`${NAME}-home`, { 'sleutel.owner': ANN }, { size: 1048576 });
  r.docker.tmpVolume('anonymous-tmp'); r.docker.volumes.get('anonymous-tmp').size = 0;
  r.docker.volume('somebody-elses', {}, { size: 9e9 });
};
const READABLE = 'find /workspace /home/sandbox /var/tmp -xdev -type d ! -perm -u=rx -exec chmod u+rx {} ;';

test('a folder du may not read is made readable to the user before a command, and measured again', async () => {
  const r = setup(); r.exec.answer('du -sxm', UNREAD, 1);
  const w = await r.armDisk(NAME, ANN, 2048);
  assert.deepEqual(r.exec.calls.map(c => c.text), ['du -sxm /workspace /home/sandbox /var/tmp', READABLE, 'du -sxm /workspace /home/sandbox /var/tmp']);
  assert.deepEqual([w.used, w.base, w.doubt], [300, 300, false]);
});

test('what du cannot read is counted by Docker, which reads the volumes as root', async () => {
  const r = setup(); withVolumes(r, 401); r.exec.answer('du -sxm', UNREAD);     // a job of the user keeps the folder closed
  const w = await r.armDisk(NAME, ANN, 256);
  assert.deepEqual([w.used, w.doubt], [402, true], 'the workspace and the home folder by Docker, not the 3 MB du could read');
  assert.ok(r.docker.asked().includes('GET /system/df'));
  r.docker.volumes.get(`${NAME}-ws`).size = 5000 * 1048576; r.docker.forget();
  await refused(r.armDisk(NAME, ANN, 256), 'This workspace holds 5001 MB, far more than its limit of 256 MB. Raise the disk limit of the environment, or reset its workspace in Settings.');
});

test('while du is in doubt, the size never drops below the last one plus what the disk lost since', async () => {
  const r = setup(); withVolumes(r, 3); r.exec.answer('du -sxm', duSays(3), 1);
  const w = await r.armDisk(NAME, ANN, 256);
  r.exec.answer('du -sxm', UNREAD);                                      // tiny files in a closed folder: Docker counts their sizes, not their room
  r.server.free -= 400; r.clock.tick(500); r.watchDisks(); await settle();
  assert.deepEqual([w.killed, w.used], ['quota', 403]);
  assert.deepEqual(r.log.lines, [`disk: stopped ${NAME}, workspace of 403 MB over its limit of 256 MB`]);
});

test('files that vanished while du ran are no reason for doubt, and Docker is not asked', async () => {
  const r = setup();
  r.exec.answer('du -sxm', { exit: 1, stdout: '120\t/workspace\n4\t/home/sandbox\n0\t/var/tmp\n', stderr: "du: cannot access '/workspace/build/a.o': No such file or directory\ndu: cannot access '/workspace/build/b.o': No such file or directory\n" });
  const w = await r.armDisk(NAME, ANN, 2048);
  assert.deepEqual([w.used, w.doubt, r.measured()], [124, false, 1]);
  assert.ok(!r.docker.asked().includes('GET /system/df'));
});

test('a doubtful workspace that Docker cannot tell about either is not measured', async () => {
  const r = setup(); r.exec.answer('du -sxm', UNREAD);
  r.docker.answer('GET', '/system/df', dockerError(500, 'busy'));
  await assert.rejects(r.armDisk(NAME, ANN, 2048), /The size of the workspace could not be measured\./);
  const s = setup(); s.exec.answer('du -sxm', { ...UNREAD, cut: true, stderr: 'x'.repeat(4096) });
  await assert.rejects(s.armDisk(NAME, ANN, 2048), /could not be measured/, 'a flood of complaints that was cut off is doubt too');
});

test('a higher disk limit must fit in what the user may store; the same limit is not looked at again', async () => {
  const r = setup({ MAX_USER_DISK: 10000 });
  stored(r, OTHER + '1', ANN, 6000);
  await r.armDisk(NAME, ANN, 2048);
  r.docker.forget();
  await r.armDisk(NAME, ANN, 2048);
  assert.deepEqual(r.docker.asked(), [], 'Docker is not asked when nothing changed');
  await refused(r.armDisk(NAME, ANN, 4096), 'Your workspaces on the server may take 10000 MB together, and 6000 MB of that is given to your other workspaces. Remove a workspace in Settings or lower the disk limit of this environment.');
  assert.equal(r.notes.disks.get(NAME).quota, 2048, 'the old limit stays in force');
  assert.equal((await r.armDisk(NAME, ANN, 4000)).quota, 4000);
});

test('picking up the watch after a restart of the runner asks nothing about the user', async () => {
  const r = setup({ MAX_USER_DISK: 100 });
  const w = await r.armDisk(NAME, null, 2048);
  assert.deepEqual([w.quota, w.used], [2048, 300]);
  assert.deepEqual(r.docker.asked(), []);
});

/* ---------------- the watch ---------------- */

test('as long as the disk of the server does not shrink, nothing is measured', async () => {
  const r = setup(); await r.armDisk(NAME, ANN, 2048);
  for (let i = 0; i < 100; i++) { r.clock.tick(60000); r.server.free += 10; r.watchDisks(); }
  await settle();
  assert.equal(r.measured(), 1);
});

test('a sandbox that takes its workspace over the limit is stopped, with everything that runs in it', async () => {
  const r = setup(); const w = await armed(r);
  r.notes.started.set(NAME, { at: 'this start' });
  r.server.free -= 2000; r.server.du = 2300; r.clock.tick(500);
  r.watchDisks(); await settle();
  assert.equal(r.measured(), 2, 'it looked over, so it was measured at once');
  assert.deepEqual([w.killed, w.off, w.used, r.notes.usage.get(NAME)], ['quota', true, 2300, 2300]);
  assert.deepEqual(r.docker.asked(), [`POST /containers/${NAME}/kill`, `POST /containers/${NAME}/wait`]);
  assert.deepEqual(r.docker.calls[1].query, { condition: 'not-running' });
  assert.deepEqual(r.log.lines, [`disk: stopped ${NAME}, workspace of 2300 MB over its limit of 2048 MB`]);
  assert.equal(r.notes.started.has(NAME), false, 'its next start is prepared like a new one');
  assert.equal(r.diskWhy(w), 'its workspace went over the disk limit of 2048 MB');
  r.server.free -= 5000; r.clock.tick(60000); r.watchDisks(); await settle();
  assert.equal(r.measured(), 2, 'a sandbox that was stopped is not watched any more');
});

test('the limit is the disk limit plus a little: what looks over but is not, is left alone', async () => {
  const r = setup(); const w = await armed(r);
  r.server.free -= 2000; r.server.du = 2048 + 64; r.clock.tick(500);     // the disk lost 2 GB, but not all of it went here
  r.watchDisks(); await settle();
  assert.deepEqual([r.measured(), w.killed, w.used], [2, '', 2112]);
  assert.deepEqual(r.docker.asked(), []);
});

test('when the disk of the server is nearly full, a sandbox that keeps writing is stopped', async () => {
  const r = setup(); const w = await r.armDisk(NAME, ANN, 2048);
  r.server.free = 5119; r.server.du = 300 + 64 + 1; r.clock.tick(500);
  r.watchDisks(); await settle();
  assert.deepEqual([w.killed, w.off, w.used], ['server', true, 365]);
  assert.deepEqual(r.log.lines, [`disk: stopped ${NAME}, server disk nearly full (5119 MB free)`]);
  assert.equal(r.diskWhy(w), 'the disk of the server is nearly full');
});

// du cannot see files that were deleted while a program keeps them open. Below MIN_FREE the free space decides.
test('when the disk of the server is nearly full, what du says does not save a sandbox: the free space decides, at once', async () => {
  const r = setup(); const w = await r.armDisk(NAME, ANN, 2048);
  r.server.free = 100; r.server.du = 300; r.clock.tick(500);
  r.watchDisks(); await settle();
  assert.deepEqual([r.measured(), w.killed, w.off, w.used], [1, 'server', true, 300], 'stopped without measuring, and its size stays what was measured');
  assert.deepEqual(r.docker.asked().slice(-2), [`POST /containers/${NAME}/kill`, `POST /containers/${NAME}/wait`]);
  assert.deepEqual(r.log.lines, [`disk: stopped ${NAME}, server disk nearly full (100 MB free)`]);
});

test('below the mark, a sandbox is stopped once the disk lost more than 64 MB under it since the sandbox got work', async () => {
  const r = setup({ free: 5200 }); const w = await armed(r);
  r.server.free = 5120 - 64; r.clock.tick(500); r.watchDisks(); await settle();
  assert.deepEqual([w.killed, w.off], ['', false], '64 MB under the mark is still allowed');
  r.server.free -= 1; r.clock.tick(500); r.watchDisks(); await settle();
  assert.deepEqual([w.killed, w.off], ['server', true]);
  // One that got work when the disk was already that low counts from there.
  const s = setup({ free: 3000 }); const v = await armed(s);
  s.server.free = 3000 - 64; s.clock.tick(500); s.watchDisks(); await settle();
  assert.equal(v.killed, '');
  s.server.free -= 1; s.clock.tick(500); s.watchDisks(); await settle();
  assert.equal(v.killed, 'server');
});

test('a sandbox the disk did not shrink for is left alone when the disk of the server is nearly full', async () => {
  const r = setup({ free: 3000 }); const w = await armed(r);
  for (let i = 0; i < 10; i++) { r.server.free += i % 2 ? 60 : -60; r.clock.tick(60000); r.watchDisks(); await settle(); }
  assert.deepEqual([w.killed, w.off], ['', false]);
});

test('while a command runs and the disk changes, the workspace is measured every ten seconds', async () => {
  const r = setup(); await r.armDisk(NAME, ANN, 2048);
  r.busy.add(NAME); r.server.free -= 5;
  r.clock.tick(9999); r.watchDisks(); await settle(); assert.equal(r.measured(), 1);
  r.clock.tick(1); r.watchDisks(); await settle(); assert.equal(r.measured(), 2);
  r.clock.tick(3600000); r.watchDisks(); await settle(); assert.equal(r.measured(), 2, 'the disk did not change since');
});

test('without a command, only after the disk clearly shrank, and then every half minute', async () => {
  const r = setup(); await r.armDisk(NAME, ANN, 2048);
  r.server.free -= 15; r.clock.tick(3600000); r.watchDisks(); await settle(); assert.equal(r.measured(), 1);
  r.server.free -= 1; r.watchDisks(); await settle(); assert.equal(r.measured(), 2);
  r.server.free -= 16; r.clock.tick(29999); r.watchDisks(); await settle(); assert.equal(r.measured(), 2);
  r.clock.tick(1); r.watchDisks(); await settle(); assert.equal(r.measured(), 3);
});

test('a measurement that takes long is not started again right away', async () => {
  const r = setup(); const w = await r.armDisk(NAME, ANN, 2048);
  r.exec.answer('du -sxm', () => { r.clock.tick(4000); return duSays(1000); });
  r.server.free -= 3000; r.clock.tick(500); r.watchDisks(); await settle();
  assert.deepEqual([r.measured(), w.duMs, w.killed], [2, 4000, '']);
  r.server.free -= 3000; r.clock.tick(7999); r.watchDisks(); await settle(); assert.equal(r.measured(), 2, 'twice as long as measuring took');
  r.clock.tick(1); r.watchDisks(); await settle(); assert.equal(r.measured(), 3);
});

test('one measurement at a time per sandbox', async () => {
  const r = setup(); await r.armDisk(NAME, ANN, 2048);
  let finish;
  r.exec.answer('du -sxm', () => new Promise(done => { finish = () => done(duSays(310)); }));
  r.server.free -= 3000; r.clock.tick(500);
  r.watchDisks(); r.watchDisks(); r.clock.tick(60000); r.watchDisks(); await settle();
  assert.equal(r.measured(), 2);
  finish(); await settle();
  assert.equal(r.notes.usage.get(NAME), 310);
});

test('a workspace that looks over its limit and cannot be measured twice in a row is stopped', async () => {
  const r = setup(); const w = await r.armDisk(NAME, ANN, 2048);
  r.server.free -= 3000; r.server.du = ''; r.clock.tick(500);
  r.watchDisks(); await settle();
  assert.deepEqual([w.fails, w.killed], [1, '']);
  r.clock.tick(499); r.watchDisks(); await settle(); assert.equal(r.measured(), 2, 'half a second between the tries');
  r.clock.tick(1); r.watchDisks(); await settle();
  assert.deepEqual([r.measured(), w.killed, w.used], [3, 'quota', 3300]);
  assert.deepEqual(r.log.lines, [`disk: stopped ${NAME}, workspace of 3300 MB over its limit of 2048 MB`]);
});

test('one that cannot be measured but does not look over is left alone', async () => {
  const r = setup(); const w = await r.armDisk(NAME, ANN, 2048);
  r.busy.add(NAME); r.server.du = '';
  for (let i = 0; i < 5; i++) { r.server.free -= 20; r.clock.tick(10000); r.watchDisks(); await settle(); }
  assert.deepEqual([r.measured(), w.fails, w.killed, w.off], [6, 5, '', false]);
});

test('a sandbox that does not run any more is not watched', async () => {
  for (const status of [409, 404]) {
    const r = setup(); const w = await armed(r);
    r.server.free -= 3000; r.server.du = dockerError(status); r.clock.tick(500);
    r.watchDisks(); await settle();
    assert.deepEqual([w.off, w.killed], [true, ''], String(status));
    r.clock.tick(60000); r.watchDisks(); await settle();
    assert.equal(r.measured(), 2);
    assert.deepEqual(r.docker.asked(), [], 'nothing is stopped');
  }
});

test('the watch does nothing while the disk of the server cannot be read', async () => {
  const r = setup(); await r.armDisk(NAME, ANN, 2048);
  r.server.free = null; r.clock.tick(3600000); r.watchDisks(); await settle();
  assert.equal(r.measured(), 1);
});

test('when the sandbox gets work again, the stop is forgotten', async () => {
  const r = setup(); const w = await r.armDisk(NAME, ANN, 2048);
  r.server.free -= 2000; r.server.du = 2300; r.clock.tick(500); r.watchDisks(); await settle();
  r.server.du = 100;                                                     // the user removed files
  assert.equal(await r.armDisk(NAME, ANN, 2048), w);
  assert.deepEqual([w.killed, w.off, w.base, w.cap], ['', false, 100, 2048 + 64]);
});

/* ---------------- for the answer to a command ---------------- */

test('the answer to a command says where the workspace stands, measured again when the disk changed or a minute passed', async () => {
  const r = setup(); const w = await r.armDisk(NAME, ANN, 2048);
  assert.deepEqual(await r.diskReport(w), { usedMb: 300, quotaMb: 2048 });
  assert.equal(r.measured(), 1);
  r.server.free -= 1; r.server.du = 301;
  assert.deepEqual(await r.diskReport(w), { usedMb: 301, quotaMb: 2048 });
  r.clock.tick(60000); r.server.du = 302;
  assert.deepEqual(await r.diskReport(w), { usedMb: 301, quotaMb: 2048 });
  r.clock.tick(1);
  assert.deepEqual(await r.diskReport(w), { usedMb: 302, quotaMb: 2048 });
  assert.deepEqual(r.sleep.waits, [1500, 1500], 'it waits a second and a half at most');
});

test('a command that took the workspace over the limit hears so in its own answer', async () => {
  const r = setup(); const w = await armed(r);
  r.server.free -= 2500; r.server.du = 2800;
  assert.deepEqual(await r.diskReport(w), { usedMb: 2800, quotaMb: 2048, killed: 'quota' });
  assert.deepEqual(r.docker.asked(), [`POST /containers/${NAME}/kill`, `POST /containers/${NAME}/wait`]);
  r.server.free -= 100;
  assert.deepEqual(await r.diskReport(w), { usedMb: 2800, quotaMb: 2048, killed: 'quota' });
  assert.equal(r.measured(), 2, 'a stopped sandbox is not measured again');
});

test('the answer does not wait for a measurement that hangs', async () => {
  const r = setup({ sleep: async () => {} }); const w = await r.armDisk(NAME, ANN, 2048);
  r.exec.answer('du -sxm', () => new Promise(() => {}));
  r.server.free -= 100;
  assert.deepEqual(await r.diskReport(w), { usedMb: 300, quotaMb: 2048 }, 'what was known before');
});

test('the answer of a command whose sandbox the watch stopped comes when the container has really stopped', async () => {
  const r = setup(); const w = await armed(r);
  let stopped; r.docker.answer('POST', `/containers/${NAME}/wait`, () => new Promise(done => { stopped = done; }));
  r.server.free = 100; r.clock.tick(500); r.watchDisks(); await settle();
  assert.equal(w.killed, 'server');
  let answered = false; const report = r.diskReport(w).then(x => { answered = true; return x; });
  await settle(); assert.equal(answered, false, 'Docker has not said yet that it stopped');
  stopped({ StatusCode: 137 }); assert.deepEqual(await report, { usedMb: 300, quotaMb: 2048, killed: 'server' });
});

test('stopping a sandbox waits at most ten seconds until Docker says that it stopped', async () => {
  const waits = [], r = setup({ sleep: ms => { waits.push(ms); return ms === 10000 ? Promise.resolve() : new Promise(() => {}); } });
  const w = await r.armDisk(NAME, ANN, 2048);
  r.docker.answer('POST', `/containers/${NAME}/wait`, () => new Promise(() => {}));
  r.server.free -= 2500; r.server.du = 2800;
  assert.deepEqual(await r.diskReport(w), { usedMb: 2800, quotaMb: 2048, killed: 'quota' });
  assert.deepEqual(waits, [1500, 10000]);
});
