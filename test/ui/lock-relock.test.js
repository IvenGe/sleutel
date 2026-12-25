'use strict';
// The text of project files when the lock changes on another device, and when a lock change is cut short here. When
// another device turns encryption on or changes the passphrase, this browser keeps the files as it had them while it asks
// for the passphrase (readable when encryption was off here, as its chats are; sealed with the passphrase from before),
// also after a reload: nothing is held in memory only (step L3b, hand-off (c) of fix-2a-lock-secrets). It loses no file it
// held only under the passphrase from before (one that never reached the server, or reached it sealed with that
// passphrase): it keeps and sends it up with the new one once it is unlocked. A copy on the server that an older Sleutel left sealed with a passphrase that is gone is sent up
// again by a device that keeps the text, with encryption on or off, so that every device reads it again. And the lock
// changed here: Encrypt followed by Lock now leaves no file readable on the server once unlocked, and a reload or Lock now
// while Change passphrase is still reading the files changes nothing. With a Sleutel of its own (see lib.js):
//   SLEUTEL_RUNNER_URL=http://127.0.0.1:18790 SLEUTEL_RUNNER_TOKEN=test node --test test/ui/lock-relock.test.js
// The tests build on each other in this order: devices A and B of one person start without encryption; A turns it on,
// changes the passphrase twice, turns it off, and turns it on once more. B stays in the background and pulls only when a
// test says so. Every text and passphrase is made up.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs'), path = require('path');
const { stack, open, done, sleep } = require('./lib');

let app, a, b;
const P1 = 'a made-up passphrase one', P2 = 'a made-up passphrase two', P3 = 'a made-up passphrase three';
const P4 = 'a made-up passphrase four', P5 = 'a made-up passphrase five';
const W = { lease: 'zq-relock-lease', offline: 'zq-relock-offline', between: 'zq-relock-between', old: 'zq-relock-old', older: 'zq-relock-older',
  remote: 'zq-relock-remote', late: 'zq-relock-late', later: 'zq-relock-later' };
const background = () => Object.defineProperty(document, 'visibilityState', { get: () => 'hidden', configurable: true });

