'use strict';
// The clean-up that runs every minute (lib/cleanup.js): which sandboxes, workspaces and left-overs go, and which
// stay. Removing itself is the work of other parts; here they only write down what they were asked.
const test = require('node:test');
const assert = require('node:assert/strict');
const createCleanup = require('../../lib/cleanup');
const createInventory = require('../../lib/inventory');
const createNotes = require('../../lib/notes');
const { fakeClock, fakeDocker, fakeExec, fakeEgress, dockerError } = require('./fakes');

const ANN = 'aaaaaaaa1111', A1 = 'sbx-000000000000000000a1', A2 = 'sbx-000000000000000000a2', A3 = 'sbx-000000000000000000a3', MIN = 60000;
const STILL_WORKING = 'for p in /tmp/.sleutel/boot.pid /tmp/.jobs/*.pid; do [ -f "$p" ] && kill -0 "$(cat "$p")" 2>/dev/null && [ ! -f "${p%.pid}.exit" ] && exit 0; done; exit 1';
// did: what the pass did, in order: the sandboxes it had removed, what it had forgotten (and whether the workspace
// of that sandbox waits for it), the watches it picked up, the step for extra software, and what it removed from
// Docker itself. how: what each removal was told, by the name of the sandbox. The server: 60 minutes without use by
// default, background jobs of at most 120 minutes. Nothing in a sandbox is still working, unless a test says so.
function setup() {
  const clock = fakeClock(), memory = fakeDocker({ clock }), exec = fakeExec().answer('/tmp/.jobs/', { exit: 1 }), egress = fakeEgress(), notes = createNotes(), busy = new Set(), did = [], how = new Map();
  const docker = (method, path, ...more) => { if (method === 'DELETE') did.push(`DELETE ${path}`); return memory(method, path, ...more); };
  const { list, volumes } = createInventory({ docker });
  const reap = createCleanup({ docker, exec, list, volumes, egress, busy, ...notes, IDLE_MIN: 60, JOB_MAX_MIN: 120, clock,
    removeBox: async (name, told) => { did.push(`remove ${name} as ${told.scope}`); how.set(name, told); memory.containers.delete(name); },
    forget: (name, { kept = false } = {}) => { did.push(`forget ${name}${kept ? ', its workspace waits' : ''}`); if (!kept) { notes.lastUse.delete(name); notes.idleMin.delete(name); } },
    armDisk: async (name, owner, quota) => { did.push(`watch ${name} ${owner} ${quota}`); notes.disks.set(name, { quota }); },
    tidySoftware: async now => { did.push(`software ${now}`); } });
  const software = () => `software ${clock()}`;
  return { clock, docker: memory, exec, egress, notes, busy, did, how, reap, software };
}
const box = (r, name, { used, running = true, ...labels } = {}) => {
  r.docker.box(name, { labels: { 'sleutel.owner': ANN, 'sleutel.scope': 'chat', ...labels }, running });
  if (used != null) r.notes.lastUse.set(name, r.clock() - used);
};
const workspace = (r, name, labels = {}) => { for (const s of ['ws', 'home']) r.docker.volume(`${name}-${s}`, { 'sleutel.owner': ANN, 'sleutel.scope': 'chat', ...labels }); };

test('a sandbox that nobody used for longer than its environment allows is removed', async () => {
  const r = setup();
  box(r, A1, { used: 30 * MIN + 1, 'sleutel.idle': '30' }); box(r, A2, { used: 30 * MIN, 'sleutel.idle': '30' }); box(r, A3, { used: 31 * MIN, 'sleutel.idle': '30', 'sleutel.scope': 'shared' });
  await r.reap();
  assert.deepEqual(r.did, [`remove ${A1} as chat`, `remove ${A3} as shared`, r.software(), `forget ${A1}`, `forget ${A3}`]);
});

