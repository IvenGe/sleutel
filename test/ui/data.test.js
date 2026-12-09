'use strict';
// Settings › Data controls, Storage and Account: archived chats, all chats at once (export, import, delete all), what
// this browser keeps for Sleutel, and the account. Shared links are tested where they are made (sidebar.test.js and
// server-work.test.js).
//
// The tests build on each other in this order: each starts from the chats it puts in itself, and the last one turns
// encryption on and leaves it on. The page speaks British English here, so that a day reads '3 March'.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const { stack, open, done } = require('./lib');

let app, ui, page;
const PASS = 'correct horse battery';
before(async () => { app = await stack(); ui = await open(app, { context: { locale: 'en-GB' } }); page = ui.page; });
after(async () => { if (ui) await ui.close(); if (app) await app.stop(); await done(); });

/* ================= what the tests share ================= */

const seen = (what, fn, arg, ms = 15000) => page.waitForFunction(fn, arg, { timeout: ms }).catch(() => { throw new Error(`waited ${ms / 1000} s for ${what}`); });
const toast = re => seen(`the message ${re}`, ([s, f]) => { const t = document.getElementById('toast'); return t.classList.contains('is-on') && new RegExp(s, f).test(t.textContent); }, [re.source, re.flags]);
// The question the page asks before it goes ahead: title, text and the button that goes ahead.
async function question() {
  await page.waitForSelector('#confirm[open]');
  return page.evaluate(() => ({ title: document.getElementById('cfTitle').textContent, text: document.getElementById('cfText').textContent, yes: document.getElementById('cfYes').textContent }));
}
const answer = async yes => { await page.click(yes ? '#cfYes' : '#cfNo'); await seen('the question to close', () => !document.getElementById('confirm').open); };
const MARCH_3 = new Date(new Date().getFullYear(), 2, 3, 12).getTime();
const chat = (id, title, extra = {}) => ({ id, title, pinned: false, createdAt: MARCH_3, updatedAt: MARCH_3,
  messages: [{ role: 'user', content: [{ type: 'text', text: 'About ' + title }] }, { role: 'assistant', content: [{ type: 'text', text: 'All about ' + title }], provider: 'anthropic', model: 'claude-sonnet-5' }], ...extra });
// The chats of the page: these and no others, saved and in the sidebar, and on the server as well; open: the id of the
// one that is open (a private chat stays only while it is open). The server has to be in step before the test goes on:
// a pull that comes before the deletes went up brings back a chat that went up after the last pull (core/sync.js).
const chats = (list, open = null) => ui.sl(async ([list, open]) => {
  const sl = window.__sl, want = list.filter(c => !c.private).map(c => c.id).sort().join();
  for (let i = 0; i < 60; i++) {
    sl.app.chats.splice(0, sl.app.chats.length, ...structuredClone(list)); sl.app.currentId = open; sl.saveChats(); sl.renderAll();
    await sl.sync.push();
    const r = await sl.sync.api('GET', '/sync?since=0');
    if (r.chats.map(x => x.data.id).sort().join() === want && sl.app.chats.length === list.length) return;
    await new Promise(ok => setTimeout(ok, 250));
  }
  throw new Error('the server did not take the chats');
}, [list, open]);
const kept = () => ui.sl(() => window.__sl.app.chats.map(c => ({ title: c.title, archived: !!c.archived, pinned: !!c.pinned })));
// Settings on a page, once its boxes are filled.
const settings = tab => ui.sl(tab => window.__sl.openSettingsTab(tab), tab);
const closed = () => seen('Settings to close', () => !document.getElementById('settings').open);
// The rows of a list in Settings, as [name, line under it].
const rows = box => page.evaluate(box => [...document.querySelectorAll(`#${box} .pn-row`)].filter(r => !r.hidden)
  .map(r => [r.querySelector('.pn-main > b').textContent, (r.querySelector('.pn-main > span') || {}).textContent || '']), box);
// The rows of a block or a section, as [name, line].
const setRows = sel => page.evaluate(sel => [...document.querySelectorAll(`${sel} .set-row`)]
  .map(r => [r.querySelector('.set-row-name').textContent, (r.querySelector('.set-row-desc') || {}).textContent || '']), sel);
const heading = id => page.evaluate(id => document.getElementById(id).textContent.replace(/\s+/g, ' ').trim(), id);
const row = (box, name) => page.locator(`#${box} .pn-row`).filter({ has: page.locator('.pn-main > b', { hasText: new RegExp(`^${name}$`) }) });
// Opens the ⋯ of a row and gives its lines, or picks one of them.
async function options(box, name, line) {
  await page.locator(`#${box} [aria-label="Options for ${name}"]`).click(); await page.waitForSelector('.menu');
  const lines = await page.locator('.menu [role^=menuitem]').allInnerTexts();
  if (!line) { await page.keyboard.press('Escape'); return lines.map(l => l.trim()); }
  await page.locator('.menu [role^=menuitem]', { hasText: new RegExp(`^${line}$`) }).click();
}
const focused = () => page.evaluate(() => { const a = document.activeElement; return a ? (a.id || a.getAttribute('aria-label') || a.textContent.trim()) : null; });
const today = () => page.evaluate(() => new Date().toLocaleDateString([], { day: 'numeric', month: 'long' }));
// Where the focus is in a list of Settings: [the name of its row, the button], or the search with what it says.
const focusIn = box => page.evaluate(box => {
  const a = document.activeElement, r = a && a.closest(`#${box} .pn-row`);
  return r ? [r.querySelector('.pn-main > b').textContent, a.textContent] : a && a.matches(`#${box} .list-search input`) ? ['search', a.value] : [a && (a.id || a.tagName)];
}, box);
// A shared link to a chat, made as its menu makes one (the server keeps the copy and the list of links); the page
// learns of it when it asks the server for the list (Data controls does that when it is shown).
const share = (id, title) => ui.sl(async ([id, title]) => (await window.__sl.sync.api('POST', '/share', { chat: { id, title, messages: [{ role: 'user', text: 'About ' + title }] } })).id, [id, title]);
const opens = async link => (await fetch(app.url + 'share/' + link)).status === 200;
// A deleted chat takes its links along once the delete has reached the server.
async function gone(link) {
  for (let i = 0; i < 60; i++) { if (!(await opens(link))) return; await new Promise(ok => setTimeout(ok, 250)); }
  throw new Error(`the link ${link} still opens`);
}

