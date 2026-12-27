'use strict';
// The status report (lib/status.js): what the server offers, its limits, and the sandboxes and stored workspaces
// of the user who asks.
const test = require('node:test');
const assert = require('node:assert/strict');
const createStatus = require('../../lib/status');
const createInventory = require('../../lib/inventory');
const createNets = require('../../lib/nets');
const createNotes = require('../../lib/notes');
const createStorage = require('../../lib/storage');
const { fakeClock, fakeDocker, fakeEgress, dockerError } = require('./fakes');

const ANN = 'aaaaaaaa1111', BOB = 'bbbbbbbb2222', A1 = 'sbx-000000000000000000a1', A2 = 'sbx-000000000000000000a2', A3 = 'sbx-000000000000000000a3', MB = 1048576;
// A server with the settings install.sh writes. scripts: sandbox name -> how its scripts stand, as setup.js tells it.
function setup({ MEM = 768, MAX_BUILT = 12, MAX_DISK = 10240, ALLOW_OPEN = true, free = 50000, baseMissing = false, ...proxy } = {}) {
  const clock = fakeClock(), docker = fakeDocker({ clock }), notes = createNotes(), busy = new Set(), scripts = new Map();
  const nets = createNets({ ALLOW_OPEN, NET: 'sleutel_sandbox', egress: fakeEgress(proxy) });
  const stores = createStorage({ docker, freeMb: () => free, makeVolumes: async () => false, armDisk: async () => {}, MAX_DISK });
  const images = async () => new Map([
    ['base', { key: 'base', ref: 'sleutel-sandbox', id: baseMissing ? '' : 'sha256:aaa', print: baseMissing ? '' : 'p-base', title: 'Base', about: 'Python and Node.', hint: '', missing: baseMissing }],
    ['dev', { key: 'dev', ref: 'sleutel-sandbox-dev:latest', id: 'sha256:bbb', print: 'p-dev', title: 'Development', about: 'Compilers.', hint: 'Use make.' }]]);
  const bootState = async name => { if (!scripts.has(name)) throw new Error('the sandbox does not answer'); return { state: scripts.get(name), log: 'a long log' }; };
  const status = createStatus({ docker, images, memLimits: async () => ({ one: 4096, total: 9600 }), ...createInventory({ docker }), bootState, nets, stores, busy, ...notes,
    MEM, CPUS: 1, MAX_CPUS: 2, MAX_PIDS: 1024, MAX_DISK, MAX_USER_DISK: 30720, MAX_STORED: 8, IDLE_MIN: 60, MAX_IDLE: 720, MAX_PER_USER: 3, JOB_MAX_MIN: 120, SETUP_MAX_MIN: 30, MAX_BUILT, BUILD_MAX_MIN: 20 });
  return { clock, docker, notes, busy, scripts, status };
}
const workspace = (r, name, owner, labels) => { for (const s of ['ws', 'home']) r.docker.volume(`${name}-${s}`, { 'sleutel.owner': owner, ...labels }); };

test('what a server offers, its limits and its defaults', async () => {
  assert.deepEqual(await setup().status({ owner: ANN, chats: true }), {
    ok: true,
    images: [{ key: 'base', print: 'p-base', title: 'Base', about: 'Python and Node.', hint: '' }, { key: 'dev', print: 'p-dev', title: 'Development', about: 'Compilers.', hint: 'Use make.' }],
    nets: ['none', 'limited', 'open'], storage: ['ram', 'disk'], sandboxes: [],
    features: ['workdir', 'usage', 'stop', 'stop-chat', 'packages'],
    limits: { memMb: 4096, cpus: 2, pids: 1024, diskMb: 10240, userDiskMb: 30720, workspaces: 8, idleMin: 720, perUser: 3, commandSec: 600, jobMin: 120, setupMin: 30, packages: 40, buildMin: 20 },
    defaults: { memMb: 768, cpus: 1, pids: 256, diskMb: 2048, idleMin: 60 },
  });
});

test('an image that is not installed is not offered, and where an image comes from stays on the server', async () => {
  const s = await setup({ baseMissing: true }).status({ owner: ANN });
  assert.deepEqual(s.images, [{ key: 'dev', print: 'p-dev', title: 'Development', about: 'Compilers.', hint: 'Use make.' }]);
  for (const im of (await setup().status({ owner: ANN })).images) assert.ok(!('ref' in im) && !('id' in im) && !('missing' in im));
});

test('only the kinds of network and storage that the server can give right now are offered', async () => {
  const offers = async how => { const s = await setup(how).status({ owner: ANN }); return [s.nets, s.storage]; };
  assert.deepEqual(await offers({ running: false }), [['none', 'open'], ['ram', 'disk']], 'the egress proxy is not running');
  assert.deepEqual(await offers({ installed: false, ALLOW_OPEN: false }), [['none'], ['ram', 'disk']]);
  assert.deepEqual(await offers({ MAX_DISK: 0 }), [['none', 'limited', 'open'], ['ram']], 'workspaces on disk are turned off');
  assert.deepEqual(await offers({ free: null }), [['none', 'limited', 'open'], ['ram']], 'or not installed');
});

