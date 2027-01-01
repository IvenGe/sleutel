'use strict';
// IMPROVE4 note 17 (gui-1): what a screen reader is told. The thread was a polite live region (index.html #thread
// aria-live), so every time a chat was opened, or the thread was drawn again, the whole chat was read out. The thread is
// no live region now (aria-busy stays, as chat/send.js and features/plan.js set it), and the end of a reply in the open
// chat is said in #replyNews, the status line outside the thread: 'Reply finished: ' and the start of the reply as drawn,
// 'Reply stopped.' after a Stop, 'Reply failed. ' and the words of the error. A reply in a chat that is not open says
// nothing; the news of steps and of the question of a command use the same line as before (agents-live.test.js,
// sandbox-chat.test.js). With a Sleutel of its own (see lib.js), on the shared runner as the other browser tests:
//   SLEUTEL_RUNNER_URL=... SLEUTEL_RUNNER_TOKEN=... node --test --test-concurrency=1 test/ui/reader-news.test.js
// Seen failing at the base (569a6c8): opening a chat of 20 long answers put about 16,000 characters into a live region
// (the probe gui/z18-live of the review of 0cd4726), and the end of a reply left #replyNews as it was.
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { stack, open, done, sleep } = require('./lib');

let app, ui, page;
before(async () => {
  app = await stack();
  ui = await open(app, { viewport: { width: 1280, height: 800 } }); page = ui.page;
  await ui.use('anthropic', 'claude-haiku-5-5');
  await ui.sl(() => { const S = window.__sl.S; S.autoTitle = false; window.__sl.saveSettings(); });
});
after(async () => { if (ui) await ui.close(); if (app) await app.stop(); await done(); });
beforeEach(async () => { await page.keyboard.press('Escape'); });

/* ================= what the tests share ================= */

async function until(what, see, ms = 20000) {
  for (const end = Date.now() + ms; ;) { const v = await see(); if (v) return v; if (Date.now() > end) throw new Error(`waited ${ms / 1000} s for ${what}`); await sleep(100); }
}
// A chat put in the page as if it had been stored; its replies are Claude Haiku's. Gives its id.
const put = (title, pairs) => ui.sl(([title, pairs]) => {
  const sl = window.__sl, at = Date.now(), id = 'rn' + Math.random().toString(36).slice(2, 8) + at.toString(36);
  sl.chats.push({ id, title, titled: true, createdAt: at, updatedAt: at, messages: pairs.flatMap(([q, a]) => [{ role: 'user', content: [{ type: 'text', text: q }] },
    { role: 'assistant', content: [{ type: 'text', text: a }], provider: 'anthropic', model: 'claude-haiku-5-5' }]) });
  sl.saveChats(); sl.renderAll();
  return id;
}, [title, pairs]);
// Counts, from now on, the characters put into any live region of the page but the toast: what a screen reader would
// read out by itself. take() gives the count so far and starts again from nothing.
const LIVE = '[aria-live]:not([aria-live="off"]), [role="log"], [role="status"], [role="alert"]';
const watch = () => page.evaluate(LIVE => {
  window.__said = 0;
  const live = n => { const e = n && (n.nodeType === 1 ? n : n.parentElement); const r = e && e.closest(LIVE); return !!r && !r.closest('#toast'); };
  if (window.__liveWatch) window.__liveWatch.disconnect();
  window.__liveWatch = new MutationObserver(list => {
    for (const m of list) {
      if (m.type === 'characterData') { if (live(m.target)) window.__said += (m.target.data || '').length; continue; }
      for (const n of m.addedNodes) {
        if (live(n)) window.__said += (n.textContent || '').length;
        // a node that holds a live region of its own (a part drawn whole)
        else if (n.nodeType === 1) for (const r of n.querySelectorAll(LIVE)) if (!r.closest('#toast')) window.__said += (r.textContent || '').length;
      }
    }
  });
  window.__liveWatch.observe(document.body, { childList: true, subtree: true, characterData: true });
}, LIVE);
const take = () => page.evaluate(() => { const n = window.__said; window.__said = 0; return n; });
const news = () => page.locator('#replyNews').textContent();
const quiet = () => page.evaluate(() => { document.getElementById('replyNews').textContent = ''; });
const streaming = () => ui.sl(() => !!window.__sl.app.streaming);
// Sends a message in the open chat and waits until its own reply has ended (not the one before it).
async function ask(text, re) {
  const n = await page.locator('.msg-assistant').count();
  await ui.say(text);
  await page.waitForFunction(n => document.querySelectorAll('.msg-assistant').length > n, n);
  return ui.reply(re);
}

/* ================= the thread is no live region ================= */

