'use strict';
// Saved passwords on two devices of one person, through the pretend Sleutel server: what one device adds or deletes is
// not undone when the other pushes the older vault it still has, and no copy that can be read ever holds one.
//
// The tests build on each other in this order, and the last one turns encryption off. Encryption is turned on as in
// server-work.test.js, on device A; device B is unlocked with the same passphrase. Both tabs say they are in the
// background, so that they only pull and push when a test says so. Saved passwords are added and deleted through
// core/passwords.js, as the pages that come later do it. Every value is made up.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs'), path = require('path'), http = require('http'), { pathToFileURL } = require('url');
const { stack, open, done, sleep, ROOT } = require('./lib');

let app, a, b;
const PASS = 'correct horse battery staple';
const MARK = 'zq-fake';                        // in every made-up password and note, to find a copy of one wherever it lands
const sentByB = [];                            // the body of every request device B sent
const background = () => Object.defineProperty(document, 'visibilityState', { get: () => 'hidden', configurable: true });

before(async () => {
  app = await stack();
  a = await open(app); b = await open(app);
  for (const u of [a, b]) { await u.ctx.addInitScript(background); await u.page.evaluate(background); }
  b.page.on('request', r => { const body = r.postData(); if (body) sentByB.push(body); });
  await encryptionOn();
});
after(async () => { if (b) await b.close(); if (a) await a.close(); if (app) await app.stop(); await done(); });

/* ================= what the tests share ================= */

async function until(what, see, ms = 30000) {
  for (const end = Date.now() + ms; ;) { const v = await see(); if (v) return v; if (Date.now() > end) throw new Error(`waited ${ms / 1000} s for ${what}`); await sleep(150); }
}
// A request of the same person to the API, as another device of theirs makes it.
const api = (method, route, body) => new Promise((resolve, reject) => {
  const r = http.request({ host: '127.0.0.1', port: app.apiPort, path: '/api' + route, method, headers: body ? { 'content-type': 'application/json', 'x-sleutel': '1' } : {} }, res => {
    let s = ''; res.on('data', d => { s += d; }); res.on('end', () => { try { resolve(JSON.parse(s)); } catch (e) { reject(e); } });
  });
  r.on('error', reject); r.end(body ? JSON.stringify(body) : undefined);
});
// The settings the server keeps ({ rev, data }), null before any were sent.
const serverRecord = async () => (await api('GET', '/sync?since=0')).settings || null;
// The saved passwords in the vault the server keeps, opened with the passphrase (with the app's own sealing): the names
// of the items and the number of deletions. null when the server's settings have no vault.
const keys = new Map();
async function onServer() {
  const rec = await serverRecord(), d = rec && rec.data;
  if (!d || !d.lock || !d.vault) return null;
  const seal = await import(pathToFileURL(path.join(ROOT, 'web', 'app', 'core', 'seal.js')).href);
  if (!keys.has(d.lock.salt)) keys.set(d.lock.salt, await seal.deriveKey(PASS, d.lock.salt));
  const p = (await seal.unseal(d.vault, keys.get(d.lock.salt))).passwords || { items: [], gone: [] };
  return { items: p.items.map(x => x.name), gone: p.gone.length };
}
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
    const m = await import('/app/core/sync-merge.js'), S = window.__sl.S;
    const k = Object.keys(localStorage).find(n => /\.sync\.v1$/.test(n)), meta = k ? JSON.parse(localStorage.getItem(k)) : {};
    return m.signature(m.lockTag(S), m.syncedSettings(S)) === meta.set && meta.since >= rev;
  }, rec ? rec.rev : 0);
});
// A reply on device A: what it cost changes the settings, which go up whole, with the vault A has.
const replyOnA = () => a.sl(() => window.__sl.addSpend('anthropic', 'claude-haiku-5-5', { in: 1200, out: 300 }));
// Everything in a device's browser storage, and every file in the data folder of the server that holds this text.
const storageOf = u => u.sl(() => Object.keys(localStorage).map(k => k + '=' + localStorage.getItem(k)).join('\n'));
const files = dir => fs.readdirSync(dir, { withFileTypes: true }).flatMap(e => e.isDirectory() ? files(path.join(dir, e.name)) : [path.join(dir, e.name)]);
const where = text => files(app.dataDir).filter(f => fs.readFileSync(f, 'utf8').includes(text)).map(f => path.relative(app.dataDir, f));

/* ================= encryption on, on both devices ================= */

