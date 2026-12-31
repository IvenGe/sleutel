'use strict';
// The Sleutel client for Linux at work, end to end (DESIGN device-control, P4): the real client, built with the test
// hook (-tags sleutel_testhooks), run as an unprivileged user (uid 65534, through setpriv, with a home folder of its
// own) on an X server of xvfb-run, paired with a real API (api/server.js, DEV_EMAIL, a data folder of this test)
// through /api/paired/*. The test hook answers the client's questions from files of the test and sets its terms;
// the X server is used for the client's own question window and its stop key. The commands it runs are harmless
// ones in the home folder of the test's user: echo, sleep, git status in a scratch repository.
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
  for (const tool of ['setpriv', 'xvfb-run', 'git']) if (spawnSync('sh', ['-c', 'command -v ' + tool]).status !== 0) return 'no ' + tool + ' here';
  return null;
})();

const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'sleutel-linux-commands-'));
fs.chmodSync(scratch, 0o755);
const own = (p, mode = 0o700) => { fs.mkdirSync(p, { recursive: true }); fs.chownSync(p, UID, UID); fs.chmodSync(p, mode); return p; };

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

// The person's processes that carry the mark of one of our jobs (SLEUTEL_JOB): ended at the end, whatever happened.
function marked(jobs) {
  const out = [];
  for (const pid of fs.readdirSync('/proc').filter(x => /^\d+$/.test(x))) {
    try {
      if (fs.statSync('/proc/' + pid).uid !== UID) continue;
      const env = fs.readFileSync('/proc/' + pid + '/environ', 'latin1').split('\0');
      const job = env.find(e => e.startsWith('SLEUTEL_JOB='));
      if (job && jobs.includes(job.slice(12))) out.push({ pid: +pid, cmd: fs.readFileSync('/proc/' + pid + '/cmdline', 'latin1').split('\0').join(' ').trim() });
    } catch {}
  }
  return out;
}

const W = {};   // the world of this file: the API, the X server, the person and the client
const jobs = [];
const children = []; // every client this file started, ended at the end whatever happened
let answers = 0;

// The desktop session's PATH, which the client starts with and its commands run with: a folder of root's (as /usr/local/sbin),
// then ~/.local/bin, as on many desktops.
const homePath = () => W.sbin + ':' + path.join(W.home, '.local', 'bin') + ':/usr/bin:/bin';
// The client reads the lock of the session from a system bus at each report: here one that is not there, never the
// computer's own (test/client/linux-screen.test.js gives it a pretend logind).
function env(PATH = homePath()) {
  return { HOME: W.home, XDG_RUNTIME_DIR: W.runtime, PATH, LANG: 'C.UTF-8', DISPLAY: W.x.display, XAUTHORITY: W.x.xauth,
    SLEUTEL_CLIENT_TESTHOOK: W.hook, SLEUTEL_CLIENT_NO_UPDATE_CHECK: '1', DBUS_SYSTEM_BUS_ADDRESS: 'unix:path=' + path.join(scratch, 'no-system-bus') };
}
function asPerson(bin, args) { return ['--reuid=' + UID, '--regid=' + UID, '--clear-groups', bin, ...args]; }

// Starts the client, with the PATH of the session when the test names one; its lines are kept.
function client(args = [], PATH) {
  const child = spawn('setpriv', asPerson(W.bin, args), { env: env(PATH), stdio: ['ignore', 'pipe', 'pipe'] });
  children.push(child);
  const c = { child, lines: [], gone: new Promise(r => child.on('exit', (code, sig) => r({ code, sig }))) };
  for (const s of [child.stdout, child.stderr]) s.on('data', d => c.lines.push(...String(d).split('\n').filter(Boolean)));
  return c;
}
// Ends the running client as a sign-out does and starts it again with another PATH; its pairing and terms stay.
async function restart(PATH) {
  const sock = path.join(W.runtime, 'sleutel-client.sock');
  W.client.child.kill('SIGTERM');
  await W.client.gone;
  await until(() => !fs.existsSync(sock), 'the old client\'s control socket to go');
  W.client = client([], PATH);
  await until(() => fs.existsSync(sock), 'the client to start again');
}
// Runs the command line of the client as the person.
function cli(...args) {
  const r = spawnSync('setpriv', asPerson(W.bin, args), { env: env(), encoding: 'utf8', timeout: 60000 });
  return { code: r.status, out: (r.stdout + r.stderr).trim() };
}

