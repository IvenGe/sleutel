'use strict';
// IMPROVE4 note 15 (recent-1): a long text pasted into the message box goes as an attachment of its own, 'Pasted
// text.txt' (IMPROVE3 note 19, ui/events.js pasted), and stays part of what the person wrote: the Markdown, Word and PDF
// downloads hold it (files/save.js chatToMarkdown, under the line '_Pasted text · 600 lines:_', in a fenced block), the
// search of the list finds it (ui/search.js searchChats), the question shows it folded under the bubble (ui/message.js,
// details.pasted-fold, which Find in chat opens to show a match in it), and a shared link shows it in the text of the
// question (features/shares.js shownOf), without its name among the files. A question sent before the block said
// pasted (the name and the wrapper, no key) reads the same; an attached notes.txt stays a file. What goes to the model
// does not change. With a Sleutel of its own (see lib.js), on the shared runner as the other browser tests:
//   SLEUTEL_RUNNER_URL=... SLEUTEL_RUNNER_TOKEN=... node --test --test-concurrency=1 test/ui/paste-record.test.js
// Seen failing at the base (569a6c8): the download said only '_Attached: Pasted text.txt_', the search found nothing,
// nothing of the text was on screen, and the shared copy held 'Why does it fail?' with 'Pasted text.txt' among its files
// (the probe recent/paste-record of the review of 0cd4726).
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const { stack, open, done, sleep } = require('./lib');

let app, ui, page;
before(async () => {
  app = await stack();
  ui = await open(app, { context: { permissions: ['clipboard-read', 'clipboard-write'] } }); page = ui.page;
  await ui.use('anthropic', 'claude-sonnet-5');
  await ui.sl(() => { const S = window.__sl.S; S.autoTitle = false; window.__sl.saveSettings(); });
});
after(async () => { if (ui) await ui.close(); if (app) await app.stop(); await done(); });
beforeEach(async () => {
  await page.evaluate(async () => {
    const s = document.getElementById('search');
    if (s.value) { s.value = ''; s.dispatchEvent(new Event('input', { bubbles: true })); }
    (await import('/app/ui/menu.js')).closeMenu(); (await import('/app/ui/findbar.js')).closeFind(false);
    for (const id of ['editor', 'settings']) { const d = document.getElementById(id); if (d.open) d.close(); }
  });
});

/* ================= what the tests share ================= */

async function until(what, see, ms = 20000) {
  for (const end = Date.now() + ms; ;) { const v = await see(); if (v) return v; if (Date.now() > end) throw new Error(`waited ${ms / 1000} s for ${what}`); await sleep(100); }
}
// 600 lines of a log, one of which holds a word found nowhere else.
const LOG = Array.from({ length: 600 }, (_, i) => i === 299 ? 'line 300: the zebracorn job failed' : `line ${i + 1}: all quiet on the build server, nothing to report here`).join('\n');
const WORD = 'zebracorn', LINE = 'line 300: the zebracorn job failed';
const wrap = (name, text) => `<file name="${name}">\n${text}\n</file>`;
// What the clipboard holds, pasted into the message box as a person does it.
async function paste(text) {
  await page.evaluate(t => navigator.clipboard.writeText(t), text);
  await page.focus('#input');
  await page.keyboard.press('Control+V');
}
// A chat put in the page as if it had been stored, and opened; its replies are Claude Sonnet's.
async function put(title, question) {
  const id = await ui.sl(([title, question]) => {
    const sl = window.__sl, at = Date.now(), id = 'pr' + Math.random().toString(36).slice(2, 8) + at.toString(36);
    sl.chats.push({ id, title, titled: true, createdAt: at, updatedAt: at, messages: [{ role: 'user', content: question },
      { role: 'assistant', content: [{ type: 'text', text: 'Line 300 says the job failed.' }], provider: 'anthropic', model: 'claude-sonnet-5' }] });
    sl.saveChats(); sl.openChat(id);
    return id;
  }, [title, question]);
  await sleep(500);
  return id;
}
// Clicks and gives the file that the click downloads: its name and its bytes.
async function download(click) {
  const [dl] = await Promise.all([page.waitForEvent('download', { timeout: 60000 }), click()]);
  return { name: dl.suggestedFilename(), bytes: fs.readFileSync(await dl.path()) };
}
// Chooses an entry in the menu of a chat in the sidebar.
async function chatMenu(title, entry) {
  const row = page.locator('#chatList .chat-item').filter({ has: page.locator(`.chat-more[aria-label="Options for ${title}"]`) });
  await row.hover(); await row.locator('.chat-more').click(); await page.waitForSelector('.menu');
  await page.locator('.menu button').filter({ hasText: entry }).first().click();
}
const unzip = (bytes, name) => ui.sl(async ([b64, name]) => (await JSZip.loadAsync(b64, { base64: true })).file(name).async('string'), [bytes.toString('base64'), name]);
// The chats the search box of the list finds, by their titles.
async function found(text) {
  await page.fill('#search', text);
  await page.waitForSelector('#chatList[aria-busy="false"]', { state: 'attached' });
  return page.locator('#chatList .chat-link .chat-title').allInnerTexts();
}
// The fold of each pasted text under the first question on screen: its summary, whether it is open, and its text.
const folds = () => page.evaluate(() => [...document.querySelector('#thread > .msg-user').querySelectorAll('details.pasted-fold')].map(d => ({
  summary: d.querySelector('summary').textContent, open: d.open, text: (d.querySelector('pre.pasted-text') || {}).textContent || '' })));
