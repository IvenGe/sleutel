'use strict';
// Settings › Security and the unlock dialog. The rows of Encryption say what is stored readable or encrypted, and name
// the Sleutel server when there is one. Turn encryption off asks with a red button and, with saved passwords, says how
// many are deleted on all devices and offers Export first; it turns encryption off, and Change passphrase changes it, also
// when a pull brought the same lock anew while it asked or made the key. The unlock dialog's red button says what it does, Esc does
// not close the dialog, and nothing of the lock changes while Sleutel is locked; a question open when it locks ends as
// Cancel, and is asked anew once unlocked. A passphrase that ends in a space unlocks as it was typed, the chosen model
// stays through a lock, a reply that ends while locked remembers nothing, and Lock when idle (with the page's own
// clock) locks after the time this device chose, not while a reply is written, an answer is on its way, the page reads
// aloud or a command waits for its OK. The time chosen in one tab counts in the other tabs of the browser, and a tab
// that locks when idle writes nothing over what another tab saved since, with a server and without one. The chat that
// was open comes back once unlocked, with what was being written in it; a private chat ends with the lock, and a chat
// that a notification names while locked opens in its place, also when the unlock dialog tells it closed only after the
// news of the pull that unlocking starts. On a touch screen the fold under the rows is a touch target.
//
// The tests build on each other in this order: one device signed in to its Sleutel server (ui) and, from the first
// test on, a browser that cannot reach the server (off). Lock when idle comes last: it puts a clock in the browser that
// the test moves, which the second tabs of that browser share. Every value is made up.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const path = require('path'), { pathToFileURL } = require('url');
const { stack, open, done, sleep, ROOT } = require('./lib');
const probe = require('./sync-probe');

let app, ui, off;
const tabErrors = [];                          // what the second tabs logged as errors
const PASS = 'correct horse battery staple';
const MARK = 'zq-fake';                        // in every made-up password, to find a copy of one wherever it lands
// The same picture each time: a dot of one pixel.
const DOT = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

before(async () => { app = await stack(); ui = await open(app); });
after(async () => { if (off) await off.ctx.close(); if (ui) await ui.close(); if (app) await app.stop(); await done(); });

/* ================= what the tests share ================= */

