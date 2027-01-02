'use strict';
// The three sections of Models & keys (features/services.js, ui/settings.js): Your AI services (a row per service that
// can be used, with Check and 'Options for <name>'), Add a service (a key field per service, Gemini and OpenRouter among
// them, and another AI by its address) and On this computer (the local model, Detect and what it finds). The agent
// programs on the sandbox computer are in computer-page.test.js. Gemini and OpenRouter are the pretend ones of
// test/mock/server.js; this computer and the address of the added AI are played with page.route. No real service is
// reached and no real key is used.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { stack, open, done } = require('./lib');

let app, ui, page;
before(async () => {
  app = await stack(); ui = await open(app); page = ui.page;
  await page.route(/^http:\/\/localhost:\d+\//, r => r.abort('connectionrefused'));      // nothing runs on this computer unless a test says so
});
after(async () => { if (ui) await ui.close(); if (app) await app.stop(); await done(); });

const S = (fn, arg) => ui.sl(fn, arg);
const sent = () => app.model.requests.filter(r => r.stream).pop();
async function openModels() {
  if (!await page.evaluate(() => document.querySelector('#settings').open)) { await page.click('#attach'); await page.waitForSelector('.menu'); await page.locator('.menu button', { hasText: /^Settings/ }).first().click(); }
  await page.click('#tab-models'); await page.waitForSelector('#setServices [data-card]');
}
const closeSettings = () => page.evaluate(() => { const d = document.querySelector('#settings'); if (d.open) d.close(); });
// A row of Add a service, and the row of a service in Your AI services.
const card = id => page.locator(`#setServices [data-card="${id}"]`);
const mine = p => page.locator(`#setMine [data-svc="${p}"]`);
const field = name => page.getByLabel(name, { exact: true });
// What a status line says, without the buttons it offers.
const words = sel => page.locator(sel).evaluate(l => [...l.childNodes].filter(n => n.nodeType === 3).map(n => n.data).join('').trim());
// A line of the menu behind 'Options for <name>', and the question it asks.
async function fromMenu(name, line) {
  await page.getByRole('button', { name: `Options for ${name}`, exact: true }).click();
  await page.getByRole('menuitem', { name: line, exact: true }).click();
}
async function menuOf(name) {
  await page.getByRole('button', { name: `Options for ${name}`, exact: true }).click();
  const lines = await page.locator('.menu [role^=menuitem]').allInnerTexts();
  await page.keyboard.press('Escape');
  return lines;
}
const question = async () => { await page.waitForSelector('#confirm[open]'); return [await page.locator('#cfTitle').innerText(), await page.locator('#cfText').innerText()]; };
// The text of the model menu, as it reads: models by name, and the services that can be added in a group at the end.
async function modelMenu(p = page) {
  await p.click('#modelBtn'); await p.waitForSelector('.menu');
  const text = await p.evaluate(() => [...document.querySelectorAll('.menu')].pop().innerText);
  await p.keyboard.press('Escape');
  return text;
}
// The part of that text with the services that are ready and their models, before the group 'Add a service'.
const readyPart = text => text.split(/\nAdd a service\n/)[0];
const ADD_GROUP = /\nAdd a service\nAdd an OpenAI key\nAdd a DeepSeek key\nMore AI services…\nGemini \(free key\), OpenRouter, or any AI by its address\nConnect a local model\n/;

test('Add a service: Gemini and OpenRouter rows with a key field, and the menu names neither before it is added', async () => {
  await openModels();
  assert.deepEqual(await page.$$eval('#setServices [data-card]', r => r.map(x => x.dataset.card)), ['gemini', 'openrouter']);
  assert.equal(await field('Gemini API key').getAttribute('id'), 'key-gemini');
  assert.equal(await field('OpenRouter API key').getAttribute('id'), 'key-openrouter');
  assert.match(await card('gemini').innerText(), /Gemini API key\s+A free key from Google AI Studio\. Get a key/);
  assert.equal(await card('gemini').getByRole('link', { name: 'Get a key' }).getAttribute('href'), 'https://aistudio.google.com/apikey');
  assert.match(await card('openrouter').innerText(), /OpenRouter API key\s+Kimi K3\.1 Pro and hundreds of other models with one key\. Get a key/);
  assert.equal(await card('openrouter').getByRole('link', { name: 'Get a key' }).getAttribute('href'), 'https://openrouter.ai/settings/keys');
  assert.deepEqual([await card('gemini').locator('button').allInnerTexts(), await card('openrouter').locator('button').allInnerTexts()], [['Add'], ['Add']]);
  assert.deepEqual(await page.$$eval('#setMine [data-svc]', r => r.map(x => x.dataset.svc)), ['anthropic'], 'Your AI services: Claude, which this site includes');
  await closeSettings();
  // Before they are added, the menu offers them only in its group 'Add a service', through More AI services…
  const menu = await modelMenu();
  assert.doesNotMatch(readyPart(menu), /Gemini|OpenRouter|Kimi/);
  assert.match(menu, ADD_GROUP);
});

test('Gemini: a key Google refuses says so; a good key adds its chat models, newest first, and a message goes to Gemini', async () => {
  await openModels();
  // Settings says what Google said where it happened; a chat error keeps 'The Gemini key was rejected. Check the key in
  // Settings.' (chat/api.js).
  await field('Gemini API key').fill('AIza-bad-key');
  await card('gemini').getByRole('button', { name: 'Add', exact: true }).click();
  await page.waitForFunction(() => /refused/.test(document.querySelector('#status-gemini').textContent));
  assert.equal(await words('#status-gemini'), 'Google refused this key. Check that you copied all of it.');
  assert.deepEqual(await page.locator('#status-gemini button').allInnerTexts(), ['Save anyway']);
  assert.equal(await S(() => window.__sl.S.keys.gemini), undefined);

  await field('Gemini API key').fill('AIza-test-key');
  await card('gemini').getByRole('button', { name: 'Add', exact: true }).click();
  await mine('gemini').waitFor();
  assert.equal(await words('#status-gemini'), 'Key works and is saved. 5 models available.');
  assert.deepEqual(await card('gemini').locator('button').allInnerTexts(), ['Check key'], 'Add only while it is not added');
  assert.ok(await card('gemini').locator('.badge', { hasText: 'Saved' }).isVisible());
  // Your AI services has it now, and says where to pick it.
  assert.match(await mine('gemini').innerText(), /^Gemini\s+Key saved · 5 models/);
  assert.equal(await words('#setMine [data-svc="gemini"] > .key-status'), 'Added. Pick it with the model button below the message box.');
  const got = await S(() => ({ key: window.__sl.S.keys.gemini, models: window.__sl.S.models.gemini }));
  assert.equal(got.key, 'AIza-test-key');
  // "models/" taken off, only models that write a chat, newest version first, a name made from the id.
  assert.deepEqual(got.models.map(m => m.id), ['gemini-4-hydrogen', 'gemini-3.8-flash', 'gemini-3.6-flash', 'gemini-3.5-flash-lite', 'gemini-3.1-pro-preview']);
  assert.equal(got.models[1].name, 'Gemini 3.8 Flash');

  // Choose a model closes Settings, which keeps every saved key, and opens the model menu. The older generation of a
  // family and the preview wait behind "Show older and dated models".
  await page.locator('#setMine [data-svc="gemini"] > .key-status').getByRole('button', { name: 'Choose a model' }).click();
  await page.waitForFunction(() => !document.querySelector('#settings').open && document.querySelector('.menu'));
  assert.equal(await S(() => window.__sl.S.keys.gemini), 'AIza-test-key');
  const menu = await page.evaluate(() => [...document.querySelectorAll('.menu')].pop().innerText);
  await page.keyboard.press('Escape');
  assert.match(menu, /Gemini\s+Gemini 4 Hydrogen[\s\S]*Gemini 3\.8 Flash[\s\S]*Gemini 3\.5 Flash Lite[\s\S]*Show 2 older and dated models/);
  assert.doesNotMatch(menu, /Gemini 3\.6 Flash|preview|embedding|gemma|image/i);
  // The models by name only: their ids are not lines of the menu.
  assert.doesNotMatch(menu, /gemini-4-hydrogen|gemini-3\.8-flash|claude-haiku-5-5/);

  await ui.use('gemini', 'gemini-3.8-flash');
  await page.click('#newChat');
  await ui.say('say: Hello from Gemini.');
  assert.match(await ui.reply(/Hello from Gemini/), /Hello from Gemini\./);
  const r = sent();
  assert.equal(r.provider, 'gemini'); assert.equal(r.format, 'chat'); assert.equal(r.body.model, 'gemini-3.8-flash');
  assert.equal(r.path, '/gemini/v1beta/openai/chat/completions'); assert.equal(r.headers.authorization, 'Bearer AIza-test-key');
});

test('OpenRouter: it checks the key itself; Kimi K3.1 Pro comes with its name and price as a chip, Add model adds another, and a message goes to it', async () => {
  await openModels();
  await field('OpenRouter API key').fill('sk-or-bad');
  await card('openrouter').getByRole('button', { name: 'Add', exact: true }).click();
  await page.waitForFunction(() => /refused/.test(document.querySelector('#status-openrouter').textContent));
  assert.equal(await words('#status-openrouter'), 'OpenRouter refused this key. Check that you copied all of it.');

  await field('OpenRouter API key').fill('sk-or-test');
  await card('openrouter').getByRole('button', { name: 'Add', exact: true }).click();
  await mine('openrouter').waitFor();
  // What a check says counts the models in the menu, as the row does, not the hundreds OpenRouter has.
  assert.equal(await words('#status-openrouter'), 'Key works and is saved. 1 model in your menu.');
  assert.deepEqual(await S(() => window.__sl.S.models.openrouter), [{ id: 'moonshotai/kimi-k3.1-pro', name: 'Kimi K3.1 Pro', price: [0.253, 8.8] }]);
  assert.deepEqual(await mine('openrouter').locator('.svc-chip').allInnerTexts(), ['Kimi K3.1 Pro']);
  assert.equal(await mine('openrouter').locator('.svc-chip button').count(), 0, 'the last model has no ×');
  await mine('openrouter').getByRole('button', { name: 'Check', exact: true }).click();
  await page.waitForFunction(() => /^Key works\./.test(document.querySelector('#setMine [data-svc="openrouter"] > .key-status').textContent));
  assert.equal(await words('#setMine [data-svc="openrouter"] > .key-status'), 'Key works. 1 model in your menu.');

  // Another model of OpenRouter, from its list; an id it does not have is refused. What was added leaves the field.
  const other = field('Another model of OpenRouter'), status = '#setMine [data-svc="openrouter"] > .key-status';
  await other.fill('nobody/nothing-1'); await mine('openrouter').getByRole('button', { name: 'Add model' }).click();
  await page.waitForFunction(s => /no model with that id/.test(document.querySelector(s).textContent), status);
  await other.fill('deepseek/deepseek-v4-pro'); await mine('openrouter').getByRole('button', { name: 'Add model' }).click();
  await page.waitForFunction(() => document.querySelectorAll('#setMine [data-svc="openrouter"] .svc-chip').length === 2);
  assert.deepEqual(await mine('openrouter').locator('.svc-chip').allInnerTexts(), ['Kimi K3.1 Pro', 'DeepSeek V4 Pro']);
  await page.waitForFunction(s => /added to your menu/.test(document.querySelector(s).textContent), status);      // once the row drawn anew is on the page
  assert.equal(await words(status), 'DeepSeek V4 Pro added to your menu.');
  assert.equal(await other.inputValue(), '');
  assert.match(await mine('openrouter').innerText(), /^OpenRouter\s+Key saved · 2 models in your menu/);
  await closeSettings();

  await ui.use('openrouter', 'moonshotai/kimi-k3.1-pro');
  await page.click('#newChat');
  app.model.script(q => q.said === 'say: Hello from Kimi.' ? { text: 'Hello from Kimi.', usage: { in: 1e6, out: 1e6 } } : undefined);      // a million tokens each way, to see the price
  // The model does not name this chat: the name would be asked of Kimi too, and counted with this reply in the costs.
  const named = await S(() => { const was = window.__sl.S.autoTitle; window.__sl.S.autoTitle = false; window.__sl.saveSettings(); return was; });
  await ui.say('say: Hello from Kimi.');
  try { assert.match(await ui.reply(/Hello from Kimi/), /Hello from Kimi\./); } finally {
    app.model.script(null);
    await S(was => { window.__sl.S.autoTitle = was; window.__sl.saveSettings(); }, named);
  }
  const r = sent();
  assert.equal(r.provider, 'openrouter'); assert.equal(r.body.model, 'moonshotai/kimi-k3.1-pro');
  assert.equal(r.path, '/openrouter/api/v1/chat/completions'); assert.equal(r.headers.authorization, 'Bearer sk-or-test');

  // A model taken out leaves the menu; the last one cannot be taken out, only OpenRouter as a whole.
  await openModels();
  await mine('openrouter').getByRole('button', { name: 'Take DeepSeek V4 Pro out of the menu' }).click();
  await page.waitForFunction(() => document.querySelectorAll('#setMine [data-svc="openrouter"] .svc-chip').length === 1);
  assert.equal(await mine('openrouter').locator('.svc-chip button').count(), 0);
  assert.deepEqual(await S(() => window.__sl.S.models.openrouter.map(m => m.id)), ['moonshotai/kimi-k3.1-pro']);
});

test('what a reply of OpenRouter costs is counted with the price its list gives: 0.253 + 8.8 dollars for a million tokens each way', async () => {
  await openModels(); await page.click('#tab-usage');
  await page.waitForSelector('#setUsage .pn-table');
  // The row is found by its first line, the model; its second line says which service ran it and which price was used.
  const row = await page.$$eval('#setUsage .pn-table tr', rows => rows.map(r => [...r.children].map((c, i) => i ? c.textContent
    : [(c.querySelector('.cost-model') || {}).textContent, (c.querySelector('.cost-via') || {}).textContent])).find(c => c[0][0] === 'Kimi K3.1 Pro'));
  assert.deepEqual(row, [['Kimi K3.1 Pro', "OpenRouter · $0.25 / $8.80 per million, OpenRouter's price"], '1', (1e6).toLocaleString(), (1e6).toLocaleString(), '$9.05']);
  await closeSettings();
});

test('Add an AI by its address: one on this computer is asked about first; what it lists is offered, its key goes only with its requests, and it can be removed', async () => {
  // The added AI is at an address of the internet; here it is the pretend local model server, reached through page.route.
  const seen = [];
  await page.route('https://ai.example.test/**', async route => {
    const req = route.request(), u = new URL(req.url()); seen.push({ path: u.pathname, auth: req.headers().authorization || '' });
    const res = await page.context().request.fetch(app.url + 'local' + u.pathname, { method: req.method(), headers: req.headers(), data: req.postDataBuffer() || undefined });
    await route.fulfill({ response: res, headers: { ...res.headers(), 'access-control-allow-origin': '*' } });
  });
  await openModels();
  // The three fields are found by the names they always had, and say Address, Name and API key above them.
  const address = field('Address of the service'), named = field('Name of the service'), key = field('API key of the service');
  assert.deepEqual(await page.$$eval('#setServices .svc-form label', l => l.map(x => x.textContent)), ['Address', 'Name', 'API key']);
  await address.fill('http://x.test/?key=1'); await page.click('#svcOwnAdd');
  await page.waitForFunction(() => /Write the address/.test(document.querySelector('#svcOwnStatus').textContent));
  // An address on this computer: as the local model it is free and private, so that is asked first.
  await address.fill('localhost:11434'); await page.click('#svcOwnAdd');
  await page.waitForFunction(() => /on your computer/.test(document.querySelector('#svcOwnStatus').textContent));
  assert.equal(await words('#svcOwnStatus'), 'This address is on your computer. Use it as your local model? Then it is free, private, used by Save tokens and left alone by the privacy mask.');
  assert.deepEqual(await page.locator('#svcOwnStatus button').allInnerTexts(), ['Use as local model', 'Add as another AI']);
  // Answered by keyboard: the answer goes with the question, and the focus goes to the address, where it is put right.
  await page.locator('#svcOwnStatus').getByRole('button', { name: 'Add as another AI' }).focus();
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => /Could not reach localhost:11434/.test(document.querySelector('#svcOwnStatus').textContent));    // nothing listens there in this test
  assert.equal(await page.evaluate(() => document.activeElement.id), 'svcOwnAddress', 'the focus is not lost with the question');
  await address.fill('ai.example.test');
  await named.fill('Example AI');
  await key.fill('sk-own-test');
  await page.click('#svcOwnAdd');
  await page.locator('#setMine [data-own]').waitFor();
  assert.match(await page.locator('#setMine [data-own]').innerText(), /^Example AI\s+https:\/\/ai\.example\.test\/v1 · 1 model · with a key/);
  await page.waitForFunction(() => /added/.test(document.querySelector('#svcOwnStatus').textContent));      // once the form drawn anew is on the page
  assert.equal(await words('#svcOwnStatus'), 'Example AI added: 1 model.');
  assert.deepEqual([await address.inputValue(), await named.inputValue(), await key.inputValue()], ['', '', ''], 'the form is empty for the next one');
  assert.deepEqual(seen.pop(), { path: '/v1/models', auth: 'Bearer sk-own-test' });
  const id = await S(() => window.__sl.S.services[0].id);
  assert.match(id, /^own-[a-z0-9]{6}$/);
  assert.equal(await S(i => window.__sl.S.keys[i], id), 'sk-own-test');
  await closeSettings();
  // A way to its key (openKeyFor, as Multi-agent has) lands on its row.
  await S(i => window.__sl.openKeyFor(i), id);
  await page.waitForFunction(i => document.activeElement && document.activeElement.closest(`[data-own="${i}"]`), id);
  await closeSettings();

  await ui.use(id, 'local-test-model');
  await page.click('#newChat');
  await ui.say('say: Hello from the added AI.');
  assert.match(await ui.reply(/Hello from the added AI/), /Hello from the added AI\./);
  assert.deepEqual(seen.pop(), { path: '/v1/chat/completions', auth: 'Bearer sk-own-test' });
  assert.equal(await page.locator('#modelName').textContent(), 'local-test-model');

  // Another device of the same person gets it with the settings, and can use it.
  await S(() => window.__sl.sync.push());
  const other = await open(app);
  try {
    await other.page.waitForFunction(i => window.__sl.S.services && window.__sl.S.services.some(s => s.id === i), id, { timeout: 15000 });
    // Each device asks an added AI for its models itself: a list a device fetched is its own and does not sync
    // (SYNC-DESIGN 5.3; core/sync-rules.js SETTINGS_SCHEMA, models.*). The other device reaches it through the same route.
    await other.page.route('https://ai.example.test/**', async route => {
      const req = route.request(), u = new URL(req.url());
      const res = await other.page.context().request.fetch(app.url + 'local' + u.pathname, { method: req.method(), headers: req.headers(), data: req.postDataBuffer() || undefined });
      await route.fulfill({ response: res, headers: { ...res.headers(), 'access-control-allow-origin': '*' } });
    });
    await other.sl(() => window.__sl.refreshModels());
    assert.match(await modelMenu(other.page), /Example AI\s+local-test-model/);
  } finally { await other.close(); }

  // Change address and Replace key: a field under its row, checked with the service before it is saved; Esc leaves it.
  await openModels();
  assert.deepEqual(await menuOf('Example AI'), ['Change address', 'Replace key', 'Show in Passwords & keys', 'Remove']);
  await fromMenu('Example AI', 'Change address');
  await page.waitForFunction(() => document.activeElement && document.activeElement.id === 'svcEdit');
  assert.equal(await page.inputValue('#svcEdit'), 'https://ai.example.test/v1');
  await page.fill('#svcEdit', 'ai.example.test/v2'); await page.press('#svcEdit', 'Enter');
  await page.waitForFunction(() => /no list of models/.test(document.querySelector('#setMine [data-own] > .key-status').textContent));
  assert.equal(await S(() => window.__sl.S.services[0].base), 'https://ai.example.test/v1', 'an address that lists no models is not saved');
  await page.press('#svcEdit', 'Escape');
  await page.waitForFunction(() => !document.getElementById('svcEdit'));
  assert.deepEqual([await page.evaluate(() => document.getElementById('settings').open), await page.evaluate(() => document.activeElement.getAttribute('aria-label'))],
    [true, 'Options for Example AI'], 'Esc leaves the field, not Settings');
  await fromMenu('Example AI', 'Replace key');
  await page.waitForFunction(() => document.activeElement && document.activeElement.id === 'svcEdit');
  await page.fill('#svcEdit', 'sk-own-new'); await page.press('#svcEdit', 'Enter');
  await page.waitForFunction(() => !document.getElementById('svcEdit'));
  await page.waitForFunction(() => /^Saved/.test(document.querySelector('#setMine [data-own] > .key-status').textContent));      // once its row drawn anew is on the page
  assert.equal(await words('#setMine [data-own] > .key-status'), 'Saved. 1 model available.');
  assert.equal(await S(i => window.__sl.S.keys[i], id), 'sk-own-new');
  assert.deepEqual(seen.pop(), { path: '/v1/models', auth: 'Bearer sk-own-new' });
  await fromMenu('Example AI', 'Remove');
  assert.deepEqual(await question(), ['Remove Example AI?', 'It is removed from Sleutel with its key. Your chats stay as they are.']);
  await page.click('#cfYes');
  await page.waitForFunction(() => !document.querySelector('#setMine [data-own]'));
  assert.deepEqual(await S(i => [window.__sl.S.services, window.__sl.S.keys[i], window.__sl.S.provider], id), [[], undefined, 'anthropic']);
  await closeSettings();
});