/* ================= archived chats ================= */

test('Archived chats: open one, move it out, delete one after a question', async () => {
  await chats([chat('c-trip', 'Trip plan', { archived: true, archivedAt: MARCH_3 }), chat('c-notes', 'Old notes', { archived: true, updatedAt: MARCH_3 - 864e5 }), chat('c-live', 'Kept going')]);
  await settings('data');
  assert.equal(await heading('ss-setArchived'), 'Archived chats (2)');
  // The newest first; a chat archived before the day was written down says when it was last used.
  assert.deepEqual(await rows('setArchived'), [['Trip plan', 'archived on 3 March'], ['Old notes', 'last used on 2 March']]);
  assert.deepEqual(await options('setArchived', 'Trip plan'), ['Move out of archive', 'Delete']);
  assert.deepEqual(await setRows('#setArchived'), [['Archive all chats', 'Moves every chat into Archived chats. Nothing is deleted.']]);

  // Open: the chat takes the screen, and stays archived.
  await row('setArchived', 'Trip plan').locator('button', { hasText: /^Open$/ }).click();
  await closed();
  assert.equal(await page.textContent('#topTitle'), 'Trip plan');
  assert.ok((await kept()).find(c => c.title === 'Trip plan').archived);

  // Move out of archive: back in the list of the sidebar, and out of this one; the focus goes to the row left.
  await settings('data');
  await options('setArchived', 'Trip plan', 'Move out of archive');
  await toast(/^Chat back in the list$/);
  await seen('the list without the chat', () => document.querySelectorAll('#setArchived .pn-row').length === 1);
  assert.deepEqual(await rows('setArchived'), [['Old notes', 'last used on 2 March']]);
  assert.equal(await heading('ss-setArchived'), 'Archived chats (1)');
  assert.equal(await focused(), 'Open');
  assert.deepEqual(await kept(), [{ title: 'Trip plan', archived: false, pinned: false }, { title: 'Old notes', archived: true, pinned: false }, { title: 'Kept going', archived: false, pinned: false }]);
  assert.equal(await page.locator('#chatList .chat-more[aria-label="Options for Trip plan"]').count(), 1);

  // Delete asks first, as in the menu of the chat; Cancel keeps it.
  await options('setArchived', 'Old notes', 'Delete');
  assert.deepEqual(await question(), { title: 'Delete this chat?', text: '“Old notes” will be removed from all your devices. This can\'t be undone.', yes: 'Delete chat' });
  await answer(false);
  assert.deepEqual(await rows('setArchived'), [['Old notes', 'last used on 2 March']]);
  await options('setArchived', 'Old notes', 'Delete'); await question(); await answer(true);
  await toast(/^Chat deleted$/);
  await seen('the empty list', () => !document.querySelector('#setArchived .pn-row'));
  assert.equal(await page.textContent('#setArchived .list-empty'), 'No archived chats. Archive one from its menu in the sidebar (⋯ › Archive).');
  assert.equal(await heading('ss-setArchived'), 'Archived chats');
  assert.equal(await focused(), 'archiveAll');
  assert.deepEqual((await kept()).map(c => c.title), ['Trip plan', 'Kept going']);
  await page.keyboard.press('Escape'); await closed();
});

