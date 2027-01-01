'use strict';
// The large attachments a page kept in the chat before files went to the Sleutel server move there (web/app/core/stored.js
// moveFiles): one file at a time, the chat saved after each, so that this browser keeps references only. A reload in the
// middle goes on with the same file, because a block keeps its upload under way (fid, part, size, key) from before its
// first part: the next page load also swaps in a file that went up whole before the chat took its reference, and removes
// one that cannot be finished. Nothing moves for a private chat, while Sleutel is locked, or without the store.
// Settings › Storage shows what the server keeps. With a Sleutel of its own (see lib.js):
//   SLEUTEL_RUNNER_URL=http://127.0.0.1:18790 SLEUTEL_RUNNER_TOKEN=test node --test test/ui/server-files-move.test.js
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto'), fs = require('fs'), http = require('http'), path = require('path'), zlib = require('zlib');
const { stack, open, done, sleep } = require('./lib');
const probe = require('./sync-probe');

let app, ui, page;
const seen = [];                                     // every request of the page to /api/files: [method, path]
// The server keeps the files of a deleted chat for a week (FILES_GRACE_DAYS=7), so that Storage has a date to show.
before(async () => {
  app = await stack({ env: { FILES_MIN_FREE_MB: '0', FILES_GRACE_DAYS: '7' } }); ui = await open(app, { context: { locale: 'en-GB' } }); page = ui.page;
  await page.route(/^http:\/\/localhost:\d+\//, r => r.abort('connectionrefused'));
  watch(page, seen);
  await ui.use('anthropic', 'claude-haiku-5-5');
  await ui.sl(() => { const S = window.__sl.S; S.autoTitle = false; window.__sl.saveSettings(); });
});
after(async () => { if (ui) await ui.close(); if (app) await app.stop(); await done(); });
const watch = (p, list) => p.on('request', r => { const u = new URL(r.url()); if (u.pathname.startsWith('/api/files')) list.push([r.method(), u.pathname]); });

// A picture the browser can draw (random pixels, stored without compression): about 0.9 MB at 560 x 540.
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
const DAY = 86400e3, MB = 1024 * 1024;
const until = async (what, check, ms = 30000) => { const end = Date.now() + ms; for (;;) { const v = await check(); if (v) return v; if (Date.now() > end) throw new Error('waited in vain for ' + what); await sleep(150); } };
const sent = () => app.model.requests.filter(r => r.body && r.body.stream);
const imagesIn = r => r.body.messages.flatMap(m => Array.isArray(m.content) ? m.content : []).filter(b => b.type === 'image').map(b => b.source.data);
async function attach(p, files) { const n = await p.locator('#chips .chip').count(); await p.setInputFiles('#file', files); await p.waitForFunction(k => document.querySelectorAll('#chips .chip').length === k, n + [].concat(files).length, { timeout: 60000 }); }
async function newChat(p = page) { await p.waitForSelector('#send[aria-label="Send message"]'); await p.click('#newChat'); }
const chatId = (p = page) => p.evaluate(() => window.__sl.current().id);
const openChat = (p, id) => p.evaluate(id => window.__sl.openChat(id), id);
// The attachments of a chat in this page, in the order of its messages: what each is now.
const filesIn = (p, id) => p.evaluate(id => {
  const c = window.__sl.chats.find(x => x.id === id);
  return c ? c.messages.flatMap(m => Array.isArray(m.content) ? m.content : []).filter(b => b.fileName)
    .map(b => ({ name: b.fileName, stored: b.stored || null, inline: !!b.source, text: b.text || '', upload: b.upload || null })) : null;
}, id);
// The API, asked straight (the test stack signs everybody in as the account of the test).
const direct = (method, route) => new Promise((ok, no) => {
  const r = http.request({ host: '127.0.0.1', port: app.apiPort, path: '/api' + route, method, headers: { 'content-type': 'application/json', 'x-sleutel': '1' } }, res => {
    let b = ''; res.on('data', d => { b += d; }); res.on('end', () => { try { ok({ status: res.statusCode, json: JSON.parse(b) }); } catch { ok({ status: res.statusCode, json: null }); } });
  });
  r.on('error', no); r.end(method === 'GET' ? undefined : '{}');
});
const filesOf = async id => ((await direct('GET', '/files' + (id ? '?chat=' + id : ''))).json || { files: [] }).files;
const statusOf = async (chat, fid) => (await direct('GET', `/files/${chat}/${fid}`)).status;
// The data folder of the account: the chats as the server keeps them, and the meta of a file.
const userDir = () => { const u = path.join(app.dataDir, 'users'); return fs.readdirSync(u).map(d => path.join(u, d)).find(d => fs.existsSync(path.join(d, 'chats'))); };
const serverChat = id => { try { return fs.readFileSync(path.join(userDir(), 'chats', id + '.json'), 'utf8'); } catch { return ''; } };
// All this browser keeps for the site, in characters (as Settings › Storage counts it).
const localSize = p => p.evaluate(() => { let n = 0; for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i); n += k.length + (localStorage.getItem(k) || '').length; } return n; });
// Settings › Storage, and what its section 'On the server' shows.
const storage = () => ui.sl(() => window.__sl.openSettingsTab('storage'));
const SERVER = '#setStorage section:has(> .set-section-head #ss-storServer)';
const serverRows = () => page.evaluate(sel => [...document.querySelectorAll(`${sel} .set-row`)].map(r => [r.querySelector('.set-row-name').textContent,
  (r.querySelector('.set-row-desc') || {}).textContent || '', (r.querySelector('.key-status') || {}).textContent || '']), SERVER);
