'use strict';
// Deleted chats (SYNC-DESIGN 3.4 Trash, 5.6; backlog feature:SYNC:trash.restore, step B1): the Sleutel server keeps a
// chat that was deleted in its trash (60 days, or up to 1 GB per account), and Settings › Data controls › Deleted chats
// opens the list of them, the newest first, each with the day and time it was deleted, which device deleted it, its size
// and its title once this page has opened it. Restore brings one back here and on every device (a labelled batch on the
// revision of its tombstone; a new chat when its id is in use again); Delete for good removes it from the server's trash
// after a red question. With a Sleutel of its own (see lib.js), of this checkout or of the one SYNC_REPO names:
//   SLEUTEL_RUNNER_URL=http://127.0.0.1:18790 SLEUTEL_RUNNER_TOKEN=test node --test test/ui/sync-trash.test.js
//
// None of these can run against OLD (SYNC_REPO=$S/sync-page-old): today's server keeps no trash (a delete removed the
// chat's file) and has no /api/v2/trash, so there is nothing to list. Each test was written todo and seen failing on
// this branch before features/trash.js existed (the tree of step U2b): they waited in vain for the button Show of the
// row Deleted chats ('#trashShow'), and the test without an account for the row itself.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { stack, open, done, sleep } = require('./lib');
const probe = require('./sync-probe');
const crypto = require('crypto'), zlib = require('zlib');

// A deletes, restores and deletes for good; B is another device of the same person; C, at 390 px, is a phone.
let app, A, B, C, D;
before(async () => { app = await stack({ repo: probe.repoUnderTest() }); A = await open(app); B = await open(app); });
after(async () => { for (const u of [A, B, C, D]) if (u) await u.close(); if (app) await app.stop(); await done(); });

const PASS = 'trash passphrase one', PASS2 = 'trash passphrase two';
// A picture of w × h pixels that no two tests share, as a PNG: large enough that the server keeps it (core/stored.js).
function png(w, h) {
  const raw = crypto.randomBytes((w * 3 + 1) * h);
  for (let y = 0; y < h; y++) raw[y * (w * 3 + 1)] = 0;
  const chunk = (type, data) => {
    const len = Buffer.alloc(4), crc = Buffer.alloc(4), td = Buffer.concat([Buffer.from(type, 'latin1'), data]);
    len.writeUInt32BE(data.length); crc.writeUInt32BE(zlib.crc32(td)); return Buffer.concat([len, td, crc]);
  };
  const head = Buffer.alloc(13); head.writeUInt32BE(w, 0); head.writeUInt32BE(h, 4); head[8] = 8; head[9] = 2;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', head), chunk('IDAT', zlib.deflateSync(raw, { level: 0 })), chunk('IEND', Buffer.alloc(0))]);
}
const KB = 1024, MB = 1024 * KB;
async function until(what, fn, ms = 30000) {
  for (const end = Date.now() + ms; ;) { const v = await fn(); if (v) return v; if (Date.now() > end) throw new Error('waited for ' + what); await sleep(200); }
}
// A round of a device: what it changed goes up, what changed elsewhere comes in.
const round = u => u.sl(async () => { await window.__sl.sync.pull(); await window.__sl.sync.push(); });
const holds = (u, id) => u.sl(id => window.__sl.chats.some(c => c.id === id), id);
const titleHere = (u, id) => u.sl(id => { const c = window.__sl.chats.find(x => x.id === id); return c ? c.title : null; }, id);
// The trash of the account as the server lists it (read by the test: no request of an old page).
const trashOnServer = async () => (await (await fetch(`http://127.0.0.1:${app.apiPort}/api/v2/trash`)).json()).items;
const deletedOnServer = async id => (await probe.serverCopy(app)).deleted.some(([d]) => d === id);
// A chat with a question and its answer, as the page keeps it.
const chat = (id, title) => ({ id, title, titled: true, pinned: false, createdAt: Date.now(), updatedAt: Date.now(),
  messages: [{ role: 'user', content: [{ type: 'text', text: 'About ' + title }] }, { role: 'assistant', content: [{ type: 'text', text: 'All about ' + title }], provider: 'anthropic', model: 'claude-sonnet-5' }] });
