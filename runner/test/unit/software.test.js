'use strict';
// Images with the extra software of environments (lib/software.js): installing the packages in a container of
// their own, in a fair line (two at a time, two per user, ten waiting at most), and the clean-up of installing
// containers and images nobody uses.
const test = require('node:test');
const assert = require('node:assert/strict');
const createSoftware = require('../../lib/software');
const { BUILD_SH } = require('../../lib/packages');
const { fakeClock, settle, fakeLog, fakeDocker, dockerError, aSpec } = require('./fakes');
// This file may ask for a garbage collection, to see whether the runner still holds on to something.
require('v8').setFlagsFromString('--expose-gc');
const gc = require('vm').runInNewContext('gc');
// Whether nothing holds on to what ref points to any more. A WeakRef keeps its target alive until the work of the
// current turn is done, so each collection comes after a turn.
const collected = async ref => { for (let i = 0; i < 2; i++) { await new Promise(go => setTimeout(go, 10)); gc(); } return ref.deref() === undefined; };

const MB = 1048576, MIN = 60000, DAY = 86400000, RUNNER = 'abababababab', BUILT = 'sleutel-sandbox-built';
const [H1, H2, H3, H4, H5, H6] = [1, 2, 3, 4, 5, 6].map(n => String(n).repeat(24));
const ANN = 'aaaaaaaa1111', BOB = 'bbbbbbbb2222', CAT = 'cccccccc3333', DAN = 'dddddddd4444';
// The mark of list number n, for a test that needs many lists; and user number n, for one that needs many users.
const hashOf = n => String(n).padStart(24, '0'), user = n => (n + 1).toString(16).repeat(12);
// An environment that asks for extra packages, as lib/spec.js describes it. hash: the mark of its list of packages.
const tools = (hash = H1) => aSpec({ id: 'tools', ref: `${BUILT}:${hash}`, build: { apt: ['ffmpeg'], pip: ['requests==2.32.3'], npm: [], baseId: 'sha256:base', basePrint: 'p-base', hash } });
// server: how an installation goes. waits: how many seconds it takes. exit: how it ends. wrote: what it wrote.
// free: what the disk of the server has left. hold: installations do not go on until server.go() is called.
function setup({ MAX_BUILT = 12, free = 50000 } = {}) {
  const clock = fakeClock(), docker = fakeDocker({ clock }), log = fakeLog(), held = [];
  const server = { free, waits: 1, exit: 0, wrote: '', hold: false, go: () => held.splice(0).forEach(go => go()), bases: ['p-base'], onWait: null };
  const waited = new Map();
  const sleep = async ms => {
    if (server.hold) await new Promise(go => held.push(go));
    clock.tick(ms);
    if (server.onWait) server.onWait();
    for (const c of docker.containers.values()) {
      if (!c.name.startsWith('sbx-build-') || !c.running) continue;
      waited.set(c.name, (waited.get(c.name) || 0) + 1); c.logs = server.wrote;
      if (waited.get(c.name) >= server.waits) { c.running = false; c.ExitCode = server.exit; }
    }
  };
  const images = async () => new Map(server.bases.map((print, i) => [`image-${i}`, { key: `image-${i}`, print }]));
  const software = createSoftware({ docker, images, memLimits: async () => ({ one: 4096, total: 9600 }), freeMb: () => server.free, NET: 'sleutel_sandbox', MAX_CPUS: 2, MAX_BUILT,
    BUILD_MAX_MIN: 20, BUILT_KEEP_DAYS: 30, MIN_FREE: 5120, clock, sleep, log, randomHex: n => 'ab'.repeat(n) });
  // An image with extra software that is there. base: the mark of the sandbox image it was made on.
  const built = (hash, { base = 'p-base', created = 0 } = {}) => docker.image(`sha256:built-${hash}`, { tags: [`${BUILT}:${hash}`], labels: { 'sleutel.built': '1', 'sleutel.base': base }, created });
  const kept = () => [...docker.images.keys()].map(id => id.replace('sha256:built-', '').replace('sha256:made-', '').slice(0, 1)).join(' ');
  return { clock, docker, log, server, built, kept, ...software };
}
// The lists whose installing container was made, in the order they were made.
const made = r => r.docker.calls.filter(c => c.path === '/containers/create').map(c => c.query.name.slice('sbx-build-'.length));
// Ends the installation of one list, held with server.hold, as its container would end: with this exit code.
async function finish(r, hash, exit = 0) {
  Object.assign(r.docker.containers.get(`sbx-build-${hash}`), { running: false, ExitCode: exit });
  r.server.go(); await settle();
}
const refused = (promise, code, text) => assert.rejects(promise, e => { assert.equal(e.code, code, e.message); assert.equal(e.message, text); return true; });
const NEXT = 'Waiting until the software of other environments is installed. This one is next in line.';
const NUMBER = n => `Waiting until the software of other environments is installed. This one is number ${n} in line.`;

