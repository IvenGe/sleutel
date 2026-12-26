'use strict';
// Settings › Passwords & keys › Move to and from other password managers (features/vault-import.js): Import… asks for
// encryption first, reads the export file of another password manager in the browser, shows what it holds item by item
// next to what Sleutel keeps already, and keeps the checked items in one save; a key of an AI service in the file goes
// to Models & keys and is checked there as a typed key is. Export… asks for the passphrase and a red confirm, and leaves
// the keys and the sandbox secrets out unless they are checked. With a Sleutel of its own (see lib.js):
//   SLEUTEL_RUNNER_URL=http://127.0.0.1:18790 SLEUTEL_RUNNER_TOKEN=test node --test test/ui/vault-move.test.js
// The tests build on each other in this order: the first finds encryption off and turns it on. The export files are the
// made-up ones of test/unit/fixtures/vault/ (example.com, alice, passwords with "fake"); keys of AI services are built
// here in code, as a file with values of their shape is stopped by secret scanners, and only the pretend services of
// the test stack check them.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs'), path = require('path');
const { stack, open, done } = require('./lib');

const FIX = path.join(__dirname, '..', 'unit', 'fixtures', 'vault');
const PASS = 'correct horse battery staple';
const OPENAI_KEY = 'sk-proj-' + 'Ab3'.repeat(16);                 // only the shape of a key: the pretend OpenAI takes any
const NEXT_KEY = 'sk-proj-' + 'Cd4'.repeat(16);
const REFUSED_KEY = 'sk-or-v1-' + 'bad0'.repeat(16);              // the pretend OpenRouter refuses a key with "bad" in it
let app, ui, page;
const sent = [];                                                  // every request of the page: its address and its body

before(async () => {
  app = await stack(); ui = await open(app); page = ui.page;
  await page.route(/^http:\/\/localhost:\d+\//, r => r.abort('connectionrefused'));          // nothing runs on this computer
  page.on('request', r => sent.push(`${r.url()}\n${r.postData() || ''}`));
});
after(async () => { if (ui) await ui.close(); if (app) await app.stop(); await done(); });

/* ================= what the tests share ================= */

async function openVault() {
  await page.evaluate(() => window.__sl.openSettingsTab('vault'));
  await page.waitForSelector('#setVaultMove .set-row');
}
// Does act and waits for the toast that says text, and checks that a person could read it: the words stand a second at
// least before other words take their place. The toast is emptied first: the same words may still stand there. What it
// says is noted with the time from before act on, so that words that stood there only for a while are found also by a
// look that comes after they made way for the next ones (the count of an import gives way to the reminder to delete
// the file 3.4 s later, and a busy machine can take longer than that between the click and the look), and words that
// other words replace at once fail.
const READ_MS = 1000;
async function toastAfter(text, act) {
  await page.evaluate(() => {
    const t = document.getElementById('toast'), said = window.__toastSaid = [];
    t.textContent = '';
    if (window.__toastSeen) window.__toastSeen.disconnect();
    window.__toastSeen = new MutationObserver(() => said.push([performance.now(), t.textContent]));
    window.__toastSeen.observe(t, { childList: true, characterData: true, subtree: true });
    // How long the words w stood, from when they came until other words came (gone), or until now; null: not yet said.
    window.__toastStood = w => {
      const i = said.findIndex(([, x]) => x === w), j = i < 0 ? -1 : said.findIndex(([, x], k) => k > i && x !== w && x !== '');
      return i < 0 ? null : { ms: (j < 0 ? performance.now() : said[j][0]) - said[i][0], gone: j >= 0 };
    };
  });
  await act();
  await page.waitForFunction(t => !!window.__toastStood(t), text);
  await page.waitForFunction(([t, read]) => { const s = window.__toastStood(t); return s.gone || s.ms >= read; }, [text, READ_MS]);
  const { ms } = await page.evaluate(t => window.__toastStood(t), text);
  await page.evaluate(() => window.__toastSeen.disconnect());
  assert.ok(ms >= READ_MS, `the toast said ${JSON.stringify(text)} for ${Math.round(ms)} ms only`);
}
const toastSays = text => page.waitForFunction(t => document.getElementById('toast').textContent === t, text, { timeout: 10000 });
const focusOn = sel => page.waitForFunction(s => !!document.activeElement && document.activeElement.matches(s), sel, { timeout: 10000 });
const closed = () => page.waitForFunction(() => !document.getElementById('editor').open, null, { timeout: 10000 });
const rowsOf = box => page.$$eval(`#${box} .set-row`, r => r.map(x => [x.querySelector('.set-row-name').textContent, x.querySelector('.set-row-desc').textContent,
  x.querySelector('button').textContent]));
// The editor as it stands: its title, size and Save button, its fields as 'Label: kind' (not those of the preview),
// and the lines in sight (notes, help, the title of a fold, and what an open fold holds).
const form = () => page.evaluate(() => ({ title: document.getElementById('edTitle').textContent, save: document.getElementById('edSave').textContent,
  size: ['s', 'm', 'l'].find(s => document.getElementById('editor').classList.contains('dlg-' + s)),
  fields: [...document.querySelectorAll('#edBody .field')].filter(f => !f.closest('#vmPreview') && !f.hidden).map(f => {
    const i = f.querySelector('input, select');
    return `${f.querySelector('label').textContent.trim()}: ${i.tagName === 'INPUT' ? i.type : 'select'}`;
  }),
  lines: [...document.querySelectorAll('#edBody .pn-note, #edBody .help, #edBody summary')]
    .filter(n => n.getClientRects().length && (n.tagName === 'SUMMARY' || !n.closest('details:not([open])'))).map(n => n.textContent) }));
// Chooses a file in the import dialog (a file of the fixtures by name, or { name, buffer }) and waits until it is read.
async function choose(file) {
  await page.evaluate(() => { document.getElementById('vmSum').textContent = ''; document.getElementById('vmErr').textContent = ''; });
  await page.setInputFiles('#ed-file', typeof file === 'string' ? path.join(FIX, file) : { mimeType: 'text/csv', ...file });
  await page.waitForFunction(() => { const s = document.getElementById('vmSum').textContent; return (!!s && s !== 'Reading the file…') || !!document.getElementById('vmErr').textContent; });
}
// What the preview shows: the summary, the refusal, the remarks, each item as [checked ('x', ' ', or '-' for a box that
// cannot be checked), name, line under it, badge], and what the Import button says.
const preview = () => page.evaluate(() => ({ sum: document.getElementById('vmSum').textContent, err: document.getElementById('vmErr').textContent,
  notes: [...document.querySelectorAll('#vmBody .vm-notes li')].map(x => x.textContent),
  rows: [...document.querySelectorAll('#vmList .vm-item')].map(li => {
    const box = li.querySelector('.vm-line input');
    return [box.disabled ? '-' : box.checked ? 'x' : ' ', li.querySelector('.vm-name').textContent, li.querySelector('.vm-info').textContent,
      (li.querySelector('.vm-line .badge') || { textContent: '' }).textContent];
  }),
  save: document.getElementById('edSave').textContent }));
// A CSV of a browser (Chrome's columns) with these rows, each [name, url, username, password, note].
const chromeCsv = (rows, name = 'passwords.csv') => ({ name, buffer: Buffer.from(`name,url,username,password,note\n${rows.map(r => r.join(',')).join('\n')}\n`) });
const saveSays = () => page.textContent('#edSave');
// The line under the form of the editor says text.
const lineSays = text => page.waitForFunction(t => document.querySelector('#edBody > .key-status.bad').textContent === t, text, { timeout: 10000 });
async function openImport() {
  await page.click('#vaultImport');
  await page.waitForFunction(() => document.getElementById('editor').open && !!document.getElementById('ed-file'));
}
// The saved items, through core/passwords.js (the one way to them), without the time of their last change.
const items = () => ui.sl(async () => (await import('/app/core/passwords.js')).listItems().map(({ updatedAt, ...x }) => x));
const login = async () => (await items()).filter(x => x.kind === 'login');
const today = () => page.evaluate(() => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; });
const question = async () => { await page.waitForSelector('#confirm[open]'); return [await page.textContent('#cfTitle'), await page.textContent('#cfText'), await page.textContent('#cfYes')]; };
// Export: the passphrase typed, Export pressed, Save file in the question; gives the name and the text of the file.
async function exportWith(pass = PASS) {
  await page.fill('#ed-pass', pass);
  await page.click('#edSave');
  await question();
  const [file] = await Promise.all([page.waitForEvent('download'), page.click('#cfYes')]);
  return [file.suggestedFilename(), fs.readFileSync(await file.path(), 'utf8')];
}

