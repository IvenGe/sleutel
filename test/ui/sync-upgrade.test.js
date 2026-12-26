'use strict';
// The update from today's page and server to Release 1, and the way back (SYNC-DESIGN 9.7, 7.1, 7.3, 7.6, 7.7 and
// 10.1 step 2): what a browser holds of today's page is never lost or put over newer work on the server, today's page
// that stays open next to the new one has its work merged, a server put back from a backup gets the newer text again,
// two copies of one tab keep their own ids, and today's page opened again on what this page wrote loses nothing.
//   SLEUTEL_RUNNER_URL=http://127.0.0.1:18790 SLEUTEL_RUNNER_TOKEN=test node --test test/ui/sync-upgrade.test.js
//
// Today's code is main before the sync work (TODAY below: its page and its API, taken with git archive, or the folder
// SYNC_TODAY_REPO names). "This page" is the checkout the test runs (probe.repoUnderTest(): SYNC_REPO, else this one).
// Most tests here need a Sleutel whose server and page change under the browser, as an update or a way back changes
// them: site() below keeps the page's address (so every browser keeps its storage) and the data folder, and swaps the
// API and the page server. U3 and U12 run on a Sleutel of stack() (test/ui/lib.js), with today's page served next to it.
//
// Seen failing against OLD (SYNC_REPO=<OLD>, today's page and server before and after the "update", step G1), each for
// its finding's reason:
//   'U1, notes newer than the list' with "nothing is deleted on the server" for chat-new-1 to 3: today's page started
//   from the list it had kept and deleted the chats made since (stale-cache-deletes).
//   'U1, shortened copies' with "the line written offline is still here": today's start took the server's copy over the
//   shortened one (slim-copy-overwrites-edits); and the chat written offline, kept marked shortened, is never sent by
//   today's page (an earlier form of the test waited for both on the server in vain).
//   'U1, with a vault' with "nothing is deleted on the server" for vault-new: the same delete, from an encrypted copy that
//   could no longer be written (in a second run it stopped earlier: "waited for the offline chat on the server").
//   'U7' with "nothing else is deleted on the server" for month-new: back after four months, today's page deleted what
//   its storage had not kept.
//   'U11' with "waited for the newer text of the first chat back on the server": today's page never sends a text again
//   that the server once acknowledged, so the server put back from a backup keeps the older copy.
//   'U12' with "waited for both lines on the server": the copy's upload replaced the first tab's line (today's rule that
//   the newer edit wins the whole chat).
//   'U3' with "waited for both versions on the server": today's server took the old tab's upload whole, over this page's
//   newer line (a second run stopped at its first step, the old tab's chats on the server).
// On this branch the tests passed at once but for 'U1, shortened copies', which failed with "waited for the line and the
// new chat on the server" before the cure of step G1 (core/sync.js fetchSome: a chat the server holds no record of goes up
// on revision 0; the unit test 'the engine: a shortened copy the server holds no record of ...' of
// test/unit/sync-p1.test.js). The way back cannot fail against OLD for a finding (there it is today's code both ways): it
// guards what this page writes. Its second test, after this page's storage filled up, failed on this branch before the
// second cure of step G1 (core/sync.js saveMeta), with "nothing is deleted on the server" for full-new.
const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs'), os = require('os'), path = require('path'), http = require('http'), { execFileSync } = require('child_process');
const { stack, open, done, sleep, ROOT } = require('./lib');
const mock = require('../mock/server');
const { startApi, EMAIL } = require('../helpers/api-proc');
const probe = require('./sync-probe');

const UNDER = probe.repoUnderTest();
// Today's code: main before the server part of Release 1 and this page (OLD of the package). A commit, so that it keeps
// meaning "the version before" once this is merged.
const TODAY_REF = 'ddbf28d';
let todayDir = '';
function today() {
  if (process.env.SYNC_TODAY_REPO) return path.resolve(process.env.SYNC_TODAY_REPO);
  if (todayDir) return todayDir;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sleutel-today-'));
  const tar = execFileSync('git', ['-C', ROOT, 'archive', '--format=tar', TODAY_REF, 'index.html', 'web', 'api'], { maxBuffer: 512 * 1024 * 1024 });
  execFileSync('tar', ['-x', '-C', dir], { input: tar });
  process.on('exit', () => { try { fs.rmSync(dir, { recursive: true, force: true }); } catch {} });
  return (todayDir = dir);
}
const NO_TODAY = (() => {
  if (process.env.SYNC_TODAY_REPO) return fs.existsSync(path.join(process.env.SYNC_TODAY_REPO, 'api', 'server.js')) ? '' : 'SYNC_TODAY_REPO holds no api/server.js';
  try { execFileSync('git', ['-C', ROOT, 'cat-file', '-e', TODAY_REF + ':api/server.js'], { stdio: 'ignore' }); return ''; }
  catch { return `today's code (${TODAY_REF}) is not in this checkout (git, or that commit, is missing)`; }
})();
const needsToday = { skip: NO_TODAY || false };

let shared = null;
after(async () => { if (shared) await shared.stop().catch(() => {}); await done(); });

/* ================= a Sleutel whose server and page change under the browser ================= */

// A relay on a port of its own: /api/ goes to whichever API runs now, and 502 while none does (as nginx answers then).
function relay() {
  let to = 0;
  const server = http.createServer((req, res) => {
    const down = () => { if (!res.headersSent) { res.writeHead(502, { 'content-type': 'application/json' }); res.end('{"error":"The Sleutel API is not running."}'); } else res.destroy(); };
    if (!to) return down();
    const up = http.request({ host: '127.0.0.1', port: to, path: req.url, method: req.method, headers: req.headers, agent: false }, r => { res.writeHead(r.statusCode, r.headers); r.pipe(res); });
    up.on('error', down);
    res.on('close', () => { if (!res.writableEnded) up.destroy(); });
    req.pipe(up);
  });
  return new Promise((resolve, reject) => {
    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => resolve({ port: server.address().port, to: p => { to = p; },
      close: () => new Promise(d => { server.closeAllConnections(); server.close(() => d()); }) }));
  });
}
// A clock that runs as the real one but ahead by what the test sets (ms), for every API started with it: the API reads
// the offset from a file at each reading of the clock.
function aheadClock() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sleutel-clock-')), file = path.join(dir, 'ahead'), script = path.join(dir, 'clock.js');
  fs.writeFileSync(script, `'use strict';
const fs = require('fs'), Real = Date, file = process.env.SLEUTEL_TEST_CLOCK;
const now = () => { let o = 0; try { o = +fs.readFileSync(file, 'utf8') || 0; } catch {} return Real.now() + o; };
globalThis.Date = class extends Real { constructor(...a) { if (a.length) super(...a); else super(now()); } static now() { return now(); } };
`);
  const set = ms => { fs.writeFileSync(file + '.new', String(ms)); fs.renameSync(file + '.new', file); return ms; };
  set(0);
  return { file, script, set, remove: () => fs.rmSync(dir, { recursive: true, force: true }) };
}
// The Sleutel: the API of server (a checkout) on a data folder of its own and the page of page, served at one address
// with the pretend models (test/mock/server.js). update({server, page}) stops the API and starts that checkout's on the
// same folder, and serves the other page at the same address; stopApi() and startApi() stop and start it (a backup
// can be put back in between). With clock (aheadClock()) the API reads that clock.
async function site({ server, page, clock }) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sleutel-up-')), r = await relay();
  let web = await mock.start({ repo: page, apiPort: r.port });
  const webPort = web.port, url = web.url;
  const env = { DEV_EMAIL: EMAIL, BASE_ANTHROPIC: url + 'anthropic/v1', BASE_OPENAI: url + 'openai/v1', BASE_DEEPSEEK: url + 'deepseek', SITE_ANTHROPIC_KEY: 'site-key-for-tests' };
  const begin = repo => startApi({ server: path.join(repo, 'api', 'server.js'), dir, env, clock });
  let api = await begin(server);
  r.to(api.port);
  const devices = [];
  return {
    url, apiPort: r.port, dataDir: dir, email: EMAIL, devices, clock,
    get api() { return api; },
    async update({ server: s, page: p }) {
      if (s) { r.to(0); await api.stop(); api = await begin(s); r.to(api.port); }
      if (p) { await web.close(); web = await mock.start({ repo: p, apiPort: r.port, port: webPort }); }
    },
    async stopApi() { r.to(0); await api.stop(); },
    async startApi() { await api.start(); r.to(api.port); },
    async stop() {
      for (const d of devices) await d.ctx.close().catch(() => {});
      await web.close().catch(() => {}); await api.stop().catch(() => {}); await r.close();
      fs.rmSync(dir, { recursive: true, force: true });
      if (clock) clock.remove();
    },
  };
}
async function withSite(opts, fn) { const s = await site(opts); try { return await fn(s); } finally { await s.stop(); } }

