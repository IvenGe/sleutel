'use strict';
// The editor of an environment, opened from Settings › Computer: New, Edit, From a Git repository, Import of what Copy
// as JSON gave, Duplicate and Delete, and what each of them keeps.
// These tests need a sandbox runner, as the editor asks the server what its sandboxes can have:
//   SLEUTEL_RUNNER_URL=http://127.0.0.1:8788 SLEUTEL_RUNNER_TOKEN=... node --test test/ui/env-editor.test.js
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { stack, open, done, sleep } = require('./lib');
const probe = require('./sync-probe');

const skip = process.env.SLEUTEL_RUNNER_URL ? false : 'no sandbox runner (SLEUTEL_RUNNER_URL) to test against';
let app, ui, page;
before(async () => {
  if (skip) return;
  app = await stack(); ui = await open(app); page = ui.page;
  // What Copy as JSON puts on the clipboard is kept where the tests can read it.
  await page.evaluate(() => { window.__copied = []; navigator.clipboard.writeText = t => { window.__copied.push(t); return Promise.resolve(); }; });
});
after(async () => { if (ui) await ui.close(); if (app) await app.stop(); await done(); });
// A test that failed halfway leaves nothing open for the next one.
beforeEach(async () => {
  if (page) await page.evaluate(() => {
    if (document.getElementById('confirm').open) document.getElementById('cfNo').click();
    for (const id of ['editor', 'panel', 'settings']) { const d = document.getElementById(id); if (d.open) d.close(); }
  });
});

// Settings › Computer, with its list of environments.
async function computer() {
  await page.evaluate(() => window.__sl.openSettingsTab('computer'));
  await page.waitForSelector('#sbxNewEnv');
}
const row = name => page.locator('#setSandbox .pn-row').filter({ has: page.locator('b', { hasText: new RegExp(`^${name}$`) }) });
// Edit is under Options for the environment; New environment, From a Git repository and Import under + New.
async function edit(name) {
  await row(name).getByRole('button', { name: `Options for ${name}`, exact: true }).click();
  await page.getByRole('menuitem', { name: 'Edit', exact: true }).click();
  await page.waitForFunction(() => document.getElementById('editor').open && document.getElementById('edTitle').textContent === 'Edit environment');
}
async function foot(label) { await page.click('#sbxNewEnv'); await page.getByRole('menuitem', { name: label, exact: true }).click(); await page.waitForSelector('#editor[open]'); }
const closed = () => page.waitForFunction(() => !document.getElementById('editor').open);
const envs = () => page.evaluate(() => JSON.parse(JSON.stringify(window.__sl.S.sandbox.envs || [])));
const envNamed = async name => (await envs()).find(e => e.name === name);
// Every field of the editor by its id (without ed-), as the form shows it.
const form = () => page.evaluate(() => Object.fromEntries([...document.querySelectorAll('#edBody input[id^="ed-"], #edBody select[id^="ed-"], #edBody textarea[id^="ed-"]')]
  .map(n => [n.id.slice(3), n.type === 'checkbox' ? n.checked : n.value])));
// Opens the group of fields that is folded away (More: limits, start script and variables), where there is one.
const more = () => page.evaluate(() => { const f = document.querySelector('#edBody details'); if (f) f.open = true; });
// The messages the editor shows: under fields and in its line.
const problems = () => page.evaluate(() => [...document.querySelectorAll('#edBody .ed-err, #edBody [role=alert]')].map(n => n.textContent).filter(Boolean));
const toast = re => page.waitForFunction(src => { const t = document.getElementById('toast'); return t.classList.contains('is-on') && new RegExp(src).test(t.textContent); }, re.source);
const isOpen = id => page.evaluate(x => document.getElementById(x).open, id);
const focused = () => page.evaluate(() => document.activeElement && document.activeElement.id);
const question = () => page.evaluate(() => ({ title: document.getElementById('cfTitle').textContent, text: document.getElementById('cfText').textContent,
  yes: document.getElementById('cfYes').textContent, no: document.getElementById('cfNo').textContent }));
// What has the focus: a button by its name (Options for ARTEX), or with the name of the environment of its row, or a
// field by its id.
const focusOn = () => page.evaluate(() => {
  const a = document.activeElement, r = a && a.closest('.pn-row');
  return !a || a === document.body ? 'nothing' : a.getAttribute('aria-label') || a.id || a.textContent + (r ? ' of ' + r.querySelector('b').textContent : '');
});
// Settings draws its page again when the editor closes: the focus has to be where it should once that is done.
async function focusStays(want) {
  await page.waitForFunction(w => { const a = document.activeElement, r = a && a.closest('.pn-row'); return !!a && (a.getAttribute('aria-label') || a.textContent + (r ? ' of ' + r.querySelector('b').textContent : '')) === w; }, want);
  await sleep(400);
  assert.equal(await focusOn(), want);
}
// An environment as it is saved, put in the list directly.
async function seed(env) {
  await page.evaluate(x => { const sl = window.__sl; sl.S.sandbox.envs = [...(sl.S.sandbox.envs || []).filter(e => e.id !== x.id), x]; sl.saveSettings(); return sl.refreshPart('setSandbox'); }, env);
}
// The note at the top of a form that Sleutel filled in (from a Git repository, an import), and where it stands.
const filledIn = () => page.evaluate(() => { const n = document.getElementById('edf-hFrom'); return n && { first: n === document.getElementById('edForm').firstElementChild, text: n.textContent, link: n.querySelector('a').textContent }; });
const FILLED_IN = { first: true, text: 'Sleutel filled this in. Read the setup script before you create it: it runs on your server. Show setup script', link: 'Show setup script' };
const QUARRY = { id: 'equarry', name: 'Quarry', image: 'dev', apt: ['ffmpeg'], pip: ['polars', 'duckdb==1.1.3'], npm: [], workdir: '/workspace/quarry', scope: 'shared', storage: 'disk',
  net: 'limited', registries: true, hosts: ['api.example.com', '*.example.org:8443'], memMb: 1536, cpus: 1.5, pids: 400, diskMb: 4096, idleMin: 45,
  setup: 'git clone https://example.com/quarry /workspace/quarry\ncd /workspace/quarry && npm ci', start: 'echo started', vars: { MODE: 'test', LEVEL: '2' },
  approve: 'always', notes: 'The project is in /workspace/quarry.' };