/* ================= the tests ================= */

test('import asks for encryption first, previews, and imports the checked items', async () => {
  await openVault();
  assert.deepEqual(await page.$$eval('#sec-vault .set-index a', a => a.map(x => x.textContent)),
    ['Keys Sleutel uses', 'Sandbox secrets', 'Saved passwords', 'Safety', 'Move to and from other password managers'], 'On this page');
  assert.equal(await page.textContent('#ss-setVaultMove'), 'Move to and from other password managers');
  assert.deepEqual(await rowsOf('setVaultMove'), [
    ['Import', 'From Bitwarden, 1Password, KeePass or KeePassXC, your browser, LastPass, Proton Pass, Dashlane or Apple Passwords.', 'Import…'],
    ['Export', 'A file other password managers can import.', 'Export…']]);

  // Without encryption both ask for it first; Cancel comes back to the button.
  await page.click('#vaultExport');
  await page.waitForSelector('#editor[open]');
  assert.deepEqual(await form(), { title: 'Export passwords', save: 'Encrypt with a passphrase', size: 'l', fields: [],
    lines: ['Sleutel keeps passwords only encrypted, so without encryption it has none to export. Turn encryption on, save or import your passwords, then export them.'] });
  await page.click('#edCancel');
  await focusOn('#vaultExport');
  // Its button is the one of the Encryption row, pressed once this form has closed: the passphrase form opens from the
  // same button, and Cancel or Esc there brings the focus back to it, also when Settings drew the page anew meanwhile
  // (it does after every form): the button that took its place has it then.
  for (const [door, how] of [['#vaultExport', 'Cancel'], ['#vaultExport', 'Escape'], ['#vaultImport', 'Cancel'], ['#vaultImport', 'Escape']]) {
    await page.click(door);
    await page.waitForSelector('#editor[open]');
    await page.click('#edSave');
    await page.waitForFunction(() => document.getElementById('edTitle').textContent === 'Choose a passphrase' && document.getElementById('editor').open);
    await focusOn('#ed-p1');
    await page.evaluate(d => { document.querySelector(d).dataset.old = '1'; }, door);
    if (how === 'Cancel') await page.click('#edCancel'); else await page.keyboard.press('Escape');
    await closed();
    await page.waitForFunction(d => { const b = document.querySelector(d); return !!b && !b.dataset.old && document.activeElement === b; }, door, { timeout: 5000 });
    await page.waitForTimeout(400);
    assert.equal(await page.evaluate(() => document.activeElement.id), door.slice(1), `${how} on the passphrase form opened from ${door}`);
  }
  await page.click('#vaultImport');
  await page.waitForSelector('#editor[open]');
  assert.deepEqual(await form(), { title: 'Import passwords', save: 'Encrypt with a passphrase', size: 'l', fields: [],
    lines: ['Sleutel keeps passwords only encrypted, with a passphrase that only you know. Turn encryption on first; then choose the file to import.'] });
  // Once encryption is on, the import goes on.
  await page.click('#edSave');
  await page.waitForFunction(() => document.getElementById('edTitle').textContent === 'Choose a passphrase');
  await page.fill('#ed-p1', PASS); await page.fill('#ed-p2', PASS);
  await toastAfter('Encryption is on', () => page.click('#edSave'));
  await page.waitForFunction(() => document.getElementById('editor').open && !!document.getElementById('ed-file'), null, { timeout: 15000 });
  assert.deepEqual(await form(), { title: 'Import passwords', save: 'Import', size: 'l', fields: ['Export file: file', 'From: select'],
    lines: ['A .csv, .json, .zip, .1pux or .xml file of up to 20 MB. It is read in this browser and sent nowhere.', 'How to export from Bitwarden'] });
  await focusOn('#ed-file');
  assert.deepEqual(await page.$$eval('#ed-from option', o => o.map(x => x.textContent)), ['Bitwarden', '1Password', 'KeePassXC', 'KeePass 2', 'Chrome or Edge', 'Firefox',
    'Safari or Apple Passwords', 'LastPass', 'Proton Pass', 'Dashlane', 'Another CSV']);
  // The fold says how to make the export, for the manager in From.
  await page.selectOption('#ed-from', 'keepassxc');
  await page.click('#edf-how summary');
  assert.deepEqual((await form()).lines.slice(1), ['How to export from KeePassXC',
    'In KeePassXC choose Database › Export › XML File… or CSV File…. The XML file also tells which entries are in the Recycle Bin.']);
  await page.selectOption('#ed-from', 'bitwarden');
  assert.equal(await page.textContent('#edf-how summary'), 'How to export from Bitwarden');

  // A KeePass database and an encrypted export are refused with what to do; Import says it under the file field then.
  await choose('keepass.kdbx');
  assert.deepEqual(await preview(), { sum: '', err: 'This is a KeePass database file. In KeePass or KeePassXC, export it as CSV or XML first.', notes: [], rows: [], save: 'Import' });
  await choose('bitwarden-encrypted.json');
  const locked = 'This is an encrypted export. Export again as unencrypted .json or .csv, then delete that file after importing.';
  assert.equal((await preview()).err, locked);
  await page.click('#edSave');
  await page.waitForSelector('#ed-file-err');
  assert.deepEqual([await page.textContent('#ed-file-err'), await page.textContent('#vmErr')], [locked, ''], 'said once, under the field');
  await focusOn('#ed-file');

  // The Bitwarden export: what it holds and what it skips, item by item, all checked.
  await choose('bitwarden.json');
  assert.equal(await page.$('#ed-file-err'), null, 'the message went with the file');
  assert.deepEqual(await preview(), { sum: '1 login and 1 note. Skipped 1 card, 1 identity and 1 deleted item: Sleutel keeps logins, notes and keys.', err: '',
    notes: ['1 passkey cannot be moved to another password manager. Make new ones on those websites.'],
    rows: [['x', 'Example', 'alice · example.com', ''], ['x', 'Two-line note', 'Note', '']], save: 'Import 2 items' });
  // Only the checked ones are imported.
  await page.uncheck('#vmItem-1');
  assert.equal(await saveSays(), 'Import 1 item');
  assert.deepEqual(await page.$eval('#vmAll', b => [b.checked, b.indeterminate]), [false, true]);
  await toastAfter('Imported 1 password.', () => page.click('#edSave'));
  await closed();
  await toastSays('Delete the export file now: it is not encrypted.');
  assert.deepEqual((await items()).map(({ id, ...x }) => x), [{ kind: 'login', name: 'Example', url: 'https://example.com/login', user: 'alice', pass: 'fake-Passw0rd-1',
    note: 'Shared with Bob.\n\nWebsite: https://shop.example.com\nPIN: 1234', totp: 'JBSWY3DPEHPK3PXP' }]);
  assert.equal(await page.textContent('#ss-vaultItems'), 'Saved passwords (1)');
  await focusOn('#vaultImport');
  // The file was read in this browser: nothing of it went anywhere readable (the vault is sent sealed).
  assert.deepEqual(sent.filter(s => /fake-Passw0rd|Shared with Bob|Two-line note/.test(s)), []);
});