before(async () => {
  app = await stack(); a = await open(app); b = await open(app);
  for (const u of [a, b]) {
    await u.ctx.addInitScript(background); await u.page.evaluate(background);
    await u.page.route(/^http:\/\/localhost:\d+\//, r => r.abort('connectionrefused'));          // nothing runs on this computer
  }
});
after(async () => { for (const u of [b, a]) if (u) await u.close(); if (app) await app.stop(); await done(); });

/* ================= what the tests share ================= */

async function until(what, see, ms = 20000) {
  for (const end = Date.now() + ms; ;) { const v = await see(); if (v) return v; if (Date.now() > end) throw new Error(`waited ${ms / 1000} s for ${what}`); await sleep(150); }
}
// Waits a while for see() to give want, and gives what it gives then.
async function settles(see, want, ms = 20000) {
  const same = v => JSON.stringify(v) === JSON.stringify(want);
  for (const end = Date.now() + ms; ;) { const v = await see(); if (same(v) || Date.now() > end) return v; await sleep(150); }
}
const pull = u => u.sl(() => window.__sl.sync.pull());
// Encryption went from the account (another device turned it off): device u follows by itself when the account's settings
// carry the proof of it, sealed with the key u has (SYNC-DESIGN 6.6, step L3b); without it the lock is a choice (step L3a),
// and u follows once the person answers Turn it off here.
async function followOff(u) {
  await until('encryption off here too', async () => {
    await pull(u);
    if (await u.sl(() => document.getElementById('confirm').open && document.getElementById('cfTitle').textContent === 'Encryption is off for your account')) await u.page.click('#cfAlt');
    return u.sl(() => !window.__sl.S.lock);
  });
}
const push = u => u.sl(() => window.__sl.sync.push());
const filesIn = dir => fs.readdirSync(dir, { withFileTypes: true }).flatMap(e => e.isDirectory() ? filesIn(path.join(dir, e.name)) : [path.join(dir, e.name)]);
const idOf = (u, name) => u.sl(n => { const p = window.__sl.projects.find(x => x.id === 'p-legal'), d = p && p.kb.find(x => x.name === n); return d ? d.id : ''; }, name);
const listed = async (u, name) => { await pull(u); return idOf(u, name); };
// The server's copy of a file of the project Legal: 'sealed', 'readable' or 'none'.
async function serverCopy(u, name) {
  const id = await idOf(u, name), f = id && filesIn(app.dataDir).find(x => path.basename(x) === id + '.json' && path.basename(path.dirname(x)) === 'kb');
  if (!f) return 'none';
  try { return JSON.parse(fs.readFileSync(f, 'utf8')).data.enc ? 'sealed' : 'readable'; } catch { return 'none'; }
}
// The made-up words that can be read in the project files this browser of device u keeps, as anything on the page could
// read them. A database that is not there is not made by the look.
const readableIn = (u, words) => u.page.evaluate(async words => {
  const out = new Set();
  for (const { name } of await indexedDB.databases()) {
    if (!name.startsWith('sleutel-kb-')) continue;
    const db = await new Promise(res => { const r = indexedDB.open(name); r.onupgradeneeded = () => r.transaction.abort(); r.onsuccess = () => res(r.result); r.onerror = () => res(null); });
    if (!db) continue;
    const all = !db.objectStoreNames.contains('docs') ? [] : await new Promise(res => { const r = db.transaction('docs').objectStore('docs').getAll(); r.onsuccess = () => res(r.result); r.onerror = () => res([]); });
    db.close();
    words.filter(w => JSON.stringify(all).includes(w)).forEach(w => out.add(w));
  }
  return [...out];
}, words);
// A file added to the project Legal on device u, as Add files does it.
const addFile = (u, name, text) => u.sl(async ([name, text]) => {
  const sl = window.__sl;
  if (!sl.projects.some(p => p.id === 'p-legal')) { sl.projects.push({ id: 'p-legal', name: 'Legal', instructions: '', kb: [] }); sl.saveProjects(); }
  await sl.kbAdd(sl.projects.find(p => p.id === 'p-legal'), [new File([text], name, { type: 'text/plain' })]);
}, [name, text]);
// The made-up words a chat in Legal gets from its files on device u (features/kb.js, as chat/send.js asks for them).
const reads = (u, words) => u.sl(async words => {
  const kb = await import('/app/features/kb.js');
  const note = await kb.knowledgeNote({ id: 'c-legal', projectId: 'p-legal' }, [{ role: 'user', content: words.join(' ') }], () => ({}), () => {}, 'anthropic', new AbortController().signal);
  return words.filter(w => note.includes(w));
}, words);
// Requests of device u for project files go slowly (ms) or fail (as when the server cannot be reached), those with the
// method given and, with id, those for that one file only, until the function given is called.
async function slow(u, method, ms, id = '[^/?]+') {
  const route = new RegExp(`/api/kb/${id}$`), hold = async r => { if (r.request().method() === method) await sleep(ms); await r.fallback().catch(() => {}); };
  await u.page.route(route, hold);
  return () => u.page.unroute(route, hold);
}
async function failUploads(u) {
  const refuse = r => r.request().method() === 'PUT' ? r.abort('connectionrefused') : r.fallback();
  await u.page.route(/\/api\/kb\/[^/?]+$/, refuse);
  return () => u.page.unroute(/\/api\/kb\/[^/?]+$/, refuse);
}
// The copy on the server of a file of Legal sealed with a passphrase that is gone, as an older Sleutel left it after
// Change passphrase or Turn encryption off, while this browser of device u keeps it readable, as that Sleutel did.
const leftOldSeal = (u, name) => u.sl(async ([name, base]) => {
  const sync = window.__sl.sync, { id } = window.__sl.projects.find(p => p.id === 'p-legal').kb.find(d => d.name === name);
  const doc = await sync.open((await sync.api('GET', '/kb/' + id)).data);
  if (!doc || !doc.text) throw new Error('the copy on the server could not be opened');
  const seal = await import('/app/core/seal.js'), gone = await seal.deriveKey('a made-up passphrase that is gone', seal.b64(crypto.getRandomValues(new Uint8Array(16))));
  await sync.api('PUT', '/kb/' + id, { data: { enc: await seal.seal(doc, gone) } });
  const db = await new Promise((res, rej) => { const r = indexedDB.open(base); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
  await new Promise((res, rej) => { const t = db.transaction('docs', 'readwrite'); t.objectStore('docs').put(doc, doc.id); t.oncomplete = res; t.onerror = () => rej(t.error); });
  db.close();
}, [name, 'sleutel-kb-' + app.email]);
// Settings › Security on device u, and a button of its Encryption rows.
async function security(u, button) {
  await u.sl(() => window.__sl.openSettingsTab('security'));
  await u.page.locator('#lockRow button', { hasText: button }).click();
}
const closeSettings = u => u.sl(() => { const d = document.getElementById('settings'); if (d.open) d.close(); });
// The passphrase typed twice in the editor that a button of the rows opened, and saved.
async function typePassphrase(u, pass) {
  await u.page.waitForSelector('#editor[open]');
  await u.sl(() => { document.getElementById('toast').textContent = ''; });
  await u.page.fill('#ed-p1', pass); await u.page.fill('#ed-p2', pass); await u.page.click('#edSave');
}
// The same, and the toast that says it is done.
async function passphrase(u, pass, toast) {
  await typePassphrase(u, pass);
  await u.page.waitForFunction(t => document.getElementById('toast').textContent === t, toast);
  await closeSettings(u);
}
async function turnOff(u) {
  await security(u, 'Turn encryption off');
  await u.page.waitForSelector('#confirm[open]'); await u.page.click('#cfYes');
  await u.page.waitForFunction(() => !window.__sl.S.lock);
  await closeSettings(u);
}
async function lockNow(u) { await security(u, 'Lock now'); await u.page.waitForSelector('#unlock[open]'); }
async function unlock(u, pass) {
  await u.page.fill('#ulPass', pass); await u.page.click('#ulGo');
  await u.page.waitForFunction(() => !document.getElementById('unlock').open && !!window.__sl.app.vaultKey, null, { timeout: 15000 });
}
const asked = u => u.sl(() => document.getElementById('unlock').open);
// The passphrase is asked on device u once it pulled what another device changed, and given. The pull that unlocking
// starts has taken in the news before the test goes on.
async function unlockAfterPull(u, pass) {
  await until('the passphrase asked', async () => { await pull(u); return asked(u); });
  await unlock(u, pass);
  await until('the pull after unlocking', () => u.sl(() => window.__sl.sync.state() === 'ok'));
}

/* ================= the tests ================= */

// Step L3b: before, the text was taken out of this browser into the memory of the page while it asked (a reload then
// lost a file that never reached the server); now it stays as it was until the passphrase is given, and is sealed then.
test('when another device turns encryption on, this browser keeps the project files as it had them while it asks for the passphrase, also after a reload, and sealed once unlocked', async () => {
  await addFile(a, 'lease.txt', `${W.lease}: the lease ends in March.`); await push(a);
  await until('B to list the file', () => listed(b, 'lease.txt'));
  assert.deepEqual(await reads(b, [W.lease]), [W.lease], 'B reads it before');
  assert.deepEqual(await readableIn(b, [W.lease]), [W.lease], 'and keeps it readable, as encryption is off');
  await security(a, 'Encrypt with a passphrase'); await passphrase(a, P1, 'Encryption is on'); await push(a);
  await until('B to ask for the passphrase', async () => { await pull(b); return asked(b); });
  await sleep(1500);
  assert.deepEqual(await readableIn(b, [W.lease]), [W.lease], 'B keeps it as it had it while it asks (encryption was off here)');
  await b.page.reload(); await b.page.waitForSelector('#unlock[open]');
  assert.deepEqual(await readableIn(b, [W.lease]), [W.lease], 'also after a reload: nothing was only in memory');
  await unlock(b, P1);
  await until('the pull after unlocking', () => b.sl(() => window.__sl.sync.state() === 'ok'));
  assert.deepEqual(await settles(() => reads(b, [W.lease]), [W.lease]), [W.lease], 'and B reads it once unlocked');
  assert.deepEqual(await settles(() => readableIn(b, [W.lease]), []), [], 'kept sealed');
});

test('a file added while the server could not be reached is not lost when another device changes the passphrase: both read it once this device is unlocked with the new one', async () => {
  // Changed with the repair of the no-function-lost lens: a file marked to go up now goes up again after each round that
  // ends well, so the uploads stay failing until the other device has changed the passphrase.
  const back = await failUploads(b);
  await addFile(b, 'offline.txt', `${W.offline}: written on a train without a connection.`);
  await push(b);
  assert.equal(await serverCopy(b, 'offline.txt'), 'none', 'it did not reach the server');
  await until('A to list the file', () => listed(a, 'offline.txt'));
  await security(a, 'Change passphrase'); await passphrase(a, P2, 'Encryption is on'); await push(a);
  await back();
  await unlockAfterPull(b, P2);
  assert.deepEqual(await settles(() => reads(b, [W.offline]), [W.offline]), [W.offline], 'this device reads it');
  assert.equal(await settles(() => serverCopy(b, 'offline.txt'), 'sealed'), 'sealed', 'and sent it up sealed');
  assert.deepEqual(await settles(() => reads(a, [W.offline]), [W.offline]), [W.offline], 'so the other device reads it as well');
  assert.deepEqual(await readableIn(b, [W.offline]), [], 'kept sealed here');
});

test('a file sent up from here with the passphrase from before, after another device changed it, is sent up again with the new one once this device is unlocked', async () => {
  const back = await failUploads(b);
  await addFile(b, 'between.txt', `${W.between}: the deposit is two months of rent.`);
  await back(); await push(b);
  await until('A to list the file', () => listed(a, 'between.txt'));
  await security(a, 'Change passphrase'); await passphrase(a, P3, 'Encryption is on'); await push(a);
  // B has not pulled since: a chat on B reads the file, which goes up sealed with the passphrase B still has.
  assert.deepEqual(await reads(b, [W.between]), [W.between]);
  assert.equal(await settles(() => serverCopy(b, 'between.txt'), 'sealed'), 'sealed', 'sent up with the passphrase from before');
  await unlockAfterPull(b, P3);
  assert.deepEqual(await settles(() => reads(b, [W.between]), [W.between]), [W.between], 'this device reads it with the new passphrase');
  assert.deepEqual(await settles(() => reads(a, [W.between]), [W.between]), [W.between], 'and so does the other device');
});

test('a copy on the server sealed with a passphrase that is gone is sealed again by a device that keeps the text, once a chat there reads it', async () => {
  await addFile(a, 'old.txt', `${W.old}: the guarantee runs out in May.`); await push(a);
  await until('B to list the file', () => listed(b, 'old.txt'));
  await leftOldSeal(a, 'old.txt');
  assert.deepEqual(await reads(b, [W.old]), [], 'B cannot read the copy on the server');
  assert.deepEqual(await reads(a, [W.old]), [W.old], 'A reads its own');
  assert.deepEqual(await settles(() => reads(b, [W.old]), [W.old]), [W.old], 'and once it did, so does B');
  assert.deepEqual(await readableIn(a, [W.old]), [], 'A keeps it sealed');
});

test('with encryption off, a copy on the server still sealed with a passphrase that is gone is sent up readable by a device that keeps the text, once it opened', async () => {
  await turnOff(a); await push(a);
  await followOff(b);
  await addFile(a, 'older.txt', `${W.older}: the boiler was serviced in April.`); await push(a);
  await until('B to list the file', () => listed(b, 'older.txt'));
  await leftOldSeal(a, 'older.txt');
  assert.deepEqual(await reads(b, [W.older]), [], 'B cannot read the copy on the server');
  await a.reload();
  assert.equal(await settles(() => serverCopy(a, 'older.txt'), 'readable'), 'readable', 'A sent it up readable once it opened');
  assert.deepEqual(await reads(b, [W.older]), [W.older], 'so B reads it');
});

test('Encrypt followed by Lock now while the files go up: once unlocked, every file is sealed on the server before a chat reads it', async () => {
  await addFile(b, 'remote.txt', `${W.remote}: the parking space is number 12.`); await push(b);
  await until('A to list the file', () => listed(a, 'remote.txt'));
  const fast = await slow(a, 'PUT', 3000);
  await security(a, 'Encrypt with a passphrase'); await passphrase(a, P4, 'Encryption is on');
  await lockNow(a);
  await sleep(4000); await fast();
  await unlock(a, P4);
  const names = ['lease.txt', 'offline.txt', 'between.txt', 'old.txt', 'older.txt', 'remote.txt'];
  const sealed = () => Promise.all(names.map(n => serverCopy(a, n)));
  assert.deepEqual(await settles(sealed, names.map(() => 'sealed')), names.map(() => 'sealed'), 'sealed on the server');
  assert.deepEqual(await readableIn(a, Object.values(W)), [], 'and in this browser');
  assert.deepEqual(await reads(a, [W.remote, W.older]), [W.remote, W.older], 'and a chat reads them');
});

test('a reload while Change passphrase still reads the files changes nothing: the passphrase from before opens every file, here and on the other device', async () => {
  await unlockAfterPull(b, P4);
  await addFile(b, 'late.txt', `${W.late}: the keys are with the neighbour.`); await push(b);
  await until('A to list the file', () => listed(a, 'late.txt'));
  const fast = await slow(a, 'GET', 5000, await idOf(a, 'late.txt'));            // a file A keeps no copy of comes slowly
  await security(a, 'Change passphrase'); await typePassphrase(a, P5);
  await sleep(1000);
  await a.page.reload(); await a.page.waitForSelector('#unlock[open]');
  await fast();
  await unlock(a, P4);
  const words = [W.lease, W.offline, W.between, W.old, W.older, W.remote, W.late];
  assert.deepEqual(await settles(() => reads(a, words), words), words, 'this device');
  await pull(b);
  assert.deepEqual(await settles(() => reads(b, words), words), words, 'and the other one');
});

test('Lock now while Change passphrase still reads the files changes nothing: the passphrase from before unlocks the app with its projects and files', async () => {
  await addFile(b, 'later.txt', `${W.later}: the meter is read on the first.`); await push(b);
  await until('A to list the file', () => listed(a, 'later.txt'));
  const fast = await slow(a, 'GET', 4000, await idOf(a, 'later.txt'));
  await security(a, 'Change passphrase'); await typePassphrase(a, P5);
  await lockNow(a);
  await sleep(5000); await fast();
  await unlock(a, P4);
  const words = [W.lease, W.offline, W.between, W.old, W.older, W.remote, W.late, W.later];
  assert.deepEqual(await settles(() => reads(a, words), words), words, 'this device has the project and reads every file');
  await push(a); await pull(b);
  assert.equal(await asked(b), false, 'the other device was not asked for a new passphrase');
  assert.deepEqual(await settles(() => reads(b, words), words), words, 'and it reads every file too');
});

test('the pages logged no errors', () => {
  const real = l => l.filter(e => !/Failed to load resource/.test(e));
  assert.deepEqual([real(a.errors), real(b.errors)], [[], []]);
});
