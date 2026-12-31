'use strict';
// Paired devices seen from outside (DESIGN device-control P1): the API (api/server.js) as a process of its own on a data
// folder of this test, signed in as one person (DEV_EMAIL), and a pretend Sleutel client (test/helpers/fake-device.js)
// that speaks the client protocol to it over HTTP, as a real one does through Cloudflare's Bypass. What lib/paired.js
// does in every detail is in api/test/unit/paired.test.js; here: that server.js puts it together, that /api/client/
// answers without a sign-in and nothing else does, and what is left on disk.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs'), os = require('os'), path = require('path');
const { startApi, call, peakDuring } = require('../../test/helpers/api-proc');
const { fakeDevice } = require('../../test/helpers/fake-device');

const sleep = ms => new Promise(r => setTimeout(r, ms));
async function until(fn, what, ms = 10000) {
  for (const end = Date.now() + ms; ;) { const v = await fn(); if (v) return v; if (Date.now() > end) throw new Error('waited in vain for ' + what); await sleep(20); }
}
async function api(t, env = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sleutel-paired-api-'));
  const app = await startApi({ dir, env });
  t.after(async () => { await app.stop(); fs.rmSync(dir, { recursive: true, force: true }); });
  return app;
}

test('a device pairs, takes a command and answers it, through the API as server.js puts it together; unpair revokes it', async t => {
  const app = await api(t);
  const code = await call(app, 'POST', '/api/paired/code', {});
  assert.equal(code.status, 200, code.text);
  assert.equal(code.json.link, `${app.url}/#pair=${code.json.code}`, 'the address this API was reached at');
  const dev = fakeDevice({ url: app.url, name: 'Laptop', os: 'linux', osText: 'Ubuntu 24.04' });
  t.after(() => dev.stop());
  const paired = await dev.pair(code.json.code);
  assert.equal(paired.status, 200, JSON.stringify(paired.body));
  assert.equal((await call(app, 'POST', '/api/paired/pending', { code: code.json.code })).json.device.check, dev.check);
  assert.equal((await call(app, 'POST', '/api/paired/confirm', { id: dev.id })).status, 200);
  assert.equal(fs.readFileSync(path.join(app.dir, 'paired', 'count'), 'utf8'), '1\n', 'the count the updater reads');
  dev.start({ answer: job => ({ status: 'done', decision: 'once', output: { text: 'ran: ' + job.act.command, exit: 0, ms: 3 } }) });
  await until(async () => (await call(app, 'GET', '/api/paired')).json.devices[0].online, 'the device online');
  const asked = await call(app, 'POST', '/api/paired/act', { device: dev.id, chat: { id: 'chat-1', title: 'Plan the trip' }, from: 'model', to: 'Anthropic', tainted: [], job: { do: 'run', command: 'git status' } });
  assert.equal(asked.status, 200, asked.text);
  let done = asked.json.done;
  while (!done) done = (await call(app, 'POST', '/api/paired/wait', { job: asked.json.job, state: asked.json.state })).json.done;
  assert.deepEqual(done, { status: 'done', decision: 'once', output: { text: 'ran: git status', exit: 0, ms: 3 } });
  assert.deepEqual(dev.jobs.map(j => [j.chat.title, j.to, j.act.command]), [['Plan the trip', 'Anthropic', 'git status']]);
  const log = await call(app, 'GET', '/api/sandbox/audit');
  assert.ok(log.json.entries.some(e => e.what === 'paired' && e.cmd === 'git status' && e.status === 'done'), 'the activity log has the job');
  // What the device sent about itself is kept; the synced records know nothing of it.
  const sync = await call(app, 'GET', '/api/sync');
  assert.equal(sync.status, 200);
  assert.equal(sync.text.includes(dev.id) || sync.text.includes(dev.key.pub), false);
  // Unpairing in the page: the device hears revoked and stops.
  assert.equal((await call(app, 'POST', '/api/paired/unpair', { id: dev.id })).status, 200);
  await until(() => !dev.running, 'the device to stop');
  assert.deepEqual(dev.heard.pop().json, { error: 'revoked' });
  assert.equal(fs.readFileSync(path.join(app.dir, 'paired', 'count'), 'utf8'), '0\n');
});

