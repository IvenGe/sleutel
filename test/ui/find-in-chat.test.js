'use strict';
// Find in a chat (web/app/ui/findbar.js): Ctrl+F in an open chat, the chat menu's Find in chat and the palette's This chat
// line show a bar under the title. What is typed is marked in every message (the CSS Custom Highlight API, so the
// thread itself does not change), Enter and Shift+Enter (and F3, Ctrl+G) go from match to match, the marks are made
// again after every draw of the thread, Esc gives the focus back, and a screen reader hears the count with the words
// around the match. A chat opened from a result of Search chats opens at its first match with the words marked.
//   SLEUTEL_RUNNER_URL=http://127.0.0.1:18790 SLEUTEL_RUNNER_TOKEN=test node --test test/ui/find-in-chat.test.js
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { stack, open, done, sleep } = require('./lib');

let app, ui, page;
before(async () => {
  app = await stack(); ui = await open(app, { viewport: { width: 1280, height: 860 } }); page = ui.page;
  await ui.use('anthropic', 'claude-haiku-5-5');
});
after(async () => { if (ui) await ui.close(); if (app) await app.stop(); await done(); });
// Each test starts with the whole list, no menu and Find closed, whatever the one before left.
beforeEach(async () => {
  await page.evaluate(async () => {
    const s = document.getElementById('search');
    if (s.value) { s.value = ''; s.dispatchEvent(new Event('input', { bubbles: true })); }
    (await import('/app/ui/menu.js')).closeMenu(); (await import('/app/ui/findbar.js')).closeFind(false);
  });
});

