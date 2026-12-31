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
    `You reached this month's spending limit for Claude on this site: $0.00 of $0.00. It starts again on 1 ${month} (UTC). To go on before then, add an Anthropic API key of your own in Settings.`);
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
    // A key of one's own: the same answers say what they said before.
    const own = ['sk', 'ant', 'own-key-for-tests'].join('-');
    await ui.sl(k => { window.__sl.S.keys.anthropic = k; window.__sl.saveSettings(); }, own);
    assert.deepEqual(await ask(app.model, 401, 'authentication_error', 'invalid x-api-key'), ['The Anthropic key was rejected. Check the key in Settings.', ['Check the key', 'Retry']]);
    assert.deepEqual(await ask(app.model, 403, 'permission_error', 'Not allowed.'), ['This key is not allowed to do that. Not allowed.', ['Check the key', 'Retry']]);
    assert.deepEqual(await ask(app.model, 404, 'not_found_error', 'model: claude-haiku-5-5'), ['This model is not available for your key. Pick another model below the message box.', ['Choose a model', 'Retry']]);
    assert.deepEqual(await ask(app.model, 429, 'rate_limit_error', 'Slow down.'), ['Rate or spending limit reached. Slow down.', ['Retry']]);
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