// A device: a browser of its own (open() of lib.js), whose tab can be closed and opened again with the storage kept
// (reopen), as a person closes the browser before an update and opens it after. A question the page asks before the tab
// closes is answered Leave.
function watch(d, page) {
  page.on('pageerror', e => d.errors.push(e.message));
  page.on('dialog', x => x.accept().catch(() => {}));
}
async function device(s, opts) {
  const ui = await open(s, opts), d = { ui, ctx: ui.ctx, page: ui.page, url: s.url, errors: [] };
  d.sl = (fn, arg) => d.page.evaluate(fn, arg);
  watch(d, d.page);
  if (s.devices) s.devices.push(d);
  return d;
}
const fresh = async page => {      // signed in, and the settings came from the server (as open() waits for it)
  for (const end = Date.now() + 60000; ;) {
    try { await page.waitForFunction(() => window.__sl && window.__sl.sync && window.__sl.sync.fresh(), null, { timeout: 3000 }); return; }
    catch (e) { if (Date.now() > end) throw new Error('the page did not get in sync with the server: ' + e.message.split('\n')[0]); }
  }
};
// The page runs as if the clock were ahead by ms (a device that comes back after months).
function aheadInPage(ms) {
  const Real = Date;
  globalThis.Date = class extends Real { constructor(...a) { if (a.length) super(...a); else super(Real.now() + ms); } static now() { return Real.now() + ms; } };
}
async function reopen(d, { locked = false, ahead = 0 } = {}) {
  await d.page.close().catch(() => {});
  const page = await d.ctx.newPage();
  watch(d, page);
  if (ahead) await page.addInitScript(aheadInPage, ahead);
  d.page = page;
  await page.goto(d.url);
  if (locked) await page.waitForFunction(() => !!document.getElementById('unlock') && document.getElementById('unlock').open, null, { timeout: 30000 });
  else await fresh(page);
}
const closeTab = d => d.page.close().catch(() => {});

/* ================= what the tests share ================= */

async function until(what, fn, ms = 30000) {
  for (const end = Date.now() + ms; ;) { const v = await fn(); if (v) return v; if (Date.now() > end) throw new Error('waited for ' + what); await sleep(200); }
}
const round = d => d.sl(async () => { await window.__sl.sync.pull(); await window.__sl.sync.push(); });
// A few rounds a moment apart, so that whatever the page sends by itself has gone out.
const settle = async d => { for (let i = 0; i < 3; i++) { await round(d); await sleep(1000); } };
// The pull the page makes by itself every half minute, after what it sent: the tab then closes with nothing on its way.
const lastPull = async d => { await round(d); await d.sl(() => window.__sl.sync.pull()); await sleep(1000); };
const text = t => [{ type: 'text', text: t }];
const words = n => 'The quick brown fox jumps over the lazy dog. '.repeat(Math.ceil(n / 45)).slice(0, n);
const chat = (id, title, said, at = Date.now()) => ({ id, title, pinned: false, createdAt: at, updatedAt: at, titled: true,
  messages: [{ role: 'user', content: text(said) }, { role: 'assistant', content: text('Noted.'), provider: 'anthropic', model: 'claude-haiku-5-5' }] });
const photoChat = (id, title, n) => ({ id, title, pinned: false, createdAt: Date.now(), updatedAt: Date.now(), titled: true,
  messages: [{ role: 'user', content: [{ type: 'image', fileName: id + '.jpg', source: { type: 'base64', media_type: 'image/jpeg', data: Buffer.alloc(Math.round(n * 0.75), 7).toString('base64') } },
    { type: 'text', text: 'What is on this photo?' }] }, { role: 'assistant', content: text('A photo.'), provider: 'anthropic', model: 'claude-haiku-5-5' }] });
