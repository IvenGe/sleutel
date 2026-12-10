'use strict';
// Settings › Security and the unlock dialog. The rows of Encryption say what is stored readable or encrypted, and name
// the Sleutel server when there is one. Turn encryption off asks with a red button and, with saved passwords, says how
// many are deleted on all devices and offers Export first. The unlock dialog's red button says what it does, Esc does
// not close the dialog, and nothing of the lock changes while Sleutel is locked; a question open when it locks ends as
// Cancel, and is asked anew once unlocked. A passphrase that ends in a space unlocks as it was typed, the chosen model
// stays through a lock, and Lock when idle (with the page's own clock) locks after the time this device chose, not while
// a reply is written or a command waits for its OK.
//
// The tests build on each other in this order: one device signed in to its Sleutel server (ui) and, from the first
// test on, a browser that cannot reach the server (off). Lock when idle comes last: it puts a clock in the page that
// the test moves. Every value is made up.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const http = require('http');
const { stack, open, done, sleep } = require('./lib');

let app, ui, off;
const PASS = 'correct horse battery staple';
const MARK = 'zq-fake';                        // in every made-up password, to find a copy of one wherever it lands
// The export of the saved passwords (#vaultExport) is built in this wave by another package (vault-move).
const NO_EXPORT = 'Settings › Passwords & keys has no export yet (#vaultExport comes with features/vault-import.js of vault-move)';

before(async () => { app = await stack(); ui = await open(app); });
after(async () => { if (off) await off.ctx.close(); if (ui) await ui.close(); if (app) await app.stop(); await done(); });

/* ================= what the tests share ================= */

async function until(what, see, ms = 30000) {
  for (const end = Date.now() + ms; ;) { const v = await see(); if (v) return v; if (Date.now() > end) throw new Error(`waited ${ms / 1000} s for ${what}`); await sleep(150); }
}
// The settings the server keeps for this account (null before any were sent).
const serverSettings = () => new Promise((resolve, reject) => {
  http.get({ host: '127.0.0.1', port: app.apiPort, path: '/api/sync?since=0' }, r => {
    let s = ''; r.on('data', d => { s += d; });
    r.on('end', () => { try { const j = JSON.parse(s); resolve(j.settings ? j.settings.data : null); } catch (e) { reject(e); } });
  }).on('error', reject);
});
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
    ['Turn encryption off', 'Stores chats, projects and keys readable again. Saved passwords are deleted on all your devices.', ['Turn encryption off (red)']],
  ]);
  assert.equal(await shows(ui, 'idleLock'), true, 'Locking shows once encryption is on');
  // Without saved passwords the question is about the chats, projects and keys, which the server gets readable again.
  await press(ui, 'Turn encryption off');
  const offQuestion = { title: 'Turn encryption off?', text: 'Your chats, projects and keys will be stored readable again, on this device and on your Sleutel server.',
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
  assert.deepEqual((await rows(o))[2], ['Turn encryption off', 'Stores chats, projects and keys readable again. Saved passwords are deleted.', ['Turn encryption off (red)']]);
  await press(o, 'Turn encryption off');
  assert.deepEqual(await question(o), { ...offQuestion, text: 'Your chats, projects and keys will be stored readable again on this device.' });
  await o.page.click('#cfNo');
  await closeSettings(o);
});

test('with saved passwords it names their count on all devices and offers Export first, which opens the export', async t => {
  await encrypt(ui);
  await put(ui, { kind: 'login', name: 'Mail', url: 'https://mail.example.com', user: 'me@example.com', pass: MARK + '-pass-mail' });
  await put(ui, { kind: 'note', name: 'Door code', note: MARK + '-note-door' });
  await press(ui, 'Turn encryption off');
  const more = { title: 'Turn encryption off?', text: 'Your 2 saved passwords are deleted on all your devices, because they are only kept encrypted. Export them first if you want a copy. '
    + 'Your chats, projects and keys will be stored readable again, on this device and on your Sleutel server.', yes: 'Delete passwords and turn off', red: true, alt: 'Export first', focus: 'cfNo' };
  assert.deepEqual(await question(ui), more);
  // Export first closes the question and deletes nothing; Settings goes to the export of the saved passwords.
  await ui.page.click('#cfAlt');
  await ui.page.waitForFunction(() => !document.getElementById('confirm').open);
  assert.deepEqual({ lock: await ui.sl(() => !!window.__sl.S.lock), count: await count(ui) }, { lock: true, count: 2 });
  await t.test('Export first opens the export on the page of the saved passwords', { todo: NO_EXPORT }, async () => {
    await ui.page.waitForFunction(() => document.getElementById('settings').open && !!document.activeElement && document.activeElement.id === 'vaultExport', null, { timeout: 5000 });
  });
  // One saved password is named as one.
  await ui.sl(async () => { const P = await import('/app/core/passwords.js'); P.dropItem(P.listItems().find(x => x.name === 'Door code').id); });
  await security(ui); await press(ui, 'Turn encryption off');
  assert.deepEqual(await question(ui), { ...more, text: 'Your saved password is deleted on all your devices, because it is only kept encrypted. Export it first if you want a copy. '
    + 'Your chats, projects and keys will be stored readable again, on this device and on your Sleutel server.' });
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

test('the pages logged no errors', () => {
  const real = l => l.filter(e => !/Failed to load resource/.test(e));
  assert.deepEqual(real(ui.errors), []);
  assert.deepEqual(off ? off.errors : [], []);
});