test('items already here are marked and not doubled', async () => {
  const [was] = await login();
  // The last line of + Add ▾ in Saved passwords opens the import too.
  await page.click('#vaultAdd');
  assert.deepEqual(await page.locator('.menu [role^=menuitem]').allInnerTexts(), ['Add a password', 'Add a note', 'Import from a password manager…']);
  await page.getByRole('menuitem', { name: 'Import from a password manager…', exact: true }).click();
  await page.waitForFunction(() => document.getElementById('editor').open && !!document.getElementById('ed-file'));
  assert.equal(await page.textContent('#edTitle'), 'Import passwords');
  // The same file again: the login is here already (it cannot be checked: there is nothing to import), the note is new.
  await choose('bitwarden.json');
  assert.deepEqual((await preview()).rows, [['-', 'Example', 'alice · example.com', 'Already here'], ['x', 'Two-line note', 'Note', '']]);
  assert.equal(await saveSays(), 'Import 1 item');
  await toastAfter('Imported 1 note.', () => page.click('#edSave'));
  await closed();
  await toastSays('Delete the export file now: it is not encrypted.');
  assert.deepEqual((await items()).map(x => `${x.kind}: ${x.name}`), ['login: Example', 'note: Two-line note']);

  // KeePass XML (read with the browser's DOMParser): the same login with another password is Changed, and not checked;
  // its one-time code, written as an otpauth:// address there, is the same one.
  await openImport();
  await page.selectOption('#ed-from', 'keepass');
  await choose('keepass.xml');
  const xml = await preview();
  assert.equal(xml.sum, '1 login and 1 note. Skipped 1 deleted item.');
  assert.deepEqual(xml.notes, ['1 attachment was not imported: Sleutel keeps no files.', 'Items marked Changed differ from the ones Sleutel keeps: check them to replace those.']);
  assert.deepEqual(xml.rows, [[' ', 'Example', 'alice · example.com · other password', 'Changed'], ['-', 'Two-line note', 'Note', 'Already here']]);
  assert.equal(await page.$eval('#vmList .badge', b => b.className), 'badge is-warn');
  assert.equal(xml.save, 'Import');
  await page.click('#edSave');
  await lineSays('Check the items to import.');
  // Checked, it takes the place of the saved login: the same item, with the password of the file.
  await page.check('#vmItem-0');
  await toastAfter('Imported 1 password.', () => page.click('#edSave'));
  await closed();
  await toastSays('Delete the export file now: it is not encrypted.');
  let [now] = await login();
  assert.deepEqual([now.id, now.name, now.pass], [was.id, 'Example', 'fake-<Passw0rd>-6']);

  // A browser's CSV has no one-time codes: the saved login keeps its code and its name, and takes the password and note
  // of the file; the other login of the file is new.
  await openImport();
  await page.selectOption('#ed-from', 'chrome');
  await choose('chrome.csv');
  const csv = await preview();
  assert.equal(csv.sum, '3 logins. Skipped 1 sign-in without a password.');
  assert.deepEqual(csv.rows, [[' ', 'example.com', 'alice · example.com · other password and note', 'Changed'], ['x', 'shop.example.com', 'alice · shop.example.com', ''],
    ['x', 'Example App', 'alice', '']]);
  await page.check('#vmAll');
  await toastAfter('Imported 3 passwords.', () => page.click('#edSave'));
  await closed();
  await toastSays('Delete the export file now: it is not encrypted.');
  [now] = await login();
  assert.deepEqual([now.id, now.name, now.pass, now.note, now.totp], [was.id, 'Example', 'fake-Passw0rd-7', 'Shared with Bob.', was.totp]);

  // A Proton Pass zip (opened with JSZip): All items checks the ones that can be imported, not the one here already; the
  // changed one is put in its own place, and nothing is doubled.
  await openImport();
  await page.selectOption('#ed-from', 'proton');
  await choose('proton.zip');
  assert.deepEqual((await preview()).rows.map(r => [r[0], r[1], r[3]]), [[' ', 'Example', 'Changed'], ['-', 'Two-line note', 'Already here']]);
  await page.check('#vmAll');
  assert.deepEqual((await preview()).rows.map(r => r[0]), ['x', '-']);
  assert.equal(await saveSays(), 'Import 1 item');
  await toastAfter('Imported 1 password.', () => page.click('#edSave'));
  await closed();
  await toastSays('Delete the export file now: it is not encrypted.');
  assert.deepEqual((await items()).map(x => `${x.kind}: ${x.name}: ${x.pass || x.note}`),
    ['login: Example: fake-Passw0rd-14', 'note: Two-line note: Line one\nLine two', 'login: shop.example.com: fake,Passw0rd-8', 'login: Example App: fake-app-pass']);
  assert.equal((await login())[0].id, was.id);
  assert.equal(await page.textContent('#ss-vaultItems'), 'Saved passwords (4)');

  // Closed without importing, the dialog keeps nothing of the file. Cancel asks first, as any form does once something
  // in it was changed.
  await openImport();
  await choose('bitwarden.json');
  await page.click('#edCancel');
  assert.equal((await question())[0], 'Discard your changes?');
  await page.click('#cfYes');
  await closed();
  // It is emptied on its close event, which the browser sends a moment after the dialog closed.
  await page.waitForFunction(() => !document.getElementById('ed-file').value && !document.getElementById('vmPreview').textContent, null, { timeout: 5000 });
});

