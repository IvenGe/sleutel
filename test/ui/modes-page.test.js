'use strict';
// Settings › Modes and what the modes show around the chat: the page holds the same switches as the menus of the + menu,
// the answers of other models stand under the buttons of the reply with buttons of their own, and a work plan has a
// button in the top bar and, on a phone, folds into one line under it. With a Sleutel of its own (see lib.js):
//   SLEUTEL_RUNNER_URL=http://127.0.0.1:18790 SLEUTEL_RUNNER_TOKEN=test node --test test/ui/modes-page.test.js
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { stack, open, done } = require('./lib');

let app, ui, page, phone, start;
// While its tab is in view the page asks the server for news every 30 seconds and then swaps its chats for the server's
// copies. Here the tabs say they are in the background, so that no test depends on where those 30 seconds fall.
const background = () => { Object.defineProperty(document, 'visibilityState', { get: () => 'hidden', configurable: true }); };
before(async () => {
  app = await stack(); ui = await open(app); page = ui.page;
  await ui.ctx.addInitScript(background); await ui.sl(background);
  await ui.use('anthropic', 'claude-sonnet-5');
  // No request for a name of the chat after the first answer.
  start = await ui.sl(() => { const S = window.__sl.S; S.autoTitle = false; window.__sl.saveSettings(); return JSON.stringify(S); });
});
after(async () => { if (phone) await phone.close(); if (ui) await ui.close(); if (app) await app.stop(); await done(); });

/* ---- the screen ---- */
const S = (fn, arg) => ui.sl(fn, arg);
const esc = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
// A line of the open menu, by the start of its text.
const lineOf = (label, p = page) => p.locator('.menu button', { hasText: new RegExp('^' + esc(label)) }).first();
const closeAll = async (p = page) => { for (let i = 0; i < 4 && await p.evaluate(() => !!document.querySelector('.menu, dialog[open]')); i++) await p.keyboard.press('Escape'); };
// Opens the + menu and goes down it: plus('Save tokens', 'Extreme saving').
async function plus(...labels) { await closeAll(); await page.click('#attach'); for (const l of labels) await lineOf(l).click(); }
// The open menu, a line of text per row: '# …' for a heading, '= …' for the note under it, '! …' for the text above its
// lines, '{icon} label' for an item (its icon named after its key in core/icons.js), a switch ending in (on) or (off).
const menuLines = (p = page) => p.evaluate(async () => {
  const { I } = await import('/app/core/icons.js');
  const shape = html => { const t = document.createElement('template'); t.innerHTML = html; const s = t.content.querySelector('svg'); return s ? s.innerHTML : ''; };
  const icons = new Map(Object.entries(I).map(([k, v]) => [shape(typeof v === 'function' ? v() : v), k]));
  return [...document.querySelector('.menu').children].map(n => {
    if (n.classList.contains('menu-head')) return '# ' + n.textContent;
    if (n.classList.contains('menu-note')) return '= ' + n.textContent;
    if (n.classList.contains('menu-intro')) return '! ' + n.textContent;
    const label = n.querySelector('span'), icon = n.querySelector(':scope > svg');
    const on = n.getAttribute('role') === 'menuitemcheckbox' ? ` (${n.getAttribute('aria-checked') === 'true' ? 'on' : 'off'})` : '';
    return (icon ? `{${icons.get(icon.innerHTML) || '?'}} ` : '') + label.childNodes[0].textContent + on;
  });
});
// The pills as 'text — title', with '(off)' in front of a pill that is greyed out.
const pills = (p = page) => p.evaluate(() => [...document.querySelectorAll('#modes .pill')].map(x => `${x.classList.contains('is-off') ? '(off) ' : ''}${x.querySelector('.pill-text').textContent} — ${x.title}`));
const foot = () => page.locator('#setFootNote').innerText();
// Settings, open at the part with this id.
const settingsAt = async id => { await closeAll(); await S(t => window.__sl.openSettingsAt(t), id); await page.waitForSelector('#settings[open]'); };
// The rows of a box of Settings, one line each: 'name | the line under it | its controls', a nested row indented. A
// control is 'switch on', 'switch off', 'select <what it shows>' or 'button <label>', with ' (disabled)' when it cannot
// be used; a status line under a row is '(status) …', and one at the end of the box too.
const rows = box => page.evaluate(id => [...document.getElementById(id).querySelectorAll('.set-row, :scope > .key-status')].map(r => {
  if (r.matches('.key-status')) return '(status) ' + r.textContent;
  const name = r.querySelector('.set-row-name').textContent, desc = (r.querySelector('.set-row-desc') || {}).textContent || '';
  const ctl = [...r.querySelectorAll('.set-row-ctl input, .set-row-ctl select, .set-row-ctl button')].map(c => (c.matches('select') ? 'select ' + (c.selectedOptions[0] || {}).textContent
    : c.matches('input') ? 'switch ' + (c.checked ? 'on' : 'off') : 'button ' + c.textContent.trim()) + (c.disabled ? ' (disabled)' : '')).join(', ');
  const st = r.querySelector('.key-status');
  return `${r.classList.contains('is-sub') ? '  ' : ''}${name} | ${desc} | ${ctl}${st && st.textContent ? ' | (status) ' + st.textContent : ''}`;
}), box);
const answer = (p = page) => p.locator('.msg-assistant').last();
// The heights of the buttons under the answer of another model, in pixels.
const heights = card => card.locator('.cmp-actions .btn').evaluateAll(l => l.map(b => Math.round(b.getBoundingClientRect().height)));
// What a screen reader says after the name of a control: the texts that aria-describedby points at.
const description = loc => loc.evaluate(e => (e.getAttribute('aria-describedby') || '').split(/\s+/).filter(Boolean)
  .map(id => document.getElementById(id).textContent).join(' | '));
// The control that has the focus, by what a screen reader calls it: 'BODY' when nothing has it, and for a button in the
// answer of another model the name of that model in front.
const focusName = () => page.evaluate(() => {
  const a = document.activeElement, card = a && a.closest('.cmp-card');
  if (!a || a === document.body) return 'BODY';
  return (card ? card.querySelector('.cmp-name').textContent + ' › ' : '') + (a.id === 'input' ? '#input' : a.getAttribute('aria-label') || a.textContent.trim());
});