const serverList = () => page.evaluate(sel => [...document.querySelectorAll(`${sel} .pn-row`)].filter(r => !r.hidden)
  .map(r => [r.querySelector('.pn-main > b').textContent, (r.querySelector('.pn-main > span') || {}).textContent || '']), SERVER);
const closeSettings = async () => { await page.keyboard.press('Escape'); await page.waitForFunction(() => !document.getElementById('settings').open); };
async function question() {
  await page.waitForSelector('#confirm[open]');
  return page.evaluate(() => ({ title: document.getElementById('cfTitle').textContent, text: document.getElementById('cfText').textContent, yes: document.getElementById('cfYes').textContent }));
}
const answer = async yes => { await page.click(yes ? '#cfYes' : '#cfNo'); await page.waitForFunction(() => !document.getElementById('confirm').open); };
const size = n => n >= MB / 10 ? `${(n / MB).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`;     // as features/storage-page.js writes it
const day = t => new Date(t).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', ...(new Date(t).getFullYear() !== new Date().getFullYear() ? { year: 'numeric' } : {}) });

// A chat as a page from before the server kept files made it: its pictures in it as base64, without any id of an upload.
const T0 = Date.UTC(2026, 10, 3, 12);
const picture = (name, buf) => ({ type: 'image', fileName: name, source: { type: 'base64', media_type: 'image/png', data: buf.toString('base64') } });
const reply = text => ({ role: 'assistant', content: [{ type: 'text', text }], provider: 'anthropic', model: 'claude-haiku-5-5' });
const oldChat = (id, title, pics, extra = {}) => ({ id, title, pinned: false, createdAt: T0, updatedAt: T0, ...extra, messages: [
  { role: 'user', content: [...pics.slice(0, 2).map((b, i) => picture(`p${i + 1}.png`, b)), { type: 'text', text: 'Two pictures.' }] }, reply('Two pictures seen.'),
  ...(pics.length > 2 ? [{ role: 'user', content: [picture('p3.png', pics[2]), { type: 'text', text: 'And a third.' }] }, reply('A third seen.')] : [])] });
// The chat among those of the page, saved and on the server, as an older page left it.
const put = (u, c) => u.sl(async c => { const sl = window.__sl; sl.app.chats.push(c); sl.saveChats(); sl.renderAll(); await sl.sync.push(); }, c);

const PICS = [png(560, 540), png(560, 540), png(560, 540)], B64S = PICS.map(b => b.toString('base64')), SLICES = B64S.map(b => b.slice(9000, 9200));
const OLD = oldChat('c-old-pictures', 'Old pictures', PICS);

