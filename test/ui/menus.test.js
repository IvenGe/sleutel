'use strict';
// The general parts of the screen and the lists that main.js hands them: the lines of the + menu, the pills above the
// message box, the / list, the pages of Settings and what is painted again when another chat is opened. Each test reads
// what the page shows and compares it with what the page showed before these parts were given their lists. The first test
// is about the settings of a brand-new browser, so it has to run first.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { stack, open, done } = require('./lib');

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
// The list closes itself 150 ms after the message box loses the focus (to a dialog, say): that must have happened before the
// next command is typed, or it closes the list of that one.
const run = async command => { await page.waitForTimeout(200); await page.fill('#input', command); await page.waitForSelector('#slash:not([hidden])'); await page.press('#input', 'Enter'); };
const S = (fn, arg) => ui.sl(fn, arg);
const stillWriting = () => page.evaluate(() => document.querySelector('#send').getAttribute('aria-label') === 'Stop reply');

const KEYS = ['keys', 'localUrl', 'localKey', 'effort', 'effortOk', 'provider', 'name', 'theme', 'system', 'maxTokens', 'autoTitle', 'fileHint', 'model', 'models',
  'sideClosed', 'skills', 'connectors', 'saved', 'saveWeb', 'tierModels', 'memory', 'compare', 'readLinks', 'voice', 'spend', 'sandbox', 'prompts', 'mask', 'council'];
// The settings of the account this browser holds (core/storage.js): a page that opened before the sign-in keeps its own under the old name.
test('a new browser stores its settings with their keys in the same order as before, here and on the server', async () => {
  const got = await S(async () => {
    const k = (a => a ? `sleutel.u.${a}.settings.v1` : 'sleutel.settings.v1')(localStorage.getItem('sleutel.account')), sync = await window.__sl.sync.api('GET', '/sync?since=0');
    return { live: Object.keys(window.__sl.S), stored: Object.keys(JSON.parse(localStorage.getItem(k))), server: sync.settings ? Object.keys(sync.settings.data) : null };
  });
  assert.deepEqual(got.live, KEYS);
  assert.deepEqual(got.stored, KEYS);
  assert.deepEqual(got.server, KEYS.filter(k => k !== 'sideClosed'));      // whether the sidebar is closed stays on the device
});

const PLUS_TOP = ['{clip} Add files or photos [Ctrl+U]', '{camera} Take a screenshot', '{spark} Create · Diagrams, presentations, images, charts and more [>]',
  '{slashIco} Prompts and commands · Use one, or type / in the box [>]'];
