'use strict';
// What one device does with the files on the Sleutel server never undoes what another device of the same person did
// (web/app/core/stored.js). A device does not know what another holds and has not sent yet, nor what another did since
// its last pull: 'Remove files no chat uses' spares a file that another device may still refer to, and a person's delete
// takes along only the files its own copy of the chat used. Every test has devices of its own on one Sleutel (see lib.js):
//   SLEUTEL_RUNNER_URL=http://127.0.0.1:18790 SLEUTEL_RUNNER_TOKEN=test node --test test/ui/server-files-devices.test.js
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto'), http = require('http'), zlib = require('zlib');
const { stack, open, done, sleep } = require('./lib');

let app;
// The server keeps the files of a deleted chat for a week (FILES_GRACE_DAYS=7, its default), so that a file that goes at
// once went because a page removed it.
before(async () => { app = await stack({ env: { FILES_MIN_FREE_MB: '0', FILES_GRACE_DAYS: '7' } }); });
after(async () => { if (app) await app.stop(); await done(); });

// A device of the account of the test, ready to send messages to the pretend Claude.
async function device() {
  const u = await open(app);
  await u.page.route(/^http:\/\/localhost:\d+\//, r => r.abort('connectionrefused'));
  await u.use('anthropic', 'claude-haiku-5-5');
  await u.sl(() => { const S = window.__sl.S; S.autoTitle = false; window.__sl.saveSettings(); });
  return u;
}
// A picture of about 0.9 MB that the browser can draw (random pixels, stored without compression).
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
const DAY = 86400e3;
const until = async (what, check, ms = 30000) => { const end = Date.now() + ms; for (;;) { const v = await check(); if (v) return v; if (Date.now() > end) throw new Error('waited in vain for ' + what); await sleep(150); } };
const words = n => Array.from({ length: n }, (_, i) => 'word' + i).join(' ');
async function attach(p, files) { const n = await p.locator('#chips .chip').count(); await p.setInputFiles('#file', files); await p.waitForFunction(k => document.querySelectorAll('#chips .chip').length === k, n + [].concat(files).length, { timeout: 60000 }); }
async function newChat(u) { await u.page.waitForSelector('#send[aria-label="Send message"]'); await u.page.click('#newChat'); }
const has = (u, id) => u.sl(id => window.__sl.chats.some(c => c.id === id), id);
// The first reference to a file on the server in a chat of the device, or null.
const refIn = (u, id) => u.sl(id => { const c = window.__sl.chats.find(x => x.id === id); const b = c && c.messages.flatMap(m => m.content || []).find(x => x && x.stored); return b ? b.stored : null; }, id);
// Delete in the menu of the open chat, and Delete chat in the question.
async function deleteOpen(u, id) {
  await u.sl(id => window.__sl.openChat(id), id);
  await u.page.click('#topTitleBtn'); await u.page.click('.menu button:has-text("Delete")'); await u.page.click('#cfYes');
  await u.page.waitForFunction(() => !document.getElementById('confirm').open);
}
// The API, asked straight (the test stack signs everybody in as the account of the test).
const direct = (method, route, body) => new Promise((ok, no) => {
  const r = http.request({ host: '127.0.0.1', port: app.apiPort, path: '/api' + route, method, headers: { 'content-type': 'application/json', 'x-sleutel': '1' } }, res => {
    let b = ''; res.on('data', d => { b += d; }); res.on('end', () => { try { ok({ status: res.statusCode, json: JSON.parse(b) }); } catch { ok({ status: res.statusCode, json: null }); } });
  });
  r.on('error', no); r.end(method === 'GET' ? undefined : JSON.stringify(body || {}));
});
const filesOf = async id => ((await direct('GET', '/files?chat=' + id)).json || { files: [] }).files;
const statusOf = async s => (await direct('GET', `/files/${s.chat}/${s.fid}`)).status;
const synced = async () => (await direct('GET', '/sync?since=0')).json;
const onServer = async id => (await synced()).chats.map(r => r.data).find(c => c && c.id === id) || null;
// The list of deleted chats whose files a page still has to remove (LSK('files.v1').gone).
const goneList = u => u.sl(async () => { const { LSK } = await import('/app/core/storage.js'); try { return JSON.parse(localStorage.getItem(LSK('files.v1')) || '{}').gone || []; } catch { return 'unreadable'; } });
test('Files no chat uses spares a file that another device refers to and has not sent yet, also in a chat of its own the server does not know', async () => {
  const one = await device(), two = await device();
  try {
    await newChat(one);
    await one.say('say: Shared chat.'); await one.reply(/Shared chat/);
    const id = await one.sl(() => window.__sl.current().id);
    await until('the chat on the server', () => onServer(id));
    await until('the chat on the other device', async () => { await two.sl(() => window.__sl.sync.pull()); return has(two, id); });
    // The other device (a phone, say) sends a picture in that chat and one in a new chat, and goes away before its pushes
    // reach the server: the files are up, its chats refer to them, but no other device knows.
    await two.page.route('**/api/batch', r => r.abort('internetdisconnected'));
    await two.sl(id => window.__sl.openChat(id), id);
    await attach(two.page, { name: 'phone.png', mimeType: 'image/png', buffer: png(600, 580) });
    await two.say('say: From the phone.'); await two.reply(/From the phone/);
    await newChat(two);
    await attach(two.page, { name: 'new.png', mimeType: 'image/png', buffer: png(600, 580) });
    await two.say('say: A chat of the phone.'); await two.reply(/A chat of the phone/);
    const fresh = await two.sl(() => window.__sl.current().id);
    const s = await until('the reference on the phone', () => refIn(two, id), 60000), t = await until('the other reference', () => refIn(two, fresh), 60000);
    assert.equal(JSON.stringify(await onServer(id)).includes(s.fid), false, 'the server\'s copy of the chat does not refer to the file yet');
    assert.deepEqual((await filesOf(fresh)).map(f => f.state), ['waiting'], 'the server does not know the new chat');

    // Two days later, on the first device, in step with the server.
    await one.sl(off => { const real = Date.now.bind(Date); window.__nowBack = () => { Date.now = real; }; Date.now = () => real() + off; }, 2 * DAY);
    try {
      await one.sl(() => window.__sl.sync.pull());
      const offered = await one.sl(async () => {
        const { serverFiles, unusedOnServer } = await import('/app/core/stored.js');
        return (unusedOnServer((await serverFiles()).files) || []).map(f => f.chat + '/' + f.fid);
      });
      assert.deepEqual(offered, [], 'neither file is offered');
      await one.sl(() => window.__sl.openSettingsTab('storage'));
      const names = await one.page.$$eval('#setStorage section:has(> .set-section-head #ss-storServer) .set-row-name', n => n.map(x => x.textContent));
      assert.ok(names.includes('Attachments') && !names.includes('Files no chat uses'), `no row offers them (${JSON.stringify(names)})`);
      await one.page.keyboard.press('Escape');
    } finally { await one.sl(() => window.__nowBack && window.__nowBack()); }

    // The phone is back: its chats go up, and their pictures are there.
    await two.page.unroute('**/api/batch');
    await two.sl(() => window.__sl.sync.push());
    await until('the phone\'s message on the server', async () => JSON.stringify(await onServer(id)).includes(s.fid));
    assert.equal(await statusOf(s), 200);
    assert.equal(await statusOf(t), 200);
  } finally { await one.close(); await two.close(); }
});

test('a chat deleted on one device while another sends a picture in it keeps that picture when the other device brings the chat back', async () => {
  const one = await device(), two = await device();
  try {
    await newChat(one);
    await one.say('say: Shared again.'); await one.reply(/Shared again/);
    const id = await one.sl(() => window.__sl.current().id);
    await until('the chat on the server', () => onServer(id));
    await until('the chat on the other device', async () => { await two.sl(() => window.__sl.sync.pull()); return has(two, id); });
    // The other device sends a picture; its file is up while the reply is still being written.
    await two.sl(id => window.__sl.openChat(id), id);
    await attach(two.page, { name: 'phone.png', mimeType: 'image/png', buffer: png(600, 580) });
    await two.say('slow: ' + words(150));
    const f = await until('the file up while the reply is written', async () => (await filesOf(id)).find(x => x.done > 0));
    // Meanwhile the person deletes the chat on the first device, which knew nothing of that picture.
    await deleteOpen(one, id);
    await until('the delete on the server', async () => (await synced()).deleted.includes(id));
    await until('the first device done with its delete', async () => (await goneList(one)).length === 0, 30000);
    await sleep(2000);
    assert.equal(await statusOf({ chat: id, fid: f.fid }), 200, 'the first device removed only what its copy of the chat used');
    // The reply ends; the other device keeps the chat (it changed there) and puts it back with its new message.
    await two.reply(/word149/, 90000);
    const s = await until('the reference on the other device', () => refIn(two, id), 60000);
    await two.sl(() => window.__sl.sync.push());
    await until('the chat back on the server with the picture', async () => JSON.stringify(await onServer(id)).includes(s.fid));
    assert.equal(await statusOf(s), 200, 'the chat that came back keeps its new picture');
  } finally { await one.close(); await two.close(); }
});
