'use strict';
// The checks on an environment (lib/spec.js) as a part on its own: built here with the settings of a server that
// the test makes up, the real kinds of network and storage, and images and memory that are only said to be there.
// runner/test/spec.test.js tests the same checks through runner.js; this file adds the order in which they come,
// the exact words of every refusal, and what follows from the settings.
const test = require('node:test');
const assert = require('node:assert/strict');
const createSpec = require('../../lib/spec');
const createNets = require('../../lib/nets');
const createStorage = require('../../lib/storage');
const { hash } = require('../../lib/util');
const { fakeEgress } = require('./fakes');
const { REGISTRIES } = require('../../lib/hosts');

const IMAGES = [{ key: 'base', ref: 'sleutel-sandbox', id: 'sha256:aaa', print: 'p-base' }, { key: 'dev', ref: 'sleutel-sandbox-dev:latest', id: 'sha256:bbb', print: 'p-dev' }];
// A server: asked counts how often the images and the memory limits were asked for. What is not said about it:
// open network allowed, the proxy runs, 10 GB of disk per sandbox and room on the disk, a sandbox gets 768 MB and
// 1 processor and at most 4096 MB and 2 processors, an hour without use and at most twelve, extra packages allowed.
function server({ ALLOW_OPEN = true, egress = {}, MAX_DISK = 10240, free = 50000, images = IMAGES, one = 4096, MAX_BUILT = 12, ...settings } = {}) {
  const asked = { images: 0, memLimits: 0 };
  const nets = createNets({ ALLOW_OPEN, NET: 'sleutel_sandbox', egress: fakeEgress(egress) });
  const stores = createStorage({ docker: async () => ({}), freeMb: () => free, makeVolumes: async () => false, armDisk: async () => ({}), MAX_DISK });
  const part = createSpec({ nets, stores, MEM: 768, CPUS: 1, MAX_CPUS: 2, MAX_PIDS: 1024, IDLE_MIN: 60, MAX_IDLE: 720, MAX_BUILT, JOB_MAX_MIN: 120, ...settings,
    images: async () => { asked.images++; return new Map(images.map(i => [i.key, i])); }, memLimits: async () => { asked.memLimits++; return { one, total: one * 2 }; } });
  return { asked, ...part };
}
const refused = (promise, code, text) => assert.rejects(promise, e => { assert.equal(e.code, code, e.message); assert.equal(e.message, text); return true; });

test('a description that is wrong in every way is refused for one thing at a time, always in the same order', async () => {
  // s: a server where everything is on. closed: one without open network, proxy or disk. plain: one without extra packages.
  const closed = server({ ALLOW_OPEN: false, egress: { running: false }, MAX_DISK: 0 }), plain = server({ MAX_BUILT: 0 }), s = server();
  const e = { id: 'not an id', image: 'gone', net: 'everything', hosts: ['not a host!'], storage: 'disk', setup: 'x'.repeat(20001), start: 'y'.repeat(4001),
    vars: { '1st': 'v', LONG: 'z'.repeat(8001) }, apt: Array.from({ length: 41 }, (x, i) => `pkg${i}`), pip: ['not a package'], workdir: '/etc' };
  const next = async (on, text, fix, code = 400) => { await refused(on.normSpec(e), code, text); Object.assign(e, fix); };
  await next(s, 'The environment has no valid id.', { id: 'work' });
  await next(s, 'The image "gone" of this environment is not installed on the server.', { image: 'dev' });
  await next(s, 'The network setting of this environment is not valid.', { net: 'open' });
  await next(closed, 'Open internet access for sandboxes is turned off on this server.', { net: 'limited' });
  await next(closed, 'Limited network access is not available right now: the network proxy on the server is not running.', {});
  await next(s, '"not a host!" is not a host name the network list can use. Write it like example.com or *.example.com.', { hosts: ['example.com'] });
  await next(closed, 'Limited network access is not available right now: the network proxy on the server is not running.', { net: 'none' });
  await next(closed, 'Workspaces on disk are turned off on this server.', {});
  assert.deepEqual([s.asked.memLimits, closed.asked.memLimits], [0, 0], 'until here the memory of the server was not asked for');
  assert.deepEqual([s.asked.images, closed.asked.images], [3, 4], 'the images were, every time the id was fine');
  await next(s, 'The setup script is longer than 20,000 characters.', { setup: 'pip install pandas' });
  await next(s, 'The start script is longer than 4,000 characters.', { start: '' });
  await next(s, '"1st" is not a valid name for a variable.', { vars: { LONG: 'z'.repeat(8001) } });
  await next(s, 'The value of the variable LONG is too long.', { vars: { LONG: 'z'.repeat(8000) } });
  await next(s, 'An environment can have at most 40 apt packages.', { apt: ['ffmpeg'] });
  await next(s, '"not a package" is not something pip can install here. Give the name of a package, with a version if you like (requests or requests==2.32.3).', { pip: [] });
  await next(plain, 'Extra packages for environments are turned off on this server.', {});
  await next(s, 'The start folder must be a folder in /workspace or /home/sandbox, with only letters, digits and . _ - + @ in its name.', { workdir: '/workspace/app' });
  assert.equal((await s.normSpec(e)).id, 'work', 'and now it is fine');
});