// The chat goes into the list of device u and up to the server.
async function made(u, c) {
  await u.sl(c => { const sl = window.__sl; sl.app.chats.push(c); sl.saveChats(); sl.renderAll(); }, c);
  await until(`${c.id} on the server`, async () => { await round(u); return !!await probe.chatOnServer(app, c.id); });
}
// Deleted as a person deletes it: the ⋯ of its row in the sidebar, Delete, and Close of the toast that offers Undo, which
// makes the delete (since UX-FEATURES there is no question: Close takes the place of its Delete chat). Then until the
// server has the delete.
async function deleted(u, id, title) {
  await closeAll(u);
  const row = u.page.locator('#chatList .chat-item').filter({ has: u.page.locator(`.chat-more[aria-label="Options for ${title}"]`) });
  await row.hover(); await row.locator('.chat-more').click();
  await u.page.getByRole('menuitem', { name: 'Delete', exact: true }).click();
  await u.page.waitForSelector('#toast.is-on .toast-x'); await u.page.click('#toast .toast-x');
  await until(`the delete of ${id} on the server`, async () => { await round(u); return deletedOnServer(id); });
}
const toastIs = (u, re, ms = 20000) => u.page.waitForFunction(src => new RegExp(src).test(document.getElementById('toast').textContent), re.source, { timeout: ms });
const clearToast = u => u.page.evaluate(() => { document.getElementById('toast').textContent = ''; });
const closeAll = u => u.page.evaluate(() => { for (const id of ['panel', 'settings']) { const d = document.getElementById(id); if (d.open) d.close(); } });
// Settings › Data controls, and its row Deleted chats.
const dataControls = u => u.sl(() => window.__sl.openSettingsTab('data'));
const trashRow = u => u.page.locator('#setTrash .set-row');
// The list of deleted chats, opened from that row: once the server has answered and the page has opened what it can.
async function openTrash(u) {
  await closeAll(u);
  await dataControls(u);
  await u.page.click('#trashShow');
  await u.page.waitForSelector('#panel[open] #trashBox[data-state="ready"]', { timeout: 30000 });
}
// The rows of the list: [name, the line under it].
const rows = u => u.page.evaluate(() => [...document.querySelectorAll('#trashBox .pn-row')].filter(r => !r.hidden)
  .map(r => [r.querySelector('.pn-main > b').textContent, (r.querySelector('.pn-main > span') || {}).textContent || '']));
const rowOf = (u, name) => u.page.locator('#trashBox .pn-row').filter({ has: u.page.locator('.pn-main > b', { hasText: new RegExp(`^${name}$`) }) });
// The day and the time as the page says them (en-US, as lib.js opens it), and a size as Settings › Storage says it.
const day = t => new Date(t).toLocaleDateString('en-US', { day: 'numeric', month: 'long' });
const hhmm = t => new Date(t).toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit' });
const size = n => n >= MB / 10 ? `${(n / MB).toFixed(1)} MB` : `${n > 0 ? Math.max(1, Math.round(n / KB)) : 0} KB`;
const lineOf = (e, who) => `Deleted on ${day(e.at)} at ${hhmm(e.at)} ${who} · ${size(e.size)}`;
async function question(u) {
  await u.page.waitForSelector('#confirm[open]', { timeout: 20000 });
  return u.sl(() => ({ title: document.getElementById('cfTitle').textContent, text: document.getElementById('cfText').textContent,
    yes: document.getElementById('cfYes').textContent, red: document.getElementById('cfYes').classList.contains('btn-danger-solid') }));
}
// Encryption on, or another passphrase, as a person sets it in Settings › Security (the question about the deleted chats
// the server keeps readable answered with Turn on).
async function encrypt(u, pass) {
  await u.sl(() => window.__sl.openSettingsTab('security'));
  await u.page.click('#lockRow button.btn-primary');
  await u.page.fill('#ed-p1', pass); await u.page.fill('#ed-p2', pass); await clearToast(u);
  await u.page.click('#edSave');
  await u.page.waitForFunction(() => document.getElementById('confirm').open || document.getElementById('toast').textContent === 'Encryption is on', null, { timeout: 30000 });
  if (await u.page.evaluate(() => document.getElementById('confirm').open)) await u.page.click('#cfYes');
  await toastIs(u, /^Encryption is on$/, 30000);
  await closeAll(u);
}
async function changePassphrase(u, pass) {
  const was = await u.sl(() => window.__sl.S.lock.salt);
  await u.sl(() => window.__sl.openSettingsTab('security'));
  await u.page.locator('#lockRow button', { hasText: 'Change passphrase' }).click();
  await u.page.fill('#ed-p1', pass); await u.page.fill('#ed-p2', pass); await u.page.click('#edSave');
  await until('the new lock', async () => (await u.sl(() => window.__sl.S.lock && window.__sl.S.lock.salt)) !== was);
  await closeAll(u);
}