async function until(what, see, ms = 30000) {
  for (const end = Date.now() + ms; ;) { const v = await see(); if (v) return v; if (Date.now() > end) throw new Error(`waited ${ms / 1000} s for ${what}`); await sleep(150); }
}
// What the server keeps for this account, and the settings of it (null before any were sent), read as a device of
// Release 1 reads them (test/ui/sync-probe.js).
const serverSync = () => probe.serverCopy(app);
const serverSettings = () => probe.settingsOnServer(app);
// Another device of the same person: what it writes goes up as a device of Release 1 sends it.
const phone = () => probe.asDevice(app, 'phone');
// The titles of the chats on the server, and of those in the encrypted copy that the browser of u keeps, opened with
// the passphrase (with the app's own sealing).
const sealing = () => import(pathToFileURL(path.join(ROOT, 'web', 'app', 'core', 'seal.js')).href);
// Another device sends its settings, with the same lock: the settings the server has, with their keys in the order that
// device keeps them (reversed here). Today's server took the same settings sent again as news; the server of Release 1
// writes nothing for settings it has byte for byte, so the copy of the other device has to differ, and nothing it holds
// may (a lock written in any other way is another lock to today's page).
const sameLockAnew = () => phone().editSettings(d => {
  if (!d.lock) return false;
  const reversed = Object.keys(d).reverse().map(k => [k, d[k]]);
  for (const [k] of reversed) delete d[k];
  for (const [k, v] of reversed) d[k] = v;
});
// The revision of the settings that the page of u has taken in (or sent), from the notes of its sync.
const setRevHere = u => u.sl(() => { const k = Object.keys(localStorage).find(n => /\.sync\.v1$/.test(n)), m = k ? JSON.parse(localStorage.getItem(k)) : {}; return Number.isFinite(m.setRev) ? m.setRev : 0; });
async function chatsOnServer() {
  const j = await serverSync(), seal = await sealing();
  const key = await seal.deriveKey(PASS, j.settings.data.lock.salt), titles = [];
  for (const c of j.chats) titles.push(c.data.enc ? (await seal.unseal(c.data.enc, key)).title : c.data.title);
  return titles.sort();
}
async function vaultTitles(u) {
  const [raw, salt] = await u.sl(() => [localStorage.getItem(Object.keys(localStorage).find(k => /\.vault\.v1$/.test(k))), window.__sl.S.lock.salt]);
  const seal = await sealing(), data = await seal.unseal(JSON.parse(raw), await seal.deriveKey(PASS, salt));
  return (data.chats || []).map(c => c.title).sort();
}
const push = u => u.sl(() => window.__sl.sync.push());
// A browser of the same person that cannot reach the Sleutel server: no account, everything stays on this device.
async function offline() {
  if (off) return off;
  const ctx = await ui.ctx.browser().newContext({ viewport: { width: 1280, height: 900 } });
  await ctx.addInitScript(() => { try { localStorage.setItem('sleutel.test', '1'); } catch {} });
  await ctx.route(/\/api\//, r => r.abort());
  const page = await ctx.newPage(), errors = [];
  page.on('pageerror', e => errors.push('PAGE ERROR ' + e.message));
  await page.goto(app.url); await page.waitForFunction(() => window.__sl && window.__sl.sync, null, { timeout: 30000 });
  off = { page, ctx, errors, sl: (fn, arg) => page.evaluate(fn, arg) };
  return off;
}

const security = u => u.sl(() => window.__sl.openSettingsTab('security'));
const closeSettings = u => u.page.evaluate(() => { const d = document.getElementById('settings'); if (d.open) d.close(); });
const press = (u, button) => u.page.locator('#lockRow button', { hasText: button }).click();
// The rows of Security › Encryption: [name, the line under it, its buttons]. A button is its text, with (primary) or
// (red) when it has that look.
const rows = u => u.page.$$eval('#lockRow .set-row', list => list.map(r => [r.querySelector('.set-row-name').textContent,
  (r.querySelector('.set-row-desc') || {}).textContent || '',
  [...r.querySelectorAll('button')].map(b => b.textContent + (b.classList.contains('btn-primary') ? ' (primary)' : '') + (b.classList.contains('btn-danger') ? ' (red)' : ''))]));
// Whether the element with this id is in sight (a section that is left out hides what is in it).
const shows = (u, id) => u.page.evaluate(i => { const n = document.getElementById(i); return !!n && n.getClientRects().length > 0; }, id);
// Encryption turned on through Security › Encryption, as a person does it.
async function encrypt(u, pass = PASS) {
  await security(u);
  await u.page.click('#lockRow button.btn-primary');
  await u.page.fill('#ed-p1', pass); await u.page.fill('#ed-p2', pass);
  await u.page.evaluate(() => { document.getElementById('toast').textContent = ''; });
  await u.page.click('#edSave');
  await u.page.waitForFunction(() => document.getElementById('toast').textContent === 'Encryption is on');
}
// A new passphrase through Change passphrase; the lock is the new one once this returns.
async function changePassphrase(u, pass) {
  const was = await u.sl(() => window.__sl.S.lock.salt);
  await security(u); await press(u, 'Change passphrase');
  await u.page.fill('#ed-p1', pass); await u.page.fill('#ed-p2', pass); await u.page.click('#edSave');
  await until('the new lock', () => u.sl(s => window.__sl.S.lock.salt !== s, was));
  await closeSettings(u);
}
// The question that is open: its title, its text, its action and whether that is red, the other button (null when
// there is none), and where the focus is.
async function question(u) {
  await u.page.waitForSelector('#confirm[open]');
  return u.page.evaluate(() => {
    const yes = document.getElementById('cfYes'), alt = document.getElementById('cfAlt');
    return { title: document.getElementById('cfTitle').textContent, text: document.getElementById('cfText').textContent, yes: yes.textContent,
      red: yes.classList.contains('btn-danger-solid'), alt: alt.hidden ? null : alt.textContent, focus: document.activeElement.id };
  });
}
const asked = u => u.sl(() => document.getElementById('unlock').open);
// The passphrase is asked (Sleutel is locked), and given.
async function unlock(u, pass = PASS) {
  await u.page.waitForFunction(() => !!document.getElementById('unlock') && document.getElementById('unlock').open, null, { timeout: 20000 });
  await u.page.fill('#ulPass', pass); await u.page.click('#ulGo');
  await u.page.waitForFunction(() => !document.getElementById('unlock').open, null, { timeout: 20000 });
}
// Saved passwords are added as the pages of the vault add them (core/passwords.js), and counted.
const put = (u, item) => u.sl(async item => { const P = await import('/app/core/passwords.js'); if (!P.putItem(item)) throw new Error('the item was not kept'); }, item);
const count = u => u.sl(async () => (await import('/app/core/passwords.js')).itemCount());
const storageWith = (u, text) => u.sl(t => Object.keys(localStorage).filter(k => (localStorage.getItem(k) || '').includes(t)), text);
// A second tab of the browser of u: the browser storage and the clock are those of the first tab, what the page holds
// in memory is its own. It opens locked once encryption is on.
async function secondTab(u) {
  const page = await u.ctx.newPage();
  page.on('console', m => { if (m.type() === 'error') tabErrors.push(m.text()); });
  page.on('pageerror', e => tabErrors.push('PAGE ERROR ' + e.message));
  await page.goto(app.url);
  await page.waitForFunction(() => window.__sl && window.__sl.sync, null, { timeout: 30000 });
  return { page, ctx: u.ctx, sl: (fn, arg) => page.evaluate(fn, arg) };
}
// Minutes go by on the clock of the browser of u (in steps of half a minute, so that every timer on the way runs), and
// the tab inUse is used all along: the pointer moves on it at every step.
async function idleFor(u, minutes, inUse) {
  for (let i = 0; i < minutes * 2; i++) {
    await u.page.clock.runFor(30000);
    await inUse.page.evaluate(() => window.dispatchEvent(new PointerEvent('pointermove')));
  }
}
// The page says it is behind another tab, as a tab in the background does: it pulls no more (core/sync.js keepInStep).
const toBackground = u => u.page.evaluate(() => {
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' });
  Object.defineProperty(document, 'hidden', { configurable: true, get: () => true });
  document.dispatchEvent(new Event('visibilitychange'));
});
// A chat of one message is made and saved on the page of u, as a reply that ends saves one.
const makeChat = (u, id, title) => u.sl(([id, t]) => { const sl = window.__sl, now = Date.now();
  sl.app.chats.unshift({ id, title: t, pinned: false, createdAt: now, updatedAt: now, messages: [{ role: 'user', content: [{ type: 'text', text: t }] }] });
  sl.saveChats(); }, [id, title]);
const titlesOf = u => u.sl(() => window.__sl.app.chats.map(c => c.title));
const vaultOf = u => u.sl(() => localStorage.getItem(Object.keys(localStorage).find(k => /\.vault\.v1$/.test(k))));

/* ================= the tests ================= */

test('Turn encryption off names the server and asks with a red button', async () => {
  await security(ui);
  assert.deepEqual(await rows(ui), [['Encryption', 'Off: chats, projects and keys are stored readable on this device and on your Sleutel server.', ['Encrypt with a passphrase (primary)']]]);
  // The longer help is folded under the rows; Locking shows only while encryption is on.
  assert.deepEqual(await ui.page.evaluate(() => {
    const h = document.getElementById('lockHelp'), f = h.closest('details');
    return { fold: !!f && f.querySelector('summary').textContent, open: !!f && f.open, help: /^Encrypt your chats/.test(h.textContent) };
  }), { fold: 'More about this', open: false, help: true });
  assert.equal(await shows(ui, 'setIdle'), false, 'no Locking while encryption is off');
  await encrypt(ui);
  assert.deepEqual(await rows(ui), [
    ['Encryption', 'On: chats, projects, keys and passwords are encrypted with your passphrase.', ['Change passphrase']],
    ['Lock now', 'Sleutel locks until your passphrase is typed again.', ['Lock now']],
    ['Turn encryption off', 'Stores chats, projects, keys, connectors and memory readable again. Saved passwords are deleted on all your devices.', ['Turn encryption off (red)']],
  ]);
  assert.equal(await shows(ui, 'idleLock'), true, 'Locking shows once encryption is on');
  // Without saved passwords the question is about the chats, projects, keys, connectors and memory, which the server gets
  // readable again.
  await press(ui, 'Turn encryption off');
  const offQuestion = { title: 'Turn encryption off?', text: 'Your chats, projects, keys, connectors and memory will be stored readable again, on this device and on your Sleutel server.',
    yes: 'Turn off', red: true, alt: null, focus: 'cfNo' };
  assert.deepEqual(await question(ui), offQuestion);
  await ui.page.keyboard.press('Escape');
  await ui.page.waitForFunction(() => !document.getElementById('confirm').open);
  assert.equal(await ui.sl(() => !!window.__sl.S.lock), true, 'Cancel leaves encryption on');
  await press(ui, 'Turn encryption off');
  await question(ui); await ui.page.click('#cfYes');
  await ui.page.waitForFunction(() => !window.__sl.S.lock && document.getElementById('toast').textContent === 'Encryption is off');
  assert.deepEqual((await rows(ui)).map(r => r[2]), [['Encrypt with a passphrase (primary)']]);
  assert.equal(await shows(ui, 'setIdle'), false, 'Locking is left out again');
  await until('no lock on the server', async () => { await push(ui); const s = await serverSettings(); return !!s && !s.lock; });
  await closeSettings(ui);
  // A browser without a server names this device only.
  const o = await offline();
  await security(o);
  assert.deepEqual(await rows(o), [['Encryption', 'Off: chats, projects and keys are stored readable on this device.', ['Encrypt with a passphrase (primary)']]]);
  await encrypt(o);
  assert.deepEqual((await rows(o))[2], ['Turn encryption off', 'Stores chats, projects, keys, connectors and memory readable again. Saved passwords are deleted.', ['Turn encryption off (red)']]);
  await press(o, 'Turn encryption off');
  assert.deepEqual(await question(o), { ...offQuestion, text: 'Your chats, projects, keys, connectors and memory will be stored readable again on this device.' });
  await o.page.click('#cfNo');
  await closeSettings(o);
});

test('Turn encryption off turns it off also when a pull brought the lock anew while the question was open', async () => {
  await encrypt(ui);
  const salt = await ui.sl(() => window.__sl.S.lock.salt);
  await until('the lock on the server', async () => { await push(ui); const s = await serverSettings(); return !!s && !!s.lock && s.lock.salt === salt; });
  await press(ui, 'Turn encryption off');
  await question(ui);
  // Meanwhile another device sends its settings, with the same lock, and a pull here takes them in (since Release 1 they
  // are applied path by path, so the lock here stays the very object the question was asked for: the pull is seen by
  // the revision of the settings this device has taken in).
  await until('the settings of the other device taken in', async () => {
    await push(ui);
    const sent = await sameLockAnew();
    await ui.sl(() => window.__sl.sync.pull());
    return !!sent && (await setRevHere(ui)) >= sent.rev;
  });
  assert.equal(await ui.sl(s => !!window.__sl.S.lock && window.__sl.S.lock.salt === s, salt), true, 'the same lock');
  // Turn off: encryption is off, and the page says so.
  await ui.page.click('#cfYes');
  await until('encryption off', () => ui.sl(() => !window.__sl.S.lock && document.getElementById('toast').textContent === 'Encryption is off'), 10000);
  await until('no lock on the server', async () => { await push(ui); const s = await serverSettings(); return !!s && !s.lock; });
  await closeSettings(ui);
});

test('Change passphrase changes it also when a pull brought the lock anew while the key was made', async () => {
  await encrypt(ui);
  const salt = await ui.sl(() => window.__sl.S.lock.salt);
  await until('the lock on the server', async () => { await push(ui); const s = await serverSettings(); return !!s && !!s.lock && s.lock.salt === salt; });
  await closeSettings(ui);
  // The key of the new passphrase is held back once it is made, so that a pull lands while Change passphrase waits for it.
  await ui.sl(() => { const s = crypto.subtle, d = s.deriveKey; window.__deriveKey = d; window.__made = 0; window.__gate = new Promise(r => { window.__open = r; });
    s.deriveKey = async (...a) => { const k = await d.apply(s, a); window.__made++; await window.__gate; return k; }; });
  try {
    await security(ui); await press(ui, 'Change passphrase');
    await ui.page.fill('#ed-p1', 'zq-a new passphrase'); await ui.page.fill('#ed-p2', 'zq-a new passphrase'); await ui.page.click('#edSave');
    await until('the key being made', () => ui.sl(() => window.__made > 0), 10000);
    // Meanwhile another device sends its settings, with the same lock, and a pull here takes them in (seen by the
    // revision of the settings taken in, as in the test before).
    await until('the settings of the other device taken in', async () => {
      const sent = await sameLockAnew();
      await ui.sl(() => window.__sl.sync.pull());
      return !!sent && (await setRevHere(ui)) >= sent.rev;
    });
    assert.equal(await ui.sl(s => !!window.__sl.S.lock && window.__sl.S.lock.salt === s, salt), true, 'the same lock');
    await ui.sl(() => window.__open());
    await until('the new lock', () => ui.sl(s => !!window.__sl.S.lock && window.__sl.S.lock.salt !== s && document.getElementById('toast').textContent === 'Encryption is on', salt), 10000);
  } finally { await ui.sl(() => { window.__open(); if (window.__deriveKey) crypto.subtle.deriveKey = window.__deriveKey; }); }
  // The new passphrase opens the lock; it is set back to the one the other tests use.
  await changePassphrase(ui, PASS);
  await security(ui); await press(ui, 'Turn encryption off'); await question(ui); await ui.page.click('#cfYes');
  await until('encryption off', () => ui.sl(() => !window.__sl.S.lock), 10000);
  await until('no lock on the server', async () => { await push(ui); const s = await serverSettings(); return !!s && !s.lock; });
  await closeSettings(ui);
});

test('with saved passwords it names their count on all devices and offers Export first, which opens the export', async t => {
  await encrypt(ui);
  await put(ui, { kind: 'login', name: 'Mail', url: 'https://mail.example.com', user: 'me@example.com', pass: MARK + '-pass-mail' });
  await put(ui, { kind: 'note', name: 'Door code', note: MARK + '-note-door' });
  await press(ui, 'Turn encryption off');
  const more = { title: 'Turn encryption off?', text: 'Your 2 saved passwords are deleted on all your devices, because they are only kept encrypted. Export them first if you want a copy. '
    + 'Your chats, projects, keys, connectors and memory will be stored readable again, on this device and on your Sleutel server.', yes: 'Delete passwords and turn off', red: true, alt: 'Export first', focus: 'cfNo' };
  assert.deepEqual(await question(ui), more);
  // Export first closes the question and deletes nothing; Settings goes to the export of the saved passwords.
  await ui.page.click('#cfAlt');
  await ui.page.waitForFunction(() => !document.getElementById('confirm').open);
  assert.deepEqual({ lock: await ui.sl(() => !!window.__sl.S.lock), count: await count(ui) }, { lock: true, count: 2 });
  await t.test('Export first opens the export on the page of the saved passwords', async () => {
    await ui.page.waitForFunction(() => document.getElementById('settings').open && !!document.activeElement && document.activeElement.id === 'vaultExport', null, { timeout: 5000 });
  });
  // One saved password is named as one.
  await ui.sl(async () => { const P = await import('/app/core/passwords.js'); P.dropItem(P.listItems().find(x => x.name === 'Door code').id); });
  await security(ui); await press(ui, 'Turn encryption off');
  assert.deepEqual(await question(ui), { ...more, text: 'Your saved password is deleted on all your devices, because it is only kept encrypted. Export it first if you want a copy. '
    + 'Your chats, projects, keys, connectors and memory will be stored readable again, on this device and on your Sleutel server.' });
  // Turned off: the password is gone here, from the browser's storage and from the settings on the server.
  await ui.page.click('#cfYes');
  await ui.page.waitForFunction(() => !window.__sl.S.lock);
  await until('the settings without the lock on the server', async () => { await push(ui); const s = await serverSettings(); return !!s && !s.lock; });
  const s = await serverSettings();
  assert.deepEqual({ count: await count(ui), held: await ui.sl(() => 'passwords' in window.__sl.S), stored: await storageWith(ui, MARK), server: 'passwords' in s || 'vault' in s },
    { count: 0, held: false, stored: [], server: false });
  await closeSettings(ui);
});

test('the unlock dialog\'s button says what it does', async () => {
  // With an account, it forgets this device and signs out; it asks first.
  await encrypt(ui);
  await press(ui, 'Lock now');
  await ui.page.waitForSelector('#unlock[open]');
  assert.equal(await ui.page.textContent('#ulWipe'), 'Forget this device');
  await ui.page.click('#ulWipe');
  assert.deepEqual(await question(ui), { title: 'Forget this device?', text: 'This browser forgets its encrypted copy and signs you out. Your encrypted chats stay on your Sleutel server: '
    + 'sign in and unlock with your passphrase to get them back.', yes: 'Forget and sign out', red: true, alt: null, focus: 'cfNo' });
  await ui.page.click('#cfNo');
  await ui.page.waitForFunction(() => !document.getElementById('confirm').open);
  assert.equal(await asked(ui), true, 'Cancel leaves the passphrase asked');
  await unlock(ui);
  // Without an account, it deletes what this browser keeps encrypted; it asks first.
  const o = await offline();
  await security(o); await press(o, 'Lock now');
  await o.page.waitForSelector('#unlock[open]');
  assert.equal(await o.page.textContent('#ulWipe'), 'Delete everything');
  await o.page.click('#ulWipe');
  assert.deepEqual(await question(o), { title: 'Forget everything?', text: 'The encrypted chats, projects and keys on this device will be deleted. Without the passphrase there is no other way in.',
    yes: 'Delete everything', red: true, alt: null, focus: 'cfNo' });
  await o.page.click('#cfYes');
  await o.page.waitForFunction(() => !document.getElementById('unlock').open);
  assert.deepEqual(await o.sl(() => ({ lock: !!window.__sl.S.lock, vault: Object.keys(localStorage).some(k => /\.vault\.v1$/.test(k)) })), { lock: false, vault: false });
});

test('the unlock dialog stays open while Sleutel is locked, and the lock cannot be changed then', async () => {
  // The buttons of the Encryption rows as they were before the lock (they stay in the closed Settings).
  await security(ui);
  await ui.page.evaluate(() => {
    const b = t => [...document.querySelectorAll('#lockRow button')].find(x => x.textContent === t);
    window.__before = { off: b('Turn encryption off'), change: b('Change passphrase') };
  });
  const salt = await ui.sl(() => window.__sl.S.lock.salt);
  await press(ui, 'Lock now');
  await ui.page.waitForSelector('#unlock[open]');
  await ui.page.focus('#ulPass');
  await ui.page.keyboard.press('Escape'); await sleep(300);
  await ui.page.keyboard.press('Escape'); await sleep(300);
  assert.equal(await asked(ui), true, 'Esc twice');
  await ui.page.evaluate(() => document.getElementById('unlock').close()); await sleep(300);
  assert.equal(await asked(ui), true, 'a close from elsewhere');
  // Those buttons, clicked while locked: no question, no editor, and the lock and the encrypted copy stay as they were.
  await ui.page.evaluate(() => { window.__before.off.click(); window.__before.change.click(); });
  await sleep(500);
  assert.deepEqual(await ui.sl(() => ({ confirm: document.getElementById('confirm').open, editor: document.getElementById('editor').open,
    salt: window.__sl.S.lock && window.__sl.S.lock.salt, vault: Object.keys(localStorage).some(k => /\.vault\.v1$/.test(k)) })),
  { confirm: false, editor: false, salt, vault: true });
  // Settings opened while locked offers only to unlock, and that leads back to the passphrase.
  await security(ui);
  assert.deepEqual(await rows(ui), [['Encryption', 'Locked: type your passphrase to unlock Sleutel.', ['Unlock']]]);
  await press(ui, 'Unlock');
  await ui.page.waitForFunction(() => !document.getElementById('settings').open && document.getElementById('unlock').open && document.activeElement.id === 'ulPass');
  await unlock(ui);
  assert.equal(await ui.sl(() => window.__sl.S.lock.salt), salt);
});

test('a question that is open when Sleutel locks ends as Cancel, and is asked anew once it is unlocked', async () => {
  // The lock comes (as it does when idle) while Turn encryption off is asked: that is a no.
  const lockNow = () => ui.page.evaluate(() => document.getElementById('lockNow').click());
  await security(ui); await press(ui, 'Turn encryption off');
  await question(ui);
  await lockNow();
  await ui.page.waitForSelector('#unlock[open]'); await sleep(300);
  assert.deepEqual(await ui.sl(() => ({ confirm: document.getElementById('confirm').open, lock: !!window.__sl.S.lock })), { confirm: false, lock: true });
  await unlock(ui);
  // The passphrase asked before a saved password shows: the lock ends that question with what was typed in it, and once
  // unlocked the next one is asked.
  await put(ui, { kind: 'login', name: 'Shop', url: 'https://shop.example.com', user: 'me@example.com', pass: MARK + '-pass-shop' });
  await ui.sl(() => window.__sl.openSettingsTab('vault'));
  await ui.page.check('#vaultAskPass');
  const show = async () => {
    await ui.page.getByRole('button', { name: 'Options for Shop', exact: true }).click();
    await ui.page.getByRole('menuitem', { name: 'Show password', exact: true }).click();
    await ui.page.waitForSelector('#vaultCheck[open]', { timeout: 5000 });
  };
  await show();
  await ui.page.fill('#vaultCheckPass', 'typed before the lock');
  await lockNow();
  await ui.page.waitForSelector('#unlock[open]'); await sleep(300);
  assert.deepEqual(await ui.sl(() => ({ asked: document.getElementById('vaultCheck').open, typed: document.getElementById('vaultCheckPass').value })), { asked: false, typed: '' });
  await unlock(ui);
  await ui.sl(() => window.__sl.openSettingsTab('vault'));
  await show();
  await ui.page.fill('#vaultCheckPass', PASS); await ui.page.click('#vaultCheckGo');
  await ui.page.waitForFunction(() => !document.getElementById('vaultCheck').open);
  assert.equal(await ui.page.evaluate(() => [...document.querySelectorAll('.vault-shown')].map(n => n.textContent).join()), MARK + '-pass-shop');
  await ui.page.uncheck('#vaultAskPass');
  await ui.sl(async () => { const P = await import('/app/core/passwords.js'); P.dropItem(P.listItems().find(x => x.name === 'Shop').id); });
  await closeSettings(ui);
});

test('a passphrase that ends in a space unlocks as it was typed, and one kept without that space still opens with it', async () => {
  const spaced = 'correct horse battery ';
  await changePassphrase(ui, spaced);
  await ui.page.reload(); await unlock(ui, spaced); await ui.ready();
  // Without the space it is another passphrase.
  await ui.page.reload();
  await ui.page.waitForSelector('#unlock[open]');
  await ui.page.fill('#ulPass', spaced.trim()); await ui.page.click('#ulGo');
  await ui.page.waitForFunction(() => document.getElementById('ulErr').textContent !== '', null, { timeout: 20000 });
  assert.equal(await ui.page.textContent('#ulErr'), 'That passphrase does not unlock the vault.');
  await unlock(ui, spaced); await ui.ready();
  // A lock set by an earlier version holds the passphrase without the space at its end: typed as before, it opens.
  await changePassphrase(ui, spaced.trim());
  await ui.page.reload(); await unlock(ui, spaced); await ui.ready();
  await changePassphrase(ui, PASS);
});

test('with encryption on, the chosen service and model stay through Lock now, a reload and the unlock, here and on the server', async () => {
  const choice = () => ui.sl(() => `${window.__sl.S.provider} ${window.__sl.S.model}`), want = 'openai gpt-6-luna';
  await ui.use('openai', 'gpt-6-luna');
  await until('the choice on the server', async () => { await push(ui); const s = await serverSettings(); return `${s.provider} ${s.model}` === want; });
  await security(ui); await press(ui, 'Lock now');
  await ui.page.waitForSelector('#unlock[open]');
  await ui.page.reload();
  await ui.page.waitForSelector('#unlock[open]', { timeout: 20000 });
  await sleep(1500);                                        // what the page checks as it opens has had the time
  const whileLocked = await choice();
  await unlock(ui); await ui.ready();
  await sleep(1500);                                        // once unlocked, the models are asked for again
  await push(ui);
  const s = await serverSettings();
  assert.deepEqual({ whileLocked, unlocked: await choice(), server: `${s.provider} ${s.model}` }, { whileLocked: want, unlocked: want, server: want });
  await ui.use('anthropic', 'claude-haiku-5-5');
});

// Lock now while a reply that asks to remember something is written: the reply ends while Sleutel is locked, when the
// memory is sealed away. What it asks to remember is not put in the memory of the locked app (where it could be read,
// and which the memory of the vault replaces once unlocked), and no toast says it was saved.
test('a reply that ends while Sleutel is locked remembers nothing: no toast says so, the locked app holds no memory, and once unlocked the memory is as it was', async () => {
  const fact = 'The user zq-locked-fact keeps bees', p = ui.page;
  const memory = () => ui.sl(() => window.__sl.S.memory.items.map(x => x.text));
  await ui.sl(() => { const S = window.__sl.S; S.memory.on = true; S.memory.items = [{ id: 'zq-m0', text: 'The user lives in Ghent', at: Date.now() }]; window.__sl.saveSettings(); });
  // Every toast that shows from here on.
  await ui.sl(() => {
    const t = document.getElementById('toast'); window.__toasts = [];
    new MutationObserver(() => { if (t.classList.contains('is-on')) window.__toasts.push(t.textContent); }).observe(t, { attributes: true, childList: true, subtree: true, characterData: true });
  });
  await ui.sl(() => window.__sl.newChat());
  await ui.say('slow: Noted, one two three four five six seven eight nine ten eleven twelve.\n\n```memory\n- ' + fact + '\n```');
  await until('the reply on its way', () => ui.sl(() => !!window.__sl.app.streaming));
  await security(ui); await press(ui, 'Lock now');
  await p.waitForSelector('#unlock[open]');
  assert.equal(await ui.sl(() => !!window.__sl.app.streaming), true, 'locked while the reply is written');
  await until('the end of the reply', async () => !(await ui.sl(() => !!window.__sl.app.streaming)));
  await sleep(300);
  const locked = { toasts: await ui.sl(() => window.__toasts.filter(t => /memory/i.test(t))), memory: await memory() };
  await unlock(ui);
  const unlocked = await memory();
  await ui.sl(() => { window.__sl.S.memory.items = []; window.__sl.saveSettings(); });
  assert.deepEqual({ locked, unlocked }, { locked: { toasts: [], memory: [] }, unlocked: ['The user lives in Ghent'] });
});

test('Lock when idle locks after the time, not while a reply is written or a command waits', async () => {
  // The page gets a clock that the test moves on (time also runs by itself). Encryption is on from the tests before.
  const p = ui.page, settle = () => sleep(400);
  await p.clock.install();
  await p.reload(); await unlock(ui); await ui.ready();
  const locked = async () => { await settle(); return asked(ui); };
  // Never, as it starts, on this device.
  await security(ui);
  assert.equal(await p.inputValue('#idleLock'), '0');
  assert.deepEqual(await p.$$eval('#idleLock option', o => o.map(x => x.textContent)), ['Never', 'After 5 minutes', 'After 15 minutes', 'After 1 hour']);
  await closeSettings(ui);
  await p.clock.fastForward('02:00:00');
  assert.equal(await locked(), false, 'Never');
  // After 5 minutes, kept for this device only.
  await security(ui);
  await p.selectOption('#idleLock', '5');
  assert.equal(await p.textContent('#setFootNote'), 'Saved: Lock when idle');
  assert.equal(await ui.sl(() => localStorage.getItem(Object.keys(localStorage).find(k => /\.idle\.v1$/.test(k)))), '5');
  assert.equal('idle' in (await serverSettings()), false, 'not in the settings of the account');
  await closeSettings(ui);
  await p.clock.fastForward('04:00');
  assert.equal(await locked(), false, 'after 4 minutes');
  await p.mouse.move(200, 200); await p.mouse.move(240, 220);
  await p.clock.fastForward('04:00');
  assert.equal(await locked(), false, '4 minutes after the mouse moved');
  // An editor open with something typed: the lock closes it, and the text is in no field.
  await security(ui); await press(ui, 'Change passphrase');
  await p.fill('#ed-p1', 'zq-typed-before-the-lock');
  await p.clock.fastForward('06:00');
  await p.waitForSelector('#unlock[open]');
  await settle();
  assert.deepEqual(await ui.sl(() => ({ editor: document.getElementById('editor').open, settings: document.getElementById('settings').open,
    fields: [...document.querySelectorAll('input, textarea')].filter(f => f.value.includes('zq-typed-before-the-lock')).length })),
  { editor: false, settings: false, fields: 0 });
  await unlock(ui);
  // A reply being written: no lock until it has ended and the time has passed since.
  await ui.say('slow: ' + 'one more word '.repeat(14));
  await p.waitForFunction(() => !!window.__sl.app.streaming);
  await p.clock.fastForward('06:00');
  assert.deepEqual({ locked: await locked(), writing: await ui.sl(() => !!window.__sl.app.streaming) }, { locked: false, writing: true });
  await ui.reply(/one more word/);
  await p.clock.fastForward('04:00');
  assert.equal(await locked(), false, 'the reply has just ended');
  await p.clock.fastForward('02:00');
  await p.waitForSelector('#unlock[open]');
  await unlock(ui);
  // A command that waits for its OK: no lock while it waits.
  await ui.sl(() => window.__sl.app.waiting.add('chat-of-the-test'));
  await p.clock.fastForward('06:00');
  assert.equal(await locked(), false, 'a command waits');
  await ui.sl(() => window.__sl.app.waiting.delete('chat-of-the-test'));
  await p.clock.fastForward('04:00');
  assert.equal(await locked(), false, 'the command has just been answered');
  await p.clock.fastForward('02:00');
  await p.waitForSelector('#unlock[open]');
  await unlock(ui);
  await security(ui); await p.selectOption('#idleLock', '0'); await closeSettings(ui);
});

test('Lock when idle chosen in one tab counts in the other tabs of this browser, and an open Settings there shows it', async () => {
  const two = await secondTab(ui);
  try {
    await unlock(two);
    await two.sl(() => window.__sl.openSettingsTab('security'));
    assert.equal(await two.page.inputValue('#idleLock'), '0');
    // After 5 minutes, chosen in the first tab: the Settings open in the second shows it.
    await security(ui); await ui.page.selectOption('#idleLock', '5'); await closeSettings(ui);
    await two.page.waitForFunction(() => (document.getElementById('idleLock') || {}).value === '5', null, { timeout: 5000 });
    // Six minutes in which the first tab is used and the second is not: the second locks, the first does not.
    await idleFor(ui, 6, ui);
    await two.page.waitForFunction(() => document.getElementById('unlock').open, null, { timeout: 10000 });
    assert.deepEqual({ one: await asked(ui), settings: await two.sl(() => document.getElementById('settings').open) }, { one: false, settings: false });
  } finally { await two.page.close(); }
  await security(ui); await ui.page.selectOption('#idleLock', '0'); await closeSettings(ui);
});

test('a tab that locks when idle writes nothing over what another tab saved since: the chat is in the copy, there after a reload, and stays on the server', async () => {
  const T = 'Made in tab two';
  await security(ui); await ui.page.selectOption('#idleLock', '5'); await closeSettings(ui);
  const two = await secondTab(ui);
  await unlock(two);
  await two.page.waitForFunction(() => window.__sl.sync.fresh(), null, { timeout: 30000 });
  // The first tab goes to the background, where it does not pull: it never gets the chat that the second makes and
  // sends up.
  await toBackground(ui);
  await makeChat(two, 'chat-tab-two', T);
  await two.sl(() => window.__sl.sync.push());
  await until('the chat on the server', async () => (await chatsOnServer()).includes(T));
  // Six minutes in which the second tab is used and the first is not: the first locks, and writes nothing.
  await idleFor(ui, 6, two);
  await ui.page.waitForFunction(() => document.getElementById('unlock').open, null, { timeout: 10000 });
  await sleep(500);
  assert.deepEqual({ two: await asked(two), copy: (await vaultTitles(ui)).includes(T) }, { two: false, copy: true });
  // The second tab is closed, and the first one is opened anew and unlocked: it has the chat, and the server keeps it.
  await two.page.close();
  await ui.page.reload(); await unlock(ui); await ui.ready();
  await push(ui);
  assert.deepEqual({ here: (await titlesOf(ui)).includes(T), server: (await chatsOnServer()).includes(T) }, { here: true, server: true });
  await ui.sl(() => { const sl = window.__sl; sl.app.chats = sl.app.chats.filter(c => c.id !== 'chat-tab-two'); sl.saveChats(); });
  await push(ui);
  await security(ui); await ui.page.selectOption('#idleLock', '0'); await closeSettings(ui);
});

test('without a server too, a tab that locks when idle writes nothing over what another tab saved since', async () => {
  const o = await offline(), T = 'Made in tab two, on this device only';
  await o.page.clock.install();
  await o.page.reload(); await o.page.waitForFunction(() => window.__sl && window.__sl.sync, null, { timeout: 30000 });
  await encrypt(o);
  await o.page.selectOption('#idleLock', '5'); await closeSettings(o);
  const two = await secondTab(o);
  await unlock(two);
  const was = await vaultOf(two);
  await makeChat(two, 'chat-tab-two-here', T);
  await two.page.waitForFunction(v => localStorage.getItem(Object.keys(localStorage).find(k => /\.vault\.v1$/.test(k))) !== v, was, { timeout: 10000 });
  // Six minutes in which the second tab is used and the first is not: the first locks, and writes nothing.
  await idleFor(o, 6, two);
  await o.page.waitForFunction(() => document.getElementById('unlock').open, null, { timeout: 10000 });
  await sleep(500);
  assert.deepEqual({ two: await asked(two), copy: (await vaultTitles(o)).includes(T) }, { two: false, copy: true });
  await two.page.close();
  await o.page.reload(); await unlock(o);
  assert.equal((await titlesOf(o)).includes(T), true, 'the chat is there after a reload');
});

test('Lock when idle also waits for an answer asked outside a reply and while the page reads aloud, and a lock stops the reading', async t => {
  const p = ui.page, locked = async () => { await sleep(400); return asked(ui); }, ASK = 'zq-asked-outside-a-reply';
  await security(ui); await p.selectOption('#idleLock', '5'); await closeSettings(ui);
  // An answer asked for outside a reply, as Compare and a canvas edit ask for one (features/council.js askOnce): its
  // request is held on its way.
  const held = [], model = url => /\/(messages|chat\/completions|responses)$/.test(url.pathname);
  const hold = r => { let b = ''; try { b = r.request().postData() || ''; } catch {} if (b.includes(ASK)) held.push(r); else r.fallback(); };
  await p.route(model, hold);
  await ui.sl(m => {
    const chat = { id: 'zq-ask', title: m, messages: [{ role: 'user', content: [{ type: 'text', text: 'say: ' + m }] }] };
    window.__asked = import('/app/features/council.js').then(c => c.askOnce(chat, chat, window.__sl.S.provider, window.__sl.S.model, m, undefined, 100)).catch(e => 'failed: ' + e.message);
  }, ASK);
  await until('the request on its way', async () => held.length > 0);
  await p.clock.fastForward('06:00');
  assert.equal(await locked(), false, 'an answer is on its way');
  for (const r of held.splice(0)) await r.fallback();
  await p.unroute(model, hold);
  await ui.sl(() => window.__asked);
  await p.clock.fastForward('04:00');
  assert.equal(await locked(), false, 'the answer has just come');
  await p.clock.fastForward('02:00');
  await p.waitForSelector('#unlock[open]');
  await unlock(ui);
  // A picture being made (the OpenAI key of the tests): its request is held on its way too.
  await t.test('a picture being made counts as well', async () => {
    const pictures = [], draw = r => { pictures.push(r); };
    await p.route('**/images/generations', draw);
    try {
      await ui.sl(() => { const S = window.__sl.S; S.keys.openai = S.keys.openai || 'sk-test-openai'; S.imageModel = 'gpt-image-1'; S.imageModels = ['gpt-image-1']; });
      // The reply ends with the picture still being made (its card shows a live dot until then).
      await ui.say('say: ```image\nA red dot on white paper\n```');
      await until('the picture asked for', async () => pictures.length > 0 && !(await ui.sl(() => !!window.__sl.app.streaming)));
      await p.clock.fastForward('06:00');
      assert.equal(await locked(), false, 'a picture is being made');
    } finally {
      for (const r of pictures.splice(0)) await r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ data: [{ b64_json: DOT }] }) }).catch(() => {});
      await p.unroute('**/images/generations', draw);
      if (await asked(ui)) await unlock(ui);
    }
  });
  // The page reads aloud (the browser says it speaks): no lock while it does. Lock now stops the reading.
  await ui.sl(() => {
    window.__reading = true; window.__stopped = 0;
    Object.defineProperty(speechSynthesis, 'speaking', { configurable: true, get: () => window.__reading });
    const cancel = speechSynthesis.cancel.bind(speechSynthesis);
    speechSynthesis.cancel = () => { window.__stopped++; window.__reading = false; cancel(); };
  });
  await p.clock.fastForward('06:00');
  assert.equal(await locked(), false, 'the page reads aloud');
  await security(ui); await press(ui, 'Lock now');
  await p.waitForSelector('#unlock[open]');
  const reading = await ui.sl(() => ({ stopped: window.__stopped, speaking: speechSynthesis.speaking }));
  await ui.sl(() => { delete speechSynthesis.speaking; delete speechSynthesis.cancel; });
  assert.deepEqual(reading, { stopped: 1, speaking: false });
  await unlock(ui);
  await security(ui); await p.selectOption('#idleLock', '0'); await closeSettings(ui);
});

