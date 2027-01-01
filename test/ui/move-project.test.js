'use strict';
// IMPROVE3 note 20 (ideas-14): Move to project in the menu of a chat (its ⋯ in the list, its title, This chat in Ctrl+K)
// moves that chat into a project, into a new one, or out of the one it is in (features/projects.js moveEntry, which acts
// on the chat by its id through the assign that + › Add to project uses too). A private chat has no such line. With a
// Sleutel of its own (see lib.js), on the shared runner as the other browser tests:
//   SLEUTEL_RUNNER_URL=... SLEUTEL_RUNNER_TOKEN=... node --test --test-concurrency=1 test/ui/move-project.test.js
// Seen failing at the base (2054301): the menu of a chat had no line about projects (the probe ideas 12-13-14 of the
// review of a8a7e0b).
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { stack, open, done, sleep } = require('./lib');

let app, ui, page;
const watchToasts = () => {
  const start = () => {
    const t = document.getElementById('toast'); if (!t || window.__toasts) return;
    window.__toasts = [];
    new MutationObserver(() => { const w = (t.querySelector('.toast-text') || t).textContent; if (w && w !== window.__toasts[window.__toasts.length - 1]) window.__toasts.push(w); })
      .observe(t, { childList: true, characterData: true, subtree: true });
  };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start); else start();
};
before(async () => {
  app = await stack(); ui = await open(app); page = ui.page;
  await ui.ctx.addInitScript(watchToasts); await page.evaluate(watchToasts);
  await ui.use('anthropic', 'claude-sonnet-5');
  await ui.sl(() => { const S = window.__sl.S; S.autoTitle = false; window.__sl.saveSettings(); });
});
after(async () => { if (ui) await ui.close(); if (app) await app.stop(); await done(); });

/* ================= what the tests share ================= */

async function until(what, see, ms = 15000) {
  for (const end = Date.now() + ms; ;) { const v = await see(); if (v) return v; if (Date.now() > end) throw new Error(`waited ${ms / 1000} s for ${what}`); await sleep(80); }
}
const toasts = () => page.evaluate(() => window.__toasts || []);
const lastToast = async () => (await toasts()).slice(-1)[0] || '';
const clearToasts = () => page.evaluate(() => { if (window.__toasts) window.__toasts.length = 0; });
// The lines of the open menu, by their labels (without the second line a line may have).
const lines = () => page.evaluate(() => [...document.querySelectorAll('.menu > button')].map(b => b._label));
const focused = () => page.evaluate(() => { const a = document.activeElement; return a && a.closest('.menu') ? 'menu: ' + a._label : a ? a.dataset.key || a.id || a.tagName : null; });
const projectOf = id => page.evaluate(id => (window.__sl.chats.find(c => c.id === id) || {}).projectId || null, id);
async function closeAll() { for (let i = 0; i < 3 && await page.locator('.menu').count(); i++) await page.keyboard.press('Escape'); }
// A chat with one question and its reply, opened when open is true.
async function put(title, open = true) {
  const id = await ui.sl(([title, open]) => {
    const sl = window.__sl, at = Date.now(), id = 'mp' + Math.random().toString(36).slice(2, 8) + at.toString(36);
    sl.chats.push({ id, title, titled: true, createdAt: at, updatedAt: at, messages: [{ role: 'user', content: [{ type: 'text', text: `About ${title}?` }] },
      { role: 'assistant', content: [{ type: 'text', text: `An answer about ${title}.` }], provider: 'anthropic', model: 'claude-sonnet-5' }] });
    sl.saveChats(); if (open) sl.openChat(id); else sl.renderAll();
    return id;
  }, [title, open]);
  await sleep(300);
  return id;
}
async function project(name) {
  return ui.sl(name => { const sl = window.__sl; let p = sl.projects.find(x => x.name === name); if (!p) { p = { id: 'pr-' + name.toLowerCase(), name, instructions: '' }; sl.projects.push(p); sl.saveProjects(); sl.renderAll(); } return p.id; }, name);
}
async function rowMenu(id) {
  await closeAll();
  await page.hover(`#chatList [data-key="chat:${id}"]`);
  await page.click(`#chatList [data-key="chat-more:${id}"]`);
  await page.waitForSelector('.menu');
}

/* ================= Move to project ================= */