test('New saves every field', { skip }, async () => {
  await computer(); await foot('New environment');
  assert.equal(await page.textContent('#edTitle'), 'New environment');
  assert.equal(await page.textContent('#edSave'), 'Create environment');
  assert.ok(await page.isHidden('#edDelete'));
  const fresh = await form();
  assert.deepEqual([fresh.name, fresh.image, fresh.scope, fresh.storage, fresh.net, fresh.registries, fresh.approve, fresh.vars, fresh.setup], ['', 'base', 'chat', 'ram', 'none', true, '', '', '']);
  await page.fill('#ed-name', 'Garden website');
  await page.selectOption('#ed-image', 'dev');
  await page.fill('#ed-apt', 'ffmpeg graphviz'); await page.fill('#ed-pip', 'polars, duckdb==1.1.3 polars'); await page.fill('#ed-npm', 'typescript');
  await page.fill('#ed-workdir', '/workspace/garden/');
  await page.selectOption('#ed-storage', 'disk'); await page.fill('#ed-diskMb', '3072');
  await page.selectOption('#ed-net', 'limited'); await page.uncheck('#ed-registries'); await page.fill('#ed-hosts', 'api.example.com\nhttps://*.example.org/');
  await page.fill('#ed-setup', 'git clone https://example.com/garden /workspace/garden');
  await page.selectOption('#ed-approve', 'risky'); await page.fill('#ed-notes', 'Run the tests with npm test.');
  await more();
  await page.fill('#ed-memMb', '1024'); await page.fill('#ed-cpus', '1.6'); await page.fill('#ed-pids', '300'); await page.fill('#ed-idleMin', '30');
  await page.fill('#ed-start', 'echo started'); await page.fill('#ed-vars', 'MODE=test\n# a comment\nLEVEL=2');
  await page.click('#edSave'); await closed();
  await toast(/^Environment saved\. Its extra packages are installed when the first command runs\.$/);
  const { id, ...saved } = await envNamed('Garden website');
  assert.match(id, /^e\w+$/);
  assert.deepEqual(saved, { name: 'Garden website', image: 'dev', apt: ['ffmpeg', 'graphviz'], pip: ['polars', 'duckdb==1.1.3'], npm: ['typescript'], workdir: '/workspace/garden',
    scope: 'chat', storage: 'disk', net: 'limited', registries: false, hosts: ['api.example.com', '*.example.org'], memMb: 1024, cpus: 1.5, pids: 300, diskMb: 3072, idleMin: 30,
    setup: 'git clone https://example.com/garden /workspace/garden', start: 'echo started', vars: { MODE: 'test', LEVEL: '2' }, approve: 'risky', notes: 'Run the tests with npm test.' });
  await row('Garden website').waitFor();
});

test('Edit shows the saved values', { skip }, async () => {
  await computer(); await seed(QUARRY); await edit('Quarry');
  assert.equal(await page.textContent('#edSave'), 'Save environment');
  assert.ok(await page.isVisible('#edDelete'));
  assert.deepEqual(await form(), { name: 'Quarry', image: 'dev', apt: 'ffmpeg', pip: 'polars duckdb==1.1.3', npm: '', workdir: '/workspace/quarry', scope: 'shared', storage: 'disk',
    diskMb: '4096', net: 'limited', registries: true, hosts: 'api.example.com\n*.example.org:8443', memMb: '1536', cpus: '1.5', pids: '400', idleMin: '45',
    setup: QUARRY.setup, start: 'echo started', vars: 'MODE=test\nLEVEL=2', approve: 'always', allow: '', notes: 'The project is in /workspace/quarry.' });
  assert.deepEqual(await page.$$eval('#edBody .ed-acts button', b => b.map(x => x.textContent)), ['Duplicate', 'Copy as JSON', 'Terminal']);
  // Saved without a change, it stays as it was.
  await page.click('#edSave'); await closed();
  assert.deepEqual(await envNamed('Quarry'), QUARRY);
});