test('opening a long chat, from the list or Ctrl+K, and a new look tell a screen reader almost nothing', async () => {
  const long = Array.from({ length: 20 }, (_, i) => [`Question number ${i} about the garden`, `Answer ${i}: ` + 'Plant the roses in spring and water them often. '.repeat(16)]);
  const a = await put('Garden plans', long), b = await put('Short chat', [['hi', 'hello there']]);
  await ui.sl(id => window.__sl.openChat(id), b); await sleep(500);
  assert.equal(await page.evaluate(() => document.getElementById('thread').hasAttribute('aria-live')), false, 'the thread is no live region');
  assert.equal(await page.evaluate(() => document.getElementById('thread').getAttribute('aria-busy')), 'false', 'aria-busy stays');
  await watch();
  // from the list
  await page.locator('#chatList .chat-link', { hasText: 'Garden plans' }).first().click();
  await until('the long chat drawn', () => page.evaluate(() => document.getElementById('thread').textContent.length > 10000));
  await sleep(600);
  const fromList = await take();
  assert.ok(fromList < 200, `opening from the list put ${fromList} characters into a live region`);
  // with Ctrl+K, to the short one and back
  for (const title of ['Short chat', 'Garden plans']) {
    await page.keyboard.press('Control+k'); await page.waitForSelector('#palette[open]');
    await page.keyboard.type(title); await sleep(300); await page.keyboard.press('Enter');
    await until(`${title} open`, () => page.evaluate(t => !document.querySelector('#palette[open]') && document.getElementById('topTitle').textContent.includes(t), title));
    await sleep(600);
    const n = await take();
    assert.ok(n < 200, `opening ${title} with Ctrl+K put ${n} characters into a live region`);
  }
  // a change of the look, which draws the thread again
  await ui.sl(() => { const sl = window.__sl; sl.S.theme = sl.S.theme === 'light' ? 'dark' : 'light'; document.documentElement.dataset.theme = sl.S.theme; sl.saveSettings(); sl.renderAll(); });
  await ui.sl(async () => (await import('/app/ui/thread.js')).renderThread());     // drawn whole: renderAll keeps a message that did not change
  await sleep(600);
  const redrawn = await take();
  assert.ok(redrawn < 200, `drawing the thread again put ${redrawn} characters into a live region`);
  assert.equal(await ui.sl(id => window.__sl.app.currentId, a), a);
});

/* ================= the end of a reply is said ================= */

test('the end of a reply in the open chat is said in the status line: finished, with its start, stopped or failed', async () => {
  await page.click('#newChat');
  await quiet();
  await ask('say: hello', /hello/);
  await until('the news of the end', async () => (await news()) === 'Reply finished: hello');
  // a long reply: its first 300 characters, spaces joined, and … after them
  const words = Array.from({ length: 80 }, (_, i) => `word${i}`).join('   ');
  await ask('say: ' + words, /word79/);
  const joined = words.replace(/\s+/g, ' ');
  await until('the news of a long reply', async () => (await news()) === 'Reply finished: ' + joined.slice(0, 300).trimEnd() + '…');
  // stopped
  await quiet();
  await ui.say('slow: ' + Array.from({ length: 60 }, (_, i) => `piece${i}`).join(' '));
  await until('the reply under way', async () => /piece1/.test(await ui.last()));
  await page.click('#send');                                   // Stop reply
  await until('the reply stopped', async () => !(await streaming()));
  await until('the news of a Stop', async () => (await news()) === 'Reply stopped.');
  // failed: the words of the error as the note under the reply says them
  await quiet();
  await ui.say('fail: 400 The pretend model was told to fail this one.');
  await until('the reply failed', async () => !(await streaming()) && await page.locator('.msg-assistant .msg-error').count() > 0);
  const said = await page.locator('.msg-assistant .msg-error').last().textContent();
  await until('the news of a failure', async () => (await news()) === 'Reply failed. ' + said);
  assert.ok(said.length > 10, said);
});

test('a reply that ends in a chat that is not open says nothing; the same words said twice are said again', async () => {
  const other = await put('Elsewhere', [['earlier', 'before']]);
  await page.click('#newChat');
  await ui.say('slow: ' + Array.from({ length: 30 }, (_, i) => `bit${i}`).join(' '));
  await until('the reply under way', async () => /bit1/.test(await ui.last()));
  await quiet();
  await ui.sl(id => window.__sl.openChat(id), other);
  await until('the reply ended in the chat left', async () => !(await streaming()), 30000);
  await sleep(300);
  assert.equal(await news(), '', 'nothing is said of a reply in a chat that is not open');
  // The same reply twice in a row: the second is told as well (the line is emptied first).
  await page.click('#newChat');
  await ask('say: twice', /twice/);
  await until('the first news', async () => (await news()) === 'Reply finished: twice');
  await page.evaluate(() => { const l = document.getElementById('replyNews'); window.__told = []; new MutationObserver(() => window.__told.push(l.textContent)).observe(l, { childList: true, characterData: true, subtree: true }); });
  await ask('say: twice', /twice/);
  await until('the second news', () => page.evaluate(() => window.__told.includes('Reply finished: twice')));
});

test('the page logged no errors', () => {
  assert.deepEqual(ui.errors.filter(e => !/Failed to load resource/.test(e)), []);
});
