'use strict';
// The life of a sandbox (lib/boxes.js): made at the first command, used again by the next, started or made again
// when needed, and removed, with or without its workspace on disk. Docker only exists in memory here.
const test = require('node:test');
const assert = require('node:assert/strict');
const createBoxes = require('../../lib/boxes');
const createContainer = require('../../lib/container');
const createDisk = require('../../lib/disk');
const createInventory = require('../../lib/inventory');
const createNets = require('../../lib/nets');
const createNotes = require('../../lib/notes');
const createStorage = require('../../lib/storage');
const { boxName } = require('../../lib/sandbox');
const { hash } = require('../../lib/util');
const { fakeClock, fakeSleep, fakeLog, fakeDocker, fakeExec, fakeEgress, dockerError, aSpec, settle } = require('./fakes');

const ANN = 'aaaaaaaa1111', BOB = 'bbbbbbbb2222';
const PREPARE = 'umask 022; mkdir -p /workspace/data /workspace/out 2>/dev/null; mkdir -p /home/sandbox/.sleutel /tmp/.sleutel';
// The part with everything it works with: the real tables and the real watch on workspaces, on a Docker and a
// sandbox shell that are fakes. boots: the sandboxes whose scripts were started.
function setup({ MAX_PER_USER = 3, total = 9600 } = {}) {
  const clock = fakeClock(), docker = fakeDocker({ clock }), exec = fakeExec().answer('du -sxm', { stdout: '10\t/workspace\n0\t/home/sandbox\n0\t/var/tmp\n' }), egress = fakeEgress(), notes = createNotes(), busy = new Set(), boots = [];
  const { list, volumes } = createInventory({ docker });
  const nets = createNets({ ALLOW_OPEN: true, NET: 'sleutel_sandbox', egress });
  const disk = createDisk({ docker, exec, volumes, freeMb: () => 50000, busy, ...notes, MAX_USER_DISK: 30720, MAX_STORED: 8, MIN_FREE: 5120, clock, sleep: fakeSleep(clock), log: fakeLog() });
  const stores = createStorage({ docker, freeMb: () => 50000, makeVolumes: disk.makeVolumes, armDisk: disk.armDisk, MAX_DISK: 10240 });
  const boxConfig = createContainer({ nets, stores });
  const boxes = createBoxes({ docker, exec, list, volumes, memLimits: async () => ({ one: 4096, total }), nets, stores, boxConfig,
    boot: async (name, spec, how = {}) => { boots.push(how.plain ? [name, spec, how] : [name, spec]); return how.plain && (spec.setup || spec.start) ? 'due' : ''; }, egress, busy, ...notes, MAX_PER_USER, MEM: 512, clock });
  return { clock, docker, exec, egress, notes, busy, boots, boxConfig, ...boxes };
}
// A sandbox that is already there, as the runner would have made it.
const labels = (owner, over = {}) => ({ 'sleutel.owner': owner, 'sleutel.env': 'default', 'sleutel.scope': 'chat', 'sleutel.spec': 'spec-1', 'sleutel.mem': '512', ...over });
const onDisk = (over = {}) => aSpec({ id: 'work', storage: 'disk', diskMb: 2048, ...over });
const refused = (promise, code, text) => assert.rejects(promise, e => { assert.equal(e.code, code, e.message); assert.equal(e.message, text); return true; });

test('the first command of a chat makes its sandbox', async () => {
  const r = setup(), spec = aSpec(), name = boxName(ANN, spec, 'chat-1');
  const box = await r.ensure(ANN, 'chat-1', spec);
  assert.deepEqual(r.docker.asked(), [
    `GET /containers/${name}/json`,                       // is it there? no
    'GET /containers/json',                               // the sandboxes there are: is there room for one more?
    'POST /containers/create', `POST /containers/${name}/start`, `GET /containers/${name}/json`]);
  const made = r.docker.calls[2];
  assert.deepEqual(made.query, { name });
  assert.deepEqual(made.body, r.boxConfig(name, ANN, spec));
  // Then it is prepared once: its folders, and the scripts of its environment.
  assert.deepEqual(r.exec.calls.map(c => [c.name, c.cmd, c.how]), [[name, ['sh', '-c', PREPARE], { limit: 256 }]]);
  assert.deepEqual(r.boots, [[name, spec]]);
  const started = r.docker.containers.get(name).StartedAt, up = hash(`id-of-${name}` + started).slice(0, 12);
  assert.deepEqual(box, { name, gen: up, up });
  assert.deepEqual([r.notes.lastUse.get(name), r.notes.idleMin.get(name)], [r.clock(), 60]);
  assert.deepEqual(r.notes.started.get(name), { at: started, since: Date.parse(started), booted: false, gen: up, up });
  assert.equal(r.notes.making.size, 0);
});

test('the next command uses the sandbox that is there', async () => {
  const r = setup(), spec = aSpec(), first = await r.ensure(ANN, 'chat-1', spec);
  r.docker.forget(); r.exec.forget(); r.clock.tick(5000);
  assert.deepEqual(await r.ensure(ANN, 'chat-1', spec), first);
  assert.deepEqual(r.docker.asked(), [`GET /containers/${first.name}/json`], 'nothing is made or started');
  assert.deepEqual(r.exec.calls, [], 'and nothing is prepared a second time');
  assert.equal(r.boots.length, 1);
  assert.equal(r.notes.lastUse.get(first.name), r.clock(), 'but it counts as used now');
});

test('every chat has a sandbox of its own, and so has every user', async () => {
  const r = setup(), spec = aSpec();
  const names = [await r.ensure(ANN, 'chat-1', spec), await r.ensure(ANN, 'chat-2', spec), await r.ensure(BOB, 'chat-1', spec)].map(b => b.name);
  assert.equal(new Set(names).size, 3);
  assert.deepEqual([...r.docker.containers.values()].map(c => c.Labels['sleutel.owner']), [ANN, ANN, BOB]);
});

test('all chats that pick a shared environment use one sandbox', async () => {
  const r = setup(), spec = onDisk({ id: 'proj', scope: 'shared' });
  const one = await r.ensure(ANN, 'chat-1', spec), two = await r.ensure(ANN, 'chat-2', spec), other = await r.ensure(BOB, 'chat-1', spec);
  assert.deepEqual(two, one);
  assert.notEqual(other.name, one.name, 'but never the sandbox of somebody else');
  assert.equal(r.docker.asked().filter(a => a === 'POST /containers/create').length, 2);
});

test('a sandbox that stopped is started again and prepared again; what it had in memory is gone', async () => {
  const r = setup(), spec = aSpec(), first = await r.ensure(ANN, 'chat-1', spec);
  r.docker.containers.get(first.name).running = false; r.docker.forget(); r.exec.forget();
  const again = await r.ensure(ANN, 'chat-1', spec);
  assert.deepEqual(r.docker.asked(), [`GET /containers/${first.name}/json`, 'GET /containers/json', `POST /containers/${first.name}/start`, `GET /containers/${first.name}/json`],
    'a stopped sandbox takes memory again when it starts: there must be room for it');
  assert.deepEqual(r.exec.calls.map(c => c.cmd[2]), [PREPARE]);
  assert.equal(r.boots.length, 2);
  assert.notEqual(again.up, first.up);
  assert.equal(again.gen, again.up, 'its files were in memory: they are new too');
});