test('the chat that was open comes back once unlocked, with what was being written in it; a private chat ends with the lock', async () => {
  const p = ui.page;
  const box = () => ui.sl(() => ({ text: document.getElementById('input').value, files: window.__sl.app.pendingFiles.map(f => f.name), chips: document.getElementById('chips').children.length }));
  const lockNow = async () => { await security(ui); await press(ui, 'Lock now'); await p.waitForSelector('#unlock[open]'); };
  // An ordinary chat is open, with a message half written and a file attached.
  await ui.sl(() => window.__sl.newChat());
  await ui.say('say: zq-written-before-the-lock'); await ui.reply(/zq-written-before-the-lock/);
  const id = await ui.sl(() => window.__sl.app.currentId);
  await p.fill('#input', 'zq-half-written');
  await p.setInputFiles('#file', { name: 'zq-notes.txt', mimeType: 'text/plain', buffer: Buffer.from('Made-up notes.') });
  await until('the file attached', async () => (await box()).files.length === 1);
  // While locked, the box shows neither the words nor the file.
  await lockNow();
  assert.deepEqual(await box(), { text: '', files: [], chips: 0 });
  // Once unlocked, the chat is open again, with them.
  await unlock(ui);
  assert.deepEqual({ open: await ui.sl(() => window.__sl.app.currentId), box: await box(), shown: await ui.sl(() => document.getElementById('thread').innerText.includes('zq-written-before-the-lock')) },
    { open: id, box: { text: 'zq-half-written', files: ['zq-notes.txt'], chips: 1 }, shown: true });
  // A private chat ends with the lock, and what was being written in it goes with it.
  await p.fill('#input', ''); await ui.sl(() => window.__sl.newChat());
  await p.click('#privBtn');
  await ui.say('say: zq-private-before-the-lock'); await ui.reply(/zq-private-before-the-lock/);
  await p.fill('#input', 'zq-half-private');
  await lockNow();
  await unlock(ui);
  assert.deepEqual({ open: await ui.sl(() => window.__sl.app.currentId), box: await box(), private: await ui.sl(() => window.__sl.app.privateNext || window.__sl.app.chats.some(c => c.private)) },
    { open: null, box: { text: '', files: [], chips: 0 }, private: false });
  // Where Lock when idle is chosen, it says so.
  await security(ui);
  assert.equal(await p.textContent('#setIdle .set-row-desc'), 'Locks after this long without use, never while a reply is written or read aloud or a command waits for your OK. '
    + 'A private chat that is open ends.');
  await closeSettings(ui);
});