test('Archived chats: after a row leaves, the focus goes at once to the row in its place, and the search stays', async () => {
  const names = ['Plum one', 'Fig', 'Plum two', 'Kiwi', 'Plum three', 'Lime', 'Date', 'Grape', 'Pear', 'Melon', 'Lemon'];
  await chats(names.map((name, i) => chat('c-arc-' + i, name, { archived: true, archivedAt: MARCH_3 - i * 864e5 })));
  await settings('data');
  await page.fill('#setArchived .list-search input', 'plum');
  assert.deepEqual((await rows('setArchived')).map(([name]) => name), ['Plum one', 'Plum two', 'Plum three']);
  // Only the list is drawn anew: the focus does not wait for the shared links of the page, which the server is slow
  // to give here (it gives them once the test is done).
  let release; const held = new Promise(ok => { release = ok; });
  await page.route(/\/api\/shares$/, async r => { await held; await r.continue().catch(() => {}); });
  try {
    await options('setArchived', 'Plum two', 'Move out of archive');
    await seen('the focus on the row that took its place', () => !!document.activeElement.closest('#setArchived .pn-row[data-key="c-arc-4"]'));
    assert.deepEqual(await focusIn('setArchived'), ['Plum three', 'Open']);
    assert.equal(await page.inputValue('#setArchived .list-search input'), 'plum');
    assert.deepEqual((await rows('setArchived')).map(([name]) => name), ['Plum one', 'Plum three']);
    // The last row that matches leaves: the focus goes to the row before it.
    await options('setArchived', 'Plum three', 'Delete'); await question(); await answer(true);
    await seen('the focus on the row before', () => !!document.activeElement.closest('#setArchived .pn-row[data-key="c-arc-0"]'));
    assert.deepEqual(await focusIn('setArchived'), ['Plum one', 'Open']);
    assert.deepEqual((await rows('setArchived')).map(([name]) => name), ['Plum one']);
    // No row matches any more: the focus goes to the search, which still says what was looked for.
    await options('setArchived', 'Plum one', 'Move out of archive');
    await seen('the focus in the search', () => document.activeElement.matches('#setArchived .list-search input'));
    assert.deepEqual(await focusIn('setArchived'), ['search', 'plum']);
    assert.equal(await page.textContent('#setArchived .list-empty'), 'No match for “plum”');
    assert.equal(await heading('ss-setArchived'), 'Archived chats (8)');
  } finally { release(); await page.unroute(/\/api\/shares$/); }
  await page.keyboard.press('Escape');                 // the first Esc empties the search, the next closes Settings
  await page.keyboard.press('Escape'); await closed();
});

test('Archive all moves every chat into Archived chats after a question', async () => {
  await chats([chat('c-pin', 'Pinned one', { pinned: true }), chat('c-open', 'Open one'), chat('c-old', 'Archived before', { archived: true, archivedAt: MARCH_3 })]);
  await ui.sl(() => window.__sl.openChat('c-open'));
  await settings('data');
  await page.click('#archiveAll');
  assert.deepEqual(await question(), { title: 'Archive all chats?', text: 'All 2 chats move out of the list into Archived chats.', yes: 'Archive all' });
  await answer(false);
  assert.deepEqual(await rows('setArchived'), [['Archived before', 'archived on 3 March']]);
  await page.click('#archiveAll'); await question(); await answer(true);
  await toast(/^All 2 chats archived$/);
  await seen('the archived chats in the list', () => document.querySelectorAll('#setArchived .pn-row').length === 3);
  const day = await today();
  assert.deepEqual((await rows('setArchived')).map(([, when]) => when), [`archived on ${day}`, `archived on ${day}`, 'archived on 3 March']);
  assert.equal(await focused(), 'archiveAll');
  // Nothing is deleted. As with Archive in the menu of a chat, a pinned chat is no longer pinned and the open chat closes.
  assert.deepEqual(await kept(), [{ title: 'Pinned one', archived: true, pinned: false }, { title: 'Open one', archived: true, pinned: false }, { title: 'Archived before', archived: true, pinned: false }]);
  await page.keyboard.press('Escape'); await closed();
  assert.match(await page.getAttribute('#main', 'class'), /\bis-home\b/);
  assert.equal(await page.locator('#chatList .chat-item').count(), 0);
  assert.equal(await page.textContent('#chatList .archive-toggle'), 'Archived chats (3)');
  // Archived chats are still found by a search.
  await page.fill('#search', 'pinned');
  await seen('the archived chat among the results', () => [...document.querySelectorAll('#chatList .chat-item .chat-title')].some(t => t.textContent === 'Pinned one'));
  await page.fill('#search', '');
  // With every chat archived there is nothing left to archive.
  await settings('data');
  await page.click('#archiveAll'); await toast(/^There are no chats to archive$/);
  assert.equal(await page.locator('#confirm[open]').count(), 0);
  await page.keyboard.press('Escape'); await closed();
});

test('A chat archived from its menu says when it was archived', { todo: 'needs the line for ui/chat-menu.js (plus-menu-pills) that the report gives under Lines for the merge: toggleArchive writes the day' }, async () => {
  await chats([chat('c-menu', 'From the menu')]);
  await page.hover('#chatList .chat-item'); await page.click('#chatList .chat-more[aria-label="Options for From the menu"]', { force: true });
  await page.locator('.menu [role^=menuitem]', { hasText: /^Archive$/ }).click();
  await toast(/^Chat archived/);
  await settings('data');
  assert.deepEqual(await rows('setArchived'), [['From the menu', `archived on ${await today()}`]]);
  await page.keyboard.press('Escape'); await closed();
});

/* ================= all chats at once ================= */

