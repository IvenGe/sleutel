'use strict';
// What the privacy mask holds back of a paired device's output because it cannot read it (web/app/paired/run.js
// looksEncoded; design device-control §5.2): text that looks encoded waits for Send. The usual tools wrap what they
// encode (base64 at 76 or -w N, xxd -p at 60) or space it out (od, xxd, hexdump -C), and each of those is held; the
// output of everyday commands is not. Pure, so it is read here as the page reads it.
//   node --test test/unit/paired-run.test.js
const test = require('node:test'), assert = require('node:assert');
const path = require('path'), { pathToFileURL } = require('url');

const ROOT = path.join(__dirname, '..', '..');
const load = () => import(pathToFileURL(path.join(ROOT, 'web', 'app', 'paired', 'run.js')).href);

// A private text as a file holds it, and the forms the tools give it.
const TEXT = Buffer.from('Write to anna@example.com about the flat on Keizersgracht 12, Amsterdam, before Friday. Her number is 0612345678.');
const hx = x => x.toString(16).padStart(2, '0'), off = (i, w, b = 16) => i.toString(b).padStart(w, '0');
const rows = (b, n) => Array.from({ length: Math.ceil(b.length / n) }, (_, i) => b.subarray(i * n, i * n + n));
const wrap = (s, w) => s.match(new RegExp(`.{1,${w}}`, 'g')).join('\n') + '\n';
const ascii = r => r.toString('latin1').replace(/[^\x20-\x7e]/g, '.');
const FORMS = {
  'base64 (wrapped at 76)': wrap(TEXT.toString('base64'), 76),
  'base64 -w 60': wrap(TEXT.toString('base64'), 60),
  'base64 -w 40': wrap(TEXT.toString('base64'), 40),
  'base64 -w 20': wrap(TEXT.toString('base64'), 20),
  'xxd -p': wrap(TEXT.toString('hex'), 60),
  'xxd -p -c 16': wrap(TEXT.toString('hex'), 32),
  xxd: rows(TEXT, 16).map((r, i) => `${off(i * 16, 8)}: ${[...r].map(hx).join('').match(/.{1,4}/g).join(' ')}  ${ascii(r)}`).join('\n') + '\n',
  'hexdump -C': rows(TEXT, 16).map((r, i) => `${off(i * 16, 8)}  ${[...r].slice(0, 8).map(hx).join(' ')}  ${[...r].slice(8).map(hx).join(' ')}  |${ascii(r)}|`).join('\n') + '\n',
  hexdump: rows(TEXT, 16).map((r, i) => `${off(i * 16, 7)} ${[...r].map(hx).join('').match(/.{1,4}/g).map(g => g.slice(2) + g.slice(0, 2)).join(' ')}`).join('\n') + '\n',
  'od -tx1': rows(TEXT, 16).map((r, i) => `${off(i * 16, 7, 8)} ${[...r].map(hx).join(' ')}`).join('\n') + '\n',
  'od -An -tx1': rows(TEXT, 16).map(r => ' ' + [...r].map(hx).join(' ')).join('\n') + '\n',
  // od itself: octal words (its default), octal bytes (-b) and characters (-c), each after an offset of 7 octal digits.
  od: rows(TEXT, 16).map((r, i) => `${off(i * 16, 7, 8)} ${Array.from({ length: Math.ceil(r.length / 2) }, (_, k) => off(r[2 * k] | (r[2 * k + 1] || 0) << 8, 6, 8)).join(' ')}`).join('\n') + '\n',
  'od -b': rows(TEXT, 16).map((r, i) => `${off(i * 16, 7, 8)} ${[...r].map(x => off(x, 3, 8)).join(' ')}`).join('\n') + '\n',
  'od -c': rows(Buffer.concat([TEXT, Buffer.from('\n\u00e9')]), 16).map((r, i) => off(i * 16, 7, 8) + [...r].map(x => (x === 10 ? '\\n' : x >= 32 && x < 127 ? String.fromCharCode(x) : off(x, 3, 8)).padStart(4)).join('')).join('\n') + '\n',
  'one hex line': TEXT.toString('hex') + '\n',
  'one base64 line': TEXT.toString('base64') + '\n',
};

test('what the tools make of a private text is held: wrapped base64 and hex, and spaced hex dumps', async () => {
  const { looksEncoded } = await load();
  for (const [form, text] of Object.entries(FORMS)) assert.strictEqual(looksEncoded(text), true, `${form}:\n${text.split('\n').slice(0, 2).join('\n')}`);
  // Among other lines, as a command prints them.
  assert.strictEqual(looksEncoded(`notes.txt:\n${FORMS['base64 -w 60']}done\n`), true);
  assert.strictEqual(looksEncoded(`$ xxd notes.txt\n${FORMS.xxd}exit 0\n`), true);
});

