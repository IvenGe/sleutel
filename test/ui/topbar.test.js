'use strict';
// The title above the conversation: it opens the menu of the open chat, the same menu as the ⋯ of that chat in the list,
// and Rename there shows the list with the box for the new name. On the start screen and in a private chat the title is
// plain text. With a Sleutel of its own (see lib.js):
//   SLEUTEL_RUNNER_URL=http://127.0.0.1:18790 SLEUTEL_RUNNER_TOKEN=test node --test test/ui/topbar.test.js
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { stack, open, done } = require('./lib');

const COMPUTER = { width: 1280, height: 860 }, PHONE = { width: 390, height: 844 };
let app, ui, page, phone;
before(async () => { app = await stack(); ui = await open(app, { viewport: COMPUTER }); page = ui.page; });
after(async () => { if (phone) await phone.close(); if (ui) await ui.close(); if (app) await app.stop(); await done(); });

const S = (fn, arg, u = ui) => u.sl(fn, arg);
// The lines of the menu that is open: '# heading', and 'label' with ' (danger)' for a red one.
const menuLines = (p = page) => p.evaluate(() => [...document.querySelector('.menu').children].map(n => n.classList.contains('menu-head') ? '# ' + n.textContent
  : n.querySelector('span').childNodes[0].textContent + (n.classList.contains('is-danger') ? ' (danger)' : '')));
const menus = (p = page) => p.evaluate(() => document.querySelectorAll('.menu').length);
const closeAll = async (p = page) => {
  for (let i = 0; i < 4 && await p.evaluate(() => !!document.querySelector('.menu, dialog[open]')); i++) await p.keyboard.press('Escape');
};
const focused = (p = page) => p.evaluate(() => { const a = document.activeElement; return a ? a.id || a.getAttribute('aria-label') || a.tagName : null; });
const sideClosed = (p = page) => p.evaluate(() => document.getElementById('app').classList.contains('side-closed'));
const title = (p = page) => p.textContent('#topTitle');
// The box for a new name, after Rename. The menu gives the focus back to the title as it closes, and the box takes it a
// moment later (sidebar.js renameBox): wait for that, up to 5 s, before looking where the focus is.
async function renameBox(p = page) {
  await p.waitForSelector('#chatList .chat-rename');
  await p.waitForFunction(() => document.activeElement && document.activeElement.matches('.chat-rename'), null, { timeout: 5000 }).catch(() => {});
}
// A chat with one question and its answer. The model names a new chat a moment after its first answer (chat/send.js):
// the test waits for that name, and then names the chat itself.
async function chat(name, u = ui) {
  const p = u.page, text = `say: An answer about ${name}.`;
  await closeAll(p); await S(() => window.__sl.newChat(), null, u);
  await u.say(text); await u.reply(new RegExp(`An answer about ${name}`));
  await p.waitForFunction(first => { const sl = window.__sl, c = sl.current(); return !sl.S.autoTitle || (c.titled && c.title !== first); }, text.slice(0, 48));
  return S(n => { const sl = window.__sl, c = sl.current(); c.title = n; sl.saveChats(); sl.renderAll(); return c.id; }, name, u);
}
// Move to project after Labels, and for the open chat Questions in this chat after Find in chat, since IMPROVE3 (notes 20
// and 21), on purpose.
const CHAT_MENU = ['Pin', 'Rename', 'Labels', 'Move to project', 'Archive', 'Find in chat', 'Questions in this chat', 'Share link', 'Download as Word', 'Download as PDF', 'Download as Markdown', 'Delete (danger)'];
// Picks a line of the title's menu with the keyboard: Enter on the title opens the menu on its first line, and the arrow
// key goes down to the line.
async function pickByKeys(label, p = page) {
  await p.focus('#topTitleBtn'); await p.keyboard.press('Enter'); await p.waitForSelector('.menu');
  const at = () => p.evaluate(() => document.activeElement.closest('.menu') && document.activeElement.querySelector('span').childNodes[0].textContent);
  for (let i = 0; i < 12 && await at() !== label; i++) await p.keyboard.press('ArrowDown');
  assert.equal(await at(), label);
  await p.keyboard.press('Enter');
}