test('Move to project in the menu of a chat moves that chat into a project, and Remove from project takes it out', async () => {
  const exam = await project('Exam');
  const id = await put('Algebra notes', false), other = await put('Something else');
  await rowMenu(id);
  const all = await lines();
  assert.equal(all[all.indexOf('Labels') + 1], 'Move to project', 'right after Labels: ' + all.join(', '));
  const move = page.locator('.menu > button', { hasText: /^Move to project/ });
  assert.equal(await move.getAttribute('aria-haspopup'), 'menu');
  assert.equal(await move.locator('.menu-sub').count(), 0, 'no project named while it is in none');
  await move.click();
  await page.waitForSelector('.menu');
  assert.deepEqual(await lines(), ['Exam', 'New project…']);
  await clearToasts();
  await page.locator('.menu > button', { hasText: /^Exam$/ }).click();
  assert.equal(await projectOf(id), exam, 'the chat of the row moved');
  assert.equal(await projectOf(other), null, 'not the open chat');
  await until('the toast', async () => (await lastToast()) === 'Moved to Exam');
  // the project shows it
  await page.click(`#chatList [data-key="project:${exam}"]`);
  assert.equal(await page.locator(`#chatList [data-key="chat:${id}"]`).count(), 1, 'Exam lists it');
  await page.click(`#chatList [data-key="project:${exam}"]`);
  // the line names the project now, and the submenu has it checked and Remove from project
  await rowMenu(id);
  assert.equal(await page.locator('.menu > button', { hasText: /^Move to project/ }).locator('.menu-sub').textContent(), 'Exam');
  await page.locator('.menu > button', { hasText: /^Move to project/ }).click();
  await page.waitForSelector('.menu');
  assert.deepEqual(await lines(), ['Exam', 'Remove from project', 'New project…']);
  assert.equal(await page.locator('.menu > button', { hasText: /^Exam$/ }).getAttribute('aria-checked'), 'true');
  assert.equal(await focused(), 'menu: Exam', 'it opens on the project the chat is in');
  await clearToasts();
  await page.locator('.menu > button', { hasText: /^Remove from project$/ }).click();
  assert.equal(await projectOf(id), null);
  await until('the toast', async () => (await lastToast()) === 'Removed from Exam');
});

test('New project… makes a project and moves the chat into it', async () => {
  const id = await put('Thesis draft', false);
  await rowMenu(id);
  await page.locator('.menu > button', { hasText: /^Move to project/ }).click();
  await page.waitForSelector('.menu');
  const neu = page.locator('.menu > button', { hasText: /^New project…$/ });
  assert.equal(await neu.getAttribute('aria-haspopup'), 'dialog');
  await neu.click();
  await page.waitForSelector('#editor[open]');
  await page.fill('#ed-name', 'Thesis');
  await clearToasts();
  await page.click('#edSave');
  await page.waitForFunction(() => !document.getElementById('editor').open);
  const made = await ui.sl(() => (window.__sl.projects.find(p => p.name === 'Thesis') || {}).id);
  assert.ok(made, 'the project is there');
  assert.equal(await projectOf(id), made, 'and the chat is in it');
  await until('the toast', async () => (await lastToast()) === 'Moved to Thesis');
});

test('Ctrl+K, move, Enter opens the same submenu for the open chat, and the title of the chat has the line too', async () => {
  const exam = await project('Exam');
  const id = await put('Geometry notes');
  await page.focus('#input'); await page.keyboard.press('Control+k'); await page.waitForSelector('#palette[open]');
  await page.keyboard.type('move');
  const first = await page.$$eval('#palette [role=option]', os => os.slice(0, 1).map(o => [o.querySelector('.pal-label').textContent, (o.querySelector('.pal-where') || {}).textContent]));
  assert.deepEqual(first, [['Move to project', 'This chat']]);
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => !document.getElementById('palette').open);
  await page.waitForSelector('.menu');
  assert.deepEqual(await lines(), ['Exam', 'Thesis', 'New project…']);
  await page.locator('.menu > button', { hasText: /^Exam$/ }).click();
  assert.equal(await projectOf(id), exam);
  // the title's menu: the same line, naming the project
  await page.click('#topTitleBtn'); await page.waitForSelector('.menu');
  assert.equal(await page.locator('.menu > button', { hasText: /^Move to project/ }).locator('.menu-sub').textContent(), 'Exam');
  await closeAll();
});

test('a chat deleted on another device while the menu is open says so, and nothing moves', async () => {
  await project('Exam');
  const id = await put('Lost chat', false);
  await rowMenu(id);
  await page.locator('.menu > button', { hasText: /^Move to project/ }).click();
  await page.waitForSelector('.menu');
  // as a pull does when another device deleted it: the chat leaves the list of this page
  await ui.sl(id => { const sl = window.__sl, i = sl.chats.findIndex(c => c.id === id); sl.chats.splice(i, 1); }, id);
  await clearToasts();
  await page.locator('.menu > button', { hasText: /^Exam$/ }).click();
  await until('the toast', async () => (await lastToast()) === 'This chat was deleted on another device, so it was not added to Exam');
  assert.equal(await ui.sl(id => window.__sl.chats.some(c => c.id === id), id), false, 'it did not come back');
});

