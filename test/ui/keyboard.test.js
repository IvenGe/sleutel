'use strict';
// The list of chats with the keyboard, and the ways back to every chat: the menu of a chat or a project row opened with
// Shift+F10 or the Menu key, the focus that comes back where it was, the open chat marked as the current page, the All
// chats button of a project or label view, and Esc that puts the list away on a phone.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { stack, open, done } = require('./lib');

let app, ui, page;
// The pretend model names a chat after the word that follows "Answer for" in its first message.
function script(req) {
  if (req.stream) return undefined;
  const first = (/^User message:\n([^\n]*)/.exec(req.said) || [])[1], m = first && /^say: Answer for ([^\n,]+)/.exec(first);
  return m ? { text: m[1] } : undefined;
}
before(async () => { app = await stack(); app.model.script(script); ui = await open(app); page = ui.page; });
after(async () => { if (ui) await ui.close(); if (app) await app.stop(); await done(); });

// A new chat with one message and its reply, called name; gives its id. In the project that is shown, if one is.
async function chat(name, u = ui) {
  if (!(await u.page.evaluate(() => document.getElementById('main').classList.contains('is-home')))) await u.page.click('#newChat');
  await u.page.fill('#input', `say: Answer for ${name}`); await u.page.press('#input', 'Enter'); await u.reply();
  await u.page.waitForFunction(n => { const t = document.getElementById('topTitle').textContent; return t === n || t.endsWith(' / ' + n); }, name);
  return u.sl(() => window.__sl.current().id);
}
const row = (name, u = ui) => u.page.locator('#chatList .chat-item').filter({ has: u.page.locator(`.chat-more[aria-label="Options for ${name}"]`) });
const link = (name, u = ui) => row(name, u).locator('.chat-link');
// What has the focus: a line of the open menu, or a control of the list by its data-key, or else its id or name.
const focused = (u = ui) => u.page.evaluate(() => {
  const a = document.activeElement;
  if (a.closest('.menu')) return 'menu: ' + a.querySelector('span').firstChild.textContent.trim();
  return a.dataset.key || a.id || a.getAttribute('aria-label') || a.tagName;
});
const lines = (u = ui) => u.page.locator('.menu [role=menuitem]').evaluateAll(bs => bs.map(b => b.querySelector('span').firstChild.textContent.trim()));
// The list from the top: the headings of the chats, the names of the projects and chats (without their labels), and the
// All chats button, which stands on its own.
const listed = (u = ui) => u.page.evaluate(() => [...document.querySelectorAll('#chatList > *')].map(e => {
  if (e.matches('.list-head')) return '## ' + e.textContent;
  if (e.matches('.list-exit')) return '[All chats]';
  if (!e.matches('.chat-item')) return '';
  return [...e.querySelector('.chat-link').childNodes].filter(n => n.nodeType === 3).map(n => n.textContent).join('');
}).filter(Boolean));
const opacity = loc => loc.evaluate(b => getComputedStyle(b).opacity);
// Waits until the server has a chat of this name: a page sends its changes a moment after they are made.
async function onServer(name) {
  await ui.sl(() => { document.dispatchEvent(new Event('visibilitychange')); });
  for (let i = 0; i < 200; i++) {
    const j = await (await fetch(app.url + 'api/sync?since=0')).json();
    if (j.chats.some(c => c.data && c.data.title === name)) return;
    await new Promise(r => setTimeout(r, 50));
  }
  throw new Error(`the server never had the chat ${name}`);
}
// The sidebar slides: it is open when all of it is in view, closed when all of it is out of view.
const side = (state, u = ui) => u.page.waitForFunction(s => {
  const r = document.getElementById('side').getBoundingClientRect();
  return s === 'open' ? r.left >= -0.5 : r.right <= 0.5;
}, state);

