'use strict';
// Settings › Passwords & keys (features/vault.js): the keys Sleutel uses, with where each is used, Copy, Show for 20
// seconds, and Replace and Remove as Models & keys does them; the saved passwords and notes, which exist only with
// encryption on, are kept as typed and left in no field once their editor closed or Sleutel is locked; the search over
// the page; the passphrase asked before a password shows, when that is switched on, and the clipboard emptied after a
// copy; a password that reaches another device of the same person; and the passwords deleted everywhere when
// encryption is turned off. With a Sleutel of its own (see lib.js):
//   SLEUTEL_RUNNER_URL=http://127.0.0.1:18790 SLEUTEL_RUNNER_TOKEN=test node --test test/ui/vault.test.js
// The tests build on each other in this order: the first finds encryption off, the second turns it on. Device A keeps
// the clock of its page in the test's hand (20 seconds, 30 seconds and 5 minutes go by at once); device B stays in the
// background until the last test, and pulls only when it is told. Every key, password and name is made up; the
// websites are example.com, and what a page asks of them is answered here.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { stack, open, done, sleep } = require('./lib');

let app, ui, page, b;
const PASS = 'correct horse battery staple';
const background = () => Object.defineProperty(document, 'visibilityState', { get: () => 'hidden', configurable: true });
// What Copy puts on the clipboard is kept where the tests can read it.
const clipboard = () => { window.__copied = []; navigator.clipboard.writeText = t => { window.__copied.push(t); return Promise.resolve(); }; };

