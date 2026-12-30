'use strict';
// The monthly limit of the site's key per person (SITE_ANTHROPIC_LIMIT, api/lib/ledger.js), as the page shows it: a
// message over the limit gets the server's sentence once, in plain words, with a button for a key of one's own, and is
// not asked again; under the limit the reply comes as always. The site is one set up by install.sh alone (no hand-made
// /anthropic/ block), so the page reaches Claude through the API's own road; Anthropic is a pretend one.
const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const { stack, open, done } = require('./lib');
const mock = require('../mock/server');

const opened = [];
after(async () => { for (const x of opened.reverse()) await x.close().catch(() => {}); await done(); });
// A site whose API reaches a pretend Anthropic of its own, with this limit, and a tab on it.
async function visit(limit) {
  const anthropic = await mock.start({ apiPort: 9 });
  opened.push({ close: () => anthropic.close() });
  const app = await stack({ env: { SITE_ANTHROPIC_LIMIT: limit, BASE_ANTHROPIC: anthropic.url + 'api.anthropic.com/v1' } }); opened.push({ close: () => app.stop() });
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
