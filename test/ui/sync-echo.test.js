'use strict';
// What a page of Release 1 gets back of what it sent itself: nothing but a note that it is its own (SYNC-DESIGN 3.3,
// 5.12: no echo). With a Sleutel of its own (see lib.js), of this checkout or of the one SYNC_REPO names:
//   SLEUTEL_RUNNER_URL=http://127.0.0.1:18790 SLEUTEL_RUNNER_TOKEN=test node --test test/ui/sync-echo.test.js
//
// Seen failing against OLD (SYNC_REPO=$S/sync-page-old, today's page and server, step E1):
//   'own-push-echo: after a send the next round brings no content back' failed with "the rounds after the send brought
//   72,894 bytes back: [36239,45,36565,45]": today's server hands this device's own chat (about 36 KB with its settings)
//   back in the pull after each push of it.
// Seen failing against OLD (step E1b), each test once with SYNC_REPO set as above:
//   'sync-echo-redraw: an open edit box and a text selection survive 30 seconds of rounds' failed with "selected: 0" for
//   "selected: 574": the first pull after the push brought this device's own upload back and drew the thread anew, so
//   the selection of the answer was gone. The edit box and its text were kept there too (topbar-canvas, in solid).
//   'a round with nothing new emits no data-changed' failed with ['no argument'] for []: today's page told the screen
//   of its own upload as news, once, without saying which chat.
//   'a chat replaced by another device's copy keeps its place in the sidebar and its scroll position' failed with
//   'no argument' for ['echo-long-chat']: the news did not say which chat came. The place in the sidebar and in the list
//   of chats and the scroll position held on OLD too, so those parts are a guard.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { stack, open, done, sleep } = require('./lib');
const probe = require('./sync-probe');

let app, ui, page;
before(async () => { app = await stack({ repo: probe.repoUnderTest() }); ui = await open(app); page = ui.page; });
after(async () => { if (ui) await ui.close(); if (app) await app.stop(); await done(); });

async function until(what, fn, ms = 30000) {
  for (const end = Date.now() + ms; ;) { if (await fn()) return; if (Date.now() > end) throw new Error('waited for ' + what); await sleep(150); }
}
// A chat of 40 questions and answers, about 30 KB as it travels: its echo would not go unnoticed.
const ID = 'echo-long-chat';
function longChat() {
  const messages = [];
  for (let i = 0; i < 40; i++) {
    messages.push({ role: 'user', content: [{ type: 'text', text: 'Question ' + i }] },
      { role: 'assistant', content: [{ type: 'text', text: ('Answer ' + i + '. ').repeat(60) }], provider: 'anthropic', model: 'claude-haiku-5-5' });
  }
  return { id: ID, title: 'Long chat', pinned: false, createdAt: Date.now(), updatedAt: Date.now(), titled: true, messages };
}
const texts = c => (c ? c.messages : []).map(m => (m.content || []).map(b => b.text || '').join(''));

test('own-push-echo: after a send the next round brings no content back', async t => {
  await ui.sl(c => { const sl = window.__sl; sl.app.chats.unshift(c); sl.saveChats(); sl.renderAll(); }, longChat());
  await until('the chat on the server', async () => { await ui.sl(() => window.__sl.sync.push()); return !!await probe.chatOnServer(app, ID); });

  // A short question in it, and its answer: the chat (and the settings, which count the cost) go up. From here on what
  // the server sends is counted: the rounds that send them, and two rounds after the server has them.
  await ui.sl(id => window.__sl.openChat(id), ID);
  const sizes = [], reading = [];
  const count = r => { if (/\/api\/sync\b/.test(r.url())) reading.push(r.body().then(b => sizes.push(b.length), () => {})); };
  page.on('response', count);
  try {
    await ui.say('say: Noted, thanks.'); await ui.reply(/Noted, thanks/);
    await until('the answer on the server', async () => {
      await ui.sl(() => window.__sl.sync.push());
      return texts(await probe.chatOnServer(app, ID)).includes('Noted, thanks.');
    });
    // The chat this page holds stays the object it was.
    await ui.sl(id => { window.__held = window.__sl.app.chats.find(c => c.id === id); }, ID);
    for (let i = 0; i < 2; i++) { await ui.sl(() => window.__sl.sync.pull()); await sleep(300); }
    await Promise.all(reading);
  } finally { page.off('response', count); }
  const total = sizes.reduce((n, x) => n + x, 0);
  t.diagnostic(`the sizes of the /api/sync answers from the send on: ${JSON.stringify(sizes)}`);
  assert.ok(sizes.length >= 2, `the rounds asked the server: ${sizes.length} answers`);
  assert.ok(total < 4096, `the rounds after the send brought ${total.toLocaleString('en-US')} bytes back: ${JSON.stringify(sizes)}`);
  assert.equal(await ui.sl(id => window.__sl.app.chats.find(c => c.id === id) === window.__held, ID), true, 'the chat here is the object it was');
  assert.ok(texts(await ui.sl(id => window.__sl.app.chats.find(c => c.id === id), ID)).includes('Noted, thanks.'), 'and it holds the answer');
});

