'use strict';
// The Sleutel client for Linux sees the screen and uses the mouse and keyboard, end to end (DESIGN device-control, P6):
// the real client, built with the test hook (-tags sleutel_testhooks), run as an unprivileged user (uid 65534, through
// setpriv, with a home folder of its own) on an X server of xvfb-run of 1920×1080, paired with a real API
// (api/server.js, DEV_EMAIL, a data folder of this test) through /api/paired/*. The test draws its own windows on that
// X server (tools/xtest window), presses keys as another program and as the person (tools/xtest keys, personkey), and
// tells the lock of the session through a pretend logind on a system bus of its own (tools/fakelogind): never the
// computer's system bus. The test hook answers the client's questions and sets its terms, and the page's side is the
// API's routes, as the page calls them. Every answer is held against PROTOCOL.md and, where the page's fake device can
// give one, against the fake device's answer to the same job (test/client/fake-screen.js until P5 is merged).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs'), os = require('os'), path = require('path'), zlib = require('zlib');
const { spawn, spawnSync, execFileSync } = require('child_process');
const { startApi, call } = require('../helpers/api-proc');

const ROOT = path.join(__dirname, '..', '..');
const DESKTOP = path.join(ROOT, 'clients', 'desktop');
const GO = fs.existsSync('/usr/local/go/bin/go') ? '/usr/local/go/bin/go' : 'go';
const UID = 65534;
const goEnv = { ...process.env, GOTOOLCHAIN: 'local', GOFLAGS: '-mod=mod', CGO_ENABLED: '0' };
const sleep = ms => new Promise(r => setTimeout(r, ms));
async function until(fn, what, ms = 20000) {
  for (const end = Date.now() + ms; ;) { const v = await fn(); if (v) return v; if (Date.now() > end) throw new Error('waited in vain for ' + what); await sleep(50); }
}
const can = (() => {
  if (process.getuid() !== 0) return 'these tests start the client as another user, which needs root';
  for (const tool of ['setpriv', 'xvfb-run']) if (spawnSync('sh', ['-c', 'command -v ' + tool]).status !== 0) return 'no ' + tool + ' here';
  return null;
})();

const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'sleutel-linux-screen-'));
fs.chmodSync(scratch, 0o755);
const own = (p, mode = 0o700) => { fs.mkdirSync(p, { recursive: true }); fs.chownSync(p, UID, UID); fs.chmodSync(p, mode); return p; };

// An X server of xvfb-run of 1920×1080 for the test; its cookie is copied where the test's user can read it.
function xvfb(home) {
  const x = spawn('xvfb-run', ['-a', '-s', '-screen 0 1920x1080x24 -nolisten tcp', 'sh', '-c', 'echo "$DISPLAY $XAUTHORITY"; exec sleep 3600'], { detached: true, stdio: ['ignore', 'pipe', 'ignore'] });
  return new Promise((resolve, reject) => {
    let buf = '';
    x.stdout.on('data', d => {
      buf += d;
      if (!buf.includes('\n')) return;
      const [display, auth] = buf.trim().split(/\s+/);
      const copy = path.join(home, '.Xauthority');
      fs.copyFileSync(auth, copy); fs.chownSync(copy, UID, UID); fs.chmodSync(copy, 0o600);
      resolve({ display, xauth: copy, stop: () => { try { process.kill(-x.pid, 'SIGKILL'); } catch {} } });
    });
    x.on('exit', c => reject(new Error('xvfb-run ended: ' + c)));
  });
}