test('/api/client/ answers without a sign-in and nothing else does; a request that is not signed is refused there', async t => {
  // An API that checks Cloudflare Access tokens (no DEV_EMAIL): the page's routes need one, the device's do not.
  const app = await api(t, { DEV_EMAIL: '', CF_TEAM_DOMAIN: 'https://team.example.com', CF_ACCESS_AUD: 'aud-1' });
  const version = await fetch(app.url + '/api/client/version');
  assert.equal(version.status, 200);
  assert.deepEqual(Object.keys(await version.json()), ['version', 'now']);
  for (const route of ['/api/paired', '/api/sync', '/api/clientx/version']) assert.equal((await fetch(app.url + route)).status, 401, route);
  const post = (route, headers, body = '{}') => fetch(app.url + route, { method: 'POST', headers, body });
  assert.equal((await post('/api/client/poll', {})).status, 403, 'a POST needs the guard against other websites');
  const unsigned = await post('/api/client/poll', { 'x-sleutel': '1', 'content-type': 'application/json' });
  assert.equal(unsigned.status, 401);
  assert.deepEqual(await unsigned.json(), {}, 'no detail');
  const pair = await post('/api/client/pair', { 'x-sleutel': '1', 'content-type': 'application/json' }, JSON.stringify({ code: 'K7Q4-M2XD', key: 'x', os: 'linux', proof: 'x' }));
  assert.equal(pair.status, 401, 'no code waits on this server, so a pairing is not even read');
  assert.deepEqual(await pair.json(), { error: 'code' });
  assert.equal((await call(app, 'POST', '/api/paired/code', {})).status, 401, 'making a code needs a sign-in');
});

// A body made to cost the API much: a JSON list of mb megabytes of empty objects.
const heavy = mb => '{"code":"K7Q4-M2XD","os":"linux","proof":"x","key":"x","pad":[' + '{},'.repeat(Math.floor(mb * 1048576 / 3)) + '{}]}';
const pairPost = (app, body) => fetch(app.url + '/api/client/pair', { method: 'POST', headers: { 'content-type': 'application/json', 'x-sleutel': '1' }, body })
  .then(async r => ({ status: r.status, json: await r.json().catch(() => null) }));

test('a server where nobody pairs reads no body that someone not signed in sends to /api/client/pair', async t => {
  const app = await api(t, { DEV_EMAIL: '', CF_TEAM_DOMAIN: 'https://team.example.com', CF_ACCESS_AUD: 'aud-1' });
  const m = await peakDuring(app, () => pairPost(app, heavy(8)));
  assert.deepEqual(m.result, { status: 401, json: { error: 'code' } });
  assert.ok(m.grew < 40 * 1048576, 'the API grew by ' + Math.round(m.grew / 1048576) + ' MB for an 8 MB body nobody signed');
});

test('while a code waits, a pairing body over 16 KB is refused unread and a real one is read', async t => {
  const app = await api(t);
  const code = (await call(app, 'POST', '/api/paired/code', {})).json.code;
  assert.equal((await pairPost(app, JSON.stringify({ code, os: 'linux', proof: 'x', key: 'x', pad: 'x'.repeat(100000) }))).status, 413);
  assert.deepEqual(await pairPost(app, JSON.stringify({ code, os: 'linux', proof: 'x', key: 'x' })), { status: 400, json: { error: 'bad' } }, 'read, and refused for what it holds');
  const dev = fakeDevice({ url: app.url, name: 'Laptop', os: 'linux', osText: 'Ubuntu 24.04' });
  t.after(() => dev.stop());
  assert.equal((await dev.pair(code)).status, 200, 'a real pairing fits');
});

test('the client version is the one the checkout names in clients/VERSION: none, until the first client release', async t => {
  const own = fs.readFileSync(path.join(__dirname, '..', '..', 'clients', 'VERSION'), 'utf8').trim();
  assert.equal(own, 'none', 'no client release yet: the page shows nothing of paired devices');
  const app = await api(t);
  assert.equal((await (await fetch(app.url + '/api/client/version')).json()).version, own);
});

