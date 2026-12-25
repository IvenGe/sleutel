'use strict';
// The Go client's protocol (clients/desktop/internal/proto) seen from the server: what it signs is what the API checks
// (api/lib/paired.js), byte for byte, and a client built from it pairs with a real API, takes a job and answers it,
// makes a new key, and hears that it was unpaired. The Go side is tools/protocheck, a small program on that package;
// the API runs as its own process on a data folder of this test (DEV_EMAIL), as in api/test/paired.test.js.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs'), os = require('os'), path = require('path');
const { spawn, execFileSync } = require('child_process');
const { startApi, call } = require('../helpers/api-proc');
const { verifyText } = require('../../api/lib/paired');

const DESKTOP = path.join(__dirname, '..', '..', 'clients', 'desktop');
const GO = fs.existsSync('/usr/local/go/bin/go') ? '/usr/local/go/bin/go' : 'go';
const goEnv = { ...process.env, GOTOOLCHAIN: 'local', GOFLAGS: '-mod=mod', CGO_ENABLED: '0' };
let tool;
function build(t) {
  if (tool) return tool;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sleutel-protocheck-'));
  tool = path.join(dir, 'protocheck');
  execFileSync(GO, ['build', '-o', tool, './tools/protocheck'], { cwd: DESKTOP, env: goEnv, stdio: 'pipe' });
  process.on('exit', () => fs.rmSync(dir, { recursive: true, force: true }));
  return tool;
}
const sleep = ms => new Promise(r => setTimeout(r, ms));
async function until(fn, what, ms = 15000) {
  for (const end = Date.now() + ms; ;) { const v = await fn(); if (v) return v; if (Date.now() > end) throw new Error('waited in vain for ' + what); await sleep(50); }
}

test('the Go client signs the canonical texts as the API reads them', () => {
  const vectors = path.join(__dirname, '..', '..', 'clients', 'protocol', 'vectors', 'canonical.json');
  const want = JSON.parse(fs.readFileSync(vectors, 'utf8'));
  const got = JSON.parse(execFileSync(build(), ['sign', vectors], { encoding: 'utf8' }));
  // A pairing and a rotation sign the new key itself: the Go client's own key stands where the vector has its key.
  const texts = [...want.request.map(v => v.text), ...[...want.pair, ...want.rotate].map((v, i) => v.text.replace(v.key, got[want.request.length + i].key))];
  assert.deepEqual(got.map(g => g.text), texts, 'the texts of the vectors, made by the Go client');
  for (const g of got) {
    assert.equal(verifyText(g.key, g.text, g.sig), true, 'the API accepts the Go signature of: ' + g.name);
    assert.equal(verifyText(g.key, g.text + ' ', g.sig), false);
  }
  assert.ok(got.every(g => g.check === require('../../api/lib/paired').checkCode(g.key)), 'and the check code of its key is the one the API makes');
});

test('a Go client pairs with the API, takes a job and answers it, makes a new key, and hears that it was unpaired', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sleutel-proto-api-'));
  const app = await startApi({ dir });
  t.after(async () => { await app.stop(); fs.rmSync(dir, { recursive: true, force: true }); });
  const code = (await call(app, 'POST', '/api/paired/code', {})).json.code;
  const child = spawn(build(), ['run', app.url, code], { stdio: ['ignore', 'pipe', 'pipe'] });
  const lines = [], errs = [];
  child.stdout.on('data', d => lines.push(...String(d).split('\n').filter(Boolean)));
  child.stderr.on('data', d => errs.push(String(d)));
  const gone = new Promise(r => child.on('exit', r));
  t.after(() => child.kill());
  const first = JSON.parse(await until(() => lines.find(l => l.startsWith('{')), 'the pairing'));
  const pending = await call(app, 'POST', '/api/paired/pending', { code });
  assert.equal(pending.json.device.check, first.check, 'the page shows the check code the client shows');
  assert.equal((await call(app, 'POST', '/api/paired/confirm', { id: first.id })).status, 200);
  await until(() => lines.includes('paired'), 'the client to hear it is paired');
  await until(async () => (await call(app, 'GET', '/api/paired')).json.devices[0].online, 'the device online');
  const asked = await call(app, 'POST', '/api/paired/act', { device: first.id, chat: { id: 'chat-1', title: 'Plan the trip' }, from: 'model', to: 'Anthropic', tainted: [], job: { do: 'run', command: 'echo <b>café</b> & more' } });
  let done = asked.json.done;
  while (!done) done = (await call(app, 'POST', '/api/paired/wait', { job: asked.json.job, state: asked.json.state })).json.done;
  assert.deepEqual(done, { status: 'done', decision: 'once', output: { text: 'go: echo <b>café</b> & more', exit: 0, ms: 1, timedOut: false, clipped: false, hidden: 0, left: 0 } },
    'the result, whose JSON Go wrote with its own escapes, was signed over those bytes');
  await until(() => lines.includes('rotated'), 'the new key', 15000);
  const keyAt = JSON.parse(fs.readFileSync(path.join(app.user, 'paired.json'), 'utf8')).devices[0].keyAt;
  assert.ok(keyAt > first.now, 'the server swapped the key');
  const again = await call(app, 'POST', '/api/paired/act', { device: first.id, chat: { id: 'chat-1', title: 'Plan the trip' }, from: 'model', to: 'Anthropic', tainted: [], job: { do: 'run', command: 'ls' } });
  let done2 = again.json.done;
  while (!done2) done2 = (await call(app, 'POST', '/api/paired/wait', { job: again.json.job, state: again.json.state })).json.done;
  assert.equal(done2.output.text, 'go: ls', 'the new key signs what comes after');
  assert.equal((await call(app, 'POST', '/api/paired/unpair', { id: first.id })).status, 200);
  assert.equal(await gone, 0, errs.join(''));
  assert.ok(lines.includes('revoked'), lines.join('\n'));
});