/* ---- the pretend models ---- */
// The instructions of a request: a request to Claude for a reply sends them as text blocks with a cache marker (SEND step 4).
const sysOf = r => r.format === 'anthropic' ? [].concat(r.body.system || []).map(b => typeof b === 'string' ? b : b.text || '').join('\n') : ((r.body.messages || []).find(m => m.role === 'system') || {}).content || r.body.instructions || '';
// The note for this message: what Sleutel adds after the person's words in the newest question of a request to Claude
// (what the agents said, the step of a work plan, the canvas, passages of the project's files); the other services get it
// in the instructions (sysOf).
const LEAD = 'Notes from Sleutel for this message (the user did not write these):';
const noteOf = r => { const u = [...(r.body.messages || r.body.input || [])].reverse().find(m => m.role === 'user'), c = u ? u.content : '';
  const t = typeof c === 'string' ? c : (c || []).map(b => b.text || '').join('\n'), i = t.indexOf(LEAD); return i < 0 ? '' : t.slice(i); };
const stepOf = r => +(/Do only step (\d+) now/.exec(sysOf(r) + '\n' + noteOf(r)) || [])[1] || 0;      // Claude has the step in the note
const PLAN = { title: 'Five chapters', steps: ['one', 'two', 'three', 'four', 'five'].map(n => ({ title: 'Write chapter ' + n })) };
// The planner and the worker: this plan, then 'Result of step n.' for every step; broken: the steps that fail.
const planner = (broken = []) => r => /You plan work for a chat assistant/.test(sysOf(r)) ? { text: JSON.stringify(PLAN) }
  : stepOf(r) && broken.includes(stepOf(r)) ? { error: { status: 500, message: `Step ${stepOf(r)} broke.` } } : stepOf(r) && r.stream ? { text: `Result of step ${stepOf(r)}.` } : null;
const twice = r => /A or B/.test(r.said) ? (!r.stream ? { text: 'Haiku says **B**.' } : { text: 'Sonnet says A.' }) : null;

// Every test starts from the same place: Settings and menus closed, the settings of a new account with Claude Sonnet 5 as
// the chat model, an empty new chat. local: a model on this computer is connected too. set: settings on top of that.
async function fresh({ local = false, set = {} } = {}) {
  await closeAll(); app.model.script(null);
  await S(([was, more]) => {
    const s = window.__sl.S; Object.keys(s).forEach(k => delete s[k]); Object.assign(s, JSON.parse(was));
    for (const [k, v] of Object.entries(more)) s[k] = v && typeof v === 'object' && !Array.isArray(v) ? { ...s[k], ...v } : v;
    window.__sl.saveSettings(); window.__sl.renderModes();
  }, [start, set]);
  if (local) await ui.use('local', 'local-test-model');
  await ui.use('anthropic', 'claude-sonnet-5');
  await page.click('#newChat');
  app.model.requests.length = 0;
}

/* ================= Settings › Modes ================= */
test('Settings › Modes: a section for each mode, with the switches and choices of its menu', async () => {
  await fresh({ local: true, set: { mask: { words: ['Acme', 'Project Blue', 'Zeta', 'Ostrich'] }, saved: { local: 41, frontier: 19, trimmed: 0 } } });
  await settingsAt('setPlan');
  assert.deepEqual(await page.evaluate(() => [...document.querySelector('#settings .set-sec:not([hidden])').querySelectorAll(':scope > .set-section')].filter(x => !x.hidden)
    .map(x => x.querySelector(':scope > .set-section-head .set-section-title').textContent)), ['Work plan', 'Multi-agent', 'Compare models', 'Save tokens', 'Privacy mask']);
  assert.deepEqual(await rows('setPlan'), [
    'Work plan | Big requests become a plan of steps, done one by one. Each step is a request, and with Multi-agent on every agent asks in every round too. | switch off',
    '  Let me check the plan first | You start the steps yourself, after editing them if you like. | switch off (disabled)',
    "  Pause after | The plan pauses before it would ask more requests than this in one go, and when this month's costs are over your budget (Usage & costs). A step is never cut short, so one that runs commands can go past it. Continue goes on. | select 40 requests (disabled)"]);
  assert.deepEqual(await rows('setCompare'), [
    'Compare models | Other models answer the same question, under the reply. | switch off',
    'Compare with | Up to 2 models. | select None, select None']);
  assert.deepEqual(await rows('setSaveTokens'), [
    'Save tokens | Your local model answers easy questions; the rest goes to the cloud model. | switch off',
    '  Extreme saving | Your local model also shortens what goes to the cloud, and answers are kept brief. | switch off (disabled)',
    'Local model that reads each question first |  | select local-test-model',
    'Models the router may choose from | ' + await S(() => document.getElementById('saveAllowed-d').textContent) + ' | button Choose',
    '  Search the web when needed | Turns on web search for questions about current things. | switch on (disabled)',        // on from the start, as before
    '(status) So far 41 of 60 questions stayed on your computer.']);
  assert.deepEqual(await rows('setMask'), [
    'Privacy mask | Cloud models see ⟦NAME-1⟧ instead of names, companies, e-mails, phone and account numbers, also inside PDFs. | switch off',
    '  Let your local model spot names | It reads each message first and adds the names it finds. | switch on (disabled)',     // on from the start too
    '  Wait for your local model | How long it may take to look for names. When it does not finish, or cannot be reached, nothing is sent and the reply says so, with Retry. | select 3 minutes (disabled)',
    'Words to always hide | 4 words | button Edit']);
  assert.equal(await page.getAttribute('#saveAllowed', 'aria-haspopup'), 'menu');
  // without a model on this computer, Save tokens asks for one, and the local model cannot spot names
  await fresh();
  await settingsAt('setSaveTokens');
  assert.deepEqual(await rows('setSaveTokens'), ['Needs a local model | It reads each question first and passes on only what it cannot handle. | button Connect']);
  assert.deepEqual((await rows('setMask'))[1], '  Let your local model spot names | Needs a local model. | button Connect (disabled)');
  await closeAll();
});

