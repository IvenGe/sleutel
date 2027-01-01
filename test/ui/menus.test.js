'use strict';
// The general parts of the screen and the lists that main.js hands them: the lines of the + menu, the pills above the
// message box, the / list, the pages of Settings and what is painted again when another chat is opened. Each test reads
// what the page shows and compares it with what the page showed before these parts were given their lists. The first test
// is about the settings of a brand-new browser, so it has to run first.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { stack, open, done } = require('./lib');
const probe = require('./sync-probe');

let app, ui, page;
before(async () => { app = await stack(); ui = await open(app); page = ui.page; });
after(async () => { if (ui) await ui.close(); if (app) await app.stop(); await done(); });

// The menu that is open, a line of text per row: '# Tools' for a heading, '= …' for the note under the menu, '! …' for the
// text above its lines, and for an item '{icon} label · sub [right] ✓', where the icon is named after its key in
// core/icons.js, '>' marks the arrow, and a switch ends in (on) or (off).
const menuLines = () => page.evaluate(async () => {
  const { I } = await import('/app/core/icons.js');
  const shape = html => { const t = document.createElement('template'); t.innerHTML = html; const s = t.content.querySelector('svg'); return s ? s.innerHTML : ''; };
  const icons = new Map(Object.entries(I).map(([k, v]) => [shape(typeof v === 'function' ? v() : v), k]));
  return [...document.querySelector('.menu').children].map(n => {
    if (n.classList.contains('menu-head')) return '# ' + n.textContent;
    if (n.classList.contains('menu-note')) return '= ' + n.textContent;
    if (n.classList.contains('menu-intro')) return '! ' + n.textContent;
    const label = n.querySelector('span'), sub = label.querySelector('.menu-sub'), icon = n.querySelector(':scope > svg'), right = n.querySelector('.right');
    const on = n.getAttribute('role') === 'menuitemcheckbox' ? ` (${n.getAttribute('aria-checked') === 'true' ? 'on' : 'off'})` : '';
    return [icon ? `{${icons.get(icon.innerHTML) || '?'}} ` : '', label.childNodes[0].textContent, sub ? ' · ' + sub.textContent : '',
      right ? ` [${right.textContent}${right.querySelector('svg') ? '>' : ''}]` : '', n.querySelector('.check') ? ' ✓' : '', on].join('');
  });
});
const closeAll = async () => { for (let i = 0; i < 4 && await page.evaluate(() => !!document.querySelector('.menu, dialog[open]')); i++) await page.keyboard.press('Escape'); };
const plusMenu = async () => { await closeAll(); await page.click('#attach'); await page.waitForSelector('.menu'); const lines = await menuLines(); await closeAll(); return lines; };
// The pills as 'text — title', with '(off)' in front of a pill that is greyed out.
const pills = () => page.evaluate(() => [...document.querySelectorAll('#modes .pill')].map(p => `${p.classList.contains('is-off') ? '(off) ' : ''}${p.querySelector('.pill-text').textContent} — ${p.title}`));
const slashList = async text => {
  await page.fill('#input', text); await page.waitForSelector('#slash:not([hidden])');
  return page.evaluate(() => [...document.querySelectorAll('#slash button')].map(b => `${b.querySelector('b').textContent} — ${b.querySelector('span').textContent}`));
};
// A command typed in the message box and chosen with Enter, also right after a dialog gave the focus back to the box.
const run = async command => { await page.fill('#input', command); await page.waitForSelector('#slash:not([hidden])'); await page.press('#input', 'Enter'); };
const S = (fn, arg) => ui.sl(fn, arg);
// The model names a new chat a moment after its first answer (chat/send.js), and that name would take the place of one
// that a test gives the chat before then. question: the first question of the open chat, which is its name until then.
const named = question => page.waitForFunction(first => { const sl = window.__sl, c = sl.current(); return !sl.S.autoTitle || (c.titled && c.title !== first); }, question.slice(0, 48));
const stillWriting = () => page.evaluate(() => document.querySelector('#send').getAttribute('aria-label') === 'Stop reply');

const KEYS = ['keys', 'localUrl', 'localKey', 'effort', 'effortOk', 'provider', 'name', 'theme', 'system', 'maxTokens', 'autoTitle', 'fileHint', 'model', 'models',
  'sideClosed', 'skills', 'connectors', 'saved', 'saveWeb', 'tierModels', 'memory', 'compare', 'readLinks', 'voice', 'spend', 'sandbox', 'prompts', 'mask', 'council'];
// The settings of the account this browser holds (core/storage.js): a page that opened before the sign-in keeps its own under the old name.
test('a new browser stores its settings with their keys in the same order as before, here and on the server', async () => {
  const got = await S(() => {
    const k = (a => a ? `sleutel.u.${a}.settings.v1` : 'sleutel.settings.v1')(localStorage.getItem('sleutel.account'));
    return { live: Object.keys(window.__sl.S), stored: Object.keys(JSON.parse(localStorage.getItem(k))) };
  });
  await S(() => window.__sl.sync.push());                  // the first round of a new browser sends its settings
  const onServer = await probe.settingsOnServer(app);      // read as a device of Release 1 reads it (test/ui/sync-probe.js)
  got.server = onServer ? Object.keys(onServer) : null;
  assert.deepEqual(got.live, KEYS);
  assert.deepEqual(got.stored, KEYS);
  // What each device keeps for itself stays on it (core/sync-rules.js syncedSettings): whether the sidebar is closed, the
  // efforts the models took and the lists of models it fetched.
  assert.deepEqual(got.server, KEYS.filter(k => !['sideClosed', 'effortOk', 'models'].includes(k)));
});

const PLUS_TOP = ['{clip} Add files or photos [Ctrl+U]', '{camera} Take a screenshot', '{spark} Create · Diagrams, presentations, images, charts and more [>]',
  '{slashIco} Prompts and commands · Use one, or type / in the box [>]'];
const PLUS_END = ['#  ', '{gear} Settings · Models and keys, memory, appearance, privacy'];
// A line that opens a menu has its arrow and says so (aria-haspopup), and the line of Settings says that it opens a
// dialog.
test('the + menu: its lines, group by group, before anything is switched on', async () => {
  assert.deepEqual(await plusMenu(), [...PLUS_TOP,
    '# Project',
    '{folder} Add to project [>]',
    '# Web',
    '{globe} Web search (off)',
    '{research} Research · Many searches, then a report with sources (off)',
    '{link} Read links · Pages you paste a link to are read for the model (on)',
    '# Tools',
    '{skill} Skills [>]',
    '{plug} Connectors [>]',
    '{terminal} Computer · Sleutel runs commands in an isolated Linux sandbox [>]',
    '# Modes',
    '{list} Work plan · Big tasks are split into steps and done one by one [>]',
    '{agents} Multi-agent · Several agents discuss, then one answer [>]',
    '{cols} Compare models · Other models answer the same question, under the reply [>]',
    '{leaf} Save tokens · Your local model answers first [>]',
    '{shield} Privacy mask · Cloud models see ⟦NAME-1⟧ instead of real names [>]',
    ...PLUS_END]);
  await page.click('#attach'); await page.waitForSelector('.menu');
  const kinds = await page.evaluate(() => [...document.querySelectorAll('.menu [role^="menuitem"]')].map(b => `${b.getAttribute('role')}${b.hasAttribute('aria-haspopup') ? ' ' + b.getAttribute('aria-haspopup') : ''}`));
  await closeAll();
  assert.deepEqual(kinds, ['menuitem', 'menuitem', 'menuitem menu', 'menuitem menu', 'menuitem menu', 'menuitemcheckbox', 'menuitemcheckbox', 'menuitemcheckbox',
    'menuitem menu', 'menuitem menu', 'menuitem menu', 'menuitem menu', 'menuitem menu', 'menuitem menu', 'menuitem menu', 'menuitem menu', 'menuitem dialog']);
});

test('a browser that cannot share its screen has no screenshot line in the + menu', async () => {
  await S(() => { navigator.mediaDevices.getDisplayMedia = undefined; });
  try { assert.deepEqual((await plusMenu()).slice(0, 3), [PLUS_TOP[0], PLUS_TOP[2], PLUS_TOP[3]]); }
  finally { await S(() => { delete navigator.mediaDevices.getDisplayMedia; }); }
  assert.equal((await plusMenu())[1], PLUS_TOP[1]);
});

test('the / list: the saved prompts first, then the commands in their order', async () => {
  const list = await slashList('/');
  await page.fill('#input', '');
  assert.deepEqual(list.slice(0, 7).map(x => x.split(' — ')[0]), ['/summarize', '/translate', '/email', '/improve', '/explain', '/review', '/minutes']);
  assert.deepEqual(list.slice(7), [
    '/new — start a new chat',
    '/prompts — manage your saved prompts',
    '/branch — copy this chat into a new one and continue there',
    '/shortcuts — show keyboard shortcuts',
    '/private — start a private chat',
    '/plan — turn Work plan on or off',
    '/agents — turn Multi-agent on or off',
    '/canvas — open the canvas',
    '/diagram — make a diagram',
    '/image — make an image',
    '/slides — make a presentation',
    '/costs — show what you spent',
    '/memory — what Sleutel remembers about you',
    '/compare — turn Compare models on or off',
    '/files — files of this project',
    '/tasks — scheduled tasks',
    '/share — share this chat with a link',
    '/computer — turn the sandbox computer on or off',
    '/environments — sandbox environments and what runs on the server',
    '/terminal — run commands yourself in the sandbox of this chat']);
});

// Picking a line: a command empties the message box and runs; a command that starts a request leaves that start in the
// box; a saved prompt asks for its words to fill in first and then goes into the box, which stays as it was when that form
// is closed without them.
test('picking a line of the / list: a command, the start of a request, a saved prompt with words to fill in', async () => {
  const box = () => page.evaluate(() => { const i = document.querySelector('#input');
    return { text: i.value, focus: document.activeElement === i, caretAtEnd: i.selectionStart === i.value.length && i.selectionEnd === i.value.length, send: document.querySelector('#send').getAttribute('aria-disabled') !== 'true' }; });      // an empty Send is marked aria-disabled, not disabled, since IMPROVE4 note 20 (on purpose)
  const form = () => page.evaluate(() => ({ title: document.querySelector('#edTitle').textContent, save: document.querySelector('#edSave').textContent,
    fields: [...document.querySelectorAll('#edBody .field')].map(f => `${f.querySelector('label').textContent}: ${f.querySelector('input, textarea').tagName.toLowerCase()}`) }));
  try {
    await closeAll(); await run('/shortcuts'); await page.waitForSelector('#panel[open]');
    assert.equal(await page.textContent('#pnTitle'), 'Keyboard shortcuts');
    assert.deepEqual(await box(), { text: '', focus: false, caretAtEnd: true, send: false });
    await closeAll(); await run('/image');
    assert.deepEqual(await box(), { text: 'Make an image of: ', focus: true, caretAtEnd: true, send: true });
    await page.fill('#input', ''); await run('/translate'); await page.waitForSelector('#editor[open]');
    assert.deepEqual(await form(), { title: '/translate', save: 'Put in the message box', fields: ['Language: input', 'Text: textarea'] });
    await page.click('#edCancel');
    assert.equal((await box()).text, '/translate');
    await page.fill('#input', ''); await run('/translate'); await page.waitForSelector('#editor[open]');
    await page.fill('#ed-language', 'Dutch'); await page.fill('#ed-text', 'Good morning'); await page.click('#edSave');
    await page.waitForFunction(() => document.activeElement === document.querySelector('#input'));
    const { caretAtEnd, ...filled } = await box();      // where the caret goes after the form is not asked here
    assert.deepEqual(filled, { text: 'Translate into Dutch. Keep the tone and the formatting:\n\nGood morning', focus: true, send: true }, `caret at the end: ${caretAtEnd}`);
  } finally { await page.fill('#input', ''); await closeAll(); }
});