test('a chat with three large pictures kept in it moves to the server one file at a time, and a reload in the middle goes on without a second copy', async () => {
  assert.ok(B64S[0].length > 1.1e6, 'each picture is larger than a megabyte in the chat');
  // The part of the second file never arrives: the page is loaded again while it is on its way.
  const fids = [], held = [];
  const hold = r => {
    const m = /^\/api\/files\/([^/]+)\/([^/]+)\/\d+$/.exec(new URL(r.request().url()).pathname);
    if (r.request().method() === 'PUT' && m && m[1] === OLD.id) {
      if (!fids.includes(m[2])) fids.push(m[2]);
      if (fids.indexOf(m[2]) === 1 && !held.length) { held.push(r); return; }
    }
    return r.fallback();
  };
  await page.route('**/api/files/**', hold);
  try {
    await put(ui, OLD);
    await until('the first picture moved and the second on its way', async () => held.length === 1 && !!(await filesIn(page, OLD.id))[0].stored, 60000);
    const now = await filesIn(page, OLD.id);
    assert.deepEqual(now.map(f => [f.name, !!f.stored, f.inline]), [['p1.png', true, false], ['p2.png', false, true], ['p3.png', false, true]]);
    // Before its first part went, the block of the second picture took what a later page needs to finish its upload.
    const up = now[1].upload;
    assert.ok(up, 'the upload under way is kept on its block');
    assert.deepEqual([up.chat, up.fid, up.size, up.sha], [OLD.id, fids[1], PICS[1].length, crypto.createHash('sha256').update(PICS[1]).digest('hex')]);
    assert.match(up.key, /^[A-Za-z0-9_-]{43}$/);
    assert.ok(up.part >= 65536);
    assert.ok(await page.evaluate(async fid => { const { LS_CHATS } = await import('/app/core/storage.js'); return (localStorage.getItem(LS_CHATS) || '').includes(fid); }, up.fid), 'and saved in this browser');
    // Settings › Storage says how far the move is.
    await storage();
    const [name, , line] = (await serverRows())[0];
    assert.deepEqual([name, line], ['Attachments', 'Moving attachments to the server: 1 of 3']);
    await closeSettings();
    await ui.reload();
    await held[0].abort().catch(() => {});
    await until('every picture moved', async () => (await filesIn(page, OLD.id)).every(f => f.stored), 90000);
  } finally { await page.unroute('**/api/files/**', hold); }
  const refs = (await filesIn(page, OLD.id)).map(f => f.stored);
  // One file per picture: the second went on with the fid it had before the reload.
  const list = await filesOf(OLD.id);
  assert.equal(list.length, 3, `one file per picture (${JSON.stringify(list.map(f => f.fid))})`);
  assert.ok(list.every(f => f.done > 0), 'all finished');
  assert.deepEqual(list.map(f => f.fid).sort(), refs.map(s => s.fid).sort());
  assert.equal(refs[1].fid, fids[1]);
  assert.deepEqual(refs.map(s => [s.kind, s.size, s.chat]), PICS.map(b => ['image', b.length, OLD.id]));
  assert.ok(refs.every(s => /^data:image\/jpeg;base64,/.test(s.thumb)), 'each with its small picture');
  assert.equal(await ui.sl(id => window.__sl.chats.find(c => c.id === id).updatedAt, OLD.id), T0, 'the chat did not change for the person');
  // This browser keeps less than one of the pictures took, and the chat on the server holds the references.
  await until('this browser without the pictures', async () => await localSize(page) < B64S[0].length, 20000);
  await until('the chat on the server without the pictures', async () => { const rec = serverChat(OLD.id); return refs.every(s => rec.includes(s.fid)) && SLICES.every(x => !rec.includes(x)); }, 30000);
  // The pictures show, and go to the model as they were.
  await openChat(page, OLD.id);
  const shown = await page.locator('.msg-user .msg-files button.msg-pic img').evaluateAll(imgs => imgs.map(i => i.getAttribute('src')));
  assert.deepEqual(shown, refs.map(s => s.thumb));
  await ui.say('say: Again.');
  await ui.reply(/Again/);
  assert.deepEqual(imagesIn(sent().pop()), B64S);
  // Done: Storage no longer speaks of a move.
  await storage();
  assert.equal((await serverRows())[0][2], '');
  await closeSettings();
});