// How many requests a run of a work plan may ask before it pauses: a choice under the Work plan switch, saved with Undo
// as every setting of the page, and said in the note of + › Work plan.
test('Pause after is one setting: chosen in Settings, it holds for the next plan', async () => {
  await fresh();
  await settingsAt('planLimit');
  assert.deepEqual(await page.locator('#planLimit option').allInnerTexts(), ['10 requests', '20 requests', '40 requests', '100 requests', '200 requests']);
  assert.equal(await page.inputValue('#planLimit'), '40');
  assert.equal(await page.isDisabled('#planLimit'), true, 'while Work plan is off');
  await page.check('#planOn');
  assert.equal(await page.isDisabled('#planLimit'), false);
  await page.selectOption('#planLimit', '10');
  assert.equal(await foot(), 'Saved: Pause after');
  assert.equal(await S(() => window.__sl.S.planLimit), 10);
  await plus('Work plan');
  assert.match(await page.locator('.menu .menu-note').innerText(), /It pauses at 10 requests, and Continue goes on\./);
  // Undo puts the limit of before back
  await settingsAt('planLimit');
  await page.selectOption('#planLimit', '200');
  assert.equal(await S(() => window.__sl.S.planLimit), 200);
  await page.click('#setUndo');
  assert.equal(await S(() => window.__sl.S.planLimit), 10);
  assert.equal(await page.inputValue('#planLimit'), '10');
  await closeAll();
});

// Save tokens switched on, and then the model on this computer gone (its address removed here or on another device): the
// pill is greyed out and says why, and Modes and the + menu still show its switch, to switch it off. Off, Extreme saving
// is off too, and the pill and the switch in the menu are gone.
const WAITING = 'On, but no local model can answer now: every question goes to the model next to the send button.';
test('Save tokens that is on while no local model can answer can be switched off on Modes and in the + menu', async () => {
  const on = () => S(() => [window.__sl.S.saveTokens, window.__sl.S.saveExtreme]);
  await fresh({ set: { saveTokens: true, saveExtreme: true } });
  assert.deepEqual(await pills(), ['(off) Extreme saving — Connect a local model in Settings to use this']);
  await settingsAt('setSaveTokens');
  assert.deepEqual(await rows('setSaveTokens'), [
    `Save tokens | ${WAITING} | switch on`,
    'Needs a local model | It reads each question first and passes on only what it cannot handle. | button Connect']);
  await page.focus('#saveOn'); await page.keyboard.press('Space');
  assert.equal(await foot(), 'Saved: Save tokens');
  assert.deepEqual(await on(), [false, false]);
  // the switch keeps the focus, and its line says what it is now
  assert.deepEqual(await rows('setSaveTokens'), [
    'Save tokens | Off. It works once a local model is connected. | switch off',
    'Needs a local model | It reads each question first and passes on only what it cannot handle. | button Connect']);
  assert.equal(await page.evaluate(() => document.activeElement.id), 'saveOn');
  // Undo puts it back as it was
  await page.click('#setUndo');
  assert.deepEqual(await on(), [true, true]);
  assert.equal((await rows('setSaveTokens'))[0], `Save tokens | ${WAITING} | switch on`);
  await page.uncheck('#saveOn');
  await closeAll();
  assert.deepEqual(await pills(), []);
  // the same in the + menu: the switch above the way to connect a local model, gone once it is off
  await fresh({ set: { saveTokens: true, saveExtreme: true } });
  await plus('Save tokens');
  assert.deepEqual((await menuLines()).slice(0, 3), ['{back} Back', '{leaf} Save tokens (on)', '{key} Connect a local model first']);
  assert.equal(await lineOf('Save tokens').locator('.menu-sub').innerText(), 'On, but waiting for a local model');
  await lineOf('Save tokens').click();
  assert.deepEqual(await on(), [false, false]);
  assert.deepEqual((await menuLines()).slice(0, 2), ['{back} Back', '{key} Connect a local model first']);
  await closeAll();
  assert.deepEqual(await pills(), []);
});

// For each switch: where it is in Settings, and the way to its line in the + menu.
const SWITCHES = [['planOn', 'Work plan', ['Work plan', 'Work plan']], ['planReview', 'Let me check the plan first', ['Work plan', 'Let me check the plan first']],
  ['cmpOn', 'Compare models', ['Compare models', 'Compare models']],
  ['saveOn', 'Save tokens', ['Save tokens', 'Save tokens']], ['saveExtreme', 'Extreme saving', ['Save tokens', 'Extreme saving']], ['saveWeb', 'Search the web when needed', ['Save tokens', 'Search the web when needed']],
  ['maskOn', 'Privacy mask', ['Privacy mask', 'Privacy mask']], ['maskDetect', 'Let your local model spot names', ['Privacy mask', 'Let your local model spot names']]];

test('a switch on Modes and the + menu line are the same setting', async () => {
  await fresh({ local: true, set: { saveWeb: false, mask: { detect: false } } });          // two that are on from the start
  const line = async path => { await plus(...path.slice(0, -1)); const l = lineOf(path[path.length - 1]); const v = [await l.getAttribute('role'), await l.getAttribute('aria-checked')]; return v; };
  // switched on in Settings, each is on in its menu
  for (const [id, label, path] of SWITCHES) {
    await settingsAt(id);
    await page.check('#' + id);
    assert.equal(await foot(), 'Saved: ' + label, id);
    assert.deepEqual(await line(path), ['menuitemcheckbox', 'true'], id);
  }
  await closeAll();
  assert.deepEqual(await pills(), ['Work plan — Your request is turned into a plan of steps that are done one by one', '(off) Compare — Pick one or two models to compare with',
    'Extreme saving — Your local model answers first and passes on what it cannot handle', 'Privacy mask — Names, e-mails, numbers and your own words are replaced before anything goes to a cloud model']);
  // switched off in the menu, each is off in Settings; the nested ones first
  for (const [id, , path] of SWITCHES.slice().reverse()) {
    await plus(...path);
    assert.equal(await lineOf(path[path.length - 1]).getAttribute('aria-checked'), 'false', id);
    await settingsAt(id);
    assert.equal(await page.isChecked('#' + id), false, id);
  }
  // a choice is one setting too: the model to compare with, and the local model that reads each question first
  await settingsAt('cmpWith1');
  await page.selectOption('#cmpWith1', 'anthropic::claude-haiku-5-5');
  assert.equal(await foot(), 'Saved: Compare with');
  await plus('Compare models');
  assert.equal(await lineOf('Claude Haiku 5.5').getAttribute('aria-checked'), 'true');
  await lineOf('Claude Haiku 5.5').click();
  await settingsAt('cmpWith1');
  assert.equal(await page.inputValue('#cmpWith1'), '');
  await plus('Save tokens');
  assert.equal(await lineOf('local-test-model').getAttribute('role'), 'menuitemradio');
  assert.equal(await lineOf('local-test-model').getAttribute('aria-checked'), 'true');
  assert.equal(await lineOf('Models the router may choose from').getAttribute('aria-haspopup'), 'menu');
  await closeAll();
});

