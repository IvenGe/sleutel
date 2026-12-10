'use strict';
// The runner as it is started on a server (runner.js, which puts the parts together): "node runner/runner.js"
// with settings in the environment. It is started here as a program of its own, on a free port, next to a socket
// in a folder of this test: one where nothing listens, or one with a pretend Docker that only answers questions.
// Never the Docker of this machine: every start names its own socket.
const test = require('node:test');
const assert = require('node:assert/strict');
const { spawn, spawnSync } = require('child_process');
const fs = require('fs');
const http = require('http');
const net = require('net');
const os = require('os');
const path = require('path');

const RUNNER = path.resolve(__dirname, '../../runner.js'), TOKEN = 'the-shared-secret', ANN = 'aaaaaaaa1111';
// The path of a socket can be about a hundred characters at most, and the temp folder of a machine can be deeper
// than that. So this file works from inside one folder of its own, and so does the runner it starts.
const BACK = process.cwd(), DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'sleutel-start-'));
process.chdir(DIR);
test.after(() => { process.chdir(BACK); fs.rmSync(DIR, { recursive: true, force: true }); });

const freePort = () => new Promise(done => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => done(port)); }); });
// Starts the runner with these settings and waits until it says that it listens. Gives { port, line: what it
// said, errors(): what it wrote to its log since }. It is stopped when the test is over.
async function start(t, settings) {
  const port = await freePort(), out = [], err = [];
  const child = spawn(process.execPath, [RUNNER], { cwd: DIR, env: { PATH: process.env.PATH, RUNNER_TOKEN: TOKEN, PORT: String(port), DISK_PROBE: DIR, EGRESS_DIR: path.join(DIR, 'egress'), ...settings } });
  t.after(() => new Promise(done => { if (child.exitCode != null) return done(); child.on('exit', done); child.kill(); }));
  child.stderr.on('data', d => err.push(d));
  const line = await new Promise((resolve, reject) => {
    const late = setTimeout(() => reject(new Error('the runner did not start: ' + Buffer.concat(err))), 15000);
    child.stdout.on('data', d => { out.push(d); const text = Buffer.concat(out).toString(); if (text.includes('\n')) { clearTimeout(late); resolve(text.trim()); } });
    child.on('exit', code => { clearTimeout(late); reject(new Error(`the runner stopped with ${code}: ${Buffer.concat(err)}`)); });
  });
  return { port, line, errors: () => Buffer.concat(err).toString() };
}
// One request to a runner. how: { method, token (null: none) }. Gives [status, the answer].
const ask = (port, url, body, { method = 'POST', token = TOKEN } = {}) => new Promise((resolve, reject) => {
  const data = body === undefined ? '' : JSON.stringify(body);
  const req = http.request({ port, host: '127.0.0.1', method, path: url, headers: { ...(token == null ? {} : { 'x-runner-token': token }), 'content-length': Buffer.byteLength(data) } }, res => {
    const chunks = []; res.on('data', c => chunks.push(c)); res.on('end', () => resolve([res.statusCode, JSON.parse(Buffer.concat(chunks).toString() || 'null')]));
  });
  req.on('error', reject); req.end(data);
});
// A pretend Docker on a socket in the folder of this test: it knows one image, has 8000 MB of memory, and no
// containers or volumes. asked: what it was asked, without the version in front and without what follows a question mark.
async function pretendDocker(t, name, { image = true } = {}) {
  const asked = [], answers = { '/version': { ApiVersion: '1.45' }, '/info': { MemTotal: 8000 * 1048576 }, '/images/json': [], '/containers/json': [], '/volumes': { Volumes: [] },
    ...(image ? { '/images/sleutel-sandbox/json': { Id: 'sha256:base', RootFS: { Layers: ['sha256:l1'] }, Config: { Labels: { 'sleutel.sandbox.title': 'Python and friends' } }, Architecture: 'amd64', Os: 'linux' } } : {}) };
  const server = http.createServer((req, res) => {
    const what = req.url.replace(/^\/v[\d.]+/, '').replace(/\?.*/, ''); asked.push(`${req.method} ${what}`); req.resume();
    const a = req.method === 'GET' && answers[what];
    res.writeHead(a ? 200 : 404, { 'content-type': 'application/json' }); res.end(JSON.stringify(a || { message: 'not there' }));
  });
  await new Promise(done => server.listen(name, done));
  t.after(() => new Promise(done => { server.closeAllConnections(); server.close(done); }));
  return asked;
}

