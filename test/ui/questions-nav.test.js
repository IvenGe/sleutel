'use strict';
// IMPROVE3 note 21 (ideas-17): the questions of a long chat. Alt+↑ and Alt+↓ (Option on a Mac) bring the question above
// or below the top of the conversation to the top and give it the focus (ui/thread.js stepQuestion, ui/shortcuts.js),
// not while the focus is in a field that takes text; Questions in this chat, a line of the menu of the open chat, lists
// them, and a line brings its question there (ui/questions.js). A folded long question is opened first. With a Sleutel
// of its own (see lib.js), on the shared runner as the other browser tests:
//   SLEUTEL_RUNNER_URL=... SLEUTEL_RUNNER_TOKEN=... node --test --test-concurrency=1 test/ui/questions-nav.test.js
// Seen failing at the base (2054301): Alt+↑ did nothing, and no menu had such a line (the probe ideas 17 of the review
// of a8a7e0b).
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { stack, open, done, sleep } = require('./lib');

let app, ui, page;
before(async () => {
  app = await stack(); ui = await open(app); page = ui.page;
  await ui.use('anthropic', 'claude-sonnet-5');
  await ui.sl(() => { const S = window.__sl.S; S.autoTitle = false; window.__sl.saveSettings(); });
});
after(async () => { if (ui) await ui.close(); if (app) await app.stop(); await done(); });

/* ================= what the tests share ================= */

async function until(what, see, ms = 10000) {
  for (const end = Date.now() + ms; ;) { const v = await see(); if (v) return v; if (Date.now() > end) throw new Error(`waited ${ms / 1000} s for ${what}`); await sleep(50); }
}
// Twelve questions, each with a reply longer than the window, so that the top of the conversation is always in some
// reply; the fifth question is long enough to be folded behind Show more.
const Q = Array.from({ length: 12 }, (_, i) => i === 4
  ? 'Question 5 is a long one that I wrote over many lines.\n' + Array.from({ length: 20 }, (_, k) => `Line ${k + 1} of the long question, with the details of the case.`).join('\n')
  : `Question ${i + 1}: how do I mount the share at step ${i + 1} so that it is there after a reboot and readable by the backup job of the night?`);
const reply = i => Array.from({ length: 24 }, (_, k) => `Paragraph ${k + 1} of the answer to question ${i + 1}.`).join('\n\n');
async function put(title, messages) {
  const id = await ui.sl(([title, messages]) => {
    const sl = window.__sl, at = Date.now(), id = 'qn' + Math.random().toString(36).slice(2, 8) + at.toString(36);
    sl.chats.push({ id, title, titled: true, createdAt: at, updatedAt: at, messages });
    sl.saveChats(); sl.openChat(id);
    return id;
  }, [title, messages]);
  await sleep(500);
  return id;
}
const longChat = () => put('Mounting shares', Q.flatMap((q, i) => [{ role: 'user', content: [{ type: 'text', text: q }] },
  { role: 'assistant', content: [{ type: 'text', text: reply(i) }], provider: 'anthropic', model: 'claude-sonnet-5' }]));
// Where question n (from 1) stands: its top below the top of the conversation in px, and whether it has the focus.
const where = n => page.evaluate(n => {
  const qs = [...document.querySelectorAll('#thread > .msg-user')], q = qs[n - 1], s = document.getElementById('scroll');
  return { top: Math.round(q.getBoundingClientRect().top - s.getBoundingClientRect().top), focused: document.activeElement === q };
}, n);
const focusedQuestion = () => page.evaluate(() => [...document.querySelectorAll('#thread > .msg-user')].indexOf(document.activeElement) + 1 || null);
const toBottom = () => page.evaluate(() => { const s = document.getElementById('scroll'); s.scrollTop = s.scrollHeight; });
const scrollTop = () => page.evaluate(() => Math.round(document.getElementById('scroll').scrollTop));
const atTop = async n => { const w = await where(n); return w.top >= 0 && w.top <= 16; };
const blur = () => page.evaluate(() => document.activeElement && document.activeElement.blur());
const lines = () => page.evaluate(() => [...document.querySelectorAll('.menu > button')].map(b => b._label));
async function closeAll() { for (let i = 0; i < 3 && await page.evaluate(() => !!document.querySelector('.menu, dialog[open]')); i++) await page.keyboard.press('Escape'); }

