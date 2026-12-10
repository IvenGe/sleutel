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
// A chat with one question and its answer. The model names a new chat a moment after its first answer (chat/send.js):
// the test waits for that name, and then names the chat itself.
async function chat(name, u = ui) {
  const p = u.page, text = `say: An answer about ${name}.`;
  await closeAll(p); await S(() => window.__sl.newChat(), null, u);
  await u.say(text); await u.reply(new RegExp(`An answer about ${name}`));
  await p.waitForFunction(first => { const sl = window.__sl, c = sl.current(); return !sl.S.autoTitle || (c.titled && c.title !== first); }, text.slice(0, 48));
  return S(n => { const sl = window.__sl, c = sl.current(); c.title = n; sl.saveChats(); sl.renderAll(); return c.id; }, name, u);
}
const CHAT_MENU = ['Pin', 'Rename', 'Labels', 'Archive', 'Share link', 'Download as Word', 'Download as PDF', 'Download as Markdown', 'Delete (danger)'];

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
  await page.waitForSelector('#chatList .chat-rename');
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
  await page.waitForSelector('#chatList .chat-rename');
  await page.keyboard.type('Something else'); await page.keyboard.press('Escape');
  assert.equal(await title(), 'Tulips in spring'); assert.equal(await sideClosed(), false);
  // A list that shows other chats now (a search): it shows the open chat again, with the box.
  await page.fill('#search', 'Roses');
  assert.equal(await page.locator('#chatList .chat-item.is-active').count(), 0);
  await page.click('#topTitleBtn'); await page.getByRole('menuitem', { name: 'Rename' }).click();
  await page.waitForSelector('#chatList .chat-rename');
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
  await p.waitForSelector('#chatList .chat-rename');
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

test('the page logged no errors', () => {
  assert.deepEqual(ui.errors.filter(e => !/Failed to load resource/.test(e)), []);
  if (phone) assert.deepEqual(phone.errors.filter(e => !/Failed to load resource/.test(e)), []);
});