test('a workspace on disk is the same one after its sandbox started again', async () => {
  const r = setup(), spec = onDisk(), first = await r.ensure(ANN, 'chat-1', spec);
  assert.equal(first.gen, hash(first.name + r.docker.volumes.get(`${first.name}-ws`).CreatedAt).slice(0, 12));
  r.docker.containers.get(first.name).running = false;
  const again = await r.ensure(ANN, 'chat-1', spec);
  assert.notEqual(again.up, first.up);
  assert.equal(again.gen, first.gen);
});

test('a workspace on disk gets its two volumes before the container, and is watched from then on', async () => {
  const r = setup(), spec = onDisk(), name = boxName(ANN, spec, 'chat-1');
  await r.ensure(ANN, 'chat-1', spec);
  const asked = r.docker.asked();
  assert.ok(asked.indexOf('POST /volumes/create') < asked.indexOf('POST /containers/create'));
  assert.deepEqual(r.docker.calls.filter(c => c.path === '/volumes/create').map(c => c.body), ['ws', 'home'].map(s => ({ Name: `${name}-${s}`,
    Labels: { 'sleutel.sandbox': '1', 'sleutel.owner': ANN, 'sleutel.env': 'work', 'sleutel.scope': 'chat', 'sleutel.disk': '2048' } })));
  assert.deepEqual([r.notes.disks.get(name).quota, r.notes.usage.get(name)], [2048, 10]);
});

test('when something that needs a new container changed, the sandbox is made again and its workspace on disk stays', async () => {
  const r = setup(), spec = onDisk(), first = await r.ensure(ANN, 'chat-1', spec);
  r.docker.forget();
  const again = await r.ensure(ANN, 'chat-1', { ...spec, memMb: 1024, hash: 'spec-2' });
  const asked = r.docker.asked();
  assert.deepEqual(asked.slice(0, 3), [`GET /containers/${first.name}/json`, 'GET /containers/json', `DELETE /containers/${first.name}`], 'the room for the new one first');
  assert.deepEqual(r.docker.calls[2].query, { force: '1', v: '1' });
  assert.ok(asked.includes('POST /containers/create'));
  assert.ok(!asked.some(a => a.startsWith('DELETE /volumes')));
  assert.equal(r.docker.containers.get(first.name).Labels['sleutel.mem'], '1024');
  assert.deepEqual([again.name, again.gen], [first.name, first.gen], 'the same sandbox with the same files');
  assert.notEqual(again.up, first.up);
});

test('a container that cannot be started again is replaced by a new one', async () => {
  const r = setup(), spec = aSpec(), name = boxName(ANN, spec, 'chat-1');
  r.docker.box(name, { labels: labels(ANN), running: false });
  r.docker.answer('POST', `/containers/${name}/start`, dockerError(500, 'cannot start'), 1);
  await r.ensure(ANN, 'chat-1', spec);
  assert.deepEqual(r.docker.asked(), [`GET /containers/${name}/json`, 'GET /containers/json', `POST /containers/${name}/start`, `DELETE /containers/${name}`,
    'POST /containers/create', `POST /containers/${name}/start`, `GET /containers/${name}/json`]);
  assert.equal(r.docker.containers.get(name).running, true);
});

test('with the limited network, the list of hosts is written before the sandbox is made and before each use', async () => {
  const r = setup(), spec = aSpec({ id: 'web', net: 'limited', hosts: ['example.com'] }), name = boxName(ANN, spec, 'chat-1');
  const write = r.egress.writePolicy, when = [];
  r.egress.writePolicy = (n, s) => { when.push(r.docker.containers.has(n) ? 'the container is there' : 'no container yet'); write(n, s); };
  await r.ensure(ANN, 'chat-1', spec);
  await r.ensure(ANN, 'chat-1', { ...spec, hosts: ['example.com', 'example.org'] });
  assert.deepEqual(when, ['no container yet', 'the container is there']);
  assert.deepEqual(r.egress.policies, [{ name, hosts: ['example.com'] }, { name, hosts: ['example.com', 'example.org'] }]);
  // A sandbox that stopped gets the list before it runs again.
  r.docker.containers.get(name).running = false;
  r.egress.writePolicy = (n, s) => { when.push(r.docker.containers.get(n).running ? 'it runs' : 'it is stopped'); write(n, s); };
  await r.ensure(ANN, 'chat-1', { ...spec, hosts: ['example.net'] });
  assert.deepEqual([when[2], r.egress.policies[2]], ['it is stopped', { name, hosts: ['example.net'] }]);
  // Preparing it also waits at the door until the proxy has opened up for this sandbox.
  assert.equal(r.exec.calls[0].cmd[2], PREPARE + ' && { command -v socat >/dev/null || exit 3; } && { n=0; until [ -S /run/egress/proxy.sock ]; do n=$((n+1)); [ $n -gt 80 ] && exit 4; sleep 0.1; done; }');
});

// Writing the list gives a promise that ends when the proxy has taken a changed list over (egressdir.js).
test('a changed list of hosts is in force before the command runs, also in a sandbox that had stopped', async () => {
  const r = setup(), spec = aSpec({ id: 'web', net: 'limited', hosts: ['example.com'] }), name = boxName(ANN, spec, 'chat-1');
  await r.ensure(ANN, 'chat-1', spec);
  let taken; r.egress.writePolicy = () => new Promise(resolve => { taken = resolve; });
  for (const [hosts, how] of [[['example.org'], 'it runs'], [['example.net'], 'it had stopped']]) {
    let done = false; const p = r.ensure(ANN, 'chat-1', { ...spec, hosts }).then(() => { done = true; });
    await settle(10); assert.equal(done, false, `${how}: not before the proxy took the list over`);
    taken(); await p;
    r.docker.containers.get(name).running = false;
  }
});

test('a sandbox that cannot be prepared is removed, and the user hears why', async () => {
  const r = setup(), spec = aSpec(), name = boxName(ANN, spec, 'chat-1');
  r.exec.answer('mkdir -p /workspace/data', { exit: 1 });
  await refused(r.ensure(ANN, 'chat-1', spec), 500, 'The sandbox could not be prepared.');
  assert.equal(r.docker.asked().pop(), `DELETE /containers/${name}`);
  assert.equal(r.docker.containers.has(name), false);
  assert.deepEqual(r.boots, [], 'its scripts are not started');
  assert.equal(r.notes.started.has(name), false, 'and it does not count as prepared');

  const web = aSpec({ id: 'web', net: 'limited', hosts: ['example.com'] });
  r.exec.answer('mkdir -p /workspace/data', { exit: 3 });
  await refused(r.ensure(ANN, 'chat-1', web), 409, 'The image of this environment cannot use the limited network (it has no socat). Rebuild the sandbox images with install.sh.');
  r.exec.answer('mkdir -p /workspace/data', { exit: 4 });
  await refused(r.ensure(ANN, 'chat-1', web), 503, 'The network proxy on the server did not open up for this sandbox. Try again; if it keeps happening, look at the sleutel_egress container.');
  assert.equal(r.docker.containers.size, 0);
});