// The local model server of the test lists one model; for a choice of the model that reads each question first it lists two.
const TWO_LOCAL = { object: 'list', data: [{ id: 'local-test-model', object: 'model' }, { id: 'local-small-model', object: 'model' }] };
test('the controls that are only in Settings: Choose, the local model that reads first, Edit and Connect', async () => {
  await page.route(/\/local\/v1\/models$/, r => r.fulfill({ json: TWO_LOCAL }));
  try {
    await fresh({ local: true, set: { saveTokens: true } });
    // Choose: the models the router may choose from are switches in a menu in the dialog, which stays open while they are switched
    await settingsAt('saveAllowed');
    assert.equal(await page.locator('#saveAllowed-d').innerText(), 'Claude Haiku 5.5, Claude Sonnet 5');
    await page.click('#saveAllowed');
    const haiku = page.locator('#settings .menu button', { hasText: /^Claude Haiku 5\.5/ });
    assert.deepEqual([await haiku.getAttribute('role'), await haiku.getAttribute('aria-checked')], ['menuitemcheckbox', 'true']);
    await haiku.click();
    assert.equal(await foot(), 'Saved: Models the router may choose from');
    assert.equal(await page.locator('#settings .menu').count(), 1);
    assert.equal(await haiku.getAttribute('aria-checked'), 'false');
    assert.equal(await page.evaluate(() => document.activeElement.closest('.menu button').textContent.startsWith('Claude Haiku 5.5')), true);
    assert.equal(await page.locator('#saveAllowed-d').innerText(), 'Claude Sonnet 5');
    assert.deepEqual(await S(() => window.__sl.S.allowed), ['anthropic::claude-sonnet-5']);
    await page.keyboard.press('Escape');                                                // the menu closes, Settings stays
    assert.equal(await page.locator('.menu').count(), 0);
    assert.equal(await page.evaluate(() => document.activeElement.id), 'saveAllowed');
    await page.click('#setUndo');
    assert.equal(await page.locator('#saveAllowed-d').innerText(), 'Claude Haiku 5.5, Claude Sonnet 5');
    // the local model that reads each question first: a choice of Settings and of the menu of Save tokens
    assert.deepEqual(await page.locator('#saveRouter option').allInnerTexts(), ['local-test-model', 'local-small-model']);
    await page.selectOption('#saveRouter', 'local-small-model');
    assert.equal(await foot(), 'Saved: Local model that reads each question first');
    assert.equal(await S(() => window.__sl.S.saveLocal), 'local-small-model');
    await plus('Save tokens');
    assert.equal(await lineOf('local-small-model').getAttribute('aria-checked'), 'true');
    assert.equal(await lineOf('local-test-model').getAttribute('aria-checked'), 'false');
    // Edit: the words to always hide, one per line; the row counts them
    await settingsAt('maskWords');
    assert.equal(await page.locator('#maskWords-d').innerText(), 'None yet');
    await page.click('#maskWords');
    await page.fill('#ed-words', 'Acme\n  Project Blue  \n\nZeta');
    await page.click('#edSave');
    assert.equal(await foot(), 'Saved: Words to always hide');
    assert.equal(await page.locator('#maskWords-d').innerText(), '3 words');
    assert.deepEqual(await S(() => window.__sl.S.mask.words), ['Acme', 'Project Blue', 'Zeta']);
    await plus('Privacy mask');
    assert.equal(await lineOf('Words to always hide').locator('.menu-sub').innerText(), 'Acme, Project Blue, Zeta');
    await closeAll();
  } finally { await page.unroute(/\/local\/v1\/models$/); }
  // Connect: without a local model, Save tokens and the reading for names lead to the field of its address
  await fresh();
  const toLocal = async id => {
    await page.click('#' + id);
    await page.waitForFunction(() => document.activeElement && document.activeElement.id === 'fLocal');
    assert.equal(await page.locator('#fLocal').isVisible(), true, id);
  };
  await settingsAt('saveConnect');
  await toLocal('saveConnect');
  await settingsAt('maskOn');
  assert.equal(await page.isDisabled('#maskConnect'), true);                         // while the mask is off
  await page.check('#maskOn');
  await toLocal('maskConnect');
  await closeAll();
});

test('the pills of Compare and Work plan are greyed out, and say why, while they do nothing for the next message', async () => {
  await fresh();
  const set = v => S(v => {
    const sl = window.__sl; Object.assign(sl.S.compare, v.compare || {}); if ('mask' in v) sl.S.mask.on = v.mask; if ('plan' in v) sl.S.planMode = v.plan;
    if ('openai' in v) { if (v.openai) sl.S.keys.openai = 'sk-test-openai'; else delete sl.S.keys.openai; }
    sl.saveSettings(); sl.renderModes();
  }, v);
  await set({ compare: { on: true, models: [] } });
  assert.deepEqual(await pills(), ['(off) Compare — Pick one or two models to compare with']);
  await set({ compare: { models: ['anthropic::claude-haiku-5-5'] } });
  assert.deepEqual(await pills(), ['Compare — Other models answer too, side by side']);
  await set({ compare: { models: ['anthropic::claude-sonnet-5'] } });                  // the chat model itself
  assert.deepEqual(await pills(), ['(off) Compare — Pick one or two models to compare with']);
  await set({ compare: { models: ['openai::gpt-6-sol'] }, openai: true, mask: true });
  assert.equal((await pills())[0], '(off) Compare — Paused while Privacy mask is on: only models of the same service or your local model are asked');
  // Settings says the same under the models to compare with
  await settingsAt('cmpWith1');
  assert.equal(await page.locator('#cmpIdle').innerText(), 'Paused while Privacy mask is on: only models of the same service or your local model are asked');
  await closeAll();
  // a model is picked, but its service is not set up: that is what the pill, Settings and the menu say
  await set({ compare: { models: ['openai::gpt-6-sol'] }, openai: false, mask: false });
  const notSetUp = 'The model you picked cannot answer now: OpenAI is not set up in Settings';
  assert.deepEqual(await pills(), ['(off) Compare — ' + notSetUp]);
  await settingsAt('cmpWith1');
  assert.equal(await page.locator('#cmpIdle').innerText(), notSetUp);
  assert.equal(await page.locator('#cmpWith1 option:checked').innerText(), 'gpt-6-sol · not available now');
  await plus('Compare models');
  assert.equal((await menuLines())[0], '! ' + notSetUp);
  await closeAll();
  await set({ compare: { models: ['openai::gpt-6-sol', 'local::local-test-model'] } });
  assert.deepEqual(await pills(), ['(off) Compare — The models you picked cannot answer now: OpenAI and your local model are not set up in Settings']);
  await set({ compare: { on: false, models: [] }, openai: false, mask: false, plan: true });
  assert.deepEqual(await pills(), ['Work plan — Your request is turned into a plan of steps that are done one by one']);
  await page.click('#privBtn');
  assert.deepEqual(await pills(), ['(off) Work plan — A private chat is answered without a work plan']);
  await page.click('#privBtn');
  assert.deepEqual(await pills(), ['Work plan — Your request is turned into a plan of steps that are done one by one']);
});

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
test('the Compare pill says so when the model picked cannot read the picture in the chat', async () => {
  await fresh({ set: { keys: { deepseek: 'sk-test-deepseek' } } });
  await page.setInputFiles('#file', { name: 'photo.png', mimeType: 'image/png', buffer: PNG });
  await page.locator('#chips .chip', { hasText: 'photo.png' }).waitFor();
  await ui.say('What is on the photo?');
  await ui.reply();
  await S(() => {
    const sl = window.__sl; Object.assign(sl.S.compare, { on: true, models: ['deepseek::deepseek-flash'] }); sl.saveSettings(); sl.renderModes();
  });
  assert.deepEqual(await pills(), ['(off) Compare — The model you picked cannot answer now: DeepSeek cannot read the pictures or PDFs in this chat']);
  // in a chat without a picture it answers
  await page.click('#newChat');
  assert.deepEqual(await pills(), ['Compare — Other models answer too, side by side']);
});

