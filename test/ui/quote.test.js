'use strict';
// Quote a part of a reply in the message box (web/app/ui/quote.js; IMPROVE2 note 19, the idea ideas-2 of the review of
// 7e806b4, whose probe PROBE5 found nothing to act on a selection). A selection whose two ends lie in the text of one
// reply shows one button, Quote, by its end; Quote, or Ctrl+Shift+Q while such a selection is there, puts the selected
// words in the message box with '> ' before every line and an empty line after them, and sends nothing. The message
// box, one's own messages, a selection over two replies and the head of a code block show no button.
//   SLEUTEL_RUNNER_URL=http://127.0.0.1:18790 SLEUTEL_RUNNER_TOKEN=test node --test test/ui/quote.test.js
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { stack, open, done, sleep } = require('./lib');

let app, ui, page;
before(async () => {
  app = await stack(); ui = await open(app, { viewport: { width: 1280, height: 860 } }); page = ui.page;
  await ui.use('anthropic', 'claude-haiku-5-5');
});
after(async () => { if (ui) await ui.close(); if (app) await app.stop(); await done(); });
// Every test starts from an empty box, no selection and no button.
beforeEach(() => page.evaluate(() => {
  const box = document.getElementById('input'); box.value = ''; box.blur();
  getSelection().removeAllRanges();
  document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
}));

const user = text => ({ role: 'user', content: [{ type: 'text', text }] });
const reply = text => ({ role: 'assistant', content: [{ type: 'text', text }], provider: 'anthropic', model: 'claude-haiku-5-5' });
let n = 0;
// Puts a chat with these messages in the page as if it had been stored, and opens it. Gives its id.
const put = (messages, u = ui) => u.sl(([id, messages]) => {
  const sl = window.__sl, at = Date.now();
  sl.chats.push({ id, title: 'Quote ' + id, titled: true, createdAt: at, updatedAt: at, messages });
  sl.saveChats(); sl.openChat(id);
  return id;
}, ['qt' + (++n) + Date.now().toString(36), messages]);
const chatWith = (text, u = ui) => put([user('A question about the garden.'), reply(text)], u);
const replyDrawn = (re, p = page) => p.waitForFunction(src => { const q = [...document.querySelectorAll('#thread .msg-assistant .prose')].pop(); return !!q && new RegExp(src).test(q.textContent); }, re.source, { timeout: 15000 });