test('extra packages are only a feature when the server keeps images for them', async () => {
  assert.deepEqual((await setup({ MAX_BUILT: 0 }).status({ owner: ANN, chats: true })).features, ['workdir', 'usage', 'stop', 'stop-chat']);
  assert.deepEqual((await setup({ MAX_BUILT: 1 }).status({ owner: ANN, chats: true })).features, ['workdir', 'usage', 'stop', 'stop-chat', 'packages']);
});

test('the status offers stop by chat to an API that passes the chat of a stop on', async () => {
  for (const MAX_BUILT of [0, 12]) {
    const f = (await setup({ MAX_BUILT }).status({ owner: ANN, chats: true })).features;
    assert.ok(f.includes('stop-chat'), 'a page may ask to stop the sandboxes of one chat: ' + f);
    assert.equal(f.indexOf('stop-chat'), f.indexOf('stop') + 1, 'right after stop');
  }
});

test('an older API, which drops the chat of a stop, is not told about stop by chat', async () => {
  // An older API asks { owner, detail } and passes a stop by chat on as { owner, wipe }, which removes every sandbox and
  // workspace of the person. Told 'stop-chat', the page would send such a stop through it.
  for (const MAX_BUILT of [0, 12]) for (const chats of [undefined, false, 'yes', 1, {}]) {
    const f = (await setup({ MAX_BUILT }).status({ owner: ANN, detail: true, chats })).features;
    assert.deepEqual(f, ['workdir', 'usage', 'stop', ...(MAX_BUILT ? ['packages'] : [])], `chats ${JSON.stringify(chats)}`);
  }
});

// A command a kept prefix let through is run without the login profile only when it says so (plain: true): an API that
// does not pass that on would hand it over as any command, so only an API that says it does (plain: true) hears of
// 'plain-run', and the page asks before every command until it has.
test('the status offers plain runs to an API that passes them on', async () => {
  for (const MAX_BUILT of [0, 12]) {
    const f = (await setup({ MAX_BUILT }).status({ owner: ANN, chats: true, plain: true })).features;
    assert.deepEqual(f, ['workdir', 'usage', 'stop', 'stop-chat', 'plain-run', ...(MAX_BUILT ? ['packages'] : [])]);
    for (const plain of [undefined, false, 'yes', 1, {}]) assert.ok(!(await setup({ MAX_BUILT }).status({ owner: ANN, chats: true, plain })).features.includes('plain-run'), JSON.stringify(plain));
  }
});

test('the defaults are never more than the limits', async () => {
  const s = await setup({ MEM: 8192, MAX_DISK: 1000 }).status({ owner: ANN });
  assert.deepEqual([s.defaults.memMb, s.limits.memMb, s.defaults.diskMb, s.limits.diskMb], [4096, 4096, 1000, 1000]);
});

test('a sandbox of the user: what Docker knows about it and what the runner remembers', async () => {
  const r = setup();
  r.docker.box(A1, { created: 1767261600, labels: { 'sleutel.owner': ANN, 'sleutel.env': 'e1', 'sleutel.scope': 'shared', 'sleutel.net': 'limited', 'sleutel.image': 'dev',
    'sleutel.mem': '1024', 'sleutel.idle': '30', 'sleutel.disk': '3000' } });
  workspace(r, A1, ANN, { 'sleutel.env': 'e1', 'sleutel.scope': 'shared', 'sleutel.disk': '3000' });
  r.notes.lastUse.set(A1, 1767265200000); r.notes.usage.set(A1, 700); r.busy.add(A1);
  assert.deepEqual((await r.status({ owner: ANN })).sandboxes, [{ box: A1, env: 'e1', scope: 'shared', state: 'running', net: 'limited', image: 'dev', memMb: 1024, idleMin: 30,
    created: 1767261600000, lastUse: 1767265200000, busy: true, diskMb: 3000, usedMb: 700 }]);
  // Its last command came with other settings: those are in force now.
  r.notes.idleMin.set(A1, 45); r.notes.disks.set(A1, { quota: 4096 });
  const [now] = (await r.status({ owner: ANN })).sandboxes;
  assert.deepEqual([now.idleMin, now.diskMb], [45, 4096]);
});

test('a sandbox about which little is known shows the defaults', async () => {
  const r = setup();
  r.docker.box(A2, { created: 1767261600, running: false, labels: { 'sleutel.owner': ANN } });
  assert.deepEqual((await r.status({ owner: ANN })).sandboxes, [{ box: A2, env: 'default', scope: 'chat', state: 'stopped', net: '', image: 'base', memMb: 768, idleMin: 60,
    created: 1767261600000, lastUse: null, busy: false }]);
});

