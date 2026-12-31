'use strict';
// A long message of one's own folds behind Show more (ui/message.js questionEl): more than 12 lines or more than 1,200
// characters show the first 18em of the bubble, and the button opens it and folds it again. What is opened stays open
// when the conversation is drawn anew, in this page only. Copy, Edit and Find in the chat take the whole text; Find opens
// a fold to show a match in it (ui/findbar.js toView). A reply and a step of a work plan never fold. With a Sleutel of
// its own (see lib.js):
//   SLEUTEL_RUNNER_URL=http://127.0.0.1:18790 SLEUTEL_RUNNER_TOKEN=test node --test test/ui/fold.test.js
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { stack, open, done, sleep } = require('./lib');

const PHONE = { viewport: { width: 390, height: 844 }, context: { hasTouch: true, isMobile: true } };
// What Copy puts on the clipboard is kept where the tests can read it.
const clipboard = () => { window.__copied = []; navigator.clipboard.writeText = t => { window.__copied.push(t); return Promise.resolve(); }; };
// 120 lines of a log, with a word of its own near the end (for Find).
const LONG = Array.from({ length: 120 }, (_, i) => `log line ${i + 1}: ERROR something failed at module x`).join('\n').replace('log line 118:', 'log line 118: quokka');
let app, ui, page;
before(async () => {
  app = await stack(); ui = await open(app, PHONE); page = ui.page;
  await ui.ctx.addInitScript(clipboard); await page.evaluate(clipboard);
});
after(async () => { if (ui) await ui.close(); if (app) await app.stop(); await done(); });

// Puts a chat with these messages ([role, text, extra] each) in the page, and opens it. Gives its id.
const put = (msgs, u = ui) => u.sl(msgs => {
  const sl = window.__sl, at = Date.now(), id = 'fd' + Math.random().toString(36).slice(2, 8) + at.toString(36);
  sl.chats.push({ id, title: 'Folds', titled: true, pinned: false, createdAt: at, updatedAt: at,
    messages: msgs.map(([role, text, extra]) => role === 'user' ? { role, content: [{ type: 'text', text }], ...(extra || {}) }
      : { role, content: [{ type: 'text', text }], provider: 'anthropic', model: 'claude-haiku-5-5' }) });
  sl.saveChats(); sl.openChat(id); return id;
}, msgs);
// The message at place i of the thread as drawn: the height of its bubble, whether it is folded, and its button (its
// words, aria-expanded, and whether aria-controls names the bubble).
const seen = (i, p = page) => p.evaluate(i => {
  const m = document.querySelectorAll('#thread > .msg')[i], b = m.querySelector(':scope > .bubble'), more = m.querySelector(':scope > .bubble-more');
  return { h: b ? Math.round(b.getBoundingClientRect().height) : 0, whole: b ? b.scrollHeight <= b.clientHeight + 1 : true, folded: !!b && b.classList.contains('is-folded'),
    more: more && { text: more.textContent, expanded: more.getAttribute('aria-expanded'), controls: !!b.id && more.getAttribute('aria-controls') === b.id },
    anyFold: !!m.querySelector('.is-folded, .bubble-more') };
}, i);
// One frame after a draw: the look that takes the fold away from a bubble that fits after all.
const frame = (p = page) => p.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))));
const more = (i = 0) => page.locator('#thread > .msg').nth(i).locator(':scope > .bubble-more');

test('a long message of one\'s own is folded behind Show more, which opens it whole and folds it again; a short one, a reply and a step never fold', async () => {
  await put([['user', LONG], ['assistant', LONG], ['user', 'Three\nshort\nlines'], ['assistant', 'ok'], ['user', LONG, { planStep: true }], ['assistant', 'Step done.']]);
  await page.waitForSelector('#thread .bubble-more'); await frame();
  let q = await seen(0);
  assert.ok(q.h <= 320 && q.folded && !q.whole, JSON.stringify(q));
  assert.deepEqual(q.more, { text: 'Show more', expanded: 'false', controls: true });
  assert.equal((await seen(1)).anyFold, false, 'a reply never folds');
  assert.deepEqual([(await seen(2)).folded, (await seen(2)).more], [false, null], 'three short lines have no button');
  assert.equal((await seen(4)).anyFold, false, 'a step of a work plan never folds');
  await more(0).click();
  q = await seen(0);
  assert.ok(q.h > 1500 && q.whole && !q.folded, JSON.stringify(q));
  assert.deepEqual(q.more, { text: 'Show less', expanded: 'true', controls: true });
  await more(0).click();
  q = await seen(0);
  assert.ok(q.h <= 320 && q.folded, JSON.stringify(q));
  assert.deepEqual(q.more, { text: 'Show more', expanded: 'false', controls: true });
});