// The Quote button as it shows, or null while it is hidden.
const button = (p = page) => p.evaluate(() => {
  const b = document.querySelector('.quote-btn');
  if (!b || b.hidden || !b.checkVisibility()) return null;
  const r = b.getBoundingClientRect();
  return { text: b.textContent, label: b.getAttribute('aria-label'), title: b.title, type: b.type, x: r.x, y: r.y, w: r.width, h: r.height,
    right: r.right, bottom: r.bottom, focused: document.activeElement === b, inner: [innerWidth, innerHeight] };
});
const shown = (p = page, ms = 5000) => p.waitForFunction(() => { const b = document.querySelector('.quote-btn'); return !!b && !b.hidden && b.checkVisibility(); }, null, { timeout: ms });
// No button shows, also a moment later (a touch screen waits 400 ms before it shows one).
async function none(what, p = page) { await sleep(600); assert.equal(await button(p), null, what); }
// Where a word of the last reply stands on the screen, and the box of the whole selection once it is made.
const wordAt = (word, p = page) => p.evaluate(w => {
  const prose = [...document.querySelectorAll('#thread .msg-assistant .prose')].pop();
  const walk = document.createTreeWalker(prose, NodeFilter.SHOW_TEXT);
  for (let t = walk.nextNode(); t; t = walk.nextNode()) {
    const i = t.textContent.indexOf(w); if (i < 0) continue;
    const r = document.createRange(); r.setStart(t, i); r.setEnd(t, i + w.length);
    r.startContainer.parentElement.scrollIntoView({ block: 'center' });
    const b = r.getBoundingClientRect(); return { x: b.left + b.width / 2, y: b.top + b.height / 2 };
  }
  return null;
}, word);
// Selects a word of the last reply as a person does: a double click on it.
async function pickWord(word, p = page) {
  const at = await wordAt(word, p); assert.ok(at, `${word} is in the reply`);
  await p.mouse.dblclick(at.x, at.y);
  assert.equal(await p.evaluate(() => getSelection().toString().trim()), word);
}
// Selects what fn gives as [startNode, startOffset, endNode, endOffset] (run in the page).
const selectBy = (fn, arg, p = page) => p.evaluate(([src, arg]) => {
  const [a, i, b, j] = (0, eval)(src)(arg), r = document.createRange(); r.setStart(a, i); r.setEnd(b, j);
  const s = getSelection(); s.removeAllRanges(); s.addRange(r); return s.toString();
}, [fn.toString(), arg]);
// The whole text of the last reply's paragraphs from the first to the last.
const wholeReply = () => selectBy(() => { const q = [...document.querySelectorAll('#thread .msg-assistant .prose')].pop(), ps = q.querySelectorAll('p'), z = ps[ps.length - 1]; return [ps[0], 0, z, z.childNodes.length]; });
// The button is put away from now on: watchHide notes it in the page, hid waits for it. A scroll puts it away for as long
// as the conversation moves and brings it back 300 ms later, so a look at the button after the scroll could miss it.
const watchHide = (p = page) => p.evaluate(() => { window.__quoteHid = false; const b = document.querySelector('.quote-btn'); new MutationObserver((rs, o) => { if (b.hidden) { window.__quoteHid = true; o.disconnect(); } }).observe(b, { attributes: true, attributeFilter: ['hidden'] }); });
const hid = (p = page) => p.waitForFunction(() => window.__quoteHid === true, null, { timeout: 3000 });
// The next scroll event of the conversation is noted in the page from now on: scrolled waits for it. quote.js hears that
// event before this listener, so the button is away by then (to come back 300 ms later). A scroll comes as an event of a
// later frame: a look at the button before it could see it as it stood before the scroll.
const watchScroll = (p = page) => p.evaluate(() => { window.__quoteScrolled = false; document.getElementById('scroll').addEventListener('scroll', () => { window.__quoteScrolled = true; }, { once: true, passive: true }); });
const scrolled = (p = page) => p.waitForFunction(() => window.__quoteScrolled === true, null, { timeout: 3000 });
const boxNow = (p = page) => p.evaluate(() => { const b = document.getElementById('input'); return { value: b.value, focus: document.activeElement === b, at: [b.selectionStart, b.selectionEnd], page: getSelection().toString() }; });
const asked = () => app.model.requests.length;

test('a word of a reply selected with the mouse shows Quote by it; Quote puts it quoted in the box and sends nothing', async () => {
  await chatWith('The garden needs compost and water in the spring.');
  await replyDrawn(/compost and water/);
  const before = asked();
  await pickWord('compost');
  await shown();
  const b = await button();
  assert.deepEqual([b.text, b.label, b.title, b.type, b.focused], ['Quote', 'Quote the selected text in your message', 'Quote in your message (Ctrl+Shift+Q)', 'button', false], 'it never takes the focus');
  const sel = await page.evaluate(() => { const rs = [...getSelection().getRangeAt(0).getClientRects()], r = rs[rs.length - 1]; return { bottom: r.bottom, left: r.left, right: r.right }; });
  assert.ok(b.y >= sel.bottom && b.y - sel.bottom <= 24, `under the selection: the button at ${b.y}, the selection ends at ${sel.bottom}`);
  assert.ok(b.x <= sel.right + 4 && b.right >= sel.left - 4, `by the end of the selection: ${b.x}..${b.right} and ${sel.left}..${sel.right}`);
  assert.ok(b.x >= 8 && b.right <= b.inner[0] - 8 && b.y >= 8 && b.bottom <= b.inner[1] - 8, 'inside the screen');
  await page.click('.quote-btn');
  const box = await boxNow();
  assert.deepEqual(box, { value: '> compost\n\n', focus: true, at: [11, 11], page: '' }, 'the quote and an empty line, the focus after it, the page selects nothing');
  assert.equal(await button(), null, 'the button went');
  await sleep(300);
  assert.equal(asked(), before, 'nothing was sent');
  assert.equal(await page.evaluate(() => window.__sl.current().messages.length), 2, 'nothing was added to the chat');
});