test('From a Git repository proposes a setup script and says where it came from', { skip }, async () => {
  await computer(); await foot('From a Git repository');
  assert.equal(await page.textContent('#edTitle'), 'Environment from a Git repository');
  assert.equal(await page.textContent('#edSave'), 'Continue');
  await page.fill('#ed-url', 'github.com/owner/project'); await page.click('#edSave');
  assert.deepEqual(await problems(), ['Give the https address of the repository, such as https://github.com/owner/project, without a name or password in it.']);
  await page.fill('#ed-url', 'https://github.com/owner/project.git'); await page.fill('#ed-branch', 'main'); await page.click('#edSave');
  await page.waitForFunction(() => document.getElementById('editor').open && document.getElementById('edSave').textContent === 'Create environment');
  const f = await form();
  assert.equal(f.name, 'project'); assert.equal(f.image, 'dev'); assert.equal(f.workdir, '/workspace/project');
  assert.deepEqual([f.scope, f.storage, f.net, f.registries, f.hosts], ['shared', 'disk', 'limited', true, '']);
  assert.match(f.setup, /^# Runs once, when the workspace of this environment is made\./);
  assert.match(f.setup, /\n\[ -d \/workspace\/project\/\.git \] \|\| git clone --branch 'main' 'https:\/\/github\.com\/owner\/project\.git' \/workspace\/project\n/);
  assert.match(f.notes, /^The project https:\/\/github\.com\/owner\/project\.git \(main\) is checked out in \/workspace\/project, where your commands start\./);
  // Its title says where it came from, and its first note that Sleutel filled it in, with a way to the setup script.
  assert.equal(await page.textContent('#edTitle'), 'New environment from github.com/owner/project');
  assert.deepEqual(await filledIn(), FILLED_IN);
  await page.click('#edf-hFrom a');
  await page.waitForFunction(() => document.activeElement.id === 'ed-setup');
  assert.ok(await page.evaluate(() => { const r = document.getElementById('ed-setup').getBoundingClientRect(), b = document.getElementById('edBody').getBoundingClientRect(); return r.top >= b.top && r.top < b.bottom; }));
  await page.click('#edSave'); await closed();
  const saved = await envNamed('project');
  assert.equal(saved.setup, f.setup); assert.equal(saved.workdir, '/workspace/project');
});

test('Import of Copy as JSON round-trips', { skip }, async () => {
  await computer(); await seed(QUARRY); await edit('Quarry');
  await page.locator('#edBody .ed-acts button', { hasText: /^Copy as JSON$/ }).click();
  await toast(/^Copied as it was last saved\. Use “Import” to add it somewhere else\.$/);
  const json = await page.evaluate(() => window.__copied.pop());
  assert.equal(JSON.parse(json).sleutel, 'environment');
  await page.click('#edCancel'); await closed();
  await foot('Import');
  assert.equal(await page.textContent('#edTitle'), 'Import an environment');
  await page.fill('#ed-json', 'not json'); await page.click('#edSave');
  assert.equal((await problems()).length, 1);
  await page.fill('#ed-json', json); await page.click('#edSave');
  await page.waitForFunction(() => document.getElementById('editor').open && document.getElementById('edSave').textContent === 'Create environment');
  assert.equal(await page.inputValue('#ed-name'), 'Quarry 2');
  assert.equal(await page.textContent('#edTitle'), 'Imported environment');
  // The note also says when it asks before a command: always, as the file says, which is stricter than the default.
  assert.deepEqual(await filledIn(), { ...FILLED_IN, text: FILLED_IN.text.replace(' Show setup script', ' It asks you before every command. Show setup script') });
  await page.click('#edSave'); await closed();
  const { id, name, ...copy } = await envNamed('Quarry 2'), { id: was, name: before, ...orig } = QUARRY;
  assert.notEqual(id, was); assert.equal(name, 'Quarry 2'); assert.equal(before, 'Quarry');
  assert.deepEqual(copy, orig);
});

test('Duplicate makes “ARTEX copy”', { skip }, async () => {
  await computer(); await edit('ARTEX');
  const count = (await envs()).length;
  await page.locator('#edBody .ed-acts button', { hasText: /^Duplicate$/ }).click();
  await closed();
  await toast(/^“ARTEX copy” was added, with a workspace of its own$/);
  const all = await envs(), { id, name, ...copy } = all.find(e => e.name === 'ARTEX copy'), { id: was, name: before, ...orig } = all.find(e => e.name === 'ARTEX');
  assert.equal(all.length, count + 1); assert.notEqual(id, was);
  assert.deepEqual(copy, orig);
  await row('ARTEX copy').waitFor();
});

test('saving without a name puts the message under Name and focuses it', { skip }, async () => {
  await computer(); await foot('New environment');
  await page.click('#edSave');
  assert.deepEqual(await page.evaluate(() => {
    const n = document.getElementById('ed-name'), p = document.getElementById('ed-name-err');
    return { text: p && p.textContent, under: !!p && p.previousElementSibling === n, invalid: n.getAttribute('aria-invalid'), described: n.getAttribute('aria-describedby') };
  }), { text: 'Give the environment a name.', under: true, invalid: 'true', described: 'ed-name-err' });
  assert.equal(await focused(), 'ed-name');
  assert.deepEqual(await problems(), ['Give the environment a name.']);            // under Name, and nowhere else
  assert.equal(await isOpen('editor'), true);
  // The other checks say it under their own fields; one in the fold opens it.
  await page.fill('#ed-name', 'artex'); await page.click('#edSave');
  assert.deepEqual(await problems(), ['Another environment already has this name.']);
  assert.equal(await focused(), 'ed-name');
  await page.fill('#ed-name', 'Stable');
  await page.evaluate(() => { document.getElementById('ed-vars').value = 'not a variable'; });
  assert.equal(await page.evaluate(() => document.getElementById('edf-more').open), false);
  await page.click('#edSave');
  assert.equal(await page.evaluate(() => document.getElementById('edf-more').open), true);
  assert.equal(await page.textContent('#ed-vars-err'), '“not a variable” is not a variable. Write one per line, as NAME=value.');
  assert.equal(await focused(), 'ed-vars');
  await page.fill('#ed-vars', 'MODE=test');
  await page.selectOption('#ed-net', 'limited'); await page.uncheck('#ed-registries'); await page.click('#edSave');
  assert.equal(await page.textContent('#ed-hosts-err'), 'List at least one host or allow the package registries. For a sandbox that reaches nothing, pick “No network”.');
  assert.equal(await focused(), 'ed-hosts');
  await page.fill('#ed-hosts', '10.0.0.1'); await page.click('#edSave');
  assert.deepEqual(await problems(), ['“10.0.0.1” is not a host name. Write it like example.com or *.example.com.']);
  await page.fill('#ed-hosts', 'api.example.com'); await page.fill('#ed-workdir', '/etc'); await page.click('#edSave');
  assert.match(await page.textContent('#ed-workdir-err'), /^The start folder has to be \/workspace or a folder in it/);
  await page.fill('#ed-workdir', ''); await page.fill('#ed-pip', 'polars; rm'); await page.click('#edSave');
  assert.deepEqual(await problems(), ['“polars;” cannot be in the list of Python packages. Write names only, with a version if you like: polars or polars==1.9.0.']);
  assert.equal(await focused(), 'ed-pip');
  // What was typed is not kept when the question is answered Discard.
  await page.click('#edCancel'); await page.waitForSelector('#confirm[open]'); await page.click('#cfYes'); await closed();
  assert.equal(await envNamed('Stable'), undefined);
});

test('Cancel at Delete “ARTEX”? keeps the editor open with the typed name', { skip }, async () => {
  await computer(); await edit('ARTEX');
  await page.fill('#ed-name', 'ARTEX changed');
  await page.click('#edDelete'); await page.waitForSelector('#confirm[open]');
  assert.deepEqual(await question(), { title: 'Delete “ARTEX”?', text: 'Its sandboxes on the server are removed, with the files in its workspace. Chats that used it can no longer run commands until you pick another environment for them.',
    yes: 'Delete environment', no: 'Cancel' });
  await page.click('#cfNo'); await page.waitForFunction(() => !document.getElementById('confirm').open);
  assert.equal(await isOpen('editor'), true);
  assert.equal(await page.inputValue('#ed-name'), 'ARTEX changed');
  assert.equal(await focused(), 'edDelete');
  assert.ok(await envNamed('ARTEX'));
  // Delete environment closes the editor; once the server has removed its sandboxes, the list is drawn again (whatever
  // page of Settings holds it). The removal is held back here until the page is marked.
  let release = () => {};
  const held = new Promise(r => { release = r; });
  await page.route('**/api/sandbox/stop', async r => { await held; await r.continue(); });
  try {
    await page.click('#edDelete'); await page.waitForSelector('#confirm[open]'); await page.click('#cfYes');
    await closed();
    await toast(/^Environment deleted$/);
    assert.equal(await envNamed('ARTEX'), undefined);
    assert.equal(await row('ARTEX').count(), 0);
    await sleep(300);                                              // Settings has drawn the page again for the close
    await page.evaluate(() => { document.querySelector('#sbxNewEnv').dataset.mark = 'drawn before the sandboxes were removed'; });
    release();
    await page.waitForFunction(() => !document.querySelector('#sbxNewEnv[data-mark]'), null, { timeout: 10000 });
  } finally { release(); await page.unroute('**/api/sandbox/stop'); }
  // The one that came with Sleutel can be added again, from + New.
  await page.click('#sbxNewEnv');
  await page.getByRole('menuitem', { name: 'Add ARTEX again', exact: true }).click();
  await toast(/^The ARTEX environment is back$/);
  await row('ARTEX').waitFor();
});

test('Terminal and Duplicate with unsaved changes say Save your changes first.', { skip }, async () => {
  await computer(); await edit('ARTEX');
  // They stand under the title, above the fields, with the line for their messages.
  assert.deepEqual(await page.evaluate(() => [...document.getElementById('edBody').children].map(n => n.tagName.toLowerCase() + (n.className ? '.' + n.className.split(' ')[0] : ''))),
    ['div.ed-acts', 'p.key-status', 'form']);
  const count = (await envs()).length, notes = (await envNamed('ARTEX')).notes;
  await page.fill('#ed-notes', 'Changed, not saved yet.');
  for (const act of ['Terminal', 'Duplicate']) {
    await page.evaluate(() => { document.querySelector('#edBody [role=alert]').textContent = ''; });
    await page.locator('#edBody .ed-acts button', { hasText: new RegExp(`^${act}$`) }).click();
    assert.equal(await page.textContent('#edBody [role=alert]'), 'Save your changes first.');
    assert.deepEqual([await isOpen('editor'), await isOpen('panel')], [true, false]);
  }
  assert.equal((await envs()).length, count);
  assert.equal(await page.inputValue('#ed-notes'), 'Changed, not saved yet.');
  // Copy as JSON copies the environment as it was saved, changes or not.
  await page.locator('#edBody .ed-acts button', { hasText: /^Copy as JSON$/ }).click();
  await toast(/^Copied as it was last saved\./);
  assert.equal(JSON.parse(await page.evaluate(() => window.__copied.pop())).notes, notes);
  // Typed back to what was saved, there is nothing to save, and Duplicate works.
  await page.fill('#ed-notes', notes);
  await page.locator('#edBody .ed-acts button', { hasText: /^Duplicate$/ }).click();
  await closed();
  assert.equal((await envs()).length, count + 1);
});

test('over Settings › Computer: Esc asks first, Esc on the question keeps both dialogs, and the focus goes back to Options for ARTEX', { skip }, async () => {
  const shown = () => page.evaluate(() => ({ settings: document.getElementById('settings').open, editor: document.getElementById('editor').open, question: document.getElementById('confirm').open }));
  await computer(); await edit('ARTEX');
  // Without a change Esc closes the editor at once, and the editor only.
  await page.keyboard.press('Escape'); await closed();
  assert.deepEqual(await shown(), { settings: true, editor: false, question: false });
  await focusStays('Options for ARTEX');
  // With one, Esc asks first; Esc on that question keeps the editor, with what was typed, and Settings under it.
  await edit('ARTEX');
  await page.fill('#ed-name', 'ARTEX changed');
  await page.keyboard.press('Escape'); await page.waitForSelector('#confirm[open]');
  assert.deepEqual(await question(), { title: 'Discard your changes?', text: 'What you typed in this dialog is lost.', yes: 'Discard', no: 'Keep editing' });
  await page.keyboard.press('Escape');
  await page.waitForFunction(() => !document.getElementById('confirm').open);
  assert.deepEqual(await shown(), { settings: true, editor: true, question: false });
  assert.equal(await page.inputValue('#ed-name'), 'ARTEX changed');
  assert.equal(await focused(), 'ed-name');
  // Discard closes the editor alone and keeps nothing; the focus is on Options for ARTEX again, where Edit was chosen.
  await page.keyboard.press('Escape'); await page.waitForSelector('#confirm[open]');
  await page.click('#cfYes'); await closed();
  assert.deepEqual(await shown(), { settings: true, editor: false, question: false });
  assert.ok(await envNamed('ARTEX'));
  await focusStays('Options for ARTEX');
  // After Save too, though the list was drawn again while the editor was open; and after New environment, on + New.
  await edit('ARTEX'); await page.click('#edSave'); await closed();
  await focusStays('Options for ARTEX');
  await foot('New environment'); await page.click('#edClose'); await closed();
  await focusStays('New environment');
  assert.deepEqual(await shown(), { settings: true, editor: false, question: false });
});

test('More: limits, start script and variables is folded away until one of them has a value or a message', { skip }, async () => {
  await computer(); await foot('New environment');
  const fold = () => page.evaluate(() => {
    const d = document.getElementById('edf-more');
    return { summary: d.querySelector('summary').textContent, open: d.open, last: d === document.getElementById('edForm').lastElementChild, fields: [...d.querySelectorAll('.field > label')].map(l => l.textContent) };
  });
  assert.deepEqual(await fold(), { summary: 'More: limits, start script and variables', open: false, last: true,
    fields: ['Memory, in MB', 'Processors', 'Processes at the same time', 'Minutes without use before it stops', 'Start script', 'Variables'] });
  assert.equal(await page.textContent('#edf-vars .help'), 'One per line. Every command sees them, and so does the model. A key here can be read by the model and is copied with Copy as JSON: only use a key you would give the model, ideally one with a spending limit. For a key, use a sandbox secret instead: Settings › Passwords & keys.');
  // The main fields keep their order, under these headings.
  assert.deepEqual(await page.evaluate(() => [...document.querySelectorAll('#edForm input[id^="ed-"], #edForm select[id^="ed-"], #edForm textarea[id^="ed-"]')].filter(n => !n.closest('details')).map(n => n.id.slice(3))),
    ['name', 'image', 'apt', 'pip', 'npm', 'workdir', 'scope', 'storage', 'diskMb', 'net', 'registries', 'hosts', 'setup', 'approve', 'allow', 'notes']);
  assert.deepEqual(await page.$$eval('#edForm .ed-sub', h => h.map(x => x.textContent)), ['What a sandbox starts with', 'Sandboxes and their files', 'Network', 'Setup', 'In a chat']);
  await page.click('#edf-more summary');
  assert.equal((await fold()).open, true);
  await page.click('#edCancel'); await closed();
  // ARTEX has limits, a start script and variables of its own: there it is open from the start.
  await edit('ARTEX');
  assert.equal((await fold()).open, true);
  await page.click('#edCancel'); await closed();
  // The focus goes back to Options for ARTEX a moment after the editor closed: the next test opens Settings at a
  // control of its own, and a return that came after it would take the focus from there.
  await page.waitForFunction(() => document.activeElement && document.activeElement.id === 'sbxOpts-artex');
});

// A sync that brings the settings from the server as objects of their own: the page sends what it has, another device
// changes a harmless field of the environment (the server of Release 1 brings no echo of what this page sent itself),
// and the page pulls; it is tried again while sync is still busy with a pull of its own (Settings asks for one when it
// opens). Says whether the environment is a new object then (test/ui/sync-probe.js anew).
const syncRound = (id = 'artex') => probe.anew(app, ui, { list: 'sandbox.envs', id });
// The list is not drawn again while the focus is in it (as after When to ask… of a question, which opens Settings at the
// choice of when to ask), and an editor stays open over it: both find the environment by its id when they act.
test('after the settings came back from the server, Save, Copy as JSON and Delete reach the environment', { skip }, async () => {
  await page.evaluate(() => window.__sl.openSettingsAt('sbxApprove'));
  await page.waitForFunction(() => document.activeElement && document.activeElement.id === 'sbxApprove');
  assert.equal(await syncRound(), true, 'the settings came back from the server');
  await edit('ARTEX');
  await page.fill('#ed-notes', 'Kept after a sync.');
  await page.click('#edSave');
  assert.deepEqual(await problems(), []);
  await closed();
  await toast(/^Environment saved$/);
  assert.equal((await envNamed('ARTEX')).notes, 'Kept after a sync.');
  // With the editor open: what another device changed comes with the sync, and Copy as JSON copies it as it is saved now.
  await edit('ARTEX');
  assert.equal(await syncRound(), true, 'the settings came back from the server');
  await page.evaluate(() => { const sl = window.__sl; sl.S.sandbox.envs.find(e => e.id === 'artex').notes = 'Changed on another device.'; sl.saveSettings(); });
  await page.locator('#edBody .ed-acts button', { hasText: /^Copy as JSON$/ }).click();
  await toast(/^Copied as it was last saved\./);
  assert.equal(JSON.parse(await page.evaluate(() => window.__copied.pop())).notes, 'Changed on another device.');
  await page.click('#edDelete'); await page.waitForSelector('#confirm[open]'); await page.click('#cfYes');
  await closed();
  await toast(/^Environment deleted$/);
  assert.equal(await envNamed('ARTEX'), undefined);
  assert.equal(await row('ARTEX').count(), 0);
  await page.click('#sbxNewEnv');
  await page.getByRole('menuitem', { name: 'Add ARTEX again', exact: true }).click();
  await row('ARTEX').waitFor();
});

test('after the settings came back from the server, Terminal of the list and of the editor runs in the environment as it is saved now', { skip }, async () => {
  // The command is answered here, in place of the server: what matters is the environment it goes with.
  const sent = [], input = '#panel .term-in input';
  await page.route('**/api/sandbox/run', r => { sent.push(r.request().postDataJSON()); return r.fulfill({ contentType: 'application/json', body: JSON.stringify({ exit: 0, stdout: 'ok\n', stderr: '' }) }); });
  const net = async () => {
    await page.waitForSelector(input);
    await page.fill(input, 'true'); await page.press(input, 'Enter');
    await page.waitForFunction(() => /\$ true\nok\n$/.test(document.querySelector('#pnBody .term-out').textContent));
    return sent.pop().env.net;
  };
  const changeElsewhere = to => page.evaluate(n => { const sl = window.__sl; sl.S.sandbox.envs.find(e => e.id === 'artex').net = n; sl.saveSettings(); }, to);
  try {
    // Another device turned the network of ARTEX off: the sync brings it, and the list, which has the focus, is not drawn again.
    await page.evaluate(() => window.__sl.openSettingsAt('sbxApprove'));
    await page.waitForFunction(() => document.activeElement && document.activeElement.id === 'sbxApprove');
    assert.equal(await syncRound(), true, 'the settings came back from the server');
    await changeElsewhere('none');
    await row('ARTEX').getByRole('button', { name: 'Options for ARTEX', exact: true }).click();
    await page.getByRole('menuitem', { name: 'Terminal', exact: true }).click();
    assert.equal(await net(), 'none');
    await page.click('#pnClose');
    // With the editor open while that happens.
    await computer(); await edit('ARTEX');
    assert.equal(await syncRound(), true, 'the settings came back from the server');
    await changeElsewhere('limited');
    await page.locator('#edBody .ed-acts button', { hasText: /^Terminal$/ }).click();
    await closed();
    assert.equal(await net(), 'limited');
    await page.click('#pnClose');
  } finally { await page.unroute('**/api/sandbox/run'); }
});

test('Save of an environment that was deleted while the editor was open says so, and adds nothing', { skip }, async () => {
  await computer(); await edit('ARTEX');
  // Deleted on another device, say: the sync brings the settings without it.
  await page.evaluate(() => { const sl = window.__sl; sl.S.sandbox.envs = sl.S.sandbox.envs.filter(e => e.id !== 'artex'); sl.saveSettings(); });
  await page.fill('#ed-notes', 'Typed after it was deleted.');
  await page.click('#edSave');
  assert.deepEqual(await problems(), ['This environment was deleted meanwhile. Copy what you need with Copy as JSON, then make it again.']);
  assert.equal(await isOpen('editor'), true);
  assert.equal(await envNamed('ARTEX'), undefined);
  // Copy as JSON still has it, as it was last saved.
  await page.locator('#edBody .ed-acts button', { hasText: /^Copy as JSON$/ }).click();
  await toast(/^Copied as it was last saved\./);
  assert.equal(JSON.parse(await page.evaluate(() => window.__copied.pop())).name, 'ARTEX');
  await page.click('#edCancel'); await page.waitForSelector('#confirm[open]'); await page.click('#cfYes'); await closed();
  assert.equal(await envNamed('ARTEX'), undefined);
  await page.click('#sbxNewEnv');
  await page.getByRole('menuitem', { name: 'Add ARTEX again', exact: true }).click();
  await row('ARTEX').waitFor();
});

// An environment for the tests of a terminal that stays open while another device changes or deletes its environment.
const GARDEN = { id: 'egarden', name: 'Garden', image: 'base', scope: 'chat', storage: 'ram', net: 'open', hosts: [], vars: {}, notes: '', approve: '', setup: '', start: '' };
const deleteGarden = () => page.evaluate(() => { const sl = window.__sl; sl.S.sandbox.envs = sl.S.sandbox.envs.filter(e => e.id !== 'egarden'); sl.saveSettings(); });
async function gardenTerminal() {
  await row('Garden').getByRole('button', { name: 'Options for Garden', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Terminal', exact: true }).click();
}
// The commands of the terminal are answered here, in place of the server. Gives the list of what was sent, each command
// with the environment that went with it.
async function answerCommands() {
  const sent = [];
  await page.route('**/api/sandbox/run', r => { sent.push(r.request().postDataJSON()); return r.fulfill({ contentType: 'application/json', body: JSON.stringify({ exit: 0, stdout: 'ok\n', stderr: '' }) }); });
  return sent;
}
// Types a command in the open terminal, and gives what the terminal printed under it.
async function typeIn(command) {
  const input = '#panel .term-in input', head = `$ ${command}\n`;
  await page.waitForSelector(input); await page.fill(input, command); await page.press(input, 'Enter');
  const under = h => { const t = document.querySelector('#pnBody .term-out').textContent, at = t.lastIndexOf(h); return at < 0 ? '' : t.slice(at + h.length); };
  await page.waitForFunction(under, head);
  return page.evaluate(under, head);
}

test('a terminal left open sends its next command with the environment as another device changed it meanwhile', { skip }, async () => {
  const sent = await answerCommands();
  try {
    await seed(GARDEN); await computer(); await gardenTerminal();
    assert.equal(await page.textContent('#pnTitle'), 'Terminal · Garden');
    assert.equal(await typeIn('echo first'), 'ok\n');
    assert.equal(sent.pop().env.net, 'open');
    // Another device takes the network of Garden away while the terminal stays open here: the sync brings the settings
    // back as objects of their own, with that change.
    assert.equal(await syncRound('egarden'), true, 'the settings came back from the server');
    await page.evaluate(() => { const sl = window.__sl; sl.S.sandbox.envs.find(e => e.id === 'egarden').net = 'none'; sl.saveSettings(); });
    assert.equal(await isOpen('panel'), true);
    assert.equal(await typeIn('echo second'), 'ok\n');
    assert.equal(sent.pop().env.net, 'none');
    await page.click('#pnClose');
  } finally { await page.unroute('**/api/sandbox/run'); await deleteGarden(); }
});

test('once another device deleted an environment, its open terminal, its row and its editor run nothing more in it and say so', { skip }, async () => {
  const sent = await answerCommands();
  try {
    // The terminal is open when the environment is deleted: the next command is not sent.
    await seed(GARDEN); await computer(); await gardenTerminal();
    assert.equal(await typeIn('echo before'), 'ok\n');
    assert.equal(sent.length, 1);
    await deleteGarden();
    assert.equal(await typeIn('echo after'), '[“Garden” was deleted meanwhile, so the command was not run]\n');
    assert.equal(await page.textContent('#pnTitle'), 'Terminal · Garden');
    assert.equal(await page.evaluate(() => document.activeElement === document.querySelector('#panel .term-in input')), true);
    await page.click('#pnClose');
    // Its row was drawn before: Terminal there opens nothing, and the focus stays on the row.
    await seed(GARDEN); await computer();
    await deleteGarden();
    await gardenTerminal();
    await toast(/^“Garden” was deleted meanwhile\.$/);
    assert.equal(await isOpen('panel'), false);
    assert.equal(await focusOn(), 'Options for Garden');
    // Its editor is open: Terminal there says so, as Save does, and the editor stays open for Copy as JSON.
    await seed(GARDEN); await computer(); await edit('Garden');
    await deleteGarden();
    await page.locator('#edBody .ed-acts button', { hasText: /^Terminal$/ }).click();
    assert.deepEqual(await problems(), ['This environment was deleted meanwhile. Copy what you need with Copy as JSON, then make it again.']);
    assert.deepEqual([await isOpen('editor'), await isOpen('panel')], [true, false]);
    await page.click('#edCancel'); await closed();
    await sleep(300);
    assert.equal(sent.length, 1, 'nothing more was sent');
  } finally { await page.unroute('**/api/sandbox/run'); await deleteGarden(); }
});

test('the page logged no errors', { skip }, () => { assert.deepEqual(ui.errors, []); });

// IMPROVE2 note 9 (errors-3): Delete environment while the stop of its sandboxes cannot reach the server. The page says
// that they could not be removed yet and sends the stop again when it reaches the server ('online', and every minute for
// an hour, as the stops of a private chat). After the test of the page's errors: the stop that could not go is a failed
// request in the console.
test('Delete environment whose stop cannot reach the server says so, and the stop goes again once the server can be reached', { skip }, async () => {
  const stops = [];
  const onRequest = r => { if (new URL(r.url()).pathname === '/api/sandbox/stop') stops.push(r.postDataJSON()); };
  const cut = r => r.abort('internetdisconnected');
  await page.route('**/api/sandbox/stop', cut);
  page.on('request', onRequest);
  try {
    await seed(GARDEN); await computer(); await edit('Garden');
    await page.click('#edDelete'); await page.waitForSelector('#confirm[open]'); await page.click('#cfYes');
    await closed();
    await toast(/^Environment deleted\. Its sandboxes on the server could not be removed yet; Sleutel tries again when it reaches the server\.$/);
    assert.equal(await envNamed('Garden'), undefined);
    assert.deepEqual(stops, [{ env: 'egarden', wipe: true }]);
    // The server can be reached again: the stop goes with the browser's 'online'.
    await page.unroute('**/api/sandbox/stop', cut);
    const answered = page.waitForResponse(r => new URL(r.url()).pathname === '/api/sandbox/stop', { timeout: 2000 });
    await page.evaluate(() => dispatchEvent(new Event('online')));
    const res = await answered;
    assert.equal(res.ok(), true);
    assert.deepEqual(stops, [{ env: 'egarden', wipe: true }, { env: 'egarden', wipe: true }]);
    // A delete whose stop reaches the server says what it said before.
    await seed(GARDEN); await computer(); await edit('Garden');
    await page.click('#edDelete'); await page.waitForSelector('#confirm[open]'); await page.click('#cfYes');
    await closed();
    await toast(/^Environment deleted$/);
    await sleep(1000);
    assert.equal(await page.evaluate(() => document.getElementById('toast').textContent), 'Environment deleted', 'no second toast');
    assert.equal(stops.length, 3);
  } finally { page.off('request', onRequest); await page.unroute('**/api/sandbox/stop', cut).catch(() => {}); await deleteGarden(); }
});

// An environment whose stop was kept can come back with the same id before the page reaches the server: ARTEX added
// again from + New (its id is always artex), or a restore. Its workspace is in use again, so the kept stop, which would
// wipe it, is dropped; the kept stop of an environment that stays deleted still goes.
test('the kept stop of a deleted environment is not sent once an environment of that id is back, and the others still go', { skip }, async () => {
  const stops = [];
  const onRequest = r => { if (new URL(r.url()).pathname === '/api/sandbox/stop') stops.push(r.postDataJSON()); };
  const cut = r => r.abort('internetdisconnected');
  const deleted = async name => {
    await computer(); await edit(name);
    await page.evaluate(() => { const t = document.getElementById('toast'); t.classList.remove('is-on'); t.textContent = ''; });
    await page.click('#edDelete'); await page.waitForSelector('#confirm[open]'); await page.click('#cfYes');
    await closed();
    await toast(/^Environment deleted\. Its sandboxes on the server could not be removed yet; Sleutel tries again when it reaches the server\.$/);
  };
  await page.route('**/api/sandbox/stop', cut);
  page.on('request', onRequest);
  try {
    await seed(GARDEN);
    await deleted('Garden');
    await deleted('ARTEX');
    assert.deepEqual(stops, [{ env: 'egarden', wipe: true }, { env: 'artex', wipe: true }]);
    // ARTEX comes back, with its id, while the server cannot be reached yet.
    await computer();
    await page.click('#sbxNewEnv');
    await page.getByRole('menuitem', { name: 'Add ARTEX again', exact: true }).click();
    await toast(/^The ARTEX environment is back$/);
    assert.equal((await envNamed('ARTEX')).id, 'artex');
    // The server can be reached again: only the stop of Garden goes.
    await page.unroute('**/api/sandbox/stop', cut);
    const answered = page.waitForResponse(r => new URL(r.url()).pathname === '/api/sandbox/stop', { timeout: 2000 });
    await page.evaluate(() => dispatchEvent(new Event('online')));
    assert.equal((await answered).ok(), true);
    await sleep(1000);
    assert.deepEqual(stops, [{ env: 'egarden', wipe: true }, { env: 'artex', wipe: true }, { env: 'egarden', wipe: true }]);
    // Nothing of it is kept: the next time the page is online again, no stop goes.
    await page.evaluate(() => dispatchEvent(new Event('online')));
    await sleep(500);
    assert.equal(stops.length, 3);
  } finally {
    page.off('request', onRequest); await page.unroute('**/api/sandbox/stop', cut).catch(() => {}); await deleteGarden();
    if (!(await envNamed('ARTEX'))) { await computer(); await page.click('#sbxNewEnv'); await page.getByRole('menuitem', { name: 'Add ARTEX again', exact: true }).click(); await row('ARTEX').waitFor(); }
  }
});

// IMPROVE3 note 12 (errors-9): New environment, Edit and From a Git repository ask the server what its sandboxes can have
// first. While its sandbox cannot say, the page says why: a server without a sandbox in the words Running now has for it,
// a sandbox that does not answer in those of Running now with when to try again, never that the Sleutel server could not
// be reached (it answered). A Sleutel of its own for each; neither needs a sandbox runner.
test('New environment, Edit and From a Git repository say why while the sandbox of the server is down', async () => {
  for (const [what, env, want] of [
    ['a server without a sandbox', { RUNNER_URL: '' }, 'This Sleutel server has no sandbox. Whoever runs the server can add it by running install.sh again.'],
    ['a sandbox that does not answer', { RUNNER_URL: 'http://127.0.0.1:1', RUNNER_TOKEN: 'nobody-there' }, 'The sandbox computer could not be reached. Try again in a moment.'],
  ]) {
    const own = await stack({ env }), tab = await open(own), p = tab.page;
    const said = async () => {
      await p.waitForFunction(() => document.getElementById('toast').classList.contains('is-on') && !!document.getElementById('toast').textContent, null, { timeout: 10000, polling: 50 });
      const t = await p.evaluate(() => document.getElementById('toast').textContent);
      await p.evaluate(() => { const t = document.getElementById('toast'); t.classList.remove('is-on'); t.textContent = ''; });
      return t;
    };
    try {
      await p.evaluate(() => { const sl = window.__sl; sl.seedEnvs(); sl.S.sandbox.envs.push({ id: 'edown', name: 'Down room', image: 'base', scope: 'chat', storage: 'ram', net: 'none' }); sl.saveSettings(); sl.openSettingsTab('computer'); });
      await p.waitForSelector('#sbxNewEnv');
      await p.click('#sbxNewEnv'); await p.getByRole('menuitem', { name: 'New environment', exact: true }).click();
      assert.equal(await said(), want, what + ': New environment');
      await p.locator('#setSandbox .pn-row').filter({ has: p.locator('b', { hasText: /^Down room$/ }) }).getByRole('button', { name: 'Options for Down room', exact: true }).click();
      await p.getByRole('menuitem', { name: 'Edit', exact: true }).click();
      assert.equal(await said(), want, what + ': Edit');
      await p.click('#sbxNewEnv'); await p.getByRole('menuitem', { name: 'From a Git repository', exact: true }).click();
      await p.waitForSelector('#editor[open] #ed-url');
      await p.fill('#ed-url', 'https://git.example.test/owner/project');
      await p.click('#edSave');
      assert.equal(await said(), want, what + ': From a Git repository');
      assert.equal(await p.evaluate(() => document.getElementById('editor').open), false, what + ': no editor opens');
      // The Sleutel server itself not reached, a sign-in to this site that ran out, or a page of nginx in the API's place:
      // the words of core/server.js. A sign-in is renewed in another tab (a reload would end a private chat that is open,
      // whose + menu has New environment too), and a 503 page of nginx is no server without a sandbox, which install.sh
      // would not help (both changed on purpose in the fix round of IMPROVE3 part 3).
      for (const [how, answer, words] of [['no answer', r => r.abort('connectionrefused'), 'The Sleutel server could not be reached. Try again in a moment.'],
        ['signed out', r => r.fulfill({ status: 302, headers: { location: 'http://localhost:9/cdn-cgi/access/login' }, body: '' }), 'You are signed out of this site. Open this site in another tab to sign in again.'],
        ['a 503 page of nginx', r => r.fulfill({ status: 503, contentType: 'text/html', body: '<html><head><title>503 Service Temporarily Unavailable</title></head><body><center><h1>503 Service Temporarily Unavailable</h1></center><hr><center>nginx</center></body></html>' }),
          'The Sleutel server did not answer properly (error 503). Try again in a moment.']]) {
        await p.route('**/api/sandbox/status', answer);
        await p.click('#sbxNewEnv'); await p.getByRole('menuitem', { name: 'New environment', exact: true }).click();
        assert.equal(await said(), words, `${what}, ${how}: New environment`);
        await p.unroute('**/api/sandbox/status');
      }
    } finally { await tab.close(); await own.stop(); }
  }
});
