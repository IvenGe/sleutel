'use strict';
// Sending a message: the streamed answer, stopping it, an error from the service, and what is still there after
// the page is loaded again.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { stack, open, done, sleep } = require('./lib');

let app, ui;
before(async () => {
  app = await stack(); ui = await open(app);
  // Nothing on this computer is asked: a local model at localhost is a server that is not there.
  await ui.page.route(/^http:\/\/localhost:\d+\//, r => r.abort('connectionrefused'));
});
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
  await ui.say('fail: 529 The service is overloaded right now.');
  await ui.reply();
  assert.match(await ui.page.locator('.msg-error').last().innerText(), /servers are busy right now/);
  await ui.say('fail: 400 This model does not take that setting.');
  await ui.reply();
  assert.match(await ui.page.locator('.msg-error').last().innerText(), /This model does not take that setting/);
  // An error the person can do something about has a button for that next to it. Here Claude is the site's, and the
  // pretend Anthropic refused the site's key: a key of one's own goes on at once.
  await ui.say('fail: 401 invalid x-api-key');
  await ui.reply();
  const box = ui.page.locator('.msg-error-box').last();
  assert.equal(await box.locator('.msg-error').innerText(), 'Anthropic refused the Claude key of this site. Tell whoever runs this site, or add an Anthropic key of your own in Settings to go on now.');
  assert.deepEqual(await box.getByRole('button').allInnerTexts(), ['Add your own key']);
});

test('the conversation is still there after the page is loaded again', async () => {
  await ui.reload();
  await ui.page.locator('#chatList .chat-item').first().click();
  await ui.page.waitForSelector('.msg-assistant');
  assert.match(await ui.page.locator('#thread').innerText(), /Hello there, this is code\./);
  assert.equal(await ui.page.locator('.msg-user').count(), 5);
});

// What there is of a reply is kept while it is written: a page loaded again halfway still has the question with its
// file, and the reply says it was interrupted. Here the reply never comes at all.
async function holdReplies() {
  let go; const wait = new Promise(r => { go = r; });
  const held = async route => { if (/"stream":true/.test(route.request().postData() || '')) await wait; await route.continue().catch(() => {}); };
  await ui.page.route('**/anthropic/v1/messages', held);
  return async () => { go(); await ui.page.unroute('**/anthropic/v1/messages', held).catch(() => {}); };
}
const lastChat = async () => { await ui.page.locator('#chatList .chat-item').first().click(); await ui.page.waitForSelector('.msg-assistant'); };

test('a page loaded again while a reply was being written keeps the question with its file, and the reply says it was interrupted', async () => {
  const release = await holdReplies();
  try {
    await ui.page.setInputFiles('#file', { name: 'plan.txt', mimeType: 'text/plain', buffer: Buffer.from('step one\n') });
    await ui.page.locator('#chips .chip', { hasText: 'plan.txt' }).waitFor();
    await ui.say('say: Read the plan');
    await ui.page.waitForFunction(() => document.getElementById('send').getAttribute('aria-label') === 'Stop reply');
    await ui.reload();
  } finally { await release(); }
  await lastChat();
  const question = ui.page.locator('.msg-user').last();
  assert.equal(await question.locator('.msg-files').innerText(), 'plan.txt');
  assert.match(await question.innerText(), /say: Read the plan$/);
  assert.equal(await ui.page.locator('.msg-assistant').last().locator('.msg-note').innerText(), 'This reply was interrupted before it ended. Choose Retry.');
  assert.equal(await ui.page.locator('.msg-user').count(), 6);
});