// What Share link sends to the server for this chat: the body of POST /api/share (answered here, no link is made).
async function shared(title) {
  let body = null;
  await page.route('**/api/share', async r => {
    if (r.request().method() !== 'POST') return r.continue();
    body = r.request().postDataJSON();
    await r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ id: 'x'.repeat(20), url: '/share/' + 'x'.repeat(20), endsAt: Date.now() + 864e5 }) });
  });
  try {
    await chatMenu(title, 'Share link');
    await page.click('#edSave');
    await until('the copy sent to the server', async () => body);
  } finally { await page.unroute('**/api/share'); }
  await page.keyboard.press('Escape');
  return body.chat.messages;
}
const chats = () => app.model.requests.filter(r => r.body.stream);

/* ================= the tests ================= */

let pastedChat = '';
test('a long pasted question is in the Markdown and Word downloads, the search, on screen folded and the shared link', async () => {
  app.model.requests.length = 0;
  await page.click('#newChat');
  await paste(LOG);
  await until('the chip of the pasted text', async () => (await page.locator('#chips .chip').allInnerTexts()).length === 1);
  assert.match((await page.locator('#chips .chip').allInnerTexts())[0], /^Pasted text · 600 lines/);
  await page.fill('#input', 'Why does it fail?');
  await page.click('#send');
  await ui.reply();
  const title = pastedChat = await ui.sl(() => window.__sl.current().title);
  // The model got it as on the base: a file part of its own, with the question typed.
  const sent = chats().pop().body.messages.filter(m => m.role === 'user').pop().content;
  assert.ok(sent.some(p => p.type === 'text' && p.text === wrap('Pasted text.txt', LOG)), JSON.stringify(sent.map(p => (p.text || '').slice(0, 60))));
  assert.ok(sent.some(p => p.type === 'text' && p.text === 'Why does it fail?'));

  // Markdown: the typed text, then the pasted text under a line that names it, in a fenced block; no 'Attached' line of it.
  const md = (await download(() => chatMenu(title, 'Download as Markdown'))).bytes.toString('utf8');
  assert.ok(!md.includes('_Attached: Pasted text.txt_'), md.slice(0, 300));
  assert.ok(md.includes('Why does it fail?\n\n_Pasted text · 600 lines:_\n\n```\nline 1: all quiet'), md.slice(0, 400));
  assert.ok(md.includes(`${LINE}\n`) && md.includes('line 600: all quiet on the build server, nothing to report here\n```\n'), 'the whole text, fenced');
  // Word, made from the same Markdown.
  const word = await download(() => chatMenu(title, 'Download as Word'));
  assert.match(word.name, /\.docx$/);
  assert.ok((await unzip(word.bytes, 'word/document.xml')).includes(LINE), 'the Word file holds the pasted text');

  // The search box of the list finds the chat by a word of the pasted text.
  assert.deepEqual(await found(WORD), [title]);
  await page.fill('#search', '');

  // On screen: the question's bubble, then the fold of the text, closed.
  assert.deepEqual(await folds(), [{ summary: 'Pasted text · 600 lines', open: false, text: LOG }]);
  assert.equal(await page.locator('#thread > .msg-user .bubble').first().textContent(), 'Why does it fail?');
  // Opened, it stays open when the thread is drawn again, as Show more of a long bubble does.
  await page.locator('#thread > .msg-user details.pasted-fold > summary').click();
  await ui.sl(async () => (await import('/app/ui/thread.js')).renderThread());     // drawn whole: renderAll keeps a message that did not change
  assert.equal((await folds())[0].open, true);
  await page.locator('#thread > .msg-user details.pasted-fold > summary').click();
  await ui.sl(async () => (await import('/app/ui/thread.js')).renderThread());
  assert.equal((await folds())[0].open, false);

  // The shared link shows the pasted text in the question, and no 'Pasted text.txt' among its files.
  const [q] = await shared(title);
  assert.equal(q.role, 'user');
  assert.ok(q.text.startsWith('Why does it fail?\n\n') && q.text.includes(LINE), q.text.slice(0, 80));
  assert.deepEqual(q.files || [], []);
});