test('Compare models without a model says what to do at the top of its menu', async () => {
  await fresh();
  await plus('Compare models', 'Compare models');
  assert.equal((await menuLines())[0], '! Pick one or two models to compare with');
  // it is drawn over the page, where it can be read: not a toast that stands under the menu
  assert.equal(await page.evaluate(() => { const i = document.querySelector('.menu .menu-intro'), r = i.getBoundingClientRect(); return i.contains(document.elementFromPoint(r.left + 10, r.top + r.height / 2)); }), true);
  await lineOf('Claude Haiku 5.5').click();
  assert.equal((await menuLines())[0], '{back} Back');
  assert.deepEqual(await pills(), ['Compare — Other models answer too, side by side']);
  await closeAll();
});

test('the menu of the greyed Compare pill says why once, and no longer once a model is picked', async () => {
    await fresh({ set: { compare: { on: true, models: [] } } });
    await page.locator('#modes .pill-text', { hasText: /^Compare$/ }).click(); await page.waitForSelector('.menu');
    assert.equal((await menuLines())[0], '! Pick one or two models to compare with');
    await lineOf('Claude Haiku 5.5').click();
    assert.equal((await menuLines())[0], '{back} Back');
    await closeAll();
  });

/* ================= under the reply ================= */
test("Compare shows under the reply's buttons with its own Copy", async () => {
  await fresh({ set: { compare: { on: true, models: ['anthropic::claude-haiku-5-5'] } } });
  app.model.script(twice);
  await ui.say('Which is better, A or B?');
  await ui.reply(/Haiku says B\./);
  // under the reply: its text, its buttons, and then the other model, with a quiet heading
  assert.deepEqual(await answer().evaluate(m => [...m.children].map(c => c.tagName.toLowerCase() + (c.classList[0] ? '.' + c.classList[0] : '')).slice(-2)), ['div.msg-actions', 'div.cmp']);
  const cmp = answer().locator('.cmp');
  assert.equal(await cmp.getAttribute('role'), 'group');
  assert.equal(await page.getByRole('group', { name: 'Same question, other model' }).count(), 1);
  assert.equal(await cmp.locator('.cmp-head').innerText(), 'Same question, other model');
  const card = page.getByRole('group', { name: 'Claude Haiku 5.5' });
  assert.equal(await card.locator('.cmp-body').innerText(), 'Haiku says B.');
  assert.deepEqual(await card.getByRole('button').allInnerTexts(), ['Use this answer', 'Copy']);
  assert.deepEqual(await heights(card), [30, 30]);                                       // with a mouse
  // its Copy copies its own answer, as written; the Copy of the reply copies the reply
  // Changed on purpose by IMPROVE5 (note 23): Copy reply puts text/plain and text/html on the clipboard at once
  // (navigator.clipboard.write); what is kept here is its text/plain, the reply as written, as before.
  await S(() => { window.__copied = []; navigator.clipboard.writeText = t => { window.__copied.push(t); return Promise.resolve(); }; navigator.clipboard.write = async items => { for (const i of items) window.__copied.push(await (await i.getType('text/plain')).text()); }; });
  await card.getByRole('button', { name: 'Copy' }).click();
  await page.waitForFunction(() => window.__copied.length === 1);
  assert.equal(await card.getByRole('button', { name: 'Copied' }).count(), 1);
  await answer().locator('.msg-actions').getByRole('button', { name: 'Copy reply' }).click();
  await page.waitForFunction(() => window.__copied.length === 2);
  assert.deepEqual(await S(() => window.__copied), ['Haiku says **B**.', 'Sonnet says A.']);
  // choosing it keeps the cards under the buttons
  await card.getByRole('button', { name: 'Use this answer' }).click();
  assert.equal(await page.locator('#toast').textContent(), 'Continuing with Claude Haiku 5.5');
  assert.equal(await answer().locator('.prose').first().innerText(), 'Haiku says B.');
  assert.equal(await page.getByRole('group', { name: 'Claude Sonnet 5' }).locator('.cmp-body').innerText(), 'Sonnet says A.');
});