// A PNG as the client sends it (8 bits a colour, RGB or RGBA), read into its pixels.
function readPNG(buf) {
  assert.equal(buf.subarray(0, 8).toString('hex'), '89504e470d0a1a0a', 'a PNG');
  let pos = 8, w = 0, h = 0, type = 0;
  const idat = [];
  while (pos < buf.length) {
    const len = buf.readUInt32BE(pos), kind = buf.toString('ascii', pos + 4, pos + 8), data = buf.subarray(pos + 8, pos + 8 + len);
    if (kind === 'IHDR') { w = data.readUInt32BE(0); h = data.readUInt32BE(4); assert.equal(data[8], 8); type = data[9]; }
    if (kind === 'IDAT') idat.push(data);
    if (kind === 'IEND') break;
    pos += 12 + len;
  }
  const bpp = type === 6 ? 4 : 3, stride = w * bpp, raw = zlib.inflateSync(Buffer.concat(idat)), px = Buffer.alloc(h * stride);
  for (let y = 0; y < h; y++) {
    const filter = raw[y * (stride + 1)], line = raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1));
    for (let x = 0; x < stride; x++) {
      const a = x >= bpp ? px[y * stride + x - bpp] : 0, b = y > 0 ? px[(y - 1) * stride + x] : 0, c = x >= bpp && y > 0 ? px[(y - 1) * stride + x - bpp] : 0;
      let v = line[x];
      if (filter === 1) v += a;
      else if (filter === 2) v += b;
      else if (filter === 3) v += (a + b) >> 1;
      else if (filter === 4) { const p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c); v += pa <= pb && pa <= pc ? a : pb <= pc ? b : c; }
      px[y * stride + x] = v & 255;
    }
  }
  return { w, h, at: (x, y) => [...px.subarray(y * stride + x * bpp, y * stride + x * bpp + 3)] };
}

// The rule of the answers in PROTOCOL.md (A result, A batch), read from the file itself.
const PROTOCOL = fs.readFileSync(path.join(ROOT, 'clients', 'protocol', 'PROTOCOL.md'), 'utf8');
const words = text => [...text.matchAll(/`([a-z-]+)`/g)].map(m => m[1]);
const RULE = (() => {
  const result = PROTOCOL.slice(PROTOCOL.indexOf('**A result**'));
  const part = (from, to) => result.slice(result.indexOf(from) + from.length, result.indexOf(to));
  return { statuses: words(part('`status` is', '; `decision`')), decisions: words(part('`decision` is', ' or null')), reasons: words(part('one of', '; `words`')) };
})();
// The fake device's answer to a job: the helper's own once P5 is merged, else the copy of its rule.
const fakeScreen = (() => { const f = require('../helpers/fake-device'); return typeof f.screenResult === 'function' ? f.screenResult : require('./fake-screen').screenResult; })();

// An answer as PROTOCOL.md allows it: its status, decision and reason from the lists, its picture of the two types with
// its size, its steps with only the keys a step has.
function protocolOK(r) {
  assert.ok(RULE.statuses.includes(r.status), 'status ' + r.status + ' of ' + RULE.statuses);
  assert.ok(r.decision === null || RULE.decisions.includes(r.decision), 'decision ' + r.decision);
  if (r.reason !== undefined) assert.ok(RULE.reasons.includes(r.reason), 'reason ' + r.reason + ' of ' + RULE.reasons);
  if (r.words !== undefined) assert.ok(typeof r.words === 'string' && r.words.length <= 300, 'words');
  const picture = i => {
    assert.ok(['image/png', 'image/jpeg'].includes(i.type) && typeof i.data === 'string' && Number.isInteger(i.w) && Number.isInteger(i.h), 'a picture');
    assert.ok(i.data.length <= 4e6, 'within 4 MB of base64');
  };
  if (r.image) picture(r.image);
  assert.ok(PROTOCOL.includes('`{ status, reason?, text?, words?, image? }`'), 'PROTOCOL.md names the keys of a step');
  for (const s of r.steps || []) {
    assert.deepEqual(Object.keys(s).filter(k => !['status', 'reason', 'text', 'words', 'image'].includes(k)), [], 'the keys of a step');
    assert.ok(RULE.statuses.includes(s.status) && (s.reason === undefined || RULE.reasons.includes(s.reason)), 'a step ' + JSON.stringify(s));
    if (s.image) picture(s.image);
  }
}
// What the page reads of an answer: status, decision, reason, the size of each picture, and each step's status, reason,
// text and picture.
const pictureOf = i => i && { w: i.w, h: i.h };
const readOf = r => ({ status: r.status, decision: r.decision, reason: r.reason, image: pictureOf(r.image),
  steps: r.steps && r.steps.map(s => ({ status: s.status, reason: s.reason, text: s.text, image: pictureOf(s.image) })) });
