'use strict';
// What the lock keeps besides chats and keys: the text of project files. It follows encryption, in this browser
// (IndexedDB) and on the server: sealed while encryption is on, also while Sleutel is locked, and readable again on every
// device once encryption is turned off or the passphrase changed, also when another device sealed a file before it took
// in that encryption went off. What was left readable from before is sealed once a chat reads it, or at the next unlock,
// and a file that could not go up goes up then. A browser that forgets the account (Sign out, also while a chat reads a
// file, another account signs in), or deletes everything without one, forgets that text as well; the files added in a
// browser before its first sign-in become the account's. With a Sleutel of its own (see lib.js):
//   SLEUTEL_RUNNER_URL=http://127.0.0.1:18790 SLEUTEL_RUNNER_TOKEN=test node --test test/ui/lock-keeps.test.js
// The tests build on each other in this order: device A adds the files and turns encryption on, changes the passphrase
// and turns encryption off, and signs out last. Device B of the same person stays in the background and pulls only when
// a test says so; it reads no file before the test that asks it to, and adds one while it has not yet taken in that
// encryption went off. Other browsers come and go in the tests that are about them. Every text and passphrase is made up.
// Some tests need lines in ui/lock.js and main.js, which another package changes at the same time: they are todo until
// those lines are in (their reason says which), and the tests after them do not lean on what they do.
// What happens when the lock changes on another device is in lock-relock.test.js.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs'), path = require('path');
const { stack, open, done, sleep } = require('./lib');