test('a fold that was opened stays open when the conversation is drawn anew, and nothing of it is kept in the chat', async () => {
  const id = await put([['user', LONG], ['assistant', 'ok'], ['user', LONG], ['assistant', 'ok']]);
  await page.waitForSelector('#thread .bubble-more'); await frame();
  await more(2).click();
  assert.equal((await seen(2)).folded, false);
  // Drawn from scratch (renderAll keeps a message that did not change): the open one stays open, the other folded.
  await ui.sl(async () => (await import('/app/ui/thread.js')).renderThread()); await frame();
  assert.deepEqual([(await seen(0)).folded, (await seen(2)).folded, (await seen(2)).more.text], [true, false, 'Show less']);
  await ui.sl(() => window.__sl.renderAll()); await frame();
  assert.deepEqual([(await seen(0)).folded, (await seen(2)).folded], [true, false]);
  assert.equal(await ui.sl(id => JSON.stringify(window.__sl.chats.find(c => c.id === id)).includes('fold'), id), false);
});

test('a fold that was opened stays open when a question above it is deleted, and after Undo', async () => {
  await put([['user', 'Hello there'], ['assistant', 'Hi.'], ['user', LONG], ['assistant', 'ok']]);
  await page.waitForSelector('#thread .bubble-more'); await frame();
  await more(2).click();
  assert.equal((await seen(2)).folded, false);
  // Delete message under the first question takes it and its reply; the opened message is now the first.
  await page.locator('#thread .msg-user').first().hover();
  await page.locator('#thread .msg-user').first().getByRole('button', { name: 'Delete message' }).click();
  await page.waitForFunction(() => document.querySelectorAll('#thread > .msg').length === 2); await frame();
  assert.deepEqual([(await seen(0)).folded, (await seen(0)).more.text], [false, 'Show less']);
  await page.getByRole('button', { name: 'Undo' }).first().click();
  await page.waitForFunction(() => document.querySelectorAll('#thread > .msg').length === 4); await frame();
  assert.deepEqual([(await seen(2)).folded, (await seen(2)).more.text], [false, 'Show less']);
});

// Reading in the middle of a long message of one's own that was opened, on a phone. The place of the page in the
// conversation, and what is under the top of the view: a draw from scratch or a newer copy of the chat must not move it.
const LETTER = Array.from({ length: 100 }, (_, i) => `line ${i + 1}: words of a long letter that the person pasted`).join('\n');
const readAt = (p = page) => p.evaluate(() => {
  const b = document.querySelector('#thread > .msg > .bubble'), s = document.getElementById('scroll');
  s.scrollTop += b.getBoundingClientRect().top + b.getBoundingClientRect().height * 0.6 - s.getBoundingClientRect().top;
});
const place = (p = page) => p.evaluate(() => {
  const b = document.querySelector('#thread > .msg > .bubble'), s = document.getElementById('scroll'), more = document.querySelector('#thread .bubble-more');
  return { scroll: Math.round(s.scrollTop), folded: b.classList.contains('is-folded'), more: more && more.textContent };
});

test('a long message that was opened keeps the reader in place when the conversation is drawn anew from scratch', async () => {
  await put([['user', LETTER], ['assistant', 'Here is what I think.']]);
  await page.waitForSelector('#thread .bubble-more'); await frame();
  await more(0).click(); await frame();
  await readAt(); await frame();
  const was = await place();
  assert.ok(was.scroll > 1000 && !was.folded, JSON.stringify(was));
  // Drawn from scratch, as Read aloud, Compare, the plan or an edit box that closes do (renderAll would keep it).
  await ui.sl(async () => (await import('/app/ui/thread.js')).renderThread()); await frame(); await frame();
  assert.deepEqual(await place(), was);
});

test('a long message that was opened stays open, and the reader in place, when a newer copy of the chat comes from another device', async () => {
  const laptop = await open(app, { viewport: { width: 1280, height: 800 } });
  try {
    const round = u => u.sl(async () => { await window.__sl.sync.pull(); await window.__sl.sync.push(); });
    const id = await put([['user', LETTER], ['assistant', 'Here is what I think of the letter.']]);
    await round(ui);
    await page.waitForSelector('#thread .bubble-more'); await frame();
    await more(0).click(); await frame();
    await readAt(); await frame();
    const was = await place();
    assert.ok(was.scroll > 1000 && !was.folded, JSON.stringify(was));
    // The laptop of the same account renames the chat; the phone pulls the newer copy, whose messages are new objects.
    await round(laptop);
    await laptop.sl(id => { const sl = window.__sl, c = sl.chats.find(x => x.id === id); c.title = 'Letter to the bank'; c.updatedAt = Date.now(); sl.saveChats(); }, id);
    await round(laptop);
    await ui.sl(() => window.__sl.sync.pull());
    await page.waitForFunction(() => document.getElementById('topTitle').textContent === 'Letter to the bank');
    await frame(); await frame();
    assert.deepEqual(await place(), was);
  } finally { await laptop.close(); }
});