/* ---------------- installing ---------------- */

test('an environment whose image is there has nothing to wait for', async () => {
  const r = setup(); r.built(H1);
  assert.equal(await r.builtReady(tools(H1)), null);
  assert.deepEqual(r.docker.asked(), [`GET /images/${BUILT}:${H1}/json`]);
});

test('the first request starts installing, in a container of its own, and the image is kept', async () => {
  const r = setup(); r.server.wrote = '== System packages: ffmpeg\n== The software is installed\n';
  const st = await r.builtReady(tools(H1));
  assert.deepEqual({ ...st }, { state: 'running', at: r.clock(), code: 0, started: true, log: '' }, 'the answer does not wait for the installation');
  await settle();
  const name = `sbx-build-${H1}`;
  assert.deepEqual(r.docker.asked(), [`GET /images/${BUILT}:${H1}/json`,
    'GET /images/json', 'GET /containers/json',                    // is there room for one more image?
    `DELETE /containers/${name}`,                                  // what a runner that was stopped halfway may have left
    'POST /containers/create', `POST /containers/${name}/start`, `GET /containers/${name}/json`, `GET /containers/${name}/logs`,
    'POST /commit', `DELETE /containers/${name}`]);
  const made = r.docker.calls.find(c => c.path === '/containers/create'), commit = r.docker.calls.find(c => c.path === '/commit');
  assert.deepEqual(made.query, { name });
  assert.deepEqual(made.body, {
    Image: 'sha256:base', User: '0:0', WorkingDir: '/', Cmd: ['/bin/sh', '-c', BUILD_SH],
    Env: ['APT_PKGS=ffmpeg', 'PIP_PKGS=requests==2.32.3', 'NPM_PKGS='],
    Labels: { 'sleutel.sandbox.image': '', 'sleutel.runner': RUNNER },
    HostConfig: {
      NetworkMode: 'sleutel_sandbox', Init: true, CapDrop: ['ALL'], CapAdd: ['CHOWN', 'DAC_OVERRIDE', 'FOWNER', 'FSETID', 'SETGID', 'SETUID', 'KILL', 'SYS_CHROOT', 'SETFCAP'], SecurityOpt: ['no-new-privileges'],
      Memory: 2048 * MB, MemorySwap: 2048 * MB, NanoCpus: 2e9, PidsLimit: 512,
      LogConfig: { Type: 'json-file', Config: { 'max-size': '2m', 'max-file': '1' } }, RestartPolicy: { Name: 'no' },
    },
  });
  // What is kept of it is an image like any sandbox image: the sandbox user, no root, marked with what it was made on.
  assert.deepEqual(commit.query, { container: name, repo: BUILT, tag: H1,
    changes: ['USER 1000:1000', 'WORKDIR /workspace', 'CMD ["sleep","infinity"]', 'LABEL sleutel.built=1', 'LABEL sleutel.base=p-base'] });
  assert.deepEqual(r.docker.calls.find(c => c.path.endsWith('/logs')).query, { stdout: '1', stderr: '1', tail: '40' });
  assert.equal(st.log, '== System packages: ffmpeg\n== The software is installed\n');
  assert.equal(r.docker.containers.size, 0, 'the container that installed it is gone');
  assert.equal(await r.builtReady(tools(H1)), null, 'the next request finds the image');
  assert.deepEqual(r.log.lines, []);
});

