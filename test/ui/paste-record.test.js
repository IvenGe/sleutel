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

test('the page logged no errors', () => {
  assert.deepEqual(ui.errors.filter(e => !/Failed to load resource/.test(e)), []);
});
