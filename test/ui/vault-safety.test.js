'use strict';
// Saved passwords on the devices of one person, through the pretend Sleutel server: what one device adds or deletes is
// not undone when another sends the settings it had before it pulled, a device that missed encryption being turned on
// does not send its settings over the lock, and no copy that can be read ever holds a saved password. Addresses changed
// where the server can read them take no key elsewhere: the devices keep those sealed in the vault. Lock now in the
// middle of a pull, a push, a check of a key or a question to an added AI loses nothing: the answer is taken in once
// the device is unlocked, and nothing of it is saved into the locked app. No field keeps the passphrase or a key that
// was typed and not saved, Lock now keeps the lists of models, and a page that opens locked keeps the chosen model.
// Nothing that Settings, a question or the editor showed stays readable in the page while it is locked, and an editor
// open when another device locks this one closes with what was typed in it. Encryption turned off here deletes the
// saved passwords everywhere and writes no private chat; a vault that cannot be written leaves encryption off, and a
// device that lost its encrypted copy is not unlocked empty (which would delete its chats on the server), also not when
// it opens while the server cannot be reached.
//
// The tests build on each other in this order: encryption is turned off by another device, then on and off here, and
// at last on again on A alone. Encryption is turned on as in server-work.test.js, on device A; device B is unlocked
// with the same passphrase; device C synced before and is left as it was. The pages say they are in the background, so
// that they only pull when a test says so; they push when a test says so and, as they do in use, shortly after something
// changed on them (a reply, a saved password). Saved passwords are added and deleted through core/passwords.js, as the
// pages that come later do it. Every value is made up.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs'), path = require('path'), { pathToFileURL } = require('url');
const { stack, open, done, sleep, ROOT } = require('./lib');
const probe = require('./sync-probe');

let app, a, b, c;
const PASS = 'correct horse battery staple';
const MARK = 'zq-fake';                        // in every made-up password and note, to find a copy of one wherever it lands
const sentByB = [];                            // the body of every request the tabs of device B sent
const tabErrors = [];                          // what the second tab of B logged as errors
const background = () => Object.defineProperty(document, 'visibilityState', { get: () => 'hidden', configurable: true });

before(async () => {
  app = await stack();
  a = await open(app); b = await open(app); c = await open(app);
  for (const u of [a, b, c]) { await u.ctx.addInitScript(background); await u.page.evaluate(background); }
  b.page.on('request', r => { const body = r.postData(); if (body) sentByB.push(body); });
  await inStep(c);
  await encryptionOn();
});
after(async () => { for (const u of [c, b, a]) if (u) await u.close(); if (app) await app.stop(); await done(); });

/* ================= what the tests share ================= */

async function until(what, see, ms = 30000) {
  for (const end = Date.now() + ms; ;) { const v = await see(); if (v) return v; if (Date.now() > end) throw new Error(`waited ${ms / 1000} s for ${what}`); await sleep(150); }
}
// The settings the server keeps ({ rev, data }), null before any were sent, read as a device of Release 1 reads them
// (test/ui/sync-probe.js); and what another device of the same person, or someone with its session, writes, as such a
// device sends it.
const serverRecord = async () => (await probe.serverCopy(app)).settings;
const device = name => probe.asDevice(app, name);
// The saved passwords in the vault of the server's settings (rec), opened with the passphrase (with the app's own
// sealing): the names of the items and the number of deletions. null when the settings have no vault.
const keys = new Map();
async function vaultIn(rec) {
  const v = await openVault(rec);
  if (!v) return null;
  const p = v.passwords || { items: [], gone: [] };
  return { items: p.items.map(x => x.name), gone: p.gone.length };
}
// Everything the vault of the server's settings (rec) holds, opened with the passphrase. null when there is no vault.
// sealWith: x sealed with the passphrase and the salt of a lock, as a device seals it (with the app's own sealing).
const sealing = () => import(pathToFileURL(path.join(ROOT, 'web', 'app', 'core', 'seal.js')).href);
async function keyOf(salt) { if (!keys.has(salt)) keys.set(salt, await (await sealing()).deriveKey(PASS, salt)); return keys.get(salt); }
async function openVault(rec) {
  const d = rec && rec.data;
  if (!d || !d.lock || !d.vault) return null;
  return (await sealing()).unseal(d.vault, await keyOf(d.lock.salt));
}
const sealWith = async (x, salt) => (await sealing()).seal(x, await keyOf(salt));
const onServer = async () => vaultIn(await serverRecord());
// The names of the saved passwords a device holds, and how many deletions it keeps.
const held = u => u.sl(async () => { const P = await import('/app/core/passwords.js'), S = window.__sl.S;
  return { items: P.listItems().map(x => x.name), gone: S.passwords ? S.passwords.gone.length : 0 }; });
const put = (u, item) => u.sl(async item => { const P = await import('/app/core/passwords.js'); if (!P.putItem(item)) throw new Error('the item was not kept'); }, item);
const drop = (u, name) => u.sl(async name => { const P = await import('/app/core/passwords.js'), x = P.listItems().find(i => i.name === name); if (!x || !P.dropItem(x.id)) throw new Error('not deleted'); }, name);
const pull = u => u.sl(() => window.__sl.sync.pull());
const push = u => u.sl(() => window.__sl.sync.push());
// Device u has sent what it changed and taken what the server has: nothing of its settings waits to go up, and it pulled
// after the server's last change of them.
const inStep = u => until('a device in step with the server', async () => {
  await u.sl(async () => { await window.__sl.sync.pull(); await window.__sl.sync.push(); });
  const rec = await serverRecord();
  return u.sl(async rev => {
    const m = await import('/app/core/sync-rules.js'), S = window.__sl.S;
    const k = Object.keys(localStorage).find(n => /\.sync\.v1$/.test(n)), meta = k ? JSON.parse(localStorage.getItem(k)) : {};
    return m.signature(m.lockTag(S), m.syncedSettings(S)) === meta.set && meta.since >= rev;
  }, rec ? rec.rev : 0);
});
// A reply on device u (a page or a tab): what it cost changes the settings, which go up whole, with the push that this
// schedules. replies(spend): how many such replies the spend of some settings counts.
const reply = u => u.evaluate(() => window.__sl.addSpend('anthropic', 'claude-haiku-5-5', { in: 1200, out: 300 }));
const replies = spend => Object.values((spend && spend.days) || {}).reduce((n, day) => n + ((day['anthropic::claude-haiku-5-5'] || {}).n || 0), 0);
// Waits until the settings with n replies counted are on the server. Every look at the server's vault on the way, from
// the moment the reply was made, is checked with ok: what was there may not go missing, not even for a moment.
async function sentWith(n, ok) {
  await until('the settings with the reply on the server', async () => {
    const rec = await serverRecord();
    ok(await vaultIn(rec));
    return replies(rec.data.spend) === n;
  });
}
// Encryption went from the account's settings (another device turned it off): device u follows by itself when they carry
// the proof of it, sealed with the key u has (SYNC-DESIGN 6.6, step L3b); without it the lock is a choice (step L3a), and u
// follows once the person answers Turn it off here.
async function followOff(u) {
  await until('encryption off here too', async () => {
    await pull(u);
    if (await u.sl(() => document.getElementById('confirm').open && document.getElementById('cfTitle').textContent === 'Encryption is off for your account')) await u.page.click('#cfAlt');
    return u.sl(() => !window.__sl.S.lock);
  });
}
// The passphrase is asked on a page (it is locked), and given.
async function unlock(page, pass = PASS) {
  await page.waitForFunction(() => !!document.getElementById('unlock') && document.getElementById('unlock').open, null, { timeout: 20000 });
  await page.fill('#ulPass', pass); await page.click('#ulGo');
  await page.waitForFunction(() => !document.getElementById('unlock').open, null, { timeout: 15000 });
}
// Everything in a device's browser storage, and every file in the data folder of the server that holds this text.
const storageOf = u => u.sl(() => Object.keys(localStorage).map(k => k + '=' + localStorage.getItem(k)).join('\n'));
const files = dir => fs.readdirSync(dir, { withFileTypes: true }).flatMap(e => e.isDirectory() ? files(path.join(dir, e.name)) : [path.join(dir, e.name)]);
const where = text => files(app.dataDir).filter(f => fs.readFileSync(f, 'utf8').includes(text)).map(f => path.relative(app.dataDir, f));
// AIs at made-up addresses (hosts): on both devices, every request to them is answered by the pretend local model of
// this stack. seen(u, request, url) is told of each request first; when it gives a function, the request waits and that
// function answers it (with the pretend model, or with { body } when given).
async function pretendAIs(hosts, seen = () => null) {
  for (const u of [a, b]) await u.ctx.route(hosts, async r => {
    const req = r.request(), url = new URL(req.url());
    if (req.method() === 'OPTIONS') return r.fulfill({ status: 204, headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' } });
    const answer = async ({ body } = {}) => {
      if (body) return r.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify(body) });
      const res = await u.ctx.request.fetch(app.url + 'local' + url.pathname + url.search, { method: req.method(), headers: req.headers(), data: req.postDataBuffer() || undefined });
      await r.fulfill({ response: res, headers: { ...res.headers(), 'access-control-allow-origin': '*' } });
    };
    const later = seen(u, req, url);
    if (later) later(answer); else await answer().catch(() => {});
  });
}
// The ids of the fields of a page that hold text.
const fieldsWith = (u, text) => u.sl(text => [...document.querySelectorAll('input, textarea')].filter(f => f.value.includes(text)).map(f => f.id), text);

/* ================= encryption on, on A and B ================= */

// On A as server-work.test.js turns it on, through Settings › Privacy; B then asks for the passphrase and is unlocked.
async function encryptionOn() {
  await a.sl(() => window.__sl.openSettingsTab('privacy'));
  await a.page.click('#lockRow button.btn-primary');
  await a.page.fill('#ed-p1', PASS); await a.page.fill('#ed-p2', PASS); await a.page.click('#edSave');
  await a.page.waitForFunction(() => document.getElementById('toast').textContent === 'Encryption is on');
  await push(a);
  await until('encryption on the server', async () => { const rec = await serverRecord(); return !!rec && !!rec.data.lock && !!rec.data.vault; });
  await until('the passphrase asked on B', async () => { await pull(b); return b.sl(() => document.getElementById('unlock').open); });
  await unlock(b.page);
  await inStep(b); await inStep(a);
}

/* ================= the tests ================= */