test('Shift+F10 on a chat row opens its menu and Esc gives the focus back', async () => {
  const id = await chat('Juniper'); await chat('Hawthorn');
  const more = row('Juniper').locator('.chat-more');
  assert.equal(await more.getAttribute('aria-haspopup'), 'menu'); assert.equal(await more.getAttribute('aria-expanded'), 'false');
  // From the search box, Tab goes down the list: each chat, then its ⋯, which shows while it has the focus.
  await page.keyboard.press('Control+k'); assert.equal(await focused(), 'search');
  for (let i = 0; i < 30 && (await focused()) !== 'chat:' + id; i++) await page.keyboard.press('Tab');
  assert.equal(await focused(), 'chat:' + id);
  await page.keyboard.press('Shift+F10');
  assert.deepEqual(await lines(), ['Pin', 'Rename', 'Labels', 'Archive', 'Share link', 'Download as Word', 'Download as PDF', 'Download as Markdown',
    'Delete']);
  assert.equal(await focused(), 'menu: Pin');
  assert.equal(await more.getAttribute('aria-expanded'), 'true'); assert.match(await row('Juniper').getAttribute('class'), /\bis-menu\b/);
  await page.keyboard.press('ArrowDown'); assert.equal(await focused(), 'menu: Rename');
  await page.keyboard.press('Escape');
  assert.equal(await page.locator('.menu').count(), 0);
  assert.equal(await focused(), 'chat:' + id, 'back on the name of the chat');
  assert.equal(await more.getAttribute('aria-expanded'), 'false'); assert.doesNotMatch(await row('Juniper').getAttribute('class'), /is-menu/);
  // The Menu key does the same; a second press while the menu is open keeps it open.
  await page.keyboard.press('ContextMenu'); await page.keyboard.press('ContextMenu');
  assert.equal(await focused(), 'menu: Pin');
  await page.keyboard.press('Escape'); assert.equal(await focused(), 'chat:' + id);
  // The ⋯ is next in the Tab order and shows while it has the focus; opened from there, Esc goes back to it.
  await page.keyboard.press('Tab'); assert.equal(await focused(), 'chat-more:' + id); assert.equal(await opacity(more), '1');
  await page.keyboard.press('Enter'); assert.equal(await focused(), 'menu: Pin');
  await page.keyboard.press('Escape'); assert.equal(await focused(), 'chat-more:' + id);
  await page.keyboard.press('Shift+F10'); assert.equal(await focused(), 'menu: Pin');
  await page.keyboard.press('Escape'); assert.equal(await focused(), 'chat-more:' + id);
  // A line picked with the keyboard: Rename, a new name, Enter, and the focus is on the chat again, under its new name.
  // The list may be drawn anew while the name is typed (a reply that starts to wait, news from the server): the box
  // stays, with what was typed and the cursor where it was. Enter keeps the name and does not open the chat.
  for (const key of ['Shift+Tab', 'Shift+F10', 'ArrowDown', 'Enter']) await page.keyboard.press(key);
  const named = () => { const a = document.activeElement; return a.matches('.chat-rename') && a.selectionStart === 0 && a.selectionEnd === a.value.length; };
  await page.waitForFunction(named);                           // the box, with the whole name selected
  await page.keyboard.type('Juniper ries');
  for (let i = 0; i < 4; i++) await page.keyboard.press('ArrowLeft');
  await ui.sl(() => window.__sl.renderAll());
  assert.equal(await page.evaluate(() => document.activeElement.matches('.chat-rename') && document.activeElement.value), 'Juniper ries');
  await page.keyboard.type('ber'); await page.keyboard.press('Enter');
  assert.equal(await focused(), 'chat:' + id); assert.equal(await page.locator(`#chatList [data-key="chat:${id}"]`).textContent(), 'Juniper berries');
  assert.equal(await page.textContent('#topTitle'), 'Hawthorn', 'the chat that was open is still open');
  // The list drawn anew (here by news from elsewhere) keeps the focus where it is.
  await ui.sl(() => window.__sl.renderAll());
  assert.equal(await focused(), 'chat:' + id);
  // A project row works the same way.
  await page.click('[aria-label="New project"]'); await page.fill('#ed-name', 'Larder'); await page.click('#edSave');
  const pmore = row('Larder').locator('.chat-more');
  assert.equal(await pmore.getAttribute('aria-haspopup'), 'menu'); assert.equal(await pmore.getAttribute('aria-expanded'), 'false');
  await link('Larder').focus(); const pkey = await link('Larder').getAttribute('data-key');
  await page.keyboard.press('Shift+F10');
  assert.deepEqual(await lines(), ['Edit name and instructions', 'Project files', 'Delete project']);
  assert.equal(await pmore.getAttribute('aria-expanded'), 'true');
  await page.keyboard.press('Escape');
  assert.equal(await focused(), pkey); assert.equal(await pmore.getAttribute('aria-expanded'), 'false');
});

test('the open chat is marked as the current page', async () => {
  const a = await chat('Quince'), b = await chat('Medlar');
  const current = () => page.locator('#chatList .chat-link[aria-current]').evaluateAll(ls => ls.map(l => [l.dataset.key, l.getAttribute('aria-current')]));
  assert.deepEqual(await current(), [['chat:' + b, 'page']]);
  await link('Quince').click();
  assert.deepEqual(await current(), [['chat:' + a, 'page']]);
  assert.match(await row('Quince').getAttribute('class'), /\bis-active\b/);
  await page.click('#newChat');
  assert.deepEqual(await current(), [], 'the start screen is no chat');
});