// The image of install.sh holds api/ alone, so the client version reaches the API as the build argument CLIENT_VERSION
// (install.sh gives it clients/VERSION of the checkout), which api/Dockerfile writes where server.js reads it. It is no
// setting of the container: install.sh keeps every setting the running sleutel_api was given for the next one, so a
// version given with -e would come back after a way back or a branch set back. Here the image is laid out in a
// folder of the test (server.js and lib/ under its WORKDIR) and the Dockerfile's own lines for the version run there.
test('the API image says the client version it was built with (the build argument CLIENT_VERSION), and none without one', async t => {
  const docker = fs.readFileSync(path.join(__dirname, '..', 'Dockerfile'), 'utf8').split('\n');
  const workdir = (docker.find(l => /^WORKDIR /.test(l)) || '').slice(8).trim();
  const file = path.posix.join(workdir, '..', 'clients', 'VERSION');
  const arg = docker.findIndex(l => /^ARG CLIENT_VERSION=/.test(l)), run = docker.findIndex(l => /^RUN /.test(l) && l.includes(file)), user = docker.findIndex(l => /^USER /.test(l));
  assert.ok(arg > -1 && run > arg && run < user, `api/Dockerfile: ARG CLIENT_VERSION=…, then a RUN that writes ${file} (where server.js in ${workdir} reads it), before USER`);
  assert.equal(docker[arg].slice('ARG CLIENT_VERSION='.length).trim(), 'none', 'an image built without the argument says none');
  assert.ok(!docker.some(l => /^ENV\b.*CLIENT_VERSION/.test(l)), 'not a setting of the container');
  for (const [given, says] of [['0.1.0', '0.1.0'], ['none', 'none'], ['0.1.0; touch x', 'none']]) {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sleutel-api-image-'));
    t.after(() => fs.rmSync(root, { recursive: true, force: true }));
    const app = path.join(root, workdir);
    fs.mkdirSync(app, { recursive: true });
    fs.cpSync(path.join(__dirname, '..', 'server.js'), path.join(app, 'server.js'));
    fs.cpSync(path.join(__dirname, '..', 'lib'), path.join(app, 'lib'), { recursive: true });
    // The RUN line as the build runs it, with the image's root at this folder.
    const line = docker[run].slice(4).replaceAll(' /clients', ' ' + path.join(root, 'clients'));
    const done = require('child_process').spawnSync('sh', ['-c', line], { cwd: root, env: { PATH: process.env.PATH, CLIENT_VERSION: given }, encoding: 'utf8' });
    assert.equal(done.status, 0, done.stderr);
    assert.deepEqual(fs.readdirSync(root).sort(), [workdir.split('/')[1], 'clients'].sort(), 'the line writes nothing else: ' + given);
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sleutel-paired-api-'));
    const started = await startApi({ server: path.join(app, 'server.js'), dir });
    t.after(async () => { await started.stop(); fs.rmSync(dir, { recursive: true, force: true }); });
    assert.equal((await (await fetch(started.url + '/api/client/version')).json()).version, says, given);
  }
});

// A Stop of the page names its act by the reference the page sent with it (web/app/paired/run.js actOnDevice; IMPROVE1
// note 4): the job the device has is stopped there, an act the Stop came before makes no job at all, and the device never
// hears of the reference.
test('a Stop by the reference of an act stops its job on the device, and one that came before its act stops the act; the device never gets the reference', async t => {
  const app = await api(t);
  const code = await call(app, 'POST', '/api/paired/code', {});
  const dev = fakeDevice({ url: app.url, name: 'Laptop', os: 'linux', osText: 'Ubuntu 24.04' });
  t.after(() => dev.stop());
  assert.equal((await dev.pair(code.json.code)).status, 200);
  assert.equal((await call(app, 'POST', '/api/paired/confirm', { id: dev.id })).status, 200);
  dev.start({ answer: () => null, onCancel: () => ({ status: 'stopped', decision: null }) });       // it runs until it is stopped
  await until(async () => (await call(app, 'GET', '/api/paired')).json.devices[0].online, 'the device online');
  const crypto = require('crypto'), ref = crypto.randomBytes(12).toString('hex'), early = crypto.randomBytes(12).toString('hex');
  const act = r => call(app, 'POST', '/api/paired/act', { device: dev.id, chat: { id: 'chat-1', title: 'Plan the trip' }, from: 'model', to: 'Anthropic', tainted: [], job: { do: 'run', command: 'sleep 100' }, ref: r });
  const asked = await act(ref);
  assert.equal(asked.status, 200, asked.text);
  assert.ok(asked.json.job, 'the job waits on the device');
  await until(() => dev.jobs.length === 1, 'the device to have the job');
  assert.equal(JSON.stringify(dev.jobs).includes(ref), false, 'the job the device got has no reference');
  assert.deepEqual((await call(app, 'POST', '/api/paired/stop', { jobs: [], refs: [ref] })).json, { ok: true, stopped: 1 });
  await until(() => dev.cancelled.includes(asked.json.job), 'the device to hear the Stop');
  let done = null;
  while (!done) done = (await call(app, 'POST', '/api/paired/wait', { job: asked.json.job, state: 'queued' })).json.done;
  assert.deepEqual(done, { status: 'stopped', decision: null });
  // The Stop came first: the act it names makes no job.
  assert.deepEqual((await call(app, 'POST', '/api/paired/stop', { jobs: [], refs: [early] })).json, { ok: true, stopped: 0 });
  assert.deepEqual((await act(early)).json, { done: { status: 'stopped', reason: 'stopped-in-sleutel' } });
  await sleep(300);
  assert.equal(dev.jobs.length, 1, 'nothing more reached the device');
});