test('a workspace on disk survives a sandbox that could not be prepared', async () => {
  const r = setup(), spec = onDisk(), name = boxName(ANN, spec, 'chat-1');
  r.exec.answer('mkdir -p /workspace/data', { exit: 1 });
  await refused(r.ensure(ANN, 'chat-1', spec), 500, 'The sandbox could not be prepared.');
  assert.deepEqual([...r.docker.volumes.keys()], [`${name}-ws`, `${name}-home`]);
});

// The clean-up (cleanup.js) lets such a workspace wait for its sandbox as long as the sandbox would have stayed unused.
test('when a sandbox cannot be made again, its workspace on disk stays, and so does when it was last used, counted from this try', async () => {
  const r = setup(), spec = onDisk(), first = await r.ensure(ANN, 'chat-1', spec);
  r.clock.tick(50 * 60000); r.egress.removed.length = 0;
  r.docker.answer('POST', '/containers/create', dockerError(500, 'no room'));
  await assert.rejects(r.ensure(ANN, 'chat-1', { ...spec, memMb: 1024, idleMin: 120, hash: 'spec-2' }), { status: 500 });
  assert.equal(r.docker.containers.has(first.name), false);
  assert.deepEqual([...r.docker.volumes.keys()], [`${first.name}-ws`, `${first.name}-home`]);
  assert.deepEqual([r.notes.lastUse.get(first.name), r.notes.idleMin.get(first.name)], [r.clock(), 120]);
  assert.deepEqual([r.notes.started.has(first.name), r.notes.disks.has(first.name), r.egress.removed], [false, false, [first.name, first.name]], 'what belonged to the container goes');
});

test('when making a sandbox fails, a workspace that was new goes again, and one that was there before stays', async () => {
  const r = setup(), spec = onDisk(), name = boxName(ANN, spec, 'chat-1');
  r.docker.answer('POST', '/containers/create', dockerError(500, 'no room'));
  await assert.rejects(r.ensure(ANN, 'chat-1', spec), { status: 500 });
  assert.equal(r.docker.volumes.size, 0, 'made for this sandbox, removed with it');
  assert.equal(r.notes.making.size, 0);

  r.docker.volume(`${name}-ws`, labels(ANN, { 'sleutel.disk': '2048' })); r.docker.volume(`${name}-home`, labels(ANN, { 'sleutel.disk': '2048' }));
  await assert.rejects(r.ensure(ANN, 'chat-1', spec), { status: 500 });
  assert.deepEqual([...r.docker.volumes.keys()], [`${name}-ws`, `${name}-home`], 'never removes a workspace that was there before');

  const shared = onDisk({ id: 'proj', scope: 'shared' }), sharedName = boxName(ANN, shared, 'chat-1');
  await assert.rejects(r.ensure(ANN, 'chat-1', shared), { status: 500 });
  assert.ok(r.docker.volumes.has(`${sharedName}-ws`), 'and never one of a shared environment');
});

test('when the container stopped under its hands, making sure of the sandbox starts over once', async () => {
  const r = setup(), spec = aSpec(), name = boxName(ANN, spec, 'chat-1');
  r.exec.answer('mkdir -p /workspace/data', () => { r.docker.containers.get(name).running = false; throw new Error('exec start failed 409'); }, 1);
  const box = await r.ensure(ANN, 'chat-1', spec);
  assert.equal(box.name, name);
  assert.deepEqual(r.docker.asked().slice(5), [`GET /containers/${name}/json`,            // what happened? it is there, but stopped
    `GET /containers/${name}/json`, 'GET /containers/json', `POST /containers/${name}/start`, `GET /containers/${name}/json`]);
  assert.equal(r.exec.ran('mkdir -p /workspace/data').length, 2);
});

// When it starts over for a plain run, the scripts stay due as on the first try (lib/setup.js boot with how.plain):
// a plain run never starts them, also on this way round.
test('starting over for a plain run still leaves the scripts of the environment alone', async () => {
  const r = setup(), spec = aSpec({ id: 'work', scope: 'chat', start: 'redis-server --daemonize yes\n' }), name = boxName(ANN, spec, 'chat-1');
  r.exec.answer('mkdir -p /workspace/data', () => { r.docker.containers.get(name).running = false; throw new Error('exec start failed 409'); }, 1);
  await r.ensure(ANN, 'chat-1', spec, { plain: true });
  assert.deepEqual(r.boots, [[name, spec, { plain: true }]], 'the scripts were asked about with plain once, on the second try');
  assert.equal(r.notes.started.get(name).bootDue, true);
});

test('an error is not tried again when the container still runs, or when it is an answer for the user', async () => {
  const r = setup(), spec = aSpec();
  r.exec.answer('mkdir -p /workspace/data', new Error('exec start failed 500'));
  await assert.rejects(r.ensure(ANN, 'chat-1', spec), /exec start failed 500/);
  assert.equal(r.exec.calls.length, 1);
  r.exec.forget(); r.exec.answer('mkdir -p /workspace/data', { exit: 1 });
  await refused(r.ensure(ANN, 'chat-2', spec), 500, 'The sandbox could not be prepared.');
  assert.equal(r.exec.calls.length, 1);
});

test('a user gets at most so many sandboxes: the one that was unused longest makes room', async () => {
  const r = setup({ MAX_PER_USER: 2 });
  r.docker.box('sbx-000000000000000000a1', { labels: labels(ANN), created: 100 });
  r.docker.box('sbx-000000000000000000a2', { labels: labels(ANN), created: 200 });
  r.docker.box('sbx-000000000000000000b1', { labels: labels(BOB), created: 50 });
  r.notes.lastUse.set('sbx-000000000000000000a1', 900000).set('sbx-000000000000000000a2', 800000);    // a1 was made first, but used last
  const box = await r.ensure(ANN, 'chat-9', aSpec());
  assert.deepEqual([...r.docker.containers.keys()], ['sbx-000000000000000000a1', 'sbx-000000000000000000b1', box.name]);
});

test('a sandbox that runs a command never makes room; when all of them do, the user has to wait', async () => {
  const r = setup({ MAX_PER_USER: 2 });
  r.docker.box('sbx-000000000000000000a1', { labels: labels(ANN), created: 100 });
  r.docker.box('sbx-000000000000000000a2', { labels: labels(ANN), created: 200 });
  r.busy.add('sbx-000000000000000000a1');
  const box = await r.ensure(ANN, 'chat-9', aSpec());
  assert.deepEqual([...r.docker.containers.keys()], ['sbx-000000000000000000a1', box.name], 'the older one is busy, so the other one went');
  r.busy.add(box.name);
  await refused(r.ensure(ANN, 'chat-10', aSpec()), 429, 'All 2 of your sandboxes are running a command. Wait for one to finish.');
  assert.deepEqual([...r.docker.containers.keys()], ['sbx-000000000000000000a1', box.name]);
  assert.equal(r.notes.making.size, 0);
});