// What the page heard of 'data-changed' (core/events.js, the module the page runs), from the moment this is called: the
// first argument of each.
const listen = () => page.evaluate(async () => {
  const { on } = await import('/app/core/events.js');
  if (window.__offNews) window.__offNews();
  window.__news = []; window.__offNews = on('data-changed', (...args) => window.__news.push(args.length ? args[0] : 'no argument'));
});
const heard = () => page.evaluate(() => window.__news);
// The thread as the rounds leave it: what an open edit box holds (null: there is none) and how much text is selected.
const kept = () => page.evaluate(() => {
  const ta = document.querySelector('#thread > .edit-box textarea');
  return { typed: ta ? ta.value : null, selected: String(getSelection()).length };
});

test('sync-echo-redraw: an open edit box and a text selection survive 30 seconds of rounds', async () => {
  await ui.sl(id => window.__sl.openChat(id), ID);
  await ui.say('say: Selected here. ' + 'Lorem ipsum dolor sit amet. '.repeat(20)); await ui.reply(/Selected here/);
  await until('the answer on the server', async () => {
    await ui.sl(() => window.__sl.sync.push());
    return texts(await probe.chatOnServer(app, ID)).some(t => t.startsWith('Selected here'));
  });
  // The first question is being edited, and the last answer is selected, to be copied (agents/3: t5-editbox, t6-scroll).
  await page.locator('#thread .msg-user').first().getByRole('button', { name: 'Edit message' }).click();
  await page.fill('#thread > .edit-box textarea', 'my carefully rewritten question, half typed');
  await page.evaluate(() => {
    const p = [...document.querySelectorAll('#thread .msg-assistant .prose')].pop(), r = document.createRange(), s = getSelection();
    r.selectNodeContents(p); s.removeAllRanges(); s.addRange(r);
  });
  const before = await kept();
  assert.equal(before.typed, 'my carefully rewritten question, half typed');
  assert.ok(before.selected > 500, `the answer is selected: ${before.selected} characters`);
  // Half a minute of rounds, a pull and a push every few seconds: today's page took its own upload back in the first one
  // and drew the thread again.
  for (const end = Date.now() + 30000; Date.now() < end;) {
    await ui.sl(() => window.__sl.sync.pull()); await sleep(1500);
    await ui.sl(() => window.__sl.sync.push()); await sleep(1500);
  }
  assert.deepEqual(await kept(), before, 'the box keeps what was typed, and the selection stays');
  await page.press('#thread > .edit-box textarea', 'Escape');
  assert.equal((await kept()).typed, null);
});

test('a round with nothing new emits no data-changed', async () => {
  await listen();
  // A change made here goes up; the rounds after that bring nothing another device wrote.
  await ui.sl(id => { const c = window.__sl.app.chats.find(x => x.id === id); c.title = 'Long chat, renamed here'; window.__sl.saveChats(); }, ID);
  await until('the new name on the server', async () => {
    await ui.sl(() => window.__sl.sync.push());
    const c = await probe.chatOnServer(app, ID);
    return !!c && c.title === 'Long chat, renamed here';
  });
  for (let i = 0; i < 3; i++) { await ui.sl(async () => { await window.__sl.sync.pull(); await window.__sl.sync.push(); }); await sleep(300); }
  assert.deepEqual(await heard(), [], 'the screen heard of no change');
});

