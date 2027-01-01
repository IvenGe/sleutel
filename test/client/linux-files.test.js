'use strict';
// Files on the Sleutel client for Linux, end to end (DESIGN device-control, P11; PROTOCOL.md, Files): the real client,
// built with the test hook (-tags sleutel_testhooks), run as an unprivileged user (uid 65534, through setpriv, with a
// home folder of its own) on an X server of xvfb-run, paired with a real API (api/server.js, DEV_EMAIL, a data folder of
// this test) through /api/paired/*. The test hook answers the client's questions from files of the test and sets its
// terms, with a folder of Files in the test user's home. Every file it reads or writes is in that scratch home.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs'), os = require('os'), path = require('path');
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

const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'sleutel-linux-files-'));
fs.chmodSync(scratch, 0o755);
const own = (p, mode = 0o700) => { fs.mkdirSync(p, { recursive: true }); fs.chownSync(p, UID, UID); fs.chmodSync(p, mode); return p; };
const ownFile = (p, text, mode = 0o644) => { fs.writeFileSync(p, text); fs.chownSync(p, UID, UID); fs.chmodSync(p, mode); return p; };

function build(out, tags) {
  const args = ['build', '-trimpath', '-o', out];
  if (tags) args.push('-tags', tags);
  execFileSync(GO, [...args, './cmd/sleutel-client'], { cwd: DESKTOP, env: goEnv, stdio: 'pipe' });
  fs.chmodSync(out, 0o755);
  return out;
}