test('a private chat has no Move to project', async () => {
  const labels = priv => page.evaluate(async priv => (await import('/app/ui/sidebar.js')).chatMenuOf({ id: 'mp-x', title: 'X', messages: [], private: priv }).map(l => l.label), priv);
  assert.ok((await labels(false)).includes('Move to project'), 'an ordinary chat has it');
  assert.ok(!(await labels(true)).includes('Move to project'), 'a private chat has not');
});

test('the keys of Move to project: the arrows go round its lines, Esc goes back to the ⋯', async () => {
  await project('Exam');
  const id = await put('Keyed chat', false);
  await closeAll();
  await page.focus(`#chatList [data-key="chat-more:${id}"]`);
  await page.keyboard.press('Enter');
  await page.waitForSelector('.menu');
  assert.equal(await focused(), 'menu: Pin');
  for (let i = 0; i < 8 && (await focused()) !== 'menu: Move to project'; i++) await page.keyboard.press('ArrowDown');
  assert.equal(await focused(), 'menu: Move to project');
  await page.keyboard.press('Enter');
  await until('the submenu', async () => (await lines())[0] === 'Exam');
  assert.equal(await focused(), 'menu: Exam', 'on its first line');
  await page.keyboard.press('ArrowUp'); assert.equal(await focused(), 'menu: New project…', 'round to the last');
  await page.keyboard.press('ArrowDown'); assert.equal(await focused(), 'menu: Exam');
  await page.keyboard.press('Escape');
  assert.equal(await page.locator('.menu').count(), 0);
  assert.equal(await focused(), `chat-more:${id}`, 'back on the ⋯');
  // the Enter on a project moves the chat and gives the focus back there too
  await page.keyboard.press('Enter'); await page.waitForSelector('.menu');
  for (let i = 0; i < 8 && (await focused()) !== 'menu: Move to project'; i++) await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter'); await until('the submenu', async () => (await lines())[0] === 'Exam');
  await page.keyboard.press('Enter');
  assert.equal(await projectOf(id), await project('Exam'));
  await until('the focus back in the list', async () => /^chat(-more)?:/.test(await focused() || ''));
});

/* ================= the fix round of the checks of step 7 ================= */

// Remove from project names the project the chat is in when the line is picked: while the submenu was open, a pull may
// have put in a copy of the chat that another device moved to another project. Seen failing at f8beca7: the chat left
// Beta and the toast said 'Removed from Alpha' (the check person of step 7, p4-move.test.js).
test('Remove from project names the project the chat is in when the line is picked', async () => {
  const alpha = await project('Alpha'), beta = await project('Beta');
  const id = await put('Race chat', false);
  await ui.sl(([id, alpha]) => { const sl = window.__sl, c = sl.chats.find(x => x.id === id); c.projectId = alpha; sl.saveChats(); sl.renderAll(); }, [id, alpha]);
  await rowMenu(id);
  await page.locator('.menu > button', { hasText: /^Move to project/ }).click();
  await until('the submenu', async () => (await lines()).includes('Remove from project'));
  // as a pull does when another device moved the chat to Beta: a new copy of the chat in its place
  await ui.sl(([id, beta]) => { const sl = window.__sl, i = sl.chats.findIndex(x => x.id === id); sl.chats[i] = { ...sl.chats[i], projectId: beta }; }, [id, beta]);
  await clearToasts();
  await page.locator('.menu > button', { hasText: /^Remove from project$/ }).click();
  assert.equal(await projectOf(id), null, 'out of its project');
  await until('the toast', async () => (await lastToast()) === 'Removed from Beta');
  // and one that another device took out of its project meanwhile says so
  await ui.sl(([id, alpha]) => { const sl = window.__sl, c = sl.chats.find(x => x.id === id); c.projectId = alpha; sl.saveChats(); sl.renderAll(); }, [id, alpha]);
  await rowMenu(id);
  await page.locator('.menu > button', { hasText: /^Move to project/ }).click();
  await until('the submenu', async () => (await lines()).includes('Remove from project'));
  await ui.sl(id => { const sl = window.__sl, i = sl.chats.findIndex(x => x.id === id), c = { ...sl.chats[i] }; delete c.projectId; sl.chats[i] = c; }, id);
  await clearToasts();
  await page.locator('.menu > button', { hasText: /^Remove from project$/ }).click();
  assert.equal(await projectOf(id), null);
  await until('the toast', async () => (await lastToast()) === 'This chat was already out of its project');
  await closeAll();
});