// alike holds the real answer to a job against PROTOCOL.md and against the fake device's answer to the same job, given
// what the device's terms said of each step (decide) and the person's answer; the fake's pictures are of the real ones'
// size.
function alike(real, job, how = {}) {
  protocolOK(real);
  const shot = real.image || (real.steps || []).map(s => s.image).find(Boolean);
  const fake = fakeScreen({ act: job }, { ...how, size: shot ? [shot.w, shot.h] : undefined });
  protocolOK(fake);
  assert.deepEqual(JSON.parse(JSON.stringify(readOf(real))), JSON.parse(JSON.stringify(readOf(fake))), 'the page reads the real answer as the fake device\'s');
}
const asks = () => ({ result: 'ask' });
const refuses = reason => () => ({ result: 'refuse', reason });

const W = {};   // the world of this file: the API, the X server, the person and the client
const children = []; // every program this file started, ended at the end whatever happened
let answers = 0;

// The client's world: its own system bus with the pretend logind, and no session bus (no screen saver tells the lock).
function env() {
  return { HOME: W.home, XDG_RUNTIME_DIR: W.runtime, PATH: '/usr/bin:/bin', LANG: 'C.UTF-8', DISPLAY: W.x.display, XAUTHORITY: W.x.xauth,
    SLEUTEL_CLIENT_TESTHOOK: W.hook, SLEUTEL_CLIENT_NO_UPDATE_CHECK: '1',
    DBUS_SYSTEM_BUS_ADDRESS: W.bus, DBUS_SESSION_BUS_ADDRESS: 'unix:path=' + path.join(scratch, 'no-session-bus') };
}
// The pretend logind on a bus of the test's own (tools/fakelogind): its address, and a word to it (lock, unlock, gone,
// back), answered once it is done.
function logind() {
  const child = spawn(W.fakelogind, [], { stdio: ['pipe', 'pipe', 'inherit'] });
  children.push(child);
  let buf = '', waiting = [];
  const lines = [];
  child.stdout.on('data', d => { buf += d; const ls = buf.split('\n'); buf = ls.pop(); lines.push(...ls); while (lines.length && waiting.length) waiting.shift()(lines.shift()); });
  const next = () => new Promise(resolve => lines.length ? resolve(lines.shift()) : waiting.push(resolve));
  return next().then(addr => ({ addr, say: async word => { child.stdin.write(word + '\n'); assert.equal(await next(), 'ok'); } }));
}
const xtest = (...args) => execFileSync(W.xtest, args.map(String), { env: { DISPLAY: W.x.display, XAUTHORITY: W.x.xauth } });
const asPerson = (bin, args) => ['--reuid=' + UID, '--regid=' + UID, '--clear-groups', bin, ...args];
function client(args = []) {
  const child = spawn('setpriv', asPerson(W.bin, args), { env: env(), stdio: ['ignore', 'pipe', 'pipe'] });
  children.push(child);
  const c = { child, lines: [] };
  for (const s of [child.stdout, child.stderr]) s.on('data', d => c.lines.push(...String(d).split('\n').filter(Boolean)));
  return c;
}
function cli(...args) {
  const r = spawnSync('setpriv', asPerson(W.bin, args), { env: env(), encoding: 'utf8', timeout: 60000 });
  return { code: r.status, out: (r.stdout + r.stderr).trim() };
}
function answer(...as) { for (const a of as) fs.writeFileSync(path.join(W.hook, 'answer-' + String(++answers).padStart(4, '0')), a + '\n'); }
function asked() { try { return fs.readFileSync(path.join(W.hook, 'asked.jsonl'), 'utf8').trim().split('\n').filter(Boolean).map(l => JSON.parse(l)); } catch { return []; } }

// A test window of one colour, drawn on the X server by the test as any program draws one. With listen it takes the
// keyboard and keeps what it gets, as an app reads it: child.got, lines "click <x> <y> <button>" and "key <keysym>".
async function windowOf(x, y, w, h, rgb, instance, cls, listen) {
  const child = spawn(W.xtest, ['window', x, y, w, h, rgb, instance, cls, ...(listen ? ['listen'] : [])].map(String), { env: { DISPLAY: W.x.display, XAUTHORITY: W.x.xauth }, stdio: ['ignore', 'pipe', 'ignore'] });
  children.push(child);
  child.got = [];
  let buf = '';
  child.stdout.on('data', d => { buf += d; const lines = buf.split('\n'); buf = lines.pop(); child.got.push(...lines.filter(l => l && l !== 'shown')); });
  await new Promise((resolve, reject) => { child.stdout.on('data', d => String(d).includes('shown') && resolve()); child.on('exit', c => reject(new Error('xtest window ended: ' + c))); });
  return child;
}

