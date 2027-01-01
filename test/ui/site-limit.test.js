'use strict';
// The monthly limit of the site's key per person (SITE_ANTHROPIC_LIMIT, api/lib/ledger.js), as the page shows it: a
// message over the limit gets the server's sentence once, in plain words, with a button for a key of one's own, and is
// not asked again; under the limit the reply comes as always. The site is one set up by install.sh alone (no hand-made
// /anthropic/ block), so the page reaches Claude through the API's own road; Anthropic is a pretend one.
const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs'), os = require('os'), path = require('path');
const { stack, open, done } = require('./lib');
const mock = require('../mock/server');

const opened = [];
after(async () => { for (const x of opened.reverse()) await x.close().catch(() => {}); await done(); });
// A site whose API reaches a pretend Anthropic of its own, with this limit, and a tab on it. env: more of the API's.
async function visit(limit, env = {}) {
  const anthropic = await mock.start({ apiPort: 9 });
  opened.push({ close: () => anthropic.close() });
  const app = await stack({ env: { SITE_ANTHROPIC_LIMIT: limit, BASE_ANTHROPIC: anthropic.url + 'api.anthropic.com/v1', ...env } }); opened.push({ close: () => app.stop() });
  app.model.handMade(false);
  const ui = await open(app); opened.push(ui);
  await ui.reload();
  await ui.page.waitForFunction(() => !window.__sl.claude || window.__sl.claude.state !== 'asking', null, { timeout: 20000 });
  return { app, ui, anthropic };
}
// The streamed messages the tab sent to the site's road (a reply; the name of a chat is not streamed).
function streamed(ui) {
  const seen = [];
  ui.page.on('request', r => { if (r.method() === 'POST' && new URL(r.url()).pathname === '/api/anthropic/v1/messages' && /"stream":true/.test(r.postData() || '')) seen.push(r.url()); });
  return seen;
}
const messagesAt = anthropic => anthropic.requests.filter(x => /\/v1\/messages$/.test(x.path));

test('a message over the monthly limit says so in plain words, once, and offers to add a key of one\'s own', async () => {
  const { ui, app, anthropic } = await visit('0');
  const seen = streamed(ui);
  await ui.say('say: Hello over the limit.');
  await ui.reply();
  // The 1st of the next month, in UTC, as the server says it.
  const now = new Date(), first = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1));
  const month = first.toLocaleString('en-GB', { month: 'long', timeZone: 'UTC' });
  const box = ui.page.locator('.msg-assistant').last().locator('.msg-error-box');
  assert.equal(await box.locator('.msg-error').innerText(),
    `You reached this month's spending limit for Claude on this site: $0.00 of $0.00. It starts again at 00:00 UTC on 1 ${month}. To go on before then, add an Anthropic API key of your own in Settings.`);
  assert.equal(await ui.page.locator('#thread .msg-error').count(), 1, 'said once');
  assert.deepEqual(await box.getByRole('button').allInnerTexts(), ['Add your own key']);
  assert.equal(seen.length, 1, 'not asked again: ' + seen.length);
  assert.deepEqual(messagesAt(anthropic), [], 'no message reached Anthropic');
  assert.deepEqual(app.model.requests.filter(x => /messages/.test(x.path)), [], 'nor the site itself');
  // The button opens Models & keys at the field of the Anthropic key.
  await box.getByRole('button', { name: 'Add your own key' }).click();
  await ui.page.waitForFunction(() => document.getElementById('settings').open && document.activeElement && document.activeElement.id === 'key-anthropic', null, { timeout: 15000 });
  assert.equal(await ui.sl(() => { const on = document.querySelector('#setTabs .set-tab.is-on'); return on && on.id.replace(/^tab-/, ''); }), 'models');
  await ui.sl(() => document.getElementById('setClose').click());
  await ui.page.waitForFunction(() => !document.getElementById('settings').open);
  assert.deepEqual(ui.errors.filter(e => !/status of 429/.test(e)), []);
});

test('under the limit the reply comes as always', async () => {
  const { ui, anthropic } = await visit('20');
  await ui.say('say: Hello under the limit.');
  assert.match(await ui.reply(/Hello under the limit\./), /Hello under the limit\./);
  assert.equal(messagesAt(anthropic).filter(x => x.stream).length, 1);
  assert.equal(await ui.page.locator('#thread .msg-error').count(), 0);
  assert.deepEqual(ui.errors, []);
});