test('while the software is being installed, every request hears how far it is', async () => {
  const r = setup(); r.server.waits = 3; r.server.hold = true;
  const st = await r.builtReady(tools(H1)); await settle();
  assert.deepEqual([st.state, st.started, st.log], ['running', true, '']);
  r.server.wrote = 'Get:1 http://deb.debian.org\n'; r.server.go(); await settle();
  assert.equal(await r.builtReady(tools(H1)), st, 'the same installation, not a second one');
  assert.deepEqual([st.state, st.log], ['running', 'Get:1 http://deb.debian.org\n']);
  r.server.hold = false; r.server.go(); await settle();
  assert.equal(await r.builtReady(tools(H1)), null);
  assert.equal(r.docker.asked().filter(a => a === 'POST /containers/create').length, 1);
});

// It would fail the same way at once, and take one of the two places of the line for minutes each time.
test('an installation that fails is reported with its exit code and what it wrote, and the same list is tried again only after an hour', async () => {
  const r = setup(); r.server.exit = 100; r.server.wrote = 'E: Unable to locate package ffmpeg\n';
  const st = await r.builtReady(tools(H1), ANN); await settle();
  assert.deepEqual({ ...st }, { state: 'failed', at: r.clock(), code: 100, started: true, log: 'E: Unable to locate package ffmpeg\n' });
  assert.ok(!r.docker.asked().includes('POST /commit'), 'nothing is kept of it');
  assert.equal(r.docker.containers.size, 0);
  r.clock.tick(60 * MIN); r.docker.forget();
  assert.equal(await r.builtReady(tools(H1), ANN), st, 'the same answer for an hour');
  await settle();
  assert.deepEqual(r.docker.asked(), [`GET /images/${BUILT}:${H1}/json`]);
  r.clock.tick(1); r.server.exit = 0;
  const again = await r.builtReady(tools(H1), ANN);
  assert.notEqual(again, st); assert.equal(again.state, 'running');
  await settle();
  assert.equal(await r.builtReady(tools(H1), ANN), null);
});

// Nothing was installed then, and the answer told the user how to make room.
test('a list the server had no room for is tried again after two minutes', async () => {
  const r = setup({ free: 5120 + 1023 });
  const st = await r.builtReady(tools(H1), ANN); await settle();
  assert.deepEqual([st.state, st.code, st.log], ['failed', 1, '== The disk of the server is nearly full, so the extra software cannot be installed right now.']);
  r.server.free = 50000;                                                      // room was made
  r.clock.tick(2 * MIN);
  assert.equal(await r.builtReady(tools(H1), ANN), st, 'the same answer for two minutes');
  r.clock.tick(1);
  const again = await r.builtReady(tools(H1), ANN); await settle();
  assert.notEqual(again, st);
  assert.equal(await r.builtReady(tools(H1), ANN), null, 'installed now');
});

/* ---------------- the line: two at a time, two per user, ten waiting ---------------- */

test('two installations at a time: the next ones wait in line, in the order they came, and each answer says its place', async () => {
  const r = setup(); r.server.waits = 1e9; r.server.hold = true;
  const a = await r.builtReady(tools(H1), ANN), b = await r.builtReady(tools(H2), BOB), c = await r.builtReady(tools(H3), CAT), d = await r.builtReady(tools(H4), DAN);
  await settle();
  assert.deepEqual(made(r), [H1, H2], 'two at once');
  assert.deepEqual([a, b, c, d].map(s => [s.state, s.started, s.place]), [['running', true, undefined], ['running', true, undefined], ['waiting', false, 1], ['waiting', false, 2]]);
  assert.deepEqual([c.log, d.log], [NEXT, NUMBER(2)]);
  assert.equal(await r.builtReady(tools(H4), DAN), d, 'asked again while it waits: the same installation');
  assert.equal(d.place, 2, 'at the same place');
  await finish(r, H2);                                                        // the second one is done first
  assert.deepEqual(made(r), [H1, H2, H3]);
  assert.deepEqual([c.state, c.started, 'place' in c, c.log], ['running', true, false, '']);
  assert.deepEqual([d.state, d.place, d.log], ['waiting', 1, NEXT]);
  await finish(r, H1);
  assert.deepEqual([made(r), d.state], [[H1, H2, H3, H4], 'running']);
  await finish(r, H3); await finish(r, H4);
  assert.equal(r.kept(), '2 1 3 4');
  assert.equal(await r.builtReady(tools(H3), CAT), null);
});

