'use strict';
// Sending a message: the streamed answer, stopping it, an error from the service, and what is still there after
// the page is loaded again.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { stack, open, done } = require('./lib');

let app, ui;
before(async () => { app = await stack(); ui = await open(app); });
after(async () => { if (ui) await ui.close(); if (app) await app.stop(); await done(); });

test('a message gets its answer, as formatted text', async () => {
  await ui.say('say: Hello **there**, this is `code`.');
  assert.match(await ui.reply(/Hello there/), /Hello there, this is code\./);
  assert.equal(await ui.page.locator('.msg-user').last().innerText(), 'say: Hello **there**, this is `code`.');
  assert.equal(await ui.page.locator('.msg-assistant strong').last().innerText(), 'there');
  assert.equal(await ui.page.locator('.msg-assistant code').last().innerText(), 'code');
  const sent = app.model.requests.filter(r => r.body.stream).pop();
  assert.equal(sent.provider, 'anthropic');
  assert.equal(sent.said, 'say: Hello **there**, this is `code`.');
});

test('the chat gets a name and a place in the list', async () => {
  await ui.page.waitForFunction(() => [...document.querySelectorAll('#chatList .chat-item')].some(c => /Test chat/.test(c.innerText)), null, { timeout: 15000 });
});

test('a reply can be stopped halfway', async () => {
  await ui.say('slow: ' + Array.from({ length: 80 }, (_, i) => 'word' + i).join(' '));
  await ui.page.waitForFunction(() => /word3\b/.test(([...document.querySelectorAll('.msg-assistant')].pop() || {}).innerText || ''), null, { timeout: 15000 });
  assert.equal(await ui.page.getAttribute('#send', 'aria-label'), 'Stop reply');
  await ui.page.click('#send');
  const text = await ui.reply(/You stopped this reply/);
  assert.match(text, /word3\b/); assert.doesNotMatch(text, /word79/);
  assert.equal(await ui.page.getAttribute('#send', 'aria-label'), 'Send message');
});

test('an error from the service is shown in plain words', async () => {
  // A reply without steps shows no live dot while it waits, so the error itself is what is waited for.
  await ui.say('fail: 529 The service is overloaded right now.');
  await ui.reply(/servers are busy right now/);
  assert.match(await ui.page.locator('.msg-error').last().innerText(), /servers are busy right now/);
  await ui.say('fail: 400 This model does not take that setting.');
  await ui.reply(/This model does not take that setting/);
  assert.match(await ui.page.locator('.msg-error').last().innerText(), /This model does not take that setting/);
});

test('the conversation is still there after the page is loaded again', async () => {
  await ui.reload();
  await ui.page.locator('#chatList .chat-item').first().click();
  await ui.page.waitForSelector('.msg-assistant');
  assert.match(await ui.page.locator('#thread').innerText(), /Hello there, this is code\./);
  assert.equal(await ui.page.locator('.msg-user').count(), 4);
});

test('a second device of the same person gets the conversation', async () => {
  const other = await open(app);
  try {
    await other.page.waitForFunction(() => document.querySelectorAll('#chatList .chat-item').length > 0, null, { timeout: 15000 });
    await other.page.locator('#chatList .chat-item').first().click();
    await other.page.waitForSelector('.msg-assistant');
    assert.match(await other.page.locator('#thread').innerText(), /Hello there, this is code\./);
    assert.deepEqual(other.errors, []);
  } finally { await other.close(); }
});

test('the page logged no errors', () => { assert.deepEqual(ui.errors.filter(e => !/Failed to load resource/.test(e)), []); });
