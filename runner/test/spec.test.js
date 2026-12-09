'use strict';
// Tests for what the runner accepts as an environment. Run with: node --test runner/test/*.test.js
// No Docker needed: the images and the memory of the server are pretended.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sleutel-spec-'));
fs.writeFileSync(path.join(dir, '.alive'), '');                       // the egress proxy "runs"
Object.assign(process.env, { RUNNER_TOKEN: 'test', EGRESS_DIR: dir, EGRESS_HOST_DIR: '/srv/egress', DISK_PROBE: dir,
  SANDBOX_MEM_MB: '768', MAX_MEM_MB: '4096', MAX_DISK_MB: '10240', IDLE_MIN: '60' });
const { normSpec, boxName, userEnv, boxConfig, pretend } = require('../runner');
const IMAGES = [{ key: 'base', ref: 'sleutel-sandbox', id: 'sha256:aaa', print: 'p-base' }, { key: 'dev', ref: 'sleutel-sandbox-dev:latest', id: 'sha256:bbb', print: 'p-dev' }];
pretend({ memMb: 16000, images: IMAGES });
test.after(() => fs.rmSync(dir, { recursive: true, force: true }));

const refuses = (raw, re) => assert.rejects(() => normSpec(raw), e => { assert.strictEqual(e.code, 400, e.message); assert.match(e.message, re); return true; });

test('no environment is the default one: a sandbox per chat, in memory, without network', async () => {
  const s = await normSpec(undefined, false);
  assert.deepStrictEqual({ id: s.id, image: s.image, net: s.net, scope: s.scope, storage: s.storage, memMb: s.memMb, diskMb: s.diskMb, idleMin: s.idleMin, hosts: s.hosts, setup: s.setup },
    { id: 'default', image: 'base', net: 'none', scope: 'chat', storage: 'ram', memMb: 768, diskMb: 0, idleMin: 60, hosts: [], setup: '' });
  assert.strictEqual((await normSpec(null, true)).net, 'open', 'the old internet switch still works');
  assert.strictEqual((await normSpec({ net: 'none' }, true)).net, 'none', 'an environment decides for itself');
});

test('everything is capped by the server', async () => {
  const s = await normSpec({ id: 'big', memMb: 999999, cpus: 64, pids: 1e9, diskMb: 1e9, idleMin: 1e9, storage: 'disk' });
  assert.deepStrictEqual([s.memMb, s.cpus, s.pids, s.diskMb, s.idleMin], [4096, 2, 1024, 10240, 720]);
  const t = await normSpec({ id: 'small', memMb: 1, cpus: 0.001, pids: 1, diskMb: 1, idleMin: 0, storage: 'disk' });
  assert.deepStrictEqual([t.memMb, t.cpus, t.pids, t.diskMb, t.idleMin], [128, 0.25, 64, 256, 5]);
  const u = await normSpec({ memMb: 'lots', cpus: null, pids: NaN });
  assert.deepStrictEqual([u.memMb, u.cpus, u.pids], [768, 1, 256], 'nonsense falls back to the defaults');
});

test('a shared environment always keeps its workspace on disk', async () => {
  const s = await normSpec({ id: 'proj', scope: 'shared', storage: 'ram' });
  assert.deepStrictEqual([s.scope, s.storage, s.diskMb], ['shared', 'disk', 2048]);
});

test('what is refused', async () => {
  await refuses({ id: 'has space' }, /valid id/);
  await refuses({ id: '../x' }, /valid id/);
  await refuses({ image: 'nope' }, /not installed/);
  await refuses({ net: 'everything' }, /network setting/);
  await refuses({ net: 'limited', hosts: ['10.0.0.1'] }, /not a host name/);
  await refuses({ net: 'limited', hosts: ['localhost'] }, /not a host name/);
  await refuses({ net: 'limited', hosts: ['*'] }, /not a host name/);
  await refuses({ setup: 'x'.repeat(20001) }, /setup script/);
  await refuses({ start: 'x'.repeat(4001) }, /start script/);
  await refuses({ vars: { 'BAD NAME': '1' } }, /not a valid name/);
  await refuses({ vars: { A: 'x'.repeat(8001) } }, /too long/);
  await refuses({ vars: { A: 'a\0b' } }, /zero byte/);
});

test('the list of hosts', async () => {
  const s = await normSpec({ net: 'limited', hosts: ['GitHub.com', 'github.com', '*.example.org', 'https://api.example.com/v1'] });
  assert.deepStrictEqual(s.hosts, ['github.com', '*.example.org', 'api.example.com']);
  const r = await normSpec({ net: 'limited', registries: true, hosts: ['example.com'] });
  assert.ok(r.hosts.includes('registry.npmjs.org') && r.hosts.includes('proxy.golang.org') && r.hosts.includes('pypi.org') && r.hosts.includes('example.com'));
  assert.deepStrictEqual((await normSpec({ net: 'open', hosts: ['example.com'] })).hosts, [], 'the list only counts for the limited network');
});