test('a user has at most two installations waiting or running: a third list is refused, one of the two again is not', async () => {
  const r = setup(); r.server.waits = 1e9; r.server.hold = true;
  await r.builtReady(tools(H1), CAT); await r.builtReady(tools(H2), DAN);  // these two run
  const a = await r.builtReady(tools(H3), ANN), b = await r.builtReady(tools(H4), ANN);
  assert.deepEqual([a.place, b.place], [1, 2]);
  const TWO = 'The server is already installing extra packages for 2 of your environments. Try again when one of them is done.';
  await refused(r.builtReady(tools(H5), ANN), 429, TWO);
  assert.equal(await r.builtReady(tools(H3), ANN), a, 'one of hers again: the same installation');
  assert.equal(await r.builtReady(tools(H3), BOB), a, 'the same list for somebody else: the same installation too, and it does not count for him');
  const bob = await r.builtReady(tools(H5), BOB);
  assert.deepEqual([bob.state, bob.place], ['waiting', 3]);
  await finish(r, H1);                                                        // one of hers runs now: she still has two
  assert.deepEqual([a.state, b.place, bob.place], ['running', 1, 2]);
  await refused(r.builtReady(tools(H6), ANN), 429, TWO);
  await finish(r, H3, 100);                                                   // it failed: that one does not count any more
  assert.equal(a.state, 'failed');
  const c = await r.builtReady(tools(H6), ANN);
  assert.deepEqual([b.state, bob.place, c.state, c.place], ['running', 1, 'waiting', 2]);
  assert.deepEqual(made(r), [H1, H2, H3, H4]);
});

