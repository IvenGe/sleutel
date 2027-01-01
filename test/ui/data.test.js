'use strict';
// Settings › Data controls, Storage and Account: archived chats, all chats at once (export, import, delete all), what
// this browser keeps for Sleutel, and the account. Shared links are tested where they are made (sidebar.test.js and
// server-work.test.js).
//
// The tests build on each other in this order: each starts from the chats it puts in itself, and the last one turns
// encryption on and leaves it on. The page speaks British English here, so that a day reads '3 March' (MAR3 below).
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const { stack, open, done, sleep } = require('./lib');
const probe = require('./sync-probe');

let app, ui, page;
const PASS = 'correct horse battery';
before(async () => { app = await stack(); ui = await open(app, { context: { locale: 'en-GB' } }); page = ui.page; });
after(async () => { if (ui) await ui.close(); if (app) await app.stop(); await done(); });

/* ================= what the tests share ================= */

const seen = (what, fn, arg, ms = 15000) => page.waitForFunction(fn, arg, { timeout: ms }).catch(() => { throw new Error(`waited ${ms / 1000} s for ${what}`); });
// A toast with buttons (Undo and Close message after a delete) has its words in .toast-text.
const toast = re => seen(`the message ${re}`, ([s, f]) => { const t = document.getElementById('toast'); return t.classList.contains('is-on') && new RegExp(s, f).test((t.querySelector('.toast-text') || t).textContent); }, [re.source, re.flags]);
const toastText = () => page.evaluate(() => { const t = document.getElementById('toast'); return (t.querySelector('.toast-text') || t).textContent; });
// The buttons of the toast after a delete: Undo puts the chat back, Close message makes the delete.
const undo = () => page.click('#toast .toast-undo');
const closeToast = () => page.click('#toast .toast-x');
// The question the page asks before it goes ahead: title, text and the button that goes ahead.
async function question() {
  await page.waitForSelector('#confirm[open]');
  return page.evaluate(() => ({ title: document.getElementById('cfTitle').textContent, text: document.getElementById('cfText').textContent, yes: document.getElementById('cfYes').textContent }));
}
const answer = async yes => { await page.click(yes ? '#cfYes' : '#cfNo'); await seen('the question to close', () => !document.getElementById('confirm').open); };
// A day in the past: 3 March at noon of this year once it has come, else of last year (on 1 January, 3 March of this
// year is still ahead and would sort above a chat archived today). The page writes the year of a day of another year
// (features/shares.js dayOf): '3 March', or '3 March 2026' early in the year.
const MARCH_3 = (() => { const y = new Date().getFullYear(), t = new Date(y, 2, 3, 12).getTime(); return t < Date.now() - 864e5 ? t : new Date(y - 1, 2, 3, 12).getTime(); })();
const dayText = t => { const d = new Date(t); return d.toLocaleDateString('en-GB', { day: 'numeric', month: 'long', ...(d.getFullYear() !== new Date().getFullYear() ? { year: 'numeric' } : {}) }); };
const MAR3 = dayText(MARCH_3), MAR2 = dayText(MARCH_3 - 864e5);
const chat = (id, title, extra = {}) => ({ id, title, pinned: false, createdAt: MARCH_3, updatedAt: MARCH_3,
  messages: [{ role: 'user', content: [{ type: 'text', text: 'About ' + title }] }, { role: 'assistant', content: [{ type: 'text', text: 'All about ' + title }], provider: 'anthropic', model: 'claude-sonnet-5' }], ...extra });
// The chats of the page: these and no others, saved and in the sidebar, and on the server as well; open: the id of the
// one that is open (a private chat stays only while it is open). The server has to be in step before the test goes on:
// a pull that comes before the deletes went up brings back a chat that went up after the last pull (core/sync.js). So
// does a pull that asks for what changed since a time before they went up (one that was under way, or the pull every
// 30 seconds): a chat that a test then takes out here only (goes()) comes back from the server as news. So the test
// goes on once a pull that came after them has ended, which is when the cursor this device has seen up to (since) is
// past them. The server is read as a device of Release 1 reads it (test/ui/sync-probe.js); its now is where a pull from
// 0 ends: the account's revision (today's server: its clock). The chats that leave, here or on the server, are deleted as
// a person deletes them (SYNC.deleted): a page of Release 1 sends no delete it works out itself (today's page did, for a
// chat its list no longer held).
async function chats(list, open = null) {
  const want = list.filter(c => !c.private).map(c => c.id).sort().join(), all = list.map(c => c.id).sort().join();
  for (let i = 0; i < 60; i++) {
    const there = (await probe.serverCopy(app)).chats.map(c => c.id);
    await ui.sl(async ([list, open, there]) => {
      const sl = window.__sl, keep = new Set(list.map(c => c.id));
      if (sl.sync.deleted) sl.sync.deleted([...new Set([...sl.app.chats.map(c => c.id), ...there])].filter(id => !keep.has(id)));
      sl.app.chats.splice(0, sl.app.chats.length, ...structuredClone(list)); sl.app.currentId = open; sl.saveChats(); sl.renderAll();
      await sl.sync.push();
    }, [list, open, there]);
    const r = await probe.serverCopy(app);
    if (r.chats.map(x => x.id).sort().join() === want && await ui.sl(n => window.__sl.app.chats.length === n, list.length)) {
      const taken = await ui.sl(async ([now, all]) => {
        const sl = window.__sl, acct = sl.sync.account();
        const since = () => { try { return JSON.parse(localStorage.getItem(acct ? `sleutel.u.${acct}.sync.v1` : 'sleutel.sync.v1') || '{}').since || 0; } catch { return 0; } };
        for (let j = 0; j < 100 && since() < now; j++) { await sl.sync.pull(); await new Promise(ok => setTimeout(ok, 100)); }
        return since() >= now && sl.app.chats.map(c => c.id).sort().join() === all;
      }, [r.now, all]);
      if (taken) return;
    }
    await sleep(250);
  }
  throw new Error('the server did not take the chats');
}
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
// The day the page writes for the moment a chat was archived (features/archived.js, with features/shares.js dayOf),
// from the moment kept in the chat: a list read after midnight still says the day of an archive of before it, which the
// day of the read (as new Date() gave it here before) would not.
const archivedDay = async (id, u = ui) => {
  const [at, now] = await u.sl(id => [window.__sl.app.chats.find(c => c.id === id).archivedAt, Date.now()], id);
  assert.ok(now - at >= 0 && now - at < 120e3, `${id} archived just now on the page's clock, not at ${new Date(at).toISOString()}`);
  return u.sl(async at => (await import('/app/features/shares.js')).dayOf(at), at);
};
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