test('Detect: a model server that lets this page in can be used as the local model; one that does not is named with what to do', async () => {
  const cors = { 'access-control-allow-origin': '*', 'content-type': 'application/json' };
  let seenLms = 0;
  await page.unroute(/^http:\/\/localhost:\d+\//);
  await page.route(/^http:\/\/localhost:\d+\//, async route => {
    const u = new URL(route.request().url());
    if (u.port === '11434') return route.fulfill({ status: 200, headers: cors, body: JSON.stringify({ object: 'list', data: [{ id: 'llama3.3' }, { id: 'qwen3' }] }) });
    // LM Studio without CORS: the request the page may read fails, the opaque one gets an answer. (An answer made here is
    // not checked for CORS by the browser, so the refusal is played as well.)
    if (u.port === '1234') return route.request().headers()['sec-fetch-mode'] === 'no-cors' || seenLms++ ? route.fulfill({ status: 200, body: '' }) : route.abort('failed');
    return route.abort('connectionrefused');
  });
  try {
    await openModels();
    await page.click('#svcDetect');
    await page.waitForFunction(() => /^Found/.test(document.querySelector('#svcFound').textContent));
    assert.match(await page.locator('#svcFound').textContent(), /^Found 1 model server on this computer \(and 1 that does not let this page connect\)/);
    assert.match(await page.locator('#setFound').innerText(), /Found on this computer \(2\)/);
    const ollama = page.locator('#setFound [data-server="11434"]'), lms = page.locator('#setFound [data-server="1234"]');
    assert.match(await ollama.innerText(), /^Ollama on this computer\s+http:\/\/localhost:11434\/v1 · 2 models: llama3\.3, qwen3/);
    assert.match(await lms.innerText(), /^LM Studio on this computer\s+Something answers at http:\/\/localhost:1234\/v1, but it does not let this page connect\..*Enable CORS/);
    assert.equal(await lms.locator('button').count(), 0);
    await ollama.getByRole('button', { name: 'Use', exact: true }).click();
    await ollama.locator('.badge', { hasText: 'In use' }).waitFor();
    assert.equal(await ollama.getByRole('button', { name: 'Use', exact: true }).count(), 0);
    assert.deepEqual(await S(() => [window.__sl.S.localUrl, window.__sl.S.models.local.map(m => m.id)]), ['http://localhost:11434/v1', ['llama3.3', 'qwen3']]);
    assert.equal(await page.inputValue('#fLocal'), 'http://localhost:11434/v1');
  } finally {
    await S(() => { window.__sl.S.localUrl = ''; delete window.__sl.S.models.local; window.__sl.saveSettings(); });
    await closeSettings();
  }
});