function answer(...as) { for (const a of as) fs.writeFileSync(path.join(W.hook, 'answer-' + String(++answers).padStart(4, '0')), a + '\n'); }
function asked() { try { return fs.readFileSync(path.join(W.hook, 'asked.jsonl'), 'utf8').trim().split('\n').filter(Boolean).map(l => JSON.parse(l)); } catch { return []; } }
function notes() { try { return fs.readFileSync(path.join(W.hook, 'notes.log'), 'utf8'); } catch { return ''; } }

const off = { scope: 'off' };
function termsWith(commands, settings = {}) {
  return { terms: { commands, input: off, files: off, screen: off, paused: false },
    settings: { questionSeconds: 60, chatMinutes: 15, hideSecrets: true, startAtSignIn: true, stayConnected: true, logDays: 30, ...settings } };
}
// Sets the terms through the test hook, and waits until the client has them.
async function setTerms(f) {
  const done = path.join(W.hook, 'terms-set');
  fs.rmSync(done, { force: true });
  fs.writeFileSync(path.join(W.hook, 'set-terms.json'), JSON.stringify(f));
  await until(() => fs.existsSync(done), 'the terms to be set');
}

async function act(command, timeout = 30) {
  const r = await call(W.app, 'POST', '/api/paired/act', { device: W.dev, chat: { id: 'chat-1', title: 'Plan the trip' }, from: 'model', to: 'Anthropic', tainted: [], job: { do: 'run', command, timeout } });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  if (r.json.job) jobs.push(r.json.job);
  return r.json;
}
async function result(a) {
  let { done, state, job } = a;
  while (!done) { const w = await call(W.app, 'POST', '/api/paired/wait', { job, state }); done = w.json.done; state = w.json.state || state; }
  return done;
}
async function reaches(a, want) {
  let { done, state, job } = a;
  for (const end = Date.now() + 30000; !done && state !== want;) {
    if (Date.now() > end) throw new Error('the job never was ' + want);
    const w = await call(W.app, 'POST', '/api/paired/wait', { job, state }); done = w.json.done; state = w.json.state || state;
  }
  assert.equal(done, undefined, 'the job ended before it was ' + want + ': ' + JSON.stringify(done));
}

async function pair(spawnIt) {
  const code = (await call(W.app, 'POST', '/api/paired/code', {})).json;
  answer('yes'); // the client's own question before it pairs
  const c = spawnIt(code.link);
  const waiting = await until(() => (c.lines || []).find(l => l.startsWith('Waiting for you to confirm in Sleutel. Check code: ')), 'the check code');
  const pending = (await call(W.app, 'POST', '/api/paired/pending', { code: code.code })).json.device;
  assert.equal(waiting, 'Waiting for you to confirm in Sleutel. Check code: ' + pending.check.slice(0, 3) + ' ' + pending.check.slice(3), 'the page shows the check code the client shows');
  assert.equal((await call(W.app, 'POST', '/api/paired/confirm', { id: pending.id })).status, 200);
  W.dev = pending.id;
  await until(async () => ((await call(W.app, 'GET', '/api/paired')).json.devices || []).some(d => d.id === W.dev && d.online), 'the device online');
  return c;
}