before(async () => {
  app = await stack(); ui = await open(app); page = ui.page; b = await open(app);
  await b.ctx.addInitScript(background); await b.page.evaluate(background);
  await page.route(/^http:\/\/localhost:\d+\//, r => r.abort('connectionrefused'));          // nothing runs on this computer
  await ui.ctx.route(/^https?:\/\/([a-z0-9-]+\.)*example\.com(\/|$)/, r => r.fulfill({ contentType: 'text/html', body: '<title>Example</title>' }));
  await ui.ctx.addInitScript(clipboard); await page.evaluate(clipboard);
  await ui.ctx.clock.install();
});
after(async () => { for (const u of [b, ui]) if (u) await u.close(); if (app) await app.stop(); await done(); });

/* ================= what the tests share ================= */

const S = (fn, arg) => ui.sl(fn, arg);
async function until(what, see, ms = 30000) {
  for (const end = Date.now() + ms; ;) { const v = await see(); if (v) return v; if (Date.now() > end) throw new Error(`waited ${ms / 1000} s for ${what}`); await sleep(150); }
}
async function openVault(p = page) {
  await p.evaluate(() => window.__sl.openSettingsTab('vault'));
  await p.waitForSelector('#setPasswords .set-section');
}
const closeSettings = (p = page) => p.evaluate(() => { const d = document.getElementById('settings'); if (d.open) d.close(); });
// Does act and waits for the toast that says text. The toast is emptied first: the same words may still stand there
// from before.
async function toastAfter(text, act) {
  await page.evaluate(() => { document.getElementById('toast').textContent = ''; });
  await act();
  await page.waitForFunction(t => document.getElementById('toast').textContent === t, text);
}
const focusOn = sel => page.waitForFunction(s => !!document.activeElement && document.activeElement.matches(s), sel, { timeout: 10000 });
const copied = () => page.evaluate(() => window.__copied.slice());
// The rows of a list that are in sight, as [name, line under it], by the start of their ids (vault-key-, vault-item-).
const rows = (prefix, p = page) => p.$$eval(`#settings .pn-row[id^="${prefix}"]`, r => r.filter(x => x.getClientRects().length)
  .map(x => [x.querySelector('.pn-main b').textContent, x.querySelector('.pn-main span').textContent]));
const shownIn = id => page.evaluate(i => { const c = document.querySelector(`#${i} .vault-shown`); return c ? c.textContent : null; }, id);
const head = id => page.evaluate(i => document.getElementById('ss-' + i).textContent, id);
const emptyLine = section => page.evaluate(s => { const n = document.querySelector(`[aria-labelledby="ss-${s}"] .list-empty`); return n && n.getClientRects().length ? n.textContent : null; }, section);
// The lines of the menu behind a button, and a line of it picked.
async function menuOf(name) {
  await page.getByRole('button', { name: `Options for ${name}`, exact: true }).click();
  const lines = await page.locator('.menu [role^=menuitem]').allInnerTexts();
  await page.keyboard.press('Escape');
  return lines;
}
async function fromMenu(name, line) {
  await page.getByRole('button', { name: `Options for ${name}`, exact: true }).click();
  await page.getByRole('menuitem', { name: line, exact: true }).click();
}
const question = async () => { await page.waitForSelector('#confirm[open]'); return [await page.locator('#cfTitle').innerText(), await page.locator('#cfText').innerText()]; };
// The editor as it opened: its title, its save button and its fields as 'Label: kind'.
const form = () => page.evaluate(() => ({ title: document.getElementById('edTitle').textContent, save: document.getElementById('edSave').textContent,
  fields: [...document.querySelectorAll('#edBody .field')].map(f => { const i = f.querySelector('input, textarea, select'); return `${f.querySelector('label').textContent}: ${i.tagName === 'INPUT' ? i.type : i.tagName.toLowerCase()}`; }) }));
async function addFromMenu(line) {
  await page.click('#vaultAdd'); await page.getByRole('menuitem', { name: line, exact: true }).click();
  await page.waitForSelector('#editor[open]');
}
// The saved items of device u, through core/passwords.js (the one way to them), and one item put there.
const items = (u = ui) => u.sl(async () => (await import('/app/core/passwords.js')).listItems().map(({ updatedAt, ...x }) => x));
const put = item => S(async item => { const P = await import('/app/core/passwords.js'), kept = P.putItem(item); if (!kept) throw new Error('not kept'); return kept.id; }, item);
const switches = () => page.$$eval('#setPasswords .switch', s => s.map(x => [x.id, x.checked, x.disabled]));
// The line under the row of a control, by the control's id.
const descOf = id => page.evaluate(i => document.getElementById(i).closest('.set-row').querySelector('.set-row-desc').textContent, id);
const whereKept = () => descOf('vaultWhere');
// The fields of a page that hold text (by id), and whether its markup holds it.
const holding = (text, p = page) => p.evaluate(t => ({ fields: [...document.querySelectorAll('input, textarea')].filter(f => f.value.includes(t)).map(f => f.id || f.tagName),
  markup: document.documentElement.outerHTML.includes(t) }), text);
// All this browser keeps of the page, as one text.
const kept = (u = ui) => u.sl(() => Object.keys(localStorage).map(k => localStorage.getItem(k)).join('\n'));

/* ================= the tests ================= */

test('without encryption the page asks for it and keeps no password', async () => {
  await openVault();
  assert.deepEqual(await page.$$eval('#sec-vault .set-index a', a => a.map(x => x.textContent)), ['Keys Sleutel uses', 'Sandbox secrets', 'Saved passwords', 'Safety',
    'Move to and from other password managers'], 'On this page');
  assert.deepEqual(await page.$$eval('[aria-labelledby="ss-vaultItems"] .set-row', r => r.map(x => [x.querySelector('.set-row-name').textContent, x.querySelector('.set-row-desc').textContent])),
    [['Passwords need encryption', 'Saved passwords are only kept encrypted with your passphrase.']]);
  assert.equal(await page.locator('#vaultEncrypt').innerText(), 'Encrypt with a passphrase');
  assert.equal(await page.locator('#vaultAdd').count(), 0, 'there is no way to add a password');
  assert.equal(await head('vaultItems'), 'Saved passwords');
  // Safety: the passphrase switch waits for encryption; the warning before a password is sent in a message is on.
  assert.deepEqual(await switches(), [['vaultAskPass', false, true], ['vaultClearClip', false, false], ['vaultWarnSend', true, false]]);
  assert.equal(await whereKept(), 'Nowhere yet: once encryption is on, in this browser and on your Sleutel server, encrypted with your passphrase. Never sent to an AI service.');
  assert.equal(await S(() => window.__sl.S.vaultOpts), undefined, 'the switches are only kept once one is used');
  // Nothing keeps a password without encryption, also when it is asked of core/passwords.js itself.
  assert.equal(await S(async () => (await import('/app/core/passwords.js')).putItem({ kind: 'login', name: 'example.com', pass: 'zq-made-up-0' })), false);
  assert.deepEqual(await items(), []);
  assert.ok(!(await S(() => Object.keys(localStorage).map(k => localStorage.getItem(k)).join('\n'))).includes('zq-made-up'), 'no password in this browser');
  // The button starts encryption as Security does: its editor opens, and Cancel comes back to the button.
  await page.click('#vaultEncrypt');
  await page.waitForSelector('#editor[open]');
  assert.equal(await page.textContent('#edTitle'), 'Choose a passphrase');
  await page.click('#edCancel');
  await focusOn('#vaultEncrypt');
  assert.equal(await S(() => !!window.__sl.S.lock), false);
  // Security opens at the Encryption row.
  await page.click('#vaultWhere');
  await focusOn('#lockRow button');
  assert.equal(await page.evaluate(() => document.querySelector('#setTabs .set-tab.is-on').id), 'tab-security');
  await closeSettings();
});

test('with encryption on: add a password, copy it (toast), show it for 20 s, edit, delete after a question', async () => {
  await openVault();
  await page.click('#vaultEncrypt'); await page.waitForSelector('#editor[open]');
  await page.fill('#ed-p1', PASS); await page.fill('#ed-p2', PASS);
  await toastAfter('Encryption is on', () => page.click('#edSave'));
  await focusOn('#vaultAdd');                      // the page is drawn anew with the list, and the focus is on its + Add
  assert.equal(await head('vaultItems'), 'Saved passwords (0)');
  assert.equal(await emptyLine('vaultItems'), 'No saved passwords. Add one, or import them from another password manager.');
  assert.equal(await whereKept(), 'In this browser and on your Sleutel server, encrypted with your passphrase. Never sent to an AI service.');
  assert.deepEqual((await switches())[0], ['vaultAskPass', false, false]);

  // + Add ▾ › Add a password: a name or a website, and a password, are needed.
  await page.click('#vaultAdd');
  assert.deepEqual(await page.locator('.menu [role^=menuitem]').allInnerTexts(), ['Add a password', 'Add a note', 'Import from a password manager…']);
  await page.keyboard.press('Escape');
  await addFromMenu('Add a password');
  assert.deepEqual(await form(), { title: 'Add a password', save: 'Save password', fields: ['Name: text', 'Website: url', 'Username: text', 'Password: password', 'Note: textarea'] });
  await page.click('#edSave');
  assert.equal(await page.textContent('#ed-name-err'), 'Give it a name, or the address of its website.');
  await page.fill('#ed-name', 'example.com'); await page.fill('#ed-url', 'https://example.com/login'); await page.fill('#ed-user', 'alex@example.com');
  await page.click('#edSave');
  assert.equal(await page.textContent('#ed-pass-err'), 'Fill in the password.');
  await page.fill('#ed-pass', 'zq-made-up-pass-1');
  await toastAfter('Password saved', () => page.click('#edSave'));
  const [x] = await items();
  assert.deepEqual(x, { id: x.id, kind: 'login', name: 'example.com', url: 'https://example.com/login', user: 'alex@example.com', pass: 'zq-made-up-pass-1' });
  const row = 'vault-item-' + x.id;
  await page.waitForSelector('#' + row);
  assert.deepEqual(await rows('vault-item-'), [['example.com', 'alex@example.com']]);
  assert.equal(await head('vaultItems'), 'Saved passwords (1)');
  await focusOn('#vaultAdd');

  // Copy password, and the lines of its menu.
  await toastAfter('Password copied', () => page.getByRole('button', { name: 'Copy password of example.com', exact: true }).click());
  assert.deepEqual((await copied()).pop(), 'zq-made-up-pass-1');
  assert.deepEqual(await menuOf('example.com'), ['Copy username', 'Show password', 'Edit', 'Open website', 'Delete']);
  await toastAfter('Username copied', () => fromMenu('example.com', 'Copy username'));
  assert.deepEqual((await copied()).pop(), 'alex@example.com');

  // Show password: in its row for 20 seconds, or until Hide password. A toast says so once; the password itself is no
  // live region, which a screen reader would read out again each time the row is drawn anew.
  await toastAfter('Password shown for 20 seconds', () => fromMenu('example.com', 'Show password'));
  assert.equal(await shownIn(row), 'zq-made-up-pass-1');
  assert.deepEqual(await page.$eval(`#${row} .vault-shown`, c => [c.getAttribute('role'), c.getAttribute('aria-live'), !!c.closest('[aria-live], [role=status], [role=alert]')]),
    [null, null, false]);
  assert.ok((await menuOf('example.com')).includes('Hide password'));
  await ui.ctx.clock.fastForward(15000);
  assert.equal(await shownIn(row), 'zq-made-up-pass-1', 'still there after 15 seconds');
  await ui.ctx.clock.fastForward(6000);
  await page.waitForFunction(i => !document.querySelector(`#${i} .vault-shown`), row);
  await fromMenu('example.com', 'Show password');
  assert.equal(await shownIn(row), 'zq-made-up-pass-1');
  await fromMenu('example.com', 'Hide password');
  assert.equal(await shownIn(row), null);

  // Open website: a new tab at its address, with no hold on Sleutel.
  const [tab] = await Promise.all([ui.ctx.waitForEvent('page'), fromMenu('example.com', 'Open website')]);
  await tab.waitForLoadState();
  assert.deepEqual([tab.url(), await tab.evaluate(() => window.opener === null)], ['https://example.com/login', true]);
  await tab.close();

  // Edit: the editor with what is saved; what the editor does not show (a one-time code) stays.
  await put({ ...x, totp: 'otpauth://totp/example?secret=MADEUPMADEUP' });
  await S(() => window.__sl.refreshPart('setPasswords'));
  await fromMenu('example.com', 'Edit');
  await page.waitForSelector('#editor[open]');
  assert.equal((await form()).title, 'Edit password');
  assert.deepEqual(await page.evaluate(() => ['name', 'url', 'user', 'pass', 'note'].map(f => document.getElementById('ed-' + f).value)),
    ['example.com', 'https://example.com/login', 'alex@example.com', 'zq-made-up-pass-1', '']);
  assert.equal(await page.getAttribute('#ed-pass', 'type'), 'password');
  await page.fill('#ed-user', 'sam@example.com');
  await toastAfter('Password saved', () => page.click('#edSave'));
  await page.waitForFunction(i => document.querySelector(`#${i} .pn-main span`).textContent === 'sam@example.com', row);
  await focusOn(`#${row}-more`);
  const [edited] = await items();
  assert.deepEqual([edited.id, edited.user, edited.totp], [x.id, 'sam@example.com', 'otpauth://totp/example?secret=MADEUPMADEUP']);

  // A note: its title and text; Copy copies the text.
  await addFromMenu('Add a note');
  assert.deepEqual(await form(), { title: 'Add a note', save: 'Save note', fields: ['Title: text', 'Note: textarea'] });
  await page.fill('#ed-name', 'Wi-Fi at home'); await page.fill('#ed-note', 'zq-made-up-note');
  await toastAfter('Note saved', () => page.click('#edSave'));
  await until('the note in the list', async () => (await rows('vault-item-')).length === 2);
  assert.deepEqual(await rows('vault-item-'), [['example.com', 'sam@example.com'], ['Wi-Fi at home', 'Note']]);
  assert.deepEqual(await menuOf('Wi-Fi at home'), ['Edit', 'Delete']);
  await toastAfter('Note copied', () => page.getByRole('button', { name: 'Copy the note Wi-Fi at home', exact: true }).click());
  assert.equal((await copied()).pop(), 'zq-made-up-note');

  // Delete asks first; No keeps it. The focus goes to the row that took its place.
  await fromMenu('example.com', 'Delete');
  assert.deepEqual(await question(), ['Delete the password of example.com?', 'It is deleted on all your devices.']);
  await page.click('#cfNo');
  await focusOn(`#${row}-more`);
  assert.equal((await items()).length, 2);
  await fromMenu('example.com', 'Delete');
  await question();
  await toastAfter('Password deleted', () => page.click('#cfYes'));
  await page.waitForFunction(i => !document.getElementById(i), row);
  assert.deepEqual(await rows('vault-item-'), [['Wi-Fi at home', 'Note']]);
  const note = (await items())[0];
  await focusOn(`#vault-item-${note.id}-more`);
  // Delete in the editor asks the same; the last one gone, the focus is on + Add.
  await fromMenu('Wi-Fi at home', 'Edit');
  await page.waitForSelector('#editor[open]');
  assert.equal((await form()).title, 'Edit note');
  await page.click('#edDelete');
  assert.deepEqual(await question(), ['Delete the note “Wi-Fi at home”?', 'It is deleted on all your devices.']);
  await toastAfter('Note deleted', () => page.click('#cfYes'));
  await page.waitForFunction(() => !document.getElementById('editor').open);
  await focusOn('#vaultAdd');
  assert.deepEqual(await items(), []);
  assert.equal(await emptyLine('vaultItems'), 'No saved passwords. Add one, or import them from another password manager.');
  await closeSettings();
});

test('a password is kept as it was typed, and no field holds it once its editor closed or Sleutel is locked', async () => {
  const spaced = '  zq-made-up spaced pass  ', inner = spaced.trim(), copyBtn = () => page.getByRole('button', { name: 'Copy password of spaces.example.com', exact: true });
  const noField = () => page.waitForFunction(t => ![...document.querySelectorAll('input, textarea')].some(f => f.value.includes(t)), inner);
  const editorClosed = () => page.waitForFunction(() => !document.getElementById('editor').open);
  await openVault();
  // Spaces at either end are part of a password: it is saved and copied with them.
  await addFromMenu('Add a password');
  await page.fill('#ed-name', 'spaces.example.com'); await page.fill('#ed-user', 'alex@example.com'); await page.fill('#ed-pass', spaced);
  await toastAfter('Password saved', () => page.click('#edSave'));
  const [x] = await items();
  assert.deepEqual([x.name, x.user, x.pass], ['spaces.example.com', 'alex@example.com', spaced]);
  await noField();                                     // the editor closed with it, and keeps none of it
  await toastAfter('Password copied', () => copyBtn().click());
  assert.equal((await copied()).pop(), spaced);
  // A password of spaces only is none; the editor cancelled keeps nothing either.
  await fromMenu('spaces.example.com', 'Edit'); await page.waitForSelector('#editor[open]');
  await page.fill('#ed-pass', '   ');
  await page.click('#edSave');
  assert.equal(await page.textContent('#ed-pass-err'), 'Fill in the password.');
  await page.click('#edCancel');
  assert.deepEqual(await question(), ['Discard your changes?', 'What you typed in this dialog is lost.']);
  await page.click('#cfYes');
  await editorClosed();
  assert.equal((await items())[0].pass, spaced, 'nothing was saved');
  // Edit of the username alone: the password stays as it was, spaces and all.
  await fromMenu('spaces.example.com', 'Edit'); await page.waitForSelector('#editor[open]');
  assert.equal(await page.inputValue('#ed-pass'), spaced);
  await page.fill('#ed-user', 'sam@example.com');
  await toastAfter('Password saved', () => page.click('#edSave'));
  assert.deepEqual((await items()).map(i => [i.user, i.pass]), [['sam@example.com', spaced]]);
  await noField();
  await toastAfter('Password copied', () => copyBtn().click());
  assert.equal((await copied()).pop(), spaced);
  // Opened and closed without a change, the editor leaves nothing behind; then Lock now leaves no trace of it in the
  // page, in a field or in its text. Unlocked, it is there as it was.
  await fromMenu('spaces.example.com', 'Edit'); await page.waitForSelector('#editor[open]');
  assert.equal(await page.inputValue('#ed-pass'), spaced);
  await page.click('#edCancel');
  await editorClosed();
  await noField();
  await page.evaluate(() => window.__sl.openSettingsTab('security'));
  await page.getByRole('button', { name: 'Lock now', exact: true }).click();
  await page.waitForSelector('#unlock[open]');
  assert.deepEqual(await holding(inner), { fields: [], markup: false });
  assert.ok(!(await kept()).includes(inner), 'nor readable in this browser');
  await page.fill('#ulPass', PASS); await page.click('#ulGo');
  await page.waitForFunction(() => !document.getElementById('unlock').open, null, { timeout: 15000 });
  assert.deepEqual((await items()).map(i => i.pass), [spaced]);
  assert.equal(await S(async id => (await import('/app/core/passwords.js')).dropItem(id), x.id), true);
});

test('the keys Sleutel uses are listed with where they are used, and Replace opens Models & keys at the field', async () => {
  await S(() => {
    const s = window.__sl.S; s.keys.openai = 'sk-test-openai-made-up-a1b2'; s.keys.deepseek = 'sk-test-deepseek-made-up-c3d4'; s.localKey = 'local-made-up-key-e5f6';
    s.connectors = [{ id: 'gh1', on: true, name: 'github', url: 'https://mcp.example.com/mcp', token: 'tok-made-up-1234567890' }];
    window.__sl.saveSettings();
  });
  await openVault();
  assert.equal(await head('vaultKeys'), 'Keys Sleutel uses (4)');
  assert.deepEqual(await rows('vault-key-'), [
    ['OpenAI', 'sk-…a1b2 · Used by: chats with OpenAI models, pictures, speech to text'],
    ['DeepSeek', 'sk-…c3d4 · Used by: chats with DeepSeek models'],
    ['Local model', '…e5f6 · Not in use: the local model is off'],
    ['github connector', '…7890 · Used by: chats, while the connector is on']]);
  assert.deepEqual(await page.$$eval('#settings .pn-row[id^="vault-key-"]', r => r.map(x => x.id)), ['vault-key-openai', 'vault-key-deepseek', 'vault-key-local', 'vault-key-connector-gh1']);
  assert.ok(!(await page.evaluate(() => document.getElementById('setVault').innerText)).includes('made-up'), 'no key shows whole');

  // Copy, and the menus: Remove only where Models & keys removes a key.
  await toastAfter('Key copied', () => page.getByRole('button', { name: 'Copy the OpenAI key', exact: true }).click());
  assert.equal((await copied()).pop(), 'sk-test-openai-made-up-a1b2');
  await toastAfter('Token copied', () => page.getByRole('button', { name: 'Copy the token of the github connector', exact: true }).click());
  assert.equal((await copied()).pop(), 'tok-made-up-1234567890');
  assert.deepEqual(await menuOf('OpenAI'), ['Show', 'Replace', 'Remove']);
  assert.deepEqual(await menuOf('Local model'), ['Show', 'Replace']);
  assert.deepEqual(await menuOf('github connector'), ['Show', 'Replace']);

  // Show: the whole key in its row, for 20 seconds, as a toast says.
  await toastAfter('Key shown for 20 seconds', () => fromMenu('OpenAI', 'Show'));
  assert.equal(await shownIn('vault-key-openai'), 'sk-test-openai-made-up-a1b2');
  assert.equal((await menuOf('OpenAI'))[0], 'Hide');
  await ui.ctx.clock.fastForward(21000);
  await page.waitForFunction(() => !document.querySelector('#vault-key-openai .vault-shown'));

  // Replace: Models & keys at the key field, with the key selected, so that a paste takes its place.
  await fromMenu('OpenAI', 'Replace');
  await focusOn('#key-openai');
  assert.deepEqual(await page.evaluate(() => { const f = document.activeElement; return [document.querySelector('#setTabs .set-tab.is-on').id, f.selectionStart, f.selectionEnd, f.value.length]; }),
    ['tab-models', 0, 27, 27]);
  // The local model's key on the same page, and a connector's token in the editor of the connector.
  await openVault();
  await fromMenu('Local model', 'Replace');
  await focusOn('#fLocalKey');
  assert.deepEqual(await page.evaluate(() => { const f = document.activeElement; return [f.selectionStart, f.selectionEnd]; }), [0, 22]);
  await openVault();
  await fromMenu('github connector', 'Replace');
  await page.waitForSelector('#editor[open]');
  assert.equal(await page.textContent('#edTitle'), 'Edit connector');
  await focusOn('#ed-token');
  assert.deepEqual(await page.evaluate(() => { const f = document.activeElement; return [f.selectionStart, f.selectionEnd]; }), [0, 22]);
  await page.click('#edCancel');
  await focusOn('#vault-key-connector-gh1-more');
  // Closed, the editor keeps no token in its field (Lock now empties only the fields of Settings).
  await page.waitForFunction(t => ![...document.querySelectorAll('input, textarea')].some(f => f.value.includes(t)), 'tok-made-up-1234567890');

  // Remove asks what Models & keys asks; the focus goes to the row that took its place.
  await fromMenu('DeepSeek', 'Remove');
  assert.deepEqual(await question(), ['Remove DeepSeek?', 'Its key is removed from Sleutel. Your chats stay as they are.']);
  await toastAfter('DeepSeek removed', () => page.click('#cfYes'));
  await page.waitForFunction(() => !document.getElementById('vault-key-deepseek'));
  await focusOn('#vault-key-local-more');
  assert.equal(await head('vaultKeys'), 'Keys Sleutel uses (3)');
  assert.equal(await S(() => window.__sl.S.keys.deepseek), undefined);

  // With Claude included on this site, Remove of the Anthropic key has the name Models & keys gives it: only the key
  // goes, Claude stays.
  await page.waitForFunction(() => window.__sl.claude.state !== 'asking', null, { timeout: 20000 });
  assert.equal(await S(() => window.__sl.claude.state), 'found');
  const own = ['sk', 'ant', 'test-made-up-key-9z8y'].join('-');      // made up, and put together here: no file holds a key-shaped literal
  await S((k) => { window.__sl.S.keys.anthropic = k; window.__sl.saveSettings(); return window.__sl.refreshPart('setVault'); }, own);
  await page.waitForSelector('#vault-key-anthropic');
  assert.deepEqual(await menuOf('Anthropic'), ['Show', 'Replace', 'Remove my key']);
  await fromMenu('Anthropic', 'Remove my key');
  assert.deepEqual(await question(), ['Remove your Anthropic key?', 'Your own key is removed from Sleutel; Claude stays included on this site. Your chats stay as they are.']);
  await toastAfter('Anthropic key removed', () => page.click('#cfYes'));
  await page.waitForFunction(() => !document.getElementById('vault-key-anthropic'));
  assert.equal(await head('vaultKeys'), 'Keys Sleutel uses (3)');
  await closeSettings();
});

test('Show in Passwords & keys from a Models & keys row opens the key\'s row', async () => {
  await S(() => window.__sl.openSettingsTab('models'));
  await page.waitForSelector('#setMine [data-svc="openai"]');
  assert.deepEqual(await menuOf('OpenAI'), ['Replace key', 'Show key', 'Show in Passwords & keys', 'Remove']);
  await fromMenu('OpenAI', 'Show in Passwords & keys');
  await focusOn('#vault-key-openai button');
  const at = await page.evaluate(() => {
    const a = document.activeElement, r = a.getBoundingClientRect(), body = document.getElementById('setBody').getBoundingClientRect();
    return { page: document.querySelector('#setTabs .set-tab.is-on').id, focus: a.getAttribute('aria-label'), seen: r.top >= body.top && r.bottom <= body.bottom };
  });
  assert.deepEqual(at, { page: 'tab-vault', focus: 'Copy the OpenAI key', seen: true });
  // The key's row is marked for a moment, not the whole section, and inside the list, which cuts off what stands out.
  assert.deepEqual(await page.evaluate(() => [...document.querySelectorAll('#sec-vault .is-flash')].map(n => [n.id, getComputedStyle(n).outlineOffset])),
    [['vault-key-openai', '-2px']]);
  await closeSettings();
});

test('the passphrase is asked before showing when that is on', async () => {
  const id = await put({ kind: 'login', name: 'shop.example.com', url: 'https://shop.example.com', user: 'alex@example.com', pass: 'zq-made-up-pass-2' }), row = 'vault-item-' + id;
  await openVault();
  await page.check('#vaultAskPass');
  await page.waitForFunction(() => document.getElementById('setFootNote').textContent === 'Saved: Ask for my passphrase before showing or copying a password');
  assert.deepEqual(await S(() => window.__sl.S.vaultOpts), { askPassphrase: true });

  // Show password asks first: a wrong passphrase shows nothing, the right one shows it.
  await fromMenu('shop.example.com', 'Show password');
  await page.waitForSelector('#vaultCheck[open]');
  assert.deepEqual(await page.evaluate(() => [document.getElementById('vaultCheckTitle').textContent, document.getElementById('vaultCheckGo').textContent,
    document.getElementById('vaultCheckHelp').textContent, document.activeElement.id]), ['Type your passphrase', 'Show', 'Once typed, it is not asked again for 5 minutes.', 'vaultCheckPass']);
  await page.fill('#vaultCheckPass', 'not the passphrase'); await page.press('#vaultCheckPass', 'Enter');
  await page.waitForFunction(() => document.getElementById('vaultCheckErr').textContent === 'That passphrase does not unlock the vault.');
  assert.equal(await shownIn(row), null);
  await page.fill('#vaultCheckPass', PASS); await page.click('#vaultCheckGo');
  await page.waitForFunction(() => !document.getElementById('vaultCheck').open);
  assert.equal(await shownIn(row), 'zq-made-up-pass-2');
  await focusOn(`#${row}-more`);

  // Within 5 minutes it is not asked again.
  const copy = page.getByRole('button', { name: 'Copy password of shop.example.com', exact: true });
  await toastAfter('Password copied', () => copy.click());
  assert.equal((await copied()).pop(), 'zq-made-up-pass-2');
  assert.equal(await page.evaluate(() => document.getElementById('vaultCheck').open), false);

  // After 5 minutes it is; Cancel copies nothing and gives the focus back.
  await ui.ctx.clock.fastForward('05:01');
  const before = (await copied()).length;
  await copy.click();
  await page.waitForSelector('#vaultCheck[open]');
  assert.equal(await page.textContent('#vaultCheckGo'), 'Copy');
  await page.click('#vaultCheckNo');
  await page.waitForFunction(() => !document.getElementById('vaultCheck').open);
  await focusOn('[aria-label="Copy password of shop.example.com"]');
  assert.equal((await copied()).length, before, 'nothing was copied');
  // Esc is a no as well, and leaves Settings open.
  await copy.click();
  await page.waitForSelector('#vaultCheck[open]');
  await page.keyboard.press('Escape');
  await page.waitForFunction(() => !document.getElementById('vaultCheck').open);
  assert.equal(await page.evaluate(() => document.getElementById('settings').open), true);

  // Clear the clipboard after copying: 30 seconds after a copy, the clipboard is emptied.
  await page.check('#vaultClearClip');
  await copy.click();
  await page.waitForSelector('#vaultCheck[open]');
  await page.fill('#vaultCheckPass', PASS);
  await toastAfter('Password copied', () => page.press('#vaultCheckPass', 'Enter'));
  assert.equal((await copied()).pop(), 'zq-made-up-pass-2');
  await ui.ctx.clock.fastForward(29000);
  assert.equal((await copied()).pop(), 'zq-made-up-pass-2', 'not before 30 seconds');
  await ui.ctx.clock.fastForward(2000);
  await page.waitForFunction(() => window.__copied[window.__copied.length - 1] === '');
  assert.deepEqual(await S(() => window.__sl.S.vaultOpts), { askPassphrase: true, clearClipboard: true });
  // A copy made after the switch went off is not emptied by the timer of a copy made before.
  await toastAfter('Password copied', () => copy.click());
  await page.uncheck('#vaultClearClip');
  await toastAfter('Username copied', () => fromMenu('shop.example.com', 'Copy username'));
  await ui.ctx.clock.fastForward(31000);
  assert.deepEqual((await copied()).slice(-2), ['zq-made-up-pass-2', 'alex@example.com'], 'the later copy stays');
  // On an address without https the browser gives the page no clipboard: Copy still works, the old way, and the switch
  // and the toast say that the clipboard cannot be emptied there.
  await page.check('#vaultClearClip');
  await page.evaluate(() => Object.defineProperty(navigator, 'clipboard', { value: undefined, configurable: true }));
  await S(() => window.__sl.refreshPart('setPasswords'));
  assert.equal(await descOf('vaultClearClip'), 'After 30 seconds, on an https address. On this address the clipboard cannot be cleared.');
  await toastAfter('Password copied. On this address the clipboard cannot be cleared.', () => copy.click());
  await page.evaluate(() => { delete navigator.clipboard; });
  await S(() => window.__sl.refreshPart('setPasswords'));
  assert.equal(await descOf('vaultClearClip'), 'After 30 seconds.');
  await page.uncheck('#vaultAskPass'); await page.uncheck('#vaultClearClip');
  await closeSettings();
});

test('search finds keys and passwords', async () => {
  await openVault();
  const seen = () => page.$$eval('#settings .pn-row[id^="vault-"]', r => r.filter(x => x.getClientRects().length).map(x => x.querySelector('.pn-main b').textContent));
  const empties = () => page.$$eval('#sec-vault .list-empty', l => l.filter(x => x.getClientRects().length).map(x => x.textContent));
  // The list of sandbox secrets is empty here, and an empty list keeps its own line while the page is searched.
  const NONE = 'No sandbox secrets. Add a key that commands in a sandbox need, such as GITHUB_TOKEN: it stays out of what the model sees.';
  assert.deepEqual(await seen(), ['OpenAI', 'Local model', 'github connector', 'shop.example.com']);
  assert.equal(await page.getAttribute('#vaultSearch', 'placeholder'), 'Search keys and passwords');
  await page.fill('#vaultSearch', 'pictures');                  // where a key is used
  assert.deepEqual([await seen(), await empties()], [['OpenAI'], [NONE, 'No match for “pictures”']]);
  await page.fill('#vaultSearch', 'alex@');                     // the username of a password
  assert.deepEqual([await seen(), await empties()], [['shop.example.com'], ['No match for “alex@”', NONE]]);
  await page.fill('#vaultSearch', 'CONNECTOR');
  assert.deepEqual(await seen(), ['github connector']);
  await page.fill('#vaultSearch', 'zq-made-up');                // never a password or a key itself
  assert.deepEqual([await seen(), await empties()], [[], ['No match for “zq-made-up”', NONE, 'No match for “zq-made-up”']]);
  // What is found stays found when the page is drawn anew; Esc empties the search and leaves Settings open.
  await page.fill('#vaultSearch', 'shop');
  await S(() => window.__sl.refreshPart('setVault'));
  assert.deepEqual(await seen(), ['shop.example.com']);
  await page.press('#vaultSearch', 'Escape');
  assert.deepEqual([await page.inputValue('#vaultSearch'), await page.evaluate(() => document.getElementById('settings').open), (await seen()).length], ['', true, 4]);
  // Settings closing forgets it.
  await page.fill('#vaultSearch', 'shop');
  await closeSettings(); await openVault();
  assert.deepEqual([await page.inputValue('#vaultSearch'), (await seen()).length], ['', 4]);
  await closeSettings();
});

test('a password added on one device shows on the other after a pull', async () => {
  // B, which has not pulled since encryption was turned on, takes the lock and is unlocked with the same passphrase.
  await S(() => window.__sl.sync.push());
  await until('the passphrase asked on B', async () => { await b.sl(() => window.__sl.sync.pull()); return b.sl(() => document.getElementById('unlock').open); });
  await b.page.fill('#ulPass', PASS); await b.page.click('#ulGo');
  await b.page.waitForFunction(() => !document.getElementById('unlock').open, null, { timeout: 15000 });
  await b.sl(() => window.__sl.sync.pull());
  await openVault(b.page);
  await until('the saved password on B', async () => (await rows('vault-item-', b.page)).length === 1);
  assert.deepEqual(await rows('vault-item-', b.page), [['shop.example.com', 'alex@example.com']]);
  // A adds one on its page and sends it; B's page, open all the while, shows it after its pull.
  await openVault();
  await addFromMenu('Add a password');
  await page.fill('#ed-name', 'mail.example.com'); await page.fill('#ed-user', 'alex@example.com'); await page.fill('#ed-pass', 'zq-made-up-pass-3');
  await toastAfter('Password saved', () => page.click('#edSave'));
  await S(() => window.__sl.sync.push());
  await until('the password on B', async () => { await b.sl(() => window.__sl.sync.pull()); return (await rows('vault-item-', b.page)).length === 2; });
  assert.deepEqual(await rows('vault-item-', b.page), [['mail.example.com', 'alex@example.com'], ['shop.example.com', 'alex@example.com']]);
  assert.equal(await b.page.evaluate(() => document.getElementById('ss-vaultItems').textContent), 'Saved passwords (2)');
  assert.deepEqual((await items(b)).map(x => x.pass).sort(), ['zq-made-up-pass-2', 'zq-made-up-pass-3']);
  await closeSettings(b.page); await closeSettings();
});

// Saved passwords are only kept encrypted, so turning encryption off deletes them: here at once, and on the other device
// when it takes the settings without a lock (ui/lock.js turnLockOff).
test('turning encryption off with saved passwords says how many go, and deletes them here and on the other device', async () => {
  assert.deepEqual([(await items()).length, (await items(b)).length], [2, 2]);
  await S(() => window.__sl.openSettingsTab('security'));
  await page.getByRole('button', { name: 'Turn encryption off', exact: true }).click();
  assert.deepEqual(await question(), ['Turn encryption off?',
    'Your 2 saved passwords are deleted on all your devices, because they are only kept encrypted. Export them first if you want a copy. '
    + 'Your chats, projects, keys, connectors and memory will be stored readable again, on this device and on your Sleutel server.']);
  assert.equal(await page.textContent('#cfYes'), 'Delete passwords and turn off');
  await toastAfter('Encryption is off', () => page.click('#cfYes'));
  // Gone at once, from memory and from this browser.
  assert.equal(await S(() => 'passwords' in window.__sl.S), false);
  assert.ok(!(await kept()).includes('zq-made-up'));
  // B takes the settings without a lock at its pull, and its passwords go with them.
  await S(() => window.__sl.sync.push());
  await until('encryption off on B', async () => { await b.sl(() => window.__sl.sync.pull()); return !(await b.sl(() => !!window.__sl.S.lock)); });
  assert.deepEqual([await items(b), await b.sl(() => 'passwords' in window.__sl.S)], [[], false]);
  assert.ok(!(await kept(b)).includes('zq-made-up'));
  // Encryption turned on again here brings none of them back.
  await openVault();
  await page.click('#vaultEncrypt'); await page.waitForSelector('#editor[open]');
  await page.fill('#ed-p1', PASS); await page.fill('#ed-p2', PASS);
  await toastAfter('Encryption is on', () => page.click('#edSave'));
  await focusOn('#vaultAdd');
  assert.deepEqual([await items(), await head('vaultItems')], [[], 'Saved passwords (0)']);
  await closeSettings();
});

test('the pages logged no errors', () => {
  const real = l => l.filter(e => !/Failed to load resource/.test(e));
  assert.deepEqual([real(ui.errors), real(b.errors)], [[], []]);
});