test('a chat that a notification names while Sleutel is locked opens once it is unlocked, in place of the one that was open', async () => {
  const p = ui.page;
  await makeChat(ui, 'zq-noticed', 'zq-chat of the notification');
  await makeChat(ui, 'zq-was-open', 'zq-chat that was open');
  try {
    await ui.sl(() => window.__sl.openChat('zq-was-open'));
    await p.fill('#input', 'zq-typed-before-the-notification');
    await security(ui); await press(ui, 'Lock now'); await p.waitForSelector('#unlock[open]');
    // The service worker tells the page which chat a clicked notification is about (web/sw.js).
    await ui.sl(() => navigator.serviceWorker.dispatchEvent(new MessageEvent('message', { data: { type: 'open-chat', id: 'zq-noticed' } })));
    await unlock(ui);
    await p.waitForFunction(() => window.__sl.app.currentId === 'zq-noticed', null, { timeout: 5000 });
    // And it stays: the pull that unlocking starts, and what comes a little later, do not put back the one that was open.
    await ui.ready(); await sleep(1000);
    assert.deepEqual(await ui.sl(() => [window.__sl.app.currentId, document.getElementById('topTitle').textContent]), ['zq-noticed', 'zq-chat of the notification']);
  } finally {
    if (await asked(ui)) await unlock(ui);
    await p.fill('#input', '');
    await ui.sl(() => { const sl = window.__sl; sl.app.chats = sl.app.chats.filter(c => !['zq-noticed', 'zq-was-open'].includes(c.id)); sl.saveChats(); sl.newChat(); });
    await push(ui);
  }
});