/* ================= the keys ================= */

test('Alt+ArrowUp and Alt+ArrowDown go from question to question, each to the top of the conversation with the focus', async () => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  try {
    await longChat();
    await toBottom(); await blur();
    await page.keyboard.press('Alt+ArrowUp');
    assert.equal(await focusedQuestion(), 12, 'the last question has the focus');
    assert.ok(await atTop(12), `question 12 at the top: ${JSON.stringify(await where(12))}`);
    await page.keyboard.press('Alt+ArrowUp');
    assert.equal(await focusedQuestion(), 11);
    assert.ok(await atTop(11), `question 11 at the top: ${JSON.stringify(await where(11))}`);
    await page.keyboard.press('Alt+ArrowDown');
    assert.equal(await focusedQuestion(), 12);
    assert.ok(await atTop(12));
    // scrolled away by hand, the keys go from where the conversation stands now
    await page.evaluate(() => { const qs = [...document.querySelectorAll('#thread > .msg-user')], s = document.getElementById('scroll'); s.scrollTop += qs[2].getBoundingClientRect().top - s.getBoundingClientRect().top + 200; });
    await page.keyboard.press('Alt+ArrowDown');
    assert.equal(await focusedQuestion(), 4, 'the question below the top');
    // in a message box with words in it the keys are the box's own (since the fix round of step 7 an empty box lets
    // them step, on purpose: see the test of the empty box below)
    await toBottom(); await page.fill('#input', 'A draft'); await page.focus('#input');
    const was = await scrollTop();
    await page.keyboard.press('Alt+ArrowUp');
    await sleep(200);
    assert.equal(await scrollTop(), was, 'nothing scrolled');
    assert.equal(await page.evaluate(() => document.activeElement.id), 'input', 'the focus stays in the box');
    await page.fill('#input', '');
  } finally { await page.emulateMedia({ reducedMotion: null }); }
});

test('with motion the keys scroll smoothly, and a second press goes on from the question the first one went to', async () => {
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.evaluate(() => { delete document.documentElement.dataset.motion; });
  await longChat();
  await toBottom(); await blur();
  await page.keyboard.press('Alt+ArrowUp'); await page.keyboard.press('Alt+ArrowUp');
  await until('question 11 at the top with the focus', async () => (await focusedQuestion()) === 11 && await atTop(11));
});

test('a folded long question is opened when the keys go to it', async () => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  try {
    await longChat();
    const folded = () => page.evaluate(() => !!document.querySelectorAll('#thread > .msg-user')[4].querySelector('.bubble.is-folded'));
    assert.equal(await folded(), true, 'question 5 is folded');
    await page.evaluate(() => { const qs = [...document.querySelectorAll('#thread > .msg-user')], s = document.getElementById('scroll'); s.scrollTop += qs[5].getBoundingClientRect().top - s.getBoundingClientRect().top; });
    await blur();
    await page.keyboard.press('Alt+ArrowUp');
    assert.equal(await focusedQuestion(), 5);
    assert.equal(await folded(), false, 'and opened');
    assert.ok(await atTop(5));
  } finally { await page.emulateMedia({ reducedMotion: null }); }
});

/* ================= Questions in this chat ================= */