test('with ten installations waiting the server takes no new list: it is busy', async () => {
  const r = setup(); r.server.waits = 1e9; r.server.hold = true;
  const sts = [];
  for (let i = 0; i < 12; i++) sts.push(await r.builtReady(tools(hashOf(i)), user(Math.floor(i / 2))));   // six users, two lists each
  assert.deepEqual(sts.map(s => s.place || 0), [0, 0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
  await refused(r.builtReady(tools(hashOf(12)), user(6)), 429, 'The server is busy installing; try again in a few minutes.');
  assert.equal(await r.builtReady(tools(hashOf(11)), user(6)), sts[11], 'a list that waits already is no new installation');
  await finish(r, hashOf(0));
  assert.deepEqual(sts.map(s => s.place || 0), [0, 0, 0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);
  const last = await r.builtReady(tools(hashOf(12)), user(6));
  assert.deepEqual([last.state, last.place, last.log], ['waiting', 10, NUMBER(10)]);
  assert.deepEqual(made(r), [hashOf(0), hashOf(1), hashOf(2)]);
});

test('an installation that takes too long is stopped', async () => {
  const r = setup(); r.server.waits = 1e9; r.server.wrote = 'Building wheel for numpy\n';
  r.server.onWait = () => r.clock.tick(20 * MIN);                          // it has been at it for twenty minutes
  const st = await r.builtReady(tools(H1)); await settle();
  assert.deepEqual([st.state, st.code, st.log], ['failed', 1, 'Building wheel for numpy\n== Stopped, because installing took longer than 20 minutes.']);
  assert.ok(r.docker.asked().includes(`POST /containers/sbx-build-${H1}/kill`));
  assert.equal(r.docker.containers.size, 0);
  assert.deepEqual(r.log.lines, [], 'that is an answer for the user, not something for the log of the server');
});

test('an installation is stopped when it fills up the disk of the server', async () => {
  const r = setup(); r.server.waits = 1e9;
  r.server.onWait = () => { r.server.free = 5119; };
  const st = await r.builtReady(tools(H1)); await settle();
  assert.deepEqual([st.state, st.code, st.log], ['failed', 1, '== Stopped, because the disk of the server is nearly full.']);
  assert.ok(r.docker.asked().includes(`POST /containers/sbx-build-${H1}/kill`));
});

test('no installation is started on a server disk that is nearly full', async () => {
  const r = setup({ free: 5120 + 1023 });
  const st = await r.builtReady(tools(H1)); await settle();
  assert.deepEqual([st.state, st.code, st.log], ['failed', 1, '== The disk of the server is nearly full, so the extra software cannot be installed right now.']);
  assert.ok(!r.docker.asked().includes('POST /containers/create'));
});

test('something unexpected is written to the log of the server, and the user hears that it did not work', async () => {
  const r = setup();
  r.docker.answer('POST', '/containers/create', dockerError(500, 'no such network'));
  const st = await r.builtReady(tools(H1)); await settle();
  assert.deepEqual([st.state, st.code, st.log], ['failed', 1, '== The software could not be installed: docker: 500 no such network']);
  assert.deepEqual(r.log.lines, ['build docker: 500 no such network']);
});

/* ---------------- how many images the server keeps ---------------- */

test('when the server keeps as many images as it may and sandboxes use them all, no more software is installed', async () => {
  const r = setup({ MAX_BUILT: 2 });
  for (const h of [H2, H3]) { r.built(h); r.docker.box(`sbx-00000000000000000${h.slice(0, 3)}`, { image: `sha256:built-${h}` }); }
  const st = await r.builtReady(tools(H1)); await settle();
  assert.deepEqual([st.state, st.code, st.log], ['failed', 1, '== The server keeps at most 2 images with extra software, and all of them are in use by sandboxes. Remove sandboxes that are not needed any more.']);
  assert.equal(r.kept(), '2 3');
});

test('room for a new image is made by removing the one that was not asked for longest', async () => {
  const r = setup({ MAX_BUILT: 2 }); r.built(H2); r.built(H3);
  r.clock.tick(MIN); await r.builtReady(tools(H2));                         // an environment asks for 2: it is in use, 3 is not
  await r.builtReady(tools(H1)); await settle();
  assert.equal(r.kept(), '2 1');
});

// One at a time, the room for an image was made just before each installation. Two at a time, both counted the same
// images: both found room for one more, and when both removed images nobody used, each counted wrong.
test('two installations at once count each other: the server never keeps more images than it may', async () => {
  const r = setup({ MAX_BUILT: 2 }); r.server.waits = 1e9; r.server.hold = true;
  r.built(H5); r.docker.box('sbx-000000000000000000a5', { image: `sha256:built-${H5}` });    // a sandbox uses it: it stays
  const a = await r.builtReady(tools(H1), ANN), b = await r.builtReady(tools(H2), BOB);
  await settle();
  assert.deepEqual([a.state, b.state, b.log], ['running', 'failed', '== The server keeps at most 2 images with extra software, and all of them are in use by sandboxes or being installed. Remove sandboxes that are not needed any more.']);
  await finish(r, H1);
  assert.equal(r.kept(), '5 1');
});

test('two installations at once that both need room make it together: the images nobody uses go, and both are installed', async () => {
  const r = setup({ MAX_BUILT: 2 }); r.server.waits = 1e9; r.server.hold = true;
  r.built(H5); r.built(H6);                                                   // nobody uses these
  const a = await r.builtReady(tools(H1), ANN), b = await r.builtReady(tools(H2), BOB);
  await settle();
  assert.deepEqual([a.state, b.state], ['running', 'running']);
  await finish(r, H1); await finish(r, H2);
  assert.equal(r.kept(), '1 2');
});

// What failed is tried again after an hour (after two minutes when the server had no room): until then its answer is
// kept for that list. Then nothing needs it, also when nobody asks for that list again.
test('a failed list that nobody asks for again is forgotten by the clean-up once it would be tried again', async () => {
  const r = setup(); r.server.exit = 100;
  let st = await r.builtReady(tools(H1), ANN); await settle();
  assert.equal(st.state, 'failed');
  const ref = new WeakRef(st); st = null;
  r.clock.tick(60 * MIN); await r.tidy(r.clock());
  assert.equal(await collected(ref), false, 'within the hour it is the answer for that list');
  r.clock.tick(1); await r.tidy(r.clock());
  assert.equal(await collected(ref), true, 'after the hour it is not kept');
  const s = setup({ free: 5120 + 1023 });
  let full = await s.builtReady(tools(H2), ANN); await settle();
  assert.equal(full.state, 'failed');
  const fullRef = new WeakRef(full); full = null;
  s.clock.tick(2 * MIN); await s.tidy(s.clock());
  assert.equal(await collected(fullRef), false, 'no room: kept for two minutes');
  s.clock.tick(1); await s.tidy(s.clock());
  assert.equal(await collected(fullRef), true);
});

/* ---------------- the clean-up that runs every minute ---------------- */

test('images nobody asked for in thirty days go; one that was asked for, or that a sandbox uses, stays', async () => {
  const r = setup(); r.built(H1); r.built(H2); r.built(H3);
  r.docker.box('sbx-000000000000000000a3', { image: `sha256:built-${H3}`, running: false });
  r.clock.tick(29 * DAY); await r.builtReady(tools(H2));
  r.clock.tick(DAY); await r.tidy(r.clock());
  assert.equal(r.kept(), '1 2 3', 'thirty days after this runner started: nothing yet');
  r.clock.tick(1); await r.tidy(r.clock());
  assert.equal(r.kept(), '2 3');
  r.clock.tick(29 * DAY); await r.tidy(r.clock());
  assert.equal(r.kept(), '3', 'only the one that a sandbox still uses');
});

test('an image made on a sandbox image that is gone or was changed goes at once: no environment can ask for it again', async () => {
  const r = setup(); r.built(H1); r.built(H2, { base: 'p-old-base' }); r.built(H3, { base: 'p-dev' });
  r.server.bases = ['p-base', 'p-dev'];
  await r.tidy(r.clock());
  assert.equal(r.kept(), '1 3');
  r.server.bases = [];                                                      // Docker could not say which sandbox images there are
  r.built(H2, { base: 'p-old-base' }); await r.tidy(r.clock());
  assert.equal(r.kept(), '1 3 2', 'then nothing is thrown away for that reason');
});

test('more images than the server may keep: the ones made on a base that is gone go first, then the ones unused longest', async () => {
  const r = setup({ MAX_BUILT: 1 }); r.built(H1); r.built(H2); r.built(H3, { base: 'p-old-base' });
  r.clock.tick(MIN); await r.builtReady(tools(H2));
  await r.tidy(r.clock());
  assert.equal(r.kept(), '2');
  assert.deepEqual(r.docker.asked().filter(a => a.startsWith('DELETE')), [`DELETE /images/sha256:built-${H3}`, `DELETE /images/sha256:built-${H1}`]);
});

test('with extra software turned off, the images are left alone', async () => {
  const r = setup({ MAX_BUILT: 0 }); r.built(H1, { base: 'p-old-base' });
  await r.tidy(r.clock());
  assert.equal(r.kept(), '1');
  assert.deepEqual(r.docker.asked(), ['GET /containers/json']);
});

test('a container that was installing software for a runner that is gone is removed', async () => {
  const r = setup(), now = r.clock(), ago = ms => Math.floor((now - ms) / 1000);
  r.docker.box('sbx-build-left-by-this-runner', { labels: { 'sleutel.runner': RUNNER }, created: ago(MIN) });
  r.docker.box('sbx-build-other-young', { labels: { 'sleutel.runner': 'cdcdcdcdcdcd' }, created: ago(25 * MIN) });
  r.docker.box('sbx-build-other-old', { labels: { 'sleutel.runner': 'cdcdcdcdcdcd' }, created: ago(25 * MIN + 1000) });
  r.docker.box('not-sbx-build-x', { labels: {}, created: 0 });
  await r.tidy(now);
  // One of another runner may still be at work for a second runner on the same Docker: it only goes when it is
  // older than installing may take (20 minutes) plus five.
  assert.deepEqual([...r.docker.containers.keys()], ['sbx-build-other-young', 'not-sbx-build-x']);
  assert.deepEqual(r.docker.calls[0].query, { all: '1', filters: '{"name":["sbx-build-"]}' });
  assert.deepEqual(r.docker.calls.filter(c => c.method === 'DELETE').map(c => [c.path, c.query]),
    [['/containers/id-of-sbx-build-left-by-this-runner', { force: '1', v: '1' }], ['/containers/id-of-sbx-build-other-old', { force: '1', v: '1' }]]);
});

test('the container that is installing software right now is not touched', async () => {
  const r = setup(); r.server.hold = true;
  await r.builtReady(tools(H1)); await settle();
  r.clock.tick(60 * MIN); await r.tidy(r.clock());
  assert.equal(r.docker.containers.has(`sbx-build-${H1}`), true);
  r.server.hold = false; r.server.go(); await settle();
  assert.equal(r.kept(), '1');
});

test('when Docker cannot be asked, the clean-up does nothing and does not fail', async () => {
  const r = setup(); r.built(H1, { base: 'p-old-base' });
  r.docker.answer('GET', '/containers/json', dockerError(500)).answer('GET', '/images/json', dockerError(500));
  await r.tidy(r.clock());
  assert.equal(r.kept(), '1');
});