let app, a, b;
const P1 = 'correct horse battery staple', P2 = 'a second made-up passphrase';
const LEASE = 'zq-lease-word', SALARY = 'zq-salary-word', NOTICE = 'zq-notice-word', FAREWELL = 'zq-farewell-word';
const OFFLINE = 'zq-offline-word', WILL = 'zq-will-word';
const WORDS = [LEASE, SALARY], ALL = [LEASE, SALARY, NOTICE, FAREWELL];
const background = () => Object.defineProperty(document, 'visibilityState', { get: () => 'hidden', configurable: true });
// What is missing until the lines for the merge are in ui/lock.js and main.js.
const NOT_HANDED = 'ui/lock.js does not hand the project files to features/kb.js yet when the lock changes (lines for the merge in ui/lock.js and main.js)';
const NOT_WIPED = 'Delete everything on the unlock screen (ui/lock.js) does not delete the database of the project files yet (a line for the merge in ui/lock.js)';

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
const push = u => u.sl(() => window.__sl.sync.push());
const filesIn = dir => fs.readdirSync(dir, { withFileTypes: true }).flatMap(e => e.isDirectory() ? filesIn(path.join(dir, e.name)) : [path.join(dir, e.name)]);
// The id of the file of the project Legal that device u lists by that name.
const idOf = (u, name) => u.sl(n => { const p = window.__sl.projects.find(x => x.id === 'p-legal'), d = p && p.kb.find(x => x.name === n); return d ? d.id : ''; }, name);
// The server's copy of that file: 'sealed', 'readable' or 'none'.
async function serverCopy(u, name) {
  const id = await idOf(u, name), f = id && filesIn(app.dataDir).find(x => path.basename(x) === id + '.json' && path.basename(path.dirname(x)) === 'kb');
  if (!f) return 'none';
  try { return JSON.parse(fs.readFileSync(f, 'utf8')).data.enc ? 'sealed' : 'readable'; } catch { return 'none'; }
}
// What device u keeps of the project files in this browser, as anything on the page could read it: the databases, and
// the made-up words that can be read in them. A database deleted between the list and the look is not made again by
// the look (opening one that is not there would create it): it is left out.
const inBrowser = (u, words = ALL) => u.page.evaluate(async words => {
  const out = { bases: [], readable: [] };
  for (const { name } of await indexedDB.databases()) {
    if (!name.startsWith('sleutel-kb-')) continue;
    const db = await new Promise(res => { const r = indexedDB.open(name); r.onupgradeneeded = () => r.transaction.abort(); r.onsuccess = () => res(r.result); r.onerror = () => res(null); });
    if (!db) continue;
    out.bases.push(name);
    const all = !db.objectStoreNames.contains('docs') ? [] : await new Promise(res => { const r = db.transaction('docs').objectStore('docs').getAll(); r.onsuccess = () => res(r.result); r.onerror = () => res([]); });
    db.close();
    out.readable.push(...words.filter(w => JSON.stringify(all).includes(w)));
  }
  return out;
}, words);
const readableIn = async (u, words) => (await inBrowser(u, words)).readable;
// A file added to a project (Legal unless named) on device u, as Add files does it.
const addFile = (u, name, text, project = ['p-legal', 'Legal']) => u.sl(async ([name, text, [id, title]]) => {
  const sl = window.__sl;
  if (!sl.projects.some(p => p.id === id)) { sl.projects.push({ id, name: title, instructions: '', kb: [] }); sl.saveProjects(); }
  await sl.kbAdd(sl.projects.find(p => p.id === id), [new File([text], name, { type: 'text/plain' })]);
}, [name, text, project]);
// Uploads of project files from device u fail, as when the server cannot be reached, until the function given is called.
async function failUploads(u) {
  const refuse = r => r.request().method() === 'PUT' ? r.abort('connectionrefused') : r.fallback();
  await u.page.route(/\/api\/kb\/[^/?]+$/, refuse);
  return () => u.page.unroute(/\/api\/kb\/[^/?]+$/, refuse);
}
// A file of Legal as a Sleutel that did not seal the text of project files left it while encryption was on: readable on
// the server and, with here, in this browser of device u; without here, this browser keeps no copy of it.
const leftReadable = (u, name, here) => u.sl(async ([name, here, base]) => {
  const sync = window.__sl.sync, { id } = window.__sl.projects.find(p => p.id === 'p-legal').kb.find(d => d.name === name);
  const doc = await sync.open((await sync.api('GET', '/kb/' + id)).data);
  if (!doc || !doc.text) throw new Error('the copy on the server could not be opened');
  await sync.api('PUT', '/kb/' + id, { data: doc });
  const db = await new Promise((res, rej) => { const r = indexedDB.open(base); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
  await new Promise((res, rej) => { const t = db.transaction('docs', 'readwrite'), s = t.objectStore('docs'); if (here) s.put(doc, doc.id); else s.delete(doc.id); t.oncomplete = res; t.onerror = () => rej(t.error); });
  db.close();
}, [name, here, 'sleutel-kb-' + app.email]);
// The made-up words a chat in a project (Legal unless named) gets from its files on device u (features/kb.js, as
// chat/send.js asks for them).
const reads = (u, words = WORDS, project = 'p-legal') => u.sl(async ([words, project]) => {
  const kb = await import('/app/features/kb.js');
  const note = await kb.knowledgeNote({ id: 'c-' + project, projectId: project }, [{ role: 'user', content: words.join(' ') }], () => ({}), () => {}, 'anthropic', new AbortController().signal);
  return words.filter(w => note.includes(w));
}, [words, project]);
// Settings › Security on device u, and a button of its Encryption row.
async function security(u, button) {
  await u.sl(() => window.__sl.openSettingsTab('security'));
  await u.page.locator('#lockRow button', { hasText: button }).click();
}
const closeSettings = u => u.sl(() => { const d = document.getElementById('settings'); if (d.open) d.close(); });
// The passphrase typed twice in the editor that a button of the row opened, and the toast that says it is done. The
// toast is emptied first: the same words may still stand there from before.
async function passphrase(u, pass, toast) {
  await u.page.waitForSelector('#editor[open]');
  await u.sl(() => { document.getElementById('toast').textContent = ''; });
  await u.page.fill('#ed-p1', pass); await u.page.fill('#ed-p2', pass); await u.page.click('#edSave');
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
// The passphrase is asked on device u once it pulled what another device changed, and given. The pull that unlocking
// starts has taken in the news before the test goes on: what another device changes after this is not in it.
async function unlockAfterPull(u, pass) {
  await until('the passphrase asked', async () => { await pull(u); return u.sl(() => document.getElementById('unlock').open); });
  await unlock(u, pass);
  await until('the pull after unlocking', () => u.sl(() => window.__sl.sync.state() === 'ok'));
}

/* ================= the tests ================= */

test('a project file added before encryption is sealed on the server and in this browser once encryption is on', { todo: NOT_HANDED }, async () => {
  await addFile(a, 'lease.txt', `${LEASE}: the lease ends in March.`);
  assert.equal(await serverCopy(a, 'lease.txt'), 'readable', 'readable on the server before');
  assert.deepEqual(await readableIn(a), [LEASE], 'and in this browser');

  await security(a, 'Encrypt with a passphrase'); await passphrase(a, P1, 'Encryption is on');
  assert.equal(await settles(() => serverCopy(a, 'lease.txt'), 'sealed'), 'sealed', 'sealed on the server');
  assert.deepEqual(await settles(() => readableIn(a), []), [], 'and in this browser');
  assert.deepEqual(await reads(a), [LEASE], 'and a chat in the project still reads it');
});

test('a file added with encryption on is kept sealed in this browser and on the server, also while Sleutel is locked', async () => {
  await addFile(a, 'salary.txt', `${SALARY}: the salary is 4100 EUR.`);
  assert.equal(await serverCopy(a, 'salary.txt'), 'sealed', 'sealed on the server');
  assert.equal((await readableIn(a)).includes(SALARY), false, 'and in this browser');
  await lockNow(a);
  assert.equal((await readableIn(a)).includes(SALARY), false, 'also while Sleutel is locked');
  await unlock(a, P1);
  assert.deepEqual(await reads(a), WORDS, 'and once it is unlocked a chat in the project reads both files');
});

test('a file left readable from before is sealed in this browser and on the server once a chat here reads it', async () => {
  await leftReadable(a, 'lease.txt', true);
  assert.equal((await readableIn(a)).includes(LEASE), true, 'left readable in this browser');
  assert.equal(await serverCopy(a, 'lease.txt'), 'readable', 'and on the server');
  assert.deepEqual(await reads(a), WORDS);
  assert.deepEqual(await readableIn(a), [], 'sealed in this browser once read');
  assert.equal(await settles(() => serverCopy(a, 'lease.txt'), 'sealed'), 'sealed', 'and sent up sealed');
  // Readable on the server only, and this browser keeps no copy of it: sealed there once a chat here reads it.
  await leftReadable(a, 'lease.txt', false);
  assert.equal(await serverCopy(a, 'lease.txt'), 'readable');
  assert.deepEqual(await reads(a), WORDS);
  assert.equal(await settles(() => serverCopy(a, 'lease.txt'), 'sealed'), 'sealed', 'sealed on the server once read');
  assert.deepEqual(await readableIn(a), [], 'and kept sealed in this browser');
});

test('a file left readable from before is sealed in this browser and on the server at the next unlock, before a chat reads it', async () => {
  await leftReadable(a, 'lease.txt', true);
  await lockNow(a); await unlock(a, P1);
  assert.deepEqual(await settles(() => readableIn(a), []), [], 'sealed in this browser once unlocked');
  assert.equal(await settles(() => serverCopy(a, 'lease.txt'), 'sealed'), 'sealed', 'and sent up sealed');
});

test('a file added while the server could not be reached goes up sealed at the next unlock, before a chat reads it', async () => {
  const back = await failUploads(a);
  await addFile(a, 'offline.txt', `${OFFLINE}: written on a train without a connection.`);
  await back();
  assert.equal(await serverCopy(a, 'offline.txt'), 'none', 'not on the server yet');
  await lockNow(a); await unlock(a, P1);
  assert.equal(await settles(() => serverCopy(a, 'offline.txt'), 'sealed'), 'sealed', 'sent up sealed once unlocked');
  assert.deepEqual(await readableIn(a, [OFFLINE]), [], 'and kept sealed in this browser');
});

test('after Change passphrase this device, and another one unlocked with the new passphrase, read the files', { todo: NOT_HANDED }, async () => {
  await push(a);
  await unlockAfterPull(b, P1);
  await security(a, 'Change passphrase'); await passphrase(a, P2, 'Encryption is on');
  await push(a);
  assert.deepEqual(await settles(() => reads(a), WORDS), WORDS, 'this device');
  await unlockAfterPull(b, P2);
  assert.deepEqual(await settles(() => reads(b), WORDS), WORDS, 'the other device');
});

test('turning encryption off keeps the files readable again, in this browser and on the server', { todo: NOT_HANDED }, async () => {
  await turnOff(a); await push(a);
  assert.equal(await settles(() => serverCopy(a, 'lease.txt'), 'readable'), 'readable', 'readable on the server');
  assert.equal(await settles(() => serverCopy(a, 'salary.txt'), 'readable'), 'readable');
  assert.deepEqual(await settles(() => readableIn(a), WORDS), WORDS, 'and in this browser');
  assert.deepEqual(await reads(a), WORDS);
});

test('a file another device added with the lock it still had goes up readable once that device takes in that encryption went off', async () => {
  // B has not pulled since encryption went off on A: the file it adds is sealed with the key it still has.
  await addFile(b, 'notice.txt', `${NOTICE}: the notice period is two months.`);
  assert.equal(await serverCopy(b, 'notice.txt'), 'sealed', 'sealed with the lock B still had');
  await until('B to take encryption off', async () => { await pull(b); return b.sl(() => !window.__sl.S.lock); });
  assert.equal(await settles(() => serverCopy(b, 'notice.txt'), 'readable'), 'readable', 'readable on the server once B took that in');
  assert.equal((await settles(async () => (await readableIn(b)).includes(NOTICE), true)), true, 'and in the browser of B');
  assert.deepEqual(await reads(b, [NOTICE]), [NOTICE]);
  await until('A to list that file', async () => { await pull(a); return a.sl(() => window.__sl.projects.find(p => p.id === 'p-legal').kb.some(d => d.name === 'notice.txt')); });
  assert.deepEqual(await reads(a, [NOTICE]), [NOTICE], 'and so does A');
});

test('that device reads the files that were there before as well, as the device that turned encryption off does', { todo: NOT_HANDED }, async () => {
  assert.deepEqual(await settles(() => reads(b), WORDS), WORDS, 'the device that took it in');
  assert.deepEqual(await reads(a), WORDS, 'the device that turned it off');
});

test('Sign out deletes the text of the project files from this browser', async () => {
  await addFile(a, 'farewell.txt', `${FAREWELL}: the last day is in June.`);
  const kept = await inBrowser(a);
  assert.deepEqual([kept.bases, kept.readable.includes(FAREWELL)], [['sleutel-kb-' + app.email], true], 'the text is here before, readable as encryption is off');
  await a.sl(() => window.__sl.openSettingsTab('account'));
  await a.page.click('#signOut');
  await a.page.waitForSelector('#confirm[open]');
  const gone = a.page.waitForURL(/\/cdn-cgi\/access\/logout$/);
  await a.page.click('#cfYes'); await gone;
  assert.deepEqual(await inBrowser(a), { bases: [], readable: [] });
});

test('another account signing in deletes the text of the project files of the one before from this browser', async () => {
  const d = await open(app), other = 'someone-else@example.com';
  try {
    await d.page.route(/^http:\/\/localhost:\d+\//, r => r.abort('connectionrefused'));
    await until('the file added before Sign out to be listed', async () => { await pull(d); return idOf(d, 'farewell.txt'); });
    assert.deepEqual(await reads(d, [FAREWELL]), [FAREWELL]);
    const kept = await inBrowser(d);
    assert.deepEqual([kept.bases, kept.readable.includes(FAREWELL)], [['sleutel-kb-' + app.email], true], 'the text is here before');
    // From here on the server names someone else: the page starts again as that account.
    await d.page.route(/\/api\/me$/, r => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ email: other }) }));
    await d.page.reload();
    await until('the page to start as the other account', () => d.page.evaluate(o => !!(window.__sl && window.__sl.sync && window.__sl.sync.account() === o), other).catch(() => false));
    const after = await inBrowser(d);
    assert.deepEqual([after.bases.includes('sleutel-kb-' + app.email), after.readable], [false, []]);
  } finally { await d.close(); }
});