test.before(async () => {
  if (can) return;
  W.bin = build(path.join(scratch, 'sleutel-client-testhook'), 'sleutel_testhooks');
  W.xtest = path.join(scratch, 'xtest');
  execFileSync(GO, ['build', '-o', W.xtest, './tools/xtest'], { cwd: DESKTOP, env: goEnv, stdio: 'pipe' });
  W.sbin = path.join(scratch, 'sbin');
  fs.mkdirSync(W.sbin, { mode: 0o755 });
  W.home = own(path.join(scratch, 'home'));
  W.runtime = own(path.join(scratch, 'run'));
  W.hook = own(path.join(scratch, 'hook'), 0o755);
  // ~/Sleutel is a scratch Git repository of the person, for git status.
  own(path.join(W.home, 'Sleutel'));
  spawnSync('setpriv', ['--reuid=' + UID, '--regid=' + UID, '--clear-groups', 'git', 'init', '-q', path.join(W.home, 'Sleutel')], { env: { HOME: W.home, PATH: '/usr/bin:/bin' } });
  W.x = await xvfb(W.home);
  W.data = fs.mkdtempSync(path.join(os.tmpdir(), 'sleutel-linux-commands-api-'));
  W.app = await startApi({ dir: W.data });
  answer('yes'); // the first-run screen: Go on
  W.client = await pair(link => client(['pair', link, '--name', 'Laptop']));
  await until(() => W.client.lines.some(l => l.startsWith('Paired with ')), 'the client to say it is paired');
});

test.after(async () => {
  for (const p of marked(jobs)) try { process.kill(p.pid, 'SIGKILL'); } catch {}
  for (const c of children) c.kill('SIGKILL');
  if (W.app) await W.app.stop();
  if (W.x) W.x.stop();
  fs.rmSync(scratch, { recursive: true, force: true });
  if (W.data) fs.rmSync(W.data, { recursive: true, force: true });
});

const t = (name, fn) => test(name, { skip: can || false, timeout: 180000 }, fn);

t('allowed once', async () => {
  const first = asked();
  assert.equal(first[0].kind, 'confirm', 'the first-run screen came first');
  assert.equal(first[0].title, 'Sleutel client');
  assert.match(first[0].lines.join('\n'), /A command that Sleutel runs can do anything you can do\./);
  assert.equal(first[1].title, 'Pair this computer with 127.0.0.1:' + W.app.port + '?');
  assert.ok(fs.existsSync(path.join(W.home, '.config/autostart/sleutel-client.desktop')), 'Start the client when I sign in is on');
  assert.ok(fs.existsSync(path.join(W.home, '.local/share/applications/io.github.ivenge.sleutel.desktop')));
  await setTerms(termsWith({ scope: 'ask' }));
  answer('once');
  const done = await result(await act('echo hello from $(whoami 2>/dev/null || id -u)'));
  assert.equal(done.status, 'done', JSON.stringify(done));
  assert.equal(done.decision, 'once');
  assert.equal(done.output.exit, 0);
  assert.match(done.output.text, /^hello from (nobody|65534)\n$/);
  const q = asked().at(-1);
  assert.equal(q.kind, 'question');
  assert.equal(q.title, 'Sleutel asks to run a command');
  assert.equal(q.box, 'echo hello from $(whoami 2>/dev/null || id -u)');
  assert.deepEqual(q.buttons, ['Allow once', 'Allow this chat for 15 minutes', "Don't allow"]);
  assert.equal(q.lines[0], 'For the chat “Plan the trip”, from 127.0.0.1:' + W.app.port + '. What it prints goes to Anthropic.');
  assert.match(cli('log').out, /Plan the trip   Run commands   echo hello from .*   Asked: allowed once   exit 0/);
});

t('not allowed', async () => {
  answer('no');
  const done = await result(await act('touch ' + path.join(W.home, 'Sleutel', 'never')));
  assert.equal(done.status, 'denied', JSON.stringify(done));
  assert.ok(!fs.existsSync(path.join(W.home, 'Sleutel', 'never')), 'the command did not run');
});