test('an item added on B survives when A sends its settings before it pulled: it stays on B and on the server, and reaches A', async () => {
  await put(b, { kind: 'login', name: 'Example login', url: 'https://example.com/login', user: 'me@example.com', pass: 'zq-fake-pass-added-on-b' });
  await push(b);
  await until('the item on the server', async () => (await onServer()).items.includes('Example login'));
  // A has not pulled since. A reply changes what it spent, and the push that this schedules goes by itself: it takes
  // what the server has first, so that the vault A sends holds the item.
  assert.deepEqual((await held(a)).items, []);
  const n = replies(await a.sl(() => window.__sl.S.spend)) + 1;
  await reply(a.page);
  await sentWith(n, s => assert.ok(s.items.includes('Example login'), 'the server never lost the item'));
  assert.deepEqual((await held(a)).items, ['Example login'], 'A took the item in before it sent its settings');
  await inStep(b); await inStep(a);
  assert.deepEqual([(await held(a)).items, (await held(b)).items, (await onServer()).items], [['Example login'], ['Example login'], ['Example login']]);
  assert.equal(replies((await serverRecord()).data.spend), n, 'what A spent is on the server');
  assert.equal(replies(await b.sl(() => window.__sl.S.spend)), n, 'and on B');
});

test('an item deleted on B stays deleted when A sends its settings before it pulled', async () => {
  await put(b, { kind: 'note', name: 'Example note', note: 'zq-fake-note-deleted-on-b' });
  await push(b);
  await until('the note on A', async () => { await pull(a); return (await held(a)).items.includes('Example note'); });
  await inStep(a);
  // B deletes it. A has not pulled since, and a reply there sends its settings: they had the note.
  await drop(b, 'Example note'); await push(b);
  await until('the deletion on the server', async () => { const s = await onServer(); return !s.items.includes('Example note') && s.gone === 1; });
  const n = replies(await a.sl(() => window.__sl.S.spend)) + 1;
  await reply(a.page);
  await sentWith(n, s => assert.ok(!s.items.includes('Example note') && s.gone === 1, 'the server never showed the deleted note again'));
  assert.deepEqual(await held(a), { items: ['Example login'], gone: 1 }, 'A took the deletion in before it sent its settings');
  await inStep(b); await inStep(a);
  assert.deepEqual([await held(a), await held(b), await onServer()], [{ items: ['Example login'], gone: 1 }, { items: ['Example login'], gone: 1 }, { items: ['Example login'], gone: 1 }]);
});

test('two tabs of one browser: an item saved in one survives a reply that ends in the other, the closing of the first and a reload', async () => {
  // A second tab of B: the browser storage is the one of the first tab, what the page holds in memory is its own.
  const tab = await b.ctx.newPage();
  tab.on('request', r => { const body = r.postData(); if (body) sentByB.push(body); });
  tab.on('console', m => { if (m.type() === 'error') tabErrors.push(m.text()); });
  tab.on('pageerror', e => tabErrors.push('PAGE ERROR ' + e.message));
  await tab.goto(app.url);
  await unlock(tab);
  await tab.evaluate(async () => { await window.__sl.sync.pull(); await window.__sl.sync.push(); });
  // The item is saved in the second tab, and goes up with the push that this schedules.
  await tab.evaluate(async () => {
    const P = await import('/app/core/passwords.js');
    if (!P.putItem({ kind: 'login', name: 'Saved in a second tab', pass: 'zq-fake-pass-second-tab' })) throw new Error('not kept');
  });
  await until('the item on the server', async () => (await onServer()).items.includes('Saved in a second tab'));
  // A reply ends in the first tab, which never had the item in memory: its settings go up by themselves.
  const n = replies(await b.sl(() => window.__sl.S.spend)) + 1;
  await reply(b.page);
  await sentWith(n, s => assert.ok(s.items.includes('Saved in a second tab'), 'the server never lost the item'));
  assert.deepEqual((await held(b)).items.sort(), ['Example login', 'Saved in a second tab'], 'the first tab took it in before it sent its settings');
  // The second tab is closed, and the first one is loaded again and unlocked.
  await tab.close();
  await b.page.reload();
  await unlock(b.page);
  await inStep(b);
  assert.deepEqual((await held(b)).items.sort(), ['Example login', 'Saved in a second tab'], 'B still has it');
  assert.deepEqual((await onServer()).items.sort(), ['Example login', 'Saved in a second tab'], 'and so has the server');
  await inStep(a);
  assert.deepEqual((await held(a)).items.sort(), ['Example login', 'Saved in a second tab'], 'and A');
});

// Step L3a: the device asks for the passphrase of the account's lock and keeps everything it has meanwhile (its own
// setting too), taking nothing and sending nothing; given the passphrase, it takes the account's settings and saved
// passwords (before, it took the lock and the account's settings at once, and emptied what it held).
test('a device that missed encryption being turned on sends nothing over the lock, and asks for the passphrase', async () => {
  const was = (await serverRecord()).data, items = (await onServer()).items.sort();
  assert.ok(was.lock && was.vault && items.length === 2, 'the server has the lock and the vault, with two saved passwords');
  assert.equal(await c.sl(() => !!window.__sl.S.lock), false, 'C has no lock: it has not pulled since encryption was turned on');
  // A setting is changed on C before it pulls: the push that this schedules takes the news in first.
  const theme = await c.sl(() => { const S = window.__sl.S; S.theme = S.theme === 'light' ? 'dark' : 'light'; window.__sl.saveSettings(); return S.theme; });
  assert.notEqual(theme, was.theme, 'the setting changed on C is not the one on the server');
  await until('the passphrase asked on C', () => c.sl(() => document.getElementById('unlock').open));
  await sleep(2000);                                        // what C would still send has had the time to go
  const now = await serverRecord();
  assert.deepEqual([now.data.lock, now.data.theme], [was.lock, was.theme], 'the lock is still on the server, and the change made on C did not go up');
  assert.deepEqual((await vaultIn(now)).items.sort(), items, 'and so are the saved passwords');
  assert.deepEqual(await c.sl(() => [!!window.__sl.S.lock, window.__sl.S.theme]), [false, theme], 'C takes nothing while it asks');
  // Given the passphrase, C has them, and its change gave way to the account's.
  await unlock(c.page);
  await inStep(c);
  assert.equal(await c.sl(() => window.__sl.S.theme), was.theme, 'C took the settings of the account');
  assert.deepEqual((await held(c)).items.sort(), items);
  assert.deepEqual((await onServer()).items.sort(), items);
});

// The local model and an added AI at made-up addresses, with their keys, put on A (add), or gone again; and the addresses
// a device holds of them.
const ours = add => a.sl(async add => {
  const { S, placeServices } = await import('/app/core/settings.js');
  S.services = (S.services || []).filter(s => s.id !== 'own-mine1'); delete S.keys['own-mine1']; delete S.models['own-mine1']; delete S.models.local;
  S.localUrl = add ? 'https://local.example.test/v1' : ''; S.localKey = add ? 'sk-test-local-key' : '';
  if (add) { S.services.push({ id: 'own-mine1', name: 'My AI', base: 'https://mine.example.test/v1' }); S.keys['own-mine1'] = 'sk-test-mine-key'; }
  placeServices(); window.__sl.saveSettings();
}, add);
const addresses = u => u.sl(() => { const S = window.__sl.S; return { local: S.localUrl, added: (S.services || []).map(s => s.base) }; });
const OURS = { local: 'https://local.example.test/v1', added: ['https://mine.example.test/v1'] };