test('the title opens the menu of the open chat, the same as its ⋯ in the sidebar', async () => {
  const id = await chat('Roses');
  assert.equal(await title(), 'Roses');
  assert.equal(await page.getAttribute('#topTitleBtn', 'aria-haspopup'), 'menu');
  await page.click('#topTitleBtn'); await page.waitForSelector('.menu');
  assert.deepEqual(await menuLines(), CHAT_MENU);
  assert.equal(await page.getAttribute('#topTitleBtn', 'aria-expanded'), 'true');
  await page.keyboard.press('Escape');
  assert.equal(await menus(), 0);
  assert.equal(await focused(), 'topTitleBtn');
  assert.equal(await page.getAttribute('#topTitleBtn', 'aria-expanded'), 'false');
  // The ⋯ of the chat in the list has the same lines.
  await page.click(`#chatList [data-key="chat-more:${id}"]`); await page.waitForSelector('.menu');
  assert.deepEqual(await menuLines(), CHAT_MENU);
  await closeAll();
  // A line works on the open chat: Pin puts it with the pinned chats, and the menu of the title then says Unpin.
  await page.click('#topTitleBtn'); await page.getByRole('menuitem', { name: 'Pin', exact: true }).click();
  assert.equal(await S(id => window.__sl.app.chats.find(c => c.id === id).pinned, id), true);
  const firstPinned = () => page.evaluate(() => {
    const h = [...document.querySelectorAll('#chatList .list-head')].find(n => n.textContent === 'Pinned'); return h && h.nextElementSibling.textContent;
  });
  assert.equal(await firstPinned(), 'Roses');
  await page.click('#topTitleBtn');
  assert.equal((await menuLines())[0], 'Unpin');
  await page.getByRole('menuitem', { name: 'Unpin' }).click();
  assert.equal(await S(id => window.__sl.app.chats.find(c => c.id === id).pinned, id), false);
  // With the keyboard: Enter on the title opens the menu on its first line.
  await page.focus('#topTitleBtn'); await page.keyboard.press('Enter');
  assert.deepEqual(await page.evaluate(() => [!!document.activeElement.closest('.menu'), document.activeElement.textContent]), [true, 'Pin']);
  await closeAll();
});

test('Rename from the title shows the sidebar and its name box', async () => {
  await chat('Tulips');
  // The sidebar closed: Rename opens it with the box in the place of the name, and Enter closes it again and gives
  // the focus back to the title.
  await page.click('#closeSide'); assert.equal(await sideClosed(), true);
  await page.click('#topTitleBtn'); await page.getByRole('menuitem', { name: 'Rename' }).click();
  await renameBox();
  assert.equal(await sideClosed(), false);
  assert.equal(await focused(), 'Chat name');
  assert.equal(await page.inputValue('#chatList .chat-rename'), 'Tulips');
  await page.keyboard.type('Tulips in spring'); await page.keyboard.press('Enter');
  assert.equal(await title(), 'Tulips in spring');
  assert.equal(await page.locator('#chatList .chat-item.is-active .chat-link').textContent(), 'Tulips in spring');
  assert.equal(await sideClosed(), true);
  assert.equal(await focused(), 'topTitleBtn');
  // The sidebar open: the box in the list, and Esc keeps the name as it was; the sidebar stays open.
  await page.click('#openSide');
  await page.click('#topTitleBtn'); await page.getByRole('menuitem', { name: 'Rename' }).click();
  await renameBox();
  await page.keyboard.type('Something else'); await page.keyboard.press('Escape');
  assert.equal(await title(), 'Tulips in spring'); assert.equal(await sideClosed(), false);
  // A list that shows other chats now (a search): it shows the open chat again, with the box.
  await page.fill('#search', 'Roses');
  await page.waitForSelector('#chatList[aria-busy="false"]', { state: 'attached' });     // the list is drawn 150 ms after the last key
  assert.equal(await page.locator('#chatList .chat-item.is-active').count(), 0);
  await page.click('#topTitleBtn'); await page.getByRole('menuitem', { name: 'Rename' }).click();
  await renameBox();
  assert.equal(await page.inputValue('#search'), '');
  assert.equal(await page.inputValue('#chatList .chat-rename'), 'Tulips in spring');
  await page.keyboard.press('Escape');
  assert.equal(await title(), 'Tulips in spring');
});