test('a selection over three lines quotes each line, and a formula is quoted as its TeX', async () => {
  await chatWith('Carrots need sandy soil.\n\nBeans climb up poles.\n\nLeeks want deep trenches.');
  await replyDrawn(/Leeks want/);
  await wholeReply(); await shown();
  await page.click('.quote-btn');
  assert.equal((await boxNow()).value, '> Carrots need sandy soil.\n>\n> Beans climb up poles.\n>\n> Leeks want deep trenches.\n\n');
  await page.fill('#input', '');
  if (process.env.SLEUTEL_NO_CDN === '1') return;                    // no KaTeX: a formula shows as it was written
  await chatWith('The area is $\\pi r^2$ here.');
  await page.waitForFunction(() => { const q = [...document.querySelectorAll('#thread .msg-assistant .prose')].pop(); return !!q && !!q.querySelector('.math .katex'); }, null, { timeout: 20000 });
  await wholeReply(); await shown();
  await page.click('.quote-btn');
  assert.equal((await boxNow()).value, '> The area is $\\pi r^2$ here.\n\n');
});

// A triple click on the last paragraph of a reply takes the selection into the row of buttons under it (the button did
// not show for it in the first build of this step): what lies past the text is no word, so the paragraph is quoted.
test('a paragraph picked with a triple click is quoted, also the last one of a reply', async () => {
  await chatWith('Rake the leaves into a heap.\n\nTurn the heap every month.');
  await replyDrawn(/every month/);
  for (const [i, text] of [[0, 'Rake the leaves into a heap.'], [1, 'Turn the heap every month.']]) {
    const p = await page.locator('#thread .msg-assistant .prose p').nth(i).boundingBox();
    await page.mouse.click(p.x + 20, p.y + p.height / 2, { clickCount: 3 });
    await shown();
    await page.click('.quote-btn');
    assert.equal((await boxNow()).value, `> ${text}\n\n`, `paragraph ${i + 1}`);
    await page.fill('#input', '');
  }
});

test('Ctrl+Shift+Q quotes the selection without the button, after what was typed, at the cursor of the box', async () => {
  await chatWith('Mulch keeps the beds moist through the summer.');
  await replyDrawn(/Mulch keeps/);
  const before = asked();
  // Typed in the box first: the quote comes after it, after a blank line.
  await page.fill('#input', 'My question about this:');
  await pickWord('moist'); await shown();
  await page.keyboard.press('Control+Shift+KeyQ');
  let box = await boxNow();
  assert.deepEqual(box, { value: 'My question about this:\n\n> moist\n\n', focus: true, at: [box.value.length, box.value.length], page: '' });
  assert.equal(await button(), null);
  // The cursor in the middle of what is typed: the quote goes there, and what came after the cursor follows it.
  await page.fill('#input', 'First part. Second part.');
  await page.evaluate(() => document.getElementById('input').setSelectionRange(12, 12));
  await pickWord('beds'); await shown();
  await page.keyboard.press('Control+Shift+KeyQ');
  box = await boxNow();
  assert.deepEqual(box, { value: 'First part.\n\n> beds\n\nSecond part.', focus: true, at: [21, 21], page: '' });
  // Another field had the focus last (the search of the chats): the quote goes at the end of the box.
  await page.fill('#input', 'Words in the box');
  await page.evaluate(() => document.getElementById('input').setSelectionRange(0, 0));
  await page.focus('#search');
  await pickWord('summer'); await shown();
  await page.keyboard.press('Control+Shift+KeyQ');
  assert.equal((await boxNow()).value, 'Words in the box\n\n> summer\n\n');
  // Without a selection in a reply Ctrl+Shift+Q does nothing.
  await page.fill('#input', 'nothing selected');
  await page.keyboard.press('Control+Shift+KeyQ');
  assert.equal((await boxNow()).value, 'nothing selected');
  await sleep(300);
  assert.equal(asked(), before, 'nothing was sent');
});