test('a deleted chat is listed newest first with its date and size', async () => {
  await made(A, chat('trash-tulips', 'Tulips in spring'));
  await made(A, chat('trash-roses', 'Roses in summer'));
  await until('both on the other device', async () => { await round(B); return (await holds(B, 'trash-tulips')) && holds(B, 'trash-roses'); });
  await deleted(A, 'trash-tulips', 'Tulips in spring');
  await deleted(A, 'trash-roses', 'Roses in summer');
  const server = await trashOnServer();
  assert.deepEqual(server.map(e => e.id), ['trash-roses', 'trash-tulips'], 'the server lists the newest first');
  // The row of Data controls, then its list: newest first, with the day and time, who deleted it and the size.
  await dataControls(A);
  assert.equal(await trashRow(A).locator('.set-row-name').textContent(), 'Deleted chats');
  assert.match(await trashRow(A).locator('.set-row-desc').textContent(), /60 days/);
  await openTrash(A);
  assert.equal(await A.page.textContent('#pnTitle'), 'Deleted chats');
  assert.deepEqual(await rows(A), [['Roses in summer', lineOf(server[0], 'on this device')], ['Tulips in spring', lineOf(server[1], 'on this device')]]);
  assert.match(await A.page.textContent('#trashBox .pn-note'), /^2 deleted chats, the newest first\./);
  // The table is named by the panel's title, and each button says which chat it acts on.
  assert.equal(await A.page.getAttribute('#trashBox .set-list', 'aria-labelledby'), 'pnTitle');
  assert.deepEqual(await A.page.locator('#trashBox .pn-row').first().locator('button').evaluateAll(bs => bs.map(b => [b.textContent, b.getAttribute('aria-label')])),
    [['Restore', 'Restore Roses in summer'], ['Delete for good', 'Delete Roses in summer for good']]);
  await closeAll(A);
  // The other device names the same chats as deleted on another device.
  await until('the deletes on the other device', async () => { await round(B); return !(await holds(B, 'trash-tulips')) && !(await holds(B, 'trash-roses')); });
  await openTrash(B);
  assert.deepEqual(await rows(B), [['Roses in summer', lineOf(server[0], 'on another device')], ['Tulips in spring', lineOf(server[1], 'on another device')]]);
  await closeAll(B);
});

test('Restore brings it back here and on another device', async () => {
  await openTrash(A); await clearToast(A);
  await rowOf(A, 'Roses in summer').getByRole('button', { name: 'Restore Roses in summer' }).click();
  await toastIs(A, /^“Roses in summer” is back in your chats\.$/);
  // Here, with its id and as it was; on the server, live again with its tombstone gone and its trash entry dropped.
  await until('the chat here', () => holds(A, 'trash-roses'));
  const there = await probe.chatOnServer(app, 'trash-roses');
  assert.equal(there && there.title, 'Roses in summer');
  assert.equal(await deletedOnServer('trash-roses'), false);
  assert.deepEqual((await trashOnServer()).map(e => e.id), ['trash-tulips']);
  // The row left the list, and the focus is on the row that took its place.
  await until('the row gone', async () => (await rows(A)).length === 1);
  assert.equal(await A.page.evaluate(() => document.activeElement.getAttribute('aria-label')), 'Restore Tulips in spring');
  await closeAll(A);
  // Another device takes it with its next round.
  await until('the chat on the other device', async () => { await round(B); return holds(B, 'trash-roses'); });
  assert.equal(await titleHere(B, 'trash-roses'), 'Roses in summer');
  // Nothing of it is sent again, and the next rounds bring it back to no trash.
  for (let i = 0; i < 2; i++) { await round(A); await round(B); }
  assert.equal(await holds(A, 'trash-roses'), true); assert.equal(await deletedOnServer('trash-roses'), false);
});

test('a deleted chat whose id is in use again comes back as a new chat', async () => {
  await made(A, chat('trash-lilies', 'Lilies'));
  await deleted(A, 'trash-lilies', 'Lilies');
  // Another device puts a chat of its own on that id after the delete (on the tombstone, as a device of Release 1 does).
  await probe.asDevice(app, 'phone').put(chat('trash-lilies', 'Lilies made anew'));
  await openTrash(A); await clearToast(A);
  await rowOf(A, 'Lilies').getByRole('button', { name: 'Restore Lilies' }).click();
  await toastIs(A, /^“Lilies” is back in your chats, as a new chat\.$/);
  // Both are there: the one on the id, as the other device made it, and the restored one with an id of its own.
  await until('both here', async () => { await round(A); return (await A.sl(() => window.__sl.chats.filter(c => /^Lilies/.test(c.title)).map(c => c.title).sort().join('|'))) === 'Lilies|Lilies made anew'; });
  const restored = await A.sl(() => window.__sl.chats.find(c => c.title === 'Lilies').id);
  assert.notEqual(restored, 'trash-lilies');
  assert.equal((await probe.chatOnServer(app, 'trash-lilies')).title, 'Lilies made anew');
  assert.equal((await probe.chatOnServer(app, restored)).title, 'Lilies');
  assert.ok(!(await trashOnServer()).some(e => e.id === 'trash-lilies'), 'its entry left the trash');
  await closeAll(A);
});

