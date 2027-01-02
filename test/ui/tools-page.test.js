'use strict';
// Settings › Tools and Settings › Prompts & commands, and what they share with the + menu, the / list and the keys. The
// switches of Web, Skills and Connectors are the settings of the lines in the + menu; skills, connectors and prompts are
// made, changed and deleted or removed there, and Delete and Remove go at once, with Undo in the toast (test/ui/undo.test.js
// has the rest of the Undo); a prompt is used and a command runs from its row; the keyboard shortcuts are listed, Ctrl+, among them, which opens Settings. Menus and editors that stay open across
// a sync pull act on the settings as they are after it. The / list: where it opens, what the arrows choose, and the keys
// that do not pick a line. The pictures of a reply: a preview loads nothing from elsewhere and keeps its height once
// drawn, and a picture of the image service is made once.
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { stack, open, done } = require('./lib');
const probe = require('./sync-probe');

let app, ui, page;
before(async () => {
  app = await stack(); ui = await open(app, { viewport: { width: 1280, height: 860 } }); page = ui.page;
  await page.route(/^http:\/\/localhost:\d+\//, r => r.abort('connectionrefused'));     // nothing on this computer is asked
});
after(async () => { if (ui) await ui.close(); if (app) await app.stop(); await done(); });
// A test that failed halfway leaves nothing open for the next one.
beforeEach(async () => {
  await page.evaluate(async () => {
    (await import('/app/ui/menu.js')).closeMenu();
    if (document.getElementById('confirm').open) document.getElementById('cfNo').click();
    for (const id of ['editor', 'panel', 'settings']) { const d = document.getElementById(id); if (d.open) d.close(); }
  });
});

/* ================= what the tests share ================= */

const S = (fn, arg) => ui.sl(fn, arg);
const sleep = ms => new Promise(r => setTimeout(r, ms));
// Waits until see() gives something true, and gives that; says what it waited for when it never comes.
async function until(see, what, ms = 15000) {
  for (const end = Date.now() + ms; ;) { const v = await see(); if (v) return v; if (Date.now() > end) throw new Error(`waited ${ms / 1000} s for ${what}`); await sleep(100); }
}
const closeAll = async () => { for (let i = 0; i < 4 && await page.evaluate(() => !!document.querySelector('.menu, dialog[open]')); i++) await page.keyboard.press('Escape'); };
// A line of the open menu, by the start of its text.
const lineOf = label => page.locator('.menu button', { hasText: new RegExp('^' + label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')) }).first();
// The lines of the open menu that are switches, as 'label true' or 'label false'.
const switchLines = () => page.evaluate(() => [...document.querySelectorAll('.menu [role="menuitemcheckbox"]')]
  .map(b => `${b.querySelector('span').firstChild.textContent} ${b.getAttribute('aria-checked')}`));
// Each line of the open menu as its label and what it opens: 'New skill dialog', 'Edit a skill menu', 'Alpha'.
const kinds = () => page.evaluate(() => [...document.querySelectorAll('.menu [role^="menuitem"]')]
  .map(b => `${b.querySelector('span').firstChild.textContent} ${b.getAttribute('aria-haspopup') || ''}`.trim()));
// The pills above the message box, as 'text — title'.
const pills = () => page.evaluate(() => [...document.querySelectorAll('#modes .pill')].map(p => `${p.querySelector('.pill-text').textContent} — ${p.title}`));
// Does act and waits for the toast that says text. The toast is emptied first: the same words may still stand there. The
// toast of a delete holds Undo and Close message as well: its words are those of .toast-text.
async function toastAfter(text, act) {
  await page.evaluate(() => { document.getElementById('toast').textContent = ''; });
  await act();
  await page.waitForFunction(t => { const b = document.getElementById('toast'), w = b.querySelector('.toast-text'); return (w || b).textContent === t; }, text, { timeout: 10000 });
}
// The toast of a delete: its words and its buttons. Undo and Close message (which makes the delete) are clicked.
const undoToast = () => page.evaluate(() => { const b = document.getElementById('toast'); return [b.querySelector('.toast-text').textContent, ...[...b.querySelectorAll('button')].map(x => x.getAttribute('aria-label') || x.textContent)]; });
const undo = () => page.click('#toast .toast-undo');
const closeToast = () => page.click('#toast .toast-x');
// The question the page asks before it goes ahead: [title, text, the button that goes ahead, whether that one is red].
async function question() {
  await page.waitForSelector('#confirm[open]');
  return page.evaluate(() => { const y = document.getElementById('cfYes');
    return [document.getElementById('cfTitle').textContent, document.getElementById('cfText').textContent, y.textContent, y.classList.contains('btn-danger-solid')]; });
}
const editorOpen = () => page.evaluate(() => document.getElementById('editor').open);
const editorClosed = () => page.waitForFunction(() => !document.getElementById('editor').open);
// Closes the editor without saving; one with a change asks first: Discard.
async function discard() {
  if (!await editorOpen()) return;
  await page.click('#edCancel');
  if (await page.waitForSelector('#confirm[open]', { timeout: 2000 }).then(() => true, () => false)) await page.click('#cfYes');
  await editorClosed();
}
// The editor as it opened: its title, its buttons and its fields as 'Label: kind'.
const form = () => page.evaluate(() => ({ title: document.getElementById('edTitle').textContent, save: document.getElementById('edSave').textContent,
  delete: document.getElementById('edDelete').hidden ? null : document.getElementById('edDelete').textContent,
  fields: [...document.querySelectorAll('#edBody .field')].map(f => { const i = f.querySelector('input, textarea, select'); return `${f.querySelector('label').textContent}: ${i.tagName === 'INPUT' ? i.type : i.tagName.toLowerCase()}`; }) }));
// What has the focus: its name for a screen reader where it has one of its own, else its id.
const focused = () => page.evaluate(() => { const a = document.activeElement; return a ? a.getAttribute('aria-label') || a.id || a.textContent : null; });
// The focus comes to rest on name: a list is drawn anew once more when an editor over Settings closes.
async function focusIs(name, why) {
  await page.waitForFunction(n => { const a = document.activeElement; return !!a && (a.getAttribute('aria-label') || a.id) === n; }, name, { timeout: 5000 }).catch(() => {});
  await sleep(150);
  assert.equal(await focused(), name, why);
}
// A page of Settings, with its boxes filled.
async function settingsPage(id, ready) {
  await S(t => window.__sl.openSettingsTab(t), id);
  await page.waitForSelector('#settings[open]'); if (ready) await page.waitForSelector(ready);
}
const closeSettings = async () => { if (await page.evaluate(() => document.getElementById('settings').open)) { await page.click('#setClose'); await page.waitForFunction(() => !document.getElementById('settings').open); } };
// The heading of the section a box is in, with its count: 'Skills (3)'.
const heading = box => page.textContent('#ss-' + box);
// The rows of a list in Settings as [name, line under it, the names of its buttons and switches]. The rows are found and
// read in one go, in one task of the page. page.$$eval finds them in one call and reads them in a second: a list drawn
// anew in between (the page draws it once more in a task of its own when an editor over Settings closes) left it the rows
// that were just taken out of the page, without a box, and it gave none of them.
const rows = box => page.evaluate(b => [...document.querySelectorAll(`#${b} .pn-row`)].filter(r => r.getClientRects().length).map(r => [r.querySelector('.pn-main b').textContent,
  (r.querySelector('.pn-main > span') || { textContent: '' }).textContent,
  [...r.querySelectorAll('.pn-acts button, .pn-acts input')].map(x => (x.getAttribute('role') === 'switch' ? `switch ${x.checked ? 'on' : 'off'} ` : '') + (x.getAttribute('aria-label') || x.textContent))]), box);
// The rows of settingRow in a box as [name, line under it], read in one go as well.
const setRows = box => page.evaluate(b => [...document.querySelectorAll(`#${b} .set-row`)].map(r => [r.querySelector('.set-row-name').textContent, (r.querySelector('.set-row-desc') || { textContent: '' }).textContent]), box);
// Options for <name>, then a line of it.
async function fromMenu(name, line) {
  await page.getByRole('button', { name: `Options for ${name}`, exact: true }).click();
  await page.getByRole('menuitem', { name: line, exact: true }).click();
}
// The lines of Options for <name> as their label, red ones with a '!', and what each opens: '!Delete dialog'.
const optionsOf = async name => {
  await page.getByRole('button', { name: `Options for ${name}`, exact: true }).click(); await page.waitForSelector('.menu');
  const lines = await page.$$eval('.menu [role^=menuitem]', bs => bs.map(b =>
    `${b.classList.contains('is-danger') ? '!' : ''}${b.querySelector('span').firstChild.textContent} ${b.getAttribute('aria-haspopup') || ''}`.trim()));
  await page.keyboard.press('Escape'); return lines;
};
// The skills, connectors and prompts of the settings: keep() takes them, and put() brings them back.
const keep = () => S(() => { const s = window.__sl.S; return JSON.stringify({ skills: s.skills, connectors: s.connectors, prompts: s.prompts }); });
const put = had => S(had => { const sl = window.__sl, h = JSON.parse(had); sl.S.skills = h.skills; sl.S.connectors = h.connectors; sl.S.prompts = h.prompts;
  sl.saveSettings(); sl.renderModes(); }, had);
// Two skills and a connector, all off.
const twoSkills = () => S(() => {
  const sl = window.__sl;
  sl.S.skills = [{ id: 'alpha', name: 'Alpha', on: false, instructions: 'Say A.' }, { id: 'beta', name: 'Beta', on: false, instructions: 'Say B.' }];
  sl.S.connectors = [{ id: 'tickets', name: 'tickets', url: 'https://tickets.example.com/mcp', on: false }];
  sl.saveSettings(); sl.renderModes();
});
// The page pulls the settings from the server every 30 s, and a pull that brings settings another device changed puts
// new objects in place of the ones the page held (core/sync.js). This does the same at once: another device changes a
// harmless field of the first item of the list (skills, connectors or prompts), as the server of Release 1 brings no
// echo of what this page sent itself, and the page pulls; it says whether that item is a new object now (sync-probe.js).
const pullBack = list => probe.anew(app, ui, { list });

/* ================= Settings › Tools ================= */

// Web search, Research and Read links are the settings of the switches of the + menu: a change on either side shows on
// the other, Research turns Web search on, Web search off stops Research, and Undo puts both back as they were.
test('Tools: a switch here and the line in the + menu are the same setting', async () => {
  const had = await S(() => { const s = window.__sl.S; return [s.webSearch, s.research, s.readLinks]; });
  const switches = () => page.evaluate(() => ['toolWeb', 'toolResearch', 'toolLinks'].map(id => document.getElementById(id).checked));
  const settings = () => S(() => { const s = window.__sl.S; return [!!s.webSearch, !!s.research, s.readLinks !== false]; });
  const plusLines = async () => { await closeAll(); await page.click('#attach'); await page.waitForSelector('.menu'); const l = await switchLines(); await closeAll(); return l; };
  try {
    await S(() => { const s = window.__sl.S; s.webSearch = false; s.research = false; s.readLinks = true; window.__sl.saveSettings(); window.__sl.renderModes(); });
    await settingsPage('tools', '#toolWeb');
    assert.deepEqual(await setRows('setWeb'), [['Web search', 'Sleutel searches the web when a question needs it. Works with Anthropic and OpenAI models.'],
      ['Research', 'Many searches, then a report with sources. Turns Web search on too.'], ['Read links', 'Pages you paste a link to are read for the model.']]);
    assert.deepEqual(await switches(), [false, false, true]);
    await page.click('#toolResearch');
    assert.deepEqual(await switches(), [true, true, true], 'Research turns Web search on too');
    assert.deepEqual(await settings(), [false, true, true]);
    assert.equal(await page.textContent('#setFootNote'), 'Saved: Research');
    await closeSettings();
    assert.deepEqual(await plusLines(), ['Web search true', 'Research true', 'Read links true']);

    await page.click('#attach'); await lineOf('Read links').click(); await closeAll();
    await settingsPage('tools', '#toolWeb');
    assert.deepEqual(await switches(), [true, true, false]);
    await page.click('#toolWeb');
    assert.deepEqual(await switches(), [false, false, false], 'Web search off stops Research');
    assert.deepEqual(await settings(), [false, false, false]);
    await page.click('#setUndo');
    assert.deepEqual(await settings(), [false, true, false], 'Undo brings Research back');
    assert.deepEqual(await switches(), [true, true, false]);
    await closeSettings();
    assert.deepEqual(await plusLines(), ['Web search true', 'Research true', 'Read links false']);
    assert.deepEqual((await pills()).filter(p => /^(Research|Web search) /.test(p)), ['Research — ']);
  } finally {
    await closeAll(); await closeSettings();
    await S(h => { const s = window.__sl.S; [s.webSearch, s.research, s.readLinks] = h; window.__sl.saveSettings(); window.__sl.renderModes(); }, had);
  }
});

// The image model of + › Create › Image or photo: without an OpenAI key the row is the way to add one; with one, the
// models of that account, or what kept them from being listed.
test('Tools › Pictures: the image model, or the way to the OpenAI key', async () => {
  const had = await S(() => { const s = window.__sl.S; return JSON.stringify({ key: s.keys.openai || null, model: s.imageModel || null, models: s.imageModels || null }); });
  const back = h => S(h => { const s = window.__sl.S, x = JSON.parse(h); if (x.key) s.keys.openai = x.key; else delete s.keys.openai;
    if (x.model) s.imageModel = x.model; else delete s.imageModel; if (x.models) s.imageModels = x.models; else delete s.imageModels; window.__sl.saveSettings(); }, h);
  const DESC = 'Draws the pictures of + › Create › Image or photo. Needs an OpenAI key.';
  try {
    await back(JSON.stringify({ key: null, model: null, models: null }));
    await settingsPage('tools', '#picKey');
    assert.deepEqual(await setRows('setPictures'), [['Image model', DESC]]);
    assert.equal(await page.textContent('#picKey'), 'Add OpenAI key');
    await page.click('#picKey');
    await page.waitForFunction(() => document.activeElement && document.activeElement.id === 'key-openai', null, { timeout: 10000 });
    await closeSettings();

    // A key whose account lists no image model: the row says so under the select.
    await S(() => { const s = window.__sl.S; s.keys.openai = 'sk-test-openai'; window.__sl.saveSettings(); });
    await settingsPage('tools', '#picModel');
    await page.waitForFunction(() => document.getElementById('picStatus').textContent !== '', null, { timeout: 10000 });
    assert.equal(await page.textContent('#picStatus'), 'Your OpenAI account has no image model available.');
    await closeSettings();

    await S(() => { const s = window.__sl.S; s.imageModels = ['gpt-image-1', 'dall-e-3']; s.imageModel = 'gpt-image-1'; window.__sl.saveSettings(); });
    await settingsPage('tools', '#picModel');
    assert.deepEqual(await page.$$eval('#picModel option', os => os.map(o => o.textContent)), ['gpt-image-1', 'dall-e-3']);
    await page.selectOption('#picModel', 'dall-e-3');
    assert.equal(await S(() => window.__sl.S.imageModel), 'dall-e-3');
    assert.equal(await page.textContent('#setFootNote'), 'Saved: Image model');
    await closeSettings();
    // The same setting as + › Create › Image model.
    await page.click('#attach'); await lineOf('Create').click(); await lineOf('Image model').click();
    await page.waitForSelector('.menu [role="menuitemradio"]');
    assert.deepEqual(await page.$$eval('.menu [role="menuitemradio"]', bs => bs.map(b => `${b.querySelector('span').firstChild.textContent} ${b.getAttribute('aria-checked')}`)),
      ['gpt-image-1 false', 'dall-e-3 true']);
  } finally { await closeAll(); await closeSettings(); await back(had); }
});

// Skills: the list with a switch for each, the same as + › Skills; New skill, and Edit and Delete in the ⋯ of a row,
// where Delete asks first, as it does in the editor.
test('Skills: add, switch, edit and delete (it asks)', async () => {
  const had = await keep();
  try {
    await S(() => { const sl = window.__sl; sl.S.skills = sl.S.skills.filter(k => ['plain', 'review', 'coach'].includes(k.id)); sl.S.skills.forEach(k => { k.on = false; }); sl.saveSettings(); sl.renderModes(); });
    await settingsPage('tools', '#setSkills .pn-row');
    assert.equal(await heading('setSkills'), 'Skills (3)');
    const three = await rows('setSkills');
    assert.deepEqual(three.map(r => [r[0], r[2]]), [['Plain language', ['switch off Plain language', 'Options for Plain language']],
      ['Code reviewer', ['switch off Code reviewer', 'Options for Code reviewer']], ['Study coach', ['switch off Study coach', 'Options for Study coach']]]);
    assert.ok(three.every(r => r[1].length <= 90 && r[1].endsWith('…')), 'the first line of what it does, cut short');
    assert.equal(three[0][1].slice(0, 40), 'Explain things in plain language. Use sh');
    assert.deepEqual(await optionsOf('Study coach'), ['Edit dialog', '!Delete dialog']);

    // New skill: it is on once made.
    await page.click('#skillNew'); await page.waitForSelector('#editor[open]');
    assert.deepEqual(await form(), { title: 'New skill', save: 'Create skill', delete: null, fields: ['Skill name: text', 'What the model should do when this skill is on: textarea'] });
    await page.fill('#ed-name', 'Meeting notes'); await page.fill('#ed-instructions', 'Write short minutes.\nAction items last.');
    await toastAfter('Skill saved', () => page.click('#edSave'));
    await page.waitForFunction(() => document.getElementById('ss-setSkills').textContent === 'Skills (4)');
    assert.deepEqual((await rows('setSkills'))[3], ['Meeting notes', 'Write short minutes.', ['switch on Meeting notes', 'Options for Meeting notes']]);
    const id = await S(() => window.__sl.S.skills.find(k => k.name === 'Meeting notes').id);

    // A switch here is the line of + › Skills, and the line there is the switch here.
    await page.click('#skillOn-plain');
    assert.equal(await page.textContent('#setFootNote'), 'Saved: Skill “Plain language”');
    assert.deepEqual(await S(() => window.__sl.S.skills.map(k => `${k.name} ${k.on}`)), ['Plain language true', 'Code reviewer false', 'Study coach false', 'Meeting notes true']);
    await closeSettings();
    await page.click('#attach'); await lineOf('Skills').click();
    assert.deepEqual(await switchLines(), ['Plain language true', 'Code reviewer false', 'Study coach false', 'Meeting notes true']);
    await lineOf('Study coach').click();
    assert.deepEqual(await switchLines(), ['Plain language true', 'Code reviewer false', 'Study coach true', 'Meeting notes true']);
    await closeAll();
    assert.deepEqual((await pills()).filter(p => p.endsWith(' — Skill')), ['Plain language — Skill', 'Study coach — Skill', 'Meeting notes — Skill']);
    await settingsPage('tools', '#setSkills .pn-row');
    assert.deepEqual((await rows('setSkills')).map(r => r[2][0]), ['switch on Plain language', 'switch off Code reviewer', 'switch on Study coach', 'switch on Meeting notes']);

    // Edit, from the ⋯ of the row.
    await fromMenu('Meeting notes', 'Edit'); await page.waitForSelector('#editor[open]');
    assert.deepEqual(await form(), { title: 'Edit skill', save: 'Save skill', delete: 'Delete', fields: ['Skill name: text', 'What the model should do when this skill is on: textarea'] });
    await page.fill('#ed-name', 'Minutes');
    await toastAfter('Skill saved', () => page.click('#edSave'));
    await page.waitForFunction(() => [...document.querySelectorAll('#setSkills .pn-main b')].some(b => b.textContent === 'Minutes'));
    assert.deepEqual((await rows('setSkills')).map(r => r[0]), ['Plain language', 'Code reviewer', 'Study coach', 'Minutes']);

    // Delete goes at once, without a question (the question is gone: the toast offers Undo instead); Undo keeps the
    // skill, and the focus goes back to the ⋯ it came from.
    await toastAfter('Skill deleted', () => fromMenu('Minutes', 'Delete'));
    assert.equal(await page.evaluate(() => document.getElementById('confirm').open), false, 'nothing is asked');
    assert.deepEqual(await undoToast(), ['Skill deleted', 'Undo', 'Close message']);
    await page.waitForFunction(() => document.getElementById('ss-setSkills').textContent === 'Skills (3)');
    await undo();
    await page.waitForFunction(() => document.getElementById('ss-setSkills').textContent === 'Skills (4)');
    await focusIs('Options for Minutes', 'the focus is back on the ⋯ it came from');
    await toastAfter('Skill deleted', () => fromMenu('Minutes', 'Delete'));
    await page.waitForFunction(() => document.getElementById('ss-setSkills').textContent === 'Skills (3)');
    assert.equal(await S(i => window.__sl.S.skills.some(k => k.id === i), id), false);
    await focusIs('Options for Study coach', 'the focus is on the row before it');
    await closeToast();

    // Delete in the editor goes at once as well, and the editor closes (it no longer asks, so it no longer stays open
    // with what was typed in it: Undo brings the skill back as it was saved).
    await fromMenu('Code reviewer', 'Edit'); await page.waitForSelector('#editor[open]');
    await page.fill('#ed-name', 'Reviewer');
    await toastAfter('Skill deleted', () => page.click('#edDelete')); await editorClosed();
    assert.deepEqual(await S(() => window.__sl.S.skills.map(k => k.name)), ['Plain language', 'Study coach']);
    await undo();
    assert.deepEqual(await S(() => window.__sl.S.skills.map(k => k.name)), ['Plain language', 'Code reviewer', 'Study coach']);
    await fromMenu('Code reviewer', 'Edit'); await page.waitForSelector('#editor[open]');
    await toastAfter('Skill deleted', () => page.click('#edDelete')); await editorClosed();
    await closeToast();
    assert.deepEqual(await S(() => window.__sl.S.skills.map(k => k.name)), ['Plain language', 'Study coach']);
    await page.waitForFunction(() => document.getElementById('ss-setSkills').textContent === 'Skills (2)');
    await focusIs('Options for Study coach', 'the focus is on the row that took its place');
    // Saved from its editor, a skill keeps the focus on its ⋯, though the list is drawn anew as the editor closes.
    await fromMenu('Study coach', 'Edit'); await page.waitForSelector('#editor[open]');
    await page.fill('#ed-name', 'Coach');
    await toastAfter('Skill saved', () => page.click('#edSave')); await editorClosed();
    await focusIs('Options for Coach');
    // New skill keeps the focus too, when its editor is closed without a change.
    await page.click('#skillNew'); await page.waitForSelector('#editor[open]'); await page.click('#edCancel'); await editorClosed();
    await focusIs('skillNew');
  } finally { await closeAll(); await closeSettings(); await put(had); }
});

// Connectors: the line under the heading says which models use them, the empty list says how to add one; Add connector,
// and Edit and Remove in the ⋯ of a row, where Remove goes at once with Undo, as it does in the editor (its red button
// says Remove).
test('Connectors: add, edit and remove (with Undo); the note names Anthropic and OpenAI', async () => {
  const had = await keep();
  try {
    await S(() => { const sl = window.__sl; sl.S.connectors = []; sl.saveSettings(); sl.renderModes(); });
    await settingsPage('tools', '#setConnectors .list-empty');
    assert.equal(await heading('setConnectors'), 'Connectors (0)');
    assert.equal(await page.$eval('#setConnectors', b => b.closest('.set-section').querySelector('.set-section-desc').textContent), 'Work with Anthropic and OpenAI models.');
    assert.equal(await page.textContent('#setConnectors .list-empty'), 'No connectors yet. Add a remote MCP server by its https address.');
    assert.equal(await page.textContent('#connNew'), 'Add connector');

    await page.click('#connNew'); await page.waitForSelector('#editor[open]');
    assert.deepEqual(await form(), { title: 'Add a connector', save: 'Add connector', delete: null,
      fields: ['Name: text', 'Address of the MCP server: url', 'Access token, if the server needs one: password'] });
    await page.fill('#ed-name', 'Tickets'); await page.fill('#ed-url', 'https://tickets.example.com/mcp'); await page.fill('#ed-token', 'tok-made-up-111');
    await toastAfter('Connector saved', () => page.click('#edSave'));
    await page.waitForSelector('#setConnectors .pn-row');
    assert.equal(await heading('setConnectors'), 'Connectors (1)');
    assert.deepEqual(await rows('setConnectors'), [['tickets', 'https://tickets.example.com/mcp', ['switch on tickets', 'Options for tickets']]]);
    assert.deepEqual(await optionsOf('tickets'), ['Edit dialog', '!Remove dialog']);
    assert.equal(await page.inputValue('#ed-token'), '', 'the token is not left in the closed editor');
    const id = await S(() => window.__sl.S.connectors[0].id);
    assert.deepEqual((await pills()).filter(p => p.startsWith('tickets')), ['tickets — Connector']);

    // The switch here is the line of + › Connectors.
    await page.click('#connOn-' + id);
    assert.equal(await page.textContent('#setFootNote'), 'Saved: Connector “tickets”');
    await closeSettings();
    await page.click('#attach'); await lineOf('Connectors').click();
    assert.deepEqual(await switchLines(), ['tickets false']);
    assert.match(await page.textContent('.menu .menu-note'), /They work with Anthropic and OpenAI models\.$/);
    await lineOf('tickets').click(); assert.deepEqual(await switchLines(), ['tickets true']);
    await closeAll();
    await settingsPage('tools', '#setConnectors .pn-row');

    // Edit, from the ⋯ of the row: the editor shows the token as it is kept, and keeps it.
    await fromMenu('tickets', 'Edit'); await page.waitForSelector('#editor[open]');
    assert.deepEqual(await form(), { title: 'Edit connector', save: 'Save connector', delete: 'Remove',
      fields: ['Name: text', 'Address of the MCP server: url', 'Access token, if the server needs one: password'] });
    assert.equal(await page.inputValue('#ed-token'), 'tok-made-up-111');
    await page.fill('#ed-url', 'https://tickets2.example.com/mcp');
    await toastAfter('Connector saved', () => page.click('#edSave'));
    await page.waitForFunction(() => [...document.querySelectorAll('#setConnectors .pn-main > span')].some(s => s.textContent === 'https://tickets2.example.com/mcp'));
    assert.deepEqual(await S(() => window.__sl.S.connectors.map(c => [c.name, c.url, c.token])), [['tickets', 'https://tickets2.example.com/mcp', 'tok-made-up-111']]);

    // Remove goes at once, without a question (the question is gone: the toast offers Undo instead); Undo keeps it.
    await toastAfter('Connector removed', () => fromMenu('tickets', 'Remove'));
    assert.equal(await page.evaluate(() => document.getElementById('confirm').open), false, 'nothing is asked');
    assert.deepEqual(await undoToast(), ['Connector removed', 'Undo', 'Close message']);
    assert.equal(await S(() => window.__sl.S.connectors.length), 0);
    await undo();
    assert.equal(await S(() => window.__sl.S.connectors.length), 1);
    // In the editor too: Undo brings back the connector and its token; Close message makes the removal.
    await fromMenu('tickets', 'Edit'); await page.waitForSelector('#editor[open]');
    await toastAfter('Connector removed', () => page.click('#edDelete'));
    await editorClosed();
    await undo();
    assert.deepEqual(await S(() => window.__sl.S.connectors.map(c => c.token)), ['tok-made-up-111']);
    await fromMenu('tickets', 'Edit'); await page.waitForSelector('#editor[open]');
    await toastAfter('Connector removed', () => page.click('#edDelete'));
    await editorClosed();
    await closeToast();
    assert.deepEqual(await S(() => window.__sl.S.connectors), []);
    await page.waitForSelector('#setConnectors .list-empty');
    assert.equal(await heading('setConnectors'), 'Connectors (0)');
    await focusIs('connNew', 'the focus goes to Add connector');
    assert.deepEqual((await pills()).filter(p => p.startsWith('tickets')), []);
  } finally { await closeAll(); await closeSettings(); await put(had); }
});

// Replace of a token in Passwords & keys opens the editor of the connector (features/vault.js): its Remove takes the
// token with it at once, and Undo (in place of the question it asked before) keeps the connector and its token.
test('Passwords & keys › Replace of a connector token: Remove in its editor goes with Undo', async () => {
  const had = await keep();
  try {
    await S(() => { const sl = window.__sl; sl.S.connectors = [{ id: 'gh1', on: true, name: 'github', url: 'https://mcp.example.com/mcp', token: 'tok-made-up-1234567890' }]; sl.saveSettings(); sl.renderModes(); });
    await settingsPage('vault', '#setPasswords .set-section');
    await fromMenu('github connector', 'Replace');
    await page.waitForSelector('#editor[open]');
    assert.equal(await page.textContent('#edDelete'), 'Remove');
    await toastAfter('Connector removed', () => page.click('#edDelete'));
    assert.equal(await page.evaluate(() => document.getElementById('confirm').open), false, 'nothing is asked');
    await editorClosed();
    await undo();
    assert.deepEqual(await S(() => window.__sl.S.connectors.map(c => [c.id, c.token])), [['gh1', 'tok-made-up-1234567890']]);
    await fromMenu('github connector', 'Replace');
    await page.waitForSelector('#editor[open]');
    await toastAfter('Connector removed', () => page.click('#edDelete'));
    await closeToast();
    await page.waitForFunction(() => !document.getElementById('editor').open && !document.getElementById('vault-key-connector-gh1'));
    assert.deepEqual(await S(() => window.__sl.S.connectors), []);
  } finally { await closeAll(); await closeSettings(); await put(had); }
});

/* ================= Settings › Prompts & commands ================= */

// The prompts with Use and their ⋯ (Edit, Delete with Undo), a search from 8 prompts on; the commands of the / list in its
// order, each with Run. Use and Run close Settings first: a prompt goes into the message box, a command runs.
test('Prompts & commands: a prompt is used, a command runs, a prompt is deleted with Undo', async () => {
  const had = await keep();
  try {
    await settingsPage('prompts', '#setPrompts .pn-row');
    assert.equal(await heading('setPrompts'), 'Your prompts (7)');
    const prompts = await rows('setPrompts');
    assert.deepEqual(prompts.map(r => r[0]), ['/summarize', '/translate', '/email', '/improve', '/explain', '/review', '/minutes']);
    assert.deepEqual(prompts[0], ['/summarize', 'Summarize the following text in at most 5 clear points: {{text}}', ['Use /summarize', 'Options for /summarize']]);
    assert.equal(await page.isVisible('#setPrompts input[type=search]'), false, 'no search for 7 prompts');
    assert.deepEqual(await optionsOf('/summarize'), ['Edit dialog', '!Delete dialog']);
    // The commands: those of the / list, in its order.
    await closeSettings();
    await page.fill('#input', ''); await sleep(200); await page.fill('#input', '/'); await page.waitForSelector('#slash:not([hidden])');
    const slash = await page.$$eval('#slash button', bs => bs.map(b => [b.querySelector('b').textContent, b.querySelector('span').textContent]));
    await page.fill('#input', '');
    await settingsPage('prompts', '#setCommands .pn-row');
    const commands = await rows('setCommands');
    assert.deepEqual(commands.map(r => [r[0], r[1]]), slash.slice(7));
    assert.deepEqual(commands[0], ['/new', 'start a new chat', ['Run /new']]);
    assert.deepEqual(commands.at(-1), ['/terminal', 'run commands yourself in the sandbox of this chat', ['Run /terminal']]);

    // New prompt; with 8 prompts the list has a search.
    await page.click('#promptNew'); await page.waitForSelector('#editor[open]');
    assert.deepEqual(await form(), { title: 'New prompt', save: 'Add prompt', delete: null, fields: ['Command: text', 'Text: textarea'] });
    await page.fill('#ed-name', 'standup'); await page.fill('#ed-text', 'Write my standup: done, doing, blocked.');
    await toastAfter('Prompt saved', () => page.click('#edSave'));
    await page.waitForFunction(() => document.getElementById('ss-setPrompts').textContent === 'Your prompts (8)');
    assert.equal(await page.isVisible('#setPrompts input[type=search]'), true, 'a search from 8 prompts on');
    await page.fill('#setPrompts input[type=search]', 'standup');
    assert.deepEqual((await rows('setPrompts')).map(r => r[0]), ['/standup']);
    await page.fill('#setPrompts input[type=search]', '');

    // Use: Settings closes, and the prompt goes into the message box (one with words to fill in asks for them first).
    await page.click('[aria-label="Use /standup"]');
    await page.waitForFunction(() => !document.getElementById('settings').open && document.getElementById('input').value !== '');
    assert.equal(await page.inputValue('#input'), 'Write my standup: done, doing, blocked.');
    await page.fill('#input', '');
    await settingsPage('prompts', '#setPrompts .pn-row');
    await page.click('[aria-label="Use /summarize"]'); await page.waitForSelector('#editor[open]');
    assert.equal(await page.evaluate(() => document.getElementById('settings').open), false);
    assert.equal(await page.textContent('#edTitle'), '/summarize');
    await page.fill('#ed-text', 'The meeting moved to Friday.'); await page.click('#edSave');
    await page.waitForFunction(() => document.activeElement === document.getElementById('input'));
    assert.equal(await page.inputValue('#input'), 'Summarize the following text in at most 5 clear points:\n\nThe meeting moved to Friday.');
    await page.fill('#input', '');

    // Run: Settings closes and the command runs.
    await settingsPage('prompts', '#setCommands .pn-row');
    await page.click('[aria-label="Run /shortcuts"]'); await page.waitForSelector('#panel[open]');
    assert.equal(await page.evaluate(() => document.getElementById('settings').open), false);
    assert.equal(await page.textContent('#pnTitle'), 'Keyboard shortcuts');
    await page.click('#pnClose');

    // Delete goes at once (the question is gone: the toast offers Undo instead); Undo keeps the prompt, Close message
    // makes the delete.
    await settingsPage('prompts', '#setPrompts .pn-row');
    await toastAfter('Prompt deleted', () => fromMenu('/standup', 'Delete'));
    assert.equal(await page.evaluate(() => document.getElementById('confirm').open), false, 'nothing is asked');
    assert.deepEqual(await undoToast(), ['Prompt deleted', 'Undo', 'Close message']);
    await page.waitForFunction(() => document.getElementById('ss-setPrompts').textContent === 'Your prompts (7)');
    await undo();
    await page.waitForFunction(() => document.getElementById('ss-setPrompts').textContent === 'Your prompts (8)');
    await toastAfter('Prompt deleted', () => fromMenu('/standup', 'Delete'));
    await closeToast();
    await page.waitForFunction(() => document.getElementById('ss-setPrompts').textContent === 'Your prompts (7)');
    assert.equal(await S(() => window.__sl.S.prompts.some(p => p.name === 'standup')), false);
    await focusIs('Options for /minutes', 'the focus is on the row before it');
    // Edit, from the ⋯ of a row; its Delete goes at once as well, and the editor closes.
    await fromMenu('/minutes', 'Edit'); await page.waitForSelector('#editor[open]');
    assert.deepEqual(await form(), { title: 'Edit prompt', save: 'Save prompt', delete: 'Delete', fields: ['Command: text', 'Text: textarea'] });
    await toastAfter('Prompt deleted', () => page.click('#edDelete')); await editorClosed();
    await closeToast();
    await page.waitForFunction(() => document.getElementById('ss-setPrompts').textContent === 'Your prompts (6)');
    await focusIs('Options for /review', 'the focus is on the row before it');
  } finally { await closeAll(); await closeSettings(); await page.fill('#input', ''); await put(had); }
});

// Use and Run close Settings, which first asks about a key that was typed and not saved. However long the answer takes,
// the prompt goes into the message box, and the command runs, after Settings has given the focus back to what opened it
// (here the + of the message box): the focus ends in the message box. Before, an answer slower than 300 ms left it on
// the +, so that typing went nowhere and Enter opened the + menu.
test('Use and Run after Settings asked about a key typed and not saved: the focus is in the message box', async () => {
  const had = await keep();
  const where = () => page.evaluate(() => ({ settings: document.getElementById('settings').open, focus: document.activeElement ? document.activeElement.id : null }));
  // Settings opened from + › Settings, a key typed on Models & keys and not saved, then Prompts & commands.
  const withTypedKey = async ready => {
    await closeAll(); await page.click('#attach'); await lineOf('Settings').click(); await page.waitForSelector('#settings[open]');
    await settingsPage('models', '#keyBlocks');
    const field = await page.isVisible('#key-anthropic') ? '#key-anthropic' : '#key-openai';
    await page.click(field); await page.keyboard.type('sk-test-typed-not-saved');
    await settingsPage('prompts', ready);
  };
  // Discard, answered after a while, as a person answers.
  const discardLater = async () => {
    assert.match((await question())[0], /^Discard the .+ key you typed\?$/);
    await sleep(700); await page.click('#cfYes');
  };
  try {
    await S(() => { const sl = window.__sl; sl.S.prompts.push({ id: 'plain-one', name: 'plainone', text: 'A text without words to fill in.' }); sl.saveSettings(); });
    await page.fill('#input', '');
    await withTypedKey('#setPrompts .pn-row');
    await page.click('[aria-label="Use /plainone"]'); await discardLater();
    await page.waitForFunction(() => !document.getElementById('settings').open && document.getElementById('input').value !== '');
    await sleep(500);
    assert.deepEqual(await where(), { settings: false, focus: 'input' }, 'Use');
    assert.equal(await page.inputValue('#input'), 'A text without words to fill in.');
    await page.fill('#input', '');

    await withTypedKey('#setCommands .pn-row');
    await page.click('[aria-label="Run /new"]'); await discardLater();
    await page.waitForFunction(() => !document.getElementById('settings').open);
    await sleep(500);
    assert.deepEqual(await where(), { settings: false, focus: 'input' }, 'Run');
    assert.deepEqual(await page.evaluate(async () => (await import('/app/ui/settings-save.js')).unsavedIds()), [], 'the typed key is gone');
  } finally {
    // A test that failed halfway leaves no typed key behind, which Settings would ask about when it closes next.
    await page.evaluate(async () => (await import('/app/ui/settings-save.js')).discardUnsaved());
    await closeAll(); await closeSettings(); await page.fill('#input', ''); await put(had);
  }
});

// The shortcuts of the panel are the rows of Settings › Prompts & commands › Keyboard shortcuts, Ctrl+, among them, and
// Ctrl+, opens Settings: General on a computer, the list of pages on a phone (here a service is ready: settings-doors.test.js
// has Ctrl+, on a first visit, which opens the key field). Behind an open dialog it does nothing.
test('Keyboard shortcuts lists Ctrl+, and Ctrl+, opens Settings', async () => {
  // Ctrl+K opens the palette since UX-FEATURES (ui/palette.js), which finds chats, actions and settings.
  // On purpose since IMPROVE1 (note 14): where or when a shortcut works is in its words, and its keys are only keys.
  const ROWS = [['New chat', 'Ctrl+Shift+O'], ['Search chats, actions and settings', 'Ctrl+K'], ['Find in the open chat (press again for the browser’s own find)', 'Ctrl+F'],
    ['Show or hide the sidebar', 'Ctrl+B'], ['Attach files', 'Ctrl+U'],
    ['Copy the last reply', 'Ctrl+Shift+;'], ['Edit your last message', 'Ctrl+Shift+E'],
    ['Quote the text selected in a reply in your message', 'Ctrl+Shift+Q'],                     // on purpose since IMPROVE2 (note 19)
    ['Undo a delete (while it says Undo)', 'Ctrl+Z'], ['Jump to the latest message', 'Ctrl+End'],
    // on purpose since IMPROVE3 (note 21), with where the keys work since its fix round
    ['Go to the previous or next of your questions (outside the message box, or while it is empty)', 'Alt+↑ or Alt+↓'],
    ['Stop the reply that is being written (in the message box)', 'Esc'],
    // on purpose since IMPROVE4 (note 21): where Enter sends (a computer), Ctrl+Enter sends too; the keys that paste a long
    // text into the box instead of as an attachment have a row of their own.
    ['Send', 'Enter or Ctrl+Enter'], ['New line', 'Shift+Enter'],
    ['Paste a long text into the message box instead of as an attachment', 'Ctrl+Shift+V'],
    ['Prompts and commands (at the start of the message box)', '/'], ['This list', 'Ctrl+/ or ?'], ['Open Settings', 'Ctrl+,'],
    ['Open the menu of a chat or project', 'Shift+F10 or Menu'], ['Go to the chat or project above or below (in the list of chats)', '↑ or ↓'],
    ['Rename a chat (in the list of chats)', 'F2'], ['Delete a chat or project (in the list of chats)', 'Delete']];      // with Undo, no longer asks first (UX-FEATURES)
  const NOTE = 'The buttons under a message copy, edit, branch into a new chat, save as a / prompt, read aloud and download. Point at a message to see them.';
  const shown = () => page.evaluate(() => ({ open: document.getElementById('settings').open, list: document.getElementById('settings').classList.contains('is-index'),
    page: (document.querySelector('#setTabs .set-tab[aria-current="page"]') || {}).id || null }));
  try {
    await settingsPage('prompts', '#setKeys .set-row');
    assert.deepEqual(await page.$$eval('#setKeys .set-row', rs => rs.map(r => [r.querySelector('.set-row-name').textContent, r.querySelector('.set-row-ctl').textContent])), ROWS);
    // Ctrl+Z (Undo a delete), Ctrl+F (Find in the open chat), Ctrl+Shift+Q (Quote, since IMPROVE2), Alt+↑ and Alt+↓ (the
    // questions, since IMPROVE3), and Ctrl+Enter and Ctrl+Shift+V (IMPROVE4 note 21) are seven keys more before these.
    assert.deepEqual(await page.$$eval('#setKeys .set-row-ctl kbd', ks => ks.map(k => k.textContent)).then(k => k.slice(18)), ['Ctrl+/', '?', 'Ctrl+,', 'Shift+F10', 'Menu', '↑', '↓', 'F2', 'Delete']);
    assert.equal(await page.textContent('#setKeys .kbd-note'), NOTE);
    await closeSettings();

    // The panel of Ctrl+/: the same rows, keys first.
    await page.focus('#input'); await page.keyboard.press('Control+/'); await page.waitForSelector('#panel[open]');
    const panel = await page.$$eval('#panel .kbd-list > *', ns => ns.map(n => n.textContent));
    assert.deepEqual(panel.length, ROWS.length * 2);
    assert.deepEqual(ROWS.map((r, i) => [panel[2 * i + 1], panel[2 * i]]), ROWS);
    assert.equal(await page.textContent('#panel .help'), NOTE);
    await page.click('#pnClose');

    // Ctrl+, on a computer: Settings on General.
    await page.focus('#input'); await page.keyboard.press('Control+Comma');
    await page.waitForSelector('#settings[open]');
    assert.deepEqual(await shown(), { open: true, list: false, page: 'tab-general' });
    // Behind an open dialog it does nothing: Settings is open already.
    await page.keyboard.press('Control+Comma');
    assert.deepEqual(await shown(), { open: true, list: false, page: 'tab-general' });
    await closeSettings();
    // From elsewhere than the message box as well.
    await page.focus('#newChat'); await page.keyboard.press('Control+Comma');
    await page.waitForSelector('#settings[open]');
    assert.equal((await shown()).page, 'tab-general');
    await closeSettings();

    // On a phone: the list of pages.
    await page.setViewportSize({ width: 390, height: 844 });
    await page.focus('#input'); await page.keyboard.press('Control+Comma');
    await page.waitForSelector('#settings[open]');
    assert.deepEqual(await shown(), { open: true, list: true, page: null });
  } finally {
    await closeAll(); await closeSettings(); await page.setViewportSize({ width: 1280, height: 860 });
    if (await page.evaluate(() => document.getElementById('app').classList.contains('side-closed'))) await page.click('#openSide');
  }
});

// Ctrl+, over an open menu (the + menu, the model menu): the menu closes before Settings opens, so that one Esc closes
// Settings and the focus goes back to the button of that menu. Before, the menu stayed open behind Settings, and the
// first Esc only closed that menu, out of sight.
test('Ctrl+, over an open menu closes that menu, and one Esc closes Settings', async () => {
  const state = button => page.evaluate(b => ({ settings: document.getElementById('settings').open, menu: !!document.querySelector('.menu'),
    expanded: document.querySelector(b).getAttribute('aria-expanded'), focus: document.activeElement ? document.activeElement.id : null }), button);
  try {
    for (const button of ['#attach', '#modelBtn']) {
      await closeAll(); await page.click(button); await page.waitForSelector('.menu');
      await page.keyboard.press('Control+Comma'); await page.waitForSelector('#settings[open]');
      const open = await state(button);
      assert.deepEqual([open.settings, open.menu, open.expanded], [true, false, 'false'], `${button}: Settings is open and the menu is gone`);
      await page.keyboard.press('Escape');
      await page.waitForFunction(() => !document.getElementById('settings').open, null, { timeout: 3000 }).catch(() => {});
      assert.deepEqual(await state(button), { settings: false, menu: false, expanded: 'false', focus: button.slice(1) }, `${button}: one Esc`);
    }
  } finally { await closeAll(); await closeSettings(); }
});

// A page of Sleutel in a browser of its own that says it runs on a Mac, without the server.
async function macPage(ctx) {
  await ctx.addInitScript(() => {
    Object.defineProperty(Navigator.prototype, 'platform', { get: () => 'MacIntel', configurable: true });
    try { localStorage.setItem('sleutel.test', '1'); } catch {}
  });
  await ctx.route(/\/api\//, r => r.abort());
  await ctx.route(/^http:\/\/localhost:\d+\//, r => r.abort('connectionrefused'));
  const mac = await ctx.newPage(); await mac.goto(app.url);
  await mac.waitForFunction(() => window.__sl && window.__sl.sync, null, { timeout: 30000 });
  assert.equal(await mac.evaluate(() => navigator.platform), 'MacIntel');
  return mac;
}

// On a Mac the keys are written as a Mac writes them, in its order (⌥ before ⇧ before ⌘): in the panel, in Settings and
// in the hint of the start screen. ⌘, opens Settings.
test('on a Mac the shortcuts are written with ⇧ and ⌘, as ⇧⌘O and ⌘,', async () => {
  // ⌘Z: the row of Undo a delete, after Edit your last message. ⌘F: Find in the open chat, after the palette.
  // ⌃⇧Q: Quote (IMPROVE2 note 19), with Control on a Mac too, as ⇧⌘Q signs out of the system there.
  // ⌥↑ and ⌥↓: the questions (IMPROVE3 note 21), after Jump to the latest message.
  // ⌘Enter, after Enter, and ⌥⇧⌘V, the paste into the box, after ⇧Enter (IMPROVE4 note 21, on purpose).
  const MAC = ['⇧⌘O', '⌘K', '⌘F', '⌘B', '⌘U', '⇧⌘;', '⇧⌘E', '⌃⇧Q', '⌘Z', '⌘End', '⌥↑', '⌥↓', 'Esc', 'Enter', '⌘Enter', '⇧Enter', '⌥⇧⌘V', '/', '⌘/', '?', '⌘,', '⇧F10', 'Menu', '↑', '↓', 'F2', 'Delete'];
  const ctx = await page.context().browser().newContext({ viewport: { width: 1280, height: 860 } });
  try {
    const mac = await macPage(ctx);
    await mac.evaluate(async () => (await import('/app/ui/shortcuts.js')).openShortcuts());
    await mac.waitForSelector('#panel[open]');
    assert.deepEqual(await mac.$$eval('#panel .kbd-list kbd', ks => ks.map(k => k.textContent)), MAC);
    await mac.click('#pnClose'); await mac.waitForFunction(() => !document.getElementById('panel').open);
    assert.equal(await mac.textContent('#startHint'), 'Type / for your prompts and commands. Press ⌘/ for shortcuts.');
    await mac.focus('#input'); await mac.keyboard.press('Meta+Comma'); await mac.waitForSelector('#settings[open]');
    await mac.evaluate(() => window.__sl.openSettingsTab('prompts')); await mac.waitForSelector('#setKeys .set-row');
    assert.deepEqual(await mac.$$eval('#setKeys .set-row-ctl kbd', ks => ks.map(k => k.textContent)), MAC);
    assert.deepEqual(await mac.$$eval('#setKeys .set-row', rs => rs.filter(r => /^(New chat|Open Settings|Copy the last reply)$/.test(r.querySelector('.set-row-name').textContent))
      .map(r => `${r.querySelector('.set-row-name').textContent}: ${r.querySelector('.set-row-ctl').textContent}`)), ['New chat: ⇧⌘O', 'Copy the last reply: ⇧⌘;', 'Open Settings: ⌘,']);
    // The Undo of a delete says its key as a Mac writes it.
    assert.equal(await mac.evaluate(async () => { const t = await import('/app/ui/toast.js'); t.undoable('Skill deleted', () => {}, () => {}); const u = document.querySelector('#toast .toast-undo').title; t.endUndo(); return u; }), 'Undo (⌘Z)');
  } finally { await ctx.close(); }
});

// The list of shortcuts says Delete in the list of chats. The key of a Mac laptop that is called delete is the one that
// goes back a letter (Backspace): on a chat, and on its ⋯, it deletes that chat as Delete does, with Undo (it asked
// first before UX-FEATURES; Undo keeps the chat as Cancel did). In the box for a new name it still takes away a letter.
test('on a Mac the delete key on a chat in the list deletes that chat, with Undo', async () => {
  const ctx = await page.context().browser().newContext({ viewport: { width: 1280, height: 860 } });
  try {
    const mac = await macPage(ctx);
    await mac.evaluate(() => { const sl = window.__sl, now = Date.now();
      sl.app.chats.push({ id: 'mac-chat', title: 'Test chat', pinned: false, createdAt: now, updatedAt: now, messages: [] }); sl.saveChats(); sl.renderAll(); });
    const deleted = async () => { await mac.waitForSelector('#toast.is-on .toast-undo', { timeout: 3000 }).catch(() => {});
      const said = await mac.evaluate(() => { const t = document.querySelector('#toast.is-on .toast-text'); return t && t.textContent; });
      const gone = await mac.evaluate(() => !window.__sl.app.chats.some(c => c.id === 'mac-chat'));
      if (said) await mac.click('#toast .toast-undo');
      return said && gone && 'deleted';
    };
    for (const at of ['[data-key="chat:mac-chat"]', '[data-key="chat-more:mac-chat"]']) {
      await mac.focus(at); await mac.keyboard.press('Backspace');
      assert.equal(await deleted(), 'deleted', at);
      assert.equal(await mac.evaluate(() => document.getElementById('confirm').open), false, 'no question');
    }
    assert.equal(await mac.evaluate(() => window.__sl.app.chats.some(c => c.id === 'mac-chat')), true);       // Undo keeps it
    await mac.focus('[data-key="chat:mac-chat"]'); await mac.keyboard.press('F2'); await mac.waitForSelector('.chat-rename');
    await mac.focus('.chat-rename'); await mac.keyboard.press('End'); await mac.keyboard.press('Backspace');
    assert.equal(await mac.inputValue('.chat-rename'), 'Test cha');
    assert.equal(await mac.evaluate(() => document.getElementById('confirm').open || document.getElementById('toast').classList.contains('is-undo')), false);
    await mac.keyboard.press('Escape');
  } finally { await ctx.close(); }
});

// A touch screen shows the buttons under a message: the note says what they do, and not how to point at them.
test('on a touch screen the note under the shortcuts does not say to point at a message', async () => {
  const ctx = await page.context().browser().newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  try {
    await ctx.addInitScript(() => { try { localStorage.setItem('sleutel.test', '1'); } catch {} });
    await ctx.route(/\/api\//, r => r.abort());
    await ctx.route(/^http:\/\/localhost:\d+\//, r => r.abort('connectionrefused'));
    const touch = await ctx.newPage(); await touch.goto(app.url);
    await touch.waitForFunction(() => window.__sl && window.__sl.sync, null, { timeout: 30000 });
    await touch.evaluate(async () => (await import('/app/ui/shortcuts.js')).openShortcuts());
    await touch.waitForSelector('#panel[open]');
    assert.equal(await touch.textContent('#panel .help'), 'The buttons under a message copy, edit, branch into a new chat, save as a / prompt, read aloud and download.');
  } finally { await ctx.close(); }
});

/* ================= the menus and editors of + › Skills, Connectors and Prompts ================= */

// + › Skills and + › Connectors: their items are switches; New skill and Add a connector open a dialog, Edit a skill and
// Edit a connector a menu, whose Back leads back to Skills or Connectors.
test('+ › Skills and + › Connectors: what each line opens, and Back from Edit a skill or Edit a connector', async () => {
  const had = await keep();
  await twoSkills();
  try {
    await closeAll(); await page.click('#attach'); await lineOf('Skills').click();
    assert.deepEqual(await kinds(), ['Back', 'Alpha', 'Beta', 'New skill dialog', 'Edit a skill menu']);
    assert.deepEqual(await page.$$eval('.menu [role^="menuitem"]', bs => bs.map(b => b.getAttribute('role'))),
      ['menuitem', 'menuitemcheckbox', 'menuitemcheckbox', 'menuitem', 'menuitem']);
    await lineOf('Edit a skill').click();
    assert.deepEqual(await kinds(), ['Back', 'Alpha dialog', 'Beta dialog']);
    await lineOf('Back').click();
    assert.deepEqual(await kinds(), ['Back', 'Alpha', 'Beta', 'New skill dialog', 'Edit a skill menu']);
    await closeAll(); await page.click('#attach'); await lineOf('Connectors').click();
    assert.deepEqual(await kinds(), ['Back', 'tickets', 'Add a connector dialog', 'Edit a connector menu']);
    await lineOf('Edit a connector').click();
    assert.deepEqual(await kinds(), ['Back', 'tickets dialog']);
    await lineOf('Back').click();
    assert.deepEqual(await kinds(), ['Back', 'tickets', 'Add a connector dialog', 'Edit a connector menu']);
  } finally { await closeAll(); await put(had); }
});

// A line of + › Skills or + › Connectors switches the item as the settings hold it now: the menu may have stayed open
// across a pull. Before, the line changed the old object, which the settings no longer held.
test('a line of + › Skills or + › Connectors acts on the settings as they are after a sync pull', async () => {
  const had = await keep();
  const now = () => S(() => { const s = window.__sl.S; return { skills: s.skills.map(k => `${k.name} ${k.on}`), connectors: s.connectors.map(c => `${c.name} ${c.on}`) }; });
  await twoSkills();
  try {
    await closeAll(); await page.click('#attach'); await lineOf('Skills').click(); await lineOf('Alpha').click();
    assert.equal(await pullBack('skills'), true, 'the pull put new skills in the settings');
    await lineOf('Beta').click();
    assert.deepEqual((await now()).skills, ['Alpha true', 'Beta true']);
    assert.deepEqual((await pills()).filter(p => p.endsWith(' — Skill')), ['Alpha — Skill', 'Beta — Skill']);
    assert.deepEqual(await switchLines(), ['Alpha true', 'Beta true']);

    await closeAll(); await page.click('#attach'); await lineOf('Connectors').click();
    assert.equal(await pullBack('connectors'), true, 'the pull put new connectors in the settings');
    await lineOf('tickets').click();
    assert.deepEqual((await now()).connectors, ['tickets true']);
    assert.deepEqual((await pills()).filter(p => p.startsWith('tickets')), ['tickets — Connector']);
  } finally { await closeAll(); await put(had); }
});

// The editors of a skill, a prompt and a connector save and delete it as the settings hold it now. Before, after a pull,
// Save of a skill kept nothing, Delete deleted nothing, and Save of a prompt or a connector found its own old copy and
// said that another one had that name. An item another device deleted meanwhile is not saved, and the editor says so.
test('the editors of a skill, a prompt and a connector save and delete it as the settings hold it after a sync pull', async () => {
  const had = await keep();
  const edit = async (menu, sub, label) => {
    await closeAll(); await page.click('#attach'); await lineOf(menu).click(); await lineOf(sub).click(); await lineOf(label).click();
    await page.waitForSelector('#editor[open]');
  };
  // Save, and what came of it: 'closed' when the editor closed, else the problem it says.
  const save = async () => {
    await page.click('#edSave');
    await page.waitForFunction(() => !document.querySelector('#editor').open || document.querySelector('#edBody [role="alert"]').textContent);
    return page.evaluate(() => (document.querySelector('#editor').open ? document.querySelector('#edBody [role="alert"]').textContent : 'closed'));
  };
  await twoSkills();
  try {
    await edit('Skills', 'Edit a skill', 'Beta');
    assert.equal(await pullBack('skills'), true);
    await page.fill('#ed-instructions', 'Say B, and nothing else.');
    assert.equal(await save(), 'closed');
    assert.deepEqual(await S(() => window.__sl.S.skills.map(k => `${k.name}: ${k.instructions}`)), ['Alpha: Say A.', 'Beta: Say B, and nothing else.']);
    await edit('Skills', 'Edit a skill', 'Beta');
    assert.equal(await pullBack('skills'), true);
    // Delete no longer asks; Close message makes the delete, so that no Undo waits through the rest of the test.
    await toastAfter('Skill deleted', () => page.click('#edDelete')); await editorClosed();
    await closeToast();
    assert.deepEqual(await S(() => window.__sl.S.skills.map(k => k.name)), ['Alpha']);

    await edit('Prompts and commands', 'Edit a prompt', '/email');
    assert.equal(await pullBack('prompts'), true);
    await page.fill('#ed-text', 'Write a short e-mail to {{to}}.');
    assert.equal(await save(), 'closed');
    assert.deepEqual(await S(() => window.__sl.S.prompts.filter(p => p.name === 'email').map(p => p.text)), ['Write a short e-mail to {{to}}.']);

    await edit('Connectors', 'Edit a connector', 'tickets');
    assert.equal(await pullBack('connectors'), true);
    await page.fill('#ed-url', 'https://tickets2.example.com/mcp');
    assert.equal(await save(), 'closed');
    assert.deepEqual(await S(() => window.__sl.S.connectors.map(c => `${c.name} ${c.url}`)), ['tickets https://tickets2.example.com/mcp']);

    // Deleted meanwhile, as a pull brings a delete of another device: the editor says so, and saves nothing.
    await edit('Skills', 'Edit a skill', 'Alpha');
    await S(() => { const sl = window.__sl; sl.S.skills = sl.S.skills.filter(k => k.id !== 'alpha'); });
    await page.fill('#ed-instructions', 'Say A twice.');
    assert.equal(await save(), 'This skill was deleted meanwhile.');
    assert.deepEqual(await S(() => window.__sl.S.skills.map(k => k.name)), []);
    await page.click('#edDelete');
    await page.waitForFunction(() => document.querySelector('#edBody [role="alert"]').textContent === 'This skill was deleted meanwhile.');
    assert.equal(await page.evaluate(() => document.getElementById('confirm').open), false, 'nothing to ask about');
    await discard();

    await edit('Prompts and commands', 'Edit a prompt', '/explain');
    await S(() => { const sl = window.__sl; sl.S.prompts = sl.S.prompts.filter(p => p.name !== 'explain'); });
    await page.fill('#ed-text', 'Explain it twice.');
    assert.equal(await save(), 'This prompt was deleted meanwhile.');
    assert.equal(await S(() => window.__sl.S.prompts.some(p => p.name === 'explain')), false);
    await discard();

    await edit('Connectors', 'Edit a connector', 'tickets');
    await S(() => { const sl = window.__sl; sl.S.connectors = []; });
    await page.fill('#ed-url', 'https://tickets3.example.com/mcp');
    assert.equal(await save(), 'This connector was removed meanwhile.');
    assert.deepEqual(await S(() => window.__sl.S.connectors), []);
  } finally { await discard(); await closeAll(); await put(had); }
});

/* ================= the / list ================= */

// The list opens above the message box, or below it where there is more room there (the start screen of a low window),
// and lies inside the window, its first line at hand.
test('on the start screen the / list stays inside the window, also a low one and a phone', async () => {
  const look = () => page.evaluate(() => {
    const box = document.getElementById('slash').getBoundingClientRect(), f = document.querySelector('#slash button'), r = f.getBoundingClientRect();
    const hit = document.elementFromPoint(r.left + 20, r.top + r.height / 2);
    return { inside: box.top >= 0 && box.bottom <= innerHeight, first: !!hit && f.contains(hit) };
  });
  try {
    for (const [width, height] of [[1280, 860], [1366, 650], [1280, 600], [390, 844], [390, 500]]) {
      await closeAll(); await page.setViewportSize({ width, height }); await S(() => window.__sl.newChat());
      await page.fill('#input', ''); await sleep(200);
      await page.fill('#input', '/'); await page.waitForSelector('#slash:not([hidden])');
      assert.deepEqual(await look(), { inside: true, first: true }, `${width}x${height}`);
    }
  } finally {
    await page.fill('#input', ''); await page.setViewportSize({ width: 1280, height: 860 });
    if (await page.evaluate(() => document.getElementById('app').classList.contains('side-closed'))) await page.click('#openSide');
  }
});

// The arrows keep the chosen line in sight; the list keeps its scroll while the word stays the same, and a new word
// chooses its first line.
test('the / list keeps the chosen line in sight, and a new word chooses its first line', async () => {
  const chosen = () => page.evaluate(() => {
    const box = document.getElementById('slash'), b = document.getElementById(document.getElementById('input').getAttribute('aria-activedescendant'));
    const r = b.getBoundingClientRect(), o = box.getBoundingClientRect();
    return `${b.querySelector('b').textContent}${r.top >= o.top && r.bottom <= o.bottom ? '' : ' (out of sight)'}`;
  });
  try {
    await closeAll(); await page.fill('#input', ''); await sleep(200);
    await page.fill('#input', '/'); await page.waitForSelector('#slash:not([hidden])');
    const n = await page.locator('#slash button').count(), seen = [];
    for (let i = 0; i < n; i++) { await page.press('#input', 'ArrowDown'); seen.push(await chosen()); }
    assert.deepEqual(seen.filter(x => x.endsWith('(out of sight)')), []);
    assert.equal(seen.at(-1), '/summarize');
    await page.press('#input', 'ArrowUp');
    assert.doesNotMatch(await chosen(), /out of sight/);

    await page.fill('#input', ''); await page.fill('#input', '/'); await page.waitForSelector('#slash:not([hidden])');
    for (let i = 0; i < 5; i++) await page.press('#input', 'ArrowDown');
    assert.equal(await chosen(), '/review');
    await page.press('#input', 'e');
    assert.deepEqual(await page.locator('#slash b').allTextContents(), ['/email', '/explain', '/environments']);
    assert.equal(await chosen(), '/email');
    await page.press('#input', 'Enter'); await page.waitForSelector('#editor[open]');
    assert.equal(await page.textContent('#edTitle'), '/email');
  } finally { await closeAll(); await page.fill('#input', ''); }
});

// Shift+Enter is a new line, Shift+Tab goes back, and the Enter that ends a composition (an input method) only ends it.
test('Shift+Enter, Shift+Tab and the Enter of an input method do not run the chosen line of the / list', async () => {
  const state = () => page.evaluate(() => ({ box: document.getElementById('input').value, dialog: !!document.querySelector('dialog[open]'),
    menu: !!document.querySelector('.menu'), compare: window.__sl.S.compare.on }));
  try {
    await closeAll(); await page.fill('#input', ''); await sleep(200);
    await page.fill('#input', '/short'); await page.waitForSelector('#slash:not([hidden])');
    await page.press('#input', 'Shift+Enter');
    assert.deepEqual(await state(), { box: '/short\n', dialog: false, menu: false, compare: false });
    assert.equal(await page.isHidden('#slash'), true);

    await page.fill('#input', ''); await page.fill('#input', '/com'); await page.waitForSelector('#slash:not([hidden])');
    await page.press('#input', 'Shift+Tab');
    assert.deepEqual(await state(), { box: '/com', dialog: false, menu: false, compare: false });

    await page.focus('#input'); await page.fill('#input', ''); await page.fill('#input', '/sum'); await page.waitForSelector('#slash:not([hidden])');
    await page.evaluate(() => document.getElementById('input')
      .dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', isComposing: true, bubbles: true, cancelable: true })));
    assert.deepEqual(await state(), { box: '/sum', dialog: false, menu: false, compare: false });
  } finally { await closeAll(); await page.fill('#input', ''); }
});

// A list that finds nothing has the note that says so as its one line, which cannot be chosen: the message box names it,
// so that a screen reader reads it out. A prompt's line shows the start of its text, cut with an ellipsis.
test('the / list: the note that nothing was found is named by the box, and a long prompt is cut short', async () => {
  const had = await keep();
  const none = 'No prompt or command with that name. Add your own under + › Prompts and commands.';
  try {
    await closeAll(); await page.fill('#input', ''); await sleep(200);
    await page.fill('#input', '/zzz'); await page.waitForSelector('#slash .slash-note');
    assert.deepEqual(await page.evaluate(() => { const n = document.querySelector('#slash .slash-note'), i = document.getElementById('input');
      return [i.getAttribute('aria-activedescendant'), n.id, n.getAttribute('role'), n.getAttribute('aria-disabled'), n.textContent]; }), ['slash-none', 'slash-none', 'option', 'true', none]);
    assert.deepEqual(await heard('#slash .slash-note'), { role: 'option', name: none });
    await page.press('#input', 'Escape');
    assert.equal(await page.evaluate(() => document.getElementById('input').hasAttribute('aria-activedescendant')), false);

    const long = 'Rewrite this text for a reader who is new to the subject, with short sentences and an example for every idea in it.';
    await S(t => { const sl = window.__sl; sl.S.prompts.push({ id: 'long-one', name: 'longread', text: t }); sl.saveSettings(); }, long);
    await page.fill('#input', ''); await page.fill('#input', '/longr'); await page.waitForSelector('#slash:not([hidden])');
    const note = await page.textContent('#slash button span');
    assert.ok(note.length <= 80 && note.endsWith('…') && long.startsWith(note.slice(0, -1).trimEnd()), note);
  } finally { await closeAll(); await page.fill('#input', ''); await put(had); }
});
// What a screen reader gets for an element: its role and its name, from the accessibility tree of the browser.
async function heard(selector) {
  const cdp = await page.context().newCDPSession(page);
  try {
    const { root } = await cdp.send('DOM.getDocument', { depth: -1 });
    const { nodeId } = await cdp.send('DOM.querySelector', { nodeId: root.nodeId, selector });
    const [n] = (await cdp.send('Accessibility.getPartialAXTree', { nodeId, fetchRelatives: false })).nodes;
    return { role: n.role ? n.role.value : '', name: n.name ? n.name.value : '' };
  } finally { await cdp.detach().catch(() => {}); }
}

/* ================= keys behind a dialog ================= */

// Ctrl+Shift+O (a new chat) waits while a dialog is open, as the other keys do: the chat and the file attached to it stay.
test('Ctrl+Shift+O with a dialog open keeps the chat and the file attached to it', async () => {
  const state = () => page.evaluate(() => ({ chat: window.__sl.app.currentId, chips: [...document.querySelectorAll('#chips .chip')].map(c => c.textContent.trim()),
    editor: document.getElementById('editor').open }));
  try {
    await closeAll(); await page.click('#newChat'); await ui.say('say: Noted.'); await ui.reply(/Noted\./);
    await page.setInputFiles('#file', { name: 'notes.txt', mimeType: 'text/plain', buffer: Buffer.from('Some notes.') });
    await page.locator('#chips .chip', { hasText: 'notes.txt' }).waitFor();
    const before = await state();
    await page.click('#attach'); await lineOf('Skills').click(); await lineOf('New skill').click(); await page.waitForSelector('#editor[open]');
    await page.keyboard.press('Control+Shift+O'); await sleep(300);
    assert.deepEqual(await state(), { ...before, editor: true });
    await page.click('#edCancel'); await editorClosed();
    assert.deepEqual(await state(), { ...before, editor: false });
    // Without a dialog it starts a new chat.
    await page.keyboard.press('Control+Shift+O');
    await page.waitForFunction(c => window.__sl.app.currentId !== c, before.chat);
  } finally { await closeAll(); await page.evaluate(() => { const sl = window.__sl; sl.app.pendingFiles.length = 0; }); }
});

/* ================= the pictures of a reply ================= */

// A chat whose last reply says text, with replies that say earlier before it, opened. Gives its id.
async function chatWith(text, earlier = []) {
  const id = 'pic-' + Math.random().toString(36).slice(2, 8), now = Date.now();
  const msg = (role, t) => ({ role, content: [{ type: 'text', text: t }] });
  const messages = [...earlier.flatMap(t => [msg('user', 'Draw it.'), msg('assistant', t)]), msg('user', 'Draw it.'), msg('assistant', text)];
  await S(c => { const sl = window.__sl; sl.app.chats.push(c); sl.saveChats(); sl.openChat(c.id); }, { id, title: 'Pictures', pinned: false, createdAt: now, updatedAt: now, messages });
  return id;
}
const dropChat = id => S(id => { const sl = window.__sl, i = sl.app.chats.findIndex(c => c.id === id); if (i >= 0) sl.app.chats.splice(i, 1); sl.saveChats(); sl.newChat(); }, id);
// The frames of the previews in the chat, scrolled into sight one by one (they load once near the window).
async function previews(n) {
  await page.waitForFunction(n => document.querySelectorAll('.vis-frame').length === n, n);
  await page.evaluate(async () => { for (const f of document.querySelectorAll('.vis-frame')) { f.scrollIntoView({ block: 'nearest' }); await new Promise(r => setTimeout(r, 100)); } });
  return Promise.all((await page.$$('.vis-frame')).map(f => f.contentFrame()));
}
const frameHeights = () => page.$$eval('.vis-frame', fs => fs.map(f => Math.round(f.getBoundingClientRect().height)));
const DOT = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
const FENCE = '```';

// A preview is as high as what its page draws, and stays so once drawn: a card of 240 px gets a frame of 240 px and the
// margins of its page; a heading at the top and a line at the bottom are not cut off; a page as high as its window
// (100vh) and an svg do not creep taller either.
test('a picture keeps its height once drawn', async () => {
  const id = await chatWith([
    FENCE + 'html card.html\n<div style="height:240px;background:#9bd">A card of 240 px</div>\n' + FENCE,
    FENCE + 'html first.html\n<!doctype html><html><head><title>First</title></head><body><h1>A heading first</h1><div style="height:120px">The middle</div><p>The last line.</p></body></html>\n' + FENCE,
    FENCE + 'html full.html\n<!doctype html><html><head><style>body{min-height:100vh}</style></head><body><main>As high as the window</main></body></html>\n' + FENCE,
    FENCE + 'svg\n<svg xmlns="http://www.w3.org/2000/svg" width="300" height="120"><rect width="300" height="120" fill="#e94"/></svg>\n' + FENCE,
  ].join('\n\nAnd another one.\n\n'));
  try {
    const frames = await previews(4);
    await until(async () => { const h = await frameHeights(); return h[0] !== 420 && h[3] !== 260; }, 'the previews to say how high they are');
    await sleep(2000);                                   // the page fits itself again after 0.4 and 1.5 s
    const drawn = await frameHeights();
    await sleep(2500);
    assert.deepEqual(await frameHeights(), drawn, 'no frame grows once drawn');
    assert.ok(Math.abs(drawn[0] - (240 + 16 + 2)) <= 2, `the card of 240 px and the margins of its page: ${drawn[0]} px`);
    assert.ok(Math.abs(drawn[3] - (120 + 16 + 2)) <= 2, `the svg of 120 px: ${drawn[3]} px`);
    const fits = await frames[1].evaluate(() => [document.compatMode, document.documentElement.scrollHeight - innerHeight]);
    assert.equal(fits[0], 'CSS1Compat'); assert.ok(fits[1] <= 1, `nothing of the page is cut off: ${fits[1]} px`);
  } finally { await dropChat(id); }
});

// The policy of a preview stands first in its page, whatever the page starts with: a page whose body starts with a
// header loads no picture from elsewhere, nor does a page with a head of its own; an svg and a Mermaid diagram still draw.
test('a preview loads nothing from elsewhere, also a page whose body starts with a header', async () => {
  const outside = [];
  const count = r => { outside.push(r.request().url()); return r.fulfill({ status: 200, contentType: 'image/png', body: Buffer.from(DOT, 'base64') }); };
  await page.route('https://pictures.example.org/**', count);
  let id;
  try {
    id = await chatWith([
      FENCE + 'html header.html\n<html><body><header><h1>Report</h1></header><img src="https://pictures.example.org/a.png" alt="a"><p>Text.</p></body></html>\n' + FENCE,
      FENCE + 'html page.html\n<!doctype html><html><head><title>Page</title></head><body><main><p>Drawn</p><img src="https://pictures.example.org/b.png" alt="b"></main></body></html>\n' + FENCE,
      FENCE + 'svg\n<svg xmlns="http://www.w3.org/2000/svg" width="200" height="80"><text x="10" y="40">An svg</text></svg>\n' + FENCE,
      FENCE + 'mermaid\ngraph TD; Start-->Done\n' + FENCE,
    ].join('\n\nNext.\n\n'));
    const frames = await previews(4);
    const read = (f, fn) => until(() => f.evaluate(fn).catch(() => ''), 'a preview to draw', 20000);
    assert.equal(await read(frames[0], () => document.querySelector('h1') && document.querySelector('h1').textContent), 'Report');
    assert.equal(await read(frames[1], () => document.querySelector('main p') && document.querySelector('main p').textContent), 'Drawn');
    assert.equal(await read(frames[2], () => document.querySelector('svg text') && document.querySelector('svg text').textContent), 'An svg');
    assert.equal(await read(frames[3], () => !!document.querySelector('pre.mermaid svg')), true, 'the diagram is drawn');
    // The policy is in the head of the page, before anything of the page itself.
    assert.deepEqual(await frames[0].evaluate(() => [document.compatMode, [...document.head.children].slice(0, 3).map(n => n.getAttribute('charset') || n.getAttribute('http-equiv') || n.getAttribute('name'))]),
      ['CSS1Compat', ['utf-8', 'Content-Security-Policy', 'viewport']]);
    await sleep(1000);
    assert.deepEqual(outside, [], 'no picture is asked for elsewhere');
  } finally { await page.unroute('https://pictures.example.org/**', count); if (id) await dropChat(id); }
});

// A picture of the image service is asked for once: a block of an earlier reply waits for a click, and Create this
// picture asks once; the block of the last reply is made by itself, once, and a sync pull that puts a new copy of the
// chat in its place while the picture is being made keeps the picture and asks for no second one.
test('a picture is made once: an older one on a click, the last one by itself, and a pull meanwhile keeps it', async () => {
  const had = await S(() => { const s = window.__sl.S; return JSON.stringify({ key: s.keys.openai || null, model: s.imageModel || null, models: s.imageModels || null }); });
  const asked = []; let hold = null;
  const draw = async r => {
    try { asked.push(r.request().postDataJSON().prompt); } catch { asked.push('?'); }
    if (hold) await hold;
    await r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ data: [{ b64_json: DOT }] }) });
  };
  await page.route('**/images/generations', draw);
  const ids = []; let release = () => {};
  try {
    await S(() => { const s = window.__sl.S; s.keys.openai = 'sk-test-openai'; s.imageModel = 'gpt-image-1'; s.imageModels = ['gpt-image-1']; window.__sl.saveSettings(); });
    ids.push(await chatWith('Here is the second one.', ['Here it is.\n\n' + FENCE + 'image\nA red bicycle against a wall\n' + FENCE]));
    const create = page.locator('.vis button', { hasText: 'Create this picture' });
    await create.waitFor();
    await sleep(800);
    assert.deepEqual(asked, [], 'a block of an earlier reply waits for a click');
    await create.click();
    await page.waitForSelector('.vis-img');
    await sleep(800);
    assert.deepEqual(asked, ['A red bicycle against a wall']);

    hold = new Promise(r => { release = r; });
    ids.push(await chatWith('Here it is.\n\n' + FENCE + 'image\nA blue kite over the sea\n' + FENCE));
    await until(() => asked.length === 2, 'the picture of the last reply to be asked for');
    // A pull: the chat as the server has it takes the place of the one on the screen (core/sync.js), which is drawn anew.
    await S(id => { const sl = window.__sl, i = sl.app.chats.findIndex(c => c.id === id); sl.app.chats[i] = JSON.parse(JSON.stringify(sl.app.chats[i])); sl.saveChats(); sl.renderAll(); }, ids[1]);
    await sleep(500);
    release(); hold = null;
    await page.waitForSelector('.vis-img');
    assert.equal(await S(id => Object.values(window.__sl.app.chats.find(c => c.id === id).messages[1].images || {}).filter(x => x.data).length, ids[1]), 1,
      'the picture is in the chat as it is kept now');
    await S(() => window.__sl.renderAll()); await sleep(800);
    assert.deepEqual(asked, ['A red bicycle against a wall', 'A blue kite over the sea'], 'no second request');
  } finally {
    release(); hold = null;
    await page.unroute('**/images/generations', draw);
    for (const id of ids) await dropChat(id);
    await S(h => { const s = window.__sl.S, x = JSON.parse(h); if (x.key) s.keys.openai = x.key; else delete s.keys.openai;
      if (x.model) s.imageModel = x.model; else delete s.imageModel; if (x.models) s.imageModels = x.models; else delete s.imageModels; window.__sl.saveSettings(); }, had);
  }
});

// A picture that OpenAI did not make, over a rate limit of the key: the block says why with the words of a reply, but
// without its Retry, which the block does not have; its own button is Try again (review of IMPROVE2 part 3).
test('a picture refused over a rate limit says what to do without Retry, next to Try again', async () => {
  const had = await S(() => { const s = window.__sl.S; return JSON.stringify({ key: s.keys.openai || null, model: s.imageModel || null, models: s.imageModels || null }); });
  const refuse = r => r.fulfill({ status: 429, contentType: 'application/json', body: JSON.stringify({ error: { message: 'Rate limit reached for images per minute.' } }) });
  await page.route('**/images/generations', refuse);
  let id = null;
  try {
    await S(() => { const s = window.__sl.S; s.keys.openai = 'sk-test-openai'; s.imageModel = 'gpt-image-1'; s.imageModels = ['gpt-image-1']; window.__sl.saveSettings(); });
    id = await chatWith('Here it is.\n\n' + FENCE + 'image\nA green door in a white wall\n' + FENCE);
    await page.waitForSelector('.vis-err');
    assert.equal(await page.locator('.vis-err').innerText(), 'OpenAI is over a rate or spending limit of your key. Wait a minute. If it keeps happening, check the limits of your OpenAI account. Rate limit reached for images per minute.');
    assert.deepEqual(await page.locator('.vis-image .code-tools button').allInnerTexts(), ['Description', 'Try again']);
  } finally {
    await page.unroute('**/images/generations', refuse);
    if (id) await dropChat(id);
    await S(h => { const s = window.__sl.S, x = JSON.parse(h); if (x.key) s.keys.openai = x.key; else delete s.keys.openai;
      if (x.model) s.imageModel = x.model; else delete s.imageModel; if (x.models) s.imageModels = x.models; else delete s.imageModels; window.__sl.saveSettings(); }, had);
  }
});

// IMPROVE4 note 18 (c5): + › Create › Image model, when OpenAI cannot be asked for the image models of the key, says why in
// the words of a reply without its Retry (chat/api.js explain, withoutRetry), never the browser's 'Failed to fetch' nor
// OpenAI's own text, which holds a piece of the key; a list left empty says the models could not be loaded. Seen failing
// before the cure: 'Failed to fetch', and 'Incorrect API key provided: sk-test-****…' (the probe errors/p4 of the review
// of a8a7e0b).
test('+ › Create › Image model says why the image models could not be loaded, without a piece of the key', async () => {
  const had = await S(() => { const s = window.__sl.S; return JSON.stringify({ key: s.keys.openai || null, model: s.imageModel || null, models: s.imageModels || null }); });
  const piece = 'sk-' + 'test-****' + 'WXYZ';
  // The models address of OpenAI, as the page asks it (lib.js sends api.openai.com on to the pretend OpenAI).
  const MODELS = u => (u.hostname === 'api.openai.com' && u.pathname === '/v1/models') || /\/openai\/v1\/models$/.test(u.pathname);
  const ANSWERS = [
    ['no connection', r => r.abort('connectionrefused'),
      'Could not reach api.openai.com. Check your internet connection. If the connection is fine, OpenAI may be refusing requests that come straight from a browser page.'],
    ['the key refused', r => r.fulfill({ status: 401, contentType: 'application/json', body: JSON.stringify({ error: { message: `Incorrect API key provided: ${piece}. You can find your API key at https://platform.openai.com/account/api-keys.`, type: 'invalid_request_error', code: 'invalid_api_key' } }) }),
      'The OpenAI key was rejected. Check the key in Settings.']];
  try {
    await S(() => { const s = window.__sl.S; s.keys.openai = 'sk-' + 'test-openai'; delete s.imageModel; delete s.imageModels; window.__sl.saveSettings(); });
    for (const [what, answer, want] of ANSWERS) {
      await page.route(MODELS, answer);
      try {
        await closeAll();
        await page.evaluate(() => { const t = document.getElementById('toast'); t.classList.remove('is-on'); t.textContent = ''; });
        await page.click('#attach'); await lineOf('Create').click(); await lineOf('Image model').click();
        await page.waitForFunction(() => document.getElementById('toast').classList.contains('is-on') && document.getElementById('toast').textContent, null, { timeout: 10000 });
        const said = await page.evaluate(() => document.getElementById('toast').textContent);
        assert.equal(said, want, what);
        assert.ok(!said.includes('Failed to fetch') && !said.includes('WXYZ'), what);
        await page.waitForSelector('.menu .menu-note');
        assert.deepEqual(await page.$$eval('.menu .menu-note', ns => ns.map(n => n.textContent)), ['The image models could not be loaded.'], what);
      } finally { await page.unroute(MODELS, answer); await closeAll(); }
    }
  } finally {
    await S(h => { const s = window.__sl.S, x = JSON.parse(h); if (x.key) s.keys.openai = x.key; else delete s.keys.openai;
      if (x.model) s.imageModel = x.model; else delete s.imageModel; if (x.models) s.imageModels = x.models; else delete s.imageModels; window.__sl.saveSettings(); }, had);
  }
});

// The fix round of IMPROVE4 step 5 (the checkers' findings on the image models): Settings › Tools › Pictures, the same
// choice as + › Create › Image model, says under its select why the models could not be loaded in the words of that menu
// (chat/api.js explain, without its Retry), never OpenAI's own text, which holds a piece of the key, nor the browser's
// 'Failed to fetch'; an answer that is no JSON (a page of a captive portal) says OpenAI did not answer properly, and
// OpenAI that does not answer within 20 seconds says so, in both places, where the menu waited for ever. An account whose
// list has no image model says so in the menu's note too, as the key is already there. Seen failing before the cure:
// 'Incorrect API key provided: sk-test-****…', 'Failed to fetch', 'Unexpected token …' under the select and in the toast,
// nothing at all for an OpenAI that never answers, and 'The best model is picked automatically when you add a key.'
// (the probes c2 and c3 of check-person and p3 of check-server-and-privacy).
test('Tools › Pictures and + › Create › Image model say in the same words why the image models could not be loaded', async () => {
  const had = await S(() => { const s = window.__sl.S; return JSON.stringify({ key: s.keys.openai || null, model: s.imageModel || null, models: s.imageModels || null }); });
  const piece = 'sk-' + 'test-****' + 'WXYZ';
  const MODELS = u => (u.hostname === 'api.openai.com' && u.pathname === '/v1/models') || /\/openai\/v1\/models$/.test(u.pathname);
  // The 20 seconds the page gives OpenAI are made short here (as mask-plan-agents.test.js does with its own waits); the
  // page's own time is read back to see that it asked for 20 seconds.
  await S(() => { const t = AbortSignal.timeout; window.__asked = []; AbortSignal.timeout = Object.assign(ms => { window.__asked.push(ms); return t.call(AbortSignal, ms === 20000 ? 400 : ms); }, { real: t }); });
  const late = r => new Promise(ok => setTimeout(ok, 3000)).then(() => r.fulfill({ json: { data: [] } })).catch(() => {});
  const CASES = [
    ['the key refused', r => r.fulfill({ status: 401, contentType: 'application/json', body: JSON.stringify({ error: { message: `Incorrect API key provided: ${piece}. You can find your API key at https://platform.openai.com/account/api-keys.`, type: 'invalid_request_error', code: 'invalid_api_key' } }) }),
      'The OpenAI key was rejected. Check the key in Settings.'],
    ['no connection', r => r.abort('connectionrefused'),
      'Could not reach api.openai.com. Check your internet connection. If the connection is fine, OpenAI may be refusing requests that come straight from a browser page.'],
    ['a page that is no JSON', r => r.fulfill({ status: 200, contentType: 'text/html', body: '<html><body>Sign in to the network of this hotel</body></html>' }),
      'OpenAI did not answer properly. Try again in a moment.'],
    ['no answer in time', late, 'OpenAI did not answer in time. Try again in a moment.']];
  try {
    let n = 0;
    for (const [what, answer, want] of CASES) {
      await page.route(MODELS, answer);
      try {
        // A key of its own each time: the page asks once per key.
        await S(k => { const s = window.__sl.S; s.keys.openai = k; delete s.imageModel; delete s.imageModels; window.__sl.saveSettings(); }, 'sk-' + 'test-pictures-' + (++n));
        await settingsPage('tools', '#picModel');
        await page.waitForFunction(() => document.getElementById('picStatus').textContent !== '', null, { timeout: 10000 });
        const under = await page.textContent('#picStatus');
        assert.equal(under, want, 'under the select: ' + what);
        await closeSettings();
        await closeAll();
        await page.evaluate(() => { const t = document.getElementById('toast'); t.classList.remove('is-on'); t.textContent = ''; });
        await page.click('#attach'); await lineOf('Create').click(); await lineOf('Image model').click();
        await page.waitForFunction(() => document.getElementById('toast').classList.contains('is-on') && document.getElementById('toast').textContent, null, { timeout: 10000 });
        assert.equal(await page.evaluate(() => document.getElementById('toast').textContent), want, 'the toast: ' + what);
        await page.waitForSelector('.menu .menu-note');
        assert.deepEqual(await page.$$eval('.menu .menu-note', ns => ns.map(x => x.textContent)), ['The image models could not be loaded.'], what);
        for (const said of [under, want]) assert.ok(!said.includes('WXYZ') && !said.includes('Failed to fetch') && !said.includes('Unexpected token'), what);
      } finally { await page.unroute(MODELS, answer); await closeAll(); await closeSettings(); }
    }
    assert.ok(await S(() => window.__asked.includes(20000)), 'the page gives OpenAI 20 seconds');
    // An account whose list holds no image model (the pretend OpenAI lists none): the note says there is none to choose.
    await S(() => { const s = window.__sl.S; s.keys.openai = 'sk-' + 'test-openai'; delete s.imageModel; delete s.imageModels; window.__sl.saveSettings(); });
    await page.evaluate(() => { const t = document.getElementById('toast'); t.classList.remove('is-on'); t.textContent = ''; });
    await page.click('#attach'); await lineOf('Create').click(); await lineOf('Image model').click();
    await page.waitForSelector('.menu .menu-note');
    assert.deepEqual(await page.$$eval('.menu .menu-note', ns => ns.map(x => x.textContent)), ['No image model to choose from with this key.']);
    assert.equal(await page.evaluate(() => document.getElementById('toast').textContent), 'Your OpenAI account has no image model available.');
  } finally {
    await closeAll();
    await S(() => { if (AbortSignal.timeout.real) AbortSignal.timeout = AbortSignal.timeout.real; });
    await S(h => { const s = window.__sl.S, x = JSON.parse(h); if (x.key) s.keys.openai = x.key; else delete s.keys.openai;
      if (x.model) s.imageModel = x.model; else delete s.imageModel; if (x.models) s.imageModels = x.models; else delete s.imageModels; window.__sl.saveSettings(); }, had);
  }
});

// IMPROVE5 step 3, the fix round of note (13) (errors-3 of the review of 1b71d6a, as the checkers found it): a picture of a
// reply that OpenAI refuses with a 400 says that OpenAI refused it, in OpenAI's words, and never tells the person to
// change a message or remove an attachment: Sleutel wrote the description, and the block has neither. A 400 about the
// account (its billing limit) says to check the account. Its own button stays Try again. Seen failing before the cure:
// 'OpenAI refused this message (error 400): Your request was rejected as a result of our safety system. … Change the
// message or remove an attachment.' (the probe own-a of the person checker and image-400 of the server-and-privacy
// checker saw the same).
test('a picture OpenAI refuses with a 400 says OpenAI refused it, in its words, without advice about a message', async () => {
  const had = await S(() => { const s = window.__sl.S; return JSON.stringify({ key: s.keys.openai || null, model: s.imageModel || null, models: s.imageModels || null }); });
  const SAFETY = 'Your request was rejected as a result of our safety system. Your prompt may contain text that is not allowed by our safety system.';
  const CASES = [
    [{ message: SAFETY, type: 'user_error', param: null, code: 'content_policy_violation' }, 'A green door in a white wall', `OpenAI refused it (error 400): ${SAFETY}`],
    [{ message: 'Billing hard limit has been reached', type: 'invalid_request_error', param: null, code: 'billing_hard_limit_reached' }, 'A red door in a grey wall',
      'OpenAI refused this for your account (error 400): Billing hard limit has been reached. Check your OpenAI account.']];
  let error = null;
  const refuse = r => r.fulfill({ status: 400, contentType: 'application/json', body: JSON.stringify({ error }) });
  await page.route('**/images/generations', refuse);
  const ids = [];
  try {
    await S(() => { const s = window.__sl.S; s.keys.openai = 'sk-test-openai'; s.imageModel = 'gpt-image-1'; s.imageModels = ['gpt-image-1']; window.__sl.saveSettings(); });
    for (const [given, prompt, want] of CASES) {
      error = given;
      ids.push(await chatWith('Here it is.\n\n' + FENCE + 'image\n' + prompt + '\n' + FENCE));
      await page.waitForSelector('.vis-err');
      const said = await page.locator('.vis-err').innerText();
      assert.equal(said, want, given.code);
      assert.doesNotMatch(said, /message|attachment/, given.code);
      assert.deepEqual(await page.locator('.vis-image .code-tools button').allInnerTexts(), ['Description', 'Try again'], given.code);
    }
  } finally {
    await page.unroute('**/images/generations', refuse);
    for (const id of ids) await dropChat(id);
    await S(h => { const s = window.__sl.S, x = JSON.parse(h); if (x.key) s.keys.openai = x.key; else delete s.keys.openai;
      if (x.model) s.imageModel = x.model; else delete s.imageModel; if (x.models) s.imageModels = x.models; else delete s.imageModels; window.__sl.saveSettings(); }, had);
  }
});

// The policy of a preview refuses the pictures of pictures.example.org on purpose (a preview loads nothing from elsewhere).
test('the page logged no errors', () => { assert.deepEqual(ui.errors.filter(e => !/Failed to load resource|^(Refused to load|Loading) the image 'https:\/\/pictures\.example\.org\//.test(e)), []); });