test('the sandboxes together stay within the memory of the server', async () => {
  const r = setup({ total: 1536 });
  r.docker.box('sbx-000000000000000000a1', { labels: labels(ANN, { 'sleutel.mem': '1024' }) });
  r.docker.box('sbx-000000000000000000a2', { labels: labels(ANN, { 'sleutel.mem': '1024' }), running: false });        // stopped: holds no memory
  const box = await r.ensure(ANN, 'chat-9', aSpec({ memMb: 768 }));
  assert.deepEqual([...r.docker.containers.keys()], ['sbx-000000000000000000a2', box.name], 'the running one of this user made room');
});

test('a user never makes room in the memory by removing the sandbox of somebody else', async () => {
  const r = setup({ total: 1536 });
  r.docker.box('sbx-000000000000000000b1', { labels: labels(BOB, { 'sleutel.mem': '1024' }) });
  await refused(r.ensure(ANN, 'chat-9', aSpec({ memMb: 768 })), 503, 'The server has no memory left for another sandbox right now. Try again in a few minutes.');
  assert.deepEqual([...r.docker.containers.keys()], ['sbx-000000000000000000b1']);
  await r.ensure(ANN, 'chat-9', aSpec({ memMb: 512 }));                                                           // this much is left
});

// The room for a sandbox is counted from the containers Docker lists. Requests that came at the same moment used to
// count before any of them had made its container, so all of them found room.
test('the first commands of many chats at once make no more sandboxes than a user may have', async () => {
  const r = setup({ MAX_PER_USER: 3 }), spec = aSpec(), chats = [1, 2, 3, 4, 5, 6, 7, 8].map(i => `chat-${i}`);
  for (const c of chats) r.busy.add(boxName(ANN, spec, c));                     // the queue of the runner holds every one of them
  const done = await Promise.allSettled(chats.map(c => r.ensure(ANN, c, spec)));
  assert.equal(r.docker.containers.size, 3);
  assert.deepEqual(done.map(d => d.status), ['fulfilled', 'fulfilled', 'fulfilled', 'rejected', 'rejected', 'rejected', 'rejected', 'rejected']);
  for (const d of done.slice(3)) assert.deepEqual([d.reason.code, d.reason.message], [429, 'All 3 of your sandboxes are running a command. Wait for one to finish.']);
  assert.equal(r.notes.making.size, 0);
});

test('the first commands of several users at once stay within the memory of the server together', async () => {
  const r = setup({ total: 1228 }), spec = aSpec({ memMb: 1024 }), users = [ANN, BOB, 'cccccccc3333', 'dddddddd4444'];
  const done = await Promise.allSettled(users.map(u => r.ensure(u, 'chat-1', spec)));
  assert.deepEqual(done.map(d => d.status), ['fulfilled', 'rejected', 'rejected', 'rejected']);
  for (const d of done.slice(1)) assert.deepEqual([d.reason.code, d.reason.message], [503, 'The server has no memory left for another sandbox right now. Try again in a few minutes.']);
  assert.deepEqual([...r.docker.containers.values()].map(c => c.Labels['sleutel.owner']), [ANN]);
});

test('a stopped sandbox is only started again when the server has the memory for it', async () => {
  const r = setup({ total: 1536 }), spec = aSpec({ memMb: 768 }), name = boxName(ANN, spec, 'chat-1');
  r.docker.box('sbx-000000000000000000b1', { labels: labels(BOB, { 'sleutel.mem': '1024' }) });
  r.docker.box(name, { labels: labels(ANN, { 'sleutel.mem': '768', 'sleutel.spec': spec.hash }), running: false });
  await refused(r.ensure(ANN, 'chat-1', spec), 503, 'The server has no memory left for another sandbox right now. Try again in a few minutes.');
  assert.equal(r.docker.containers.get(name).running, false, 'it stays as it is, with its files');
  r.docker.containers.get('sbx-000000000000000000b1').running = false;
  await r.ensure(ANN, 'chat-1', spec);
  assert.equal(r.docker.containers.get(name).running, true);
});

test('when a setting changed and the server has no room for the new container, the old one keeps running with its files', async () => {
  const r = setup({ total: 1536 }), spec = onDisk(), first = await r.ensure(ANN, 'chat-1', spec);
  r.docker.box('sbx-000000000000000000b1', { labels: labels(BOB, { 'sleutel.mem': '1024' }) });
  await refused(r.ensure(ANN, 'chat-1', { ...spec, memMb: 1024, hash: 'spec-2' }), 503, 'The server has no memory left for another sandbox right now. Try again in a few minutes.');
  const old = r.docker.containers.get(first.name);
  assert.deepEqual([old.running, old.Labels['sleutel.spec']], [true, spec.hash]);
  assert.deepEqual([...r.docker.volumes.keys()], [`${first.name}-ws`, `${first.name}-home`]);
  assert.deepEqual(await r.ensure(ANN, 'chat-1', spec), first, 'and is used as before');
});

test('removing the sandbox of a chat takes its workspace on disk along, and what was remembered about it', async () => {
  const r = setup(), spec = onDisk(), { name } = await r.ensure(ANN, 'chat-1', spec);
  r.docker.forget();
  await r.removeBox(name);
  assert.deepEqual(r.docker.asked(), [`GET /containers/${name}/json`,                    // whose kind of workspace is it?
    `DELETE /containers/${name}`, `DELETE /volumes/${name}-ws`, `DELETE /volumes/${name}-home`]);
  assert.deepEqual(r.docker.calls[1].query, { force: '1', v: '1' });
  assert.deepEqual([r.docker.containers.size, r.docker.volumes.size], [0, 0]);
  for (const note of ['lastUse', 'idleMin', 'started', 'disks', 'usage']) assert.equal(r.notes[note].has(name), false, note);
  assert.deepEqual(r.egress.removed, [name]);
});

test('the workspace of a shared environment stays when its sandbox is removed, until it is wiped', async () => {
  const r = setup(), spec = onDisk({ id: 'proj', scope: 'shared' }), { name } = await r.ensure(ANN, 'chat-1', spec);
  await r.removeBox(name);
  assert.equal(r.docker.containers.has(name), false);
  assert.deepEqual([...r.docker.volumes.keys()], [`${name}-ws`, `${name}-home`]);
  assert.equal(r.notes.usage.get(name), 10, 'its size is still known');
  await r.removeBox(name);                                 // no container any more: counts as shared, nothing is touched
  assert.equal(r.docker.volumes.size, 2);
  await r.removeBox(name, { wipe: true });
  assert.equal(r.docker.volumes.size, 0);
  assert.equal(r.notes.usage.has(name), false);
});