// Find in chat walks the bubble of a question only, and leaves out what is in a closed fold (ui/findbar.js rootOf, looks):
// that it reaches a pasted text and opens its fold needs the lines of ui/findbar.js this step hands over for the merge
// (linesForMerge of IMPROVE4 step 4), which also scroll the text within its fold to the match. With them the test passes
// (tried in a copy of this tree); until they land it is a todo.
test('Find in chat finds a word of a pasted text once, opens its fold and shows the word in it', { todo: 'needs the ui/findbar.js lines of the merge (IMPROVE4 step 4)' }, async () => {
  assert.ok(pastedChat, 'the chat of the test before');
  await ui.sl(title => window.__sl.openChat(window.__sl.chats.find(c => c.title === title).id), pastedChat);
  await ui.sl(async () => (await import('/app/ui/thread.js')).renderThread());
  assert.equal((await folds())[0].open, false);
  await page.focus('#input');
  await page.keyboard.press('Control+f');
  await page.keyboard.type(WORD);
  await until('the count of Find', () => page.evaluate(() => document.querySelector('.find-bar .find-count').textContent === '1 of 1'));
  await until('the fold open with the match in sight', () => page.evaluate(() => {
    const now = CSS.highlights.get('sl-find-now'), r = now && [...now][0]; if (!r) return false;
    const d = r.startContainer.parentElement.closest('details.pasted-fold'), pre = d && d.querySelector('pre');
    const b = r.getBoundingClientRect(), p = pre && pre.getBoundingClientRect(), s = document.getElementById('scroll').getBoundingClientRect();
    return !!d && d.open && b.height > 0 && b.top >= p.top && b.bottom <= p.bottom && b.top >= s.top && b.bottom <= s.bottom;
  }));
  await page.keyboard.press('Escape');
  // It counts as opened: a redraw keeps it open.
  await ui.sl(async () => (await import('/app/ui/thread.js')).renderThread());
  assert.equal((await folds())[0].open, true);
});

test('a question sent before the block said pasted, by its name and its wrapper, reads the same', async () => {
  const title = 'Old paste ' + Date.now().toString(36);
  await put(title, [{ type: 'text', fileName: 'Pasted text 2.txt', text: wrap('Pasted text 2.txt', LOG) }]);
  const md = (await download(() => chatMenu(title, 'Download as Markdown'))).bytes.toString('utf8');
  assert.ok(!md.includes('_Attached:'), md.slice(0, 300));
  assert.ok(md.includes('## You\n\n_Pasted text 2 · 600 lines:_\n\n```\nline 1:') && md.includes(LINE), md.slice(0, 300));
  assert.deepEqual(await found(WORD).then(t => t.includes(title)), true);
  await page.fill('#search', '');
  // Nothing was typed: the fold stands in the place of the bubble.
  assert.deepEqual(await folds(), [{ summary: 'Pasted text 2 · 600 lines', open: false, text: LOG }]);
  assert.equal(await page.locator('#thread > .msg-user .bubble').count(), 0);
  const [q] = await shared(title);
  assert.equal(q.text, LOG);
  assert.deepEqual(q.files || [], []);
});