test('Delete all chats says how many, in words, and asks', async () => {
  const twelve = Array.from({ length: 12 }, (_, i) => chat('chat-' + i, 'Chat ' + (i + 1), { archived: i < 2 }));
  await chats([...twelve, { ...chat('c-private', 'Private one'), private: true }], 'c-private');
  await settings('data');
  // The line under it counts the saved chats, archived ones too; a private chat is never saved.
  assert.deepEqual((await setRows('[data-part=exportBtn]'))[2], ['Delete all chats', 'Removes all 12 chats from all your devices. This can\'t be undone.']);
  await page.click('#wipeBtn');
  assert.deepEqual(await question(), { title: 'Delete all chats?', text: 'Removes all 12 chats from all your devices. This can\'t be undone. Export them first if you want a copy.', yes: 'Delete all chats' });
  await answer(false);
  assert.equal((await kept()).length, 13);
  // The line follows the chats while the page is shown.
  await ui.sl(() => { const sl = window.__sl; sl.app.chats.splice(0, 11); sl.saveChats(); sl.renderAll(); });
  await seen('the line to count one chat', () => document.getElementById('wipeBtn-d').textContent === 'Removes your one chat from all your devices. This can\'t be undone.');
  await ui.sl(() => { const sl = window.__sl; sl.app.chats.push({ id: 'c-one', title: 'The one', updatedAt: Date.now(), messages: [] }); sl.saveChats(); sl.renderAll(); });
  await page.click('#wipeBtn');
  assert.deepEqual(await question(), { title: 'Delete all chats?', text: 'Removes all 2 chats from all your devices. This can\'t be undone. Export them first if you want a copy.', yes: 'Delete all chats' });
  await answer(true);
  await toast(/^All chats deleted$/);
  assert.deepEqual(await kept(), []);
  await seen('the line without a count', () => document.getElementById('wipeBtn-d').textContent === 'Removes all your chats from all your devices. This can\'t be undone.');
  await page.click('#wipeBtn'); await toast(/^There are no chats to delete$/);
  assert.equal(await page.locator('#confirm[open]').count(), 0);
  await page.keyboard.press('Escape'); await closed();
});

test('Delete all says that the shared links of the chats stop working too', async () => {
  await chats([chat('c-wipe-a', 'Shared twice'), chat('c-wipe-b', 'Shared once'), chat('c-wipe-c', 'Not shared')]);
  const links = [await share('c-wipe-a', 'Shared twice'), await share('c-wipe-a', 'Shared twice'), await share('c-wipe-b', 'Shared once')];
  await settings('data');
  assert.equal(await heading('ss-setShares'), 'Shared links (3)');
  assert.deepEqual((await setRows('[data-part=exportBtn]'))[2], ['Delete all chats', 'Removes all 3 chats from all your devices. Their 3 shared links stop working too. This can\'t be undone.']);
  await page.click('#wipeBtn');
  assert.deepEqual(await question(), { title: 'Delete all chats?', text: 'Removes all 3 chats from all your devices. Their 3 shared links stop working too. This can\'t be undone. Export them first if you want a copy.', yes: 'Delete all chats' });
  await answer(true); await toast(/^All chats deleted$/);
  // The list of links on the same page lets them go at once, before the server has heard of the delete.
  assert.equal(await heading('ss-setShares'), 'Shared links');
  assert.deepEqual(await rows('setShares'), []);
  assert.equal(await page.textContent('#setShares .list-empty'), 'No shared chats. Share one from its menu in the sidebar (⋯ › Share link).');
  for (const link of links) await gone(link);
  assert.equal(await page.textContent('#wipeBtn-d'), 'Removes all your chats from all your devices. This can\'t be undone.');
  await page.keyboard.press('Escape'); await closed();

  // One chat with one link, and two chats with one link between them.
  await chats([chat('c-wipe-d', 'Solo')]); await share('c-wipe-d', 'Solo');
  await settings('data');
  assert.equal(await page.textContent('#wipeBtn-d'), 'Removes your one chat from all your devices. Its shared link stops working too. This can\'t be undone.');
  await page.keyboard.press('Escape'); await closed();
  await chats([chat('c-wipe-d', 'Solo'), chat('c-wipe-e', 'Duo')]);
  await settings('data');
  assert.equal(await page.textContent('#wipeBtn-d'), 'Removes all 2 chats from all your devices. Their shared link stops working too. This can\'t be undone.');
  await page.keyboard.press('Escape'); await closed();
});

test('A shared chat deleted from Archived chats or Storage takes its links along, also off the list of links', async () => {
  await chats([chat('c-del-arch', 'Archived and shared', { archived: true, archivedAt: MARCH_3 }), chat('c-del-big', 'Big and shared'), chat('c-del-keep', 'Kept and shared')]);
  const [archLink, bigLink1, bigLink2, keepLink] = [await share('c-del-arch', 'Archived and shared'), await share('c-del-big', 'Big and shared'), await share('c-del-big', 'Big and shared'), await share('c-del-keep', 'Kept and shared')];
  await settings('data');
  assert.equal(await heading('ss-setShares'), 'Shared links (4)');
  // The link leaves the list of links at once. The server takes it back once the delete reaches it, with the push
  // that follows the delete, which waits here: a list of links drawn anew meanwhile, from the server's list that
  // still has the link, leaves it out all the same.
  const pushes = []; await page.route(/\/api\/batch$/, r => { pushes.push(r); });
  try {
    await options('setArchived', 'Archived and shared', 'Delete');
    assert.equal((await question()).title, 'Delete this chat?');
    await answer(true); await toast(/^Chat deleted$/);
    await seen('the link to leave the list', () => document.querySelectorAll('#setShares .pn-row').length === 3);
    assert.equal(await heading('ss-setShares'), 'Shared links (3)');
    assert.deepEqual((await rows('setShares')).map(([name]) => name), ['Kept and shared', 'Big and shared', 'Big and shared']);
    for (let i = 0; i < 100 && !pushes.length; i++) await new Promise(ok => setTimeout(ok, 100));
    assert.equal(pushes.length, 1, 'the push of the delete waits');
    await settings('storage'); await settings('data');
    assert.equal(await opens(archLink), true, 'the server has not heard of the delete yet');
    assert.equal(await heading('ss-setShares'), 'Shared links (3)');
    assert.deepEqual((await rows('setShares')).map(([name]) => name), ['Kept and shared', 'Big and shared', 'Big and shared']);
  } finally { await page.unroute(/\/api\/batch$/); for (const r of pushes) await r.continue().catch(() => {}); }
  await gone(archLink);

  await settings('storage');
  await options('setStorage', 'Big and shared', 'Delete'); await question(); await answer(true); await toast(/^Chat deleted$/);
  await gone(bigLink1); await gone(bigLink2);
  assert.equal(await opens(keepLink), true, 'the link of another chat stays');
  await settings('data');
  assert.deepEqual((await rows('setShares')).map(([name]) => name), ['Kept and shared']);
  await page.keyboard.press('Escape'); await closed();
});