// A file of limits that is set and that the server could not read since it started gives everyone the limit 0 (lib/ledger.js
// createLimits). The page then says what the server says: it could not read the limits just now. That is an error note
// with Retry under the reply, not the note of a month's limit reached with a button for a key of one's own; and once the
// file can be read, Retry brings the reply.
test('while the server cannot read its file of limits, the reply says so with Retry, not the limit note, and Retry goes once it can', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sleutel-limits-')), file = path.join(dir, 'limits');
  opened.push({ close: async () => fs.rmSync(dir, { recursive: true, force: true }) });
  fs.mkdirSync(file);                   // a folder where the file should be: the server sees it and cannot read it (EISDIR)
  const { ui, anthropic } = await visit('20', { SITE_ANTHROPIC_LIMITS_FILE: file });
  // The server asks for another try in 30 seconds (retry-after), which the page waits for three times before the note
  // stands, as for any busy service (chat/stream.js busyWait). Here the note stands at once.
  await ui.sl(() => { window.__sl.PATIENCE.busy = []; });
  const seen = streamed(ui);
  await ui.say('say: Hello while the limits are unread.');
  await ui.reply();
  const last = () => ui.page.locator('.msg-assistant').last();
  assert.equal(await last().locator('.msg-error').innerText(), 'The server could not read the spending limits of Claude on this site just now. Try again in a moment.');
  assert.equal(await last().locator('.msg-error-box').count(), 0, 'no button next to the note');
  assert.equal(await last().getByRole('button', { name: 'Add your own key' }).count(), 0);
  assert.equal(await last().getByRole('button', { name: 'Retry' }).count(), 1);
  assert.equal(seen.length, 1);
  assert.deepEqual(messagesAt(anthropic), [], 'no message reached Anthropic');
  // The file is put right; the server looks at it again at most every five seconds.
  fs.rmdirSync(file); fs.writeFileSync(file, 'nobody@example.test = 5\n');
  await ui.page.waitForTimeout(5500);
  await last().getByRole('button', { name: 'Retry' }).click();
  assert.match(await ui.reply(/Hello while the limits are unread\./), /Hello while the limits are unread\./);
  assert.equal(await ui.page.locator('#thread .msg-error').count(), 0);
  assert.equal(messagesAt(anthropic).filter(x => x.stream).length, 1);
  assert.deepEqual(ui.errors.filter(e => !/status of 503/.test(e)), []);
});

// While the reply waits for the next try (retry-after 30), its step names the site and what it could not read, not a busy
// Anthropic that was never asked: chat/send.js asks siteSays of chat/api.js. Stop ends the wait at once, and nothing
// reached Anthropic.
test('while the server cannot read its file of limits, the wait before the next try names the site, not a busy Anthropic', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sleutel-limits-')), file = path.join(dir, 'limits');
  opened.push({ close: async () => fs.rmSync(dir, { recursive: true, force: true }) });
  fs.mkdirSync(file);
  const { ui, anthropic } = await visit('20', { SITE_ANTHROPIC_LIMITS_FILE: file });
  await ui.sl(() => { window.__sl.PATIENCE.busy = [2000]; });        // one wait; the server's retry-after makes it 30 s
  await ui.say('say: Hello while the limits are unread.');
  try {
    await ui.page.waitForFunction(() => { const c = window.__sl.current(), m = c && c.messages[c.messages.length - 1];
      return !!m && m.pending && (m.steps || []).some(st => st.t === 'route' && !st.done); }, null, { timeout: 15000, polling: 50 });
    const steps = await ui.sl(() => { const c = window.__sl.current(), m = c.messages[c.messages.length - 1]; return m.steps.filter(st => st.t === 'route').map(st => [st.label, st.reason]); });
    assert.deepEqual(steps, [['This site is trying again', 'The server could not read the spending limits of Claude on this site just now. Waiting 30 s, attempt 2 of 4']]);
    await ui.page.waitForFunction(() => document.getElementById('thread').innerText.includes('This site is trying again'), null, { timeout: 5000 });
    assert.doesNotMatch(await ui.page.locator('#thread').innerText(), /busy|Anthropic answered/);
  } finally {
    if (await ui.page.getAttribute('#send', 'aria-label') === 'Stop reply') await ui.page.click('#send');
  }
  await ui.reply(/You stopped this reply\./, 5000);
  assert.deepEqual(messagesAt(anthropic), [], 'no message reached Anthropic');
});