test('removing Gemini through Options for Gemini takes its key and models away, and the menu no longer names it', async () => {
  await openModels();
  await fromMenu('Gemini', 'Remove');
  assert.deepEqual(await question(), ['Remove Gemini?', 'Its key is removed from Sleutel. Your chats stay as they are.']);
  await page.click('#cfYes');
  await page.waitForFunction(() => !document.querySelector('#setMine [data-svc="gemini"]'));
  assert.deepEqual(await S(() => [window.__sl.S.keys.gemini, window.__sl.S.models.gemini]), [undefined, undefined]);
  assert.deepEqual([await field('Gemini API key').inputValue(), await card('gemini').locator('button').allInnerTexts()], ['', ['Add']]);
  assert.equal(await page.evaluate(() => document.activeElement && document.activeElement.getAttribute('aria-label')), 'Options for OpenRouter', 'the focus goes to the row that took its place');
  await closeSettings();
  assert.doesNotMatch(readyPart(await modelMenu()), /Gemini/);
});

test('OpenRouter can be removed after its last model is taken out', async () => {
  await openModels();
  const other = field('Another model of OpenRouter');
  await other.fill('deepseek/deepseek-v4-pro'); await mine('openrouter').getByRole('button', { name: 'Add model' }).click();
  await page.waitForFunction(() => document.querySelectorAll('#setMine [data-svc="openrouter"] .svc-chip').length === 2);
  // Kimi K3.1 Pro taken out: it is offered back as a suggestion, and the one model left has no ×.
  await mine('openrouter').getByRole('button', { name: 'Take Kimi K3.1 Pro out of the menu' }).click();
  const back = mine('openrouter').getByRole('button', { name: 'Add Kimi K3.1 Pro to the menu' });
  await back.waitFor();
  assert.deepEqual(await mine('openrouter').locator('.svc-chip').allInnerTexts(), ['DeepSeek V4 Pro', 'Kimi K3.1 Pro']);
  assert.equal(await mine('openrouter').locator('.svc-chip:not(.is-add) button').count(), 0);
  assert.deepEqual(await S(() => window.__sl.S.models.openrouter.map(m => m.id)), ['deepseek/deepseek-v4-pro']);
  await back.click();
  await page.waitForFunction(() => document.querySelectorAll('#setMine [data-svc="openrouter"] .svc-chip:not(.is-add)').length === 2);
  await mine('openrouter').getByRole('button', { name: 'Take Kimi K3.1 Pro out of the menu' }).click();
  await back.waitFor();
  // OpenRouter as a whole still goes, with what goes with it.
  assert.deepEqual(await menuOf('OpenRouter'), ['Replace key', 'Show key', 'Show in Passwords & keys', 'Remove']);
  await fromMenu('OpenRouter', 'Remove');
  assert.deepEqual(await question(), ['Remove OpenRouter?', 'Its key and the OpenRouter model in your menu are removed from Sleutel. Your chats stay as they are.']);
  await page.click('#cfYes');
  await page.waitForFunction(() => !document.querySelector('#setMine [data-svc="openrouter"]'));
  assert.deepEqual(await S(() => [window.__sl.S.keys.openrouter, window.__sl.S.models.openrouter]), [undefined, undefined]);
  assert.deepEqual(await card('openrouter').locator('button').allInnerTexts(), ['Add']);
  await closeSettings();
  assert.doesNotMatch(readyPart(await modelMenu()), /OpenRouter|DeepSeek V4 Pro/);
});