// An X server of xvfb-run for the test; its cookie is copied where the test's user can read it.
function xvfb(home) {
  const x = spawn('xvfb-run', ['-a', '-s', '-screen 0 1280x800x24 -nolisten tcp', 'sh', '-c', 'echo "$DISPLAY $XAUTHORITY"; exec sleep 3600'], { detached: true, stdio: ['ignore', 'pipe', 'ignore'] });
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

const W = {};   // the world of this file: the API, the X server, the person and the client
const children = [];
let answers = 0;

function env() {
  return { HOME: W.home, XDG_RUNTIME_DIR: W.runtime, PATH: '/usr/bin:/bin', LANG: 'C.UTF-8', DISPLAY: W.x.display, XAUTHORITY: W.x.xauth,
    SLEUTEL_CLIENT_TESTHOOK: W.hook, SLEUTEL_CLIENT_NO_UPDATE_CHECK: '1', DBUS_SYSTEM_BUS_ADDRESS: 'unix:path=' + path.join(scratch, 'no-system-bus') };
}
function asPerson(bin, args) { return ['--reuid=' + UID, '--regid=' + UID, '--clear-groups', bin, ...args]; }
function client(args = []) {
  const child = spawn('setpriv', asPerson(W.bin, args), { env: env(), stdio: ['ignore', 'pipe', 'pipe'] });
  children.push(child);
  const c = { child, lines: [], gone: new Promise(r => child.on('exit', (code, sig) => r({ code, sig }))) };
  for (const s of [child.stdout, child.stderr]) s.on('data', d => c.lines.push(...String(d).split('\n').filter(Boolean)));
  return c;
}
function cli(...args) {
  const r = spawnSync('setpriv', asPerson(W.bin, args), { env: env(), encoding: 'utf8', timeout: 60000 });
  return { code: r.status, out: (r.stdout + r.stderr).trim() };
}
function answer(...as) { for (const a of as) fs.writeFileSync(path.join(W.hook, 'answer-' + String(++answers).padStart(4, '0')), a + '\n'); }
function asked() { try { return fs.readFileSync(path.join(W.hook, 'asked.jsonl'), 'utf8').trim().split('\n').filter(Boolean).map(l => JSON.parse(l)); } catch { return []; } }

const off = { scope: 'off' };
// The terms with Files as given and the folder Documents of the test's home chosen for it.
function termsWith(files, folders = [{ name: 'Documents', path: W.docs }]) {
  return { terms: { commands: off, input: off, files, screen: off, paused: false },
    settings: { questionSeconds: 60, chatMinutes: 15, hideSecrets: true, startAtSignIn: false, stayConnected: true, logDays: 30, folders } };
}
async function setTerms(f) {
  const done = path.join(W.hook, 'terms-set');
  fs.rmSync(done, { force: true });
  fs.writeFileSync(path.join(W.hook, 'set-terms.json'), JSON.stringify(f));
  await until(() => fs.existsSync(done), 'the terms to be set');
}
async function act(job) {
  const r = await call(W.app, 'POST', '/api/paired/act', { device: W.dev, chat: { id: 'chat-1', title: 'Plan the trip' }, from: 'model', to: 'Anthropic', tainted: [], job });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  return r.json;
}
async function result(a) {
  let { done, state, job } = a;
  while (!done) { const w = await call(W.app, 'POST', '/api/paired/wait', { job, state }); done = w.json.done; state = w.json.state || state; }
  return done;
}

async function pair(spawnIt) {
  const code = (await call(W.app, 'POST', '/api/paired/code', {})).json;
  answer('yes'); // the client's own question before it pairs
  const c = spawnIt(code.link);
  await until(() => (c.lines || []).find(l => l.startsWith('Waiting for you to confirm in Sleutel. Check code: ')), 'the check code');
  const pending = (await call(W.app, 'POST', '/api/paired/pending', { code: code.code })).json.device;
  assert.equal((await call(W.app, 'POST', '/api/paired/confirm', { id: pending.id })).status, 200);
  W.dev = pending.id;
  await until(async () => ((await call(W.app, 'GET', '/api/paired')).json.devices || []).some(d => d.id === W.dev && d.online), 'the device online');
  return c;
}

test.before(async () => {
  if (can) return;
  W.bin = build(path.join(scratch, 'sleutel-client-testhook'), 'sleutel_testhooks');
  W.home = own(path.join(scratch, 'home'));
  W.runtime = own(path.join(scratch, 'run'));
  W.hook = own(path.join(scratch, 'hook'), 0o755);
  // The person's folders: Documents is chosen for Files; Secret is not.
  W.docs = own(path.join(W.home, 'Documents'), 0o755);
  ownFile(path.join(W.docs, 'notes.md'), '# Notes\nbuy milk\n');
  W.secret = own(path.join(W.home, 'Secret'), 0o755);
  ownFile(path.join(W.secret, 's.txt'), 'not for the AI\n');
  fs.symlinkSync(W.secret, path.join(W.docs, 'out-link'));
  fs.lchownSync(path.join(W.docs, 'out-link'), UID, UID);
  W.x = await xvfb(W.home);
  W.data = fs.mkdtempSync(path.join(os.tmpdir(), 'sleutel-linux-files-api-'));
  W.app = await startApi({ dir: W.data });
  answer('yes'); // the first-run screen: Go on
  W.client = await pair(link => client(['pair', link, '--name', 'Laptop']));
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

t('Files Off: a read is refused without a question', async () => {
  await setTerms(termsWith(off));
  const before = asked().length;
  const done = await result(await act({ do: 'files', op: 'read', folder: 'Documents', path: 'notes.md' }));
  assert.equal(done.status, 'refused', JSON.stringify(done));
  assert.equal(done.reason, 'off');
  assert.equal(asked().length, before, 'nothing was asked');
});

t('a read in the chosen folder is asked with what happens, and the page gets the text', async () => {
  await setTerms(termsWith({ scope: 'ask' }));
  answer('once');
  const done = await result(await act({ do: 'files', op: 'read', folder: 'Documents', path: 'notes.md' }));
  assert.equal(done.status, 'done', JSON.stringify(done));
  assert.equal(done.decision, 'once');
  assert.equal(done.files.length, 1);
  const f = done.files[0];
  assert.deepEqual({ status: f.status, op: f.op, folder: f.folder, path: f.path, text: f.text, size: f.size, left: f.left },
    { status: 'done', op: 'read', folder: 'Documents', path: 'notes.md', text: '# Notes\nbuy milk\n', size: 17, left: 0 });
  const q = asked().at(-1);
  assert.equal(q.kind, 'question');
  assert.equal(q.title, 'Sleutel wants to read “notes.md” in Documents.');
  assert.equal(q.lines[0], 'For the chat “Plan the trip”, from 127.0.0.1:' + W.app.port + '. What Sleutel reads goes to Anthropic.');
  assert.deepEqual(q.buttons, ['Allow once', 'Allow this chat for 15 minutes', "Don't allow"]);
  assert.equal(JSON.stringify(q).includes(W.home), false, 'the question names the folder, never its path');
  assert.match(cli('log').out, /Plan the trip +Files +Read “notes\.md” in Documents +Asked: allowed once +read 17 bytes/);
});

t('a write is asked with its text and size, makes its folder, and never sets the executable bit', async () => {
  answer('once');
  const done = await result(await act({ do: 'files', op: 'write', folder: 'Documents', path: 'Sleutel out/report.sh', text: 'echo report\n' }));
  assert.equal(done.status, 'done', JSON.stringify(done));
  assert.deepEqual(done.files[0], { status: 'done', op: 'write', folder: 'Documents', path: 'Sleutel out/report.sh', size: 12, replaced: false });
  const file = path.join(W.docs, 'Sleutel out', 'report.sh');
  assert.equal(fs.readFileSync(file, 'utf8'), 'echo report\n');
  const st = fs.statSync(file);
  assert.equal(st.uid, UID, 'written as the person');
  assert.equal(st.mode & 0o111, 0, 'no executable bit');
  const q = asked().at(-1);
  assert.equal(q.title, 'Sleutel wants to write “report.sh” (12 bytes) in Documents › Sleutel out.');
  assert.equal(q.box, 'echo report', 'the text to write, shown in full as a command is');
  assert.equal(q.lines[0], 'For the chat “Plan the trip”, from 127.0.0.1:' + W.app.port + '.');
});

t('a path out of the folder through a symlink, with "..", or to a dot file is refused before any question', async () => {
  const before = asked().length;
  const done = await result(await act({ do: 'files', items: [
    { op: 'read', folder: 'Documents', path: 'out-link/s.txt' },
    { op: 'read', folder: 'Documents', path: '../Secret/s.txt' },
    { op: 'write', folder: 'Documents', path: '.bashrc', text: 'echo hi\n' },
  ] }));
  assert.equal(done.status, 'refused', JSON.stringify(done));
  assert.deepEqual(done.files.map(f => [f.status, f.reason]), [['refused', 'not-in-folders'], ['refused', 'not-in-folders'], ['refused', 'never-written']]);
  assert.equal(asked().length, before, 'nothing was asked');
  assert.equal(JSON.stringify(done).includes('not for the AI'), false);
  assert.ok(!fs.existsSync(path.join(W.docs, '.bashrc')), 'nothing was written');
});

t('the device reports its folders by name and that it can use files, never a path', async () => {
  const d = await until(async () => ((await call(W.app, 'GET', '/api/paired')).json.devices || []).find(x => x.id === W.dev && x.report && x.report.folders), 'the report with folders');
  assert.deepEqual(d.report.folders, ['Documents']);
  assert.ok(d.report.can.includes('files'));
  assert.equal(d.report.terms.files, 'ask');
  assert.equal(JSON.stringify(d).includes(W.home), false, 'no path of this computer reaches the page');
});

t('sleutel-client terms files remove narrows from the command line; then the folder is no folder of Files', async () => {
  assert.match(cli('terms').out, /Folder of Files: “Documents” \(/);
  assert.deepEqual(cli('terms', 'files', 'remove', 'Pictures'), { code: 1, out: '“Pictures” is not a folder of Files here.' });
  const removed = cli('terms', 'files', 'remove', 'Documents');
  assert.equal(removed.code, 0, removed.out);
  assert.match(removed.out, /Folders of Files: none\./);
  const before = asked().length;
  const done = await result(await act({ do: 'files', op: 'list', folder: 'Documents', path: '' }));
  assert.equal(done.status, 'refused', JSON.stringify(done));
  assert.equal(done.files[0].reason, 'not-in-folders');
  assert.equal(asked().length, before, 'nothing was asked');
});
