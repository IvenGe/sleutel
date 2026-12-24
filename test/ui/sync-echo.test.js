'use strict';
// What a page of Release 1 gets back of what it sent itself: nothing but a note that it is its own (SYNC-DESIGN 3.3,
// 5.12: no echo). With a Sleutel of its own (see lib.js), of this checkout or of the one SYNC_REPO names:
//   SLEUTEL_RUNNER_URL=http://127.0.0.1:18790 SLEUTEL_RUNNER_TOKEN=test node --test test/ui/sync-echo.test.js
//
// Seen failing against OLD (SYNC_REPO=$S/sync-page-old, today's page and server, step E1):
//   'own-push-echo: after a send the next round brings no content back' failed with "the rounds after the send brought
//   72,894 bytes back: [36239,45,36565,45]": today's server hands this device's own chat (about 36 KB with its settings)
//   back in the pull after each push of it.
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