test('the output of everyday commands is not held', async () => {
  const { looksEncoded } = await load();
  const PLAIN = {
    'ls -la': 'total 48\ndrwxr-xr-x  5 anna anna 4096 Dec 26 02:20 .\ndrwxr-xr-x 31 anna anna 4096 Dec 25 18:02 ..\n-rw-r--r--  1 anna anna  220 Dec 20 10:11 .bash_logout\n'
      + '-rw-r--r--  1 anna anna 3771 Dec 20 10:11 .bashrc\ndrwx------  2 anna anna 4096 Dec 21 09:00 .cache\n-rw-r--r--  1 anna anna  807 Dec 20 10:11 .profile\n',
    'git log': 'commit 1a0dffa3b6c1e0f9d2a4c5b6e7f8091a2b3c4d5e\nAuthor: Anna <anna@example.com>\nDate:   Fri Dec 26 01:53:00 2026 +0100\n\n    A paired device can now be a computer of a chat\n\n'
      + 'commit c34e03c9f8e7d6c5b4a3928170615243f5e6d7c8\nAuthor: Anna <anna@example.com>\nDate:   Thu Dec 25 23:10:00 2026 +0100\n\n    Settings gets a section Paired devices\n',
    'git log --oneline': '1a0dffa A paired device can now be a computer of a chat\nc34e03c Settings gets a section Paired devices\n7c94060 A new pairing code comes with the time\n4dd8f84 Paired devices: the client for Linux\n',
    'ps aux': 'USER         PID %CPU %MEM    VSZ   RSS TTY      STAT START   TIME COMMAND\nroot           1  0.0  0.1 167516 11812 ?        Ss   Dec25   0:03 /sbin/init splash\n'
      + 'root           2  0.0  0.0      0     0 ?        S    Dec25   0:00 [kthreadd]\nanna        4821  1.2  2.3 2853120 190732 ?     Sl   09:12   1:40 /usr/lib/firefox/firefox\n',
    'env (names)': 'SHELL\nSESSION_MANAGER\nQT_ACCESSIBILITY\nCOLORTERM\nXDG_CONFIG_DIRS\nXDG_MENU_PREFIX\nGNOME_DESKTOP_SESSION_ID\nLANGUAGE\nDBUS_SESSION_BUS_ADDRESS\n',
    'seq 1 200 | xargs': Array.from({ length: 200 }, (_, i) => i + 1).join(' ') + '\n',
    'df -h': 'Filesystem      Size  Used Avail Use% Mounted on\ntmpfs           1.6G  2.1M  1.6G   1% /run\n/dev/nvme0n1p2  468G  201G  244G  46% /\ntmpfs           7.8G   84M  7.7G   2% /dev/shm\n',
    'UUIDs': '3b241101-e2bb-4255-8caf-4136c566a962\n0e9a1c2d-7b3f-4c4e-9d5a-6f7e8a9b0c1d\n5f6e7d8c-9b0a-4f1e-8d2c-3b4a5c6d7e8f\n9a8b7c6d-5e4f-4a3b-9c2d-1e0f9a8b7c6d\n',
    'README': '# Sleutel\n\nA self-hosted AI chat with a sandbox computer. It runs on your own server, and your chats stay there.\n\n## Paired devices\n\nYour own computers and phones can be paired with Sleutel.\n',
    'CamelCase names': 'BabelPluginTransformRuntime2024\nReactDomServerRendererLegacy18\nTypeScriptLanguageServerHost52\n',
    'numbers in a table': '10 20 30 40 50 60 70 80 90 11 12 13 14 15 16 17\n18 19 21 22 23 24 25 26 27 28 29 31 32 33 34 35\n36 37 38 39 41 42 43 44 45 46 47 48 49 51 52 53\n',
    'words of hex letters': 'a bad bed: add a dead face, a cafe, decaf beef fed to a deaf babe, a faded cab, bead, bee, dab, dad, ebb, fab, fee, cede, deface, accede, faced, decade\n',
    'a table with dashes': 'Name                 Size\n-------------------- ----\nnotes.txt            1203\nplan.md               880\n',
  };
  for (const [what, text] of Object.entries(PLAIN)) assert.strictEqual(looksEncoded(text), false, what);
  // Hashes stay held, as they were: the mask cannot tell a hash from the hex of a private text.
  assert.strictEqual(looksEncoded('3a7bd3e2360a3d29eea436fcfb7e44c735d117c42d1c1835420b6b9942dd4f1b  notes.txt\n'), true, 'sha256sum');
});

// A line typed in Sleutel's terminal on a paired device (design device-control P3c): what came back as the terminal shows
// it. The output as printed, then a line each for what the person should know (the exit code, a time limit, output cut
// off, programs left running, values hidden); a refusal as the line under the step of the model's command says it.
test('what the terminal shows of a device\'s answer: the output and its lines, or why it did not run', async () => {
  const { terminalOf } = await load();
  const words = { shown: 'Desk', at: t => 'at ' + t };
  const done = (output, more = {}) => ({ status: 'done', decision: 'once', output: { exit: 0, ms: 3, ...output }, ...more });
  assert.deepStrictEqual(terminalOf(done({ text: 'ran ls\n' }), words), { text: 'ran ls\n', lines: [] });
  assert.deepStrictEqual(terminalOf(done({ text: 'no newline' }), words), { text: 'no newline\n', lines: [] }, 'the next line starts on a line of its own');
  assert.deepStrictEqual(terminalOf(done({ text: '', exit: 3 }), words), { text: '', lines: ['exit code 3'] });
  assert.deepStrictEqual(terminalOf(done({ text: 'half\n', exit: 124, timedOut: true }), words), { text: 'half\n', lines: ['stopped: it took longer than 90 seconds'] });
  assert.deepStrictEqual(terminalOf(done({ text: 'a lot\n', clipped: true, left: 2, hidden: 1, binary: true }), words),
    { text: 'a lot\n', lines: ['the output was cut off on the device', '2 programs it started are still running on “Desk”', '1 value hidden on the device', 'What it printed is not all text'] });
  // Not run: the words under the step of a model's command, which say why without naming more than the terminal does.
  assert.deepStrictEqual(terminalOf({ status: 'denied', decision: null }, words), { text: '', lines: ['You did not allow it on the device'] });
  assert.deepStrictEqual(terminalOf({ status: 'refused', reason: 'off' }, words), { text: '', lines: ['Running commands is off on that device'] });
  assert.deepStrictEqual(terminalOf({ status: 'timeout' }, words), { text: '', lines: ['Nobody answered the question on the device'] });
  assert.deepStrictEqual(terminalOf({ status: 'offline', seen: 5 }, words), { text: '', lines: ['Not connected to Sleutel (last seen at 5)'] });
  assert.deepStrictEqual(terminalOf({ status: 'refused', reason: 'paused-all' }, words), { text: '', lines: ['All your paired devices are paused in Sleutel\'s settings'] });
  assert.deepStrictEqual(terminalOf({ status: 'refused', reason: 'refused-by-os', os: 'linux', words: 'the portal said no' }, words), { text: '', lines: ['Refused by the desktop: the portal said no'] });
  assert.deepStrictEqual(terminalOf({ status: 'stopped' }, words), { text: '', lines: ['Stopped on the device'] });
  assert.deepStrictEqual(terminalOf(null, words), { text: '', lines: ['The device did not run it'] }, 'an answer it cannot read');
});