test('Settings › Storage shows what the server keeps: used of the quota, the chats with files, largest first, and that the files of a deleted chat stay with it in Deleted chats', async () => {
  // A chat with a picture on the server, deleted on another device: the server keeps it in its trash, and its files with it.
  await newChat();
  await attach(page, { name: 'gone.png', mimeType: 'image/png', buffer: png(300, 300) });
  await ui.say('say: Deleted elsewhere.');
  await ui.reply(/Deleted elsewhere/);
  const id = await chatId();
  await until('the reference', async () => !!(await filesIn(page, id))[0].stored);
  await until('the chat on the server with its reference', async () => serverChat(id).includes((await filesIn(page, id))[0].stored.fid));
  const two = await open(app);
  try {
    await two.page.route(u => u.pathname.startsWith('/api/files'), r => r.abort('internetdisconnected'));
    await two.page.route(/^http:\/\/localhost:\d+\//, r => r.abort('connectionrefused'));
    await until('the chat on the other device', () => two.sl(id => window.__sl.chats.some(c => c.id === id), id));
    // Deleted there as a person deletes it (Delete chat): only that is a delete (SYNC-DESIGN 5.6, H1).
    await two.sl(id => { const sl = window.__sl; sl.sync.deleted([id]); sl.saveChats(); }, id);
    await until('the delete on the server', async () => { await two.sl(() => window.__sl.sync.push()); return (await probe.serverCopy(app)).deleted.some(([d]) => d === id); });
  } finally { await two.close(); }
  await until('the delete pulled here', async () => { await ui.sl(() => window.__sl.sync.pull()); return !(await ui.sl(id => window.__sl.chats.some(c => c.id === id), id)); });
  const all = await filesOf(), mine = all.filter(f => f.chat === OLD.id), gone = all.filter(f => f.chat === id);
  assert.deepEqual(gone.map(f => f.state), ['trash']);      // a delete of Release 1 puts the chat in the server's trash (Data controls › Deleted chats)
  const used = (await direct('GET', '/files')).json.used;

  await storage();
  assert.deepEqual(await page.$$eval('#setStorage .set-section-title', h => h.map(x => x.textContent)), ['This browser', 'What takes the space', 'Largest chats', 'On the server']);
  const rows = await serverRows();
  assert.deepEqual(rows[0], ['Attachments', `${size(used)} of 2.0 GB`, '']);
  const meter = await page.evaluate(sel => { const m = document.querySelector(`${sel} [role=meter]`); return [m.getAttribute('aria-label'), +m.getAttribute('aria-valuenow'), +m.getAttribute('aria-valuemax')]; }, SERVER);
  assert.deepEqual(meter, ['Attachments on the server', used, 2048 * MB]);
  const sum = list => list.reduce((n, f) => n + f.size, 0);
  assert.deepEqual(await serverList(), [['Old pictures', `${size(sum(mine))} · 3 files`], ['A deleted chat', `${size(sum(gone))} · 1 file · in Deleted chats`]]);
  // Open for a chat of this device, Remove files for each, after a question that says what goes.
  const opts = async name => {
    await page.locator(`${SERVER} [aria-label="Options for ${name}"]`).click(); await page.waitForSelector('.menu');
    return page.locator('.menu [role^=menuitem]').allInnerTexts();
  };
  assert.deepEqual(await page.locator(`${SERVER} .pn-row`).first().locator('.pn-acts > button.btn').allInnerTexts(), ['Open']);
  assert.deepEqual((await opts('Old pictures')).map(s => s.trim()), ['Remove files']);
  await page.keyboard.press('Escape');
  assert.deepEqual((await opts('A deleted chat')).map(s => s.trim()), ['Remove files']);
  await page.locator('.menu [role^=menuitem]', { hasText: /^Remove files$/ }).click();
  assert.deepEqual(await question(), { title: 'Remove the files of this chat?',
    text: 'The attachments of this deleted chat go from the Sleutel server now. Restored from Deleted chats, it comes back without them. This can\'t be undone.', yes: 'Remove files' });
  await answer(true);
  await page.waitForFunction(() => document.getElementById('toast').classList.contains('is-on') && document.getElementById('toast').textContent === 'Files removed');
  await until('the row gone', async () => (await serverList()).length === 1);
  assert.equal(await statusOf(id, gone[0].fid), 404);
  assert.deepEqual((await filesOf(id)), []);
  assert.ok(await page.evaluate(() => !!document.activeElement.closest('#setStorage')), 'the focus stays on the page');
  await closeSettings();
});

test('Settings › Storage shows what this browser keeps at once, and what the server keeps once it answers', async () => {
  // The server is slow to say what it keeps (a sweep under way, a slow line): its answer waits until the test lets it go.
  let release; const slow = new Promise(r => { release = r; });
  const hold = async r => { await slow; return r.fallback(); };
  await page.route(/\/api\/files$/, hold);
  try {
    await ui.sl(() => { window.__filled = false; window.__sl.openSettingsTab('storage').then(() => { window.__filled = true; }); });
    await page.waitForFunction(() => [...document.querySelectorAll('#setStorage .set-section-title')].some(h => h.textContent === 'This browser'), null, { timeout: 5000 });
    assert.deepEqual(await page.$$eval('#setStorage .set-section-title', h => h.map(x => x.textContent)), ['This browser', 'What takes the space', 'Largest chats', 'On the server']);
    assert.deepEqual(await serverRows(), [['Attachments', 'Asking the Sleutel server what it keeps…', '']]);
    assert.equal(await page.evaluate(() => window.__filled), false, 'whoever waits for the page waits for the server\'s part as well');
    release();
    await page.waitForFunction(() => window.__filled === true);
    assert.match((await serverRows())[0][1], / of 2\.0 GB$/);
    assert.equal(await page.locator('#setStorage section:has(> .set-section-head #ss-storServer)').count(), 1, 'one section, in the place of the line that waited');
  } finally { release(); await page.unroute(/\/api\/files$/, hold); }
  await closeSettings();
});

test('Remove files no chat uses removes a file no chat refers to and spares one made less than a day ago', async () => {
  // Two files of a chat of this device that no block of it refers to (a page closed in between, say): one is old.
  const made = await page.evaluate(async ([id, a, b]) => {
    const { upload } = await import('/app/core/stored.js'), bytes = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));
    const one = await upload(id, bytes(a), { kind: 'image', media_type: 'image/png' }), two = await upload(id, bytes(b), { kind: 'image', media_type: 'image/png' });
    return [one.fid, two.fid];
  }, [OLD.id, png(200, 200).toString('base64'), png(210, 200).toString('base64')]);
  // The old one was last sent two days before the chat last changed (T0): this device holds a copy of the chat newer than
  // any that could refer to it.
  const meta = path.join(userDir(), 'files', OLD.id, made[0], 'meta.json'), m = JSON.parse(fs.readFileSync(meta, 'utf8'));
  fs.writeFileSync(meta, JSON.stringify({ ...m, made: T0 - 2 * DAY, at: T0 - 2 * DAY, done: T0 - 2 * DAY }));
  const old = (await filesOf(OLD.id)).find(f => f.fid === made[0]);
  const refs = (await filesIn(page, OLD.id)).map(f => f.stored.fid);
  await storage();
  const row = (await serverRows()).find(([name]) => name === 'Files no chat uses');
  assert.deepEqual(row, ['Files no chat uses', `${size(old.size)} · 1 file made more than a day ago`, '']);
  await page.click('#storUnused');
  assert.deepEqual(await question(), { title: 'Remove files no chat uses?',
    text: 'No message of your chats refers to this file on the Sleutel server. Files made in the last day stay: they may belong to a chat still being made on another device. This can\'t be undone.',
    yes: 'Remove 1 file' });
  await answer(true);
  await page.waitForFunction(() => document.getElementById('toast').textContent === '1 file removed');
  assert.equal(await statusOf(OLD.id, made[0]), 404, 'the old file went');
  assert.equal(await statusOf(OLD.id, made[1]), 200, 'the new one stays');
  for (const fid of refs) assert.equal(await statusOf(OLD.id, fid), 200, 'the files the chat refers to stay');
  assert.equal((await serverRows()).find(([name]) => name === 'Files no chat uses'), undefined, 'nothing more to remove');
  await closeSettings();
  await direct('DELETE', `/files/${OLD.id}/${made[1]}`);
});