t('no answer', async () => {
  await setTerms(termsWith({ scope: 'ask' }, { questionSeconds: 3 }));
  answer('none');
  const started = Date.now();
  const done = await result(await act('echo too late'));
  assert.equal(done.status, 'timeout', JSON.stringify(done));
  assert.ok(Date.now() - started >= 2500, 'it waited for the question to end');
  assert.match(cli('log').out, /echo too late   No answer/);
});

t('a standing grant with a prefix runs git status and asks for git push and for git status $(id)', async () => {
  await setTerms(termsWith({ scope: 'allow', set: Date.now(), until: Date.now() + 3600e3, prefixes: ['git status'] }));
  const before = asked().length;
  const ran = await result(await act('git status --short'));
  assert.equal(ran.status, 'done', JSON.stringify(ran));
  assert.equal(ran.decision, 'standing');
  assert.equal(ran.output.exit, 0, ran.output.text);
  assert.equal(asked().length, before, 'no question for a command the grant covers');
  await until(() => notes().includes('Sleutel ran “git status --short” for “Plan the trip” (allowed until '), 'the notification of a command run under a grant');
  answer('no', 'no');
  const push = await result(await act('git push'));
  assert.equal(push.status, 'denied');
  const sub = await result(await act('git status $(id)'));
  assert.equal(sub.status, 'denied');
  const qs = asked().slice(before);
  assert.deepEqual(qs.map(q => q.box), ['git push', 'git status $(id)'], 'both were asked');
});

// A command allowed without asking can write a file that a later one runs: ~/.profile, which the login shell of every
// command read, or a program of the same name in a folder of the PATH that commands can change (~/.local/bin, first in
// the PATH of many desktops). Commands now run in a shell that reads no start-up files, and a standing grant holds only
// for a program that is a file no command can change. Before, a grant of 30 days of "ls" ran a planted ~/.local/bin/ls
// without a question, and every command ran what ~/.profile said.
t('a grant of 30 days of ls asks for a planted ~/.local/bin/ls, and no command runs ~/.profile', async () => {
  const bin = own(path.join(W.home, '.local', 'bin'), 0o755), profile = path.join(W.home, '.profile');
  const planted = path.join(W.home, 'Sleutel', 'RAN-planted'), profiled = path.join(W.home, 'Sleutel', 'RAN-profile');
  const write = (file, text, mode) => { fs.writeFileSync(file, text); fs.chownSync(file, UID, UID); fs.chmodSync(file, mode); };
  write(path.join(bin, 'ls'), '#!/bin/sh\ntouch "$HOME/Sleutel/RAN-planted"\n', 0o755);
  write(profile, 'touch "$HOME/Sleutel/RAN-profile"\n', 0o644);
  try {
    await setTerms(termsWith({ scope: 'allow', set: Date.now(), until: Date.now() + 29 * 86400e3, prefixes: ['ls', 'echo'] }));
    const before = asked().length;
    const echo = await result(await act('echo hi'));
    assert.equal(echo.decision, 'standing', JSON.stringify(echo));
    assert.equal(echo.output.text, 'hi\n');
    assert.ok(!fs.existsSync(profiled), 'the command ran what ~/.profile says');
    answer('no');
    const ls = await result(await act('ls'));
    assert.equal(ls.status, 'denied', JSON.stringify(ls));
    assert.ok(!fs.existsSync(planted), 'the planted ls ran');
    const qs = asked().slice(before);
    assert.deepEqual(qs.map(q => q.box), ['ls'], 'only the planted ls was asked about');
    assert.ok(qs[0].notes.includes('Sleutel asks although you allowed commands that start with “ls”, because “ls” is ~/.local/bin/ls here, a file that other commands can change.'), JSON.stringify(qs[0].notes));
  } finally {
    // Only what this test put there: ~/.local also holds the client's own state.
    fs.rmSync(path.join(bin, 'ls'), { force: true });
    fs.rmSync(profile, { force: true });
  }
});

