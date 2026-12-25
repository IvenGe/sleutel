'use strict';
// Paired devices seen from outside (DESIGN device-control P1): the API (api/server.js) as a process of its own on a data
// folder of this test, signed in as one person (DEV_EMAIL), and a pretend Sleutel client (test/helpers/fake-device.js)
// that speaks the client protocol to it over HTTP, as a real one does through Cloudflare's Bypass. What lib/paired.js
// does in every detail is in api/test/unit/paired.test.js; here: that server.js puts it together, that /api/client/
// answers without a sign-in and nothing else does, and what is left on disk.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs'), os = require('os'), path = require('path');
const { startApi, call } = require('../../test/helpers/api-proc');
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
  assert.equal(pair.status, 400, 'a pairing without a key is no pairing');
  assert.equal((await call(app, 'POST', '/api/paired/code', {})).status, 401, 'making a code needs a sign-in');
});

test('the client version is the one the checkout names in clients/VERSION: none, until the first client release', async t => {
  const own = fs.readFileSync(path.join(__dirname, '..', '..', 'clients', 'VERSION'), 'utf8').trim();
  assert.equal(own, 'none', 'no client release yet: the page shows nothing of paired devices');
  const app = await api(t);
  assert.equal((await (await fetch(app.url + '/api/client/version')).json()).version, own);
});