test('a key of an AI service in the file is used only when checked, after the check a typed key gets', async () => {
  const csv = (name, url, pass) => ({ name: 'keys.csv', buffer: Buffer.from(`name,url,username,password,note\n${name},${url},,${pass},\nForum,https://forum.example.org,bob,fake-forum-1,\n`) });
  await openImport();
  await page.selectOption('#ed-from', 'other');
  await choose(csv('OpenAI', 'https://platform.openai.com/api-keys', OPENAI_KEY));
  const p = await preview();
  assert.deepEqual(p.rows, [['x', 'OpenAI', 'No username · platform.openai.com', ''], ['x', 'Forum', 'bob · forum.example.org', '']]);
  // The key is offered, not checked, and shown only in part.
  assert.deepEqual(await page.$$eval('#vmList .vm-key', k => k.map(x => [x.querySelector('input').checked, x.textContent])), [[false, ' Use as OpenAI keysk-proj-…3Ab3']]);
  assert.ok(!(await page.evaluate(() => document.getElementById('vmPreview').innerText)).includes(OPENAI_KEY));
  // Another CSV says which column is what.
  assert.deepEqual(await page.$$eval('.vm-map select', s => s.map(x => [x.labels[0].textContent, x.selectedOptions[0].textContent])),
    [['Name', 'name'], ['Website', 'url'], ['Username', 'username'], ['Password', 'password'], ['Note', 'note'], ['One-time code', 'None']]);
  // Only the key: Use as OpenAI key checked, the items not.
  await page.check('.vm-key input[data-service="openai"]');
  await page.uncheck('#vmAll');
  assert.equal(await saveSays(), 'Import');
  await toastAfter('OpenAI added. Pick it with the model button below the message box.', () => page.click('#edSave'));
  await closed();
  await toastSays('Delete the export file now: it is not encrypted.');           // the reminder comes after what the check said
  // It went where a typed key goes: its field in Models & keys, checked with the service, then kept.
  await page.waitForFunction(() => /Key works and is saved/.test((document.getElementById('status-openai') || {}).textContent || ''), null, { timeout: 15000 });
  assert.equal(await page.textContent('#status-openai'), 'Key works and is saved. 2 models available.');
  assert.equal(await page.evaluate(() => document.querySelector('#setTabs .set-tab.is-on').id), 'tab-models');
  assert.equal(await ui.sl(() => window.__sl.S.keys.openai), OPENAI_KEY);
  assert.deepEqual((await items()).map(x => x.name), ['Example', 'Two-line note', 'shop.example.com', 'Example App'], 'no item was imported');

  // The same key again is the one Sleutel uses; another key of the service takes its place only after a question.
  await openVault();
  await openImport();
  await page.selectOption('#ed-from', 'other');
  await choose(csv('OpenAI', 'https://platform.openai.com/api-keys', OPENAI_KEY));
  assert.deepEqual(await page.$$eval('#vmList .vm-key', k => k.map(x => x.textContent)), ['Sleutel uses this OpenAI key already (sk-proj-…3Ab3).']);
  await choose(csv('OpenAI', 'https://platform.openai.com/api-keys', NEXT_KEY));
  await page.check('.vm-key input[data-service="openai"]');
  await page.uncheck('#vmAll');
  await page.click('#edSave');
  assert.deepEqual(await question(), ['Replace the OpenAI key?', 'Sleutel already keeps a key for OpenAI. The key from the file is checked, then takes its place.', 'Replace key']);
  await page.evaluate(() => { document.getElementById('toast').textContent = ''; });       // the reminder of this import, not the one before
  await page.click('#cfYes');
  await closed();
  await page.waitForFunction(k => window.__sl.S.keys.openai === k, NEXT_KEY, { timeout: 15000 });
  await page.waitForFunction(() => document.getElementById('status-openai').textContent === 'Key works and is saved. 2 models available.', null, { timeout: 15000 });
  await toastSays('Delete the export file now: it is not encrypted.');

  // A key the service refuses is not kept: Save anyway is offered, as for a typed key.
  await openVault();
  await openImport();
  await page.selectOption('#ed-from', 'other');
  await choose(csv('OpenRouter', 'https://openrouter.ai/keys', REFUSED_KEY));
  await page.check('.vm-key input[data-service="openrouter"]');
  await page.uncheck('#vmAll');
  await page.evaluate(() => { document.getElementById('toast').textContent = ''; });       // the reminder of this import, not the one before
  await page.click('#edSave');
  await closed();
  await page.waitForSelector('#anyway-openrouter', { timeout: 15000 });
  assert.equal(await ui.sl(() => window.__sl.S.keys.openrouter), undefined);
  assert.equal(await page.evaluate(() => document.getElementById('key-openrouter').value), REFUSED_KEY, 'the key stands in its field, as typed');
  await toastSays('Delete the export file now: it is not encrypted.');
});