test('Archived chats: open one, move it out, delete one with Undo', async () => {
  await chats([chat('c-trip', 'Trip plan', { archived: true, archivedAt: MARCH_3 }), chat('c-notes', 'Old notes', { archived: true, updatedAt: MARCH_3 - 864e5 }), chat('c-live', 'Kept going')]);
  await settings('data');
  assert.equal(await heading('ss-setArchived'), 'Archived chats (2)');
  // The newest first; a chat archived before the day was written down says when it was last used.
  assert.deepEqual(await rows('setArchived'), [['Trip plan', `archived on ${MAR3}`], ['Old notes', `last used on ${MAR2}`]]);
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
  assert.deepEqual(await rows('setArchived'), [['Old notes', `last used on ${MAR2}`]]);
  assert.equal(await heading('ss-setArchived'), 'Archived chats (1)');
  // The Open that has the focus now says which chat it opens.
  assert.equal(await focused(), 'Open Old notes');
  assert.deepEqual(await kept(), [{ title: 'Trip plan', archived: false, pinned: false }, { title: 'Old notes', archived: true, pinned: false }, { title: 'Kept going', archived: false, pinned: false }]);
  assert.equal(await page.locator('#chatList .chat-more[aria-label="Options for Trip plan"]').count(), 1);

  // Changed on purpose (UX-FEATURES): Delete goes at once, as in the menu of the chat, and the toast offers Undo, which
  // keeps it as the question's Cancel did; the list follows. Close makes the delete.
  await options('setArchived', 'Old notes', 'Delete'); await toast(/^Chat deleted$/);
  assert.equal(await page.evaluate(() => document.getElementById('confirm').open), false, 'no question');
  await undo();
  await seen('the chat back in the list', () => document.querySelectorAll('#setArchived .pn-row').length === 1);
  assert.deepEqual(await rows('setArchived'), [['Old notes', `last used on ${MAR2}`]]);
  await options('setArchived', 'Old notes', 'Delete'); await toast(/^Chat deleted$/);
  await seen('the empty list', () => !document.querySelector('#setArchived .pn-row'));
  await closeToast();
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
    // The last row that matches leaves: the focus goes to the row before it. (No question since UX-FEATURES: the delete
    // is made when the next toast, Chat back in the list, takes the place of its Undo.)
    await options('setArchived', 'Plum three', 'Delete'); await toast(/^Chat deleted$/);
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
  assert.deepEqual(await rows('setArchived'), [['Archived before', `archived on ${MAR3}`]]);
  await page.click('#archiveAll'); await question(); await answer(true);
  await toast(/^All 2 chats archived$/);
  await seen('the archived chats in the list', () => document.querySelectorAll('#setArchived .pn-row').length === 3);
  assert.deepEqual((await rows('setArchived')).map(([, when]) => when), [`archived on ${await archivedDay('c-pin')}`, `archived on ${await archivedDay('c-open')}`, `archived on ${MAR3}`]);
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

test('A chat archived from its menu says when it was archived', async () => {
  await chats([chat('c-menu', 'From the menu')]);
  await page.hover('#chatList .chat-item'); await page.click('#chatList .chat-more[aria-label="Options for From the menu"]', { force: true });
  await page.locator('.menu [role^=menuitem]', { hasText: /^Archive$/ }).click();
  await toast(/^Chat archived/);
  await settings('data');
  assert.deepEqual(await rows('setArchived'), [['From the menu', `archived on ${await archivedDay('c-menu')}`]]);
  await page.keyboard.press('Escape'); await closed();
});

// The same a few seconds before midnight, on a device whose clock the test sets (the midnight nearest to now, so that it
// stays within half a day of the server's clock): the list is read after midnight, and the row says the day the chat
// was archived, which is then yesterday.
test('A chat archived just before midnight says that day, also when the list is read after midnight', async () => {
  await chats([]);
  const midnight = Math.round(Date.now() / 864e5) * 864e5;
  const late = await open(app, { context: { locale: 'en-GB', timezoneId: 'UTC' } }), p = late.page;      // the midnight above is UTC's
  try {
    await p.clock.install({ time: midnight - 3000 }); await late.reload();
    await late.sl(c => { const sl = window.__sl, t = Date.now(); sl.app.chats.unshift({ ...c, createdAt: t, updatedAt: t }); sl.saveChats(); sl.renderAll(); }, chat('c-late', 'Late one'));
    await p.hover('#chatList .chat-item'); await p.click('#chatList .chat-more[aria-label="Options for Late one"]', { force: true });
    await p.locator('.menu [role^=menuitem]', { hasText: /^Archive$/ }).click();
    await p.clock.fastForward(5000);                  // the seconds the toast and Settings take on a loaded machine
    await late.sl(tab => window.__sl.openSettingsTab(tab), 'data');
    const shown = await p.evaluate(() => [...document.querySelectorAll('#setArchived .pn-row')].map(r => [r.querySelector('.pn-main > b').textContent, r.querySelector('.pn-main > span').textContent]));
    const day = await archivedDay('c-late', late), now = await p.evaluate(() => new Date().toLocaleDateString([], { day: 'numeric', month: 'long' }));
    assert.deepEqual(shown, [['Late one', `archived on ${day}`]]);
    assert.notEqual(day, now, 'read on the day after');
    assert.deepEqual(late.errors, []);
  } finally { await late.close(); }
});

// Asks the server for news until the page has what fn looks for.
async function pullUntil(u, fn, what) {
  for (let i = 0; i < 60; i++) { await u.sl(() => window.__sl.sync.pull()).catch(() => {}); if (await u.page.evaluate(fn)) return; await new Promise(ok => setTimeout(ok, 250)); }
  throw new Error(`waited 15 s for ${what}`);
}
test('Archived chats follows the chats while its page is open: Delete all, Import, and what another device archived or deleted', async () => {
  await chats([chat('c-fol-a', 'Archived one', { archived: true, archivedAt: MARCH_3 }), chat('c-fol-b', 'Archived two', { archived: true, archivedAt: MARCH_3 - 864e5 }), chat('c-fol-c', 'In the list')]);
  await settings('data');
  assert.equal(await heading('ss-setArchived'), 'Archived chats (2)');
  // Delete all, on the same page: the deleted chats leave the list.
  await page.click('#wipeBtn'); await question(); await answer(true); await toast(/^All chats deleted$/);
  await seen('the list without the deleted chats', () => !document.querySelector('#setArchived .pn-row'));
  assert.equal(await heading('ss-setArchived'), 'Archived chats');
  assert.equal(await page.textContent('#setArchived .list-empty'), 'No archived chats. Archive one from its menu in the sidebar (⋯ › Archive).');
  // Import, on the same page: the archived chat of the file comes in the list.
  const picker = page.waitForEvent('filechooser');
  await page.click('#importBtn');
  const file = { chats: [chat('c-fol-d', 'Imported archived', { archived: true, archivedAt: MARCH_3 }), chat('c-fol-e', 'Imported plain')] };
  await (await picker).setFiles({ name: 'chats.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(file)) });
  await toast(/^2 chats imported$/);
  await seen('the imported chat in the list', () => document.querySelectorAll('#setArchived .pn-row').length === 1);
  assert.deepEqual(await rows('setArchived'), [['Imported archived', `archived on ${MAR3}`]]);
  assert.equal(await heading('ss-setArchived'), 'Archived chats (1)');
  // Another device archives the other chat and deletes the archived one: once their news is here, the list shows it.
  await ui.sl(() => window.__sl.sync.push());
  const other = await open(app, { context: { locale: 'en-GB' } });
  try {
    await pullUntil(other, () => window.__sl.app.chats.length === 2, 'the imported chats on the other device');
    await other.sl(() => {
      const sl = window.__sl, c = sl.app.chats.find(x => x.id === 'c-fol-e'); c.archived = true; c.archivedAt = c.updatedAt = Date.now();
      // deleted there as a person deletes it (SYNC.deleted; today's page sent the delete of a chat it no longer had)
      if (sl.sync.deleted) sl.sync.deleted(['c-fol-d']); else sl.app.chats.splice(sl.app.chats.findIndex(x => x.id === 'c-fol-d'), 1);
      sl.saveChats(); sl.renderAll();
    });
    for (let i = 0; ; i++) {
      await other.sl(() => window.__sl.sync.push());
      const r = await probe.serverCopy(app), there = r.chats.map(x => x.id);
      if (!there.includes('c-fol-d') && r.chats.some(x => x.id === 'c-fol-e' && x.data.archived)) break;
      if (i >= 39) throw new Error('the server did not take the news');
      await sleep(250);
    }
  } finally { await other.close(); }
  await pullUntil(ui, () => window.__sl.app.chats.length === 1 && !!window.__sl.app.chats[0].archived, 'the news of the other device');
  await seen('the list as the other device left it', () => [...document.querySelectorAll('#setArchived .pn-row b')].map(b => b.textContent).join() === 'Imported plain');
  assert.deepEqual(await rows('setArchived'), [['Imported plain', `archived on ${await archivedDay('c-fol-e')}`]]);
  assert.equal(await heading('ss-setArchived'), 'Archived chats (1)');
  await page.keyboard.press('Escape'); await closed();
});

// While the person works in the list (the focus in it, a menu or a question open), it is not drawn anew under them: a
// row then acts on the chat as it is now, and the list catches up once the focus has gone elsewhere.
test('Archived chats waits while it is in use: a chat that went meanwhile is not opened, and the list catches up once the focus leaves it', async () => {
  await chats([chat('c-use-a', 'Fern notes', { archived: true, archivedAt: MARCH_3 }), chat('c-use-b', 'Moss notes', { archived: true, archivedAt: MARCH_3 - 864e5 }), chat('c-use-c', 'Ivy notes')]);
  await settings('data');
  // A chat goes while the focus is on its Open: the list stays as it is.
  await page.focus('#setArchived .pn-row[data-key="c-use-a"] .btn');
  await ui.sl(async () => { const sl = window.__sl; sl.app.chats.splice(sl.app.chats.findIndex(c => c.id === 'c-use-a'), 1); sl.saveChats(); sl.renderAll(); await new Promise(ok => setTimeout(ok, 200)); });
  assert.deepEqual((await rows('setArchived')).map(([name]) => name), ['Fern notes', 'Moss notes']);
  assert.deepEqual(await focusIn('setArchived'), ['Fern notes', 'Open']);
  // Its Open opens nothing that is gone: it says so, Settings stays, and the list is drawn anew without it, with the
  // focus on the row in its place.
  await page.keyboard.press('Enter');
  await toast(/^This chat was deleted\.$/);
  await seen('the list without the chat that went', () => document.querySelectorAll('#setArchived .pn-row').length === 1);
  assert.deepEqual(await rows('setArchived'), [['Moss notes', `archived on ${MAR2}`]]);
  assert.deepEqual([await page.evaluate(() => document.getElementById('settings').open), await ui.sl(() => window.__sl.app.currentId)], [true, null]);
  assert.deepEqual(await focusIn('setArchived'), ['Moss notes', 'Open']);
  // A chat archived while the focus is still in the list comes in it once the focus has gone to another part of the page.
  await ui.sl(async () => { const sl = window.__sl, c = sl.app.chats.find(x => x.id === 'c-use-c'); c.archived = true; c.archivedAt = Date.now(); sl.saveChats(); sl.renderAll(); await new Promise(ok => setTimeout(ok, 200)); });
  assert.deepEqual((await rows('setArchived')).map(([name]) => name), ['Moss notes']);
  await page.focus('#wipeBtn');
  await seen('the chat archived meanwhile in the list', () => document.querySelectorAll('#setArchived .pn-row').length === 2);
  assert.deepEqual(await rows('setArchived'), [['Ivy notes', `archived on ${await archivedDay('c-use-c')}`], ['Moss notes', `archived on ${MAR2}`]]);
  assert.equal(await heading('ss-setArchived'), 'Archived chats (2)');
  assert.equal(await focused(), 'wipeBtn');
  await page.keyboard.press('Escape'); await closed();
});

// A chat that goes while a list of Settings shows it, without a word to that list, as when the news of another device
// takes it out (core/sync.js). Storage does not follow the chats, and Archived chats waits while it is in use.
const goes = id => ui.sl(async id => {
  const sl = window.__sl; sl.app.chats.splice(sl.app.chats.findIndex(c => c.id === id), 1); sl.saveChats(); sl.renderAll();
  await new Promise(ok => setTimeout(ok, 200));
}, id);
// What an action of a row did to a chat that went, as the person sees it: the message, whether Settings stayed open with
// no chat opened, whether a question came, the rows left in the list, its count (count()) and where the focus is. It
// waits until the row has left the list and the message came, or Settings closed; or 3 seconds when neither happens.
// Then Settings is closed for the next round.
async function didOn(box, key, count) {
  await page.waitForFunction(([box, key]) => !document.getElementById('settings').open
    || (!document.querySelector(`#${box} .pn-row[data-key="${key}"]`) && document.getElementById('toast').classList.contains('is-on')), [box, key], { timeout: 3000 }).catch(() => {});
  await page.evaluate(() => new Promise(ok => setTimeout(ok, 150)));          // the browser says a moment later that Settings closed
  const did = { said: await page.evaluate(() => { const t = document.getElementById('toast'); return t.classList.contains('is-on') ? t.textContent : ''; }),
    open: await page.evaluate(() => document.getElementById('settings').open), chat: await ui.sl(() => window.__sl.app.currentId),
    asked: await page.evaluate(() => document.getElementById('confirm').open), rows: (await rows(box)).map(([name]) => name), count: await count(), focus: await focused() };
  if (did.asked) await answer(false);
  await page.evaluate(() => { const d = document.getElementById('settings'); if (d.open) d.close(); }); await closed();
  return did;
}
// The message of an earlier step is gone, so that only what the next step says is read.
const hush = () => page.evaluate(() => document.getElementById('toast').classList.remove('is-on'));

// Each action of a row acts on the chat as it is now: one that went while the list was in use is not opened, moved out
// or deleted. The page says so, and the list is drawn anew without it, with the focus on the row in its place.
test('Archived chats: Move out of archive and Delete of a chat that went while the list was in use say so, as its Open does', async () => {
  const did = [];
  for (const act of ['Open', 'Move out of archive', 'Delete']) {
    await chats([chat('c-went-rose', 'Rose', { archived: true, archivedAt: MARCH_3 }), chat('c-went-tulip', 'Tulip', { archived: true, archivedAt: MARCH_3 - 864e5 }), chat('c-went-daisy', 'Daisy')]);
    await settings('data');
    // The list is in use (the focus on a button of the row) when the chat goes, so it stays as it is.
    await page.focus(`#setArchived [aria-label="${act === 'Open' ? 'Open' : 'Options for'} Rose"]`);
    await goes('c-went-rose');
    assert.deepEqual((await rows('setArchived')).map(([name]) => name), ['Rose', 'Tulip'], act);
    await hush();
    if (act === 'Open') await page.keyboard.press('Enter'); else await options('setArchived', 'Rose', act);
    did.push([act, await didOn('setArchived', 'c-went-rose', () => heading('ss-setArchived'))]);
  }
  const went = { said: 'This chat was deleted.', open: true, chat: null, asked: false, rows: ['Tulip'], count: 'Archived chats (1)', focus: 'Open Tulip' };
  assert.deepEqual(did, [['Open', went], ['Move out of archive', went], ['Delete', went]]);
  assert.deepEqual(await kept(), [{ title: 'Tulip', archived: true, pinned: false }, { title: 'Daisy', archived: false, pinned: false }]);
});

// Open takes the person to the chat: the focus goes to its message box, as when a chat is opened from the sidebar, and
// not back to the button that opened Settings (the account button, or + on a phone).
test('Open in Archived chats or Storage puts the focus in the message box of that chat, also on a phone', async () => {
  await chats([chat('c-door-a', 'Door archived', { archived: true, archivedAt: MARCH_3 }), chat('c-door-b', 'Door plain')]);
  for (const [tab, box, name] of [['data', 'setArchived', 'Door archived'], ['storage', 'setStorage', 'Door plain']]) {
    await page.click('#openSettings'); await page.waitForSelector('#settings[open]');
    await page.click('#tab-' + tab);
    await row(box, name).locator('button', { hasText: /^Open$/ }).click();
    await closed();
    assert.equal(await page.textContent('#topTitle'), name);
    await page.evaluate(() => new Promise(ok => setTimeout(ok, 100)));     // the browser says a moment later that Settings closed
    assert.equal(await focused(), 'input', `${tab} › Open`);
  }
  const phone = await open(app, { viewport: { width: 390, height: 844 }, context: { locale: 'en-GB', hasTouch: true, isMobile: true } });
  try {
    const p = phone.page;
    await p.click('#attach'); await p.waitForSelector('.menu');
    await p.locator('.menu [role^=menuitem]', { hasText: /^Settings/ }).first().click();
    await p.waitForSelector('#settings[open]'); await p.click('#tab-data');
    await p.locator('#setArchived .pn-row', { hasText: 'Door archived' }).locator('button', { hasText: /^Open$/ }).click();
    await p.waitForFunction(() => !document.getElementById('settings').open);
    assert.equal(await p.textContent('#topTitle'), 'Door archived');
    await p.evaluate(() => new Promise(ok => setTimeout(ok, 100)));
    assert.equal(await p.evaluate(() => document.activeElement.id), 'input', 'on a phone');
  } finally { await phone.close(); }
});

// A screen reader and voice control tell the rows apart by their buttons, as by their ⋯ (Options for <name>): after a
// row leaves, the focus lands on the first button of the row in its place, which then says which chat Enter opens. The
// name starts with the words the button shows.
test('the buttons of a row name its chat: Open in Archived chats and Storage, Copy link and Stop sharing in Shared links', async () => {
  await chats([chat('c-name-fern', 'Fern care', { archived: true, archivedAt: MARCH_3 }), chat('c-name-moss', 'Moss')]);
  await share('c-name-moss', 'Moss');
  const names = (box, name) => row(box, name).locator('.pn-acts > button').evaluateAll(l => l.map(b => b.getAttribute('aria-label') || b.textContent));
  await settings('data');
  await seen('the shared link', () => !!document.querySelector('#setShares .pn-row'));
  assert.deepEqual(await names('setArchived', 'Fern care'), ['Open Fern care', 'Options for Fern care']);
  // On purpose since a link can be updated: Update link joins the ⋯ of a link to a chat, and the two buttons stay.
  assert.deepEqual(await names('setShares', 'Moss'), ['Copy link to Moss', 'Stop sharing Moss', 'Options for Moss']);
  await settings('storage');
  await row('setStorage', 'Fern care').waitFor(); await row('setStorage', 'Moss').waitFor();
  assert.deepEqual(await names('setStorage', 'Fern care'), ['Open Fern care', 'Options for Fern care']);
  assert.deepEqual(await names('setStorage', 'Moss'), ['Open Moss', 'Options for Moss']);
  await page.keyboard.press('Escape'); await closed();
});

/* ================= all chats at once ================= */

test('Delete all chats says how many, in words, and asks', async () => {
  const twelve = Array.from({ length: 12 }, (_, i) => chat('chat-' + i, 'Chat ' + (i + 1), { archived: i < 2 }));
  await chats([...twelve, { ...chat('c-private', 'Private one'), private: true }], 'c-private');
  await settings('data');
  // The line under it counts the saved chats, archived ones too; a private chat is never saved.
  assert.deepEqual((await setRows('[data-part=exportBtn]'))[2], ['Delete all chats', 'Removes all 12 chats from all your devices. They stay in Settings › Data controls › Deleted chats for up to 60 days; their attached files are removed now.']);
  await page.click('#wipeBtn');
  assert.deepEqual(await question(), { title: 'Delete all chats?', text: 'Removes all 12 chats from all your devices. They stay in Settings › Data controls › Deleted chats for up to 60 days; their attached files are removed now. Export them first if you want a copy.', yes: 'Delete all chats' });
  await answer(false);
  assert.equal((await kept()).length, 13);
  // The line follows the chats while the page is shown.
  await ui.sl(() => { const sl = window.__sl; sl.app.chats.splice(0, 11); sl.saveChats(); sl.renderAll(); });
  await seen('the line to count one chat', () => document.getElementById('wipeBtn-d').textContent === 'Removes your one chat from all your devices. It stays in Settings › Data controls › Deleted chats for up to 60 days; its attached files are removed now.');
  await ui.sl(() => { const sl = window.__sl; sl.app.chats.push({ id: 'c-one', title: 'The one', updatedAt: Date.now(), messages: [] }); sl.saveChats(); sl.renderAll(); });
  await page.click('#wipeBtn');
  assert.deepEqual(await question(), { title: 'Delete all chats?', text: 'Removes all 2 chats from all your devices. They stay in Settings › Data controls › Deleted chats for up to 60 days; their attached files are removed now. Export them first if you want a copy.', yes: 'Delete all chats' });
  await answer(true);
  await toast(/^All chats deleted$/);
  assert.deepEqual(await kept(), []);
  await seen('the line without a count', () => document.getElementById('wipeBtn-d').textContent === 'Removes all your chats from all your devices. They stay in Settings › Data controls › Deleted chats for up to 60 days; their attached files are removed now.');
  await page.click('#wipeBtn'); await toast(/^There are no chats to delete$/);
  assert.equal(await page.locator('#confirm[open]').count(), 0);
  await page.keyboard.press('Escape'); await closed();
});

test('Delete all says that the shared links of the chats stop working too', async () => {
  await chats([chat('c-wipe-a', 'Shared twice'), chat('c-wipe-b', 'Shared once'), chat('c-wipe-c', 'Not shared')]);
  const links = [await share('c-wipe-a', 'Shared twice'), await share('c-wipe-a', 'Shared twice'), await share('c-wipe-b', 'Shared once')];
  await settings('data');
  assert.equal(await heading('ss-setShares'), 'Shared links (3)');
  assert.deepEqual((await setRows('[data-part=exportBtn]'))[2], ['Delete all chats', 'Removes all 3 chats from all your devices. Their 3 shared links stop working too. They stay in Settings › Data controls › Deleted chats for up to 60 days; their attached files are removed now.']);
  await page.click('#wipeBtn');
  assert.deepEqual(await question(), { title: 'Delete all chats?', text: 'Removes all 3 chats from all your devices. Their 3 shared links stop working too. They stay in Settings › Data controls › Deleted chats for up to 60 days; their attached files are removed now. Export them first if you want a copy.', yes: 'Delete all chats' });
  await answer(true); await toast(/^All chats deleted$/);
  // The list of links on the same page lets them go at once, before the server has heard of the delete.
  assert.equal(await heading('ss-setShares'), 'Shared links');
  assert.deepEqual(await rows('setShares'), []);
  assert.equal(await page.textContent('#setShares .list-empty'), 'No shared chats. Share one from its menu in the sidebar (⋯ › Share link).');
  for (const link of links) await gone(link);
  assert.equal(await page.textContent('#wipeBtn-d'), 'Removes all your chats from all your devices. They stay in Settings › Data controls › Deleted chats for up to 60 days; their attached files are removed now.');
  await page.keyboard.press('Escape'); await closed();

  // One chat with one link, and two chats with one link between them.
  await chats([chat('c-wipe-d', 'Solo')]); await share('c-wipe-d', 'Solo');
  await settings('data');
  assert.equal(await page.textContent('#wipeBtn-d'), 'Removes your one chat from all your devices. Its shared link stops working too. It stays in Settings › Data controls › Deleted chats for up to 60 days; its attached files are removed now.');
  await page.keyboard.press('Escape'); await closed();
  await chats([chat('c-wipe-d', 'Solo'), chat('c-wipe-e', 'Duo')]);
  await settings('data');
  assert.equal(await page.textContent('#wipeBtn-d'), 'Removes all 2 chats from all your devices. Their shared link stops working too. They stay in Settings › Data controls › Deleted chats for up to 60 days; their attached files are removed now.');
  await page.keyboard.press('Escape'); await closed();
});

test('A shared chat deleted from Archived chats or Storage takes its links along, also off the list of links', async () => {
  await chats([chat('c-del-arch', 'Archived and shared', { archived: true, archivedAt: MARCH_3 }), chat('c-del-big', 'Big and shared'), chat('c-del-keep', 'Kept and shared')]);
  const [archLink, bigLink1, bigLink2, keepLink] = [await share('c-del-arch', 'Archived and shared'), await share('c-del-big', 'Big and shared'), await share('c-del-big', 'Big and shared'), await share('c-del-keep', 'Kept and shared')];
  await settings('data');
  assert.equal(await heading('ss-setShares'), 'Shared links (4)');
  // The link leaves the list of links once the delete is made (since UX-FEATURES: the toast offers Undo, and is closed
  // here). The server takes it back once the delete reaches it, with the push that follows the delete, which waits here:
  // a list of links drawn anew meanwhile, from the server's list that still has the link, leaves it out all the same.
  const pushes = []; await page.route(/\/api\/batch$/, r => { pushes.push(r); });
  try {
    await options('setArchived', 'Archived and shared', 'Delete');
    await toast(/^Chat deleted\. Its shared link stops working too\.$/);
    assert.equal(await page.evaluate(() => document.getElementById('confirm').open), false, 'no question');
    await closeToast();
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
  await options('setStorage', 'Big and shared', 'Delete'); await toast(/^Chat deleted\. Its 2 shared links stop working too\.$/); await closeToast();
  await gone(bigLink1); await gone(bigLink2);
  assert.equal(await opens(keepLink), true, 'the link of another chat stays');
  await settings('data');
  assert.deepEqual((await rows('setShares')).map(([name]) => name), ['Kept and shared']);
  await page.keyboard.press('Escape'); await closed();
});

// Changed on purpose (UX-FEATURES): the question is gone; what it said of the links the toast of the delete says now, and
// Undo keeps the chat as Cancel did.
test('The toast of a delete from Archived chats or Storage says that the chat\'s links stop working', async () => {
  await chats([chat('c-ask-arch', 'Archived with a link', { archived: true, archivedAt: MARCH_3 }), chat('c-ask-big', 'Two links'), chat('c-ask-none', 'No link')]);
  await share('c-ask-arch', 'Archived with a link'); await share('c-ask-big', 'Two links'); await share('c-ask-big', 'Two links');
  await settings('data');
  await options('setArchived', 'Archived with a link', 'Delete');
  await toast(/^Chat deleted/); const one = await toastText(); await undo();
  await settings('storage');
  await options('setStorage', 'Two links', 'Delete');
  await toast(/^Chat deleted/); const two = await toastText(); await undo();
  await options('setStorage', 'No link', 'Delete');
  await toast(/^Chat deleted/); const none = await toastText(); await undo();
  await page.keyboard.press('Escape'); await closed();
  assert.deepEqual([one, two, none], ['Chat deleted. Its shared link stops working too.', 'Chat deleted. Its 2 shared links stop working too.', 'Chat deleted']);
  assert.deepEqual((await kept()).map(c => c.title).sort(), ['Archived with a link', 'No link', 'Two links'], 'Undo kept every one');
});
// Changed on purpose (UX-FEATURES): the toast says it, in place of the question, and Undo keeps the chat as Cancel did.
test('The toast of a delete from the menu of a chat in the sidebar says that its link stops working', async () => {
  await chats([chat('c-ask-side', 'Shared in the sidebar')]);
  await share('c-ask-side', 'Shared in the sidebar');
  await settings('data'); await page.keyboard.press('Escape'); await closed();          // the page learns of the link
  await page.locator('#chatList .chat-item').filter({ has: page.locator('[aria-label="Options for Shared in the sidebar"]') }).hover();
  await options('chatList', 'Shared in the sidebar', 'Delete');
  await toast(/^Chat deleted/); const said = await toastText(); await undo();
  assert.equal(said, 'Chat deleted. Its shared link stops working too.');
  assert.deepEqual((await kept()).map(c => c.title), ['Shared in the sidebar']);
});
// Changed on purpose (UX-FEATURES): the link leaves the list once the delete is made, here when the toast is closed.
test('A shared chat deleted from its menu in the sidebar leaves the list of links once the delete is made, as its toast said', async () => {
  await chats([chat('c-side-del', 'Deleted in the sidebar'), chat('c-side-keep', 'Kept in the sidebar')]);
  const link = await share('c-side-del', 'Deleted in the sidebar');
  await settings('data'); assert.equal(await heading('ss-setShares'), 'Shared links (1)');
  await page.keyboard.press('Escape'); await closed();
  // The push of the delete waits: the server still lists the link when Data controls asks for the list of links.
  const pushes = []; await page.route(/\/api\/batch$/, r => { pushes.push(r); });
  try {
    await page.locator('#chatList .chat-item').filter({ has: page.locator('[aria-label="Options for Deleted in the sidebar"]') }).hover();
    await options('chatList', 'Deleted in the sidebar', 'Delete');
    await toast(/^Chat deleted\. Its shared link stops working too\.$/); await closeToast();
    await settings('data');
    assert.equal(await opens(link), true, 'the server has not heard of the delete yet');
    assert.equal(await heading('ss-setShares'), 'Shared links');
    assert.deepEqual(await rows('setShares'), []);
  } finally { await page.unroute(/\/api\/batch$/); for (const r of pushes) await r.continue().catch(() => {}); }
  await gone(link);
  await page.keyboard.press('Escape'); await closed();
});
// The server takes back the links of a chat that another device deleted. Once the news of that delete is here, the list
// of links on the open page lets them go as well, and the focus stays where it was.
test('A shared chat that another device deleted leaves the list of links once its news is here', async () => {
  await chats([chat('c-far-del', 'Deleted elsewhere'), chat('c-far-keep', 'Kept everywhere')]);
  const link = await share('c-far-del', 'Deleted elsewhere');
  const other = await open(app, { context: { locale: 'en-GB' } });
  try {
    await pullUntil(other, () => window.__sl.app.chats.length === 2, 'the chats on the other device');
    await settings('data');
    assert.equal(await heading('ss-setShares'), 'Shared links (1)');
    await page.focus('#wipeBtn');
    await other.sl(() => {      // deleted there as a person deletes it (SYNC.deleted; today's page sent the delete of a chat it no longer had)
      const sl = window.__sl;
      if (sl.sync.deleted) sl.sync.deleted(['c-far-del']); else sl.app.chats.splice(sl.app.chats.findIndex(x => x.id === 'c-far-del'), 1);
      sl.saveChats(); sl.renderAll();
    });
    for (let i = 0; ; i++) {
      await other.sl(() => window.__sl.sync.push());
      if (!(await probe.serverCopy(app)).chats.some(x => x.id === 'c-far-del')) break;
      if (i >= 39) throw new Error('the server did not take the delete');
      await sleep(250);
    }
  } finally { await other.close(); }
  await gone(link);
  await pullUntil(ui, () => !window.__sl.app.chats.some(c => c.id === 'c-far-del'), 'the news of the delete');
  await seen('the link to leave the list', () => !document.querySelector('#setShares .pn-row'));
  assert.equal(await heading('ss-setShares'), 'Shared links');
  assert.equal(await page.textContent('#setShares .list-empty'), 'No shared chats. Share one from its menu in the sidebar (⋯ › Share link).');
  assert.equal(await focused(), 'wipeBtn');
  await page.keyboard.press('Escape'); await closed();
});

test('Export, Import, Sync now and Sign out still work from their new rows', async () => {
  await chats([chat('c-fern', 'Fern'), chat('c-moss', 'Moss')]);
  await settings('data');
  // The rows: the buttons say their verb, and keep their names and ids; the file picker of Import is in its row,
  // without a name of its own; the help is in a fold.
  assert.deepEqual(await setRows('[data-part=exportBtn]'), [
    ['Export chats', 'A .json file with your projects and saved chats; private chats are left out.'],
    ['Import chats', 'Adds the chats and projects of an export that are not here yet. A Sleutel export, or the export of ChatGPT or Claude.ai (the zip or its conversations.json).'],
    ['Delete all chats', 'Removes all 2 chats from all your devices. They stay in Settings › Data controls › Deleted chats for up to 60 days; their attached files are removed now.'],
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
  await seen('the state of sync', () => /^Everything is on the server\. Checked at \S+\.$/.test(document.getElementById('syncState').textContent));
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
  assert.deepEqual(await page.$$eval('#setStorage .set-section-title', h => h.map(x => x.textContent)), ['This browser', 'What takes the space', 'Largest chats', 'On the server']);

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
  // No question since UX-FEATURES: the toast with Undo, and Close makes the delete.
  await options('setStorage', 'Small talk', 'Delete');
  await toast(/^Chat deleted$/); await closeToast();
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
  // The Sleutel server has no room for the picture either: else it moves there (core/stored.js moveFiles), and this
  // browser has room again.
  const full = r => r.request().method() === 'PUT' ? r.fulfill({ status: 507, contentType: 'application/json', body: JSON.stringify({ error: 'quota', used: 0, quota: 1 }) }) : r.fallback();
  await page.route('**/api/files/**', full);
  try {
    await fill(300 * 1000);
    // A chat with a picture of 1 MB: the browser keeps the chats without their pictures and PDFs. Only a chat that lost
    // something is marked as shortened (core/local.js p1WriteLocal, core/sync-rules.js slimChat): the small one is whole.
    await add(picture);
    assert.deepEqual(await stored(), [['Small one', false], ['With a big picture', true]]);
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
    assert.deepEqual(await stored(), [['Small one', false], ['With a big picture', true]]);
    await settings('storage');
    assert.deepEqual((await parts())[0].slice(2), ['1 chat is not kept in this browser: its storage was full. Your Sleutel server keeps it.']);
    assert.deepEqual((await rows('setStorage')).find(([name]) => name === 'Too late'), ['Too late', 'not kept in this browser']);
  } finally {
    await page.evaluate(() => localStorage.removeItem('sleutel.test.filler'));
    await ui.sl(() => window.__sl.saveChats());
    await page.unroute('**/api/files/**', full);
  }
  // With room again, the browser keeps all of it.
  assert.deepEqual(await stored(), [['Small one', false], ['With a big picture', false], ['Too late', false]]);
  await settings('general'); await settings('storage');
  assert.equal(await page.locator('section:has(> .set-section-head #ss-storParts) .key-status').count(), 0);
  assert.match((await rows('setStorage'))[0][1], /^1\.0 MB · 1 picture$/);
  await page.keyboard.press('Escape'); await closed();
  await chats([chat('c-full-small', 'Small one')]);
});

// Storage does not follow the chats while its page is open: a chat can go (on another device, say) while its row is
// still there. Open, Download as Markdown and Delete then act on nothing that is gone: the page says so, and it is
// counted again without the chat, with the focus on the row in its place.
test('Storage: a chat that went since the page was drawn is not opened, downloaded or deleted: the page says so, and counts again without it', async () => {
  const downloads = [], caught = d => downloads.push(d.suggestedFilename());
  page.on('download', caught);
  const did = [];
  try {
    for (const act of ['Open', 'Download as Markdown', 'Delete']) {
      const big = chat('c-went-big', 'Big chat'); big.messages[1].content[0].text = 'x'.repeat(5000);
      await chats([big, chat('c-went-small', 'Small chat')]);
      await settings('storage'); await row('setStorage', 'Small chat').waitFor();
      await goes('c-went-big');
      assert.deepEqual((await rows('setStorage')).map(([name]) => name), ['Big chat', 'Small chat'], act);
      await hush();
      if (act === 'Open') await row('setStorage', 'Big chat').locator('button', { hasText: /^Open$/ }).click();
      else await options('setStorage', 'Big chat', act);
      did.push([act, await didOn('setStorage', 'c-went-big', async () => (await setRows('section:has(> .set-section-head #ss-storParts)'))[0][1].replace(/^[\d.]+ [KMG]B · /, ''))]);
    }
  } finally { page.off('download', caught); }
  const went = { said: 'This chat was deleted.', open: true, chat: null, asked: false, rows: ['Small chat'], count: '1 chat', focus: 'Open Small chat' };
  assert.deepEqual(did, [['Open', went], ['Download as Markdown', went], ['Delete', went]]);
  assert.deepEqual(downloads, []);
});

/* ================= usage & costs ================= */

// IMPROVE1 note (14), gui-10. With nothing used in the last 30 days, Usage & costs says so where the chart of the days
// would stand, instead of 30 empty bars; with one day used the chart is drawn as before. Seen failing before the cure: a
// .bars element of 110 px with 30 bars of 1 px and no such words (the probe verify1/g-all 'gui-10' of the review).
// What counts is use, not cost: requests to a model that costs nothing (a local model, or one with no price) draw the 30
// bars as before, with the table of those requests under them. Seen failing before that cure (review of part 4, person):
// five requests to a local model said 'Nothing used in the last 30 days.' above the table row of those five requests.
test('Usage & costs says Nothing used in the last 30 days in place of an empty chart, and draws the chart once a day is used', async () => {
  const had = await ui.sl(() => JSON.parse(JSON.stringify(window.__sl.S.spend)));
  try {
    await ui.sl(() => { const S = window.__sl.S; S.spend = { days: {}, budget: 0 }; window.__sl.saveSettings(); });
    const usage = async () => {
      await settings('usage');
      await page.waitForSelector('#setUsage .pn-big');
      await sleep(300);      // the second drawing, once the server's count came in
      return page.evaluate(() => {
        const box = document.getElementById('setUsage'), bars = box.querySelector('.bars');
        return { bars: bars ? bars.children.length : null, notes: [...box.querySelectorAll('.pn-note')].map(n => n.textContent).slice(0, 2),
          last: bars ? bars.lastElementChild.style.height : null };
      });
    };
    assert.deepEqual(await usage(), { bars: null, notes: ['Last 30 days', 'Nothing used in the last 30 days.'], last: null }, 'a fresh account');
    await page.keyboard.press('Escape'); await closed();
    await ui.sl(async () => (await import('/app/features/costs.js')).addSpend('local', 'llama-4', { in: 1000, out: 500 }));
    const free = await usage();
    assert.deepEqual([free.bars, free.notes[0], parseFloat(free.last)], [30, 'Last 30 days', 0], 'a request to a local model, which costs nothing: the 30 bars as before');
    assert.ok(!free.notes.includes('Nothing used in the last 30 days.'), 'never Nothing used above the table of what was used');
    await page.keyboard.press('Escape'); await closed();
    await ui.sl(async () => (await import('/app/features/costs.js')).addSpend('anthropic', 'claude-sonnet-5', { in: 1000, out: 500 }));
    const used = await usage();
    assert.deepEqual([used.bars, used.notes[0], used.last], [30, 'Last 30 days', '100%'], 'with today used, the 30 bars as before');
    assert.ok(!used.notes.includes('Nothing used in the last 30 days.'));
    await page.keyboard.press('Escape'); await closed();
  } finally {
    await ui.sl(had => { window.__sl.S.spend = had; window.__sl.saveSettings(); }, had);
    // The settings go up before the next test reads the Account line (review of part 4, person: on a loaded machine it
    // read '1 change is not on the server yet.' once in three runs).
    await ui.sl(() => window.__sl.sync.push());
  }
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
  assert.match(first[1], /^Everything is on the server\. Checked at \S+\.$/);
  assert.deepEqual(await page.evaluate(() => ['syncNow', 'signOut'].map(id => { const b = document.getElementById(id); return [b.textContent, b.classList.contains('btn-danger'), b.getAttribute('aria-describedby')]; })),
    [['Sync now', false, 'syncNow-n syncNow-d'], ['Sign out', true, 'signOut-n signOut-d']]);
  const help = () => page.evaluate(() => { const h = document.getElementById('acctHelp'), d = h.closest('details.set-more'); return [d.querySelector('summary').textContent, h.textContent]; });
  assert.deepEqual(await help(), ['More about this', 'Chats, projects and settings, including your API keys, are stored with this account on your Sleutel server. Sign in with the same e-mail address on another device and everything is there.']);
  await page.keyboard.press('Escape'); await closed();

  // Encryption on, through Settings › Security.
  await settings('security');
  await page.click('#lockRow button.btn-primary');
  await page.fill('#ed-p1', PASS); await page.fill('#ed-p2', PASS); await page.click('#edSave');
  // The chats deleted in the tests before are kept readable in the server's trash: turning encryption on says it
  // removes them, and asks first (ui/lock.js, SYNC-DESIGN 6.4).
  await page.waitForFunction(() => document.getElementById('confirm').open || document.getElementById('toast').textContent === 'Encryption is on', null, { timeout: 15000 });
  if (await page.evaluate(() => document.getElementById('confirm').open && document.getElementById('cfTitle').textContent === 'Turn encryption on?')) await page.click('#cfYes');
  await toast(/^Encryption is on$/);
  await settings('account');
  // Only what is sealed is said to be: the rest of the settings, such as the name, stays readable for the server.
  assert.deepEqual(await help(), ['More about this', 'Chats, projects and settings, including your API keys, are stored with this account on your Sleutel server. Your chats, projects, API keys, saved passwords, connectors and memory are encrypted with your passphrase: the server cannot read them. Your other settings, such as your name and the instructions for every chat, are not encrypted. Sign in with the same e-mail address on another device and unlock with your passphrase, and everything is there.']);
  await page.click('#syncNow');
  await seen('the state of sync with encryption', () => /^Everything is on the server, encrypted\. Checked at \S+\.$/.test(document.getElementById('syncState').textContent));
  await page.keyboard.press('Escape'); await closed();
});

// IMPROVE4 note 18 (errors-4): Usage & costs › Reset that the Sleutel server did not take says why in the words of
// core/server.js serverWords, and keeps the counts. Seen failing before the cure: 'The cost overview could not be reset,
// because the server could not be reached. Try again.' for nginx's 502 page, the API's own 500 and a sign-in to this
// site that ran out alike (the probe errors/p1 of the review of 0cd4726).
// Changed on purpose by the fix round of IMPROVE4 step 5: a sign-in that ran out is renewed in another tab, as everywhere
// else in Settings (the /costs command opens this page from a private chat, which a reload would end). Seen failing before
// that cure: 'You are signed out of this site. Reload the page to sign in again.'
test('Usage & costs › Reset that the server refused says why in the words of the rest of the page, and keeps the counts', async () => {
  const had = await ui.sl(() => JSON.parse(JSON.stringify(window.__sl.S.spend)));
  const ANSWERS = [
    [{ status: 502, contentType: 'text/html', body: '<html><head><title>502 Bad Gateway</title></head><body><center><h1>502 Bad Gateway</h1></center><hr><center>nginx</center></body></html>' },
      'The Sleutel server did not answer properly (error 502). Try again in a moment.'],
    [{ status: 500, contentType: 'application/json', body: JSON.stringify({ error: 'Server error' }) }, 'The Sleutel server did not answer properly (error 500). Try again in a moment.'],
    [{ status: 302, headers: { location: 'https://signin.example.test/cdn-cgi/access/login' }, body: '' }, 'You are signed out of this site. Open this site in another tab to sign in again.']];
  try {
    await ui.sl(async () => (await import('/app/features/costs.js')).addSpend('anthropic', 'claude-sonnet-5', { in: 1000, out: 500 }));
    for (const [refusal, want] of ANSWERS) {
      const refuse = r => r.request().method() === 'DELETE' ? r.fulfill(refusal) : r.fallback();
      await page.route('**/api/spend', refuse);
      try {
        await settings('usage');
        await page.waitForSelector('#setUsage .pn-big');
        await page.evaluate(() => { const t = document.getElementById('toast'); t.classList.remove('is-on'); t.textContent = ''; });
        await page.locator('#setUsage button', { hasText: /^Reset$/ }).click();
        assert.deepEqual(await question(), { title: 'Reset the cost overview?', text: 'All counted usage is cleared on every device.', yes: 'Reset' });
        await answer(true);
        await toast(/^The cost overview/);
        assert.equal(await toastText(), 'The cost overview was not reset. ' + want, `answered ${refusal.status}`);
        assert.ok(await ui.sl(() => Object.keys(window.__sl.S.spend.days || {}).length > 0), 'the counts stay');
        await page.keyboard.press('Escape'); await closed();
      } finally { await page.unroute('**/api/spend', refuse); }
    }
  } finally {
    await ui.sl(had => { window.__sl.S.spend = had; window.__sl.saveSettings(); }, had);
    await ui.sl(() => window.__sl.sync.push());
  }
});