test('a server whose base image is not installed says so with a 503, for the administrator', async () => {
  const s = server({ images: [{ key: 'base', ref: 'sleutel-sandbox', id: '', print: '', missing: true }] });
  await refused(s.normSpec({}), 503, 'The sandbox image is not installed on the server. Run install.sh again.');
  await refused(s.normSpec({ id: 'no good' }), 400, 'The environment has no valid id.');
  await refused(s.normSpec({ image: 'x'.repeat(100) }), 400, `The image "${'x'.repeat(40)}" of this environment is not installed on the server.`);
});

test('the limited network on a server that does not have it, and a workspace on disk on a server that cannot see its disk', async () => {
  await refused(server({ egress: { installed: false } }).normSpec({ net: 'limited' }), 400, 'Limited network access is not installed on this server. Run install.sh again.');
  await refused(server({ free: null }).normSpec({ storage: 'disk' }), 400, 'Workspaces on disk are not installed on this server. Run install.sh again.');
  await refused(server({ free: null }).normSpec({ scope: 'shared' }), 400, 'Workspaces on disk are not installed on this server. Run install.sh again.');
  assert.equal((await server({ free: null, egress: { installed: false }, ALLOW_OPEN: false }).normSpec({})).storage, 'ram', 'what an environment does not ask for is not looked at');
});

test('a complete description: every field, in this order', async () => {
  const s = server(), spec = await s.normSpec({ id: 'work', image: 'dev', net: 'limited', hosts: ['Example.com', '*.pypi.org', 'example.com'], scope: 'shared', storage: 'ram',
    memMb: 2000.4, cpus: 1.504, pids: 300.6, diskMb: 5000, idleMin: 30, setup: 'a\r\nb\r\n', start: 'c\r\n', vars: { TOKEN: 'abc', N: 5 }, workdir: '/home/sandbox/app//', other: 'dropped' });
  const expected = { id: 'work', image: 'dev', ref: 'sleutel-sandbox-dev:latest', net: 'limited', hosts: ['example.com', '*.pypi.org'], scope: 'shared', storage: 'disk', workdir: '/home/sandbox/app',
    memMb: 2000, cpus: 1.5, pids: 301, diskMb: 5000, idleMin: 30, setup: 'a\nb\n', start: 'c\n', vars: ['TOKEN=abc', 'N=5'] };
  expected.hash = hash(JSON.stringify(['sleutel-sandbox-dev:latest', 'p-dev', 'limited', 'shared', 'disk', 2000, 1.5, 301, 5000])).slice(0, 16);
  assert.deepEqual(spec, expected);
  assert.deepEqual(Object.keys(spec), Object.keys(expected));
  assert.deepEqual(s.asked, { images: 1, memLimits: 1 });
});

test('what is not asked for follows the settings of the server, and nothing goes over its limits', async () => {
  const small = server({ MEM: 256, CPUS: 0.5, MAX_CPUS: 1, MAX_PIDS: 128, IDLE_MIN: 10, MAX_IDLE: 20, MAX_DISK: 1000, one: 512 });
  const pick = ({ memMb, cpus, pids, diskMb, idleMin }) => ({ memMb, cpus, pids, diskMb, idleMin });
  assert.deepEqual(pick(await small.normSpec({})), { memMb: 256, cpus: 0.5, pids: 256, diskMb: 0, idleMin: 10 });
  assert.deepEqual(pick(await small.normSpec({ storage: 'disk' })), { memMb: 256, cpus: 0.5, pids: 256, diskMb: 1000, idleMin: 10 });
  assert.deepEqual(pick(await small.normSpec({ storage: 'disk', memMb: 1e9, cpus: 64, pids: 1e6, diskMb: 1e9, idleMin: 1e6 })), { memMb: 512, cpus: 1, pids: 128, diskMb: 1000, idleMin: 20 });
  assert.deepEqual(pick(await small.normSpec({ storage: 'disk', memMb: 1, cpus: 0.01, pids: 1, diskMb: 1, idleMin: 1 })), { memMb: 128, cpus: 0.25, pids: 64, diskMb: 256, idleMin: 5 });
  assert.deepEqual(pick(await small.normSpec({ memMb: 'lots', cpus: '', pids: null, idleMin: 'NaN' })), { memMb: 256, cpus: 0.5, pids: 256, diskMb: 0, idleMin: 10 }, 'what cannot be read as a number counts as not asked');
  // A default that is more than one sandbox may get on this server is brought down to that.
  assert.equal((await server({ MEM: 2048, one: 1024 }).normSpec({})).memMb, 1024);
});