test('Questions in this chat lists the questions of the open chat; a line brings its question to the top with the focus', async () => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  try {
    const id = await longChat();
    await toBottom();
    await page.click('#topTitleBtn'); await page.waitForSelector('.menu');
    const all = await lines();
    assert.equal(all[all.indexOf('Find in chat') + 1], 'Questions in this chat', 'right after Find in chat: ' + all.join(', '));
    await page.locator('.menu > button', { hasText: /^Questions in this chat$/ }).click();
    await page.waitForSelector('#panel[open]');
    assert.equal(await page.textContent('#pnTitle'), 'Questions in this chat');
    const shown = await page.$$eval('#pnBody button', bs => bs.map(b => b.textContent));
    assert.equal(shown.length, 12);
    shown.forEach((t, k) => {
      const head = `${k + 1}. `, rest = t.slice(head.length), flat = Q[k].replace(/\s+/g, ' ');
      assert.ok(t.startsWith(head), t);
      assert.ok(rest.replace(/…$/, '').length <= 100, `at most 100 characters of the question: ${t}`);
      assert.ok(flat.startsWith(rest.replace(/…$/, '')), `its start: ${t}`);
      assert.ok(!/\n/.test(t), 'on one line');
    });
    assert.ok(shown[0].endsWith('…'), 'a longer question is cut with …');
    await page.locator('#pnBody button').nth(2).click();
    await page.waitForFunction(() => !document.getElementById('panel').open);
    await until('question 3 at the top with the focus', async () => (await focusedQuestion()) === 3 && await atTop(3));
    await sleep(300);
    assert.equal(await focusedQuestion(), 3, 'and it keeps the focus once the panel has closed');
    // the row menu of another chat has no such line; the open chat's ⋯ has it
    const other = await put('Another chat', [{ role: 'user', content: [{ type: 'text', text: 'Hello?' }] }, { role: 'assistant', content: [{ type: 'text', text: 'Hi.' }] }]);
    await page.hover(`#chatList [data-key="chat:${id}"]`); await page.click(`#chatList [data-key="chat-more:${id}"]`); await page.waitForSelector('.menu');
    assert.ok(!(await lines()).includes('Questions in this chat'), 'not in the menu of a chat that is not open');
    await closeAll();
    await page.hover(`#chatList [data-key="chat:${other}"]`); await page.click(`#chatList [data-key="chat-more:${other}"]`); await page.waitForSelector('.menu');
    assert.ok((await lines()).includes('Questions in this chat'), 'in the menu of the open chat');
    await closeAll();
  } finally { await page.emulateMedia({ reducedMotion: null }); }
});

test('a folded long question that a line of the list goes to is opened first', async () => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  try {
    await longChat();
    await page.click('#topTitleBtn'); await page.waitForSelector('.menu');
    await page.locator('.menu > button', { hasText: /^Questions in this chat$/ }).click();
    await page.waitForSelector('#panel[open]');
    await page.locator('#pnBody button').nth(4).click();
    await until('question 5 at the top', async () => (await focusedQuestion()) === 5 && await atTop(5));
    assert.equal(await page.evaluate(() => !!document.querySelectorAll('#thread > .msg-user')[4].querySelector('.bubble.is-folded')), false);
  } finally { await page.emulateMedia({ reducedMotion: null }); }
});

test('a chat without questions says so', async () => {
  await put('Only a reply', [{ role: 'assistant', content: [{ type: 'text', text: 'The result of the task of the night.' }] }]);
  await page.click('#topTitleBtn'); await page.waitForSelector('.menu');
  await page.locator('.menu > button', { hasText: /^Questions in this chat$/ }).click();
  await page.waitForSelector('#panel[open]');
  assert.equal((await page.textContent('#pnBody')).trim(), 'No questions in this chat yet.');
  await page.click('#pnClose');
});

/* ================= the fix round of the checks of step 7 ================= */

// The steps of a work plan and the question of Continue are Sleutel's own words in the place of a question (they show as
// .msg-user.is-step): neither the list nor the keys count them among one's own questions. Seen failing at f8beca7: the
// list numbered 'Step 1 of 2: Pack the books' and the Continue as questions 2 to 4, and Alt+↑ stopped on each (the check
// person of step 7, p1-questions.test.js).
const CONT = 'Continue your reply from exactly where it stopped. Do not repeat what you already wrote.';
const planChat = () => put('Moving the office', [
  { role: 'user', content: [{ type: 'text', text: 'Write a plan for moving the office.' }] }, { role: 'assistant', content: [{ type: 'text', text: reply(0) }] },
  { role: 'user', planStep: 1, content: [{ type: 'text', text: 'Step 1 of 2: Pack the books' }] }, { role: 'assistant', content: [{ type: 'text', text: reply(1) }] },
  { role: 'user', planStep: 2, content: [{ type: 'text', text: 'Step 2 of 2: Move the desks' }] }, { role: 'assistant', content: [{ type: 'text', text: reply(2) }] },
  { role: 'user', cont: true, content: [{ type: 'text', text: CONT }] }, { role: 'assistant', content: [{ type: 'text', text: reply(3) }] },
  { role: 'user', content: [{ type: 'text', text: 'And what about the plants?' }] }, { role: 'assistant', content: [{ type: 'text', text: reply(4) }] }]);