const off = { scope: 'off' };
function termsOf(kinds, settings = {}) {
  return { terms: { commands: off, input: off, files: off, screen: off, paused: false, ...kinds },
    settings: { questionSeconds: 60, chatMinutes: 15, hideSecrets: true, startAtSignIn: true, stayConnected: true, logDays: 30, ...settings } };
}
async function setTerms(f) {
  const done = path.join(W.hook, 'terms-set');
  fs.rmSync(done, { force: true });
  fs.writeFileSync(path.join(W.hook, 'set-terms.json'), JSON.stringify(f));
  await until(() => fs.existsSync(done), 'the terms to be set');
}

// A screenshot as the page asks for one (web/app/paired/actions.js jobOf: a screenshot alone is the protocol's own job);
// any other job of the screen as well.
async function screenshot(job = { do: 'screenshot' }, chat = { id: 'chat-1', title: 'Plan the trip' }) {
  const r = await call(W.app, 'POST', '/api/paired/act', { device: W.dev, chat, from: 'model', to: 'Anthropic', tainted: [], job });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  let { done, state, job: id } = r.json;
  while (!done) { const w = await call(W.app, 'POST', '/api/paired/wait', { job: id, state }); done = w.json.done; state = w.json.state || state; }
  return done;
}

async function pair() {
  const code = (await call(W.app, 'POST', '/api/paired/code', {})).json;
  answer('yes'); // the client's own question before it pairs
  const c = client(['pair', code.link, '--name', 'Laptop']);
  await until(() => c.lines.find(l => l.startsWith('Waiting for you to confirm in Sleutel. Check code: ')), 'the check code');
  const pending = (await call(W.app, 'POST', '/api/paired/pending', { code: code.code })).json.device;
  assert.equal((await call(W.app, 'POST', '/api/paired/confirm', { id: pending.id })).status, 200);
  W.dev = pending.id;
  await until(async () => ((await call(W.app, 'GET', '/api/paired')).json.devices || []).some(d => d.id === W.dev && d.online), 'the device online');
  return c;
}

test.before(async () => {
  if (can) return;
  W.bin = path.join(scratch, 'sleutel-client-testhook');
  execFileSync(GO, ['build', '-trimpath', '-o', W.bin, '-tags', 'sleutel_testhooks', './cmd/sleutel-client'], { cwd: DESKTOP, env: goEnv, stdio: 'pipe' });
  fs.chmodSync(W.bin, 0o755);
  W.xtest = path.join(scratch, 'xtest');
  execFileSync(GO, ['build', '-o', W.xtest, './tools/xtest'], { cwd: DESKTOP, env: goEnv, stdio: 'pipe' });
  W.fakelogind = path.join(scratch, 'fakelogind');
  execFileSync(GO, ['build', '-o', W.fakelogind, './tools/fakelogind'], { cwd: DESKTOP, env: goEnv, stdio: 'pipe' });
  W.logind = await logind();
  W.bus = W.logind.addr;
  W.home = own(path.join(scratch, 'home'));
  W.runtime = own(path.join(scratch, 'run'));
  W.hook = own(path.join(scratch, 'hook'), 0o755);
  own(path.join(W.home, 'Sleutel'));
  W.x = await xvfb(W.home);
  // The screen of the person: a backdrop, an app, and 1Password, which the terms will blank.
  await windowOf(0, 0, 1920, 1080, '406080', 'backdrop', 'Backdrop');
  await windowOf(200, 100, 400, 300, 'd03020', 'testapp', 'TestApp');
  await windowOf(1000, 500, 300, 200, 'f0c020', '1password', '1Password');
  W.data = fs.mkdtempSync(path.join(os.tmpdir(), 'sleutel-linux-screen-api-'));
  W.app = await startApi({ dir: W.data });
  answer('yes'); // the first-run screen: Go on
  W.client = await pair();
  await until(() => W.client.lines.some(l => l.startsWith('Paired with ')), 'the client to say it is paired');
});

test.after(async () => {
  for (const c of children) c.kill('SIGKILL');
  if (W.app) await W.app.stop();
  if (W.x) W.x.stop();
  fs.rmSync(scratch, { recursive: true, force: true });
  if (W.data) fs.rmSync(W.data, { recursive: true, force: true });
});

const t = (name, fn) => test(name, { skip: can || false, timeout: 180000 }, fn);