test('on a phone, Rename from the title opens the list over the chat and closes it after the new name', async () => {
  phone = await open(app, { viewport: PHONE });
  const p = phone.page;
  await chat('Lilies', phone);
  if (!(await sideClosed(p))) await p.click('#closeSide');
  await p.click('#topTitleBtn'); await p.getByRole('menuitem', { name: 'Rename' }).click();
  await renameBox(p);
  assert.equal(await sideClosed(p), false);
  assert.equal(await focused(p), 'Chat name');
  await p.keyboard.type('Lilies by the pond'); await p.keyboard.press('Enter');
  assert.equal(await title(p), 'Lilies by the pond');
  assert.equal(await sideClosed(p), true);
  assert.equal(await focused(p), 'topTitleBtn');
});

test('no menu on the start screen or in a private chat', async () => {
  await closeAll(); await page.click('#newChat');
  assert.equal(await page.isDisabled('#topTitleBtn'), true);
  assert.equal(await page.isVisible('#topTitleBtn'), false);
  // A private chat shows its title as plain text: no chevron, no pointer, and no menu.
  await page.click('#privBtn'); await ui.say('say: Nothing of this is kept.'); await ui.reply(/Nothing of this is kept/);
  assert.equal(await page.isVisible('#topTitleBtn'), true);
  assert.equal(await page.isDisabled('#topTitleBtn'), true);
  assert.deepEqual(await page.evaluate(() => {
    const b = document.getElementById('topTitleBtn'); return { cursor: getComputedStyle(b).cursor, chevron: getComputedStyle(b.querySelector('svg')).display };
  }), { cursor: 'default', chevron: 'none' });
  await page.click('#topTitleBtn', { force: true });
  assert.equal(await menus(), 0);
  await page.click('#newChat');
});

test('after several repaints of the thread and the canvas, one click opens one menu', async () => {
  await chat('Daisies');
  await S(() => {
    const sl = window.__sl, c = sl.current();
    c.canvas = { title: 'Notes on daisies', kind: 'doc', lang: '', file: '', open: true, vi: 0,
      versions: [{ text: 'Daisies close at night.', at: Date.now(), note: 'Start' }] };
    sl.saveChats(); for (let i = 0; i < 4; i++) sl.renderAll();
  });
  await page.click('#canvas [aria-label="Close the canvas"]'); await page.click('#canvasBtn');
  await page.click('#canvas [aria-label="Close the canvas"]'); await page.click('#canvasBtn');
  await S(() => { for (let i = 0; i < 3; i++) window.__sl.renderAll(); });
  assert.equal(await page.locator('#topTitleBtn svg').count(), 1);
  await page.click('#topTitleBtn');
  assert.equal(await menus(), 1);
  assert.equal(await page.getAttribute('#topTitleBtn', 'aria-expanded'), 'true');
  assert.deepEqual(await menuLines(), CHAT_MENU);
  // A second click closes it.
  await page.click('#topTitleBtn');
  assert.equal(await menus(), 0);
  await S(() => { const sl = window.__sl; sl.current().canvas.open = false; sl.saveChats(); sl.renderAll(); });
});