test('Settings: the pages in their groups and what stands on each', async () => {
  await closeAll(); await page.click('#openSettings'); await page.waitForSelector('#settings[open]');
  const pages = [];
  for (const id of await page.evaluate(() => [...document.querySelectorAll('#setTabs .set-tab')].map(b => b.id))) {
    await page.click('#' + id);
    pages.push(await page.evaluate(async tab => {
      const { I } = await import('/app/core/icons.js');
      const shape = html => { const t = document.createElement('template'); t.innerHTML = html; const s = t.content.querySelector('svg'); return s ? s.innerHTML : ''; };
      const icons = new Map(Object.entries(I).map(([k, v]) => [shape(typeof v === 'function' ? v() : v), k]));
      const b = document.getElementById(tab), sec = document.querySelector('#settings .set-sec:not([hidden])'), q = s => document.querySelector(s);
      let group = b.previousElementSibling; while (!group.matches('.set-group')) group = group.previousElementSibling;
      // A block of the dialog as '[width] .class #id #id' (width: a width it is kept within), a box as '#id'.
      const part = n => (n.style.maxWidth ? `[${n.style.maxWidth}] ` : '') + (n.id ? '#' + n.id : '.' + n.className + ' ' + [...n.querySelectorAll('[id]')].map(x => '#' + x.id).slice(0, 2).join(' '));
      // A section in sight as '## heading (what it is for): its parts'; one without a heading as its parts.
      const section = s => {
        const t = s.querySelector(':scope > .set-section-head .set-section-title'), d = s.querySelector(':scope > .set-section-head .set-section-desc');
        return (t ? `## ${t.textContent}${d ? ` (${d.textContent})` : ''}: ` : '') + [...s.children].filter(n => !n.matches('.set-section-head')).map(part).join(', ');
      };
      return [`${group.textContent} › {${icons.get(b.querySelector('svg').innerHTML)}} ${b.querySelector('.set-tab-name').textContent}`, sec.querySelector('h3').textContent + ': ' + sec.querySelector('.set-intro').textContent,
        ...[...sec.querySelectorAll(':scope > .set-section, :scope > .set-plain')].filter(x => !x.hidden).map(section), `${q('#setSave').textContent} — ${q('#setFootNote').textContent}`];
    }, id));
  }
  await closeAll();
  // The sections whose part is not there yet (a box that nothing fills) are left out, so a page can show only its foot.
  const foot = 'Done — Changes are saved as you make them.';
  assert.deepEqual(pages, [
    ['App › {gear} General', 'General: What is set up at a glance, how replies are made, and this app.', '## At a glance: #setGlance',
      // General › On this device (what Enter does in the message box) since IMPROVE4 note 21, on purpose.
      '## Replies: .set-rows #fTitles-n #fTitles-d, .set-row #fFiles-n #fFiles-d', '## On this device (Kept in this browser only.): #setDevice', '## This app: #setInstall, #setVersion', foot],
    ['App › {brain} Personalization', 'Personalization: What Sleutel knows about you: your name, your instructions and what it remembers.', '## About you: [420px] .set-row is-stacked #fName-n #fName-d, .set-row is-stacked #fSystem-n #fSystem-d', '## Memory: #setMemory', foot],
    ['App › {palette} Appearance', 'Appearance: Theme, colour, text size and motion. Saved with your settings, so your other devices look the same.', '## Look: #setLook',
      '## Accessibility: #setAccess', foot],
    ['App › {speaker} Voice', 'Voice: Reading replies aloud, and speaking instead of typing.', '#setVoice', foot],
    ['App › {bell} Notifications', 'Notifications: Messages from Sleutel while it is open in another tab or window. Set per device.', '#setNotify', foot],
    ['App › {slashIco} Prompts & commands', 'Prompts & commands: Your own / prompts, the built-in commands, and the keyboard shortcuts.', '## Your prompts (7): #setPrompts',
      '## Commands: #setCommands', '## Keyboard shortcuts: #setKeys', foot],
    ['AI › {key} Models & keys', 'Models & keys: The AI services you use and the model on your own computer. A service is saved as soon as it is added.',
      '## Your AI services: #setMine', '## Add a service: .set-rows #keyBlocks #key-anthropic-n, #setServices',
      '## On this computer (Sleutel has one local model; add other servers by their address.): .set-rows #fLocal-n #fLocal-d, #setFound', foot],
    ['AI › {plug} Tools', 'Tools: What Sleutel can use in a chat. These are the same switches as in the + menu. What you turn on stays on for every chat.', '## Web: #setWeb',
      '## Skills (3): #setSkills', '## Connectors (0) (Work with Anthropic and OpenAI models.): #setConnectors', '## Pictures: #setPictures', '## Computer: #setComputerTool', foot],
    ['AI › {agents} Modes', 'Modes: Ways of answering. These are the same switches as in the + menu. What you turn on stays on for every chat.', '## Work plan: #setPlan', '## Multi-agent: #setCouncil', '## Compare models: #setCompare', '## Save tokens: #setSaveTokens', '## Privacy mask: #setMask', foot],
    ['AI › {coin} Usage & costs', 'Usage & costs: What your use of the AI services costs, by estimate.', '#setUsage', foot],
    ['Automation › {terminal} Computer', 'Computer: The Linux sandbox where Sleutel runs commands: its environments, when it asks you, and what runs on the server.', '#setSandbox', '## Agent programs: #setAgents', foot],
    ['Automation › {clock} Scheduled tasks', 'Scheduled tasks: What Sleutel does on the server at a set time, also when your devices are off.', '## Tasks: #setTasks', foot],
    ['Data & privacy › {shield} Security', 'Security: Encryption with your passphrase, and locking Sleutel.', '## Encryption: .set-rows #lockRow #lockEncrypt-n', foot],
    ['Data & privacy › {lock} Passwords & keys', 'Passwords & keys: Every key and password Sleutel keeps, in one place. Never sent to an AI service.', '#setVault',
      '## Sandbox secrets: #setSecrets', '#setPasswords',
      '## Move to and from other password managers: #setVaultMove', foot],
    // What a sync kept aside of the settings and the projects (ui/asides.js, SYNC-DESIGN 5.3), between the archive and the backups;
    // the chats deleted on any device, which the server keeps in its trash, in a section of their own under the backups
    // (features/trash.js, 3.4 Trash; changed with the repair of the no-function-lost lens: it stood under the fold of Your chats).
    ['Data & privacy › {archive} Data controls', 'Data controls: Shared links, archived chats, what a sync kept aside, backups, deleting your chats and restoring them.', '## Shared links: #setShares', '## Archived chats: #setArchived',
      '## Kept aside (Settings and projects that another device’s copy replaced when the two were merged. Use puts a value back on every device; Dismiss drops it. A chat shows its own next to its title.): #setAsides',
      '## Backup: #setBackup', '## Your chats: .set-rows #exportBtn-n #exportBtn-d', '## Deleted chats: #setTrash', foot],
    ['Data & privacy › {storage} Storage', 'Storage: How much this browser and the Sleutel server keep for Sleutel, and what takes the space.', '#setStorage', foot],
    ['Data & privacy › {globe} Account', 'Account: Your account and sync between devices.', '## Account: #acctField', foot],
  ]);
});

