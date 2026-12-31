'use strict';
// How the page reaches Claude, on each kind of site (web/app/core/claude-route.js and api/lib/claude-route.js):
//   - a server with the hand-made nginx block for /anthropic/: Claude is included through that block, as before;
//   - a server set up by install.sh alone, with SITE_ANTHROPIC_KEY: Claude is included through the API's own road;
//   - a server with neither: Claude needs a key like every other service, and nothing on the page says it is included;
//   - a person with a key of their own: their calls go to api.anthropic.com itself, never through the site.
// No test reaches the real Anthropic: its address is caught in the browser and answered by the pretend models.
const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const { stack, open, done } = require('./lib');
const mock = require('../mock/server');
const OWN_KEY = ['sk', 'ant', 'own-key-for-tests'].join('-');          // made up, and put together here: no file holds a key-shaped literal

const opened = [];
after(async () => { for (const x of opened.reverse()) await x.close().catch(() => {}); await done(); });
// A site and a tab on it. site: { env } for the API, handMade: whether the hand-made block is there (default yes).
async function visit({ env = {}, handMade = true } = {}) {
  const app = await stack({ env }); opened.push({ close: () => app.stop() });
  app.model.handMade(handMade);
  const ui = await open(app); opened.push(ui);
  return { app, ui };
}
// Every request of the tab to Claude from now on: "METHOD path" on the site, "METHOD https://host/path" elsewhere.
function watch(ui) {
  const seen = [], site = new URL(ui.page.url()).origin;
  ui.page.on('request', r => { const u = new URL(r.url()); if ((u.host === 'api.anthropic.com' || /^\/(api\/)?anthropic\//.test(u.pathname)) && r.method() !== 'OPTIONS') seen.push(`${r.method()} ${u.origin === site ? '' : u.origin}${u.pathname}`); });
  return seen;
}
// The tab loads again, and waits until it knows how it reaches Claude.
async function reload(ui) {
  await ui.reload();
  await ui.page.waitForFunction(() => !window.__sl.claude || window.__sl.claude.state !== 'asking', null, { timeout: 20000 });
}
const footer = ui => ui.page.locator('#userState').innerText();
// All a person can read on the page: its text, and the hints in its fields and buttons.
const readable = ui => ui.page.evaluate(() => [document.body.innerText, ...[...document.querySelectorAll('[placeholder],[title],[aria-label]')]
  .map(e => [e.getAttribute('placeholder'), e.getAttribute('title'), e.getAttribute('aria-label')].filter(Boolean).join(' '))].join('\n'));
const settings = ui => ui.sl(() => window.__sl.openSettingsTab('models'));
const closeSettings = ui => ui.sl(() => document.getElementById('settings').close());
const check = async (ui, p) => { await ui.page.click('#check-' + p); await ui.page.waitForFunction(id => !/^Checking/.test(document.getElementById(id).textContent) && document.getElementById(id).textContent, 'status-' + p, { timeout: 20000 }); return ui.page.locator('#status-' + p).innerText(); };
const answer = async ui => ui.reply(null, 30000);
// A key field of Models & keys, by the label it shows.
const keyField = (ui, name) => ui.page.getByLabel(`${name} API key`, { exact: true });
const lastSent = app => app.model.requests.filter(r => r.stream).pop();

test('a server with the hand-made /anthropic/ block: Claude is included through that block, as before', async () => {
  const { app, ui } = await visit();
  const seen = watch(ui);
  await reload(ui);
  assert.equal(await footer(ui), 'Anthropic included');
  assert.deepEqual([...new Set(seen)], ['GET /anthropic/v1/models'], 'the block is asked first; the API\'s road is then not asked');
  await ui.say('say: Hello through the block.');
  assert.match(await answer(ui), /Hello through the block\./);
  const r = lastSent(app);
  assert.equal(r.path, '/anthropic/v1/messages'); assert.equal(r.headers['x-api-key'], 'included');
  assert.ok(seen.includes('POST /anthropic/v1/messages'));
  await settings(ui);
  assert.equal(await keyField(ui, 'Anthropic').getAttribute('placeholder'), 'optional — a key is already included');
  assert.match(await ui.page.locator('#keyBlocks').innerText(), /Included for everyone on this site\. Leave this empty unless you want your own key\./);
  assert.equal(await check(ui, 'anthropic'), 'Included key works.');
  await closeSettings(ui);
  assert.deepEqual(ui.errors, []);
});

test('a person with a key of their own: Claude is called at api.anthropic.com itself, never through the site', async () => {
  const { app, ui } = await visit();
  const caught = [];
  await ui.page.route('https://api.anthropic.com/**', async route => {
    const req = route.request(), u = new URL(req.url());
    if (req.method() !== 'OPTIONS') caught.push(`${req.method()} ${u.origin}${u.pathname}${u.search} ${req.headers()['x-api-key'] || ''}`);
    const res = await ui.ctx.request.fetch(app.url + 'api.anthropic.com' + u.pathname + u.search, { method: req.method(), headers: req.headers(), data: req.postDataBuffer() || undefined });
    await route.fulfill({ response: res, headers: { ...res.headers(), 'access-control-allow-origin': '*' } });
  });
  const seen = watch(ui);
  // The key is typed into Settings and checked there, which saves it; Done closes Settings.
  await settings(ui);
  await keyField(ui, 'Anthropic').fill(OWN_KEY);
  assert.equal(await check(ui, 'anthropic'), 'Key works and is saved. 2 models available.');
  await ui.page.waitForFunction(k => window.__sl.S.keys.anthropic === k, OWN_KEY);
  await ui.page.click('#setSave');
  assert.equal(await footer(ui), 'Anthropic key saved');
  await ui.say('say: Hello with my own key.');
  assert.match(await answer(ui), /Hello with my own key\./);
  const r = lastSent(app);
  assert.equal(r.path, '/api.anthropic.com/v1/messages'); assert.equal(r.headers['x-api-key'], OWN_KEY);
  assert.ok(caught.includes('GET https://api.anthropic.com/v1/models?limit=100 ' + OWN_KEY), 'the check of the key: ' + caught.join(', '));
  assert.ok(caught.includes('POST https://api.anthropic.com/v1/messages ' + OWN_KEY), 'the message: ' + caught.join(', '));
  assert.deepEqual(seen.filter(s => !s.startsWith('GET ') && !s.startsWith('POST https://api.anthropic.com/')), [], 'nothing of it went through the site');
  assert.deepEqual(app.model.requests.filter(x => x.path === '/anthropic/v1/messages'), [], 'the site\'s road got no message');
  assert.deepEqual(ui.errors, []);
});

test('a server set up by install.sh alone, with SITE_ANTHROPIC_KEY: Claude is included through the API\'s own road', async () => {
  const anthropic = await mock.start({ apiPort: 9 });           // Anthropic itself, as the API reaches it
  opened.push({ close: () => anthropic.close() });
  const { app, ui } = await visit({ env: { BASE_ANTHROPIC: anthropic.url + 'api.anthropic.com/v1' }, handMade: false });
  const seen = watch(ui);
  await reload(ui);
  assert.equal(await footer(ui), 'Anthropic included');
  assert.deepEqual([...new Set(seen)], ['GET /anthropic/v1/models', 'GET /api/anthropic/v1/models'], 'first the hand-made road (the page answers: none there), then the API\'s');
  await ui.say('say: Hello through the API.');
  assert.match(await answer(ui), /Hello through the API\./);
  assert.ok(seen.includes('POST /api/anthropic/v1/messages'));
  assert.ok(!seen.includes('POST /anthropic/v1/messages'), 'nothing is sent to a road that is not there');
  // What reached Anthropic: the key of the site, and none of what the browser sends to the site.
  const r = anthropic.requests.filter(x => x.stream).pop();
  assert.equal(r.path, '/api.anthropic.com/v1/messages'); assert.equal(r.said, 'say: Hello through the API.');
  assert.equal(r.headers['x-api-key'], 'site-key-for-tests');
  for (const h of ['cookie', 'x-sleutel', 'cf-access-jwt-assertion', 'anthropic-dangerous-direct-browser-access']) assert.equal(r.headers[h], undefined, h);
  assert.deepEqual(app.model.requests, [], 'the site itself played no model');
  // The name of the chat is a call of its own, by the same road.
  await ui.page.waitForFunction(() => [...document.querySelectorAll('#chatList .chat-item')].some(c => /Test chat/.test(c.innerText)), null, { timeout: 15000 });
  await settings(ui);
  assert.equal(await check(ui, 'anthropic'), 'Included key works.');
  await closeSettings(ui);
  assert.deepEqual(ui.errors, []);
});

test('the limit of SITE_ANTHROPIC_PER_MINUTE counts messages: the lists of models the page asks for when it loads do not use it up', async () => {
  const anthropic = await mock.start({ apiPort: 9 });
  opened.push({ close: () => anthropic.close() });
  const { ui } = await visit({ env: { BASE_ANTHROPIC: anthropic.url + 'api.anthropic.com/v1', SITE_ANTHROPIC_PER_MINUTE: '1' }, handMade: false });
  await ui.reload();      // with the first visit and its sign-in, the third load in this minute: each one asks the API's road for the list of models
  await ui.say('say: The one message of this minute.');
  assert.match(await answer(ui), /^The one message of this minute\.$/m);
  assert.equal(await footer(ui), 'Anthropic included');
  await ui.say('say: One more.');
  // Since SEND a 429 is waited out as its retry-after asks (60 s here, which the page still waits for) and the step says
  // so, naming the site's limit (not a busy Anthropic, which was never asked); the site's limit holds all the same: Stop
  // ends the wait, and the second message never reached Anthropic.
  await ui.page.waitForFunction(() => /This site lets only so many messages to Claude through in a minute\. Waiting 60 s, attempt 2 of 4/.test(document.getElementById('thread').innerText), null, { timeout: 15000 });
  await ui.page.click('#send');
  await ui.reply(/You stopped this reply\./, 5000);
  assert.deepEqual(anthropic.requests.filter(x => x.stream).map(x => x.said), ['say: The one message of this minute.'], 'the second message did not reach Anthropic');
  assert.deepEqual(ui.errors.filter(e => !/status of 429/.test(e)), []);
});

test('a server with neither road: Claude needs a key like every other service, and nothing says it is included', async () => {
  const { app, ui } = await visit({ env: { SITE_ANTHROPIC_KEY: '' }, handMade: false });
  const seen = watch(ui);
  await reload(ui);
  assert.equal(await footer(ui), 'Add API key');
  assert.ok(await ui.page.locator('#keyHint').evaluate(e => e.classList.contains('is-on')), 'the hint to add a key is shown');
  assert.doesNotMatch(await readable(ui), /included/i);
  await settings(ui);
  assert.doesNotMatch(await readable(ui), /included/i);
  // Your AI services has nothing yet: it says so, and Choose a model in its head is not there until it has.
  const choose = ui.page.locator('section:has(> #setMine) > .set-section-head').getByRole('button', { name: 'Choose a model', exact: true });
  assert.equal(await ui.page.locator('#setMine').innerText(), 'No AI service yet. Add one below; Gemini has a free key.');
  assert.equal(await choose.count(), 0);
  assert.equal(await keyField(ui, 'Anthropic').getAttribute('placeholder'), 'sk-ant-…');
  assert.equal(await ui.page.locator('#check-anthropic').innerText(), 'Check key');
  assert.equal(await check(ui, 'anthropic'), 'Paste a key first.');
  await closeSettings(ui);
  // A message opens Settings instead of going anywhere.
  await ui.say('say: Hello?');
  await ui.page.waitForFunction(() => document.getElementById('settings').open);
  await closeSettings(ui);
  assert.deepEqual(seen.filter(s => !s.startsWith('GET ')), [], 'no message went to a road that is not there');
  assert.deepEqual(app.model.requests, []);
  // With a key of another service, that service is chosen, not Claude. The model menu lists its models by name, and
  // offers an Anthropic key in its group 'Add a service' at the end.
  await settings(ui);
  await keyField(ui, 'OpenAI').fill('sk-test-openai');
  await keyField(ui, 'OpenAI').press('Enter');                      // Enter checks the key, then saves it
  await ui.page.waitForFunction(() => window.__sl.S.provider === 'openai', null, { timeout: 15000 });
  await choose.waitFor();
  await ui.page.click('#setSave');
  assert.equal(await footer(ui), 'OpenAI key saved');
  await ui.page.click('#modelBtn');
  const menu = await ui.page.evaluate(() => document.querySelector('.menu').innerText);
  assert.match(menu, /\nOpenAI\ngpt-6-sol\ngpt-6-luna\nAdd a service\nAdd an Anthropic key\nAdd a DeepSeek key\nMore AI services…\n/);
  assert.doesNotMatch(menu, /\nAnthropic\n/, 'no heading for a service that cannot answer');
  await ui.page.keyboard.press('Escape');
  await reload(ui);
  assert.equal(await ui.sl(() => window.__sl.S.provider), 'openai', 'and it stays chosen when the page loads again');
  // Without its last service, Your AI services is empty again, and Choose a model goes with it.
  await settings(ui);
  await choose.waitFor();
  await ui.page.getByRole('button', { name: 'Options for OpenAI', exact: true }).click();
  await ui.page.getByRole('menuitem', { name: 'Remove', exact: true }).click();
  await ui.page.waitForSelector('#confirm[open]'); await ui.page.click('#cfYes');
  await ui.page.waitForFunction(() => /^No AI service yet/.test(document.getElementById('setMine').innerText));
  assert.equal(await choose.count(), 0);
  await closeSettings(ui);
  // The API's road answers 404 ("not included"): the browser notes that failed request, and nothing else went wrong.
  assert.deepEqual(ui.errors.filter(e => !/status of 404/.test(e)), []);
});