/* ================= IMPROVE4 gui-6: one set of words for a chat and a project ================= */

// The line of the + menu says what it does: Move to project with a chat open, Add to project on the start screen (the
// next chat goes there); every submenu ends with New project…, which opens a dialog; the toasts say Moved to, Your next
// chat goes to, and Removed from, also from the × of the pill, whose name says Remove from. Seen failing at 0cd4726: the
// line said Add to project with a chat open, its last line was New project, the toast said Chat added to Home, and the
// pill's × was named Take out of Home.
test('the + menu, the pill and the toasts use the same words for a chat and a project', async () => {
  const home = await project('Home');
  const plusLine = () => page.locator('.menu > button', { hasText: /^(Move|Add) to project/ });
  const pick = label => page.locator('.menu > button').evaluateAll((bs, l) => { const b = bs.find(x => x._label === l); if (!b) throw new Error('no line ' + l + ' in ' + bs.map(x => x._label).join(', ')); b.click(); }, label);
  const id = await put('Kitchen plans');
  await closeAll();
  await page.click('#attach'); await page.waitForSelector('.menu');
  assert.equal(await plusLine().evaluate(b => b._label), 'Move to project', 'with a chat open');
  await plusLine().click();
  await until('the submenu', async () => (await lines()).includes('Home'));
  assert.equal((await lines()).slice(-1)[0], 'New project…');
  await clearToasts();
  await pick('Home');
  assert.equal(await projectOf(id), home);
  await until('the toast', async () => (await lastToast()) === 'Moved to Home');
  // the pill of the project: its × says what it does, and says it in a toast
  const x = page.locator('#modes .pill-x').first();
  assert.equal(await x.getAttribute('aria-label'), 'Remove from Home');
  await clearToasts();
  await x.click();
  assert.equal(await projectOf(id), null, 'out of the project');
  await until('the toast', async () => (await lastToast()) === 'Removed from Home');
  // Remove from project of the + menu says the same
  await ui.sl(([id, home]) => { const sl = window.__sl, c = sl.chats.find(x => x.id === id); c.projectId = home; sl.saveChats(); sl.renderAll(); }, [id, home]);
  await closeAll();
  await page.click('#attach'); await page.waitForSelector('.menu');
  await plusLine().click();
  await until('the submenu', async () => (await lines()).includes('Remove from project'));
  assert.deepEqual((await lines()).slice(-2), ['Remove from project', 'New project…']);
  await clearToasts();
  await pick('Remove from project');
  assert.equal(await projectOf(id), null);
  await until('the toast', async () => (await lastToast()) === 'Removed from Home');
  // New project… with a chat open moves the chat into it
  await closeAll();
  await page.click('#attach'); await page.waitForSelector('.menu');
  await plusLine().click();
  await until('the submenu', async () => (await lines()).includes('New project…'));
  await clearToasts();
  await pick('New project…');
  await page.waitForSelector('#editor[open]');
  await page.fill('#ed-name', 'Garage'); await page.click('#edSave');
  await until('the toast', async () => (await lastToast()) === 'Moved to Garage');
  const garage = await ui.sl(() => window.__sl.projects.find(p => p.name === 'Garage').id);
  assert.equal(await projectOf(id), garage);
  // on the start screen the next chat goes to the project
  await page.click('#newChat');
  await page.click('#attach'); await page.waitForSelector('.menu');
  assert.equal(await plusLine().evaluate(b => b._label), 'Add to project', 'on the start screen');
  await plusLine().click();
  await until('the submenu', async () => (await lines()).includes('Home'));
  assert.equal((await lines()).slice(-1)[0], 'New project…');
  await clearToasts();
  await pick('Home');
  await until('the toast', async () => (await lastToast()) === 'Your next chat goes to Home');
  await closeAll();
  await page.click('#attach'); await page.waitForSelector('.menu');
  await plusLine().click();
  await until('the submenu', async () => (await lines()).includes('New project…'));
  await clearToasts();
  await pick('New project…');
  await page.waitForSelector('#editor[open]');
  await page.fill('#ed-name', 'Attic'); await page.click('#edSave');
  await until('the toast', async () => (await lastToast()) === 'Your next chat goes to Attic');
  await closeAll();
  await page.click('#newChat');
});

test('the page logged no errors', () => { assert.deepEqual(ui.errors.filter(e => !/Failed to load resource/.test(e)), []); });