const PLUS_END = ['#  ', '{gear} Settings · Models and keys, memory, appearance, privacy'];
// A line that opens a menu has its arrow and says so (aria-haspopup); Multi-agent and Computer still pass a blank right
// text of their own, which the arrow follows.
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
    '{terminal} Computer · Sleutel runs commands in an isolated Linux sandbox [ >]',
    '# Modes',
    '{list} Work plan · Big tasks are split into steps and done one by one [>]',
    '{agents} Multi-agent · Several agents discuss, then one answer [ >]',
    '{cols} Compare models · Other models answer the same question, under the reply [>]',
    '{leaf} Save tokens · Your local model answers first [>]',
    '{shield} Privacy mask · Cloud models see ⟦NAME-1⟧ instead of real names [>]',
    ...PLUS_END]);
  await page.click('#attach'); await page.waitForSelector('.menu');
  const kinds = await page.evaluate(() => [...document.querySelectorAll('.menu [role^="menuitem"]')].map(b => `${b.getAttribute('role')}${b.hasAttribute('aria-haspopup') ? ' ' + b.getAttribute('aria-haspopup') : ''}`));
  await closeAll();
  assert.deepEqual(kinds, ['menuitem', 'menuitem', 'menuitem menu', 'menuitem menu', 'menuitem menu', 'menuitemcheckbox', 'menuitemcheckbox', 'menuitemcheckbox',
    'menuitem menu', 'menuitem menu', 'menuitem', 'menuitem menu', 'menuitem menu', 'menuitem menu', 'menuitem menu', 'menuitem menu', 'menuitem']);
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
    return { text: i.value, focus: document.activeElement === i, caretAtEnd: i.selectionStart === i.value.length && i.selectionEnd === i.value.length, send: !document.querySelector('#send').disabled }; });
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
    ['App › {gear} General', 'General: What is set up at a glance, how replies are made, and this app.', '## Replies: .two #fMax #fTitles, .field #fFiles', foot],
    ['App › {brain} Personalization', 'Personalization: What Sleutel knows about you: your name, your instructions and what it remembers.', '## About you: [420px] .field #fName, .field #fSystem', '## Memory: #setMemory', foot],
    ['App › {palette} Appearance', 'Appearance: Theme, colour, text size and motion. Saved with your settings, so your other devices look the same.', '## Look: #setLook', foot],
    ['App › {speaker} Voice', 'Voice: Reading replies aloud, and speaking instead of typing.', '#setVoice', foot],
    ['App › {bell} Notifications', 'Notifications: Messages from Sleutel while it is open in another tab or window. Set per device.', foot],
    ['App › {slashIco} Prompts & commands', 'Prompts & commands: Your own / prompts, the built-in commands, and the keyboard shortcuts.', foot],
    ['AI › {key} Models & keys', 'Models & keys: The AI services you use and the model on your own computer. A service is saved as soon as it is added.',
      '## Your AI services: #setMine', '## Add a service: .set-rows #keyBlocks #key-anthropic-n, #setServices',
      '## On this computer (Sleutel has one local model; add other servers by their address.): .set-rows #fLocal-n #fLocal-d, #setFound', foot],
    ['AI › {plug} Tools', 'Tools: What Sleutel can use in a chat. These are the same switches as in the + menu. What you turn on stays on for every chat.', '## Computer: #setComputerTool', foot],
    ['AI › {agents} Modes', 'Modes: Ways of answering. These are the same switches as in the + menu. What you turn on stays on for every chat.', '## Multi-agent: #setCouncil', foot],
    ['AI › {coin} Usage & costs', 'Usage & costs: What your use of the AI services costs, by estimate.', '#setUsage', foot],
    ['Automation › {terminal} Computer', 'Computer: The Linux sandbox where Sleutel runs commands: its environments, when it asks you, and what runs on the server.', '#setSandbox', '## Agent programs: #setAgents', foot],
    ['Automation › {clock} Scheduled tasks', 'Scheduled tasks: What Sleutel does on the server at a set time, also when your devices are off.', '## Tasks: #setTasks', foot],
    ['Data & privacy › {shield} Security', 'Security: Encryption with your passphrase, and locking Sleutel.', '## Encryption: .field #lockRow #lockHelp', foot],
    ['Data & privacy › {lock} Passwords & keys', 'Passwords & keys: Every key and password Sleutel keeps, in one place. Never sent to an AI service.', foot],
    ['Data & privacy › {archive} Data controls', 'Data controls: Shared links, archived chats, backups and deleting your chats.', '## Shared links: #setShares', '## Your chats: .field #exportBtn #importBtn', foot],
    ['Data & privacy › {storage} Storage', 'Storage: How much this browser keeps for Sleutel, and what takes the space.', foot],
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

