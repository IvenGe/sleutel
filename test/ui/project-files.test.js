'use strict';
// Project files (web/app/features/kb.js): what adding and removing one says, and that the server gets what was asked of
// it also when it could not be reached at the time.
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { stack, open, done, sleep } = require('./lib');

let app, ui, page;
before(async () => { app = await stack(); ui = await open(app); page = ui.page; });
after(async () => { if (ui) await ui.close(); if (app) await app.stop(); await done(); });
// A test that failed halfway leaves no menu, question or held request behind for the next one.
beforeEach(async () => {
  await page.unrouteAll({ behavior: 'ignoreErrors' });
  await page.evaluate(async () => {
    (await import('/app/ui/menu.js')).closeMenu();
    if (document.getElementById('confirm').open) document.getElementById('cfNo').click();
    document.getElementById('toast').textContent = '';
  });
});

/* ================= what the tests share ================= */

const KB = /\/api\/kb\/[^/?]+$/;
async function until(see, what, ms = 20000) {
  for (const end = Date.now() + ms; ;) { const v = await see(); if (v) return v; if (Date.now() > end) throw new Error(`waited ${ms / 1000} s for ${what}`); await sleep(100); }
}
// What the toast says now, and a wait for it to say what re matches.
const toastText = () => page.evaluate(() => { const t = document.getElementById('toast'); return (t.querySelector('.toast-text') || t).textContent; });
const toastIs = (re, ms = 20000) => page.waitForFunction(([s, f]) => { const t = document.getElementById('toast'); return new RegExp(s, f).test((t.querySelector('.toast-text') || t).textContent); }, [re.source, re.flags], { timeout: ms });
// Every text the toast showed from now on (adding files shows 'Reading <name>…' first), in order.
const watchToasts = () => page.evaluate(() => {
  window.__toasts = [];
  if (window.__toastsSeen) return;
  window.__toastsSeen = true;
  const t = document.getElementById('toast');
  new MutationObserver(() => { const s = (t.querySelector('.toast-text') || t).textContent; if (s && window.__toasts[window.__toasts.length - 1] !== s) window.__toasts.push(s); }).observe(t, { childList: true, subtree: true, characterData: true });
});
const toastsSeen = () => page.evaluate(() => window.__toasts || []);
// A project of its own for a test (name as given), and files added to it as Add files adds them: { name, text } each.
// Gives the ids of the files the project lists then, by name.
const add = (pid, name, list) => ui.sl(async ([pid, name, list]) => {
  const sl = window.__sl;
  if (!sl.projects.some(p => p.id === pid)) { sl.projects.push({ id: pid, name, instructions: '', kb: [] }); sl.saveProjects(); }
  const pr = sl.projects.find(p => p.id === pid);
  await sl.kbAdd(pr, list.map(f => new File([typeof f.text === 'string' ? f.text : f.text.part.repeat(f.text.times)], f.name, { type: 'text/plain' })));
  return Object.fromEntries(pr.kb.map(d => [d.name, d.id]));
}, [pid, name, list]);
// The project files the server keeps, by id, and what it answers for one.
const serverIds = async () => (await (await fetch(app.url + 'api/kb', { cache: 'no-store' })).json()).docs.map(d => d.id);
const serverHas = async id => (await fetch(app.url + 'api/kb/' + id)).status;
// The menu of the files of a project, as + › Project files opens it (features/kb.js openKnowledge): its lines (name and
// second line), its note, and a way to take one of them out.
async function filesMenu(pid) {
  await ui.sl(async pid => { const kb = await import('/app/features/kb.js'); await kb.openKnowledge(window.__sl.projects.find(p => p.id === pid)); }, pid);
  await page.locator('.menu', { hasText: 'Add files' }).waitFor({ timeout: 5000 });
  return page.evaluate(() => ({
    lines: [...document.querySelectorAll('.menu button')].map(b => { const s = b.querySelector(':scope > span'), sub = s && s.querySelector('.menu-sub'); return [s ? s.firstChild.textContent.trim() : '', sub ? sub.textContent : '']; })
      .filter(([name]) => name !== 'Add files' && name !== 'Back'),
    note: (document.querySelector('.menu .menu-note') || {}).textContent }));
}
async function remove(pid, name) {
  await filesMenu(pid);
  await page.locator('.menu button', { hasText: new RegExp('^' + name.replace(/\./g, '\\.')) }).first().click();
  await page.waitForSelector('#confirm[open]');
  await page.click('#cfYes');
}
const pushed = () => ui.sl(async () => { await window.__sl.sync.push(); });
// A round of sync that ends well: the page pushes, then waits until sync says it is in order.
async function roundOk() {
  await ui.sl(() => new Promise(done => { import('/app/core/events.js').then(({ on }) => { const off = on('sync-state-changed', s => { if (s === 'ok') { if (typeof off === 'function') off(); done(); } }); window.__sl.sync.push(); }); }));
}

/* ================= the tests ================= */