test('export asks for the passphrase and a red confirm, and leaves keys and secrets out unless checked', async () => {
  // A sandbox secret besides the login, the note and the OpenAI key; and the other keys Sleutel uses, the key of the
  // local model and the token of a connector (made up, and used by nothing here: the local model has no address and
  // the connector is off).
  await ui.sl(async () => { const P = await import('/app/core/passwords.js'); if (!P.putItem({ kind: 'secret', name: 'EXAMPLE_TOKEN', pass: 'fake-token-1', env: '*' })) throw new Error('not kept'); });
  const had = await ui.sl(() => { const S = window.__sl.S, was = { localKey: S.localKey, connectors: S.connectors };
    S.localKey = 'fake-local-key-1'; S.connectors = [{ id: 'vm-c1', name: 'Example', url: 'https://mcp.example.com/', token: 'fake-connector-token-1', on: false }];
    return was; });
  // A door to Export… (as Security's 'Export first' opens it) brings the page and puts the focus on the button.
  await ui.sl(() => window.__sl.openSettingsAt('vaultExport'));
  await focusOn('#vaultExport');
  assert.equal(await page.getAttribute('#setTabs .set-tab.is-on', 'id'), 'tab-vault');
  await page.click('#vaultExport');
  await page.waitForSelector('#editor[open]');
  assert.deepEqual(await form(), { title: 'Export passwords', save: 'Export', size: 'm',
    fields: ['Format: select', 'Include the keys Sleutel uses: checkbox', 'Include sandbox secrets: checkbox', 'Passphrase: password'],
    lines: ['It holds 3 passwords and 1 note.', 'Type your passphrase to export.'] });
  assert.deepEqual(await page.$$eval('#ed-format option', o => o.map(x => x.textContent)), ['Bitwarden (.json)', 'Bitwarden (.csv)', 'Browser (.csv): Chrome, Edge, Firefox, Safari']);
  assert.deepEqual(await page.$$eval('#ed-keys, #ed-secrets', c => c.map(x => x.checked)), [false, false], 'both off');
  await page.check('#ed-keys'); await page.check('#ed-secrets');
  assert.equal(await page.textContent('#edf-what'), 'It holds 3 passwords, 1 note, 1 sandbox secret and 3 keys.');
  await page.uncheck('#ed-keys'); await page.uncheck('#ed-secrets');

  // The passphrase: none and a wrong one are each refused. It is checked as the unlock checks it (ui/lock.js keyFor).
  await page.click('#edSave');
  assert.equal(await page.textContent('#ed-pass-err'), 'Type your passphrase to export.');
  for (const wrong of ['wrong horse']) {
    await page.fill('#ed-pass', wrong);
    await page.click('#edSave');
    await page.waitForSelector('#ed-pass-err');
    assert.equal(await page.textContent('#ed-pass-err'), 'That passphrase does not unlock the vault.');
  }
  // The right one: a red question first, and No saves nothing.
  const downloads = [];
  page.on('download', d => downloads.push(d.suggestedFilename()));
  await page.fill('#ed-pass', PASS);
  await page.click('#edSave');
  assert.deepEqual(await question(), ['Save an unencrypted file?', 'Anyone who gets this file can read every password in it. Import it right away, then delete it.', 'Save file']);
  assert.ok(await page.$eval('#cfYes', b => b.classList.contains('btn-danger-solid')), 'Save file is red');
  await page.click('#cfNo');
  await lineSays('The file was not saved.');
  assert.deepEqual(downloads, []);

  // Save file: a Bitwarden .json of the passwords and the note, without the key and the secret.
  const day = await today();
  let name, text;
  await toastAfter('Passwords exported. Delete the file after importing it.', async () => { [name, text] = await exportWith(); });
  await closed();
  assert.equal(name, `sleutel-passwords-${day}.json`);
  const json = JSON.parse(text);
  assert.deepEqual(json.items.map(x => [x.type, x.name]), [[1, 'Example'], [2, 'Two-line note'], [1, 'shop.example.com'], [1, 'Example App']]);
  assert.equal(json.encrypted, false);
  assert.ok(!text.includes(NEXT_KEY) && !text.includes('EXAMPLE_TOKEN') && !text.includes('sleutel:'), 'no key and no secret');

  // Checked, the keys and the secret go along (a Bitwarden .csv), named as Passwords & keys names them, and the question
  // says keys as well.
  await page.click('#vaultExport');
  await page.waitForSelector('#editor[open]');
  await page.selectOption('#ed-format', 'bitwarden-csv');
  await page.check('#ed-keys'); await page.check('#ed-secrets');
  await page.fill('#ed-pass', PASS);
  await page.click('#edSave');
  assert.equal((await question())[1], 'Anyone who gets this file can read every password and key in it. Import it right away, then delete it.');
  const [file] = await Promise.all([page.waitForEvent('download'), page.click('#cfYes')]);
  const csv = fs.readFileSync(await file.path(), 'utf8');
  assert.equal(file.suggestedFilename(), `sleutel-passwords-${day}.csv`);
  const lines = csv.split('\r\n');
  assert.equal(lines[0], 'folder,favorite,type,name,notes,fields,reprompt,login_uri,login_username,login_password,login_totp');
  assert.deepEqual(lines.slice(1).map(l => l.split(',')[3]), ['Example', 'Two-line note', 'shop.example.com', 'Example App', 'EXAMPLE_TOKEN', 'OpenAI API key',
    'Local model key', 'Example connector token']);
  assert.ok(csv.includes(NEXT_KEY) && csv.includes('sleutel:key: openai') && csv.includes('fake-token-1'));
  assert.ok(csv.includes(',fake-local-key-1,') && csv.includes('sleutel:key: local') && csv.includes(',https://mcp.example.com/,,fake-connector-token-1,'));
  await closed();
  await ui.sl(was => { for (const [k, v] of Object.entries(was)) { if (v === undefined) delete window.__sl.S[k]; else window.__sl.S[k] = v; } }, had);

  // A browser's CSV holds the logins with a website only; the two checkboxes are not there for it.
  await page.click('#vaultExport');
  await page.waitForSelector('#editor[open]');
  await page.selectOption('#ed-format', 'browser-csv');
  const f = await form();
  assert.deepEqual([f.fields, f.lines[0]], [['Format: select', 'Passphrase: password'], 'It holds the 2 passwords with a website. Notes, sandbox secrets and keys are left out.']);
  [name, text] = await exportWith();
  assert.equal(name, `sleutel-passwords-${day}.csv`);
  const rows = text.split('\n');
  assert.deepEqual([rows[0], rows[1].split(',').slice(0, 4).join(',')], ['Title,URL,Username,Password,Notes,OTPAuth', 'Example,https://example.com/login,alice,fake-Passw0rd-14']);
  assert.ok(text.includes(',otpauth://totp/Example:alice?secret=JBSWY3DPEHPK3PXP&issuer=Example&algorithm=SHA1&digits=6&period=30\n'), 'the one-time code as an address');
  assert.ok(text.includes(',alice,"fake,Passw0rd-8",'));
  assert.ok(!text.includes('Line one') && !text.includes(NEXT_KEY) && !text.includes('EXAMPLE_TOKEN'), 'only the logins');
  await closed();
});