test('Your AI services lists every ready service with its state, and each one can be removed from its menu', async () => {
  await S(u => { const s = window.__sl.S; s.keys.openai = 'sk-test-openai'; s.keys.gemini = 'AIza-test-key'; s.keys.openrouter = 'sk-or-test';
    s.models.openrouter = [{ id: 'moonshotai/kimi-k3.1-pro', name: 'Kimi K3.1 Pro', price: [0.253, 8.8] }]; s.localUrl = u + 'local/v1'; window.__sl.saveSettings(); return window.__sl.refreshModels(); }, app.url);
  await page.route('https://ai.example.test/**', async route => {
    const res = await page.context().request.fetch(app.url + 'local' + new URL(route.request().url()).pathname, { method: route.request().method(), headers: route.request().headers() });
    await route.fulfill({ response: res, headers: { ...res.headers(), 'access-control-allow-origin': '*' } });
  });
  try {
    await openModels();
    await field('Address of the service').fill('ai.example.test'); await field('Name of the service').fill('Example AI'); await page.click('#svcOwnAdd');
    await page.locator('#setMine [data-own]').waitFor();
    // One row per service, in the order of the model menu, with its state, Check and its menu.
    const rows = await page.$$eval('#setMine [data-svc]', r => r.map(x => [x.querySelector('.set-row-name').textContent, x.querySelector('.set-row-desc').textContent]));
    assert.deepEqual(rows.map(r => r[0]), ['Anthropic', 'OpenAI', 'Gemini', 'OpenRouter', 'Example AI', 'Local model']);
    assert.match(rows[0][1], /^Included on this site · \d+ models?$/);
    assert.match(rows[1][1], /^Key saved · \d+ models?$/);
    assert.match(rows[3][1], /^Key saved · 1 model in your menu$/);
    assert.equal(rows[4][1], 'https://ai.example.test/v1 · 1 model');
    assert.match(rows[5][1], /^Connected · http:\/\/127\.0\.0\.1:\d+\/local\/v1 · 1 model · free$/);
    assert.deepEqual(await page.$$eval('#setMine [data-svc] .set-row-ctl', c => c.map(x => [...x.querySelectorAll('button')].map(b => b.getAttribute('aria-label') || b.textContent))),
      [['Check', 'Options for Anthropic'], ['Check', 'Options for OpenAI'], ['Check', 'Options for Gemini'], ['Check', 'Options for OpenRouter'], ['Check', 'Options for Example AI'], ['Check', 'Options for Local model']]);
    assert.deepEqual(await menuOf('Anthropic'), ['Use my own key'], 'the key this site includes is not removed from here');
    assert.deepEqual(await menuOf('Local model'), ['Change address', 'Turn off']);
    // Check asks again and says so in the row; Replace key brings the focus to the key field with the key selected.
    await mine('openai').getByRole('button', { name: 'Check', exact: true }).click();
    await page.waitForFunction(() => /^Key works\./.test(document.querySelector('#setMine [data-svc="openai"] > .key-status').textContent));
    assert.match(await words('#setMine [data-svc="openai"] > .key-status'), /^Key works\. \d+ models? available\.$/);
    await fromMenu('OpenAI', 'Replace key');
    await page.waitForFunction(() => document.activeElement && document.activeElement.id === 'key-openai');
    assert.deepEqual(await page.evaluate(() => { const f = document.activeElement; return [f.selectionStart, f.selectionEnd, f.value.length]; }), [0, 14, 14]);
    await fromMenu('OpenAI', 'Show key');
    await page.waitForFunction(() => document.getElementById('key-openai').type === 'text');
    // Each one goes through its menu, after a question that ends 'Your chats stay as they are.'
    for (const [name, line] of [['OpenAI', 'Remove'], ['Gemini', 'Remove'], ['OpenRouter', 'Remove'], ['Example AI', 'Remove']]) {
      await fromMenu(name, line);
      const [, text] = await question();
      assert.match(text, /Your chats stay as they are\.$/, name);
      await page.click('#cfYes');
      await page.waitForFunction(n => ![...document.querySelectorAll('#setMine [data-svc] .set-row-name')].some(x => x.textContent === n), name);
    }
    await fromMenu('Local model', 'Turn off');
    await page.waitForFunction(() => !document.querySelector('#setMine [data-svc="local"]'));
    assert.deepEqual(await page.$$eval('#setMine [data-svc]', r => r.map(x => x.dataset.svc)), ['anthropic']);
    assert.deepEqual(await S(() => { const s = window.__sl.S; return [s.keys.openai, s.keys.gemini, s.keys.openrouter, s.services, s.localUrl]; }), [undefined, undefined, undefined, [], '']);
    assert.equal(await page.locator('#key-openai').getAttribute('type'), 'password', 'Show key ends with the key');
  } finally {
    await page.unroute('https://ai.example.test/**');
    await closeSettings();
  }
});