test('Archive and Delete from the title give the focus to the message box', async () => {
  // The chat goes, and the title with it: the focus goes to the message box, as when a dialog closes, and not to the top
  // of the page.
  const asters = await chat('Asters');
  await pickByKeys('Archive');
  assert.equal(await S(id => window.__sl.app.chats.find(c => c.id === id).archived, asters), true);
  assert.equal(await S(() => window.__sl.app.currentId), null);
  assert.equal(await focused(), 'input');
  const irises = await chat('Irises');
  // No question since UX-FEATURES: the chat goes at once, with Undo in the toast, which never takes the focus.
  await pickByKeys('Delete');
  await page.waitForFunction(() => { const t = document.querySelector('#toast.is-on .toast-text'); return !!t && t.textContent === 'Chat deleted'; });
  assert.equal(await page.evaluate(() => document.getElementById('confirm').open), false, 'no question');
  assert.equal(await S(id => window.__sl.app.chats.some(c => c.id === id), irises), false);
  assert.equal(await focused(), 'input');
  await page.evaluate(async () => (await import('/app/ui/toast.js')).endUndo());       // the delete is made
  // On a phone the focus stays out of the message box, so that its keyboard stays down.
  phone = phone || await open(app, { viewport: PHONE });
  const p = phone.page, poppies = await chat('Poppies', phone);
  await pickByKeys('Archive', p);
  assert.equal(await S(id => window.__sl.app.chats.find(c => c.id === id).archived, poppies, phone), true);
  assert.equal(await S(() => window.__sl.app.currentId, null, phone), null);
  assert.notEqual(await focused(p), 'input');
});

// So are Private on the start screen and Show the work plan, which stands between the title and Canvas in a chat whose
// plan is put away.
test('on a touch screen the buttons of the top bar are as large as the button of the sidebar, 40px', async () => {
  const touch = await open(app, { viewport: PHONE, context: { hasTouch: true, isMobile: true } }), p = touch.page;
  try {
    await touch.sl(() => window.__sl.newChat());
    // The buttons that are shown in the top bar, from left to right.
    const size = () => p.$$eval('.topbar button', l => l.filter(b => b.getClientRects().length)
      .map(b => { const r = b.getBoundingClientRect(); return [b.id, r.width >= 40, Math.round(r.height)]; }));
    assert.deepEqual(await size(), [['openSide', true, 40], ['privBtn', true, 40]]);
    await touch.say('say: A script.\n\n```python\nprint(1)\n```'); await touch.reply(/A script/);
    // the canvas, opened from the code and closed again, leaves its button in the top bar
    await p.locator('.msg-assistant').last().locator('.code-head button', { hasText: 'Canvas' }).tap();
    await p.locator('#canvas [data-key=close]').tap();
    assert.deepEqual(await size(), [['openSide', true, 40], ['topTitleBtn', true, 40], ['canvasBtn', true, 40]]);
    await touch.sl(() => { const sl = window.__sl, c = sl.current();
      c.plan = { title: 'Two parts', state: 'done', hidden: true, steps: [1, 2].map(n => ({ title: 'Write part ' + n, status: 'done' })) };
      sl.saveChats(); sl.renderAll(); });
    assert.deepEqual(await size(), [['openSide', true, 40], ['topTitleBtn', true, 40], ['planBtn', true, 40], ['canvasBtn', true, 40]]);
    assert.deepEqual(touch.errors.filter(e => !/Failed to load resource/.test(e)), []);
  } finally { await touch.close(); }
});

// A chat added through the test hook (in a project, when given), opened.
const addChat = (u, title, projectId) => u.sl(([title, projectId]) => {
  const sl = window.__sl, id = 'tb' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6), at = Date.now();
  sl.chats.push({ id, title, pinned: false, createdAt: at, updatedAt: at, titled: true, ...(projectId ? { projectId } : {}),
    messages: [{ role: 'user', content: [{ type: 'text', text: 'hi' }] }, { role: 'assistant', content: [{ type: 'text', text: 'hello' }], provider: 'anthropic', model: 'claude-haiku-5-5' }] });
  sl.saveChats(); sl.renderAll(); sl.openChat(id); return id;
}, [title, projectId || null]);

// A title too long for the top bar is cut short with … and never squeezes the button of the sidebar beside it.
test('on a phone a long chat title leaves the Show sidebar button 40px wide', async () => {
  const touch = await open(app, { viewport: { width: 360, height: 640 }, context: { hasTouch: true, isMobile: true } }), p = touch.page;
  try {
    await addChat(touch, 'A chat whose title is far too long to fit on the top bar of any phone at all');
    await p.waitForFunction(() => document.getElementById('topTitle').textContent.startsWith('A chat whose title'));
    const r = await p.evaluate(() => { const b = document.getElementById('openSide').getBoundingClientRect(); return [Math.round(b.width), Math.round(b.height)]; });
    assert.ok(r[0] >= 40 && r[1] >= 40, `Show sidebar is ${r[0]}x${r[1]}`);
    assert.deepEqual(touch.errors.filter(e => !/Failed to load resource/.test(e)), []);
  } finally { await touch.close(); }
});