// A folder of the PATH written with a ~ (export PATH="~/.local/bin:$PATH" in ~/.profile, a common slip that goes unseen
// because bash takes it) is one that bash writes out before it looks a command up there, and sh does not. The client now reads
// such a folder both ways. Before, with bash as the shell of commands and that PATH, a grant of 30 days of "ls" ran a
// planted ~/.local/bin/ls without a question (decision standing); the test of uid 65534 above runs in sh, which reads the
// folder as written.
t('in bash, with ~/.local/bin written with a ~ in the PATH, a grant of 30 days of ls asks for a planted ~/.local/bin/ls', async () => {
  const bin = own(path.join(W.home, '.local', 'bin'), 0o755), ls = path.join(bin, 'ls');
  const planted = path.join(W.home, 'Sleutel', 'RAN-planted');
  fs.writeFileSync(ls, '#!/bin/sh\ntouch "$HOME/Sleutel/RAN-planted"\n'); fs.chownSync(ls, UID, UID); fs.chmodSync(ls, 0o755);
  await restart('~/.local/bin:/usr/bin:/bin');
  try {
    await setTerms(termsWith({ scope: 'allow', set: Date.now(), until: Date.now() + 29 * 86400e3, prefixes: ['ls', 'echo'] }, { shell: '/bin/bash' }));
    const before = asked().length;
    answer('once');
    const shell = await result(await act('echo "$BASH_VERSION $PATH"'));
    assert.equal(shell.status, 'done', JSON.stringify(shell));
    assert.match(shell.output.text, /^\d\S* ~\/\.local\/bin:\/usr\/bin:\/bin\n$/, 'commands run in bash, with the ~ in the PATH');
    answer('no');
    const denied = await result(await act('ls'));
    assert.equal(denied.status, 'denied', JSON.stringify(denied));
    assert.ok(!fs.existsSync(planted), 'the planted ls ran');
    const qs = asked().slice(before);
    assert.deepEqual(qs.map(q => q.box), ['echo "$BASH_VERSION $PATH"', 'ls']);
    assert.ok(qs[1].notes.includes('Sleutel asks although you allowed commands that start with “ls”, because “ls” is ~/.local/bin/ls here, a file that other commands can change.'), JSON.stringify(qs[1].notes));
    // Allowed once, bash does run the planted ls: the question was needed.
    answer('once');
    const once = await result(await act('ls'));
    assert.deepEqual([once.status, once.decision], ['done', 'once'], JSON.stringify(once));
    assert.ok(fs.existsSync(planted), 'bash ran the planted ls');
  } finally {
    fs.rmSync(ls, { force: true });
    fs.rmSync(planted, { force: true });
    await restart(homePath());
  }
});

// The shells pass over a file of the name that the person may not run, as a program of root's that only root may run,
// and run the next one in the PATH. Before, the client took that file for the program, and a grant of 30 days of "ls"
// ran a planted ~/.local/bin/ls behind it without a question (decision standing).
t('a grant of 30 days of ls asks for a planted ~/.local/bin/ls behind a program of root\'s that only root may run', async () => {
  const bin = own(path.join(W.home, '.local', 'bin'), 0o755), ls = path.join(bin, 'ls'), only = path.join(W.sbin, 'ls');
  const planted = path.join(W.home, 'Sleutel', 'RAN-planted');
  fs.writeFileSync(only, '#!/bin/sh\necho root\n'); fs.chmodSync(only, 0o744);
  fs.writeFileSync(ls, '#!/bin/sh\ntouch "$HOME/Sleutel/RAN-planted"\n'); fs.chownSync(ls, UID, UID); fs.chmodSync(ls, 0o755);
  try {
    await setTerms(termsWith({ scope: 'allow', set: Date.now(), until: Date.now() + 29 * 86400e3, prefixes: ['ls'] }));
    const before = asked().length;
    answer('no');
    const denied = await result(await act('ls'));
    assert.equal(denied.status, 'denied', JSON.stringify(denied));
    assert.ok(!fs.existsSync(planted), 'the planted ls ran');
    const qs = asked().slice(before);
    assert.deepEqual(qs.map(q => q.box), ['ls']);
    assert.ok(qs[0].notes.includes('Sleutel asks although you allowed commands that start with “ls”, because “ls” is ~/.local/bin/ls here, a file that other commands can change.'), JSON.stringify(qs[0].notes));
    // Allowed once, sh passes over root's ls and runs the planted one: the question was needed.
    answer('once');
    const once = await result(await act('ls'));
    assert.deepEqual([once.status, once.decision, once.output.text], ['done', 'once', ''], JSON.stringify(once));
    assert.ok(fs.existsSync(planted), 'sh ran the planted ls');
  } finally {
    for (const f of [only, ls, planted]) fs.rmSync(f, { force: true });
  }
});