test('when the kind of workspace is given, Docker is not asked for it', async () => {
  const r = setup();
  r.docker.box('sbx-000000000000000000a1', { labels: labels(ANN, { 'sleutel.scope': 'shared' }) });
  await r.removeBox('sbx-000000000000000000a1', { scope: 'chat' });
  assert.deepEqual(r.docker.asked(), ['DELETE /containers/sbx-000000000000000000a1', 'DELETE /volumes/sbx-000000000000000000a1-ws', 'DELETE /volumes/sbx-000000000000000000a1-home']);
});

// Ann has two sandboxes of chats (one with a workspace on disk), the sandbox of a shared environment, and two
// workspaces without a sandbox: one of a chat and one of a shared environment. Bob has a sandbox too.
function household(r) {
  const vol = (name, over) => { for (const s of ['ws', 'home']) r.docker.volume(`${name}-${s}`, labels(ANN, over)); };
  r.docker.box('sbx-000000000000000000a1', { labels: labels(ANN, { 'sleutel.env': 'e1' }) });
  r.docker.box('sbx-000000000000000000a2', { labels: labels(ANN, { 'sleutel.env': 'e1' }) }); vol('sbx-000000000000000000a2', { 'sleutel.env': 'e1' });
  r.docker.box('sbx-000000000000000000a3', { labels: labels(ANN, { 'sleutel.env': 'e2', 'sleutel.scope': 'shared' }) }); vol('sbx-000000000000000000a3', { 'sleutel.env': 'e2', 'sleutel.scope': 'shared' });
  vol('sbx-000000000000000000a4', { 'sleutel.env': 'e1' });
  vol('sbx-000000000000000000a5', { 'sleutel.env': 'e3', 'sleutel.scope': 'shared' });
  r.docker.box('sbx-000000000000000000b1', { labels: labels(BOB, { 'sleutel.env': 'e1' }) });
}
// What is left on the server: the containers and then the volumes, by the last letters of their names.
const left = r => [...r.docker.containers.keys(), ...r.docker.volumes.keys()].map(n => n.replace('sbx-000000000000000000', '')).join(' ');

test('stop removes all sandboxes of a user and the workspaces of chats; shared workspaces stay', async () => {
  const r = setup(); household(r);
  assert.deepEqual(await r.stop({ owner: ANN }), { ok: true, removed: 4 });          // a1, a2, a3 and the stored a4
  assert.equal(left(r), 'b1 a3-ws a3-home a5-ws a5-home');
});

test('stop with wipe removes the shared workspaces too', async () => {
  const r = setup(); household(r);
  assert.deepEqual(await r.stop({ owner: ANN, wipe: true }), { ok: true, removed: 5 });
  assert.equal(left(r), 'b1');
});

test('stop can be asked for one sandbox, or for those of one environment', async () => {
  const r = setup(); household(r);
  assert.deepEqual(await r.stop({ owner: ANN, box: 'sbx-000000000000000000a2' }), { ok: true, removed: 1 });
  assert.equal(left(r), 'a1 a3 b1 a3-ws a3-home a4-ws a4-home a5-ws a5-home');
  assert.deepEqual(await r.stop({ owner: ANN, env: 'e1' }), { ok: true, removed: 2 });   // a1 and the stored a4
  assert.equal(left(r), 'a3 b1 a3-ws a3-home a5-ws a5-home');
  assert.deepEqual(await r.stop({ owner: ANN, env: 'e2', wipe: true }), { ok: true, removed: 1 });
  assert.equal(left(r), 'b1 a5-ws a5-home');
});

test('stop never touches what belongs to somebody else, or a workspace that is being made', async () => {
  const r = setup(); household(r);
  assert.deepEqual(await r.stop({ owner: ANN, box: 'sbx-000000000000000000b1' }), { ok: true, removed: 0 });
  assert.deepEqual(await r.stop({ owner: 'cccccccc3333' }), { ok: true, removed: 0 });
  r.notes.making.add('sbx-000000000000000000a4');
  assert.deepEqual(await r.stop({ owner: ANN, box: 'sbx-000000000000000000a4' }), { ok: true, removed: 0 });
  assert.equal(left(r), 'a1 a2 a3 b1 a2-ws a2-home a3-ws a3-home a4-ws a4-home a5-ws a5-home');
});

/* ---------------- stop by chat ---------------- */

// Sandboxes made by the runner as it makes them, one per [owner, chat, spec]. Gives each one's name under a short
// key: "chat-1 alpha", and "bob chat-1 alpha" for Bob's.
async function made(r, list) {
  const names = {};
  for (const [who, chat, spec] of list) names[`${who === BOB ? 'bob ' : ''}${chat} ${spec.id}`] = (await r.ensure(who, chat, spec)).name;
  return names;
}
// Two chats of Ann, each with a sandbox in two environments: chat-1 in alpha and in beta (beta with a workspace on
// disk), chat-2 in alpha and in gamma (gamma on disk too). Bob has a chat-1 in alpha as well.
const twoChats = r => made(r, [[ANN, 'chat-1', aSpec({ id: 'alpha' })], [ANN, 'chat-1', onDisk({ id: 'beta' })],
  [ANN, 'chat-2', aSpec({ id: 'alpha' })], [ANN, 'chat-2', onDisk({ id: 'gamma' })], [BOB, 'chat-1', aSpec({ id: 'alpha' })]]);
// What is left on the server, by those keys: the containers, then the volumes of the workspaces on disk.
const kept = (r, names) => {
  const key = new Map(Object.entries(names).map(([k, n]) => [n, k])), of = n => key.get(n) || n;
  return [...[...r.docker.containers.keys()].map(of), ...[...r.docker.volumes.keys()].map(v => { const b = v.replace(/-(ws|home)$/, ''); return of(b) + v.slice(b.length); })];
};

test('stop can be asked for the sandboxes of one chat, in every environment', async () => {
  const r = setup({ MAX_PER_USER: 9 }), names = await twoChats(r);
  for (const k of ['chat-1 alpha', 'chat-2 alpha']) r.notes.replaced.set(names[k], { reason: 'idle', jobs: [], at: 0, idleMin: 60 });
  assert.deepEqual(await r.stop({ owner: ANN, session: 'chat-1' }), { ok: true, removed: 2 });
  assert.deepEqual(kept(r, names), ['chat-2 alpha', 'chat-2 gamma', 'bob chat-1 alpha', 'chat-2 gamma-ws', 'chat-2 gamma-home'],
    'chat-1 in alpha and in beta are gone with the workspace of beta; chat-2 keeps both of its sandboxes, and Bob his');
  assert.deepEqual([r.notes.replaced.has(names['chat-1 alpha']), r.notes.replaced.has(names['chat-2 alpha'])], [false, true], 'what she removed herself has nothing to tell');
  assert.deepEqual(await r.stop({ owner: ANN, session: 'chat-1' }), { ok: true, removed: 0 }, 'a second time there is nothing left of that chat');
  assert.deepEqual(kept(r, names), ['chat-2 alpha', 'chat-2 gamma', 'bob chat-1 alpha', 'chat-2 gamma-ws', 'chat-2 gamma-home']);
});