test('The question of a delete from Archived chats or Storage says that the chat\'s links stop working', { todo: 'needs the line for ui/chat-menu.js (plus-menu-pills) that the report gives under Lines for the merge: deleteEntry(c, note) puts the note in its question' }, async () => {
  await chats([chat('c-ask-arch', 'Archived with a link', { archived: true, archivedAt: MARCH_3 }), chat('c-ask-big', 'Two links'), chat('c-ask-none', 'No link')]);
  await share('c-ask-arch', 'Archived with a link'); await share('c-ask-big', 'Two links'); await share('c-ask-big', 'Two links');
  await settings('data');
  await options('setArchived', 'Archived with a link', 'Delete');
  const one = await question(); await answer(false);
  await settings('storage');
  await options('setStorage', 'Two links', 'Delete');
  const two = await question(); await answer(false);
  await options('setStorage', 'No link', 'Delete');
  const none = await question(); await answer(false);
  await page.keyboard.press('Escape'); await closed();
  assert.deepEqual([one.text, two.text, none.text], [
    '“Archived with a link” will be removed from all your devices. Its shared link stops working too. This can\'t be undone.',
    '“Two links” will be removed from all your devices. Its 2 shared links stop working too. This can\'t be undone.',
    '“No link” will be removed from all your devices. This can\'t be undone.',
  ]);
});
test('The question of a delete from the menu of a chat in the sidebar says that its link stops working', { todo: 'needs the lines for ui/chat-menu.js (plus-menu-pills) and main.js that the report gives under Lines for the merge: deleteEntry(c, note), and the menu of a chat passes linksNote to it' }, async () => {
  await chats([chat('c-ask-side', 'Shared in the sidebar')]);
  await share('c-ask-side', 'Shared in the sidebar');
  await settings('data'); await page.keyboard.press('Escape'); await closed();          // the page learns of the link
  await page.locator('#chatList .chat-item').filter({ has: page.locator('[aria-label="Options for Shared in the sidebar"]') }).hover();
  await options('chatList', 'Shared in the sidebar', 'Delete');
  const asked = await question(); await answer(false);
  assert.equal(asked.text, '“Shared in the sidebar” will be removed from all your devices. Its shared link stops working too. This can\'t be undone.');
});

