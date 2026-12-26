'use strict';
// Large attachments are kept on the Sleutel server for as long as the chat exists, not in this browser
// (web/app/core/stored.js, stored-rules.js; the API's store is api/lib/chat-files.js). The page encrypts each file with
// a key of its own, puts it there once the chat has its id, and then keeps only a reference in the chat: the storage of
// this browser, its vault and the chat on the server carry the reference, never the bytes. The request to the model
// gets the bytes back first. Without an account, in a private chat, or when the server keeps no files, nothing
// changes: the file stays in the chat as before. With a Sleutel of its own (see lib.js):
//   SLEUTEL_RUNNER_URL=http://127.0.0.1:18790 SLEUTEL_RUNNER_TOKEN=test node --test test/ui/server-files.test.js
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto'), fs = require('fs'), path = require('path'), zlib = require('zlib');
const { stack, open, done, sleep } = require('./lib');

let app, ui, page;
const seen = [];                                     // every request of the page to /api/files: [method, path]
// The files of a chat the server deleted go at once (FILES_GRACE_DAYS=0), so that a branch shows it keeps copies of its own.
before(async () => {
  app = await stack({ env: { FILES_MIN_FREE_MB: '0', FILES_GRACE_DAYS: '0' } }); ui = await open(app); page = ui.page;
  await page.route(/^http:\/\/localhost:\d+\//, r => r.abort('connectionrefused'));
  page.on('request', r => { const u = new URL(r.url()); if (u.pathname.startsWith('/api/files')) seen.push([r.method(), u.pathname]); });
  await ui.use('anthropic', 'claude-haiku-5-5');
  await ui.sl(() => { const S = window.__sl.S; S.autoTitle = false; window.__sl.saveSettings(); });
});
after(async () => { if (ui) await ui.close(); if (app) await app.stop(); await done(); });

// A picture of about 1 MB that the browser can draw (random pixels, stored without compression): too large to stay in
// the chat, small enough to go to the model as it is.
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
const PNG = png(600, 580), B64 = PNG.toString('base64'), SLICE = B64.slice(5000, 5200);
const sha = b => crypto.createHash('sha256').update(b).digest('hex');
const STAND_IN = /^<file [^>]*>\[This is a binary file\. /;     // features/python.js

const until = async (what, check, ms = 30000) => { const end = Date.now() + ms; for (;;) { const v = await check(); if (v) return v; if (Date.now() > end) throw new Error('waited in vain for ' + what); await sleep(150); } };
const sent = () => app.model.requests.filter(r => r.body && r.body.stream);
const userBlocks = (r, i = -1) => { const us = r.body.messages.filter(m => m.role === 'user'), m = us[i < 0 ? us.length + i : i]; return Array.isArray(m.content) ? m.content : [{ type: 'text', text: m.content }]; };
const imagesIn = r => r.body.messages.flatMap(m => Array.isArray(m.content) ? m.content : []).filter(b => b.type === 'image').map(b => b.source.data);
async function attach(p, files) { const n = await p.locator('#chips .chip').count(); await p.setInputFiles('#file', files); await p.waitForFunction(k => document.querySelectorAll('#chips .chip').length === k, n + [].concat(files).length, { timeout: 60000 }); }
async function newChat(p = page) { await p.waitForSelector('#send[aria-label="Send message"]'); await p.click('#newChat'); }
const chatId = (p = page) => p.evaluate(() => window.__sl.current().id);
const blockOf = (p, id) => p.evaluate(id => { const c = window.__sl.chats.find(x => x.id === id); return c && c.messages[0].content[0]; }, id);
const keptRaw = p => p.evaluate(async () => { const { LS_CHATS } = await import('/app/core/storage.js'); return localStorage.getItem(LS_CHATS) || ''; });
const listed = (p, id) => p.evaluate(async id => { const r = await fetch('/api/files?chat=' + id); return r.ok ? r.json() : { status: r.status }; }, id);
// The chat as the server keeps it, read from its data folder, and the parts of a file there.
const userDir = () => { const u = path.join(app.dataDir, 'users'); return fs.readdirSync(u).map(d => path.join(u, d)).find(d => fs.existsSync(path.join(d, 'chats'))); };
const serverChat = id => { try { return fs.readFileSync(path.join(userDir(), 'chats', id + '.json'), 'utf8'); } catch { return ''; } };
const partsOnDisk = (chat, fid) => { const dir = path.join(userDir(), 'files', chat, fid); return fs.readdirSync(dir).filter(n => /^p\d+$/.test(n)).sort((a, b) => a.slice(1) - b.slice(1)).map(n => fs.readFileSync(path.join(dir, n))); };
const openChat = (p, id) => p.evaluate(id => window.__sl.openChat(id), id);
const idle = p => p.waitForFunction(() => document.getElementById('send').getAttribute('aria-label') === 'Send message', null, { timeout: 60000 });

let picChat = '', picRef = null;

test('a large picture goes to the model as it was, then to the server: this browser and the chat on the server keep only a reference', async () => {
  await newChat();
  await attach(page, { name: 'photo.png', mimeType: 'image/png', buffer: PNG });
  await ui.say('say: Got the picture.');
  await ui.reply(/Got the picture/);
  assert.deepEqual(imagesIn(sent().pop()), [B64], 'the model got the picture itself');
  picChat = await chatId();
  // Once the server has it, the chat holds a reference in its place: a text block an older page reads as a file it lacks.
  picRef = await until('the reference in the chat', async () => { const b = await blockOf(page, picChat); return b && b.stored && b; });
  assert.equal(picRef.type, 'text');
  assert.equal(picRef.fileName, 'photo.png');
  assert.match(picRef.text, STAND_IN);
  assert.ok(!picRef.source && !picRef.upId);
  const s = picRef.stored;
  assert.deepEqual([s.v, s.chat, s.kind, s.media_type, s.size, s.sha], [1, picChat, 'image', 'image/png', PNG.length, sha(PNG)]);
  assert.match(s.fid, /^[A-Za-z0-9_-]{22}$/);
  assert.match(s.key, /^[A-Za-z0-9_-]{43}$/);
  assert.ok(s.part >= 65536 && s.part <= 8 * 1048576);
  assert.match(s.thumb, /^data:image\/jpeg;base64,/);
  assert.ok(s.thumb.length <= 16384, `a small picture for the thread (${s.thumb.length} characters)`);
  // This browser keeps no copy of the bytes.
  await until('this browser without the picture', async () => { const raw = await keptRaw(page); return raw.includes(s.fid) && !raw.includes(SLICE); });
  // The server lists the file under this chat, finished, encrypted parts and all.
  const list = await listed(page, picChat);
  assert.equal(list.files.length, 1);
  const f = list.files[0], n = Math.ceil(PNG.length / (s.part - 16));
  assert.deepEqual([f.chat, f.fid, f.size, f.part, f.parts], [picChat, s.fid, PNG.length + 16 * n, s.part, n]);
  assert.ok(f.done > 0);
  // And the chat on the server carries the reference, not the bytes.
  await until('the chat on the server without the picture', async () => { const rec = serverChat(picChat); return rec.includes(s.fid) && !rec.includes(SLICE); });
});

test('the bytes the server keeps are not those of the picture', async () => {
  const parts = partsOnDisk(picChat, picRef.stored.fid), all = Buffer.concat(parts);
  assert.equal(all.length, PNG.length + 16 * parts.length);
  assert.ok(parts.slice(0, -1).every(p => p.length === picRef.stored.part));
  for (let at = 0; at + 32 <= PNG.length; at += Math.floor(PNG.length / 40)) assert.equal(all.indexOf(PNG.subarray(at, at + 32)), -1, `plain bytes found on the server (offset ${at})`);
  assert.notDeepEqual(all.subarray(0, 8), PNG.subarray(0, 8));
});

test('after a reload the next message sends the picture again, fetched from the server', async () => {
  await ui.reload();
  await openChat(page, picChat);
  const from = seen.length;
  await ui.say('say: Look again.');
  await ui.reply(/Look again/);
  assert.deepEqual(imagesIn(sent().pop()), [B64], 'the picture went with the earlier message');
  assert.ok(seen.slice(from).some(([m, p]) => m === 'GET' && p === `/api/files/${picChat}/${picRef.stored.fid}`), 'its bytes came from the server');
  assert.ok(!(await keptRaw(page)).includes(SLICE), 'and did not land in this browser again');
});

test('a second device sees the reference and sends the picture', async () => {
  const two = await open(app);
  try {
    await two.use('anthropic', 'claude-haiku-5-5');
    await until('the chat on the second device', () => two.sl(id => { const c = window.__sl.chats.find(x => x.id === id); return !!(c && c.messages[0].content[0].stored); }, picChat));
    await openChat(two.page, picChat);
    await two.say('say: From the other device.');
    await two.reply(/From the other device/);
    assert.deepEqual(imagesIn(sent().pop()), [B64]);
  } finally { await two.close(); }
});

test('a 30 MB file the services cannot read goes up in parts, and the model gets the line that stands in for it, as before', async () => {
  const marker = Buffer.from('SLEUTEL-PLAIN-BYTES-0123456789abcdef.'), big = Buffer.alloc(30e6);
  for (let i = 0; i < big.length; i += marker.length) marker.copy(big, i);
  await newChat();
  await attach(page, { name: 'recording.bin', mimeType: 'application/octet-stream', buffer: big });
  await ui.say('say: Got the recording.');
  await ui.reply(/Got the recording/);
  const line = userBlocks(sent().pop()).map(b => b.text || '').join('\n');
  assert.match(line, /<file name="recording\.bin" type="application\/octet-stream" size="28\.6 MB">\[This is a binary file\. Its contents cannot be shown to you; only its name, type and size are known\.\]<\/file>/);
  const id = await chatId();
  const ref = await until('the reference of the recording', async () => { const b = await blockOf(page, id); return b && b.stored && b; }, 120000);
  assert.deepEqual([ref.stored.kind, ref.stored.size, ref.stored.sha], ['binary', big.length, sha(big)]);
  const f = (await listed(page, id)).files[0], n = Math.ceil(big.length / (ref.stored.part - 16));
  assert.ok(n >= 4, `in parts (${n})`);
  assert.deepEqual([f.size, f.parts], [big.length + 16 * n, n]);
  assert.ok(f.done > 0);
  const parts = partsOnDisk(id, ref.stored.fid);
  assert.equal(parts.length, n);
  for (const p of parts) assert.equal(p.indexOf(marker.subarray(0, 24)), -1, 'plain bytes found on the server');
});

test('a stored file of an earlier message that does not fit is weighed by its size and left out without being fetched', async () => {
  await ui.reload();                                   // nothing in the memory of the page
  await openChat(page, picChat);
  assert.ok((await blockOf(page, picChat)).stored, 'the picture is on the server, its reference in the chat');
  const from = seen.length;
  await ui.sl(() => { window.__sl.FIT.limit = 200000; });
  try {
    await ui.say('say: Only the words.');
    await ui.reply(/Only the words/);
  } finally { await ui.sl(() => { window.__sl.FIT.limit = 30e6; }); }
  const r = sent().pop();
  assert.deepEqual(imagesIn(r), []);
  assert.match(userBlocks(r, 0).map(b => b.text || '').join('\n'), /\[photo\.png \(1\.0 MB\), attached to an earlier message, is left out of this request to keep it small enough to send\.\]/);
  assert.deepEqual(seen.slice(from).filter(([m, p]) => m === 'GET' && p.startsWith(`/api/files/${picChat}/`)), [], 'its bytes were not fetched');
});

test('a file of the message being sent that the server cannot give stops the reply with an error note and Retry; Retry sends it once it can', async () => {
  await newChat();
  await attach(page, { name: 'photo.png', mimeType: 'image/png', buffer: PNG });
  await ui.say('say: First look.');
  await ui.reply(/First look/);
  const id = await chatId(), ref = await until('the reference', async () => { const b = await blockOf(page, id); return b && b.stored && b; });
  await until('the chat on the server with the reference', async () => serverChat(id).includes(ref.stored.fid));
  await ui.reload();                                   // the bytes are no longer in the memory of the page
  await openChat(page, id);
  const cut = r => r.abort('internetdisconnected'), file = `**/api/files/${id}/${ref.stored.fid}`;
  await page.route(file, cut);
  const n = sent().length;
  await page.locator('.msg-assistant').last().getByRole('button', { name: 'Retry' }).click();
  await ui.reply();
  assert.equal(sent().length, n, 'nothing went to the model without the picture');
  assert.match(await page.locator('.msg-assistant .msg-error').last().innerText(), /photo\.png could not be fetched from the Sleutel server\. Check your connection, then choose Retry\./);
  await page.unroute(file, cut);
  await page.locator('.msg-assistant').last().getByRole('button', { name: 'Retry' }).click();
  await ui.reply(/First look/);
  assert.deepEqual(imagesIn(sent().pop()), [B64]);
});

test('a file of an earlier message that the server cannot give is left out, and the message goes', async () => {
  await ui.reload();
  await openChat(page, picChat);
  const cut = r => r.abort('internetdisconnected'), file = `**/api/files/${picChat}/${picRef.stored.fid}`;
  await page.route(file, cut);
  try {
    await ui.say('say: Without the picture.');
    await ui.reply(/Without the picture/);
  } finally { await page.unroute(file, cut); }
  const r = sent().pop();
  assert.deepEqual(imagesIn(r), []);
  assert.match(userBlocks(r, 0).map(b => b.text || '').join('\n'), /\[photo\.png \(1\.0 MB\), attached to an earlier message, is left out of this request: it could not be fetched from the Sleutel server\.\]/);
  const steps = await page.locator('.msg-assistant').last().locator('.step-row').evaluateAll(rows => rows.map(r => [...r.querySelectorAll('.step-label, .step-sub')].map(x => x.textContent).join(' | ')));
  assert.deepEqual(steps, ['Sent without files of earlier messages | photo.png: could not be fetched from the Sleutel server']);
});

test('a chat whose upload failed keeps its picture in the chat, also after a reload', async () => {
  const full = r => r.request().method() === 'PUT' ? r.fulfill({ status: 507, contentType: 'application/json', body: JSON.stringify({ error: 'quota', used: 0, quota: 1 }) }) : r.fallback();
  await page.route('**/api/files/**', full);
  try {
    await newChat();
    await attach(page, { name: 'photo.png', mimeType: 'image/png', buffer: PNG });
    await ui.say('say: Keep it here.');
    await ui.reply(/Keep it here/);
    const id = await chatId();
    await until('an upload that was tried', () => seen.some(([m, p]) => m === 'PUT' && p.startsWith(`/api/files/${id}/`)));
    await sleep(2000);
    assert.equal((await blockOf(page, id)).source.data, B64);
    await ui.reload();
    await openChat(page, id);
    const b = await blockOf(page, id);
    assert.equal(b.type, 'image');
    assert.equal(b.source.data, B64);
    assert.ok((await keptRaw(page)).includes(SLICE));
    assert.equal(await page.locator('.msg-user .msg-files img').count(), 1, 'the thread shows the picture');
    assert.deepEqual((await listed(page, id)).files, []);
  } finally { await page.unroute('**/api/files/**', full); }
});

test('in a private chat the picture stays in the chat and goes to no server', async () => {
  await newChat();
  await page.click('#privBtn');
  const from = seen.length;
  await attach(page, { name: 'photo.png', mimeType: 'image/png', buffer: PNG });
  await ui.say('say: Private picture.');
  await ui.reply(/Private picture/);
  const id = await chatId();
  assert.ok(await page.evaluate(() => window.__sl.current().private));
  await sleep(3000);
  assert.equal((await blockOf(page, id)).source.data, B64);
  assert.deepEqual(seen.slice(from).filter(([m]) => m !== 'GET'), [], 'nothing was sent to the store');
  await newChat();
});

// A page without an account: /api/me names nobody, so the page keeps everything in this browser alone.
test('without an account the picture stays in the chat, as before', async () => {
  const ctx = await ui.ctx.browser().newContext({ viewport: { width: 1280, height: 900 }, locale: 'en-US' });
  try {
    await ctx.addInitScript(() => { try { localStorage.setItem('sleutel.test', '1'); } catch {} });
    await ctx.route('**/api/me', r => r.fulfill({ contentType: 'application/json', body: '{}' }));
    const p = await ctx.newPage(), mine = [];
    await p.route(/^http:\/\/localhost:\d+\//, r => r.abort('connectionrefused'));
    p.on('request', r => { if (new URL(r.url()).pathname.startsWith('/api/files')) mine.push(r.url()); });
    await p.goto(app.url);
    await p.waitForFunction(() => window.__sl && window.__sl.sync.state() === 'local', null, { timeout: 30000 });
    await p.evaluate(() => { const S = window.__sl.S; S.provider = 'anthropic'; S.model = 'claude-haiku-5-5'; S.modelPicked = true; S.autoTitle = false; window.__sl.saveSettings(); });
    await attach(p, { name: 'photo.png', mimeType: 'image/png', buffer: PNG });
    await p.fill('#input', 'say: No account.'); await p.click('#send');
    await p.waitForFunction(() => /No account/.test(([...document.querySelectorAll('.msg-assistant')].pop() || {}).innerText || ''), null, { timeout: 60000 });
    await idle(p);
    await sleep(3000);
    const id = await chatId(p);
    assert.equal((await blockOf(p, id)).source.data, B64);
    assert.ok((await keptRaw(p)).includes(SLICE), 'this browser keeps the picture, as before');
    assert.deepEqual(mine, [], 'the page did not ask for the store');
  } finally { await ctx.close(); }
});

test('when the server keeps no files (FILES_QUOTA_MB=0) the picture stays in the chat, as before', async () => {
  const off = await stack({ env: { FILES_QUOTA_MB: '0' } }), three = await open(off);
  try {
    await three.page.route(/^http:\/\/localhost:\d+\//, r => r.abort('connectionrefused'));
    await three.use('anthropic', 'claude-haiku-5-5');
    await attach(three.page, { name: 'photo.png', mimeType: 'image/png', buffer: PNG });
    await three.say('say: No store.');
    await three.reply(/No store/);
    await sleep(3000);
    const id = await chatId(three.page);
    assert.equal((await blockOf(three.page, id)).source.data, B64);
    assert.ok((await keptRaw(three.page)).includes(SLICE));
    assert.equal((await listed(three.page, id)).status, 404);
    assert.deepEqual(three.errors.filter(e => !/Failed to load resource/.test(e)), []);
  } finally { await three.close(); await off.stop(); }
});

test('with encryption on, a picture still goes to the server and the vault keeps only its reference; while locked nothing is fetched', async () => {
  const PASS = 'correct horse battery staple';
  await ui.sl(() => window.__sl.openSettingsAt('lockRow'));
  await page.click('#lockRow button:has-text("Encrypt with a passphrase")');
  await page.fill('#ed-p1', PASS); await page.fill('#ed-p2', PASS); await page.click('#edSave');
  await page.waitForFunction(() => document.getElementById('toast').textContent === 'Encryption is on', null, { timeout: 20000 });
  await page.evaluate(() => { const d = document.getElementById('settings'); if (d.open) d.close(); });
  try {
    await newChat();
    await attach(page, { name: 'photo.png', mimeType: 'image/png', buffer: PNG });
    await ui.say('say: Sealed picture.');
    await ui.reply(/Sealed picture/);
    const id = await chatId(), ref = await until('the reference', async () => { const b = await blockOf(page, id); return b && b.stored && b; });
    // What the vault holds, opened with the key of the page: the reference, with the key of the file in it, sealed.
    const inVault = () => page.evaluate(async id => {
      const { unseal } = await import('/app/core/seal.js'), { LS_VAULT } = await import('/app/core/vault.js');
      const v = JSON.parse(localStorage.getItem(LS_VAULT) || 'null'), data = v && window.__sl.app.vaultKey ? await unseal(v, window.__sl.app.vaultKey) : null;
      const c = data && data.chats.find(x => x.id === id), b = c && c.messages[0].content[0];
      return b ? { fid: b.stored && b.stored.fid, bytes: !!b.source } : null;
    }, id);
    assert.deepEqual(await until('the reference in the vault', async () => { const x = await inVault(); return x && x.fid && x; }), { fid: ref.stored.fid, bytes: false });
    assert.ok(!(await keptRaw(page)).includes(SLICE));
    // Locked, the page gives no bytes of the file, also not those it holds, and asks the server for none.
    const from = seen.length;
    const kind = await page.evaluate(async s => {
      const { bytesOf } = await import('/app/core/stored.js'), app = window.__sl.app, key = app.vaultKey;
      app.vaultKey = null;
      try { await bytesOf(s); return 'given'; } catch (e) { return e.kind; } finally { app.vaultKey = key; }
    }, ref.stored);
    assert.equal(kind, 'locked');
    assert.deepEqual(seen.slice(from), []);
  } finally {
    await ui.sl(() => window.__sl.openSettingsAt('lockRow'));
    await page.click('#lockRow button:has-text("Turn encryption off")'); await page.click('#cfYes');
    await page.waitForFunction(() => document.getElementById('toast').textContent === 'Encryption is off');
    await page.evaluate(() => { const d = document.getElementById('settings'); if (d.open) d.close(); });
  }
});

/* ---- where the bytes are needed besides the request: the thread, the privacy mask, the computer, export and import, a branch ---- */

test('after a reload a stored picture shows its small picture at once, the whole picture when it is opened, and downloads as it was', async () => {
  const at = seen.length;
  await ui.reload();
  await openChat(page, picChat);
  const pic = page.locator('.msg-user').first().locator('.msg-files button.msg-pic');
  assert.equal(await pic.getAttribute('aria-label'), 'Open photo.png');
  assert.equal(await pic.locator('img').getAttribute('src'), picRef.stored.thumb, 'the small picture the reference carries');
  assert.deepEqual(seen.slice(at).filter(([m, p]) => m === 'GET' && p.startsWith(`/api/files/${picChat}/`)), [], 'drawn without fetching the picture');
  await pic.click();
  await page.waitForFunction(() => { const i = document.querySelector('#panel[open] img.pn-pic'); return !!i && i.complete && i.naturalWidth === 600 && i.naturalHeight === 580; }, null, { timeout: 30000 });
  assert.equal(await page.textContent('#pnTitle'), 'photo.png');
  assert.equal(await page.getAttribute('#panel img.pn-pic', 'src'), 'data:image/png;base64,' + B64);
  assert.ok(seen.slice(at).some(([m, p]) => m === 'GET' && p === `/api/files/${picChat}/${picRef.stored.fid}`), 'the whole picture came from the server');
  const [dl] = await Promise.all([page.waitForEvent('download', { timeout: 30000 }), page.click('#pnBody button:has-text("Download")')]);
  assert.equal(dl.suggestedFilename(), 'photo.png');
  assert.ok(fs.readFileSync(await dl.path()).equals(PNG), 'the file as it was attached, byte for byte');
  await page.keyboard.press('Escape');
  assert.equal(await page.evaluate(() => document.getElementById('panel').open), false);
});

// A PDF of one page with these lines of text, and a comment in front that makes it large enough to be kept on the server.
function bigPdf(lines, pad) {
  const stream = 'BT /F1 12 Tf 50 750 Td 14 TL ' + lines.map(l => `(${l.replace(/[\\()]/g, '\\$&')}) Tj T*`).join(' ') + ' ET';
  const objs = ['<< /Type /Catalog /Pages 2 0 R >>', '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
    `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`, '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>'];
  let out = '%PDF-1.4\n%' + crypto.randomBytes(pad).toString('hex').slice(0, pad) + '\n'; const at = [];
  objs.forEach((o, i) => { at.push(out.length); out += `${i + 1} 0 obj\n${o}\nendobj\n`; });
  const xref = out.length;
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n` + at.map(n => String(n).padStart(10, '0') + ' 00000 n \n').join('') + `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(out, 'latin1');
}

test('under the privacy mask a stored PDF is read on this device, and by the local model for names, before anything goes to a service', async t => {
  const REPORT = bigPdf(['Report of the board, written by Sofie Janssens.'], 300000);
  await newChat();
  await attach(page, { name: 'report.pdf', mimeType: 'application/pdf', buffer: REPORT });
  await ui.say('say: Got the report.');
  await ui.reply(/Got the report/);
  const id = await chatId(), ref = await until('the reference of the PDF', async () => { const b = await blockOf(page, id); return b && b.stored && b; });
  assert.deepEqual([ref.stored.kind, ref.stored.size], ['document', REPORT.length]);
  await until('the chat on the server with the reference', async () => serverChat(id).includes(ref.stored.fid));
  // A file that is no picture downloads from its name in the thread.
  const chip = page.locator('.msg-user').first().locator('.msg-files button.chip');
  assert.equal(await chip.getAttribute('aria-label'), 'Download report.pdf');
  assert.equal(await chip.innerText(), 'report.pdf');
  const [dl] = await Promise.all([page.waitForEvent('download', { timeout: 30000 }), chip.click()]);
  assert.equal(dl.suggestedFilename(), 'report.pdf');
  assert.ok(fs.readFileSync(await dl.path()).equals(REPORT));
  await ui.reload();                                   // nothing of the PDF in the memory of the page
  const down = [], cdn = r => { if (/\/pdf\.js\//.test(r.url())) down.push(r.url()); };
  page.on('requestfailed', cdn);
  const forNames = r => JSON.stringify(r.body).includes('List the personal names');
  try {
    await ui.use('local', 'local-test-model');
    await ui.use('anthropic', 'claude-haiku-5-5');
    await ui.sl(() => { const S = window.__sl.S; S.mask.on = true; S.mask.detect = true; window.__sl.saveSettings(); });
    app.model.script(r => forNames(r) ? { text: JSON.stringify(['Sofie Janssens'].filter(n => r.said.includes(n))) } : null);
    await openChat(page, id);
    const n = app.model.requests.length;
    await ui.say('say: Summarise the report.');
    await ui.reply(/Summarise the report/);
    if (down.length) return t.skip('the PDF reader could not be fetched from its CDN: ' + down[0]);
    const reqs = app.model.requests.slice(n), read = reqs.findIndex(r => forNames(r) && r.said.includes('Sofie Janssens')), asked = reqs.findIndex(r => r.body && r.body.stream);
    assert.ok(read >= 0, 'the local model read the text of the PDF');
    assert.ok(asked > read, 'before the request to the service');
    const r = reqs[asked];
    assert.doesNotMatch(JSON.stringify(r.body), /Sofie|Janssens/);
    assert.match(userBlocks(r, 0).map(b => b.text || '').join('\n'),
      /<file name="report\.pdf" note="PDF text read on the user's device; private values replaced">\n--- page 1 ---\nReport of the board, written by ⟦NAME-\d+⟧\./);
    // The mark that the whole file was read for names is kept with the reference.
    assert.equal((await blockOf(page, id)).stored.namesRead, true);
  } finally {
    page.off('requestfailed', cdn); app.model.script(null);
    await ui.sl(() => { const S = window.__sl.S; S.mask.on = false; S.localUrl = ''; window.__sl.saveSettings(); });
    await ui.use('anthropic', 'claude-haiku-5-5');
  }
});

const noRunner = process.env.SLEUTEL_RUNNER_URL ? false : 'no sandbox runner (SLEUTEL_RUNNER_URL) to test against';
test('after a reload a 15 MB file kept on the server reaches the computer', { skip: noRunner }, async () => {
  const big = crypto.randomBytes(15e6);
  await newChat();
  await attach(page, { name: 'big.bin', mimeType: 'application/octet-stream', buffer: big });
  await ui.say('say: Got the big file.');
  await ui.reply(/Got the big file/);
  const id = await chatId(), ref = await until('the reference of the big file', async () => { const b = await blockOf(page, id); return b && b.stored && b; }, 120000);
  assert.deepEqual([ref.stored.kind, ref.stored.size], ['binary', big.length]);
  await until('the chat on the server with the reference', async () => serverChat(id).includes(ref.stored.fid));
  await ui.reload();                                   // this page no longer holds the bytes it was given
  const runs = [], watch = r => { if (r.method() === 'POST' && new URL(r.url()).pathname === '/api/sandbox/run') { try { runs.push(r.postDataJSON()); } catch { /* not JSON */ } } };
  page.on('request', watch);
  await ui.sl(() => { const S = window.__sl.S; S.sandbox.on = true; S.sandbox.approve = 'never'; window.__sl.saveSettings(); window.__sl.renderModes(); });
  try {
    await openChat(page, id);
    await ui.say('run: sha256sum /workspace/data/big.bin');
    await ui.reply(/Result:/, 180000);
    assert.ok(runs.some(b => (b.files || []).some(f => f.name === 'big.bin' && Buffer.from(f.b64, 'base64').equals(big))), 'the file went along to the computer');
    assert.match(sent().pop().results.join('\n'), new RegExp(sha(big) + '\\s+/workspace/data/big\\.bin'));
  } finally {
    page.off('request', watch);
    await ui.sl(() => { const S = window.__sl.S; S.sandbox.on = false; window.__sl.saveSettings(); window.__sl.renderModes(); });
  }
});

test('an export holds the files themselves, and an import into another account puts them on the server there', async () => {
  await ui.reload();                                   // the bytes come from the server, not from the memory of the page
  const [dl] = await Promise.all([page.waitForEvent('download', { timeout: 60000 }),
    page.evaluate(async () => { const { exportChats } = await import('/app/ui/backup.js'); await exportChats(); })]);
  const file = fs.readFileSync(await dl.path()), out = JSON.parse(file);
  const b = out.chats.find(c => c.id === picChat).messages[0].content[0];
  assert.deepEqual([b.type, b.fileName, b.source && b.source.media_type, !!b.source && b.source.data === B64, 'stored' in b], ['image', 'photo.png', 'image/png', true, false]);
  assert.ok(!file.includes(picRef.stored.key), 'no key of a file on the server in the export');
  const other = await stack({ env: { FILES_MIN_FREE_MB: '0' } }), two = await open(other);
  try {
    await two.page.route(/^http:\/\/localhost:\d+\//, r => r.abort('connectionrefused'));
    await two.use('anthropic', 'claude-haiku-5-5');
    await two.sl(() => { window.__sl.S.autoTitle = false; window.__sl.saveSettings(); });
    await two.page.setInputFiles('#importFile', { name: 'sleutel-chats.json', mimeType: 'application/json', buffer: file });
    const ref = await until('the imported picture on the server of the other account', async () => { const x = await blockOf(two.page, picChat); return x && x.stored && x; }, 90000);
    assert.deepEqual([ref.stored.chat, ref.stored.kind, ref.stored.size, ref.stored.sha], [picChat, 'image', PNG.length, sha(PNG)]);
    assert.deepEqual((await listed(two.page, picChat)).files.map(f => f.fid), [ref.stored.fid]);
    await openChat(two.page, picChat);
    await two.say('say: Imported.');
    await two.reply(/Imported/);
    assert.deepEqual(imagesIn(other.model.requests.filter(r => r.body && r.body.stream).pop()), [B64]);
    assert.deepEqual(two.errors.filter(e => !/Failed to load resource/.test(e)), []);
  } finally { await two.close(); await other.stop(); }
});

test('a branch keeps copies of the files of its chat on the server: they stay when the first chat is deleted', async () => {
  await ui.reload();
  await openChat(page, picChat);
  const n = await page.evaluate(() => window.__sl.chats.length);
  await page.locator('.msg-assistant').first().getByRole('button', { name: 'Branch from here' }).click();
  const branch = await until('the branch', () => page.evaluate(n => { const c = window.__sl.current(); return window.__sl.chats.length > n && c && c.branchOf ? c.id : ''; }, n));
  const copy = await blockOf(page, branch);
  assert.ok(copy.stored && copy.stored.chat === branch && copy.stored.fid !== picRef.stored.fid, 'the branch refers to a copy of its own');
  assert.deepEqual([copy.stored.key, copy.stored.sha, copy.stored.thumb], [picRef.stored.key, picRef.stored.sha, picRef.stored.thumb]);
  assert.deepEqual((await listed(page, branch)).files.map(f => f.fid), [copy.stored.fid]);
  await until('the branch on the server', async () => serverChat(branch).includes(copy.stored.fid));
  // The first chat is deleted; the server removes its files at once (FILES_GRACE_DAYS=0).
  await openChat(page, picChat);
  // Close of the toast makes the delete (since UX-FEATURES there is no question: it takes the place of Delete chat).
  await page.click('#topTitleBtn'); await page.click('.menu button:has-text("Delete")'); await page.click('#toast .toast-x');
  await until('the file of the first chat gone from the server', () => page.evaluate(async p => (await fetch(p)).status === 404, `/api/files/${picChat}/${picRef.stored.fid}`), 30000);
  await ui.reload();
  await openChat(page, branch);
  await ui.say('say: Still there.');
  await ui.reply(/Still there/);
  assert.deepEqual(imagesIn(sent().pop()), [B64], 'the branch still sends the picture');
});

test('the page logged no errors', () => { assert.deepEqual(ui.errors.filter(e => !/Failed to load resource/.test(e)), []); });
