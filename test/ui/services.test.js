'use strict';
// The services besides the three with a key field (features/services.js): the cards under "Found on this computer"
// (Gemini with a key from Google AI Studio, Kimi K3.1 Pro through OpenRouter), Detect (model servers on this computer,
// agent programs on the sandbox computer) and an AI added by its address. Gemini and OpenRouter are the pretend ones of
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
  await page.click('#tab-models'); await page.waitForSelector('#setServices .svc-card');
}
const closeSettings = () => page.evaluate(() => { const d = document.querySelector('#settings'); if (d.open) d.close(); });
const tabs = () => page.$$eval('#setServices .svc-bar .seg-btn', b => b.map(x => x.textContent));
const card = id => page.locator(`#setServices [data-card="${id}"]`);
const statusOf = async loc => (await loc.locator('.key-status').first().textContent()).trim();
// The text of the model menu, as it reads.
async function modelMenu(p = page) {
  await p.click('#modelBtn'); await p.waitForSelector('.menu');
  const text = await p.evaluate(() => [...document.querySelectorAll('.menu')].pop().innerText);
  await p.keyboard.press('Escape');
  return text;
}

test('Found on this computer: two cards with a key field, and the menu names neither service before it is added', async () => {
  await openModels();
  assert.deepEqual(await tabs(), ['Providers (2)', 'Harnesses (0)']);
  assert.deepEqual(await page.$$eval('#setServices .svc-card .svc-title', t => t.map(x => x.textContent)), ['Gemini (Google AI Studio)', 'Kimi K3.1 Pro (OpenRouter)']);
  assert.match(await card('gemini').locator('.svc-text').textContent(), /Gemini: paste a free key from Google AI Studio \(aistudio\.google\.com\/apikey\)/);
  assert.equal(await card('gemini').locator('a').getAttribute('href'), 'https://aistudio.google.com/apikey');
  assert.match(await card('kimi').locator('.svc-text').textContent(), /Kimi K3\.1 Pro through OpenRouter: paste your OpenRouter key/);
  assert.equal(await card('kimi').locator('input').getAttribute('placeholder'), 'API key (stored with your other keys)');
  await closeSettings();
  assert.doesNotMatch(await modelMenu(), /Gemini|OpenRouter|Kimi/);
});

test('Gemini: a key Google refuses says so; a good key adds its chat models, newest first, and a message goes to Gemini', async () => {
  await openModels();
  await card('gemini').locator('input').fill('AIza-bad-key');
  await card('gemini').locator('button', { hasText: 'Add' }).click();
  await page.waitForFunction(() => /rejected/.test(document.querySelector('[data-card="gemini"] .key-status').textContent));
  assert.equal(await statusOf(card('gemini')), 'The Gemini key was rejected. Check the key in Settings.');
  assert.equal(await S(() => window.__sl.S.keys.gemini), undefined);

  await card('gemini').locator('input').fill('AIza-test-key');
  await card('gemini').locator('button', { hasText: 'Add' }).click();
  await card('gemini').locator('.svc-state').waitFor();
  assert.match(await card('gemini').locator('.svc-state').textContent(), /Added/);
  const got = await S(() => ({ key: window.__sl.S.keys.gemini, models: window.__sl.S.models.gemini }));
  assert.equal(got.key, 'AIza-test-key');
  // "models/" taken off, only models that write a chat, newest version first, a name made from the id.
  assert.deepEqual(got.models.map(m => m.id), ['gemini-4-hydrogen', 'gemini-3.8-flash', 'gemini-3.6-flash', 'gemini-3.5-flash-lite', 'gemini-3.1-pro-preview']);
  assert.equal(got.models[1].name, 'Gemini 3.8 Flash');

  // Done closes Settings and does not touch a key that has no field in it.
  await page.click('#setSave');
  await page.waitForFunction(() => !document.querySelector('#settings').open);
  assert.equal(await S(() => window.__sl.S.keys.gemini), 'AIza-test-key');

  // The older generation of a family and the preview wait behind "Show older and dated models".
  const menu = await modelMenu();
  assert.match(menu, /Gemini\s+Gemini 4 Hydrogen[\s\S]*Gemini 3\.8 Flash[\s\S]*Gemini 3\.5 Flash Lite[\s\S]*Show 2 older and dated models/);
  assert.doesNotMatch(menu, /Gemini 3\.6 Flash|preview|embedding|gemma|image/i);

  await ui.use('gemini', 'gemini-3.8-flash');
  await page.click('#newChat');
  await ui.say('say: Hello from Gemini.');
  assert.match(await ui.reply(/Hello from Gemini/), /Hello from Gemini\./);
  const r = sent();
  assert.equal(r.provider, 'gemini'); assert.equal(r.format, 'chat'); assert.equal(r.body.model, 'gemini-3.8-flash');
  assert.equal(r.path, '/gemini/v1beta/openai/chat/completions'); assert.equal(r.headers.authorization, 'Bearer AIza-test-key');
});