test('two entries of a file for one saved login: one is matched with it, the other is an item of its own', async () => {
  const url = 'https://example.com/login', [ex] = await login();
  await openVault();
  await openImport();
  await page.selectOption('#ed-from', 'chrome');
  // The second entry holds what Sleutel keeps: it is here already. The first, another password for the same login, is
  // that login twice in the file and is not checked.
  await choose(chromeCsv([['Example', url, 'alice', 'fake-older-0', ''], ['Example', url, 'alice', ex.pass, '']]));
  let p = await preview();
  assert.deepEqual([p.rows, p.save], [[[' ', 'Example', 'alice · example.com', 'Twice in the file'], ['-', 'Example', 'alice · example.com', 'Already here']], 'Import']);
  assert.deepEqual(p.notes, ['Items marked Twice in the file have another entry in it for the same item: check them to keep them as items of their own.']);
  await page.click('#edSave');
  await lineSays('Check the items to import.');
  // Two other passwords: the first entry is the Changed one, the second is there twice. Both checked, the first takes
  // the place of the saved password, the second is kept as a login of its own, and the message counts what was kept.
  await choose(chromeCsv([['Example', url, 'alice', 'fake-first-1', ''], ['Example', url, 'alice', 'fake-second-2', '']]));
  p = await preview();
  assert.deepEqual(p.rows, [[' ', 'Example', 'alice · example.com · other password', 'Changed'], [' ', 'Example', 'alice · example.com', 'Twice in the file']]);
  await page.check('#vmAll');
  assert.equal(await saveSays(), 'Import 2 items');
  await toastAfter('Imported 2 passwords.', () => page.click('#edSave'));
  await closed();
  await toastSays('Delete the export file now: it is not encrypted.');
  const both = (await login()).filter(x => x.url === url);
  assert.deepEqual(both.map(x => [x.id === ex.id, x.pass, x.totp]), [[true, 'fake-first-1', ex.totp], [false, 'fake-second-2', undefined]]);
  // Back as it was, for the tests after this one.
  await ui.sl(async ([id, pass, extra]) => {
    const P = await import('/app/core/passwords.js');
    P.putItem({ ...P.listItems().find(x => x.id === id), pass }); P.dropItem(extra);
  }, [ex.id, ex.pass, both[1].id]);
});

test('a saved item changed after the file was read keeps that change, and one deleted meanwhile comes back as the file has it', async () => {
  const url = 'https://example.com/login', [ex] = await login();
  await openImport();
  await page.selectOption('#ed-from', 'chrome');
  await choose(chromeCsv([['Example', url, 'alice', 'fake-from-file-3', '']]));
  assert.deepEqual((await preview()).rows, [[' ', 'Example', 'alice · example.com · other password', 'Changed']]);
  // Meanwhile the saved login gets another note and one-time code (on the Passwords page, or on another device): Import
  // writes the password of the file onto the login as it is now.
  await ui.sl(async id => {
    const P = await import('/app/core/passwords.js');
    P.putItem({ ...P.listItems().find(x => x.id === id), note: 'A newer note', totp: 'NEWERTOTPSECRET' });
  }, ex.id);
  await page.check('#vmItem-0');
  await toastAfter('Imported 1 password.', () => page.click('#edSave'));
  await closed();
  await toastSays('Delete the export file now: it is not encrypted.');
  let now = (await login()).filter(x => x.url === url);
  assert.deepEqual(now.map(x => [x.id, x.pass, x.note, x.totp]), [[ex.id, 'fake-from-file-3', 'A newer note', 'NEWERTOTPSECRET']]);

  // Given the password of the file meanwhile (another device imported the same file), the checked row has nothing left
  // to write: nothing is written, not even a time of change, and the message says so.
  await openImport();
  await page.selectOption('#ed-from', 'chrome');
  await choose(chromeCsv([['Example', url, 'alice', 'fake-from-file-4', '']]));
  assert.deepEqual((await preview()).rows, [[' ', 'Example', 'alice · example.com · other password', 'Changed']]);
  const saved = await ui.sl(async id => {
    const P = await import('/app/core/passwords.js');
    P.putItem({ ...P.listItems().find(x => x.id === id), pass: 'fake-from-file-4' });
    return P.listItems().find(x => x.id === id);
  }, ex.id);
  await page.check('#vmItem-0');
  await toastAfter('Nothing changed: the checked items are here already.', () => page.click('#edSave'));
  await closed();
  await toastSays('Delete the export file now: it is not encrypted.');
  assert.deepEqual(await ui.sl(async id => (await import('/app/core/passwords.js')).listItems().find(x => x.id === id), ex.id), saved);

  // Deleted meanwhile, the login is added as the file has it, without what the deleted one held besides.
  await openImport();
  await page.selectOption('#ed-from', 'chrome');
  await choose(chromeCsv([['Example', url, 'alice', ex.pass, '']]));
  assert.deepEqual((await preview()).rows, [[' ', 'Example', 'alice · example.com · other password', 'Changed']]);
  await ui.sl(async id => { (await import('/app/core/passwords.js')).dropItem(id); }, ex.id);
  await page.check('#vmItem-0');
  await toastAfter('Imported 1 password.', () => page.click('#edSave'));
  await closed();
  await toastSays('Delete the export file now: it is not encrypted.');
  now = (await login()).filter(x => x.url === url);
  assert.equal(now.length, 1);
  assert.notEqual(now[0].id, ex.id);
  assert.deepEqual([now[0].name, now[0].user, now[0].pass, now[0].note, now[0].totp], ['Example', 'alice', ex.pass, undefined, undefined]);
  // Back as it was, for the tests after this one.
  await ui.sl(async ([id, was]) => {
    const P = await import('/app/core/passwords.js');
    P.putItem({ ...P.listItems().find(x => x.id === id), note: was.note, totp: was.totp });
  }, [now[0].id, ex]);
});