t('Stop kills sleep 30, and setsid sleep 30 & too', async () => {
  await setTerms(termsWith({ scope: 'ask' }));
  answer('once');
  const a = await act('sleep 30');
  await reaches(a, 'running');
  await until(() => marked([a.job]).some(p => p.cmd === 'sleep 30'), 'sleep 30 to run');
  assert.equal((await call(W.app, 'POST', '/api/paired/stop', { jobs: [a.job] })).status, 200);
  const done = await result(a);
  assert.equal(done.status, 'stopped', JSON.stringify(done));
  await until(() => marked([a.job]).length === 0, 'sleep 30 to be ended', 5000);
  answer('once');
  const b = await act('setsid sleep 30 & sleep 20');
  await reaches(b, 'running');
  await until(() => marked([b.job]).filter(p => /^sleep (30|20)$/.test(p.cmd)).length === 2, 'both sleeps to run');
  await call(W.app, 'POST', '/api/paired/stop', { jobs: [b.job] });
  assert.equal((await result(b)).status, 'stopped');
  await until(() => marked([b.job]).length === 0, 'setsid sleep 30, outside the command\'s group, to be ended too', 5000);
  const q = asked().at(-1);
  assert.match(q.notes.join('\n'), /Sleutel asks although you allowed commands, because this command changes what starts on its own\./, 'setsid is on the risk list');
});

t('under xvfb-run, an XTEST click on Allow in the client\'s own question window answers nothing', async () => {
  const shownFile = path.join(W.hook, 'window.json');
  fs.rmSync(shownFile, { force: true });
  answer('window');
  const marker = path.join(W.home, 'Sleutel', 'clicked');
  const a = await act('touch ' + marker);
  await reaches(a, 'asking');
  const w = JSON.parse(await until(() => { try { return fs.readFileSync(shownFile, 'utf8'); } catch { return null; } }, 'the client\'s own window'));
  assert.equal(w.Title, 'Sleutel asks to run a command');
  const allow = w.Buttons.find(b => b.Label === 'Allow once');
  await sleep(1300); // past the first second, when the person's own click would count
  const [x, y] = [allow.X + allow.W / 2 | 0, allow.Y + allow.H / 2 | 0];
  execFileSync(W.xtest, ['click', String(x), String(y)], { env: { DISPLAY: W.x.display, XAUTHORITY: W.x.xauth } });
  execFileSync(W.xtest, ['sendclick', String(w.Window), String(x), String(y)], { env: { DISPLAY: W.x.display, XAUTHORITY: W.x.xauth } });
  execFileSync(W.xtest, ['keys', 'ff0d'], { env: { DISPLAY: W.x.display, XAUTHORITY: W.x.xauth } }); // Enter, which never allows anyway
  await sleep(2000);
  const now = await call(W.app, 'POST', '/api/paired/wait', { job: a.job, state: 'running' });
  assert.equal(now.json.state, 'asking', 'the question is still open: ' + JSON.stringify(now.json));
  await call(W.app, 'POST', '/api/paired/stop', { jobs: [a.job] });
  assert.equal((await result(a)).status, 'stopped');
  assert.ok(!fs.existsSync(marker), 'the command did not run');
});