test('Delete for good removes it from the list and from the server\'s trash', async () => {
  await openTrash(A); await clearToast(A);
  const before = (await trashOnServer()).find(e => e.id === 'trash-tulips');
  assert.ok(before, 'the chat is in the trash');
  await rowOf(A, 'Tulips in spring').getByRole('button', { name: 'Delete Tulips in spring for good' }).click();
  assert.deepEqual(await question(A), { title: 'Delete this chat for good?',
    text: '“Tulips in spring” goes from the Sleutel server now. It can\'t be restored afterwards.', yes: 'Delete for good', red: true });
  // Cancel keeps it.
  await A.page.click('#cfNo');
  assert.deepEqual((await rows(A)).map(r => r[0]), ['Tulips in spring']);
  await rowOf(A, 'Tulips in spring').getByRole('button', { name: 'Delete Tulips in spring for good' }).click();
  await question(A); await A.page.click('#cfYes');
  await toastIs(A, /^Chat deleted for good$/);
  await until('the list empty', async () => (await rows(A)).length === 0);
  assert.equal(await A.page.textContent('#trashBox .list-empty'), 'No deleted chats. A chat you delete stays here for 60 days.');
  assert.ok(!(await trashOnServer()).some(e => e.tid === before.tid), 'gone from the server\'s trash');
  assert.equal(await holds(A, 'trash-tulips'), false);
  await closeAll(A);
});

test('a chat with a picture on the server: deleted elsewhere it is in Deleted chats in Storage and comes back with its picture; deleted here its picture goes, and Restore says so', async () => {
  // A chat with a picture that the server keeps (its reference is in the chat, the bytes are on the server).
  await closeAll(A);
  await A.page.click('#newChat');
  const n = await A.page.locator('#chips .chip').count();
  await A.page.setInputFiles('#file', { name: 'garden.png', mimeType: 'image/png', buffer: png(300, 300) });
  await A.page.waitForFunction(k => document.querySelectorAll('#chips .chip').length === k, n + 1, { timeout: 60000 });
  await A.say('say: A garden.'); await A.reply(/A garden/);
  const id = await A.sl(() => window.__sl.app.currentId);
  const fidHere = () => A.sl(id => { const c = window.__sl.chats.find(x => x.id === id); const b = c && c.messages.flatMap(m => Array.isArray(m.content) ? m.content : []).find(x => x.stored); return b ? b.stored.fid : null; }, id);
  const fid = await until('the picture on the server', fidHere, 60000);
  await A.sl(([id, t]) => { const sl = window.__sl, c = sl.chats.find(x => x.id === id); c.title = t; c.titled = true; sl.saveChats(); sl.renderAll(); }, [id, 'Garden picture']);
  await until('the chat with its picture on the server', async () => { await round(A); const c = await probe.chatOnServer(app, id); return !!c && c.title === 'Garden picture' && JSON.stringify(c).includes(fid); });
  const filesOf = async () => (await (await fetch(`http://127.0.0.1:${app.apiPort}/api/files?chat=${id}`)).json()).files;
  // The other device deletes it while it cannot reach the server's files: they stay, as the chat is in the trash.
  await until('the chat on the other device', async () => { await round(B); return holds(B, id); });
  await B.page.route(u => u.pathname.startsWith('/api/files'), r => r.abort('internetdisconnected'));
  await deleted(B, id, 'Garden picture');
  await until('the delete here', async () => { await round(A); return !(await holds(A, id)); });
  assert.deepEqual((await filesOf()).map(f => [f.fid, f.state]), [[fid, 'trash']]);
  // Settings › Storage says where the chat is.
  await closeAll(A);
  await A.sl(() => window.__sl.openSettingsTab('storage'));
  const SERVER = '#setStorage section:has(> .set-section-head #ss-storServer)';
  const listed = () => A.page.evaluate(sel => [...document.querySelectorAll(`${sel} .pn-row`)].filter(r => !r.hidden)
    .map(r => [r.querySelector('.pn-main > b').textContent, (r.querySelector('.pn-main > span') || {}).textContent || '']), SERVER);
  const f = (await filesOf())[0];
  await until('the deleted chat in Storage', async () => (await listed()).some(([name, line]) => name === 'A deleted chat' && line === `${size(f.size)} · 1 file · in Deleted chats`));
  // Restored, it comes back with its picture: the server kept it, and the chat is live again.
  await openTrash(A); await clearToast(A);
  await rowOf(A, 'Garden picture').getByRole('button', { name: 'Restore Garden picture' }).click();
  await toastIs(A, /^“Garden picture” is back in your chats\.$/);
  assert.equal(await fidHere(), fid);
  assert.deepEqual((await filesOf()).map(x => [x.fid, x.state]), [[fid, 'live']]);
  // Deleted here, its picture goes from the server with the delete (core/stored.js): Restore brings the chat back
  // without it, and says so.
  await deleted(A, id, 'Garden picture');
  await until('the picture gone from the server', async () => { await round(A); return (await filesOf()).length === 0; }, 60000);
  await openTrash(A); await clearToast(A);
  await rowOf(A, 'Garden picture').getByRole('button', { name: 'Restore Garden picture' }).click();
  await toastIs(A, /^“Garden picture” is back in your chats\. 1 attached file was removed from the server with the delete and did not come back\.$/);
  assert.equal(await holds(A, id), true);
  await closeAll(A);
});