const addOn = (d, ...chats) => d.sl(list => { const sl = window.__sl; sl.app.chats.unshift(...list); sl.saveChats(); sl.renderAll(); }, chats);
// A question of the person in chat id, written here (as typing it does; no answer comes, so nothing else changes).
const lineOn = (d, id, line) => d.sl(([id, line]) => {
  const sl = window.__sl, c = sl.app.chats.find(x => x.id === id);
  c.messages.push({ role: 'user', content: [{ type: 'text', text: line }] }); c.updatedAt = Date.now(); sl.saveChats(); sl.renderAll();
}, [id, line]);
const hereOn = d => d.sl(() => window.__sl.app.chats.filter(c => !c.private).map(c => ({ id: c.id, n: c.messages.length, slim: !!c._slim, text: JSON.stringify(c.messages) })));
const holds = (d, id) => d.sl(id => window.__sl.app.chats.some(c => c.id === id), id);
// What this browser keeps of the chats (today's key and this page's are the same): id, and whether it is shortened.
const storedOn = d => d.page.evaluate(() => {
  const k = Object.keys(localStorage).find(x => /\.chats\.v1$/.test(x)), v = k ? JSON.parse(localStorage.getItem(k)) : [];
  return v.map(c => ({ id: c.id, slim: !!c._slim, text: JSON.stringify(c.messages) }));
});
// The storage of this browser as full as it gets, but for leave characters (a key of the test's own).
const fillUp = (d, leave) => d.page.evaluate(leave => {
  localStorage.removeItem('zz-test-filler');
  let lo = 0, hi = 12e6;
  while (hi - lo > 1000) { const mid = Math.floor((lo + hi) / 2); try { localStorage.setItem('zz-test-filler', 'x'.repeat(mid)); lo = mid; } catch { hi = mid; } }
  localStorage.setItem('zz-test-filler', 'x'.repeat(Math.max(0, lo - leave)));
  return lo;
}, leave);
const noFileStore = d => d.ctx.route(/\/api\/files/, r => r.abort());
// The server as a device of Release 1 reads it (or today's server, as today's page reads it: sync-probe.js).
const deletedOn = async s => (await probe.serverCopy(s)).deleted.map(([id]) => id);
const serverChat = async (s, id) => probe.chatOnServer(s, id);
const serverText = async (s, id) => JSON.stringify(await serverChat(s, id));
const onServerAll = async (s, ids) => { const c = await probe.serverCopy(s); return ids.every(id => c.chats.some(x => x.id === id)); };
const photoOf = c => { const b = c && c.messages[0].content.find(x => x.type === 'image'); return b && b.source ? b.source.data.length : 0; };
const noErrors = d => assert.deepEqual(d.errors, [], 'the page threw no error');
// Encryption, as a person turns it on (Settings › Security: the passphrase twice, then Encrypt), on today's page and on
// this one; and the passphrase given when Sleutel is locked. Every value is made up.
const PASS = 'correct horse battery staple';
const toastIs = (d, re, ms = 20000) => d.page.waitForFunction(src => new RegExp(src).test(document.getElementById('toast').textContent), re.source, { timeout: ms });
async function encrypt(d, pass = PASS) {
  await d.sl(() => window.__sl.openSettingsTab('security'));
  await d.page.click('#lockRow button.btn-primary');
  await d.page.fill('#ed-p1', pass); await d.page.fill('#ed-p2', pass);
  await d.page.evaluate(() => { document.getElementById('toast').textContent = ''; });
  await d.page.click('#edSave');
}
const closeSettings = d => d.page.evaluate(() => { const x = document.getElementById('settings'); if (x.open) x.close(); });
async function unlock(d, pass = PASS) {
  await d.page.waitForFunction(() => !!document.getElementById('unlock') && document.getElementById('unlock').open, null, { timeout: 30000 });
  await d.page.fill('#ulPass', pass); await d.page.click('#ulGo');
  await d.page.waitForFunction(() => !document.getElementById('unlock').open, null, { timeout: 20000 });
}
const serverLock = async s => { const x = await probe.settingsOnServer(s); return x && x.lock && x.lock.salt ? x.lock.salt : ''; };
// A chat as the server keeps it, opened with the passphrase when it is sealed (with the page's own sealing).
const sealing = () => import(require('url').pathToFileURL(path.join(UNDER, 'web', 'app', 'core', 'seal.js')).href);
async function openedOnServer(s, id, pass = PASS) {
  const c = await serverChat(s, id);
  if (!c || !c.enc) return c;
  const seal = await sealing(), salt = await serverLock(s);
  return seal.unseal(c.enc, await seal.deriveKey(pass, salt));
}
// What the encrypted copy of this browser holds, opened with the passphrase: the ids of its chats (null: none, or it
// does not open).
async function vaultIds(d, pass = PASS) {
  const [raw, salt] = await d.sl(() => [localStorage.getItem(Object.keys(localStorage).find(k => /\.vault\.v1$/.test(k)) || ''), window.__sl.S.lock ? window.__sl.S.lock.salt : '']);
  if (!raw || !salt) return null;
  try { const seal = await sealing(), v = await seal.unseal(JSON.parse(raw), await seal.deriveKey(pass, salt)); return (v.chats || []).map(c => c.id).sort(); } catch { return null; }
}

/* ================= U1: storage as today's page leaves it, then this page ================= */


test('U1, notes newer than the list: today\'s page stopped storing the chats while three new ones and a later message went up; after the update nothing is deleted on the server and every chat is here again', needsToday, async () => {
  await withSite({ server: today(), page: today() }, async s => {
    const a = await device(s);
    const old = ['chat-old-1', 'chat-old-2', 'chat-old-3'], made = ['chat-new-1', 'chat-new-2', 'chat-new-3'];
    await addOn(a, ...old.map(id => chat(id, 'Old ' + id, words(50000))));
    await until('the old chats on the server', async () => { await round(a); return onServerAll(s, old); });
    // The storage fills up (as when its quota is taken by much text): today's page writes the chats no more, but its
    // notes, which are small, still go in.
    await fillUp(a, 120000);
    await addOn(a, ...made.map(id => chat(id, 'New ' + id, words(60000))));
    await lineOn(a, 'chat-old-1', 'A LATER MESSAGE');
    await until('everything on the server', async () => { await round(a); return (await onServerAll(s, [...old, ...made])) && (await serverText(s, 'chat-old-1')).includes('A LATER MESSAGE'); });
    assert.deepEqual((await storedOn(a)).map(c => c.id).sort(), old, 'the browser keeps the list as it was before it filled up');
    await lastPull(a);
    await closeTab(a);
    // The update: the server first, then the page; the browser is opened again.
    await s.update({ server: UNDER, page: UNDER });
    await reopen(a);
    await settle(a);
    assert.deepEqual((await deletedOn(s)).filter(id => /^chat-/.test(id)), [], 'nothing is deleted on the server');
    const c = await probe.serverCopy(s);
    assert.deepEqual(c.chats.map(x => x.id).filter(id => /^chat-(old|new)/.test(id)).sort(), [...made, ...old].sort());
    assert.ok((await serverText(s, 'chat-old-1')).includes('A LATER MESSAGE'), 'the older copy did not go up over the newer one');
    const here = await hereOn(a);
    assert.deepEqual(here.map(x => x.id).filter(id => /^chat-(old|new)/.test(id)).sort(), [...made, ...old].sort(), 'every chat is here again');
    assert.ok(here.find(x => x.id === 'chat-old-1').text.includes('A LATER MESSAGE'));
    noErrors(a);
  });
});