const words = n => Array.from({ length: n }, (_, i) => 'word' + i).join(' ');
test('a reload right after a file went up, before the chat took its reference, ends with the reference in the chat and no file no chat refers to', async () => {
  await newChat();
  const pic = png(400, 400);
  await attach(page, { name: 'late.png', mimeType: 'image/png', buffer: pic });
  await ui.say('slow: ' + words(90));
  const id = await chatId();
  const file = await until('the file finished while the reply is written', async () => (await filesOf(id)).find(f => f.done > 0));
  assert.equal(await page.getAttribute('#send', 'aria-label'), 'Stop reply', 'the reply is still being written');
  const [b] = await filesIn(page, id);
  assert.ok(b.inline && b.upload && b.upload.fid === file.fid, 'the block, still as it was attached, knows the file');
  await ui.reload();
  const [ref] = await until('the reference in the chat', async () => { const x = await filesIn(page, id); return x && x[0].stored && x; }, 30000);
  assert.deepEqual([ref.stored.fid, ref.stored.size, ref.inline, ref.upload], [file.fid, pic.length, false, null]);
  assert.deepEqual((await filesOf(id)).map(f => f.fid), [file.fid], 'one file, the one the chat refers to');
});

test('a file the services cannot read that went up whole before a reload gets its reference; one cut short by the reload goes from the server', async () => {
  const bin = crypto.randomBytes(600 * 1024);
  await newChat();
  await attach(page, { name: 'whole.bin', mimeType: 'application/octet-stream', buffer: bin });
  await ui.say('slow: ' + words(90));
  const whole = await chatId();
  const file = await until('the file finished while the reply is written', async () => (await filesOf(whole)).find(f => f.done > 0));
  await ui.reload();
  const [ref] = await until('the reference in the chat', async () => { const x = await filesIn(page, whole); return x && x[0].stored && x; }, 30000);
  assert.deepEqual([ref.stored.fid, ref.stored.kind, ref.stored.size], [file.fid, 'binary', bin.length]);
  // Its part never arrives: the reload cuts it off. The page that comes up cannot send it again (it has not the bytes).
  let hit = 0;
  const hold = r => r.request().method() === 'PUT' && /^\/api\/files\/[^/]+\/[^/]+\/\d+$/.test(new URL(r.request().url()).pathname) ? void hit++ : r.fallback();
  await page.route('**/api/files/**', hold);
  let cut;
  try {
    await newChat();
    await attach(page, { name: 'cut.bin', mimeType: 'application/octet-stream', buffer: crypto.randomBytes(600 * 1024) });
    await ui.say('say: Cut short.');
    await ui.reply(/Cut short/);
    cut = await chatId();
    await until('a part on its way', () => hit > 0);
    assert.equal((await filesOf(cut)).length, 1, 'the upload has begun');
    await ui.reload();
  } finally { await page.unroute('**/api/files/**', hold); }
  await until('nothing of it on the server', async () => (await filesOf(cut)).length === 0, 30000);
  const [b] = await until('the block without its upload', async () => { const x = await filesIn(page, cut); return x && !x[0].upload && x; });
  assert.deepEqual([b.stored, /^<file name="cut\.bin" [^>]*>\[This is a binary file\. /.test(b.text)], [null, true], 'the line that stands in for it stays');
});

test('a private chat keeps its picture in it while an older chat next to it moves', async () => {
  await newChat();
  await page.click('#privBtn');
  const from = seen.length;
  await attach(page, { name: 'private.png', mimeType: 'image/png', buffer: PICS[0] });
  await ui.say('say: Private picture.');
  await ui.reply(/Private picture/);
  const priv = await chatId();
  const other = oldChat('c-old-next', 'Next to it', [png(500, 500)]);
  await put(ui, other);
  await until('the picture of the other chat moved', async () => (await filesIn(page, other.id)).every(f => f.stored), 60000);
  assert.ok(await ui.sl(id => window.__sl.chats.find(c => c.id === id).private, priv));
  assert.deepEqual((await filesIn(page, priv)).map(f => [f.inline, f.upload]), [[true, null]]);
  assert.deepEqual(seen.slice(from).filter(([m, p]) => m !== 'GET' && p.startsWith(`/api/files/${priv}`)), [], 'nothing of the private chat went to the store');
  await newChat();
});

test('a chat whose question is being edited keeps its picture until the editor is closed; Storage says why the move waits', async () => {
  const c = oldChat('c-old-edited', 'Being edited', [png(500, 500)]), from = seen.length;
  // The chat comes in with its question in the editor at once, before any sync could start a move.
  await ui.sl(c => {
    const sl = window.__sl; sl.app.chats.push(c); sl.openChat(c.id);
    document.querySelector('#thread .msg-user button[aria-label="Edit message"]').click(); sl.saveChats();
  }, c);
  assert.equal(await page.locator('#thread .edit-box textarea').count(), 1);
  await ui.sl(() => window.__sl.sync.pull());
  await sleep(3000);
  assert.deepEqual(seen.slice(from).filter(([m, p]) => m !== 'GET' && p.startsWith(`/api/files/${c.id}`)), [], 'nothing of the chat went up');
  assert.deepEqual((await filesIn(page, c.id)).map(f => f.inline), [true]);
  await storage();
  assert.match((await serverRows())[0][2], /^Moving attachments to the server: \d+ of \d+\. It waits while a chat is being answered or edited\.$/);
  await closeSettings();
  await page.click('#thread .edit-box button:has-text("Cancel")');
  await ui.sl(() => window.__sl.sync.pull());
  await until('the picture moved once the editor closed', async () => (await filesIn(page, c.id)).every(f => f.stored), 60000);
});

test('nothing moves while Sleutel is locked; once it is unlocked the files move', async () => {
  const PASS = 'correct horse battery staple';
  await ui.sl(() => window.__sl.openSettingsAt('lockRow'));
  await page.click('#lockRow button:has-text("Encrypt with a passphrase")');
  await page.fill('#ed-p1', PASS); await page.fill('#ed-p2', PASS); await page.click('#edSave');
  // The chat deleted in a test before is kept readable in the server's trash: turning encryption on asks first (ui/lock.js).
  await page.waitForFunction(() => document.getElementById('confirm').open || document.getElementById('toast').textContent === 'Encryption is on', null, { timeout: 20000 });
  if (await page.evaluate(() => document.getElementById('confirm').open && document.getElementById('cfTitle').textContent === 'Turn encryption on?')) await page.click('#cfYes');
  await page.waitForFunction(() => document.getElementById('toast').textContent === 'Encryption is on', null, { timeout: 20000 });
  const locked = oldChat('c-old-locked', 'Locked away', [png(500, 500)]);
  try {
    const from = seen.length;
    // The chat comes in, and Sleutel is locked before any sync could start a move.
    await ui.sl(c => { const sl = window.__sl; sl.app.chats.push(c); sl.saveChats(); document.getElementById('lockNow').click(); }, locked);
    await page.waitForSelector('#unlock[open]');
    await sleep(4000);
    assert.deepEqual(seen.slice(from).filter(([m]) => m !== 'GET'), [], 'nothing went to the store while locked');
    assert.deepEqual(await filesOf(locked.id), []);
    await page.fill('#ulPass', PASS); await page.click('#ulGo');
    await page.waitForFunction(() => !document.getElementById('unlock').open);
    await until('the picture moved once unlocked', async () => { const x = await filesIn(page, locked.id); return x && x.every(f => f.stored); }, 60000);
    assert.equal((await filesOf(locked.id)).length, 1);
  } finally {
    await ui.sl(() => window.__sl.openSettingsAt('lockRow'));
    await page.click('#lockRow button:has-text("Turn encryption off")'); await page.click('#cfYes');
    await page.waitForFunction(() => document.getElementById('toast').textContent === 'Encryption is off');
    await page.evaluate(() => { const d = document.getElementById('settings'); if (d.open) d.close(); });
  }
});

test('when the server keeps no files (FILES_QUOTA_MB=0) nothing moves, and Storage says that attachments stay in this browser', async () => {
  const off = await stack({ env: { FILES_QUOTA_MB: '0' } }), three = await open(off), mine = [];
  try {
    await three.page.route(/^http:\/\/localhost:\d+\//, r => r.abort('connectionrefused'));
    watch(three.page, mine);
    const c = oldChat('c-old-nostore', 'No store', [png(500, 500)]);
    await put(three, c);
    await three.sl(() => window.__sl.sync.pull());
    await sleep(3000);
    assert.deepEqual((await filesIn(three.page, c.id)).map(f => f.inline), [true]);
    assert.deepEqual(mine.filter(([m]) => m !== 'GET'), [], 'nothing was sent to a store');
    await three.sl(() => window.__sl.openSettingsTab('storage'));
    const rows = await three.page.evaluate(sel => [...document.querySelectorAll(`${sel} .set-row`)].map(r => [r.querySelector('.set-row-name').textContent, (r.querySelector('.set-row-desc') || {}).textContent]), SERVER);
    // Under it, since IMPROVE4 (c2), what the project files take on the server, which keeps them also without a file store:
    // changed on purpose; and so the line of the attachments no longer says that the server keeps no files at all (the fix
    // round of IMPROVE4 step 6).
    assert.deepEqual(rows, [['Attachments', 'This server keeps no attachments: they stay in this browser.'], ['Project files', '0 KB of 2.0 GB · 0 of 1,000 files']]);
    assert.deepEqual(three.errors.filter(e => !/Failed to load resource/.test(e)), []);
  } finally { await three.close(); await off.stop(); }
});

// The files of a chat that the Sleutel server does not remove say why, in its words (IMPROVE4, errors-4, core/server.js
// serverWords): a sign-in to this site that ran out, and a refusal of the server. Seen failing before: every failure said
// that the Sleutel server could not be reached.
test('Remove files that the server does not take says why, in the words of the Sleutel server', async () => {
  await storage();
  await until('a chat with files on the server', async () => (await serverList()).length > 0);
  const [name] = (await serverList())[0];
  const FILES = /\/api\/files\/[^?]+$/;
  for (const [reply, words] of [
    [{ status: 401, contentType: 'application/json', body: '{}' }, 'The files could not be removed. You are signed out of this site. Reload the page to sign in again.'],
    [{ status: 403, contentType: 'application/json', body: JSON.stringify({ error: 'Forbidden' }) }, 'The files could not be removed. The Sleutel server refused this (error 403).'],
  ]) {
    const r = route => (route.request().method() === 'DELETE' ? route.fulfill(reply) : route.fallback());
    await page.route(FILES, r);
    try {
      await page.evaluate(() => { document.getElementById('toast').textContent = ''; });
      await page.locator(`${SERVER} [aria-label="Options for ${name}"]`).click(); await page.waitForSelector('.menu');
      await page.locator('.menu [role^=menuitem]', { hasText: /^Remove files$/ }).click();
      await question(); await answer(true);
      await page.waitForFunction(t => document.getElementById('toast').textContent === t, words, { timeout: 20000 });
    } finally { await page.unroute(FILES, r); }
  }
  assert.ok((await serverList()).some(([n]) => n === name), 'the chat keeps its files on the server');
  await closeSettings();
});

test('the page logged no errors', () => { assert.deepEqual(ui.errors.filter(e => !/Failed to load resource/.test(e)), []); });