// Anthropic refuses the key of the site (401, 403), is over the site's limit at Anthropic (429, after the waits), or does
// not offer the model to it (404): the reply says it was the site's key, and what the person can do now, with the button
// for it; a person without a key of their own could do nothing with "Check the key". With a key of one's own (its calls
// go to Anthropic itself, here the stack's pretend one) each case says what it said before.
test('a site key that Anthropic refuses says so and offers a key of one\'s own; with a key of one\'s own the words stay', async () => {
  const { ui, app, anthropic } = await visit('20');
  const last = () => ui.page.locator('.msg-assistant').last();
  const buttons = async () => (await last().getByRole('button').allInnerTexts()).map(s => s.trim()).filter(Boolean);
  const ask = async (model, status, type, message) => {
    model.script(q => q.stream ? { error: { status, type, message } } : null);
    await ui.page.click('#newChat');
    await ui.say('say: hello');
    await ui.reply(null, 30000);
    return [await last().locator('.msg-error').innerText(), await buttons()];
  };
  await ui.sl(() => { window.__sl.PATIENCE.busy = [50]; window.__sl.S.autoTitle = false; window.__sl.saveSettings(); });
  try {
    const REFUSED = 'Anthropic refused the Claude key of this site. Tell whoever runs this site, or add an Anthropic key of your own in Settings to go on now.';
    assert.deepEqual(await ask(anthropic, 401, 'authentication_error', 'invalid x-api-key'), [REFUSED, ['Add your own key', 'Retry']]);
    // The button opens Models & keys at the field of the Anthropic key, as under the site's monthly limit.
    await last().locator('.msg-error-box').getByRole('button', { name: 'Add your own key' }).click();
    await ui.page.waitForFunction(() => document.getElementById('settings').open && document.activeElement && document.activeElement.id === 'key-anthropic', null, { timeout: 15000 });
    await ui.sl(() => document.getElementById('setClose').click());
    await ui.page.waitForFunction(() => !document.getElementById('settings').open);
    assert.deepEqual(await ask(anthropic, 403, 'permission_error', 'This organization has been disabled.'), [REFUSED, ['Add your own key', 'Retry']]);
    assert.deepEqual(await ask(anthropic, 404, 'not_found_error', 'model: claude-haiku-5-5'), ['This model is not offered through this site. Pick another model below the message box.', ['Choose a model', 'Retry']]);
    // A 429 of Anthropic is waited out first, as for any busy service: the wait says Anthropic answered it, which it did.
    const [over, overButtons] = await ask(anthropic, 429, 'rate_limit_error', 'This request would exceed the rate limit for your organization.');
    assert.deepEqual([over, overButtons], ['Claude on this site is over its limit at Anthropic right now. Wait a moment, then choose Retry, or add an Anthropic key of your own in Settings.', ['Add your own key', 'Retry']]);
    assert.deepEqual(await ui.sl(() => { const c = window.__sl.current(), m = c.messages[c.messages.length - 1]; return (m.steps || []).filter(st => st.t === 'route').map(st => [st.label, st.reason]); }),
      [['The service is busy, trying again', 'Anthropic answered 429; waiting 0 s, attempt 2 of 4']]);
    anthropic.script(null);
    // A key of one's own: the same answers say what they said before; its rate limit says what to do (IMPROVE2 errors-8).
    const own = ['sk', 'ant', 'own-key-for-tests'].join('-');
    await ui.sl(k => { window.__sl.S.keys.anthropic = k; window.__sl.saveSettings(); }, own);
    assert.deepEqual(await ask(app.model, 401, 'authentication_error', 'invalid x-api-key'), ['The Anthropic key was rejected. Check the key in Settings.', ['Check the key', 'Retry']]);
    assert.deepEqual(await ask(app.model, 403, 'permission_error', 'Not allowed.'), ['This key is not allowed to do that. Not allowed.', ['Check the key', 'Retry']]);
    assert.deepEqual(await ask(app.model, 404, 'not_found_error', 'model: claude-haiku-5-5'), ['This model is not available for your key. Pick another model below the message box.', ['Choose a model', 'Retry']]);
    assert.deepEqual(await ask(app.model, 429, 'rate_limit_error', 'Slow down.'), ['Anthropic is over a rate or spending limit of your key. Wait a minute, then choose Retry. If it keeps happening, check the limits of your Anthropic account. Slow down.', ['Retry']]);
    assert.ok(app.model.requests.some(r => r.stream && r.headers['x-api-key'] === own), 'the key of one\'s own went to Anthropic itself');
  } finally {
    anthropic.script(null); app.model.script(null);
    await ui.sl(() => { delete window.__sl.S.keys.anthropic; window.__sl.PATIENCE.busy = [2000, 6000, 15000]; window.__sl.saveSettings(); });
  }
  assert.deepEqual(ui.errors.filter(e => !/status of (401|403|404|429)/.test(e)), []);
});