test('a project view has an All chats button that shows every chat again', async () => {
  await page.click('#newChat');
  await page.click('[aria-label="New project"]'); await page.fill('#ed-name', 'Orchard'); await page.click('#edSave');
  await chat('Outsider');
  await link('Orchard').click();
  const exit = page.locator('#chatList > button.list-exit');
  await chat('Pippin');
  assert.equal(await link('Orchard').getAttribute('aria-current'), 'true');
  assert.equal(await exit.innerText(), 'All chats'); assert.equal(await exit.getAttribute('type'), 'button');
  assert.equal(await page.locator('#chatList .list-head .list-exit').count(), 0, 'outside the heading');
  const view = await listed();
  assert.deepEqual(view.slice(view.indexOf('[All chats]')), ['[All chats]', '## Chats in Orchard', 'Pippin'], 'right above the chats of the project');
  assert.deepEqual(await page.locator('#modes .pill .pill-text').allInnerTexts(), ['Orchard']);
  await exit.click();
  let names = await listed();
  assert.ok(names.includes('Pippin') && names.includes('Outsider') && !names.includes('[All chats]'), names.join(', '));
  assert.equal(await link('Orchard').getAttribute('aria-current'), null); assert.doesNotMatch(await row('Orchard').getAttribute('class'), /is-active/);
  assert.equal(await link('Orchard').getAttribute('title'), 'Show chats in Orchard');
  // With the keyboard: the focus goes on to the first chat of the whole list, not to the top of the page.
  await link('Orchard').click(); await exit.focus(); await page.keyboard.press('Enter');
  assert.equal(await exit.count(), 0);
  assert.equal(await focused(), await page.locator('#chatList .chat-link[data-key^="chat:"]').first().getAttribute('data-key'));
  // A label works the same way, and so does a second click on its chip.
  await row('Outsider').hover(); await row('Outsider').locator('.chat-more').click();
  await page.locator('.menu [role=menuitem]', { hasText: 'Labels' }).click(); await page.fill('#ed-labels', 'stray'); await page.click('#edSave');
  await page.locator('#chatList .label-chip', { hasText: '#stray' }).click();
  assert.deepEqual((await listed()).slice(-3), ['[All chats]', '## #stray', 'Outsider']);
  await exit.click();
  names = await listed();
  assert.ok(names.includes('Pippin') && names.includes('Outsider') && !names.includes('[All chats]'), names.join(', '));
  assert.doesNotMatch(await page.locator('#chatList .label-chip', { hasText: '#stray' }).getAttribute('class'), /is-on/);
  await page.locator('#chatList .label-chip', { hasText: '#stray' }).click(); await page.locator('#chatList .label-chip', { hasText: '#stray' }).click();
  assert.equal(await exit.count(), 0, 'the chip still toggles');
});

test('on a phone Esc closes the sidebar', async () => {
  // On a computer Esc leaves the sidebar where it is.
  await link('Quince').focus(); await page.keyboard.press('Escape');
  assert.equal(await page.evaluate(() => document.getElementById('app').classList.contains('side-closed')), false);
  await onServer('Quince');
  const p = await open(app, { viewport: { width: 390, height: 844 } });
  try {
    await side('closed', p);
    await p.page.click('#openSide'); await side('open', p);
    await link('Quince', p).focus();
    await p.page.keyboard.press('Escape'); await side('closed', p);
    assert.equal(await focused(p), 'openSide');
    // A menu or a rename box in the list takes the first Esc; the next one puts the list away.
    await p.page.keyboard.press('Enter'); await side('open', p);
    await link('Quince', p).focus(); await p.page.keyboard.press('Shift+F10');
    assert.equal((await focused(p)).startsWith('menu: '), true);
    await p.page.keyboard.press('Escape');
    assert.equal(await p.page.locator('.menu').count(), 0); assert.equal(await focused(p), await link('Quince', p).getAttribute('data-key'));
    assert.equal(await p.page.evaluate(() => document.getElementById('app').classList.contains('side-closed')), false);
    await p.page.keyboard.press('Shift+F10'); await p.page.keyboard.press('ArrowDown'); await p.page.keyboard.press('Enter');
    await p.page.waitForFunction(() => document.activeElement.matches('.chat-rename'));
    await p.page.keyboard.press('Escape');
    assert.equal(await p.page.locator('.chat-rename').count(), 0);
    assert.equal(await p.page.evaluate(() => document.getElementById('app').classList.contains('side-closed')), false);
    await p.page.keyboard.press('Escape'); await side('closed', p);
    assert.equal(await focused(p), 'openSide');
    assert.deepEqual(p.errors.filter(e => !/Failed to load resource/.test(e)), []);
  } finally { await p.close(); }
});

test('the page logged no errors', () => {
  assert.deepEqual(ui.errors.filter(e => !/Failed to load resource/.test(e)), []);
});