// IMPROVE1 note (13), recent-2. A restore of everyone from a nightly copy made before a device was unpaired: the device
// stays unpaired (DATA_DIR/paired/ and the person's paired.json are kept as they are now), and one paired after that night
// still works. The restore is api/lib/restore.js as the command api/restore.js runs it, on the API's folder while the API
// is stopped; then a new API starts on it. The devices keep the address they paired at (their origin is signed): their
// requests reach the API on the port it has after the restart with the Host of that address, as the proxy in front of a
// server gives it. Seen failing with README's commands of da91658 in place of the restore (find -delete and cp -a, as the
// probe verify1/r3 of the review did): the unpaired device's poll got 200 and GET /paired listed it as paired again.
const http = require('http');
const { createBackup } = require('../lib/backup');
const { createRestore } = require('../lib/restore');
const createFiles = require('../lib/files');
const sameHost = (app, host) => (url, o = {}) => new Promise((resolve, reject) => {
  const u = new URL(url);
  const req = http.request({ host: '127.0.0.1', port: app.port, method: o.method || 'GET', path: u.pathname + u.search, headers: { ...(o.headers || {}), host }, signal: o.signal }, res => {
    const chunks = [];
    res.on('data', c => chunks.push(c));
    res.on('end', () => { const b = Buffer.concat(chunks); resolve(new Response(b.length && res.statusCode !== 204 ? b : null, { status: res.statusCode })); });
    res.on('error', reject);
  });
  req.on('error', reject);
  req.end(o.body);
});
test('a restore of everyone from a copy made before a device was unpaired keeps it unpaired, and a device paired since still works', async t => {
  const app = await api(t);
  const backups = fs.mkdtempSync(path.join(os.tmpdir(), 'sleutel-paired-copies-'));
  t.after(() => fs.rmSync(backups, { recursive: true, force: true }));
  const host = new URL(app.url).host;
  const pair = async (name, os_) => {
    const code = await call(app, 'POST', '/api/paired/code', {});
    const dev = fakeDevice({ url: app.url, name, os: os_, osText: os_, fetch: sameHost(app, host) });
    t.after(() => dev.stop());
    assert.equal((await dev.pair(code.json.code)).status, 200);
    assert.equal((await call(app, 'POST', '/api/paired/confirm', { id: dev.id })).status, 200);
    return dev;
  };
  const laptop = await pair('Laptop', 'linux');
  assert.equal((await laptop.request('state', { job: 'job-none' })).status, 200, 'the laptop gets in while it is paired');
  // The nightly copy, made while the API runs, as lib/backup.js makes it.
  const night = Date.now(), day = new Date(night).toISOString().slice(0, 10);
  await createBackup({ dataDir: app.dir, dir: backups, keep: 3, hour: 0, reserve: 0, now: () => night, free: () => 1e15 }).tick();
  assert.ok(fs.existsSync(path.join(backups, day, 'paired', 'index.json')), 'the copy holds the devices of that night');
  // The laptop is unpaired while it does not poll; a phone is paired after the copy.
  assert.equal((await call(app, 'POST', '/api/paired/unpair', { id: laptop.id })).status, 200);
  const phone = await pair('Phone', 'linux');
  // sleutel_api stopped, the restore of everyone, the API started again.
  await app.stop();
  const done = await createRestore({ dataDir: app.dir, backupDir: backups, files: createFiles({ now: Date.now, pid: process.pid }), free: () => 1e15, uid: 1000 }).restore({ day });
  assert.match(done.said, new RegExp(`^Put back the nightly copy of ${day} for everyone: `));
  await app.start();
  const r = await laptop.request('poll', { report: laptop.report, acked: [] });
  assert.deepEqual([r.status, r.json], [401, { error: 'revoked' }], 'the unpaired laptop stays unpaired');
  assert.deepEqual((await call(app, 'GET', '/api/paired')).json.devices.map(d => [d.name, d.state]), [['Phone', 'paired']], 'GET /paired lists the phone and not the laptop');
  assert.equal(fs.readFileSync(path.join(app.dir, 'paired', 'count'), 'utf8'), '1\n', 'the count the updater reads is today\'s');
  // The phone takes a command and answers it.
  phone.start({ answer: job => ({ status: 'done', decision: 'once', output: { text: 'ran: ' + job.act.command, exit: 0, ms: 2 } }) });
  await until(async () => (await call(app, 'GET', '/api/paired')).json.devices[0].online, 'the phone online');
  const asked = await call(app, 'POST', '/api/paired/act', { device: phone.id, chat: { id: 'chat-1', title: 'After the restore' }, from: 'model', to: 'Anthropic', tainted: [], job: { do: 'run', command: 'uptime' } });
  assert.equal(asked.status, 200, asked.text);
  let finished = asked.json.done;
  while (!finished) finished = (await call(app, 'POST', '/api/paired/wait', { job: asked.json.job, state: asked.json.state })).json.done;
  assert.deepEqual(finished, { status: 'done', decision: 'once', output: { text: 'ran: uptime', exit: 0, ms: 2 } });
});

