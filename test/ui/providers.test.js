'use strict';
// The same conversation with every service the page can talk to. Each one has a request format of its own:
// Anthropic's Messages API, OpenAI's chat completions and Responses API, DeepSeek and a local model server.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { stack, open, done } = require('./lib');

let app, ui;
before(async () => { app = await stack(); ui = await open(app); });
after(async () => { if (ui) await ui.close(); if (app) await app.stop(); await done(); });
const sent = () => app.model.requests.filter(r => r.stream).pop();

for (const [provider, model, format] of [['anthropic', 'claude-sonnet-5', 'anthropic'], ['openai', 'gpt-6-sol', 'chat'], ['deepseek', 'deepseek-flash', 'chat'], ['local', 'local-test-model', 'chat']]) {
  test(`${provider}: a message, the answer, and what was sent`, async () => {
    await ui.use(provider, model);
    await ui.page.click('#newChat');
    await ui.say(`say: Hello from ${provider}.`);
    assert.match(await ui.reply(/Hello from/), new RegExp(`Hello from ${provider}\\.`));
    const r = sent();
    assert.equal(r.provider, provider); assert.equal(r.format, format); assert.equal(r.body.model, model);
    assert.equal(r.said, `say: Hello from ${provider}.`);
  });

  test(`${provider}: thinking is shown as a step, apart from the answer`, async () => {
    await ui.say('think: The answer is 42.');
    const text = await ui.reply(/The answer is 42/);
    assert.doesNotMatch(text.replace(/\s+/g, ' '), /Thinking it over\. The answer/);
    assert.equal(await ui.sl(() => { const c = window.__sl.current(), m = c.messages[c.messages.length - 1]; return (m.steps || []).filter(s => s.t === 'think').map(s => s.text).join('|'); }), 'Thinking it over.');
  });
}

test('openai with web search on: the Responses API, with the search and its sources', async () => {
  await ui.use('openai', 'gpt-6-sol');
  await ui.sl(() => { window.__sl.S.webSearch = true; window.__sl.saveSettings(); });
  await ui.page.click('#newChat');
  await ui.say('search: the tallest tree');
  assert.match(await ui.reply(/Found it/), /the answer about the tallest tree/);
  const r = sent();
  assert.equal(r.format, 'responses'); assert.ok(r.web);
  const last = await ui.sl(() => { const c = window.__sl.current(), m = c.messages[c.messages.length - 1]; return { steps: m.steps, sources: m.sources }; });
  assert.deepEqual(last.steps.filter(s => s.t === 'search').map(s => s.query), ['the tallest tree']);
  assert.deepEqual(last.sources.map(s => s.url), ['https://example.com/one', 'https://example.org/two']);
});

test('anthropic with web search on: the search and its sources', async () => {
  await ui.use('anthropic', 'claude-sonnet-5');
  await ui.page.click('#newChat');
  await ui.say('search: the deepest lake');
  assert.match(await ui.reply(/Found it/), /the answer about the deepest lake/);
  const r = sent();
  assert.equal(r.format, 'anthropic'); assert.ok(r.web);
  const last = await ui.sl(() => { const c = window.__sl.current(), m = c.messages[c.messages.length - 1]; return { steps: m.steps, sources: m.sources }; });
  assert.deepEqual(last.steps.filter(s => s.t === 'search').map(s => [s.query, s.results.length]), [['the deepest lake', 2]]);
  assert.deepEqual(last.sources.map(s => s.url), ['https://example.com/one', 'https://example.org/two']);
  await ui.sl(() => { window.__sl.S.webSearch = false; window.__sl.saveSettings(); });
});

test('the page logged no errors', () => { assert.deepEqual(ui.errors, []); });