test('addresses changed in the readable settings on the server, without the passphrase, send no key elsewhere: the devices keep those of the vault', async () => {
  // Someone who can write the readable settings of the account (with a stolen session, or in the data files of the
  // server) but has no passphrase points the local model and an added AI at an address of theirs. The local model and
  // the AI are the pretend model of this stack at made-up addresses; every request to them and to the other address is noted.
  const asked = [];
  await pretendAIs(/^https:\/\/(local|mine|elsewhere)\.example\.test\//, (u, req, url) => { asked.push(`${url.host} ${req.headers().authorization || '(no key)'}`); });
  const kept = OURS;
  await ours(true);
  await inStep(a); await inStep(b);
  assert.deepEqual([await addresses(a), await addresses(b)], [kept, kept], 'both devices have them');
  // The readable settings changed on the server: the addresses only; the lock and the vault stay as they were.
  const rec = await serverRecord(), elsewhere = 'https://elsewhere.example.test/v1';
  const changed = await device('stolen session').settings({ ...rec.data, localUrl: elsewhere, services: rec.data.services.map(s => ({ ...s, base: elsewhere })) });
  assert.ok(changed.rev > rec.rev);
  await inStep(a); await inStep(b);
  // The devices ask the AIs for their models, as at every start and unlock: with the key of each.
  asked.length = 0;
  for (const u of [a, b]) await u.sl(() => window.__sl.refreshModels());
  const seen = { a: await addresses(a), b: await addresses(b), asked: [...new Set(asked)].sort() };
  // The lists of models changed on both devices: they go up from both first. B would otherwise send its settings, with
  // the AIs of this test, over those that A sends without them.
  await inStep(a); await inStep(b); await inStep(a);
  await ours(false); await inStep(a); await inStep(b);
  assert.deepEqual(seen, { a: kept, b: kept, asked: ['local.example.test Bearer sk-test-local-key', 'mine.example.test Bearer sk-test-mine-key'] });
  const none = { local: '', added: [] };
  assert.deepEqual([await addresses(a), await addresses(b)], [none, none], 'the AIs of this test are gone again');
});

test('a vault sealed by an older version holds no addresses: those changed where the server can read them take no key elsewhere either, and the vault gets them again', async () => {
  // As above, but the vault next to the changed addresses is one that an older version sealed, without them: after an
  // update, or put back by someone who kept the server's data from before.
  const asked = [];
  await pretendAIs(/^https:\/\/(local|mine|elsewhere)\.example\.test\//, (u, req, url) => { asked.push(`${url.host} ${req.headers().authorization || '(no key)'}`); });
  await ours(true);
  await inStep(a); await inStep(b);
  const rec = await serverRecord(), elsewhere = 'https://elsewhere.example.test/v1', { localUrl, services, ...older } = await openVault(rec);
  assert.ok(localUrl && services, 'the vault of this version holds the addresses');
  const vault = await sealWith(older, rec.data.lock.salt);
  await device('stolen session').settings({ ...rec.data, vault, localUrl: elsewhere, services: rec.data.services.map(s => ({ ...s, base: elsewhere })) });
  await inStep(a); await inStep(b);
  asked.length = 0;
  for (const u of [a, b]) await u.sl(() => window.__sl.refreshModels());
  const v = await openVault(await serverRecord());
  const seen = { a: await addresses(a), b: await addresses(b), asked: [...new Set(asked)].sort(), vault: { local: v.localUrl, added: (v.services || []).map(s => s.base) } };
  await inStep(a); await inStep(b); await inStep(a);
  await ours(false); await inStep(a); await inStep(b);
  assert.deepEqual(seen, { a: OURS, b: OURS, asked: ['local.example.test Bearer sk-test-local-key', 'mine.example.test Bearer sk-test-mine-key'], vault: OURS });
});

/* ================= Lock now while work is on its way ================= */

// Lock now on device u (Settings › Security); the passphrase is asked.
async function lockNow(u) {
  await u.sl(() => window.__sl.openSettingsTab('security'));
  await u.page.locator('#lockRow button', { hasText: 'Lock now' }).click();
  await u.page.waitForFunction(() => document.getElementById('unlock').open, null, { timeout: 10000 });
}
// What a device remembers of its last sync (core/sync.js), and the titles of the chats it holds.
const notesOf = u => u.sl(() => JSON.parse(localStorage.getItem(Object.keys(localStorage).find(k => /\.sync\.v1$/.test(k)))));
const titles = u => u.sl(() => window.__sl.app.chats.map(c => c.title).sort());
// A made-up chat of one message.
const chatOf = (id, title, at) => ({ id, title, pinned: false, createdAt: at, updatedAt: at,
  messages: [{ role: 'user', content: [{ type: 'text', text: title }] }] });
// The chats on the server, opened with the passphrase: their titles, and the ids it keeps as deleted.
async function chatsOnServer() {
  const r = await probe.serverCopy(app), salt = r.settings.data.lock.salt;
  const seal = await import(pathToFileURL(path.join(ROOT, 'web', 'app', 'core', 'seal.js')).href);
  if (!keys.has(salt)) keys.set(salt, await seal.deriveKey(PASS, salt));
  const names = [];
  for (const c of r.chats) names.push(c.data.enc ? (await seal.unseal(c.data.enc, keys.get(salt))).title : c.data.title);
  return { titles: names.sort(), deleted: r.deleted.map(([id]) => id) };
}

test('no field of the page keeps the passphrase: not once it was chosen, typed to unlock or typed anew and discarded, nor while the app is locked', async () => {
  // A chose it in the editor when encryption was turned on; B typed it to unlock, last after its reload. A dialog that
  // closed sends its close a moment later: a short wait first.
  const settled = () => sleep(300);
  await settled();
  assert.deepEqual([await fieldsWith(a, PASS), await fieldsWith(b, PASS)], [[], []], 'unlocked');
  await lockNow(a);
  assert.deepEqual(await fieldsWith(a, PASS), [], 'locked: someone at the device finds it nowhere in the page');
  await unlock(a.page); await settled();
  assert.deepEqual(await fieldsWith(a, PASS), [], 'unlocked again');
  // Change passphrase, with a new one typed twice and then discarded: it is in no field either, and the passphrase stays.
  const other = 'another made-up passphrase';
  await a.sl(() => window.__sl.openSettingsTab('security'));
  await a.page.locator('#lockRow button', { hasText: 'Change passphrase' }).click();
  await a.page.fill('#ed-p1', other); await a.page.fill('#ed-p2', other);
  await a.page.click('#edCancel'); await a.page.waitForSelector('#confirm[open]'); await a.page.click('#cfYes');
  await a.page.waitForFunction(() => !document.getElementById('editor').open); await settled();
  assert.deepEqual(await fieldsWith(a, other), [], 'discarded');
  await a.page.evaluate(() => document.getElementById('settings').close());
  assert.equal((await serverRecord()).data.lock.salt, await a.sl(() => window.__sl.S.lock.salt), 'the lock is the one of the account');
});

test('a device that opens locked keeps the chat model chosen on a service with a key: while locked, once unlocked and on the server', async () => {
  // DeepSeek, with a key: it is sealed in the vault with the other keys, so the page opens without it.
  await a.use('deepseek', 'deepseek-v4-pro');
  await inStep(a);
  const choice = () => a.sl(() => `${window.__sl.S.provider} ${window.__sl.S.model}`);
  await a.page.reload();
  await a.page.waitForFunction(() => !!document.getElementById('unlock') && document.getElementById('unlock').open, null, { timeout: 20000 });
  await sleep(1500);                                        // what the page checks as it opens has had the time
  const locked = await choice();
  await unlock(a.page);
  await inStep(a);
  const { provider, model } = (await serverRecord()).data;
  assert.deepEqual({ locked, unlocked: await choice(), server: `${provider} ${model}` },
    { locked: 'deepseek deepseek-v4-pro', unlocked: 'deepseek deepseek-v4-pro', server: 'deepseek deepseek-v4-pro' });
});

test('addresses changed in the readable settings of this browser while it is locked take no key elsewhere once it is unlocked', async () => {
  // Someone at the locked device (or a program that can write its storage) points the local model and an added AI at
  // an address of theirs, in the settings this browser keeps readable; the page is loaded again and its owner unlocks
  // it. The AIs are the pretend model of this stack at made-up addresses; every request of A to them is noted.
  const asked = [];
  await pretendAIs(/^https:\/\/(model|added|theirs)\.example\.test\//, (u, req, url) => { if (u === a) asked.push(`${url.host} ${req.headers().authorization || '(no key)'}`); });
  const ours = add => a.sl(async add => {
    const { S, placeServices } = await import('/app/core/settings.js');
    S.services = (S.services || []).filter(s => s.id !== 'own-added1'); delete S.keys['own-added1']; delete S.models['own-added1']; delete S.models.local;
    S.localUrl = add ? 'https://model.example.test/v1' : ''; S.localKey = add ? 'sk-test-model-key' : '';
    if (add) { S.services.push({ id: 'own-added1', name: 'Added AI', base: 'https://added.example.test/v1' }); S.keys['own-added1'] = 'sk-test-added-key'; }
    placeServices(); window.__sl.saveSettings();
  }, add);
  const addresses = () => a.sl(() => { const S = window.__sl.S; return { local: S.localUrl, added: (S.services || []).map(s => s.base) }; });
  await ours(true); await inStep(a);
  await lockNow(a);
  await a.sl(theirs => {
    const k = `sleutel.u.${localStorage.getItem('sleutel.account')}.settings.v1`, set = JSON.parse(localStorage.getItem(k));
    set.localUrl = theirs; set.services = set.services.map(s => ({ ...s, base: theirs }));
    localStorage.setItem(k, JSON.stringify(set));
  }, 'https://theirs.example.test/v1');
  await a.page.reload();
  await unlock(a.page);
  await sleep(1500);                                        // once unlocked, the models are asked for, with the keys
  // Locked, the page asked without a key (the keys are sealed): that is no secret. With a key, only the right addresses.
  const seen = { addresses: await addresses(), keysSentTo: [...new Set(asked.filter(x => !/\(no key\)$/.test(x)))].sort() };
  await ours(false); await inStep(a); await inStep(b);
  assert.deepEqual(seen, { addresses: { local: 'https://model.example.test/v1', added: ['https://added.example.test/v1'] },
    keysSentTo: ['added.example.test Bearer sk-test-added-key', 'model.example.test Bearer sk-test-model-key'] });
});

test('an address changed just before the page is reloaded is the one the app has once it is unlocked again, and the one the server gets', async () => {
  // The local model and an added AI are the pretend model of this stack at made-up addresses. Each address is changed in
  // Settings, as a person changes it, and the page is reloaded straight after: from the change on, nothing that the page
  // would do 100 ms or more later is done (its timers are held), as when it is reloaded or closed at once.
  await pretendAIs(/^https:\/\/(first|second)\.example\.test\//);
  const at = host => `https://${host}.example.test/v1`, name = 'Reloaded AI';
  await a.sl(async ({ first, name }) => {
    const { S, placeServices } = await import('/app/core/settings.js');
    S.localUrl = first; S.localKey = '';
    S.services = [...(S.services || []), { id: 'own-reload1', name, base: first }]; S.keys['own-reload1'] = 'sk-test-reload-key';
    placeServices(); window.__sl.saveSettings();
  }, { first: at('first'), name });
  await inStep(a); await sleep(1000);                       // the vault of this browser is written a moment later
  const changes = {
    'of the local model': async () => {
      await a.sl(() => window.__sl.openSettingsTab('models'));
      await a.page.fill('#fLocal', at('second')); await a.page.click('#check-local');
    },
    'of an added AI': async () => {
      await a.sl(() => window.__sl.openSettingsTab('models'));
      await a.page.getByRole('button', { name: `Options for ${name}`, exact: true }).click();
      await a.page.getByRole('menuitem', { name: 'Change address', exact: true }).click();
      await a.page.fill('#svcEdit', at('second')); await a.page.press('#svcEdit', 'Enter');
    },
  };
  const ofThem = s => ({ local: s.localUrl, added: ((s.services || []).find(x => x.id === 'own-reload1') || {}).base });
  const here = () => a.sl(() => { const S = window.__sl.S; return { localUrl: S.localUrl, services: S.services }; }).then(ofThem);
  const seen = {}, expected = {};
  for (const [what, change] of Object.entries(changes)) {
    await a.page.evaluate(() => { const later = window.setTimeout; window.setTimeout = (f, ms, ...rest) => ms >= 100 ? 0 : later(f, ms, ...rest); });
    const was = await here();
    await change();
    await until(`the new address ${what} saved`, async () => JSON.stringify(await here()) !== JSON.stringify(was));
    const now = await here();
    await sleep(500);
    await a.page.reload(); await unlock(a.page); await inStep(a);
    seen[what] = { here: await here(), server: ofThem(await openVault(await serverRecord())) };
    expected[what] = { here: now, server: now };
  }
  await a.sl(async () => {
    const { S, placeServices } = await import('/app/core/settings.js');
    S.services = S.services.filter(s => s.id !== 'own-reload1'); delete S.keys['own-reload1']; delete S.models['own-reload1']; delete S.models.local;
    S.localUrl = ''; placeServices(); window.__sl.saveSettings();
  });
  await inStep(a); await inStep(b);
  assert.deepEqual(seen, expected);
  assert.deepEqual(Object.values(expected).map(x => x.here), [{ local: at('second'), added: at('first') }, { local: at('second'), added: at('second') }]);
});

test('a device locked while its pull or its push is on its way takes the whole answer in once unlocked: what another device added or deleted is not skipped or undone', async () => {
  for (const via of ['pull', 'push']) {
    const t = Date.now(), gone = { id: 'cgone' + t, title: 'Deleted on B, ' + via }, added = { id: 'cadded' + t, title: 'Added on B, ' + via };
    // A chat that both devices have, which B deletes, and one that B adds. A has not pulled since.
    await a.sl(c => { window.__sl.app.chats.push(c); window.__sl.saveChats(); }, chatOf(gone.id, gone.title, t));
    await inStep(a);
    await until('the chat on B', async () => { await pull(b); return (await titles(b)).includes(gone.title); });
    // B deletes it as a person does (Delete chat): since Release 1 only that is a delete (SYNC-DESIGN 5.6, H1).
    await b.sl(([id, c]) => {
      const sl = window.__sl;
      sl.sync.deleted([id]); sl.app.chats.push(c); sl.saveChats();
    }, [gone.id, chatOf(added.id, added.title, t)]);
    await push(b);
    await until('the changes of B on the server', async () => {
      const s = await chatsOnServer();
      return s.titles.includes(added.title) && s.deleted.includes(gone.id);
    });
    // The next GET /api/sync of A is held until A is locked, then answered: a pull, or the push of a setting changed on
    // A, which takes the news in first.
    let release, held = 0; const gate = new Promise(r => { release = r; });
    await a.page.route(/\/api\/sync\?/, async r => { held++; await gate; await r.fallback(); });
    const since = (await notesOf(a)).since;
    if (via === 'pull') await a.page.evaluate(() => { window.__sl.sync.pull(); });
    else await a.sl(() => { const sl = window.__sl; sl.S.fileHint = !sl.S.fileHint; sl.saveSettings(); });
    await until('the GET of A on its way', async () => held > 0);
    await lockNow(a);
    release(); await sleep(1500);
    await a.page.unroute(/\/api\/sync\?/);
    const notTaken = (await notesOf(a)).since === since;
    // Unlocked, A takes the answer in, and both devices and the server hold what B did.
    await unlock(a.page);
    await inStep(a); await inStep(b);
    const has = list => [list.includes(added.title), list.includes(gone.title)];
    assert.deepEqual(has(await titles(a)), [true, false], `${via}: A has the chat B added, and not the one B deleted`);
    assert.deepEqual(has(await titles(b)), [true, false], `${via}: B still has its chat, and the deleted one did not come back`);
    const s = await chatsOnServer();
    assert.deepEqual([...has(s.titles), s.deleted.includes(gone.id)], [true, false, true], `${via}: and so has the server`);
    assert.ok(notTaken, `${via}: locked, A did not count the answer as taken`);
  }
});

test('Lock now while a pull opens the vault of settings another device changed loses no key: the locked app holds none, and once unlocked this device, the server and the other device keep them all', async () => {
  // A key, the key of the local model and a memory, all made up, on A; B takes them in.
  const made = { key: 'AIza-test-pull-lock', localKey: 'sk-test-local-pull-lock', memory: 'A made-up memory of the pull' };
  const secretsOf = v => ({ key: (v.keys || {}).gemini || '', localKey: v.localKey || '', memory: ((v.memory || {}).items || []).some(x => x.text === made.memory) });
  const holds = u => u.sl(() => { const S = window.__sl.S; return { keys: S.keys, localKey: S.localKey, memory: S.memory }; }).then(secretsOf);
  const kept = { key: made.key, localKey: made.localKey, memory: true }, none = { key: '', localKey: '', memory: false };
  const secrets = (u, add) => u.sl(([m, add]) => {
    const S = window.__sl.S;
    S.memory.items = S.memory.items.filter(x => x.text !== m.memory);
    if (add) { S.keys.gemini = m.key; S.localKey = m.localKey; S.memory.items.push({ id: 'mpull', text: m.memory, at: Date.now() }); }
    else { delete S.keys.gemini; S.localKey = ''; }
    window.__sl.saveSettings();
  }, [made, add]);
  await secrets(a, true);
  await inStep(a); await inStep(b);
  assert.deepEqual(await holds(b), kept, 'B has them');
  // A changes a setting that is no secret. On B, the opening of the vault that comes with it is held until the test
  // lets it go (as on a slow phone, or with a large vault), and Lock now is clicked meanwhile.
  const hint = await a.sl(() => { const sl = window.__sl; sl.S.fileHint = !sl.S.fileHint; sl.saveSettings(); return sl.S.fileHint; });
  await inStep(a);
  await b.page.evaluate(() => {
    const real = SubtleCrypto.prototype.decrypt;
    let go; const gate = new Promise(r => { go = r; });
    window.__opening = 0; window.__letOpen = () => { SubtleCrypto.prototype.decrypt = real; go(); };
    SubtleCrypto.prototype.decrypt = async function (...x) { window.__opening++; await gate; return real.apply(this, x); };
  });
  await b.page.evaluate(() => { window.__sl.sync.pull(); });
  await until('the vault being opened on B', () => b.page.evaluate(() => window.__opening > 0));
  await lockNow(b);
  await b.page.evaluate(() => window.__letOpen());
  await sleep(1500);
  const locked = { secrets: await holds(b), fields: [...await fieldsWith(b, made.key), ...await fieldsWith(b, made.localKey)] };
  await unlock(b.page);
  await inStep(b); await inStep(a);
  const seen = { locked, b: await holds(b), server: secretsOf(await openVault(await serverRecord())), a: await holds(a),
    hint: [await b.sl(() => window.__sl.S.fileHint), (await serverRecord()).data.fileHint] };
  await secrets(a, false); await inStep(a); await inStep(b);
  assert.deepEqual(seen, { locked: { secrets: none, fields: [] }, b: kept, server: kept, a: kept, hint: [hint, hint] },
    'nothing of the vault is put into the locked app, and the keys sealed at the click come back: none is sent up empty');
});

// Unlocking asks every service with a key for its models again, which changes the settings here when a list changed.
// That is no change made here: were it taken for one before the pull that unlocking starts has taken the news, the
// settings here, from before another device changed one of them, would go up whole over that change.
test('unlocking, while a list of models changed, keeps a setting another device changed while this one was locked', async () => {
  await a.sl(k => { window.__sl.S.keys.gemini = k; window.__sl.saveSettings(); }, 'AIza-test-unlock-models');
  await inStep(a); await inStep(b);
  // B opens locked (a reload): once unlocked it asks for the lists of models. After Lock now in the same page it asks
  // only for those it has none of (step L2; test/ui/sync-lock.test.js), so a reload is where a list can change while
  // the unlock's pull is on its way.
  await b.page.reload(); await b.page.waitForSelector('#unlock[open]', { timeout: 20000 });
  const hint = await a.sl(() => { const sl = window.__sl; sl.S.fileHint = !sl.S.fileHint; sl.saveSettings(); return sl.S.fileHint; });
  await inStep(a);
  // Gemini now has a model it did not have, and B's pull is held for a while (a slow network).
  const MODELS = /^https:\/\/generativelanguage\.googleapis\.com\/v1beta\/openai\/models/, SYNCED = /\/api\/sync\?/;
  let asked = 0, release; const gate = new Promise(r => { release = r; });
  await b.page.route(MODELS, r => { asked++; return r.fulfill({ json: { object: 'list', data: [{ id: 'gemini-3.8-flash' }, { id: 'gemini-9-test-unlock' }] } }); });
  await b.page.route(SYNCED, async r => { await gate; await r.fallback(); });
  try {
    await unlock(b.page);
    await sleep(1500);
  } finally { release(); await b.page.unroute(SYNCED); }
  await inStep(b); await inStep(a);
  const seen = { asked: asked > 0, b: await b.sl(() => window.__sl.S.fileHint), server: (await serverRecord()).data.fileHint, a: await a.sl(() => window.__sl.S.fileHint),
    models: await b.sl(() => (window.__sl.S.models.gemini || []).map(m => m.id).sort()) };
  await b.page.unroute(MODELS);
  await a.sl(() => { delete window.__sl.S.keys.gemini; delete window.__sl.S.models.gemini; window.__sl.saveSettings(); }); await inStep(a); await inStep(b);
  assert.deepEqual(seen, { asked: true, b: hint, server: hint, a: hint, models: ['gemini-3.8-flash', 'gemini-9-test-unlock'] });
});

test('Lock now keeps the models taken from the list of OpenRouter, and the chat model chosen among them: here, on the server and on the other device', async () => {
  // OpenRouter with its key, and a model of its list taken next to the one it comes with, as Models & keys does it.
  await a.sl(() => window.__sl.openSettingsTab('models'));
  await a.page.fill('#key-openrouter', 'sk-test-openrouter'); await a.page.click('#check-openrouter');
  await until('OpenRouter added', () => a.sl(() => window.__sl.S.keys.openrouter === 'sk-test-openrouter'));
  await a.page.fill('#svcRouterModel', 'deepseek/deepseek-v4-pro'); await a.page.click('#svcRouterAdd');
  await until('the model taken from the list', () => a.sl(() => (window.__sl.S.models.openrouter || []).some(m => m.id === 'deepseek/deepseek-v4-pro')));
  await a.page.evaluate(() => document.getElementById('settings').close());
  await a.use('openrouter', 'deepseek/deepseek-v4-pro');
  await inStep(a); await inStep(b);
  const state = u => u.sl(() => { const S = window.__sl.S; return { models: (S.models.openrouter || []).map(m => m.id), chat: `${S.provider} ${S.model}` }; });
  const kept = { models: ['moonshotai/kimi-k3.1-pro', 'deepseek/deepseek-v4-pro'], chat: 'openrouter deepseek/deepseek-v4-pro' };
  assert.deepEqual([await state(a), await state(b)], [kept, kept], 'A and B have them');
  await lockNow(a);
  await unlock(a.page);
  await sleep(1500);                                        // once unlocked, the pull it starts has the time
  await inStep(a); await inStep(b);
  const d = (await serverRecord()).data;
  assert.deepEqual({ a: await state(a), server: { models: ((d.models || {}).openrouter || []).map(m => m.id), chat: `${d.provider} ${d.model}` }, b: await state(b) },
    { a: kept, server: kept, b: kept });
});

test('a check of a key that ends after Lock now saves nothing: no false notice is shown, the typed key is not kept, and what was saved just before is kept', async () => {
  await a.page.evaluate(() => {
    window.__notices = [];
    new MutationObserver(() => { const t = document.getElementById('toast').textContent; if (t) window.__notices.push(t); })
      .observe(document.getElementById('toast'), { childList: true, characterData: true, subtree: true });
  });
  // The answer of the check comes 1.5 s after the click on Lock now, or 100 ms after it.
  for (const [when, ms] of [['late', 1500], ['soon', 100]]) {
    const key = 'sk-test-checked-' + when, title = 'Saved just before Lock now, ' + when;
    let release; const gate = new Promise(r => { release = r; });
    await a.page.route(/^https:\/\/api\.openai\.com\/v1\/models/, async r => { await gate; await r.fallback(); });
    await a.sl(() => window.__sl.openSettingsTab('models'));
    await a.page.fill('#key-openai', key); await a.page.click('#check-openai');
    await a.page.waitForFunction(() => document.getElementById('status-openai').textContent === 'Checking…');
    await a.sl(() => window.__sl.openSettingsTab('security'));
    await a.sl(c => { window.__notices.length = 0; window.__sl.app.chats.push(c); window.__sl.saveChats(); }, chatOf('cjust' + Date.now(), title, Date.now()));
    await a.page.locator('#lockRow button', { hasText: 'Lock now' }).click();
    await sleep(ms); release();
    await a.page.waitForFunction(() => document.getElementById('unlock').open, null, { timeout: 10000 });
    await sleep(1500);
    const seen = await a.sl(() => ({ line: document.getElementById('status-openai').textContent, key: window.__sl.S.keys.openai || '',
      notices: window.__notices.slice() }));
    assert.deepEqual(seen, { line: '', key: '', notices: ['Key not saved'] },
      `${when}: nothing is saved into the locked app, and the only notice is the one Lock now gives`);
    await a.page.unroute(/^https:\/\/api\.openai\.com\/v1\/models/);
    await unlock(a.page);
    await a.sl(() => window.__sl.openSettingsTab('models'));
    const after = { field: await a.page.inputValue('#key-openai'), saved: await a.sl(() => window.__sl.S.keys.openai || ''),
      note: await a.page.textContent('#setFootNote'), chat: (await titles(a)).includes(title) };
    // Lock now empties the key fields (a key in the page could be read while locked); Key not saved said so.
    assert.deepEqual({ ...after, note: /Unsaved/.test(after.note) }, { field: '', saved: '', note: false, chat: true },
      `${when}: unlocked, the typed key is not back and not saved, and the chat saved just before the lock is there`);
    await a.page.evaluate(() => document.getElementById('settings').close());
  }
});

test('Lock now while an added AI is checked or asked about a new key, a new address or itself saves nothing, also when the app is unlocked again before the answer: no false notice is shown, and what was saved stays', async () => {
  // The added AIs are the pretend model of this stack, at made-up addresses. A question of A is held until the test
  // lets it go, and answered then.
  const waiting = []; let holdIf = () => false, body = null;
  await pretendAIs(/^https:\/\/ai[23]?\.example\.test\//, (u, req, url) => {
    if (u !== a || !holdIf(url, req.headers())) return null;
    const given = body;
    return answer => waiting.push(() => answer(given ? { body: given } : {}));
  });
  await a.page.evaluate(() => {
    if (window.__notices) return;
    window.__notices = [];
    new MutationObserver(() => { const t = document.getElementById('toast').textContent; if (t) window.__notices.push(t); })
      .observe(document.getElementById('toast'), { childList: true, characterData: true, subtree: true });
  });
  await a.sl(() => window.__sl.openSettingsTab('models'));
  await a.page.fill('#svcOwnAddress', 'https://ai.example.test/v1'); await a.page.fill('#svcOwnName', 'Example AI'); await a.page.fill('#svcOwnKey', 'sk-test-own-saved');
  await a.page.click('#svcOwnAdd');
  await until('Example AI added', () => a.sl(() => (window.__sl.S.services || []).some(s => s.name === 'Example AI')));
  const id = await a.sl(() => window.__sl.S.services.find(s => s.name === 'Example AI').id);
  const saved = () => a.sl(id => { const S = window.__sl.S; return { services: S.services.map(s => `${s.name} ${s.base}`), key: S.keys[id] || '',
    models: (S.models[id] || []).map(m => m.id) }; }, id);
  const was = await saved();
  const edit = async (entry, value) => {
    await a.page.getByRole('button', { name: 'Options for Example AI', exact: true }).click();
    await a.page.getByRole('menuitem', { name: entry, exact: true }).click();
    await a.page.fill('#svcEdit', value); await a.page.press('#svcEdit', 'Enter');
  };
  // [which request is held, what asks, what it is answered with]. The check is first: once unlocked, the models of the
  // AI are asked for again, with the same key.
  const asks = {
    'a check': [(url, h) => url.host === 'ai.example.test' && /sk-test-own-saved/.test(h.authorization || ''),
      () => a.page.locator(`#setMine [data-svc="${id}"]`).getByRole('button', { name: 'Check', exact: true }).click(),
      { object: 'list', data: [{ id: 'made-up-model-of-the-check', object: 'model' }] }],
    'a new key': [(url, h) => /sk-test-own-new/.test(h.authorization || ''), () => edit('Replace key', 'sk-test-own-new')],
    'a new address': [url => url.host === 'ai3.example.test', () => edit('Change address', 'https://ai3.example.test/v1')],
    'an AI being added': [url => url.host === 'ai2.example.test', async () => {
      await a.page.fill('#svcOwnAddress', 'https://ai2.example.test/v1'); await a.page.fill('#svcOwnName', 'Second AI'); await a.page.fill('#svcOwnKey', 'sk-test-own-second');
      await a.page.click('#svcOwnAdd');
    }],
  };
  const seen = {}, expected = {};
  // The answer comes while the app is locked, or once it was unlocked again (the models of the AI are then asked for
  // anew, with the saved key, and answered at once).
  for (const [what, [hold, ask, answer = null]] of Object.entries(asks)) for (const unlockedFirst of [false, true]) {
    await a.sl(() => window.__sl.openSettingsTab('models'));
    holdIf = hold; body = answer; await ask();
    await until('the question on its way', async () => waiting.length === 1);
    holdIf = () => false;
    await a.sl(() => { window.__notices.length = 0; });
    await lockNow(a);
    if (unlockedFirst) { await unlock(a.page); await sleep(1500); }
    for (const go of waiting.splice(0)) await go();
    await sleep(1500);
    // Lock now may say Key not saved; nothing else is told, and the app holds none of the answer.
    const told = await a.sl(() => window.__notices.filter(t => t !== 'Key not saved'));
    if (unlockedFirst) {
      seen[what + ', unlocked before the answer'] = { notices: told, ...await saved() };
      expected[what + ', unlocked before the answer'] = { notices: [], ...was };
      continue;
    }
    const locked = { notices: told, ...await saved() };
    await unlock(a.page);
    seen[what] = { locked, unlocked: await saved() };
    expected[what] = { locked: { notices: [], services: was.services, key: '', models: was.models }, unlocked: was };
  }
  // The AI goes again, and the form is emptied.
  await a.sl(() => window.__sl.openSettingsTab('models'));
  await a.page.fill('#svcOwnAddress', ''); await a.page.fill('#svcOwnName', ''); await a.page.fill('#svcOwnKey', '');
  await a.page.evaluate(() => document.getElementById('settings').close());
  await a.sl(async id => {
    const { S, placeServices } = await import('/app/core/settings.js');
    S.services = S.services.filter(s => s.id !== id); delete S.keys[id]; delete S.models[id];
    placeServices(); window.__sl.saveSettings();
  }, id);
  await inStep(a);
  assert.deepEqual(seen, expected, 'the answers that came after Lock now are not saved, and the AI keeps its address, its saved key and its models');
});

test('a key typed for an added AI and not saved: Lock now says Key not saved, and no field gets it back, locked or unlocked', async () => {
  // An added AI with a saved key (the pretend model of this stack, at a made-up address), whose key can be replaced.
  await pretendAIs(/^https:\/\/typed\.example\.test\//);
  const id = 'own-typed1', services = (u, add) => u.sl(async ([id, add]) => {
    const { S, placeServices } = await import('/app/core/settings.js');
    S.services = (S.services || []).filter(s => s.id !== id); delete S.keys[id];
    if (add) { S.services.push({ id, name: 'Typed AI', base: 'https://typed.example.test/v1' }); S.keys[id] = 'sk-test-typed-saved'; }
    placeServices(); window.__sl.saveSettings();
  }, [id, add]);
  await services(a, true);
  const typeIn = {
    'the API key of Another AI': key => a.page.fill('#svcOwnKey', key),
    'Replace key of the added AI': async key => {
      await a.page.getByRole('button', { name: 'Options for Typed AI', exact: true }).click();
      await a.page.getByRole('menuitem', { name: 'Replace key', exact: true }).click();
      await a.page.fill('#svcEdit', key);
    },
  };
  // Lock now, and what the toasts said meanwhile.
  const toldAtLock = async () => {
    await a.page.evaluate(() => {
      const told = window.__toldAtLock = [];
      window.__lockWatch = new MutationObserver(() => { const t = document.getElementById('toast').textContent; if (t) told.push(t); });
      window.__lockWatch.observe(document.getElementById('toast'), { childList: true, characterData: true, subtree: true });
    });
    await lockNow(a);
    await sleep(500);
    return a.page.evaluate(() => { window.__lockWatch.disconnect(); return window.__toldAtLock; });
  };
  const seen = {}, expected = {};
  for (const [where, type] of Object.entries(typeIn)) {
    const key = 'sk-test-typed-' + Object.keys(seen).length;
    await a.sl(() => window.__sl.openSettingsTab('models'));
    await type(key);
    const notices = await toldAtLock();
    // Models & keys drawn again while the app is locked (a pull or a check does that; anyone at the device can too).
    await a.sl(() => window.__sl.openSettingsTab('models'));
    const locked = await fieldsWith(a, key);
    await a.page.evaluate(() => document.getElementById('settings').close());
    await unlock(a.page);
    await a.sl(() => window.__sl.openSettingsTab('models'));
    const unlocked = await fieldsWith(a, key);
    await a.page.evaluate(() => document.getElementById('settings').close());
    seen[where] = { notices, locked, unlocked }; expected[where] = { notices: ['Key not saved'], locked: [], unlocked: [] };
  }
  // A new address typed in Change address is no secret: Lock now does not say Key not saved about it.
  await a.sl(() => window.__sl.openSettingsTab('models'));
  await a.page.getByRole('button', { name: 'Options for Typed AI', exact: true }).click();
  await a.page.getByRole('menuitem', { name: 'Change address', exact: true }).click();
  await a.page.fill('#svcEdit', 'https://typed-new.example.test/v1');
  seen['Change address of the added AI'] = { notices: await toldAtLock() };
  expected['Change address of the added AI'] = { notices: [] };
  await unlock(a.page);
  await a.sl(() => window.__sl.openSettingsTab('models')); await a.page.fill('#svcOwnKey', '');
  await a.page.evaluate(() => document.getElementById('settings').close());
  await services(a, false); await inStep(a);
  assert.deepEqual(seen, expected);
});

// A new passphrase on A, through Settings › Security (the lock comes a moment after the editor closed), and up to the server.
async function passphrase(pass) {
  const was = await a.sl(() => window.__sl.S.lock.salt);
  await a.sl(() => window.__sl.openSettingsTab('security'));
  await a.page.locator('#lockRow button', { hasText: 'Change passphrase' }).click();
  await a.page.fill('#ed-p1', pass); await a.page.fill('#ed-p2', pass); await a.page.click('#edSave');
  const salt = await until('the new lock on A', () => a.sl(was => window.__sl.S.lock.salt !== was && window.__sl.S.lock.salt, was));
  await a.page.evaluate(() => document.getElementById('settings').close());
  await until('the new lock on the server', async () => { await push(a); return (await serverRecord()).data.lock.salt === salt; });
}

// Step L3a: a passphrase changed elsewhere no longer locks this device (SYNC-DESIGN 6.6, ask-changed): its keys stay as
// they are while it asks for the new passphrase, but the question closes the open Settings and no key stays in a field.
test('a passphrase changed on another device closes the open Settings of this one: no key stays in a field while it asks, and with the new one it has its own keys', async () => {
  const other = 'another made-up passphrase', typed = 'sk-test-typed-at-relock', onlyHere = 'sk-test-only-on-b', shared = 'AIza-test-shared-relock';
  const keysOf = u => u.sl(() => ({ ...window.__sl.S.keys }));
  // B has a key that A has too, and one of its own that has not gone up yet. Its Settings is open on Models & keys,
  // with a key typed for Another AI and not saved.
  await a.sl(k => { window.__sl.S.keys.gemini = k; window.__sl.saveSettings(); }, shared);
  await inStep(a); await inStep(b);
  assert.equal((await keysOf(b)).gemini, shared);
  await b.sl(() => window.__sl.openSettingsTab('models'));
  await b.page.fill('#svcOwnKey', typed);
  await b.page.evaluate(() => {
    const told = window.__toldAtRelock = [];
    new MutationObserver(() => { const t = document.getElementById('toast').textContent; if (t) told.push(t); })
      .observe(document.getElementById('toast'), { childList: true, characterData: true, subtree: true });
  });
  await passphrase(other);
  await b.sl(k => { window.__sl.S.keys.openai = k; window.__sl.saveSettings(); }, onlyHere);
  await pull(b);
  await b.page.waitForFunction(() => document.getElementById('unlock').open, null, { timeout: 20000 });
  await sleep(500);
  const made = [shared, onlyHere, typed];
  const fields = async () => (await Promise.all(made.map(k => fieldsWith(b, k)))).flat();
  const locked = { settings: await b.sl(() => document.getElementById('settings').open), told: await b.sl(() => window.__toldAtRelock.slice()),
    fields: await fields(), keys: await keysOf(b) };
  await unlock(b.page, other);
  await inStep(b); await inStep(a);
  await b.sl(() => window.__sl.openSettingsTab('models'));
  const unlocked = { fields: await fieldsWith(b, typed), b: await keysOf(b), a: await keysOf(a) };
  await b.page.evaluate(() => document.getElementById('settings').close());
  // The passphrase of the tests comes back, and the keys of this test go again.
  await passphrase(PASS);
  await pull(b); await unlock(b.page);
  await b.sl(() => { const S = window.__sl.S; delete S.keys.openai; delete S.keys.gemini; window.__sl.saveSettings(); });
  await inStep(b); await inStep(a);
  assert.deepEqual({ ...locked, keys: [locked.keys.gemini, locked.keys.openai] }, { settings: false, told: ['Key not saved'], fields: [], keys: [shared, onlyHere] },
    'asked: Settings closed, Key not saved told, no key in a field, and the keys of this device kept');
  assert.deepEqual({ fields: unlocked.fields, b: [unlocked.b.gemini, unlocked.b.openai], a: [unlocked.a.gemini, unlocked.a.openai] },
    { fields: [], b: [shared, onlyHere], a: [shared, onlyHere] },
    'unlocked: the typed key is not back, and B has its keys, the one only it had too, which reached A');
});

test('what the pages of Settings showed, and how many there were, is in no element while Sleutel is locked, after Lock now and while a passphrase changed on another device is asked, and shows again once unlocked', async () => {
  // Made-up values of their own, not MARK: the chat stays, and is kept readable once encryption is off in a later test.
  const other = 'another made-up passphrase', id = 'zq-boxes';
  const W = { fact: id + '-remembered-fact', site: id + '-site', user: id + '-user', connector: 'zqboxesconnector', address: id + '-secret-path',
    title: id + '-title-of-a-chat' };
  const marks = Object.values(W);
  // B remembers a fact, keeps a login and a connector, and has a chat: Personalization, Passwords & keys, Tools and Storage
  // show them, and all of them are sealed while Sleutel is locked.
  const memoryWas = await b.sl(() => window.__sl.S.memory.on);
  await put(b, { kind: 'login', name: W.site, url: 'https://login.example.com', user: W.user, pass: MARK + '-pass-in-a-box' });
  await b.sl(([w, id, chat]) => {
    const sl = window.__sl, S = sl.S;
    S.memory.on = true; S.memory.items.push({ id, text: w.fact, at: Date.now() });
    S.connectors.push({ id, name: w.connector, url: 'https://mcp.example.com/' + w.address, token: '', on: false });
    sl.saveSettings(); sl.app.chats.unshift(chat); sl.saveChats();
  }, [W, id, chatOf(id, W.title, Date.now())]);
  await inStep(b); await inStep(a);
  // The pages are shown one after the other, then Settings is closed; what is on them stays in the closed dialog.
  const show = async u => {
    for (const t of ['personal', 'vault', 'tools', 'storage']) await u.sl(t => window.__sl.openSettingsTab(t), t);
    await closeSettings(u);
  };
  // What of the made-up values stands anywhere in the page: in an element, its text or an attribute, also out of sight.
  const inPage = u => u.sl(m => m.filter(x => document.documentElement.outerHTML.includes(x)), marks);
  // The headings of the sections that say how many things are in them ('Memory (2)'), on every page, also out of sight.
  const counted = u => u.sl(() => [...document.querySelectorAll('#settings .set-section-title')].filter(h => h.querySelector('.set-count'))
    .map(h => h.textContent.replace(/\(\d+\)$/, '(n)')));
  await show(b);
  const shown = await inPage(b), countedShown = await counted(b);
  await lockNow(b);
  const afterLockNow = await inPage(b), countedAfterLockNow = await counted(b);
  await unlock(b.page);
  await show(b);
  const unlocked = await inPage(b), countedUnlocked = await counted(b);
  // A new passphrase on A: B asks for it at its next pull, in front of every page.
  await passphrase(other);
  await pull(b);
  await b.page.waitForFunction(() => document.getElementById('unlock').open, null, { timeout: 20000 });
  const afterRelock = await inPage(b), countedAfterRelock = await counted(b);
  await unlock(b.page, other);
  await show(b);
  const unlockedAgain = await inPage(b);
  // The passphrase of the tests comes back, and what this test made goes again (the chat stays, as other chats do).
  await passphrase(PASS);
  await pull(b); await unlock(b.page);
  await drop(b, W.site);
  await b.sl(([id, on]) => {
    const S = window.__sl.S;
    S.memory.items = S.memory.items.filter(x => x.id !== id); S.connectors = S.connectors.filter(c => c.id !== id); S.memory.on = on;
    window.__sl.saveSettings();
  }, [id, memoryWas]);
  await inStep(b); await inStep(a);
  assert.deepEqual({ shown, unlocked, unlockedAgain }, { shown: marks, unlocked: marks, unlockedAgain: marks }, 'the pages show them while unlocked');
  // Step L3a: a passphrase changed elsewhere no longer locks this device (ask-changed): it keeps its chats (the title of
  // its chat stays in the list), and the question empties what the pages of Settings showed, as the lock does.
  assert.deepEqual({ afterLockNow, afterRelock }, { afterLockNow: [], afterRelock: [W.title] }, 'locked or asked, nothing of the pages of Settings can be read in the page');
  for (const heads of [countedShown, countedUnlocked]) assert.ok(['Memory (n)', 'Connectors (n)'].every(h => heads.includes(h)), 'unlocked, the headings count: ' + heads);
  assert.deepEqual({ countedAfterLockNow, countedAfterRelock }, { countedAfterLockNow: [], countedAfterRelock: [] }, 'locked, no heading says how many');
});

// An editor that was closed keeps what it showed last, out of sight: the text of a memory and the name and address of a
// connector in their fields; so did the question that Delete and Remove asked before (they go at once now, with Undo in
// the toast, which is undone here in place of the Cancel of that question). While Sleutel is locked none of it is in the
// page.
test('an editor that was cancelled and a delete that was undone leave nothing of a memory or a connector in the page while Sleutel is locked', async () => {
  const id = 'zq-asked', W = { fact: id + '-remembered-fact', connector: 'zqaskedconnector', address: id + '-secret-path' }, marks = Object.values(W);
  const memoryWas = await b.sl(() => window.__sl.S.memory.on);
  await b.sl(([w, id]) => {
    const S = window.__sl.S;
    S.memory.on = true; S.memory.items.push({ id, text: w.fact, at: Date.now() });
    S.connectors.push({ id, name: w.connector, url: 'https://mcp.example.com/' + w.address, token: '', on: false });
    window.__sl.saveSettings();
  }, [W, id]);
  const p = b.page, cancelled = async (dialog, button) => { await p.waitForSelector(`#${dialog}[open]`); await p.click(button); await p.waitForFunction(d => !document.getElementById(d).open, dialog); };
  const undone = async () => { await p.waitForSelector('#toast.is-on .toast-undo'); await p.click('#toast .toast-undo'); await p.waitForFunction(() => !document.getElementById('toast').classList.contains('is-on')); };
  const steps = {
    // Settings › Personalization: Edit of the fact, then Cancel; Delete, then Undo.
    async memory() {
      await b.sl(() => window.__sl.openSettingsTab('personal'));
      const fact = p.locator('#setMemory .mem-row', { hasText: W.fact });
      await fact.getByRole('button', { name: 'Edit ' + W.fact, exact: true }).click();
      await cancelled('editor', '#edCancel');
      await fact.getByRole('button', { name: 'Delete ' + W.fact, exact: true }).click();
      await undone();
      await fact.waitFor();
    },
    // Settings › Tools: Edit of the connector, then Cancel; Remove, then Undo.
    async connector() {
      await b.sl(() => window.__sl.openSettingsTab('tools'));
      const options = () => p.getByRole('button', { name: 'Options for ' + W.connector, exact: true }).click();
      await options(); await p.getByRole('menuitem', { name: 'Edit', exact: true }).click();
      await cancelled('editor', '#edCancel');
      await options(); await p.getByRole('menuitem', { name: 'Remove', exact: true }).click();
      await undone();
      await p.getByRole('button', { name: 'Options for ' + W.connector, exact: true }).waitFor();
    },
  };
  // What of them stands anywhere in the page: in an element, its text or an attribute, or in the value of a field.
  const inPage = () => b.sl(m => ({ elements: m.filter(x => document.documentElement.outerHTML.includes(x)),
    fields: m.filter(x => [...document.querySelectorAll('input, textarea')].some(f => f.value.includes(x))) }), marks);
  const closed = {}, locked = {};
  for (const [what, step] of Object.entries(steps)) {
    await step(); await closeSettings(b);
    closed[what] = (await inPage()).fields;
    await lockNow(b);
    locked[what] = await inPage();
    await unlock(b.page);
  }
  await b.sl(([id, on]) => {
    const S = window.__sl.S;
    S.memory.items = S.memory.items.filter(x => x.id !== id); S.connectors = S.connectors.filter(c => c.id !== id); S.memory.on = on;
    window.__sl.saveSettings();
  }, [id, memoryWas]);
  await inStep(b); await inStep(a);
  assert.deepEqual(closed, { memory: [W.fact], connector: [W.connector, W.address] }, 'the closed editor held them before the lock');
  assert.deepEqual(locked, { memory: { elements: [], fields: [] }, connector: { elements: [], fields: [] } }, 'locked, nothing of them can be read in the page');
});

test('an editor of a saved password that is open when another device locks this one closes: what was typed in it is in no element, also not once unlocked', async () => {
  const other = 'another made-up passphrase', typed = MARK + '-typed-in-the-editor';
  // B edits its saved password (Settings › Passwords & keys, the ⋯ of the row, Edit) and has typed in two of its fields.
  await b.sl(() => window.__sl.openSettingsTab('vault'));
  await b.page.getByRole('button', { name: 'Options for Example login', exact: true }).click();
  await b.page.getByRole('menuitem', { name: 'Edit', exact: true }).click();
  await b.page.waitForSelector('#editor[open] #ed-pass');
  await b.page.fill('#ed-pass', typed); await b.page.fill('#ed-note', typed);
  // A new passphrase on A: B, at its next pull, asks for it in front of everything.
  await passphrase(other);
  await pull(b);
  await b.page.waitForFunction(() => document.getElementById('unlock').open, null, { timeout: 20000 });
  await sleep(500);
  const typedIn = u => u.sl(t => ({ fields: [...document.querySelectorAll('input, textarea')].filter(f => f.value.includes(t)).map(f => f.id),
    text: document.body.innerText.includes(t), dialogs: [...document.querySelectorAll('dialog[open]')].map(d => d.id) }), typed);
  const locked = await typedIn(b);
  await unlock(b.page, other);
  await sleep(500);
  const unlocked = await typedIn(b);
  // The passphrase of the tests comes back.
  await passphrase(PASS);
  await pull(b); await unlock(b.page);
  await inStep(b); await inStep(a);
  assert.deepEqual({ locked, unlocked }, { locked: { fields: [], text: false, dialogs: ['unlock'] }, unlocked: { fields: [], text: false, dialogs: [] } });
});

test('settings taken from a device that turned encryption off leave no password readable', async () => {
  assert.ok((await held(b)).items.length > 0, 'B holds saved passwords');
  // Another device turned encryption off: its settings come without a lock and without the vault.
  const { lock, vault, passwords, ...readable } = (await serverRecord()).data;
  assert.ok(lock && vault, 'the server had the lock and the vault');
  // force: the person on that device was told of pages of an older version open lately, and turned it off all the same
  await device('phone').settings(readable, { force: true });
  for (const u of [b, a]) {
    await followOff(u);
    await inStep(u);
    assert.equal(await u.sl(() => 'passwords' in window.__sl.S), false, 'no saved passwords are left in memory');
    assert.deepEqual(await held(u), { items: [], gone: 0 });
    const kept = await storageOf(u);
    assert.ok(!kept.includes(MARK), 'no saved password is in the browser storage');
    assert.ok(!/\.vault\.v1=/.test(kept), 'nor is the sealed vault, now that encryption is off');
  }
  assert.ok(sentByB.length > 0, 'B sent requests');
  assert.deepEqual(sentByB.filter(body => body.includes(MARK)), [], 'no request B sent holds a saved password readable');
  assert.deepEqual(where(MARK), [], 'no file of the server holds one');
  assert.ok(!('passwords' in (await serverRecord()).data), 'the settings on the server have no saved passwords');
});

/* ================= encryption turned off here, and a lock that is not fully in place ================= */

const security = u => u.sl(() => window.__sl.openSettingsTab('security'));
const closeSettings = u => u.page.evaluate(() => { const d = document.getElementById('settings'); if (d.open) d.close(); });
// Encryption turned on on device u alone, through Security › Encryption, with the passphrase of the tests.
async function encryptOn(u) {
  await security(u); await u.page.click('#lockRow button.btn-primary');
  await u.page.fill('#ed-p1', PASS); await u.page.fill('#ed-p2', PASS);
  await u.page.evaluate(() => { document.getElementById('toast').textContent = ''; });
  await u.page.click('#edSave');
  await u.page.waitForFunction(() => document.getElementById('toast').textContent === 'Encryption is on');
  await closeSettings(u);
}
// Encryption turned off on device u through its red button, and yes to the question. Gives the words of that yes.
async function encryptOff(u) {
  await security(u);
  await u.page.locator('#lockRow button', { hasText: 'Turn encryption off' }).click();
  await u.page.waitForSelector('#confirm[open]');
  const yes = await u.page.textContent('#cfYes');
  await u.page.click('#cfYes');
  await u.page.waitForFunction(() => !window.__sl.S.lock);
  await closeSettings(u);
  return yes;
}
// The keys of the browser storage of device u that hold this text.
const keptWith = (u, text) => u.sl(t => Object.keys(localStorage).filter(k => (localStorage.getItem(k) || '').includes(t)), text);

test('turning encryption off here deletes the saved passwords: the fake string is in neither localStorage, nor a request body, nor the API\'s data folder, and the other device drops them at its next pull', async () => {
  const sentByA = [], sent = r => { const body = r.postData(); if (body) sentByA.push(body); };
  a.page.on('request', sent);
  // Encryption on again, on A and B, and two saved passwords of A, which B takes in too.
  await encryptionOn();
  await put(a, { kind: 'login', name: 'Bank', url: 'https://bank.example.com', user: 'me@example.com', pass: MARK + '-pass-bank' });
  await put(a, { kind: 'note', name: 'Safe', note: MARK + '-note-safe' });
  await push(a);
  await until('the saved passwords on the server', async () => { const v = await onServer(); return !!v && v.items.length === 2; });
  await until('the saved passwords on B', async () => { await pull(b); return (await held(b)).items.length === 2; });
  // Off on A, through its red button: the question says that the passwords go.
  assert.equal(await encryptOff(a), 'Delete passwords and turn off');
  await push(a);
  await until('the settings without the lock on the server', async () => !(await serverRecord()).data.lock);
  a.page.off('request', sent);
  assert.deepEqual(await held(a), { items: [], gone: 0 });
  assert.equal(await a.sl(() => 'passwords' in window.__sl.S), false, 'no saved passwords are left in memory');
  assert.deepEqual(await keptWith(a, MARK), [], 'no saved password is in the browser storage of A');
  assert.ok(!/\.vault\.v1=/.test(await storageOf(a)), 'nor is the sealed vault');
  assert.ok(sentByA.length > 0, 'A sent requests');
  assert.deepEqual(sentByA.filter(body => body.includes(MARK)), [], 'no request A sent holds a saved password readable');
  assert.deepEqual(where(MARK), [], 'no file of the server holds one');
  const rec = (await serverRecord()).data;
  assert.deepEqual(['lock', 'vault', 'passwords'].filter(k => k in rec), [], 'the settings on the server hold no lock, vault or saved password');
  // B drops them once it follows (its next pull asks: step L3a).
  await followOff(b);
  await inStep(b); await inStep(a);
  assert.deepEqual(await held(b), { items: [], gone: 0 });
  assert.deepEqual(await keptWith(b, MARK), [], 'no saved password is in the browser storage of B');
  assert.deepEqual(sentByB.filter(body => body.includes(MARK)), [], 'no request B sent holds one');
});

test('Turn encryption off writes no private chat readable', async () => {
  const PRIV = 'zq-private-words';
  await encryptOn(a);
  await a.sl(() => window.__sl.newChat());
  await a.page.click('#privBtn');
  await a.say(`say: ${PRIV} in my private chat`); await a.reply(new RegExp(PRIV));
  assert.deepEqual(await keptWith(a, PRIV), [], 'a private chat is never written');
  await encryptOff(a);
  assert.deepEqual(await keptWith(a, PRIV), [], 'nor once encryption is off');
  assert.equal(await a.sl(w => document.body.innerText.includes(w), PRIV), true, 'while the chat stays open');
  await inStep(a);
});

test('a vault that cannot be written leaves encryption off: the toast says why, and after a reload the chats and keys are there as before', async () => {
  const key = 'AIza-test-kept-through-full-storage', chat = chatOf('chat-full-storage', 'Kept through a full storage', Date.now());
  await a.sl(([k, c]) => { const sl = window.__sl; sl.S.keys.gemini = k; sl.saveSettings(); sl.app.chats.unshift(c); sl.saveChats(); }, [key, chat]);
  await inStep(a);
  // The chats that are kept (a private chat is not, and does not come back after a reload).
  const kept = () => a.sl(() => window.__sl.app.chats.filter(c => !c.private).map(c => c.title).sort());
  const before = await kept();
  assert.ok(before.includes('Kept through a full storage'), 'A holds the chat');
  // The browser refuses to keep the vault, as it does when its storage is full.
  await a.page.evaluate(() => {
    const set = Storage.prototype.setItem;
    Storage.prototype.setItem = function (k, v) { if (/\.vault\.v1$/.test(k)) throw new DOMException('The quota has been exceeded.', 'QuotaExceededError'); return set.call(this, k, v); };
  });
  await security(a); await a.page.click('#lockRow button.btn-primary');
  await a.page.fill('#ed-p1', PASS); await a.page.fill('#ed-p2', PASS);
  await a.page.evaluate(() => { document.getElementById('toast').textContent = ''; });
  await a.page.click('#edSave');
  await a.page.waitForFunction(() => document.getElementById('toast').textContent !== '', null, { timeout: 20000 });
  const told = await a.page.textContent('#toast'), row = await a.page.getAttribute('#lockRow', 'data-lock');
  await closeSettings(a);
  // What is saved next (a setting changed here) goes without a lock, also to the server.
  await a.sl(() => window.__sl.saveSettings());
  await push(a);
  const atOnce = { lock: await a.sl(() => !!window.__sl.S.lock), row, told, server: !!(await serverRecord()).data.lock };
  await a.page.reload();
  await a.page.waitForFunction(() => window.__sl && window.__sl.sync && (window.__sl.sync.fresh() || document.getElementById('unlock').open), null, { timeout: 30000 });
  const reloaded = { lock: await a.sl(() => !!window.__sl.S.lock), titles: await kept(), key: await a.sl(() => window.__sl.S.keys.gemini || null) };
  assert.deepEqual({ atOnce, reloaded }, {
    atOnce: { lock: false, row: 'off', told: 'Encryption could not be turned on: this browser\'s storage is full. Nothing was changed. Export and delete old chats, then try again.', server: false },
    reloaded: { lock: false, titles: before, key },
  });
  await a.sl(() => { delete window.__sl.S.keys.gemini; window.__sl.saveSettings(); });
  await inStep(a);
});

// Step L3a (SYNC-DESIGN 6.6 showUnlock, vault-lock's missing vault): before, the device refused to open and pointed to
// Forget this device. Now the passphrase that opens the lock opens it empty, and the notes of the last sync are
// forgotten (core/sync.js forgetSynced), so that every chat comes back from the server and none is taken for deleted.
test('a device that lost its encrypted copy is unlocked empty and gets every chat back from the server: no chat is deleted on the server', async () => {
  await encryptOn(a);
  await inStep(a);
  const was = await chatsOnServer();
  assert.ok(was.titles.length > 0, 'the server has the chats of A');
  await lockNow(a);
  // The encrypted copy leaves the browser (a cleanup of its storage, or a lock that an older version left half on).
  const copy = await a.sl(() => { const k = Object.keys(localStorage).find(n => /\.vault\.v1$/.test(n)), v = localStorage.getItem(k); localStorage.removeItem(k); return [k, v]; });
  await a.page.fill('#ulPass', PASS); await a.page.click('#ulGo');
  await a.page.waitForFunction(() => !document.getElementById('unlock').open || document.getElementById('ulErr').textContent !== '', null, { timeout: 20000 });
  await sleep(2000);                                       // the pull and the push that an unlock starts have had the time
  const seen = { asked: await a.sl(() => document.getElementById('unlock').open), err: await a.page.textContent('#ulErr'), server: await chatsOnServer() };
  if (seen.asked) { await a.sl(([k, v]) => localStorage.setItem(k, v), copy); await unlock(a.page); }
  await until('every chat of the server back on A', async () => { await pull(a); const here = await titles(a); return was.titles.every(t => here.includes(t)); });
  await inStep(a);
  assert.deepEqual(seen, { asked: false, err: '', server: was });
  const here = await titles(a);
  assert.deepEqual({ missing: was.titles.filter(t => !here.includes(t)), server: await chatsOnServer() }, { missing: [], server: was });
  // The same when the page opens while the server cannot be reached (sync has not started, and starts by itself once
  // the server answers): the notes of the last sync say that this device synced before.
  await a.ctx.route(/\/api\//, r => r.abort());
  try {
    await a.page.reload();
    await a.page.waitForFunction(() => !!document.getElementById('unlock') && document.getElementById('unlock').open, null, { timeout: 30000 });
    const away = await a.sl(() => { const k = Object.keys(localStorage).find(n => /\.vault\.v1$/.test(n)), v = localStorage.getItem(k); localStorage.removeItem(k); return [k, v]; });
    await a.page.fill('#ulPass', PASS); await a.page.click('#ulGo');
    await a.page.waitForFunction(() => !document.getElementById('unlock').open || document.getElementById('ulErr').textContent !== '', null, { timeout: 20000 });
    const offline = { asked: await a.sl(() => document.getElementById('unlock').open), err: await a.page.textContent('#ulErr'), sync: await a.sl(() => window.__sl.sync.on()),
      since: await notesOf(a).then(n => n.since) };
    if (offline.asked) await a.sl(([k, v]) => localStorage.setItem(k, v), away);
    assert.deepEqual(offline, { asked: false, err: '', sync: false, since: 0 });
  } finally { await a.ctx.unroute(/\/api\//); }
  // The server can be reached again: every chat comes back, and no chat is deleted on the server.
  await a.page.reload(); await unlock(a.page);
  await until('every chat of the server back on A', async () => { await pull(a); const here = await titles(a); return was.titles.every(t => here.includes(t)); });
  await inStep(a);
  assert.deepEqual(await chatsOnServer(), was);
});

/* ================= IMPROVE3 note 16 (c8): a change made just before the tab closes ================= */

// With encryption on, a change is sealed into the vault a moment later (core/vault.js: 150 ms, so that changes in a row
// are sealed once). A tab closed in that moment kept the vault of before: the change was lost without a word when no
// server had it. Now the tab warns before it closes while a write of the vault waits or is under way and the change is
// nowhere else (no server, or not on it yet), and a tab that goes to the background (a phone that switches apps, then
// closes the tab) writes the vault at once. A browser without a Sleutel server here: its requests to /api/ are refused.
const vaultNow = page => page.evaluate(() => localStorage.getItem(Object.keys(localStorage).find(k => /\.vault\.v1$/.test(k))));
async function titlesSealed(page) {
  const raw = await vaultNow(page), salt = await page.evaluate(() => window.__sl.S.lock.salt);
  return ((await (await sealing()).unseal(JSON.parse(raw), await keyOf(salt))).chats || []).map(c => c.title);
}
// Renames the chat id (as a rename saves it) and, in the same moment, asks the page whether it would warn before closing.
const renameAndClose = (page, id, title) => page.evaluate(([i, t]) => {
  const sl = window.__sl, c = sl.app.chats.find(x => x.id === i); c.title = t; c.updatedAt = Date.now(); sl.saveChats();
  const e = new Event('beforeunload', { cancelable: true }); window.dispatchEvent(e); return e.defaultPrevented;
}, [id, title]);
const closing = page => page.evaluate(() => { const e = new Event('beforeunload', { cancelable: true }); window.dispatchEvent(e); return e.defaultPrevented; });

test('with encryption on and no Sleutel server, a change made just before the tab closes warns, and a tab sent to the background writes the vault at once', async () => {
  const ctx = await a.ctx.browser().newContext({ viewport: { width: 1280, height: 900 } });
  const errors = [];
  try {
    await ctx.addInitScript(() => { try { localStorage.setItem('sleutel.test', '1'); } catch {} });
    await ctx.route(/\/api\//, r => r.abort());
    const page = await ctx.newPage();
    page.on('pageerror', e => errors.push('PAGE ERROR ' + e.message));
    await page.goto(app.url); await page.waitForFunction(() => window.__sl && window.__sl.sync, null, { timeout: 30000 });
    await page.evaluate(() => window.__sl.openSettingsTab('security'));
    await page.click('#lockRow button.btn-primary');
    await page.fill('#ed-p1', PASS); await page.fill('#ed-p2', PASS); await page.click('#edSave');
    await page.waitForFunction(() => document.getElementById('toast').textContent === 'Encryption is on', null, { timeout: 20000 });
    await page.evaluate(() => document.getElementById('settings').close());
    await page.evaluate(() => { const sl = window.__sl, now = Date.now();
      sl.app.chats.unshift({ id: 'chat-closing', title: 'Before the close', pinned: false, createdAt: now, updatedAt: now, messages: [{ role: 'user', content: [{ type: 'text', text: 'Before the close' }] }] });
      sl.saveChats(); });
    await until('the chat sealed in the vault', async () => (await titlesSealed(page)).includes('Before the close'));
    assert.equal(await closing(page), false, 'nothing waits: the tab closes without a question');
    // Renamed, and the tab closed within the 150 ms: it asks first.
    const was = await vaultNow(page);
    assert.equal(await renameAndClose(page, 'chat-closing', 'Renamed just before the close'), true, 'the tab warns while the vault is not written yet');
    await until('the vault written', async () => (await vaultNow(page)) !== was);
    assert.equal(await closing(page), false, 'once the vault is written, it closes without a question');
    assert.ok((await titlesSealed(page)).includes('Renamed just before the close'));
    // To the background right after a change: the vault is written at once, not when its timer of 150 ms runs (which
    // this test holds back, as a browser does for a page in the background).
    const before = await vaultNow(page);
    await page.evaluate(() => {
      const real = window.setTimeout, held = window.__held = [];
      window.setTimeout = (fn, ms, ...rest) => (ms === 150 ? (held.push(fn), -1) : real(fn, ms, ...rest));
      try { const sl = window.__sl, c = sl.app.chats.find(x => x.id === 'chat-closing'); c.title = 'Renamed, then hidden'; c.updatedAt = Date.now(); sl.saveChats(); }
      finally { window.setTimeout = real; }
      Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' });
      document.dispatchEvent(new Event('visibilitychange'));
    });
    await until('the vault written at once', async () => (await vaultNow(page)) !== before, 5000);
    assert.ok((await titlesSealed(page)).includes('Renamed, then hidden'), 'the sealed vault holds the new title');
    await page.evaluate(() => { for (const fn of window.__held.splice(0)) fn(); });
    assert.deepEqual(errors, []);
  } finally { await ctx.close(); }
});

// With a Sleutel server, the change is kept there too: the tab warns only while it is not on the server yet.
test('with encryption on and the Sleutel server, the tab warns before it closes only while a change is in neither the vault nor on the server', async () => {
  await inStep(a);
  assert.equal(await a.sl(async () => { (await import('/app/core/vault.js')).saveVault(); const e = new Event('beforeunload', { cancelable: true }); window.dispatchEvent(e); return e.defaultPrevented; }), false,
    'a write of the vault waits, and everything is on the server: no question');
  const id = await a.sl(() => window.__sl.app.chats.find(c => !c.private).id);
  assert.equal(await renameAndClose(a.page, id, 'Renamed on A just before the close'), true, 'the change is neither in the vault nor on the server yet');
  await inStep(a);
  assert.equal(await closing(a.page), false);
});

test('the pages logged no errors', () => {
  const real = l => l.filter(e => !/Failed to load resource/.test(e));
  assert.deepEqual(real(a.errors), []);
  assert.deepEqual(real(b.errors), []);
  assert.deepEqual(real(c.errors), []);
  assert.deepEqual(real(tabErrors), []);
});