test('what the commands see', async () => {
  const s = await normSpec({ id: 'e1', net: 'limited', storage: 'disk', vars: { FOO: 'bar baz', HTTPS_PROXY: 'http://elsewhere' } });
  const env = userEnv(s);
  assert.ok(env.includes('HTTPS_PROXY=http://127.0.0.1:3128') && env.includes('FOO=bar baz') && env.includes('SLEUTEL_ENV=e1') && env.includes('TMPDIR=/var/tmp'));
  assert.ok(!env.includes('HTTPS_PROXY=http://elsewhere'), 'what the runner sets cannot be replaced by a variable of the environment');
  assert.strictEqual(env.filter(x => x.startsWith('HTTPS_PROXY=')).length, 1);
  assert.ok(!userEnv(await normSpec({ net: 'open' })).some(x => /proxy/i.test(x)));
});

test('the container that is made', async () => {
  const lim = boxConfig('sbx-00000000000000000000', 'abcdef12', await normSpec({ id: 'e1', net: 'limited', storage: 'disk', memMb: 2048, cpus: 2 }));
  const h = lim.HostConfig;
  assert.strictEqual(h.NetworkMode, 'none', 'limited means no network of its own: only the proxy socket');
  assert.deepStrictEqual(h.Binds, ['/srv/egress/sbx-00000000000000000000:/run/egress:ro']);
  assert.deepStrictEqual(h.CapDrop, ['ALL']); assert.deepStrictEqual(h.SecurityOpt, ['no-new-privileges']);
  assert.ok(h.ReadonlyRootfs && h.Init); assert.strictEqual(lim.User, '1000:1000');
  assert.strictEqual(h.Memory, 2048 * 1048576); assert.strictEqual(h.MemorySwap, h.Memory, 'no swap on top'); assert.strictEqual(h.NanoCpus, 2e9);
  assert.deepStrictEqual(h.Mounts.map(m => m.Target), ['/workspace', '/home/sandbox', '/var/tmp']);
  assert.deepStrictEqual(h.Mounts.map(m => m.Source), ['sbx-00000000000000000000-ws', 'sbx-00000000000000000000-home', undefined], 'temporary files: a volume without a name, gone with the container');
  assert.ok(!('/workspace' in h.Tmpfs));
  const ram = boxConfig('sbx-00000000000000000001', 'abcdef12', await normSpec({ net: 'open' })).HostConfig;
  assert.strictEqual(ram.NetworkMode, 'sleutel_sandbox'); assert.ok(!ram.Binds && !ram.Mounts && '/workspace' in ram.Tmpfs);
  assert.strictEqual(boxConfig('sbx-00000000000000000002', 'abcdef12', await normSpec({})).HostConfig.NetworkMode, 'none');
});

test('extra packages: names only, and one image per list', async () => {
  const a = await normSpec({ image: 'dev', apt: ['ffmpeg', 'libxml2-dev'], pip: ['requests==2.32.3', 'numpy>=1.26,<3', 'uvicorn[standard]'], npm: ['typescript@5.6', '@angular/cli', 'prettier@^3'] });
  assert.match(a.ref, /^sleutel-sandbox-built:[a-f0-9]{24}$/, 'the sandbox starts from the image with the packages');
  assert.deepStrictEqual(a.build.apt, ['ffmpeg', 'libxml2-dev']);
  const b = await normSpec({ image: 'dev', npm: ['prettier@^3', '@angular/cli', 'typescript@5.6'], pip: ['uvicorn[standard]', 'numpy>=1.26,<3', 'requests==2.32.3'], apt: ['libxml2-dev', 'ffmpeg', 'ffmpeg'] });
  assert.strictEqual(b.ref, a.ref, 'the order and doubles do not matter'); assert.strictEqual(b.hash, a.hash);
  assert.notStrictEqual((await normSpec({ image: 'dev', apt: ['ffmpeg'] })).ref, a.ref);
  assert.notStrictEqual((await normSpec({ apt: ['ffmpeg', 'libxml2-dev'], pip: a.build.pip, npm: a.build.npm })).ref, a.ref, 'another base image, another image');
  assert.notStrictEqual((await normSpec({ image: 'dev', apt: ['ffmpeg'] })).hash, (await normSpec({ image: 'dev' })).hash, 'the sandbox is made again when the list changes');
  const plain = await normSpec({ image: 'dev' });
  assert.ok(!plain.build); assert.strictEqual(plain.ref, 'sleutel-sandbox-dev:latest');
  // An image that was built again: what counts is what is in it, not the ID Docker gives it.
  try {
    pretend({ memMb: 16000, images: [IMAGES[0], { ...IMAGES[1], id: 'sha256:ccc' }] });
    const same = await normSpec({ image: 'dev', apt: ['ffmpeg', 'libxml2-dev'], pip: a.build.pip, npm: a.build.npm });
    assert.strictEqual(same.ref, a.ref, 'built again without a change: the packages are not installed again'); assert.strictEqual(same.hash, a.hash, 'and the sandbox stays');
    assert.strictEqual(same.build.baseId, 'sha256:ccc'); assert.strictEqual((await normSpec({ image: 'dev' })).hash, plain.hash);
    pretend({ memMb: 16000, images: [IMAGES[0], { ...IMAGES[1], id: 'sha256:ddd', print: 'p-dev-2' }] });
    const other = await normSpec({ image: 'dev', apt: ['ffmpeg', 'libxml2-dev'], pip: a.build.pip, npm: a.build.npm });
    assert.notStrictEqual(other.ref, a.ref, 'built again with something else in it: the packages are installed on the new one'); assert.notStrictEqual((await normSpec({ image: 'dev' })).hash, plain.hash);
  } finally { pretend({ memMb: 16000, images: IMAGES }); }
  // What could smuggle an option, a command, a file or another source into the installation is refused.
  const bad = { apt: ['-o=x', 'ffmpeg;id', 'ffmpeg id', 'FFmpeg', '$(id)', 'a/b', 'x=1.0', 'a', '`id`'],
    pip: ['--index-url=http://x', 'git+https://x/y', 'https://x/y.whl', './pkg', 'requests; id', 'requests @ file:///x', '-r', 'a b', 'requests==', '../x'],
    npm: ['--registry=http://x', 'file:../x', 'git+ssh://x', 'left-pad; id', '@scope', 'http://x/y.tgz', 'a b', 'Upper', '../x', 'x@$(id)'] };
  for (const [kind, list] of Object.entries(bad)) for (const x of list) await assert.rejects(normSpec({ [kind]: [x] }), e => e.code === 400 && /is not something/.test(e.message), `${kind}: ${x}`);
  await assert.rejects(normSpec({ apt: [...Array(41)].map((_, i) => 'pkg' + i) }), /at most 40/);
  assert.strictEqual((await normSpec({ apt: [...Array(40)].map((_, i) => 'pkg' + i) })).build.apt.length, 40);
  assert.ok(!(await normSpec({ apt: 'ffmpeg', pip: null, npm: {} })).build, 'only lists count');
});