// Room on the server (IMPROVE2): a server that keeps no more project files for this person (507 quota) says so; the file
// stays on this device, marked to go up later, as for a full disk (507 disk).
test('a project file the server has no room for in what it keeps for one person says so, and stays on this device', async () => {
  await page.route(KB, r => (r.request().method() === 'PUT' ? r.fulfill({ status: 507, contentType: 'application/json', body: JSON.stringify({ error: 'quota' }) }) : r.fallback()));
  await add('p-quota', 'Archive', [{ name: 'big.txt', text: 'The minutes of a long meeting about the roof.' }]);
  await toastIs(/big\.txt/);
  assert.equal(await toastText(), '“big.txt” was added to Archive, but only on this device: it could not be sent to the server (your project files have reached what the server keeps for one person). Sleutel tries again later.');
  await page.unroute(KB);
  await page.route(KB, r => (r.request().method() === 'PUT' ? r.fulfill({ status: 507, contentType: 'application/json', body: JSON.stringify({ error: 'disk' }) }) : r.fallback()));
  await add('p-quota', 'Archive', [{ name: 'full.txt', text: 'Another page of the minutes.' }]);
  await toastIs(/full\.txt/);
  assert.equal(await toastText(), '“full.txt” was added to Archive, but only on this device: it could not be sent to the server (the server has no room left). Sleutel tries again later.');
  await page.unroute(KB);
  assert.deepEqual((await filesMenu('p-quota')).lines.map(([, sub]) => /only on this device/.test(sub)), [true, true]);
  await page.keyboard.press('Escape');
});

// A file removed from a project (+ › Project files › the file › Remove) while the server could not be reached: the page
// says so, keeps a note of it in this browser (LSK('kbGone'), as for the files of a deleted project), and sends the delete
// again after a round of sync that ended well, also after a reload, until the server has it. Seen failing before
// IMPROVE2: the toast said 'File removed', the delete was never asked again, and the text stayed on the server.
const notes = () => page.evaluate(() => Object.keys(localStorage).filter(k => /(^|\.)kbGone$/.test(k)).flatMap(k => JSON.parse(localStorage.getItem(k) || '[]')).map(n => n.id));
test('a project file removed while the server cannot be reached says so, and is removed there once it can be', async () => {
  const id = (await add('legal', 'Legal', [{ name: 'lease.txt', text: 'The rent of the flat at Example Street 1 is 900 a month.' }]))['lease.txt'];
  await until(async () => (await serverIds()).includes(id), 'the file on the server');
  let deletes = 0;
  await page.route(KB, r => { if (r.request().method() === 'DELETE') { deletes++; return r.abort('internetdisconnected'); } return r.fallback(); });
  await remove('legal', 'lease.txt');
  await toastIs(/lease\.txt|File removed/);
  assert.equal(await toastText(), '“lease.txt” was removed here. Sleutel removes it from the server too once it can reach it.');
  assert.equal(deletes, 1);
  assert.deepEqual(await notes(), [id], 'noted in this browser');
  assert.equal((await filesMenu('legal')).lines.length, 0, 'the project no longer lists it'); await page.keyboard.press('Escape');
  assert.ok((await serverIds()).includes(id), 'still on the server for now');
  await page.unroute(KB);
  await roundOk();
  await until(async () => !(await serverIds()).includes(id), 'the file gone from the server');
  assert.equal(await serverHas(id), 404);
  await until(async () => (await notes()).length === 0, 'the note gone once the server has the delete');
});

test('the same with a reload before the server can be reached again', async () => {
  const id = (await add('legal', 'Legal', [{ name: 'deed.txt', text: 'The deed of the house at Example Street 1.' }]))['deed.txt'];
  await until(async () => (await serverIds()).includes(id), 'the file on the server');
  await page.route(KB, r => (r.request().method() === 'DELETE' ? r.abort('internetdisconnected') : r.fallback()));
  await remove('legal', 'deed.txt');
  await toastIs(/deed\.txt|File removed/);
  assert.equal(await toastText(), '“deed.txt” was removed here. Sleutel removes it from the server too once it can reach it.');
  await ui.reload();
  await roundOk();                                                       // the delete is asked again, and cannot go yet
  assert.deepEqual(await notes(), [id], 'the note stays while the server has not answered');
  assert.ok((await serverIds()).includes(id));
  await page.unroute(KB);
  await roundOk();
  await until(async () => !(await serverIds()).includes(id), 'the file gone from the server');
  assert.equal(await serverHas(id), 404);
  await until(async () => (await notes()).length === 0, 'the note gone');
});

test('a project file removed while the server can be reached is removed there at once, and the page says File removed', async () => {
  const id = (await add('legal', 'Legal', [{ name: 'will.txt', text: 'The last will, a draft.' }]))['will.txt'];
  await until(async () => (await serverIds()).includes(id), 'the file on the server');
  await remove('legal', 'will.txt');
  await toastIs(/^File removed$/);
  assert.equal(await serverHas(id), 404);
  assert.ok(!(await serverIds()).includes(id));
  assert.deepEqual(await notes(), []);
});