// The site lets only so many messages to Claude through in a minute (SITE_ANTHROPIC_PER_MINUTE, api/lib/claude-route.js).
// The wait before the next try names the site, not a busy Anthropic that was never asked; once no wait is left, the
// error says it was the site's limit, with Retry alone.
test('the site\'s limit of messages a minute: the wait and the error name the site, not Anthropic', async () => {
  const { ui, anthropic } = await visit('20', { SITE_ANTHROPIC_PER_MINUTE: '2' });
  await ui.sl(() => { window.__sl.S.autoTitle = false; window.__sl.saveSettings(); });
  await ui.say('say: one'); await ui.reply(/one/);
  await ui.say('say: two'); await ui.reply(/two/);
  await ui.say('say: three');
  const at = () => ui.sl(() => { const c = window.__sl.current(), m = c.messages[c.messages.length - 1]; return (m.steps || []).filter(st => st.t === 'route').map(st => [st.label, st.reason]); });
  try {
    await ui.page.waitForFunction(() => document.getElementById('thread').innerText.includes('This site is trying again'), null, { timeout: 15000 });
    assert.deepEqual(await at(), [['This site is trying again', 'This site lets only so many messages to Claude through in a minute. Waiting 60 s, attempt 2 of 4']]);
    assert.doesNotMatch(await ui.page.locator('#thread').innerText(), /busy|Anthropic answered/);
  } finally {
    if (await ui.page.getAttribute('#send', 'aria-label') === 'Stop reply') await ui.page.click('#send');
  }
  await ui.reply(/You stopped this reply\./, 5000);
  // No wait left: the error stands at once.
  await ui.sl(() => { window.__sl.PATIENCE.busy = []; });
  try {
    await ui.say('say: four'); await ui.reply();
    const last = ui.page.locator('.msg-assistant').last();
    assert.equal(await last.locator('.msg-error').innerText(), 'Too many messages to Claude through this site in a minute. Wait a moment, then choose Retry.');
    assert.equal(await last.locator('.msg-error-box').count(), 0, 'no button next to the note');
    assert.deepEqual((await last.getByRole('button').allInnerTexts()).map(s => s.trim()).filter(Boolean), ['Retry']);
  } finally { await ui.sl(() => { window.__sl.PATIENCE.busy = [2000, 6000, 15000]; }); }
  assert.deepEqual(anthropic.requests.filter(x => x.stream).map(x => x.said), ['say: one', 'say: two'], 'the messages over the limit never reached Anthropic');
  assert.deepEqual(ui.errors.filter(e => !/status of 429/.test(e)), []);
});