test('by keyboard only, and at 390 px', async () => {
  await made(A, chat('trash-daisies', 'Daisies'));
  await made(A, chat('trash-asters', 'Asters'));
  await deleted(A, 'trash-daisies', 'Daisies');
  await deleted(A, 'trash-asters', 'Asters');
  C = await open(app, { viewport: { width: 390, height: 844 } });
  await dataControls(C);
  // Tab reaches Show; Enter opens the list; the focus is on the first Restore.
  for (let i = 0; i < 80 && !(await C.page.evaluate(() => document.activeElement && document.activeElement.id === 'trashShow')); i++) await C.page.keyboard.press('Tab');
  assert.equal(await C.page.evaluate(() => [document.activeElement.id, document.activeElement.textContent, document.activeElement.getAttribute('aria-label')].join('|')), 'trashShow|Show|Show deleted chats');
  await C.page.keyboard.press('Enter');
  await C.page.waitForSelector('#panel[open] #trashBox[data-state="ready"]', { timeout: 30000 });
  await until('the focus on the first Restore', () => C.page.evaluate(() => document.activeElement.getAttribute('aria-label') === 'Restore Asters'));
  // At 390 px the list fits: nothing sticks out of the panel or the screen, and both buttons of a row are in sight.
  const fit = await C.page.evaluate(() => {
    const body = document.getElementById('pnBody'), out = [];
    for (const b of document.querySelectorAll('#trashBox .pn-row button')) { const r = b.getBoundingClientRect(); if (r.left < 0 || r.right > innerWidth || r.width < 40 || r.height < 28) out.push(b.getAttribute('aria-label') + ' ' + JSON.stringify(r)); }
    return { wide: body.scrollWidth - body.clientWidth, page: document.documentElement.scrollWidth - innerWidth, out };
  });
  assert.deepEqual(fit, { wide: 0, page: 0, out: [] });
  // Enter restores; the row goes and the focus moves to the next one.
  await clearToast(C); await C.page.keyboard.press('Enter');
  await toastIs(C, /^“Asters” is back in your chats\.$/);
  await until('Asters here', () => holds(C, 'trash-asters'));
  await until('the focus on the next Restore', () => C.page.evaluate(() => document.activeElement.getAttribute('aria-label') === 'Restore Daisies'));
  // Tab to Delete for good, Enter; the question opens with Cancel in focus; Tab to Delete for good, Enter.
  await C.page.keyboard.press('Tab');
  assert.equal(await C.page.evaluate(() => document.activeElement.getAttribute('aria-label')), 'Delete Daisies for good');
  await C.page.keyboard.press('Enter');
  await question(C);
  assert.equal(await C.page.evaluate(() => document.activeElement.id), 'cfNo');
  for (let i = 0; i < 4 && !(await C.page.evaluate(() => document.activeElement.id === 'cfYes')); i++) await C.page.keyboard.press('Tab');
  await clearToast(C); await C.page.keyboard.press('Enter');
  await toastIs(C, /^Chat deleted for good$/);
  // The list is empty, and its line has the focus; Esc closes the list, and the focus is back on Show.
  await until('the empty line in focus', () => C.page.evaluate(() => document.activeElement.matches('#trashBox .list-empty')));
  await C.page.keyboard.press('Escape');
  await until('the list closed', () => C.page.evaluate(() => !document.getElementById('panel').open));
  assert.equal(await C.page.evaluate(() => document.activeElement.id), 'trashShow');
  await closeAll(C);
});

test('without an account the row says it needs the Sleutel server', async () => {
  D = await open(app);
  // The server names nobody: the page works in this browser alone.
  await D.page.route(/\/api\/me$/, r => r.fulfill({ status: 200, contentType: 'application/json', body: '{}' }));
  await D.page.evaluate(() => { localStorage.clear(); localStorage.setItem('sleutel.test', '1'); });
  await D.page.reload();
  await D.page.waitForFunction(() => window.__sl && window.__sl.sync && window.__sl.sync.state() === 'local', null, { timeout: 30000 });
  await dataControls(D);
  assert.deepEqual(await trashRow(D).evaluate(r => [r.querySelector('.set-row-name').textContent, r.querySelector('.set-row-desc').textContent, r.querySelectorAll('button').length]),
    ['Deleted chats', 'Restoring deleted chats needs the Sleutel server: open Sleutel through its own web address.', 0]);
  await closeAll(D);
});

test('with encryption on, the list opens and restores', async () => {
  await encrypt(A, PASS);
  await made(A, chat('trash-sunflowers', 'Sealed sunflowers'));
  await deleted(A, 'trash-sunflowers', 'Sealed sunflowers');
  const lock = await A.sl(() => window.__sl.S.lock.salt);
  const entry = (await trashOnServer()).find(e => e.id === 'trash-sunflowers');
  assert.equal(entry.k, lock, 'the trash keeps it sealed under the lock');
  await openTrash(A); await clearToast(A);
  // Its title shows: this page opened it with the passphrase.
  assert.deepEqual((await rows(A)).map(r => r[0]), ['Sealed sunflowers']);
  await rowOf(A, 'Sealed sunflowers').getByRole('button', { name: 'Restore Sealed sunflowers' }).click();
  await toastIs(A, /^“Sealed sunflowers” is back in your chats\.$/);
  await until('the chat here', () => holds(A, 'trash-sunflowers'));
  // On the server it is sealed under the lock, and nothing of it is readable.
  const there = await probe.chatOnServer(app, 'trash-sunflowers');
  assert.ok(there && there.enc && there.k === lock && !there.messages, JSON.stringify(there).slice(0, 200));
  assert.ok(!JSON.stringify(there).includes('Sealed sunflowers'));
  await closeAll(A);
});