test('how long a sandbox may stay unused: what its last command said, else what it was made with, else the default of the server', async () => {
  const r = setup();
  box(r, A1, { used: 11 * MIN, 'sleutel.idle': '30' }); r.notes.idleMin.set(A1, 10);
  box(r, A2, { used: 11 * MIN, 'sleutel.idle': '30' });
  box(r, A3, { used: 59 * MIN });
  await r.reap();
  assert.deepEqual(r.did.filter(d => d.startsWith('remove')), [`remove ${A1} as chat`]);
  r.clock.tick(2 * MIN); r.did.length = 0; await r.reap();
  assert.deepEqual(r.did.filter(d => d.startsWith('remove')), [`remove ${A3} as chat`], 'an hour and a minute');
});

test('after a restart of the runner, every sandbox gets a full period again', async () => {
  const r = setup();
  box(r, A1, { 'sleutel.idle': '30' });                                       // nothing is known about when it was last used
  await r.reap();
  assert.deepEqual(r.did, [r.software()]);
  assert.equal(r.notes.lastUse.get(A1), r.clock());
  r.clock.tick(30 * MIN); await r.reap(); assert.equal(r.docker.containers.has(A1), true);
  r.clock.tick(1); await r.reap(); assert.equal(r.docker.containers.has(A1), false);
});

test('a sandbox that runs a command or is being made is never removed', async () => {
  const r = setup();
  box(r, A1, { used: 1000 * MIN }); box(r, A2, { used: 1000 * MIN });
  r.busy.add(A1); r.notes.making.add(A2);
  await r.reap();
  assert.deepEqual(r.did, [r.software()]);
  assert.deepEqual(r.exec.calls, [], 'they are not even asked whether something is working in them');
});

test('a sandbox in which something is still working stays, for as long as a background job may run', async () => {
  const r = setup();
  r.exec.answer('/tmp/.jobs/', { exit: 0 });                                   // a script of the environment or a background job runs
  box(r, A1, { used: 61 * MIN }); box(r, A2, { used: 180 * MIN }); box(r, A3, { used: 180 * MIN + 1 });
  await r.reap();
  assert.deepEqual(r.did.filter(d => d.startsWith('remove')), [`remove ${A3} as chat`], 'three hours is the end: one unused and two for the job');
  assert.deepEqual(r.exec.calls.map(c => [c.name, c.cmd, c.how]), [A1, A2].map(n => [n, ['sh', '-c', STILL_WORKING], { limit: 1024, timeoutMs: 20000 }]));
});

test('a sandbox in which nothing works any more goes, and so does one that stopped or that cannot be asked', async () => {
  const r = setup();
  box(r, A1, { used: 61 * MIN });                                              // asked: nothing is working
  box(r, A2, { used: 61 * MIN, running: false });                              // not running: nothing to ask
  box(r, A3, { used: 61 * MIN });
  r.exec.answer('/tmp/.jobs/', c => c.name === A3 ? new Error('the sandbox does not answer') : { exit: 1 });
  await r.reap();
  assert.deepEqual(r.did.filter(d => d.startsWith('remove')), [A1, A2, A3].map(n => `remove ${n} as chat`));
  assert.deepEqual(r.exec.calls.map(c => c.name), [A1, A3]);
});

test('workspaces of chats whose sandbox is gone are removed once it was not used for longer than allowed; those of shared environments and of sandboxes that are there stay', async () => {
  const r = setup();
  box(r, A1, { used: 0 }); workspace(r, A1);
  workspace(r, A2); r.notes.usage.set(A2, 700); r.notes.lastUse.set(A2, r.clock() - 61 * MIN);
  workspace(r, A3, { 'sleutel.scope': 'shared' }); r.notes.usage.set(A3, 900);
  await r.reap();
  assert.deepEqual(r.did, [`DELETE /volumes/${A2}-ws`, `DELETE /volumes/${A2}-home`, r.software(), `forget ${A2}`]);
  assert.deepEqual([...r.docker.volumes.keys()], [`${A1}-ws`, `${A1}-home`, `${A3}-ws`, `${A3}-home`]);
  assert.deepEqual([...r.notes.usage], [[A3, 900]], 'what was known about the size of a removed workspace goes with it');
});