test('no button for a selection in the box, in one\'s own message, over two replies or in the head of a code block', async () => {
  await put([user('Where do tomatoes grow best?'), reply('Tomatoes like full sun.'), user('And peppers?'),
    reply('Peppers like it warm.\n\n```python\nprint("warm")\n```')]);
  await replyDrawn(/Peppers like/);
  await page.fill('#input', 'words in the box'); await page.focus('#input'); await page.keyboard.press('Control+A');
  await none('the message box');
  await page.fill('#input', '');
  await selectBy(() => { const b = document.querySelector('#thread .msg-user .bubble'); return [b.firstChild.firstChild || b.firstChild, 0, b.lastChild, b.lastChild.childNodes.length]; });
  await none('one\'s own message');
  await selectBy(() => { const ps = [...document.querySelectorAll('#thread .msg-assistant .prose p')]; return [ps[0].firstChild, 2, ps[ps.length - 1].firstChild, 5]; });
  await none('from one reply into the next');
  await selectBy(() => { const p = document.querySelector('#thread .msg-assistant .prose p'), q = [...document.querySelectorAll('#thread .msg-user .bubble')][1]; return [p.firstChild, 2, q.firstChild.firstChild || q.firstChild, 3]; });
  await none('from a reply into the question after it');
  await selectBy(() => { const name = [...document.querySelectorAll('#thread .msg-assistant .code-head .code-name')].pop(); return [name.firstChild, 0, name.firstChild, name.firstChild.length]; });
  await none('the name of a code block');
  await selectBy(() => { const name = [...document.querySelectorAll('#thread .msg-assistant .code-head .code-name')].pop(), code = [...document.querySelectorAll('#thread .msg-assistant pre code')].pop(); const t = document.createTreeWalker(code, NodeFilter.SHOW_TEXT).nextNode(); return [name.firstChild, 0, t, Math.min(3, t.length)]; });
  await none('from the head of a code block into its code');
  // The code itself and the words of the reply can be quoted.
  await selectBy(() => { const code = [...document.querySelectorAll('#thread .msg-assistant pre code')].pop(); const t = document.createTreeWalker(code, NodeFilter.SHOW_TEXT).nextNode(); return [t, 0, t, Math.min(5, t.length)]; });
  await shown();
  await pickWord('warm'); await shown();
});

test('Esc, a click elsewhere, a scroll of the conversation and another chat hide the button', async () => {
  const other = await chatWith('An other chat about apples.');
  const long = Array.from({ length: 40 }, (_, i) => `Paragraph ${i + 1} about the compost heap and its worms.`).join('\n\n');
  await chatWith('Start with compost here.\n\n' + long);
  await replyDrawn(/Paragraph 40/);
  await pickWord('Start'); await shown();
  await page.keyboard.press('Escape');
  assert.equal(await button(), null, 'Esc');
  await pickWord('Start'); await shown();
  const q = await page.locator('#thread .msg-user .bubble').boundingBox();
  await page.mouse.click(q.x + 4, q.y + q.height / 2);
  assert.equal(await button(), null, 'a click elsewhere');
  await pickWord('Start'); await shown();
  await watchHide();
  await page.evaluate(() => { document.getElementById('scroll').scrollTop += 80; });
  await hid();                                                          // a scroll of the conversation (it comes back once still: below)
  await pickWord('Start'); await shown();
  await ui.sl(id => window.__sl.openChat(id), other);
  assert.equal(await button(), null, 'another chat');
});

test('a selection of 5,000 characters is quoted to 4,000, ending with …', async () => {
  const words = 'lorem ipsum dolor sit amet consectetur '.repeat(130).trim();
  assert.ok(words.length >= 5000);
  await chatWith(words);
  await replyDrawn(/consectetur lorem/);
  await wholeReply(); await shown();
  await page.click('.quote-btn');
  const v = (await boxNow()).value;
  assert.equal(v, '> ' + words.slice(0, 3999) + '…\n\n');
  assert.equal(v.length, 2 + 4000 + 2);
});

test('on a 390 px phone the button shows under the selection once it stopped changing, 40 px at least and inside the screen', async () => {
  const phone = await open(app, { viewport: { width: 390, height: 844 }, context: { hasTouch: true, isMobile: true } }), p = phone.page;
  try {
    await phone.use('anthropic', 'claude-haiku-5-5');
    await chatWith('Sow the radish seeds thinly along the row, then water them well.', phone);
    await replyDrawn(/water them well/, p);
    // The last word of the line, at the right: the button stays inside the screen.
    await selectBy(() => { const t = [...document.querySelectorAll('#thread .msg-assistant .prose p')].pop().firstChild, i = t.textContent.indexOf('well'); return [t, i, t, i + 4]; }, null, p);
    await sleep(150);
    assert.equal(await button(p), null, 'not while the selection may still change');
    await shown(p);
    const b = await button(p);
    const sel = await p.evaluate(() => { const rs = [...getSelection().getRangeAt(0).getClientRects()]; return rs[rs.length - 1].bottom; });
    assert.ok(b.w >= 40 && b.h >= 40, `40 px at least: ${b.w}x${b.h}`);
    assert.ok(b.x >= 8 && b.right <= 390 - 8, `inside the screen: ${b.x}..${b.right}`);
    assert.ok(b.y >= sel, 'under the selection, where the menu of the phone is not');
    await p.tap('.quote-btn');
    assert.equal((await boxNow(p)).value, '> well\n\n');
  } finally { await phone.close(); }
});