test('Kimi K3.1 Pro: OpenRouter checks the key itself; the model comes with its name and price, and a message goes to it', async () => {
  await openModels();
  await card('kimi').locator('input').fill('sk-or-bad');
  await card('kimi').locator('button', { hasText: 'Add' }).click();
  await page.waitForFunction(() => /rejected/.test(document.querySelector('[data-card="kimi"] .key-status').textContent));
  assert.equal(await statusOf(card('kimi')), 'The OpenRouter key was rejected. Check the key in Settings.');

  await card('kimi').locator('input').fill('sk-or-test');
  await card('kimi').locator('button', { hasText: 'Add' }).click();
  await card('kimi').locator('.svc-state').waitFor();
  assert.deepEqual(await S(() => window.__sl.S.models.openrouter), [{ id: 'moonshotai/kimi-k3.1-pro', name: 'Kimi K3.1 Pro', price: [0.253, 8.8] }]);
  assert.deepEqual(await card('kimi').locator('.svc-chip').allTextContents(), ['Kimi K3.1 Pro']);

  // Another model of OpenRouter, from its list; an id it does not have is refused.
  const field = card('kimi').locator('.svc-more input');
  await field.fill('nobody/nothing-1'); await card('kimi').locator('button', { hasText: 'Add model' }).click();
  await page.waitForFunction(() => /no model with that id/.test(document.querySelector('[data-card="kimi"] .svc-more .key-status').textContent));
  await card('kimi').locator('.svc-more input').fill('deepseek/deepseek-v4-pro'); await card('kimi').locator('button', { hasText: 'Add model' }).click();
  await page.waitForFunction(() => document.querySelectorAll('[data-card="kimi"] .svc-chip').length === 2);
  assert.deepEqual(await card('kimi').locator('.svc-chip').allTextContents(), ['Kimi K3.1 Pro', 'DeepSeek V4 Pro']);
  await closeSettings();

  await ui.use('openrouter', 'moonshotai/kimi-k3.1-pro');
  await page.click('#newChat');
  app.model.script(q => q.said === 'say: Hello from Kimi.' ? { text: 'Hello from Kimi.', usage: { in: 1e6, out: 1e6 } } : undefined);      // a million tokens each way, to see the price
  await ui.say('say: Hello from Kimi.');
  try { assert.match(await ui.reply(/Hello from Kimi/), /Hello from Kimi\./); } finally { app.model.script(null); }
  const r = sent();
  assert.equal(r.provider, 'openrouter'); assert.equal(r.body.model, 'moonshotai/kimi-k3.1-pro');
  assert.equal(r.path, '/openrouter/api/v1/chat/completions'); assert.equal(r.headers.authorization, 'Bearer sk-or-test');

  // A model taken out leaves the menu; the last one cannot be taken out, only OpenRouter as a whole.
  await openModels();
  await card('kimi').locator('.svc-chip', { hasText: 'DeepSeek V4 Pro' }).locator('button').click();
  await page.waitForFunction(() => document.querySelectorAll('[data-card="kimi"] .svc-chip').length === 1);
  assert.equal(await card('kimi').locator('.svc-chip button').count(), 0);
  assert.deepEqual(await S(() => window.__sl.S.models.openrouter.map(m => m.id)), ['moonshotai/kimi-k3.1-pro']);
});

test('what a reply of OpenRouter costs is counted with the price its list gives: 0.253 + 8.8 dollars for a million tokens each way', async () => {
  await openModels(); await page.click('#tab-usage');
  await page.waitForSelector('#setUsage .pn-table');
  const row = await page.$$eval('#setUsage .pn-table tr', rows => rows.map(r => [...r.children].map(c => c.textContent)).find(c => c[0] === 'Kimi K3.1 Pro'));
  assert.deepEqual(row, ['Kimi K3.1 Pro', '1', (1e6).toLocaleString(), (1e6).toLocaleString(), '$9.05']);
  await closeSettings();
});