// A key of one's own typed in Settings › Models & keys is checked with Anthropic before it is saved, so the road of
// Claude is still the site's while Anthropic answers. What Anthropic says to that key speaks of that key, as it did
// before IMPROVE1: it came from Anthropic's own address, not by the site's road. Nothing is saved.
test('checking a key of one\'s own in Settings speaks of that key, not of the site\'s key', async () => {
  const { ui } = await visit('20');
  const own = ['sk', 'ant', 'typed-own-key-for-tests'].join('-');
  const AT = /^https:\/\/api\.anthropic\.com\/v1\/models/;
  const check = async (status, type, message) => {
    await ui.page.route(AT, route => route.fulfill({ status, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify({ type: 'error', error: { type, message } }) }));
    try {
      await ui.sl(() => window.__sl.openSettingsAt('key-anthropic'));
      await ui.page.waitForFunction(() => document.getElementById('settings').open && !!document.getElementById('key-anthropic'), null, { timeout: 15000 });
      await ui.page.fill('#key-anthropic', own);
      await ui.page.click('#check-anthropic');
      await ui.page.waitForFunction(() => { const t = (document.getElementById('status-anthropic') || {}).textContent || ''; return !!t && !/^Checking/.test(t); }, null, { timeout: 15000 });
      // The words of the line, without its mark and its Save anyway.
      return await ui.sl(() => [...document.getElementById('status-anthropic').childNodes].filter(n => n.nodeType === 3).map(n => n.textContent).join(''));
    } finally {
      await ui.page.unroute(AT);
      await ui.page.fill('#key-anthropic', '');
      await ui.sl(() => document.getElementById('setClose').click());
      await ui.page.waitForFunction(() => !document.getElementById('settings').open);
    }
  };
  assert.equal(await check(403, 'permission_error', 'Your API key does not have permission to use the specified resource.'),
    'This key is not allowed to do that. Your API key does not have permission to use the specified resource.');
  // Settings has no Retry: its line says what to do without it (chat/api.js withoutRetry), next to Check key and Save anyway.
  assert.equal(await check(429, 'rate_limit_error', 'Number of requests has exceeded your rate limit.'), 'Anthropic is over a rate or spending limit of your key. Wait a minute. If it keeps happening, check the limits of your Anthropic account. Number of requests has exceeded your rate limit.');
  assert.equal(await check(404, 'not_found_error', 'Not found'), 'This model is not available for your key. Pick another model below the message box.');
  assert.equal(await ui.sl(() => window.__sl.S.keys.anthropic || ''), '', 'nothing was saved');
  assert.deepEqual(ui.errors.filter(e => !/status of (403|404|429)/.test(e)), []);
});

// The site's key has no credit left at Anthropic: a 402 billing_error, or a 400 about the credit balance (older
// accounts). Someone without a key of their own has no Anthropic account to add credit to: the reply says it is the
// site's key, and offers a key of their own next to Retry; under an earlier reply it keeps its words and its button.
test('the site\'s key out of credit at Anthropic says so and offers a key of one\'s own', async () => {
  const { ui, anthropic } = await visit('20');
  const NO_CREDIT = 'Claude on this site has no credit left at Anthropic. Tell whoever runs this site, or add an Anthropic key of your own in Settings to go on now.';
  const notes = () => ui.page.$$eval('.msg-assistant', ms => ms.map(m => [(m.querySelector('.msg-error') || {}).textContent || '',
    ...[...m.querySelectorAll('button')].map(b => b.textContent.trim()).filter(t => /^(Retry|Add your own key)$/.test(t))]));
  await ui.sl(() => { window.__sl.S.autoTitle = false; window.__sl.saveSettings(); });
  try {
    anthropic.script(q => q.stream ? { error: { status: 402, type: 'billing_error', message: 'Your credit balance is too low to access the Anthropic API.' } } : null);
    await ui.say('say: one'); await ui.reply(null, 30000);
    assert.deepEqual(await notes(), [[NO_CREDIT, 'Add your own key', 'Retry']]);
    anthropic.script(q => q.stream ? { error: { status: 400, type: 'invalid_request_error', message: 'Your credit balance is too low to access the Anthropic API. Please go to Plans & Billing to upgrade or purchase credits.' } } : null);
    await ui.say('say: two'); await ui.reply(null, 30000);
    assert.deepEqual(await notes(), [[NO_CREDIT, 'Add your own key'], [NO_CREDIT, 'Add your own key', 'Retry']]);
  } finally { anthropic.script(null); }
  assert.deepEqual(ui.errors.filter(e => !/status of (400|402)/.test(e)), []);
});