test('a lock forgets which long messages were opened', async () => {
  await put([['user', LONG], ['assistant', 'ok']]);
  await page.waitForSelector('#thread .bubble-more'); await frame();
  await more(0).click();
  assert.equal((await seen(0)).folded, false);
  // What a lock tells the page when it empties the key fields (ui/settings.js emptyKeyFields); the chat drawn anew after it.
  await ui.sl(async () => { (await import('/app/core/events.js')).emit('keys-emptied'); (await import('/app/ui/thread.js')).renderThread(); }); await frame();
  assert.deepEqual([(await seen(0)).folded, (await seen(0)).more.text], [true, 'Show more']);
});

test('Copy message copies all of a folded message, and Edit shows all of it', async () => {
  await put([['user', LONG], ['assistant', 'ok']]);
  await page.waitForSelector('#thread .bubble-more'); await frame();
  assert.equal((await seen(0)).folded, true);
  await page.evaluate(() => { window.__copied = []; });
  await page.locator('#thread > .msg').first().getByRole('button', { name: 'Copy message' }).click();
  await page.waitForFunction(() => window.__copied.length > 0);
  assert.equal(await page.evaluate(() => window.__copied[0]), LONG);
  await page.locator('#thread > .msg').first().getByRole('button', { name: 'Edit message' }).click();
  await page.waitForSelector('#thread .edit-box textarea');
  assert.equal(await page.inputValue('#thread .edit-box textarea'), LONG);
  await page.locator('#thread .edit-box').getByRole('button', { name: 'Cancel' }).click();
  await page.waitForSelector('#thread .bubble-more');
});

test('Find in the chat opens the fold of a message to show a match near its end', async () => {
  await put([['user', LONG], ['assistant', 'ok']]);
  await page.waitForSelector('#thread .bubble-more'); await frame();
  assert.equal((await seen(0)).folded, true);
  await page.evaluate(() => { document.getElementById('scroll').scrollTop = 0; });
  await page.focus('#input');
  await page.keyboard.press('Control+f');
  await page.waitForSelector('.find-bar input:focus');
  await page.keyboard.type('quokka');
  await page.waitForFunction(() => document.querySelector('.find-bar .find-count').textContent === '1 of 1');
  const q = await seen(0);
  assert.deepEqual([q.folded, q.more.text, q.more.expanded], [false, 'Show less', 'true']);
  // The current mark is in the view of the conversation (once a smooth scroll has ended).
  const inView = () => page.evaluate(() => {
    const now = CSS.highlights.get('sl-find-now'), r = now && [...now][0], s = document.getElementById('scroll').getBoundingClientRect(), b = r && r.getBoundingClientRect();
    return !!b && b.height > 0 && b.top >= s.top && b.bottom <= s.bottom;
  });
  for (const end = Date.now() + 5000; !(await inView()) && Date.now() < end;) await sleep(100);
  assert.equal(await inView(), true, 'the match is in sight');
  await page.keyboard.press('Escape');
});

test('on a computer a message of more than 1,200 characters whose lines fit in the folded height has no fold', async () => {
  const wide = await open(app, { viewport: { width: 1280, height: 860 } }), p = wide.page;
  try {
    const text = Array(250).fill('iiii').join(' ');
    assert.ok(text.length > 1200);
    await put([['user', text], ['assistant', 'ok'], ['user', LONG], ['assistant', 'ok']], wide);
    await p.waitForSelector('#thread .bubble-more'); await frame(p);
    const q = await seen(0, p);
    assert.deepEqual([q.folded, q.more, q.whole], [false, null, true], JSON.stringify(q));
    assert.equal((await seen(2, p)).folded, true, 'the 120 lines stay folded');
    assert.deepEqual(wide.errors.filter(e => !/Failed to load resource/.test(e)), []);
  } finally { await wide.close(); }
});

test('the page logged no errors', () => {
  assert.deepEqual(ui.errors.filter(e => !/Failed to load resource/.test(e)), []);
});