test('an attached file stays a file: its name in the downloads and the shared link, its text in neither, no fold', async () => {
  const title = 'Notes file ' + Date.now().toString(36);
  await put(title, [{ type: 'text', fileName: 'notes.txt', text: wrap('notes.txt', 'the secret recipe of the okapiberry') }, { type: 'text', text: 'Read my notes.' }]);
  const md = (await download(() => chatMenu(title, 'Download as Markdown'))).bytes.toString('utf8');
  assert.ok(md.includes('## You\n\n_Attached: notes.txt_\n\nRead my notes.\n'), md.slice(0, 300));
  assert.ok(!md.includes('okapiberry') && !md.includes('lines:_'));
  assert.deepEqual(await found('okapiberry'), []);
  await page.fill('#search', '');
  assert.deepEqual(await folds(), []);
  const [q] = await shared(title);
  assert.deepEqual([q.text, q.files], ['Read my notes.', ['notes.txt']]);
});

// A file attached as a file whose name is that of a paste ('Pasted text 2.txt', the name the chip of a pasted text
// downloads it as) stays a file: its block says it was not pasted (pasted: false, ui/attachments.js addFiles), so only a
// question sent before the block said pasted is known by the name. Its contents are in neither the downloads, the search
// nor a shared link, and it gets no fold. Seen failing before the repair (the probe p4-named-file of the server-and-
// privacy check of IMPROVE4 step 4): the block had no pasted key, the question showed a fold 'Pasted text 2 · 2 lines',
// and the shared copy held the salary line with no file listed.
test('a file attached with the name of a paste stays a file', async () => {
  await page.click('#newChat');
  await page.setInputFiles('#file', { name: 'Pasted text 2.txt', mimeType: 'text/plain', buffer: Buffer.from('budget of the team\nzqsalary-9921 for one person\n') });
  await until('the chip of the file', async () => (await page.locator('#chips .chip').count()) === 1);
  await page.fill('#input', 'Check my file.');
  await page.click('#send');
  await ui.reply();
  const title = await ui.sl(() => window.__sl.current().title);
  const block = await ui.sl(() => window.__sl.current().messages[0].content.find(b => b.fileName));
  assert.deepEqual([block.fileName, block.pasted], ['Pasted text 2.txt', false]);
  // What went to the model is as for any attached text.
  const sent = chats().pop().body.messages.filter(m => m.role === 'user').pop().content;
  assert.ok(sent.some(p => p.type === 'text' && p.text.includes('zqsalary-9921')), 'the model got the file');
  await ui.sl(async () => (await import('/app/ui/thread.js')).renderThread());     // drawn whole: renderAll keeps a message that did not change
  assert.deepEqual(await folds(), []);
  const md = (await download(() => chatMenu(title, 'Download as Markdown'))).bytes.toString('utf8');
  assert.ok(md.includes('_Attached: Pasted text 2.txt_'), md.slice(0, 300));
  assert.ok(!md.includes('zqsalary') && !md.includes('lines:_'), md.slice(0, 300));
  assert.deepEqual(await found('zqsalary'), []);
  await page.fill('#search', '');
  const [q] = await shared(title);
  assert.deepEqual([q.text, q.files], ['Check my file.', ['Pasted text 2.txt']]);
});

