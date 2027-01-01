'use strict';
// The Android client's protocol (clients/android/core) seen from the server, as test/client/proto.test.js does for the
// Go client: a phone built from the core pairs with a real API as a phone (kind and OS), shows the check code the page
// shows, is confirmed, takes a job through its own Agent (its terms set to Ask every time, the question answered Allow
// once), answers it with a result signed over the bytes it sent, does so again, and hears that it was unpaired. The
// phone's side is ProtoCheck, a test source of the core run with java; it needs the Android SDK for the Gradle build,
// so it is skipped where there is none. The API runs as its own process on a data folder of this test (DEV_EMAIL).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs'), os = require('os'), path = require('path');
const { spawn, spawnSync } = require('child_process');
const { startApi, call } = require('../helpers/api-proc');

const ANDROID = path.join(__dirname, '..', '..', 'clients', 'android');
const SDK = process.env.ANDROID_HOME || process.env.ANDROID_SDK_ROOT || '';
const skip = !SDK || !fs.existsSync(path.join(SDK, 'platforms')) ? 'no Android SDK here (ANDROID_HOME)' : false;
const sleep = ms => new Promise(r => setTimeout(r, ms));
async function until(fn, what, said, ms = 30000) {
  for (const end = Date.now() + ms; ;) { const v = await fn(); if (v) return v; if (Date.now() > end) throw new Error('waited in vain for ' + what + '; the phone said: ' + said()); await sleep(50); }
}
let cp;
function classpath() {
  if (cp) return cp;
  const r = spawnSync('./gradlew', ['--quiet', '--console=plain', '--max-workers=2', ':core:protoCheckClasspath'], { cwd: ANDROID, encoding: 'utf8', timeout: 1200000 });
  assert.equal(r.status, 0, `the core did not build:\n${r.stdout}\n${r.stderr}`);
  const line = r.stdout.split('\n').find(l => l.startsWith('CLASSPATH='));
  assert.ok(line, r.stdout);
  // The classes in the project's build folder are copied out first: build.sh (android-release.test.js, run beside this
  // file) starts with a clean that would delete them while the phone program still loads them.
  const copy = fs.mkdtempSync(path.join(os.tmpdir(), 'sleutel-android-cp-'));
  process.on('exit', () => fs.rmSync(copy, { recursive: true, force: true }));
  cp = line.slice('CLASSPATH='.length).trim().split(path.delimiter).map((p, i) => {
    if (!p.startsWith(ANDROID) || !fs.existsSync(p)) return p;
    const to = path.join(copy, String(i));
    fs.cpSync(p, to, { recursive: true });
    return to;
  }).join(path.delimiter);
  return cp;
}
// The job's end as the page waits for it; a phone that never answers fails the test in a minute, with what it said.
async function done(app, asked, errs) {
  let d = asked.json.done;
  for (const end = Date.now() + 60000; !d; ) {
    if (Date.now() > end) throw new Error('the phone did not answer the job: ' + errs.join(''));
    d = (await call(app, 'POST', '/api/paired/wait', { job: asked.json.job, state: asked.json.state })).json.done;
  }
  return d;
}

test('a phone built from the core pairs with the API, takes jobs through its own agent and answers them, and hears that it was unpaired', { skip, timeout: 1500000 }, async t => {
  const java = spawnSync('java', ['-version']).status === 0 ? 'java' : path.join(process.env.JAVA_HOME || '', 'bin', 'java');
  const classes = classpath();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sleutel-android-proto-'));
  const app = await startApi({ dir });
  t.after(async () => { await app.stop(); fs.rmSync(dir, { recursive: true, force: true }); });
  const code = (await call(app, 'POST', '/api/paired/code', {})).json.code;
  const child = spawn(java, ['-cp', classes, 'io.github.ivenge.sleutel.core.ProtoCheckKt', 'run', app.url, code], { stdio: ['ignore', 'pipe', 'pipe'] });
  const lines = [], errs = [];
  child.stdout.on('data', d => lines.push(...String(d).split('\n').filter(Boolean)));
  child.stderr.on('data', d => errs.push(String(d)));
  const gone = new Promise(r => child.on('exit', r));
  t.after(() => child.kill());

  const said = () => [...lines, ...errs].join(' | ');
  const first = JSON.parse(await until(() => lines.find(l => l.startsWith('{')), 'the pairing', said));
  const pending = await call(app, 'POST', '/api/paired/pending', { code });
  assert.equal(pending.json.device.check, first.check, 'the page shows the check code the phone shows');
  assert.equal(pending.json.device.kind, 'phone');
  assert.equal(pending.json.device.os, 'android');
  assert.equal((await call(app, 'POST', '/api/paired/confirm', { id: first.id })).status, 200);
  // A wait that reached the API while the pairing was pending, and whose body the API read only after the confirm, is
  // held on the old pairing until it ends (the API's 50 s); the phone then asks again and hears it. On a loaded machine
  // that takes more than 50 s, so the margin is two minutes.
  await until(() => lines.includes('paired'), 'the phone to hear it is paired', said, 120000);
  const listed = await until(async () => { const d = (await call(app, 'GET', '/api/paired')).json.devices[0]; return d && d.online && d; }, 'the phone online', said);
  assert.equal(listed.kind, 'phone');

  const asked = await call(app, 'POST', '/api/paired/act', { device: first.id, chat: { id: 'chat-1', title: 'Plan the trip' }, from: 'model', to: 'Anthropic', tainted: [], job: { do: 'run', command: 'echo <b>café</b> & more' } });
  const d1 = await done(app, asked, errs);
  assert.equal(d1.status, 'done', JSON.stringify(d1));
  assert.equal(d1.decision, 'once', 'the phone asked, and the person allowed it once');
  assert.equal(d1.output.text, 'android: echo <b>café</b> & more', 'the result, whose JSON the core wrote itself, was signed over those bytes');
  assert.equal(d1.output.exit, 0);

  const again = await call(app, 'POST', '/api/paired/act', { device: first.id, chat: { id: 'chat-1', title: 'Plan the trip' }, from: 'model', to: 'Anthropic', tainted: [], job: { do: 'run', command: 'ls' } });
  const d2 = await done(app, again, errs);
  assert.equal(d2.output.text, 'android: ls', 'the next poll after a result takes the next job');

  assert.equal((await call(app, 'POST', '/api/paired/unpair', { id: first.id })).status, 200);
  // The unpairing is heard at the next poll, at the latest when the held one ends.
  const code2 = await Promise.race([gone, sleep(90000).then(() => 'still running')]);
  assert.equal(code2, 0, said());
  assert.ok(lines.includes('revoked'), lines.join('\n'));
});
