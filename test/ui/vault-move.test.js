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
// Does act and waits for the toast that says text. The toast is emptied first: the same words may still stand there.
async function toastAfter(text, act) {
  await page.evaluate(() => { document.getElementById('toast').textContent = ''; });
  await act();
  await page.waitForFunction(t => document.getElementById('toast').textContent === t, text);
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
// What the preview shows: the summary, the refusal, the remarks, each item as [checked, name, line under it, badge],
// and what the Import button says.
const preview = () => page.evaluate(() => ({ sum: document.getElementById('vmSum').textContent, err: document.getElementById('vmErr').textContent,
  notes: [...document.querySelectorAll('#vmBody .vm-notes li')].map(x => x.textContent),
  rows: [...document.querySelectorAll('#vmList .vm-item')].map(li => [li.querySelector('.vm-line input').checked ? 'x' : ' ', li.querySelector('.vm-name').textContent,
    li.querySelector('.vm-info').textContent, (li.querySelector('.vm-line .badge') || { textContent: '' }).textContent]),
  save: document.getElementById('edSave').textContent }));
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
    ['Keys Sleutel uses', 'Saved passwords', 'Safety', 'Move to and from other password managers'], 'On this page');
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
  await page.click('#vaultImport');
  await page.waitForSelector('#editor[open]');
  assert.deepEqual(await form(), { title: 'Import passwords', save: 'Encrypt with a passphrase', size: 'l', fields: [],
    lines: ['Sleutel keeps passwords only encrypted, with a passphrase that only you know. Turn encryption on first; then choose the file to import.'] });
  // Its button is the one of the Encryption row: the passphrase form takes its place, and once encryption is on the
  // import goes on.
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
  // The same file again: the login is here already (not checked), the note is new.
  await choose('bitwarden.json');
  assert.deepEqual((await preview()).rows, [[' ', 'Example', 'alice · example.com', 'Already here'], ['x', 'Two-line note', 'Note', '']]);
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
  assert.deepEqual(xml.rows, [[' ', 'Example', 'alice · example.com · other password', 'Changed'], [' ', 'Two-line note', 'Note', 'Already here']]);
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

  // A Proton Pass zip (opened with JSZip): All items checks the ones here as well; they are put in their own place, and
  // nothing is doubled.
  await openImport();
  await page.selectOption('#ed-from', 'proton');
  await choose('proton.zip');
  assert.deepEqual((await preview()).rows.map(r => [r[1], r[3]]), [['Example', 'Changed'], ['Two-line note', 'Already here']]);
  await page.check('#vmAll');
  assert.equal(await saveSays(), 'Import 2 items');
  await toastAfter('Imported 2 passwords and notes.', () => page.click('#edSave'));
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
  await page.click('#edSave');
  await closed();
  await page.waitForSelector('#anyway-openrouter', { timeout: 15000 });
  assert.equal(await ui.sl(() => window.__sl.S.keys.openrouter), undefined);
  assert.equal(await page.evaluate(() => document.getElementById('key-openrouter').value), REFUSED_KEY, 'the key stands in its field, as typed');
  await toastSays('Delete the export file now: it is not encrypted.');
});

test('export asks for the passphrase and a red confirm, and leaves keys and secrets out unless checked', async () => {
  // A sandbox secret besides the login, the note and the OpenAI key.
  await ui.sl(async () => { const P = await import('/app/core/passwords.js'); if (!P.putItem({ kind: 'secret', name: 'EXAMPLE_TOKEN', pass: 'fake-token-1', env: '*' })) throw new Error('not kept'); });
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
  assert.equal(await page.textContent('#edf-what'), 'It holds 3 passwords, 1 note, 1 sandbox secret and 1 key.');
  await page.uncheck('#ed-keys'); await page.uncheck('#ed-secrets');

  // The passphrase, as typed: none, a wrong one, and the right one with a space after it, are each refused.
  await page.click('#edSave');
  assert.equal(await page.textContent('#ed-pass-err'), 'Type your passphrase to export.');
  for (const wrong of ['wrong horse', PASS + ' ']) {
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

  // Checked, the key and the secret go along (a Bitwarden .csv), and the question says keys as well.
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
  assert.deepEqual(lines.slice(1).map(l => l.split(',')[3]), ['Example', 'Two-line note', 'shop.example.com', 'Example App', 'EXAMPLE_TOKEN', 'OpenAI API key']);
  assert.ok(csv.includes(NEXT_KEY) && csv.includes('sleutel:key: openai') && csv.includes('fake-token-1'));
  await closed();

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

// The browser logs the 401 with which the pretend OpenRouter refused the key; nothing else.
test('the page logged no errors', () => {
  assert.deepEqual(ui.errors.filter(e => !/^Failed to load resource: the server responded with a status of 401 /.test(e)), []);
});