test('Export, Import, Sync now and Sign out still work from their new rows', async () => {
  await chats([chat('c-fern', 'Fern'), chat('c-moss', 'Moss')]);
  await settings('data');
  // The rows: the buttons say their verb, and keep their names and ids; the file picker of Import is in its row,
  // without a name of its own; the help is in a fold.
  assert.deepEqual(await setRows('[data-part=exportBtn]'), [
    ['Export chats', 'A .json file with your projects and saved chats; private chats are left out.'],
    ['Import chats', 'Adds the chats and projects of an export that are not here yet.'],
    ['Delete all chats', 'Removes all 2 chats from all your devices. This can\'t be undone.'],
  ]);
  assert.deepEqual(await page.evaluate(() => ['exportBtn', 'importBtn', 'wipeBtn'].map(id => { const b = document.getElementById(id); return [b.textContent, b.getAttribute('aria-label'), b.closest('.set-row').querySelector('.set-row-name').textContent]; })),
    [['Export', 'Export chats', 'Export chats'], ['Import', 'Import chats', 'Import chats'], ['Delete all', 'Delete all chats', 'Delete all chats']]);
  assert.match(await page.getAttribute('#wipeBtn', 'class'), /\bbtn-danger\b/);
  assert.deepEqual(await page.evaluate(() => { const f = document.getElementById('importFile'); return [f.closest('.set-row').dataset.row, f.labels.length, f.hidden]; }), ['importBtn', 0, true]);
  assert.deepEqual(await page.evaluate(() => { const d = document.getElementById('chatsHelp').closest('details.set-more'); return [d.querySelector('summary').textContent, d.open, document.getElementById('chatsHelp').textContent]; }),
    ['More about this', false, 'Chats sync with your account on your Sleutel server. Turn on encryption if the server should only see encrypted data. Private chats are never saved or exported.']);

  // Export: the file of before, with the saved chats.
  const got = page.waitForEvent('download');
  await page.click('#exportBtn'); await toast(/^Chats exported$/);
  const file = await got;
  assert.match(file.suggestedFilename(), /^sleutel-chats-\d{4}-\d{2}-\d{2}\.json$/);
  const exported = JSON.parse(fs.readFileSync(await file.path(), 'utf8'));
  assert.deepEqual(exported.chats.map(c => c.title), ['Fern', 'Moss']);

  // Import: the button opens the file picker; what is new comes in.
  const picker = page.waitForEvent('filechooser');
  await page.click('#importBtn');
  const back = { ...exported, chats: [...exported.chats, chat('c-ivy', 'Ivy')] };
  await (await picker).setFiles({ name: 'chats.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(back)) });
  await toast(/^1 chat imported$/);
  assert.deepEqual((await kept()).map(c => c.title), ['Fern', 'Moss', 'Ivy']);
  await seen('the line to count the imported chat', () => /^Removes all 3 chats /.test(document.getElementById('wipeBtn-d').textContent));

  // Sync now asks the server for news, and sends what is new.
  await settings('account');
  const asked = page.waitForRequest(r => /\/api\/sync\?since=/.test(r.url()));
  await page.click('#syncNow'); await asked;
  await seen('the state of sync', () => /^Synced at \S+$/.test(document.getElementById('syncState').textContent));
  await page.keyboard.press('Escape'); await closed();

  // Sign out, in a tab of its own: a question, then this browser forgets the account.
  const other = await open(app);
  try {
    await other.sl(() => window.__sl.openSettingsTab('account'));
    await other.page.click('#signOut');
    await other.page.waitForSelector('#confirm[open]');
    assert.deepEqual(await other.page.evaluate(() => [document.getElementById('cfTitle').textContent, document.getElementById('cfYes').textContent]), ['Sign out?', 'Sign out']);
    const gone = other.page.waitForURL(/\/cdn-cgi\/access\/logout$/);
    await other.page.click('#cfYes'); await gone;
    assert.equal(await other.page.evaluate(() => localStorage.getItem('sleutel.account')), null);
  } finally { await other.close(); }
});

/* ================= storage ================= */

test('Storage shows what this browser keeps, and Ask the browser', async () => {
  const MB = 1024 * 1024, picture = 'A'.repeat(100 * 1024), pdf = 'B'.repeat(50 * 1024);
  const pictures = chat('c-photos', 'Trip plan'); pictures.messages[0].content.push(...[1, 2, 3].map(i => ({ type: 'image', fileName: `p${i}.png`, source: { type: 'base64', media_type: 'image/png', data: picture } })));
  const brochure = chat('c-pdf', 'Brochure', { archived: true }); brochure.messages[0].content.push({ type: 'document', fileName: 'b.pdf', source: { type: 'base64', media_type: 'application/pdf', data: pdf } });
  await chats([pictures, brochure, chat('c-small', 'Small talk')]);
  // A project with a file added here, and one added on another device: its text comes here when a chat needs it.
  await ui.sl(async () => {
    const sl = window.__sl; sl.projects.push({ id: 'p-garden', name: 'Garden', kb: [] }); sl.saveProjects();
    const garden = sl.projects.find(p => p.id === 'p-garden');
    await sl.kbAdd(garden, [new File(['x'.repeat(300 * 1024)], 'here.txt', { type: 'text/plain' })]);
    garden.kb.push({ id: 'k-away', name: 'away.txt', size: 0.5 * 1024 * 1024, at: 2 }); sl.saveProjects();
  });
  // The browser's own answers: what it counts for the site, and whether it keeps the data. It says no the first time.
  await page.evaluate(MB => {
    window.persistAsked = 0; window.keptNow = false;
    StorageManager.prototype.estimate = async () => ({ usage: 14.4 * MB, quota: 2.1 * 1024 * MB });
    StorageManager.prototype.persisted = async () => window.keptNow;
    StorageManager.prototype.persist = async () => { window.persistAsked++; window.keptNow = window.persistAsked > 1; return window.keptNow; };
  }, MB);
  await settings('storage');
  assert.deepEqual(await page.$$eval('#setStorage .set-section-title', h => h.map(x => x.textContent)), ['This browser', 'What takes the space', 'Largest chats']);

  // This browser: local storage against about 5 MB, as a meter; all the browser counts; Ask the browser.
  const local = await page.evaluate(() => { let n = 0; for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i); n += k.length + localStorage.getItem(k).length; } return n; });
  const browser = await setRows('section:has(> .set-section-head #ss-storBrowser)');
  assert.deepEqual(browser.map(([name]) => name), ['Chats and settings', 'Space the browser allows', 'Keep Sleutel\'s data']);
  assert.match(browser[0][1], /^(\d+ KB|\d+\.\d MB) of about 5 MB$/);
  assert.deepEqual(browser.slice(1), [['Space the browser allows', '14.4 MB of 2.1 GB in use: project files, the copy of Sleutel for offline use and, in some browsers, the chats.'],
    ['Keep Sleutel\'s data', 'The browser may clear it when space runs low, unless it is kept.']]);
  const meter = await page.evaluate(() => { const m = document.querySelector('#setStorage [role=meter]'); return { label: m.getAttribute('aria-label'), now: +m.getAttribute('aria-valuenow'), max: +m.getAttribute('aria-valuemax'), warn: m.classList.contains('is-warn') }; });
  assert.deepEqual({ ...meter, now: Math.abs(meter.now - local) < 4096 }, { label: 'Chats and settings', now: true, max: 5 * MB, warn: false });

  // What takes the space.
  const parts = await setRows('section:has(> .set-section-head #ss-storParts)');
  assert.deepEqual(parts.map(([name]) => name), ['Chats', 'Pictures and PDFs in chats', 'Project files', 'Settings, memory and keys']);
  assert.match(parts[0][1], /^\d+ KB · 3 chats$/);
  assert.deepEqual(parts.slice(1, 3), [['Pictures and PDFs in chats', '0.3 MB · 4 files'],
    ['Project files', '0.3 MB · 1 file. One more is with your account and comes here when a chat needs it.']]);
  assert.equal(await page.locator('section:has(> .set-section-head #ss-storParts) .key-status').count(), 0, 'everything is kept');
  assert.match(parts[3][1], /^\d+ KB$/);

  // The largest chats, with what makes them large; Open and the ⋯ with Download as Markdown and Delete.
  const largest = await rows('setStorage');
  assert.deepEqual(largest.map(([name]) => name), ['Trip plan', 'Brochure', 'Small talk']);
  assert.match(largest[0][1], /^0\.3 MB · 3 pictures$/); assert.match(largest[1][1], /^\d+ KB · 1 PDF · archived$/); assert.match(largest[2][1], /^\d+ KB$/);
  assert.deepEqual(await options('setStorage', 'Trip plan'), ['Download as Markdown', 'Delete']);
  const got = page.waitForEvent('download');
  await options('setStorage', 'Trip plan', 'Download as Markdown'); await toast(/^Chat downloaded$/);
  const md = await got;
  assert.equal(md.suggestedFilename(), 'trip-plan.md'); assert.match(fs.readFileSync(await md.path(), 'utf8'), /All about Trip plan/);
  await options('setStorage', 'Small talk', 'Delete');
  assert.deepEqual(await question(), { title: 'Delete this chat?', text: '“Small talk” will be removed from all your devices. This can\'t be undone.', yes: 'Delete chat' });
  await answer(true); await toast(/^Chat deleted$/);
  await seen('the list without the chat', () => document.querySelectorAll('#setStorage .pn-row').length === 2);
  assert.match((await setRows('section:has(> .set-section-head #ss-storParts)'))[0][1], /^\d+ KB · 2 chats$/);

  // Ask the browser: a no is said and the button stays; a yes puts Kept in its place, also the next time.
  await page.click('#storKeep');
  await seen('the answer of the browser', () => /^The browser said no\./.test(document.querySelector('#storKeep').closest('.set-row').querySelector('.key-status').textContent));
  assert.equal(await page.isEnabled('#storKeep'), true);
  await page.click('#storKeep');
  await seen('Kept in place of the button', () => !document.getElementById('storKeep') && !!document.getElementById('storKept'));
  assert.equal(await page.textContent('#storKept'), 'Kept'); assert.equal(await focused(), 'storKept');
  assert.equal(await page.evaluate(() => document.getElementById('storKept').closest('.set-row').querySelector('.key-status').textContent), 'The browser keeps Sleutel\'s data, also when space runs low.');
  await settings('general'); await settings('storage');
  assert.deepEqual(await page.evaluate(() => [!!document.getElementById('storKeep'), !!document.getElementById('storKept')]), [false, true]);

  // Almost full from 80% on: the meter warns, and a line says what to do.
  await page.evaluate(() => localStorage.setItem('sleutel.test.filler', 'x'.repeat(4.3 * 1024 * 1024)));
  try {
    await settings('general'); await settings('storage');
    assert.equal(await page.evaluate(() => document.querySelector('#setStorage [role=meter]').classList.contains('is-warn')), true);
    assert.equal(await page.evaluate(() => document.querySelector('#setStorage [role=meter]').closest('.set-row').querySelector('.key-status').textContent),
      'Almost full. Delete the chats you no longer need; the largest are below.');
  } finally { await page.evaluate(() => localStorage.removeItem('sleutel.test.filler')); }

  // Open: the chat takes the screen.
  await row('setStorage', 'Brochure').locator('button', { hasText: /^Open$/ }).click();
  await closed();
  assert.equal(await page.textContent('#topTitle'), 'Brochure');
});

