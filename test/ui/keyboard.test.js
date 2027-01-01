'use strict';
// The list of chats with the keyboard, and the ways back to every chat: the menu of a chat or a project row opened with
// Shift+F10 or the Menu key, the focus that comes back where it was, the open chat marked as the current page, the All
// chats button of a project or label view, Esc that puts the list away on a phone, and the question of a command that
// gets the focus back from the Settings it opened, and lets go of it after a click beside its buttons.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { stack, open, done, sleep } = require('./lib');
const probe = require('./sync-probe');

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
// Waits until the server has a chat of this name: a page sends its changes a moment after they are made. The server is
// read as a device of Release 1 reads it (test/ui/sync-probe.js).
async function onServer(name) {
  await ui.sl(() => { document.dispatchEvent(new Event('visibilitychange')); });
  for (let i = 0; i < 200; i++) {
    const j = await probe.serverCopy(app);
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
  // From the search box, Tab goes down the list: each chat, then its ⋯, which shows while it has the focus. Since
  // UX-FEATURES Ctrl+K opens the palette (ui/palette.js): its last line, which ArrowUp reaches from the first, goes to
  // the search box, as Ctrl+K did before.
  await page.keyboard.press('Control+k'); await page.waitForSelector('#palette[open]');
  await page.keyboard.press('ArrowUp'); await page.keyboard.press('Enter');
  await page.waitForFunction(() => document.activeElement && document.activeElement.id === 'search');
  assert.equal(await focused(), 'search');
  for (let i = 0; i < 30 && (await focused()) !== 'chat:' + id; i++) await page.keyboard.press('Tab');
  assert.equal(await focused(), 'chat:' + id);
  await page.keyboard.press('Shift+F10');
  // Move to project after Labels since IMPROVE3 (note 20), on purpose.
  assert.deepEqual(await lines(), ['Pin', 'Rename', 'Labels', 'Move to project', 'Archive', 'Find in chat', 'Share link', 'Download as Word', 'Download as PDF', 'Download as Markdown',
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
  // Rename picked in the menu of the ⋯ puts a box in place of the whole row: the focus goes from the menu straight into
  // it, past no other chat, and Esc in the box gives it back to the name.
  await page.evaluate(() => {
    window.__went = []; window.__on = e => window.__went.push(e.target.closest('.menu') ? 'menu' : e.target.dataset.key || e.target.id || e.target.tagName);
    document.addEventListener('focusin', window.__on, true);
  });
  for (const key of ['Enter', 'ArrowDown', 'Enter']) await page.keyboard.press(key);
  await page.waitForFunction(() => document.activeElement.matches('.chat-rename'));
  const went = await page.evaluate(() => { document.removeEventListener('focusin', window.__on, true); return window.__went; });
  assert.deepEqual([...new Set(went)].filter(k => k !== 'menu'), ['chat-more:' + id, 'chat:' + id], went.join(' > '));
  await page.keyboard.press('Escape'); assert.equal(await focused(), 'chat:' + id);
  await page.keyboard.press('Tab'); assert.equal(await focused(), 'chat-more:' + id);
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
  // So it does with a menu that is open: the menu stays, the row and its ⋯ still say that it is open, and Esc gives the
  // focus back as before. Opened with the mouse, a click on the ⋯ still closes it, and does not open it again.
  const now = page.locator(`#chatList [data-key="chat-more:${id}"]`), isMenu = async () => /\bis-menu\b/.test(await row('Juniper berries').getAttribute('class'));
  await page.keyboard.press('Shift+F10'); assert.equal(await focused(), 'menu: Pin');
  await ui.sl(() => window.__sl.renderAll());
  assert.equal(await page.locator('.menu').count(), 1); assert.equal(await focused(), 'menu: Pin');
  assert.equal(await now.getAttribute('aria-expanded'), 'true'); assert.equal(await isMenu(), true);
  await page.keyboard.press('Escape');
  assert.equal(await focused(), 'chat:' + id); assert.equal(await now.getAttribute('aria-expanded'), 'false'); assert.equal(await isMenu(), false);
  await now.click(); assert.equal(await page.locator('.menu').count(), 1);
  await ui.sl(() => window.__sl.renderAll());
  await now.click();
  assert.equal(await page.locator('.menu').count(), 0, 'closed, not opened again');
  assert.equal(await now.getAttribute('aria-expanded'), 'false'); assert.equal(await isMenu(), false);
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
  // Project files opens a menu of its own next to the ⋯, also after the list was drawn anew while the menu of the row
  // was open.
  const files = async () => {
    await link('Larder').focus();
    for (const key of ['Shift+F10', 'ArrowDown', 'Enter']) await page.keyboard.press(key);
    await page.locator('.menu', { hasText: 'Add files' }).waitFor();
    const box = await page.locator('.menu').boundingBox(); await page.keyboard.press('Escape'); return box;
  };
  const before = await files();
  await link('Larder').focus(); await page.keyboard.press('Shift+F10');
  await ui.sl(() => window.__sl.renderAll());
  assert.equal(await pmore.getAttribute('aria-expanded'), 'true');
  await page.keyboard.press('Escape'); assert.equal(await focused(), pkey);
  assert.deepEqual(await files(), before);
});

// A line picked in a menu opened on the name of a row gives the focus back to that name, and so does what the line
// opened when it closes (here the dialog of Labels, closed with Esc; it was the Delete question, which is gone since
// UX-FEATURES: Delete goes at once, with Undo); opened from the ⋯, it all comes back to the ⋯.
// The browser gives the focus back as the dialog closes, but sends its close event a moment later, and a person can be
// on their way by then: Esc, then Tab to the ⋯ at once, or the menu opened again. Here that moment is held open (the
// close event waits until it is let go), so that it is the same every time: the close event that comes late leaves the
// focus where it went.
test('a line picked from the menu of a row gives the focus back to where that menu was opened', async () => {
  const id = await chat('Rowan');
  const asked = async () => {
    for (const key of ['ArrowDown', 'ArrowDown', 'Enter']) await page.keyboard.press(key);          // from Pin down to Labels
    await page.waitForFunction(() => document.getElementById('editor').open && document.getElementById('edTitle').textContent === 'Labels');
    await page.keyboard.press('Escape');
    await page.waitForFunction(() => !document.getElementById('editor').open);
  };
  // Holds the next close event the browser sends for the editor; gives what lets it go, once it was sent.
  const holdClose = async () => {
    await page.evaluate(() => {
      const d = document.getElementById('editor'); window.__letGo = null;
      const hold = e => { if (e.target !== d || !e.isTrusted) return; e.stopImmediatePropagation(); document.removeEventListener('close', hold, true); window.__letGo = () => d.dispatchEvent(new Event('close')); };
      document.addEventListener('close', hold, true);
    });
    return async () => { await page.waitForFunction(() => !!window.__letGo); await page.evaluate(() => { const go = window.__letGo; window.__letGo = null; go(); }); };
  };
  await link('Rowan').focus(); await page.keyboard.press('Shift+F10'); assert.equal(await focused(), 'menu: Pin');
  let letGo = await holdClose();
  await asked();
  assert.equal(await focused(), 'chat:' + id, 'back on the name of the chat');
  await page.keyboard.press('Tab'); assert.equal(await focused(), 'chat-more:' + id);
  await letGo();
  assert.equal(await focused(), 'chat-more:' + id, 'the close event that came after Tab leaves the focus on the ⋯');
  await page.keyboard.press('Enter'); assert.equal(await focused(), 'menu: Pin');
  letGo = await holdClose();
  await asked();
  assert.equal(await focused(), 'chat-more:' + id, 'back on the ⋯');
  await page.keyboard.press('Shift+F10'); assert.equal(await focused(), 'menu: Pin');
  await letGo();
  assert.equal(await focused(), 'menu: Pin', 'the close event that came after the menu opened again leaves the focus in the menu');
  await page.keyboard.press('Escape'); assert.equal(await focused(), 'chat-more:' + id);
  assert.equal(await row('Rowan').count(), 1, 'the chat is still there');
});

// What a line of a row menu opens (here an editor) gives the focus back to that row when it closes, also when the list
// was drawn anew meanwhile: by the save itself (Labels draws the list anew, a project everything) or by news from
// elsewhere while the editor is open. The row is found again by its data-key, so a new name does not matter.
test('an editor opened from the menu of a row gives the focus back to that row, also when the list was drawn anew', async () => {
  // The editor open, or closed with the focus out of it (the browser says that it closed a moment after it did).
  const id = await chat('Sorrel'), editor = open => page.waitForFunction(o => document.getElementById('editor').open === o && (o || !document.activeElement.closest('#editor')), open);
  const labels = async from => {
    await from.focus(); await page.keyboard.press('Shift+F10'); assert.equal(await focused(), 'menu: Pin');
    for (const key of ['ArrowDown', 'ArrowDown', 'Enter']) await page.keyboard.press(key);          // Pin, Rename, Labels
    await editor(true);
  };
  await labels(link('Sorrel'));
  await page.keyboard.type('herbs'); await page.keyboard.press('Enter'); await editor(false);
  assert.equal(await focused(), 'chat:' + id, 'saved: back on the name');
  await labels(row('Sorrel').locator('.chat-more'));
  await page.keyboard.press('Enter'); await editor(false);
  assert.equal(await focused(), 'chat-more:' + id, 'saved: back on the ⋯');
  await labels(link('Sorrel'));
  await ui.sl(() => window.__sl.renderAll());
  await page.keyboard.press('Escape'); await editor(false);
  assert.equal(await focused(), 'chat:' + id, 'the list drawn anew under the editor, then Esc: back on the name');
  // A project renamed from its ⋯: everything is drawn anew, and the ⋯ of the project under its new name has the focus.
  await page.click('[aria-label="New project"]'); await page.fill('#ed-name', 'Pantry'); await page.click('#edSave'); await editor(false);
  const pid = (await link('Pantry').getAttribute('data-key')).split(':')[1];
  await row('Pantry').locator('.chat-more').focus(); await page.keyboard.press('Enter');
  assert.equal(await focused(), 'menu: Edit name and instructions');
  await page.keyboard.press('Enter'); await editor(true);
  await page.fill('#ed-name', 'Pantry shelf'); await page.press('#ed-name', 'Enter'); await editor(false);
  assert.equal(await focused(), 'project-more:' + pid);
  // Project files is a menu of its own on that ⋯: a list drawn anew while it is open does not mark the row as one
  // whose menu is open, which nothing would take away again.
  await link('Pantry shelf').focus();
  for (const key of ['Shift+F10', 'ArrowDown', 'Enter']) await page.keyboard.press(key);
  await page.locator('.menu', { hasText: 'Add files' }).waitFor();
  await ui.sl(() => window.__sl.renderAll());
  await page.keyboard.press('Escape');
  assert.equal(await page.locator('.menu').count(), 0);
  assert.doesNotMatch(await row('Pantry shelf').getAttribute('class'), /is-menu/);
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

// A closed sidebar is out of sight, and out of reach of the keyboard and of a screen reader as well: Tab and Shift+Tab
// go round the rest of the page. The focus that was in it when it closed goes to Show sidebar.
test('a closed sidebar is out of reach of Tab, on a computer and on a phone', async () => {
  // Where the focus lands on each of n presses of key: in the sidebar or not, and on what.
  const walk = async (p, key, n = 50) => {
    const seen = [];
    for (let i = 0; i < n; i++) { await p.keyboard.press(key); seen.push(await p.evaluate(() => { const a = document.activeElement; return [!!a.closest('#side'), a.id || a.dataset.key || a.getAttribute('aria-label') || a.tagName]; })); }
    return seen;
  };
  const inSide = list => list.filter(([there]) => there).map(([, what]) => what);
  const first = page.locator('#chatList .chat-link').first();
  const reopen = () => page.evaluate(() => { if (document.getElementById('app').classList.contains('side-closed')) document.getElementById('openSide').click(); });
  try { await sidebarReach(first, walk, inSide); } finally { await reopen(); }
});
// The steps of the test above, which opens the sidebar again whatever happens in them.
async function sidebarReach(first, walk, inSide) {
  await first.focus();
  await page.keyboard.press('Control+b'); await side('closed');
  assert.equal(await focused(), 'openSide', 'the focus that was in the list');
  assert.equal(await page.evaluate(() => document.getElementById('side').inert), true);
  assert.deepEqual(inSide([...await walk(page, 'Tab'), ...await walk(page, 'Shift+Tab')]), []);
  // Hide sidebar, pressed with a key, gives its focus to Show sidebar too
  await page.click('#openSide'); await side('open');
  assert.equal(await page.evaluate(() => document.getElementById('side').inert), false);
  await page.focus('#closeSide'); await page.keyboard.press('Enter'); await side('closed');
  assert.equal(await focused(), 'openSide');
  // open again, the list is in reach once more
  await page.keyboard.press('Enter'); await side('open');
  await first.focus(); assert.equal(await page.evaluate(() => !!document.activeElement.closest('#side')), true);
  // a phone starts with the sidebar closed
  const p = await open(app, { viewport: { width: 390, height: 844 } });
  try {
    await side('closed', p);
    assert.deepEqual(inSide([...await walk(p.page, 'Tab', 30), ...await walk(p.page, 'Shift+Tab', 30)]), []);
    await p.page.click('#openSide'); await side('open', p);
    await link('Quince', p).focus(); assert.equal(await p.page.evaluate(() => !!document.activeElement.closest('#side')), true);
    assert.deepEqual(p.errors.filter(e => !/Failed to load resource/.test(e)), []);
  } finally { await p.close(); }
}

// What the page asks of the sandbox on the server, answered here: a question needs no runner, and nothing runs.
// A server that runs kept commands plainly (plain-run): only then does a question offer Always allow… (sandbox/tool.js).
const SANDBOX = { images: [{ key: 'base', title: 'Base' }], nets: ['none', 'limited', 'open'], storage: ['ram', 'disk'], features: ['packages', 'workdir', 'plain-run'], defaults: {}, limits: {}, sandboxes: [] };
test('Settings opened from a question gives the focus back to the question when it closes', async () => {
  await page.route('**/api/sandbox/status', r => r.fulfill({ contentType: 'application/json', body: JSON.stringify(SANDBOX) }));
  try {
    await page.click('#newChat');
    await ui.sl(() => { const S = window.__sl.S; S.sandbox.on = true; S.sandbox.approve = 'always'; window.__sl.saveSettings(); });
    await page.fill('#input', 'run: echo waits-for-an-ok'); await page.press('#input', 'Enter');
    const ask = page.locator('#thread .cmd-ask'), at = () => page.evaluate(() => document.activeElement.textContent);
    await ask.getByRole('button', { name: 'When to ask…', exact: true }).focus();
    await page.evaluate(() => { window.__opener = document.activeElement; });
    await page.keyboard.press('Enter');
    await page.waitForFunction(() => { const t = document.querySelector('#settings[open] #setTabs .set-tab.is-on'); return !!t && t.id === 'tab-computer'; });
    // While Settings is open the thread is drawn anew (news from the server does that), so the button that opened it goes.
    await ui.sl(() => window.__sl.renderAll());
    assert.equal(await page.evaluate(() => window.__opener.isConnected), false);
    await page.keyboard.press('Escape');
    await page.waitForFunction(() => { const a = document.activeElement; return !document.getElementById('settings').open && !!a && (a.id === 'input' || !!a.closest('#thread')); });
    assert.equal(await page.evaluate(() => !!document.activeElement.closest('#thread .cmd-ask')), true, 'on the question');
    assert.equal(await at(), 'When to ask…');
    // The thread drawn anew once more (what the server sends can come after Settings closed) leaves the focus there.
    await ui.sl(() => window.__sl.renderAll());
    assert.equal(await page.evaluate(() => !!document.activeElement.closest('#thread .cmd-ask')), true, 'still on the question');
    assert.equal(await at(), 'When to ask…');
    // From there the question is answered with the keyboard: Always allow…, Run all and Skip and say why… stand between it
    // and Skip.
    await page.keyboard.press('Shift+Tab'); await page.keyboard.press('Shift+Tab'); await page.keyboard.press('Shift+Tab');
    assert.equal(await at(), 'Skip and say why…');
    await page.keyboard.press('Shift+Tab'); assert.equal(await at(), 'Skip');
    await page.keyboard.press('Enter');
    await page.waitForFunction(() => document.getElementById('send').getAttribute('aria-label') === 'Send message' && !document.querySelector('#thread .cmd-ask'));
    assert.equal(await page.locator('#chatList .is-waiting').count(), 0);
  } finally {
    await page.unroute('**/api/sandbox/status');
    await ui.sl(() => { const S = window.__sl.S; S.sandbox.on = false; S.sandbox.approve = 'never'; window.__sl.saveSettings(); });
  }
});

// A click on the text of the question, which takes no focus, lets go of its buttons: the question drawn anew then does
// not put the focus back on one of them, where a Space or an Enter meant for the page would answer it.
test('a click beside the buttons of a question lets go of them, also when the thread is drawn anew', async () => {
  await page.route('**/api/sandbox/status', r => r.fulfill({ contentType: 'application/json', body: JSON.stringify(SANDBOX) }));
  try {
    await page.click('#newChat');
    await ui.sl(() => { const S = window.__sl.S; S.sandbox.on = true; S.sandbox.approve = 'always'; window.__sl.saveSettings(); });
    await page.fill('#input', 'run: echo waits-for-a-click'); await page.press('#input', 'Enter');
    const ask = page.locator('#thread .cmd-ask'), at = () => page.evaluate(() => document.activeElement.textContent);
    const onIt = () => page.evaluate(() => !!document.activeElement.closest('#thread .cmd-ask'));
    await ask.getByRole('button', { name: 'Run', exact: true }).focus(); await page.keyboard.press('Tab');
    assert.equal(await at(), 'Skip');
    await ui.sl(() => window.__sl.renderAll());
    assert.equal(await at(), 'Skip', 'drawn anew while a button has the focus, the question keeps it there');
    await ask.locator('span').first().click();
    assert.equal(await onIt(), false);
    await ui.sl(() => window.__sl.renderAll());
    assert.equal(await onIt(), false, 'not back on a button');
    await page.keyboard.press('Space'); await sleep(200);
    assert.equal(await ask.count(), 1, 'the question still waits');
    await ask.getByRole('button', { name: 'Skip', exact: true }).click();
    await page.waitForFunction(() => document.getElementById('send').getAttribute('aria-label') === 'Send message' && !document.querySelector('#thread .cmd-ask'));
  } finally {
    await page.unroute('**/api/sandbox/status');
    await ui.sl(() => { const S = window.__sl.S; S.sandbox.on = false; S.sandbox.approve = 'never'; window.__sl.saveSettings(); });
  }
});

// IMPROVE1 note (14), gui-9. The column of keys of the shortcuts (the panel of Ctrl+/ and ?, and Settings › Prompts &
// commands › Keyboard shortcuts) holds only keys, with "or" between two: where or when a shortcut works is in its words.
// Seen failing before the cure, at both widths: ", press again for the browser’s own find", " while it says Undo",
// " (in the message box)", " at the start of the message box", " or the ", " key" and " in the list of chats" stood
// beside the keys, and at 360 px the first ones wrapped onto a line of their own under the key (the probe
// verify1/g-all 'gui-9' of the review of 05d7843).
test('the keys of the shortcuts are only keys, with or between two, in the panel and in Settings, at 360 and 1280 px', async () => {
  // Every child of a column of keys that is no kbd and no text of "+" or "or" alone.
  const extra = (u, sel) => u.page.$$eval(sel, ss => ss.flatMap(s => [...s.childNodes]
    .filter(n => !(n.nodeType === 1 && n.tagName === 'KBD') && !(n.nodeType === 3 && /^\s*(\+|or)?\s*$/.test(n.textContent)))
    .map(n => (n.nodeType === 3 ? n.textContent : n.outerHTML))));
  for (const viewport of [{ width: 360, height: 740 }, { width: 1280, height: 860 }]) {
    const u = await open(app, { viewport });
    try {
      await u.page.evaluate(() => document.activeElement && document.activeElement.blur());
      await u.page.keyboard.press('?');
      await u.page.waitForSelector('#panel[open] .kbd-list .kbd-keys');
      assert.equal(await u.page.locator('#panel .kbd-keys').count(), 22, 'every shortcut is there');      // 22 since IMPROVE4 (the paste row, note 21), on purpose
      assert.deepEqual(await extra(u, '#panel .kbd-keys'), [], `${viewport.width} px, the panel`);
      // The words say where: the row of Find, of Undo and of the list of chats.
      const words = await u.page.$$eval('#panel .kbd-list > span:not(.kbd-keys)', ss => ss.map(s => s.textContent));
      for (const w of ['Find in the open chat (press again for the browser’s own find)', 'Undo a delete (while it says Undo)', 'Rename a chat (in the list of chats)'])
        assert.ok(words.includes(w), `${w} in ${JSON.stringify(words)}`);
      await u.page.click('#pnClose');
      await u.sl(() => window.__sl.openSettingsTab('prompts'));
      await u.page.waitForSelector('#setKeys .set-row .kbd-keys');
      assert.equal(await u.page.locator('#setKeys .kbd-keys').count(), 22);
      assert.deepEqual(await extra(u, '#setKeys .kbd-keys'), [], `${viewport.width} px, Settings`);
    } finally { await u.close(); }
  }
});

// IMPROVE2 note 19 (ideas-2): Quote (ui/quote.js) has a key of its own, Ctrl+Shift+Q, which the list of shortcuts names
// in the panel and in Settings, after Edit your last message.
test('the shortcuts list Quote the text selected in a reply in your message, with Ctrl+Shift+Q', async () => {
  const row = ['Quote the text selected in a reply in your message', 'Ctrl+Shift+Q'];
  await page.evaluate(() => document.activeElement && document.activeElement.blur());
  await page.keyboard.press('?');
  await page.waitForSelector('#panel[open] .kbd-list .kbd-keys');
  const panel = await page.$$eval('#panel .kbd-list > *', ns => ns.map(n => n.textContent));
  const at = panel.indexOf(row[0]);
  assert.ok(at > 0, JSON.stringify(panel));
  assert.deepEqual([panel[at], panel[at - 1]], row, 'its keys stand before its words');
  assert.deepEqual(await page.$$eval('#panel .kbd-list .kbd-keys', ks => ks.map(k => [...k.querySelectorAll('kbd')].map(x => x.textContent).join(' '))).then(ks => ks[(at - 1) / 2]), 'Ctrl+Shift+Q', 'one key');
  assert.equal(panel[at - 2], 'Edit your last message', 'after Edit your last message');
  await page.click('#pnClose');
  await ui.sl(() => window.__sl.openSettingsTab('prompts'));
  await page.waitForSelector('#setKeys .set-row .kbd-keys');
  assert.ok((await page.$$eval('#setKeys .set-row', rs => rs.map(r => [r.querySelector('.set-row-name').textContent, r.querySelector('.set-row-ctl').textContent]))).some(r => r[0] === row[0] && r[1] === row[1]));
  await page.keyboard.press('Escape');
  await page.waitForFunction(() => !document.getElementById('settings').open, null, { timeout: 5000 });
});

// IMPROVE3 note 21 (ideas-17): Alt+↑ and Alt+↓ go to the previous or next of one's own questions (ui/thread.js
// stepQuestion); the panel of Ctrl+/ and Settings name them, after Jump to the latest message. Seen failing at 2054301
// (the probe ideas 17 of the review of a8a7e0b found no such key in the list).
test('the shortcuts list Go to the previous or next of your questions, with Alt+↑ or Alt+↓', async () => {
  // Its words say where the keys work since the fix round of step 7 (the message box keeps them while it has words in
  // it), on purpose.
  const row = ['Go to the previous or next of your questions (outside the message box, or while it is empty)', 'Alt+↑ or Alt+↓'];
  await page.focus('#input'); await page.keyboard.press('Control+/');
  await page.waitForSelector('#panel[open] .kbd-list .kbd-keys');
  const panel = await page.$$eval('#panel .kbd-list > *', ns => ns.map(n => n.textContent));
  const at = panel.indexOf(row[0]);
  assert.ok(at > 0, JSON.stringify(panel));
  assert.deepEqual([panel[at], panel[at - 1]], row, 'its keys stand before its words');
  assert.equal(panel[at - 2], 'Jump to the latest message', 'after Jump to the latest message');
  assert.deepEqual(await page.$$eval('#panel .kbd-list .kbd-keys', ks => ks.map(k => [...k.querySelectorAll('kbd')].map(x => x.textContent))).then(ks => ks[(at - 1) / 2]), ['Alt+↑', 'Alt+↓'], 'two keys');
  await page.click('#pnClose');
  await ui.sl(() => window.__sl.openSettingsTab('prompts'));
  await page.waitForSelector('#setKeys .set-row .kbd-keys');
  assert.ok((await page.$$eval('#setKeys .set-row', rs => rs.map(r => [r.querySelector('.set-row-name').textContent, r.querySelector('.set-row-ctl').textContent]))).some(r => r[0] === row[0] && r[1] === row[1]));
  await page.keyboard.press('Escape');
  await page.waitForFunction(() => !document.getElementById('settings').open, null, { timeout: 5000 });
});

// IMPROVE4 note 20 (gui-3 of the review of 0cd4726): Send keeps the keyboard focus. An empty Send is marked
// aria-disabled="true" and stays focusable (never disabled), so the focus it had when its message went is still there
// once the reply ends: with a click, with Tab and Enter, and after a tap on a phone. Seen failing at 5a0c459: Send was
// disabled at the end of each reply and the focus fell to <body> (probe z19 of the review).
const onSend = (u = ui) => u.page.evaluate(() => { const a = document.activeElement; return a && (a.id === 'send' || a.id === 'input') ? a.id : a ? a.tagName : 'none'; });
test('Send keeps the keyboard focus once the reply is done: clicked, with Tab and Enter, and tapped on a phone', async () => {
  await page.click('#newChat');
  await page.fill('#input', 'say: hi');
  await page.click('#send');
  await ui.reply(/hi/);
  await sleep(300);
  assert.notEqual(await onSend(), 'BODY', 'after a click the focus stays on Send or the box');
  assert.match(await onSend(), /^(send|input)$/);
  await page.fill('#input', 'say: hello again');
  await page.focus('#input');
  let tabs = 0;
  while ((await focused()) !== 'send' && tabs++ < 12) await page.keyboard.press('Tab');
  assert.equal(await focused(), 'send', 'Tab reaches Send');
  await page.keyboard.press('Enter');
  await ui.reply(/hello again/);
  await sleep(300);
  assert.match(await onSend(), /^(send|input)$/, 'after Tab and Enter the focus stays on Send or the box');
  // Tab goes on from there, not from the top of the page.
  const phone = await open(app, { viewport: { width: 390, height: 844 }, context: { isMobile: true, hasTouch: true } });
  try {
    await phone.page.fill('#input', 'say: from the phone');
    await phone.page.tap('#send');
    await phone.reply(/from the phone/);
    await sleep(300);
    assert.equal(await onSend(phone), 'send', 'after a tap the focus is still on Send');
  } finally { await phone.close(); }
});

test('an empty Send is marked aria-disabled and stays focusable; a click on it sends nothing, nor while files are read', async () => {
  await page.click('#newChat');
  await page.fill('#input', '');
  const send = page.locator('#send');
  const marks = () => send.evaluate(b => ({ aria: b.getAttribute('aria-disabled'), disabled: b.disabled, label: b.getAttribute('aria-label') }));
  assert.deepEqual(await marks(), { aria: 'true', disabled: false, label: 'Send message' });
  await send.focus();
  assert.equal(await focused(), 'send', 'an empty Send can have the focus');
  // It looks faded by its colours, not by an opacity of the whole button: the ring of the focus around it is drawn at
  // full strength (fix round of IMPROVE4 step 7: at opacity .3 the ring had 1.85:1 against the box in the dark theme).
  const look = () => send.evaluate(b => { const cs = getComputedStyle(b); return { opacity: cs.opacity, bg: cs.backgroundColor }; });
  const faded = await look();
  assert.equal(faded.opacity, '1', 'the empty Send with the focus is not faded as a whole, nor its focus ring');
  const before = app.model.requests.length;
  await send.click({ force: true });
  await page.keyboard.press('Enter');
  await sleep(500);
  assert.equal(app.model.requests.length, before, 'nothing was sent');
  assert.equal(await page.locator('#thread .msg').count(), 0, 'no message in the chat');
  // Typed, it is Send again; emptied, it is marked again.
  await page.fill('#input', 'say: x');
  assert.deepEqual(await marks(), { aria: null, disabled: false, label: 'Send message' });
  assert.notEqual((await look()).bg, faded.bg, 'the empty Send looked faded next to the Send that sends');
  await page.fill('#input', '');
  assert.equal((await marks()).aria, 'true');
  // While a file is read Send is marked as well, and a click sends nothing until it is there.
  await page.evaluate(() => {
    const real = FileReader.prototype.readAsText; window.__heldReads = [];
    FileReader.prototype.readAsText = function (...a) { window.__heldReads.push(() => real.apply(this, a)); };
    window.__letReads = () => { FileReader.prototype.readAsText = real; window.__heldReads.splice(0).forEach(f => f()); };
  });
  try {
    await page.setInputFiles('#file', { name: 'slow.txt', mimeType: 'text/plain', buffer: Buffer.from('Read slowly.') });
    await page.locator('#chips .chip-wait').waitFor({ timeout: 3000 });
    await page.fill('#input', 'say: with the file');
    assert.deepEqual(await marks(), { aria: 'true', disabled: false, label: 'Send message' });
    await send.click({ force: true });
    await sleep(500);
    assert.equal(app.model.requests.length, before, 'nothing went while the file was read');
  } finally { await page.evaluate(() => window.__letReads()); }
  await page.locator('#chips .chip', { hasText: 'slow.txt' }).waitFor();
  assert.equal((await marks()).aria, null);
  await page.click('#send');
  await ui.reply(/with the file/);
});

test('the page logged no errors', () => {
  assert.deepEqual(ui.errors.filter(e => !/Failed to load resource/.test(e)), []);
});
