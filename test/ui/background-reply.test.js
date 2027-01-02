'use strict';
// IMPROVE5 note 19 (ideas-1 of the review of 1b71d6a): a reply is written in its own chat. While a reply is being
// written in chat A and the person works in chat B, Send of B is Send message, and Send, Enter and Esc in B never stop
// the reply of A: the message of B is not sent, and a toast says where the reply is being written, with 'Open it'. Its
// row in the list says 'Writing…' while it is written. In A itself Send is Stop reply and Esc stops it, as before. With a
// Sleutel of its own (see lib.js), on the shared runner as the other browser tests:
//   SLEUTEL_RUNNER_URL=... SLEUTEL_RUNNER_TOKEN=... node --test --test-concurrency=1 test/ui/background-reply.test.js
// Seen failing at 018f304: in B the button was 'Stop reply' and a click on it, Enter or Esc stopped the reply of A (the
// probe verify2/v-background of the review: {"send":"Stop reply", ... "aStopped":true}).
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { stack, open, done, sleep } = require('./lib');

let app, ui, page;
before(async () => {
  app = await stack(); ui = await open(app); page = ui.page;
  // A reply long enough to work in another chat meanwhile: 10,000 characters in pieces of 48, 60 ms apart (about 12 s).
  app.model.script(req => req.stream && /long reply please/.test(req.said || '') ? { text: 'word '.repeat(2000), pace: 60 } : undefined);
});
after(async () => { if (ui) await ui.close(); if (app) await app.stop(); await done(); });

const TOLD = title => `A reply is being written in “${title}”. Send this once it is done.`;
// The state of the page: which chat is open, the name of Send, whether a reply is written and into which chat, the last
// message of A, the box, its chips and the files it holds, and the toast.
const stateOf = (aId, bId) => page.evaluate(([aId, bId]) => {
  const sl = window.__sl, a = sl.chats.find(c => c.id === aId), b = sl.chats.find(c => c.id === bId), last = a.messages[a.messages.length - 1];
  const t = document.getElementById('toast');
  return { open: sl.app.currentId === bId ? 'B' : sl.app.currentId === aId ? 'A' : String(sl.app.currentId), send: document.getElementById('send').getAttribute('aria-label'),
    writing: sl.app.streaming ? (sl.app.streaming.chatId === aId ? 'A' : 'other') : '', aStopped: !!last.stopped, aPending: !!last.pending, msgsB: b.messages.length,
    box: document.getElementById('input').value, chips: [...document.querySelectorAll('#chips .chip')].map(c => c.textContent.replace(/\s+/g, ' ').trim()),
    files: sl.app.pendingFiles.length, toast: t && t.classList.contains('is-on') ? t.querySelector('.toast-text') ? t.querySelector('.toast-text').textContent : t.textContent : '' };
}, [aId, bId]);
const rowOf = id => page.evaluate(id => { const l = [...document.querySelectorAll('#chatList .chat-link')].find(x => x.dataset.key === 'chat:' + id);
  return l ? { writing: [...l.querySelectorAll('.chat-writing')].map(s => s.textContent), waits: l.querySelectorAll('.chat-wait:not(.chat-writing)').length, row: l.closest('.chat-item').className } : null; }, id);
const clearToast = () => page.evaluate(() => { const t = document.getElementById('toast'); t.classList.remove('is-on'); });

// B is a chat with one answer; A gets the long reply. B is opened as a person does: with a click on its row.
async function setup() {
  await ui.sl(() => window.__sl.newChat());
  await ui.use('anthropic', 'claude-sonnet-5');
  await ui.say('say: the first answer in chat B');
  await ui.reply(/first answer in chat B/);
  const bId = await ui.sl(() => window.__sl.app.currentId);
  await ui.sl(() => window.__sl.newChat());
  await ui.say('long reply please');
  await page.waitForFunction(() => !!window.__sl.app.streaming, null, { timeout: 10000 });
  const aId = await ui.sl(() => window.__sl.app.currentId);
  await page.locator(`#chatList .chat-link[data-key="chat:${bId}"]`).click();
  await page.waitForFunction(id => window.__sl.app.currentId === id, bId);
  return { aId, bId };
}