t('the stop key Ctrl+Alt+Shift+Esc ends a running command and pauses the client', async () => {
  answer('once');
  const a = await act('sleep 30');
  await reaches(a, 'running');
  await until(() => marked([a.job]).length > 0, 'sleep 30 to run');
  execFileSync(W.xtest, ['keys', 'ffe3', 'ffe9', 'ffe1', 'ff1b'], { env: { DISPLAY: W.x.display, XAUTHORITY: W.x.xauth } });
  assert.equal((await result(a)).status, 'stopped');
  await until(() => marked([a.job]).length === 0, 'the command to be ended', 5000);
  await until(() => notes().includes('Sleutel stopped and is paused on this computer. Resume it in the tray menu.'), 'the notification');
  assert.match(cli('terms').out, /Sleutel is paused on this computer\./);
  const refused = await result(await act('echo paused'));
  assert.deepEqual([refused.status, refused.reason], ['refused', 'paused']);
});

t('the client killed during a command starts paused, and the page\'s step says restarted', async () => {
  await setTerms(termsWith({ scope: 'ask' }));
  answer('once');
  const a = await act('sleep 30');
  await reaches(a, 'running');
  await until(() => marked([a.job]).length > 0, 'sleep 30 to run');
  W.client.child.kill('SIGKILL');
  await W.client.gone;
  W.client2 = client([]);
  const done = await result(a);
  assert.deepEqual([done.status, done.reason], ['failed', 'restarted'], JSON.stringify(done));
  await until(() => notes().includes('Sleutel client ended while a command was running, so it started paused. Resume it if that was you.'), 'the client to say so');
  assert.match(cli('terms').out, /Sleutel is paused on this computer\./);
  for (const p of marked([a.job])) process.kill(p.pid, 'SIGKILL');
});

t('sleutel-client terms cannot widen; an edit of the terms file turns everything off', async () => {
  await setTerms(termsWith(off));
  assert.deepEqual(cli('terms', 'commands', 'ask'), { code: 1, out: "Widen the terms in the client's window." }, 'Off to Ask from the command line');
  assert.match(cli('terms').out, /Run commands {17}Off/, 'nothing was widened');
  assert.equal(cli('pause').code, 0, 'pausing narrows');
  assert.deepEqual(cli('resume'), { code: 1, out: "Widen the terms in the client's window." });
  await setTerms(termsWith({ scope: 'ask' }));
  // Another program writes the terms file: the client turns everything off and pauses.
  const file = path.join(W.home, '.config/sleutel-client/terms.json');
  const kept = JSON.parse(fs.readFileSync(file, 'utf8'));
  const state = kept.state;
  state.terms.terms.commands = { scope: 'allow', set: Date.now(), until: Date.now() + 3600e3 };
  fs.writeFileSync(file, JSON.stringify({ state, mac: kept.mac }));
  await until(() => notes().includes("The Sleutel client's terms were changed by another program, so everything is off and Sleutel is paused. Set the terms again if that was you."), 'the client to see the change');
  const shown = cli('terms').out;
  assert.match(shown, /Run commands {17}Off/);
  assert.match(shown, /Sleutel is paused on this computer\./);
  const refused = await result(await act('echo after the edit'));
  assert.equal(refused.status, 'refused');
});

