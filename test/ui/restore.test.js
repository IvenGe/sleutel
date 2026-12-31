'use strict';
// Settings › Data controls › Backup › Restore from backup: a backup of Download everything read back (web/app/features/
// backup.js; its rules are web/app/core/backup-file.js, tested in test/unit/backup-file.test.js). It says first what it
// will do, changes nothing before Restore, then adds by id what Sleutel does not have: chats, their attached files,
// projects and their files. A damaged or crafted backup changes nothing and says why. With a Sleutel of its own (see
// lib.js):
//   SLEUTEL_RUNNER_URL=http://127.0.0.1:18790 SLEUTEL_RUNNER_TOKEN=test node --test --test-concurrency=1 test/ui/restore.test.js
//
// The tests build on each other in this order: the first puts in the chats and the project and makes the backup the
// next ones restore again, and the last one turns encryption on and leaves it on.
//
// Seen failing before the restore (on the commit of step 1): every test waited in vain for #restoreFile, as the Backup
// section had only Download everything.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto'), fs = require('fs'), http = require('http'), zlib = require('zlib');
const { stack, open, done, sleep } = require('./lib');
const probe = require('./sync-probe');

let app, ui, page;
const asked = [];                                     // every request of the page: [method, path]
// The files of a chat go from the server only with the chat; a server with little room on its disk still takes the files
// of these tests (FILES_MIN_FREE_MB=0).
before(async () => {
  app = await stack({ env: { FILES_MIN_FREE_MB: '0' } }); ui = await open(app); page = ui.page;
  await page.route(/^http:\/\/localhost:\d+\//, r => r.abort('connectionrefused'));
  page.on('request', r => { const u = new URL(r.url()); asked.push([r.method(), u.pathname]); });
  await watchToasts(ui);
  await ui.use('anthropic', 'claude-haiku-5-5');
  await ui.sl(() => { const S = window.__sl.S; S.autoTitle = false; window.__sl.saveSettings(); });
});
after(async () => { if (ui) await ui.close(); if (app) await app.stop(); await done(); });

/* ================= what the tests share ================= */

const sha = b => crypto.createHash('sha256').update(b).digest('hex');
const seen = (what, fn, arg, ms = 20000) => page.waitForFunction(fn, arg, { timeout: ms }).catch(() => { throw new Error(`waited ${ms / 1000} s for ${what}`); });
const toastText = () => page.evaluate(() => { const t = document.getElementById('toast'); return t.classList.contains('is-on') ? (t.querySelector('.toast-text') || t).textContent : ''; });
const toast = (re, p = page) => p.waitForFunction(([s, f]) => { const t = document.getElementById('toast'); return t.classList.contains('is-on') && new RegExp(s, f).test((t.querySelector('.toast-text') || t).textContent); }, [re.source, re.flags], { timeout: 120000 })
  .catch(async () => { throw new Error(`waited in vain for the message ${re}; it says: ${await toastText()}`); });
const until = async (what, check, ms = 60000) => { const end = Date.now() + ms; for (;;) { const v = await check(); if (v) return v; if (Date.now() > end) throw new Error('waited in vain for ' + what); await sleep(200); } };
// Every message the toast shows, in the order it showed them, kept in the page (also after a reload).
async function watchToasts(u) {
  const watch = () => {
    const t = document.getElementById('toast');
    if (!t || window.__toasts) return;
    window.__toasts = [];
    new MutationObserver(() => { const s = (t.querySelector('.toast-text') || t).textContent; if (s && window.__toasts[window.__toasts.length - 1] !== s) window.__toasts.push(s); })
      .observe(t, { childList: true, characterData: true, subtree: true });
  };
  await u.ctx.addInitScript(w => { addEventListener('DOMContentLoaded', () => (0, eval)(`(${w})()`)); }, watch.toString());
  await u.page.evaluate(w => (0, eval)(`(${w})()`), watch.toString());
}
const toastsOf = (u = ui) => u.sl(() => window.__toasts || []);
// A picture the browser can draw (random pixels, stored without compression), of about w * h * 3 bytes.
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
const PHOTO = png(600, 580), DOT = png(4, 4), PDF = Buffer.from('%PDF-1.4\n% a small pdf for the restore\n%%EOF\n');
const NOTES = 'Roses need sun. Tulips need a cold winter. Ünïcödé stays as it is.';
const MEMO = '<file name="memo.docx" note="text extracted from the original file">\nThe memo says: water the ferns.\n</file>';
// A text over 256 kB, which goes to the server as it is attached: with the line that names it and its end.
const REPORT = `<file name="report.docx" note="text extracted from the original file">\n${'The report says: water the ferns daily. '.repeat(8000)}\n</file>`;
const text = t => [{ type: 'text', text: t }];
const said = t => ({ role: 'user', content: text(t) });
const reply = t => ({ role: 'assistant', content: text(t), provider: 'anthropic', model: 'claude-haiku-5-5' });
const add = (...chats) => ui.sl(list => { const sl = window.__sl; sl.app.chats.unshift(...list); sl.saveChats(); sl.renderAll(); }, chats);
// A call of the API as another client of the account makes it (server-files-move.test.js).
const direct = (method, route, body) => new Promise((ok, no) => {
  const data = method === 'GET' ? '' : JSON.stringify(body || {});
  const r = http.request({ host: '127.0.0.1', port: app.apiPort, path: '/api' + route, method, headers: { 'content-type': 'application/json', 'x-sleutel': '1', 'content-length': Buffer.byteLength(data) } }, res => {
    let b = ''; res.on('data', d => { b += d; }); res.on('end', () => { try { ok({ status: res.statusCode, json: JSON.parse(b) }); } catch { ok({ status: res.statusCode, json: null }); } });
  });
  r.on('error', no); r.end(data || undefined);
});
const round = (u = ui) => u.sl(async () => { await window.__sl.sync.pull(); await window.__sl.sync.push(); });
const settled = async (u = ui) => until('everything on the server', async () => { await round(u); return u.sl(() => /^Everything is on the server/.test(document.getElementById('syncState').textContent)); });
const serverFilesOf = async chat => ((await direct('GET', '/files')).json.files || []).filter(f => f.chat === chat);

// Download everything as a person does it (as test/ui/backup.test.js does): the zip, and its entries read in the page.
async function backup() {
  await ui.sl(() => window.__sl.openSettingsTab('data'));
  await page.click('#backupBtn');
  await page.waitForSelector('#editor[open]');
  const got = page.waitForEvent('download', { timeout: 180000 });
  await page.click('#edSave');
  const file = await got, buf = fs.readFileSync(await file.path());
  await toast(/^Backup downloaded/);
  return buf;
}
// The backup chosen in Restore from backup, as a person picks it in the file dialog: Settings › Data controls first
// (dataPage, which empties the toast unless keep), then the file.
async function dataPage({ keep = false } = {}) {
  await ui.sl(k => { window.__sl.openSettingsTab('data'); if (k) return; const t = document.getElementById('toast'); t.textContent = ''; t.classList.remove('is-on'); }, keep);
  await page.waitForSelector('#restoreFile', { state: 'attached', timeout: 10000 });
}
const pick = (buf, name = 'sleutel-backup-2026-12-26.zip', mimeType = 'application/zip') => page.setInputFiles('#restoreFile', { name, mimeType, buffer: buf });
async function choose(buf, name, mimeType) { await dataPage(); await pick(buf, name, mimeType); }
const closeSettings = () => ui.sl(() => { const d = document.getElementById('settings'); if (d.open) d.close(); });
// The summary as it shows: its title, its button, its notes, and its checkboxes with their state.
async function summary() {
  await seen('the summary', () => document.getElementById('editor').open && document.getElementById('edTitle').textContent === 'Restore from backup', null, 60000);
  return page.evaluate(() => ({ title: document.getElementById('edTitle').textContent, save: document.getElementById('edSave').textContent,
    notes: [...document.querySelectorAll('#edBody .pn-note')].filter(n => !n.closest('[hidden]')).map(n => n.textContent),
    checks: [...document.querySelectorAll('#edBody input[type=checkbox]')].map(c => [c.closest('label').textContent.trim(), c.checked]) }));
}
const restoreNow = async re => { await page.click('#edSave'); await toast(re); await seen('the summary to close', () => !document.getElementById('editor').open); };
// What the chats here say: id, title, project, and of each message who says it and, per block, its file's name or its
// text (the same reading a restore compares by), the private ones left out.
const chatsSaid = (u = ui) => u.sl(() => window.__sl.chats.filter(c => !c.private).map(c => ({ id: c.id, title: c.title, projectId: c.projectId || null,
  said: c.messages.map(m => [m.role, ...m.content.map(b => (b.fileName ? ['F', b.fileName] : b.type === 'text' ? ['T', b.text] : [b.type]))]) })).sort((a, b) => (a.id < b.id ? -1 : 1)));
// The bytes of every attached file of a chat, as the page has them (base64, or the text of a text file): those on the
// server fetched as the page fetches them to send them.
const filesOf = (id, u = ui) => u.sl(async cid => {
  const c = window.__sl.chats.find(x => x.id === cid), stored = await import('/app/core/stored.js'), out = {};
  for (const m of c.messages) for (let b of m.content) {
    if (!b.fileName) continue;
    if (b.stored) b = await stored.materialize(b);
    out[b.fileName] = b.source ? b.source.data : b.text;
  }
  return out;
}, id);
const stateHere = () => ui.sl(() => JSON.stringify({ chats: window.__sl.app.chats, projects: window.__sl.app.projects }));
const storageHere = () => ui.sl(() => JSON.stringify(Object.keys(localStorage).sort().map(k => [k, localStorage.getItem(k)])));
const writes = from => asked.slice(from).filter(([m, p]) => m !== 'GET' && /^\/api\/(batch|kb|files)\b/.test(p));
const projectText = (u = ui) => u.sl(async () => (await (await import('/app/features/kb.js')).kbFiles()).map(d => [d.name, d.text]));
const blockOf = (id, name, u = ui) => u.sl(([cid, n]) => { const c = window.__sl.chats.find(x => x.id === cid); return c ? c.messages.flatMap(m => m.content).find(b => b.fileName === n) || null : null; }, [id, name]);

let picChat = '', zip = null, said0 = null, files0 = {};
const CHATS = { dot: 'c-dot', memo: 'c-memo', plain: 'c-plain' };
const COMPARED = 'THE OTHER AI SAYS: READ THE MEMO TWICE';

test('a backup restored after Delete all chats and the delete of the project gives the same chats, files and projects, also after a reload and on a second page', async () => {
  // A chat whose picture goes to the server (over 256 kB), as it does when it is attached.
  await page.click('#newChat');
  const n = await page.locator('#chips .chip').count();
  await page.setInputFiles('#file', { name: 'photo.png', mimeType: 'image/png', buffer: PHOTO });
  await page.waitForFunction(k => document.querySelectorAll('#chips .chip').length === k, n + 1, { timeout: 60000 });
  await ui.say('say: Got the photo.'); await ui.reply(/Got the photo/);
  picChat = await ui.sl(() => window.__sl.current().id);
  await until('the photo on the server', () => ui.sl(id => { const c = window.__sl.chats.find(x => x.id === id); return !!(c && c.messages[0].content[0].stored); }, picChat));
  await ui.sl(id => { const sl = window.__sl, c = sl.chats.find(x => x.id === id); c.title = 'Server photo'; sl.saveChats(); }, picChat);
  // A chat in a project with a small picture kept in the chat itself, one with a memo and a PDF, and one of plain talk.
  const now = Date.now();
  await add({ id: CHATS.dot, title: 'Small picture', projectId: 'p-garden', pinned: false, createdAt: now, updatedAt: now,
    messages: [{ role: 'user', content: [{ type: 'image', fileName: 'dot.png', source: { type: 'base64', media_type: 'image/png', data: DOT.toString('base64') } }, ...text('A dot')] }, reply('A dot indeed.')] },
  { id: CHATS.memo, title: 'Memo and PDF', pinned: false, createdAt: now, updatedAt: now,
    messages: [{ role: 'user', content: [{ type: 'text', fileName: 'memo.docx', text: MEMO }, { type: 'document', fileName: 'plan.pdf', source: { type: 'base64', media_type: 'application/pdf', data: PDF.toString('base64') } },
      { type: 'text', fileName: 'report.docx', text: REPORT }, ...text('Read all three')] }, reply('All read.')] },
  { id: CHATS.plain, title: 'Plain talk', pinned: false, createdAt: now, updatedAt: now, labels: ['home'], messages: [said('How are the roses?'), reply('They need sun.')] });
  await ui.sl(async notes => {
    const sl = window.__sl;
    sl.projects.push({ id: 'p-garden', name: 'Garden', instructions: 'Answer as a gardener.', kb: [] }); sl.saveProjects();
    await sl.kbAdd(sl.projects.find(p => p.id === 'p-garden'), [new File([notes], 'garden notes.txt', { type: 'text/plain' })]);
  }, NOTES);
  await settled();
  said0 = await chatsSaid();
  assert.equal(said0.length, 4);
  for (const c of said0) files0[c.id] = await filesOf(c.id);
  assert.equal(files0[picChat]['photo.png'], PHOTO.toString('base64'));
  assert.equal(files0[CHATS.memo]['report.docx'], REPORT);
  zip = await backup();
  // Plain talk goes on after the backup: the version its delete leaves in the server's trash says more than the backup.
  // So does Memo and PDF, whose reply gets a Compare answer: no message more, but work the backup lacks.
  await ui.sl(([id, m, memo, other]) => {
    const sl = window.__sl, c = sl.chats.find(x => x.id === id), d = sl.chats.find(x => x.id === memo);
    c.messages.push(m); c.updatedAt = Date.now();
    d.messages[1].compare = [{ provider: 'openai', model: 'gpt-x', text: other }]; d.updatedAt = Date.now();
    sl.saveChats();
  }, [CHATS.plain, said('And the tulips?'), CHATS.memo, COMPARED]);
  await settled();

  // The project goes (its Undo over), then every chat; the server takes it all, and the photo leaves it.
  await closeSettings();
  const row = page.locator('#chatList .chat-item').filter({ has: page.locator('.chat-more[aria-label="Options for Garden"]') });
  await row.hover(); await row.locator('.chat-more').click();
  await page.getByRole('menuitem', { name: 'Delete project', exact: true }).click();
  await ui.sl(async () => (await import('/app/ui/toast.js')).endUndo());
  await ui.sl(() => window.__sl.openSettingsTab('data'));
  await page.click('#wipeBtn'); await page.waitForSelector('#confirm[open]'); await page.click('#cfYes');
  await toast(/^All chats deleted$/);
  await settled();
  await until('the photo gone from the server', async () => { await round(); return !(await serverFilesOf(picChat)).length; });
  await until('the project file gone from the server', async () => { await round(); return !((await direct('GET', '/kb')).json.docs || []).length; });
  assert.deepEqual(await ui.sl(() => [window.__sl.chats.length, window.__sl.projects.length]), [0, 0]);

  // Restore: the summary first, then everything as it was.
  await choose(zip);
  const s = await summary();
  assert.equal(s.save, 'Restore');
  assert.match(s.notes[0], /^Backup made on \d{1,2} [A-Z][a-z]+ \d{4} at \d\d:\d\d with this account\.$/);
  assert.deepEqual(s.checks, [['Chats', true], ['Projects', true]]);
  // The settings of the backup are those here (step 3 restores them; the line of step 2 that they stay out went with it).
  assert.deepEqual(s.notes.slice(1), ['4 to add.', '1 to add, with 1 file.', 'Settings: those of this backup are here already.', 'Nothing changes until you choose Restore.']);
  // The photo (over 256 kB) goes to the server from the zip as its chat comes in, and the chat holds its reference: its
  // bytes are never in the chats, so neither in this browser's storage nor in what goes to the server (with the files of
  // a large backup in the chats as base64, the tab held them all at once until the queue had moved each). Seen failing
  // before the cure (ad90cc0): the photo came in attached, and this browser kept its bytes.
  const snip = PHOTO.toString('base64').slice(40000, 40200);
  let sentBytes = false;
  const sends = r => { if (r.method() !== 'GET' && (r.postData() || '').includes(snip)) sentBytes = true; };
  page.on('request', sends);
  await ui.sl(s => {
    window.__keptPhoto = false; window.__setItem = Storage.prototype.setItem;
    Storage.prototype.setItem = function (k, v) { if (String(v).includes(s)) window.__keptPhoto = true; return window.__setItem.call(this, k, v); };
  }, snip);
  try {
    await restoreNow(/^Restored: 4 chats added, 1 project\.$/);
    const ref = await blockOf(picChat, 'photo.png');
    assert.ok(ref.stored && !ref.source, 'the photo comes in as its reference');
    assert.ok((await serverFilesOf(picChat)).some(f => f.fid === ref.stored.fid), 'its file is on the server');
    // The report too, as the queue of attached files puts a text there: the whole text of its block, so that it comes
    // back with the line that names it (its note says it is the text of an office file) and its end. Seen failing before
    // the cure (b427eb5): the server held only what is between them, and the chat gave back the report without them.
    const report = await blockOf(CHATS.memo, 'report.docx');
    assert.ok(report.stored && report.stored.how === 'text extracted from the original file', 'the report comes in as its reference, with its note');
    assert.equal(report.stored.size, Buffer.byteLength(REPORT), 'the whole text went up');
    assert.ok((await serverFilesOf(CHATS.memo)).some(f => f.fid === report.stored.fid), 'its file is on the server');
    await settled();
  } finally { await ui.sl(() => { Storage.prototype.setItem = window.__setItem; }); page.off('request', sends); }
  assert.equal(await ui.sl(() => window.__keptPhoto), false, "this browser never kept the photo's bytes");
  assert.equal(sentBytes, false, "the photo's bytes never went to the server in a chat");
  assert.deepEqual(await chatsSaid(), said0, 'every chat says what it said');
  for (const c of said0) assert.deepEqual(await filesOf(c.id), files0[c.id], `the files of ${c.title}`);
  assert.deepEqual(await ui.sl(() => window.__sl.projects.map(p => [p.id, p.name, p.instructions, p.kb.map(d => d.name)])), [['p-garden', 'Garden', 'Answer as a gardener.', ['garden notes.txt']]]);
  assert.deepEqual(await projectText(), [['garden notes.txt', NOTES]]);
  // The photo goes to the server again, as a file attached here does.
  await until('the photo on the server again', async () => !!(await blockOf(picChat, 'photo.png')).stored && (await serverFilesOf(picChat)).length > 0, 120000);
  await settled();
  for (const id of said0.map(c => c.id)) assert.ok(await probe.chatOnServer(app, id), `${id} on the server`);
  // The server kept their ids as deleted: they came back through their tombstones, which is no delete on another device.
  const told = await toastsOf();
  assert.ok(told.some(t => /^Restored: /.test(t)), told.join(' | '));
  assert.ok(told.includes('Restoring your backup: 2 of 2 files put on the Sleutel server…'), 'how far it is, while files go to the server: ' + told.join(' | '));
  for (const t of told) assert.doesNotMatch(t, /deleted on another device/, t);
  // The server kept the deleted chats in its trash (Deleted chats). Of the chats back on their ids, an entry that says
  // nothing the chat does not goes from it, as after a Restore in Deleted chats: listed next to the chat, its Restore there
  // made a second one, whose files had gone with the delete. Plain talk's says more (its message after the backup), and
  // Memo and PDF's holds its Compare answer: they stay, the way back to that work. Seen failing before the cure (1e2e748):
  // Deleted chats listed all four; and at b028799 Memo and PDF's entry went too, the only copy of its Compare answer.
  const inTrash = async () => ((await direct('GET', '/v2/trash')).json.items || []).map(e => e.id).filter(id => said0.some(c => c.id === id)).sort();
  const keeps = [CHATS.memo, CHATS.plain].sort();
  await until('the trash without the chats that are back', async () => JSON.stringify(await inTrash()) === JSON.stringify(keeps), 90000);
  assert.deepEqual(await inTrash(), keeps);
  const kept = (await direct('POST', '/v2/trash/fetch', { tids: ((await direct('GET', '/v2/trash')).json.items || []).map(e => e.tid) })).json;
  assert.ok(JSON.stringify(kept).includes(COMPARED), 'the Compare answer made after the backup is in Deleted chats');
  await ui.sl(() => window.__sl.openSettingsTab('data'));
  await page.click('#trashShow');
  await page.waitForSelector('#panel[open] #trashBox[data-state="ready"]', { timeout: 30000 });
  assert.deepEqual((await page.evaluate(() => [...document.querySelectorAll('#trashBox .pn-row')].filter(r => !r.hidden).map(r => r.querySelector('.pn-main > b').textContent))).sort(), ['Memo and PDF', 'Plain talk']);
  await ui.sl(() => { for (const d of document.querySelectorAll('dialog[open]')) d.close(); });

  // After a reload, and on another device of the account.
  await ui.reload();
  assert.deepEqual(await chatsSaid(), said0, 'after a reload');
  for (const c of said0) assert.deepEqual(await filesOf(c.id), files0[c.id], `the files of ${c.title} after a reload`);
  const two = await open(app);
  try {
    await watchToasts(two);
    await until('the chats on the second page', async () => { await round(two); return (await chatsSaid(two)).length === 4; });
    assert.deepEqual(await chatsSaid(two), said0, 'on a second page');
    for (const c of said0) assert.deepEqual(await filesOf(c.id, two), files0[c.id], `the files of ${c.title} on a second page`);
    assert.deepEqual(await projectText(two), [['garden notes.txt', NOTES]]);
    for (const t of [...await toastsOf(), ...await toastsOf(two)]) assert.doesNotMatch(t, /deleted on another device/, t);
  } finally { await two.close(); }
});

test('nothing changes before Restore: the summary says what it would do, and Cancel leaves everything as it was', async () => {
  // A chat deleted here (the server has the delete): the backup has one to add.
  await ui.sl(id => { const sl = window.__sl; sl.sync.deleted([id]); sl.saveChats(); sl.renderAll(); }, CHATS.memo);
  await settled();
  assert.ok((await probe.serverCopy(app)).deleted.some(([id]) => id === CHATS.memo));
  await dataPage();
  const state = await stateHere(), stored = await storageHere(), from = asked.length;
  await pick(zip);
  const s = await summary();
  assert.deepEqual(s.checks, [['Chats', true]]);
  assert.deepEqual(s.notes.slice(1), ['1 to add, 3 already here.', 'Projects: 1 is here already.', 'Settings: those of this backup are here already.',
    'Nothing changes until you choose Restore.']);
  assert.equal(await stateHere(), state, 'reading changed nothing');
  await page.click('#edCancel');
  await seen('the summary to close', () => !document.getElementById('editor').open);
  await sleep(1500);
  assert.equal(await stateHere(), state, 'the chats and projects are as they were');
  assert.equal(await storageHere(), stored, 'this browser keeps what it kept');
  assert.deepEqual(writes(from), [], 'nothing was sent');
  assert.equal(await toastText(), '', 'no message');
});

test('restore over newer data: a chat with a message more stays, one with fewer is brought up to date, one that went apart comes back as a copy', async () => {
  await ui.sl(([pic, dot, plain]) => {
    const sl = window.__sl, of = id => sl.chats.find(c => c.id === id);
    of(pic).messages.push({ role: 'user', content: [{ type: 'text', text: 'One more here' }] });
    of(dot).messages = of(dot).messages.slice(0, 1);
    of(plain).messages[1] = { ...of(plain).messages[1], content: [{ type: 'text', text: 'They need shade, after all.' }] };
    sl.saveChats(); sl.renderAll();
  }, [picChat, CHATS.dot, CHATS.plain]);
  await settled();
  const before = await chatsSaid();
  await choose(zip);
  const s = await summary();
  assert.deepEqual(s.notes.slice(1, 3), ['2 to add, 1 to bring up to date, 1 already here. 1 comes back as a copy, as it went apart from the chat here.', 'Projects: 1 is here already.']);
  await restoreNow(/^Restored: 2 chats added, 1 brought up to date\.$/);
  const now = await chatsSaid(), by = id => now.find(c => c.id === id), was = id => before.find(c => c.id === id), backed = id => said0.find(c => c.id === id);
  assert.deepEqual(by(picChat), was(picChat), 'the chat with a message more is as it is here');
  assert.deepEqual(by(CHATS.dot), backed(CHATS.dot), 'the chat with fewer has the messages of the backup');
  assert.deepEqual(await filesOf(CHATS.dot), files0[CHATS.dot]);
  assert.deepEqual(by(CHATS.plain), was(CHATS.plain), 'the chat that went apart is as it is here');
  const copy = now.filter(c => c.title === 'Plain talk (from backup)');
  assert.equal(copy.length, 1, 'and comes back as a copy');
  assert.notEqual(copy[0].id, CHATS.plain);
  assert.deepEqual(copy[0].said, backed(CHATS.plain).said);
  assert.deepEqual(by(CHATS.memo), backed(CHATS.memo), 'the chat deleted here comes back');
  assert.deepEqual(await filesOf(CHATS.memo), files0[CHATS.memo]);
  await settled();
  // The same backup restored again: its copy is here, so nothing comes in twice. Seen failing before the cure (ad90cc0):
  // the summary offered Plain talk as a copy once more.
  await choose(zip);
  await toast(/^Everything in this backup is here already\.$/);
  assert.equal(await page.evaluate(() => document.getElementById('editor').open), false, 'no summary');
  assert.equal((await chatsSaid()).filter(c => c.title === 'Plain talk (from backup)').length, 1, 'one copy');
});

test('a chat whose delete still waits for its Undo comes back as a copy, and the deleted one stays deleted', async () => {
  const fresh = await backup();
  await ui.sl(() => { const S = window.__sl.S; S.look = { ...(S.look || {}), popups: 'stay' }; window.__sl.saveSettings(); });     // Undo shows until it is used
  try {
    await closeSettings();
    const row = page.locator('#chatList .chat-item').filter({ has: page.locator('.chat-more[aria-label="Options for Memo and PDF"]') });
    await row.hover(); await row.locator('.chat-more').click();
    await page.getByRole('menuitem', { name: 'Delete', exact: true }).click();
    await page.waitForFunction(() => { const t = document.querySelector('#toast .toast-text'); return !!t && t.textContent === 'Chat deleted' && !!document.querySelector('#toast .toast-undo'); });
    await dataPage({ keep: true });
    await pick(fresh);
    const s = await summary();
    assert.ok(await page.evaluate(() => !!document.querySelector('#toast .toast-undo')), 'the Undo still shows: no message came in between');
    assert.deepEqual(s.notes.slice(1, 3), ['1 to add, 4 already here. 1 comes back as a copy, as its delete has not reached the server yet.', 'Projects: 1 is here already.']);
    await restoreNow(/^Restored: 1 chat added\.$/);
  } finally { await ui.sl(() => { const S = window.__sl.S; delete S.look.popups; window.__sl.saveSettings(); }); }
  const now = await chatsSaid();
  assert.ok(!now.some(c => c.id === CHATS.memo), 'the deleted chat is not back');
  const copy = now.filter(c => c.title === 'Memo and PDF (from backup)');
  assert.equal(copy.length, 1);
  assert.deepEqual(copy[0].said, said0.find(c => c.id === CHATS.memo).said);
  assert.deepEqual(await filesOf(copy[0].id), files0[CHATS.memo]);
  await settled();
  const server = await probe.serverCopy(app);
  assert.ok(server.deleted.some(([id]) => id === CHATS.memo), 'deleted on the server');
  assert.ok(!server.chats.some(c => c.id === CHATS.memo));
  assert.ok(await probe.chatOnServer(app, copy[0].id), 'the copy is on the server');
  // Restored again once the server has the delete: the copy is here, so the deleted chat does not come back next to it.
  // Seen failing before the cure (ad90cc0): the summary offered it to add, on its own id.
  await choose(fresh);
  await toast(/^Everything in this backup is here already\.$/);
  assert.ok(!(await chatsSaid()).some(c => c.id === CHATS.memo), 'the deleted chat is not back');
});

// Delete project from the menu of its row at the side, as a person does it; its Undo shows.
async function deleteProject() {
  await closeSettings();
  const row = page.locator('#chatList .chat-item').filter({ has: page.locator('.chat-more[aria-label="Options for Garden"]') });
  await row.hover(); await row.locator('.chat-more').click();
  await page.getByRole('menuitem', { name: 'Delete project', exact: true }).click();
  await page.waitForFunction(() => { const t = document.querySelector('#toast .toast-text'); return !!t && t.textContent === 'Project deleted' && !!document.querySelector('#toast .toast-undo'); });
}
const kbOnServer = async () => ((await direct('GET', '/kb')).json.docs || []).map(d => (typeof d === 'string' ? d : d.id));
const projectOf = (id, u = ui) => chatsSaid(u).then(list => (list.find(c => c.id === id) || {}).projectId);

// The delete of a project takes its chats out of it; a restore that brings the project back puts them in it again (only
// a project the restore adds: a chat taken out of a project that is still here stays out). Seen failing before the cure
// (ad90cc0): the summary said 'Chats: 4 are here already.', and Small picture stayed in no project.
test('a project deleted long before the restore comes back with its file, and its chats go back in it', async () => {
  const fileId = await ui.sl(() => window.__sl.projects.find(p => p.id === 'p-garden').kb[0].id);
  await deleteProject();
  await ui.sl(async () => (await import('/app/ui/toast.js')).endUndo());
  await settled();
  await until('the project file gone from the server', async () => { await round(); return !(await kbOnServer()).length; });
  assert.equal(await projectOf(CHATS.dot), null, 'its chat is in no project');
  await choose(zip);
  const s = await summary();
  assert.deepEqual(s.checks, [['Chats', true], ['Projects', true]]);
  assert.deepEqual(s.notes.slice(1, 3), ['1 to bring up to date, 3 already here.', '1 to add, with 1 file.']);
  await restoreNow(/^Restored: 1 brought up to date, 1 project\.$/);
  assert.equal(await projectOf(CHATS.dot), 'p-garden', 'its chat is in it again');
  assert.deepEqual(await projectText(), [['garden notes.txt', NOTES]]);
  await settled();
  assert.deepEqual(await kbOnServer(), [fileId], 'its file is on the server again');
});

// A delete whose Undo still shows is made as the restore begins (ui/toast.js endUndo); what the delete of a project takes
// along is decided after the round of sync that it asks for (features/projects.js). Seen failing before the cure
// (ad90cc0): the summary said '1 is being answered now and stays as it is.' of its chat, which is held only for the
// Undo; and the file of the project was gone from the server after the restore, as the delete decided while the file of
// the restore was on its way, and sent its DELETE after the restore's PUT.
test('a project deleted with its Undo still showing, then restored: its file stays on the server, and its chat goes back in it', async () => {
  const fileId = await ui.sl(() => window.__sl.projects.find(p => p.id === 'p-garden').kb[0].id);
  // As on a slow connection, where the two cross: the restore's PUT of the file waits until the delete sends its DELETE
  // (10 seconds at most), and that DELETE until the PUT has its answer.
  const kbRoute = /\/api\/kb\/[^/?]+$/, log = [];
  let putHeld = false, deleteSeen, putDone;
  const seenD = new Promise(r => { deleteSeen = r; }), doneP = new Promise(r => { putDone = r; });
  await page.route(kbRoute, async r => {
    const m = r.request().method();
    log.push(m);
    if (m === 'PUT') { putHeld = true; await Promise.race([seenD, sleep(10000)]); await r.fulfill({ response: await r.fetch() }); putDone(); return; }
    if (m === 'DELETE') { deleteSeen(); if (putHeld) await Promise.race([doneP, sleep(10000)]); }
    await r.continue();
  });
  await ui.sl(() => { const S = window.__sl.S; S.look = { ...(S.look || {}), popups: 'stay' }; window.__sl.saveSettings(); });     // Undo shows until it is used
  try {
    await deleteProject();
    await dataPage({ keep: true });
    await pick(zip);
    const s = await summary();
    assert.ok(await page.evaluate(() => !!document.querySelector('#toast .toast-undo')), 'the Undo still shows');
    assert.deepEqual(s.notes.slice(1, 3), ['1 to bring up to date, 3 already here.', '1 to add, with 1 file.']);
    await restoreNow(/^Restored: 1 brought up to date, 1 project\.$/);
    await sleep(3000);
  } finally {
    await ui.sl(() => { const S = window.__sl.S; delete S.look.popups; window.__sl.saveSettings(); });
    await page.unroute(kbRoute);
  }
  await settled(); await sleep(1500); await settled();
  assert.deepEqual(await kbOnServer(), [fileId], `its file is on the server (asked: ${log.join(', ')})`);
  assert.equal(await projectOf(CHATS.dot), 'p-garden', 'its chat is in it again');
  const two = await open(app);
  try {
    await until('the project on a second page', async () => { await round(two); return (await projectOf(CHATS.dot, two)) === 'p-garden'; });
    assert.deepEqual(await projectText(two), [['garden notes.txt', NOTES]], 'and its file on a second page');
  } finally { await two.close(); }
});

// A delete of a project file decided while the restore brings that file back under its id (as when the round after the
// delete of its project ends just then, on a slow connection) waits in the file's turn for the restore's upload, and is
// not sent once the project lists the file again. Seen failing before: the DELETE went after the PUT of the restore, and
// the file the project lists was gone from the server, kept on this device only.
test('a delete of a project file decided while the restore brings it back is not sent once the project lists it again', async () => {
  const fileId = await ui.sl(() => window.__sl.projects.find(p => p.id === 'p-garden').kb[0].id);
  await deleteProject();
  await ui.sl(async () => (await import('/app/ui/toast.js')).endUndo());
  await settled();
  await until('the project file gone from the server', async () => { await round(); return !(await kbOnServer()).length; });
  const kbRoute = /\/api\/kb\/[^/?]+$/, log = [];
  let letGo, putSeen;
  const go = new Promise(r => { letGo = r; }), seenPut = new Promise(r => { putSeen = r; });
  await page.route(kbRoute, async r => {
    const m = r.request().method();
    log.push(m);
    if (m === 'PUT') { putSeen(); await go; }
    await r.continue();
  });
  try {
    await choose(zip);
    await summary();
    const restored = restoreNow(/^Restored: /);
    await seenPut;
    await ui.sl(id => { import('/app/features/kb.js').then(kb => { kb.kbForget(id); }); }, fileId);
    await sleep(500);
    letGo();
    await restored;
    await sleep(1500);
  } finally { letGo(); await page.unroute(kbRoute); }
  await settled(); await sleep(1000); await settled();
  assert.deepEqual(log, ['PUT'], 'the restore sent its file, and no delete of it was sent');
  assert.deepEqual(await kbOnServer(), [fileId], 'the file is on the server');
  assert.equal(await projectOf(CHATS.dot), 'p-garden', 'its chat is in it again');
  assert.deepEqual(await projectText(), [['garden notes.txt', NOTES]], 'and its text here');
});

// A backup made by hand in the page, as a person who wants to harm could make one: parts with the sizes and sha-256 the
// manifest names (lie: a name whose sha is said wrong), files by path.
const crafted = spec => page.evaluate(async ({ manifest = {}, chats, files = {} }) => {
  const z = new window.JSZip(), enc = s => new TextEncoder().encode(s);
  const hex = async b => [...new Uint8Array(await crypto.subtle.digest('SHA-256', b))].map(x => x.toString(16).padStart(2, '0')).join('');
  const parts = {};
  if (chats) parts['chats.json'] = enc(JSON.stringify({ app: 'sleutel', kind: 'backup-chats', version: 2, exportedAt: new Date().toISOString(), projects: [], chats }));
  const sums = {};
  for (const [name, b] of Object.entries(parts)) { z.file(name, b, { createFolders: false }); sums[name] = { size: b.length, sha: await hex(b) }; }
  for (const [p, b64] of Object.entries(files)) z.file(p, b64, { base64: true, createFolders: false });
  z.file('manifest.json', JSON.stringify({ app: 'sleutel', kind: 'backup', version: 1, madeAt: Date.now(), account: '', counts: {}, sealed: false, parts: sums, missing: [], ...manifest }), { createFolders: false });
  return z.generateAsync({ type: 'base64', compression: 'DEFLATE' });
}, spec).then(b => Buffer.from(b, 'base64'));
const lineOf = (name, path, bytes, over = {}) => ({ type: 'text', fileName: name, text: `<file name="x" type="image/png" size="1 kB">[This is a binary file. It is in the Sleutel backup it came from, as ${path}.]</file>`,
  inBackup: { path, kind: 'image', media_type: 'image/png', size: bytes.length, sha: sha(bytes), ...over } });

test('a damaged or crafted backup changes nothing and says why', async () => {
  const state = await stateHere(), from = asked.length;
  const refused = async (buf, name, words) => {
    await choose(buf, name, name.endsWith('.json') ? 'application/json' : 'application/zip');
    await toast(new RegExp('^' + words.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '$'));
    assert.equal(await page.evaluate(() => document.getElementById('editor').open), false, `${name}: no summary`);
    assert.equal(await stateHere(), state, `${name}: nothing changed`);
  };
  // Cut off: no end to the zip.
  await refused(zip.subarray(0, zip.length - 200), 'cut.zip', 'This file is not a Sleutel backup, or it is damaged, so nothing was restored.');
  // One byte changed in the data of chats.json.
  const local = Buffer.from([0x50, 0x4b, 0x03, 0x04]);
  let at = -1;
  for (let i = zip.indexOf(local); i >= 0; i = zip.indexOf(local, i + 4)) if (zip.toString('latin1', i + 30, i + 30 + zip.readUInt16LE(i + 26)) === 'chats.json') { at = i; break; }
  assert.ok(at >= 0, 'chats.json in the zip');
  const broken = Buffer.from(zip), data = at + 30 + zip.readUInt16LE(at + 26) + zip.readUInt16LE(at + 28);
  broken[data + Math.min(40, zip.readUInt32LE(at + 18) >> 1)] ^= 0x5a;
  await refused(broken, 'changed.zip', 'This backup is damaged (chats.json), so nothing was restored.');
  // An end record that says 60,000 entries.
  const many = Buffer.from(zip), end = many.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  many.writeUInt16LE(60000, end + 8); many.writeUInt16LE(60000, end + 10);
  await refused(many, 'many.zip', 'This backup holds more files than Sleutel reads, so nothing was restored.');
  // A file of chats, and a backup of a newer Sleutel.
  await refused(Buffer.from(JSON.stringify({ app: 'sleutel', version: 2, chats: [] })), 'sleutel-chats-2026-12-26.json', 'This is a file of chats: use Import under Your chats.');
  await refused(await crafted({ manifest: { version: 2 }, chats: [] }), 'newer.zip', 'This backup was made by a newer Sleutel (version 2). Update Sleutel, then restore it.');
  assert.deepEqual(writes(from), [], 'nothing was sent');

  // A crafted backup: a path that leaves its folder, a picture of a type the page does not show, bytes shorter than said,
  // a byte changed in a picture, names that are markup. Only what the page could have attached comes in.
  const other = Buffer.from(DOT); other[20] ^= 1;
  const hostile = '<img src=x onerror=window.__hit=1>';
  const chat = { id: 'c-crafted', title: hostile, updatedAt: Date.now(), messages: [{ role: 'user', content: [
    lineOf('good.png', 'files/crafted-c/1-good.png', DOT),
    lineOf('up.png', 'files/../../x', DOT),
    lineOf(`pic${hostile}.svg`, 'files/crafted-c/3-pic.svg', DOT, { media_type: 'image/svg+xml' }),
    lineOf('short.png', 'files/crafted-c/4-short.png', Buffer.concat([DOT, Buffer.alloc(10)])),
    lineOf('changed.png', 'files/crafted-c/5-changed.png', DOT),
    { type: 'text', text: 'Look at these' }] }, reply('Fine.')] };
  const buf = await crafted({ chats: [chat], files: { 'files/crafted-c/1-good.png': DOT.toString('base64'), 'files/crafted-c/3-pic.svg': DOT.toString('base64'),
    'files/crafted-c/4-short.png': DOT.toString('base64'), 'files/crafted-c/5-changed.png': other.toString('base64') } });
  await choose(buf, 'crafted.zip');
  const s = await summary();
  assert.match(s.notes[0], /with another account, or without one\.$/);
  assert.deepEqual(s.notes.slice(1), ['1 to add.', `2 attached files are not in this backup: up.png and pic${hostile}.svg. Their chats keep their names.`, 'Nothing changes until you choose Restore.']);
  assert.equal(await stateHere(), state, 'nothing changed before Restore');
  await restoreNow(/^Restored: 1 chat added\. 4 files were not in the backup: up\.png, pic<img src=x onerror=window\.__hit=1>\.svg, short\.png and 1 more\.$/);
  const got = await ui.sl(() => window.__sl.chats.find(c => c.id === 'c-crafted'));
  assert.equal(got.title, hostile, 'the title as it was, as text');
  const [good, ...gone] = got.messages[0].content;
  assert.deepEqual([good.type, good.source.media_type, good.source.data], ['image', 'image/png', DOT.toString('base64')]);
  for (const b of gone.slice(0, 4)) {
    assert.match(b.text, /^<file [^>]*>\[This is a binary file\. It was not in the backup this chat was restored from\.\]<\/file>$/, b.fileName);
    assert.ok(!b.inBackup && !b.source, b.fileName);
  }
  await ui.sl(() => window.__sl.openChat('c-crafted'));
  await sleep(800);
  assert.equal(await page.evaluate(() => window.__hit), undefined, 'no markup of the backup ran');
  assert.equal(await page.evaluate(() => document.querySelectorAll('img[src="x"]').length), 0, 'and no picture was made of it');
});

test('with sync on, Restore waits for the first pull of the page', async () => {
  const held = [], door = /\/api\/sync(\?|$)/;
  await page.route(door, r => { held.push(r); });
  try {
    await page.reload();
    await page.waitForFunction(() => !!(window.__sl && window.__sl.openSettingsTab));
    assert.equal(await ui.sl(() => window.__sl.sync.fresh()), false, 'no pull yet');
    const state = await stateHere(), from = asked.length;
    await choose(zip);
    await toast(/^Sleutel has not got your chats from the server yet\. Restore once it has\.$/);
    assert.equal(await page.evaluate(() => document.getElementById('editor').open), false, 'no summary');
    assert.equal(await stateHere(), state);
    assert.deepEqual(writes(from), []);
  } finally {
    await page.unroute(door);
    for (const r of held.splice(0)) await r.continue().catch(() => {});
  }
  await ui.ready();
  await watchToasts(ui);
});

test('a lock while the summary is open closes it, and nothing is restored', async () => {
  const PASS = 'correct horse battery';
  await ui.sl(() => window.__sl.openSettingsTab('security'));
  await page.locator('#lockRow button', { hasText: 'Encrypt with a passphrase' }).click();
  await page.waitForSelector('#editor[open]');
  await ui.sl(() => { document.getElementById('toast').textContent = ''; });
  await page.fill('#ed-p1', PASS); await page.fill('#ed-p2', PASS); await page.click('#edSave');
  // The chats deleted before are in the server's trash, readable: the page asks first whether that goes.
  await page.waitForFunction(() => document.getElementById('confirm').open || document.getElementById('toast').textContent === 'Encryption is on');
  if (await page.evaluate(() => document.getElementById('confirm').open)) await page.click('#cfYes');
  await page.waitForFunction(() => document.getElementById('toast').textContent === 'Encryption is on');
  await settled();
  // A chat to restore: deleted here, the server has the delete. One that has no copy here (the copy of Plain talk, made
  // by the restore over newer data, is that chat to a restore of the same backup).
  await ui.sl(id => { const sl = window.__sl; sl.sync.deleted([id]); sl.saveChats(); sl.renderAll(); }, CHATS.dot);
  await settled();
  const before = await chatsSaid();
  await ui.sl(() => { window.__sl.openSettingsTab('security'); window.__lockBtn = document.getElementById('lockNow'); });
  await choose(zip);
  const s = await summary();
  assert.match(s.notes[1], /^\d+ to add\b/);
  const from = asked.length;
  // Locked while the summary waits (the lock when idle, or Lock now from the row of Security as it was drawn).
  await ui.sl(() => window.__lockBtn.click());
  await page.waitForSelector('#unlock[open]');
  assert.equal(await page.evaluate(() => document.getElementById('editor').open), false, 'the summary closed with the lock');
  await page.fill('#ulPass', PASS); await page.click('#ulGo');
  await page.waitForFunction(() => !document.getElementById('unlock').open && !!window.__sl.app.vaultKey, null, { timeout: 15000 });
  await settled();
  assert.deepEqual(await chatsSaid(), before, 'nothing was restored');
  assert.deepEqual(writes(from), [], 'nothing was sent');
  assert.ok(!(await toastsOf()).some(t => /^Restored/.test(t)));
});