test('in another chat Send, Enter and Esc leave a reply that is being written alone, and say where it is written', async () => {
  const { aId, bId } = await setup();
  const title = await ui.sl(id => window.__sl.chats.find(c => c.id === id).title, aId);
  const row = await rowOf(aId);
  assert.deepEqual([row.writing, row.waits], [['Writing…'], 0], 'the row of A says that its reply is being written');
  assert.match(row.row, /\bis-writing\b/);
  assert.deepEqual((await rowOf(bId)).writing, [], 'the row of B says nothing');
  // A question of B, with a file: Send is Send message, not Stop reply.
  await page.fill('#input', 'another question for chat B');
  await page.setInputFiles('#file', { name: 'notes.txt', mimeType: 'text/plain', buffer: Buffer.from('Notes for chat B.') });
  await page.waitForFunction(() => document.querySelectorAll('#chips .chip').length === 1);
  const was = await stateOf(aId, bId);
  assert.deepEqual([was.open, was.send, was.writing, was.aStopped, was.box, was.chips, was.files], ['B', 'Send message', 'A', false, 'another question for chat B', ['notes.txt'], 1]);
  assert.equal(await page.getAttribute('#send', 'aria-disabled'), null, 'Send can be pressed');
  const same = s => [s.open, s.writing, s.aStopped, s.msgsB, s.box, s.chips, s.files];
  // A click on Send: nothing goes, A goes on, and the toast says where the reply is being written.
  await page.click('#send');
  await page.waitForFunction(() => document.getElementById('toast').classList.contains('is-on'));
  let now = await stateOf(aId, bId);
  assert.deepEqual(same(now), same(was), 'the click stopped nothing and sent nothing');
  assert.equal(now.toast, TOLD(title));
  assert.equal(await page.locator('#toast button', { hasText: 'Open it' }).count(), 1, 'with Open it');
  // Enter in the box: the same.
  await clearToast();
  await page.focus('#input'); await page.keyboard.press('Enter');
  await page.waitForFunction(() => document.getElementById('toast').classList.contains('is-on'));
  now = await stateOf(aId, bId);
  assert.deepEqual(same(now), same(was), 'Enter stopped nothing and sent nothing');
  assert.equal(now.toast, TOLD(title));
  // Esc in the box: it stops nothing.
  await clearToast();
  await page.focus('#input'); await page.keyboard.press('Escape');
  await sleep(500);
  now = await stateOf(aId, bId);
  assert.deepEqual(same(now), same(was), 'Esc stopped nothing');
  assert.equal(now.send, 'Send message');
  // The draft of B is as it was: B opened again after A still holds the question and its file.
  assert.ok((await ui.sl(id => window.__sl.chats.find(c => c.id === id).messages.slice(-1)[0].pending, aId)), 'A is still being written');
  // Open it opens A, where Send is Stop reply.
  await page.click('#send');
  await page.locator('#toast button', { hasText: 'Open it' }).click();
  await page.waitForFunction(id => window.__sl.app.currentId === id, aId);
  now = await stateOf(aId, bId);
  assert.deepEqual([now.open, now.send, now.writing, now.aStopped], ['A', 'Stop reply', 'A', false]);
  // Back in B the box and the file are there still.
  await page.locator(`#chatList .chat-link[data-key="chat:${bId}"]`).click();
  await page.waitForFunction(id => window.__sl.app.currentId === id, bId);
  now = await stateOf(aId, bId);
  assert.deepEqual([now.box, now.chips, now.files], ['another question for chat B', ['notes.txt'], 1], 'the draft of B stayed');
  // The reply ends whole; the row no longer says Writing…, and the question of B goes now.
  await page.waitForFunction(() => !window.__sl.app.streaming, null, { timeout: 60000 });
  now = await stateOf(aId, bId);
  assert.deepEqual([now.aStopped, now.aPending], [false, false], 'A ended by itself');
  assert.equal(await ui.sl(id => window.__sl.chats.find(c => c.id === id).messages.slice(-1)[0].content[0].text.length, aId), 10000, 'the whole reply');
  assert.deepEqual((await rowOf(aId)).writing, [], 'no Writing… once it is done');
  await page.click('#send');
  await ui.reply();
  assert.equal(await ui.sl(id => window.__sl.chats.find(c => c.id === id).messages.length, bId), 4, 'the question of B went once the reply was done');
});

test('in the chat that is being written Send is Stop reply, and Esc stops it, as before', async () => {
  await ui.sl(() => window.__sl.newChat());
  await ui.say('long reply please');
  await page.waitForFunction(() => !!window.__sl.app.streaming, null, { timeout: 10000 });
  const id = await ui.sl(() => window.__sl.app.currentId);
  assert.equal(await page.getAttribute('#send', 'aria-label'), 'Stop reply');
  assert.deepEqual((await rowOf(id)).writing, ['Writing…']);
  await page.focus('#input'); await page.keyboard.press('Escape');
  await page.waitForFunction(() => !window.__sl.app.streaming, null, { timeout: 10000 });
  assert.equal(await ui.sl(id => !!window.__sl.chats.find(c => c.id === id).messages.slice(-1)[0].stopped, id), true, 'Esc stopped it');
  // Send while it is written stops it too.
  await ui.say('long reply please');
  await page.waitForFunction(() => !!window.__sl.app.streaming, null, { timeout: 10000 });
  await page.click('#send');
  await page.waitForFunction(() => !window.__sl.app.streaming, null, { timeout: 10000 });
  assert.equal(await ui.sl(id => !!window.__sl.chats.find(c => c.id === id).messages.slice(-1)[0].stopped, id), true, 'Stop reply stopped it');
  assert.deepEqual((await rowOf(id)).writing, []);
  assert.deepEqual(ui.errors.filter(e => !/Failed to load resource/.test(e)), []);
});