// The button is gone with the card it was in: the keyboard goes on from the card drawn in its place, which holds the reply
// before, to choose again.
test('Use this answer gives the focus to the card drawn in its place, which can choose the reply before again', async () => {
  await fresh({ set: { compare: { on: true, models: ['anthropic::claude-haiku-5-5'] } } });
  app.model.script(twice);
  await ui.say('Which is better, A or B?');
  await ui.reply(/Haiku says B\./);
  // the chat goes up and a pull follows: today's server sent its echo back; the server of Release 1 brings none, and the
  // push and pull stay as a guard
  await S(async () => { await window.__sl.sync.push(); await window.__sl.sync.pull(); });
  await page.getByRole('group', { name: 'Claude Haiku 5.5' }).getByRole('button', { name: 'Use this answer' }).focus();
  await page.keyboard.press('Enter');
  assert.equal(await page.locator('#toast').textContent(), 'Continuing with Claude Haiku 5.5');
  assert.equal(await focusName(), 'Claude Sonnet 5 › Use this answer');
  await page.keyboard.press('Enter');
  assert.equal(await page.locator('#toast').textContent(), 'Continuing with Claude Sonnet 5');
  assert.equal(await answer().locator('.prose').first().innerText(), 'Sonnet says A.');
  assert.equal(await focusName(), 'Claude Haiku 5.5 › Use this answer');
});

// The reply before can hold code, whose block has buttons of its own (Copy, Download): the keyboard goes on from Use this
// answer all the same, not from a button in the code.
test('Use this answer gives the focus to Use this answer of the card in its place, also when that answer holds code', async () => {
  await fresh({ set: { compare: { on: true, models: ['anthropic::claude-haiku-5-5'] } } });
  app.model.script(r => /A or B/.test(r.said) ? (!r.stream ? { text: 'Haiku says B.' } : { text: 'Sonnet says A.\n\n```js\nconsole.log("A");\n```' }) : null);
  await ui.say('Which is better, A or B?');
  await ui.reply(/Haiku says B\./);
  // the chat goes up and a pull follows: today's server sent its echo back; the server of Release 1 brings none, and the
  // push and pull stay as a guard
  await S(async () => { await window.__sl.sync.push(); await window.__sl.sync.pull(); });
  await page.getByRole('group', { name: 'Claude Haiku 5.5' }).getByRole('button', { name: 'Use this answer' }).focus();
  await page.keyboard.press('Enter');
  assert.equal(await page.locator('#toast').textContent(), 'Continuing with Claude Haiku 5.5');
  assert.equal(await focusName(), 'Claude Sonnet 5 › Use this answer');
  await page.keyboard.press('Enter');
  assert.equal(await page.locator('#toast').textContent(), 'Continuing with Claude Sonnet 5');
  assert.match(await answer().locator('.prose').first().innerText(), /^Sonnet says A\.\n/);
});

/* ================= the work plan ================= */
test('the work plan button reads Work plan 3/5 and is named Show the work plan', async () => {
  await fresh({ set: { planMode: true } });
  app.model.script(planner([4]));
  await ui.say('Write a book in five chapters.');
  await page.waitForFunction(() => /3 of 5 done · paused$/.test((document.querySelector('#planPanel .plan-sub') || {}).textContent || ''), null, { timeout: 30000 });
  assert.equal(await page.locator('#planPanel h3').innerText(), 'Work plan');
  assert.equal(await page.locator('#planPanel .plan-why').innerText(), 'Step 4 failed. Continue asks for it again.');
  await page.click('#planPanel button[aria-label="Hide the work plan"]');
  const btn = page.getByRole('button', { name: 'Show the work plan' });
  assert.equal(await btn.innerText(), 'Work plan 3/5');
  assert.equal(await page.locator('#planBtn').getAttribute('aria-label'), 'Show the work plan');
  // a screen reader says the count too, as what describes the button
  assert.equal(await description(btn), 'Work plan 3/5');
  await btn.click();
  assert.equal(await page.locator('#planPanel').isVisible(), true);
  assert.equal(await page.locator('#planBtn').isHidden(), true);
  // on a computer the panel shows at once: there is no line to unfold
  assert.equal(await page.locator('#planPanel .plan-fold').isVisible(), false);
  assert.equal(await page.locator('#planPanel .plan-steps').isVisible(), true);
  await page.locator('#planPanel .plan-actions button', { hasText: 'Stop plan' }).click();
});

// The panel is drawn anew whenever a step starts or ends and whenever one of its buttons is used: the button with the
// focus keeps it, or the button that takes its place gets it. Hide, Show and Remove plan hand it on.
test('the keyboard keeps its place in the work plan while the panel is drawn again, and Hide, Show and Remove plan pass it on', async () => {
  await fresh({ set: { planMode: true } });
  app.model.script(planner());
  // steps 3 and 4 wait until the test lets them go
  const gate = {}, held = {}; for (const n of [3, 4]) held[n] = new Promise(r => { gate[n] = r; });
  const MODEL = /\/(messages|chat\/completions|responses)$/;
  const hold = async route => {
    let b = null; try { b = route.request().postDataJSON(); } catch {}
    const n = b && +(/Do only step (\d+) now/.exec(JSON.stringify(b)) || [])[1];      // in the instructions, or for Claude in the note for this message
    if (held[n]) await held[n];
    return route.fallback();
  };
  const fold = () => page.evaluate(() => (document.querySelector('#planPanel .plan-fold') || {}).textContent || '');
  await page.route(MODEL, hold);
  try {
    await ui.say('Write a book in five chapters.');
    await page.waitForFunction(() => /step 3 of 5/.test((document.querySelector('#planPanel .plan-fold') || {}).textContent || ''), null, { timeout: 30000 });
    await page.locator('#planPanel').getByRole('button', { name: 'Pause after this step' }).focus();
    // step 3 ends and step 4 starts: the panel is drawn anew twice, and Pause keeps the focus
    gate[3]();
    await page.waitForFunction(() => /step 4 of 5/.test((document.querySelector('#planPanel .plan-fold') || {}).textContent || ''), null, { timeout: 30000 });
    assert.equal(await focusName(), 'Pause after this step');
    // the plan is done: Pause is gone, and the button in its place has the focus
    gate[4]();
    await page.waitForFunction(() => /5 of 5 done/.test((document.querySelector('#planPanel .plan-sub') || {}).textContent || ''), null, { timeout: 30000 });
    assert.match(await fold(), /5 of 5 done/);
    assert.equal(await focusName(), 'Remove plan');
    // the button that shows the earlier steps becomes the one that folds them, and keeps the focus
    await page.locator('#planPanel .plan-more').focus(); assert.equal(await focusName(), '3 earlier steps');
    await page.keyboard.press('Enter');
    assert.equal(await focusName(), 'Fold finished steps');
    // Hide gives the focus to the button that brings the panel back, and that button gives it to the panel
    await page.locator('#planPanel button[aria-label="Hide the work plan"]').focus(); await page.keyboard.press('Enter');
    assert.equal(await focusName(), 'Show the work plan');
    await page.keyboard.press('Enter');
    assert.equal(await page.locator('#planPanel').isVisible(), true);
    assert.equal(await focusName(), 'Hide the work plan');
    // Remove plan takes the panel away: the focus goes to the message box
    await page.locator('#planPanel').getByRole('button', { name: 'Remove plan' }).focus(); await page.keyboard.press('Enter');
    assert.equal(await page.locator('#planPanel').isHidden(), true);
    assert.equal(await focusName(), '#input');
  } finally { Object.values(gate).forEach(go => go()); await page.unroute(MODEL, hold); }
});

