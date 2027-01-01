'use strict';
// How the page reaches Claude, on each kind of site (web/app/core/claude-route.js and api/lib/claude-route.js):
//   - a server with the hand-made nginx block for /anthropic/: Claude is included through that block, as before;
//   - a server set up by install.sh alone, with SITE_ANTHROPIC_KEY: Claude is included through the API's own road;
//   - a server with neither: Claude needs a key like every other service, and nothing on the page says it is included;
//   - a person with a key of their own: their calls go to api.anthropic.com itself, never through the site.
// No test reaches the real Anthropic: its address is caught in the browser and answered by the pretend models.
const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const { stack, open, done, sleep } = require('./lib');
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

// A sign-in to this site that ran out while someone uses Claude through the site (IMPROVE2 errors-1): the API's own 401
// (api/lib/app.js, no error type in its body) and the sign-in page of Cloudflare Access (a redirect to another site) say
// that the person is signed out, with Reload, after one request: it is neither a busy service nor a connection that
// dropped. A refusal of Anthropic keeps its words: of the site's key on the site's road, of a key of one's own at
// Anthropic itself.
const SIGNED_OUT = 'You are signed out of this site. Reload the page to sign in again, then choose Retry.';
test('a sign-in to this site that ran out says so with Reload, after one request; Anthropic\'s refusals of a key keep their words', async () => {
  const { app, ui } = await visit();
  await reload(ui);
  const MESSAGES = '**/anthropic/v1/messages';
  let asked = 0;
  const counted = answer => route => { const b = route.request().postDataJSON() || {}; if (b.stream) asked++; return route.fulfill(answer); };
  // The note under the last reply, its buttons, and what a screen reader hears of the button.
  const note = () => ui.page.evaluate(() => {
    const m = [...document.querySelectorAll('.msg-assistant')].pop(), box = m && m.querySelector('.msg-error-box, .msg-error');
    const b = box && box.querySelector('button');
    return { text: (m.querySelector('.msg-error') || {}).textContent || '', all: m.innerText, buttons: [...m.querySelectorAll('.msg-error-box button')].map(x => x.textContent),
      popup: b ? b.getAttribute('aria-haspopup') : null, id: b ? b.id : null };
  });
  try {
    // The API's own 401.
    await ui.page.route(MESSAGES, counted({ status: 401, contentType: 'application/json', body: JSON.stringify({ error: 'Not signed in through Cloudflare Access', detail: 'no header' }) }));
    await ui.say('say: Are you there?');
    await ui.reply(null, 30000);
    let n = await note();
    assert.deepEqual([n.text, n.buttons, n.popup, n.id], [SIGNED_OUT, ['Reload'], null, ''], 'the API\'s 401');
    assert.doesNotMatch(n.all, /Check the key/);
    assert.equal(asked, 1, 'one request, not asked again');
    await ui.page.unroute(MESSAGES);
    // The sign-in page of Cloudflare Access: a redirect to another site, which the page does not follow.
    asked = 0;
    await ui.page.route(MESSAGES, counted({ status: 302, headers: { location: 'http://localhost:9/cdn-cgi/access/login' }, body: '' }));
    await ui.say('say: And now?');
    await ui.reply(null, 30000);
    n = await note();
    assert.deepEqual([n.text, n.buttons, n.popup, n.id], [SIGNED_OUT, ['Reload'], null, ''], 'a redirect to the sign-in page');
    assert.doesNotMatch(n.all, /The connection dropped|trying again/);
    assert.equal(asked, 1, 'one request, not asked again');
    // Under the earlier reply the note leaves Retry out.
    assert.equal(await ui.page.evaluate(() => [...document.querySelectorAll('.msg-assistant')].slice(-2)[0].querySelector('.msg-error').textContent),
      'You are signed out of this site. Reload the page to sign in again.');
    await ui.page.unroute(MESSAGES);
    // Reload loads the page again with this chat open (?chat=, ui/install.js), its replies, its Retry and what was typed
    // in its box kept, as on any reload; the address is clean again once the chat is open.
    const id = await ui.sl(() => window.__sl.current().id);
    await ui.page.fill('#input', 'A draft before the reload');
    await sleep(400);
    await Promise.all([ui.page.waitForEvent('load'), ui.page.locator('.msg-assistant').last().getByRole('button', { name: 'Reload', exact: true }).click()]);
    await ui.ready();
    assert.equal(await ui.sl(i => (window.__sl.app.chats.find(c => c.id === i).messages.at(-1) || {}).error, id), SIGNED_OUT);
    await ui.page.waitForFunction(i => window.__sl.current() && window.__sl.current().id === i, id, { timeout: 15000 });
    assert.equal(await ui.page.evaluate(() => location.search), '');
    assert.equal(await ui.page.inputValue('#input'), 'A draft before the reload');
    assert.deepEqual((await note()).buttons, ['Reload']);
    await ui.page.fill('#input', '');
    // Anthropic refuses the key of the site: its words, as before.
    await ui.sl(() => window.__sl.newChat());
    app.model.script(r => r.stream ? { error: { status: 401, type: 'authentication_error', message: 'invalid x-api-key' } } : null);
    await ui.say('say: Hello?');
    await ui.reply(null, 30000);
    n = await note();
    assert.deepEqual([n.text, n.buttons], ['Anthropic refused the Claude key of this site. Tell whoever runs this site, or add an Anthropic key of your own in Settings to go on now.', ['Add your own key']]);
    // A key of one's own, refused at Anthropic itself.
    await ui.sl(k => { window.__sl.S.keys.anthropic = k; window.__sl.saveSettings(); }, OWN_KEY);
    await ui.say('say: Hello again?');
    await ui.reply(null, 30000);
    n = await note();
    assert.deepEqual([n.text, n.buttons], ['The Anthropic key was rejected. Check the key in Settings.', ['Check the key']]);
  } finally {
    app.model.script(null);
    await ui.sl(() => { delete window.__sl.S.keys.anthropic; window.__sl.saveSettings(); });
  }
  assert.deepEqual(ui.errors.filter(e => !/status of 401|Failed to load resource/.test(e)), []);
});