test('Storage says what this browser could not keep when its storage was full', async () => {
  await chats([chat('c-full-small', 'Small one')]);
  const stored = () => page.evaluate(() => JSON.parse(localStorage.getItem(`sleutel.u.${localStorage.getItem('sleutel.account')}.chats.v1`)).map(c => [c.title, !!c._slim]));
  // The storage of this browser full, but for about 300,000 characters.
  const fill = room => page.evaluate(room => {
    localStorage.removeItem('sleutel.test.filler');
    let lo = 0, hi = 12e6;
    while (hi - lo > 4096) { const mid = Math.floor((lo + hi) / 2); try { localStorage.setItem('sleutel.test.filler', 'x'.repeat(mid)); lo = mid; } catch { hi = mid; } }
    localStorage.setItem('sleutel.test.filler', 'x'.repeat(Math.max(0, lo - room)));
  }, room);
  const add = c => ui.sl(c => { const sl = window.__sl; sl.app.chats.push(c); sl.saveChats(); sl.renderAll(); }, c);
  const picture = chat('c-full-pic', 'With a big picture');
  picture.messages[0].content.push({ type: 'image', fileName: 'big.png', source: { type: 'base64', media_type: 'image/png', data: 'P'.repeat(1024 * 1024) } });
  try {
    await fill(300 * 1000);
    // A chat with a picture of 1 MB: the browser keeps the chats without their pictures and PDFs.
    await add(picture);
    assert.deepEqual(await stored(), [['Small one', true], ['With a big picture', true]]);
    await settings('storage');
    const parts = () => page.evaluate(() => [...document.querySelectorAll('section:has(> .set-section-head #ss-storParts) .set-row')]
      .map(r => [r.querySelector('.set-row-name').textContent, r.querySelector('.set-row-desc').textContent, (r.querySelector('.key-status') || {}).textContent || '']));
    const [chatsRow, picturesRow] = await parts();
    assert.match(chatsRow[1], /^\d+ KB · 2 chats$/); assert.equal(chatsRow[2], '');
    assert.deepEqual(picturesRow, ['Pictures and PDFs in chats', 'None yet', '1 file is not kept in this browser: its storage was full. Your Sleutel server keeps it.']);
    const largest = await rows('setStorage');
    assert.deepEqual(largest.map(([name]) => name), ['With a big picture', 'Small one']);
    assert.match(largest[0][1], /^\d+ KB · 1 file not kept$/);
    await page.keyboard.press('Escape'); await closed();

    // Not even the text fits any more: a new chat is not in the browser's copy at all.
    await fill(0);
    await add(chat('c-full-new', 'Too late', { messages: [{ role: 'user', content: [{ type: 'text', text: 'y'.repeat(50 * 1000) }] }] }));
    assert.deepEqual(await stored(), [['Small one', true], ['With a big picture', true]]);
    await settings('storage');
    assert.deepEqual((await parts())[0].slice(2), ['1 chat is not kept in this browser: its storage was full. Your Sleutel server keeps it.']);
    assert.deepEqual((await rows('setStorage')).find(([name]) => name === 'Too late'), ['Too late', 'not kept in this browser']);
  } finally {
    await page.evaluate(() => localStorage.removeItem('sleutel.test.filler'));
    await ui.sl(() => window.__sl.saveChats());
  }
  // With room again, the browser keeps all of it.
  assert.deepEqual(await stored(), [['Small one', false], ['With a big picture', false], ['Too late', false]]);
  await settings('general'); await settings('storage');
  assert.equal(await page.locator('section:has(> .set-section-head #ss-storParts) .key-status').count(), 0);
  assert.match((await rows('setStorage'))[0][1], /^1\.0 MB · 1 picture$/);
  await page.keyboard.press('Escape'); await closed();
  await chats([chat('c-full-small', 'Small one')]);
});