// A file longer than 3,000,000 characters is cut there: the search and the server keep that much. Adding it says so, with
// how much of it can be searched, and its line in + › Project files says it is at the most Sleutel searches in one file.
// Seen failing before IMPROVE2: adding it said only '1 file added to Archive'.
const MOST = 3e6, LINE = 'Minutes of the meeting. ';      // 24 characters
const long = n => ({ part: LINE, times: n / LINE.length });
test('a project file longer than 3,000,000 characters says how much of it can be searched', async () => {
  await watchToasts();
  await add('p-archive', 'Archive', [{ name: 'minutes.txt', text: long(3.3e6) }]);
  await until(async () => (await toastsSeen()).some(t => /^“minutes\.txt” was added/.test(t)), 'the toast of the file added');
  assert.equal((await toastsSeen()).pop(), '“minutes.txt” was added to Archive, but only its first 3,000,000 characters (91%) can be searched. Split the file to use the rest.');
  await add('p-archive', 'Archive', [{ name: 'short.txt', text: 'x'.repeat(2000) }]);
  const menu = await filesMenu('p-archive');
  assert.deepEqual(menu.lines, [['minutes.txt', '3.0M characters, the most Sleutel searches in one file · tap to remove'], ['short.txt', '2k characters · tap to remove']]);
  assert.equal(menu.note, 'For every question in this project, Sleutel searches these files and sends the matching passages along, so even large documents can be used, up to 3,000,000 characters each.');
  await page.keyboard.press('Escape');
  // The project keeps the entry in its shape of before: the length that can be searched.
  assert.deepEqual(await ui.sl(() => window.__sl.projects.find(p => p.id === 'p-archive').kb.map(d => [d.name, d.size, Object.keys(d).sort().join()])),
    [['minutes.txt', MOST, 'at,id,name,size'], ['short.txt', 2000, 'at,id,name,size']]);
});

test('files added together, of which one or more are cut, say so after the words of adding them', async () => {
  await watchToasts();
  await add('p-two', 'Archive', [{ name: 'agenda.txt', text: 'x'.repeat(2000) }, { name: 'notes.txt', text: long(3.3e6) }]);
  await until(async () => (await toastsSeen()).some(t => /^2 files added/.test(t)), 'the toast of the files added');
  assert.equal((await toastsSeen()).pop(), '2 files added to Archive. Only the first 3,000,000 characters of “notes.txt” (91%) can be searched; split the file to use the rest.');
  await watchToasts();
  await add('p-three', 'Archive', [{ name: 'part-1.txt', text: long(3.12e6) }, { name: 'part-2.txt', text: long(3.12e6) }, { name: 'index.txt', text: 'x'.repeat(500) }]);
  await until(async () => (await toastsSeen()).some(t => /^3 files added/.test(t)), 'the toast of the files added');
  assert.equal((await toastsSeen()).pop(), '3 files added to Archive. Only the first 3,000,000 characters of 2 of them can be searched; split those files to use the rest.');
  // A file of exactly 3,000,000 characters is not cut, and its line says it is at the most Sleutel searches.
  await watchToasts();
  await add('p-exact', 'Archive', [{ name: 'exact.txt', text: long(MOST) }]);
  await until(async () => (await toastsSeen()).some(t => /^1 file added/.test(t)), 'the toast of the file added');
  assert.equal((await toastsSeen()).pop(), '1 file added to Archive');
  assert.deepEqual((await filesMenu('p-exact')).lines, [['exact.txt', '3.0M characters, the most Sleutel searches in one file · tap to remove']]);
  await page.keyboard.press('Escape');
});

test('a cut file that is only on this device says both', async () => {
  await watchToasts();
  await page.route(KB, r => (r.request().method() === 'PUT' ? r.abort('internetdisconnected') : r.fallback()));
  await add('p-here', 'Archive', [{ name: 'ledger.txt', text: long(3.3e6) }]);
  await until(async () => (await toastsSeen()).some(t => /^“ledger\.txt” was added/.test(t)), 'the toast of the file added');
  await page.unroute(KB);
  assert.equal((await toastsSeen()).pop(), '“ledger.txt” was added to Archive, but only on this device: it could not be sent to the server (the server cannot be reached). Sleutel tries again later. Only the first 3,000,000 characters of “ledger.txt” (91%) can be searched; split the file to use the rest.');
  assert.deepEqual((await filesMenu('p-here')).lines, [['ledger.txt', '3.0M characters, the most Sleutel searches in one file · only on this device · tap to remove']]);
  await page.keyboard.press('Escape');
});

test('the page logged no errors', () => {
  assert.deepEqual(ui.errors.filter(e => !/^Failed to load resource: (net::ERR_INTERNET_DISCONNECTED|the server responded with a status of 507 \(Insufficient Storage\))$/.test(e)), []);
});