// The parts of the title that are cut short (end in …): [text, width needed, width shown].
const cut = (p = page) => p.evaluate(() => [...document.querySelectorAll('#topTitle > span')].filter(s => s.scrollWidth > s.clientWidth + 1).map(s => [s.textContent, s.scrollWidth, s.clientWidth]));
// In a project the top bar says 'Project / Chat title': a long name of the project is cut short, so that the title of the
// chat stays in sight; the words read as before.
test('the title of a chat in a project with a long name stays in sight on a phone, and names that fit are not cut', async () => {
  const touch = await open(app, { viewport: { width: 360, height: 640 }, context: { hasTouch: true, isMobile: true } }), p = touch.page;
  try {
    const pid = await touch.sl(() => { const sl = window.__sl, id = 'pt' + Math.random().toString(36).slice(2, 7);
      sl.projects.push({ id, name: 'Household paperwork, insurance and taxes', instructions: '' }); sl.saveProjects(); return id; });
    await addChat(touch, 'Mortgage letter', pid);
    await p.waitForFunction(() => document.getElementById('topTitle').textContent.endsWith('Mortgage letter'));
    const seen = await p.evaluate(() => {
      const t = document.getElementById('topTitle'), box = t.getBoundingClientRect(), walk = document.createTreeWalker(t, NodeFilter.SHOW_TEXT);
      let n = walk.nextNode(); while (n && !n.data.includes('Mortgage')) n = walk.nextNode();
      if (!n) return { text: t.textContent, visible: false };
      const r = document.createRange(), i = n.data.indexOf('Mortgage'); r.setStart(n, i); r.setEnd(n, i + 1);
      const c = r.getBoundingClientRect();
      return { text: t.textContent, left: Math.round(c.left), right: Math.round(c.right), boxLeft: Math.round(box.left), boxRight: Math.round(box.right), visible: c.left >= box.left - 0.5 && c.right <= box.right + 0.5 };
    });
    assert.equal(seen.text, 'Household paperwork, insurance and taxes / Mortgage letter');
    assert.ok(seen.visible, `the M of Mortgage is out of sight: ${JSON.stringify(seen)}`);
    // Short names that fit are not cut, on a phone either.
    const short = await touch.sl(() => { const sl = window.__sl, id = 'pu' + Math.random().toString(36).slice(2, 7);
      sl.projects.push({ id, name: 'Work', instructions: '' }); sl.saveProjects(); return id; });
    await addChat(touch, 'Notes', short);
    await p.waitForFunction(() => document.getElementById('topTitle').textContent === 'Work / Notes');
    assert.deepEqual(await cut(p), []);
    assert.deepEqual(touch.errors.filter(e => !/Failed to load resource/.test(e)), []);
  } finally { await touch.close(); }
  // On a computer, where the bar has room, the title reads whole as before, with its arrow right after it.
  const pid = await S(() => { const sl = window.__sl, id = 'pv' + Math.random().toString(36).slice(2, 7);
    sl.projects.push({ id, name: 'Household paperwork, insurance and taxes', instructions: '' }); sl.saveProjects(); return id; });
  await addChat(ui, 'Mortgage letter', pid);
  await page.waitForFunction(() => document.getElementById('topTitle').textContent.endsWith('Mortgage letter'));
  assert.deepEqual(await cut(), []);
  const gap = await page.evaluate(() => { const t = document.getElementById('topTitle'), r = document.createRange(); r.selectNodeContents(t);
    return Math.round(document.querySelector('#topTitleBtn svg').getBoundingClientRect().left - r.getBoundingClientRect().right); });
  assert.ok(gap >= 0 && gap <= 8, `the arrow stands ${gap}px after the words`);
});

