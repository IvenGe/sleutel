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
// reached Anthropic. todo until the merge applies the send.js line of this package (linesForMerge): send.js is not among
// the files of the package.
const SEND_LINE = 'needs the send.js line of linesForMerge (package CARRY A)';
test('while the server cannot read its file of limits, the wait before the next try names the site, not a busy Anthropic', { todo: SEND_LINE }, async () => {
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