test('an entry sealed under an old passphrase says it cannot be opened', async () => {
  await made(A, chat('trash-oldsecret', 'Old secret'));
  await deleted(A, 'trash-oldsecret', 'Old secret');
  const old = (await trashOnServer()).find(e => e.id === 'trash-oldsecret');
  await changePassphrase(A, PASS2);
  assert.notEqual(await A.sl(() => window.__sl.S.lock.salt), old.k);
  await openTrash(A); await clearToast(A);
  // Its title cannot be read: the row says why, and Restore says it too and brings nothing back.
  assert.deepEqual(await rows(A), [['An encrypted chat', `${lineOf(old, 'on this device')} · encrypted with an earlier passphrase`]]);
  await A.page.getByRole('button', { name: 'Restore An encrypted chat' }).click();
  await toastIs(A, /^This chat was encrypted with an earlier passphrase and cannot be opened with this one\.$/);
  await sleep(1000);
  assert.equal(await holds(A, 'trash-oldsecret'), false);
  assert.ok((await trashOnServer()).some(e => e.id === 'trash-oldsecret'), 'it stays in the trash');
  assert.deepEqual((await rows(A)).map(r => r[0]), ['An encrypted chat']);
  await closeAll(A);
});

// IMPROVE4 note 18 (errors-4): what went wrong with the Sleutel server is said in the words of core/server.js
// serverWords, as everywhere else: nginx's page in the server's place, a sign-in to this site that ran out (Cloudflare
// Access answers with a redirect to its sign-in page) and a device that is offline. Seen failing before the cure: 'The
// list could not be shown: the Sleutel server refused it (error 502).', '… you are signed out of the Sleutel server.',
// and the same for Restore and Delete for good (the probe errors/p1 of the review of 0cd4726).
// Changed on purpose by the fix round of IMPROVE4 step 5 (the checkers' finding on a private chat behind Settings): a
// sign-in that ran out is renewed in another tab, as everywhere else in Settings (a reload would end a private chat that
// is open, features/private.js), and the list keeps its Try again, which brings it once the person signed in there. Seen
// failing before that cure: 'You are signed out of this site. Reload the page to sign in again.' without Try again.
test('Deleted chats says what went wrong with the Sleutel server in the words of the rest of the page', async () => {
  const NGINX = { status: 502, contentType: 'text/html', body: '<html><head><title>502 Bad Gateway</title></head><body><center><h1>502 Bad Gateway</h1></center><hr><center>nginx</center></body></html>' };
  const SIGN_IN = { status: 302, headers: { location: 'https://signin.example.test/cdn-cgi/access/login' }, body: '' };
  const BAD = 'The Sleutel server did not answer properly (error 502). Try again in a moment.';
  const OUT = 'You are signed out of this site. Open this site in another tab to sign in again.';
  await made(A, chat('trash-words', 'Words of the server'));
  await deleted(A, 'trash-words', 'Words of the server');
  // The list, as it says it could not be shown: its line, and whether it offers Try again.
  const failedList = async () => {
    await closeAll(A); await dataControls(A);
    await A.page.click('#trashShow');
    await A.page.waitForSelector('#panel[open] #trashBox[data-state="failed"]', { timeout: 30000 });
    return A.page.evaluate(() => [document.querySelector('#trashBox .pn-note').textContent, !!document.getElementById('trashAgain')]);
  };
  for (const [answer, want, again] of [[NGINX, BAD, true], [SIGN_IN, OUT, true]]) {
    const route = r => r.request().method() === 'GET' ? r.fulfill(answer) : r.fallback();
    await A.page.route('**/api/v2/trash', route);
    try { assert.deepEqual(await failedList(), ['The list could not be shown. ' + want, again], `the list, ${answer.status}`); }
    finally { await A.page.unroute('**/api/v2/trash', route); }
  }
  await A.ctx.setOffline(true);
  try { assert.deepEqual(await failedList(), ['The list could not be shown. This device is offline. Try again once it is back online.', true], 'the list, offline'); }
  finally { await A.ctx.setOffline(false); }
  // Try again once the server answers brings the list.
  await A.page.click('#trashAgain');
  await A.page.waitForSelector('#panel[open] #trashBox[data-state="ready"]', { timeout: 30000 });
  assert.ok((await rows(A)).some(r => r[0] === 'Words of the server'));

  // Restore: the fetch of the chat from the trash, and the read of its place among the chats (core/sync.js restore).
  const restoreSays = async (url, answer) => {
    await clearToast(A);
    const route = r => answer ? r.fulfill(answer) : r.abort('connectionrefused');
    await A.page.route(url, route);
    try {
      await rowOf(A, 'Words of the server').getByRole('button', { name: 'Restore Words of the server' }).click();
      await A.page.waitForFunction(() => /^The chat could not be restored/.test(document.getElementById('toast').textContent), null, { timeout: 20000 });
      return A.page.evaluate(() => document.getElementById('toast').textContent);
    } finally { await A.page.unroute(url, route); await until('the list to be free', () => A.page.evaluate(() => document.getElementById('trashBox').getAttribute('aria-busy') !== 'true')); }
  };
  assert.equal(await restoreSays('**/api/v2/trash/fetch', NGINX), 'The chat could not be restored. ' + BAD);
  assert.equal(await restoreSays('**/api/v2/trash/fetch', SIGN_IN), 'The chat could not be restored. ' + OUT);
  const itsPlace = u => u.pathname === '/api/sync' && u.searchParams.get('ids') === 'trash-words';
  assert.equal(await restoreSays(itsPlace, SIGN_IN), 'The chat could not be restored. ' + OUT, 'signed out while its place is read');
  assert.equal(await restoreSays(itsPlace, null), 'The chat could not be restored. The Sleutel server could not be reached. Try again in a moment.', 'no answer while its place is read');
  assert.equal(await holds(A, 'trash-words'), false, 'nothing came back');

  // Delete for good, after its question.
  for (const [answer, want] of [[NGINX, BAD], [SIGN_IN, OUT]]) {
    await clearToast(A);
    const route = r => r.fulfill(answer);
    await A.page.route('**/api/v2/trash/drop', route);
    try {
      await rowOf(A, 'Words of the server').getByRole('button', { name: 'Delete Words of the server for good' }).click();
      await question(A); await A.page.click('#cfYes');
      await toastIs(A, /^The chat could not be deleted for good/);
      assert.equal(await A.page.evaluate(() => document.getElementById('toast').textContent), 'The chat could not be deleted for good. ' + want, `Delete for good, ${answer.status}`);
    } finally { await A.page.unroute('**/api/v2/trash/drop', route); await until('the list to be free', () => A.page.evaluate(() => document.getElementById('trashBox').getAttribute('aria-busy') !== 'true')); }
  }
  assert.ok((await trashOnServer()).some(e => e.id === 'trash-words'), 'it stays in the trash');
  await closeAll(A);
});