test('it opens also when the unlock dialog says it closed only after the pull that unlocking starts brought news', async () => {
  const p = ui.page;
  await makeChat(ui, 'zq-noticed-late', 'zq-chat of the late notification');
  await makeChat(ui, 'zq-was-open-late', 'zq-chat that was open before the late frame');
  try {
    await ui.sl(() => window.__sl.openChat('zq-was-open-late'));
    await security(ui); await press(ui, 'Lock now'); await p.waitForSelector('#unlock[open]');
    // Another device adds a chat meanwhile: the pull that unlocking starts brings it.
    const now = Date.now(), other = { id: 'zq-from-elsewhere', title: 'zq-chat of another device', pinned: false, createdAt: now, updatedAt: now,
      messages: [{ role: 'user', content: [{ type: 'text', text: 'zq-chat of another device' }] }] };
    const seal = await sealing(), key = await seal.deriveKey(PASS, await ui.sl(() => window.__sl.S.lock.salt));
    await phone().put({ id: other.id, updatedAt: now, enc: await seal.seal(other, key) });
    // Chromium tells that a dialog closed with the next frame it draws, and on a loaded machine that frame can come after
    // the news of that pull. Here the close of the unlock dialog is told once they are in.
    await ui.sl(async () => {
      const { on } = await import('/app/core/events.js'), d = document.getElementById('unlock'), order = window.__order = [];
      let news = false, held = false, telling = false;
      const tell = () => { if (!held) return; held = false; telling = true; d.dispatchEvent(new Event('close')); telling = false; };
      const off = on('data-changed', () => { off(); news = true; order.push('news'); setTimeout(tell, 0); });
      const hold = e => {
        if (e.target !== d) return;
        if (telling) { order.push('closed'); removeEventListener('close', hold, true); return; }
        e.stopImmediatePropagation(); held = true; if (news) setTimeout(tell, 0);
      };
      addEventListener('close', hold, true);
    });
    await ui.sl(() => navigator.serviceWorker.dispatchEvent(new MessageEvent('message', { data: { type: 'open-chat', id: 'zq-noticed-late' } })));
    await unlock(ui);
    await until('the close told', () => ui.sl(() => window.__order.includes('closed')), 10000);
    assert.deepEqual(await ui.sl(() => window.__order), ['news', 'closed']);
    await p.waitForFunction(() => window.__sl.app.currentId === 'zq-noticed-late', null, { timeout: 5000 });
    await ui.ready(); await sleep(1000);
    assert.deepEqual(await ui.sl(() => [window.__sl.app.currentId, document.getElementById('topTitle').textContent]), ['zq-noticed-late', 'zq-chat of the late notification']);
  } finally {
    if (await asked(ui)) await unlock(ui);
    await ui.sl(() => { const sl = window.__sl; sl.app.chats = sl.app.chats.filter(c => !['zq-noticed-late', 'zq-was-open-late', 'zq-from-elsewhere'].includes(c.id)); sl.saveChats(); sl.newChat(); });
    await push(ui);
  }
});