// Every other test has the server. This one opens the page in a browser of its own whose calls to the server all fail,
// as when the page is opened without it. It never signs in, so it changes nothing for the other tests.
test('without the server Settings has no Account page, and asking for that page shows General', async () => {
  const ctx = await page.context().browser().newContext({ viewport: { width: 1280, height: 900 } });
  try {
    await ctx.addInitScript(() => { try { localStorage.setItem('sleutel.test', '1'); } catch {} });
    await ctx.route(/\/api\//, r => r.abort());
    const off = await ctx.newPage(); await off.goto(app.url); await off.waitForFunction(() => window.__sl && window.__sl.sync, null, { timeout: 30000 });
    const ask = () => off.evaluate(() => { window.__sl.openSettingsTab('account');
      return { open: document.querySelector('#settings').open, tabs: [...document.querySelectorAll('#setTabs .set-tab')].filter(b => !b.hidden).map(b => b.id),
        on: (document.querySelector('#setTabs .set-tab.is-on') || {}).id, shown: [...document.querySelectorAll('#settings .set-sec')].filter(s => !s.hidden).map(s => s.dataset.tab) }; });
    assert.equal(await off.evaluate(() => window.__sl.sync.on()), false);
    const general = { open: true, tabs: ['tab-general', 'tab-personal', 'tab-look', 'tab-voice', 'tab-notify', 'tab-prompts', 'tab-models', 'tab-tools', 'tab-modes', 'tab-usage',
      'tab-computer', 'tab-tasks', 'tab-security', 'tab-vault', 'tab-data', 'tab-storage'], on: 'tab-general', shown: ['general'] };
    assert.deepEqual(await ask(), general, 'Settings opened on the Account page');
    await off.click('#tab-models');
    assert.deepEqual(await ask(), general, 'Settings, open on another page, went to the Account page');
  } finally { await ctx.close(); }
});

// The buttons around the key fields: Show keys shows and hides every key, the Check button asks the local model for its
// models and then saves its address, and a preset fills in the address of a local model server, checks it and saves it
// (Turn off empties it at once). The Ollama address is answered here, by the test. The settings are put back at the end.
test('Settings › Models & keys: Show keys, and the Check button and the presets of the local model', async () => {
  const OLLAMA = 'http://localhost:11434/**';
  const keys = () => page.evaluate(() => ({ types: [...document.querySelectorAll('#keyBlocks input, #fLocalKey')].map(i => i.type), button: document.querySelector('#keyShow').textContent }));
  const local = () => page.evaluate(() => ({ url: document.querySelector('#fLocal').value, status: document.querySelector('#status-local').textContent }));
  const checked = () => page.waitForFunction(() => /^Connected/.test(document.querySelector('#status-local').textContent), null, { timeout: 15000 });
  const had = await S(() => JSON.stringify({ url: window.__sl.S.localUrl, key: window.__sl.S.localKey, models: window.__sl.S.models.local ?? null }));
  const saved = () => S(() => window.__sl.S.localUrl);
  await closeAll(); await page.route(OLLAMA, r => r.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*' }, body: JSON.stringify({ data: [{ id: 'llama-on-ollama' }] }) }));
  try {
    await S(() => window.__sl.openSettingsTab('models')); await page.waitForSelector('#settings[open]');
    const n = (await keys()).types.length;
    assert.deepEqual(await keys(), { types: Array(n).fill('password'), button: 'Show keys' });
    await page.click('#keyShow'); assert.deepEqual(await keys(), { types: Array(n).fill('text'), button: 'Hide keys' });
    await page.click('#keyShow'); assert.deepEqual(await keys(), { types: Array(n).fill('password'), button: 'Show keys' });
    await page.fill('#fLocal', app.url + 'local/v1'); await page.click('#check-local'); await checked();
    assert.deepEqual(await local(), { url: app.url + 'local/v1', status: 'Connected and saved. 1 model found: local-test-model' });
    assert.equal(await saved(), app.url + 'local/v1');
    await page.click('[data-preset=""]');
    assert.deepEqual(await local(), { url: '', status: 'Local model turned off.' });
    assert.equal(await saved(), '');
    await page.click('[data-preset="http://localhost:11434/v1"]'); await checked();
    assert.deepEqual(await local(), { url: 'http://localhost:11434/v1', status: 'Connected and saved. 1 model found: llama-on-ollama' });
    assert.equal(await saved(), 'http://localhost:11434/v1');
  } finally {
    if (await page.evaluate(() => document.querySelector('#settings').open)) await page.click('#setClose');
    await closeAll(); await page.unroute(OLLAMA);
    await S(h => { const s = window.__sl.S; s.localUrl = h.url; s.localKey = h.key; if (h.models === null) delete s.models.local; else s.models.local = h.models; window.__sl.saveSettings(); }, JSON.parse(had));
  }
});

// Which page shows a part is said in main.js. The commands and menus that lead to a part have to arrive at its page.
test('the commands and menus that lead to a part of Settings open the page it stands on', async () => {
  const shown = () => page.evaluate(() => ({ open: document.querySelector('#settings').open, tab: (document.querySelector('#setTabs .set-tab.is-on') || {}).id,
    boxes: [...document.querySelectorAll('#settings .set-sec:not([hidden]) [id^="set"]')].map(x => x.id) }));
  const shows = (what, box) => page.waitForFunction(id => document.querySelector('#settings').open && !document.getElementById(id).closest('.set-sec').hidden
    && document.querySelector('#setTabs .set-tab.is-on').id === 'tab-' + document.getElementById(id).closest('.set-sec').dataset.tab, box, { timeout: 15000 })
    .catch(async () => assert.fail(`${what} did not lead to the page with #${box}: ${JSON.stringify(await shown())}`));
  // The ways a button on the page goes there; the last two also when Settings is already open on another page.
  const ways = [
    ['/tasks', () => run('/tasks'), 'setTasks'], ['/environments', () => run('/environments'), 'setSandbox'], ['/memory', () => run('/memory'), 'setMemory'],
    ['/costs', () => run('/costs'), 'setUsage'],
    ['+ › Computer › Environments', async () => { await page.click('#attach'); await page.locator('.menu button', { hasText: 'Computer' }).click(); await page.locator('.menu button', { hasText: 'Environments, sandboxes and log' }).click(); }, 'setSandbox'],
    ['Shared links', () => S(() => window.__sl.openShares()), 'setShares', true], ['Appearance', () => S(() => window.__sl.openAppearance()), 'setLook', true],
  ];
  try {
    for (const [what, go, box, whileOpen] of ways) {
      await closeAll(); await go(); await shows(what, box);
      if (whileOpen) { await page.click('#tab-general'); await go(); await shows(what + ' (with Settings open on General)', box); }
    }
  } finally { await page.fill('#input', ''); await closeAll(); }
});

// After a change that its part of Settings shows, a feature has the page filled again, but only while Settings shows the
// page that holds the part: sandbox/envs.js does so when the environments change, and refreshPart is the way that names
// the part instead of the page. The box of the sandbox gets a mark, which a fill takes away.
test('a change that a part of Settings shows fills its page again, only while that page is shown', async () => {
  const mark = () => page.evaluate(() => { const m = document.createElement('i'); m.dataset.mark = ''; document.getElementById('setSandbox').appendChild(m); });
  const marked = () => page.evaluate(() => !!document.querySelector('#setSandbox > i[data-mark]'));
  const tab = other => page.evaluate(other => { const home = 'tab-' + document.getElementById('setSandbox').closest('.set-sec').dataset.tab;
    return other ? [...document.querySelectorAll('#setTabs .set-tab')].find(b => !b.hidden && b.id !== home).id : home; }, other);
  const ways = [
    ['A change of the environments', () => S(async () => (await import('/app/sandbox/envs.js')).envsChanged())],
    ['refreshPart', () => S(async () => (await import('/app/ui/settings-pages.js')).refreshPart('setSandbox'))],
  ];
  try {
    for (const [what, tell] of ways) {
      await closeAll(); await page.click('#openSettings'); await page.waitForSelector('#settings[open]'); await page.click('#' + await tab(false));
      await mark(); await tell(); assert.equal(await marked(), false, `${what} did not fill the page that holds the part`);
      await page.click('#' + await tab(true));
      await mark(); await tell(); assert.equal(await marked(), true, `${what} filled the page of the part while Settings showed another page`);
      await closeAll();
      await mark(); await tell(); assert.equal(await marked(), true, `${what} filled the page of the part while Settings was closed`);
    }
  } finally { await closeAll(); }
});

const words = n => 'slow: ' + Array.from({ length: n }, (_, i) => 'word' + i).join(' ');
const writing = () => page.waitForFunction(() => /word3\b/.test(([...document.querySelectorAll('.msg-assistant')].pop() || {}).innerText || ''), null, { timeout: 30000 });
const stopReply = async () => { if (await stillWriting()) await page.click('#send'); await page.waitForFunction(() => document.querySelector('#send').getAttribute('aria-label') === 'Send message', null, { timeout: 30000 }); };
test('Esc with the + menu open while a reply is being written closes the menu and leaves the reply alone', async () => {
  await closeAll(); await ui.say(words(300)); await writing();
  try {
    await page.click('#attach'); await page.waitForSelector('.menu'); await page.focus('#input');
    await page.keyboard.press('Escape');
    assert.equal(await page.locator('.menu').count(), 0);
    assert.equal(await stillWriting(), true);
  } finally { await stopReply(); }
});

test('Esc on the / list while a reply is being written closes the list and leaves the reply alone', async () => {
  await closeAll(); await ui.say(words(300)); await writing();
  try {
    await slashList('/'); await page.press('#input', 'ArrowDown'); await page.press('#input', 'Escape');
    assert.equal(await page.isHidden('#slash'), true);
    assert.equal(await stillWriting(), true);
  } finally { await page.fill('#input', ''); await stopReply(); }
});

// The list that finds nothing shows a note instead of lines. Esc closes that note too, and goes no further.
test('Esc on a / list that finds no prompt while a reply is being written leaves the reply alone', async () => {
  await closeAll(); await ui.say(words(300)); await writing();
  try {
    await page.fill('#input', '/zzz'); await page.waitForSelector('#slash:not([hidden]) .slash-note');
    await page.press('#input', 'Escape');
    assert.equal(await page.isHidden('#slash'), true);
    assert.equal(await stillWriting(), true);
  } finally { await page.fill('#input', ''); await stopReply(); }
});

// The / list closes a moment after the focus leaves the message box, unless the focus is back in the box by then: a click
// on a button that gives it back (New chat, Send), a menu or a dialog that closed at once, or a switch to another window
// and back, for which the box hears a blur but keeps the focus in the page. A command typed in the box then is
// still chosen with Enter; it is not sent to the model as a message. When the focus stays away, the list still closes.
test('the / list stays open when the focus leaves the message box and comes back at once, and Enter runs the command', async () => {
  const requests = () => app.model.requests.filter(r => r.stream).length;
  const now = () => page.evaluate(() => ({ list: !document.getElementById('slash').hidden, expanded: document.getElementById('input').getAttribute('aria-expanded'),
    panel: document.getElementById('panel').open ? document.getElementById('pnTitle').textContent : null }));
  // What happens to the box, then longer than the list waits before it closes.
  const then = what => page.evaluate(what => {
    const box = document.getElementById('input');
    if (what === 'away and back') { document.getElementById('attach').focus(); box.focus(); }
    else if (what === 'window left') box.dispatchEvent(new FocusEvent('blur'));
    else document.getElementById('attach').focus();
    return new Promise(r => setTimeout(r, 300));
  }, what);
  await closeAll();
  const before = requests();
  try {
    for (const what of ['away and back', 'window left']) {
      await page.focus('#input'); await page.fill('#input', '/shortcuts'); await page.waitForSelector('#slash:not([hidden])');
      await then(what);
      const open = await now();
      await page.press('#input', 'Enter');
      await page.waitForSelector('#panel[open]', { timeout: 5000 }).catch(() => {});
      assert.deepEqual({ ...open, after: await now(), sent: requests() - before }, { list: true, expanded: 'true', panel: null,
        after: { list: false, expanded: null, panel: 'Keyboard shortcuts' }, sent: 0 }, what);
      await closeAll();
    }
    await page.focus('#input'); await page.fill('#input', '/shortcuts'); await page.waitForSelector('#slash:not([hidden])');
    await then('away');
    assert.deepEqual(await now(), { list: false, expanded: null, panel: null }, 'the focus went elsewhere');
  } finally { await page.fill('#input', ''); await stopReply(); await closeAll(); }
});

// What the / list and the page show, for the tests below: whether the list is open and its lines, what the message box
// holds, the panel that is open, the open chat and the texts of its messages.
const slashState = () => page.evaluate(() => {
  const box = document.getElementById('input'), list = document.getElementById('slash'), c = window.__sl.current();
  return { list: !list.hidden, expanded: box.getAttribute('aria-expanded'), lines: [...list.querySelectorAll('[role=option] b')].map(b => b.textContent).slice(0, 3),
    box: box.value, panel: document.getElementById('panel').open ? document.getElementById('pnTitle').textContent : null,
    chat: c ? c.id : null, messages: c ? c.messages.map(m => m.content.map(b => b.text || '').join('')) : [] };
});
const streamed = () => app.model.requests.filter(r => r.stream).length;
// A moment for a reply that may have started to end, as long as it takes at most; a test that expects none goes on then.
const settled = async () => {
  await page.waitForTimeout(300);
  await page.waitForFunction(() => document.querySelector('#send').getAttribute('aria-label') === 'Send message' && !document.querySelector('#thread .live-dot'), null, { timeout: 30000 });
};

// The / list follows what the message box holds. Branch from here on a question opens the branch with that question in
// the box, put there without typing, and gives the box the focus: the list of a command typed before goes at once, and
// Enter sends the question in the branch instead of running that command (/new, which would open an empty chat). A
// click that leaves the focus in the box (a browser that does not focus a button that is clicked) gives the box no
// focus: Enter draws the list again from what the box holds before it acts, and sends the question as well.
test('Branch from here on a question takes away the / list of what was typed before, and Enter sends the question', async () => {
  const seen = {};
  try {
    for (const how of ['click', 'click that leaves the focus in the box']) {
      await closeAll(); await page.click('#newChat');
      await ui.say('say: one'); await ui.reply(/one/); await ui.say('say: two'); await ui.reply(/two/);
      const first = (await slashState()).chat;
      await page.fill('#input', '/n'); await page.waitForSelector('#slash:not([hidden])');
      // A person takes a moment to reach the question: the list's wait after the box lost the focus to Send is over.
      await page.waitForTimeout(300);
      const question = page.locator('#thread .msg-user').nth(1), button = question.locator('button[aria-label="Branch from here"]');
      if (how === 'click') { await question.hover(); await button.click(); } else await button.evaluate(b => b.click());
      await page.waitForFunction(id => window.__sl.current() && window.__sl.current().id !== id, first);
      const { list, expanded, box, messages, chat } = await slashState(), before = streamed();
      await page.press('#input', 'Enter'); await settled();
      const now = await slashState();
      seen[how] = { branched: how === 'click' ? { list, expanded, box, messages } : { box, messages },
        after: { sameChat: now.chat === chat, box: now.box, messages: now.messages }, sent: streamed() - before };
    }
    const after = { sameChat: true, box: '', messages: ['say: one', 'one', 'say: two', 'two'] }, branched = { box: 'say: two', messages: ['say: one', 'one'] };
    assert.deepEqual(seen, { click: { branched: { list: false, expanded: null, ...branched }, after, sent: 1 },
      'click that leaves the focus in the box': { branched, after, sent: 1 } });
  } finally { await page.fill('#input', ''); await stopReply(); await closeAll(); }
});

// The focus that comes back to the message box brings the / list back for the command the box holds: after a click on
// the conversation, or on + with its menu closed with Esc, a click in the box and Enter run the command, however long the
// focus was away; it does not go to the model as a message. Esc on the list closes it on purpose: Enter then sends the
// text as it was typed.
test('the / list opens again when the focus comes back to the message box, and Enter runs the command', async () => {
  await closeAll(); await page.click('#newChat');
  try {
    await ui.say('say: three'); await ui.reply(/three/);
    const before = streamed(), seen = {};
    for (const away of ['conversation', '+ menu']) {
      await page.fill('#input', '/shortcuts'); await page.waitForSelector('#slash:not([hidden])');
      if (away === 'conversation') await page.click('#thread .msg-assistant');
      else { await page.click('#attach'); await page.waitForSelector('.menu'); await page.keyboard.press('Escape'); }
      await page.waitForTimeout(300);          // longer than the list waits once the box lost the focus
      const whileAway = (await slashState()).list;
      await page.click('#input');
      const { list, lines } = await slashState();
      await page.press('#input', 'Enter'); await page.waitForSelector('#panel[open]', { timeout: 3000 }).catch(() => {});
      const { box, panel } = await slashState();
      seen[away] = { whileAway, back: { list, lines }, after: { box, panel } };
      await closeAll(); await settled();
    }
    await page.fill('#input', '/shortcuts'); await page.waitForSelector('#slash:not([hidden])');
    await page.press('#input', 'Escape'); await page.press('#input', 'Enter'); await settled();
    seen.esc = (await slashState()).messages.slice(-2, -1);
    const back = { whileAway: false, back: { list: true, lines: ['/shortcuts'] }, after: { box: '', panel: 'Keyboard shortcuts' } };
    assert.deepEqual({ ...seen, sent: streamed() - before }, { conversation: back, '+ menu': back, esc: ['/shortcuts'], sent: 1 });
  } finally { await page.fill('#input', ''); await stopReply(); await closeAll(); }
});

// The lines of the / list are options of the message box, which names the chosen one, and not stops of Tab: Shift+Tab
// leaves the box for the control before it, and the list closes, as it does wherever else the focus goes.
test('Shift+Tab from the message box goes past the lines of the / list, and the list closes', async () => {
  try {
    await closeAll(); await page.focus('#input'); await page.fill('#input', '/sh'); await page.waitForSelector('#slash:not([hidden])');
    const stops = await page.evaluate(() => [...document.querySelectorAll('#slash button')].filter(b => b.tabIndex >= 0).map(b => b.id));
    await page.keyboard.press('Shift+Tab'); await page.waitForTimeout(300);
    const where = await page.evaluate(() => { const a = document.activeElement; return { inList: document.getElementById('slash').contains(a), inBox: a === document.getElementById('input') }; });
    const { list, expanded } = await slashState();
    assert.deepEqual({ stops, where, list, expanded }, { stops: [], where: { inList: false, inBox: false }, list: false, expanded: null });
  } finally { await page.fill('#input', ''); await closeAll(); }
});

// Send, clicked or tapped while the / list is open, runs the chosen line when the message box holds just its /word, as
// Enter does: also after a slow click, which outlasts the moment the list waits once the box lost the focus to Send.
// Any other text is sent as a message, as before. Spaces after the word keep the list, and Enter runs the command.
test('Send with the / list open runs the command the box holds, and spaces after the word keep the list', async () => {
  const after = async (p = page) => {
    await p.waitForSelector('#panel[open]', { timeout: 3000 }).catch(() => {});
    return p.evaluate(() => ({ box: document.getElementById('input').value, panel: document.getElementById('panel').open ? document.getElementById('pnTitle').textContent : null }));
  };
  const ran = { box: '', panel: 'Keyboard shortcuts' }, seen = {};
  // A tap on a phone, in a browser of its own whose calls to the server all fail, so that it changes nothing for the
  // other tests.
  const ctx = await page.context().browser().newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  try {
    await ctx.addInitScript(() => { try { localStorage.setItem('sleutel.test', '1'); } catch {} });
    await ctx.route(/\/api\//, r => r.abort());
    const phone = await ctx.newPage(); await phone.goto(app.url);
    await phone.waitForFunction(() => window.__sl && window.__sl.sync, null, { timeout: 30000 });
    await phone.waitForFunction(() => document.getElementById('side').getBoundingClientRect().right <= 0, null, { timeout: 10000 });
    await phone.tap('#input'); await phone.fill('#input', '/shortcuts'); await phone.waitForSelector('#slash:not([hidden])');
    await phone.tap('#send');
    seen.tap = { ...await after(phone), messages: await phone.evaluate(() => window.__sl.current() ? window.__sl.current().messages.length : 0) };
  } finally { await ctx.close(); }
  await closeAll(); await page.click('#newChat');
  try {
    const before = streamed();
    for (const how of ['click', 'slow click']) {
      await page.focus('#input'); await page.fill('#input', '/shortcuts'); await page.waitForSelector('#slash:not([hidden])');
      if (how === 'click') await page.click('#send');
      else { const b = await page.locator('#send').boundingBox(); await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2); await page.mouse.down(); await page.waitForTimeout(300); await page.mouse.up(); }
      seen[how] = await after(); await closeAll(); await settled();
    }
    await page.focus('#input'); await page.fill('#input', ''); await page.keyboard.type('/shortcuts  ');
    const { list, lines } = await slashState();
    await page.keyboard.press('Enter');
    seen.spaces = { list, lines, ...await after() }; await closeAll(); await settled();
    seen.sent = streamed() - before;
    await page.focus('#input'); await page.fill('#input', '/sh'); await page.waitForSelector('#slash:not([hidden])');
    await page.click('#send'); await settled();
    seen.other = (await slashState()).messages.slice(-2, -1);
    assert.deepEqual(seen, { tap: { ...ran, messages: 0 }, click: ran, 'slow click': ran, spaces: { list: true, lines: ['/shortcuts'], ...ran }, sent: 0, other: ['/sh'] });
  } finally { await page.fill('#input', ''); await stopReply(); await closeAll(); }
});

// What /shortcuts, chosen in the / list, leaves: the message box emptied and the panel of the shortcuts open. afterRun
// gives the box and the panel once a panel had a moment to open.
const RAN = { box: '', panel: 'Keyboard shortcuts' };
const afterRun = async (p = page) => {
  await p.waitForSelector('#panel[open]', { timeout: 3000 }).catch(() => {});
  return p.evaluate(() => ({ box: document.getElementById('input').value, panel: document.getElementById('panel').open ? document.getElementById('pnTitle').textContent : null }));
};

// Send, clicked or tapped after the focus left the message box, runs the command the box holds, as Enter does once the
// focus is back: a tap on the page that puts the keyboard of a phone away, then a tap on Send, does not send the command
// to the model as a message. A list closed for that text with Esc stays closed for Send too, and a click on Send with the
// keyboard (Enter on it, once the focus went there) is a click on Send alone: both send the text as typed.
test('Send after the focus left the message box runs the command the box holds, unless Esc closed its list', async () => {
  const seen = {};
  // A tap on a phone, in a browser of its own whose calls to the server all fail, so that it changes nothing for the
  // other tests.
  const ctx = await page.context().browser().newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  try {
    await ctx.addInitScript(() => { try { localStorage.setItem('sleutel.test', '1'); } catch {} });
    await ctx.route(/\/api\//, r => r.abort());
    const phone = await ctx.newPage(); await phone.goto(app.url);
    await phone.waitForFunction(() => window.__sl && window.__sl.sync, null, { timeout: 30000 });
    await phone.waitForFunction(() => document.getElementById('side').getBoundingClientRect().right <= 0, null, { timeout: 10000 });
    await phone.tap('#input'); await phone.fill('#input', '/shortcuts'); await phone.waitForSelector('#slash:not([hidden])');
    // A tap on the empty page under the message box, as one that puts the keyboard of the phone away.
    await phone.tap('#main', { position: { x: 195, y: 700 } }); await phone.waitForTimeout(300);
    const away = await phone.evaluate(() => ({ list: !document.getElementById('slash').hidden, inBox: document.activeElement === document.getElementById('input') }));
    await phone.tap('#send');
    seen.tap = { away, ...await afterRun(phone), messages: await phone.evaluate(() => window.__sl.current() ? window.__sl.current().messages.length : 0) };
  } finally { await ctx.close(); }
  await closeAll(); await page.click('#newChat');
  try {
    await ui.say('say: five'); await ui.reply(/five/);
    const before = streamed();
    await page.focus('#input'); await page.fill('#input', '/shortcuts'); await page.waitForSelector('#slash:not([hidden])');
    await page.click('#thread .msg-assistant'); await page.waitForTimeout(300);
    const away = (await slashState()).list;
    await page.click('#send');
    seen.click = { away, ...await afterRun() }; await closeAll(); await settled();
    seen.sent = streamed() - before;
    for (const how of ['Esc', 'keyboard']) {
      await page.focus('#input'); await page.fill('#input', '/shortcuts'); await page.waitForSelector('#slash:not([hidden])');
      if (how === 'Esc') { await page.press('#input', 'Escape'); await page.click('#thread .msg-assistant'); await page.waitForTimeout(300); await page.click('#send'); }
      else { await page.focus('#send'); await page.waitForTimeout(300); await page.keyboard.press('Enter'); }
      await settled();
      const { panel, messages } = await slashState();
      seen[how] = { panel, sent: messages.slice(-2, -1) };
    }
    const typed = { panel: null, sent: ['/shortcuts'] };
    assert.deepEqual(seen, { tap: { away: { list: false, inBox: false }, ...RAN, messages: 0 }, click: { away: false, ...RAN }, sent: 0, Esc: typed, keyboard: typed });
  } finally { await page.fill('#input', ''); await stopReply(); await closeAll(); }
});

// Tab runs the chosen line of the / list only when a key was typed in the message box, or an arrow pressed in the list,
// since the box got the focus. A list that came back with the focus (a command left in the box, the box reached again
// with Tab) lets Tab go on to the next control: a person who goes through the page with Tab does not run /new or /plan by
// passing the box. Enter runs the line as before.
test('Tab through the message box with a / command left in it goes on; after a key or an arrow it runs the line', async () => {
  const where = () => page.evaluate(() => { const a = document.activeElement; return a === document.getElementById('input') ? 'box' : document.getElementById('slash').contains(a) ? 'list' : 'elsewhere'; });
  // The command typed, the focus taken out of the box with Shift+Tab, and back with Tab: the list opens again.
  const backInBox = async () => {
    await page.focus('#input'); await page.fill('#input', '/shortcuts'); await page.waitForSelector('#slash:not([hidden])');
    await page.keyboard.press('Shift+Tab'); await page.waitForTimeout(300);
    await page.keyboard.press('Tab'); await page.waitForSelector('#slash:not([hidden])');
  };
  const seen = {};
  await closeAll(); await page.click('#newChat');
  try {
    await backInBox();
    seen.back = { at: await where(), lines: (await slashState()).lines };
    await page.keyboard.press('Tab'); await page.waitForTimeout(300);
    const { list, box, panel } = await slashState(); seen.tab = { at: await where(), list, box, panel };
    await closeAll();
    for (const how of ['arrow', 'Enter', 'typed']) {
      if (how === 'typed') { await page.focus('#input'); await page.fill('#input', ''); await page.keyboard.type('/shortcuts'); await page.waitForSelector('#slash:not([hidden])'); }
      else await backInBox();
      if (how === 'arrow') { await page.keyboard.press('ArrowDown'); await page.keyboard.press('ArrowUp'); }
      await page.keyboard.press(how === 'Enter' ? 'Enter' : 'Tab');
      seen[how] = await afterRun(); await closeAll();
    }
    assert.deepEqual(seen, { back: { at: 'box', lines: ['/shortcuts'] }, tab: { at: 'elsewhere', list: false, box: '/shortcuts', panel: null }, arrow: RAN, Enter: RAN, typed: RAN });
  } finally { await page.fill('#input', ''); await closeAll(); }
});

// Esc on the / list closes it for the text the message box holds then, and the focus that comes back to the box does not
// open it again (after a click on the conversation and back in the box, or another window and back): Enter sends the text
// as typed, and while a reply is being written the next Esc stops the reply, as it does without the list. Typing opens
// the list again.
test('the / list closed with Esc stays closed when the focus comes back to the message box, until something is typed', async () => {
  const seen = {};
  await closeAll(); await page.click('#newChat');
  try {
    await ui.say('say: six'); await ui.reply(/six/);
    for (const away of ['conversation', 'window']) {
      await page.focus('#input'); await page.fill('#input', '/shortcuts'); await page.waitForSelector('#slash:not([hidden])');
      await page.press('#input', 'Escape');
      if (away === 'conversation') { await page.click('#thread .msg-assistant'); await page.waitForTimeout(300); await page.click('#input'); }
      // Chromium, when its window is left and found again: a blur and a focus of the box, which keeps the focus in the page.
      else await page.evaluate(() => new Promise(r => {
        const box = document.getElementById('input'); box.dispatchEvent(new FocusEvent('blur')); window.dispatchEvent(new FocusEvent('blur'));
        setTimeout(() => { window.dispatchEvent(new FocusEvent('focus')); box.dispatchEvent(new FocusEvent('focus')); setTimeout(r, 50); }, 300);
      }));
      const back = (await slashState()).list;
      await page.press('#input', 'Enter'); await settled();
      const { panel, messages } = await slashState();
      seen[away] = { back, panel, sent: messages.slice(-2, -1) }; await closeAll();
    }
    await ui.say(words(300)); await writing();
    await page.focus('#input'); await page.fill('#input', '/sh'); await page.waitForSelector('#slash:not([hidden])');
    await page.press('#input', 'Escape');
    const esc = { list: (await slashState()).list, writing: await stillWriting() };
    await page.click('#thread .msg-assistant'); await page.waitForTimeout(300); await page.click('#input');
    const back = (await slashState()).list;
    await page.press('#input', 'Escape');
    await page.waitForFunction(() => document.querySelector('#send').getAttribute('aria-label') === 'Send message', null, { timeout: 3000 }).catch(() => {});
    seen.reply = { esc, back, writing: await stillWriting() };
    await page.keyboard.type('o');
    const { list, lines } = await slashState(); seen.typed = { list, first: lines[0] };
    const typed = { back: false, panel: null, sent: ['/shortcuts'] };
    assert.deepEqual(seen, { conversation: typed, window: typed, reply: { esc: { list: false, writing: true }, back: false, writing: false }, typed: { list: true, first: '/shortcuts' } });
  } finally { await page.fill('#input', ''); await stopReply(); await closeAll(); }
});

// The / list stays drawn when the message box changes while it keeps the focus and no key is pressed: Branch from here
// clicked by a script or by assistive technology puts the question in the box that way. A click or a tap on a line of the
// list draws the list again from what the box holds first, and runs the line only when the box still names it: the
// question is not lost to /new, which would empty the box and open a new chat.
test('a click on a line of a / list that the message box no longer names runs nothing', async () => {
  const seen = {};
  await closeAll(); await page.click('#newChat');
  try {
    await ui.say('say: seven'); await ui.reply(/seven/); await ui.say('say: eight'); await ui.reply(/eight/);
    const first = (await slashState()).chat;
    await page.focus('#input'); await page.fill('#input', '/n'); await page.waitForSelector('#slash:not([hidden])'); await page.waitForTimeout(300);
    await page.locator('#thread .msg-user').nth(1).locator('button[aria-label="Branch from here"]').evaluate(b => b.click());
    await page.waitForFunction(id => window.__sl.current() && window.__sl.current().id !== id, first);
    const branch = await slashState();
    seen.branched = { list: branch.list, lines: branch.lines, box: branch.box };
    await page.click('#slash [role=option]'); await page.waitForTimeout(300);
    const now = await slashState();
    seen.clicked = { list: now.list, box: now.box, sameChat: now.chat === branch.chat, messages: now.messages };
    // The box changed from /n to /sh: /new, still drawn, runs nothing, and the list shows the lines of /sh; one of them runs.
    await page.fill('#input', '/n'); await page.waitForSelector('#slash:not([hidden])');
    await page.evaluate(() => { document.getElementById('input').value = '/sh'; });
    await page.click('#slash [role=option]'); await page.waitForTimeout(300);
    const other = await slashState(); seen.other = { list: other.list, lines: other.lines, box: other.box, panel: other.panel };
    if (other.list) { await page.click('#slash [role=option]'); seen.named = await afterRun(); }
    assert.deepEqual(seen, { branched: { list: true, lines: ['/new'], box: 'say: eight' }, clicked: { list: false, box: 'say: eight', sameChat: true, messages: ['say: seven', 'seven'] },
      other: { list: true, lines: ['/shortcuts', '/share'], box: '/sh', panel: null }, named: RAN });
  } finally { await page.fill('#input', ''); await closeAll(); }
});

// The / list finds its lines whatever the case of the word typed, and Enter runs the chosen line. Send does as Enter
// does: with the box holding the command's word in other letters, it runs the command, with the list open and after the
// focus left the box.
test('a / command typed with capitals runs with Send as it does with Enter', async () => {
  const seen = {};
  await closeAll(); await page.click('#newChat');
  try {
    await ui.say('say: nine'); await ui.reply(/nine/);
    const before = streamed();
    for (const how of ['Enter', 'Send', 'Send after the focus left']) {
      await page.focus('#input'); await page.fill('#input', ''); await page.keyboard.type('/Shortcuts'); await page.waitForSelector('#slash:not([hidden])');
      const { lines } = await slashState();
      if (how === 'Enter') await page.keyboard.press('Enter');
      else { if (how !== 'Send') { await page.click('#thread .msg-assistant'); await page.waitForTimeout(300); } await page.click('#send'); }
      seen[how] = { lines, ...await afterRun() }; await closeAll(); await settled();
    }
    seen.sent = streamed() - before;
    const ran = { lines: ['/shortcuts'], ...RAN };
    assert.deepEqual(seen, { Enter: ran, Send: ran, 'Send after the focus left': ran, sent: 0 });
  } finally { await page.fill('#input', ''); await stopReply(); await closeAll(); }
});

// Saved prompts whose names start with a command's name or hold it (planning and replan for /plan, news for /new) come
// before the commands in the / list. With the message box holding a command's name in full, the line of that name comes
// first, and Enter, Tab once a key was typed, and Send, with the list open or after the focus left the box, run the
// command, not a prompt, and nothing goes to the model; the other lines keep their order.
test('a / command typed in full comes first in the list, before the saved prompts whose names hold it', async () => {
  const mine = [{ id: 'p-planning', name: 'planning', text: 'Plan my week.' }, { id: 'p-replan', name: 'replan', text: 'Plan it again.' }, { id: 'p-news', name: 'news', text: 'What is new today?' }];
  const planOff = () => S(() => { const sl = window.__sl; sl.S.planMode = false; sl.saveSettings(); sl.renderModes(); });
  const seen = {};
  await S(list => { const sl = window.__sl; sl.S.prompts.push(...list); sl.saveSettings(); }, mine);
  await closeAll(); await planOff(); await page.click('#newChat');
  try {
    await ui.say('say: ten'); await ui.reply(/ten/);
    const before = streamed();
    for (const how of ['Enter', 'Tab', 'Send', 'Send after the focus left']) {
      await page.focus('#input'); await page.fill('#input', ''); await page.keyboard.type('/plan'); await page.waitForSelector('#slash:not([hidden])');
      const { lines } = await slashState();
      if (how === 'Enter' || how === 'Tab') await page.keyboard.press(how);
      else { if (how !== 'Send') { await page.click('#thread .msg-assistant'); await page.waitForTimeout(300); } await page.click('#send'); }
      await settled();
      seen[how] = { lines, plan: await S(() => window.__sl.S.planMode), box: (await slashState()).box };
      await planOff();
    }
    seen.sent = streamed() - before;
    const chat = (await slashState()).chat;
    await page.focus('#input'); await page.fill('#input', ''); await page.keyboard.type('/new'); await page.waitForSelector('#slash:not([hidden])');
    const { lines } = await slashState();
    await page.keyboard.press('Enter'); await page.waitForTimeout(300);
    const now = await slashState(); seen.new = { lines, newChat: now.chat !== chat, box: now.box };
    const ran = { lines: ['/plan', '/planning', '/replan'], plan: true, box: '' };
    assert.deepEqual(seen, { Enter: ran, Tab: ran, Send: ran, 'Send after the focus left': ran, sent: 0, new: { lines: ['/new', '/news'], newChat: true, box: '' } });
  } finally {
    await S(ids => { const sl = window.__sl; sl.S.prompts = sl.S.prompts.filter(p => !ids.includes(p.id)); sl.saveSettings(); }, mine.map(p => p.id));
    await planOff(); await page.fill('#input', ''); await stopReply(); await closeAll();
  }
});

// A saved prompt may have the name of a command (Settings allows it): the / list then shows two lines of that name, the
// prompt first. A click or a tap on a line runs that line, the command's line the command, although the list is drawn
// again from the message box first; Enter runs the first line, the prompt, and after an arrow the command.
test('a saved prompt named as a command: a click on the line of the command runs the command', async () => {
  const mine = { id: 'p-shortcuts', name: 'shortcuts', text: 'My own list of shortcuts.' }, seen = {};
  await S(p => { const sl = window.__sl; sl.S.prompts.push(p); sl.saveSettings(); }, mine);
  await closeAll(); await page.click('#newChat');
  try {
    for (const how of ['a click on the command', 'a click on the prompt', 'Enter', 'an arrow and Enter']) {
      await page.focus('#input'); await page.fill('#input', '/shortcuts'); await page.waitForSelector('#slash:not([hidden])');
      if (!seen.lines) seen.lines = await page.evaluate(() => [...document.querySelectorAll('#slash [role=option]')].map(b => `${b.querySelector('b').textContent} — ${b.querySelector('span').textContent}`));
      if (how.startsWith('a click')) await page.locator('#slash [role=option]').nth(how.endsWith('command') ? 1 : 0).click();
      else { if (how.startsWith('an arrow')) await page.keyboard.press('ArrowDown'); await page.keyboard.press('Enter'); }
      await page.waitForFunction(t => document.getElementById('panel').open || document.getElementById('input').value === t, mine.text, { timeout: 3000 }).catch(() => {});
      const { box, panel } = await slashState(); seen[how] = { box, panel };
      await closeAll();
    }
    const prompt = { box: mine.text, panel: null };
    assert.deepEqual(seen, { lines: ['/shortcuts — My own list of shortcuts.', '/shortcuts — show keyboard shortcuts'],
      'a click on the command': RAN, 'a click on the prompt': prompt, Enter: prompt, 'an arrow and Enter': RAN });
  } finally {
    await S(id => { const sl = window.__sl; sl.S.prompts = sl.S.prompts.filter(p => p.id !== id); sl.saveSettings(); }, mine.id);
    await page.fill('#input', ''); await closeAll();
  }
});

// Esc on the / list holds for its text in the chat it was pressed in: there Enter sends the text as typed. Branch from
// here on that question opens a new chat with the same text in the message box: the list opens there, and Enter runs
// the command instead of sending the text to the model once more.
test('Esc on the / list holds in its own chat: in a branch with the same text in the box the list opens and Enter runs it', async () => {
  await closeAll(); await page.click('#newChat');
  try {
    await ui.say('say: eleven'); await ui.reply(/eleven/);
    await page.focus('#input'); await page.fill('#input', '/shortcuts'); await page.waitForSelector('#slash:not([hidden])');
    await page.press('#input', 'Escape'); await page.press('#input', 'Enter'); await settled();
    const first = await slashState();
    const question = page.locator('#thread .msg-user').nth(1);
    await question.hover(); await question.locator('button[aria-label="Branch from here"]').click();
    await page.waitForFunction(id => window.__sl.current() && window.__sl.current().id !== id, first.chat);
    const branch = await slashState(), before = streamed();
    await page.press('#input', 'Enter');
    const after = await afterRun(); await closeAll(); await settled();
    assert.deepEqual({ sent: first.messages.slice(-2, -1), branched: { list: branch.list, lines: branch.lines, box: branch.box, messages: branch.messages }, after, model: streamed() - before },
      { sent: ['/shortcuts'], branched: { list: true, lines: ['/shortcuts'], box: '/shortcuts', messages: ['say: eleven', 'eleven'] }, after: RAN, model: 0 });
  } finally { await page.fill('#input', ''); await stopReply(); await closeAll(); }
});

// A chat of its own, called Roses, in the project Garden, which has one file. It is opened every time it is asked for.
let roses = null;
async function openRoses() {
  await closeAll();
  if (!roses) {
    await page.click('#newChat'); await ui.say('say: Roses want sun.'); await ui.reply(/Roses want sun/); await named('say: Roses want sun.');
    roses = await S(async () => {
      const sl = window.__sl, c = sl.current();
      if (!sl.projects.some(p => p.id === 'garden')) sl.projects.push({ id: 'garden', name: 'Garden', instructions: '' });
      const pr = sl.projects.find(p => p.id === 'garden');
      if (!(pr.kb || []).length) await sl.kbAdd(pr, [new File(['Roses want sun and water.'], 'roses.txt', { type: 'text/plain' })]);
      c.title = 'Roses'; c.projectId = 'garden'; sl.saveProjects(); sl.saveChats(); return c.id;
    });
  }
  await S(id => window.__sl.openChat(id), roses);
}

// renderAll() runs the painters that main.js lists. Opening another chat shows that they ran. The Canvas button above
// the conversation shows while the open chat has a canvas that is not in view.
test('opening another chat paints the list, the conversation, the pills and the canvas again', async () => {
  await openRoses();
  await run('/canvas'); await page.waitForSelector('#canvas:not([hidden])');
  await page.click('#newChat'); await ui.say('say: Tulips want cold.'); await ui.reply(/Tulips want cold/); await named('say: Tulips want cold.');
  const tulips = await S(() => { const sl = window.__sl, c = sl.current(); c.title = 'Tulips'; sl.saveChats(); return c.id; });
  const screen = () => page.evaluate(() => ({ active: (document.querySelector('#chatList .chat-item.is-active') || {}).textContent || '', thread: document.querySelector('#thread').innerText.includes('Tulips want cold'),
    pills: [...document.querySelectorAll('#modes .pill-text')].map(p => p.textContent), canvas: !document.querySelector('#canvas').hidden, canvasBtn: !document.querySelector('#canvasBtn').hidden }));
  try {
    await S(id => window.__sl.openChat(id), roses);
    assert.deepEqual(await screen(), { active: 'Roses', thread: false, pills: ['Garden'], canvas: true, canvasBtn: false });
    await S(id => window.__sl.openChat(id), tulips);
    assert.deepEqual(await screen(), { active: 'Tulips', thread: true, pills: [], canvas: false, canvasBtn: false });
    await S(id => { const c = window.__sl.app.chats.find(x => x.id === id); c.canvas.open = false; window.__sl.saveChats(); }, roses);
    await S(id => window.__sl.openChat(id), roses);
    assert.deepEqual(await screen(), { active: 'Roses', thread: false, pills: ['Garden'], canvas: false, canvasBtn: true });
    await S(id => window.__sl.openChat(id), tulips);
    assert.deepEqual(await screen(), { active: 'Tulips', thread: true, pills: [], canvas: false, canvasBtn: false });
  } finally { await S(id => { const c = window.__sl.chats.find(x => x.id === id); c.canvas.open = false; window.__sl.saveChats(); }, roses); }
});

// Everything that has a pill or a line in the + menu, switched on, with the chat Roses open.
const everything = async on => {
  if (on) await openRoses();
  await S(on => {
    const sl = window.__sl, S = sl.S;
    S.saveTokens = on; S.planMode = on; S.council.on = on; S.sandbox.on = on; S.compare.on = on; S.mask.on = on; S.research = on; S.webSearch = on;
    S.skills[0].on = on; S.skills[2].on = on;
    if (!S.connectors.length) S.connectors.push({ id: 'tickets', name: 'Tickets', url: 'https://tickets.example.com/mcp', on });
    S.connectors[0].on = on;
    sl.saveSettings(); sl.renderModes();
  }, on);
};
// With the chat Roses open the line of the project reads Move to project (changed on purpose, IMPROVE4 gui-6).
const PLUS_ALL_ON = [...PLUS_TOP,
  '# Project',
  '{folder} Move to project [Garden>]',
  '{doc} Project files · Files Sleutel searches in Garden [1>]',
  '# Web',
  '{globe} Web search (on)',
  '{research} Research · Many searches, then a report with sources (on)',
  '{link} Read links · Pages you paste a link to are read for the model (on)',
  '# Tools',
  '{skill} Skills [2 on>]',
  '{plug} Connectors [1 on>]',
  '{terminal} Computer · Sleutel runs commands in an isolated Linux sandbox [Default>]',
  '# Modes',
  '{list} Work plan · Big tasks are split into steps and done one by one [On>]',
  '{agents} Multi-agent · Several agents discuss, then one answer [On>]',
  '{cols} Compare models · Other models answer the same question, under the reply [On>]',
  '{leaf} Save tokens · Your local model answers first [On>]',
  '{shield} Privacy mask · Cloud models see ⟦NAME-1⟧ instead of real names [On>]',
  ...PLUS_END];
const PILLS_ALL_ON = [
  'Garden — Project',
  'Research — ',
  'Plain language — Skill',
  'Study coach — Skill',
  'Tickets — Connector',
  'Computer — Sleutel can run commands in an isolated Linux sandbox',
  'Work plan — Your request is turned into a plan of steps that are done one by one',
  '3 agents — Multi-agent: Analyst, Critic, Pragmatist discuss before the final answer',
  '(off) Compare — Pick one or two models to compare with',
  '(off) Save tokens — Connect a local model in Settings to use this',
  'Privacy mask — Names, e-mails, numbers and your own words are replaced before anything goes to a cloud model',
];
test('a chat in a project with everything switched on: the + menu and the pills', async () => {
  await everything(true);
  try {
    assert.deepEqual(await plusMenu(), PLUS_ALL_ON);
    assert.deepEqual(await pills(), PILLS_ALL_ON);
    await S(() => { window.__sl.S.research = false; window.__sl.renderModes(); });
    assert.equal((await pills())[1], 'Web search — ', 'with Research off, the one pill of the two is Web search');
  } finally { await everything(false); }
});

test('with a model that cannot use tools, the + menu has a note and three pills are greyed out', async () => {
  await everything(true); await ui.use('deepseek', 'deepseek-flash');
  try {
    assert.deepEqual(await plusMenu(), [...PLUS_ALL_ON, '= Web search, research and connectors work with Anthropic and OpenAI models. Skills and projects work with every model.']);
    const why = 'Not available for this model. Works with Anthropic and OpenAI models.';
    assert.deepEqual(await pills(), PILLS_ALL_ON.map(p => p === 'Research — ' ? `(off) Research — ${why}` : p === 'Tickets — Connector' ? `(off) Tickets — ${why}` : p));
  } finally { await ui.use('anthropic', 'claude-haiku-5-5'); await everything(false); }
});

test('with the computer on and the environment of the chat deleted, the + menu and the pill say so', async () => {
  await openRoses();
  await S(() => { const sl = window.__sl; sl.S.sandbox.on = true; sl.current().envId = 'deleted-env'; sl.saveSettings(); sl.renderModes(); });
  try {
    assert.equal((await plusMenu()).find(l => l.includes('Computer')), '{terminal} Computer · Sleutel runs commands in an isolated Linux sandbox [Pick an environment>]');
    assert.deepEqual((await pills()).filter(p => p.includes('Computer')), ['(off) Computer: environment gone — The environment this chat ran in no longer exists. Pick another one in the + menu under Computer; until then no command runs.']);
  } finally { await S(() => { const sl = window.__sl; sl.S.sandbox.on = false; delete sl.current().envId; sl.saveSettings(); sl.saveChats(); sl.renderModes(); }); }
});

test('the cross on a pill: the project one takes the chat out and paints everything, the others switch off and repaint the pills', async () => {
  await everything(true);
  const crossOf = text => page.evaluate(t => {
    const list = document.querySelector('#chatList'); list.firstElementChild.dataset.mark = 'kept';
    [...document.querySelectorAll('#modes .pill')].find(x => x.querySelector('.pill-text').textContent === t).querySelector('.pill-x').click();
    return { listPainted: !list.querySelector('[data-mark]'), pills: [...document.querySelectorAll('#modes .pill-text')].map(x => x.textContent) };
  }, text);
  try {
    let left = PILLS_ALL_ON.map(p => p.replace(/^\(off\) /, '').split(' — ')[0]);
    // Research searches the web itself: with Research off, Web search (still on) gets the pill.
    for (const text of ['Save tokens', 'Work plan', '3 agents', 'Computer', 'Compare', 'Privacy mask', 'Research', 'Web search', 'Plain language', 'Study coach', 'Tickets']) {
      left = text === 'Research' ? left.map(x => x === text ? 'Web search' : x) : left.filter(x => x !== text);
      assert.deepEqual(await crossOf(text), { listPainted: false, pills: left }, text);
    }
    assert.deepEqual(await S(() => { const k = (a => a ? `sleutel.u.${a}.settings.v1` : 'sleutel.settings.v1')(localStorage.getItem('sleutel.account')), s = JSON.parse(localStorage.getItem(k));
      return [s.saveTokens, s.planMode, s.council.on, s.sandbox.on, s.compare.on, s.mask.on, s.research, s.webSearch, s.skills.some(k => k.on), s.connectors[0].on]; }), Array(10).fill(false));
    assert.deepEqual(await crossOf('Garden'), { listPainted: true, pills: [] });
    assert.equal(await S(() => window.__sl.current().projectId), undefined);
  } finally {
    await everything(false);
    await S(id => { const sl = window.__sl; sl.chats.find(c => c.id === id).projectId = 'garden'; sl.saveChats(); sl.renderAll(); }, roses);
  }
});

test('Back in a menu of the + menu leads to the + menu, and in a menu opened from that one to the menu it came from', async () => {
  await closeAll();
  const go = async label => { await page.locator('.menu button', { hasText: new RegExp('^' + label) }).first().click(); await page.waitForSelector('.menu'); return menuLines(); };
  try {
    await page.click('#attach'); await page.waitForSelector('.menu');
    const plus = await menuLines(), prompts = await go('Prompts and commands');
    assert.equal(prompts[0], '{back} Back');
    const edit = await go('Edit a prompt');
    assert.equal(edit[0], '{back} Back');
    assert.match(edit[1], /^\{pen\} \/summarize · Summarize the following/);
    assert.deepEqual(await go('Back'), prompts);
    assert.deepEqual(await go('Back'), plus);
  } finally { await closeAll(); }
});

// IMPROVE1 note (14), gui-11. Esc in a menu opened from a line of the + menu goes back one level, as its Back line does,
// and puts the focus on the line that opened it; Esc in the + menu then closes it with the focus on the + button, as
// before. A menu opened at its pill closes on Esc with the focus on the pill, as before (the test of the pills below),
// and the Back line keeps its focus: the first line of the menu it leads to. Seen failing before the cure: the first Esc
// closed every menu and put the focus on the + button ("1 menu" expected, none open).
test('Esc in a menu of the + menu goes back to the menu before it, on the line that opened it; Esc in the + menu closes it', async () => {
  await closeAll();
  const at = () => page.evaluate(() => { const a = document.activeElement; return a.closest('.menu') ? 'menu: ' + a.querySelector('span').firstChild.textContent.trim() : a.id || a.tagName; });
  const menus = () => page.locator('.menu').count();
  const first = () => page.evaluate(() => { const b = document.querySelector('.menu button'); return b && b.querySelector('span').firstChild.textContent.trim(); });
  const go = async label => { await page.locator('.menu button', { hasText: new RegExp('^' + label) }).first().click(); await page.waitForSelector('.menu'); };
  try {
    // With the keyboard: + , down to Skills, Enter.
    await page.focus('#attach'); await page.keyboard.press('Enter'); await page.waitForSelector('.menu');
    for (let i = 0; i < 40 && await at() !== 'menu: Skills'; i++) await page.keyboard.press('ArrowDown');
    assert.equal(await at(), 'menu: Skills');
    await page.keyboard.press('Enter');
    await page.waitForFunction(() => { const b = document.querySelector('.menu button'); return b && b.textContent.trim() === 'Back'; });
    assert.equal(await at(), 'menu: Back', 'the menu of Skills is open, on Back');
    await page.keyboard.press('Escape');
    assert.equal(await menus(), 1, 'one menu is open');
    assert.deepEqual((await menuLines()).slice(0, PLUS_TOP.length), PLUS_TOP, 'the + menu');
    assert.equal(await at(), 'menu: Skills', 'with the focus on the line that opened the menu of Skills');
    await page.keyboard.press('Escape');
    assert.deepEqual([await menus(), await at()], [0, 'attach'], 'Esc in the + menu closes it, with the focus on the + button');

    // Two levels down, opened with the mouse: each Esc goes back one, on the line that led on.
    await page.click('#attach'); await page.waitForSelector('.menu');
    await go('Prompts and commands'); await go('Edit a prompt');
    assert.equal(await first(), 'Back');
    await page.keyboard.press('Escape');
    assert.equal(await at(), 'menu: Edit a prompt', 'back in Prompts and commands');
    assert.equal(await menus(), 1);
    await page.keyboard.press('Escape');
    assert.equal(await at(), 'menu: Prompts and commands', 'back in the + menu');
    await page.keyboard.press('Escape');
    assert.deepEqual([await menus(), await at()], [0, 'attach']);

    // The Back line keeps its focus: the first line of the menu it leads to.
    await page.click('#attach'); await page.waitForSelector('.menu');
    await go('Prompts and commands'); await go('Edit a prompt'); await go('Back');
    assert.equal(await at(), 'menu: Back', 'Back to Prompts and commands, on its Back');
    await go('Back');
    assert.equal(await at(), 'menu: Add files or photos', 'Back to the + menu, on its first line');
    // A menu that Back led to goes back on Esc as well: this one is the + menu, which closes.
    await page.keyboard.press('Escape');
    assert.deepEqual([await menus(), await at()], [0, 'attach']);
  } finally { await closeAll(); }
});

// Two menus of the + menu open only after a wait: + › Project files (it first looks which files are only on this device)
// and + › Create › Image model with an OpenAI key (it first asks OpenAI for the image models). Esc goes back one level in
// them too, on the line that opened them, and the Back line of Project files keeps its focus. Seen failing before the
// cure (review of part 4, person): after one Esc no menu was open and the focus was on the + button, in both.
test('Esc in + › Project files and in + › Create › Image model goes back one level, on the line that opened them', async () => {
  const at = () => page.evaluate(() => { const a = document.activeElement; return a.closest('.menu') ? 'menu: ' + a.querySelector('span').firstChild.textContent.trim() : a.id || a.tagName; });
  const menus = () => page.locator('.menu').count();
  const note = () => page.evaluate(() => { const n = document.querySelector('.menu .menu-note'); return n ? n.textContent : ''; });
  const line = label => page.locator('.menu > button', { hasText: new RegExp('^' + label) }).first();
  const had = await S(() => { const s = window.__sl.S; return { key: s.keys.openai, model: s.imageModel, models: s.imageModels }; });
  await openRoses();
  try {
    await page.focus('#attach'); await page.keyboard.press('Enter'); await page.waitForSelector('.menu');
    await line('Project files').focus(); await page.keyboard.press('Enter');
    await page.waitForFunction(() => [...document.querySelectorAll('.menu .menu-head')].some(h => h.textContent === 'Files in Garden'));
    assert.equal(await at(), 'menu: Back', 'the files of Garden, on Back');
    await page.keyboard.press('Escape');
    assert.equal(await menus(), 1, 'one menu is open');
    assert.deepEqual((await menuLines()).slice(0, 3), PLUS_TOP.slice(0, 3), 'the + menu');
    assert.equal(await at(), 'menu: Project files', 'on the line that opened the files');
    await page.keyboard.press('Escape');
    assert.deepEqual([await menus(), await at()], [0, 'attach'], 'Esc in the + menu closes it');
    // Its Back line keeps its focus: the first line of the + menu.
    await page.click('#attach'); await page.waitForSelector('.menu');
    await line('Project files').click();
    await page.waitForFunction(() => [...document.querySelectorAll('.menu .menu-head')].some(h => h.textContent === 'Files in Garden'));
    await line('Back').click(); await page.waitForSelector('.menu');
    assert.equal(await at(), 'menu: Add files or photos', 'Back leads to the + menu, on its first line');
    await closeAll();

    // + › Create › Image model, with an OpenAI key (a made-up one: the call goes to the pretend OpenAI of the tests).
    await S(() => { const s = window.__sl.S; s.keys.openai = 'sk-test-' + 'image-models-esc'; });
    await page.click('#attach'); await page.waitForSelector('.menu');
    await line('Create').click(); await page.waitForSelector('.menu');
    await line('Image model').focus(); await page.keyboard.press('Enter');
    // Changed on purpose by the fix round of IMPROVE4 step 5: the pretend OpenAI lists no image model, and the note of the
    // empty list says so (it said to add a key, which is there).
    await page.waitForFunction(() => { const n = document.querySelector('.menu .menu-note'); return n && n.textContent === 'No image model to choose from with this key.'; });
    await page.keyboard.press('Escape');
    assert.equal(await menus(), 1, 'one menu is open');
    assert.match(await note(), /^Previews show the page still\./, 'the Create menu');
    assert.equal(await at(), 'menu: Image model', 'on the line that opened the image models');
    await page.keyboard.press('Escape');
    assert.equal(await at(), 'menu: Create', 'back in the + menu, on Create');
    await page.keyboard.press('Escape');
    assert.deepEqual([await menus(), await at()], [0, 'attach']);
  } finally {
    await closeAll();
    await S(had => { const s = window.__sl.S; if (had.key) s.keys.openai = had.key; else delete s.keys.openai; s.imageModel = had.model; s.imageModels = had.models; if (had.model === undefined) delete s.imageModel; if (had.models === undefined) delete s.imageModels; window.__sl.saveSettings(); }, had);
  }
});

// The lines under Commands are made from the / list itself, so that they cannot fall behind it.
test('the note under + › Prompts names every command of the / list', async () => {
  const commands = (await slashList('/')).slice(7).map(x => x.replace(' — ', ' · '));
  await page.fill('#input', ''); await closeAll();
  await page.click('#attach'); await page.locator('.menu button', { hasText: /^Prompts and commands/ }).click();
  const lines = await menuLines();
  await closeAll();
  assert.deepEqual(lines.slice(lines.indexOf('# Commands') + 1, lines.indexOf('# Manage')), commands);
  assert.equal(lines.at(-1), '= Type / at the start of the message box for this list.');
});

// A pill opens the menu of its line of the + menu next to itself: the same menu, with the pill as its button, which gets the
// focus back after Esc. A line that switches something draws the menu again at the pill, with the focus on that line; when
// that line switches the pill off, the menu is drawn again at the + button, still with the focus on that line. A greyed
// pill says why at the top of its menu, where a touch screen can read it; the one pill of Web search and Research has no
// menu. The cross is a button of its own: it turns the pill off and opens nothing, and on the project pill it says that it
// takes the chat out of the project.
test('a pill opens the menu of its + menu line, and its cross turns it off', async () => {
  await everything(true);
  const text = t => page.locator('#modes .pill-text', { hasText: new RegExp('^' + t + '$') });
  const state = () => page.evaluate(() => { const a = document.activeElement, line = a.closest('.menu');
    // The controls that say a menu of theirs is open; the heading Projects of the list at the side, a fold that says it
    // is open, is none (changed on purpose, IMPROVE4 gui-7).
    return { expanded: [...document.querySelectorAll('[aria-expanded="true"]:not(#chatList .list-fold)')].map(b => b.id || b.textContent), focus: line ? a.querySelector('span').firstChild.textContent : a.textContent }; });
  try {
    await page.click('#attach'); await page.locator('.menu button', { hasText: /^Multi-agent/ }).click();
    const fromLine = await menuLines(); await closeAll();
    await text('3 agents').click(); await page.waitForSelector('.menu');
    assert.deepEqual(await menuLines(), fromLine);
    assert.deepEqual(await state(), { expanded: ['3 agents'], focus: 'Back' });
    await page.keyboard.press('Escape');
    assert.deepEqual(await state(), { expanded: [], focus: '3 agents' });

    await text('Work plan').click(); await page.waitForSelector('.menu');
    await page.locator('.menu button', { hasText: /^Let me check the plan first/ }).click();
    assert.deepEqual(await state(), { expanded: ['Work plan'], focus: 'Let me check the plan first' });
    assert.match((await menuLines()).find(l => l.includes('Let me check the plan first')), /\(on\)$/);
    await page.locator('.menu button', { hasText: /^Work planYour request/ }).click();
    assert.equal(await text('Work plan').count(), 0);
    assert.deepEqual(await state(), { expanded: ['attach'], focus: 'Work plan' });
    await page.keyboard.press('Enter');
    assert.equal(await text('Work plan').count(), 1);
    assert.deepEqual(await state(), { expanded: ['attach'], focus: 'Work plan' });
    await closeAll();

    // Save tokens is on with no local model to answer first: its menu keeps the switch, to switch it off.
    await text('Save tokens').click(); await page.waitForSelector('.menu');
    assert.deepEqual((await menuLines()).slice(0, 4), ['! Connect a local model in Settings to use this', '{back} Back',
      '{leaf} Save tokens · On, but waiting for a local model (on)', '{key} Connect a local model first']);
    await closeAll();
    assert.deepEqual(await text('Research').evaluate(t => [t.tagName, t.hasAttribute('aria-haspopup')]), ['SPAN', false]);

    // The × of the project's pill is named Remove from (changed on purpose, IMPROVE4 gui-6: it was Take out of).
    assert.deepEqual(await page.locator('#modes .pill-x').evaluateAll(xs => xs.map(x => x.getAttribute('aria-label'))), ['Remove from Garden', 'Turn off Research',
      'Turn off Plain language', 'Turn off Study coach', 'Turn off Tickets', 'Turn off Computer', 'Turn off Work plan', 'Turn off 3 agents', 'Turn off Compare',
      'Turn off Save tokens', 'Turn off Privacy mask']);
    await page.click('#modes .pill-x[aria-label="Turn off Compare"]');
    assert.equal(await page.locator('.menu').count(), 0);
    assert.equal(await text('Compare').count(), 0);
    assert.equal(await S(() => window.__sl.S.compare.on), false);
  } finally { await closeAll(); await S(() => { window.__sl.S.planReview = false; window.__sl.saveSettings(); }); await everything(false); }
});

// A pill that goes while it has the focus hands the focus on: to the same part of the pill after it, or else of the one
// before it (the cross, where that pill's text opens nothing), and, with no pill left, to the message box. Left alone, the
// focus would fall to the top of the page.
test('a pill that goes with the keyboard on it hands the focus to the pill next to it, or to the message box', async () => {
  await everything(true);
  const focus = () => page.evaluate(() => {
    const a = document.activeElement; return a.id ? '#' + a.id : `${a.className} ${a.getAttribute('aria-label') || a.textContent}`;
  });
  const cross = async label => { await page.focus(`#modes .pill-x[aria-label="${label}"]`); await page.keyboard.press('Enter'); return focus(); };
  try {
    assert.equal(await cross('Turn off Compare'), 'pill-x Turn off Save tokens');
    assert.equal(await cross('Turn off Privacy mask'), 'pill-x Turn off Save tokens');
    // The project pill's menu, with the keyboard: Remove from project takes the pill away, and the text after it is plain.
    await page.locator('#modes .pill-text', { hasText: /^Garden$/ }).focus(); await page.keyboard.press('Enter'); await page.waitForSelector('.menu');
    await page.locator('.menu button', { hasText: /^Remove from project/ }).focus(); await page.keyboard.press('Enter');
    assert.equal(await S(() => window.__sl.current().projectId), undefined);
    assert.equal(await focus(), 'pill-x Turn off Research');
    await everything(false);
    await S(id => { const sl = window.__sl; sl.chats.find(c => c.id === id).projectId = 'garden'; sl.saveChats(); sl.renderAll(); }, roses);
    assert.deepEqual(await pills(), ['Garden — Project']);
    assert.equal(await cross('Remove from Garden'), '#input');
  } finally {
    await page.fill('#input', ''); await closeAll(); await everything(false);
    await S(id => { const sl = window.__sl; sl.chats.find(c => c.id === id).projectId = 'garden'; sl.saveChats(); sl.renderAll(); }, roses);
  }
});

// The pills stand above the buttons of the message box and come first in the page too, so Tab goes from the message box
// through the pills to the buttons under them. The ring of the keyboard goes round the whole pill when its text has the
// focus, and round the cross when that has it.
test('Tab goes from the message box through the pills to the buttons under them, with the ring round the pill', async () => {
  await openRoses(); await S(() => { const sl = window.__sl; sl.S.planMode = true; sl.saveSettings(); sl.renderModes(); });
  const at = () => page.evaluate(() => {
    const a = document.activeElement, p = a.closest('.pill'), ring = e => getComputedStyle(e).outlineStyle;
    return (a.id ? '#' + a.id : `${a.className} ${a.getAttribute('aria-label') || a.textContent}`) + (p ? ` (rings: pill ${ring(p)}, text ${ring(p.querySelector('.pill-text'))})` : '');
  });
  try {
    await page.focus('#input');
    const seen = [];
    for (let i = 0; i < 6; i++) { await page.keyboard.press('Tab'); seen.push(await at()); }
    assert.deepEqual(seen, ['pill-text Garden (rings: pill solid, text none)', 'pill-x Remove from Garden (rings: pill none, text none)',
      'pill-text Work plan (rings: pill solid, text none)', 'pill-x Turn off Work plan (rings: pill none, text none)', '#attach', '#mic']);
  } finally { await S(() => { const sl = window.__sl; sl.S.planMode = false; sl.saveSettings(); sl.renderModes(); }); }
});

// + › Prompts and commands has the lines of the / list, made from the same lists. A prompt is used as the list uses it,
// and what the message box held is kept: it fills the prompt's box for a text, or else follows the prompt. A command
// runs, with the message box as it was.
test('+ › Prompts and commands: a prompt is used, a command runs', async () => {
  const open = async () => { await closeAll(); await page.click('#attach'); await page.locator('.menu button', { hasText: /^Prompts and commands/ }).click(); };
  const use = async label => { await open(); await page.evaluate(l => [...document.querySelectorAll('.menu button')].find(b => b.querySelector('span').firstChild.textContent === l).click(), label); };
  const box = () => page.inputValue('#input');
  try {
    await page.fill('#input', ''); await open();
    const lines = await menuLines();
    assert.deepEqual(lines.slice(0, 2), ['{back} Back', '# Your prompts']);
    assert.deepEqual(lines.slice(2, lines.indexOf('# Commands')).map(l => l.split(' · ')[0]), ['/summarize', '/translate', '/email', '/improve', '/explain', '/review', '/minutes']);
    assert.deepEqual(lines.slice(lines.indexOf('# Manage')), ['# Manage', '{plus} New prompt', '{pen} Edit a prompt [>]', '= Type / at the start of the message box for this list.']);

    await use('/explain'); await page.waitForSelector('#editor[open]');
    assert.equal(await page.textContent('#edTitle'), '/explain');
    await page.fill('#ed-topic', 'tides'); await page.click('#edSave');
    await page.waitForFunction(() => document.activeElement === document.querySelector('#input'));
    assert.equal(await box(), 'Explain simply, with an example: tides');

    await page.fill('#input', 'The meeting moved to Friday.'); await use('/summarize'); await page.waitForSelector('#editor[open]');
    assert.equal(await page.inputValue('#ed-text'), 'The meeting moved to Friday.');
    await page.click('#edCancel');
    assert.equal(await box(), 'The meeting moved to Friday.');
    await use('/summarize'); await page.waitForSelector('#editor[open]'); await page.click('#edSave');
    assert.equal(await box(), 'Summarize the following text in at most 5 clear points:\n\nThe meeting moved to Friday.');

    await page.fill('#input', 'a red fox'); await use('/image');
    assert.equal(await box(), 'Make an image of: a red fox');
    await page.fill('#input', ''); await use('/shortcuts'); await page.waitForSelector('#panel[open]');
    assert.equal(await page.textContent('#pnTitle'), 'Keyboard shortcuts');
  } finally { await page.fill('#input', ''); await closeAll(); }
});

// While the / list is open the message box is a combobox that controls it, and names the chosen line; when the list
// closes, the box is a plain text box again. A list that opens anew starts on its first line. A list that finds nothing
// has the note that says so as its one line, which cannot be chosen: the box names it, so a screen reader reads it out.
test('the message box is a combobox while the / list is open', async () => {
  const aria = () => page.evaluate(() => {
    const i = document.querySelector('#input'), a = {};
    for (const n of ['role', 'aria-expanded', 'aria-controls', 'aria-autocomplete', 'aria-activedescendant']) if (i.hasAttribute(n)) a[n] = i.getAttribute(n);
    const d = a['aria-activedescendant'] && document.getElementById(a['aria-activedescendant']);
    const state = d && (d.getAttribute('aria-disabled') === 'true' ? 'disabled' : d.getAttribute('aria-selected'));
    return { ...a, chosen: d ? `${d.getAttribute('role')} ${state} ${(d.querySelector('b') || d).textContent}` : null, selected: document.querySelectorAll('#slash [aria-selected="true"]').length };
  });
  const combo = { role: 'combobox', 'aria-expanded': 'true', 'aria-controls': 'slash', 'aria-autocomplete': 'list' };
  try {
    await closeAll(); await page.fill('#input', '');
    assert.deepEqual(await aria(), { chosen: null, selected: 0 });
    await page.fill('#input', '/'); await page.waitForSelector('#slash:not([hidden])');
    assert.deepEqual(await aria(), { ...combo, 'aria-activedescendant': 'slash-0', chosen: 'option true /summarize', selected: 1 });
    assert.deepEqual(await page.evaluate(() => [document.querySelector('#slash').getAttribute('role'), document.querySelector('#slash').getAttribute('aria-label')]),
      ['listbox', 'Prompts and commands']);
    await page.press('#input', 'ArrowDown');
    assert.deepEqual(await aria(), { ...combo, 'aria-activedescendant': 'slash-1', chosen: 'option true /translate', selected: 1 });
    const none = 'No prompt or command with that name. Add your own under + › Prompts and commands.';
    await page.fill('#input', '/zzz'); await page.waitForSelector('#slash .slash-note');
    assert.equal(await page.textContent('#slash .slash-note'), none);
    assert.deepEqual(await aria(), { ...combo, 'aria-activedescendant': 'slash-none', chosen: 'option disabled ' + none, selected: 0 });
    await page.press('#input', 'Escape');
    assert.equal(await page.isHidden('#slash'), true);
    assert.deepEqual(await aria(), { chosen: null, selected: 0 });
    await page.fill('#input', '/'); await page.waitForSelector('#slash:not([hidden])');
    assert.equal((await aria()).chosen, 'option true /summarize');
  } finally { await page.fill('#input', ''); }
});

// The switches of the + menu: a click or Enter flips one and keeps the menu open with the focus on that line, and the pill
// follows. Research searches the web by itself, so Web search shows as on with it, and switching Web search off stops
// research too. Read links has no pill: it says what it did.
test('the switches of the + menu: Web search, Research and Read links', async () => {
  const line = label => page.locator('.menu [role="menuitemcheckbox"]', { hasText: new RegExp('^' + label) });
  const now = () => page.evaluate(() => { const a = document.activeElement;
    return { open: !!document.querySelector('.menu'), focus: a.closest('.menu') ? a.querySelector('span').firstChild.textContent : a.id,
      on: [...document.querySelectorAll('.menu [role="menuitemcheckbox"]')].map(b => `${b.querySelector('span').firstChild.textContent} ${b.getAttribute('aria-checked')}`),
      pills: [...document.querySelectorAll('#modes .pill-text')].map(p => p.textContent) }; });
  const toast = text => page.waitForFunction(t => { const e = document.getElementById('toast'); return e.classList.contains('is-on') && e.textContent === t; },
    text, { timeout: 5000 });
  await openRoses();
  try {
    await page.click('#attach'); await page.waitForSelector('.menu');
    await line('Web search').click();
    assert.deepEqual(await now(), { open: true, focus: 'Web search', on: ['Web search true', 'Research false', 'Read links true'], pills: ['Garden', 'Web search'] });
    await page.keyboard.press('ArrowDown'); await page.keyboard.press('Enter');
    assert.deepEqual(await now(), { open: true, focus: 'Research', on: ['Web search true', 'Research true', 'Read links true'], pills: ['Garden', 'Research'] });
    await line('Web search').click();
    assert.deepEqual(await now(), { open: true, focus: 'Web search', on: ['Web search false', 'Research false', 'Read links true'], pills: ['Garden'] });
    await line('Read links').click(); await toast('Links are not read');
    assert.deepEqual(await now(), { open: true, focus: 'Read links', on: ['Web search false', 'Research false', 'Read links false'], pills: ['Garden'] });
    await page.keyboard.press('Enter'); await toast('Links are read');
    assert.deepEqual(await now(), { open: true, focus: 'Read links', on: ['Web search false', 'Research false', 'Read links true'], pills: ['Garden'] });
    assert.deepEqual(await S(() => [window.__sl.S.webSearch, window.__sl.S.research, window.__sl.S.readLinks]), [false, false, true]);
  } finally {
    await closeAll();
    await S(() => { const S = window.__sl.S; S.webSearch = false; S.research = false; S.readLinks = true; window.__sl.saveSettings(); window.__sl.renderModes(); });
  }
});

// Under Manage, New prompt opens the editor of a new prompt, and Edit a prompt › /summarize the editor of that prompt,
// with Delete. Closed with Cancel, they change nothing.
test('+ › Prompts and commands › Manage: New prompt and Edit a prompt open their editors', async () => {
  const open = async () => { await closeAll(); await page.click('#attach'); await page.locator('.menu button', { hasText: /^Prompts and commands/ }).click(); };
  const editor = () => page.evaluate(() => ({ title: document.querySelector('#edTitle').textContent, save: document.querySelector('#edSave').textContent,
    delete: !document.querySelector('#edDelete').hidden, name: document.querySelector('#ed-name').value, text: document.querySelector('#ed-text').value }));
  const had = await S(() => JSON.stringify(window.__sl.S.prompts));
  try {
    await open(); await page.locator('.menu button', { hasText: /^New prompt/ }).click(); await page.waitForSelector('#editor[open]');
    assert.deepEqual(await editor(), { title: 'New prompt', save: 'Add prompt', delete: false, name: '', text: '' });
    await page.click('#edCancel'); await page.waitForFunction(() => !document.querySelector('#editor').open);
    await open(); await page.locator('.menu button', { hasText: /^Edit a prompt/ }).click();
    await page.locator('.menu button', { hasText: /^\/summarize/ }).click(); await page.waitForSelector('#editor[open]');
    assert.deepEqual(await editor(), { title: 'Edit prompt', save: 'Save prompt', delete: true, name: 'summarize',
      text: 'Summarize the following text in at most 5 clear points:\n\n{{text}}' });
    await page.click('#edCancel'); await page.waitForFunction(() => !document.querySelector('#editor').open);
    assert.equal(await S(() => JSON.stringify(window.__sl.S.prompts)), had);
  } finally { await closeAll(); }
});

// On a touch screen the text and the cross of a pill have larger targets. The cross's reaches beyond the pill, but never
// over the pill's own text: a tap on the last letter opens the menu of the pill, and a tap on the cross turns it off. It
// opens in a browser of its own whose calls to the server all fail, so it changes nothing for the other tests.
test('on a touch screen a tap at the end of a pill’s text opens its menu, and a tap on its cross turns it off', async () => {
  const ctx = await page.context().browser().newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  try {
    await ctx.addInitScript(() => { try { localStorage.setItem('sleutel.test', '1'); } catch {} });
    await ctx.route(/\/api\//, r => r.abort());
    const touch = await ctx.newPage(); await touch.goto(app.url);
    await touch.waitForFunction(() => window.__sl && window.__sl.sync, null, { timeout: 30000 });
    assert.equal(await touch.evaluate(() => matchMedia('(pointer:coarse)').matches), true);
    await touch.evaluate(() => { const sl = window.__sl; sl.S.planMode = true; sl.S.council.on = true; sl.S.compare.on = true; sl.saveSettings(); sl.renderModes(); });
    // A phone opens with the sidebar sliding away, over the message box.
    await touch.waitForFunction(() => document.getElementById('side').getBoundingClientRect().right <= 0, null, { timeout: 10000 });
    // Every point of a pill's text, from its top to its bottom, is that text; every point of its cross is that cross.
    const wrong = await touch.evaluate(() => {
      const bad = [], hit = (x, y) => { const e = document.elementFromPoint(x, y); return e && (e.closest('.pill-x') || e.closest('.pill-text')); };
      for (const p of document.querySelectorAll('#modes .pill')) {
        const t = p.querySelector('.pill-text'), x = p.querySelector('.pill-x'), pr = p.getBoundingClientRect();
        for (const [part, r] of [[t, t.getBoundingClientRect()], [x, x.getBoundingClientRect()]]) {
          for (let px = Math.ceil(r.left); px < r.right; px++) for (const py of [pr.top + 1, pr.top + pr.height / 2, pr.bottom - 1]) {
            if (hit(px, py) !== part) bad.push(`${t.textContent} ${part.className} at ${px},${Math.round(py)}`);
          }
        }
      }
      return bad;
    });
    assert.deepEqual(wrong, []);
    const point = (text, part) => touch.evaluate(([text, part]) => {
      const p = [...document.querySelectorAll('#modes .pill')].find(x => x.querySelector('.pill-text').textContent === text);
      if (part === 'cross') { const r = p.querySelector('.pill-x').getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; }
      // The last text in it: the name, in a box of its own that a long name is cut short in (ui/modes.js .pill-name).
      const all = document.createTreeWalker(p.querySelector('.pill-text'), NodeFilter.SHOW_TEXT); let n; while (all.nextNode()) n = all.currentNode;
      const g = document.createRange(); g.selectNodeContents(n);
      const r = g.getBoundingClientRect(); return { x: r.right - 2, y: r.top + r.height / 2 };
    }, [text, part]);
    for (const text of ['Work plan', '3 agents', 'Compare']) {
      const { x, y } = await point(text, 'end'); await touch.touchscreen.tap(x, y);
      await touch.waitForSelector('.menu');
      assert.equal(await touch.evaluate(() => document.querySelector('.menu')._anchor.textContent), text);
      await touch.keyboard.press('Escape'); await touch.waitForSelector('.menu', { state: 'detached' });
    }
    assert.deepEqual(await touch.evaluate(() => { const S = window.__sl.S; return [S.planMode, S.council.on, S.compare.on]; }), [true, true, true]);
    const { x, y } = await point('3 agents', 'cross'); await touch.touchscreen.tap(x, y);
    const after = await touch.evaluate(() => ({ on: window.__sl.S.council.on, menu: !!document.querySelector('.menu'),
      pills: [...document.querySelectorAll('#modes .pill-text')].map(p => p.textContent) }));
    assert.deepEqual(after, { on: false, menu: false, pills: ['Work plan', 'Compare'] });
  } finally { await ctx.close(); }
});

// The buttons under the message box stay on one row on a phone: the +, the microphone and hands-free on the left (this
// test browser can both listen and read aloud, so hands-free shows), the model and the send button on the right. A long
// model name is cut short with an ellipsis instead of pushing the send button onto a row of its own, and only where the
// row is too narrow for all of it. On a touch screen every button is at least 40 px high. Below 421 px the effort is left
// off the button (the model menu and the button's name for a screen reader still say it), so that the name keeps its
// letters: "Claude Sonnet 5.5" is whole at 390 and 412 px, cut short below 390 px (it keeps 16 px at 280 px), and on a
// computer the name and the effort are whole. Each width opens in a browser of its own whose calls to the server all
// fail, so it changes nothing for the other tests.
test('on a phone the send button stays at the right end of the row next to a long model name', async () => {
  const WIDTHS = [280, 320, 360, 390, 412, 1280], where = [];
  for (const width of WIDTHS) {
    const phone = width < 821;
    const ctx = await page.context().browser().newContext({ viewport: { width, height: 800 }, hasTouch: phone, isMobile: phone });
    try {
      await ctx.addInitScript(() => { try { localStorage.setItem('sleutel.test', '1'); } catch {} });
      await ctx.route(/\/api\//, r => r.abort());
      const p = await ctx.newPage(); await p.goto(app.url);
      await p.waitForFunction(() => window.__sl && window.__sl.sync, null, { timeout: 30000 });
      where.push(await p.evaluate(async width => {
        const { S } = await import('/app/core/settings.js'), { paintModel } = await import('/app/ui/modelname.js');
        S.provider = 'anthropic'; S.model = 'claude-sonnet-5-5'; S.effort = 'medium'; paintModel();
        // Without the model lists of the services (all calls fail here) the page shows the model's id: the name as the
        // owner sees it is put in its place.
        const name = document.getElementById('modelName'), effort = document.getElementById('effortName'), btn = document.getElementById('modelBtn');
        name.textContent = 'Claude Sonnet 5.5';
        const box = id => document.getElementById(id).getBoundingClientRect(), mid = b => Math.round(b.top + b.height / 2);
        const attach = box('attach'), mic = box('mic'), talk = box('handsFree'), model = box('modelBtn'), send = box('send'), row = document.querySelector('.composer-row').getBoundingClientRect();
        return { width, oneRow: [mid(mic), mid(talk), mid(model), mid(send)].every(m => Math.abs(m - mid(attach)) <= 3),
          sendLast: send.left >= model.right && Math.round(row.right - send.right) <= 16,
          sizes: [attach.width, attach.height, mic.width, mic.height, talk.width, talk.height, send.width, send.height, model.height],
          effort: effort.offsetWidth > 0 && effort.scrollWidth <= effort.clientWidth + 1, named: /effort Medium/.test(btn.getAttribute('aria-label')),
          nameWidth: Math.round(name.getBoundingClientRect().width), nameCut: name.scrollWidth > name.clientWidth + 1 };
      }, width));
    } finally { await ctx.close(); }
  }
  const want = w => ({ width: w, oneRow: true, sendLast: true, sizes: w < 821 ? [40, 40, 40, 40, 40, 40, 40, 40, 40] : [32, 32, 32, 32, 32, 32, 34, 34, 32],
    effort: w > 420, named: true, nameCut: w < 390 });
  assert.deepEqual(where.map(({ nameWidth, ...w }) => w), WIDTHS.map(want));
  // Even on the narrowest phone the name keeps a letter or two.
  assert.ok(where[0].nameWidth >= 16, `the name is ${where[0].nameWidth} px wide at 280 px`);
});

// The start screen says how to open the / list, and, with a pointer that can hover, which key shows the shortcuts: the
// key that works from the message box, where the focus is (? there is a question mark); a chat that has begun does not
// show it. A touch screen gets the first sentence only: it opens in a browser of its own whose calls to the server all
// fail, so it changes nothing for the other tests.
test('the start screen says how to open the / list and the shortcuts', async () => {
  await closeAll(); await page.click('#newChat');
  assert.equal(await page.isVisible('#startHint'), true);
  assert.equal(await page.textContent('#startHint'), 'Type / for your prompts and commands. Press Ctrl+/ for shortcuts.');
  await page.focus('#input'); await page.keyboard.press('Control+/'); await page.waitForSelector('#panel[open]');
  assert.equal(await page.textContent('#pnTitle'), 'Keyboard shortcuts');
  assert.equal(await page.inputValue('#input'), '');
  await closeAll();
  await openRoses();
  assert.equal(await page.isVisible('#startHint'), false);
  const ctx = await page.context().browser().newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  try {
    await ctx.route(/\/api\//, r => r.abort());
    const touch = await ctx.newPage(); await touch.goto(app.url);
    await touch.waitForFunction(() => document.getElementById('startHint').textContent !== '', null, { timeout: 30000 });
    assert.equal(await touch.textContent('#startHint'), 'Type / for your prompts and commands.');
  } finally { await ctx.close(); }
});

// The list at the side with the keyboard and the mouse (ui/sidebar.js): the arrow keys go from row to row, F2 renames
// the chat, Delete is the Delete of the menu of the row, with Undo (since UX-FEATURES; it asked first before), and a right
// click opens that menu.
const listFocus = () => page.evaluate(() => { const a = document.activeElement; return a && a.closest('#chatList') ? a.dataset.key || a.getAttribute('aria-label') : null; });
const listKeys = () => page.evaluate(() => [...document.querySelectorAll('#chatList .chat-link')].map(l => l.dataset.key));
async function listChat(name) {
  await closeAll(); await page.click('#newChat');
  const question = `say: ${name} grow on trees.`;
  await ui.say(question); await ui.reply(new RegExp(`${name} grow on trees`)); await named(question);
  return S(n => { const sl = window.__sl, c = sl.current(); c.title = n; sl.saveChats(); sl.renderAll(); return c.id; }, name);
}
let apples, pears;
const undoToast = () => page.waitForFunction(() => { const t = document.querySelector('#toast.is-on .toast-text'); return t ? t.textContent : false; }).then(h => h.jsonValue());
test('the list with the keyboard: the arrow keys go from row to row, F2 renames a chat, Delete deletes with Undo', async () => {
  apples = await listChat('Apples'); pears = await listChat('Pears');
  const keys = await listKeys(), at = keys.indexOf('chat:' + pears);
  assert.equal(keys[at + 1], 'chat:' + apples, 'the newer chat stands above the older one');
  await page.focus(`#chatList [data-key="chat:${pears}"]`);
  await page.keyboard.press('ArrowDown');
  assert.equal(await listFocus(), 'chat:' + apples);
  await page.keyboard.press('ArrowUp');
  assert.equal(await listFocus(), 'chat:' + pears);
  // From the ⋯ of a row as well. ArrowUp from the first row of the list goes to the Projects button above it, the fold of
  // the projects, which the arrow keys reach as they reach the rows (changed on purpose, IMPROVE4 gui-7); there it stays.
  await page.focus(`#chatList [data-key="chat-more:${pears}"]`); await page.keyboard.press('ArrowDown');
  assert.equal(await listFocus(), 'chat:' + apples);
  await page.focus(`#chatList [data-key="${keys[0]}"]`); await page.keyboard.press('ArrowUp');
  assert.equal(await listFocus(), 'projects:fold');
  await page.keyboard.press('ArrowUp');
  assert.equal(await listFocus(), 'projects:fold');
  // F2: the box for the name, with the name in it; Enter keeps the new name and gives the focus back to the chat.
  await page.focus(`#chatList [data-key="chat:${pears}"]`); await page.keyboard.press('F2');
  assert.deepEqual(await page.evaluate(() => [document.activeElement.getAttribute('aria-label'), document.activeElement.value]), ['Chat name', 'Pears']);
  await page.keyboard.press('Control+a'); await page.keyboard.type('Pears and plums'); await page.keyboard.press('Enter');
  assert.equal(await S(id => window.__sl.app.chats.find(c => c.id === id).title, pears), 'Pears and plums');
  assert.equal(await listFocus(), 'chat:' + pears);
  // Delete does what Delete in the menu does: the chat goes at once, with Undo in the toast (no question since UX-FEATURES),
  // and the focus goes to the row that took its place. Ctrl+Z keeps the chat, as Cancel did, and gives the focus back.
  await page.keyboard.press('Delete');
  assert.equal(await undoToast(), 'Chat deleted');
  assert.equal(await page.evaluate(() => !!document.querySelector('dialog[open]')), false, 'no question');
  assert.equal(await S(id => window.__sl.app.chats.some(c => c.id === id), pears), false);
  assert.equal(await listFocus(), 'chat:' + apples);
  await page.keyboard.press('Control+z');
  assert.equal(await S(id => window.__sl.app.chats.some(c => c.id === id), pears), true);
  assert.equal(await listFocus(), 'chat:' + pears);
  // On the row of a project, Delete deletes the project, with Undo; Ctrl+Z keeps it (the tests below use it).
  await page.focus('#chatList [data-key="project:garden"]'); await page.keyboard.press('Delete');
  assert.equal(await undoToast(), 'Project deleted');
  await page.keyboard.press('Control+z');
  assert.equal(await S(() => window.__sl.projects.some(p => p.id === 'garden')), true);
  // Closed, the delete is made: the chat is gone.
  await page.focus(`#chatList [data-key="chat:${apples}"]`); await page.keyboard.press('Delete');
  assert.equal(await undoToast(), 'Chat deleted');
  await page.click('#toast .toast-x');
  assert.equal(await S(id => window.__sl.app.chats.some(c => c.id === id), apples), false);
});

test('a right click on a row opens the menu of that row at its ⋯, not the menu of the browser', async () => {
  await closeAll();
  await page.click(`#chatList [data-key="chat-more:${pears}"]`); await page.waitForSelector('.menu');
  const lines = await menuLines(); await closeAll();
  await page.evaluate(() => { window.__browserMenu = null; window.addEventListener('contextmenu', e => { window.__browserMenu = !e.defaultPrevented; }, { once: true }); });
  await page.click(`#chatList [data-key="chat:${pears}"]`, { button: 'right' }); await page.waitForSelector('.menu');
  assert.deepEqual(await menuLines(), lines);
  assert.equal(await page.evaluate(() => window.__browserMenu), false);
  assert.equal(await page.getAttribute(`#chatList [data-key="chat-more:${pears}"]`, 'aria-expanded'), 'true');
  assert.equal(await page.evaluate(() => document.querySelector('.menu')._anchor.dataset.key), 'chat-more:' + pears);
  // Esc gives the focus to the name of the chat that was clicked.
  await page.keyboard.press('Escape');
  assert.equal(await listFocus(), 'chat:' + pears);
  // On the row of a project: the menu of the project.
  await page.click('#chatList [data-key="project:garden"]', { button: 'right' }); await page.waitForSelector('.menu');
  assert.deepEqual((await menuLines()).map(l => l.replace(/^\{\w+\} /, '')), ['Edit name and instructions', 'Project files (1)', 'Delete project']);
  await closeAll();
});

// A name of one long word (a project named after a file or an address) wraps inside its line of a menu instead of
// pushing the menu wider than the screen: in + › Move to project on a 360 px phone the check mark of the chat's project
// stays on the screen, and the menu does not scroll sideways. The + menu, which names the project on its line, too.
// (With the chat open the line reads Move to project: changed on purpose, IMPROVE4 gui-6.)
test('a project named with one 80-character word keeps its check mark inside Move to project at 360 px', async () => {
  const touch = await open(app, { viewport: { width: 360, height: 640 }, context: { hasTouch: true, isMobile: true } }), p = touch.page;
  try {
    const WORD = 'Quarterlyreportsandinvoicesofthegardeningcooperativeforallofthisyearandthelast12';
    assert.equal(WORD.length, 80);
    await touch.sl(w => { const sl = window.__sl, pid = 'pl' + Math.random().toString(36).slice(2, 7), id = 'cl' + Math.random().toString(36).slice(2, 7), at = Date.now();
      sl.projects.push({ id: pid, name: w, instructions: '' }); sl.saveProjects();
      sl.chats.push({ id, title: 'Invoices', pinned: false, createdAt: at, updatedAt: at, titled: true, projectId: pid,
        messages: [{ role: 'user', content: [{ type: 'text', text: 'hi' }] }, { role: 'assistant', content: [{ type: 'text', text: 'hello' }], provider: 'anthropic', model: 'claude-haiku-5-5' }] });
      sl.saveChats(); sl.renderAll(); sl.openChat(id); }, WORD);
    const fits = () => p.evaluate(() => { const m = [...document.querySelectorAll('.menu')].pop(), c = m.querySelector('.check');
      return { sideways: m.scrollWidth > m.clientWidth + 1, menuRight: Math.round(m.getBoundingClientRect().right), check: c ? Math.round(c.getBoundingClientRect().right) : null, width: innerWidth }; });
    await p.click('#attach'); await p.waitForSelector('.menu');
    const plus = await fits();
    await p.locator('.menu > button', { hasText: /^Move to project/ }).first().click();
    await p.waitForFunction(w => [...document.querySelectorAll('.menu > button')].some(b => b.textContent.includes(w)), WORD);
    const add = await fits();
    assert.ok(add.check !== null, 'the project of the chat has its check mark');
    assert.ok(add.check <= add.width && !add.sideways && add.menuRight <= add.width, `Move to project: ${JSON.stringify(add)}`);
    assert.ok(!plus.sideways && plus.menuRight <= plus.width, `the + menu: ${JSON.stringify(plus)}`);
    assert.deepEqual(touch.errors.filter(e => !/Failed to load resource/.test(e)), []);
  } finally { await touch.close(); }
});

// What a line shows at its right keeps its own size: the 'On' of Work plan, Compare models and Privacy mask stands on one
// line, and the arrow of a line with a submenu stays 14 px wide, also when the name of the line has a long text under
// it, on a computer and on a phone. Only a long value there (the name of a project) is held to half the line.
test('the On of a mode that is on stands on one line in the + menu, and the arrows keep their size', async () => {
  const seen = p => p.evaluate(() => {
    const m = [...document.querySelectorAll('.menu')].pop(), out = { on: [], arrows: [] };
    for (const r of m.querySelectorAll(':scope > button > .right')) {
      const name = r.parentElement.querySelector(':scope > span').childNodes[0].textContent.trim(), svg = r.querySelector('svg');
      const text = [...r.childNodes].find(n => n.nodeType === 3 && n.data.trim());
      if (text && text.data.trim() === 'On') {
        const range = document.createRange(); range.selectNodeContents(text);
        out.on.push([name, new Set([...range.getClientRects()].filter(x => x.width > 0.5).map(x => Math.round(x.top))).size]);
      }
      if (svg) out.arrows.push([name, Math.round(svg.getBoundingClientRect().width)]);
    }
    return out;
  });
  for (const [width, touch] of [[1280, false], [360, true]]) {
    const tab = await open(app, { viewport: { width, height: 800 }, ...(touch ? { context: { hasTouch: true, isMobile: true } } : {}) }), p = tab.page;
    try {
      await tab.sl(() => { const sl = window.__sl, S = sl.S; S.planMode = true; S.compare = { ...(S.compare || {}), on: true }; S.mask = { ...(S.mask || {}), on: true }; sl.saveSettings(); sl.renderAll(); });
      await p.click('#attach'); await p.waitForSelector('.menu');
      const got = await seen(p);
      assert.deepEqual(got.on.map(x => x[0]).sort(), ['Compare models', 'Privacy mask', 'Work plan'], `at ${width} px the lines with On: ${JSON.stringify(got.on)}`);
      assert.deepEqual(got.on.filter(x => x[1] !== 1), [], `at ${width} px these On stand on more than one line`);
      assert.ok(got.arrows.length >= 4, `at ${width} px the arrows: ${JSON.stringify(got.arrows)}`);
      assert.deepEqual(got.arrows.filter(x => x[1] !== 14), [], `at ${width} px these arrows are not 14 px wide`);
      await p.keyboard.press('Escape');
      assert.deepEqual(tab.errors.filter(e => !/Failed to load resource/.test(e)), []);
    } finally {
      await tab.sl(() => { const sl = window.__sl, S = sl.S; S.planMode = false; S.compare = { ...(S.compare || {}), on: false }; S.mask = { ...(S.mask || {}), on: false }; sl.saveSettings(); }).catch(() => {});
      await tab.close();
    }
  }
});

test('the page logged no errors', () => { assert.deepEqual(ui.errors.filter(e => !/Failed to load resource/.test(e)), []); });