// On A as server-work.test.js turns it on, through Settings › Privacy; B then asks for the passphrase and is unlocked.
async function encryptionOn() {
  await a.sl(() => window.__sl.openSettingsTab('privacy'));
  await a.page.click('#lockRow button.btn-primary');
  await a.page.fill('#ed-p1', PASS); await a.page.fill('#ed-p2', PASS); await a.page.click('#edSave');
  await a.page.waitForFunction(() => document.getElementById('toast').textContent === 'Encryption is on');
  await push(a);
  await until('encryption on the server', async () => { const rec = await serverRecord(); return !!rec && !!rec.data.lock && !!rec.data.vault; });
  await until('the passphrase asked on B', async () => { await pull(b); return b.sl(() => document.getElementById('unlock').open); });
  await b.page.fill('#ulPass', PASS); await b.page.click('#ulGo');
  await b.page.waitForFunction(() => !document.getElementById('unlock').open, null, { timeout: 15000 });
  await inStep(b); await inStep(a);
}

/* ================= the tests ================= */

test('an item added on B survives when A pushes an older vault: it stays on B and on the server, and reaches A', async () => {
  await put(b, { kind: 'login', name: 'Example login', url: 'https://example.com/login', user: 'me@example.com', pass: 'zq-fake-pass-added-on-b' });
  await push(b);
  await until('the item on the server', async () => (await onServer()).items.includes('Example login'));
  // A has not pulled since. A reply changes what it spent, and its settings go up before it pulls: with its older
  // vault, which lacks the item.
  assert.deepEqual((await held(a)).items, []);
  await replyOnA(); await push(a);
  await until('the older vault of A on the server', async () => !(await onServer()).items.includes('Example login'));
  // B pulls: it keeps the item, and sends it back.
  await pull(b);
  await until('the item back on the server', async () => (await onServer()).items.includes('Example login'));
  assert.deepEqual((await held(b)).items, ['Example login']);
  // A pulls, and has it too; what it spent stays.
  await until('the item on A', async () => { await pull(a); return (await held(a)).items.includes('Example login'); });
  assert.ok(await a.sl(() => Object.keys(window.__sl.S.spend.days).length > 0), 'what A spent was kept');
  assert.ok((await serverRecord()).data.spend.days, 'and is on the server');
  await inStep(b); await inStep(a);
  assert.deepEqual([(await held(a)).items, (await held(b)).items, (await onServer()).items], [['Example login'], ['Example login'], ['Example login']]);
});

test('an item deleted on B stays deleted when A pushes an older vault', async () => {
  await put(b, { kind: 'note', name: 'Example note', note: 'zq-fake-note-deleted-on-b' });
  await push(b);
  await until('the note on A', async () => { await pull(a); return (await held(a)).items.includes('Example note'); });
  await inStep(a);
  // B deletes it. A has not pulled since, and pushes its older vault, which still has the note.
  await drop(b, 'Example note'); await push(b);
  await until('the deletion on the server', async () => { const s = await onServer(); return !s.items.includes('Example note') && s.gone === 1; });
  await replyOnA(); await push(a);
  await until('the older vault of A on the server', async () => (await onServer()).items.includes('Example note'));
  // B pulls: its deletion wins over the older note, and goes back up.
  await pull(b);
  await until('the note deleted on the server again', async () => { const s = await onServer(); return !s.items.includes('Example note') && s.gone === 1; });
  assert.deepEqual(await held(b), { items: ['Example login'], gone: 1 });
  // A pulls, and deletes it too.
  await until('the note gone on A', async () => { await pull(a); return !(await held(a)).items.includes('Example note'); });
  await inStep(b); await inStep(a);
  assert.deepEqual([await held(a), await held(b), await onServer()], [{ items: ['Example login'], gone: 1 }, { items: ['Example login'], gone: 1 }, { items: ['Example login'], gone: 1 }]);
});

test('settings taken from a device that turned encryption off leave no password readable', async () => {
  assert.ok((await held(b)).items.length > 0, 'B holds saved passwords');
  // Another device turned encryption off: its settings come without a lock and without the vault.
  const { lock, vault, passwords, ...readable } = (await serverRecord()).data;
  assert.ok(lock && vault, 'the server had the lock and the vault');
  await api('PUT', '/settings', { data: readable });
  for (const u of [b, a]) {
    await until('the settings without a lock taken', async () => { await pull(u); return u.sl(() => !window.__sl.S.lock); });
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

test('the pages logged no errors', () => {
  const real = l => l.filter(e => !/Failed to load resource/.test(e));
  assert.deepEqual(real(a.errors), []);
  assert.deepEqual(real(b.errors), []);
});