test('a workspace without a sandbox is listed as stored, with its size when that was measured', async () => {
  const r = setup();
  workspace(r, A2, ANN, { 'sleutel.env': 'proj', 'sleutel.scope': 'shared', 'sleutel.disk': '2048' });
  workspace(r, A3, ANN, {});
  r.notes.usage.set(A2, 1200);
  assert.deepEqual((await r.status({ owner: ANN })).sandboxes, [{ box: A2, env: 'proj', scope: 'shared', state: 'stored', diskMb: 2048, usedMb: 1200 },
    { box: A3, env: 'default', scope: 'chat', state: 'stored', diskMb: 0 }]);
});

test('nobody sees what belongs to somebody else', async () => {
  const r = setup();
  r.docker.box(A1, { labels: { 'sleutel.owner': ANN } }); workspace(r, A3, ANN, {});
  r.docker.box('sbx-000000000000000000b1', { labels: { 'sleutel.owner': BOB } }); workspace(r, 'sbx-000000000000000000b2', BOB, {});
  assert.deepEqual((await r.status({ owner: ANN })).sandboxes.map(s => s.box), [A1, A3]);
  assert.deepEqual((await r.status({ owner: BOB })).sandboxes.map(s => s.box), ['sbx-000000000000000000b1', 'sbx-000000000000000000b2']);
  assert.deepEqual((await r.status({ owner: 'cccccccc3333' })).sandboxes, []);
});

test('with detail: how the scripts of a running sandbox stand, and the memory it holds without the file cache', async () => {
  const r = setup();
  r.docker.box(A1, { labels: { 'sleutel.owner': ANN }, stats: { memory_stats: { usage: 300 * MB, stats: { inactive_file: 100 * MB, total_inactive_file: 5 * MB } } } });
  r.docker.box(A2, { labels: { 'sleutel.owner': ANN }, stats: { memory_stats: { usage: 300 * MB, stats: { total_inactive_file: 50 * MB } } } });   // an older kernel
  r.docker.box(A3, { labels: { 'sleutel.owner': ANN }, running: false });
  workspace(r, 'sbx-000000000000000000a4', ANN, {});
  r.scripts.set(A1, 'running').set(A2, 'failed');
  const boxes = (await r.status({ owner: ANN, detail: true })).sandboxes;
  assert.deepEqual(boxes.map(b => [b.state, b.setup, b.usedMemMb]), [['running', 'running', 200], ['running', 'failed', 250], ['stopped', undefined, undefined], ['stored', undefined, undefined]]);
  assert.deepEqual(r.docker.calls.filter(c => c.path.endsWith('/stats')).map(c => [c.path, c.query]),
    [A1, A2].map(n => [`/containers/${n}/stats`, { stream: 'false', 'one-shot': 'true' }]));
});

// Scripts a plain run left due (run.js) have not run since this start of the sandbox: the report says due, not what
// the sandbox's files of an earlier start say.
test('with detail: a sandbox whose scripts are due says so', async () => {
  const r = setup();
  r.docker.box(A1, { labels: { 'sleutel.owner': ANN }, stats: { memory_stats: { usage: 300 * MB, stats: {} } } });
  r.scripts.set(A1, 'none');
  r.notes.started.set(A1, { since: 1, booted: false, bootDue: true });
  assert.deepEqual((await r.status({ owner: ANN, detail: true })).sandboxes.map(b => b.setup), ['due']);
});

test('with detail: what cannot be found out is left out, and the report still comes', async () => {
  const r = setup();
  r.docker.box(A1, { labels: { 'sleutel.owner': ANN }, stats: { memory_stats: {} } });                    // no memory figures
  r.docker.box(A2, { labels: { 'sleutel.owner': ANN } });
  r.docker.answer('GET', `/containers/${A2}/stats`, dockerError(500));
  const boxes = (await r.status({ owner: ANN, detail: true })).sandboxes;
  assert.deepEqual(boxes.map(b => [b.setup, 'usedMemMb' in b]), [['none', false], ['none', false]], 'a sandbox that does not answer has no scripts to tell about');
});

test('without detail, the sandboxes themselves are not asked anything', async () => {
  const r = setup();
  r.docker.box(A1, { labels: { 'sleutel.owner': ANN } }); r.scripts.set(A1, 'ok');
  const [box] = (await r.status({ owner: ANN })).sandboxes;
  assert.ok(!('setup' in box) && !('usedMemMb' in box));
  assert.deepEqual(r.docker.asked(), ['GET /containers/json', 'GET /volumes']);
});

test('the report only reads: it asks Docker, and changes nothing', async () => {
  const r = setup();
  r.docker.box(A1, { labels: { 'sleutel.owner': ANN } }); workspace(r, A1, ANN, {}); workspace(r, A3, ANN, {}); r.scripts.set(A1, 'ok');
  await r.status({ owner: ANN, detail: true });
  assert.deepEqual([...new Set(r.docker.calls.map(c => c.method))], ['GET']);
  for (const note of Object.values(r.notes)) assert.equal(note.size, 0);
});