test('a description that is no description is the default environment', async () => {
  const s = server(), plain = await s.normSpec(undefined, false);
  for (const raw of [null, 'text', 42, [], [{ id: 'x' }], true]) assert.deepEqual(await s.normSpec(raw, false), plain, JSON.stringify(raw));
  assert.deepEqual([plain.id, plain.image, plain.net, plain.scope, plain.storage, plain.workdir], ['default', 'base', 'none', 'chat', 'ram', '/workspace']);
  assert.deepEqual([(await s.normSpec({}, true)).net, (await s.normSpec({ net: 'none' }, true)).net], ['open', 'none'], 'the old switch for internet only counts when the description says nothing');
});

test('extra packages: the lists are tidied, and the image is named after the base image and the lists', async () => {
  const s = server(), spec = await s.normSpec({ apt: [' jq ', 'ffmpeg', 'jq', ''], pip: 'requests', npm: ['typescript@5.6'] });
  assert.deepEqual(spec.build, { apt: ['ffmpeg', 'jq'], pip: [], npm: ['typescript@5.6'], baseId: 'sha256:aaa', basePrint: 'p-base',
    hash: hash(JSON.stringify([1, 'p-base', ['ffmpeg', 'jq'], [], ['typescript@5.6']])).slice(0, 24) });
  assert.equal(spec.ref, `sleutel-sandbox-built:${spec.build.hash}`);
  assert.equal(spec.hash, hash(JSON.stringify([spec.ref, 'p-base', 'none', 'chat', 'ram', 768, 1, 256, 0])).slice(0, 16));
  assert.equal('build' in await s.normSpec({ apt: [], pip: [' '] }), false, 'empty lists are no extra software');
  assert.equal((await server({ MAX_BUILT: 0 }).normSpec({ apt: [] })).ref, 'sleutel-sandbox', 'and are fine on a server where extra packages are off');
});

test('what the commands of the user see: the variables of the environment, then what the kinds add, then what the runner says itself', async () => {
  const s = server({ JOB_MAX_MIN: 45 });
  assert.deepEqual(s.userEnv(await s.normSpec({ id: 'work', vars: { A: '1', SLEUTEL_ENV: 'mine', JOB_MAX_SEC: '9', TMPDIR: '/x' } })), ['A=1', 'SLEUTEL_ENV=work', 'JOB_MAX_SEC=2700', 'TMPDIR=/x']);
  assert.deepEqual(s.userEnv(await s.normSpec({ storage: 'disk', vars: { TMPDIR: '/x' } })), ['TMPDIR=/var/tmp', 'SLEUTEL_ENV=default', 'JOB_MAX_SEC=2700'], 'with a workspace on disk the runner says where temporary files go');
  const web = s.userEnv(await s.normSpec({ net: 'limited', vars: { HTTP_PROXY: 'http://evil.example:1' } }));
  assert.deepEqual(web, ['HTTP_PROXY=http://127.0.0.1:3128', 'HTTPS_PROXY=http://127.0.0.1:3128', 'http_proxy=http://127.0.0.1:3128', 'https_proxy=http://127.0.0.1:3128',
    'NO_PROXY=localhost,127.0.0.1,::1', 'no_proxy=localhost,127.0.0.1,::1', 'NODE_USE_ENV_PROXY=1', 'SLEUTEL_ENV=default', 'JOB_MAX_SEC=2700']);
});

// They used to be dropped without a word: the commands then missed the variables at the end, and the proxy refused
// the hosts at the end of the list.
test('more than three hundred hosts or fifty variables are refused, and the answer says why', async () => {
  const s = server(), hosts = n => Array.from({ length: n }, (x, i) => `h${i}.example.com`), vars = n => Object.fromEntries(Array.from({ length: n }, (x, i) => [`V${i}`, i]));
  const most = await s.normSpec({ net: 'limited', registries: true, hosts: hosts(300), vars: vars(50) });
  assert.deepEqual([most.hosts.length, most.hosts.at(-1), most.vars.length, most.vars[49]], [REGISTRIES.length + 300, 'h299.example.com', 50, 'V49=49'], 'the package registries come on top');
  await refused(s.normSpec({ net: 'limited', hosts: hosts(305) }), 400, 'The network list can have at most 300 hosts; this one has 305. Remove the ones that are not needed.');
  await refused(s.normSpec({ vars: vars(55) }), 400, 'An environment can have at most 50 variables; this one has 55.');
});

test('a variable with a zero byte in its value is refused for that, not for its length', async () => {
  await refused(server().normSpec({ vars: { A: 'a\0b' } }), 400, 'The value of the variable A has a zero byte in it, which a variable cannot hold.');
});