// The fix round of IMPROVE4 step 5 (a nit of the checkers): Try again of the list that fails again keeps the focus where
// a keyboard and a screen reader are, on the line that says why (as Shared links and the sandbox's activity log do), not
// on the top of the page; once the list comes, the focus goes to its first Restore, as when it is opened. Seen failing
// before the cure: the focus fell to the body of the page (the probe c1 of check-person).
test('Try again of Deleted chats that fails again keeps the focus on the line that says why', async () => {
  const NGINX = { status: 502, contentType: 'text/html', body: '<html><head><title>502 Bad Gateway</title></head><body><center><h1>502 Bad Gateway</h1></center><hr><center>nginx</center></body></html>' };
  const SIGN_IN = { status: 302, headers: { location: 'https://signin.example.test/cdn-cgi/access/login' }, body: '' };
  await made(A, chat('trash-again', 'Asked again'));
  await deleted(A, 'trash-again', 'Asked again');
  const focused = () => A.page.evaluate(() => { const a = document.activeElement; return a && a !== document.body ? [a.tagName, a.className, a.textContent] : ['BODY']; });
  const route = answer => r => r.request().method() === 'GET' ? r.fulfill(answer) : r.fallback();
  const bad = route(NGINX);
  await A.page.route('**/api/v2/trash', bad);
  try {
    await closeAll(A); await dataControls(A);
    await A.page.click('#trashShow');
    await A.page.waitForSelector('#panel[open] #trashBox[data-state="failed"]', { timeout: 30000 });
    for (const [answer, want] of [[null, 'The Sleutel server did not answer properly (error 502). Try again in a moment.'],
      [SIGN_IN, 'You are signed out of this site. Open this site in another tab to sign in again.']]) {
      const other = answer && route(answer);
      if (other) { await A.page.unroute('**/api/v2/trash', bad); await A.page.route('**/api/v2/trash', other); }
      try {
        await A.page.focus('#trashAgain'); await A.page.keyboard.press('Enter');
        await A.page.waitForSelector('#panel[open] #trashBox[data-state="failed"]', { timeout: 30000 });
        assert.deepEqual(await focused(), ['P', 'pn-note', 'The list could not be shown. ' + want], answer ? 'signed out' : 'nginx again');
        assert.ok(await A.page.$('#trashAgain'), 'Try again is there for the next try');
      } finally { if (other) { await A.page.unroute('**/api/v2/trash', other); await A.page.route('**/api/v2/trash', bad); } }
    }
  } finally { await A.page.unroute('**/api/v2/trash', bad); }
  // The server answers: the list, with the focus on its first Restore.
  await A.page.focus('#trashAgain'); await A.page.keyboard.press('Enter');
  await A.page.waitForSelector('#panel[open] #trashBox[data-state="ready"]', { timeout: 30000 });
  assert.match((await focused())[2], /^Restore$/);
  await closeAll(A);
});