// Another device can hide the panel, show it again or take the plan away, while the focus is in the panel or on the button
// that brings it back: the focus goes to what takes their place, as it does when that is done here.
test('a work plan hidden, shown or taken away on another device hands the focus on', async () => {
  await fresh({ set: { planMode: true, planReview: true } });
  app.model.script(planner());
  await ui.say('Write a book in five chapters.');
  await page.waitForFunction(() => /not started$/.test((document.querySelector('#planPanel .plan-sub') || {}).textContent || ''), null, { timeout: 30000 });
  // The news of another device: a new copy of the chat, with this plan (none: taken away), takes the place of the one here.
  const plan = await S(() => window.__sl.current().plan);
  const elsewhere = p => S(p => {
    const sl = window.__sl, i = sl.app.chats.indexOf(sl.current()), x = JSON.parse(JSON.stringify(sl.app.chats[i]));
    if (p) x.plan = p; else delete x.plan;
    sl.app.chats[i] = x; sl.renderAll();
  }, p);
  const editSteps = page.locator('#planPanel').getByRole('button', { name: 'Edit steps' });
  await editSteps.focus();
  await elsewhere({ ...plan, hidden: true });
  assert.equal(await focusName(), 'Show the work plan');
  await elsewhere({ ...plan, hidden: false });
  assert.equal(await page.locator('#planPanel').isVisible(), true);
  assert.equal(await focusName(), 'Hide the work plan');
  await editSteps.focus();
  await elsewhere(null);
  assert.equal(await page.locator('#planPanel').isHidden(), true);
  assert.equal(await focusName(), '#input');
  // the plan comes back put away, and is taken away while its button has the focus
  await elsewhere({ ...plan, hidden: true });
  await page.locator('#planBtn').focus();
  await elsewhere(null);
  assert.equal(await page.locator('#planBtn').isHidden(), true);
  assert.equal(await focusName(), '#input');
});

// The phone: a page of its own with a touch screen, opened by the first test that needs it.
async function onPhone() {
  if (!phone) {
    phone = await open(app, { viewport: { width: 390, height: 844 }, context: { isMobile: true, hasTouch: true } });
    await phone.ctx.addInitScript(background); await phone.sl(background);
    await phone.use('anthropic', 'claude-sonnet-5');
  }
  return phone.page;
}
test('on a phone the work plan is a fold that does not cover the chat', async () => {
  const p = await onPhone();
  await phone.sl(() => { const s = window.__sl.S; s.planMode = true; s.planReview = true; s.autoTitle = false; window.__sl.saveSettings(); window.__sl.renderModes(); });
  await phone.sl(() => window.__sl.newChat());                                          // the button for it is in the sidebar, closed on a phone
  app.model.script(planner());
  await phone.say('Write a book in five chapters.');
  const fold = p.locator('#planPanel .plan-fold');
  await fold.waitFor();
  // folded: one line under the top bar, above the chat
  const where = () => p.evaluate(() => { const r = s => document.querySelector(s).getBoundingClientRect(); const f = r('#planPanel .plan-fold'), top = r('.topbar'), panel = r('#planPanel'), chat = r('#scroll');
    return { fold: Math.round(f.height), underBar: f.top >= top.top + 40, aboveChat: panel.bottom <= chat.top + 1, inView: panel.left >= 0 && panel.right <= innerWidth }; });
  assert.equal(await fold.innerText(), 'Work plan · 0 of 5 done · not started');
  assert.equal(await fold.getAttribute('aria-expanded'), 'false');
  assert.deepEqual(await where(), { fold: 40, underBar: true, aboveChat: true, inView: true });
  assert.equal(await p.locator('#planPanel .plan-steps').isVisible(), false);
  // a tap unfolds it: the steps and the buttons push the chat down instead of lying over it
  await fold.tap();
  assert.equal(await fold.getAttribute('aria-expanded'), 'true');
  assert.equal(await p.locator('#planPanel .plan-steps').isVisible(), true);
  assert.deepEqual(await p.locator('#planPanel .plan-actions button').allInnerTexts(), ['Start', 'Edit steps', 'Cancel']);
  assert.equal((await where()).aboveChat, true);
  assert.equal(await p.evaluate(() => { const m = [...document.querySelectorAll('.msg-assistant')].pop().getBoundingClientRect(); const at = document.elementFromPoint(m.left + 20, Math.max(m.top, document.getElementById('scroll').getBoundingClientRect().top) + 5); return !!at && !at.closest('#planPanel'); }), true);
  // while it runs, the line names the step at hand
  let release; const held = new Promise(r => { release = r; });
  await p.route(/\/(messages|chat\/completions|responses)$/, async route => { let b = null; try { b = route.request().postDataJSON(); } catch {} if (b && /Do only step 2 now/.test(JSON.stringify(b))) await held; return route.fallback(); });
  await p.locator('#planPanel .plan-actions button', { hasText: 'Start' }).tap();
  await p.waitForFunction(() => /step 2 of 5/.test((document.querySelector('#planPanel .plan-fold') || {}).textContent || ''));
  assert.equal(await fold.innerText(), 'Work plan · step 2 of 5: Write chapter two');
  await fold.tap();
  assert.equal(await fold.getAttribute('aria-expanded'), 'false');
  assert.deepEqual(await where(), { fold: 40, underBar: true, aboveChat: true, inView: true });
  release();
  await p.waitForFunction(() => /5 of 5 done/.test((document.querySelector('#planPanel .plan-fold') || {}).textContent || ''), null, { timeout: 30000 });
  assert.equal(await fold.innerText(), 'Work plan · 5 of 5 done');
  await p.unroute(/\/(messages|chat\/completions|responses)$/);
  // Remove plan takes the panel away, and gives the focus to no text field, so that the keyboard of the phone stays down
  await fold.tap();
  await p.locator('#planPanel .plan-actions button', { hasText: 'Remove plan' }).tap();
  assert.equal(await p.locator('#planPanel').isHidden(), true);
  assert.equal(await p.evaluate(() => document.activeElement.matches('input, textarea')), false);
});