// The site's own holds of answers from Claude (api/lib/ledger.js): eight answers at once, or answers still running that
// may use up the month's limit. Anthropic was never asked: the wait says it is the site's, and once no wait is left the
// error is the site's sentence with Retry, without 'Rate or spending limit reached'.
test('the site\'s holds of answers at once: the wait and the error name the site, not Anthropic', async () => {
  const { ui } = await visit('20');
  const BUSY = 'Too many answers from Claude at once through this site. Wait for one to finish, then try again.';
  const AT = '**/api/anthropic/v1/messages';
  let held = 0;
  const hold = route => /"stream":true/.test(route.request().postData() || '') && held++ === 0
    ? route.fulfill({ status: 429, contentType: 'application/json', headers: { 'retry-after': '1' }, body: JSON.stringify({ type: 'error', error: { type: 'rate_limit_error', message: BUSY } }) })
    : route.fallback();
  const steps = () => ui.sl(() => { const c = window.__sl.current(), m = c.messages[c.messages.length - 1]; return (m.steps || []).filter(st => st.t === 'route').map(st => [st.label, st.reason]); });
  await ui.sl(() => { window.__sl.S.autoTitle = false; window.__sl.saveSettings(); });
  await ui.page.route(AT, hold);
  try {
    await ui.say('say: After the wait.');
    assert.match(await ui.reply(/After the wait\./, 30000), /After the wait\./);
    assert.deepEqual(await steps(), [['This site is trying again', 'Too many answers from Claude at once through this site. Waiting 1 s, attempt 2 of 4']]);
    // No wait left: the site's sentence at once, with Retry alone.
    held = 0;
    await ui.sl(() => { window.__sl.PATIENCE.busy = []; });
    await ui.say('say: No wait left.'); await ui.reply(null, 30000);
    const last = ui.page.locator('.msg-assistant').last();
    assert.equal(await last.locator('.msg-error').innerText(), 'Too many answers from Claude at once through this site. Wait for one to finish, then choose Retry.');
    assert.equal(await last.locator('.msg-error-box').count(), 0, 'no button next to the note');
    assert.deepEqual(await steps(), []);
    assert.doesNotMatch(await ui.page.locator('#thread').innerText(), /busy|Anthropic answered|Rate or spending/);
  } finally {
    await ui.page.unroute(AT, hold);
    await ui.sl(() => { window.__sl.PATIENCE.busy = [2000, 6000, 15000]; });
  }
  assert.deepEqual(ui.errors.filter(e => !/status of 429/.test(e)), []);
});

// A page of nginx instead of an answer of the API (it restarts during one of the owner's updates: 502; or 503, 504):
// HTML, not JSON. It is this site that did not answer properly, and Anthropic may never have been asked: the reply says
// so, and the wait before the next try after a 503 names the site. Retry then brings the reply.
test('a page of this site instead of an answer: the reply and the wait name the site, not Anthropic', async () => {
  const { ui } = await visit('20');
  const AT = '**/api/anthropic/v1/messages';
  const page = status => `<html><head><title>${status}</title></head><body><center><h1>${status}</h1></center><hr><center>nginx</center></body></html>`;
  let answers = [];
  const site = route => { if (!/"stream":true/.test(route.request().postData() || '') || !answers.length) return route.fallback();
    const status = answers.shift(); return route.fulfill({ status, contentType: 'text/html', body: page(status) }); };
  const steps = () => ui.sl(() => { const c = window.__sl.current(), m = c.messages[c.messages.length - 1]; return (m.steps || []).filter(st => st.t === 'route').map(st => [st.label, st.reason]); });
  await ui.sl(() => { window.__sl.S.autoTitle = false; window.__sl.PATIENCE.busy = [1000, 1000, 1000]; window.__sl.saveSettings(); });
  await ui.page.route(AT, site);
  try {
    answers = [502];
    await ui.say('say: While the API restarts.'); await ui.reply(null, 30000);
    const last = () => ui.page.locator('.msg-assistant').last();
    assert.equal(await last().locator('.msg-error').innerText(), 'This site did not answer properly just now (error 502). Wait a moment, then choose Retry.');
    assert.deepEqual(await steps(), []);
    answers = [503];
    await ui.say('say: After a 503.');
    assert.match(await ui.reply(/After a 503\./, 30000), /After a 503\./);
    assert.deepEqual(await steps(), [['This site is trying again', 'This site answered 503; waiting 1 s, attempt 2 of 4']]);
    assert.doesNotMatch(await ui.page.locator('#thread').innerText(), /Anthropic/);
    // A 504 says so too; Retry, now that the site answers, brings the reply.
    await ui.sl(() => document.getElementById('newChat').click());
    answers = [504];
    await ui.say('say: Slow site.'); await ui.reply(null, 30000);
    assert.equal(await last().locator('.msg-error').innerText(), 'This site did not answer properly just now (error 504). Wait a moment, then choose Retry.');
    await last().getByRole('button', { name: 'Retry' }).click();
    assert.match(await ui.reply(/Slow site\./, 30000), /Slow site\./);
  } finally {
    await ui.page.unroute(AT, site);
    await ui.sl(() => { window.__sl.PATIENCE.busy = [2000, 6000, 15000]; });
  }
  assert.deepEqual(ui.errors.filter(e => !/status of (502|503|504)/.test(e)), []);
});