t('the device says it can see its screen, and how large it is', async () => {
  const d = await until(async () => ((await call(W.app, 'GET', '/api/paired')).json.devices || []).find(x => x.id === W.dev && x.report && x.report.screen), 'the report');
  assert.deepEqual(d.report.can, ['commands', 'input', 'screen']);
  assert.deepEqual(d.report.screen, [1920, 1080]);
  assert.equal(d.report.locked, false);
});

t('with See the screen off, a screenshot is refused and nothing is asked', async () => {
  await setTerms(termsOf({}));
  const before = asked().length;
  const done = await screenshot();
  assert.equal(done.status, 'refused', JSON.stringify(done));
  assert.equal(done.reason, 'off');
  assert.equal(done.image, undefined);
  assert.equal(asked().length, before, 'no question');
  alike(done, { do: 'screenshot' }, { decide: refuses('off') });
});

t('a screenshot asked on the device and allowed once: the screen as it is, 1Password black, fitted to 1456 px', async () => {
  await setTerms(termsOf({ screen: { scope: 'ask' } }, { blanked: ['1Password'] }));
  answer('once');
  const done = await screenshot();
  assert.equal(done.status, 'done', JSON.stringify({ ...done, image: done.image && { ...done.image, data: '…' } }));
  assert.equal(done.decision, 'once');
  const { type, w, h, data } = done.image;
  assert.deepEqual([type, w, h], ['image/png', 1456, 819]);
  assert.ok(data.length <= 4e6, 'within the 4 MB of base64 the protocol allows');
  const png = readPNG(Buffer.from(data, 'base64'));
  assert.deepEqual([png.w, png.h], [1456, 819], 'the picture is the size the answer says');
  const at = (x, y) => png.at(Math.floor(x * 1456 / 1920), Math.floor(y * 819 / 1080)); // a point of the screen in the picture
  const near = (got, want) => got.every((v, i) => Math.abs(v - want[i]) <= 4);
  assert.ok(near(at(400, 250), [0xd0, 0x30, 0x20]), 'the app where it is: ' + at(400, 250));
  assert.ok(near(at(1150, 600), [0, 0, 0]), '1Password is black: ' + at(1150, 600));
  assert.ok(near(at(1600, 900), [0x40, 0x60, 0x80]), 'the backdrop: ' + at(1600, 900));
  for (const [x, y] of [[1, 540], [1918, 540], [960, 1], [960, 1078], [1900, 12]]) assert.ok(near(at(x, y), [0x40, 0x60, 0x80]), 'no frame in the picture at ' + x + ', ' + y + ': ' + at(x, y));
  const q = asked().at(-1);
  assert.equal(q.kind, 'question');
  assert.equal(q.title, 'Sleutel asks to see your screen');
  assert.deepEqual(q.lines, ['For the chat “Plan the trip”. A screenshot of the whole screen goes to Anthropic.', 'Blanked apps stay black: 1Password.']);
  assert.equal(q.box, '');
  assert.deepEqual(q.buttons, ['Allow once', 'Allow this chat for 15 minutes', "Don't allow"]);
  assert.equal(q.footer, "If you don't answer within 60 seconds, the answer is No.");
  assert.match(cli('log').out, /Plan the trip   See the screen   Screenshot 1456×819, \d+ KB   Asked: allowed once/);
  alike(done, { do: 'screenshot' }, { decide: asks, answer: 'once' });
});

t('a screenshot not allowed on the device is not taken', async () => {
  answer('no');
  const done = await screenshot();
  assert.equal(done.status, 'denied', JSON.stringify(done));
  assert.equal(done.image, undefined);
  assert.match(cli('log').out, /See the screen   Asked: not allowed/);
  alike(done, { do: 'screenshot' }, { decide: asks, answer: 'no' });
});

t('allowed for the chat: the next screenshot of that chat comes without a question, in the file and size the job asks', async () => {
  answer('chat');
  const first = await screenshot();
  assert.equal(first.decision, 'chat');
  const before = asked().length;
  const done = await screenshot({ do: 'screenshot', fit: { edge: 800, tokens: 1568 }, format: 'jpeg' });
  assert.equal(done.status, 'done');
  assert.equal(done.decision, 'chat');
  assert.deepEqual([done.image.type, done.image.w, done.image.h], ['image/jpeg', 800, 450]);
  assert.equal(Buffer.from(done.image.data, 'base64').subarray(0, 3).toString('hex'), 'ffd8ff', 'a JPEG');
  assert.equal(asked().length, before, 'no second question');
  alike(first, { do: 'screenshot' }, { decide: asks, answer: 'chat' });
  alike(done, { do: 'screenshot' }, { decide: () => ({ result: 'allow', via: 'chat' }) });
});