async function until(what, fn, ms = 10000) {
  for (const end = Date.now() + ms; ;) { if (await fn()) return; if (Date.now() > end) throw new Error('waited for ' + what); await sleep(80); }
}
const FENCE = '```';
// 40 messages about an orchard. 'apple' is in what they say 10 times: in the replies 1, 5, 9, 13, 21, 37 and twice in
// 25, in question 2 and in the code of reply 17. It is twice more where Find does not look: the closed steps of reply
// 11 and the file name above the code of reply 15. Question 30 holds a word of its own (word), for the search box.
function orchard(word) {
  const filler = n => `Notes for row ${n}: water the young trees in the morning, mulch the roots against the summer heat, and keep the grass away from the trunk so that the bark stays dry.`;
  const say = {
    1: 'An apple tree wants full sun and room to grow.', 2: 'And when is the apple harvest?', 5: 'Store each apple in a cool cellar.',
    9: 'A crab apple helps the bees.', 13: 'Prune the apple in late winter.', 15: `Save this as a file:\n\n${FENCE}python apple.py\nprint("pear")\n${FENCE}`,
    17: `In code:\n\n${FENCE}js\nconst fruit = "apple";\n${FENCE}`, 21: 'Cider needs a sharp apple.', 25: 'One apple a day, and another apple at night.',
    30: `Does a ${word} need a partner tree?`, 37: 'The last apple of the season.',
  };
  return Array.from({ length: 40 }, (_, i) => {
    if (i % 2 === 0) return { role: 'user', content: [{ type: 'text', text: say[i] || `Question ${i}: what about the orchard?` }] };
    const text = say[i] ? (/```/.test(say[i]) ? say[i] : `${say[i]} ${filler(i)}`) : filler(i);
    return { role: 'assistant', content: [{ type: 'text', text }], provider: 'anthropic', model: 'claude-haiku-5-5',
      ...(i === 11 ? { steps: [{ t: 'think', text: 'Thinking about an apple in my head.', done: true }] } : {}) };
  });
}
// Puts a chat in the page as if it had been stored, and opens it. Gives its id. The wait lets the round of sync after
// the save end.
async function put(title, messages, extra = {}) {
  const id = await ui.sl(([title, messages, extra]) => {
    const sl = window.__sl, at = Date.now(), id = 'fc' + Math.random().toString(36).slice(2, 8) + at.toString(36);
    sl.chats.push({ id, title, titled: true, createdAt: at, updatedAt: at, messages, ...extra });
    sl.saveChats(); sl.openChat(id);
    return id;
  }, [title, messages, extra]);
  await sleep(800);
  return id;
}
const fresh = (word = 'quince', title = 'Orchard notes') => put(title, orchard(word));
const openChat = id => ui.sl(id => window.__sl.openChat(id), id);
const toTop = (p = page) => p.evaluate(() => { document.getElementById('scroll').scrollTop = 0; });
// What Find shows: whether its bar is open, what its box holds, its count and status, the number of marks and of the
// current mark, the place of the message the current mark is in and its word, whether that one is in the view of the
// conversation, whether every mark is in the page and holds the word, and whether the box has the focus.
const state = (word = 'apple', p = page) => p.evaluate(word => {
  const bar = document.querySelector('.find-bar'), th = document.getElementById('thread');
  const all = window.CSS && CSS.highlights && CSS.highlights.get('sl-find'), now = window.CSS && CSS.highlights && CSS.highlights.get('sl-find-now');
  const r = now && [...now][0], s = document.getElementById('scroll').getBoundingClientRect(), b = r && r.getBoundingClientRect();
  const msgAt = n => { const m = n && (n.nodeType === 1 ? n : n.parentElement).closest('#thread > *'); return m ? [...th.children].indexOf(m) : -1; };
  return {
    open: !!bar && !bar.hidden, value: bar ? bar.querySelector('input').value : null,
    count: bar ? bar.querySelector('.find-count').textContent : null, status: bar ? bar.querySelector('[role=status]').textContent : null,
    all: all ? all.size : 0, now: now ? now.size : 0, at: r ? msgAt(r.startContainer) : -1, word: r ? r.toString() : '',
    inView: !!b && b.height > 0 && b.top >= s.top && b.bottom <= s.bottom,
    good: !all || [...all].every(x => x.startContainer.isConnected && !x.collapsed && x.toString().toLowerCase() === word),
    focus: !!bar && document.activeElement === bar.querySelector('input'),
  };
}, word);
const counted = (text, p = page) => until('the count ' + text, async () => (await state('apple', p)).count === text);
const inView = (word = 'apple', p = page) => until('the current match in view', async () => (await state(word, p)).inView);
const renderAll = () => ui.sl(() => window.__sl.renderAll());
// Drawn whole: renderAll keeps a message that did not change.
const fullDraw = () => ui.sl(async () => (await import('/app/ui/thread.js')).renderThread());
const focused = (p = page) => p.evaluate(() => { const a = document.activeElement; return a ? a.id || a.getAttribute('aria-label') || a.tagName : null; });
const lines = () => page.locator('.menu [role=menuitem]').evaluateAll(bs => bs.map(b => b.querySelector('span').firstChild.textContent.trim()));
const drawn = (p = page) => p.waitForSelector('#chatList[aria-busy="false"]', { state: 'attached' });
async function search(text, p = page) { await p.fill('#search', text); await drawn(p); }
// Records on the window, after the page's own listeners, whether each Ctrl+F was taken by the page.
const watchKeys = () => page.evaluate(() => {
  window.__keys = [];
  if (!window.__keysOn) { window.__keysOn = true; window.addEventListener('keydown', e => { if (e.key.toLowerCase() === 'f' && (e.ctrlKey || e.metaKey)) window.__keys.push(e.defaultPrevented); }); }
});
const keys = () => page.evaluate(() => window.__keys.splice(0));

test('Ctrl+F opens Find with the focus in its box; Enter and Shift+Enter go from match to match', async () => {
  await fresh(); await toTop(); await page.focus('#input'); await watchKeys();
  await page.keyboard.press('Control+f');
  let s = await state();
  assert.deepEqual([s.open, s.focus, s.value, s.count], [true, true, '', '']);
  assert.deepEqual(await keys(), [true], 'the page took Ctrl+F');
  await page.keyboard.type('apple');
  await counted('1 of 10');
  s = await state();
  assert.deepEqual([s.all, s.now, s.at, s.word, s.good], [10, 1, 1, 'apple', true], 'every match marked, the first from the top is the current one');
  await page.keyboard.press('Enter'); await page.keyboard.press('Enter');
  await counted('3 of 10');
  assert.equal((await state()).at, 5);
  await inView();
  await page.keyboard.press('Shift+Enter'); await counted('2 of 10'); assert.equal((await state()).at, 2);
  await page.keyboard.press('F3'); await counted('3 of 10');
  await page.keyboard.press('Shift+F3'); await counted('2 of 10');
  await page.keyboard.press('Control+g'); await counted('3 of 10');
  await page.keyboard.press('Control+Shift+G'); await counted('2 of 10');
  // The buttons go on too, and the box keeps the focus, as a browser's find does.
  await page.click('.find-bar button[aria-label="Next match"]'); await counted('3 of 10');
  assert.equal((await state()).focus, true);
  await page.click('.find-bar button[aria-label="Previous match"]'); await counted('2 of 10');
  // Round from the last to the first and back; the match far down is scrolled to.
  for (let i = 0; i < 8; i++) await page.keyboard.press('Enter');
  await counted('10 of 10'); assert.equal((await state()).at, 37); await inView();
  await page.keyboard.press('Enter'); await counted('1 of 10'); assert.equal((await state()).at, 1);
  await page.keyboard.press('Shift+Enter'); await counted('10 of 10');
  // With motion reduced the match is in view at once.
  await page.evaluate(() => { document.documentElement.dataset.motion = 'reduce'; });
  await page.keyboard.press('Enter'); await counted('1 of 10');
  assert.equal((await state()).inView, true);
  await page.evaluate(() => { delete document.documentElement.dataset.motion; });
  await page.keyboard.press('Escape');
});

test('the marks stay through renderAll, a full redraw, a reply that ends and a message changed in place', async () => {
  const id = await fresh(); await toTop(); await page.focus('#input');
  await page.keyboard.press('Control+f'); await page.keyboard.type('apple'); await counted('1 of 10');
  await page.keyboard.press('Enter'); await page.keyboard.press('Enter'); await counted('3 of 10');
  const same = async (count, at, all) => { const s = await state(); assert.deepEqual([s.count, s.at, s.all, s.now, s.good], [count, at, all, 1, true]); };
  await renderAll(); await same('3 of 10', 5, 10);
  await fullDraw(); await same('3 of 10', 5, 10);
  // A reply that ends: the question and the reply both say apple, and the count follows.
  await ui.say('say: One more apple for the road.'); await ui.reply(/One more apple for the road/);
  await counted('3 of 12'); await same('3 of 12', 5, 12);
  // A message after the current one changed: one match less.
  await ui.sl(id => { const sl = window.__sl, c = sl.chats.find(x => x.id === id); c.messages[21].content[0].text = 'Cider needs a sharp pear.'; sl.saveChats(); sl.renderAll(); }, id);
  await same('3 of 11', 5, 11);
  // The current message lost its word: the next match after it is the current one.
  await ui.sl(id => { const sl = window.__sl, c = sl.chats.find(x => x.id === id); c.messages[5].content[0].text = 'Store each pear in a cool cellar.'; sl.saveChats(); sl.renderAll(); }, id);
  await same('3 of 10', 9, 10);
  await page.focus('.find-bar input'); await page.keyboard.press('Escape');
});

test('Esc closes Find: no marks, the focus back where it was', async () => {
  await fresh(); await toTop();
  const copy = page.locator('#thread > .msg-assistant').first().locator('.msg-actions button').first();
  await copy.focus();
  const label = await copy.getAttribute('aria-label');
  await page.keyboard.press('Control+f'); await page.keyboard.type('apple'); await counted('1 of 10');
  await page.keyboard.press('Escape');
  let s = await state();
  assert.deepEqual([s.open, s.all, s.now], [false, 0, 0]);
  assert.equal(await page.evaluate(() => document.activeElement.closest('#thread > .msg-assistant') === document.querySelector('#thread > .msg-assistant')), true);
  assert.equal(await focused(), label, 'the button that had the focus has it again');
  // The box offers the last words of this chat, selected; Close find gives the focus back as Esc does.
  await page.focus('#input'); await page.keyboard.press('Control+f');
  s = await state();
  assert.deepEqual([s.open, s.value, s.focus], [true, 'apple', true]);
  assert.deepEqual(await page.evaluate(() => { const f = document.querySelector('.find-bar input'); return [f.selectionStart, f.selectionEnd]; }), [0, 5]);
  assert.deepEqual([s.count, s.all], ['1 of 10', 10], 'the words offered are found at once');
  await page.click('.find-bar button[aria-label="Close find"]');
  s = await state();
  assert.deepEqual([s.open, s.all], [false, 0]);
  assert.equal(await focused(), 'input');
  // Esc on a button of the bar closes it too.
  await page.keyboard.press('Control+f'); await page.focus('.find-bar button[aria-label="Next match"]'); await page.keyboard.press('Escape');
  assert.equal((await state()).open, false);
  assert.equal(await focused(), 'input');
});

test("a second Ctrl+F in the box is the browser's own", async () => {
  await fresh(); await page.focus('#input'); await watchKeys();
  await page.keyboard.press('Control+f');
  assert.equal((await state()).focus, true);
  await page.keyboard.press('Control+f');
  assert.deepEqual(await keys(), [true, false], 'the second one is left to the browser');
  assert.deepEqual([(await state()).open, (await state()).focus], [true, true]);
  await page.keyboard.press('Escape');
  // Settings, the palette and the start screen leave Ctrl+F to the browser.
  await page.focus('#input'); await page.keyboard.press('Control+Comma'); await page.waitForSelector('#settings[open]');
  await page.keyboard.press('Control+f');
  assert.deepEqual(await keys(), [false]);
  assert.equal((await state()).open, false);
  await page.keyboard.press('Escape'); await page.waitForFunction(() => !document.getElementById('settings').open);
  await page.keyboard.press('Control+k'); await page.waitForSelector('#palette[open]');
  await page.keyboard.press('Control+f');
  assert.deepEqual(await keys(), [false]);
  assert.equal((await state()).open, false);
  await page.keyboard.press('Escape'); await page.waitForFunction(() => !document.getElementById('palette').open);
  await page.click('#newChat'); await page.focus('#input');
  await page.keyboard.press('Control+f');
  assert.deepEqual(await keys(), [false]);
  assert.equal((await state()).open, false);
});

test('a search result opens the chat at its first match, marked', async () => {
  const id = await fresh('loquat');
  const other = await put('Medlar jelly', [{ role: 'user', content: [{ type: 'text', text: 'How long do I boil it?' }] },
    { role: 'assistant', content: [{ type: 'text', text: 'About twenty minutes, then test a drop on a cold plate.' }], provider: 'anthropic', model: 'claude-haiku-5-5' }]);
  await page.click('#newChat');
  await search('loquat');
  await page.click(`#chatList .chat-link[data-key="chat:${id}"]`);
  await until('Find with the words', async () => (await state('loquat')).count === '1 of 1');
  let s = await state('loquat');
  assert.deepEqual([s.open, s.value, s.all, s.now, s.at, s.word, s.good, s.focus], [true, 'loquat', 1, 1, 30, 'loquat', true, true]);
  assert.equal(await ui.sl(() => window.__sl.app.currentId), id);
  await inView('loquat');
  await page.keyboard.press('Escape');
  // Found by its title only: the chat opens at its end, without Find.
  await search('medlar');
  await page.click(`#chatList .chat-link[data-key="chat:${other}"]`);
  await page.waitForFunction(other => window.__sl.app.currentId === other, other);
  await sleep(300);
  s = await state('medlar');
  assert.deepEqual([s.open, s.all], [false, 0]);
  assert.equal(await page.evaluate(() => { const sc = document.getElementById('scroll'); return sc.scrollHeight - sc.scrollTop - sc.clientHeight < 90; }), true, 'at its end');
  assert.equal(await focused(), 'input');
  // Words with a label: the label is no word to find.
  await ui.sl(id => { const sl = window.__sl, c = sl.chats.find(x => x.id === id); c.labels = ['fruit']; sl.saveChats(); sl.renderAll(); }, id);
  await search('#fruit Loquat');
  await page.click(`#chatList .chat-link[data-key="chat:${id}"]`);
  await until('Find with the words', async () => (await state('loquat')).count === '1 of 1');
  assert.equal((await state('loquat')).value, 'Loquat');
  await page.keyboard.press('Escape');
  await search('');
});

test('a chat still being fetched whole opens Find from the list, and goes to the first match once it is drawn whole', async () => {
  // Stands in for core/sync.js: the copy here is marked shortened (_slim) once it is open, its message 30 without the
  // word, and Find is opened as a result of the list opens it. Then the whole copy takes its place, as a pull puts it.
  const id = await fresh('juniper', 'Juniper notes');
  await ui.sl(id => { const sl = window.__sl, c = sl.chats.find(x => x.id === id); c._slim = true; c.messages[30].content[0].text = 'Question 30: (shortened)'; sl.renderAll(); }, id);
  assert.equal(await page.evaluate(async () => (await import('/app/ui/findbar.js')).openFind('juniper', { from: 'list' })), true);
  let s = await state('juniper');
  assert.deepEqual([s.open, s.count, s.all], [true, 'No matches', 0], 'open, waiting for the whole chat');
  await ui.sl(id => {
    const sl = window.__sl, at = sl.chats.findIndex(x => x.id === id), whole = structuredClone(sl.chats[at]);
    delete whole._slim; whole.messages[30].content[0].text = 'Does a juniper need a partner tree?';
    sl.chats[at] = whole; sl.renderAll();
  }, id);
  await until('the first match', async () => (await state('juniper')).count === '1 of 1');
  s = await state('juniper');
  assert.deepEqual([s.at, s.word, s.good], [30, 'juniper', true]);
  await inView('juniper'); await sleep(700);                          // the smooth scroll there is over
  // Once there, a draw keeps the match where it is: it does not go to the first match again.
  await page.evaluate(() => { document.getElementById('scroll').scrollTop = 0; });
  await renderAll(); await sleep(400);
  assert.equal(await page.evaluate(() => document.getElementById('scroll').scrollTop), 0);
  await page.focus('.find-bar input'); await page.keyboard.press('Escape');
});

test('Find in chat is in the menu of the chat and in Ctrl+K', async () => {
  const id = await fresh('rowan');
  await page.click('#topTitleBtn'); await page.waitForSelector('.menu');
  const all = await lines();
  assert.equal(all[all.indexOf('Archive') + 1], 'Find in chat', 'right after Archive: ' + all.join(', '));
  await page.locator('.menu [role=menuitem]', { hasText: /^Find in chat$/ }).click();
  let s = await state();
  assert.deepEqual([s.open, s.focus], [true, true]);
  await page.keyboard.type('apple'); await until('marks', async () => (await state()).all === 10);
  await page.keyboard.press('Escape');
  assert.equal(await focused(), 'topTitleBtn', 'back to the title, whose menu opened Find');
  // From the ⋯ of a chat that is not open: that chat opens first.
  const other = await put('Hedge notes', [{ role: 'user', content: [{ type: 'text', text: 'Which hedge for birds?' }] },
    { role: 'assistant', content: [{ type: 'text', text: 'Hawthorn, with an apple here and there.' }], provider: 'anthropic', model: 'claude-haiku-5-5' }]);
  assert.equal(await ui.sl(() => window.__sl.app.currentId), other);
  await page.locator(`#chatList .chat-more[data-key="chat-more:${id}"]`).click(); await page.waitForSelector('.menu');
  await page.locator('.menu [role=menuitem]', { hasText: /^Find in chat$/ }).click();
  assert.equal(await ui.sl(() => window.__sl.app.currentId), id);
  s = await state();
  assert.deepEqual([s.open, s.focus, s.value, s.all], [true, true, 'apple', 10]);
  await page.keyboard.press('Escape');
  // The palette: This chat › Find in chat.
  await page.focus('#input'); await page.keyboard.press('Control+k'); await page.waitForSelector('#palette[open]');
  await page.keyboard.type('find in chat');
  const first = await page.$$eval('#palette [role=option]', os => os.slice(0, 1).map(o => [o.querySelector('.pal-label').textContent, (o.querySelector('.pal-where') || {}).textContent]));
  assert.deepEqual(first, [['Find in chat', 'This chat']]);
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => !document.getElementById('palette').open);
  // The palette runs its line on the close of its dialog, an event that comes a moment later.
  await until('Find open', async () => (await state()).open);
  s = await state();
  assert.deepEqual([s.open, s.focus], [true, true]);
  await page.keyboard.press('Escape');
  assert.equal(await focused(), 'input');
});

test('opening another chat or New chat closes Find', async () => {
  const a = await fresh('hazel'), b = await put('Plum notes', [{ role: 'user', content: [{ type: 'text', text: 'An apple or a plum?' }] },
    { role: 'assistant', content: [{ type: 'text', text: 'A plum ripens first.' }], provider: 'anthropic', model: 'claude-haiku-5-5' }]);
  await openChat(a); await page.focus('#input');
  await page.keyboard.press('Control+f'); await page.keyboard.type('apple'); await until('marks', async () => (await state()).all === 10);
  await page.click(`#chatList .chat-link[data-key="chat:${b}"]`);
  let s = await state();
  assert.deepEqual([s.open, s.all, s.now], [false, 0, 0], 'closed when another chat is shown');
  assert.equal(await focused(), 'input', 'the focus where opening the chat put it');
  await page.click(`#chatList .chat-link[data-key="chat:${a}"]`);
  await page.keyboard.press('Control+f'); await until('marks', async () => (await state()).all === 10);
  await page.click('#newChat');
  s = await state();
  assert.deepEqual([s.open, s.all], [false, 0], 'closed by New chat');
});

test('Enter after a change in place finds the matches again', async () => {
  await fresh('yew'); await toTop(); await page.focus('#input');
  await page.keyboard.press('Control+f'); await page.keyboard.type('apple'); await counted('1 of 10');
  // A text node of a matched message is replaced without a draw (as KaTeX or a Python result can do).
  await page.evaluate(() => {
    const box = document.getElementById('thread').children[9], w = document.createTreeWalker(box, NodeFilter.SHOW_TEXT);
    for (let n = w.nextNode(); n; n = w.nextNode()) if (/apple/.test(n.data)) { n.replaceWith(document.createTextNode(n.data.replace(/apple/g, 'pear'))); return; }
  });
  await page.keyboard.press('Enter');
  await counted('2 of 9');
  let s = await state();
  assert.deepEqual([s.all, s.good, s.at], [9, true, 2]);
  // A text node whose text changed in place.
  await page.evaluate(() => {
    const box = document.getElementById('thread').children[13], w = document.createTreeWalker(box, NodeFilter.SHOW_TEXT);
    for (let n = w.nextNode(); n; n = w.nextNode()) if (/apple/.test(n.data)) { n.data = n.data.replace(/apple/g, 'plum'); return; }
  });
  await page.keyboard.press('Enter');
  await counted('3 of 8');
  s = await state();
  assert.deepEqual([s.all, s.good, s.at], [8, true, 5]);
  await page.keyboard.press('Escape');
});

test('a private chat keeps no query: Find opens empty there the second time', async () => {
  await ui.sl(() => {
    const sl = window.__sl, at = Date.now(), id = 'fcp' + at.toString(36);
    sl.chats.push({ id, title: 'Private', private: true, createdAt: at, updatedAt: at, messages: [
      { role: 'user', content: [{ type: 'text', text: 'A secret apple?' }] }, { role: 'assistant', content: [{ type: 'text', text: 'One apple, kept quiet.' }], provider: 'anthropic', model: 'claude-haiku-5-5' }] });
    sl.openChat(id);
  });
  assert.equal(await page.evaluate(() => document.getElementById('topTitleBtn').disabled), true, 'a private chat has no menu');
  await page.focus('#input'); await page.keyboard.press('Control+f');
  assert.deepEqual([(await state()).open, (await state()).value], [true, '']);
  await page.keyboard.type('apple'); await counted('1 of 2');
  await page.keyboard.press('Escape');
  await page.keyboard.press('Control+f');
  assert.deepEqual([(await state()).open, (await state()).value, (await state()).all], [true, '', 0], 'nothing kept of what was typed');
  await page.keyboard.press('Escape');
  // A chat that is kept offers its last words.
  const id = await fresh('elder'); await page.focus('#input');
  await page.keyboard.press('Control+f'); await page.keyboard.type('apple'); await until('marks', async () => (await state()).all === 10);
  await page.keyboard.press('Escape'); await page.keyboard.press('Control+f');
  assert.equal((await state()).value, 'apple');
  await page.keyboard.press('Escape');
  assert.ok(id);
});

test('a screen reader hears the count and the words around the match', async () => {
  await fresh('aspen'); await toTop(); await page.focus('#input');
  await page.keyboard.press('Control+f');
  assert.deepEqual(await page.evaluate(() => { const b = document.querySelector('.find-bar'), f = b.querySelector('input');
    return [b.getAttribute('role'), b.getAttribute('aria-label'), f.getAttribute('aria-label'), f.placeholder, f.getAttribute('enterkeyhint'), f.autocomplete, f.spellcheck,
      b.querySelector('.find-count').getAttribute('aria-hidden'), b.querySelector('[role=status]').classList.contains('sr'),
      [...b.querySelectorAll('button')].map(x => x.getAttribute('aria-label') + ' | ' + x.title)]; }),
  ['search', 'Find in this chat', 'Find in this chat', 'Find in this chat', 'next', 'off', false, 'true', true,
    ['Previous match | Previous match (Shift+Enter)', 'Next match | Next match (Enter)', 'Close find | Close find (Esc)']]);
  await page.keyboard.type('apple'); await counted('1 of 10');
  let s = await state();
  assert.match(s.status, /^1 of 10: An apple tree wants full sun and room to grow\./);
  assert.ok(s.status.length < 110 && !/\n/.test(s.status), s.status);
  await page.keyboard.press('Enter'); await page.keyboard.press('Enter'); await counted('3 of 10');
  assert.match((await state()).status, /^3 of 10: Store each apple in a cool cellar\./);
  // The words around a match far into a long text are cut to 40 characters each side.
  await page.keyboard.press('Enter'); await counted('4 of 10');
  assert.equal((await state()).status, '4 of 10: A crab apple helps the bees. Notes for row 9: water…');
  // A draw that changes nothing says nothing new.
  await page.evaluate(() => { const st = document.querySelector('.find-bar [role=status]'); window.__said = 0; new MutationObserver(() => { window.__said++; }).observe(st, { childList: true, characterData: true, subtree: true }); });
  await renderAll(); await sleep(100);
  assert.equal(await page.evaluate(() => window.__said), 0);
  await page.fill('.find-bar input', 'zzqq'); await counted('No matches');
  assert.equal((await state()).status, 'No matches');
  await page.keyboard.press('Escape');
});

test('typing waits as the search box does, and more than a thousand matches count as 1,000+', async () => {
  await put('Many matches', [{ role: 'user', content: [{ type: 'text', text: 'Say kiwi many times.' }] },
    { role: 'assistant', content: [{ type: 'text', text: Array(1200).fill('kiwi').join(' ') }], provider: 'anthropic', model: 'claude-haiku-5-5' }]);
  await toTop(); await page.focus('#input'); await page.keyboard.press('Control+f');
  await page.evaluate(() => {
    const c = document.querySelector('.find-bar .find-count'), f = document.querySelector('.find-bar input');
    window.__counts = []; window.__typed = [];
    new MutationObserver(() => window.__counts.push({ at: performance.now(), text: c.textContent })).observe(c, { childList: true, characterData: true, subtree: true });
    f.addEventListener('input', () => window.__typed.push(performance.now()));
  });
  await page.keyboard.type('kiwi', { delay: 20 });
  await until('the count', async () => (await state('kiwi')).count === '1 of 1,000+');
  const r = await page.evaluate(() => ({ counts: window.__counts.filter(x => x.text), typed: window.__typed }));
  assert.equal(r.typed.length, 4);
  assert.equal(r.counts.length, 1, 'looked for once, after the last key: ' + JSON.stringify(r.counts));
  assert.ok(r.counts[0].at - r.typed[3] >= 100, `looked for ${(r.counts[0].at - r.typed[3]).toFixed(0)} ms after the last key`);
  const s = await state('kiwi');
  assert.deepEqual([s.all, s.now, s.at, s.good], [1000, 1, 0, true]);
  assert.equal(s.status, '1 of 1,000+: Say kiwi many times.');
  await page.keyboard.press('Enter'); await until('the next', async () => (await state('kiwi')).count === '2 of 1,000+');
  assert.equal((await state('kiwi')).at, 1);
  await page.keyboard.press('Escape');
});

test('with forced colours the box of Find that has the focus is outlined', async () => {
  await fresh('alder'); await page.focus('#input');
  await page.emulateMedia({ forcedColors: 'active' });
  try {
    await page.keyboard.press('Control+f');
    const ring = () => page.evaluate(() => { const s = getComputedStyle(document.querySelector('.find-bar')); return [s.outlineStyle, s.outlineWidth]; });
    assert.deepEqual(await ring(), ['solid', '2px']);
    await page.focus('#input');
    assert.equal((await ring())[0], 'none', 'only while the box has the focus');
    await page.focus('.find-bar input'); await page.keyboard.press('Escape');
  } finally { await page.emulateMedia({ forcedColors: 'none' }); }
});

test('a browser without the Custom Highlight API marks the message of the current match', async () => {
  const old = await open(app);
  try {
    const p = old.page;
    await old.ctx.addInitScript(() => { try { delete CSS.highlights; } catch {} try { Object.defineProperty(CSS, 'highlights', { value: undefined, configurable: true }); } catch {} });
    await old.reload();
    assert.equal(await p.evaluate(() => !!(window.CSS && CSS.highlights)), false);
    await old.sl(messages => { const sl = window.__sl, at = Date.now(), id = 'fco' + at.toString(36); sl.chats.push({ id, title: 'Old browser', titled: true, createdAt: at, updatedAt: at, messages }); sl.saveChats(); sl.openChat(id); }, orchard('birch'));
    await p.evaluate(() => { document.getElementById('scroll').scrollTop = 0; });
    await p.focus('#input'); await p.keyboard.press('Control+f'); await p.keyboard.type('apple');
    await counted('1 of 10', p);
    const marked = () => p.evaluate(() => [...document.querySelectorAll('#thread > .is-find-now')].map(n => [...document.getElementById('thread').children].indexOf(n)));
    assert.deepEqual(await marked(), [1]);
    await p.keyboard.press('Enter'); await p.keyboard.press('Enter'); await counted('3 of 10', p);
    assert.deepEqual(await marked(), [5]);
    await p.keyboard.press('Escape');
    assert.deepEqual(await marked(), []);
    assert.deepEqual(old.errors, []);
  } finally { await old.close(); }
});

test('on a phone the bar is under the title, its buttons 40 px high, a result opens at the match without the keyboard, also after Close, and Ctrl+F puts the list away', async () => {
  const phone = await open(app, { viewport: { width: 390, height: 844 }, context: { hasTouch: true, isMobile: true } });
  try {
    const p = phone.page;
    const id = await phone.sl(messages => { const sl = window.__sl, at = Date.now(), id = 'fcm' + at.toString(36); sl.chats.push({ id, title: 'Phone orchard', titled: true, createdAt: at, updatedAt: at, messages }); sl.saveChats(); sl.openChat(id); return id; }, orchard('sloe'));
    await sleep(800);
    await p.tap('#topTitleBtn'); await p.waitForSelector('.menu');
    await p.locator('.menu [role=menuitem]', { hasText: /^Find in chat$/ }).tap();
    const box = await p.evaluate(() => {
      const b = document.querySelector('.find-bar'), top = document.querySelector('.topbar').getBoundingClientRect(), r = b.getBoundingClientRect();
      return { open: !b.hidden, below: r.top >= top.bottom - 1, width: r.width, buttons: [...b.querySelectorAll('button')].map(x => x.getBoundingClientRect().height),
        field: b.querySelector('input').getBoundingClientRect().height, scrollTop: document.getElementById('scroll').getBoundingClientRect().top >= r.bottom - 1 };
    });
    assert.deepEqual([box.open, box.below, box.scrollTop], [true, true, true], JSON.stringify(box));
    assert.ok(box.width >= 380, 'as wide as the screen: ' + box.width);
    assert.ok(box.buttons.length === 3 && box.buttons.every(h => h >= 40), 'buttons: ' + box.buttons);
    assert.ok(box.field >= 40, 'field: ' + box.field);
    await p.keyboard.type('apple'); await until('marks', async () => (await state('apple', p)).all === 10);
    await p.locator('.find-bar button[aria-label="Close find"]').tap();
    assert.equal((await state('apple', p)).open, false);
    // A result of the list on a phone: the list goes away, the chat opens at the match, and no field has the focus.
    await phone.sl(() => window.__sl.newChat());
    await p.tap('#openSide'); await p.waitForFunction(() => !document.getElementById('app').classList.contains('side-closed'));
    await search('sloe', p);
    await p.locator(`#chatList .chat-link[data-key="chat:${id}"]`).tap();
    await until('Find with the words', async () => (await state('sloe', p)).count === '1 of 1');
    const s = await state('sloe', p);
    assert.deepEqual([s.open, s.at, s.focus], [true, 30, false]);
    assert.equal(await p.evaluate(() => document.getElementById('app').classList.contains('side-closed')), true);
    const typing = () => p.evaluate(() => { const a = document.activeElement; return !!a && /^(INPUT|TEXTAREA)$/.test(a.tagName) ? a.id || a.className : null; });
    assert.equal(await typing(), null, 'no keyboard');
    await inView('sloe', p);
    // Next and Close leave the keyboard down too: the message box that opening the chat focused does not get the focus.
    await p.locator('.find-bar button[aria-label="Next match"]').tap();
    assert.equal(await typing(), null, 'no keyboard after Next');
    await p.locator('.find-bar button[aria-label="Close find"]').tap();
    assert.equal((await state('sloe', p)).open, false);
    assert.equal(await typing(), null, 'no keyboard after Close');
    // Ctrl+F (a keyboard on a tablet) while the list lies over the chat: the list goes, so that the box of Find is seen.
    await p.tap('#openSide'); await p.waitForFunction(() => !document.getElementById('app').classList.contains('side-closed'));
    await p.focus('#search'); await p.keyboard.press('Control+f');
    const seen = await p.evaluate(() => {
      const f = document.querySelector('.find-bar input'), r = f.getBoundingClientRect(), top = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
      return { side: !document.getElementById('app').classList.contains('side-closed'), focus: document.activeElement === f, covered: top !== f ? (top && (top.id || top.className)) : null };
    });
    assert.deepEqual(seen, { side: false, focus: true, covered: null });
    await p.keyboard.press('Escape');
    assert.deepEqual(phone.errors, []);
  } finally { await phone.close(); }
});

// The contrast of the words under a mark, read from a picture of it: the commonest colour is the ground of the mark, and
// the letters are the colour that stands out most from it (the full colour of a letter's stem, past its soft edges).
const readsAt = (p, png) => p.evaluate(async b64 => {
  const img = new Image(); img.src = 'data:image/png;base64,' + b64; await img.decode();
  const cv = document.createElement('canvas'); cv.width = img.width; cv.height = img.height;
  const g = cv.getContext('2d'); g.drawImage(img, 0, 0);
  const d = g.getImageData(0, 0, cv.width, cv.height).data, seen = new Map();
  for (let i = 0; i < d.length; i += 4) { const k = d[i] << 16 | d[i + 1] << 8 | d[i + 2]; seen.set(k, (seen.get(k) || 0) + 1); }
  const lum = k => [k >> 16, (k >> 8) & 255, k & 255].map(x => { x /= 255; return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4; })
    .reduce((s, x, i) => s + x * [0.2126, 0.7152, 0.0722][i], 0);
  const ground = lum([...seen].sort((a, b) => b[1] - a[1])[0][0]);
  let best = 1;
  for (const k of seen.keys()) { const l = lum(k); best = Math.max(best, (Math.max(l, ground) + 0.05) / (Math.min(l, ground) + 0.05)); }
  return Math.round(best * 100) / 100;
}, png.toString('base64'));

test('every word under a mark reads at 4.5:1 or more in light and dark, also in highlighted code and a quote', async () => {
  const text = ['> A quoted apple from the old book.', '', `${FENCE}python`, 'fruit = "apple"  # apple', 'def apple(): pass', FENCE].join('\n');
  await put('Marked colours', [{ role: 'user', content: [{ type: 'text', text: 'Which apple colours?' }] },
    { role: 'assistant', content: [{ type: 'text', text }], provider: 'anthropic', model: 'claude-haiku-5-5' }]);
  await until('the code coloured', () => page.evaluate(() => !!document.querySelector('#thread .hljs-comment')));
  const theme = await page.evaluate(() => { const r = document.documentElement; r.dataset.motion = 'reduce'; return r.dataset.theme; });
  try {
    await toTop(); await page.focus('#input'); await page.keyboard.press('Control+f'); await page.keyboard.type('apple');
    await counted('1 of 5');
    for (const look of ['light', 'dark']) {
      await page.evaluate(t => { document.documentElement.dataset.theme = t; }, look); await sleep(200);
      const marks = await page.evaluate(() => [...CSS.highlights.get('sl-find')].map(r => {
        const b = r.getBoundingClientRect(), p = r.startContainer.parentElement;
        return { where: p.closest('blockquote') ? 'quote' : p.className || p.tagName, x: b.x, y: b.y, width: b.width, height: b.height };
      }));
      assert.deepEqual(marks.map(m => m.where), ['bubble', 'quote', 'hljs-string', 'hljs-comment', 'hljs-title function_']);
      for (const m of marks) {
        const png = await page.screenshot({ clip: { x: Math.ceil(m.x) + 1, y: Math.ceil(m.y) + 1, width: Math.floor(m.width) - 3, height: Math.floor(m.height) - 3 } });
        const ratio = await readsAt(page, png);
        assert.ok(ratio >= 4.5, `${look}: the marked word in ${m.where} reads at ${ratio}:1`);
      }
    }
  } finally {
    await page.evaluate(t => { const r = document.documentElement; r.dataset.theme = t; delete r.dataset.motion; }, theme);
    await page.focus('.find-bar input'); await page.keyboard.press('Escape');
  }
});

test('past a thousand places, Find marks those where one reads: a long chat opened at its end goes on from there', async () => {
  const say = (i, text) => (i % 2 ? { role: 'assistant', content: [{ type: 'text', text }], provider: 'anthropic', model: 'claude-haiku-5-5' } : { role: 'user', content: [{ type: 'text', text }] });
  const long = Array.from({ length: 800 }, (_, i) => say(i, i % 2 ? `Reply ${i}: the apple and another apple and a third apple.` : `Question ${i}?`));
  long[797] = say(797, 'Reply 797: the very last apple, the one read now.');
  await put('Long apples', long);
  await page.waitForFunction(() => document.getElementById('thread').children.length === 800);
  assert.equal(await page.evaluate(() => { const s = document.getElementById('scroll'); return s.scrollHeight - s.scrollTop - s.clientHeight < 90; }), true, 'open at its end');
  const lastMarked = () => page.evaluate(() => [...CSS.highlights.get('sl-find')].some(r => document.getElementById('thread').children[797].contains(r.startContainer)));
  await page.focus('#input'); await page.keyboard.press('Control+f'); await page.keyboard.type('apple');
  await until('the count', async () => / of 1,000\+$/.test((await state()).count));
  let s = await state();
  assert.ok(s.at >= 780, 'the first match where one reads, not at the top: in message ' + s.at);
  assert.equal(s.all, 1000);
  assert.equal(await lastMarked(), true, 'the last reply is marked');
  await inView();
  // Enter goes on to the last reply; a draw keeps the marks where one reads.
  for (let i = 0; i < 40 && (await state()).at !== 797; i++) await page.keyboard.press('Enter');
  s = await state();
  assert.deepEqual([s.at, s.word], [797, 'apple']);
  await renderAll();
  s = await state();
  assert.deepEqual([s.at, s.all, s.good], [797, 1000, true]);
  assert.equal(await lastMarked(), true);
  await page.keyboard.press('Escape');
});

test('past a thousand places, the replies just above where one reads are marked too, and Shift+Enter reaches them, also after a redraw', async () => {
  const say = (i, text) => (i % 2 ? { role: 'assistant', content: [{ type: 'text', text }], provider: 'anthropic', model: 'claude-haiku-5-5' } : { role: 'user', content: [{ type: 'text', text }] });
  const long = Array.from({ length: 800 }, (_, i) => say(i, i % 2 ? `Reply ${i}: the apple and another apple and a third apple.` : `Question ${i}?`));
  long[797] = say(797, 'Reply 797: the very last apple, the one read now.');
  await put('Long apples above', long);
  await page.waitForFunction(() => document.getElementById('thread').children.length === 800);
  // The places of the messages in sight that hold the word but have no mark on it, and the marks in one message.
  const unmarked = () => page.evaluate(() => {
    const th = document.getElementById('thread'), s = document.getElementById('scroll').getBoundingClientRect();
    const marked = new Set([...CSS.highlights.get('sl-find')].map(r => r.startContainer.parentElement.closest('#thread > *')));
    return [...th.children].map((n, i) => [n, i, n.getBoundingClientRect()])
      .filter(([n, , b]) => b.bottom > s.top && b.top < s.bottom && /apple/.test(n.textContent) && !marked.has(n)).map(([, i]) => i);
  });
  const marks = at => page.evaluate(at => [...CSS.highlights.get('sl-find')].filter(r => document.getElementById('thread').children[at].contains(r.startContainer)).length, at);
  await page.focus('#input'); await page.keyboard.press('Control+f'); await page.keyboard.type('apple');
  await until('the count', async () => / of 1,000\+$/.test((await state()).count));
  await inView();
  let s = await state();
  const at = s.at;
  assert.ok(at >= 780, 'the first match where one reads: in message ' + at);
  assert.deepEqual(await unmarked(), [], 'every place in sight is marked');
  // The match before is the one just above: in the same reply, or the last of the reply before it.
  await page.keyboard.press('Shift+Enter');
  s = await state();
  assert.ok(s.at === at || s.at === at - 2, `Shift+Enter from message ${at} went to message ${s.at}`);
  // On to the last reply, then a redraw (the end of a reply, news of a sync): the replies above it keep their marks.
  for (let i = 0; i < 40 && (await state()).at !== 797; i++) await page.keyboard.press('Enter');
  assert.equal((await state()).at, 797);
  await renderAll();
  assert.deepEqual([await marks(793), await marks(795), await marks(797)], [3, 3, 1], 'the marks after renderAll');
  await inView();
  assert.deepEqual(await unmarked(), [], 'every place in sight is marked after renderAll');
  await page.keyboard.press('Shift+Enter');
  assert.deepEqual([(await state()).at, (await state()).word], [795, 'apple'], 'Shift+Enter after renderAll');
  await fullDraw();
  assert.deepEqual([await marks(793), await marks(795)], [3, 3], 'the marks after a full draw');
  for (let i = 0; i < 3; i++) await page.keyboard.press('Shift+Enter');
  assert.equal((await state()).at, 793);
  // A screen higher up the places are marked as well.
  await inView();
  await page.evaluate(() => { const s = document.getElementById('scroll'); s.scrollTop -= s.clientHeight; });
  assert.deepEqual(await unmarked(), [], 'every place in sight a screen higher up is marked');
  await page.keyboard.press('Escape');
});

// A long last reply that alone holds more places than half of all Find marks, under many places above it: Find opened
// where one reads goes on in that reply, the places in sight are marked, and a place far down that reply is reached
// and stays the current one through a redraw.
test('past a thousand places, a long reply one reads keeps its own places, also those far down it', async () => {
  const say = (i, text) => (i % 2 ? { role: 'assistant', content: [{ type: 'text', text }], provider: 'anthropic', model: 'claude-haiku-5-5' } : { role: 'user', content: [{ type: 'text', text }] });
  const msgs = Array.from({ length: 200 }, (_, i) => say(i, i % 2 ? `Reply ${i}: apple, apple, apple, apple, apple and apple.` : `Question ${i}?`));
  msgs[199] = say(199, Array.from({ length: 700 }, (_, n) => `Line ${n}: one apple.`).join('\n\n'));
  await put('A long last reply', msgs);
  await page.waitForFunction(() => document.getElementById('thread').children.length === 200);
  const where = () => page.evaluate(() => {
    const th = document.getElementById('thread'), s = document.getElementById('scroll').getBoundingClientRect(), last = th.children[199];
    const all = [...CSS.highlights.get('sl-find')], now = [...(CSS.highlights.get('sl-find-now') || [])][0];
    const line = r => { const m = /Line (\d+)/.exec(r.startContainer.data); return m ? +m[1] : null; };
    const marked = new Set(all.filter(r => last.contains(r.startContainer)).map(line));
    const seen = [...last.querySelectorAll('p')].filter(q => { const b = q.getBoundingClientRect(); return b.bottom > s.top && b.top < s.bottom; })
      .map(q => +(/Line (\d+)/.exec(q.textContent) || [0, -1])[1]).filter(n => n >= 0);
    return { inLast: !!now && last.contains(now.startContainer), line: now ? line(now) : null, unmarked: seen.filter(n => !marked.has(n)) };
  });
  await page.evaluate(() => { const s = document.getElementById('scroll'); s.scrollTop = s.scrollHeight; });
  await page.focus('#input'); await page.keyboard.press('Control+f'); await page.keyboard.type('apple');
  await until('the count', async () => / of 1,000\+$/.test((await state()).count));
  await inView();
  let w = await where();
  assert.equal(w.inLast, true, 'Find opens in the long reply one reads');
  assert.deepEqual(w.unmarked, [], 'every line of it in sight is marked');
  // Up to line 650 of that reply, then a redraw: it stays the current match.
  for (let i = 0; i < 200 && !(w.inLast && w.line === 650); i++) {
    await page.keyboard.press(w.inLast && w.line > 650 ? 'Shift+Enter' : 'Enter');
    w = await where();
  }
  assert.deepEqual([w.inLast, w.line], [true, 650], 'line 650 of the last reply is reached');
  await renderAll();
  w = await where();
  assert.deepEqual([w.inLast, w.line], [true, 650], 'still the current match after renderAll');
  await page.keyboard.press('Escape');
});

test('Enter after Edit message took the place of the current match goes to the match after it, not past it', async () => {
  await fresh('rowan'); await toTop(); await page.focus('#input');
  await page.keyboard.press('Control+f'); await page.keyboard.type('apple'); await counted('1 of 10');
  await page.keyboard.press('Enter'); await counted('2 of 10');
  assert.equal((await state()).at, 2);
  // Edit message puts its box in the place of question 2, without a draw.
  const q = page.locator('#thread > *').nth(2);
  await q.hover(); await q.locator('button[aria-label="Edit message"]').click();
  await page.waitForSelector('#thread > .edit-box textarea');
  await page.focus('.find-bar input'); await page.keyboard.press('Enter');
  await counted('2 of 9');
  assert.deepEqual([(await state()).at, (await state()).good], [5, true]);
  await page.keyboard.press('Shift+Enter'); await counted('1 of 9');
  assert.equal((await state()).at, 1);
  await page.keyboard.press('Escape');
  await page.locator('#thread > .edit-box button', { hasText: /^Cancel$/ }).click();
});

test('Delete message of an earlier question, and its Undo, keep the mark on the same match', async () => {
  const id = await fresh('medlar'); await toTop(); await page.focus('#input');
  await page.keyboard.press('Control+f'); await page.keyboard.type('apple'); await counted('1 of 10');
  for (let i = 0; i < 4; i++) await page.keyboard.press('Enter');
  await counted('5 of 10');
  assert.equal((await state()).at, 13);
  // Question 4 goes with its reply 5, which says apple once: reply 13 is message 11 now, and still the current match.
  await page.click(`#msgdel-${id}-4`);
  await page.waitForSelector('#toast.is-on .toast-undo');
  await counted('4 of 9');
  let s = await state();
  assert.deepEqual([s.at, s.good], [11, true]);
  assert.match(s.status, /^4 of 9: Prune the apple in late winter\./);
  await page.click('#toast .toast-undo');
  await counted('5 of 10');
  s = await state();
  assert.deepEqual([s.at, s.good], [13, true]);
  assert.match(s.status, /^5 of 10: Prune the apple in late winter\./);
  await page.focus('.find-bar input'); await page.keyboard.press('Escape');
});

test('Ctrl+F in the canvas is the browser’s own find, which looks there', async () => {
  const id = await fresh('walnut');
  await ui.sl(id => {
    const sl = window.__sl, c = sl.chats.find(x => x.id === id);
    c.canvas = { title: 'Orchard plan', kind: 'doc', lang: '', file: '', open: true, vi: 0, versions: [{ text: 'Plant an apple by the gate.', at: Date.now(), note: 'Start' }] };
    sl.saveChats(); sl.renderAll();
  }, id);
  try {
    await page.waitForSelector('#canvas:not([hidden])');
    if (!(await page.locator('#cvText').count())) await page.click('#canvas [aria-label="Edit"]');
    await page.focus('#cvText'); await watchKeys();
    await page.keyboard.press('Control+f');
    assert.deepEqual(await keys(), [false], 'left to the browser');
    assert.equal((await state()).open, false);
    assert.equal(await focused(), 'cvText');
    // From the conversation beside it, Ctrl+F is Find in chat.
    await page.focus('#input'); await page.keyboard.press('Control+f');
    assert.deepEqual(await keys(), [true]);
    assert.equal((await state()).open, true);
    await page.keyboard.press('Escape');
  } finally {
    await ui.sl(id => { const sl = window.__sl, c = sl.chats.find(x => x.id === id); delete c.canvas; sl.saveChats(); sl.renderAll(); }, id);
  }
});

test('Esc gives the focus back to the same row of the list, or button of a message, drawn anew while Find was open', async () => {
  const id = await fresh('cherry'), row = `#chatList .chat-link[data-key="chat:${id}"]`;
  await page.focus(row); await page.evaluate(row => { document.querySelector(row).__before = true; }, row);
  await page.keyboard.press('Control+f'); await page.keyboard.type('apple'); await until('marks', async () => (await state()).all === 10);
  await renderAll();
  assert.equal(await page.evaluate(row => !document.querySelector(row).__before, row), true, 'the row was drawn anew');
  await page.keyboard.press('Escape');
  assert.equal(await page.evaluate(() => document.activeElement.dataset.key), 'chat:' + id);
  // The Delete of a message, which a full draw makes anew: the one with its id has the focus back.
  await page.focus(`#msgdel-${id}-2`);
  await page.keyboard.press('Control+f'); await until('marks', async () => (await state()).all === 10);
  await fullDraw();
  await page.keyboard.press('Escape');
  assert.equal(await focused(), `msgdel-${id}-2`);
});

test('on a Mac ⌘F opens Find and ⌘G goes on, while Ctrl+F and Ctrl+G stay the text field’s own', async () => {
  const mac = await open(app, { viewport: { width: 1280, height: 860 } });
  try {
    const p = mac.page;
    await mac.ctx.addInitScript(() => { Object.defineProperty(Navigator.prototype, 'platform', { get: () => 'MacIntel', configurable: true }); });
    await mac.reload();
    assert.equal(await p.evaluate(() => navigator.platform), 'MacIntel');
    await mac.sl(messages => { const sl = window.__sl, at = Date.now(), id = 'fcmac' + at.toString(36); sl.chats.push({ id, title: 'Mac orchard', titled: true, createdAt: at, updatedAt: at, messages }); sl.saveChats(); sl.openChat(id); }, orchard('pecan'));
    await sleep(800); await toTop(p);
    await p.evaluate(() => { window.__k = []; window.addEventListener('keydown', e => { if (/^[fg]$/i.test(e.key)) window.__k.push(e.defaultPrevented); }); });
    const taken = () => p.evaluate(() => window.__k.splice(0));
    await p.focus('#input'); await p.keyboard.press('Control+f');
    assert.deepEqual(await taken(), [false], 'Ctrl+F moves the cursor of the field, as on every Mac');
    assert.equal((await state('apple', p)).open, false);
    // ⌃⌘F is the full screen of a Mac.
    await p.keyboard.press('Control+Meta+f');
    assert.deepEqual(await taken(), [false]);
    assert.equal((await state('apple', p)).open, false);
    await p.keyboard.press('Meta+f');
    assert.deepEqual(await taken(), [true]);
    assert.deepEqual([(await state('apple', p)).open, (await state('apple', p)).focus], [true, true]);
    await p.keyboard.type('apple'); await counted('1 of 10', p);
    await p.keyboard.press('Meta+g'); await counted('2 of 10', p);
    await p.keyboard.press('Control+g');
    assert.equal((await state('apple', p)).count, '2 of 10');
    await p.keyboard.press('Meta+Shift+G'); await counted('1 of 10', p);
    assert.deepEqual(await taken(), [true, false, true]);
    await p.keyboard.press('Escape');
    assert.deepEqual(mac.errors, []);
  } finally { await mac.close(); }
});

test('the page logged no errors', () => {
  assert.deepEqual(ui.errors, []);
});