const focusedText = () => page.evaluate(() => { const a = document.activeElement; return a && a.matches('#thread > .msg-user') ? a.querySelector('.bubble').textContent.trim() : null; });
test('the steps of a work plan and the question of Continue are neither listed nor stepped to', async () => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  try {
    await planChat();
    assert.equal(await page.locator('#thread > .msg-user.is-step').count(), 3, 'two steps and a Continue on screen');
    await page.click('#topTitleBtn'); await page.waitForSelector('.menu');
    await page.locator('.menu > button', { hasText: /^Questions in this chat$/ }).click();
    await page.waitForSelector('#panel[open]');
    assert.deepEqual(await page.$$eval('#pnBody button', bs => bs.map(b => b.textContent)), ['1. Write a plan for moving the office.', '2. And what about the plants?']);
    await page.locator('#pnBody button').nth(1).click();
    await page.waitForFunction(() => !document.getElementById('panel').open);
    await until('the last question with the focus', async () => (await focusedText()) === 'And what about the plants?');
    await sleep(300);                                   // the panel's close is over: the question keeps the focus
    assert.equal(await focusedText(), 'And what about the plants?');
    // the keys, from the end of the conversation
    await toBottom(); await blur();
    await page.keyboard.press('Alt+ArrowUp');
    assert.equal(await focusedText(), 'And what about the plants?');
    await page.keyboard.press('Alt+ArrowUp');
    assert.equal(await focusedText(), 'Write a plan for moving the office.', 'over the Continue and the two steps');
    await page.keyboard.press('Alt+ArrowDown');
    assert.equal(await focusedText(), 'And what about the plants?');
  } finally { await page.emulateMedia({ reducedMotion: null }); }
});

// A question that a key or a line of the list brought to the top shows that it has the focus, also when the focus was
// set with the mouse before: Chrome does not count a key with Alt for :focus-visible then. Seen failing at f8beca7: after
// a click in a reply, Alt+↑ gave the question the focus without a ring (outline none; the check person of step 7,
// p5b-ring.test.js).
// The last paragraph of the last reply, in sight at the end of the conversation: a click there scrolls nothing.
const lastReply = () => page.locator('#thread > .msg-assistant').last().locator('p').last();
const ring = () => page.evaluate(() => { const a = document.activeElement; return a && a.matches('#thread > .msg-user') ? getComputedStyle(a).outlineStyle : null; });
test('a question that Alt+↑ or a line of the list brings to the top shows its focus ring, also after a click', async () => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  try {
    await longChat();
    await toBottom();
    await lastReply().click();
    await page.keyboard.press('Alt+ArrowUp');
    assert.equal(await focusedQuestion(), 12);
    assert.equal(await ring(), 'solid', 'question 12 shows its ring');
    await page.keyboard.press('Alt+ArrowUp');
    assert.equal(await focusedQuestion(), 11);
    assert.equal(await ring(), 'solid', 'and question 11');
    assert.equal(await page.evaluate(() => getComputedStyle(document.querySelectorAll('#thread > .msg-user')[11]).outlineStyle), 'none', 'the one it left has none');
    // a line of the list, picked with the mouse
    await page.click('#topTitleBtn'); await page.waitForSelector('.menu');
    await page.locator('.menu > button', { hasText: /^Questions in this chat$/ }).click();
    await page.waitForSelector('#panel[open]');
    await page.locator('#pnBody button').nth(2).click();
    await until('question 3 with the focus', async () => (await focusedQuestion()) === 3);
    await sleep(300);
    assert.equal(await focusedQuestion(), 3);
    assert.equal(await ring(), 'solid', 'question 3 shows its ring');
    // a click on the question itself afterwards is the mouse's: no ring
    await lastReply().click();
    await page.locator('#thread > .msg-user').nth(2).locator('.bubble').click();
    assert.equal(await focusedQuestion(), 3);
    assert.equal(await ring(), 'none', 'a click gives no ring');
  } finally { await page.emulateMedia({ reducedMotion: null }); }
});