// A pasted text larger than what a chat keeps inline (INLINE_MAX, 256 KiB) but within what a paste may be (the draft's
// 400,000 characters) goes to the Sleutel server after the send like any large attachment (core/stored.js), and its block
// became a reference without the text: the fold, the downloads and the search lost it. It stays in the question with the
// line of core/stored-rules.js this step hands over for the merge (linesForMerge of IMPROVE4 step 4, tried in a copy of
// this tree); until it lands this is a todo. Seen failing (the probe p3-paste-stored of the server-and-privacy check):
// after the move, no fold, '_Attached: Pasted text.txt_' without the text, and the search found nothing.
const BIG = Array.from({ length: 4000 }, (_, i) => i === 2000 ? 'row 2001: the quokkaflight record is here' : `row ${i + 1}: ` + 'x'.repeat(60)).join('\n');
test('a long pasted text larger than what a chat keeps inline stays in the question', { todo: 'needs the core/stored-rules.js line of the merge (IMPROVE4 step 4)' }, async () => {
  await page.click('#newChat');
  await page.evaluate(async () => { window.__uploads = []; (await import('/app/core/events.js')).on('uploads-changed', list => window.__uploads.push(list.length)); });
  await paste(BIG);
  await until('the chip of the pasted text', async () => (await page.locator('#chips .chip').allInnerTexts()).length === 1);
  assert.match((await page.locator('#chips .chip').allInnerTexts())[0], /^Pasted text · 4,000 lines/);
  await page.fill('#input', 'Read it.');
  await page.click('#send');
  await ui.reply();
  const id = await ui.sl(() => window.__sl.app.currentId);
  // The store's queue takes it up and lets it go again (or sends it, without the line of the merge).
  await until('the store to be done with it', () => page.evaluate(() => window.__uploads.length > 0 && window.__uploads[window.__uploads.length - 1] === 0), 60000);
  await sleep(3000);
  const block = await ui.sl(id => { const b = window.__sl.chats.find(c => c.id === id).messages[0].content.find(b => b.fileName); return { pasted: b.pasted, stored: !!b.stored }; }, id);
  assert.deepEqual(block, { pasted: true, stored: false });
  await ui.sl(async () => (await import('/app/ui/thread.js')).renderThread());
  assert.deepEqual((await folds()).map(f => f.summary), ['Pasted text · 4,000 lines']);
  const md = await ui.sl(async id => (await import('/app/files/save.js')).chatToMarkdown(window.__sl.chats.find(c => c.id === id)), id);
  assert.ok(md.includes('row 2001: the quokkaflight record is here') && !md.includes('_Attached: Pasted text.txt_'));
  assert.equal((await found('quokkaflight')).length, 1);
  await page.fill('#search', '');
});

