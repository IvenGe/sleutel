'use strict';
// A chat a person deletes takes its files on the Sleutel server along (web/app/core/stored.js removeGone), once the
// server has the delete: the delete goes up with the push, and the page then removes the chat's files there, also when it
// was offline at the delete or loaded again since. A delete the page only infers (the chat is gone from this browser) or
// one made on another device leaves the files to the server, which keeps them for FILES_GRACE_DAYS. Any delete stops the
// uploads of its chat here. Without the store, without an account and for a private chat nothing is sent. With a
// Sleutel of its own (see lib.js):
//   SLEUTEL_RUNNER_URL=http://127.0.0.1:18790 SLEUTEL_RUNNER_TOKEN=test node --test test/ui/server-files-delete.test.js
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto'), http = require('http'), zlib = require('zlib');
const { stack, open, done, sleep } = require('./lib');
const probe = require('./sync-probe');

let app, ui, page;
const seen = [];                                     // what the page did, in order: [method, path] of /api/files and /api/batch
// The server keeps the files of a deleted chat for a week (FILES_GRACE_DAYS=7, its default), so that a file that goes at
// once went because the page removed it.
before(async () => {
  app = await stack({ env: { FILES_MIN_FREE_MB: '0', FILES_GRACE_DAYS: '7' } }); ui = await open(app); page = ui.page;
  await page.route(/^http:\/\/localhost:\d+\//, r => r.abort('connectionrefused'));
  watch(page, seen);
  await ui.use('anthropic', 'claude-haiku-5-5');
  await ui.sl(() => { const S = window.__sl.S; S.autoTitle = false; window.__sl.saveSettings(); });
});
after(async () => { if (ui) await ui.close(); if (app) await app.stop(); await done(); });

// The requests to the store, and the end of each batch of the sync with the ids it deleted ('batch-done').
function watch(p, list) {
  p.on('request', r => { const u = new URL(r.url()); if (u.pathname.startsWith('/api/files')) list.push([r.method(), u.pathname]); });
  p.on('requestfinished', r => {
    const u = new URL(r.url());
    if (u.pathname !== '/api/batch') return;
    let del = []; try { del = JSON.parse(r.postData() || '{}').del || []; } catch {}
    list.push(['batch-done', del]);
  });
}

// A picture of about 1 MB that the browser can draw (random pixels, stored without compression).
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
async function attach(p, files) { const n = await p.locator('#chips .chip').count(); await p.setInputFiles('#file', files); await p.waitForFunction(k => document.querySelectorAll('#chips .chip').length === k, n + [].concat(files).length, { timeout: 60000 }); }
async function newChat(p = page) { await p.waitForSelector('#send[aria-label="Send message"]'); await p.click('#newChat'); }
const chatId = (p = page) => p.evaluate(() => window.__sl.current().id);
const openChat = (p, id) => p.evaluate(id => window.__sl.openChat(id), id);
const blockOf = (p, id, i = 0) => p.evaluate(([id, i]) => { const c = window.__sl.chats.find(x => x.id === id); return c && c.messages[i] && c.messages[i].content[0]; }, [id, i]);
const refOf = (p, id, i = 0) => until('the reference in the chat', async () => { const b = await blockOf(p, id, i); return b && b.stored && b.stored; }, 60000);
// What the server says about the files, asked by the page (it is signed in) or, while the page cannot reach the API,
// straight from the API (the test stack signs everybody in as the account of the test).
const listed = (p, id) => p.evaluate(async id => { const r = await fetch('/api/files' + (id ? '?chat=' + id : '')); return r.ok ? r.json() : { status: r.status }; }, id);
const fileStatus = (p, s) => p.evaluate(async path => (await fetch(path)).status, `/api/files/${s.chat}/${s.fid}`);
const direct = route => new Promise((ok, no) => {
  http.get({ host: '127.0.0.1', port: app.apiPort, path: '/api' + route }, r => { let b = ''; r.on('data', d => { b += d; }); r.on('end', () => { try { ok({ status: r.statusCode, json: JSON.parse(b) }); } catch { ok({ status: r.statusCode, json: null }); } }); }).on('error', no);
});
const filesOf = async id => ((await direct('/files?chat=' + id)).json || { files: [] }).files;
// The list of deleted chats whose files this page still has to remove (LSK('files.v1').gone).
const goneList = p => p.evaluate(async () => { const { LSK } = await import('/app/core/storage.js'); try { return JSON.parse(localStorage.getItem(LSK('files.v1')) || '{}').gone || []; } catch { return 'unreadable'; } });
// The server's copy of a chat, and its deletes, read as a device of Release 1 reads them (test/ui/sync-probe.js).
const onServer = id => probe.chatOnServer(app, id);
const pushed = id => until('the chat on the server', () => onServer(id), 30000);
const deletedOnServer = id => until('the delete on the server', async () => (await probe.serverCopy(app)).deleted.some(([d]) => d === id), 60000);
// A new chat with a picture that went to the server, and that chat on the server with its reference.
async function chatWithPicture(p, u, say) {
  await newChat(p);
  await attach(p, { name: 'photo.png', mimeType: 'image/png', buffer: png(600, 580) });
  await u.say(`say: ${say}`);
  await u.reply(new RegExp(say));
  const id = await chatId(p), s = await refOf(p, id);
  await until('the reference on the server', async () => JSON.stringify((await onServer(id)) || '').includes(s.fid), 30000);
  return { id, s };
}
// Delete in the menu of the open chat (its title above the conversation), and Close of the toast that offers Undo, which
// makes the delete (since UX-FEATURES there is no question: Close takes the place of Delete chat in it).
async function deleteOpen(p) {
  await p.click('#topTitleBtn'); await p.click('.menu button:has-text("Delete")'); await p.click('#toast .toast-x');
  await p.waitForFunction(() => !document.getElementById('confirm').open);
}

test('a deleted chat takes its files on the server along, once the server has the delete', async () => {
  const { id, s } = await chatWithPicture(page, ui, 'Delete me.');
  assert.equal(await fileStatus(page, s), 200);
  const from = seen.length;
  await openChat(page, id);
  await deleteOpen(page);
  await until('the file gone from the server', async () => await fileStatus(page, s) === 404, 30000);
  assert.deepEqual((await listed(page)).files.filter(f => f.chat === id), [], 'the server lists nothing of the chat');
  // The chat's files went only after the batch that carried its delete was answered: each file its copy here used.
  const after = seen.slice(from), carried = after.findIndex(([m, del]) => m === 'batch-done' && del.includes(id));
  const removed = after.findIndex(([m, p]) => m === 'DELETE' && p === `/api/files/${id}/${s.fid}`);
  assert.ok(carried >= 0, 'the delete went up');
  assert.ok(removed > carried, `the files went after the delete was answered (${JSON.stringify(after)})`);
  assert.deepEqual(await goneList(page), [], 'nothing is left to remove');
});

test('a chat deleted while the server cannot be reached takes its files along once it can, also after a reload in between', async () => {
  const { id, s } = await chatWithPicture(page, ui, 'Offline delete.');
  // This device has heard back from the server since the chat last went up. (Otherwise the first pull after the reload
  // brings that copy of the chat back, as a chat this device does not have: the sync takes it in again, before its delete
  // could go up, and the chat keeps its files, as the next test shows.)
  await ui.sl(() => window.__sl.sync.pull());
  const away = u => u.pathname.startsWith('/api/'), cut = r => r.abort('internetdisconnected');
  await page.route(away, cut);
  let routed = true;
  try {
    await openChat(page, id);
    await deleteOpen(page);
    assert.deepEqual(await goneList(page), [id], 'the page notes that the files of the chat are to go');
    await sleep(3000);
    assert.deepEqual((await filesOf(id)).map(f => [f.fid, f.state]), [[s.fid, 'live']], 'the server still has the chat and its file');
    await page.reload();
    await page.waitForFunction(() => !!window.__sl);
    assert.deepEqual(await goneList(page), [id], 'the note is kept over a reload');
    const from = seen.length;
    await page.unroute(away, cut); routed = false;
    // The page finds the server again by itself (it tries every 20 seconds), pushes the delete, then removes the files.
    await until('the file gone from the server', async () => (await direct(`/files/${s.chat}/${s.fid}`)).status === 404, 90000);
    const after = seen.slice(from), carried = after.findIndex(([m, del]) => m === 'batch-done' && del.includes(id));
    const removed = after.findIndex(([m, p]) => m === 'DELETE' && p === `/api/files/${id}/${s.fid}`);
    assert.ok(carried >= 0 && removed > carried, `the files went after the delete was answered (${JSON.stringify(after)})`);
    await until('the note emptied', async () => (await goneList(page)).length === 0);
    await ui.ready();
  } finally { if (routed) await page.unroute(away, cut); }
});

test('a delete whose push the server refuses for a while still takes the files along once it goes up', async () => {
  const { id, s } = await chatWithPicture(page, ui, 'Refused for a while.');
  await ui.sl(() => window.__sl.sync.pull());
  // The server refuses every push for a while (its pulls go well meanwhile, and each says it still keeps the chat).
  const refuse = r => r.fulfill({ status: 500, contentType: 'application/json', body: '{"error":"Server error"}' });
  await page.route('**/api/batch', refuse);
  let routed = true;
  try {
    await openChat(page, id);
    await deleteOpen(page);
    for (let i = 0; i < 6; i++) { await ui.sl(() => window.__sl.sync.pull()); await sleep(1000); }
    assert.deepEqual(await goneList(page), [id], 'the page still means to remove the files once the delete is up');
    assert.deepEqual((await filesOf(id)).map(f => f.state), ['live']);
    await page.unroute('**/api/batch', refuse); routed = false;
    await ui.sl(() => window.__sl.sync.push());
    await deletedOnServer(id);
    await until('the file gone from the server', async () => await fileStatus(page, s) === 404, 30000);
    await until('the note emptied', async () => (await goneList(page)).length === 0);
  } finally { if (routed) await page.unroute('**/api/batch', refuse); }
});

test('a chat deleted here that comes back from the server (changed on another device meanwhile) keeps its files', async () => {
  const { id, s } = await chatWithPicture(page, ui, 'Changed elsewhere.');
  await ui.sl(() => window.__sl.sync.pull());
  const away = u => u.pathname.startsWith('/api/'), cut = r => r.abort('internetdisconnected');
  let routed = false;
  try {
    const two = await open(app);
    try {
      await two.page.route(/^http:\/\/localhost:\d+\//, r => r.abort('connectionrefused'));
      await until('the chat on the other device', () => two.sl(id => window.__sl.chats.some(c => c.id === id), id));
      await page.route(away, cut); routed = true;
      await openChat(page, id);
      await deleteOpen(page);
      assert.deepEqual(await goneList(page), [id]);
      // Meanwhile the other device changes the chat; it goes up there, while this device cannot reach the server.
      await two.sl(id => { const c = window.__sl.chats.find(x => x.id === id); c.title = 'Changed on the other device'; c.updatedAt = Date.now(); window.__sl.saveChats(); }, id);
      await until('the change on the server', async () => ((await onServer(id)) || {}).title === 'Changed on the other device');
    } finally { await two.close(); }
    const from = seen.length;
    await page.unroute(away, cut); routed = false;
    // Back online, this device hears the news first: the chat is back here, changed.
    await page.evaluate(() => window.dispatchEvent(new Event('online')));
    await until('the chat back here', () => ui.sl(id => window.__sl.chats.some(c => c.id === id), id));
    await until('the note emptied', async () => (await goneList(page)).length === 0);
    await sleep(3000);
    assert.equal(await fileStatus(page, s), 200, 'its file is still there');
    assert.deepEqual(seen.slice(from).filter(([m]) => m === 'DELETE'), [], 'nothing was removed');
    assert.equal((await blockOf(page, id)).stored.fid, s.fid, 'and the chat still refers to it');
  } finally { if (routed) await page.unroute(away, cut); }
});

test('a chat this browser lost is no delete: the server keeps it and its file, and the page removes nothing', async () => {
  const { id, s } = await chatWithPicture(page, ui, 'Lost here.');
  const from = seen.length;
  // The chat goes from this browser without anyone deleting it (its storage lost it). Only Delete chat and Delete all
  // chats delete (SYNC-DESIGN 5.6, H1): the rounds after it send no delete, and the server keeps the chat and its file.
  await ui.sl(id => { const list = window.__sl.chats, i = list.findIndex(c => c.id === id); list.splice(i, 1); window.__sl.saveChats(); window.__sl.renderAll(); }, id);
  for (let i = 0; i < 2; i++) await ui.sl(async () => { await window.__sl.sync.push(); await window.__sl.sync.pull(); });
  await sleep(3000);
  assert.ok(await onServer(id), 'the chat is still on the server');
  assert.deepEqual((await filesOf(id)).map(x => [x.fid, x.state]), [[s.fid, 'live']]);
  assert.equal(await fileStatus(page, s), 200);
  assert.deepEqual(seen.slice(from).filter(([m]) => m === 'DELETE'), [], 'the page removed nothing');
  assert.deepEqual(await goneList(page), []);
});

test('a delete made on another device leaves the files to the server here', async () => {
  const { id, s } = await chatWithPicture(page, ui, 'Elsewhere.');
  const two = await open(app);
  try {
    // The other device cannot reach the store (its own removal of the files does not happen): what is tested is this device.
    await two.page.route(u => u.pathname.startsWith('/api/files'), r => r.abort('internetdisconnected'));
    await two.page.route(/^http:\/\/localhost:\d+\//, r => r.abort('connectionrefused'));
    await until('the chat on the other device', () => two.sl(id => window.__sl.chats.some(c => c.id === id), id));
    await openChat(two.page, id);
    await deleteOpen(two.page);
    await deletedOnServer(id);
  } finally { await two.close(); }
  const from = seen.length;
  await until('the delete pulled here', async () => { await ui.sl(() => window.__sl.sync.pull()); return !(await ui.sl(id => window.__sl.chats.some(c => c.id === id), id)); });
  await sleep(3000);
  const f = (await listed(page, id)).files;
  assert.deepEqual(f.map(x => [x.fid, x.state]), [[s.fid, 'trash']]);       // a delete of Release 1 puts the chat in the server's trash
  assert.equal(f[0].due, null, 'the server keeps it while the chat is in its trash');
  assert.equal(await fileStatus(page, s), 200);
  assert.deepEqual(seen.slice(from).filter(([m]) => m === 'DELETE'), [], 'this device removed nothing');
  assert.deepEqual(await goneList(page), []);
});

// The parts of the upload wait until the test lets them go.
function holdParts(p) {
  let release; const held = new Promise(r => { release = r; }), hits = [];
  const hold = async route => {
    const r = route.request();
    if (r.method() !== 'PUT' || !/^\/api\/files\/[^/]+\/[^/]+\/\d+$/.test(new URL(r.url()).pathname)) return route.fallback();
    hits.push(r.url()); await held;
    return route.continue().catch(() => {});
  };
  return { hits, on: () => p.route('**/api/files/**', hold), off: async () => { release(); await p.unroute('**/api/files/**', hold); } };
}

test('deleting a chat while its file is going up stops the upload: nothing of it stays on the server', async () => {
  const parts = holdParts(page);
  await parts.on();
  try {
    await newChat();
    await attach(page, { name: 'photo.png', mimeType: 'image/png', buffer: png(600, 580) });
    await ui.say('say: Going up.');
    await ui.reply(/Going up/);
    const id = await chatId();
    await until('a part on its way', () => parts.hits.length > 0);
    assert.equal((await filesOf(id)).length, 1, 'the upload has begun');
    await pushed(id);
    await deleteOpen(page);
    await until('nothing of the chat on the server', async () => (await filesOf(id)).length === 0, 30000);
    await deletedOnServer(id);
    await sleep(2000);
    assert.deepEqual(await filesOf(id), [], 'no upload and no finished file');
  } finally { await parts.off(); }
});

test('a delete pulled from another device stops the uploads of that chat here', async () => {
  const parts = holdParts(page);
  await parts.on();
  try {
    await newChat();
    await attach(page, { name: 'photo.png', mimeType: 'image/png', buffer: png(600, 580) });
    await ui.say('say: Pulled away.');
    await ui.reply(/Pulled away/);
    const id = await chatId();
    await until('a part on its way', () => parts.hits.length > 0);
    await pushed(id);
    // Another device deletes the chat; this one hears it with its next pull.
    const two = await open(app);
    try {
      await two.page.route(u => u.pathname.startsWith('/api/files'), r => r.abort('internetdisconnected'));
      await two.page.route(/^http:\/\/localhost:\d+\//, r => r.abort('connectionrefused'));
      await until('the chat on the other device', () => two.sl(id => window.__sl.chats.some(c => c.id === id), id));
      await openChat(two.page, id);
      await deleteOpen(two.page);
      await deletedOnServer(id);
    } finally { await two.close(); }
    await until('the delete pulled here', async () => { await ui.sl(() => window.__sl.sync.pull()); return !(await ui.sl(id => window.__sl.chats.some(c => c.id === id), id)); });
    await until('the upload gone from the server', async () => (await filesOf(id)).length === 0, 30000);
  } finally { await parts.off(); }
});

test('a file goes when the last block of its chat that refers to it goes; one another version still refers to stays', async () => {
  const { id, s } = await chatWithPicture(page, ui, 'Two versions.');
  // The question is edited and sent again: both versions of it refer to the same file.
  await openChat(page, id);
  await page.locator('.msg-user').first().getByRole('button', { name: 'Edit message' }).click();
  await page.fill('.edit-box textarea', 'say: Second version.');
  await page.click('.edit-box button:has-text("Send")');
  await ui.reply(/Second version/);
  const kinds = await ui.sl(id => { const c = window.__sl.chats.find(x => x.id === id); return c.messages[0].versions.map(t => t[0].content.filter(b => b.stored).length); }, id);
  assert.deepEqual(kinds, [1, 1], 'two versions, each with the reference');
  // The file of the version that is shown goes out of it: the other version still refers to the file, so it stays.
  const kept = await ui.sl(async id => {
    const c = window.__sl.chats.find(x => x.id === id), m = c.messages[0], b = m.content.find(x => x.stored);
    m.content = m.content.filter(x => x !== b); m.versions[m.vi][0].content = m.content; window.__sl.saveChats();
    return window.__sl.releaseFiles(c, [b]);
  }, id);
  assert.equal(kept, 0);
  assert.equal(await fileStatus(page, s), 200, 'still referred to by the other version');
  // Out of the other version too: nothing refers to it any more, and it goes.
  const gone = await ui.sl(async id => {
    const c = window.__sl.chats.find(x => x.id === id), t = c.messages[0].versions.find(v => v[0].content.some(x => x.stored)), b = t[0].content.find(x => x.stored);
    t[0].content = t[0].content.filter(x => x !== b); window.__sl.saveChats();
    return window.__sl.releaseFiles(c, [b]);
  }, id);
  assert.equal(gone, 1);
  assert.equal(await fileStatus(page, s), 404);
});

test('a reference to a file of another chat (a branch whose copy failed) never takes that file along', async () => {
  const { id, s } = await chatWithPicture(page, ui, 'The first chat.');
  const n = await ui.sl(async ([id, s]) => {
    const other = { id: 'branch-' + id.slice(0, 20), title: 'Other', messages: [{ role: 'user', content: [{ type: 'text', fileName: 'photo.png', text: '<file name="photo.png">[x]</file>', stored: s }] }] };
    const b = other.messages[0].content[0]; other.messages[0].content = [];
    return window.__sl.releaseFiles(other, [b]);
  }, [id, s]);
  assert.equal(n, 0);
  assert.equal(await fileStatus(page, s), 200);
});

// A branch made while its copies on the server cannot be made (the connection drops for that call): it refers to the
// files of the chat it came from (ui/thread.js says so when it is made).
const cutCopies = r => { let body = {}; try { body = JSON.parse(r.request().postData() || '{}'); } catch {} return r.request().method() === 'PUT' && body.from ? r.abort('internetdisconnected') : r.fallback(); };
async function branchWithoutCopies(i) {
  await page.route('**/api/files/**', cutCopies);
  try { await ui.sl(async i => { const { branchChat } = await import('/app/ui/thread.js'); await branchChat(window.__sl.current(), i); }, i); }
  finally { await page.unroute('**/api/files/**', cutCopies); }
  return chatId();
}
const bytesIn = (id, i = 0) => ui.sl(async ([id, i]) => {
  const { bytesOf } = await import('/app/core/stored.js'), c = window.__sl.chats.find(x => x.id === id);
  try { return (await bytesOf(c.messages[i].content[0].stored)).length; } catch (e) { return 'error ' + e.kind; }
}, [id, i]);

test('deleting a chat keeps the pictures of a branch that could not get copies of its own: the branch gets them first', async () => {
  const { id, s } = await chatWithPicture(page, ui, 'The first of a branch.');
  const branch = await branchWithoutCopies(1);
  assert.notEqual(branch, id);
  assert.equal((await blockOf(page, branch)).stored.chat, id, 'the branch refers to the file of the first chat');
  await pushed(branch);
  await openChat(page, id);
  await deleteOpen(page);
  await deletedOnServer(id);
  await until('the note emptied', async () => (await goneList(page)).length === 0, 30000);
  const now = (await blockOf(page, branch)).stored;
  assert.deepEqual([now.chat, now.size, now.key], [branch, s.size, s.key], 'the branch refers to a copy of its own, with the same key');
  assert.equal(await fileStatus(page, now), 200);
  assert.equal(await bytesIn(branch), s.size, 'and shows its picture');
  assert.equal(await fileStatus(page, s), 404, 'the file of the deleted chat went with it');
  await until('the branch on the server with its copy', async () => JSON.stringify((await onServer(branch)) || '').includes(now.fid));
});

test('a file a branch still shows stays for the server\'s rules when the branch cannot get a copy at the delete either, and the other files go', async () => {
  const { id, s } = await chatWithPicture(page, ui, 'First picture.');
  await openChat(page, id);
  await attach(page, { name: 'second.png', mimeType: 'image/png', buffer: png(600, 580) });
  await ui.say('say: Second picture.');
  await ui.reply(/Second picture/);
  const t = await refOf(page, id, 2);
  await until('the second reference on the server', async () => JSON.stringify((await onServer(id)) || '').includes(t.fid), 30000);
  // The branch holds the first message and its answer, so only the first picture.
  const branch = await branchWithoutCopies(1);
  assert.equal((await blockOf(page, branch)).stored.fid, s.fid);
  await pushed(branch);
  await openChat(page, id);
  await page.route('**/api/files/**', cutCopies);
  try {
    await deleteOpen(page);
    await deletedOnServer(id);
    await until('the second picture gone', async () => (await direct(`/files/${t.chat}/${t.fid}`)).status === 404, 30000);
    await until('the note emptied', async () => (await goneList(page)).length === 0, 30000);
  } finally { await page.unroute('**/api/files/**', cutCopies); }
  const f = await filesOf(id);
  assert.deepEqual(f.map(x => [x.fid, x.state]), [[s.fid, 'trash']], 'the picture the branch shows stays');   // with the chat, in the server's trash
  assert.equal(f[0].due, null, 'for as long as the chat is in the server\'s trash');
  assert.equal(await bytesIn(branch), s.size);
});

test('an attachment taken off before the message is sent goes nowhere: files go to the server only with a sent message', async () => {
  await newChat();
  const from = seen.length;
  await attach(page, { name: 'photo.png', mimeType: 'image/png', buffer: png(600, 580) });
  await attach(page, { name: 'big.bin', mimeType: 'application/octet-stream', buffer: crypto.randomBytes(400000) });
  await page.click('#chips button[aria-label="Remove photo.png"]');
  await page.click('#chips button[aria-label="Remove big.bin"]');
  assert.equal(await page.locator('#chips .chip').count(), 0);
  await ui.say('say: Nothing attached.');
  await ui.reply(/Nothing attached/);
  const id = await chatId();
  await sleep(3000);
  assert.deepEqual(seen.slice(from).filter(([m, p]) => m !== 'batch-done' && m !== 'GET' && String(p).includes(id)), [], 'nothing went to the store');
  assert.deepEqual(await ui.sl(id => window.__sl.chats.find(c => c.id === id).messages[0].content.map(b => b.fileName || b.type), id), ['text']);
  assert.deepEqual(await filesOf(id), []);
});

test('Delete all chats takes the files of every chat along, and never notes a private chat', async () => {
  const one = await chatWithPicture(page, ui, 'First of all.'), two = await chatWithPicture(page, ui, 'Second of all.');
  // A private chat is open at the delete: it was never kept, so nothing of it goes anywhere.
  await newChat();
  await page.click('#privBtn');
  await attach(page, { name: 'photo.png', mimeType: 'image/png', buffer: png(600, 580) });
  await ui.say('say: Private one.');
  await ui.reply(/Private one/);
  const priv = await chatId();
  const from = seen.length;
  await ui.sl(() => window.__sl.openSettingsTab('data'));
  await page.click('#wipeBtn'); await page.click('#cfYes');
  await page.waitForFunction(() => !document.getElementById('confirm').open);
  assert.ok(!(await goneList(page)).includes(priv), 'the private chat is not noted');
  await until('both files gone from the server', async () => await fileStatus(page, one.s) === 404 && await fileStatus(page, two.s) === 404, 30000);
  const left = (await listed(page)).files.filter(f => [one.id, two.id].includes(f.chat));
  assert.deepEqual(left, []);
  assert.deepEqual(seen.slice(from).filter(([m, p]) => m === 'DELETE' && p.includes(priv)), [], 'nothing was sent for the private chat');
  await until('the note emptied', async () => (await goneList(page)).length === 0);
  await page.keyboard.press('Escape');
});

test('when the server keeps no files (FILES_QUOTA_MB=0) a delete sends nothing to the store and notes nothing', async () => {
  const off = await stack({ env: { FILES_QUOTA_MB: '0' } }), mine = [];
  let three = null;
  try {
    three = await open(off);
    watch(three.page, mine);
    await three.page.route(/^http:\/\/localhost:\d+\//, r => r.abort('connectionrefused'));
    await three.use('anthropic', 'claude-haiku-5-5');
    await attach(three.page, { name: 'photo.png', mimeType: 'image/png', buffer: png(600, 580) });
    await three.say('say: No store here.');
    await three.reply(/No store here/);
    const id = await chatId(three.page);
    await sleep(2000);
    await deleteOpen(three.page);
    assert.deepEqual(await goneList(three.page), []);
    await until('the delete on that server', () => mine.some(([m, del]) => m === 'batch-done' && del.includes(id)), 30000);
    await sleep(2000);
    assert.deepEqual(mine.filter(([m]) => !['GET', 'batch-done'].includes(m)), [], 'nothing but a look at the store');
    assert.deepEqual(await goneList(three.page), []);
    assert.deepEqual(three.errors.filter(e => !/Failed to load resource/.test(e)), []);
  } finally { if (three) await three.close(); await off.stop(); }
});

// A page without an account: /api/me names nobody, so the page keeps everything in this browser alone.
test('without an account a delete sends nothing to the store', async () => {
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
    await attach(p, { name: 'photo.png', mimeType: 'image/png', buffer: png(600, 580) });
    await p.fill('#input', 'say: No account here.'); await p.click('#send');
    await p.waitForFunction(() => /No account here/.test(([...document.querySelectorAll('.msg-assistant')].pop() || {}).innerText || ''), null, { timeout: 60000 });
    await p.waitForSelector('#send[aria-label="Send message"]');
    await deleteOpen(p);
    await sleep(2000);
    assert.deepEqual(await goneList(p), []);
    assert.deepEqual(mine, [], 'the page did not ask the store anything');
  } finally { await ctx.close(); }
});

test('the page logged no errors', () => { assert.deepEqual(ui.errors.filter(e => !/Failed to load resource/.test(e)), []); });
