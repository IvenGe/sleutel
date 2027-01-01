'use strict';
// The model button and its menu (ui/modelmenu.js, ui/modelname.js), the button under an error that leads to what the
// error asks for (ui/message-parts.js, chat/api.js errorKindOf), and the line under each model in Usage & costs
// (features/costs.js). The services are the pretend ones of test/mock/server.js; no real service is reached and no real
// key is used. With a Sleutel of its own (see lib.js):
//   SLEUTEL_RUNNER_URL=http://127.0.0.1:18790 SLEUTEL_RUNNER_TOKEN=test node --test test/ui/model-menu.test.js
const { test, before, beforeEach, after } = require('node:test');
const assert = require('node:assert/strict');
const { stack, open, done } = require('./lib');

let app, ui, page;
before(async () => {
  app = await stack(); ui = await open(app); page = ui.page;
  await page.route(/^http:\/\/localhost:\d+\//, r => r.abort('connectionrefused'));      // nothing runs on this computer unless a test says so
});
after(async () => { if (ui) await ui.close(); if (app) await app.stop(); await done(); });

// Each test starts with no menu and Settings closed, also when the test before it failed with one of them open.
beforeEach(async () => {
  for (let i = 0; i < 4 && await page.evaluate(() => !!document.querySelector('.menu, dialog[open]')); i++) await page.keyboard.press('Escape');
});
const NOTE = 'The model you pick answers your next message. You can switch in the middle of a chat.';
// What a reply says when the pretend Anthropic refuses the key of the site, which Claude goes by here (chat/api.js explain).
const REFUSED = 'Anthropic refused the Claude key of this site. Tell whoever runs this site, or add an Anthropic key of your own in Settings to go on now.';
// The menu as it reads, a line each: a heading as '# <text>'; a line as its text (with ' / ' before its second line and
// ' › ' before what it shows at its right), its kind (picked or pick for a choice, switch on or off, menu or dialog for
// what it opens, action for the rest) and its title. Also the line with the focus, and the note under the lines.
const menu = () => page.evaluate(() => {
  const m = [...document.querySelectorAll('.menu')].pop();
  if (!m) return null;
  const text = b => { const l = b.querySelector('span'), sub = l.querySelector('.menu-sub'), right = b.querySelector('.right');
    return l.firstChild.textContent + (sub ? ' / ' + sub.textContent : '') + (right && right.textContent ? ' › ' + right.textContent : ''); };
  const kind = b => { const role = b.getAttribute('role'), on = b.getAttribute('aria-checked') === 'true';
    return role === 'menuitemradio' ? (on ? 'picked' : 'pick') : role === 'menuitemcheckbox' ? (on ? 'switch on' : 'switch off') : b.getAttribute('aria-haspopup') || 'action'; };
  const lines = [...m.children].map(n => n.matches('.menu-head') ? '# ' + n.textContent : n.matches('button') ? [text(n), kind(n), n.title].join(' | ') : null).filter(Boolean);
  const a = document.activeElement;
  return { lines, focus: m.contains(a) ? text(a) : null, intro: (m.querySelector('.menu-intro') || {}).textContent || '', note: (m.querySelector('.menu-note') || {}).textContent || '' };
});
const openMenu = async () => { await page.click('#modelBtn'); await page.waitForSelector('.menu'); return menu(); };
const line = label => page.locator('.menu button', { hasText: new RegExp('^' + label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')) }).first();
// Where Settings is: open or not, its page, the element with the focus (its id) and the heading of the section of the
// page that holds it.
const where = () => page.evaluate(() => {
  const d = document.getElementById('settings'), a = document.activeElement, on = document.querySelector('#setTabs .set-tab.is-on');
  let sec = null;
  for (let n = a && a.closest('.set-section'); n; n = n.parentElement && n.parentElement.closest('.set-section')) sec = n;
  return { open: d.open, page: on ? on.id.replace(/^tab-/, '') : null, focus: a ? a.id : null, in: sec ? sec.querySelector('.set-section-title').textContent : null };
});
const focusOn = id => page.waitForFunction(i => document.activeElement && document.activeElement.id === i, id, { timeout: 10000 });
const closeSettings = async () => {
  await page.evaluate(() => { if (document.getElementById('settings').open) document.getElementById('setClose').click(); });
  await page.waitForFunction(() => !document.getElementById('settings').open);
};
// Sets up services by hand in the page (fn changes window.__sl.S), as Settings would leave them, and asks each one for
// its models.
async function setUp(fn, arg) {
  await ui.sl(fn, arg);
  await ui.sl(() => { window.__sl.saveSettings(); return window.__sl.refreshModels(); });
}
const backToClaude = () => setUp(() => {
  const S = window.__sl.S;
  for (const p of ['openai', 'deepseek', 'gemini', 'openrouter']) delete S.keys[p];
  delete S.models.openrouter; delete S.models.gemini; S.localUrl = ''; S.allModels = false;
  S.provider = 'anthropic'; S.model = 'claude-haiku-5-5'; S.effort = 'medium';
});

test('the model menu lists each ready service with its models by name, and the add lines in one group at the end', async () => {
  let m = await openMenu();
  assert.deepEqual(m.lines, [
    'Effort › Medium | menu | ',
    '# Anthropic',
    'Claude Haiku 5.5 | picked | claude-haiku-5-5',
    'Claude Sonnet 5 | pick | claude-sonnet-5',
    '# Add a service',
    'Add an OpenAI key | dialog | ',
    'Add a DeepSeek key | dialog | ',
    'More AI services… / Gemini (free key), OpenRouter, or any AI by its address | dialog | ',
    'Connect a local model | dialog | ',
  ]);
  assert.equal(m.focus, 'Claude Haiku 5.5', 'it opens on the model that answers now');
  assert.equal(m.note, NOTE);
  await page.keyboard.press('Escape');

  // Every service ready but DeepSeek. A model's id is a second line only where its name does not tell it: the maker of an
  // OpenRouter model, and the two models called Gemini 3.8 Flash. The older and dated models of all of them are one switch.
  await setUp(u => {
    const S = window.__sl.S;
    S.keys.openai = 'sk-test-openai'; S.keys.gemini = 'AIza-test-key'; S.keys.openrouter = 'sk-or-test'; S.localUrl = u + 'local/v1';
    S.models.openrouter = [{ id: 'moonshotai/kimi-k3.1-pro', name: 'Kimi K3.1 Pro', price: [0.253, 8.8] }, { id: 'google/gemini-3.8-flash', name: 'Gemini 3.8 Flash' }];
  }, app.url);
  try {
    m = await openMenu();
    assert.deepEqual(m.lines, [
      'Effort › Medium | menu | ',
      '# Anthropic',
      'Claude Haiku 5.5 | picked | claude-haiku-5-5',
      'Claude Sonnet 5 | pick | claude-sonnet-5',
      '# OpenAI',
      'gpt-6-sol | pick | gpt-6-sol',
      'gpt-6-luna | pick | gpt-6-luna',
      '# Gemini',
      'Gemini 4 Hydrogen | pick | gemini-4-hydrogen',
      'Gemini 3.8 Flash / gemini-3.8-flash | pick | gemini-3.8-flash',
      'Gemini 3.5 Flash Lite | pick | gemini-3.5-flash-lite',
      '# OpenRouter',
      'Kimi K3.1 Pro / moonshotai/kimi-k3.1-pro | pick | moonshotai/kimi-k3.1-pro',
      'Gemini 3.8 Flash / google/gemini-3.8-flash | pick | google/gemini-3.8-flash',
      '# Local model',
      'local-test-model | pick | local-test-model',
      'Show 2 older and dated models | switch off | ',
      '# Add a service',
      'Add a DeepSeek key | dialog | ',
      'More AI services… / Gemini (free key), OpenRouter, or any AI by its address | dialog | ',
    ]);
    // The switch shows the older and dated models of every service, and keeps the focus where it went.
    await line('Show 2 older and dated models').click();
    await page.waitForFunction(() => /Gemini 3\.6 Flash/.test(document.querySelector('.menu').innerText));
    m = await menu();
    assert.equal(m.focus, 'Show 2 older and dated models');
    assert.ok(m.lines.includes('Show 2 older and dated models | switch on | '));
    assert.deepEqual(m.lines.filter(l => /^Gemini 3\.(6|1)/.test(l)), ['Gemini 3.6 Flash | pick | gemini-3.6-flash', 'Gemini 3.1 Pro Preview | pick | gemini-3.1-pro-preview']);
    assert.equal(await ui.sl(() => window.__sl.S.allModels), true);
    await line('Show 2 older and dated models').click();
    await page.waitForFunction(() => !/Gemini 3\.6 Flash/.test(document.querySelector('.menu').innerText));
    assert.equal((await menu()).focus, 'Show 2 older and dated models');
    // A model of another service is picked like any other, and the menu opens on it the next time.
    await line('Kimi K3.1 Pro').click();
    assert.deepEqual(await ui.sl(() => [window.__sl.S.provider, window.__sl.S.model]), ['openrouter', 'moonshotai/kimi-k3.1-pro']);
    assert.equal(await page.evaluate(() => document.activeElement.id), 'input');
    assert.equal((await openMenu()).focus, 'Kimi K3.1 Pro / moonshotai/kimi-k3.1-pro');
    await page.keyboard.press('Escape');
  } finally { await backToClaude(); }
});

test('More AI services… opens Models & keys at Add a service', async () => {
  // At the first of them that is not added yet: Gemini, then OpenRouter, then the form for any AI by its address.
  const at = { open: true, page: 'models', in: 'Add a service' };
  try {
    for (const [field, add] of [['key-gemini', null], ['key-openrouter', () => { window.__sl.S.keys.gemini = 'AIza-test-key'; }],
      ['svcOwnAddress', () => { const S = window.__sl.S; S.keys.openrouter = 'sk-or-test'; S.models.openrouter = [{ id: 'moonshotai/kimi-k3.1-pro', name: 'Kimi K3.1 Pro' }]; }]]) {
      if (add) await setUp(add);
      await openMenu(); await line('More AI services…').click();
      await focusOn(field);
      assert.deepEqual(await where(), { ...at, focus: field }, field);
      await closeSettings();
    }
  } finally { await backToClaude(); }
});

test('Effort starts with Back and opens on the current level', async () => {
  await openMenu(); await line('Effort').click();
  let m = await menu();
  assert.deepEqual(m.lines, ['Back | action | ', 'Low | pick | ', 'Medium | picked | ', 'High | pick | ', 'Extra | pick | ', 'Max | pick | ']);
  assert.equal(m.focus, 'Medium');
  assert.deepEqual(await page.$$eval('.menu .badge', bs => bs.map(b => [b.closest('button').querySelector('span').firstChild.textContent, b.textContent, b.classList.contains('warn')])),
    [['Medium', 'Default', false], ['Max', 'Uses the most tokens', true]]);
  assert.equal(m.intro, 'Higher effort means more thorough replies, but takes longer and costs more tokens.');
  assert.equal(m.note, 'Models that lack a level get the nearest one they support. Models without thinking ignore this.');
  // Back is the model menu again, on the line that opened Effort.
  await line('Back').click();
  m = await menu();
  assert.equal(m.lines[0], 'Effort › Medium | menu | '); assert.equal(m.focus, 'Effort › Medium');
  // A level that is picked is on the button and in the menu, and Effort opens on it.
  try {
    await page.keyboard.press('Enter');
    await page.waitForFunction(() => document.querySelector('.menu button').textContent === 'Back');
    await line('High').click();
    assert.equal(await page.textContent('#effortName'), 'High');
    assert.equal(await ui.sl(() => window.__sl.S.effort), 'high');
    m = await openMenu();
    assert.equal(m.lines[0], 'Effort › High | menu | ');
    await line('Effort').click();
    assert.equal((await menu()).focus, 'High');
    await page.keyboard.press('Escape');
  } finally { await ui.sl(() => { window.__sl.S.effort = 'medium'; window.__sl.saveSettings(); return window.__sl.refreshModels(); }); }
});

test('the model button says the model, its service and the effort', async () => {
  const label = () => page.getAttribute('#modelBtn', 'aria-label');
  assert.equal(await label(), 'Model: Claude Haiku 5.5 (Anthropic), effort Medium. Change model');
  assert.ok(await page.getByRole('button', { name: 'Model: Claude Haiku 5.5 (Anthropic), effort Medium. Change model', exact: true }).isVisible());
  // What is seen on the button stays the model and the effort.
  assert.deepEqual([await page.textContent('#modelName'), await page.textContent('#effortName')], ['Claude Haiku 5.5', 'Medium']);
  try {
    await ui.use('openai', 'gpt-6-sol');
    await ui.sl(() => { window.__sl.S.effort = 'max'; window.__sl.saveSettings(); window.__sl.refreshModels(); });
    await page.waitForFunction(() => /^Model: gpt-6-sol \(OpenAI\), effort Max\. Change model$/.test(document.getElementById('modelBtn').getAttribute('aria-label')));
    await ui.use('local', 'local-test-model');
    assert.equal(await label(), 'Model: local-test-model (Local model), effort Max. Change model');
  } finally { await backToClaude(); }
  await page.waitForFunction(() => document.getElementById('modelBtn').getAttribute('aria-label') === 'Model: Claude Haiku 5.5 (Anthropic), effort Medium. Change model');
});

// The name of the model and the effort on the button, as seen: how wide each is, and whether the first 8 letters of the
// name are in sight (the … at its end takes the room of a letter).
const modelSeen = p => p.evaluate(() => {
  const n = document.getElementById('modelName'), e = document.getElementById('effortName'), box = n.getBoundingClientRect(), t = n.firstChild;
  const r = document.createRange(); r.setStart(t, 0); r.setEnd(t, Math.min(8, t.data.length));
  const cs = getComputedStyle(n), c = document.createElement('canvas').getContext('2d'); c.font = `${cs.fontSize} ${cs.fontFamily}`;
  const dots = n.scrollWidth > n.clientWidth ? c.measureText('…').width : 0;
  return { name: n.textContent, nameW: Math.round(box.width), first8: r.getBoundingClientRect().right <= box.right - dots + 0.5,
    effort: e.textContent, effortShown: !!e.getClientRects().length, effortW: Math.round(e.getBoundingClientRect().width) };
});
// On a narrow phone the name of the model keeps room: the effort gives way (the button's name for a screen reader and
// the model menu still say it). On a computer the effort is shown as before.
test('on a narrow phone the model button shows the name of the model before the effort', async () => {
  const touch = await open(app, { viewport: { width: 360, height: 640 }, context: { hasTouch: true, isMobile: true } }), p = touch.page;
  try {
    await p.waitForFunction(() => document.getElementById('modelName').textContent === 'Claude Haiku 5.5');
    const m = await modelSeen(p);
    assert.ok(m.first8, `the first 8 letters of the model name are cut: ${JSON.stringify(m)}`);
    assert.ok(!m.effortShown || m.nameW >= m.effortW, `the name of the model (${m.nameW}px) is narrower than the effort (${m.effortW}px)`);
    assert.equal(await p.getAttribute('#modelBtn', 'aria-label'), 'Model: Claude Haiku 5.5 (Anthropic), effort Medium. Change model');
    assert.deepEqual(touch.errors.filter(e => !/Failed to load resource/.test(e)), []);
  } finally { await touch.close(); }
  const m = await modelSeen(page);
  assert.deepEqual([m.name, m.first8, m.effort, m.effortShown], ['Claude Haiku 5.5', true, 'Medium', true]);
});

test('an error note\'s button opens the field it names', async () => {
  const note = () => page.locator('.msg-assistant').last().locator('.msg-error-box');
  try {
    // The key of the site that Anthropic refuses (Claude is the site's here): Add your own key, at the key field of
    // Anthropic.
    await page.click('#newChat');
    await ui.say('fail: 401 invalid x-api-key'); await ui.reply();
    assert.equal(await note().locator('.msg-error').innerText(), REFUSED, 'the text is as it was');
    assert.deepEqual(await note().getByRole('button').allInnerTexts(), ['Add your own key']);
    await note().getByRole('button', { name: 'Add your own key' }).click();
    await focusOn('key-anthropic');
    assert.deepEqual(await where(), { open: true, page: 'models', focus: 'key-anthropic', in: 'Add a service' });
    await closeSettings();
    // What the reply keeps is the text alone; the button is drawn from it, also when the chat is opened again.
    assert.equal(await ui.sl(async () => { const { app } = await import('/app/core/app.js'), c = app.chats.find(x => x.id === app.currentId); return c.messages[c.messages.length - 1].error; }),
      REFUSED);
    const id = await ui.sl(async () => (await import('/app/core/app.js')).app.currentId);
    await ui.reload(); await ui.sl(i => window.__sl.openChat(i), id);
    await note().getByRole('button', { name: 'Add your own key' }).waitFor();

    // A model the key cannot use: Choose a model opens the model menu, on the model that answers now. The menu stands at
    // the model button, where a model is chosen; the button in the reply says that it opens a menu, and gets the focus
    // back when the menu closes, also from Effort.
    await ui.say('fail: 404 no such model'); await ui.reply();
    assert.equal(await note().locator('.msg-error').innerText(), 'This model is not offered through this site. Pick another model below the message box.');
    const choose = note().getByRole('button', { name: 'Choose a model' });
    const state = () => choose.evaluate(b => [b.getAttribute('aria-haspopup'), b.getAttribute('aria-expanded')]);
    // The menu is closed, and the focus is on the button in the reply.
    const onChoose = () => page.waitForFunction(() => { const a = document.activeElement;
      return !document.querySelector('.menu') && a.textContent === 'Choose a model' && !!a.closest('.msg-error-box'); });
    assert.deepEqual(await state(), ['menu', 'false']);
    await choose.focus(); await page.keyboard.press('Enter');
    await page.waitForSelector('.menu');
    assert.equal(await page.getAttribute('#modelBtn', 'aria-expanded'), 'true');
    assert.deepEqual(await state(), ['menu', 'true']);
    assert.equal((await menu()).focus, 'Claude Haiku 5.5');
    await page.keyboard.press('Escape');
    await onChoose();
    assert.deepEqual(await state(), ['menu', 'false']);
    await page.keyboard.press('Enter'); await page.waitForSelector('.menu');
    await line('Effort').click();
    await page.waitForFunction(() => document.querySelector('.menu button').textContent === 'Back');
    await page.keyboard.press('Escape');
    await onChoose();
    await page.keyboard.press('Enter'); await page.waitForSelector('.menu');
    await line('Effort').click(); await line('Back').click();
    await page.waitForFunction(() => /^Effort/.test(document.activeElement.textContent));
    await page.keyboard.press('Escape');
    await onChoose();
    assert.deepEqual(await state(), ['menu', 'false']);
    // A line of that menu that opens Settings gives the focus back to it as well. Settings can draw the conversation
    // anew while it is open (a newer copy of the chat from a sync is drawn whole: renderThread()), and then the model
    // button takes the focus, as after Esc.
    await page.keyboard.press('Enter'); await page.waitForSelector('.menu');
    await line('Add an OpenAI key').click();
    await focusOn('key-openai');
    await ui.sl(async () => (await import('/app/ui/thread.js')).renderThread());
    await closeSettings();
    await focusOn('modelBtn');

    // An error that Retry answers has no other button, and its note is drawn as before.
    await ui.say('fail: 529 Overloaded'); await ui.reply();
    assert.equal(await page.locator('.msg-assistant').last().locator('.msg-error-box').count(), 0);
    assert.match(await page.locator('.msg-assistant').last().locator(':scope > .msg-error').innerText(), /busy right now/);

    // The local model does not know the model: Check the local model, at its address.
    await ui.use('local', 'local-test-model');
    await ui.say('fail: 404 no such model'); await ui.reply();
    assert.equal(await note().locator('.msg-error').innerText(), 'Your local server does not know this model or address. no such model');
    await note().getByRole('button', { name: 'Check the local model' }).click();
    await focusOn('fLocal');
    assert.deepEqual(await where(), { open: true, page: 'models', focus: 'fLocal', in: 'On this computer' });
    await closeSettings();
  } finally { await backToClaude(); }
});

// The key of the site that Anthropic refused: its button opens Settings at the key field, as Check the key does.
test('the button of an error note gets the focus back when Settings closes, also when the chat was drawn anew meanwhile', async () => {
  // The control that has the focus, by its name and where it is.
  const focused = () => page.evaluate(() => { const a = document.activeElement;
    return !a || a === document.body ? 'BODY' : a.id === 'input' ? '#input' : (a.closest('.msg-error-box') ? 'error note: ' : '') + (a.getAttribute('aria-label') || a.textContent.trim()); });
  // Settings has closed, and the focus has left it (the browser sends the close event a moment later: ui/dialog.js).
  const closed = () => page.waitForFunction(() => { const d = document.getElementById('settings'), a = document.activeElement;
    return !d.open && !!a && a !== document.body && !d.contains(a); });
  await page.click('#newChat');
  await ui.say('fail: 401 invalid x-api-key'); await ui.reply();
  // the chat goes to the server and a pull follows before the keys are pressed: today's server sent its echo back, which
  // drew the conversation anew; the server of Release 1 brings none, and the push and pull stay as a guard (the
  // conversation is drawn anew below, with Settings open)
  await ui.sl(async () => { await window.__sl.sync.push(); await window.__sl.sync.pull(); });
  const check = () => page.locator('.msg-assistant').last().getByRole('button', { name: 'Add your own key' });
  await check().focus(); await page.keyboard.press('Enter');
  await focusOn('key-anthropic');
  await page.keyboard.press('Escape'); await closed();
  assert.equal(await focused(), 'error note: Add your own key');
  // Settings can draw the conversation anew while it is open (a newer copy of the chat from a sync is drawn whole:
  // renderThread()): the button drawn in its place gets the focus.
  await page.keyboard.press('Enter'); await focusOn('key-anthropic');
  await ui.sl(async () => (await import('/app/ui/thread.js')).renderThread());
  await page.keyboard.press('Escape'); await closed();
  assert.equal(await focused(), 'error note: Add your own key');
  // and the button says that it opens a dialog
  assert.equal(await check().getAttribute('aria-haspopup'), 'dialog');
});

test('Usage & costs names the service and the price it used for each model', async () => {
  const today = await page.evaluate(() => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; });
  const row = (n = 1) => ({ in: 1e6, out: 1e6, n });
  const rows = () => page.$$eval('#setUsage .pn-table tr', trs => trs.slice(1).map(r => [...r.children].map((c, i) => i ? c.textContent : [c.querySelector('.cost-model').textContent, c.querySelector('.cost-via').textContent])));
  const show = async () => { await ui.sl(() => window.__sl.openCosts()); await page.waitForSelector('#setUsage .pn-table .cost-via'); };
  await ui.sl(async ([day, r]) => {
    const S = window.__sl.S;
    S.keys.openrouter = 'sk-or-test'; S.models.openrouter = [{ id: 'moonshotai/kimi-k3.1-pro', name: 'Kimi K3.1 Pro', price: [0.253, 8.8] }];
    S.services = [{ id: 'own-tests1', name: 'Example AI', base: 'https://ai.example.test/v1' }];
    (await import('/app/core/settings.js')).placeServices();
    S.spend.days[day] = { 'openrouter::moonshotai/kimi-k3.1-pro': r, 'gemini::gemini-3.8-flash': r, 'own-tests1::local-test-model': r, 'local::local-test-model': r, 'deepseek::mystery-1': r };
    window.__sl.saveSettings();
  }, [today, row()]);
  try {
    await show();
    assert.equal(await page.locator('#setUsage .pn-table th').count(), 5, 'the table keeps its five columns');
    // The most costly first, as before.
    assert.deepEqual(await rows(), [
      [['mystery-1', 'DeepSeek · $2.00 / $10.00 per million, a guess (add a line under Prices)'], '1', (1e6).toLocaleString(), (1e6).toLocaleString(), '$12.00'],
      [['Kimi K3.1 Pro', "OpenRouter · $0.25 / $8.80 per million, OpenRouter's price"], '1', (1e6).toLocaleString(), (1e6).toLocaleString(), '$9.05'],
      [['Gemini 3.8 Flash', 'Gemini · $0.83 / $4.13 per million, default price'], '1', (1e6).toLocaleString(), (1e6).toLocaleString(), '$4.96'],
      [['local-test-model', 'Example AI · no price set, add a line under Prices'], '1', (1e6).toLocaleString(), (1e6).toLocaleString(), '$0.000'],
      [['local-test-model', 'On your computer · free'], '1', (1e6).toLocaleString(), (1e6).toLocaleString(), '$0.000'],
    ]);
    const notes = await page.$$eval('#setUsage .pn-note', ps => ps.map(p => p.textContent));
    assert.ok(notes.includes('Counted on your devices, and on the server for scheduled tasks, from the tokens each service reports, with the prices shown per model ' +
      '(change them under Prices). These are estimates: your invoice from each service is what counts. Web searches, images and speech are not included.'), notes.join('\n'));
    // A line of your own wins over the price a service lists, and the line under the model says so. The Prices editor says
    // that too.
    await page.locator('#setUsage .pn-foot').getByRole('button', { name: 'Prices', exact: true }).click();
    await page.waitForSelector('#editor[open]');
    assert.match(await page.locator('#editor').innerText(), /The first matching line wins, so put specific names first\. Your lines win over the price a service lists \(OpenRouter\)\./);
    await page.keyboard.press('Escape');
    await ui.sl(() => { const S = window.__sl.S; S.prices = 'kimi = 0.3 / 9\ngemini = 0.83 / 4.13\nexample = 1 / 2'; window.__sl.saveSettings(); });
    await show();
    const got = Object.fromEntries((await rows()).map(r => [r[0][1].split(' · ')[0] + ' ' + r[0][0], r[0][1]]));
    assert.equal(got['OpenRouter Kimi K3.1 Pro'], 'OpenRouter · $0.30 / $9.00 per million, your price');
    assert.equal(got['Gemini Gemini 3.8 Flash'], 'Gemini · $0.83 / $4.13 per million, default price', 'a line of yours that the default prices have as well');
    assert.equal(got['On your computer local-test-model'], 'On your computer · free');
  } finally {
    await ui.sl(async day => {
      const S = window.__sl.S; delete S.spend.days[day]; delete S.prices; delete S.keys.openrouter; delete S.models.openrouter; S.services = [];
      (await import('/app/core/settings.js')).placeServices(); window.__sl.saveSettings();
    }, today);
    await closeSettings();
  }
});

// On the smallest phones (380 px and less) the button shows the name of a Claude model without the word Claude, so
// that the rest ('Haiku 5.5') stands whole instead of 'Claude Ha…'; the button's name for a screen reader, the model
// menu and the text of the page keep the whole name. On wider phones and on a computer it shows as before.
test('on the smallest phones the model button shows the whole short name of the model', async () => {
  const seen = p => p.evaluate(() => {
    const n = document.getElementById('modelName'), b = getComputedStyle(n, '::before'), before = b.content, short = before && !/^(none|normal)$/.test(before);
    // The short name is cut inside its own box (with its own …), so it is measured in its font against the room it has.
    const m = document.createElement('span'); m.style.cssText = `position:absolute;visibility:hidden;white-space:nowrap;font:${b.font}`;
    m.textContent = short ? JSON.parse(before) : ''; document.body.append(m); const needs = m.getBoundingClientRect().width; m.remove();
    return { shown: short ? JSON.parse(before) : n.textContent, whole: short ? needs <= n.clientWidth + 0.5 : n.scrollWidth <= n.clientWidth + 1, text: n.textContent, label: document.getElementById('modelBtn').getAttribute('aria-label') };
  });
  const got = {};
  for (const width of [320, 360, 390, 412, 1280]) {
    const phone = width < 821, tab = await open(app, { viewport: { width, height: 640 }, ...(phone ? { context: { hasTouch: true, isMobile: true } } : {}) }), p = tab.page;
    try {
      await tab.use('anthropic', 'claude-haiku-5-5');
      await p.waitForFunction(() => document.getElementById('modelName').textContent === 'Claude Haiku 5.5');
      got[width] = await seen(p);
      assert.deepEqual(tab.errors.filter(e => !/Failed to load resource/.test(e)), []);
    } finally { await tab.close(); }
  }
  const LABEL = 'Model: Claude Haiku 5.5 (Anthropic), effort Medium. Change model';
  assert.deepEqual(got, {
    320: { shown: 'Haiku 5.5', whole: true, text: 'Claude Haiku 5.5', label: LABEL },
    360: { shown: 'Haiku 5.5', whole: true, text: 'Claude Haiku 5.5', label: LABEL },
    390: { shown: 'Claude Haiku 5.5', whole: true, text: 'Claude Haiku 5.5', label: LABEL },
    412: { shown: 'Claude Haiku 5.5', whole: true, text: 'Claude Haiku 5.5', label: LABEL },
    1280: { shown: 'Claude Haiku 5.5', whole: true, text: 'Claude Haiku 5.5', label: LABEL },
  });
});

// A short name that still does not fit the button (a longer Claude name on a 320 px phone) is cut with a … that can be
// seen, as the names of other services are, never clipped without a sign: 'Sonnet 5.' would read as another model. The
// name is measured in the font of the button: it either stands whole in the room of #modelName, or the short name has a
// … of its own (#modelName, whose font size is 0 there, draws none) and #modelName clips nothing of it.
test('on the smallest phones a short model name that does not fit ends with a … that can be seen', async () => {
  const seen = p => p.evaluate(() => {
    const n = document.getElementById('modelName'), b = getComputedStyle(n, '::before'), m = document.createElement('span');
    m.style.cssText = `position:absolute;visibility:hidden;white-space:nowrap;font:${b.font}`; m.textContent = n.dataset.short; document.body.append(m);
    const needs = m.getBoundingClientRect().width; m.remove();
    return { short: n.dataset.short, fits: needs <= n.clientWidth + 0.5, ellipsis: b.display === 'block' && b.overflow === 'hidden' && b.textOverflow === 'ellipsis', clipped: n.scrollWidth > n.clientWidth + 1 };
  });
  const got = {};
  for (const width of [320, 360]) {
    const tab = await open(app, { viewport: { width, height: 640 }, context: { hasTouch: true, isMobile: true } }), p = tab.page;
    try {
      await tab.use('anthropic', 'claude-haiku-5-5');
      await p.waitForFunction(() => document.getElementById('modelName').dataset.short === 'Haiku 5.5');
      got[width + ' Haiku'] = await seen(p);
      // A model the list of the service names 'Claude Sonnet 5.5' (kept in this page only, never saved).
      await p.evaluate(async () => { const S = window.__sl.S; S.models.anthropic = [...S.models.anthropic, { id: 'claude-sonnet-5-5', name: 'Claude Sonnet 5.5' }]; S.model = 'claude-sonnet-5-5'; (await import('/app/ui/modelname.js')).paintModel(); });
      got[width + ' Sonnet'] = await seen(p);
      assert.deepEqual(tab.errors.filter(e => !/Failed to load resource/.test(e)), []);
    } finally { await tab.close(); }
  }
  const { short, fits, clipped } = got['320 Haiku'];
  assert.deepEqual({ short, fits, clipped }, { short: 'Haiku 5.5', fits: true, clipped: false }, 'Haiku 5.5 stands whole at 320 px');
  assert.equal(got['320 Sonnet'].fits, false, 'Sonnet 5.5 does not fit at 320 px');
  for (const [k, v] of Object.entries(got)) assert.ok(v.fits || (v.ellipsis && !v.clipped), `${k}: cut without a … that can be seen: ${JSON.stringify(v)}`);
});

// The model button beside an open canvas (IMPROVE3 note 17, gui-4 of the review of a8a7e0b): at 1280x800 with the
// sidebar open the canvas leaves the message box 355 px, and the button cut 'Claude Sonnet 5' to 'Claude So…' beside a
// whole effort. The button follows the width of its own row now, as it did the width of a phone's screen: the effort gives
// way, and on the narrowest row the short name shows, whole. Its name for a screen reader keeps the whole name and the
// effort. Without the canvas, and on the phones of the test above, it shows as before.
test('beside an open canvas the model button keeps the name of the model whole, the effort gives way', async () => {
  const seen = p => p.evaluate(() => {
    const n = document.getElementById('modelName'), e = document.getElementById('effortName'), b = getComputedStyle(n, '::before');
    const short = b.content && !/^(none|normal)$/.test(b.content), m = document.createElement('span');
    m.style.cssText = `position:absolute;visibility:hidden;white-space:nowrap;font:${short ? b.font : getComputedStyle(n).font}`;
    m.textContent = short ? JSON.parse(b.content) : n.textContent; document.body.append(m); const needs = m.getBoundingClientRect().width; m.remove();
    return { shown: m.textContent, whole: needs <= n.clientWidth + 0.5 && !(n.scrollWidth > n.clientWidth + 1 && !short), effort: !!e.getClientRects().length,
      label: document.getElementById('modelBtn').getAttribute('aria-label') };
  });
  const LABEL = 'Model: Claude Sonnet 5 (Anthropic), effort Medium. Change model';
  const got = {};
  const tab = await open(app, { viewport: { width: 1280, height: 800 } }), p = tab.page;
  try {
    await tab.use('anthropic', 'claude-sonnet-5');
    await tab.say('say: A short reply.'); await tab.reply(/short reply/);
    got.computer = await seen(p);
    await p.locator('#thread .msg-assistant').last().getByRole('button', { name: 'Open in canvas' }).click();
    await p.waitForSelector('#canvas:not([hidden])');
    await p.waitForFunction(() => document.getElementById('composer').getBoundingClientRect().width < 400);
    got.canvas = await seen(p);
    assert.deepEqual(tab.errors.filter(e => !/Failed to load resource/.test(e)), []);
  } finally { await tab.close(); }
  for (const width of [320, 360, 390, 412]) {
    const phone = await open(app, { viewport: { width, height: 640 }, context: { hasTouch: true, isMobile: true } });
    try {
      await phone.use('anthropic', 'claude-sonnet-5');
      got[width] = await seen(phone.page);
    } finally { await phone.close(); }
  }
  assert.ok(got.canvas.shown.includes('Sonnet 5') && got.canvas.whole, `beside the canvas the name is cut: ${JSON.stringify(got.canvas)}`);
  assert.equal(got.canvas.effort, false, 'beside the canvas the effort gives way');
  // As before this change (measured on fcc6e81): the whole name and the effort on a computer; on a phone no effort, and the
  // short name at 380 px and less.
  assert.deepEqual(got, {
    computer: { shown: 'Claude Sonnet 5', whole: true, effort: true, label: LABEL },
    canvas: got.canvas,
    320: { shown: 'Sonnet 5', whole: true, effort: false, label: LABEL },
    360: { shown: 'Sonnet 5', whole: true, effort: false, label: LABEL },
    390: { shown: 'Claude Sonnet 5', whole: true, effort: false, label: LABEL },
    412: { shown: 'Claude Sonnet 5', whole: true, effort: false, label: LABEL },
  });
  assert.equal(got.canvas.label, LABEL, 'the name for a screen reader keeps the whole name and the effort');
});

test('the page logged no errors', () => {
  // What the browser logs for the requests the pretend services were told to refuse is not an error of the page.
  assert.deepEqual(ui.errors.filter(e => !/^Failed to load resource: (net::ERR_CONNECTION_REFUSED|the server responded with a status of (401|404|529) )/.test(e)), []);
});