// An open pasted text scrolls within itself, and a swipe on it scrolls it, not the chat: in a short window (a phone held
// sideways, the keyboard up, 400 % zoom) it stays lower than the part of the chat that shows between the top bar and the
// message box, with a strip of that chat left above or below it to scroll the chat by (index.html .pasted-text: at most
// 55 % of the window's height, 45 % in a window no higher than 500 px, and never more than the window less the top bar,
// the message box and that strip). Seen failing before the repair (the probe p6-private of the person's check): 300 px
// high in a window of 390 px, and of 256 px at 320x256; and after the first repair (its recheck), on a touch phone at
// 320x256, 115 px high where 98 px of the chat showed.
const ROOM = 24;          // px of the chat left beside an open pasted text, to put a finger on and scroll the chat
const SIZES = [[1280, 800], [844, 390], [390, 450], [568, 320], [360, 300], [320, 256], [390, 844]];
async function foldRoom(p) {
  return p.evaluate(() => {
    const d = document.querySelector('#thread > .msg-user details.pasted-fold');
    d.open = true; d.querySelector('pre.pasted-text').scrollIntoView({ block: 'center' });
    const pre = d.querySelector('pre.pasted-text').getBoundingClientRect(), sc = document.getElementById('scroll').getBoundingClientRect();
    const comp = document.querySelector('.composer-wrap').getBoundingClientRect(), top = document.querySelector('.topbar').getBoundingClientRect();
    return { high: Math.round(pre.height), shown: Math.round(Math.min(comp.top, sc.bottom) - Math.max(top.bottom, sc.top)) };
  });
}
function roomOk(where, w, h, { high, shown }) {
  assert.ok(high > 40, `${where} ${w}x${h}: the open text is only ${high} px high`);
  assert.ok(high <= 301, `${where} ${w}x${h}: the open text is ${high} px high, more than 24em`);
  assert.ok(high <= shown - ROOM, `${where} ${w}x${h}: the open text is ${high} px high where ${shown} px of the chat show`);
}
test('an open pasted text leaves room to scroll the chat in a short window', async () => {
  assert.ok(pastedChat, 'the chat of the first test');
  await ui.sl(title => window.__sl.openChat(window.__sl.chats.find(c => c.title === title).id), pastedChat);
  const was = page.viewportSize();
  try {
    for (const [w, h] of SIZES) {
      await page.setViewportSize({ width: w, height: h });
      await sleep(100);
      roomOk('desktop', w, h, await foldRoom(page));
    }
  } finally {
    await page.setViewportSize(was);
    await page.evaluate(() => { const d = document.querySelector('#thread > .msg-user details.pasted-fold'); if (d) d.open = false; });
  }
  // A touch phone, whose lines and buttons are 40 px high, in the same windows.
  const u = await open(app, { viewport: { width: 320, height: 256 }, context: { isMobile: true, hasTouch: true } });
  try {
    await u.use('anthropic', 'claude-sonnet-5');
    await u.sl(() => {
      const sl = window.__sl, at = Date.now(), id = 'room' + at.toString(36), t = Array.from({ length: 200 }, (_, i) => `row ${i}`).join('\n');
      sl.chats.push({ id, title: 'Room', titled: true, createdAt: at, updatedAt: at, messages: [{ role: 'user', content: [{ type: 'text', fileName: 'Pasted text.txt', pasted: true, text: `<file name="Pasted text.txt">\n${t}\n</file>` }, { type: 'text', text: 'What is in it?' }] }, { role: 'assistant', content: [{ type: 'text', text: 'Rows.' }], provider: 'anthropic', model: 'claude-sonnet-5' }] });
      sl.saveChats(); sl.openChat(id);
    });
    await until('the fold on the phone', () => u.page.locator('#thread > .msg-user details.pasted-fold').count());
    for (const [w, h] of SIZES) {
      await u.page.setViewportSize({ width: w, height: h });
      await sleep(100);
      roomOk('touch', w, h, await foldRoom(u.page));
    }
    assert.deepEqual(u.errors.filter(e => !/Failed to load resource/.test(e)), []);
  } finally { await u.close(); }
});

// Drawing a chat of many short questions reads each earlier message once for each question only where a fold needs its
// key (ui/message.js foldKey, which counts the earlier questions with the same text): a long question or one with a
// pasted text. Seen failing before the repair: the key was made for every question, so the reads grew with the square of
// the questions (the probe p5-draw-cost of the server-and-privacy check timed it).
test('drawing a long chat of short questions does not read every earlier message for each question', async () => {
  const reads = n => ui.sl(async n => {
    const sl = window.__sl, at = Date.now(), id = 'rd' + n + at.toString(36);
    let count = 0;
    const question = i => { const m = { content: [{ type: 'text', text: 'question ' + i }] }; Object.defineProperty(m, 'role', { enumerable: true, get() { count++; return 'user'; } }); return m; };
    const messages = [];
    for (let i = 0; i < n; i++) messages.push(question(i), { role: 'assistant', content: [{ type: 'text', text: 'answer ' + i }], provider: 'anthropic', model: 'claude-sonnet-5' });
    const c = { id, title: 'Reads ' + n, titled: true, createdAt: at, updatedAt: at, messages };
    sl.chats.push(c); sl.openChat(id);
    const { renderThread } = await import('/app/ui/thread.js');
    count = 0; renderThread();
    const seen = count;
    sl.chats.splice(sl.chats.indexOf(c), 1); sl.newChat();
    return seen;
  }, n);
  const few = await reads(100), many = await reads(400);
  assert.ok(many < few * 8, `the roles of the messages were read ${few} times for 100 questions and ${many} times for 400`);
});

test('the page logged no errors', () => {
  assert.deepEqual(ui.errors.filter(e => !/Failed to load resource/.test(e)), []);
});