// A point of the screen as a pixel of the screenshot the model saw (1456×819 of 1920×1080).
const px = (x, y) => [Math.round(x * 1456 / 1920), Math.round(y * 819 / 1080)];

// A chat of its own: the screen of chat-1 is allowed for that chat by now, which would leave the screenshot out of the
// question.
const other = { id: 'chat-2', title: 'Plan the trip' };

t('a batch with one question: a click and typing land in the app, a screenshot comes back, and 1Password is refused', async () => {
  const editor = await windowOf(600, 650, 400, 200, '20a040', 'editor', 'Editor', true);
  await setTerms(termsOf({ input: { scope: 'ask' }, screen: { scope: 'ask' } }, { blanked: ['1Password'] }));
  const before = asked().length;
  answer('once');
  const job = { do: 'batch', space: [1456, 819], steps: [{ do: 'left_click', coordinate: px(800, 750) }, { do: 'type', text: 'hi' }, { do: 'key', text: 'Return' }, { do: 'screenshot' }] };
  const done = await screenshot(job, other);
  alike(done, job, { decide: asks, answer: 'once' });
  assert.equal(done.status, 'done', JSON.stringify({ ...done, steps: (done.steps || []).map(s => ({ ...s, image: s.image && '…' })) }));
  assert.equal(done.decision, 'once');
  assert.deepEqual(done.steps.map(s => s.status), ['done', 'done', 'done', 'done']);
  const shot = done.steps[3].image;
  assert.deepEqual([shot.type, shot.w, shot.h], ['image/png', 1456, 819]);
  const png = readPNG(Buffer.from(shot.data, 'base64'));
  const at = (x, y) => png.at(Math.floor(x * 1456 / 1920), Math.floor(y * 819 / 1080));
  assert.ok(at(1150, 600).every(v => v <= 4), '1Password is black in the screenshot of the batch: ' + at(1150, 600));
  await until(() => editor.got.length >= 4, 'the editor to get the click and the keys', 5000);
  const [click, ...keys] = editor.got;
  const [, cx, cy, button] = click.split(' ').map(Number);
  assert.ok(Math.abs(cx - 800) <= 2 && Math.abs(cy - 750) <= 2 && button === 1, 'the click at the mapped point: ' + click);
  assert.deepEqual(keys, ['key 68', 'key 69', 'key ff0d'], 'h, i and Return reached the editor');
  const q = asked().slice(before);
  assert.equal(q.length, 1, 'one question for the batch');
  assert.equal(q[0].title, 'Sleutel asks to use the mouse and keyboard');
  // The batch takes a screenshot too: the question names the apps that stay black in it.
  assert.deepEqual(q[0].lines, ['For the chat “Plan the trip”:', 'Blanked apps stay black: 1Password.']);
  assert.equal(q[0].box, `1. Click at ${px(800, 750).join(', ')}, in Editor\n2. Type 2 characters into Editor: hi\n3. Press Return in Editor\n4. Take a screenshot`);
  assert.deepEqual(q[0].buttons, ['Allow these 4', 'Allow this chat for 15 minutes', "Don't allow"]);
  assert.match(cli('log').out, /Plan the trip   Mouse and keyboard   Click at \d+, \d+ in Editor; type 2 characters into Editor; press Return in Editor; take a screenshot · typed: hi   Asked: allowed once   Done: 4 of 4 actions/);

  // A click on 1Password, which the terms blank: refused before anything is asked or done.
  const n = asked().length, got = editor.got.length;
  const onVault = { do: 'batch', space: [1456, 819], steps: [{ do: 'left_click', coordinate: px(1150, 600) }] };
  const no = await screenshot(onVault, other);
  assert.equal(no.status, 'refused', JSON.stringify(no));
  assert.equal(no.reason, 'blanked');
  assert.deepEqual(no.steps, [{ status: 'refused', reason: 'blanked', text: '1Password' }]);
  assert.equal(asked().length, n, 'nothing asked');
  assert.equal(editor.got.length, got);
  alike(no, onVault, { decide: refuses('blanked'), texts: { 0: '1Password' } });
  W.editor = editor;
});