test('on a phone the buttons under the answer of another model are as tall as a finger needs', async () => {
  const p = await onPhone();
  await phone.sl(() => { const s = window.__sl.S; s.planMode = false; s.autoTitle = false; s.compare = { on: true, models: ['anthropic::claude-haiku-5-5'] };
    window.__sl.saveSettings(); window.__sl.renderModes(); window.__sl.newChat(); });
  app.model.script(twice);
  await phone.say('Which is better, A or B?');
  await phone.reply(/Haiku says B\./);
  const card = p.getByRole('group', { name: 'Claude Haiku 5.5' });
  assert.deepEqual(await card.getByRole('button').allInnerTexts(), ['Use this answer', 'Copy']);
  assert.deepEqual(await heights(card), [40, 40]);
});

test('the pages logged no errors', () => {
  const real = e => !/Failed to load resource/.test(e);
  assert.deepEqual(ui.errors.filter(real), []);
  if (phone) assert.deepEqual(phone.errors.filter(real), []);
});

test('Privacy mask: how long the local model may take to look for names is a setting of its own, 3 minutes from the start', async () => {
  await fresh({ local: true, set: { mask: { on: true } } });
  await settingsAt('maskWait');
  assert.equal(await page.inputValue('#maskWait'), '180');
  assert.deepEqual(await page.locator('#maskWait option').allInnerTexts(), ['1 minute', '3 minutes', '10 minutes', 'As long as it takes']);
  assert.match(await page.locator('#maskWait-d').innerText(), /When it does not finish, or cannot be reached, nothing is sent/);
  await page.selectOption('#maskWait', '0');
  assert.equal(await foot(), 'Saved: Wait for your local model');
  assert.equal(await S(() => window.__sl.S.mask.wait), 0);
  await page.selectOption('#maskWait', '600');
  assert.equal(await S(() => window.__sl.S.mask.wait), 600);
  await closeAll();
  // without a local model there is nothing to wait for
  await fresh({ set: { mask: { on: true } } });
  await settingsAt('maskOn');
  assert.equal(await page.locator('#maskWait').count(), 0);
  await closeAll();
});

// On a 360 px phone a row of Settings whose control is a switch keeps the switch on the line of its name, also a row
// under another one (Let me check the plan first, under Work plan), which stands 24 px further in: the text of such a
// row makes room for the switch instead of pushing it onto a line of its own.
test('on a 360 px phone each switch row keeps its switch on the line of its name', async () => {
  const touch = await open(app, { viewport: { width: 360, height: 640 }, context: { hasTouch: true, isMobile: true } }), p = touch.page;
  try {
    await touch.sl(() => window.__sl.openSettingsTab('modes'));
    await p.waitForFunction(() => [...document.querySelectorAll('#settings .set-row.is-sub .switch')].some(s => s.getClientRects().length));
    const rows = await p.evaluate(() => [...document.querySelectorAll('#settings .set-row')].filter(r => r.getClientRects().length).map(row => {
      const sw = row.querySelector(':scope > .set-row-ctl > .switch:only-child'), text = row.querySelector(':scope > .set-row-text');
      if (!sw || !text) return null;
      return { name: text.querySelector('.set-row-name').textContent.trim(), sub: row.classList.contains('is-sub'), below: sw.getBoundingClientRect().top >= text.getBoundingClientRect().bottom - 0.5 };
    }).filter(Boolean));
    assert.ok(rows.length >= 4 && rows.some(r => r.sub), `the rows: ${JSON.stringify(rows)}`);
    assert.deepEqual(rows.filter(r => r.below).map(r => r.name), [], 'these rows have their switch on a line of its own');
    assert.deepEqual(touch.errors.filter(e => !/Failed to load resource/.test(e)), []);
  } finally { await touch.close(); }
});

// On the smallest phone (320 px) a row of any page of Settings whose control is one switch keeps the switch on the line
// of its name (Name chats automatically, Web search, Work plan, A reply is done, ...): its text takes the room the switch
// leaves it, instead of asking for 260 px and pushing the switch onto a line of its own. No text is squeezed below 60 px.
test('on a 320 px phone every switch row of Settings keeps its switch on the line of its name', async () => {
  const touch = await open(app, { viewport: { width: 320, height: 640 }, context: { hasTouch: true, isMobile: true } }), p = touch.page;
  try {
    await touch.sl(() => window.__sl.openSettingsTab('general'));
    const tabs = await p.evaluate(() => [...document.querySelectorAll('#setTabs .set-tab')].map(t => t.id.replace(/^tab-/, '')));
    assert.ok(tabs.length >= 8, `the pages of Settings: ${tabs}`);
    const below = [], narrow = [];
    let rows = 0;
    for (const tab of tabs) {
      await touch.sl(t => window.__sl.openSettingsTab(t), tab);
      await p.waitForFunction(t => { const on = document.querySelector('#setTabs .set-tab.is-on'); return on && on.id === 'tab-' + t; }, tab);
      await p.waitForTimeout(150);
      const got = await p.evaluate(() => [...document.querySelectorAll('#settings .set-row')].filter(r => r.getClientRects().length).map(row => {
        const sw = row.querySelector(':scope > .set-row-ctl > .switch:only-child'), text = row.querySelector(':scope > .set-row-text');
        if (!sw || !text) return null;
        const t = text.getBoundingClientRect(), name = (text.querySelector('.set-row-name') || text).textContent.trim().slice(0, 40);
        return { name, below: sw.getBoundingClientRect().top >= t.bottom - 0.5, width: Math.round(t.width) };
      }).filter(Boolean));
      rows += got.length;
      below.push(...got.filter(r => r.below).map(r => `${tab}: ${r.name}`));
      narrow.push(...got.filter(r => r.width < 60).map(r => `${tab}: ${r.name} (${r.width} px)`));
    }
    assert.ok(rows >= 20, `${rows} switch rows were seen`);
    assert.deepEqual(below, [], 'these rows have their switch on a line of its own');
    assert.deepEqual(narrow, [], 'these rows have a text narrower than 60 px');
    assert.deepEqual(touch.errors.filter(e => !/Failed to load resource/.test(e)), []);
  } finally { await touch.close(); }
});