test('U1, shortened copies: today\'s page kept the photos\' chats without their photos and wrote on one offline, and a new chat; after the update the line and the new chat go up, and the photos stay whole on the server', needsToday, async () => {
  await withSite({ server: today(), page: today() }, async s => {
    const b = await device(s);
    await noFileStore(b);           // the file store of the server is out of reach: the photos stay in the chats
    const ids = ['photo-one', 'photo-two'];
    const seed = probe.asDevice(s, 'seed');
    for (const id of ids) await seed.put(photoChat(id, 'Photos ' + id, 2.8e6));
    await until('both chats here', async () => { await round(b); return (await hereOn(b)).filter(c => ids.includes(c.id)).length === 2; });
    assert.deepEqual((await storedOn(b)).filter(c => ids.includes(c.id)).map(c => c.slim), [true, true], 'today\'s page keeps both shortened: they do not fit whole');
    await lastPull(b);
    // Offline now: a question on the first photo and a new chat, kept shortened in this browser, never sent.
    const offline = r => r.abort();
    await b.ctx.route(/\/api\//, offline);
    await lineOn(b, 'photo-one', 'B OFFLINE LINE');
    await addOn(b, chat('chat-offline', 'Written offline', 'WRITTEN OFFLINE'));
    await sleep(500);
    const kept = await storedOn(b);
    assert.ok(kept.find(c => c.id === 'photo-one').text.includes('B OFFLINE LINE') && kept.some(c => c.id === 'chat-offline'), 'the browser keeps both');
    // Meanwhile another device writes on the second photo's chat.
    await probe.asDevice(s, 'phone').editChat('photo-two', c => { c.messages.push({ role: 'user', content: text('PHONE LATER') }); c.updatedAt = Date.now(); });
    await closeTab(b);
    await s.update({ server: UNDER, page: UNDER });
    await b.ctx.unroute(/\/api\//, offline);
    await reopen(b);
    await settle(b);
    assert.ok((await hereOn(b)).find(c => c.id === 'photo-one').text.includes('B OFFLINE LINE'), 'the line written offline is still here');
    await until('the line written offline on the server', async () => { await round(b); return (await serverText(s, 'photo-one')).includes('B OFFLINE LINE'); }, 30000);
    await until('the chat written offline on the server', async () => { await round(b); return !!(await serverChat(s, 'chat-offline')); }, 30000);
    await settle(b);
    assert.deepEqual(await deletedOn(s), [], 'nothing is deleted on the server');
    for (const id of ids) assert.ok(photoOf(await serverChat(s, id)) > 2e6, `the photo of ${id} is whole on the server`);
    assert.ok((await serverText(s, 'photo-two')).includes('PHONE LATER'), 'the copy kept here did not go up over the newer one');
    const here = await hereOn(b);
    assert.ok(here.find(c => c.id === 'photo-one').text.includes('B OFFLINE LINE'), 'the line is here');
    assert.ok(here.find(c => c.id === 'photo-two').text.includes('PHONE LATER'), 'and the phone\'s');
    assert.ok(here.some(c => c.id === 'chat-offline'));
    noErrors(b);
  });
});

test('U1, with a vault: today\'s page, encrypted, could no longer write its encrypted copy while a new chat and a later message went up, and another device wrote a chat offline; after the update and the passphrase nothing is deleted and both go up', needsToday, async () => {
  await withSite({ server: today(), page: today() }, async s => {
    const v1 = await device(s), v2 = await device(s);
    const old = ['vault-old-1', 'vault-old-2', 'vault-old-3'];
    await addOn(v1, ...old.map(id => chat(id, 'Sealed ' + id, words(50000))));
    await until('the chats on the server', async () => { await round(v1); return onServerAll(s, old); });
    await until('the chats on the second device', async () => { await round(v2); return (await hereOn(v2)).filter(c => old.includes(c.id)).length === 3; });
    await encrypt(v1); await toastIs(v1, /^Encryption is on$/); await closeSettings(v1);
    await until('the lock on the server', async () => { await round(v1); return (await serverLock(s)) === (await v1.sl(() => window.__sl.S.lock.salt)); });
    // The second device follows (today's page asks for the passphrase), then writes a chat offline: in its encrypted copy only.
    await round(v2).catch(() => {});
    await unlock(v2);
    await until('the chats on the second device again', async () => { await round(v2); return (await hereOn(v2)).filter(c => old.includes(c.id)).length === 3; });
    const offline = r => r.abort();
    await v2.ctx.route(/\/api\//, offline);
    await addOn(v2, chat('vault-offline', 'Written offline', 'SEALED OFFLINE'));
    await until('the chat in the encrypted copy of the second device', async () => ((await vaultIds(v2)) || []).includes('vault-offline'), 10000);
    await closeTab(v2);
    // The first device's storage fills up: its encrypted copy can no longer be written, its notes still can.
    await fillUp(v1, 100000);
    await addOn(v1, chat('vault-new', 'Sealed new', words(120000)));
    await lineOn(v1, 'vault-old-1', 'V1 LATER');
    await until('the new chat and the later message on the server', async () => { await round(v1);
      return !!(await serverChat(s, 'vault-new')) && JSON.stringify(await openedOnServer(s, 'vault-old-1')).includes('V1 LATER'); });
    assert.deepEqual(await vaultIds(v1), old, 'the encrypted copy is the one from before the storage filled up');
    await lastPull(v1);
    await closeTab(v1);
    await s.update({ server: UNDER, page: UNDER });
    await reopen(v1, { locked: true }); await unlock(v1); await fresh(v1.page);
    await settle(v1);
    await v2.ctx.unroute(/\/api\//, offline);
    await reopen(v2, { locked: true }); await unlock(v2); await fresh(v2.page);
    await until('the offline chat on the server', async () => { await round(v2); return !!(await serverChat(s, 'vault-offline')); }, 60000);
    await settle(v2); await settle(v1);
    assert.deepEqual(await deletedOn(s), [], 'nothing is deleted on the server');
    const c = await probe.serverCopy(s);
    assert.deepEqual(c.chats.map(x => x.id).filter(id => /^vault-/.test(id)).sort(), [...old, 'vault-new', 'vault-offline'].sort());
    assert.ok(c.chats.filter(x => /^vault-/.test(x.id)).every(x => x.data.enc), 'every one sealed');
    assert.ok(JSON.stringify(await openedOnServer(s, 'vault-old-1')).includes('V1 LATER'), 'the older copy did not go up over the newer one');
    assert.ok(JSON.stringify(await openedOnServer(s, 'vault-offline')).includes('SEALED OFFLINE'));
    for (const d of [v1, v2]) {
      const here = await hereOn(d);
      assert.deepEqual(here.map(x => x.id).filter(id => /^vault-/.test(id)).sort(), [...old, 'vault-new', 'vault-offline'].sort(), 'every chat is here');
      assert.ok(here.find(x => x.id === 'vault-old-1').text.includes('V1 LATER'));
      noErrors(d);
    }
  });
});

// Delete in the menu of the chat (its title above the conversation), as a person deletes it: today's page (SYNC_TODAY_REPO)
// asks, and Delete chat answers its question; this page (since UX-FEATURES) asks nothing, and Close of the toast that
// offers Undo makes the delete.
async function deleteOpen(d, id) {
  await d.sl(id => window.__sl.openChat(id), id);
  await d.page.click('#topTitleBtn'); await d.page.click('.menu button:has-text("Delete")');
  await d.page.waitForSelector('#confirm[open], #toast.is-on .toast-x');
  if (await d.page.evaluate(() => document.getElementById('confirm').open)) await d.page.click('#cfYes'); else await d.page.click('#toast .toast-x');
  await d.page.waitForFunction(() => !document.getElementById('confirm').open);
}
const DAY = 86400e3;

/* ================= U7: a device back after months ================= */

test('U7: a device comes back after four months whose storage had stopped saving: nothing is lost, and nothing older goes up over the work of the months between', async () => {
  await withSite({ server: UNDER, page: UNDER, clock: aheadClock() }, async s => {
    const a = await device(s), b = await device(s);
    const old = ['month-old-1', 'month-old-2', 'month-old-3'];
    await addOn(a, ...old.map(id => chat(id, 'Before ' + id, words(50000))));
    await until('the chats on the server', async () => { await round(a); return onServerAll(s, old); });
    await until('the chats on the other device', async () => { await round(b); return (await hereOn(b)).filter(c => old.includes(c.id)).length === 3; });
    // The storage of this browser fills up; what is written since goes to the server, not into the storage.
    await fillUp(a, 120000);
    await addOn(a, chat('month-new', 'Made as the storage filled', words(200000)));
    await lineOn(a, 'month-old-1', 'A BEFORE LEAVING');
    await until('the new chat and the line on the server', async () => { await round(a);
      return !!(await serverChat(s, 'month-new')) && (await serverText(s, 'month-old-1')).includes('A BEFORE LEAVING'); });
    assert.deepEqual((await storedOn(a)).map(c => c.id).sort(), old, 'the browser keeps the list as it was before it filled up');
    await lastPull(a);
    await closeTab(a);
    // A month later the other device deletes a chat and writes on another.
    s.clock.set(30 * DAY);
    await reopen(b, { ahead: 30 * DAY });
    await deleteOpen(b, 'month-old-2');
    await lineOn(b, 'month-old-1', 'B A MONTH LATER');
    await until('the delete and the line on the server', async () => { await round(b);
      return (await deletedOn(s)).includes('month-old-2') && (await serverText(s, 'month-old-1')).includes('B A MONTH LATER'); });
    await closeTab(b);
    // Four months on the server starts again (an update), and its clean-up empties the trash of what is older than 60 days.
    const inTrash = async () => { const r = await fetch(`http://127.0.0.1:${s.apiPort}/api/v2/trash`); return r.status === 200 ? (await r.json()).items.map(x => x.id) : null; };
    if ((await inTrash()) !== null) assert.ok((await inTrash()).includes('month-old-2'), 'the deleted chat is in the server\'s trash');
    s.clock.set(120 * DAY);
    await s.stopApi(); await s.startApi();
    if ((await inTrash()) !== null) assert.ok(!(await inTrash()).includes('month-old-2'), 'and gone from it after 60 days (its tombstone stays)');
    // The first device comes back, its storage as it left it.
    await reopen(a, { ahead: 120 * DAY });
    await settle(a);
    assert.deepEqual((await deletedOn(s)).filter(id => /^month-/.test(id)), ['month-old-2'], 'nothing else is deleted on the server');
    const one = await serverText(s, 'month-old-1');
    assert.ok(one.includes('A BEFORE LEAVING') && one.includes('B A MONTH LATER'), 'the older copy kept here did not go up over the newer one');
    assert.ok(!!(await serverChat(s, 'month-new')), 'the chat made as the storage filled is on the server');
    const here = await hereOn(a);
    assert.deepEqual(here.map(x => x.id).filter(id => /^month-/.test(id)).sort(), ['month-new', 'month-old-1', 'month-old-3']);
    const mine = here.find(x => x.id === 'month-old-1').text;
    assert.ok(mine.includes('A BEFORE LEAVING') && mine.includes('B A MONTH LATER'), 'both lines are here');
    noErrors(a);
  });
});

/* ================= U11: the server put back from a backup ================= */

test('U11: the server is stopped, its folder put back from a backup and started again; the device that stayed open sends its newer text back, and the chat another device wrote on meanwhile keeps both versions', async () => {
  await withSite({ server: UNDER, page: UNDER }, async s => {
    const a = await device(s), b = await device(s);
    const ids = ['restore-one', 'restore-two'];
    await addOn(a, ...ids.map(id => chat(id, 'Restore ' + id, 'Written before the backup')));
    await until('both on the server', async () => { await round(a); return onServerAll(s, ids); });
    await until('both on the other device', async () => { await round(b); return (await hereOn(b)).filter(c => ids.includes(c.id)).length === 2; });
    for (let i = 0; i < 2; i++) { await round(a); await round(b); }
    // The backup: a copy of the data folder, while nothing is written.
    const backup = fs.mkdtempSync(path.join(os.tmpdir(), 'sleutel-backup-'));
    try {
      fs.cpSync(s.dataDir, backup, { recursive: true });
      // The other device hears nothing for a while; this one writes on both chats, and the server takes it.
      const deaf = r => r.abort();
      await b.page.route(/\/api\/sync/, deaf);
      await lineOn(a, 'restore-one', 'NEWER ON ONE, ACKNOWLEDGED');
      await lineOn(a, 'restore-two', 'NEWER ON TWO, ACKNOWLEDGED');
      await until('the newer text on the server', async () => { await round(a);
        return (await serverText(s, 'restore-one')).includes('NEWER ON ONE') && (await serverText(s, 'restore-two')).includes('NEWER ON TWO'); });
      await round(a);
      // The server is stopped, its folder put back from the backup, and started again.
      await s.stopApi();
      fs.rmSync(s.dataDir, { recursive: true, force: true });
      fs.cpSync(backup, s.dataDir, { recursive: true });
      await s.startApi();
      assert.ok(!(await serverText(s, 'restore-one')).includes('NEWER ON ONE'), 'the server went back');
      // The other device writes on the second chat as the server has it now.
      await b.page.unroute(/\/api\/sync/, deaf);
      await round(b);
      await lineOn(b, 'restore-two', 'B ON THE RESTORED COPY');
      await until('the other device\'s line on the server', async () => { await round(b); return (await serverText(s, 'restore-two')).includes('B ON THE RESTORED COPY'); });
    } finally { fs.rmSync(backup, { recursive: true, force: true }); }
    // The device that stayed open: its next round sees another boot and checks this device's copy against the server.
    const asked = [], heard = r => { if (/\/api\/sync\?/.test(r.url())) asked.push(r.url()); };
    a.page.on('request', heard);
    await until('the newer text of the first chat back on the server', async () => { await round(a); return (await serverText(s, 'restore-one')).includes('NEWER ON ONE, ACKNOWLEDGED'); });
    await until('both versions of the second chat on the server', async () => { await round(a);
      const t = await serverText(s, 'restore-two'); return t.includes('NEWER ON TWO, ACKNOWLEDGED') && t.includes('B ON THE RESTORED COPY'); });
    a.page.off('request', heard);
    assert.ok(asked.some(u => /[?&]list=1(&|$)/.test(u)), `the check ran, with the list of the server: ${asked.join(' ')}`);
    await settle(a); await settle(b);
    assert.deepEqual(await deletedOn(s), [], 'nothing is deleted on the server');
    for (const d of [a, b]) {
      const here = await hereOn(d), one = here.find(x => x.id === 'restore-one').text, two = here.find(x => x.id === 'restore-two').text;
      assert.ok(one.includes('NEWER ON ONE, ACKNOWLEDGED'), 'the newer text of the first chat is on both devices');
      assert.ok(two.includes('NEWER ON TWO, ACKNOWLEDGED') && two.includes('B ON THE RESTORED COPY'), 'and both versions of the second');
      noErrors(d);
    }
  });
});

/* ================= the way back: today's page and server again ================= */

test('the way back (10.1 step 2): today\'s server and page, opened again on what this page and its server wrote, lose nothing', needsToday, async () => {
  await withSite({ server: UNDER, page: UNDER }, async s => {
    const a = await device(s), b = await device(s);
    await noFileStore(a); await noFileStore(b);
    const photos = ['back-photo-1', 'back-photo-2'], seed = probe.asDevice(s, 'seed');
    for (const id of photos) await seed.put(photoChat(id, 'Back ' + id, 2.8e6));
    await addOn(a, chat('back-one', 'Back one', 'KEPT ONE'), chat('back-two', 'Back two', 'KEPT TWO'), chat('back-gone', 'Back gone', 'DELETED HERE'));
    await a.sl(() => { const sl = window.__sl; sl.S.skills.push({ id: 'skill-way-back', name: 'Way back', on: true, instructions: 'KEEP THIS SKILL' }); sl.saveSettings();
      sl.projects.push({ id: 'projwayback', name: 'Way back project', instructions: 'KEEP THIS PROJECT' }); sl.saveProjects(); });
    await until('everything on the server', async () => { await round(a);
      const c = await probe.serverCopy(s);
      return ['back-one', 'back-two', 'back-gone', ...photos].every(id => c.chats.some(x => x.id === id)) && JSON.stringify(c.settings).includes('KEEP THIS SKILL') && JSON.stringify(c.projects).includes('KEEP THIS PROJECT'); });
    await deleteOpen(a, 'back-gone');
    await until('the delete on the server', async () => { await round(a); return (await deletedOn(s)).includes('back-gone'); });
    await until('everything on the other device', async () => { await round(b); const h = await hereOn(b); return ['back-one', 'back-two', ...photos].every(id => h.some(x => x.id === id)); });
    assert.ok((await storedOn(a)).filter(c => photos.includes(c.id)).every(c => c.slim), 'this page keeps the photos\' chats shortened');
    // Written offline just before the way back: on no server yet.
    const offline = r => r.abort();
    await a.ctx.route(/\/api\//, offline);
    await lineOn(a, 'back-one', 'A OFFLINE LINE');
    await addOn(a, chat('back-offline', 'Written offline', 'WRITTEN OFFLINE'));
    await sleep(500);
    await closeTab(a); await closeTab(b);
    await s.update({ server: today(), page: today() });
    await a.ctx.unroute(/\/api\//, offline);
    await reopen(a); await settle(a);
    await until('what was written offline on today\'s server', async () => { await round(a);
      return (await serverText(s, 'back-one')).includes('A OFFLINE LINE') && !!(await serverChat(s, 'back-offline')); });
    await reopen(b); await settle(b); await settle(a);
    const c = await probe.serverCopy(s);
    assert.deepEqual(c.deleted.map(([id]) => id).filter(id => /^back-/.test(id)), ['back-gone'], 'only the chat deleted here is deleted');
    assert.deepEqual(c.chats.map(x => x.id).filter(id => /^back-/.test(id)).sort(), ['back-offline', 'back-one', ...photos, 'back-two'].sort());
    for (const id of photos) assert.ok(photoOf(c.chats.find(x => x.id === id).data) > 2e6, `the photo of ${id} is whole on the server`);
    assert.ok(JSON.stringify(c.settings).includes('KEEP THIS SKILL') && JSON.stringify(c.projects).includes('KEEP THIS PROJECT'), 'the skill and the project are on the server');
    for (const d of [a, b]) {
      const here = await hereOn(d);
      assert.deepEqual(here.map(x => x.id).filter(id => /^back-/.test(id)).sort(), ['back-offline', 'back-one', ...photos, 'back-two'].sort(), 'every chat is here');
      assert.ok(here.find(x => x.id === 'back-one').text.includes('A OFFLINE LINE'));
      assert.ok(await d.sl(() => window.__sl.S.skills.some(k => k.id === 'skill-way-back') && window.__sl.projects.some(p => p.id === 'projwayback')), 'the skill and the project are here');
    }
  });
});

// Found by step G1: this page's notes written while its storage was full named the chats it had sent but could not keep,
// and today's page takes a chat its notes name and its list lacks for deleted here. Seen failing on this branch before
// the cure (a copy of the tree before step G1, run as SYNC_REPO) with "nothing is deleted on the server" for full-new.
// Cured in core/sync.js (saveMeta: while the copy here is behind, the notes name the signature only of the chats it
// holds), with the unit test 'notes marked stale name the signature only of the chats this browser keeps ...' of
// test/unit/sync-local.test.js.
test('the way back after this page\'s storage filled up: today\'s page, opened on the notes this page left, deletes nothing on the server', needsToday, async () => {
  await withSite({ server: UNDER, page: UNDER }, async s => {
    const a = await device(s);
    const old = ['full-old-1', 'full-old-2', 'full-old-3'];
    await addOn(a, ...old.map(id => chat(id, 'Before ' + id, words(50000))));
    await until('the chats on the server', async () => { await round(a); return onServerAll(s, old); });
    await fillUp(a, 120000);
    await addOn(a, chat('full-new', 'Made as the storage filled', words(200000)));
    await until('the new chat on the server', async () => { await round(a); return !!(await serverChat(s, 'full-new')); });
    assert.deepEqual((await storedOn(a)).map(c => c.id).sort(), old, 'the browser keeps the list as it was before it filled up');
    await lastPull(a); await closeTab(a);
    await s.update({ server: today(), page: today() });
    await reopen(a); await settle(a);
    assert.deepEqual((await deletedOn(s)).filter(id => /^full-/.test(id)), [], 'nothing is deleted on the server');
    assert.ok(await onServerAll(s, [...old, 'full-new']), 'every chat is on the server');
    assert.deepEqual((await hereOn(a)).map(x => x.id).filter(id => /^full-/.test(id)).sort(), [...old, 'full-new'].sort(),
      'today\'s page holds every chat: the one this browser could not keep comes from the server');
  });
});

// Seen failing on the branch before the repair (the upgrade-limits lens's probe): the server's full-old-1 lost 'A LATER
// MESSAGE'. While the list was behind, the notes named the newer copy's signature and a cursor past its revision, so
// today's page took the older copy this browser kept for a change made here and sent it whole over the newer one. The
// test above changed with the cure: today's page now also gets the chat this browser could not keep (SYNC-DESIGN 11.2(2)).
test('the way back after this page\'s storage filled up, with a kept chat written on afterwards: its newer text stays on the server', needsToday, async () => {
  await withSite({ server: UNDER, page: UNDER }, async s => {
    const a = await device(s);
    const old = ['full-old-1', 'full-old-2', 'full-old-3'];
    await addOn(a, ...old.map(id => chat(id, 'Before ' + id, words(50000))));
    await until('the chats on the server', async () => { await round(a); return onServerAll(s, old); });
    await fillUp(a, 120000);
    await addOn(a, chat('full-new', 'Made as the storage filled', words(200000)));
    await until('the new chat on the server', async () => { await round(a); return !!(await serverChat(s, 'full-new')); });
    await lineOn(a, 'full-old-1', 'A LATER MESSAGE');
    await until('the later message on the server', async () => { await round(a); return (await serverText(s, 'full-old-1')).includes('A LATER MESSAGE'); });
    assert.ok(!(await storedOn(a)).find(c => c.id === 'full-old-1').text.includes('A LATER MESSAGE'), 'this browser keeps the older copy');
    await lastPull(a); await closeTab(a);
    await s.update({ server: today(), page: today() });
    await reopen(a); await settle(a);
    assert.ok((await serverText(s, 'full-old-1')).includes('A LATER MESSAGE'), 'the newer text stays on the server');
    const here = (await hereOn(a)).find(x => x.id === 'full-old-1');
    assert.ok(here && here.text.includes('A LATER MESSAGE'), 'and today\'s page has it');
    assert.deepEqual((await deletedOn(s)).filter(id => /^full-/.test(id)), [], 'nothing is deleted on the server');
  });
});

/* ================= 7.1: today's page turned encryption on ================= */

// The question the page has open (#confirm), or ''; answerUntil presses its first button until done() holds.
const dialogTitle = d => d.page.evaluate(() => document.getElementById('confirm').open ? document.getElementById('cfTitle').textContent : '');
async function answerUntil(d, done, ms = 40000) {
  const asked = [];
  for (const end = Date.now() + ms; Date.now() < end;) {
    const t = await dialogTitle(d);
    if (t) { asked.push(t); await d.page.click('#cfYes'); await d.page.waitForFunction(() => !document.getElementById('confirm').open, null, { timeout: 10000 }).catch(() => {}); }
    if (await done()) return asked;
    await sleep(300);
  }
  throw new Error('waited in vain; asked: ' + asked.join(' | '));
}
// Seen failing on the branch before the repair (the upgrade-limits lens's CHECK A): 'Turn it on for the account' could
// never succeed. The server answered 409 old-pages (this tab before its reload), then 409 proposals; the round the route
// ran sent the settings with the word 'on' and no force and got old-pages again, reported as "the Sleutel server could not
// be reached"; later tries pushed the merged chats sealed under a lock the account did not have yet (refused) and never
// opened the readable settings proposal. The proposals are now merged and named done first, and what came of them goes up
// sealed once the account has the lock.
test('7.1: today\'s page turned encryption on and got 401; reloaded into this page it unlocks, asks, turns it on for the account and loses nothing', needsToday, async () => {
  await withSite({ server: UNDER, page: today() }, async s => {
    const o = await device(s);
    await addOn(o, chat('a-one', 'A one', 'WRITTEN ON TODAY BEFORE THE LOCK'));
    await o.sl(() => window.__sl.sync.push());
    await encrypt(o); await toastIs(o, /^Encryption is on$/); await closeSettings(o);
    await addOn(o, chat('a-two', 'A two', 'WRITTEN ON TODAY AFTER THE LOCK'));
    await o.sl(() => window.__sl.sync.push()).catch(() => {});
    await until('a-two in the old tab\'s encrypted copy', async () => ((await vaultIds(o)) || []).includes('a-two'), 15000);
    assert.equal(await serverLock(s), '', 'the server of this version did not take the lock of today\'s page');
    await closeTab(o);
    await s.update({ page: UNDER });
    await reopen(o, { locked: true });
    await unlock(o);
    const asked = await answerUntil(o, async () => (await serverLock(s)) !== '' && await o.sl(() => !window.__sl.sync.lockAsk()), 60000);
    assert.ok(asked.some(t => /Encryption is off for your account/.test(t)), 'it asked whether to turn it on for the account: ' + asked.join(' | '));
    await settle(o); await settle(o);
    const one = await openedOnServer(s, 'a-one'), two = await openedOnServer(s, 'a-two');
    assert.ok(one && JSON.stringify(one).includes('BEFORE THE LOCK'), 'a-one on the server, encrypted');
    assert.ok(two && JSON.stringify(two).includes('AFTER THE LOCK'), 'a-two on the server, encrypted');
    for (const id of ['a-one', 'a-two']) assert.ok((await serverChat(s, id)).enc, `${id} is sealed on the server`);
    assert.deepEqual(await o.sl(() => window.__sl.sync.proposals().waiting), 0, 'no proposal waits');
    noErrors(o);
  });
});

/* ================= U12 and U3: on a Sleutel of stack() ================= */

// One Sleutel of stack() (test/ui/lib.js) for the two tests below, of the checkout under test. U3 comes last: once the
// lock of an account changed, its server shuts today's pages out for good.
const sharedStack = async () => shared || (shared = await stack({ repo: UNDER }));
// What a tab says and is told: the ids it labels its requests with, the revisions its uploads got (id@rev), and the
// records a pull answered as its own write (same).
function overhear(d) {
  // settled(): every answer heard so far has been read (a body read once the tab reloaded is gone, and its revisions with it).
  const reads = new Set(), seen = { tabs: new Set(), ups: new Set(), same: [], settled: () => Promise.all([...reads]) };
  d.page.on('request', r => {
    const u = new URL(r.url());
    if (/\/api\/sync$/.test(u.pathname) && u.searchParams.get('tab')) seen.tabs.add(u.searchParams.get('tab'));
    if (r.method() === 'POST' && /\/api\/batch$/.test(u.pathname)) { try { const b = JSON.parse(r.postData() || '{}'); if (b.tab) seen.tabs.add(b.tab); } catch {} }
  });
  d.page.on('response', r => {
    const u = new URL(r.url());
    const read = (async () => {
      try {
        if (r.request().method() === 'POST' && /\/api\/batch$/.test(u.pathname)) for (const [id, rev] of Object.entries((await r.json()).revs || {})) seen.ups.add(id + '@' + rev);
        if (/\/api\/sync$/.test(u.pathname)) for (const c of (await r.json()).chats || []) if (c && c.same) seen.same.push(c.id + '@' + c.rev);
      } catch {}
    })();
    reads.add(read); read.then(() => reads.delete(read));
  });
  return seen;
}

// Against OLD it fails on the merge (see the top of this file); on this branch it passed at once, as a guard of what step
// E1 made: the id of a tab is made at each page load and kept in memory only (core/sync.js TAB). In a scratch copy that
// kept the id in sessionStorage it failed with "waited for both lines on the server": the copy was told the first tab's
// upload was its own ("same"), took nothing, and its own upload went over that line.
// Each tab is heard from before it sends anything: an upload is told back as "same" by a later pull (the cursor of the
// round that made it stays below its revision), so an upload made before the listening would come as "same" with no
// revision heard for it (the recheck of run F found U12 failing on that about a third of the time).
test('U12: a duplicated tab (it shares sessionStorage) has an id of its own: both change the same chat, one is reloaded, and the server holds both changes; no upload the other tab made comes as "same"', async () => {
  const app = await sharedStack(), one = await device(app);
  try {
    const heardOne = overhear(one);
    await addOn(one, chat('dup-chat-1', 'Two tabs', 'Written before the copy'));
    await until('the chat on the server', async () => { await round(one); return !!(await serverChat(app, 'dup-chat-1')); });
    // The copy of the tab: a page of the same browser, which gets the sessionStorage of the first before its scripts run
    // (as Duplicate tab does).
    await one.page.evaluate(() => sessionStorage.setItem('zz-test-tab', 'set in the first tab'));
    const entries = await one.page.evaluate(() => Object.entries(sessionStorage));
    const page2 = await one.ctx.newPage();
    await page2.addInitScript(list => { if (!sessionStorage.getItem('zz-test-copied')) { for (const [k, v] of list) sessionStorage.setItem(k, v); sessionStorage.setItem('zz-test-copied', '1'); } }, entries);
    const two = { ctx: one.ctx, page: page2, url: app.url, errors: [] };
    two.sl = (fn, arg) => two.page.evaluate(fn, arg); watch(two, page2);
    const heardTwo = overhear(two);
    await page2.goto(app.url); await fresh(page2);
    assert.equal(await page2.evaluate(() => sessionStorage.getItem('zz-test-tab')), 'set in the first tab', 'the copy has the first tab\'s sessionStorage');
    await until('the chat in the copy', async () => { await round(two); return holds(two, 'dup-chat-1'); });
    // Both change the chat while online: the first, which sends it at once; then the copy, which has not seen that yet.
    await lineOn(one, 'dup-chat-1', 'FROM TAB ONE');
    await until('the first tab\'s line on the server', async () => { await round(one); return (await serverText(app, 'dup-chat-1')).includes('FROM TAB ONE'); });
    await lineOn(two, 'dup-chat-1', 'FROM TAB TWO');
    await until('both lines on the server', async () => { await round(two); const t = await serverText(app, 'dup-chat-1'); return t.includes('FROM TAB ONE') && t.includes('FROM TAB TWO'); });
    // One of them is reloaded; the rounds go on. What its tab was answered before is read first: the body of an answer
    // read only after the reload is gone, and the revisions of its uploads with it (the lens of upgrade-limits found U12
    // failing on that). Both tabs were heard from before their first upload (above), and every answer is read before the
    // records told "same" are checked.
    await round(one); await heardOne.settled();
    await one.page.reload(); await fresh(one.page);
    for (let i = 0; i < 3; i++) { await round(one); await round(two); await sleep(500); }
    await heardOne.settled(); await heardTwo.settled();
    const t = await serverText(app, 'dup-chat-1');
    assert.ok(t.includes('FROM TAB ONE') && t.includes('FROM TAB TWO'), 'the server holds both changes');
    for (const d of [one, two]) { const c = (await hereOn(d)).find(x => x.id === 'dup-chat-1'); assert.ok(c.text.includes('FROM TAB ONE') && c.text.includes('FROM TAB TWO'), 'both tabs hold both'); }
    assert.ok(heardOne.tabs.size >= 2 && heardTwo.tabs.size >= 1, 'both tabs label what they send');
    assert.deepEqual([...heardOne.tabs].filter(x => heardTwo.tabs.has(x)), [], 'each tab has ids of its own');
    for (const [name, h] of [['first', heardOne], ['copy', heardTwo]]) assert.deepEqual(h.same.filter(x => !h.ups.has(x)), [], `every record the ${name} tab was told is its own (same) is one it sent`);
    noErrors(one); noErrors(two);
  } finally { await one.ctx.close().catch(() => {}); }
});

test('U3: a tab of today\'s page stays open next to this page: its upload is merged with both versions kept, its delete is asked about, its lock change gets 401, and this page\'s lock change asks first and then shuts it out', needsToday, async () => {
  const app = await sharedStack(), web = await mock.start({ repo: today(), apiPort: app.apiPort });
  const opened = [];
  try {
    const p = await device(app), o = await device({ url: web.url });
    opened.push(p, o);
    // The old tab writes two chats: they reach this page and the server (on the server of Release 1 as proposals, which
    // this page merges).
    await addOn(o, chat('old-tab-chat', 'Old tab chat', 'Written in the old tab'), chat('old-tab-gone', 'Old tab to delete', 'To be deleted in the old tab'));
    await o.sl(() => window.__sl.sync.push());
    await until('both chats here and on the server', async () => { await round(p);
      return (await holds(p, 'old-tab-chat')) && (await holds(p, 'old-tab-gone')) && (await onServerAll(app, ['old-tab-chat', 'old-tab-gone'])); });
    // From here the old tab sees nothing of the others' changes (the server of Release 1 sends it nothing new; its pulls
    // are held back here too, so that today's server would not show it either).
    const deaf = r => r.abort();
    await o.page.route(/\/api\/sync/, deaf);
    await lineOn(p, 'old-tab-chat', 'NEWER ON THE NEW PAGE');
    await until('the newer line on the server', async () => { await round(p); return (await serverText(app, 'old-tab-chat')).includes('NEWER ON THE NEW PAGE'); });
    await lineOn(o, 'old-tab-chat', 'FROM THE OLD TAB');
    await o.sl(() => window.__sl.sync.push());
    await deleteOpen(o, 'old-tab-gone');
    await o.sl(() => window.__sl.sync.push());
    // This page merges the old tab's upload: both versions, this page's shown.
    await until('both versions on the server', async () => { await round(p);
      const t = await serverText(app, 'old-tab-chat'); return t.includes('NEWER ON THE NEW PAGE') && t.includes('FROM THE OLD TAB'); });
    const mine = await p.sl(() => window.__sl.app.chats.find(c => c.id === 'old-tab-chat'));
    assert.ok(JSON.stringify(mine).includes('FROM THE OLD TAB'), 'both versions are here');
    assert.ok(JSON.stringify(mine.messages.slice(-1)).includes('NEWER ON THE NEW PAGE'), 'the conversation shown here stays the one shown');
    // Its delete is asked about; Keep them keeps the chat here and on the server.
    await p.page.waitForFunction(() => document.getElementById('confirm').open && /here too\?$/.test(document.getElementById('cfTitle').textContent), null, { timeout: 30000 });
    assert.ok(await holds(p, 'old-tab-gone'), 'nothing is deleted while it asks');
    await p.page.click('#cfNo');
    for (let i = 0; i < 2; i++) await round(p);
    assert.ok(await holds(p, 'old-tab-gone') && !!(await serverChat(app, 'old-tab-gone')), 'Keep them: here and on the server');
    // The old tab turns encryption on: the server refuses it (401), and the account has no lock.
    await o.page.unroute(/\/api\/sync/, deaf);
    const answers = [];
    o.page.on('response', r => answers.push([r.request().method(), new URL(r.url()).pathname, r.status()]));
    await encrypt(o); await toastIs(o, /^Encryption is on$/); await closeSettings(o);
    await until('the old tab\'s lock refused', async () => { await o.sl(() => window.__sl.sync.push()).catch(() => {});
      return answers.some(([m, u, st]) => m === 'PUT' && u === '/api/settings' && st === 401); });
    assert.equal(await o.sl(() => window.__sl.sync.state()), 'expired', 'the old tab says its session ended');
    assert.equal(await serverLock(app), '', 'the account has no lock');
    // This page turns encryption on: it asks first, as the old tab was about; Continue anyway turns it on.
    const saves = [];
    p.page.on('response', r => { if (r.request().method() === 'PUT' && /\/api\/settings$/.test(r.url())) saves.push(r.status()); });
    await encrypt(p);
    let title = '';
    for (let i = 0; i < 2 && title !== 'An older version of Sleutel is open'; i++) {
      await p.page.waitForFunction(() => document.getElementById('confirm').open, null, { timeout: 30000 });
      title = await p.page.evaluate(() => document.getElementById('cfTitle').textContent);
      if (title === 'Turn encryption on?') { await p.page.click('#cfYes'); await p.page.waitForFunction(() => !document.getElementById('confirm').open); }
    }
    assert.equal(title, 'An older version of Sleutel is open');
    await p.page.click('#cfYes');
    await toastIs(p, /^Encryption is on$/); await closeSettings(p);
    assert.ok(saves.includes(409) && saves[saves.length - 1] === 200, `asked by the server first (409 old-pages), then taken: ${saves.join(' ')}`);
    assert.equal(await serverLock(app), await p.sl(() => window.__sl.S.lock.salt), 'the account has this page\'s lock');
    // From now on the old tab gets 401 for everything, and so does any request of today's page.
    answers.length = 0;
    await o.sl(() => window.__sl.sync.pull()).catch(() => {});
    await until('the old tab\'s pull refused', async () => answers.some(([m, u, st]) => m === 'GET' && u === '/api/sync' && st === 401), 10000);
    const old = (method, route, body) => fetch(`http://127.0.0.1:${app.apiPort}/api${route}`, { method, headers: body ? { 'content-type': 'application/json', 'x-sleutel': '1' } : {}, body: body ? JSON.stringify(body) : undefined }).then(r => r.status);
    assert.deepEqual([await old('GET', '/sync?since=0'), await old('POST', '/batch', { put: [], del: [] }), await old('PUT', '/projects', { data: [] })], [401, 401, 401], 'every request of today\'s page gets 401');
    await round(p);
    assert.equal(await p.sl(() => window.__sl.sync.state()), 'ok', 'this page goes on syncing');
    noErrors(p);
  } finally { for (const d of opened) await d.ctx.close().catch(() => {}); await web.close(); }
});