const clickEditor = { do: 'left_click', coordinate: px(800, 750) };

t('a locked session: the screenshot and the batch are refused, nothing is asked, and the report says so', async () => {
  await setTerms(termsOf({ input: { scope: 'ask' }, screen: { scope: 'ask' } }, { blanked: ['1Password'] }));
  await W.logind.say('lock');
  const before = asked().length, got = W.editor.got.length;
  const shot = await screenshot({ do: 'screenshot' }, other);
  assert.equal(shot.status, 'refused', JSON.stringify(shot));
  assert.equal(shot.reason, 'locked');
  alike(shot, { do: 'screenshot' }, { decide: refuses('locked') });
  const job = { do: 'batch', space: [1456, 819], steps: [clickEditor, { do: 'type', text: 'hi' }] };
  const done = await screenshot(job, other);
  assert.equal(done.status, 'refused', JSON.stringify(done));
  assert.deepEqual(done.steps, [{ status: 'refused', reason: 'locked' }]);
  alike(done, job, { decide: refuses('locked') });
  assert.equal(asked().length, before, 'nothing asked');
  assert.equal(W.editor.got.length, got, 'nothing done');
  await until(async () => ((await call(W.app, 'GET', '/api/paired')).json.devices || []).find(x => x.id === W.dev && x.report && x.report.locked === true), 'the report to say locked');
  assert.match(cli('log').out, /See the screen   Not allowed: the screen is locked/);
  await W.logind.say('unlock');
});

t('with nothing to tell the lock, the mouse and keyboard are refused and say why; a screenshot is still asked', async () => {
  await W.logind.say('gone');
  const before = asked().length;
  const job = { do: 'batch', space: [1456, 819], steps: [clickEditor] };
  const done = await screenshot(job, other);
  assert.equal(done.status, 'refused', JSON.stringify(done));
  assert.equal(done.reason, 'locked');
  assert.equal(done.words, 'the client cannot tell whether the screen is locked, so it does not use the mouse and keyboard');
  alike(done, job, { decide: refuses('locked') });
  assert.equal(asked().length, before, 'nothing asked');
  answer('once');
  const shot = await screenshot({ do: 'screenshot' }, other);
  assert.equal(shot.status, 'done', JSON.stringify({ ...shot, image: '…' }));
  assert.equal(asked().length, before + 1, 'the screenshot was asked');
  alike(shot, { do: 'screenshot' }, { decide: asks, answer: 'once' });
  await W.logind.say('back');
});

t('XTEST input of another program during a batch is no take-over; the X server\'s own keyboard is, and stops it', async () => {
  const waitFor = s => ({ do: 'wait', duration: s });
  const clicked = async n => until(() => W.editor.got.filter(l => l.startsWith('click')).length > n, 'the click', 10000);
  answer('once');
  let clicks = W.editor.got.filter(l => l.startsWith('click')).length;
  const calm = screenshot({ do: 'batch', space: [1456, 819], steps: [clickEditor, waitFor(2)] }, other);
  await clicked(clicks);
  xtest('keys', '61'); // another program types an a, through XTEST
  const done = await calm;
  assert.equal(done.status, 'done', JSON.stringify(done));
  answer('once');
  const start = Date.now(), job = { do: 'batch', space: [1456, 819], steps: [clickEditor, waitFor(8)] };
  clicks = W.editor.got.filter(l => l.startsWith('click')).length;
  const pending = screenshot(job, other);
  await clicked(clicks);
  await sleep(500);
  xtest('personkey', '38'); // the person presses a key of the keyboard
  const stopped = await pending;
  assert.equal(stopped.status, 'stopped', JSON.stringify(stopped));
  assert.equal(stopped.reason, 'takeover');
  assert.deepEqual(stopped.steps, [{ status: 'done' }, { status: 'stopped', reason: 'takeover' }]);
  assert.equal(stopped.decision, null);
  assert.ok(Date.now() - start < 6000, 'stopped at once, not at the end of the wait');
  protocolOK(stopped);
  assert.match(cli('log').out, /Stopped at action 2 of 2: you took over the mouse or keyboard/);
});