test('the Turn off preset is in the page and shows only while a local model is connected', async () => {
  const off = page.locator('button[data-preset=""]'), cors = { 'access-control-allow-origin': '*', 'content-type': 'application/json' };
  await page.unroute(/^http:\/\/localhost:\d+\//);
  await page.route(/^http:\/\/localhost:\d+\//, route => new URL(route.request().url()).port === '11434'
    ? route.fulfill({ status: 200, headers: cors, body: JSON.stringify({ object: 'list', data: [{ id: 'llama3.3' }] }) }) : route.abort('connectionrefused'));
  try {
    await openModels();
    assert.deepEqual([await off.count(), await off.textContent(), await off.isVisible()], [1, 'Turn off', false], 'in the page, hidden');
    // An address on this computer, typed to add another AI, becomes the local model in one click: checked, then saved.
    await field('Address of the service').fill('localhost:11434'); await page.click('#svcOwnAdd');
    await page.locator('#svcOwnStatus').getByRole('button', { name: 'Use as local model' }).click();
    await page.waitForFunction(() => /^Connected and saved/.test(document.querySelector('#status-local').textContent));
    assert.equal(await S(() => window.__sl.S.localUrl), 'http://localhost:11434/v1');
    assert.deepEqual([await page.inputValue('#fLocal'), await field('Address of the service').inputValue()], ['http://localhost:11434/v1', '']);
    assert.ok(await off.isVisible(), 'Turn off shows while a local model is connected');
    assert.match(await mine('local').innerText(), /^Local model\s+Connected · http:\/\/localhost:11434\/v1 · 1 model · free/);
    // Its own address is not added a second time.
    await field('Address of the service').fill('http://localhost:11434/v1'); await page.click('#svcOwnAdd');
    await page.waitForFunction(() => /This is your local model already\./.test(document.querySelector('#svcOwnStatus').textContent));
    await field('Address of the service').fill('');
    await closeSettings();
    // A way to the local model (Multi-agent's 'Connect a local model') lands on its address.
    await S(() => window.__sl.openKeyFor('local'));
    await page.waitForFunction(() => document.activeElement && document.activeElement.id === 'fLocal');
    // Turn off applies at once; the preset hides again and the focus stays on the address.
    await off.click();
    await page.waitForFunction(() => /Local model turned off\./.test(document.querySelector('#status-local').textContent));
    assert.deepEqual([await S(() => window.__sl.S.localUrl), await off.isVisible(), await page.evaluate(() => document.activeElement.id)], ['', false, 'fLocal']);
  } finally {
    await page.unroute(/^http:\/\/localhost:\d+\//);
    await page.route(/^http:\/\/localhost:\d+\//, r => r.abort('connectionrefused'));
    await S(() => { window.__sl.S.localUrl = ''; delete window.__sl.S.models.local; window.__sl.saveSettings(); });
    await closeSettings();
  }
});

// The sections of Models & keys are drawn anew when a check ends and when another device's settings arrive. What had the
// focus keeps it, and a fold that is open stays open.
test('what has the focus, or is open, stays so when Models & keys is drawn again: Choose a model, a question, Save anyway and the fold', async () => {
  const focus = () => page.evaluate(() => { const a = document.activeElement; return a && a !== document.body ? a.id : 'nothing'; });
  // A check of OpenAI's row that ends while the focus is elsewhere (it was clicked, then the person tabbed on), and a sync.
  const checkEnds = async () => {
    await page.evaluate(() => document.querySelector('#setMine [data-svc="openai"] .set-row-ctl button').click());
    await page.waitForFunction(() => /^Key works/.test(document.querySelector('#setMine [data-svc="openai"] > .key-status').textContent));
  };
  const sync = () => page.evaluate(async () => (await import('/app/ui/settings-pages.js')).repaintOpenPage());
  await S(() => { window.__sl.S.keys.openai = 'sk-test-openai'; window.__sl.saveSettings(); return window.__sl.refreshModels(); });
  try {
    await openModels();
    // Choose a model in the head of Your AI services.
    const head = page.locator('section:has(> #setMine) > .set-section-head').getByRole('button', { name: 'Choose a model', exact: true });
    await head.focus(); const id = await focus();
    await sync(); assert.equal(await focus(), id, 'after a sync');
    await checkEnds(); assert.equal(await focus(), id, 'after a check that ends');
    // The one in the note of a service that was just added.
    await field('Gemini API key').fill('AIza-test-key'); await card('gemini').getByRole('button', { name: 'Add', exact: true }).click();
    const note = mine('gemini').locator('.key-status').getByRole('button', { name: 'Choose a model', exact: true });
    await note.focus(); const noted = await focus();
    await checkEnds(); assert.equal(await focus(), noted, 'the note of Gemini, after a check that ends');
    // Save anyway, after a key that is refused.
    await field('OpenRouter API key').fill('sk-or-bad'); await card('openrouter').getByRole('button', { name: 'Add', exact: true }).click();
    const anyway = page.locator('#status-openrouter').getByRole('button', { name: 'Save anyway' });
    await anyway.focus(); const saving = await focus();
    await checkEnds(); assert.equal(await focus(), saving, 'Save anyway, after a check that ends');
    // The question about an address on this computer.
    await field('Address of the service').fill('localhost:11434'); await page.click('#svcOwnAdd');
    const local = page.locator('#svcOwnStatus').getByRole('button', { name: 'Use as local model' });
    await local.focus(); const asked = await focus();
    await checkEnds(); assert.equal(await focus(), asked, 'the question, after a check that ends');
    // The fold with the help on where keys are kept, opened by keyboard, so with the focus.
    await page.locator('#setServices summary', { hasText: 'Where your keys are kept' }).focus(); await page.keyboard.press('Enter');
    assert.equal(await page.locator('#keysHelp').isVisible(), true);
    await checkEnds(); await sync();
    assert.equal(await page.locator('#keysHelp').isVisible(), true, 'the fold stays open');
    assert.equal(await page.evaluate(() => document.activeElement.textContent), 'Where your keys are kept', 'and keeps the focus');
  } finally {
    await field('Address of the service').fill('').catch(() => {}); await field('OpenRouter API key').fill('').catch(() => {});
    await S(() => { const s = window.__sl.S; delete s.keys.openai; delete s.keys.gemini; delete s.models.gemini;
      window.__sl.saveSettings(); return window.__sl.refreshModels(); });
    await closeSettings();
  }
});

test('an edit of an added AI that ends while its save asks the service changes nothing; a save that has started goes on when Settings closes', async () => {
  // The added AI answers at /v1 at once; at /v2 it answers when the test lets it (the same list of models).
  let wait = null, release = () => {}, answered = 0;
  const hold = () => { wait = new Promise(r => { release = () => { wait = null; r(); }; }); };
  await page.route('https://ai.example.test/**', async route => {
    const u = new URL(route.request().url());
    if (u.pathname.startsWith('/v2') && wait) await wait;
    const to = app.url + 'local' + u.pathname.replace(/^\/v2/, '/v1');
    const res = await page.context().request.fetch(to, { method: route.request().method(), headers: route.request().headers() });
    await route.fulfill({ response: res, headers: { ...res.headers(), 'access-control-allow-origin': '*' } });
    answered++;
  });
  // Lets the held answer go, and gives the page a moment to do what it does with it.
  const answer = async () => {
    const was = answered; release();
    for (let i = 0; i < 100 && answered === was; i++) await page.waitForTimeout(50);
    await page.waitForTimeout(300);
  };
  const line = '#setMine [data-own] > .key-status', base = () => S(() => window.__sl.S.services.map(s => s.base));
  const save = async address => {
    await fromMenu('Edit AI', 'Change address');
    await page.waitForFunction(() => document.activeElement && document.activeElement.id === 'svcEdit');
    hold(); await page.fill('#svcEdit', address); await page.press('#svcEdit', 'Enter');
    await page.waitForFunction(s => /^Connecting/.test(document.querySelector(s).textContent), line);
  };
  try {
    await openModels();
    await field('Address of the service').fill('ai.example.test'); await field('Name of the service').fill('Edit AI'); await page.click('#svcOwnAdd');
    await page.locator('#setMine [data-own]').waitFor();
    // Esc while the new address is asked: it is not saved, also when the answer comes.
    await save('https://ai.example.test/v2');
    await page.press('#svcEdit', 'Escape');
    await page.waitForFunction(() => !document.getElementById('svcEdit'));
    assert.equal(await words(line), 'Not changed.');
    await answer();
    assert.deepEqual([await base(), await words(line)], [['https://ai.example.test/v1'], 'Not changed.']);
    // Another edit of the row while the address is asked: that edit stays open, with what is typed in it.
    await save('https://ai.example.test/v2');
    await fromMenu('Edit AI', 'Add a key');
    await page.waitForFunction(() => document.activeElement && document.activeElement.id === 'svcEdit' && document.activeElement.value === '');
    await page.fill('#svcEdit', 'sk-typed-meanwhile');
    await answer();
    assert.deepEqual([await base(), await page.inputValue('#svcEdit'), await page.locator('#setMine [data-own] .set-row.is-sub .set-row-name').textContent()],
      [['https://ai.example.test/v1'], 'sk-typed-meanwhile', 'New API key of Edit AI']);
    await page.press('#svcEdit', 'Escape');
    // Typed again while it was asked: what was asked is not saved, and the field keeps what is typed now.
    await save('https://ai.example.test/v2');
    await page.fill('#svcEdit', 'https://ai.example.test/v3');
    await answer();
    assert.deepEqual([await base(), await page.inputValue('#svcEdit'), await words(line)],
      [['https://ai.example.test/v1'], 'https://ai.example.test/v3', 'The address changed while it was checked. Save it again.']);
    // Saved, then Settings closed before the answer: it is saved all the same, and a toast says so.
    await page.fill('#svcEdit', 'https://ai.example.test/v2'); hold(); await page.press('#svcEdit', 'Enter');
    await page.waitForFunction(s => /^Connecting/.test(document.querySelector(s).textContent), line);
    await closeSettings();
    await answer();
    assert.deepEqual(await base(), ['https://ai.example.test/v2']);
    assert.equal(await page.locator('#toast').textContent(), 'The new address of Edit AI is saved.');
    await openModels();
    assert.match(await page.locator('#setMine [data-own]').innerText(), /^Edit AI\s+https:\/\/ai\.example\.test\/v2 · 1 model$/m);
    assert.equal(await page.locator('#svcEdit').count(), 0, 'the edit ended with Settings');
    await fromMenu('Edit AI', 'Remove'); await question(); await page.click('#cfYes');
    await page.waitForFunction(() => !document.querySelector('#setMine [data-own]'));
  } finally {
    release();
    await page.unroute('https://ai.example.test/**');
    await closeSettings();
  }
});

test('on a touch screen the × of a model of OpenRouter is a 40px touch target, as the other touch targets of Settings', async () => {
  const phone = await open(app, { viewport: { width: 390, height: 844 }, context: { hasTouch: true, isMobile: true } }), p = phone.page;
  try {
    await p.route(/^http:\/\/localhost:\d+\//, r => r.abort('connectionrefused'));      // as in the first tab: nothing runs on this computer
    // OpenRouter with two models, on this device only: each has its ×.
    await phone.sl(() => { const S = window.__sl.S; S.keys.openrouter = 'sk-or-test';
      S.models.openrouter = [{ id: 'moonshotai/kimi-k3.1-pro', name: 'Kimi K3.1 Pro' }, { id: 'deepseek/deepseek-v4-pro', name: 'DeepSeek V4 Pro' }]; });
    await phone.sl(() => window.__sl.openSettingsTab('models'));
    const x = p.locator('#setMine [data-svc="openrouter"] .svc-chip button');
    await x.first().waitFor();
    const boxes = await x.evaluateAll(l => l.map(b => { const r = b.getBoundingClientRect(); return [b.getAttribute('aria-label'), Math.round(r.width), Math.round(r.height)]; }));
    assert.deepEqual(boxes.map(([name]) => name), ['Take Kimi K3.1 Pro out of the menu', 'Take DeepSeek V4 Pro out of the menu']);
    assert.deepEqual(boxes.filter(([, w, h]) => w < 40 || h < 40), []);
  } finally {
    // The settings this device holds go up at its next round (SYNC-DESIGN 5.12), and the first tab would take the key
    // of OpenRouter in: what was set up here goes again before this device does.
    await phone.sl(async () => { const S = window.__sl.S; delete S.keys.openrouter; delete S.models.openrouter; window.__sl.saveSettings(); await window.__sl.sync.push(); });
    await phone.close();
  }
});

// A status line is a live region, and a screen reader reads out what changes in one that is on the page; a line that is
// drawn already holding its words says nothing. watchLines notes every status line Settings draws from now on: what it
// said when it came, and in which frame each of its words came. heard(sel): what the line says now, what it said when
// it came (null: it was there before) and how many frames after it came its words came.
const watchLines = () => page.evaluate(() => {
  const w = window.__lines = { frame: 0, came: new WeakMap(), words: new WeakMap() };
  const tick = () => { w.frame++; requestAnimationFrame(tick); }; requestAnimationFrame(tick);
  const said = l => [...l.childNodes].filter(n => n.nodeType === 3).map(n => n.data).join('').trim();
  const lines = n => n.nodeType !== 1 ? [] : [...(n.matches('.key-status') ? [n] : []), ...n.querySelectorAll('.key-status')];
  new MutationObserver(ms => ms.forEach(m => {
    m.addedNodes.forEach(n => lines(n).forEach(l => w.came.set(l, { frame: w.frame, said: said(l) })));
    const l = m.target.nodeType === 1 && m.target.matches('.key-status') ? m.target : null;
    if (l) { const at = w.words.get(l) || {}, now = said(l); if (!(now in at)) at[now] = w.frame; w.words.set(l, at); }
  })).observe(document.getElementById('settings'), { childList: true, subtree: true });
});
const heard = sel => page.evaluate(sel => {
  const w = window.__lines, l = document.querySelector(sel), c = w.came.get(l), now = [...l.childNodes].filter(n => n.nodeType === 3).map(n => n.data).join('').trim();
  return { now, came: c ? c.said : null, after: c ? ((w.words.get(l) || {})[now] ?? c.frame) - c.frame : null };
}, sel);
const readOut = h => h.came === null || (h.came !== h.now && h.after >= 1);

test('what a check comes to is said in a status line that was on the page before it, as only such a line is read out: Check, Add and Save anyway', async () => {
  await S(() => { window.__sl.S.keys.openai = 'sk-test-openai'; window.__sl.saveSettings(); return window.__sl.refreshModels(); });
  try {
    await openModels();
    await watchLines();
    // Check on the row of OpenAI in Your AI services: the row is drawn anew with its count
    const row = '#setMine [data-svc="openai"] > .key-status';
    await mine('openai').getByRole('button', { name: 'Check', exact: true }).click();
    await page.waitForFunction(sel => /^Key works\./.test(document.querySelector(sel).textContent), row);
    const check = await heard(row);
    assert.match(check.now, /^Key works\. \d+ models? available\.$/);
    assert.ok(readOut(check), `Check: the line came saying ${JSON.stringify(check.came)}, ${check.after} frames before its words`);
    // Add with a good key of Gemini: its row is drawn anew, with Check key in place of Add
    await field('Gemini API key').fill('AIza-test-key');
    await card('gemini').getByRole('button', { name: 'Add', exact: true }).click();
    await page.waitForFunction(() => /^Key works and is saved/.test(document.querySelector('#status-gemini').textContent));
    const add = await heard('#status-gemini');
    assert.equal(add.now, 'Key works and is saved. 5 models available.');
    assert.ok(readOut(add), `Add: the line came saying ${JSON.stringify(add.came)}, ${add.after} frames before its words`);
    // Save anyway, after a key OpenRouter refuses
    await field('OpenRouter API key').fill('sk-or-bad');
    await card('openrouter').getByRole('button', { name: 'Add', exact: true }).click();
    await page.locator('#status-openrouter').getByRole('button', { name: 'Save anyway' }).click();
    await page.waitForFunction(() => /^Key saved without a check/.test(document.querySelector('#status-openrouter').textContent));
    const anyway = await heard('#status-openrouter');
    assert.equal(anyway.now, 'Key saved without a check.');
    assert.ok(readOut(anyway), `Save anyway: the line came saying ${JSON.stringify(anyway.came)}, ${anyway.after} frames before its words`);
  } finally {
    await S(() => { const s = window.__sl.S; for (const p of ['openai', 'gemini', 'openrouter']) { delete s.keys[p]; delete s.models[p]; } window.__sl.saveSettings(); return window.__sl.refreshModels(); });
    await closeSettings();
  }
});

test('Save anyway, pressed with the keyboard, leaves the focus on the Check button of its row: a key that is refused, an address where nothing answers', async () => {
  const focus = () => page.evaluate(() => { const a = document.activeElement; return a && a !== document.body ? a.id : 'nothing'; });
  const onto = id => page.waitForFunction(id => document.activeElement && document.activeElement.id === id, id, { timeout: 3000 }).catch(() => {});
  try {
    await openModels();
    // a key Google refuses, saved all the same: the row of Gemini is drawn anew
    await field('Gemini API key').fill('AIza-bad-key');
    await card('gemini').getByRole('button', { name: 'Add', exact: true }).click();
    await page.locator('#status-gemini').getByRole('button', { name: 'Save anyway' }).focus();
    await page.keyboard.press('Enter');
    await page.waitForFunction(() => /^Key saved without a check/.test(document.querySelector('#status-gemini').textContent));
    await onto('check-gemini');
    assert.equal(await focus(), 'check-gemini');
    // an address on this computer where nothing answers, saved all the same
    await page.fill('#fLocal', 'localhost:1234');
    await page.click('#check-local');
    await page.locator('#status-local').getByRole('button', { name: 'Save anyway' }).focus();
    await page.keyboard.press('Enter');
    await page.waitForFunction(() => /^Address saved without a check/.test(document.querySelector('#status-local').textContent));
    await onto('check-local');
    assert.equal(await focus(), 'check-local');
  } finally {
    await S(async () => { const s = window.__sl.S; delete s.keys.gemini; delete s.models.gemini; (await import('/app/ui/settings.js')).turnOffLocal(); window.__sl.saveSettings(); });
    await closeSettings();
  }
});

test('what Save key in the foot, an added AI, Replace key, Change address, Add model and a removed key come to is read out too: its line was on the page before it', async () => {
  const added = async route => {
    const req = route.request(), u = new URL(req.url());
    const res = await page.context().request.fetch(app.url + 'local' + u.pathname, { method: req.method(), headers: req.headers(), data: req.postDataBuffer() || undefined });
    await route.fulfill({ response: res, headers: { ...res.headers(), 'access-control-allow-origin': '*' } });
  };
  await page.route('https://ai.example.test/**', added);
  // Waits until the line says what the door came to, and says whether a screen reader read it out.
  const said = async (door, sel, start) => {
    await page.waitForFunction(([sel, start]) => { const l = document.querySelector(sel); return !!l && !document.getElementById('svcEdit') && l.textContent.startsWith(start); }, [sel, start]);
    const h = await heard(sel);
    assert.ok(readOut(h), `${door}: the line came saying ${JSON.stringify(h.came)}, ${h.after} frames before ${JSON.stringify(h.now)}`);
    return h.now;
  };
  try {
    await S(() => { window.__sl.S.keys.openrouter = 'sk-or-test'; window.__sl.saveSettings(); return window.__sl.refreshModels(); });
    await openModels();
    await watchLines();
    // A Gemini key saved with Save key in the foot, without a check: its row is drawn anew, with Check key in place of Add
    await field('Gemini API key').fill('AIza-test-key');
    await page.focus('#setSaveKey'); await page.keyboard.press('Enter');
    assert.equal(await said('Save key', '#status-gemini', 'Key saved'), 'Key saved without a check.');
    // Another AI added by its address: the form is drawn anew, empty for the next one
    await field('Address of the service').fill('ai.example.test'); await field('Name of the service').fill('Example AI');
    await field('API key of the service').fill('sk-own-test');
    await page.click('#svcOwnAdd');
    assert.equal(await said('Add', '#svcOwnStatus', 'Example AI added'), 'Example AI added: 1 model.');
    // Replace key and Change address of that AI: its row is drawn anew without the field
    const row = '#setMine [data-own] > .key-status';
    for (const [line, value] of [['Replace key', 'sk-own-new'], ['Change address', 'https://ai.example.test/v1/']]) {
      await fromMenu('Example AI', line);
      await page.waitForFunction(() => document.activeElement && document.activeElement.id === 'svcEdit');
      await page.fill('#svcEdit', value); await page.press('#svcEdit', 'Enter');
      assert.equal(await said(line, row, 'Saved'), 'Saved. 1 model available.');
    }
    // Add model in the row of OpenRouter
    await field('Another model of OpenRouter').fill('deepseek/deepseek-v4-pro');
    await mine('openrouter').getByRole('button', { name: 'Add model' }).click();
    assert.equal(await said('Add model', '#setMine [data-svc="openrouter"] > .key-status', 'DeepSeek'), 'DeepSeek V4 Pro added to your menu.');
    // The Gemini key emptied and checked: it is removed, after a question
    await field('Gemini API key').fill('');
    await card('gemini').getByRole('button', { name: 'Check key', exact: true }).click();
    assert.deepEqual(await question(), ['Remove the Gemini key?', 'Its key is removed from Sleutel. Your chats stay as they are.']);
    await page.click('#cfYes');
    assert.equal(await said('Remove', '#status-gemini', 'Key removed'), 'Key removed.');
    // The added AI goes the way it came, so that no later list of models asks for it at an address no longer answered
    await fromMenu('Example AI', 'Remove'); await question(); await page.click('#cfYes');
    await page.waitForFunction(() => !document.querySelector('#setMine [data-own]'));
  } finally {
    await S(() => { const s = window.__sl.S; for (const p of ['gemini', 'openrouter']) { delete s.keys[p]; delete s.models[p]; } window.__sl.saveSettings(); return window.__sl.refreshModels(); });
    await page.unroute('https://ai.example.test/**', added);
    await closeSettings();
  }
});

// IMPROVE5 step 3, the fix round of note (13) (errors-3 of the review of 1b71d6a, as the checkers found it): a key check
// that the service refuses with a 400 that is not about the key says which service refused it and why, and never tells
// the person to change a message or remove an attachment, as a key check has neither. Google refuses the place a key is
// used from with a 400 (FAILED_PRECONDITION, 'User location is not supported for the API use.'), which is about the
// account: the line says to check it. Seen failing before the cure: 'Gemini refused this message (error 400): User
// location is not supported for the API use. Change the message or remove an attachment.' (the probe own-a of the
// person checker saw the same).
test('a key check that Google refuses for the place it is used from says so and to check the account, never a message', async () => {
  const LOCATION = 'User location is not supported for the API use.';
  const refuse = r => /\/models$/.test(new URL(r.request().url()).pathname) ? r.fulfill({ status: 400, contentType: 'application/json',
    body: JSON.stringify([{ error: { code: 400, message: LOCATION, status: 'FAILED_PRECONDITION' } }]) }) : r.fallback();
  await page.route(/generativelanguage\.googleapis\.com\//, refuse);
  try {
    await openModels();
    await field('Gemini API key').fill('AIza-test-key');
    await card('gemini').getByRole('button', { name: 'Add', exact: true }).click();
    await page.waitForFunction(() => { const t = document.querySelector('#status-gemini').textContent; return !!t && !/^Checking/.test(t); });
    assert.equal(await words('#status-gemini'), `Gemini refused this for your account (error 400): ${LOCATION} Check your Gemini account.`);
    assert.deepEqual(await page.locator('#status-gemini button').allInnerTexts(), ['Save anyway']);
    assert.equal(await S(() => window.__sl.S.keys.gemini), undefined, 'not saved without Save anyway');
  } finally {
    await page.unroute(/generativelanguage\.googleapis\.com\//, refuse);
    await S(() => { const s = window.__sl.S; delete s.keys.gemini; delete s.models.gemini; window.__sl.saveSettings(); return window.__sl.refreshModels(); });
    await closeSettings();
  }
});

// The browser itself logs every request that fails: the keys refused on purpose here, the address of an added AI that
// lists no models (404), and each port of LOCAL_SERVERS that Detect asks where nothing listens. Nothing else may be logged.
test('the page logged no errors', () => { assert.deepEqual(ui.errors.filter(e => !/^Failed to load resource: (net::ERR_CONNECTION_REFUSED|net::ERR_FAILED|the server responded with a status of 40[014] )/.test(e)), []); });