test('a CSV that is no export of passwords is not checked until a column is picked', async () => {
  await openImport();
  await page.selectOption('#ed-from', 'other');
  await choose({ name: 'statement.csv', buffer: Buffer.from('date,amount,description\n2026-01-01,12.50,coffee\n2026-01-02,30.00,books\n') });
  const p = await preview();
  assert.equal(p.sum, '2 notes.');
  assert.deepEqual(p.notes, ['No column of this file is a password, a username or a website. Pick the columns, or choose the export file of your password manager.']);
  assert.deepEqual([p.rows, p.save], [[[' ', 'Untitled note', 'Note', ''], [' ', 'Untitled note', 'Note', '']], 'Import']);
  // The remark stands above the columns.
  assert.ok(await page.$eval('#vmBody .vm-notes', n => !!(n.compareDocumentPosition(document.querySelector('#vmBody .vm-map')) & Node.DOCUMENT_POSITION_FOLLOWING)));
  await page.click('#edSave');
  await lineSays('Check the items to import.');
  // A column picked as the name: the rows are checked, and the remark goes.
  await page.selectOption('#vmMap-name', '2');
  await page.waitForFunction(() => document.getElementById('edSave').textContent === 'Import 2 items');
  const q = await preview();
  assert.deepEqual([q.notes, q.rows], [[], [['x', 'coffee', 'Note', ''], ['x', 'books', 'Note', '']]]);
  await page.click('#edCancel');
  assert.equal((await question())[0], 'Discard your changes?');
  await page.click('#cfYes');
  await closed();
});

test('what a file cannot give as it is, is said: Windows text, and a sandbox secret that a sandbox cannot take', async () => {
  await openImport();
  // A browser's CSV saved as Windows text (é is one byte there): read all the same, with a remark.
  await page.selectOption('#ed-from', 'chrome');
  await choose({ name: 'windows.csv', buffer: Buffer.from('name,url,username,password,note\nCafé,https://cafe.example.com/,alice,fake-café-1,\n', 'latin1') });
  let p = await preview();
  assert.deepEqual([p.notes, p.rows], [['The file is not UTF-8, so it was read as Windows text. Check the names and passwords for odd characters.'],
    [['x', 'Café', 'alice · cafe.example.com', '']]]);
  // Sleutel's own export with a sandbox secret whose name a sandbox cannot take: it is read as a login.
  await page.selectOption('#ed-from', 'bitwarden');
  const mark = [{ name: 'sleutel:kind', value: 'secret', type: 0 }, { name: 'sleutel:env', value: '*', type: 0 }];
  await choose({ name: 'odd.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify({ encrypted: false, items: [
    { type: 1, name: 'my token', fields: mark, login: { password: 'fake-token-2' } }] })) });
  p = await preview();
  assert.deepEqual([p.notes, p.rows], [['1 sandbox secret has a name or a value that a sandbox cannot take: it is read as a login.'], [['x', 'my token', 'No username', '']]]);
  await page.click('#edCancel');
  await page.click('#cfYes');
  await closed();
});