test('stop for one chat and one environment removes that one sandbox', async () => {
  const r = setup({ MAX_PER_USER: 9 }), names = await twoChats(r);
  assert.deepEqual(await r.stop({ owner: ANN, session: 'chat-1', env: 'alpha' }), { ok: true, removed: 1 });
  assert.deepEqual(kept(r, names), ['chat-1 beta', 'chat-2 alpha', 'chat-2 gamma', 'bob chat-1 alpha', 'chat-1 beta-ws', 'chat-1 beta-home', 'chat-2 gamma-ws', 'chat-2 gamma-home'],
    'the alpha sandbox of chat-2 stays, though it is of the same environment');
  assert.deepEqual(await r.stop({ owner: ANN, session: 'chat-2', env: 'beta', wipe: true }), { ok: true, removed: 0 }, 'chat-2 has no sandbox in beta');
  assert.deepEqual(await r.stop({ owner: ANN, session: 'chat-1', env: 'beta' }), { ok: true, removed: 1 });
  assert.deepEqual(kept(r, names), ['chat-2 alpha', 'chat-2 gamma', 'bob chat-1 alpha', 'chat-2 gamma-ws', 'chat-2 gamma-home']);
});

test('stop for a chat never touches a shared workspace, also with wipe', async () => {
  const r = setup({ MAX_PER_USER: 9 }), shared = onDisk({ id: 'proj', scope: 'shared' });
  const names = await made(r, [[ANN, 'chat-1', shared], [ANN, 'chat-1', aSpec({ id: 'alpha' })], [ANN, 'chat-2', shared]]);
  assert.equal(names['chat-1 proj'], names['chat-2 proj'], 'one sandbox for all chats of a shared environment');
  assert.deepEqual(await r.stop({ owner: ANN, session: 'chat-1', wipe: true }), { ok: true, removed: 1 });
  assert.deepEqual(kept(r, names), ['chat-2 proj', 'chat-2 proj-ws', 'chat-2 proj-home'], 'only the alpha sandbox of chat-1 went');
  assert.deepEqual(await r.stop({ owner: ANN, session: 'chat-1', env: 'proj', wipe: true }), { ok: true, removed: 0 }, 'not even when the environment is named');
  await r.removeBox(names['chat-1 proj']);                                    // its container goes; the workspace stays stored
  assert.deepEqual(await r.stop({ owner: ANN, session: 'chat-2', wipe: true }), { ok: true, removed: 0 }, 'nor when it is only stored');
  assert.deepEqual(kept(r, names), ['chat-2 proj-ws', 'chat-2 proj-home']);
});

test('stop for a chat removes its workspace on disk as stop by box does', async () => {
  // chat-1 has a sandbox with a workspace on disk in beta, and a workspace in delta that is stored without its
  // sandbox; chat-2 has one in gamma. The same server twice: once stopped by chat, once box by box.
  const seen = [];
  for (const how of ['by chat', 'by box']) {
    const r = setup({ MAX_PER_USER: 9 }), names = await made(r, [[ANN, 'chat-1', onDisk({ id: 'beta' })], [ANN, 'chat-1', onDisk({ id: 'delta' })], [ANN, 'chat-2', onDisk({ id: 'gamma' })]]);
    await r.removeBox(names['chat-1 delta'], { scope: 'shared' });              // stored: as a sandbox about to be made again leaves it
    r.docker.forget(); r.egress.removed.length = 0;
    if (how === 'by chat') assert.deepEqual(await r.stop({ owner: ANN, session: 'chat-1' }), { ok: true, removed: 2 });
    else for (const k of ['chat-1 beta', 'chat-1 delta']) assert.deepEqual(await r.stop({ owner: ANN, box: names[k] }), { ok: true, removed: 1 });
    assert.deepEqual(kept(r, names), ['chat-2 gamma', 'chat-2 gamma-ws', 'chat-2 gamma-home'], how);
    for (const note of ['lastUse', 'idleMin', 'started', 'disks', 'usage']) assert.equal(r.notes[note].has(names['chat-1 beta']), false, `${how}: ${note}`);
    assert.equal(r.notes.usage.has(names['chat-1 delta']), false, `${how}: the size of the stored workspace is forgotten`);
    assert.equal(r.notes.usage.has(names['chat-2 gamma']), true, 'what is known of chat-2 stays');
    const notes = Object.fromEntries(Object.entries(r.notes).filter(([, m]) => m instanceof Map || m instanceof Set).map(([k, m]) => [k, [...m.keys()].sort()]));
    seen.push({ egress: r.egress.removed.slice(), removed: r.docker.asked().filter(a => a.startsWith('DELETE')), notes });
  }
  assert.deepEqual(seen[0], seen[1], 'the same containers and volumes are removed, in the same order, and the same is remembered after');
});

test('stop for a chat leaves a workspace alone that is being made', async () => {
  const r = setup({ MAX_PER_USER: 9 }), names = await made(r, [[ANN, 'chat-1', onDisk({ id: 'beta' })]]);
  await r.removeBox(names['chat-1 beta'], { scope: 'shared' });
  r.notes.making.add(names['chat-1 beta']);                                   // its sandbox is being made again
  assert.deepEqual(await r.stop({ owner: ANN, session: 'chat-1', wipe: true }), { ok: true, removed: 0 });
  assert.deepEqual(kept(r, names), ['chat-1 beta-ws', 'chat-1 beta-home']);
});

test('stop for a chat finds sandboxes made before this change', async () => {
  // A container and a stored workspace with the labels the runner gives them today, which name no chat; and a
  // sandbox of the default environment from before environments were labelled at all.
  const r = setup(), name = (env, chat) => boxName(ANN, { id: env, scope: 'chat' }, chat);
  for (const chat of ['chat-1', 'chat-2']) {
    r.docker.box(name('alpha', chat), { labels: labels(ANN, { 'sleutel.env': 'alpha' }) });
    for (const s of ['ws', 'home']) r.docker.volume(`${name('beta', chat)}-${s}`, { 'sleutel.owner': ANN, 'sleutel.env': 'beta', 'sleutel.scope': 'chat', 'sleutel.disk': '2048' });
    r.docker.box(name('default', chat), { labels: { 'sleutel.owner': ANN, 'sleutel.spec': 'spec-0' } });
  }
  const names = { 'chat-2 alpha': name('alpha', 'chat-2'), 'chat-2 beta': name('beta', 'chat-2'), 'chat-2 default': name('default', 'chat-2') };
  assert.deepEqual(await r.stop({ owner: ANN, session: 'chat-1' }), { ok: true, removed: 3 });
  assert.deepEqual(kept(r, names), ['chat-2 alpha', 'chat-2 default', 'chat-2 beta-ws', 'chat-2 beta-home']);
});