// IMPROVE5 note (10), n10 of IMPROVE4 step 5: a Restore whose request the Sleutel server answered with an error says what
// the server did, in the words of the rest of the page, never that the server could not be reached: the batch that puts
// the chat back answered with the 502 page of nginx, or refused with a 403, and the read of its place among the chats
// answered 502. A request that got no answer at all keeps the words of today. Seen failing before the cure: each said
// 'The chat could not be restored. The Sleutel server could not be reached. Try again in a moment.' (restoreJob mapped
// every answer that was no 200, 401, 409 or 413 to offline).
test('a Restore the Sleutel server answered with an error says what the server did, not that it could not be reached', async () => {
  const NGINX = { status: 502, contentType: 'text/html', body: '<html><head><title>502 Bad Gateway</title></head><body><center><h1>502 Bad Gateway</h1></center><hr><center>nginx</center></body></html>' };
  const FIREWALL = { status: 403, contentType: 'text/html', body: '<html><body>Access denied</body></html>' };
  const BAD = 'The chat could not be restored. The Sleutel server did not answer properly (error 502). Try again in a moment.';
  await made(A, chat('trash-refused', 'Refused back'));
  await deleted(A, 'trash-refused', 'Refused back');
  await openTrash(A);
  const restoreSays = async (match, answer) => {
    await clearToast(A);
    const route = r => !match(r.request()) ? r.fallback() : answer ? r.fulfill(answer) : r.abort('connectionrefused');
    await A.page.route('**/api/**', route);
    try {
      await rowOf(A, 'Refused back').getByRole('button', { name: 'Restore Refused back' }).click();
      await A.page.waitForFunction(() => /^The chat could not be restored/.test(document.getElementById('toast').textContent), null, { timeout: 20000 });
      return A.page.evaluate(() => document.getElementById('toast').textContent);
    } finally { await A.page.unroute('**/api/**', route); await until('the list to be free', () => A.page.evaluate(() => document.getElementById('trashBox').getAttribute('aria-busy') !== 'true')); }
  };
  // The batch of the restore: the one that names this chat.
  const itsBatch = q => q.method() === 'POST' && new URL(q.url()).pathname === '/api/batch' && (q.postData() || '').includes('"trash-refused"');
  const itsPlace = q => { const u = new URL(q.url()); return u.pathname === '/api/sync' && u.searchParams.get('ids') === 'trash-refused'; };
  assert.equal(await restoreSays(itsBatch, NGINX), BAD, 'the batch answered with the 502 page of nginx');
  assert.equal(await restoreSays(itsBatch, FIREWALL), 'The chat could not be restored. The Sleutel server refused this (error 403).', 'the batch refused with a 403 page');
  assert.equal(await restoreSays(itsPlace, NGINX), BAD, 'its place among the chats answered with the 502 page of nginx');
  // The fix round of note (10) (the person checker's finding): a page of 429 of a rate limit in front of the server says it
  // refuses requests for a moment and to try again, in the words of the sync line, not that it refused for good. Seen
  // failing before the cure: 'The chat could not be restored. The Sleutel server refused this (error 429).'
  const PAGE429 = { status: 429, contentType: 'text/html', body: '<html><body><h1>429 Too Many Requests</h1></body></html>' };
  const BUSY = 'The chat could not be restored. The Sleutel server is refusing requests for a moment (error 429). Try again in a moment.';
  assert.equal(await restoreSays(itsBatch, PAGE429), BUSY, 'the batch answered with a page of 429');
  assert.equal(await restoreSays(itsPlace, PAGE429), BUSY, 'its place among the chats answered with a page of 429');
  // No answer at all, as today.
  assert.equal(await restoreSays(itsBatch, null), 'The chat could not be restored. The Sleutel server could not be reached. Try again in a moment.', 'the batch got no answer');
  assert.equal(await holds(A, 'trash-refused'), false, 'nothing came back');
  // Once the server answers, Restore brings it back.
  await clearToast(A);
  await rowOf(A, 'Refused back').getByRole('button', { name: 'Restore Refused back' }).click();
  await toastIs(A, /is back in your chats/);
  assert.equal(await holds(A, 'trash-refused'), true);
  await closeAll(A);
});

test('the pages logged no errors', () => {
  for (const u of [A, B, C, D]) if (u) assert.deepEqual(u.errors.filter(e => !/Failed to load resource/.test(e)), []);
});