test('Sign out on a phone while a chat reads a project file deletes its text from the browser all the same', async () => {
  const e = await open(app, { viewport: { width: 390, height: 844 }, context: { isMobile: true, hasTouch: true } });
  try {
    await e.page.route(/^http:\/\/localhost:\d+\//, r => r.abort('connectionrefused'));
    await until('the file to be listed', async () => { await pull(e); return idOf(e, 'farewell.txt'); });
    // A slow line: the file comes in 2 s (this browser keeps no copy of it yet), the page of the address that signs out
    // in 4 s, so that the page is still there when the file has come.
    await e.page.route(/\/api\/kb\/[^/?]+$/, async r => { if (r.request().method() === 'GET') await sleep(2000); await r.fallback().catch(() => {}); });
    await e.page.route(/\/cdn-cgi\/access\/logout$/, async r => { await sleep(4000); await r.fallback().catch(() => {}); });
    await e.sl(() => window.__sl.openSettingsTab('account'));
    await e.page.locator('#signOut').scrollIntoViewIfNeeded(); await e.page.tap('#signOut');
    await e.page.waitForSelector('#confirm[open]');
    const reading = reads(e, [FAREWELL]).catch(() => []);
    const gone = e.page.waitForURL(/\/cdn-cgi\/access\/logout$/, { timeout: 20000 });
    await e.page.tap('#cfYes'); await gone; await reading;
    assert.deepEqual(await inBrowser(e), { bases: [], readable: [] });
  } finally { await e.close(); }
});

test('a project file added in a browser before its first sign-in is the account\'s: read there and on another device, and gone from the browser after Sign out', async () => {
  const c = await open(app), nobody = r => r.fulfill({ status: 200, contentType: 'application/json', body: '{}' });
  try {
    await c.page.route(/^http:\/\/localhost:\d+\//, r => r.abort('connectionrefused'));
    // First without an account: the server names nobody, and this browser holds nothing of one.
    await c.page.route(/\/api\/me$/, nobody);
    await c.sl(() => Object.keys(localStorage).filter(k => k.startsWith('sleutel.u.') || k === 'sleutel.account').forEach(k => localStorage.removeItem(k)));
    await c.page.reload();
    await c.page.waitForFunction(() => window.__sl && window.__sl.sync && window.__sl.sync.state() === 'local');
    await addFile(c, 'will.txt', `${WILL}: the will is with the notary.`, ['p-home', 'Home']);
    assert.deepEqual(await reads(c, [WILL], 'p-home'), [WILL], 'read without an account');
    // Then the person signs in: the server names the account, and the page starts again as that account.
    await c.page.unroute(/\/api\/me$/, nobody);
    await c.page.reload();
    await until('the page to start as the account', () => c.page.evaluate(m => !!(window.__sl && window.__sl.sync && window.__sl.sync.account() === m && window.__sl.sync.fresh()), app.email).catch(() => false), 30000);
    assert.deepEqual(await reads(c, [WILL], 'p-home'), [WILL], 'this browser reads it as the account');
    await until('the other device to list it', async () => { await pull(b); return b.sl(() => window.__sl.projects.some(p => p.id === 'p-home' && p.kb.length)); });
    assert.deepEqual(await settles(() => reads(b, [WILL], 'p-home'), [WILL]), [WILL], 'and so does another device of the account');
    await c.sl(() => window.__sl.openSettingsTab('account'));
    await c.page.click('#signOut'); await c.page.waitForSelector('#confirm[open]');
    const gone = c.page.waitForURL(/\/cdn-cgi\/access\/logout$/);
    await c.page.click('#cfYes'); await gone;
    assert.deepEqual(await inBrowser(c, [WILL]), { bases: [], readable: [] }, 'no text of it stays in the browser after Sign out');
  } finally { await c.close(); }
});

test('Delete everything on the unlock screen of a browser without an account deletes the text of its project files as well', { todo: NOT_WIPED }, async () => {
  // A browser of its own, where the server names nobody: Sleutel runs there without an account.
  const c = await open(app);
  try {
    await c.page.route(/^http:\/\/localhost:\d+\//, r => r.abort('connectionrefused'));
    await c.page.route(/\/api\/me$/, r => r.fulfill({ status: 200, contentType: 'application/json', body: '{}' }));
    await c.sl(() => localStorage.removeItem('sleutel.account'));
    await c.page.reload();
    await c.page.waitForFunction(() => window.__sl && window.__sl.sync && window.__sl.sync.state() === 'local');
    await addFile(c, 'lease.txt', `${LEASE}: the lease ends in March.`);
    assert.deepEqual(await inBrowser(c), { bases: ['sleutel-kb-local'], readable: [LEASE] }, 'the text is here before');
    await security(c, 'Encrypt with a passphrase'); await passphrase(c, P1, 'Encryption is on');
    await lockNow(c);
    await c.page.click('#ulWipe'); await c.page.waitForSelector('#confirm[open]'); await c.page.click('#cfYes');
    await c.page.waitForFunction(() => !document.getElementById('unlock').open && !window.__sl.S.lock);
    assert.deepEqual(await settles(() => inBrowser(c), { bases: [], readable: [] }, 5000), { bases: [], readable: [] });
    assert.deepEqual(c.errors.filter(e => !/Failed to load resource/.test(e)), []);
  } finally { await c.close(); }
});

test('the pages logged no errors', () => {
  const real = l => l.filter(e => !/Failed to load resource/.test(e));
  assert.deepEqual([real(a.errors), real(b.errors)], [[], []]);
});