test('in a private chat the quote goes in its box, and no draft of it is kept', async () => {
  await page.click('#newChat'); await page.click('#privBtn');
  await ui.say('say: Nasturtiums keep the aphids away.'); await ui.reply(/Nasturtiums keep/);
  assert.equal(await ui.sl(() => !!window.__sl.current().private), true);
  const id = await ui.sl(() => window.__sl.current().id), before = asked();
  await pickWord('Nasturtiums'); await shown();
  await page.click('.quote-btn');
  assert.equal((await boxNow()).value, '> Nasturtiums\n\n');
  assert.equal(await ui.sl(() => window.__sl.current().id), id, 'the private chat is still the open one');
  await sleep(1200);                                             // a draft would be written 400 ms after the last change
  assert.equal(await page.evaluate(() => Object.keys(localStorage).some(k => /drafts/.test(k) && localStorage.getItem(k).includes('Nasturtiums'))), false, 'no draft');
  assert.equal(asked(), before, 'nothing was sent');
  await page.fill('#input', '');
  await page.click('#newChat');
});

// The checks of improve2-5 (person, server-and-privacy): a selection from a paragraph before a code block to one after
// it quoted the head of the block too, its name and the labels of its buttons (python, Run, Copy, Download, Canvas), as
// lines of the quote that went to the service with the message. Those are the page's words, as the bar above a table
// is; the code itself is quoted. A copy of such a selection stays as it was (it is the browser's own).
test('a selection over a code block quotes its code, and none of the words of its head', async () => {
  await chatWith('Before the code.\n\n```python\nprint("hello")\nx = 1\n```\n\n| Name | Kind |\n|---|---|\n| alpha | tool |\n\nAfter the code.');
  await replyDrawn(/After the code/);
  await page.waitForSelector('#thread .msg-assistant .code-head');
  assert.match(await page.evaluate(() => [...document.querySelectorAll('#thread .msg-assistant .code-head')].pop().textContent), /python/, 'the head names the language');
  await wholeReply(); await shown();
  await page.click('.quote-btn');
  const v = (await boxNow()).value;
  assert.equal(v, '> Before the code.\n>\n> print("hello")\n> x = 1\n> Name\tKind\n> alpha\ttool\n>\n> After the code.\n\n');
  for (const word of ['python', 'Run', 'Copy', 'Download', 'Canvas', 'Excel']) assert.doesNotMatch(v, new RegExp(`^> ${word}\\b`, 'm'), word);
});

// Quote wrote the box with inp.value = ..., which empties the browser's Undo of the field: Ctrl+Z then took out neither
// the quote nor anything typed before it. The quote goes in as typing does, so that Undo takes it out again.
test('Ctrl+Z in the box takes a quote out again, and what was typed before it stays', async () => {
  await chatWith('Worms turn the soil over.');
  await replyDrawn(/Worms turn/);
  await page.click('#input'); await page.keyboard.type('My words');
  await pickWord('soil'); await shown();
  await page.click('.quote-btn');
  assert.deepEqual(await boxNow(), { value: 'My words\n\n> soil\n\n', focus: true, at: [18, 18], page: '' });
  await page.keyboard.press('Control+z');
  assert.equal((await boxNow()).value, 'My words', 'the quote is out again, the words typed before it are kept');
  await page.keyboard.press('Control+Shift+z');
  assert.equal((await boxNow()).value, 'My words\n\n> soil\n\n', 'and back with Redo');
  // The draft follows the box as it follows typing (ui/drafts.js): what Undo left is what is kept.
  await page.keyboard.press('Control+z');
  await page.waitForFunction(() => Object.keys(localStorage).some(k => /drafts/.test(k) && /"text":"My words"/.test(localStorage.getItem(k))), null, { timeout: 5000 });
});