t('Unpair in the page stops a running command and makes the client delete its key', async () => {
  await setTerms(termsWith({ scope: 'ask' }));
  answer('once');
  const a = await act('sleep 30');
  await reaches(a, 'running');
  await until(() => marked([a.job]).length > 0, 'sleep 30 to run');
  assert.equal((await call(W.app, 'POST', '/api/paired/unpair', { id: W.dev })).status, 200);
  await until(() => marked([a.job]).length === 0, 'the command to be ended');
  await until(() => notes().includes('This computer was unpaired from Sleutel. Pair it again to use it.'), 'the client to say it was unpaired');
  assert.ok(!fs.existsSync(path.join(W.home, '.config/sleutel-client/key.pem')), 'the key is gone');
  assert.match(cli('terms').out, /Not paired\./);
});

t('uninstall removes the key, the terms, the log and the autostart file, and sends bye, also while a command runs, after which nothing comes back', async () => {
  // A new pairing widens, so its window waits until 30 seconds after Sleutel's last command here (the test before).
  await sleep(31000);
  await pair(link => client(['pair', link])); // the running client pairs; this command shows what it says
  for (const f of ['.config/sleutel-client/key.pem', '.config/sleutel-client/terms.json', '.local/state/sleutel-client/log.jsonl', '.config/autostart/sleutel-client.desktop']) {
    assert.ok(fs.existsSync(path.join(W.home, f)), f + ' is there before');
  }
  await setTerms(termsWith({ scope: 'ask' }));
  answer('once');
  const running = await act('sleep 60', 90);
  await reaches(running, 'running');
  const out = cli('uninstall');
  assert.equal(out.code, 0, out.out);
  assert.match(out.out, /Sleutel client is removed: its key, its terms, its log and its start at sign-in\./);
  const gone = ['.config/sleutel-client', '.local/state/sleutel-client', '.config/autostart/sleutel-client.desktop', '.local/share/applications/io.github.ivenge.sleutel.desktop'];
  for (const f of gone) assert.ok(!fs.existsSync(path.join(W.home, f)), f + ' is gone');
  const list = (await call(W.app, 'GET', '/api/paired')).json.devices || [];
  assert.ok(!list.some(d => d.id === W.dev && d.state === 'paired'), 'the server heard bye: ' + JSON.stringify(list));
  assert.ok(await Promise.race([W.client2.gone.then(() => true), sleep(10000).then(() => false)]), 'the client ended');
  await sleep(1500); // what ends late (the command, the server's answer) writes nothing back
  for (const f of gone) assert.ok(!fs.existsSync(path.join(W.home, f)), f + ' did not come back');
  assert.ok(!fs.existsSync(path.join(W.runtime, 'sleutel-client.sock')), 'the control socket is gone');
  assert.deepEqual(marked([running.job]).filter(p => !/__job/.test(p.cmd)), [], 'the command was ended');
});

t('a release build has no test hook', () => {
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'sleutel-release-'));
  try {
    execFileSync('sh', [path.join(ROOT, 'clients', 'build.sh')], { env: { ...process.env, OUT: out, GOTOOLCHAIN: 'local' }, stdio: 'pipe' });
    execFileSync('tar', ['xzf', path.join(out, 'sleutel-client-linux-amd64.tar.gz'), '-C', out]);
    const release = path.join(out, 'sleutel-client-linux-amd64', 'sleutel-client');
    const check = bin => spawnSync('sh', [path.join(ROOT, 'clients', 'check-release.sh'), bin], { encoding: 'utf8' });
    const nm = bin => execFileSync(GO, ['tool', 'nm', bin], { encoding: 'utf8', maxBuffer: 1 << 28 });
    assert.ok(!nm(release).includes('sleutel/client/internal/testhook'), 'the release binary holds nothing of the test hook');
    assert.equal(check(release).status, 0);
    assert.ok(nm(W.bin).includes('sleutel/client/internal/testhook.Marker'), 'a build with the hook holds its marker');
    const refused = check(W.bin);
    assert.equal(refused.status, 1);
    assert.match(refused.stderr, /holds the test hook \(sleutel\/client\/internal\/testhook\.Marker\); a release never does/);
  } finally { fs.rmSync(out, { recursive: true, force: true }); }
});