// A toast with a step of its own (ui/toast.js toastAction: Try again after a dictation that could not be turned into
// text) stays up to two minutes, and a phone has no pointer to hold or move it: it stands under the top bar, which stays
// in sight and can be tapped. A toast that goes by itself keeps its place at the top (review of IMPROVE2 part 3).
test('on a phone a toast with a step of its own stands under the top bar', async () => {
  const touch = await open(app, { viewport: PHONE, context: { hasTouch: true, isMobile: true } }), p = touch.page;
  try {
    const place = () => p.evaluate(() => new Promise(r => setTimeout(() => { const t = document.getElementById('toast').getBoundingClientRect(), bar = document.querySelector('.topbar').getBoundingClientRect();
      r({ top: Math.round(t.top), bar: Math.round(bar.bottom) }); }, 400)));
    await p.evaluate(async () => (await import('/app/ui/toast.js')).toastAction('Your recording could not be turned into text. Choose Try again while this message shows: the recording is kept until then.', 'Try again', () => {}));
    const act = await place();
    assert.ok(act.top >= act.bar, `the toast starts at ${act.top}px, the top bar ends at ${act.bar}px`);
    await p.evaluate(async () => (await import('/app/ui/toast.js')).toast('Saved'));
    const plain = await place();
    assert.ok(plain.top < plain.bar, `a toast that goes by itself stays at the top (${plain.top}px)`);
    assert.deepEqual(touch.errors.filter(e => !/Failed to load resource/.test(e)), []);
  } finally { await touch.close(); }
});

// In a project the slash between the name of the project and the title of the chat stays in sight when both are long:
// it has a part of its own, between the two that are cut short with …. Before, it was the end of the name of the
// project, and was cut off with it. What the title says, read out, is as before.
test('in a project with a long name the slash stays in sight at 360 px', async () => {
  const touch = await open(app, { viewport: { width: 360, height: 640 }, context: { hasTouch: true, isMobile: true } }), p = touch.page;
  try {
    const NAME = 'A project with a really very long name for testing', TITLE = 'A chat whose title is long as well';
    const pid = await touch.sl(n => { const sl = window.__sl, id = 'pw' + Math.random().toString(36).slice(2, 7);
      sl.projects.push({ id, name: n, instructions: '' }); sl.saveProjects(); return id; }, NAME);
    await addChat(touch, TITLE, pid);
    await p.waitForFunction(t => document.getElementById('topTitle').textContent.endsWith(t), TITLE);
    const seen = await p.evaluate(() => {
      const t = document.getElementById('topTitle'), box = t.getBoundingClientRect(), walk = document.createTreeWalker(t, NodeFilter.SHOW_TEXT);
      let n = walk.nextNode(); while (n && !n.data.includes('/')) n = walk.nextNode();
      const r = document.createRange(), i = n.data.indexOf('/'); r.setStart(n, i); r.setEnd(n, i + 1);
      const c = r.getBoundingClientRect(), held = n.parentElement.getBoundingClientRect(), sep = t.querySelector('.top-sep');
      const s = sep && sep.getBoundingClientRect();
      return { text: t.textContent, slash: c.left >= held.left - 0.5 && c.right <= held.right + 0.5 && c.left >= box.left - 0.5 && c.right <= box.right + 0.5,
        sep: s ? { width: Math.round(s.width), inside: s.left >= box.left - 0.5 && s.right <= box.right + 0.5, shown: getComputedStyle(sep).visibility === 'visible' } : null,
        parts: [...t.children].map(x => x.className) };
    });
    assert.equal(seen.text, NAME + ' / ' + TITLE);
    assert.ok(seen.slash, `the slash is out of sight: ${JSON.stringify(seen)}`);
    assert.deepEqual(seen.parts, ['top-proj', 'top-sep', 'top-chat']);
    assert.ok(seen.sep.width > 0 && seen.sep.inside && seen.sep.shown, `the slash's part: ${JSON.stringify(seen.sep)}`);
    assert.deepEqual(touch.errors.filter(e => !/Failed to load resource/.test(e)), []);
  } finally { await touch.close(); }
});

test('the page logged no errors', () => {
  assert.deepEqual(ui.errors.filter(e => !/Failed to load resource/.test(e)), []);
  if (phone) assert.deepEqual(phone.errors.filter(e => !/Failed to load resource/.test(e)), []);
});