test('a reply that is tried again keeps the answer before it as a version, also when the page is loaded again halfway', async () => {
  await ui.say('say: The first answer');
  await ui.reply(/The first answer/);
  const release = await holdReplies();
  try {
    const reply = ui.page.locator('.msg-assistant').last();
    await reply.hover(); await reply.getByRole('button', { name: 'Retry' }).click();
    await ui.page.waitForFunction(() => document.getElementById('send').getAttribute('aria-label') === 'Stop reply');
    await ui.sl(() => window.__sl.saveChats());                     // anything that saves while the reply is written
    await ui.reload();
  } finally { await release(); }
  await lastChat();
  const reply = ui.page.locator('.msg-assistant').last();
  assert.equal(await reply.locator('.msg-note').innerText(), 'This reply was interrupted before it ended. Choose Retry.');
  assert.equal(await reply.locator('.ver span').innerText(), '2/2');
  await reply.hover(); await reply.getByRole('button', { name: 'Previous version' }).click();
  await ui.page.waitForFunction(() => /The first answer/.test([...document.querySelectorAll('.msg-assistant')].pop().innerText));
  assert.equal(await ui.page.locator('.msg-assistant').last().locator('.ver span').innerText(), '1/2');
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

// Retry is under the last reply only: an interrupted reply with a question after it says that it was interrupted, and
// does not ask for a button it does not have.
test('an interrupted reply that is no longer the last does not ask for Retry', async () => {
  await ui.page.click('#newChat');
  const release = await holdReplies();
  try {
    await ui.say('say: A reply that never comes');
    await ui.page.waitForFunction(() => document.getElementById('send').getAttribute('aria-label') === 'Stop reply');
    await ui.reload();
  } finally { await release(); }
  await lastChat();
  const first = ui.page.locator('.msg-assistant').first();
  assert.equal(await first.locator('.msg-note').innerText(), 'This reply was interrupted before it ended. Choose Retry.');
  // Since UX-FEATURES the reply has Delete reply as well (ui/message-delete.js), a button named only for screen readers.
  assert.deepEqual(await first.getByRole('button').evaluateAll(bs => bs.map(b => b.textContent.trim() || b.getAttribute('aria-label'))), ['Retry', 'Delete reply']);
  await ui.say('say: The next question'); await ui.reply(/The next question/);
  assert.equal(await first.locator('.msg-note').innerText(), 'This reply was interrupted before it ended.');
  assert.equal(await first.getByRole('button', { name: 'Retry' }).count(), 0);
});

// The same for the note of an error: under the last reply it says to choose Retry, which stands under it; under a reply
// with a question after it, it says what went wrong, without that advice. A note that asks for another step (a key of
// one's own) keeps its words and its button there.
test('an error under a reply that is no longer the last does not ask for Retry', async () => {
  await ui.page.click('#newChat');
  // Each reply as its note and its buttons for Retry and for the step the note asks for.
  const notes = () => ui.page.$$eval('.msg-assistant', ms => ms.map(m => [m.querySelector('.msg-error').textContent,
    ...[...m.querySelectorAll('button')].map(b => b.textContent.trim()).filter(t => /^(Retry|Check the key|Add your own key)$/.test(t))]));
  await ui.say('fail: 500 boom'); await ui.reply();
  assert.deepEqual(await notes(), [["Anthropic's API had a problem. Choose Retry to send the message again.", 'Retry']]);
  await ui.say('fail: 529 Overloaded'); await ui.reply();
  // Claude here is the site's: a 402 is the site's key out of credit at Anthropic (on purpose since IMPROVE1 part 3).
  const NO_CREDIT = 'Claude on this site has no credit left at Anthropic. Tell whoever runs this site, or add an Anthropic key of your own in Settings to go on now.';
  await ui.say('fail: 402 No credit'); await ui.reply();
  assert.deepEqual((await notes()).slice(1), [["Anthropic's servers are busy right now."], [NO_CREDIT, 'Add your own key', 'Retry']]);
  await ui.say('fail: 401 invalid x-api-key'); await ui.reply();
  await ui.say('fail: 400 This model does not take that setting.'); await ui.reply();
  assert.deepEqual(await notes(), [["Anthropic's API had a problem."], ["Anthropic's servers are busy right now."],
    [NO_CREDIT, 'Add your own key'], ['Anthropic refused the Claude key of this site. Tell whoever runs this site, or add an Anthropic key of your own in Settings to go on now.', 'Add your own key'],
    // Changed on purpose by IMPROVE5 (note 13, errors-3): the 400 said the service's words alone, 'This model does not
    // take that setting.'; it names the service and what to change.
    ['Anthropic refused this message (error 400): This model does not take that setting. Change the message or remove an attachment, then choose Retry.', 'Retry']]);
});

// A message that never got an answer: on a device that is offline the reply says so, with nothing about requests
// straight from a browser page, which is a guess for a service called at its own address; online, on the site's road
// to Claude, it says it could not reach this site and to check the connection, and nothing more.
test('a message that cannot go out says the device is offline, or that this site could not be reached', async () => {
  const error = () => ui.page.locator('.msg-assistant').last().locator('.msg-error').innerText();
  await ui.page.click('#newChat');
  await ui.ctx.setOffline(true);
  try {
    await ui.say('say: Hello while offline.');
    await ui.reply(null, 30000);
    assert.equal(await error(), 'This device is offline. Choose Retry once it is back online.');
    // After a short wait, still offline: no connection was made, so no step says that one dropped and is tried again.
    assert.deepEqual(await ui.sl(() => { const c = window.__sl.current(), m = c.messages[c.messages.length - 1]; return (m.steps || []).filter(st => st.t === 'route').map(st => st.label); }), []);
  } finally { await ui.ctx.setOffline(false); }
  const away = route => /"stream":true/.test(route.request().postData() || '') ? route.abort('failed') : route.fallback();
  await ui.page.route('**/anthropic/v1/messages', away);
  try {
    await ui.page.click('#newChat');
    await ui.say('say: Hello to a site that is not there.');
    await ui.reply(null, 30000);
    assert.equal(await error(), 'Could not reach this site. Check your internet connection, then choose Retry.');
  } finally { await ui.page.unroute('**/anthropic/v1/messages', away); }
  assert.doesNotMatch(await ui.page.locator('#thread').innerText(), /straight from a browser page/);
  // Retry, now that the site can be reached, brings the reply.
  await ui.page.locator('.msg-assistant').last().getByRole('button', { name: 'Retry' }).click();
  assert.match(await ui.reply(/Hello to a site that is not there\./), /Hello to a site that is not there\./);
});

// A device that is offline for a moment only when a message goes (a phone moving from Wi-Fi to mobile data, a laptop
// just after waking): the request that could not go out goes again once the device is back online, and the reply comes,
// with no step of a connection that dropped, as none was made.
test('a message sent while the device is offline for a moment only gets its reply', async () => {
  await ui.page.click('#newChat');
  const stream = r => /\/anthropic\/v1\/messages$/.test(r.url()) && /"stream":true/.test(r.postData() || '');
  await ui.ctx.setOffline(true);
  try {
    const failed = ui.page.waitForEvent('requestfailed', { predicate: stream, timeout: 15000 });
    await ui.say('say: Hello after the handover.');
    await failed;                                       // the first request could not go out
  } finally { await ui.ctx.setOffline(false); }
  assert.match(await ui.reply(null, 30000), /Hello after the handover\./);
  assert.equal(await ui.page.locator('.msg-assistant').last().locator('.msg-error').count(), 0);
  assert.deepEqual(await ui.sl(() => { const c = window.__sl.current(), m = c.messages[c.messages.length - 1]; return (m.steps || []).filter(st => st.t === 'route').map(st => st.label); }), []);
});

// The wait while the device was offline is not one of the tries the reply shows: when the first request that then gets
// out breaks off, the step that says so counts from attempt 2, after the first wait, as on a device that was online.
test('a reply that breaks off after a moment offline counts its tries from 2', async () => {
  const { A } = require('../mock/events');
  await ui.page.click('#newChat');
  const answers = [[A.start(), A.open(0, { type: 'text', text: '' }), A.delta(0, A.text('Lost one'))], A.said('Whole after the moment offline.')];
  let offline = true;
  const stream = r => /\/anthropic\/v1\/messages$/.test(r.url()) && /"stream":true/.test(r.postData() || '');
  const answer = async route => {
    if (offline || !stream(route.request()) || !answers.length) return route.fallback();
    await route.fulfill({ status: 200, headers: { 'access-control-allow-origin': '*', 'content-type': 'text/event-stream' },
      body: answers.shift().flat(Infinity).map(e => `data: ${JSON.stringify(e)}\n\n`).join('') });
  };
  await ui.page.route(/\/anthropic\/v1\/messages$/, answer);
  try {
    await ui.ctx.setOffline(true);
    try {
      const failed = ui.page.waitForEvent('requestfailed', { predicate: stream, timeout: 15000 });
      await ui.say('say: Hello after a moment offline.');
      await failed;                                     // the first request could not go out
    } finally { offline = false; await ui.ctx.setOffline(false); }
    assert.match(await ui.reply(/Whole after the moment offline\./, 30000), /Whole after the moment offline\./);
    assert.deepEqual(await ui.sl(() => { const c = window.__sl.current(), m = c.messages[c.messages.length - 1]; return (m.steps || []).filter(st => st.t === 'route').map(st => st.label + ' / ' + st.reason); }),
      ['The connection dropped, trying again / after 0 s, attempt 2 of 3']);
    assert.equal(answers.length, 0);
  } finally { await ui.page.unroute(/\/anthropic\/v1\/messages$/, answer); }
});

// The steps of a reply are drawn again while it is written; a row that is clicked meanwhile opens all the same, and
// stays open. The press and the release are apart, as from a hand: several words come in between. A chat of its own,
// short enough that the thread does not scroll under the pointer.
test('a step opened while the reply is still being written stays open', async () => {
  const words = Array.from({ length: 40 }, (_, i) => 'word' + i).join(' ');
  app.model.script(q => q.said === 'Think first, then talk slowly' ? { think: 'First the question.\nThen the answer, word by word.', text: words, slow: true } : undefined);
  await ui.page.click('#newChat');
  try {
    await ui.say('Think first, then talk slowly');
    await ui.page.waitForFunction(() => /word2\b/.test(([...document.querySelectorAll('.msg-assistant')].pop() || {}).innerText || ''), null, { timeout: 15000 });
    const row = ui.page.locator('.msg-assistant').last().locator('details.step').first();
    assert.equal(await row.evaluate(d => d.open), false);
    const at = await row.locator('summary').boundingBox();
    await ui.page.mouse.move(at.x + 20, at.y + at.height / 2);
    await ui.page.mouse.down(); await sleep(400); await ui.page.mouse.up();
    assert.match(await ui.last(), /word[4-9]\b/, 'the reply went on while the row was pressed');
    assert.equal(await row.evaluate(d => d.open), true, 'the row opened');
    await sleep(400);
    assert.equal(await row.evaluate(d => d.open), true, 'and stays open while the reply goes on');
    assert.equal(await row.locator('.step-body').innerText(), 'First the question.\nThen the answer, word by word.');
    await ui.reply(/word39/);
    assert.equal(await ui.page.locator('.msg-assistant').last().locator('details.step').first().evaluate(d => d.open), true, 'and once the reply is done');
  } finally {
    app.model.script(null);
    if (await ui.page.getAttribute('#send', 'aria-label') === 'Stop reply') { await ui.page.click('#send'); await ui.reply(); }
  }
});

// The name of a chat is asked of the small model of the service, in a request of its own: that is paid for too.
test('the request for the name of a new chat is counted in the costs', async () => {
  await ui.page.click('#newChat');
  await ui.use('openai', 'gpt-6-sol');
  try {
    await ui.say('say: Hello from OpenAI');
    await ui.reply(/Hello from OpenAI/);
    await ui.page.waitForFunction(() => document.getElementById('topTitle').textContent === 'Test chat', null, { timeout: 15000 });
    const day = await ui.sl(() => { const d = new Date(), S = window.__sl.S; return S.spend.days[`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`]; });
    assert.deepEqual([day['openai::gpt-6-sol'], day['openai::gpt-6-luna']], [{ in: 10, out: 5, n: 1 }, { in: 10, out: 5, n: 1 }]);
  } finally { await ui.use('anthropic', 'claude-haiku-5-5'); }
});

// A local model that is not there: the request is sent once more, and then the reply says what to check, at once,
// instead of after three tries as for a connection that broke off.
test('a local model that cannot be reached says so within about two seconds', async () => {
  await ui.page.click('#newChat');
  await ui.use('local', 'local-test-model');
  try {
    await ui.sl(() => { window.__sl.S.localUrl = 'http://localhost:9/v1'; window.__sl.saveSettings(); });
    const t0 = Date.now();
    await ui.say('say: Are you there?');
    await ui.page.waitForFunction(() => !!document.querySelector('.msg-assistant .msg-error'), null, { timeout: 10000 });
    const took = Date.now() - t0;
    const box = ui.page.locator('.msg-error-box').last();
    assert.match(await box.locator('.msg-error').innerText(), /^Could not connect to your local model at http:\/\/localhost:9\/v1\. Check that the server is running/);
    assert.deepEqual(await box.getByRole('button').allInnerTexts(), ['Check the local model']);
    const rows = ui.page.locator('.msg-assistant').last().locator('.step-row');
    assert.deepEqual([await rows.locator('.step-label').allTextContents(), await rows.locator('.step-sub').allTextContents()], [['The connection dropped, trying again'], ['after 0 s, attempt 2 of 3']]);      // in the folded box
    assert.ok(took < 3000, `it took ${took} ms`);
  } finally { await ui.use('anthropic', 'claude-haiku-5-5'); }
});

// The name of a chat comes in a request of its own, after the first reply. Another chat can be open by the time it
// comes, a private one as well: the tab of a private chat says just that, and never what was said in it.
test('the tab of a private chat stays private when the name of another chat comes in meanwhile', async () => {
  app.model.script(q => q.stream ? undefined : /^User message:\nsay: An ordinary question/.test(q.said) ? { text: 'Ordinary things' }
    : /^User message:\nsay: My secret plan/.test(q.said) ? { text: 'Secret plans' } : undefined);
  // Only the request that names the ordinary chat waits, until the private chat has its name as well.
  let go; const wait = new Promise(r => { go = r; });
  const held = async route => {
    const b = route.request().postData() || '';
    if (!/"stream":true/.test(b) && /An ordinary question/.test(b)) await wait;
    await route.continue().catch(() => {});
  };
  await ui.page.route('**/anthropic/v1/messages', held);
  try {
    await ui.page.click('#newChat');
    await ui.say('say: An ordinary question'); await ui.reply(/An ordinary question/);
    await ui.page.click('#newChat'); await ui.page.click('#privBtn');
    await ui.say('say: My secret plan for Tuesday'); await ui.reply(/My secret plan for Tuesday/);
    await ui.page.waitForFunction(() => document.getElementById('topTitle').textContent === 'Secret plans', null, { timeout: 15000 });
    assert.equal(await ui.page.title(), 'Private chat – Sleutel');
    go();
    await ui.page.locator('#chatList .chat-item', { hasText: 'Ordinary things' }).waitFor();
    assert.equal(await ui.page.title(), 'Private chat – Sleutel', 'the tab does not show what was said in the private chat');
    assert.equal(await ui.page.textContent('#topTitle'), 'Secret plans', 'the bar above the conversation still shows the private chat');
  } finally {
    go(); app.model.script(null); await ui.page.unroute('**/anthropic/v1/messages', held).catch(() => {});
    await ui.page.click('#newChat');
  }
});

// Whatever draws the conversation or the list again draws the title above it (paintTop of ui/thread.js), which is
// also what the tab shows. Here the edit box of a question in a private chat is closed with Esc, and another chat is
// renamed in the list while the private chat is open.
test('the tab of a private chat stays private when its conversation or the list is drawn again', async () => {
  app.model.script(q => !q.stream && /^User message:\nsay: Whisper this/.test(q.said) ? { text: 'Whispers' } : undefined);
  await ui.page.click('#newChat'); await ui.page.click('#privBtn');
  try {
    await ui.say('say: Whisper this'); await ui.reply(/Whisper this/);
    await ui.page.waitForFunction(() => document.getElementById('topTitle').textContent === 'Whispers', null, { timeout: 15000 });
    assert.equal(await ui.page.title(), 'Private chat – Sleutel');
    const q = ui.page.locator('.msg-user').last();
    await q.hover(); await q.getByRole('button', { name: 'Edit message' }).click();
    await ui.page.locator('.edit-box textarea').waitFor();
    await ui.page.keyboard.press('Escape');
    await ui.page.locator('.edit-box').waitFor({ state: 'detached' });
    assert.equal(await ui.page.title(), 'Private chat – Sleutel', 'after Esc in the edit box of its question');
    const row = ui.page.locator('#chatList .chat-item').first();
    await row.hover(); await row.locator('.chat-more').click(); await ui.page.waitForSelector('.menu');
    await ui.page.locator('.menu button', { hasText: /^Rename/ }).click();
    await ui.page.fill('.chat-rename', 'Renamed while private'); await ui.page.press('.chat-rename', 'Enter');
    await ui.page.locator('#chatList .chat-item', { hasText: 'Renamed while private' }).waitFor();
    assert.equal(await ui.page.title(), 'Private chat – Sleutel', 'after another chat was renamed in the list');
    assert.equal(await ui.page.textContent('#topTitle'), 'Whispers');
  } finally { app.model.script(null); await ui.page.click('#newChat'); }
});

// A model the service no longer offers, in each service's own words (IMPROVE4 errors-3): DeepSeek answers 400 'Model
// Not Exist', OpenRouter 400 '… is not a valid model ID' for a model taken into the menu from its catalog. Both are said
// as a model that is gone, with Choose a model; a 400 about a feature the model lacks stays in the service's words, and
// a 404 of OpenAI is said as before. All answers come from the pretend models.
test('a model the service no longer offers says to pick another, with Choose a model', async () => {
  const page = ui.page;
  const note = async () => {
    const box = page.locator('.msg-assistant').last();
    const text = await box.locator('.msg-error').innerText();
    const buttons = await box.locator('.msg-error-box').count() ? await box.locator('.msg-error-box').getByRole('button').allInnerTexts() : [];
    return [text, buttons];
  };
  const CASES = [
    ['deepseek', 'deepseek-v4-pro', { status: 400, message: 'Model Not Exist', type: 'invalid_request_error', code: 'invalid_request_error' },
      ['This model is not available for your key. Pick another model below the message box.', ['Choose a model']]],
    ['openrouter', 'moonshotai/kimi-k3.1-pro', { status: 400, message: 'moonshotai/kimi-k3.1-pro is not a valid model ID' },
      ['OpenRouter no longer offers this model. Pick another model below the message box; you can take it out of your menu in Settings › Models & keys.', ['Choose a model']]],
    // Changed on purpose by IMPROVE5 (note 13, errors-3): the 400 about a feature said the service's words alone; it names
    // the service and what to change, still without Choose a model.
    ['openai', 'gpt-6-sol', { status: 400, message: 'This model does not support image inputs.', type: 'invalid_request_error' },
      ['OpenAI refused this message (error 400): This model does not support image inputs. Change the message or remove an attachment, then choose Retry.', []]],
    ['openai', 'gpt-6-sol', { status: 404, message: 'The model `gpt-6-sol` does not exist or you do not have access to it.', type: 'invalid_request_error', code: 'model_not_found' },
      ['This model is not available for your key. Pick another model below the message box.', ['Choose a model']]],
  ];
  try {
    for (const [p, m, error, want] of CASES) {
      await ui.use(p, m);
      app.model.script(req => req.stream ? { error } : null);
      await page.click('#newChat');
      await ui.say('Hello there.');
      await ui.reply();
      assert.deepEqual(await note(), want, `${p}: ${error.message}`);
    }
  } finally { app.model.script(null); await ui.use('anthropic', 'claude-haiku-5-5'); await page.click('#newChat'); }
});

// The fix round of IMPROVE4 step 3. A 400 that names the model and then says that a parameter, a field or a feature of
// it is deprecated, retired or not found is about that feature, not about a model that is gone: it keeps the service's
// words and gets no Choose a model. The words that say a model is gone have to follow the model itself (its id at
// most in between). The texts are the shapes the services answer with, and shapes built to test the rule. Seen failing
// on pkg-improve4-3 at 2e4f3e0: an OpenAI 400 about the deprecated functions parameter said 'This model is not
// available for your key' with Choose a model.
test('a 400 about a parameter or a feature of the model keeps the service\'s words, never taken for a model that is gone', async () => {
  const page = ui.page;
  const GONE = [
    'Model Not Exist', 'moonshotai/kimi-k3.1-pro is not a valid model ID', 'anthropic/claude-2 is not a valid model ID',
    'The model `gpt-6.5-sol` does not exist or you do not have access to it.', 'The model `gpt-4-32k` does not exist or you do not have access to it.',
    'The model `text-davinci-003` has been deprecated, learn more here: https://platform.openai.com/docs/deprecations',
    'The model `mixtral-8x7b-32768` has been decommissioned and is no longer supported. Please refer to https://console.groq.com/docs/deprecations for a recommendation on which model to use instead.',
    'models/gemini-pro is not found for API version v1beta, or is not supported for generateContent. Call ListModels to see the list of available models and their supported methods.',
    'The model grok-beta does not exist or your team does not have access to it.', "The requested model 'gpt-5' does not exist.",
    'model "llama3" not found, try pulling it first', 'The model gpt-6.5 was decommissioned on 2026-01-01.', 'Unknown model: foo-1', 'No such model: bar',
    'The model x is no longer available.', 'This model is no longer available.', 'model: claude-3-opus-20240229 is retired', 'The model gemini-1.0 is retired.',
    'This model has been deprecated', 'Model not found', 'The model `llama-3` has been decommissioned and is no longer supported.',
  ];
  const FEATURE = [
    'model: claude-sonnet-5', 'model_not_found', 'This model does not support image inputs.', 'This model does not support tools.',
    "The 'temperature' parameter is deprecated for this model.", '`temperature` is deprecated for this model.',
    'Unsupported parameter: max_tokens is not supported with this model.', "Unsupported parameter: 'max_tokens' is not supported with this model. Use 'max_completion_tokens' instead.",
    "Unsupported value: 'temperature' does not support 0.2 with this model. Only the default (1) value is supported.",
    'This model does not support tools. The parameter x does not exist.', "This model's `functions` parameter is deprecated. Use `tools` instead.",
    'The model deepseek-flash does not support the parameter `top_k`, which is deprecated.', 'The model gpt-6 does not support tools; the functions field was retired.',
    'thinking.type.enabled is not supported for this model. Use thinking.type.adaptive.', 'This model does not support tool use. Tool x not found.',
    'The model gpt-5 does not support the functions parameter, which is deprecated; use tools instead.',
    "Model 'gpt-4o' does not support 'audio' output; the audio modality was retired for chat completions.",
    'model: claude-opus-4-7: budget_tokens is deprecated, use effort instead', 'The model returned no content: the tool call with id toolu_01 was not found.',
    "This model's maximum context length is 128000 tokens. However, your messages resulted in 130000 tokens.", 'Function calling is not enabled for models/gemini-1.0-pro-vision',
    "The model gpt-4o-mini does not support the 'reasoning_effort' parameter.",
    'Your organization must be verified to use the model `gpt-image-1`. Please go to: https://platform.openai.com/settings/organization/general and click on Verify Organization.',
    'No endpoints found matching your data policy (Free model publication). Configure: https://openrouter.ai/settings/privacy', "Previous response with id 'resp_abc' not found.",
  ];
  const wrong = await page.evaluate(async ([gone, feature]) => {
    const { modelGone } = await import('/app/chat/api.js');
    return [...gone.filter(m => !modelGone({ status: 400, message: m })).map(m => 'missed: ' + m),
      ...feature.filter(m => modelGone({ status: 400, message: m })).map(m => 'taken: ' + m)];
  }, [GONE, FEATURE]);
  assert.deepEqual(wrong, []);
  // As a person sees it: the service's words, and no Choose a model.
  try {
    await ui.use('openai', 'gpt-6-sol');
    app.model.script(req => req.stream ? { error: { status: 400, message: "This model's `functions` parameter is deprecated. Use `tools` instead.", type: 'invalid_request_error' } } : null);
    await page.click('#newChat');
    await ui.say('Hello there.');
    await ui.reply();
    const box = page.locator('.msg-assistant').last();
    // Changed on purpose by IMPROVE5 (note 13, errors-3): the service's words now follow who refused the message, with
    // what to change; they were the whole note.
    assert.equal(await box.locator('.msg-error').innerText(), "OpenAI refused this message (error 400): This model's `functions` parameter is deprecated. Use `tools` instead. Change the message or remove an attachment, then choose Retry.");
    assert.equal(await box.getByRole('button', { name: 'Choose a model' }).count(), 0);
  } finally { app.model.script(null); await ui.use('anthropic', 'claude-haiku-5-5'); await page.click('#newChat'); }
});

// IMPROVE5 note (13), errors-3 of the review of 1b71d6a: a 400 of a service about the message itself (a picture too large,
// a part it cannot read) says which service refused it and what to change, with the service's words; a 400 whose words
// name an MCP server says a connector could not be reached and where to check it. The 400s said before them stay as
// they are: a key, a model that is gone. No step button but Retry; under a reply that is no longer the last, the note
// says what went wrong without the advice to choose Retry. The service's name is the one Settings gives it (PROVIDERS).
// Seen failing before the cure: the note was the service's words alone ('messages.0.content.1.image.source.base64:
// image exceeds 5 MB maximum …', 'Connection error while communicating with MCP server'), which name neither who
// refused nor what to do (the probe errors/p4-service-400 of the review saw the same).
test('a 400 of a service says which service refused the message and what to change, or that a connector could not be reached', async () => {
  const page = ui.page;
  const note = async () => {
    const box = page.locator('.msg-assistant').last();
    const buttons = (await box.getByRole('button').allInnerTexts()).map(t => t.trim()).filter(t => /^(Retry|Check the key|Choose a model|Add your own key)$/.test(t));
    return [await box.locator('.msg-error').innerText(), buttons];
  };
  const PICTURE = 'messages.0.content.1.image.source.base64: image exceeds 5 MB maximum: 5400000 bytes > 5242880 bytes';
  await page.click('#newChat');
  await ui.say('fail: 400 ' + PICTURE); await ui.reply();
  assert.deepEqual(await note(), [`Anthropic refused this message (error 400): ${PICTURE}. Change the message or remove an attachment, then choose Retry.`, ['Retry']]);
  await ui.say('fail: 400 Connection error while communicating with MCP server'); await ui.reply();
  assert.deepEqual(await note(), ['Anthropic could not reach a connector. Check its address in Settings › Tools › Connectors, or turn it off, then choose Retry. (Connection error while communicating with MCP server)', ['Retry']]);
  // Under a reply that is no longer the last: what went wrong, without the advice to choose Retry.
  assert.deepEqual(await page.$$eval('.msg-assistant .msg-error', ms => ms.map(m => m.textContent)), [
    `Anthropic refused this message (error 400): ${PICTURE}. Change the message or remove an attachment.`,
    'Anthropic could not reach a connector. Check its address in Settings › Tools › Connectors, or turn it off, then choose Retry. (Connection error while communicating with MCP server)']);
  try {
    await ui.use('openai', 'gpt-6-sol');
    const CASES = [
      [{ status: 400, type: 'invalid_request_error', message: "Invalid 'messages[1].content[0].image_url.url'. Expected a base64-encoded data URL with an image MIME type." },
        ["OpenAI refused this message (error 400): Invalid 'messages[1].content[0].image_url.url'. Expected a base64-encoded data URL with an image MIME type. Change the message or remove an attachment, then choose Retry.", ['Retry']]],
      [{ status: 400, type: 'invalid_request_error', message: 'Error in MCP server "files": the server could not be reached.' },
        ['OpenAI could not reach a connector. Check its address in Settings › Tools › Connectors, or turn it off, then choose Retry. (Error in MCP server "files": the server could not be reached.)', ['Retry']]],
      // The 400s said before it stay as they are: a key, and a model that is gone.
      [{ status: 400, type: 'invalid_request_error', message: 'Incorrect API key provided.' }, ['The OpenAI key was rejected. Check the key in Settings.', ['Check the key', 'Retry']]],
      [{ status: 400, type: 'invalid_request_error', message: 'The model `gpt-4-32k` does not exist or you do not have access to it.' },
        ['This model is not available for your key. Pick another model below the message box.', ['Choose a model', 'Retry']]],
    ];
    for (const [error, want] of CASES) {
      app.model.script(req => req.stream ? { error } : null);
      await page.click('#newChat');
      await ui.say('Hello there.');
      await ui.reply();
      assert.deepEqual(await note(), want, error.message);
    }
  } finally { app.model.script(null); await ui.use('anthropic', 'claude-haiku-5-5'); await page.click('#newChat'); }
});

// IMPROVE5 step 3, the fix round of note (13) (errors-3 of the review of 1b71d6a, as the person checker found it): a 400 of
// a service about the account, not the message (Gemini that does not serve the place the person is in, OpenAI's billing
// hard limit), says to check that account, with the service's words, never to change the message or remove an
// attachment; Retry is all there is. Seen failing before the cure: 'Gemini refused this message (error 400): User
// location is not supported for the API use. Change the message or remove an attachment, then choose Retry.' and the
// same for OpenAI's billing limit (the probe own-c of the person checker saw the same).
test('a 400 about the account says to check the account, never to change the message', async () => {
  const page = ui.page;
  const note = async () => {
    const box = page.locator('.msg-assistant').last();
    const buttons = (await box.getByRole('button').allInnerTexts()).map(t => t.trim()).filter(t => /^(Retry|Check the key|Choose a model|Add your own key)$/.test(t));
    return [await box.locator('.msg-error').innerText(), buttons];
  };
  const CASES = [
    ['gemini', 'gemini-3.8-flash', { status: 400, type: 'FAILED_PRECONDITION', message: 'User location is not supported for the API use.' },
      'Gemini refused this for your account (error 400): User location is not supported for the API use. Check your Gemini account, then choose Retry.'],
    ['openai', 'gpt-6-sol', { status: 400, type: 'invalid_request_error', code: 'billing_hard_limit_reached', message: 'Billing hard limit has been reached' },
      'OpenAI refused this for your account (error 400): Billing hard limit has been reached. Check your OpenAI account, then choose Retry.'],
  ];
  try {
    for (const [p, model, error, want] of CASES) {
      await ui.use(p, model);
      app.model.script(req => req.stream ? { error } : null);
      await page.click('#newChat');
      await ui.say('Hello there.');
      await ui.reply();
      assert.deepEqual(await note(), [want, ['Retry']], p);
    }
  } finally { app.model.script(null); await ui.use('anthropic', 'claude-haiku-5-5'); await page.click('#newChat'); }
});

test('the page logged no errors', () => { assert.deepEqual(ui.errors.filter(e => !/Failed to load resource|ERR_CONNECTION_REFUSED/.test(e)), []); });