test('loading runner.js starts nothing, and gives the tests of the checks what they use', () => {
  const r = spawnSync(process.execPath, ['-e', `const r = require(${JSON.stringify(RUNNER)}); console.log(JSON.stringify(Object.entries(r).map(([k, v]) => [k, typeof v])));`],
    { cwd: DIR, env: { PATH: process.env.PATH, DOCKER_SOCK: 'no-docker.sock' }, timeout: 15000 });
  assert.deepEqual([r.status, r.stderr.toString()], [0, ''], 'it ends by itself: no server, no timers, and no complaint about a token');
  assert.deepEqual(JSON.parse(r.stdout.toString()), [['normSpec', 'function'], ['boxName', 'function'], ['userEnv', 'function'], ['boxConfig', 'function'], ['pretend', 'function']]);
});

test('without a token the runner does not start', () => {
  const r = spawnSync(process.execPath, [RUNNER], { cwd: DIR, env: { PATH: process.env.PATH, DOCKER_SOCK: 'no-docker.sock', PORT: '1' }, timeout: 15000 });
  assert.deepEqual([r.status, r.stdout.toString(), r.stderr.toString()], [1, '', 'RUNNER_TOKEN is required\n']);
  const empty = spawnSync(process.execPath, [RUNNER], { cwd: DIR, env: { PATH: process.env.PATH, DOCKER_SOCK: 'no-docker.sock', PORT: '1', RUNNER_TOKEN: '' }, timeout: 15000 });
  assert.equal(empty.status, 1);
});

test('it starts without a Docker: it says what it runs with, answers the health check, and only talks to who knows the token', async t => {
  const r = await start(t, { DOCKER_SOCK: 'no-docker.sock' });
  assert.equal(r.line, `sleutel-runner on ${r.port}, image sleutel-sandbox, open network: yes, limited network: not installed, workspaces on disk: yes`);
  assert.deepEqual(await ask(r.port, '/health', undefined, { method: 'GET', token: null }), [200, { ok: true }]);
  assert.deepEqual(await ask(r.port, '/status', { owner: ANN }, { token: null }), [401, { error: 'no' }]);
  assert.deepEqual(await ask(r.port, '/status', { owner: ANN }, { token: 'wrong' }), [401, { error: 'no' }]);
  assert.deepEqual(await ask(r.port, '/status', undefined, { method: 'GET' }), [405, { error: 'POST only' }]);
  assert.deepEqual(await ask(r.port, '/status', {}), [400, { error: 'owner' }]);
  assert.deepEqual(await ask(r.port, '/nothing', { owner: ANN }), [404, { error: 'not found' }]);
  assert.deepEqual(await ask(r.port, '/run', { owner: ANN, session: 'x', command: 'ls' }), [400, { error: 'session' }]);
  assert.deepEqual(await ask(r.port, '/stop', { owner: ANN, box: 'nonsense' }), [400, { error: 'box' }]);
  assert.equal(r.errors(), '', 'none of that is worth a line in the log');
  // What needs Docker fails with what the system says about the socket this start was given, and is logged.
  assert.deepEqual(await ask(r.port, '/status', { owner: ANN }), [500, { error: 'The sandbox could not run this: connect ENOENT no-docker.sock' }]);
  assert.equal(r.errors(), 'connect ENOENT no-docker.sock\n');
});