test('stop for a chat leaves a chat whose name only starts the same alone', async () => {
  const r = setup({ MAX_PER_USER: 9 });
  const names = await made(r, [[ANN, 'chat-1', aSpec({ id: 'alpha' })], [ANN, 'chat-10', aSpec({ id: 'alpha' })], [ANN, 'chat-1_alpha-2', aSpec({ id: 'alpha' })], [ANN, 'chat-1x', onDisk({ id: 'beta' })]]);
  assert.deepEqual(await r.stop({ owner: ANN, session: 'chat-1' }), { ok: true, removed: 1 });
  assert.deepEqual(kept(r, names), ['chat-10 alpha', 'chat-1_alpha-2 alpha', 'chat-1x beta', 'chat-1x beta-ws', 'chat-1x beta-home']);
});

test('stop by box still wins over a chat, and naming nothing still means everything', async () => {
  const r = setup({ MAX_PER_USER: 9 }), names = await twoChats(r);
  assert.deepEqual(await r.stop({ owner: ANN, box: names['chat-2 gamma'], session: 'chat-1' }), { ok: true, removed: 1 });
  assert.deepEqual(kept(r, names), ['chat-1 alpha', 'chat-1 beta', 'chat-2 alpha', 'bob chat-1 alpha', 'chat-1 beta-ws', 'chat-1 beta-home']);
  assert.deepEqual(await r.stop({ owner: ANN }), { ok: true, removed: 3 });
  assert.deepEqual(kept(r, names), ['bob chat-1 alpha']);
});

/* ---------------- why a sandbox was replaced ---------------- */

// What the next answer to the chat of a sandbox will say about it (run.js), as far as this part noted it.
const why = (r, name) => { const n = r.notes.replaced.get(name); return n && { reason: n.reason, jobs: n.jobs }; };
// How the runner asks a sandbox which background jobs of the "job" helper still run in it.
const JOBS = 'p in /tmp/.jobs/*.pid';
const A1 = 'sbx-000000000000000000a1', A2 = 'sbx-000000000000000000a2';

test('a sandbox removed to make room leaves a note for its chat: why, and which of its jobs were still running', async () => {
  const r = setup({ MAX_PER_USER: 2 });
  r.docker.box(A1, { labels: labels(ANN), created: 100 });
  r.docker.box(A2, { labels: labels(ANN), created: 200, running: false });
  r.notes.lastUse.set(A1, 800000).set(A2, 900000);                          // a1 was used longest ago
  r.notes.idleMin.set(A1, 30);
  r.exec.answer(JOBS, c => ({ stdout: c.name === A1 ? 'web\nbuild\n' : '' }));
  const box = await r.ensure(ANN, 'chat-9', aSpec());
  assert.deepEqual(r.notes.replaced.get(A1), { reason: 'room', jobs: ['web', 'build'], at: r.clock(), idleMin: 30 });
  assert.deepEqual(r.exec.ran(JOBS).map(c => [c.name, c.cmd[0], c.how]), [[A1, 'sh', { limit: 4096, timeoutMs: 1500 }]], 'asked just before it went');
  assert.equal(r.notes.replaced.has(box.name), false, 'the sandbox that needed the room is new: there is nothing to tell its chat');
  await r.ensure(ANN, 'chat-10', aSpec());                                   // a2 goes now: it was stopped, so no job of it ran
  assert.deepEqual(why(r, A2), { reason: 'room', jobs: [] });
  assert.equal(r.exec.ran(JOBS).length, 1, 'a sandbox that is not running is not asked');
});

test('a sandbox removed to make room in the memory of the server leaves a note too', async () => {
  const r = setup({ total: 1536 });
  r.docker.box(A1, { labels: labels(ANN, { 'sleutel.mem': '1024' }) });
  r.exec.answer(JOBS, { stdout: 'serve\n' });
  await r.ensure(ANN, 'chat-9', aSpec({ memMb: 768 }));
  assert.deepEqual(why(r, A1), { reason: 'room', jobs: ['serve'] });
});

test('a sandbox made again because a setting changed leaves a note with its jobs; one that had stopped had none running', async () => {
  const r = setup(), spec = onDisk(), first = await r.ensure(ANN, 'chat-1', spec);
  r.exec.answer(JOBS, { stdout: 'web\n' });
  await r.ensure(ANN, 'chat-1', { ...spec, memMb: 1024, hash: 'spec-2' });
  assert.deepEqual(why(r, first.name), { reason: 'settings', jobs: ['web'] });
  assert.equal(r.exec.ran(JOBS)[0].name, first.name);
  r.notes.replaced.clear(); r.exec.forget();
  r.docker.containers.get(first.name).running = false;
  await r.ensure(ANN, 'chat-1', { ...spec, memMb: 768, hash: 'spec-3' });
  assert.deepEqual(why(r, first.name), { reason: 'settings', jobs: [] });
  assert.deepEqual(r.exec.ran(JOBS), []);
  r.notes.replaced.clear();
  await r.ensure(ANN, 'chat-1', { ...spec, memMb: 768, hash: 'spec-3' });
  assert.equal(r.notes.replaced.size, 0, 'the same settings again: nothing was replaced');
});

test('a sandbox found stopped is started again with a note: for its disk when the watch stopped it, else it was found gone', async () => {
  const r = setup(), spec = aSpec(), first = await r.ensure(ANN, 'chat-1', spec);
  r.docker.containers.get(first.name).running = false;                      // Docker or the whole server was started again
  await r.ensure(ANN, 'chat-1', spec);
  assert.deepEqual(why(r, first.name), { reason: 'gone', jobs: [] });
  const work = onDisk(), box = await r.ensure(ANN, 'chat-2', work);
  r.notes.disks.get(box.name).killed = 'quota'; r.docker.containers.get(box.name).running = false;   // the watch on its workspace stopped it
  await r.ensure(ANN, 'chat-2', work);
  assert.deepEqual(why(r, box.name), { reason: 'disk', jobs: [] });
  assert.equal(r.docker.containers.get(box.name).running, true);
});

test('the clean-up gives its reason when it removes a sandbox; the user removing one, or one that could not be prepared, leaves no note', async () => {
  const r = setup(), spec = aSpec(), { name } = await r.ensure(ANN, 'chat-1', spec);
  await r.removeBox(name, { scope: 'chat', why: 'idle' });
  assert.deepEqual(r.notes.replaced.get(name), { reason: 'idle', jobs: [], at: r.clock(), idleMin: 60 });
  assert.equal(r.notes.lastUse.has(name), false, 'what else was remembered about it goes as before');
  const other = await r.ensure(ANN, 'chat-2', spec);
  await r.stop({ owner: ANN, box: other.name });
  assert.equal(r.notes.replaced.has(other.name), false);
  r.exec.answer('mkdir -p /workspace/data', { exit: 1 }, 1);
  await refused(r.ensure(ANN, 'chat-3', spec), 500, 'The sandbox could not be prepared.');
  assert.equal(r.notes.replaced.has(boxName(ANN, spec, 'chat-3')), false, 'the user heard what went wrong');
  assert.deepEqual([...r.notes.replaced.keys()], [name]);
});