test('the start folder', async () => {
  assert.strictEqual((await normSpec({})).workdir, '/workspace');
  assert.strictEqual((await normSpec({ workdir: '/workspace/my-project/web/' })).workdir, '/workspace/my-project/web');
  assert.strictEqual((await normSpec({ workdir: '/home/sandbox/x_1.2@a+b' })).workdir, '/home/sandbox/x_1.2@a+b');
  for (const w of ['/etc', '/workspace/../etc', 'workspace', '/workspace/a b', "/workspace/a'b", '/workspace/$(id)', '/workspace/a;b', '/workspace/./a', '/workspacex', '/', '/workspace/' + 'a'.repeat(200)]) {
    await assert.rejects(normSpec({ workdir: w }), e => e.code === 400 && /start folder/.test(e.message), w);
  }
  assert.strictEqual((await normSpec({ workdir: '/workspace/a' })).hash, (await normSpec({})).hash, 'changing it does not need a new sandbox');
});

test('sandbox names', async () => {
  const chat = await normSpec({ id: 'e1' }), shared = await normSpec({ id: 'e1', scope: 'shared' });
  assert.match(boxName('abcdef12', chat, 'chat-1'), /^sbx-[a-f0-9]{20}$/);
  assert.notStrictEqual(boxName('abcdef12', chat, 'chat-1'), boxName('abcdef12', chat, 'chat-2'));
  assert.strictEqual(boxName('abcdef12', shared, 'chat-1'), boxName('abcdef12', shared, 'chat-2'), 'a shared environment is one sandbox for all chats');
  assert.notStrictEqual(boxName('abcdef12', shared, 'chat-1'), boxName('99999999', shared, 'chat-1'), 'never shared between people');
  assert.notStrictEqual(boxName('abcdef12', chat, 'chat-1'), boxName('abcdef12', await normSpec({ id: 'e2' }), 'chat-1'));
});

test('what needs a new container and what does not', async () => {
  const a = await normSpec({ id: 'e1', net: 'limited', hosts: ['a.example.com'], storage: 'disk', diskMb: 1000, idleMin: 30, setup: 'echo 1', vars: { A: '1' } });
  const b = await normSpec({ id: 'e1', net: 'limited', hosts: ['b.example.com'], storage: 'disk', diskMb: 3000, idleMin: 90, setup: 'echo 2', vars: { A: '2' } });
  assert.notStrictEqual(a.hash, b.hash, 'a new disk limit needs a new container (its limit on the size of one file)');
  assert.strictEqual(a.hash, (await normSpec({ id: 'e1', net: 'limited', hosts: ['b.example.com'], storage: 'disk', diskMb: 1000, idleMin: 90, setup: 'echo 2', vars: { A: '2' } })).hash, 'hosts, idle time, scripts and variables apply to the running sandbox');
  for (const change of [{ memMb: 2048 }, { cpus: 2 }, { pids: 512 }, { net: 'none' }, { image: 'dev' }, { storage: 'ram' }])
    assert.notStrictEqual((await normSpec({ id: 'e1', net: 'limited', storage: 'disk', ...change })).hash, a.hash, JSON.stringify(change));
});