// A chat of its own, called Roses, in the project Garden, which has one file. It is opened every time it is asked for.
let roses = null;
async function openRoses() {
  await closeAll();
  if (!roses) {
    await page.click('#newChat'); await ui.say('say: Roses want sun.'); await ui.reply(/Roses want sun/);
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

// renderAll() runs the painters that main.js lists. Opening another chat shows that they ran.
test('opening another chat paints the list, the conversation, the pills and the canvas again', async () => {
  await openRoses();
  await run('/canvas'); await page.waitForSelector('#canvas:not([hidden])');
  await page.click('#newChat'); await ui.say('say: Tulips want cold.'); await ui.reply(/Tulips want cold/);
  const tulips = await S(() => { const sl = window.__sl, c = sl.current(); c.title = 'Tulips'; sl.saveChats(); return c.id; });
  const screen = () => page.evaluate(() => ({ active: (document.querySelector('#chatList .chat-item.is-active') || {}).textContent || '', thread: document.querySelector('#thread').innerText.includes('Tulips want cold'),
    pills: [...document.querySelectorAll('#modes .pill-text')].map(p => p.textContent), canvas: !document.querySelector('#canvas').hidden }));
  try {
    await S(id => window.__sl.openChat(id), roses);
    assert.deepEqual(await screen(), { active: 'Roses', thread: false, pills: ['Garden'], canvas: true });
    await S(id => window.__sl.openChat(id), tulips);
    assert.deepEqual(await screen(), { active: 'Tulips', thread: true, pills: [], canvas: false });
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
const PLUS_ALL_ON = [...PLUS_TOP,
  '# Project',
  '{folder} Add to project [Garden>]',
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
  'Compare — Other models answer too, side by side',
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
// focus back after Esc. A line that switches something draws the menu again at the pill, with the focus on that line. A
// greyed pill says why at the top of its menu, where a touch screen can read it; the one pill of Web search and Research
// has no menu. The cross is a button of its own: it turns the pill off and opens nothing, and on the project pill it says
// that it takes the chat out of the project.
test('a pill opens the menu of its + menu line, and its cross turns it off', async () => {
  await everything(true);
  const text = t => page.locator('#modes .pill-text', { hasText: new RegExp('^' + t + '$') });
  const state = () => page.evaluate(() => { const a = document.activeElement, line = a.closest('.menu');
    return { expanded: [...document.querySelectorAll('[aria-expanded="true"]')].map(b => b.id || b.textContent), focus: line ? a.querySelector('span').firstChild.textContent : a.textContent }; });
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
    assert.match((await menuLines()).find(l => l.includes('Let me check the plan first')), /✓$/);
    await closeAll();

    await text('Save tokens').click(); await page.waitForSelector('.menu');
    assert.deepEqual((await menuLines()).slice(0, 3), ['! Connect a local model in Settings to use this', '{back} Back', '{key} Connect a local model first']);
    await closeAll();
    assert.deepEqual(await text('Research').evaluate(t => [t.tagName, t.hasAttribute('aria-haspopup')]), ['SPAN', false]);

    assert.deepEqual(await page.locator('#modes .pill-x').evaluateAll(xs => xs.map(x => x.getAttribute('aria-label'))), ['Take out of Garden', 'Turn off Research',
      'Turn off Plain language', 'Turn off Study coach', 'Turn off Tickets', 'Turn off Computer', 'Turn off Work plan', 'Turn off 3 agents', 'Turn off Compare',
      'Turn off Save tokens', 'Turn off Privacy mask']);
    await page.click('#modes .pill-x[aria-label="Turn off Compare"]');
    assert.equal(await page.locator('.menu').count(), 0);
    assert.equal(await text('Compare').count(), 0);
    assert.equal(await S(() => window.__sl.S.compare.on), false);
  } finally { await closeAll(); await S(() => { window.__sl.S.planReview = false; window.__sl.saveSettings(); }); await everything(false); }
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
// closes, the box is a plain text box again. A list that opens anew starts on its first line.
test('the message box is a combobox while the / list is open', async () => {
  const aria = () => page.evaluate(() => {
    const i = document.querySelector('#input'), a = {};
    for (const n of ['role', 'aria-expanded', 'aria-controls', 'aria-autocomplete', 'aria-activedescendant']) if (i.hasAttribute(n)) a[n] = i.getAttribute(n);
    const d = a['aria-activedescendant'] && document.getElementById(a['aria-activedescendant']);
    return { ...a, chosen: d ? `${d.getAttribute('role')} ${d.getAttribute('aria-selected')} ${d.querySelector('b').textContent}` : null, selected: document.querySelectorAll('#slash [aria-selected="true"]').length };
  });
  const combo = { role: 'combobox', 'aria-expanded': 'true', 'aria-controls': 'slash', 'aria-autocomplete': 'list' };
  try {
    // The list closes itself 150 ms after the message box lost the focus (see run above): that has to be over first.
    await closeAll(); await page.fill('#input', ''); await page.waitForTimeout(200);
    assert.deepEqual(await aria(), { chosen: null, selected: 0 });
    await page.fill('#input', '/'); await page.waitForSelector('#slash:not([hidden])');
    assert.deepEqual(await aria(), { ...combo, 'aria-activedescendant': 'slash-0', chosen: 'option true /summarize', selected: 1 });
    await page.press('#input', 'ArrowDown');
    assert.deepEqual(await aria(), { ...combo, 'aria-activedescendant': 'slash-1', chosen: 'option true /translate', selected: 1 });
    await page.fill('#input', '/zzz'); await page.waitForSelector('#slash .slash-note');
    assert.equal(await page.textContent('#slash .slash-note'), 'No prompt or command with that name. Add your own under + › Prompts and commands.');
    assert.deepEqual(await aria(), { ...combo, chosen: null, selected: 0 });
    await page.press('#input', 'Escape');
    assert.equal(await page.isHidden('#slash'), true);
    assert.deepEqual(await aria(), { chosen: null, selected: 0 });
    await page.fill('#input', '/'); await page.waitForSelector('#slash:not([hidden])');
    assert.equal((await aria()).chosen, 'option true /summarize');
  } finally { await page.fill('#input', ''); }
});

// The start screen says how to open the / list, and, with a pointer that can hover, which key shows the shortcuts; a
// chat that has begun does not show it. A touch screen gets the first sentence only: it opens in a browser of its own
// whose calls to the server all fail, so it changes nothing for the other tests.
test('the start screen says how to open the / list and the shortcuts', async () => {
  await closeAll(); await page.click('#newChat');
  assert.equal(await page.isVisible('#startHint'), true);
  assert.equal(await page.textContent('#startHint'), 'Type / for your prompts and commands. Press ? for shortcuts.');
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

test('the page logged no errors', () => { assert.deepEqual(ui.errors.filter(e => !/Failed to load resource/.test(e)), []); });