test('a workspace that is being made, or that Docker will not remove now, is left for the next time', async () => {
  const r = setup();
  workspace(r, A1); r.notes.making.add(A1);
  workspace(r, A2); r.notes.usage.set(A2, 700); r.notes.lastUse.set(A2, r.clock() - 61 * MIN);
  r.docker.answer('DELETE', /^\/volumes\//, dockerError(409, 'volume is in use'), 2);
  await r.reap();
  assert.deepEqual(r.did, [`DELETE /volumes/${A2}-ws`, `DELETE /volumes/${A2}-home`, r.software(), `forget ${A2}, its workspace waits`]);
  assert.equal(r.docker.volumes.size, 4);
  assert.equal(r.notes.usage.get(A2), 700);
  r.did.length = 0; r.clock.tick(MIN); await r.reap();
  assert.deepEqual(r.did, [`DELETE /volumes/${A2}-ws`, `DELETE /volumes/${A2}-home`, r.software(), `forget ${A2}`], 'the next time');
  assert.equal(r.docker.volumes.size, 2);
});

test('a sandbox that was removed in this pass does not keep its workspace', async () => {
  const r = setup();
  box(r, A1, { used: 61 * MIN }); workspace(r, A1);
  await r.reap();
  assert.deepEqual(r.did, [`remove ${A1} as chat`, `DELETE /volumes/${A1}-ws`, `DELETE /volumes/${A1}-home`, r.software(), `forget ${A1}`]);
});

// A chat whose sandbox could not be made again (a changed setting, and then no room, or the proxy was not ready), or
// whose container Docker lost, gets it back at its next command: until then its workspace on disk waits for it.
test('the workspace of a chat whose sandbox is gone waits for it as long as the sandbox would have stayed unused', async () => {
  const r = setup();
  workspace(r, A1); r.notes.lastUse.set(A1, r.clock() - 60 * MIN);                       // the default of the server: an hour
  workspace(r, A2); r.notes.lastUse.set(A2, r.clock() - 11 * MIN); r.notes.idleMin.set(A2, 10);
  workspace(r, A3); r.notes.lastUse.set(A3, r.clock() - 300 * MIN); r.notes.idleMin.set(A3, 600);
  r.egress.dirs = [A1];
  await r.reap();
  assert.deepEqual(r.did, [`DELETE /volumes/${A2}-ws`, `DELETE /volumes/${A2}-home`, r.software(), `forget ${A1}, its workspace waits`, `forget ${A2}`, `forget ${A3}, its workspace waits`]);
  assert.deepEqual([...r.docker.volumes.keys()], [`${A1}-ws`, `${A1}-home`, `${A3}-ws`, `${A3}-home`]);
  assert.deepEqual([r.notes.lastUse.get(A1), r.notes.lastUse.get(A3), r.notes.idleMin.get(A3)], [r.clock() - 60 * MIN, r.clock() - 300 * MIN, 600], 'what decides it is kept');
  r.did.length = 0; r.clock.tick(1); await r.reap();
  assert.deepEqual(r.did.filter(d => d.startsWith('DELETE')), [`DELETE /volumes/${A1}-ws`, `DELETE /volumes/${A1}-home`]);
  r.did.length = 0; r.clock.tick(300 * MIN); await r.reap();
  assert.deepEqual(r.did.filter(d => d.startsWith('DELETE')), [`DELETE /volumes/${A3}-ws`, `DELETE /volumes/${A3}-home`]);
  assert.deepEqual([r.docker.volumes.size, r.notes.lastUse.size, r.notes.idleMin.size], [0, 0, 0]);
});

test('after a restart of the runner, a workspace without its sandbox gets a full period from the first pass that sees it', async () => {
  const r = setup();
  workspace(r, A2);                                                                      // nothing is known about it
  await r.reap();
  assert.deepEqual(r.did, [r.software(), `forget ${A2}, its workspace waits`]);
  assert.equal(r.notes.lastUse.get(A2), r.clock());
  r.clock.tick(60 * MIN); await r.reap(); assert.equal(r.docker.volumes.size, 2);
  r.clock.tick(1); await r.reap(); assert.equal(r.docker.volumes.size, 0);
});

test('volumes for temporary files that stayed behind go when they are older than ten minutes', async () => {
  const r = setup(), ago = ms => new Date(r.clock() - ms).toISOString();
  r.docker.tmpVolume('old-one', { createdAt: ago(10 * MIN + 1000) });
  r.docker.tmpVolume('young-one', { createdAt: ago(10 * MIN) });
  r.docker.tmpVolume('in-use', { createdAt: ago(100 * MIN), dangling: false });   // belongs to a sandbox that is there
  await r.reap();
  assert.deepEqual(r.did, ['DELETE /volumes/old-one', r.software()]);
  assert.deepEqual(r.docker.calls.find(c => c.path === '/volumes' && c.query.filters.includes('tmp')).query, { filters: '{"label":["sleutel.tmp=1"],"dangling":["true"]}' });
});

test('when Docker cannot list those volumes, the pass goes on', async () => {
  const r = setup();
  r.docker.answer('GET', /^\/volumes\?.*tmp/, dockerError(500));
  r.notes.lastUse.set(A1, 0);
  await r.reap();
  assert.deepEqual(r.did, [r.software(), `forget ${A1}`]);
});

test('what is remembered about sandboxes that are gone is dropped, with their folder for the egress proxy', async () => {
  const r = setup();
  box(r, A1, { used: 0 });
  r.notes.making.add(A3);
  r.egress.dirs = ['.alive', 'proxy.log', A1, A2, A3, 'sbx-not-a-sandbox'];     // A2 is gone, A3 is being made
  r.notes.lastUse.set(A2, 5).set(A3, 5).set('sbx-000000000000000000a4', 5);
  await r.reap();
  assert.deepEqual(r.did, [r.software(), `forget ${A2}`, 'forget sbx-000000000000000000a4']);
  assert.deepEqual([...r.notes.lastUse.keys()], [A1, A3]);
});

// It would lose its folder for the egress proxy (its network is dead then) and the watch on its workspace.
test('a sandbox that is made while the pass runs is not forgotten at its end', async () => {
  const r = setup(), began = r.clock();
  box(r, A1, { used: 61 * MIN });
  r.notes.lastUse.set(A3, began - 2000); r.notes.making.add(A3); r.egress.dirs.push(A3);   // A3 is being made, without its container yet
  r.exec.answer('/tmp/.jobs/', () => {                                         // while the pass asks around, it is done
    r.clock.tick(5000); box(r, A3); r.notes.making.delete(A3); r.notes.started.set(A3, { at: 'now' });
    return { exit: 1 };
  });
  await r.reap();
  assert.deepEqual(r.did, [`remove ${A1} as chat`, `software ${began}`, `forget ${A1}`]);
  assert.equal(r.notes.lastUse.has(A3), true);
});

test('when Docker does not say which sandboxes are there at the end of a pass, nothing is forgotten', async () => {
  const r = setup();
  r.notes.lastUse.set(A3, 5); r.egress.dirs.push(A3);                         // gone long ago
  let asked = 0;
  r.docker.answer('GET', '/containers/json', () => { if (++asked === 2) throw dockerError(500, 'Docker is restarting'); return []; });
  await r.reap();
  assert.deepEqual(r.did, [r.software()]);
  assert.equal(r.notes.lastUse.has(A3), true);
});

test('after a restart of the runner, the watch on a workspace on disk is picked up again', async () => {
  const r = setup();
  box(r, A1, { used: 0, 'sleutel.disk': '2048' });
  box(r, A2, { used: 0, 'sleutel.disk': '0' });                                // its files are in memory
  box(r, A3, { used: 0, 'sleutel.disk': '4096', running: false });
  await r.reap();
  assert.deepEqual(r.did, [`watch ${A1} null 2048`, r.software()]);
  r.did.length = 0; await r.reap();
  assert.deepEqual(r.did, [r.software()], 'once it is watched, it is not picked up again');
});

test('the watch is not picked up on a sandbox that has work, and a watch that fails does not stop the pass', async () => {
  const r = setup();
  box(r, A1, { used: 0, 'sleutel.disk': '2048' }); box(r, A2, { used: 0, 'sleutel.disk': '2048' }); box(r, A3, { used: 0, 'sleutel.disk': '2048' });
  r.busy.add(A1); r.notes.making.add(A2);
  const reap = createCleanup({ docker: r.docker, exec: r.exec, ...createInventory({ docker: r.docker }), egress: r.egress, busy: r.busy, ...r.notes, IDLE_MIN: 60, JOB_MAX_MIN: 120, clock: r.clock,
    removeBox: async () => {}, forget: () => {}, tidySoftware: async () => { r.did.push('software'); },
    armDisk: async name => { r.did.push(`watch ${name}`); throw new Error('cannot be measured'); } });
  await reap();
  assert.deepEqual(r.did, [`watch ${A3}`, 'software']);
});

test('the steps run in a fixed order, and all of them see the moment the pass began', async () => {
  const r = setup(), began = r.clock();
  box(r, A1, { used: 61 * MIN }); workspace(r, A2); r.docker.tmpVolume('old-one', { createdAt: new Date(began - 11 * MIN).toISOString() });
  r.notes.lastUse.set(A2, began - 60 * MIN - 1).set(A3, 5);
  r.exec.answer('/tmp/.jobs/', () => { r.clock.tick(20000); return { exit: 1 }; });  // asking around takes time
  await r.reap();
  assert.deepEqual(r.did, [`remove ${A1} as chat`, `DELETE /volumes/${A2}-ws`, `DELETE /volumes/${A2}-home`, 'DELETE /volumes/old-one', `software ${began}`, `forget ${A1}`, `forget ${A2}`, `forget ${A3}`]);
});

test('when Docker cannot say which sandboxes there are, nothing is removed or forgotten', async () => {
  const r = setup();
  workspace(r, A2); r.notes.lastUse.set(A3, 5); r.egress.dirs = [A3];
  r.docker.answer('GET', '/containers/json', dockerError(500, 'Docker is restarting'));
  await assert.rejects(r.reap(), { status: 500 });
  assert.deepEqual(r.did, []);
});

/* ---------------- why a sandbox was replaced ---------------- */

test('a sandbox removed for not being used is removed with that reason, for the next answer to its chat', async () => {
  const r = setup();
  box(r, A1, { used: 61 * MIN }); box(r, A2, { used: 61 * MIN, 'sleutel.scope': 'shared' }); box(r, A3, { used: 0 });
  await r.reap();
  assert.deepEqual([...r.how], [[A1, { scope: 'chat', why: 'idle' }], [A2, { scope: 'shared', why: 'idle' }]]);
});

// What boxes.js notes when a sandbox goes (notes.replaced): when, and how long that sandbox could stay unused.
const note = (r, name, idleMin, ago = 0) => r.notes.replaced.set(name, { reason: 'room', jobs: ['web'], at: r.clock() - ago, idleMin });

test('a note about a replaced sandbox waits for its chat as long as that sandbox could have stayed unused; then it goes', async () => {
  const r = setup();
  note(r, A1, 30); note(r, A2, 0);                                           // 0: not known, so the default of the server
  box(r, A3, { used: 0 }); note(r, A3, 30);                                  // made again, but its chat has not heard yet
  r.clock.tick(30 * MIN); await r.reap();
  assert.deepEqual([...r.notes.replaced.keys()], [A1, A2, A3]);
  r.clock.tick(1); await r.reap();
  assert.deepEqual([...r.notes.replaced.keys()], [A2]);
  r.clock.tick(30 * MIN); await r.reap();
  assert.deepEqual([...r.notes.replaced.keys()], []);
});

test('notes about replaced sandboxes do not pile up: a hundred chats that never came back leave nothing after a day', async () => {
  const r = setup();
  for (let i = 0; i < 100; i++) note(r, `sbx-${String(i).padStart(20, '0')}`, 60 + i, i * MIN);
  await r.reap();
  assert.equal(r.notes.replaced.size, 100);
  r.clock.tick(24 * 60 * MIN); await r.reap();
  assert.equal(r.notes.replaced.size, 0);
});

test('when Docker cannot say which sandboxes there are, the notes stay as well', async () => {
  const r = setup();
  note(r, A1, 30, 31 * MIN);
  r.docker.answer('GET', '/containers/json', dockerError(500, 'Docker is restarting'));
  await assert.rejects(r.reap(), { status: 500 });
  assert.equal(r.notes.replaced.has(A1), true);
});

// Asking a sandbox whether something still works in it can take up to twenty seconds. A command that came meanwhile
// would be killed with it, and its chat told that it went for not being used.
test('a sandbox whose chat comes back while it is asked whether something still works in it stays', async () => {
  const r = setup();
  box(r, A1, { used: 61 * MIN }); box(r, A2, { used: 61 * MIN }); box(r, A3, { used: 61 * MIN });
  r.exec.answer('/tmp/.jobs/', c => {                                         // nothing works in them any more, but meanwhile
    if (c.name === A1) r.busy.add(A1);                                        // a command came for a1 and waits or runs,
    if (c.name === A2) r.notes.lastUse.set(A2, r.clock());                    // one came for a2 and is done already,
    if (c.name === A3) r.notes.making.add(A3);                                // and a3 is being made again
    return { exit: 1 };
  });
  await r.reap();
  assert.deepEqual(r.did.filter(d => d.startsWith('remove')), []);
  assert.deepEqual(r.exec.calls.map(c => c.name), [A1, A2, A3], 'each was asked');
});

/* ---------------- one pass at a time ---------------- */

// The clean-up is started every minute (runner.js), and a pass that asks slow sandboxes whether something still works in
// them (up to twenty seconds each) can take longer than that. A second pass beside it would decide about the same
// sandboxes and remove each of them twice: a call while a pass is under way joins that pass instead.
const pause = ms => new Promise(go => setTimeout(go, ms));
test('one pass at a time: a call while a pass is under way gets that pass, and a call after it ended starts the next', async () => {
  const r = setup();
  box(r, A1, { used: 61 * MIN }); box(r, A2, { used: 61 * MIN });
  r.exec.answer('/tmp/.jobs/', async () => { await pause(50); return { exit: 1 }; });     // a sandbox that is slow to answer
  const first = r.reap(); await pause(20);
  const second = r.reap();
  assert.equal(second, first, 'the pass that is under way');
  await Promise.all([first, second]);
  assert.deepEqual(r.did.filter(d => d.startsWith('remove')), [`remove ${A1} as chat`, `remove ${A2} as chat`], 'each sandbox is removed once');
  assert.equal(r.exec.calls.length, 2, 'and asked once');
  box(r, A3, { used: 61 * MIN }); r.did.length = 0;
  const third = r.reap();
  assert.notEqual(third, first);
  await third;
  assert.deepEqual(r.did.filter(d => d.startsWith('remove')), [`remove ${A3} as chat`]);
});

test('a pass that failed does not hold up the next one', async () => {
  const r = setup();
  box(r, A1, { used: 61 * MIN });
  r.docker.answer('GET', '/containers/json', dockerError(500, 'Docker is restarting'), 1);
  await assert.rejects(r.reap(), { status: 500 });
  await r.reap();
  assert.deepEqual(r.did.filter(d => d.startsWith('remove')), [`remove ${A1} as chat`]);
});