test('the jobs of a sandbox are names the job helper allows, at most eight; a sandbox that does not answer has none', async () => {
  const r = setup({ MAX_PER_USER: 1 });
  r.docker.box(A1, { labels: labels(ANN) });
  r.exec.answer(JOBS, { stdout: `web\n../../etc\n\nhas space\n${'x'.repeat(41)}\n-dash\nj1\nj2\nj3\nj4\nj5\nj6\nj7\nj8\n` });
  const box = await r.ensure(ANN, 'chat-1', aSpec());
  assert.deepEqual(why(r, A1), { reason: 'room', jobs: ['web', 'j1', 'j2', 'j3', 'j4', 'j5', 'j6', 'j7'] });
  r.exec.answer(JOBS, new Error('the sandbox does not answer'));
  await r.ensure(ANN, 'chat-2', aSpec());
  assert.deepEqual(why(r, box.name), { reason: 'room', jobs: [] });
});

// Listing the jobs takes a moment, and a command for that sandbox may come meanwhile: it starts in it at once.
test('a sandbox that gets a command while its jobs are being listed does not make room: another one does, or the user waits', async () => {
  const r = setup({ MAX_PER_USER: 2 });
  r.docker.box(A1, { labels: labels(ANN), created: 100 });
  r.docker.box(A2, { labels: labels(ANN), created: 200 });
  r.exec.answer(JOBS, c => { if (c.name === A1) r.busy.add(A1); return { stdout: '' }; });   // a command for a1 comes meanwhile
  const box = await r.ensure(ANN, 'chat-9', aSpec());
  assert.deepEqual([...r.docker.containers.keys()], [A1, box.name], 'a1 has work now: a2 went instead');
  assert.deepEqual([why(r, A1), why(r, A2)], [undefined, { reason: 'room', jobs: [] }]);
  r.exec.answer(JOBS, c => { r.busy.add(c.name); return { stdout: '' }; });                  // and now one comes for the last one too
  await refused(r.ensure(ANN, 'chat-10', aSpec()), 429, 'All 2 of your sandboxes are running a command. Wait for one to finish.');
  assert.deepEqual([...r.docker.containers.keys()], [A1, box.name]);
  const mem = setup({ total: 1536 });                                                          // the same when the memory of the server is short
  mem.docker.box(A1, { labels: labels(ANN, { 'sleutel.mem': '1024' }) });
  mem.exec.answer(JOBS, () => { mem.busy.add(A1); return { stdout: '' }; });
  await refused(mem.ensure(ANN, 'chat-9', aSpec({ memMb: 768 })), 503, 'The server has no memory left for another sandbox right now. Try again in a few minutes.');
  assert.deepEqual([[...mem.docker.containers.keys()], mem.notes.replaced.size], [[A1], 0]);
});

// The clean-up works from the list of sandboxes it took when it began, and making room from the list it took then.
test('a sandbox that is gone already when it is removed keeps the note of the removal that took it; one Docker would not remove has none', async () => {
  const r = setup(), spec = onDisk({ scope: 'shared' }), { name } = await r.ensure(ANN, 'chat-1', spec);
  r.exec.answer(JOBS, { stdout: 'web\n' });
  await r.removeBox(name, { scope: 'shared', why: 'room', jobs: ['web'] });
  await r.removeBox(name, { scope: 'shared', why: 'idle' });
  assert.deepEqual(why(r, name), { reason: 'room', jobs: ['web'] });
  const other = await r.ensure(ANN, 'chat-2', aSpec());
  r.docker.answer('DELETE', `/containers/${other.name}`, dockerError(500, 'Docker is restarting'), 1);
  await r.removeBox(other.name, { scope: 'chat', why: 'idle' });
  assert.equal(r.notes.replaced.has(other.name), false);
});

test('what the user removes herself has nothing to tell: a note about it goes with it', async () => {
  const r = setup({ MAX_PER_USER: 1 }), shared = onDisk({ id: 'proj', scope: 'shared' });
  const s = await r.ensure(ANN, 'chat-1', shared);
  const c = await r.ensure(ANN, 'chat-2', aSpec());                           // the shared sandbox goes for room; its workspace stays
  assert.deepEqual(why(r, s.name), { reason: 'room', jobs: [] });
  await r.stop({ owner: ANN, env: 'proj' });                                  // without wipe, nothing of it is removed: the note stays
  assert.deepEqual(why(r, s.name), { reason: 'room', jobs: [] });
  await r.stop({ owner: ANN, env: 'proj', wipe: true });                      // she wipes that environment
  assert.equal(r.notes.replaced.has(s.name), false);
  r.docker.containers.get(c.name).running = false;                            // found stopped and started again: a note...
  await r.ensure(ANN, 'chat-2', aSpec());
  assert.deepEqual(why(r, c.name), { reason: 'gone', jobs: [] });
  await r.stop({ owner: ANN, box: c.name });                                  // ...that goes when she removes that sandbox
  assert.equal(r.notes.replaced.has(c.name), false);
});

// Making room happens in the line that makes and starts every sandbox of the server, so other users wait for it.
test('the jobs are asked for for a second and a half at most; an answer that came too late counts as none', async () => {
  const r = setup({ MAX_PER_USER: 1 });
  r.docker.box(A1, { labels: labels(ANN) });
  r.exec.answer(JOBS, { late: true, stdout: 'web\nbu' });                    // cut off in the middle of a name
  await r.ensure(ANN, 'chat-1', aSpec());
  assert.deepEqual(why(r, A1), { reason: 'room', jobs: [] });
  assert.deepEqual(r.exec.ran(JOBS).map(c => c.how), [{ limit: 4096, timeoutMs: 1500 }]);
});

// A plain run (a command a kept prefix let through) does not start the scripts of its environment, which run in a login
// shell (lib/setup.js): the sandbox is made and prepared, and its scripts are noted as due.
test('a sandbox made for a plain run is prepared without starting its scripts, which are noted as due', async () => {
  const r = setup(), spec = aSpec({ id: 'work', scope: 'chat', start: 'redis-server --daemonize yes\n' }), name = boxName(ANN, spec, 'chat-1');
  await r.ensure(ANN, 'chat-1', spec, { plain: true });
  assert.deepEqual(r.boots, [[name, spec, { plain: true }]]);
  assert.equal(r.notes.started.get(name).bootDue, true);
  const other = aSpec({ id: 'none', scope: 'chat' }), n2 = boxName(ANN, other, 'chat-1');
  await r.ensure(ANN, 'chat-1', other, { plain: true });
  assert.equal(Object.hasOwn(r.notes.started.get(n2), 'bootDue'), false, 'no scripts: nothing due');
});