test('an export read back is here already, also items without a name, and the browser line says what is cut and split', async () => {
  // A note without a name, and a login without a name or website: the export names them Untitled note and Untitled.
  await ui.sl(async () => {
    const P = await import('/app/core/passwords.js');
    if (!P.putItems([{ kind: 'note', note: 'A note without a name' }, { kind: 'login', user: 'bob', pass: 'fake-bob-1' }])) throw new Error('not kept');
  });
  await openVault();
  await page.click('#vaultExport');
  await page.waitForSelector('#editor[open]');
  await page.check('#ed-secrets');
  const [name, text] = await exportWith();
  await closed();
  assert.deepEqual(JSON.parse(text).items.map(x => x.name).filter(n => /^Untitled/.test(n)), ['Untitled note', 'Untitled']);
  // Read back, every item is here already: none can be checked, and Import says so.
  await openImport();
  await choose({ name, buffer: Buffer.from(text), mimeType: 'application/json' });
  const p = await preview();
  assert.equal(p.rows.length, (await items()).length);
  assert.deepEqual(p.rows.filter(r => r[0] !== '-' || r[3] !== 'Already here'), []);
  assert.deepEqual(await page.$eval('#vmAll', b => [b.disabled, b.checked]), [true, false]);
  await page.click('#edSave');
  await lineSays('Every item in this file is here already.');
  await page.click('#edCancel');
  await page.click('#cfYes');
  await closed();

  // A browser's file: the note of a password that is longer than a browser keeps is cut, and the line says so.
  await ui.sl(async () => {
    const P = await import('/app/core/passwords.js');
    if (!P.putItem({ kind: 'login', name: 'Long note', url: 'https://notes.example.com/', user: 'alice', pass: 'fake-long-1', note: 'Note '.repeat(250) })) throw new Error('not kept');
  });
  const web = (await login()).filter(x => x.pass && /^https?:\/\//.test(x.url || '')).length;
  await openVault();
  await page.click('#vaultExport');
  await page.waitForSelector('#editor[open]');
  await page.selectOption('#ed-format', 'browser-csv');
  const cut = `It holds the ${web} passwords with a website. Notes, sandbox secrets and keys are left out. The note of 1 password is cut to 1000 bytes, the most a browser takes.`;
  assert.equal(await page.textContent('#edf-what'), cut);
  await page.click('#edCancel');
  await page.click('#cfYes');
  await closed();
  // More than a browser takes in one file (about 1 MB): it is saved as two, and the line and the message say so.
  await ui.sl(async () => {
    const P = await import('/app/core/passwords.js');
    const big = i => ({ kind: 'login', name: 'Site ' + i, url: `https://site${i}.example.com/${'a'.repeat(1900)}`, user: 'u'.repeat(1000), pass: 'fake-' + 'p'.repeat(995),
      note: 'n'.repeat(1000) });
    if (!P.putItems(Array.from({ length: 250 }, (_, i) => big(i)))) throw new Error('not kept');
  });
  await openVault();
  await page.click('#vaultExport');
  await page.waitForSelector('#editor[open]');
  await page.selectOption('#ed-format', 'browser-csv');
  assert.equal(await page.textContent('#edf-what'), cut.replace(`the ${web} passwords`, `the ${web + 250} passwords`)
    + ' It is saved as 2 files: a browser takes at most 3000 passwords, or about 1 MB, per file.');
  await page.fill('#ed-pass', PASS);
  await page.click('#edSave');
  await question();
  const files = [];
  const two = new Promise(ok => { const on = d => { files.push(d); if (files.length === 2) { page.off('download', on); ok(); } }; page.on('download', on); });
  await toastAfter('Passwords exported as 2 files. Delete them after importing them.', async () => { await page.click('#cfYes'); await two; });
  await closed();
  const day = await today();
  assert.deepEqual(files.map(f => f.suggestedFilename()), [`sleutel-passwords-${day}-1.csv`, `sleutel-passwords-${day}-2.csv`]);
  const texts = await Promise.all(files.map(async f => fs.readFileSync(await f.path(), 'utf8')));
  assert.ok(texts.every(t => Buffer.byteLength(t) <= 1024000 && t.startsWith('Title,URL,Username,Password,Notes,OTPAuth\n')));
  // The rows of both files (a line break inside quotes is part of a note), without the two header lines.
  const records = t => { let n = 0, quoted = false; for (const c of t) { if (c === '"') quoted = !quoted; else if (c === '\n' && !quoted) n++; } return n; };
  assert.equal(texts.reduce((n, t) => n + records(t) - 1, 0), web + 250);
});

// A finger on a phone: the line that picks all items and the line that uses a key are as high as the other touch
// targets (40px), as the lines of the items are. The page of these tests becomes a phone with a touch screen for it (a
// new device would have to be unlocked before it is in sync), and a computer again after it.
test('on a touch screen All items and Use as … key are 40px high', async () => {
  const touch = await page.context().newCDPSession(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await touch.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 1 });
  try {
    assert.equal(await page.evaluate(() => matchMedia('(pointer:coarse)').matches), true);
    await openVault(); await openImport();
    await choose(chromeCsv([['Garden', 'https://garden.example.com', 'alice', 'fake-garden-1', ''], ['OpenAI', 'https://platform.openai.com', 'alice', 'sk-proj-' + 'Ef5'.repeat(16), '']]));
    // each line by its words (without the shortened key) and its height
    const high = sel => page.$$eval(sel, l => l.filter(n => n.getClientRects().length).map(n => [n.textContent.trim().replace(/sk-.*$/, ''), Math.round(n.getBoundingClientRect().height)]));
    assert.deepEqual(await high('#vmPreview .vm-all, #vmList label.vm-key'), [['All items', 40], ['Use as OpenAI key', 40]]);
    await page.click('#edCancel'); await page.click('#cfYes'); await closed();
  } finally {
    await touch.send('Emulation.setTouchEmulationEnabled', { enabled: false }); await touch.detach();
    await page.setViewportSize({ width: 1280, height: 900 });
  }
});

// The reminder to delete the export file comes 3.4 s after what an import says. Of two imports one right after the
// other, the reminder of the first gives way to that of the second: it does not come over what the second one says a
// moment after it came (that is how a reminder of an earlier test once took the words of an import away before the
// test could read them), and the file is named once, after the last import.
test('the reminder of an import a moment before does not come over what the next import says', async () => {
  const REMIND = 'Delete the export file now: it is not encrypted.';
  await openVault();
  await page.evaluate(() => {
    const t = document.getElementById('toast'), said = window.__said = [];
    window.__saidSeen = new MutationObserver(() => said.push([performance.now(), t.textContent]));
    window.__saidSeen.observe(t, { childList: true, characterData: true, subtree: true });
  });
  const made = [];
  try {
    for (const [name, pass] of [['First quick', 'fake-quick-5'], ['Second quick', 'fake-quick-6']]) {
      await openImport();
      await page.selectOption('#ed-from', 'chrome');
      await choose(chromeCsv([[name, `https://${name.split(' ')[0].toLowerCase()}.example.org/login`, 'bob', pass, '']]));
      assert.deepEqual((await preview()).rows.map(r => r[0]), ['x'], 'a new login is checked');
      await page.click('#edSave'); await closed();
      made.push(...(await login()).filter(x => x.name === name).map(x => x.id));
    }
    // The second import said its count at t; its own reminder comes 3.4 s after that, and no other one after t.
    const t = await page.evaluate(() => window.__said.filter(([, w]) => w === 'Imported 1 password.').pop()[0]);
    await page.waitForFunction(([at, r]) => window.__said.some(([when, w]) => w === r && when >= at + 3400), [t, REMIND], { timeout: 15000 });
    const after = await page.evaluate(([at, r]) => window.__said.filter(([when, w]) => when > at && w === r).map(([when]) => Math.round(when - at)), [t, REMIND]);
    assert.equal(after.length, 1, `one reminder after the count of the second import, its own (ms after the count: ${after.join(', ')})`);
  } finally {
    await page.evaluate(() => window.__saidSeen.disconnect());
    await ui.sl(async ids => { const P = await import('/app/core/passwords.js'); for (const id of ids) P.dropItem(id); }, made);
  }
});

// The browser logs the 401 with which the pretend OpenRouter refused the key; nothing else.
test('the page logged no errors', () => {
  assert.deepEqual(ui.errors.filter(e => !/^Failed to load resource: the server responded with a status of 401 /.test(e)), []);
});
