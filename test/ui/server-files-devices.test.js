'use strict';
// What one device does with the files on the Sleutel server never undoes what another device of the same person did
// (web/app/core/stored.js). A device does not know what another holds and has not sent yet, nor what another did since
// its last pull: 'Remove files no chat uses' spares a file that another device may still refer to, a person's delete
// takes along only the files its own copy of the chat used, the move of old attachments never brings back a chat that
// another device deleted, two devices moving the same chat put each picture there once, and a move that cannot begin
// sends nothing. Every test has devices of its own on one Sleutel (see lib.js):
//   SLEUTEL_RUNNER_URL=http://127.0.0.1:18790 SLEUTEL_RUNNER_TOKEN=test node --test test/ui/server-files-devices.test.js
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto'), http = require('http'), zlib = require('zlib');
const { stack, open, done, sleep } = require('./lib');
const probe = require('./sync-probe');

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
// A device of the same account whose server keeps no files, from its first request on (as with an older API): it puts no
// file there and removes none. like: a device whose browser it shares.
async function withoutStore(like) {
  const ctx = await like.ctx.browser().newContext({ viewport: { width: 1280, height: 900 }, locale: 'en-US' });
  await ctx.addInitScript(() => { try { localStorage.setItem('sleutel.test', '1'); } catch {} });
  await ctx.route(/\/api\/files(\?|\/|$)/, r => r.fulfill({ status: 404, contentType: 'application/json', body: '{"error":"Not found"}' }));
  const page = await ctx.newPage();
  await page.route(/^http:\/\/localhost:\d+\//, r => r.abort('connectionrefused'));
  await page.goto(app.url);
  for (const end = Date.now() + 30000; ;) {           // the first visit of a device loads the page once more
    try { await page.waitForFunction(() => window.__sl && window.__sl.sync && window.__sl.sync.fresh(), null, { timeout: 3000 }); break; }
    catch (e) { if (Date.now() > end) throw e; }
  }
  return { page, ctx, sl: (fn, arg) => page.evaluate(fn, arg), close: () => ctx.close() };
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
// What each attachment of a chat on the device is now: the fid of its file on the server, or null while it is in the chat.
const refsIn = (u, id) => u.sl(id => { const c = window.__sl.chats.find(x => x.id === id); return c ? c.messages.flatMap(m => m.content || []).filter(b => b.fileName).map(b => b.stored ? b.stored.fid : null) : null; }, id);
// Delete in the menu of the open chat, and Close of the toast that offers Undo, which makes the delete (since UX-FEATURES
// there is no question: Close takes the place of Delete chat in it).
async function deleteOpen(u, id) {
  await u.sl(id => window.__sl.openChat(id), id);
  await u.page.click('#topTitleBtn'); await u.page.click('.menu button:has-text("Delete")'); await u.page.click('#toast .toast-x');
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
// What the server keeps of the chats, read as a device of Release 1 reads it (test/ui/sync-probe.js): the deletes by id.
const synced = async () => { const c = await probe.serverCopy(app); return { ...c, deleted: c.deleted.map(([id]) => id) }; };
// The old chat on the server, as a record: today's server kept such chats, and after the update they are records. It
// goes up as a device of Release 1 sends it.
const keepOnServer = async x => (await probe.asDevice(app, 'laptop').put(x)).rev > 0;
const onServer = async id => (await synced()).chats.map(r => r.data).find(c => c && c.id === id) || null;
// The list of deleted chats whose files a page still has to remove (LSK('files.v1').gone).
const goneList = u => u.sl(async () => { const { LSK } = await import('/app/core/storage.js'); try { return JSON.parse(localStorage.getItem(LSK('files.v1')) || '{}').gone || []; } catch { return 'unreadable'; } });
// The parts of the uploads of a page wait until the test lets them go; creates counts the uploads it began, by chat.
function holdParts(p) {
  let release; const held = new Promise(r => { release = r; }), hits = [], creates = {};
  const hold = async route => {
    const r = route.request(), m = /^\/api\/files\/([^/]+)\/[^/]+(\/\d+)?$/.exec(new URL(r.url()).pathname);
    if (r.method() !== 'PUT' || !m) return route.fallback();
    if (!m[2]) { if (!/"from"/.test(r.postData() || '')) creates[m[1]] = (creates[m[1]] || 0) + 1; return route.fallback(); }
    hits.push(r.url()); await held;
    return route.continue().catch(() => {});
  };
  let on = false;
  return { hits, creates, on: async () => { on = true; await p.route('**/api/files/**', hold); }, off: async () => { release(); if (on) { on = false; await p.unroute('**/api/files/**', hold); } } };
}

// A chat as a page from before the server kept files made it: two large pictures in it as base64.
const T0 = Date.UTC(2026, 10, 3, 12);
const picture = (name, buf) => ({ type: 'image', fileName: name, source: { type: 'base64', media_type: 'image/png', data: buf.toString('base64') } });
const oldChat = (id, title) => ({ id, title, pinned: false, createdAt: T0, updatedAt: T0, messages: [
  { role: 'user', content: [picture('p1.png', png(560, 540)), picture('p2.png', png(560, 540)), { type: 'text', text: 'Two pictures.' }] },
  { role: 'assistant', content: [{ type: 'text', text: 'Seen.' }], provider: 'anthropic', model: 'claude-haiku-5-5' }] });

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

test('a chat deleted on one device while another sends a picture in it keeps that picture when the other device brings the chat back, and the first device never offers it as a file no chat uses', async () => {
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
    // Two days later the first device, in step with the server, does not offer that file as one no chat uses: the server
    // lists its chat as deleted, but the device that sent it can still bring the chat back.
    await one.sl(off => { const real = Date.now.bind(Date); window.__nowBack = () => { Date.now = real; }; Date.now = () => real() + off; }, 2 * DAY);
    try {
      await one.sl(() => window.__sl.sync.pull());
      const offered = await one.sl(async () => {
        const { serverFiles, unusedOnServer } = await import('/app/core/stored.js');
        return (unusedOnServer((await serverFiles()).files) || []).map(x => x.chat + '/' + x.fid);
      });
      assert.deepEqual(offered, [], 'the file of the deleted chat is not offered');
    } finally { await one.sl(() => window.__nowBack && window.__nowBack()); }
    // The reply ends; the other device keeps the chat (it changed there) and puts it back with its new message.
    await two.reply(/word149/, 90000);
    const s = await until('the reference on the other device', () => refIn(two, id), 60000);
    await two.sl(() => window.__sl.sync.push());
    await until('the chat back on the server with the picture', async () => JSON.stringify(await onServer(id)).includes(s.fid));
    assert.equal(await statusOf(s), 200, 'the chat that came back keeps its new picture');
  } finally { await one.close(); await two.close(); }
});

test('a device that has not pulled since another device deleted a chat does not bring the chat back by moving its files', async () => {
  const X = oldChat('c-old-resurrect', 'Old pictures to delete');
  assert.equal(await keepOnServer(X), true);
  const two = await open(app), parts = holdParts(two.page), pushes = [];
  two.page.on('request', r => { if (new URL(r.url()).pathname === '/api/batch' && (r.postData() || '').includes(X.id)) pushes.push(Date.now()); });
  try {
    await parts.on();
    await until('the chat on the second device', async () => { await two.sl(() => window.__sl.sync.pull()); return has(two, X.id); });
    // From here on it is a tab in the background: it no longer pulls (core/sync.js keepInStep). Its move of the pictures
    // is on its way, its first part held.
    await two.sl(() => Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' }));
    await until('the second device moving a picture', () => parts.hits.length > 0);
    await sleep(3000);
    // The first device keeps no files: it moves and removes none, what is looked at is the chat itself.
    const one = await withoutStore(two);
    try {
      await until('the chat on the first device', async () => { await one.sl(() => window.__sl.sync.pull()); return has(one, X.id); });
      await deleteOpen(one, X.id);
      await until('the delete on the server', async () => (await synced()).deleted.includes(X.id));
    } finally { await one.close(); }
    const n = pushes.length;
    await parts.off();
    // The second device finishes what it was doing, but leaves the chat as it is: the server no longer keeps it.
    await until('the second device done with the chat', async () => (await filesOf(X.id)).length === 0 || !!(await onServer(X.id)), 60000);
    await sleep(3000);
    assert.equal(await onServer(X.id), null, 'the deleted chat is not back on the server');
    assert.ok((await synced()).deleted.includes(X.id));
    assert.equal(pushes.length, n, 'the second device did not send the chat again');
    assert.deepEqual(await filesOf(X.id), [], 'nor left a file of it on the server');
    // Once it pulls, the chat is gone there too.
    await two.sl(() => { delete document.visibilityState; return window.__sl.sync.pull(); });
    assert.equal(await has(two, X.id), false);
  } finally { await parts.off(); await two.close(); }
});

test('two devices moving the same old chat at once put each picture on the server once', async () => {
  const X = oldChat('c-old-two-movers', 'Old pictures on two devices');
  const one = await open(app), two = await open(app), h1 = holdParts(one.page), h2 = holdParts(two.page);
  try {
    await h1.on(); await h2.on();
    assert.equal(await keepOnServer(X), true);
    await Promise.all([one.sl(() => window.__sl.sync.pull()), two.sl(() => window.__sl.sync.pull())]);
    // Both begin the move of the first picture before either hears of the other.
    await until('both devices began an upload', () => h1.creates[X.id] > 0 && h2.creates[X.id] > 0);
    await sleep(1000);
    await h1.off(); await h2.off();
    await until('both devices see references only, the same', async () => {
      await Promise.all([one.sl(() => window.__sl.sync.pull()), two.sl(() => window.__sl.sync.pull())]);
      const a = await refsIn(one, X.id), b = await refsIn(two, X.id);
      return a && b && a.length === 2 && a.every(Boolean) && JSON.stringify(a) === JSON.stringify(b);
    }, 120000);
    await sleep(3000);
    const refs = await refsIn(one, X.id), files = await filesOf(X.id), kept = JSON.stringify(await onServer(X.id));
    assert.ok(refs.every(fid => kept.includes(fid)), 'the server\'s copy of the chat refers to them');
    assert.deepEqual(files.filter(f => !refs.includes(f.fid)).map(f => [f.fid, f.size, f.done > 0]), [], 'no second copy is left on the server');
    assert.equal(files.length, 2);
  } finally { await h1.off(); await h2.off(); await one.close(); await two.close(); }
});

test('a device that finds another device moving an old chat leaves the whole chat to it, its pictures of another size too', async () => {
  const X = oldChat('c-old-one-mover', 'Old pictures of two sizes');
  X.messages[0].content[1] = picture('p2.png', png(500, 480));
  const one = await open(app), two = await open(app), h1 = holdParts(one.page), h2 = holdParts(two.page);
  try {
    await h1.on(); await h2.on();
    assert.equal(await keepOnServer(X), true);
    await one.sl(() => window.__sl.sync.pull());
    const first = await until('a device began the move', () => h1.creates[X.id] > 0 ? 'one' : h2.creates[X.id] > 0 ? 'two' : null);
    // The other device hears of the chat while the first one sends its first picture.
    const [other, later] = first === 'one' ? [two, h2] : [one, h1];
    await other.sl(() => window.__sl.sync.pull());
    await until('the other device began the move', () => later.creates[X.id] > 0);
    await sleep(4000);
    assert.equal(later.creates[X.id], 1, 'the other device began no upload of the other picture');
    assert.equal(later.hits.length, 0, 'nor sent a part of the chat');
    await h1.off(); await h2.off();
    await until('both devices see references only, the same', async () => {
      await Promise.all([one.sl(() => window.__sl.sync.pull()), two.sl(() => window.__sl.sync.pull())]);
      const a = await refsIn(one, X.id), b = await refsIn(two, X.id);
      return a && b && a.length === 2 && a.every(Boolean) && JSON.stringify(a) === JSON.stringify(b);
    }, 120000);
    await sleep(3000);
    const refs = await refsIn(one, X.id), files = await filesOf(X.id), kept = JSON.stringify(await onServer(X.id));
    assert.ok(refs.every(fid => kept.includes(fid)), 'the server\'s copy of the chat refers to them');
    assert.deepEqual(files.filter(f => !refs.includes(f.fid)).map(f => [f.fid, f.size, f.done > 0]), [], 'no second copy is left on the server');
    assert.equal(files.length, 2);
  } finally { await h1.off(); await h2.off(); await one.close(); await two.close(); }
});

test('with no room on the server, a move that cannot begin does not send the unchanged chat to the server again', async () => {
  const X = oldChat('c-old-no-room', 'Old pictures, no room');
  const one = await open(app), pushes = [], tried = [];
  try {
    await one.page.route('**/api/files/**', r => {
      if (r.request().method() !== 'PUT' || !/^\/api\/files\/[^/]+\/[^/]+$/.test(new URL(r.request().url()).pathname)) return r.fallback();
      tried.push(Date.now());
      return r.fulfill({ status: 507, contentType: 'application/json', body: JSON.stringify({ error: 'quota', used: 0, quota: 1 }) });
    });
    one.page.on('request', r => { if (new URL(r.url()).pathname === '/api/batch' && (r.postData() || '').includes(X.id)) pushes.push((r.postData() || '').length); });
    assert.equal(await keepOnServer(X), true);
    await one.sl(() => window.__sl.sync.pull());
    await until('a move tried', () => tried.length > 0);
    await sleep(4000);
    // The page loaded again tries once more (right after its first pull, while it is still getting ready).
    const again = tried.length;
    await one.reload();
    await until('a move tried after the reload', () => tried.length > again);
    await sleep(4000);
    assert.deepEqual(pushes, [], 'the chat did not change for anyone, and is not sent again');
    assert.deepEqual((await refsIn(one, X.id)), [null, null], 'its pictures stay in it');
  } finally { await one.close(); }
});