// Opening a chat or sending a message puts the focus in the message box: while the box is empty there is no cursor for
// Alt+↑ to move (Option+↑ on a Mac), so the keys step from there as well; with words in it they stay the box's own, and
// the list of shortcuts says so. Seen failing at f8beca7: from the empty box after a click on a chat's row the keys did
// nothing (the check person of step 7, p5b-ring.test.js 'rowClickThenAlt').
test('from an empty message box Alt+↑ goes to the last question', async () => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  try {
    await longChat();
    await toBottom();
    await page.fill('#input', ''); await page.focus('#input');
    await page.keyboard.press('Alt+ArrowUp');
    assert.equal(await focusedQuestion(), 12, 'the last question has the focus');
    assert.ok(await atTop(12));
    assert.equal(await ring(), 'solid');
    // while a word is being composed (an input method) the box keeps the keys
    await page.focus('#input');
    const was = await scrollTop();
    await page.evaluate(() => document.getElementById('input').dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp', altKey: true, isComposing: true, bubbles: true, cancelable: true })));
    await sleep(100);
    assert.equal(await scrollTop(), was);
    assert.equal(await page.evaluate(() => document.activeElement.id), 'input');
  } finally { await page.emulateMedia({ reducedMotion: null }); }
});

// A private chat has no menu (it is kept nowhere: it has no row in the list and its title opens nothing), so This chat in
// Ctrl+K holds the two lines of the open chat that only read the conversation on screen: Find in chat and Questions in
// this chat. Seen failing at the fix round of step 7: Ctrl+K had no line of This chat in a private chat (the check person
// of step 7, p6-more.test.js 'a private chat').
test('in a private chat Ctrl+K has Questions in this chat, and a line of its list goes to that question', async () => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.click('#newChat');
  if (!(await page.evaluate(() => window.__sl.app.privateNext))) await page.click('#privBtn');
  try {
    await ui.say('say: The first private answer.'); await ui.reply(/The first private answer/);
    await ui.say('say: The second private answer.'); await ui.reply(/The second private answer/);
    assert.equal(await page.evaluate(() => !!(window.__sl.current() || {}).private), true, 'a private chat');
    await page.focus('#input'); await page.keyboard.press('Control+k'); await page.waitForSelector('#palette[open]');
    await page.keyboard.type('questions');
    const first = await page.$$eval('#palette [role=option]', os => os.slice(0, 1).map(o => [o.querySelector('.pal-label').textContent, (o.querySelector('.pal-where') || {}).textContent]));
    assert.deepEqual(first, [['Questions in this chat', 'This chat']]);
    await page.keyboard.press('Enter');
    await page.waitForSelector('#panel[open]');
    const shown = await page.$$eval('#pnBody button', bs => bs.map(b => b.textContent));
    assert.equal(shown.length, 2);
    assert.match(shown[0], /^1\. say: The first private answer\.$/);
    await page.locator('#pnBody button').first().click();
    await until('the first question with the focus', async () => (await focusedQuestion()) === 1);
    // and Find in chat is there too; nothing else of a chat's menu
    await page.keyboard.press('Control+k'); await page.waitForSelector('#palette[open]');
    const mine = await page.$$eval('#palette [role=option]', os => os.filter(o => ((o.querySelector('.pal-where') || {}).textContent) === 'This chat').map(o => o.querySelector('.pal-label').textContent));
    assert.deepEqual(mine, ['Find in chat', 'Questions in this chat']);
    await page.keyboard.press('Escape');
  } finally {
    await page.emulateMedia({ reducedMotion: null });
    await closeAll();
    await page.click('#newChat');
    if (await page.evaluate(() => window.__sl.app.privateNext)) await page.click('#privBtn');
  }
});

test('the page logged no errors', () => { assert.deepEqual(ui.errors.filter(e => !/Failed to load resource/.test(e)), []); });