// Two small chats around the long one, which another device then renames: the sidebar lists the chats by their last
// change (updatedAt), newest first, so one is a minute newer and one a minute older.
const small = (id, title, updatedAt) => ({ id, title, pinned: false, createdAt: updatedAt, updatedAt, titled: true,
  messages: [{ role: 'user', content: [{ type: 'text', text: 'Hello from ' + title }] }] });
const ABOVE = 'echo-chat-above', BELOW = 'echo-chat-below';
// The chats of the sidebar, top to bottom, by id.
const rows = () => page.evaluate(() => [...document.querySelectorAll('#chatList .chat-link[data-key^="chat:"]')].map(b => b.dataset.key.slice(5)));
const scrollTop = () => page.evaluate(() => document.getElementById('scroll').scrollTop);

test('a chat replaced by another device\'s copy keeps its place in the sidebar and its scroll position', async () => {
  const last = await ui.sl(id => window.__sl.app.chats.find(c => c.id === id).updatedAt, ID);
  await ui.sl(([a, b]) => { const sl = window.__sl; sl.app.chats.unshift(a); sl.app.chats.push(b); sl.saveChats(); sl.renderAll(); },
    [small(ABOVE, 'Above', last + 60000), small(BELOW, 'Below', last - 60000)]);
  await until('the three chats on the server', async () => {
    await ui.sl(() => window.__sl.sync.push());
    return !!(await probe.chatOnServer(app, ABOVE)) && !!(await probe.chatOnServer(app, BELOW));
  });
  await ui.sl(id => window.__sl.openChat(id), ID);
  await page.evaluate(() => { const s = document.getElementById('scroll'); s.scrollTop = Math.round((s.scrollHeight - s.clientHeight) / 2); });
  await sleep(300);
  const place = await rows(), at = await ui.sl(id => window.__sl.app.chats.findIndex(c => c.id === id), ID), top = await scrollTop();
  assert.ok(place.indexOf(ABOVE) < place.indexOf(ID) && place.indexOf(ID) < place.indexOf(BELOW), `the sidebar: ${place.join(', ')}`);
  assert.ok(top > 200, `the thread is scrolled to its middle: ${top}`);
  await ui.sl(id => { window.__held = window.__sl.app.chats.find(c => c.id === id); }, ID);

  // The phone renames it. The page takes the phone's copy in its place: the same row, the same place in the list of
  // chats (the object is new), and the thread drawn again where it was read.
  await listen();
  await probe.asDevice(app, 'phone').editChat(ID, c => { c.title = 'Renamed on the phone'; });
  await until('the phone\'s name here', async () => {
    await ui.sl(() => window.__sl.sync.pull());
    return (await page.textContent('#topTitle')) === 'Renamed on the phone';
  });
  await sleep(300);
  assert.deepEqual(await rows(), place, 'every chat keeps its place in the sidebar');
  assert.equal(await page.textContent(`#chatList [data-key="chat:${ID}"]`), 'Renamed on the phone');
  assert.equal(await ui.sl(id => window.__sl.app.chats.findIndex(c => c.id === id), ID), at, 'and its place in the list of chats');
  assert.equal(await ui.sl(id => window.__sl.app.chats.find(c => c.id === id) !== window.__held, ID), true, 'it is the phone\'s copy');
  assert.ok(Math.abs((await scrollTop()) - top) <= 2, `the thread stays where it was read: ${top}, now ${await scrollTop()}`);
  assert.deepEqual(await heard(), [[ID]], 'the screen heard once, of that chat');

  // The phone deletes the chat below: the screen hears of it by its id.
  await listen();
  await probe.asDevice(app, 'phone').del(BELOW);
  await until('the delete here', async () => {
    await ui.sl(() => window.__sl.sync.pull());
    return !(await rows()).includes(BELOW);
  });
  assert.deepEqual(await rows(), place.filter(id => id !== BELOW));
  assert.deepEqual(await heard(), [[BELOW]], 'the screen heard once, of the chat that went');
});