test('on a touch screen the fold under the rows of Encryption is 40px high, as the other touch targets of Settings', async () => {
  const ctx = await ui.ctx.browser().newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  try {
    await ctx.addInitScript(() => { try { localStorage.setItem('sleutel.test', '1'); } catch {} });
    await ctx.route(/\/api\//, r => r.abort());
    const page = await ctx.newPage();
    page.on('pageerror', e => tabErrors.push('PAGE ERROR ' + e.message));
    await page.goto(app.url); await page.waitForFunction(() => window.__sl && window.__sl.sync, null, { timeout: 30000 });
    await page.evaluate(() => window.__sl.openSettingsTab('security'));
    const fold = page.locator('[data-part=lockRow] .set-more > summary');
    assert.deepEqual({ text: await fold.textContent(), high: Math.round((await fold.boundingBox()).height) >= 40 }, { text: 'More about this', high: true });
    await fold.tap();
    assert.equal(await page.locator('[data-part=lockRow] .set-more').evaluate(d => d.open), true);
  } finally { await ctx.close(); }
});

// IMPROVE5 g5 (note 26, the review of 0cd4726 gui-5): after a passphrase that does not unlock, a click on Unlock left the
// focus on nothing (BODY), and after Enter the wrong words stayed with the cursor at their end: a keyboard user had to
// find the field and clear it first. Now the field that was wrong has the focus and its text is selected, so the next try
// is typed over it, with the error line of today (a role=alert, heard once as before; the field names no description).
// The field of the new passphrase is the one for 'That passphrase is not the one set on the other device.'.
test('a wrong passphrase in the unlock dialog leaves the focus in the field that was wrong, with its text selected', async () => {
  const WRONG = 'That passphrase does not unlock the vault.', WRONG_NEW = 'That passphrase is not the one set on the other device.';
  const state = () => ui.page.evaluate(() => {
    const a = document.activeElement, f = a && /^ulPass2?$/.test(a.id) ? a : null;
    return { focus: a && (a.id || a.tagName), err: document.getElementById('ulErr').textContent, selected: f ? [f.selectionStart, f.selectionEnd, f.value.length] : null };
  });
  const said = () => ui.page.waitForFunction(() => document.getElementById('ulErr').textContent.length > 0, null, { timeout: 20000 });
  const clear = () => ui.page.evaluate(() => { document.getElementById('ulErr').textContent = ''; });
  await security(ui); await press(ui, 'Lock now');
  await ui.page.waitForSelector('#unlock[open]');
  // Unlock clicked.
  await ui.page.fill('#ulPass', 'wrong words');
  await ui.page.click('#ulGo');
  await said(); await sleep(200);
  assert.deepEqual(await state(), { focus: 'ulPass', err: WRONG, selected: [0, 11, 11] });
  assert.deepEqual(await ui.page.evaluate(() => [document.getElementById('ulErr').getAttribute('role'), document.getElementById('ulPass').getAttribute('aria-describedby')]), ['alert', null], 'heard once, as before');
  await ui.page.keyboard.type('x');
  assert.equal(await ui.page.inputValue('#ulPass'), 'x', 'what is typed next takes the place of the wrong words');
  // Enter in the field.
  await ui.page.fill('#ulPass', 'wrong again'); await clear();
  await ui.page.focus('#ulPass'); await ui.page.keyboard.press('Enter');
  await said(); await sleep(200);
  assert.deepEqual(await state(), { focus: 'ulPass', err: WRONG, selected: [0, 11, 11] });
  // The question of both passphrases (changed on another device while this one was locked): a wrong new one leaves the
  // focus in the field of the new one.
  await ui.sl(async () => (await import('/app/ui/lock.js')).showUnlock({ action: 'ask-both', lock: window.__sl.S.lock }));
  await ui.page.waitForSelector('#ulPass2', { state: 'visible' });
  await ui.page.fill('#ulPass', PASS); await ui.page.fill('#ulPass2', 'not the new one');
  await ui.page.click('#ulGo');
  await said(); await sleep(200);
  assert.deepEqual(await state(), { focus: 'ulPass2', err: WRONG_NEW, selected: [0, 15, 15] });
  // Back to the plain question, and unlocked.
  await ui.sl(async () => (await import('/app/ui/lock.js')).showUnlock());
  await ui.page.waitForSelector('#ulPass2', { state: 'hidden' });
  await unlock(ui);
});

test('the pages logged no errors', () => {
  const real = l => l.filter(e => !/Failed to load resource/.test(e));
  assert.deepEqual(real(ui.errors), []);
  assert.deepEqual(off ? off.errors : [], []);
  assert.deepEqual(real(tabErrors), []);
});