// IMPROVE2 note 8 (recent-1): the act of the page whose connection broke on its way. The page got no answer, but the
// API may have the act (nginx keeps its side open): the page's /stop by the act's reference, which comes while the API
// still holds the act or once the device has the job, stops that job on the device, which got it once; and one that
// came before the act makes no job (the test above). Nothing the device is sent changes: it never gets the reference.
test('a Stop by the reference of an act the API still holds stops its job on the device, which got it once and never the reference', async t => {
  const app = await api(t);
  const code = await call(app, 'POST', '/api/paired/code', {});
  const dev = fakeDevice({ url: app.url, name: 'Laptop', os: 'linux', osText: 'Ubuntu 24.04' });
  t.after(() => dev.stop());
  assert.equal((await dev.pair(code.json.code)).status, 200);
  assert.equal((await call(app, 'POST', '/api/paired/confirm', { id: dev.id })).status, 200);
  dev.start({ answer: () => null, onCancel: () => ({ status: 'stopped', decision: null }) });       // it runs until it is stopped
  await until(async () => (await call(app, 'GET', '/api/paired')).json.devices[0].online, 'the device online');
  const ref = require('crypto').randomBytes(12).toString('hex');
  // The act goes; its answer is not waited for, as the page whose connection broke never gets it.
  const held = call(app, 'POST', '/api/paired/act', { device: dev.id, chat: { id: 'chat-1', title: 'Migrate' }, from: 'model', to: 'Anthropic', tainted: [], job: { do: 'run', command: 'make migrate' }, ref });
  await until(() => dev.jobs.length === 1, 'the device to have the job');
  assert.deepEqual((await call(app, 'POST', '/api/paired/stop', { jobs: [], refs: [ref] })).json, { ok: true, stopped: 1 });
  const id = dev.jobs[0].id;
  await until(() => dev.cancelled.includes(id), 'the device to hear the Stop');
  const answered = (await held).json;
  let done = answered.done;
  while (!done) done = (await call(app, 'POST', '/api/paired/wait', { job: answered.job, state: answered.state || 'queued' })).json.done;
  assert.deepEqual(done, { status: 'stopped', decision: null });
  await sleep(300);
  assert.equal(dev.jobs.length, 1, 'the device got the job once');
  assert.equal(JSON.stringify(dev.jobs).includes(ref), false, 'the job the device got has no reference');
});
