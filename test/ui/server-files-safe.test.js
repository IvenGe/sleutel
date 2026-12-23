'use strict';
// The files Sleutel keeps on its server (web/app/core/stored.js) and a chat that comes from elsewhere: an imported chat
// can hold any text where a reference keeps its ids and its small picture. Such a chat makes the page call no other
// address of the API and fetch nothing from another site. And under the privacy mask, what goes out of a stored text
// file is what the local model reads for names, also when the file cannot be fetched a second time (Sleutel locked
// while it reads). With a Sleutel of its own (see lib.js):
//   SLEUTEL_RUNNER_URL=http://127.0.0.1:18790 SLEUTEL_RUNNER_TOKEN=test node --test test/ui/server-files-safe.test.js
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto'), http = require('http'), zlib = require('zlib');
const { stack, open, done, sleep } = require('./lib');

let app, ui, page;
const seen = [];                                     // every request of the page to the API: [method, path, search]
before(async () => {
  app = await stack({ env: { FILES_MIN_FREE_MB: '0' } }); ui = await open(app); page = ui.page;
  await page.route(/^http:\/\/localhost:\d+\//, r => r.abort('connectionrefused'));
  page.on('request', r => { const u = new URL(r.url()); if (u.pathname.startsWith('/api/')) seen.push([r.method(), u.pathname, u.search]); });
  await ui.use('anthropic', 'claude-haiku-5-5');
  await ui.sl(() => { const S = window.__sl.S; S.autoTitle = false; window.__sl.saveSettings(); });
});
after(async () => { if (ui) await ui.close(); if (app) await app.stop(); await done(); });

// A picture of about 1 MB (random pixels, stored without compression): large enough to be kept on the server.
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
const PNG = png(600, 580);
const until = async (what, check, ms = 30000) => { const end = Date.now() + ms; for (;;) { const v = await check(); if (v) return v; if (Date.now() > end) throw new Error('waited in vain for ' + what); await sleep(150); } };
async function attach(p, files) { const n = await p.locator('#chips .chip').count(); await p.setInputFiles('#file', files); await p.waitForFunction(k => document.querySelectorAll('#chips .chip').length === k, n + [].concat(files).length, { timeout: 60000 }); }
async function newChat(p = page) { await p.waitForSelector('#send[aria-label="Send message"]'); await p.click('#newChat'); }
const chatId = (p = page) => p.evaluate(() => window.__sl.current().id);
const blockOf = (p, id) => p.evaluate(id => { const c = window.__sl.chats.find(x => x.id === id); return c && c.messages[0].content[0]; }, id);
const openChat = (p, id) => p.evaluate(id => window.__sl.openChat(id), id);
const importJson = (p, obj) => p.setInputFiles('#importFile', { name: 'sleutel-chats.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(obj)) });
const LINE = name => `<file name="${name}" type="image/png" size="1.0 MB">[This is a binary file. It is kept on the Sleutel server; reload the page to use it.]</file>`;
const tasksNow = () => page.evaluate(async () => (await (await fetch('/api/tasks')).json()).tasks);

let ref = null;
test('a picture kept on the server, to refer to in the chats imported below', async () => {
  await newChat();
  await attach(page, { name: 'photo.png', mimeType: 'image/png', buffer: PNG });
  await ui.say('say: Got the picture.');
  await ui.reply(/Got the picture/);
  const id = await chatId();
  ref = await until('the reference', async () => { const b = await blockOf(page, id); return b && b.stored && b; });
});

test('an imported chat whose id is a path makes the page call no other address of the API, and the scheduled tasks stay', async () => {
  const made = await page.evaluate(async () => {
    const r = await fetch('/api/tasks', { method: 'PUT', headers: { 'content-type': 'application/json', 'x-sleutel': '1' },
      body: JSON.stringify({ tasks: [{ id: 'task0001', title: 'Keep me', prompt: 'Say hello', time: '08:00', repeat: 'daily' }] }) });
    return r.json();
  });
  assert.equal(made.tasks.length, 1, 'a scheduled task to start with');
  const from = seen.length;
  // The chat refers to the picture of another chat: an import copies such a file under the chat's own id, which the
  // browser would put in the address as it is ('..' goes up a step, '?' starts a query: PUT /api/tasks).
  const id = '../tasks?', other = { ...ref.stored, chat: '../tasks?' };
  await importJson(page, { app: 'sleutel', version: 2, chats: [
    { id, title: 'Imported', updatedAt: Date.now(), messages: [{ role: 'user', content: [{ type: 'text', fileName: 'photo.png', text: LINE('photo.png'), stored: { ...ref.stored } }] },
      { role: 'assistant', content: [{ type: 'text', text: 'ok' }] }] },
    // And one whose reference names such a chat itself: showing it, opening the picture and sending it go nowhere else.
    { id: 'imported-0002', title: 'Imported too', updatedAt: Date.now(), messages: [{ role: 'user', content: [{ type: 'text', fileName: 'other.png', text: LINE('other.png'), stored: other }] },
      { role: 'assistant', content: [{ type: 'text', text: 'ok' }] }] }] });
  await until('the import', () => page.evaluate(() => window.__sl.chats.some(c => c.id === 'imported-0002')));
  await openChat(page, 'imported-0002');
  const file = page.locator('.msg-user .msg-files > *').first();
  await file.waitFor();
  if (await file.evaluate(x => x.tagName === 'BUTTON')) { await file.click(); await sleep(1000); await page.keyboard.press('Escape'); }
  await ui.say('say: Imported.');
  await ui.reply(/Imported/);
  await sleep(1500);
  const since = seen.slice(from);
  assert.deepEqual(since.filter(([, p, q]) => p.startsWith('/api/tasks') || q.includes('/')), [], 'no call to another address of the API');
  assert.deepEqual(since.filter(([m, p]) => m !== 'GET' && !/^\/api\/(files\/|batch$|settings$|projects$)/.test(p)), [], 'nothing changed outside the files and the sync');
  assert.deepEqual((await tasksNow()).map(t => t.title), ['Keep me'], 'the scheduled task is still there');
});

test('an imported picture whose small picture is an address is shown without fetching it', async () => {
  const hits = [];
  const srv = http.createServer((q, r) => { hits.push(q.url); r.writeHead(200, { 'content-type': 'image/gif' }); r.end(Buffer.from('R0lGODlhAQABAAAAACw=', 'base64')); });
  await new Promise(r => srv.listen(0, '127.0.0.1', r));
  const port = srv.address().port, id = 'imp' + crypto.randomBytes(6).toString('hex');
  try {
    const stored = { v: 1, chat: id, fid: 'A'.repeat(22), kind: 'image', media_type: 'image/png', size: 1000000, part: 8388608, key: 'B'.repeat(43), sha: '0'.repeat(64),
      thumb: `http://127.0.0.1:${port}/pixel.gif?who=victim` };
    await importJson(page, { app: 'sleutel', version: 2, chats: [{ id, title: 'A shared chat', updatedAt: Date.now(),
      messages: [{ role: 'user', content: [{ type: 'text', fileName: 'holiday.png', text: LINE('holiday.png'), stored }, { type: 'text', text: 'look' }] },
        { role: 'assistant', content: [{ type: 'text', text: 'Nice.' }] }] }] });
    await until('the imported chat', () => page.evaluate(id => window.__sl.chats.some(c => c.id === id), id));
    await openChat(page, id);
    // The picture shows as its name, which opens it; the address is never drawn.
    const chip = page.locator('.msg-user .msg-files button.chip');
    await chip.waitFor();
    assert.equal(await chip.getAttribute('aria-label'), 'Open holiday.png');
    assert.equal(await page.locator('.msg-user .msg-files img').count(), 0);
    await chip.click();
    await until('the note of the panel', () => page.evaluate(() => { const n = document.querySelector('#panel[open] .pn-note'); return n && !/^Fetching/.test(n.textContent) && n.textContent; }));
    assert.equal(await page.evaluate(() => { const i = document.querySelector('#panel[open] img.pn-pic'); return !i || i.hidden || !i.getAttribute('src'); }), true);
    await page.keyboard.press('Escape');
    await sleep(1000);
    assert.deepEqual(hits, [], 'nothing was fetched from the other site');
  } finally { srv.close(); }
});

test('under the privacy mask a stored text file is read for names as it is sent, also when Sleutel is locked while the local model reads', async () => {
  const PASS = 'correct horse battery staple';
  await ui.sl(() => window.__sl.openSettingsAt('lockRow'));
  await page.click('#lockRow button:has-text("Encrypt with a passphrase")');
  await page.fill('#ed-p1', PASS); await page.fill('#ed-p2', PASS); await page.click('#edSave');
  await page.waitForFunction(() => document.getElementById('toast').textContent === 'Encryption is on', null, { timeout: 20000 });
  await page.evaluate(() => { const d = document.getElementById('settings'); if (d.open) d.close(); });
  // A text of about 400 kB with one name in it, kept on the server.
  const TEXT = 'minutes of the meeting, written by Sofie Janssens.\n' + 'and then the meeting went on about nothing much at all.\n'.repeat(7000);
  await newChat();
  await attach(page, { name: 'notes.txt', mimeType: 'text/plain', buffer: Buffer.from(TEXT) });
  await ui.say('say: Got the notes.');
  await ui.reply(/Got the notes/);
  const id = await chatId();
  await until('the reference of the notes', async () => { const b = await blockOf(page, id); return b && b.stored && b; });
  const forNames = r => JSON.stringify(r.body).includes('List the personal names');
  let release = () => {};
  const hold = async route => { if ((route.request().postData() || '').includes('List the personal names') && !held++) await gate; await route.continue(); };
  let held = 0; const gate = new Promise(r => { release = r; });
  try {
    await ui.use('local', 'local-test-model'); await ui.use('anthropic', 'claude-haiku-5-5');
    await ui.sl(() => { const S = window.__sl.S; S.mask.on = true; S.mask.detect = true; S.mask.wait = 0; window.__sl.saveSettings(); });
    app.model.script(r => forNames(r) ? { text: JSON.stringify(['Sofie Janssens'].filter(n => r.said.includes(n))) } : null);
    // The first question for names waits until Sleutel is locked (Settings › Security › Lock now).
    await page.route('**/local/v1/**', hold);
    const n = app.model.requests.length;
    await ui.say('say: Summarise the notes.');
    await until('a question for names', () => held > 0);
    await ui.sl(() => window.__sl.openSettingsAt('lockRow'));
    await page.click('#lockNow');
    await until('locked', () => page.evaluate(() => !!document.querySelector('#unlock[open]')));
    release();
    const out = await until('the request to the service, or the end of the reply', async () => {
      const r = app.model.requests.slice(n).find(x => x.body && x.body.stream);
      if (r) return { sent: true, body: JSON.stringify(r.body) };
      const busy = await page.evaluate(() => !!document.querySelector('#send[aria-label="Stop reply"]'));
      return !busy && (await sleep(3000), !app.model.requests.slice(n).some(x => x.body && x.body.stream)) ? { sent: false } : null;
    }, 90000);
    const read = app.model.requests.slice(n).filter(forNames).some(r => r.said.includes('Sofie Janssens'));
    assert.ok(!(out.sent && out.body.includes('Sofie Janssens')), 'a name of the notes went to the service unmasked');
    if (out.sent) assert.ok(read, 'what went out of the notes was read for names');
  } finally {
    release(); await page.unroute('**/local/v1/**', hold); app.model.script(null);
    await page.fill('#ulPass', PASS); await page.click('#ulGo');
    await page.waitForFunction(() => !document.getElementById('unlock').open, null, { timeout: 20000 });
    await ui.sl(() => { const S = window.__sl.S; S.mask.on = false; S.localUrl = ''; window.__sl.saveSettings(); });
  }
});

test('the page logged no errors', () => { assert.deepEqual(ui.errors.filter(e => !/Failed to load resource/.test(e)), []); });