// A drag from the last paragraph of a reply to a little below it takes the selection into the row of buttons under the
// reply (Download reply, Retry). The labels of those buttons are no words of the reply: the button shows, and the quote
// holds the words of the paragraph alone.
test('a drag that ends a little below the last line of a reply shows Quote, and quotes the paragraph alone', async () => {
  await chatWith('Leaves rot into a fine mould over two winters.');
  await replyDrawn(/fine mould/);
  const p = await page.locator('#thread .msg-assistant .prose p').last().boundingBox();
  const from = await page.evaluate(() => { const t = [...document.querySelectorAll('#thread .msg-assistant .prose p')].pop().firstChild, r = document.createRange(); r.setStart(t, 0); r.setEnd(t, 1); const b = r.getBoundingClientRect(); return { x: b.left + 1, y: b.top + b.height / 2 }; });
  for (const dy of [12, 30]) {
    await page.mouse.move(from.x, from.y); await page.mouse.down();
    await page.mouse.move(p.x + p.width - 5, p.y + p.height + dy, { steps: 8 }); await page.mouse.up();
    assert.match(await page.evaluate(() => getSelection().toString()), /Retry/, `the selection reaches into the row of buttons (${dy} px below)`);
    await shown();
    await page.click('.quote-btn');
    assert.equal((await boxNow()).value, '> Leaves rot into a fine mould over two winters.\n\n', `${dy} px below`);
    await page.fill('#input', '');
  }
  // Past words that are no buttons (the question after it) the selection is not one of a reply, as before.
  await put([user('One question.'), reply('A first answer here.'), user('A second question.'), reply('A second answer.')]);
  await replyDrawn(/second answer/);
  await selectBy(() => { const t = document.querySelector('#thread .msg-assistant .prose p').firstChild, q = [...document.querySelectorAll('#thread .msg-user .bubble')][1]; return [t, 0, q.firstChild.firstChild || q.firstChild, 4]; });
  await none('into the next question');
});

// A scroll of the conversation put the button away for good: a person who scrolled to read around the selection and
// came back had to select again (on a phone there is no Ctrl+Shift+Q). Once the conversation is still, the button comes
// back by a selection still in sight; not after Esc, which put it away on purpose.
test('after a scroll the button comes back by a selection still in sight, and not after Esc', async () => {
  const long = Array.from({ length: 40 }, (_, i) => `Paragraph ${i + 1} about beans and their poles.`).join('\n\n');
  await chatWith(long);
  await replyDrawn(/Paragraph 40/);
  // The paragraph is scrolled into sight before it is selected, and the selection waits for that scroll's event: made in
  // the same step, the event could come after the selection and put away the button that had just shown for it.
  await watchScroll();
  await page.evaluate(() => [...document.querySelectorAll('#thread .msg-assistant .prose p')][20].scrollIntoView({ block: 'center' }));
  await scrolled();
  await selectBy(() => { const p = [...document.querySelectorAll('#thread .msg-assistant .prose p')][20]; return [p.firstChild, 0, p.firstChild, 9]; });
  await shown();
  const at = (await button()).y;
  await page.mouse.move(640, 400);
  await watchHide();
  await page.mouse.wheel(0, 200);
  await hid();
  // Back up: the button is looked for once this scroll has put it away, not where it may stand after the one down.
  await watchScroll();
  await page.mouse.wheel(0, -200);
  await scrolled();
  await shown();
  const b = await button();
  assert.ok(Math.abs(b.y - at) < 40, `by the selection again: ${b.y} (it was at ${at})`);
  assert.equal(await page.evaluate(() => getSelection().toString()), 'Paragraph');
  // Scrolled far away the selection is out of sight: no button until it is back in sight.
  await page.evaluate(() => { document.getElementById('scroll').scrollTop = 0; });
  await none('the selection out of sight');
  await page.evaluate(() => [...document.querySelectorAll('#thread .msg-assistant .prose p')][20].scrollIntoView({ block: 'center' }));
  await shown();
  // Esc puts it away, and a scroll after that does not bring it back.
  await page.keyboard.press('Escape');
  assert.equal(await button(), null, 'Esc');
  await page.mouse.wheel(0, 60);
  await none('a scroll after Esc');
  await page.click('#thread .msg-assistant .prose p');                   // the selection goes: nothing is left to quote
});

test('the page logged no errors', () => {
  assert.deepEqual(ui.errors.filter(e => !/Failed to load resource/.test(e)), []);
});