// A private chat is kept nowhere: it ends when the page loads again (features/private.js). Signed out of this site in a
// private chat, the note says how to go on without losing it (sign in from another tab, then Retry), and Reload asks
// first, as a dialog: Cancel keeps the chat and gives the focus back to Reload (review of IMPROVE2 part 3).
const PRIVATE_SIGNED_OUT = 'You are signed out of this site. Open this site in another tab to sign in again, then choose Retry. Reloading this page ends this private chat.';
test('signed out of this site in a private chat: the note says how to keep it, and Reload asks first', async () => {
  const { ui } = await visit();
  await reload(ui);
  const MESSAGES = '**/anthropic/v1/messages';
  await ui.page.route(MESSAGES, route => route.fulfill({ status: 401, contentType: 'application/json', body: JSON.stringify({ error: 'Not signed in through Cloudflare Access', detail: 'no header' }) }));
  await ui.page.click('#newChat'); await ui.page.click('#privBtn');
  await ui.say('say: A private question.');
  await ui.reply(null, 30000);
  const id = await ui.sl(() => window.__sl.current().id);
  assert.equal(await ui.sl(() => !!window.__sl.current().private), true);
  const last = ui.page.locator('.msg-assistant').last(), reloadBtn = last.getByRole('button', { name: 'Reload', exact: true });
  assert.equal(await last.locator('.msg-error').innerText(), PRIVATE_SIGNED_OUT);
  // What is kept of the reply stays as explain() wrote it; only the note reads it for a private chat.
  assert.equal(await ui.sl(() => window.__sl.current().messages.at(-1).error), SIGNED_OUT);
  assert.equal(await reloadBtn.getAttribute('aria-haspopup'), 'dialog');
  // Reload asks; Cancel keeps the chat and puts the focus back on Reload.
  await reloadBtn.click();
  await ui.page.waitForSelector('#confirm[open]');
  assert.deepEqual(await ui.page.evaluate(() => [document.getElementById('cfTitle').textContent, document.getElementById('cfText').textContent, document.getElementById('cfYes').textContent]),
    ['Reload the page?', 'This private chat is kept nowhere: it ends when the page loads again. To go on with it, open this site in another tab to sign in again, then choose Retry here.', 'Reload']);
  await ui.page.click('#cfNo');
  await ui.page.waitForFunction(() => !document.getElementById('confirm').open);
  assert.equal(await ui.sl(() => window.__sl.current() && window.__sl.current().id), id, 'the private chat is still open');
  assert.equal(await ui.page.evaluate(() => document.activeElement && document.activeElement.textContent), 'Reload');
  // Reload once more, and yes: the page loads again, and the private chat is gone with it.
  await reloadBtn.click();
  await ui.page.waitForSelector('#confirm[open]');
  await Promise.all([ui.page.waitForEvent('load'), ui.page.click('#cfYes')]);
  await ui.ready();
  assert.equal(await ui.sl(i => window.__sl.app.chats.some(c => c.id === i), id), false);
  assert.equal(await ui.page.evaluate(() => location.search), '');
  await ui.page.unroute(MESSAGES);
  assert.deepEqual(ui.errors.filter(e => !/status of 401|Failed to load resource/.test(e)), []);
});

// A compared answer has no Reload of its own, and a plain reload would end a private chat: its card says to sign in from
// another tab, as the canvas does (chat/api.js signedOutWhy; the agents of + › Multi-agent say the same). Merge of
// IMPROVE2 part 3, the recheck's nit.
test('signed out of this site in a private chat: a compared answer says to sign in from another tab, not to reload', async () => {
  const { ui } = await visit();
  await reload(ui);
  const MESSAGES = '**/anthropic/v1/messages';
  await ui.page.route(MESSAGES, route => route.fulfill({ status: 401, contentType: 'application/json', body: JSON.stringify({ error: 'Not signed in through Cloudflare Access', detail: 'no header' }) }));
  try {
    // The other model is one that is not the chat model (features/compare.js usable).
    await ui.sl(() => { const sl = window.__sl, other = ['claude-haiku-5-5', 'claude-sonnet-5-6'].find(m => m !== sl.S.model); sl.S.compare = { on: true, models: ['anthropic::' + other] }; sl.saveSettings(); sl.renderModes(); });
    await ui.page.click('#newChat'); await ui.page.click('#privBtn');
    await ui.say('say: A private question to compare.');
    await ui.reply(null, 30000);
    assert.equal(await ui.sl(() => !!window.__sl.current().private), true);
    const card = ui.page.locator('.cmp-card .cmp-body.is-err');
    await card.waitFor({ timeout: 30000 });
    assert.equal(await card.innerText(), 'You are signed out of this site. Open this site in another tab to sign in again.');
    assert.equal(await ui.page.locator('.cmp-card button').count(), 0);
    // The reply's own note keeps its private words, with Reload that asks first.
    assert.equal(await ui.page.locator('.msg-assistant').last().locator('.msg-error').innerText(), PRIVATE_SIGNED_OUT);
  } finally {
    await ui.page.unroute(MESSAGES);
    await ui.sl(() => { const sl = window.__sl; sl.S.compare = { on: false, models: [] }; sl.saveSettings(); sl.renderModes(); });
  }
  assert.deepEqual(ui.errors.filter(e => !/status of 401|Failed to load resource/.test(e)), []);
});