// sleutel-client pause in a terminal while a batch acts: the batch stops at once, and Sleutel hears that the device is
// paused (the page says so to the model), not a plain stop; the log here says what happened here.
t('pausing on the command line stops a batch at once, and Sleutel hears that the device is paused', async () => {
  await sleep(10500); // past the 10 seconds after the take-over above, in which Sleutel acts not
  answer('once');
  const job = { do: 'batch', space: [1456, 819], steps: [clickEditor, { do: 'wait', duration: 8 }] };
  const clicks = W.editor.got.filter(l => l.startsWith('click')).length, start = Date.now();
  const pending = screenshot(job, other);
  await until(() => W.editor.got.filter(l => l.startsWith('click')).length > clicks, 'the click', 10000);
  await sleep(300);
  const p = cli('pause');
  assert.equal(p.code, 0, p.out);
  const stopped = await pending;
  assert.equal(stopped.status, 'stopped', JSON.stringify(stopped));
  assert.equal(stopped.reason, 'paused');
  assert.deepEqual(stopped.steps, [{ status: 'done' }, { status: 'stopped', reason: 'paused' }]);
  assert.equal(stopped.decision, null);
  assert.ok(Date.now() - start < 6000, 'stopped at once, not at the end of the wait');
  protocolOK(stopped);
  assert.match(cli('log').out, /Stopped at action 2 of 2: Sleutel was paused on this computer/);
  // The person resumes in the client's own window: the test sets the terms again, as that window does.
  await setTerms(termsOf({ input: { scope: 'ask' }, screen: { scope: 'ask' } }, { blanked: ['1Password'] }));
});

t('the stop key, which the frame names, stops a batch as a take-over and pauses the client', async () => {
  await sleep(10500); // past the 10 seconds after the take-over above, in which Sleutel acts not
  answer('once');
  const job = { do: 'batch', space: [1456, 819], steps: [clickEditor, { do: 'wait', duration: 8 }] };
  const clicks = W.editor.got.filter(l => l.startsWith('click')).length;
  const pending = screenshot(job, other);
  await until(() => W.editor.got.filter(l => l.startsWith('click')).length > clicks, 'the click', 10000);
  await sleep(300);
  xtest('keys', 'ffe3', 'ffe9', 'ffe1', 'ff1b'); // Ctrl+Alt+Shift+Esc
  const stopped = await pending;
  assert.equal(stopped.reason, 'takeover', JSON.stringify(stopped));
  assert.deepEqual(stopped.steps, [{ status: 'done' }, { status: 'stopped', reason: 'takeover' }]);
  protocolOK(stopped);
  assert.match(cli('log').out, /\(stop key\)\s+Stopped and paused/);
  // Paused: the next job is refused so, until the person resumes in the client's own window.
  const next = await screenshot({ do: 'screenshot' }, other);
  assert.equal(next.status, 'refused', JSON.stringify(next));
  assert.equal(next.reason, 'paused');
  alike(next, { do: 'screenshot' }, { decide: refuses('paused') });
});

// Last, as it ends the X server of the file's session: the person signs out, and the display manager starts a new X
// server for the next session, whose autostart starts the client again.
t('when the X server of the session goes away, the client ends with it, and the next session\'s client sees the new screen', async () => {
  W.x.stop();
  await until(() => W.client.child.exitCode !== null || W.client.child.signalCode !== null, 'the client to end with its X server', 15000);
  assert.equal(W.client.child.exitCode, 0, 'it ends as Quit does');
  W.x = await xvfb(W.home);
  await windowOf(0, 0, 1920, 1080, '406080', 'backdrop', 'Backdrop');
  W.client = client([]);
  await until(async () => ((await call(W.app, 'GET', '/api/paired')).json.devices || []).some(d => d.id === W.dev && d.online), 'the device online again');
  assert.ok(!W.client.lines.some(l => l.includes('already running')), W.client.lines.join('\n'));
  // The stop key above left it paused: the test sets the terms again, as the person resumes.
  await setTerms(termsOf({ screen: { scope: 'ask' } }));
  answer('once');
  const shot = await screenshot();
  assert.equal(shot.status, 'done', JSON.stringify({ ...shot, image: shot.image && '…' }));
  assert.equal(readPNG(Buffer.from(shot.image.data, 'base64')).at(700, 400).join(','), '64,96,128', 'the new session\'s screen');
  protocolOK(shot);
});