/* ---- Stop, and an answer cut off on its way (design device-control 1.10; IMPROVE1 note 4) ---- */
// The real run.js against a server of this test, reached through globalThis.fetch as the page reaches /api/paired/.
// route(req, body, res) answers each request; what the page sent is kept in order (route and JSON body). A stop by
// reference that an earlier test's server could no longer take is sent again by run.js (IMPROVE3 note 14) to whichever
// server is there: one that names no act of this server is answered and left out of what it saw.
async function relay(t, route) {
  const http = require('http'), seen = [], refs = new Set();
  const server = http.createServer((req, res) => {
    let text = '';
    req.on('data', c => { text += c; });
    req.on('end', () => {
      const body = JSON.parse(text || '{}'), name = req.url.replace('/api/paired/', '');
      if (name === 'act' && typeof body.ref === 'string') refs.add(body.ref);
      if (name === 'stop' && Array.isArray(body.refs) && body.refs.length && !body.refs.some(r => refs.has(r))) return json(res, { ok: true, stopped: 0 });
      seen.push({ route: name, body });
      route(req.url.replace('/api/paired/', ''), body, res);
    });
  });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`, real = globalThis.fetch;
  globalThis.fetch = (u, o) => real(base + u, o);
  t.after(() => { globalThis.fetch = real; server.closeAllConnections(); server.close(); });
  return seen;
}
const json = (res, v, status = 200) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(v)); };
const until = async (fn, what, ms = 5000) => { for (const end = Date.now() + ms; !fn();) { if (Date.now() > end) throw new Error('waited in vain for ' + what); await new Promise(r => setTimeout(r, 10)); } };
const BATCH = { do: 'batch', steps: [{ do: 'left_click', coordinate: [1, 1] }, { do: 'screenshot' }] };
const REF = /^[0-9a-f]{24}$/;

test('a Stop while the answer of the device comes in is a Stop of a job the device had: AbortError, started, and /stop names the job and the reference of the act', async t => {
  const { actOnDevice } = await load();
  let half;
  const seen = await relay(t, (route, body, res) => {
    if (route === 'act') return json(res, { job: 'j-1', state: 'running' });
    if (route === 'wait') {
      // The batch is done on the device: its result, with a screenshot, comes slowly.
      res.writeHead(200, { 'content-type': 'application/json' });
      res.write('{"done":{"status":"done","steps":[{"status":"done"},{"status":"done","image":{"type":"image/png","data":"' + 'A'.repeat(200000));
      half = true;
      return;
    }
    if (route === 'stop') return json(res, { ok: true, stopped: 1 });
    json(res, {}, 404);
  });
  const ctl = new AbortController(), states = [];
  const run = actOnDevice({ id: 'pd-1' }, { chat: { id: 'c1', title: 't' }, job: BATCH }, ctl.signal, s => states.push(s));
  await until(() => half, 'the head of the answer');
  await new Promise(r => setTimeout(r, 100));
  ctl.abort();
  const err = await run.then(() => null, e => e);
  assert.ok(err, 'it rejects');
  assert.strictEqual(err.name, 'AbortError', `${err.name}: ${err.message}`);
  assert.strictEqual(err.started, true, 'the device had the job');
  assert.deepStrictEqual(states, ['running']);
  await until(() => seen.some(s => s.route === 'stop'), 'the /stop');
  const ref = seen[0].body.ref, stop = seen.find(s => s.route === 'stop');
  assert.match(ref, REF, 'the act carries a reference of 24 hex characters');
  assert.deepStrictEqual(stop.body, { jobs: ['j-1'], refs: [ref] });
  assert.deepStrictEqual(seen.map(s => s.route), ['act', 'wait', 'stop']);
});

test('an answer of the device cut off on its way, without a Stop, may have been done: lost and started, never "the Sleutel server answered 200"', async t => {
  const { actOnDevice } = await load();
  const seen = await relay(t, (route, body, res) => {
    if (route === 'act') return json(res, { job: 'j-2', state: 'running' });
    if (route === 'wait') {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.write('{"done":{"status":"done","output":{"text":"half of it');
      setTimeout(() => res.destroy(), 50);
      return;
    }
    json(res, { ok: true });
  });
  const err = await actOnDevice({ id: 'pd-1' }, { chat: { id: 'c1', title: 't' }, job: { do: 'run', command: 'ls', timeout: 60 } }, new AbortController().signal).then(() => null, e => e);
  assert.ok(err, 'it rejects');
  assert.notStrictEqual(err.name, 'AbortError');
  assert.strictEqual(err.lost, true, `${err.name}: ${err.message}`);
  assert.strictEqual(err.started, true);
  assert.strictEqual(err.message, 'its answer came back cut off');
  assert.doesNotMatch(err.message, /answered 200/);
  assert.deepStrictEqual(seen.map(s => s.route), ['act', 'wait'], 'nothing is stopped: the page does not know how it went');
});

// A page of nginx or Cloudflare (no JSON) in the place of the answer of a job the page knew: it may have been done. On
// the act itself, a page of 500 or more may come after the API had the act and the device the job (nginx's 502 when the
// API restarted under it, Cloudflare's 520 or 524): it is stopped there by the reference of the act and may have run, as
// an act whose connection broke (IMPROVE2 note 8). Changed on purpose: until IMPROVE2 it said 'the Sleutel server
// answered 502', so the model was told it was not done and could run it again. Cloudflare's 521, 523, 525 and 526 say
// it never reached the server, and a page under 500 (a limit of nginx, a sign-in in front of it) comes before the API:
// those say what came back, and stop nothing. Changed on purpose in the IMPROVE3 part 4 fix round: they said 'the
// Sleutel server answered 521', and now say it in the words of the rest of the page (core/server.js serverWords).
test('a page of nginx in the place of the answer of a job the page knew may have been done too; on the act a page of 500 or more is stopped by the reference and may have run; a page that never reached the server says what came back', async t => {
  const { actOnDevice } = await load();
  let waitWith = 502, actWith = 502;
  const seen = await relay(t, (route, body, res) => {
    if (route === 'act' && body.job.command === 'first') { res.writeHead(actWith, { 'content-type': 'text/html' }); return res.end('<html><body>Bad Gateway</body></html>'); }
    if (route === 'act') return json(res, { job: 'j-3', state: 'asking' });
    if (route === 'wait') { res.writeHead(waitWith, { 'content-type': 'text/html' }); return res.end('<html><body>Bad Gateway</body></html>'); }
    json(res, { ok: true, stopped: 1 });
  });
  const go = command => actOnDevice({ id: 'pd-1' }, { chat: { id: 'c1', title: 't' }, job: { do: 'run', command, timeout: 60 } }, new AbortController().signal).then(() => null, e => e);
  for (const code of [502, 520, 524]) {
    actWith = code;
    const from = seen.length;
    const before = await go('first');
    assert.deepStrictEqual([before.lost, before.started, before.message], [true, true, `the Sleutel server answered ${code} while the command was being sent`], `${code}: the API and the device may have had it`);
    await until(() => seen.slice(from).some(s => s.route === 'stop'), `the /stop after a ${code}`);
    const act = seen.slice(from).find(s => s.route === 'act'), stop = seen.slice(from).find(s => s.route === 'stop');
    assert.deepStrictEqual(stop.body, { jobs: [], refs: [act.body.ref] }, 'stopped by the reference the act carried');
  }
  for (const code of [521, 523, 525, 526, 429, 413]) {
    actWith = code;
    const from = seen.length;
    const never = await go('first');
    assert.strictEqual(never.message, `the Sleutel server did not answer properly (error ${code})`);
    assert.ok(!never.lost && !never.started, `${code}: it never reached the API`);
    await new Promise(r => setTimeout(r, 100));
    assert.deepStrictEqual(seen.slice(from).map(s => s.route), ['act'], `${code}: nothing is stopped`);
  }
  const known = await go('second');
  assert.strictEqual(known.lost, true);
  assert.strictEqual(known.started, true);
  waitWith = 404;
  assert.strictEqual((await go('third')).lost, true, 'any page that is not the server\'s answer');
});

test('a Stop before the act was answered stops by the reference the act carried, and says the device did not have it', async t => {
  const { actOnDevice } = await load();
  const seen = await relay(t, (route, body, res) => {
    if (route === 'act') return;                                  // the server holds the act (its 2 seconds)
    json(res, { ok: true, stopped: 0 });
  });
  const ctl = new AbortController();
  const run = actOnDevice({ id: 'pd-1' }, { chat: { id: 'c1', title: 't' }, job: { do: 'run', command: 'ls', timeout: 60 } }, ctl.signal);
  await until(() => seen.length === 1, 'the act');
  ctl.abort();
  const err = await run.then(() => null, e => e);
  assert.strictEqual(err && err.name, 'AbortError');
  assert.strictEqual(err.started, false, 'not known to have reached the device');
  await until(() => seen.some(s => s.route === 'stop'), 'the /stop');
  assert.deepStrictEqual(seen.find(s => s.route === 'stop').body, { jobs: [], refs: [seen[0].body.ref] });
  assert.match(seen[0].body.ref, REF);
  // Every act has a reference of its own.
  const ctl2 = new AbortController();
  const again = actOnDevice({ id: 'pd-1' }, { chat: { id: 'c1', title: 't' }, job: { do: 'run', command: 'ls', timeout: 60 } }, ctl2.signal);
  await until(() => seen.filter(s => s.route === 'act').length === 2, 'a second act');
  ctl2.abort();
  await again.catch(() => {});
  const refs = seen.filter(s => s.route === 'act').map(s => s.body.ref);
  assert.match(refs[1], REF);
  assert.notStrictEqual(refs[1], refs[0]);
});

// The connection breaks before any answer of /wait came (a reset, Wi-Fi that switches, the API that restarts without
// nginx): the page knew the job, which the device may have had and run, so it may have been done, never "could not be
// sent". An act whose connection broke before its answer, while the browser was online, may have reached the server
// and the device too (IMPROVE2 note 8, recent-1): it is stopped there by its reference, as a Stop does, and said to have
// maybe run. Changed on purpose: until IMPROVE2 it said 'the Sleutel server could not be reached' and stopped nothing.
// Offline when it went, nothing left the device: it says so, and nothing is stopped. Changed on purpose in the IMPROVE3
// part 4 fix round: it said 'the Sleutel server could not be reached', and now says that this device is offline.
test('a /wait of a known job whose connection breaks before its answer may have been done: lost and started; an act whose connection broke is stopped by its reference and may have run; offline it says this device is offline', async t => {
  const { actOnDevice } = await load();
  let breakAct = false;
  const seen = await relay(t, (route, body, res) => {
    if (route === 'act' && breakAct) return res.destroy();
    if (route === 'act') return json(res, { job: 'j-9', state: 'running' });
    if (route === 'wait') return res.destroy();
    json(res, { ok: true, stopped: 1 });
  });
  const go = () => actOnDevice({ id: 'pd-1' }, { chat: { id: 'c1', title: 't' }, job: { do: 'run', command: 'make', timeout: 60 } }, new AbortController().signal).then(() => null, e => e);
  const err = await go();
  assert.ok(err, 'it rejects');
  assert.notStrictEqual(err.name, 'AbortError');
  assert.strictEqual(err.lost, true, `${err.name}: ${err.message}`);
  assert.strictEqual(err.started, true);
  assert.strictEqual(err.message, 'the connection to the Sleutel server broke');
  assert.deepStrictEqual(seen.map(s => s.route), ['act', 'wait']);
  breakAct = true;
  const first = await go();
  assert.ok(first, 'it rejects');
  assert.notStrictEqual(first.name, 'AbortError');
  assert.deepStrictEqual([first.lost, first.started, first.message], [true, true, 'the connection broke while the command was being sent'], 'the server and the device may have had it');
  await until(() => seen.some(s => s.route === 'stop'), 'the /stop by the reference of the act');
  const act = seen.filter(s => s.route === 'act')[1], stop = seen.find(s => s.route === 'stop');
  assert.match(act.body.ref, REF);
  assert.deepStrictEqual(stop.body, { jobs: [], refs: [act.body.ref] }, 'stopped by the reference the act carried');
  // Offline when the act went (the browser says so): nothing left the device, so nothing is stopped and it says so.
  const had = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  Object.defineProperty(globalThis, 'navigator', { value: { onLine: false }, configurable: true, writable: true });
  t.after(() => { delete globalThis.navigator; if (had) Object.defineProperty(globalThis, 'navigator', had); });
  const offline = await go();
  if (had) { delete globalThis.navigator; Object.defineProperty(globalThis, 'navigator', had); }
  assert.strictEqual(offline.message, 'this device is offline');
  assert.ok(!offline.lost && !offline.started, 'nothing left the device');
  await new Promise(r => setTimeout(r, 300));
  assert.deepStrictEqual(seen.map(s => s.route), ['act', 'wait', 'act', 'stop', 'act'], 'no /stop for an act sent while offline');
});

// The server answers a /wait with failed/lost when it no longer knows the job (api/lib/paired.js: the API restarted
// while the device had it, or it heard nothing of the job for LOST_MS). Once the device had asked or begun, the job may
// have run on it: lost and started, never "lost track of it on its way". While it was still waiting for the device, the
// server's answer is passed on as before: the device never had it.
test('a job the server lost track of after the device asked or began may have been done: lost and started; one still queued says what the server said', async t => {
  const { actOnDevice, refusalOf } = await load();
  let state = 'running';
  const seen = await relay(t, (route, body, res) => {
    if (route === 'act') return json(res, { job: 'j-7', state });
    if (route === 'wait') return json(res, { done: { status: 'failed', reason: 'lost' } });
    json(res, { ok: true });
  });
  const go = () => actOnDevice({ id: 'pd-1' }, { chat: { id: 'c1', title: 't' }, job: { do: 'run', command: 'make deploy', timeout: 60 } }, new AbortController().signal).then(r => ({ r }), e => ({ e }));
  for (const s of ['running', 'asking']) {
    state = s;
    const { r, e } = await go();
    assert.ok(e && !r, `${s}: it rejects`);
    assert.notStrictEqual(e.name, 'AbortError');
    assert.deepStrictEqual([e.lost, e.started, e.message], [true, true, 'the Sleutel server lost track of the job after the device had it'], s);
  }
  assert.deepStrictEqual(seen.map(x => x.route), ['act', 'wait', 'act', 'wait'], 'nothing is stopped: the page does not know how it went');
  state = 'queued';
  const { r } = await go();
  assert.deepStrictEqual(r, { status: 'failed', reason: 'lost' }, 'still queued: the device never had it');
  assert.match(refusalOf(r, { name: 'Laptop' }).text, /^Not done: Sleutel lost track of this command on its way to “Laptop”/);
});

/* ---- IMPROVE3 note 14: the stop by the reference of an act is kept until the server has it (recent-4) ---- */
// A stop by reference that fails (its connection breaks too: the Wi-Fi that broke the act is still down, or the API
// restarts) is kept and sent again, when the browser says it is online again and every 5 seconds, until the server
// answers it, or until 62 seconds have passed since the act went (api/lib/paired.js keeps a reference for an act that is
// still on its way for STOP_MS, the act's 2 seconds and a minute): an act that reaches the server later makes no job.
// The browser's 'online' event is played by an event target of this test when Node has none.
function onlineEvents(t) {
  if (typeof globalThis.addEventListener === 'function') return () => globalThis.dispatchEvent(new Event('online'));
  const et = new EventTarget();
  globalThis.addEventListener = et.addEventListener.bind(et); globalThis.removeEventListener = et.removeEventListener.bind(et); globalThis.dispatchEvent = et.dispatchEvent.bind(et);
  t.after(() => { delete globalThis.addEventListener; delete globalThis.removeEventListener; delete globalThis.dispatchEvent; });
  return () => et.dispatchEvent(new Event('online'));
}
const stopsOf = seen => seen.filter(s => s.route === 'stop');

test('a stop by the reference of an act whose connection broke is sent again until the server has it: every 5 seconds, at once when the browser is online again, and for 62 seconds at most', async t => {
  const { actOnDevice } = await load();
  const online = onlineEvents(t);
  let refuse = 1;                                                 // how many /stop to break off before one is answered
  const seen = await relay(t, (route, body, res) => {
    if (route === 'act') return res.destroy();
    if (route === 'stop' && refuse > 0) { refuse--; return res.destroy(); }
    json(res, { ok: true, stopped: 0 });
  });
  const go = () => actOnDevice({ id: 'pd-1' }, { chat: { id: 'c1', title: 't' }, job: { do: 'run', command: 'make', timeout: 60 } }, new AbortController().signal).then(() => null, e => e);
  // The first /stop breaks off too: a second one with the same reference follows within 10 seconds, and the server has it.
  const e = await go();
  assert.deepStrictEqual([e.lost, e.started], [true, true]);
  const ref = seen.find(s => s.route === 'act').body.ref;
  await until(() => stopsOf(seen).length >= 2, 'the /stop sent again', 10000);
  assert.deepStrictEqual(stopsOf(seen).map(s => s.body), [{ jobs: [], refs: [ref] }, { jobs: [], refs: [ref] }], 'the same stop, by the reference of the act');
  await new Promise(r => setTimeout(r, 6000));
  assert.strictEqual(stopsOf(seen).length, 2, 'once the server has it, it is not sent again');
  // Every /stop breaks off: the browser online again sends one at once, before the 5 seconds are up.
  refuse = 1000;
  const from = seen.length;
  const e2 = await go();
  assert.strictEqual(e2.lost, true);
  await until(() => stopsOf(seen.slice(from)).length === 1, 'the first /stop of the second act');
  await new Promise(r => setTimeout(r, 300));
  online();
  await until(() => stopsOf(seen.slice(from)).length === 2, 'the /stop sent when the browser is online again', 2000);
  // 62 seconds after the act went, the server no longer keeps a reference for it: nothing more is sent.
  const real = Date.now, shift = 63000;
  t.mock.method(Date, 'now', () => real.call(Date) + shift);
  const n = stopsOf(seen.slice(from)).length;
  await new Promise(r => setTimeout(r, 6000));
  online();
  await new Promise(r => setTimeout(r, 300));
  assert.strictEqual(stopsOf(seen.slice(from)).length, n, 'no /stop after 62 seconds');
});

test('the stop after a Stop whose /stop fails is sent again the same way', async t => {
  const { actOnDevice } = await load();
  let refuse = 1;
  const seen = await relay(t, (route, body, res) => {
    if (route === 'act') return json(res, { job: 'j-5', state: 'running' });
    if (route === 'wait') return;                                  // the device runs it, and the wait goes on
    if (route === 'stop' && refuse > 0) { refuse--; return res.destroy(); }
    json(res, { ok: true, stopped: 1 });
  });
  const ctl = new AbortController();
  const run = actOnDevice({ id: 'pd-1' }, { chat: { id: 'c1', title: 't' }, job: { do: 'run', command: 'make', timeout: 60 } }, ctl.signal);
  await until(() => seen.some(s => s.route === 'wait'), 'the wait');
  ctl.abort();
  const err = await run.then(() => null, e => e);
  assert.deepStrictEqual([err.name, err.started], ['AbortError', true]);
  await until(() => stopsOf(seen).length >= 2, 'the /stop sent again', 10000);
  const ref = seen[0].body.ref;
  assert.deepStrictEqual(stopsOf(seen).map(s => s.body), [{ jobs: ['j-5'], refs: [ref] }, { jobs: ['j-5'], refs: [ref] }]);
  await new Promise(r => setTimeout(r, 6000));
  assert.strictEqual(stopsOf(seen).length, 2, 'answered: not sent again');
});

// Signed out of this site (IMPROVE3 note 10, recent-1): Cloudflare Access answers the act with a redirect to its sign-in
// page (the browser gives it unfollowed, redirect: 'manual'; Node gives its 302), or the API answers 401 with no type of
// error ('Not signed in through Cloudflare Access'). Nothing reached the Sleutel server: the act rejects with auth and
// the words to sign in from another tab, neither lost nor started, never 'the Sleutel server answered 0', and no /stop.
test('an act answered with the sign-in page, or the API\'s 401, rejects as signed out: neither lost nor started, and no /stop', async t => {
  const { actOnDevice } = await load();
  let how = 'redirect';
  const seen = await relay(t, (route, body, res) => {
    if (route === 'act' && how === 'redirect') { res.writeHead(302, { location: 'http://localhost:9/cdn-cgi/access/login?redirect_url=%2Fapi%2Fpaired%2Fact' }); return res.end(); }
    if (route === 'act') return json(res, { error: 'Not signed in through Cloudflare Access', detail: 'no token' }, 401);
    json(res, { ok: true, stopped: 0 });
  });
  const go = () => actOnDevice({ id: 'pd-1' }, { chat: { id: 'c1', title: 't' }, job: { do: 'run', command: 'ls', timeout: 60 } }, new AbortController().signal).then(() => null, e => e);
  for (const h of ['redirect', '401']) {
    how = h;
    const e = await go();
    assert.ok(e, `${h}: it rejects`);
    assert.strictEqual(e.auth, true, `${h}: ${e.message}`);
    assert.strictEqual(e.message, 'You are signed out of this site. Open this site in another tab to sign in again.');
    assert.ok(!e.lost && !e.started, `${h}: nothing reached the server`);
    assert.doesNotMatch(e.message, /answered \d/);
  }
  await new Promise(r => setTimeout(r, 300));
  assert.deepStrictEqual(seen.map(s => s.route), ['act', 'act'], 'no /stop');
});

/* ---- IMPROVE3 part 4 fix round: a late Stop, the state a Stop came in, and the words of a refused act ---- */
// A Stop pressed long after the act went (a command of a device may take 90 seconds, a model's command its own time
// limit, and the device may wait for its person's answer) is sent to the server as every Stop is, naming the job and
// the reference of the act. The server keeps a stop by reference for 62 seconds from when it has it (api/lib/paired.js
// stopLater), and cancels a job it names whenever: so the page keeps sending a stop it could not deliver for 62 seconds
// from the Stop, not from the act. Before this fix a Stop 62 seconds or more after the act went sent nothing at all.
test('a Stop 70 seconds after the act went still sends /stop naming the job and the reference of the act', async t => {
  const { actOnDevice } = await load();
  const seen = await relay(t, (route, body, res) => {
    if (route === 'act') return json(res, { job: 'j-long', state: 'running' });
    if (route === 'wait') return;                                  // the device runs it, the wait stays open
    json(res, { ok: true, stopped: 1 });
  });
  const real = Date.now, ctl = new AbortController();
  const run = actOnDevice({ id: 'pd-1' }, { chat: { id: 'c1', title: 't' }, job: { do: 'run', command: 'make long', timeout: 600 } }, ctl.signal);
  await until(() => seen.some(s => s.route === 'wait'), 'the wait');
  t.mock.method(Date, 'now', () => real.call(Date) + 70e3);           // the person presses Stop 70 seconds later
  ctl.abort();
  const err = await run.then(() => null, e => e);
  assert.deepStrictEqual([err && err.name, err && err.started], ['AbortError', true]);
  await until(() => stopsOf(seen).length >= 1, 'the /stop of a late Stop');
  assert.deepStrictEqual(stopsOf(seen)[0].body, { jobs: ['j-long'], refs: [seen[0].body.ref] });
});

// What the page knew of the job when the Stop came goes along with the AbortError: 'queued' (on its way, or waiting for
// the device to take it), 'asking' (the device asks its person) or 'running'. The terminal says a Stop while the device
// asked as such (sandbox/terminal.js).
test('a Stop carries the state the job was in: queued, asking or running', async t => {
  const { actOnDevice } = await load();
  let state = 'asking';
  const seen = await relay(t, (route, body, res) => {
    if (route === 'act') return json(res, { job: 'j-ask', state });
    if (route === 'wait') return;
    json(res, { ok: true, stopped: 1 });
  });
  for (const s of ['asking', 'running']) {
    state = s;
    const from = seen.length, ctl = new AbortController();
    const run = actOnDevice({ id: 'pd-1' }, { chat: { id: 'c1', title: 't' }, job: { do: 'run', command: 'ls', timeout: 60 } }, ctl.signal);
    await until(() => seen.slice(from).some(x => x.route === 'wait'), 'the wait');
    ctl.abort();
    const err = await run.then(() => null, e => e);
    assert.deepStrictEqual([err.name, err.state, err.started], ['AbortError', s, true], s);
  }
});

// The sign-in to this site ran out while the page waited for a job the device had (the /wait answered by the sign-in
// page): the device may have run it, so it is lost and started, as before, and it says that the person is signed out
// (signedOut), so that the terminal can say what to do.
test('signed out while waiting for a known job: lost and started, and it says signed out', async t => {
  const { actOnDevice } = await load();
  await relay(t, (route, body, res) => {
    if (route === 'act') return json(res, { job: 'j-out', state: 'running' });
    if (route === 'wait') { res.writeHead(302, { location: 'http://localhost:9/cdn-cgi/access/login' }); return res.end(); }
    json(res, { ok: true, stopped: 0 });
  });
  const e = await actOnDevice({ id: 'pd-1' }, { chat: { id: 'c1', title: 't' }, job: { do: 'run', command: 'make long', timeout: 60 } }, new AbortController().signal).then(() => null, x => x);
  assert.deepStrictEqual([e.lost, e.started, e.signedOut, !!e.auth], [true, true, true, false]);
});

// The words of an act the server refused or did not answer (after 'Sleutel could not send it: ' in a step and the
// terminal, and in what the model is told), as the rest of the page says them (core/server.js serverWords): a refusal
// the server says in a sentence keeps it; a page of nginx or Cloudflare in its place of any status, and its bare words
// of 500 or more ('Server error'), are no proper answer, with the status; its bare words under 500 ('Bad request') a
// refusal, with the status; offline, this device is offline. The
// API's own 500 with no words ('Server error': its listener failed, maybe once the job was queued) may come after the
// device had the job: it is stopped by the reference of the act and may have run, as a page of 500 or more of nginx.
test('the words of an act the server refused or did not answer: its own sentence, else no proper answer, offline the device; a bare 500 may have run', async t => {
  const { actOnDevice } = await load();
  let answer = null;
  const seen = await relay(t, (route, body, res) => {
    if (route === 'act') return answer(res);
    json(res, { ok: true, stopped: 0 });
  });
  const go = () => actOnDevice({ id: 'pd-1' }, { chat: { id: 'c1', title: 't' }, job: { do: 'run', command: 'ls', timeout: 60 } }, new AbortController().signal).then(() => null, e => e);
  const page = status => res => { res.writeHead(status, { 'content-type': 'text/html' }); res.end(`<html><body>${status}</body></html>`); };
  answer = res => json(res, { error: 'Too many actions on your devices in a minute. Wait a moment.' }, 429);
  let e = await go();
  assert.deepStrictEqual([e.message, !!e.lost], ['Too many actions on your devices in a minute. Wait a moment.', false], 'the server\'s own sentence');
  answer = res => json(res, { error: 'Bad request' }, 400);
  e = await go();
  assert.deepStrictEqual([e.message, !!e.lost], ['the Sleutel server refused it (error 400)', false], 'its bare words under 500');
  answer = page(429);
  e = await go();
  assert.deepStrictEqual([e.message, !!e.lost], ['the Sleutel server did not answer properly (error 429)', false], 'a page of nginx\'s rate limit');
  answer = page(521);
  e = await go();
  assert.deepStrictEqual([e.message, !!e.lost], ['the Sleutel server did not answer properly (error 521)', false], 'Cloudflare: it never reached the server');
  const from = seen.length;
  answer = res => json(res, { error: 'Server error' }, 500);
  e = await go();
  assert.deepStrictEqual([e.lost, e.started, e.message], [true, true, 'the Sleutel server answered 500 while the command was being sent'], 'the API\'s bare 500 may come after the job was queued');
  await until(() => stopsOf(seen.slice(from)).length === 1, 'the /stop after a bare 500');
  assert.deepStrictEqual(stopsOf(seen.slice(from))[0].body, { jobs: [], refs: [seen.slice(from).find(s => s.route === 'act').body.ref] });
  // Offline when it went: nothing left this device, and it says so.
  const had = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  Object.defineProperty(globalThis, 'navigator', { value: { onLine: false }, configurable: true, writable: true });
  t.after(() => { delete globalThis.navigator; if (had) Object.defineProperty(globalThis, 'navigator', had); });
  answer = res => res.destroy();
  e = await go();
  if (had) { delete globalThis.navigator; Object.defineProperty(globalThis, 'navigator', had); } else delete globalThis.navigator;
  assert.deepStrictEqual([e.message, !!e.lost], ['this device is offline', false]);
});

// A file of Sleutel out fetched from a device (downloadFromDevice): the fetch of its bytes answered by the sign-in page
// (a redirect, or the API's 401 with no type of error) is a sign-in that ran out, in the words for a place that cannot
// reload (SIGNED_OUT_ELSEWHERE), never 'the Sleutel server answered 302' (or 0 in a browser); a page or the API's bare
// 500 in its place is no proper answer; the server's own sentence is kept.
test('the fetch of a download answered by the sign-in page says signed out; a page or a bare 500 is no proper answer', async t => {
  const { downloadFromDevice } = await load();
  let fetchWith = null;
  await relay(t, (route, body, res) => {
    if (route === 'download') return json(res, { done: { status: 'done', file: { job: 'j-f', name: 'notes.txt' } } });
    if (route === 'fetch') return fetchWith(res);
    json(res, {}, 404);
  });
  const go = () => downloadFromDevice({ id: 'pd-1' }, { chat: { id: 'c1', title: 't' }, folder: 'Docs', path: 'Sleutel out/notes.txt' }, new AbortController().signal).then(v => v, e => ({ threw: e }));
  for (const [what, answer] of [['a redirect', res => { res.writeHead(302, { location: 'http://localhost:9/cdn-cgi/access/login' }); res.end(); }],
    ['the API\'s 401', res => json(res, { error: 'Not signed in through Cloudflare Access', detail: 'no token' }, 401)]]) {
    fetchWith = answer;
    const r = await go();
    assert.ok(r.threw, `${what}: it throws`);
    assert.deepStrictEqual([r.threw.auth, r.threw.message], [true, 'You are signed out of this site. Open this site in another tab to sign in again.'], what);
  }
  fetchWith = res => { res.writeHead(502, { 'content-type': 'text/html' }); res.end('<html>502 Bad Gateway</html>'); };
  assert.deepStrictEqual(await go(), { no: { status: 'failed', words: 'the Sleutel server did not answer properly (error 502)' } });
  fetchWith = res => json(res, { error: 'Server error' }, 500);
  assert.deepStrictEqual(await go(), { no: { status: 'failed', words: 'the Sleutel server did not answer properly (error 500)' } });
  fetchWith = res => json(res, { error: 'This file is no longer on the Sleutel server. Press it again to ask the device for it.' }, 404);
  assert.deepStrictEqual(await go(), { no: { status: 'failed', words: 'This file is no longer on the Sleutel server. Press it again to ask the device for it.' } });
});

// IMPROVE5 (c6): a picture that is no longer on the Sleutel server (its answer came more than a minute after the result
// was first given to the page: api/lib/paired.js keeps only its type and size, gone: true) is said as such, never as a
// picture the device did not send.
test('a screenshot or a closer look whose picture is no longer on the Sleutel server says so, and asks for a new screenshot', async () => {
  const { screenOutcomes } = await load();
  const CTX = { name: 'Laptop', shown: 'My laptop', toolset: false, at: t => `T${t}` };
  const gone = { type: 'image/jpeg', w: 1456, h: 819, gone: true };
  const want = { text: 'Not done: the screenshot from “Laptop” is no longer on the Sleutel server, as its answer came too late. Take a new screenshot.', error: true, picture: null,
    label: 'No picture from “My laptop”', line: 'The picture was no longer on the Sleutel server' };
  const [shot] = screenOutcomes([{ action: 'screenshot', kind: 'screen' }], { status: 'done', decision: 'once', image: gone }, CTX);
  assert.deepStrictEqual(shot, want);
  const [, zoom] = screenOutcomes([{ action: 'left_click', kind: 'input', coordinate: [1, 1] }, { action: 'zoom', kind: 'screen', region: [0, 0, 400, 300] }],
    { status: 'done', decision: 'once', steps: [{ status: 'done' }, { status: 'done', image: { ...gone, w: 800, h: 600 } }] }, CTX);
  assert.deepStrictEqual(zoom, want, 'a closer look the same way');
  const [none] = screenOutcomes([{ action: 'screenshot', kind: 'screen' }], { status: 'done', decision: 'once' }, CTX);
  assert.strictEqual(none.text, 'Not done: the device “Laptop” sent no picture. Take a new screenshot.', 'a picture the device never sent is said as before');
});