test('the settings in the environment decide what it says at the start', async t => {
  const r = await start(t, { DOCKER_SOCK: 'no-docker.sock', SANDBOX_IMAGE: 'ghcr.io/acme/box:2', ALLOW_OPEN_NET: '0', EGRESS_HOST_DIR: '/srv/sleutel/egress', MAX_DISK_MB: '0' });
  assert.equal(r.line, `sleutel-runner on ${r.port}, image ghcr.io/acme/box:2, open network: off, limited network: when the egress proxy runs, workspaces on disk: no`);
  const blind = await start(t, { DOCKER_SOCK: 'no-docker.sock', DISK_PROBE: path.join(DIR, 'not-there') });
  assert.match(blind.line, /workspaces on disk: no$/, 'a disk that cannot be looked at is no place for workspaces');
});

test('with a Docker that answers, the whole runner reports what the server offers, from its settings and from what Docker says', async t => {
  const asked = await pretendDocker(t, 'docker.sock');
  fs.mkdirSync(path.join(DIR, 'egress'), { recursive: true }); fs.writeFileSync(path.join(DIR, 'egress', '.alive'), '');        // the proxy "runs"
  const r = await start(t, { DOCKER_SOCK: 'docker.sock', EGRESS_HOST_DIR: '/srv/sleutel/egress', SANDBOX_MEM_MB: '768', MAX_PIDS: '512', IDLE_MIN: '30', MAX_WORKSPACES: '2' });
  // The API says that it passes the chat of a stop on (chats: true); only then is stop by chat offered.
  const [code, status] = await ask(r.port, '/status', { owner: ANN, detail: true, chats: true });
  assert.equal(code, 200, JSON.stringify(status));
  assert.match(status.images[0].print, /^[0-9a-f]{32}$/);
  assert.deepEqual(status, { ok: true, images: [{ key: 'base', print: status.images[0].print, title: 'Python and friends', about: '', hint: '' }], nets: ['none', 'limited', 'open'], storage: ['ram', 'disk'],
    sandboxes: [], features: ['workdir', 'usage', 'stop', 'stop-chat', 'packages'],
    limits: { memMb: 4000, cpus: 2, pids: 512, diskMb: 10240, userDiskMb: 30720, workspaces: 2, idleMin: 720, perUser: 3, commandSec: 600, jobMin: 120, setupMin: 30, packages: 40, buildMin: 20 },
    defaults: { memMb: 768, cpus: 1, pids: 256, diskMb: 2048, idleMin: 30 } });
  assert.deepEqual(asked, ['GET /version', 'GET /images/sleutel-sandbox/json', 'GET /images/json', 'GET /info', 'GET /containers/json', 'GET /volumes']);
  asked.length = 0;
  assert.deepEqual(await ask(r.port, '/stop', { owner: ANN }), [200, { ok: true, removed: 0 }]);
  assert.deepEqual(asked, ['GET /containers/json', 'GET /volumes'], 'nothing to remove: Docker is only asked what there is');
  assert.deepEqual((await ask(r.port, '/status', { owner: ANN, detail: true }))[1].features, ['workdir', 'usage', 'stop', 'packages'], 'an older API is not told about stop by chat');
  assert.deepEqual(await ask(r.port, '/log', { owner: ANN, box: 'sbx-0123456789abcdef0123' }), [404, { error: 'not found' }]);
  assert.deepEqual(await ask(r.port, '/file', { owner: ANN, box: 'sbx-0123456789abcdef0123', path: 'a.txt' }), [404, { error: 'not found' }]);
  assert.deepEqual(await ask(r.port, '/run', { owner: ANN, session: 'chat-1', command: 'ls', env: { image: 'gone' } }), [400, { error: 'The image "gone" of this environment is not installed on the server.' }]);
  assert.equal(r.errors(), '');
});

test('a server without its sandbox image says so when a command comes, and makes nothing', async t => {
  const asked = await pretendDocker(t, 'empty-docker.sock', { image: false });
  const r = await start(t, { DOCKER_SOCK: 'empty-docker.sock' });
  assert.deepEqual(await ask(r.port, '/run', { owner: ANN, session: 'chat-1', command: 'ls' }), [503, { error: 'The sandbox image is not installed on the server. Run install.sh again.' }]);
  assert.deepEqual(asked, ['GET /version', 'GET /images/sleutel-sandbox/json', 'GET /images/json']);
  assert.deepEqual((await ask(r.port, '/status', { owner: ANN }))[1].images, []);
});