/* ================= account ================= */

test('Account: no repeated label, and the help says encrypted while encryption is on', async () => {
  await settings('account');
  const mail = await ui.sl(() => window.__sl.sync.account());
  // The page is called Account, and so is its one section; nothing in it says Account again.
  assert.deepEqual(await page.evaluate(() => { const sec = document.getElementById('acctField').closest('.set-sec'); return [...sec.querySelectorAll('h3, h4, .label')].map(h => h.textContent); }), ['Account', 'Account']);
  assert.equal(await page.locator('#acctField .label').count(), 0);
  const [first, signOut] = await setRows('#acctField');
  assert.deepEqual([first[0], signOut], [mail, ['Sign out', 'This browser forgets its copy and your keys; your chats stay on the server.']]);
  assert.match(first[1], /^Synced at \S+$/);
  assert.deepEqual(await page.evaluate(() => ['syncNow', 'signOut'].map(id => { const b = document.getElementById(id); return [b.textContent, b.classList.contains('btn-danger'), b.getAttribute('aria-describedby')]; })),
    [['Sync now', false, 'syncNow-n syncNow-d'], ['Sign out', true, 'signOut-n signOut-d']]);
  const help = () => page.evaluate(() => { const h = document.getElementById('acctHelp'), d = h.closest('details.set-more'); return [d.querySelector('summary').textContent, h.textContent]; });
  assert.deepEqual(await help(), ['More about this', 'Chats, projects and settings, including your API keys, are stored with this account on your Sleutel server. Sign in with the same e-mail address on another device and everything is there.']);
  await page.keyboard.press('Escape'); await closed();

  // Encryption on, through Settings › Security.
  await settings('security');
  await page.click('#lockRow button.btn-primary');
  await page.fill('#ed-p1', PASS); await page.fill('#ed-p2', PASS); await page.click('#edSave');
  await toast(/^Encryption is on$/);
  await settings('account');
  // Only what is sealed is said to be: the rest of the settings, such as the name, stays readable for the server.
  assert.deepEqual(await help(), ['More about this', 'Chats, projects and settings, including your API keys, are stored with this account on your Sleutel server. Your chats, projects, API keys, saved passwords, connectors and memory are encrypted with your passphrase: the server cannot read them. Your other settings, such as your name and the instructions for every chat, are not encrypted. Sign in with the same e-mail address on another device and unlock with your passphrase, and everything is there.']);
  await page.click('#syncNow');
  await seen('the state of sync with encryption', () => /^Synced at \S+, encrypted$/.test(document.getElementById('syncState').textContent));
  await page.keyboard.press('Escape'); await closed();
});