test('Add an AI by its address: what it lists is offered, its key goes only with its requests, and it can be removed', async () => {
  // The added AI is at an address of the internet; here it is the pretend local model server, reached through page.route.
  const seen = [];
  await page.route('https://ai.example.test/**', async route => {
    const req = route.request(), u = new URL(req.url()); seen.push({ path: u.pathname, auth: req.headers().authorization || '' });
    const res = await page.context().request.fetch(app.url + 'local' + u.pathname, { method: req.method(), headers: req.headers(), data: req.postDataBuffer() || undefined });
    await route.fulfill({ response: res, headers: { ...res.headers(), 'access-control-allow-origin': '*' } });
  });
  await openModels();
  const own = page.locator('#setServices .svc-form');
  await own.locator('input[type=url]').fill('http://x.test/?key=1'); await page.click('#svcOwnAdd');
  await page.waitForFunction(() => /Write the address/.test(document.querySelector('#svcOwnStatus').textContent));
  await own.locator('input[type=url]').fill('ai.example.test');
  await own.locator('input[type=text]').fill('Example AI');
  await own.locator('input[type=password]').fill('sk-own-test');
  await page.click('#svcOwnAdd');
  await page.locator('#setServices [data-own]').waitFor();
  assert.match(await page.locator('#setServices [data-own]').textContent(), /Example AI\s*https:\/\/ai\.example\.test\/v1 · 1 model · with a key/);
  assert.deepEqual(seen.pop(), { path: '/v1/models', auth: 'Bearer sk-own-test' });
  const id = await S(() => window.__sl.S.services[0].id);
  assert.match(id, /^own-[a-z0-9]{6}$/);
  assert.equal(await S(i => window.__sl.S.keys[i], id), 'sk-own-test');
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
    assert.match(await modelMenu(other.page), /Example AI\s+local-test-model/);
  } finally { await other.close(); }

  await openModels();
  await page.locator('#setServices [data-own] button', { hasText: 'Remove' }).click();
  await page.click('#cfYes');
  await page.waitForFunction(() => !document.querySelector('#setServices [data-own]'));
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
    assert.deepEqual(await tabs(), ['Providers (4)', 'Harnesses (0)']);
    const ollama = page.locator('#setServices [data-server="11434"]'), lms = page.locator('#setServices [data-server="1234"]');
    assert.match(await ollama.textContent(), /Ollama on this computer.*http:\/\/localhost:11434\/v1 · 2 models: llama3\.3, qwen3/);
    assert.match(await lms.textContent(), /LM Studio on this computer.*does not let this page connect.*Enable CORS/);
    await ollama.locator('button', { hasText: 'Use' }).click();
    await ollama.locator('.svc-state').waitFor();
    assert.match(await ollama.locator('.svc-state').textContent(), /In use/);
    assert.deepEqual(await S(() => [window.__sl.S.localUrl, window.__sl.S.models.local.map(m => m.id)]), ['http://localhost:11434/v1', ['llama3.3', 'qwen3']]);
    assert.equal(await page.inputValue('#fLocal'), 'http://localhost:11434/v1');
  } finally {
    await S(() => { window.__sl.S.localUrl = ''; delete window.__sl.S.models.local; window.__sl.saveSettings(); });
    await closeSettings();
  }
});

test('Harnesses: what an environment brings and what Detect finds on the sandbox computer, each with a terminal', async () => {
  await S(() => { const s = window.__sl.S.sandbox; s.on = true; s.envs = [...(s.envs || []), { id: 'agents', name: 'Agents', image: 'base', npm: ['@anthropic-ai/claude-code@2'] }]; window.__sl.saveSettings(); });
  // The sandbox computer is played here: it answers the look for agent programs with one.
  await page.route('**/api/sandbox/run', route => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ stdout: 'codex /usr/local/bin/codex\n', stderr: '', exit: 0 }) }));
  try {
    await openModels();
    assert.equal((await tabs())[1], 'Harnesses (1)');           // (the model servers the last Detect found stay until the next one)
    await page.click('#setServices .seg-btn[data-tab="harnesses"]');
    assert.match(await page.locator('#setServices [data-harness="claude"]').textContent(), /Claude Code.*on the sandbox computer, environment “Agents”/);
    await page.click('#svcDetect');
    await page.waitForFunction(() => /^Found/.test(document.querySelector('#svcFound').textContent));
    assert.match(await page.locator('#svcFound').textContent(), /and 2 agent programs on the sandbox computer/);
    assert.deepEqual(await page.$$eval('#setServices [data-harness]', c => c.map(x => x.dataset.harness)), ['codex', 'claude']);
    assert.match(await page.locator('#setServices [data-harness="codex"]').textContent(), /\/usr\/local\/bin\/codex, on the sandbox computer, environment “Default”\. Try codex exec "Say hello"/);
    await page.locator('#setServices [data-harness="codex"] button', { hasText: 'Open terminal' }).click();
    await page.waitForSelector('#panel[open]');
    assert.match(await page.locator('#panel').textContent(), /Terminal · Default/);
    await page.evaluate(() => document.querySelector('#panel').close());
  } finally {
    await page.unroute('**/api/sandbox/run');
    await S(() => { const s = window.__sl.S.sandbox; s.on = false; s.envs = s.envs.filter(e => e.id !== 'agents'); window.__sl.saveSettings(); });
    await page.click('#setServices .seg-btn[data-tab="providers"]').catch(() => {});
    await closeSettings();
  }
});

test('removing Gemini takes its key and models away, and the menu no longer names it', async () => {
  await openModels();
  await card('gemini').locator('button', { hasText: 'Remove' }).click();
  await page.click('#cfYes');
  await card('gemini').locator('input').waitFor();
  assert.deepEqual(await S(() => [window.__sl.S.keys.gemini, window.__sl.S.models.gemini]), [undefined, undefined]);
  await closeSettings();
  assert.doesNotMatch(await modelMenu(), /Gemini/);
});

// The browser itself logs every request that fails: the keys refused on purpose here, and each port of LOCAL_SERVERS
// that Detect asks where nothing listens. Nothing else may be logged.
test('the page logged no errors', () => { assert.deepEqual(ui.errors.filter(e => !/^Failed to load resource: (net::ERR_CONNECTION_REFUSED|net::ERR_FAILED|the server responded with a status of 40[01] )/.test(e)), []); });
