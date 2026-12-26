'use strict';
// What is not on the server, and the line that says so (SYNC-DESIGN 5.8, 5.11 and H8: the status line tells the truth).
// Settings › Account shows the line (#syncState) and, under it, the chats behind its numbers (#syncDetail). With a
// Sleutel of its own (see lib.js), of this checkout or of the one SYNC_REPO names, whose API takes chats of at most 1 MB:
//   SLEUTEL_RUNNER_URL=http://127.0.0.1:18790 SLEUTEL_RUNNER_TOKEN=test node --test test/ui/sync-storage.test.js
//
// Seen failing against OLD (SYNC_REPO=$S/sync-page-old, today's page and server, step U1):
//   'a chat over maxChat is held: the line names it and the other chats sync' failed with 'Synced at 09:54 PM' for "1 chat
//   is too big for the server (over 1 MB) and is only on this device.": today's line says synced whatever was sent.
//   'offline: the line says how many changes are unsent and the detail names them' failed with "Offline. Changes sync when
//   the server can be reached." for "Offline. 3 changes are only on this device.": today's line counts nothing.
//   'Everything is on the server shows only when every chat of this device equals the server's copy' failed with
//   'Synced at 10:13' for /^Everything is on the server/: today's line has no row that says so, and says "Synced" also
//   while a change waits to go up.
// Seen failing against OLD (step E5, a browser whose storage is full; each test has a Sleutel of its own):
//   'stale-cache-deletes: ...' failed with "nothing is deleted on the server" for ['chat-new-1', 'chat-new-2',
//   'chat-new-3']: after the reload today's page started from the list it had kept and deleted the chats made since.
//   'storage-full-deletes-chats: ...' failed the same way for the three chats of that test (the attachment's chat too).
//   'sync-deletes-when-store-full: ...' failed with 400 !== 0: all 400 chats were deleted on the server.
//   'pictures-fill-storage: ...' failed with the chat made after the pictures deleted on the server.
//   'a tab with unsent changes and a full store warns before closing' failed with false !== true: nothing warned.
//   'chat-store-overflow-deletes-on-server: ...' passed against OLD: its shortened copy already left the files of runs out
//   and marked every chat _slim, and its start fetched everything again then (since = 0), which Release 1 removed. It is
//   a guard of that, and failed on this branch before the cure with "A and B are here" (B missing after the reload). On
//   the branch before the cure the others failed too: the older copy went up over the newer one (stale-cache-deletes,
//   pictures-fill-storage: 2 !== 4 messages on the server), and the chats made since were not here after the reload.
// Seen failing against OLD (step E6, shortened copies and what a round costs; each test has a Sleutel of its own):
//   'slim-copy-overwrites-edits: ...' failed with "the answer stays in the chat here, 2 !== 4": the first sync answer
//   after the reload put the server's copy in the place of the shortened one, and the question and its answer were gone.
//   'full-download-every-start: ...' failed with "the first start downloads only what is new, 41961925 bytes": today's
//   start asks for every chat again (since=0) while one is shortened.
//   'a shortened chat that is opened comes from the server whole: ...' failed with [2800000, false] for [0, true]: today's
//   start had downloaded every chat whole already, the one that is never opened too.
//   'a round with nothing changed ...' failed with "the answers of the pulls are small: 30430 bytes": the round after a
//   change brings that change back (own-push-echo).
//   On the branch before the cure the first two passed, as guards of E1, E1b and E5 (a shortened copy changed here is
//   fetched and merged before it goes up; no start rule asks for everything); the third failed with "waited for the photo
//   of the opened chat" (nothing fetched it), the fourth with "no chat was signed again: {"chat-calm-1":8, ...}" (each
//   round and each paint of the status line signed every chat anew).
// Step G2 (the status line through every state, H8): 'the status line: offline, held too big, ...' at the end of the file,
// on a Sleutel of its own, says how it failed.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { stack, open, done, sleep } = require('./lib');
const probe = require('./sync-probe');
const path = require('path'), { pathToFileURL } = require('url'), { isDeepStrictEqual } = require('util');

let app, ui, page;
before(async () => { app = await stack({ repo: probe.repoUnderTest(), env: { MAX_CHAT_MB: '1' } }); ui = await open(app); page = ui.page; });
after(async () => { if (ui) await ui.close(); if (app) await app.stop(); await done(); });

async function until(what, fn, ms = 30000) {
  for (const end = Date.now() + ms; ;) { const v = await fn(); if (v) return v; if (Date.now() > end) throw new Error('waited for ' + what); await sleep(200); }
}
const round = () => ui.sl(async () => { await window.__sl.sync.pull(); await window.__sl.sync.push(); });
// The line and its detail as the page shows them in Settings › Account.
const line = () => page.evaluate(() => ({ text: document.getElementById('syncState').textContent,
  detail: (document.getElementById('syncDetail') || {}).textContent || '' }));
const EVERYTHING = /^Everything is on the server\. Checked at [^.]+\.$/;
const text = t => [{ type: 'text', text: t }];
const chat = (id, title, words) => ({ id, title, pinned: false, createdAt: Date.now(), updatedAt: Date.now(), titled: true,
  messages: [{ role: 'user', content: text(words) }, { role: 'assistant', content: text('Noted.'), provider: 'anthropic', model: 'claude-haiku-5-5' }] });
const add = (...chats) => ui.sl(list => { const sl = window.__sl; sl.app.chats.unshift(...list); sl.saveChats(); sl.renderAll(); }, chats);
const onServer = async id => !!(await probe.chatOnServer(app, id));
// Every chat of this device as it travels (without what stays here), next to the server's copy of it.
const bothCopies = async () => {
  const here = await page.evaluate(() => window.__sl.app.chats.filter(c => !c.private).map(c => {
    const { pending: _p, ...rest } = c, w = Object.fromEntries(Object.entries(rest).filter(([k]) => !k.startsWith('_')));
    return JSON.parse(JSON.stringify({ ...w, messages: (c.messages || []).map(m => { const { pending: _q, ...r } = m; return r; }) }));
  }));
  const server = await probe.serverCopy(app);
  return { here, there: here.map(c => (server.chats.find(r => r.id === c.id) || {}).data || null) };
};

test('a chat over maxChat is held: the line names it and the other chats sync', async () => {
  // What the page tells (core/events.js 'notice'), counted from here on.
  await page.evaluate(async () => { const { on } = await import('/app/core/events.js'); window.__notices = []; on('notice', t => window.__notices.push(t)); });
  // 1.3 MB of text in one chat, more than this server takes for one chat (MAX_CHAT_MB 1); and a small chat beside it.
  await add(chat('chat-holiday', 'Holiday photos', 'Day one. '.repeat(150000)), chat('chat-garden', 'Garden', 'Roses and tulips.'));
  await until('the small chat on the server', async () => { await round(); return onServer('chat-garden'); });
  for (let i = 0; i < 2; i++) await round();
  assert.deepEqual(await line(), { text: '1 chat is too big for the server (over 1 MB) and is only on this device.',
    detail: 'Too big to sync: “Holiday photos”. Make it smaller.' });
  assert.equal(await onServer('chat-holiday'), false, 'the big chat stays on this device');
  // It was told once, by name, however many rounds came after.
  const told = (await page.evaluate(() => window.__notices)).filter(t => /Holiday photos/.test(t));
  assert.deepEqual(told, ['“Holiday photos” is larger than 1 MB with its files and stays only in this browser. Remove big attachments to sync it.']);
  // Made smaller, it goes up, and the line says everything is on the server again.
  await ui.sl(() => { const sl = window.__sl, c = sl.app.chats.find(x => x.id === 'chat-holiday'); c.messages[0].content = [{ type: 'text', text: 'Day one, in short.' }]; sl.saveChats(); });
  await until('the smaller chat on the server', async () => { await round(); return onServer('chat-holiday'); });
  await until('the line to say everything is on the server', async () => EVERYTHING.test((await line()).text));
  assert.equal((await line()).detail, '');
});

test('offline: the line says how many changes are unsent and the detail names them', async () => {
  for (let i = 0; i < 2; i++) await round();          // nothing is left to go up
  const away = /\/api\/(sync|settings|projects|batch)\b/;
  await page.route(away, r => r.abort());
  try {
    // Two new chats and a new name, while the server cannot be reached.
    await add(chat('chat-fern', 'Fern', 'About ferns.'), chat('chat-moss', 'Moss', 'About moss.'));
    await ui.sl(async () => { const sl = window.__sl; sl.S.name = 'Ada'; sl.saveSettings(); await sl.sync.pull(); });
    await until('the line to say offline', async () => /^Offline\b/.test((await line()).text));
    assert.deepEqual(await line(), { text: 'Offline. 3 changes are only on this device.', detail: 'Not on the server yet: “Fern”, “Moss” and your settings.' });
  } finally { await page.unroute(away); }
  await until('everything on the server', async () => { await round(); return EVERYTHING.test((await line()).text); });
  assert.equal(await onServer('chat-fern'), true); assert.equal(await onServer('chat-moss'), true);
  assert.equal((await probe.settingsOnServer(app)).name, 'Ada');
  await ui.sl(() => { const sl = window.__sl; sl.S.name = ''; sl.saveSettings(); });
  await until('the name taken back on the server', async () => { await round(); return (await probe.settingsOnServer(app)).name === ''; });
});

test('Everything is on the server shows only when every chat of this device equals the server\'s copy', async () => {
  for (let i = 0; i < 2; i++) await round();
  assert.match((await line()).text, EVERYTHING);
  let both = await bothCopies();
  assert.ok(both.here.length >= 4, `the chats here: ${both.here.length}`);
  assert.deepEqual(both.there, both.here, 'the line says everything is on the server: every chat here is the server\'s copy');
  // The uploads wait at the door: a change made here is not on the server, and the line says so, by name.
  const held = [];
  await page.route(/\/api\/batch$/, r => { held.push(r); });
  try {
    await ui.sl(() => { const sl = window.__sl, c = sl.app.chats.find(x => x.id === 'chat-garden'); c.title = 'Garden notes'; sl.saveChats(); sl.renderAll(); });
    await until('the line to count the change', async () => !EVERYTHING.test((await line()).text), 5000);
    assert.deepEqual(await line(), { text: '1 change is not on the server yet.', detail: 'Not on the server yet: “Garden notes”.' });
    const round1 = round();
    await until('the upload on its way', async () => held.length > 0);
    await sleep(500);
    assert.deepEqual(await line(), { text: '1 change is not on the server yet.', detail: 'Not on the server yet: “Garden notes”.' }, 'while the upload is on its way');
    both = await bothCopies();
    assert.notDeepEqual(both.there, both.here);
    for (const r of held.splice(0)) await r.continue();
    await page.unroute(/\/api\/batch$/);
    await round1;
  } finally { await page.unroute(/\/api\/batch$/).catch(() => {}); for (const r of held.splice(0)) await r.continue().catch(() => {}); }
  await until('everything on the server', async () => { await round(); return EVERYTHING.test((await line()).text); });
  both = await bothCopies();
  assert.deepEqual(both.there, both.here, 'once the line says so again, every chat here is the server\'s copy');
});

/* ---- A browser whose storage is full (SYNC-DESIGN 5.12, p1WriteLocal; H1, H2) ---- */

// Each of these gets a Sleutel of its own with the server's limits as they come (maxChat 32 MB), and new devices on it,
// each a browser with a storage of its own (localStorage takes about five million characters). What the storage refuses
// stays in the tab and goes to the server; the notes say the copy in this browser is older (stale), and the next start
// checks it against the server: nothing is deleted for being absent, and nothing older goes up over the server's.
async function withStack(fn, env = {}) {
  const app2 = await stack({ repo: probe.repoUnderTest(), env }), devices = [];
  // A device; a question before the tab closes or reloads (the page warns while something would be lost) is answered
  // Leave, unless the test listens itself.
  const device = async ({ dialogs = true } = {}) => {
    const d = await open(app2); devices.push(d);
    if (dialogs) d.page.on('dialog', x => x.accept().catch(() => {}));
    await d.page.evaluate(async () => { const { on } = await import('/app/core/events.js'); window.__notices = []; on('notice', t => window.__notices.push(t)); });
    return d;
  };
  try { return await fn(app2, device); } finally { for (const d of devices) await d.close().catch(() => {}); await app2.stop(); }
}
const roundOf = d => d.sl(async () => { await window.__sl.sync.pull(); await window.__sl.sync.push(); });
// After a reload: a few rounds a moment apart, so that whatever the page sends by itself (a push it planned) has gone out.
const settle = async d => { for (let i = 0; i < 3; i++) { await roundOf(d); await sleep(1000); } };
// The pull the page makes by itself every half minute, after what it sent: the tab then reloads with nothing on its way.
const lastPull = async d => { await roundOf(d); await d.sl(() => window.__sl.sync.pull()); await sleep(1000); };
const lineOf = d => d.page.evaluate(() => document.getElementById('syncState').textContent);
const noticesOf = d => d.page.evaluate(() => window.__notices || []);
const FULL_HERE = 'Browser storage is full; your latest changes are only in this tab until they reach the server.';
const addOn = (d, ...chats) => d.sl(list => { const sl = window.__sl; sl.app.chats.unshift(...list); sl.saveChats(); sl.renderAll(); }, chats);
const currentId = d => d.sl(() => window.__sl.app.currentId);
// What this browser keeps of the chats: id, how many messages, and whether it is the shortened copy (_slim).
const storedOn = d => d.page.evaluate(() => {
  const k = Object.keys(localStorage).find(x => /\.chats\.v1$/.test(x)), v = k ? JSON.parse(localStorage.getItem(k)) : [];
  return v.map(c => ({ id: c.id, n: (c.messages || []).length, slim: !!c._slim, c }));
});
const hereOn = d => d.sl(() => window.__sl.app.chats.filter(c => !c.private).map(c => ({ id: c.id, n: c.messages.length, text: JSON.stringify(c.messages) })));
// The storage of this browser as full as it gets, but for leave characters (a key of the test's own).
const fillUp = (d, leave) => d.page.evaluate(leave => {
  localStorage.removeItem('zz-test-filler');
  let lo = 0, hi = 12e6;
  while (hi - lo > 1000) { const mid = Math.floor((lo + hi) / 2); try { localStorage.setItem('zz-test-filler', 'x'.repeat(mid)); lo = mid; } catch { hi = mid; } }
  localStorage.setItem('zz-test-filler', 'x'.repeat(Math.max(0, lo - leave)));
  return lo;
}, leave);
const deletedOn = async a => (await probe.serverCopy(a)).deleted.map(([id]) => id);
const onServerAll = async (a, ids) => { const s = await probe.serverCopy(a); return ids.every(id => s.chats.some(c => c.id === id)); };
// Chats of the account written on the server as another device of Release 1 writes them (labelled, on base 0); a server
// before Release 1 takes the same batch as it is.
function seedOn(a, chats) {
  return new Promise((resolve, reject) => {
    const body = JSON.stringify({ pv: 1, tab: 'dev-seed', put: chats, base: Object.fromEntries(chats.map(c => [c.id, 0])) });
    const r = require('http').request({ host: '127.0.0.1', port: a.apiPort, path: '/api/batch', method: 'POST', headers: { 'content-type': 'application/json', 'x-sleutel': '1' } },
      x => { let b = ''; x.on('data', c => { b += c; }); x.on('end', () => (x.statusCode === 200 ? resolve(JSON.parse(b)) : reject(new Error(`the seed got ${x.statusCode}: ${b.slice(0, 300)}`)))); });
    r.on('error', reject); r.end(body);
  });
}
const words = n => 'The quick brown fox jumps over the lazy dog. '.repeat(Math.ceil(n / 45)).slice(0, n);

test('stale-cache-deletes: fill the storage; three new chats; continue an old one; reload: all four here and on the server, and the line named the full storage', async () => {
  await withStack(async (a, device) => {
    const d = await device();
    const old = ['chat-old-1', 'chat-old-2', 'chat-old-3'], made = ['chat-new-1', 'chat-new-2', 'chat-new-3'];
    await addOn(d, ...old.map(id => chat(id, 'Old ' + id, words(50000))));
    await until('the old chats on the server', async () => { await roundOf(d); return onServerAll(a, old); });
    // The storage has room for little more than that (as when its quota is taken by much text): three new chats do not fit.
    await fillUp(d, 120000);
    await addOn(d, ...made.map(id => chat(id, 'New ' + id, words(60000))));
    await d.sl(() => { const sl = window.__sl, c = sl.app.chats.find(x => x.id === 'chat-old-1');
      c.messages.push({ role: 'user', content: [{ type: 'text', text: 'A LATER MESSAGE' }] }); c.updatedAt = Date.now(); sl.saveChats(); });
    await until('everything on the server', async () => { await roundOf(d); const s = await probe.serverCopy(a);
      return [...old, ...made].every(id => s.chats.some(c => c.id === id)) && JSON.stringify(s.chats.find(c => c.id === 'chat-old-1').data).includes('A LATER MESSAGE'); });
    assert.deepEqual((await storedOn(d)).map(c => c.id).sort(), old, 'the browser keeps the list as it was before it filled up');
    const told = await noticesOf(d), before = await lineOf(d);
    await lastPull(d);
    await d.reload();
    await settle(d);
    assert.deepEqual((await deletedOn(a)).filter(id => /^chat-/.test(id)), [], 'nothing is deleted on the server');
    const s = await probe.serverCopy(a);
    assert.deepEqual(s.chats.map(c => c.id).filter(id => /^chat-(old|new)/.test(id)).sort(), [...made, ...old].sort());
    assert.ok(JSON.stringify(s.chats.find(c => c.id === 'chat-old-1').data).includes('A LATER MESSAGE'), 'the older copy did not go up over the newer one');
    const here = await hereOn(d);
    assert.deepEqual(here.map(c => c.id).filter(id => /^chat-(old|new)/.test(id)).sort(), [...made, ...old].sort(), 'every chat is here again');
    assert.ok(here.find(c => c.id === 'chat-old-1').text.includes('A LATER MESSAGE'));
    assert.ok(told.includes(FULL_HERE), `the page said the storage is full: ${JSON.stringify(told)}`);
    assert.match(before, /^Browser storage is full\b/, 'the line said so before the reload');
    assert.match(await lineOf(d), /^Browser storage is full\b/, 'and after it, while the storage is still full');
  });
});

test('chat-store-overflow-deletes-on-server: two run results with 3 MB files; a new chat; reload: both kept', async () => {
  await withStack(async (a, device) => {
    const d = await device();
    await d.say('say: alpha'); await d.reply(/alpha/);
    const A = await currentId(d);
    // What features/python.js keeps of two runs that each saved a file of 3 MB (base64).
    await d.sl(id => { const sl = window.__sl, c = sl.app.chats.find(x => x.id === id), m = c.messages[c.messages.length - 1];
      m.runs = {}; for (const k of ['k1', 'k2']) m.runs[k] = { out: 'saved\n', err: '', imgs: [], files: [{ name: 'export.csv', size: 3e6, b64: 'QUJD'.repeat(1e6) }], ms: 900, at: Date.now() };
      sl.saveChats(); }, A);
    const slim = (await storedOn(d)).find(c => c.id === A);
    assert.ok(slim && slim.slim, 'the browser keeps A shortened');
    assert.deepEqual(Object.values(slim.c.messages[1].runs).map(r => r.files.map(f => 'b64' in f)), [[false], [false]], 'without the bytes of the files');
    // The chats grow on: the storage keeps room for little more.
    await fillUp(d, 40000);
    await d.say('say: beta'); await d.reply(/beta/);
    await d.sl(() => window.__sl.newChat());
    await d.say('say: gamma ' + words(50000)); await d.reply(/gamma/);
    const B = await currentId(d);
    await until('A and B on the server', async () => { await roundOf(d); const s = await probe.serverCopy(a), ca = s.chats.find(c => c.id === A);
      return !!ca && ca.data.messages.length === 4 && s.chats.some(c => c.id === B); });
    await lastPull(d);
    await d.reload();
    await settle(d);
    assert.deepEqual(await deletedOn(a), [], 'nothing is deleted on the server');
    const s = await probe.serverCopy(a), ca = s.chats.find(c => c.id === A).data;
    assert.deepEqual(ca.messages.map(m => m.role), ['user', 'assistant', 'user', 'assistant']);
    assert.deepEqual(Object.values(ca.messages[1].runs).map(r => r.files[0].b64.length), [4e6, 4e6], 'the files of the runs are on the server');
    assert.ok(s.chats.some(c => c.id === B), 'B is on the server');
    const here = await hereOn(d);
    assert.deepEqual([A, B].map(id => (here.find(c => c.id === id) || {}).n), [4, 2], 'A and B are here');
  });
});

test('storage-full-deletes-chats: a 6 MB text attachment, more chats, reload: kept', async () => {
  await withStack(async (a, device) => {
    const d = await device();
    // The file store of the server cannot be reached for now (core/stored.js tries again later): the text stays in the chat.
    await d.page.route(/\/api\/files/, r => r.abort());
    const csv = 'ts,level,message\n' + '2026-01-01T00:00:00Z,INFO,the quick brown fox jumps\n'.repeat(120000);
    await d.page.setInputFiles('#file', { name: 'log.csv', mimeType: 'text/csv', buffer: Buffer.from(csv) });
    await d.page.waitForFunction(() => document.querySelectorAll('#chips .chip').length === 1);
    await d.say('say: read the log'); await d.reply(/read the log/);
    const A = await currentId(d), more = [];
    for (const t of ['second', 'third']) { await d.sl(() => window.__sl.newChat()); await d.say(`say: the ${t} chat`); await d.reply(new RegExp(t)); more.push(await currentId(d)); }
    await until('every chat on the server', async () => { await roundOf(d); return onServerAll(a, [A, ...more]); });
    await lastPull(d);
    await d.reload();
    await settle(d);
    assert.deepEqual(await deletedOn(a), [], 'nothing is deleted on the server');
    const s = await probe.serverCopy(a);
    assert.ok([A, ...more].every(id => s.chats.some(c => c.id === id)), 'every chat is on the server');
    const block = s.chats.find(c => c.id === A).data.messages[0].content.find(b => b.fileName === 'log.csv');
    assert.ok(block && block.text.length > csv.length, 'the attachment is on the server, whole');
    const here = await hereOn(d);
    assert.deepEqual([A, ...more].map(id => (here.find(c => c.id === id) || {}).n), [2, 2, 2], 'every chat is here');
  });
});

test('sync-deletes-when-store-full: 400 chats (6.9 MB) in a new browser; reload: none deleted, the line names the storage', async () => {
  await withStack(async (a, device) => {
    const ids = Array.from({ length: 400 }, (_, i) => 'chat-many-' + String(i).padStart(3, '0'));
    for (let i = 0; i < ids.length; i += 100) await seedOn(a, ids.slice(i, i + 100).map(id => chat(id, 'Many ' + id, words(17000))));
    const d = await device();
    await until('the 400 chats here', async () => { await roundOf(d); return (await hereOn(d)).filter(c => /^chat-many-/.test(c.id)).length === 400; }, 120000);
    await sleep(1500); const before = await lineOf(d);
    await lastPull(d);
    await d.reload();
    await settle(d);
    assert.equal((await deletedOn(a)).length, 0, 'nothing is deleted on the server');
    assert.equal((await probe.serverCopy(a)).chats.filter(c => /^chat-many-/.test(c.id)).length, 400);
    assert.equal((await hereOn(d)).filter(c => /^chat-many-/.test(c.id)).length, 400, 'all 400 are here again');
    assert.match(before, /^Browser storage is full\b/, 'the line named the storage on the first visit');
    assert.match(await lineOf(d), /^Browser storage is full\b/, 'and after the reload');
  });
});

test('pictures-fill-storage: two generated pictures, go on, reload: kept', async () => {
  await withStack(async (a, device) => {
    const d = await device();
    await d.say('say: first answer'); await d.reply(/first answer/);
    const A = await currentId(d);
    await roundOf(d);
    // Two pictures as features/visuals.js keeps them, about 2 MB each.
    await d.sl(id => { const sl = window.__sl, c = sl.app.chats.find(x => x.id === id), m = c.messages[c.messages.length - 1];
      m.images = { ia: { data: 'A'.repeat(2.7e6), mime: 'image/png' }, ib: { data: 'B'.repeat(2.7e6), mime: 'image/png' } }; c.updatedAt = Date.now(); sl.saveChats(); }, A);
    await d.say('say: AFTER-PICTURES answer'); await d.reply(/AFTER-PICTURES/);
    await d.sl(() => window.__sl.newChat());
    await d.say('say: a brand new chat, made after the pictures'); await d.reply(/brand new/);
    const B = await currentId(d);
    await until('both on the server', async () => { await roundOf(d); const s = await probe.serverCopy(a), ca = s.chats.find(c => c.id === A);
      return !!ca && ca.data.messages.length === 4 && s.chats.some(c => c.id === B); });
    await lastPull(d);
    await d.reload();
    await settle(d);
    assert.deepEqual(await deletedOn(a), [], 'nothing is deleted on the server');
    const s = await probe.serverCopy(a), ca = s.chats.find(c => c.id === A).data;
    assert.equal(ca.messages.length, 4);
    assert.ok(JSON.stringify(ca.messages.map(m => m.content)).includes('AFTER-PICTURES'));
    assert.deepEqual(Object.values(ca.messages[1].images).map(p => p.data.length), [2.7e6, 2.7e6], 'the pictures are on the server');
    assert.ok(s.chats.some(c => c.id === B), 'the new chat is on the server');
    const here = await hereOn(d), ha = here.find(c => c.id === A);
    assert.ok(ha && ha.n === 4 && ha.text.includes('AFTER-PICTURES'), 'the chat with the pictures is here, with what came after them');
    assert.ok(here.some(c => c.id === B), 'the new chat is here');
  });
});

test('a tab with unsent changes and a full store warns before closing', async () => {
  await withStack(async (a, device) => {
    const d = await device({ dialogs: false }), asked = [];
    d.page.on('dialog', x => { asked.push(x.type()); x.accept().catch(() => {}); });
    const warns = () => d.page.evaluate(() => { const e = new Event('beforeunload', { cancelable: true }); window.dispatchEvent(e); return e.defaultPrevented; });
    await addOn(d, chat('chat-warm', 'Warm', 'A few words.'));
    await until('the chat on the server', async () => { await roundOf(d); return onServerAll(a, ['chat-warm']); });
    const away = /\/api\/batch$/;
    await d.page.route(away, r => r.abort());
    // The storage keeps a change that is not on the server yet: closing the tab loses nothing, and nothing is asked.
    await d.sl(() => { const sl = window.__sl; sl.app.chats.find(c => c.id === 'chat-warm').title = 'Warm, renamed'; sl.saveChats(); });
    assert.equal(await warns(), false, 'no question while the storage keeps everything');
    // The storage is full: what is not on the server yet would be lost with the tab.
    await fillUp(d, 2000);
    await addOn(d, chat('chat-cold', 'Cold', words(20000)));
    assert.equal(await warns(), true, 'the tab asks before it closes');
    await d.page.unroute(away);
    await until('the changes on the server', async () => { await roundOf(d); return onServerAll(a, ['chat-cold']); });
    assert.equal(await warns(), false, 'everything is on the server: nothing is asked');
    // Once more unsent, and the browser asks before the tab is reloaded.
    await d.page.route(away, r => r.abort());
    await d.sl(() => { const sl = window.__sl; sl.app.chats.find(c => c.id === 'chat-cold').title = 'Cold, renamed'; sl.saveChats(); });
    await d.page.click('#input');
    await d.page.reload();
    assert.deepEqual(asked, ['beforeunload'], 'the browser asked before the reload');
  });
});

/* ---- Shortened copies (SYNC-DESIGN 10.3 part 5; 5.12 p1Incoming row 6, p1Push needIds) and what a round costs ---- */

// A chat with one photo of about n characters (base64), as another device of the account wrote it; the server's file
// store cannot be reached in these tests (core/stored.js would move the photo there), so the photo stays in the chat.
const photoChat = (id, title, n) => ({ id, title, pinned: false, createdAt: Date.now(), updatedAt: Date.now(), titled: true,
  messages: [{ role: 'user', content: [{ type: 'image', fileName: id + '.jpg', source: { type: 'base64', media_type: 'image/jpeg', data: Buffer.alloc(Math.round(n * 0.75), 7).toString('base64') } },
    { type: 'text', text: 'What is on this photo?' }] }, { role: 'assistant', content: text('A photo.'), provider: 'anthropic', model: 'claude-haiku-5-5' }] });
const noFileStore = d => d.page.route(/\/api\/files/, r => r.abort());
// The bytes of the answers to /api/sync the page gets from now on (as they came over the line: a body larger than the
// browser keeps for the test is counted too), and what it asked.
function syncBytes(d) {
  const got = [], urls = [];
  const heard = r => { if (/\/api\/sync\b/.test(r.url())) { urls.push(r.url()); got.push(r.request().sizes().then(x => x.responseBodySize, () => 0)); } };
  d.page.on('response', heard);
  return { urls, async total() { return (await Promise.all(got)).reduce((a, b) => a + b, 0); }, reset() { got.length = 0; urls.length = 0; }, stop() { d.page.off('response', heard); } };
}
// The photo of a chat here: its length, or 0 when the copy here holds the line that says it was not kept.
const photoHere = (d, id) => d.sl(id => { const c = window.__sl.app.chats.find(x => x.id === id), b = c && c.messages[0].content.find(x => x.type === 'image');
  return { photo: b ? b.source.data.length : 0, slim: !!(c && c._slim), n: c ? c.messages.length : 0, text: c ? JSON.stringify(c.messages.slice(1)) : '' }; }, id);
const MB = 1024 * 1024;

test('slim-copy-overwrites-edits: photos over the slim limit; reload; type at once: the message stays', async () => {
  await withStack(async (a, device) => {
    const d = await device();
    await noFileStore(d);
    const ids = ['photos-one', 'photos-two'];
    await seedOn(a, [photoChat(ids[0], 'Holiday photos', 2.8e6), photoChat(ids[1], 'More photos', 2.8e6)]);
    await until('both chats here', async () => { await roundOf(d); return (await hereOn(d)).filter(c => ids.includes(c.id)).length === 2; });
    assert.deepEqual((await storedOn(d)).filter(c => ids.includes(c.id)).map(c => c.slim), [true, true], 'the browser keeps both shortened');
    await lastPull(d);
    // The next visit, on a slow connection: each answer of the sync takes a few seconds, and the person writes at once.
    const slow = r => sleep(4000).then(() => r.continue()).catch(() => {});
    await d.page.route(/\/api\/sync\b/, slow);
    try {
      await d.page.reload();
      await d.page.waitForFunction(id => window.__sl && window.__sl.app && (window.__sl.app.chats || []).some(c => c.id === id), ids[0]);
      await d.sl(id => window.__sl.openChat(id), ids[0]);
      await d.say('say: THIS ANSWER MUST SURVIVE'); await d.reply(/THIS ANSWER MUST SURVIVE/);
      assert.equal((await photoHere(d, ids[0])).n, 4, 'the question and its answer are in the chat');
      // The sync answers come in: the chat keeps what was written on it, gets its photo back, and goes up whole.
      await until('the answer here and on the server, with the photo', async () => {
        const here = await photoHere(d, ids[0]);
        assert.equal(here.n, 4, 'the answer stays in the chat here');
        const s = await probe.chatOnServer(a, ids[0]);
        return here.photo > 2e6 && !here.slim && s && JSON.stringify(s.messages).includes('THIS ANSWER MUST SURVIVE');
      }, 60000);
    } finally { await d.page.unroute(/\/api\/sync\b/, slow); }
    await settle(d);
    const here = await photoHere(d, ids[0]);
    assert.ok(here.n === 4 && here.text.includes('THIS ANSWER MUST SURVIVE'), 'still here after the rounds');
    assert.match(await d.page.evaluate(() => document.getElementById('thread').innerText), /THIS ANSWER MUST SURVIVE/, 'the thread shows the answer');
    const s = await probe.chatOnServer(a, ids[0]);
    assert.deepEqual(s.messages.map(m => m.role), ['user', 'assistant', 'user', 'assistant']);
    assert.ok(s.messages[0].content.find(b => b.type === 'image').source.data.length > 2e6, 'the photo is whole on the server');
    assert.deepEqual(await deletedOn(a), [], 'nothing is deleted on the server');
  });
});

test('full-download-every-start: 20 chats with a 2 MB picture each; reload twice; count the bytes: only the chats it lacks', async t => {
  await withStack(async (a, device) => {
    const d = await device();
    await noFileStore(d);
    const ids = Array.from({ length: 20 }, (_, i) => 'photo-chat-' + String(i).padStart(2, '0'));
    for (let i = 0; i < ids.length; i += 4) await seedOn(a, ids.slice(i, i + 4).map(id => photoChat(id, 'Photo ' + id, 2 * MB)));
    await until('the 20 chats here', async () => { await roundOf(d); return (await d.sl(ids => window.__sl.app.chats.filter(c => ids.includes(c.id)).length, ids)) === 20; }, 120000);
    const kept = (await storedOn(d)).filter(c => ids.includes(c.id));
    assert.equal(kept.length, 20); assert.ok(kept.every(c => c.slim), 'the browser keeps every one shortened: they do not fit whole');
    await lastPull(d);
    const bytes = syncBytes(d);
    for (const visit of ['first', 'second']) {
      bytes.reset();
      await d.reload(); await settle(d);
      const got = await bytes.total();
      t.diagnostic(`the ${visit} start downloaded ${got} bytes in ${bytes.urls.length} answers`);
      assert.ok(got < 64 * 1024, `the ${visit} start downloads only what is new, ${got} bytes: ${bytes.urls.join(' ')}`);
      assert.equal(await d.sl(ids => window.__sl.app.chats.filter(c => ids.includes(c.id)).length, ids), 20, 'all 20 are here');
    }
    // Another device adds one more chat with a picture: the next start downloads that one, and nothing else.
    await seedOn(a, [photoChat('photo-chat-new', 'One more', 2 * MB)]);
    bytes.reset();
    await d.reload(); await settle(d);
    const got = await bytes.total();
    t.diagnostic(`with one chat of another device (${2 * MB} bytes of picture) the start downloaded ${got} bytes`);
    assert.ok(got > 2 * MB && got < 2 * MB + 64 * 1024, `the start downloads the chat it lacks and nothing more: ${got} bytes`);
    assert.ok((await photoHere(d, 'photo-chat-new')).photo >= 2 * MB, 'the new chat is here');
    bytes.stop();
  });
});

test('a shortened chat that is opened comes from the server whole: it is shown, kept when it fits, and only it comes down', async t => {
  await withStack(async (a, device) => {
    const d = await device();
    await noFileStore(d);
    const ids = ['opened-one', 'opened-two'];
    await seedOn(a, [photoChat(ids[0], 'Opened one', 2.8e6), photoChat(ids[1], 'Opened two', 2.8e6)]);
    await until('both chats here', async () => { await roundOf(d); return (await hereOn(d)).filter(c => ids.includes(c.id)).length === 2; });
    await lastPull(d);
    await d.reload(); await settle(d);
    for (const id of ids) assert.deepEqual(await photoHere(d, id).then(h => [h.photo, h.slim]), [0, true], `${id}: the copy here is the shortened one`);
    const bytes = syncBytes(d), ups = [];
    d.page.on('request', r => { if (/\/api\/(batch|settings|projects)\b/.test(r.url())) ups.push(r.postData() || ''); });
    await d.sl(id => window.__sl.openChat(id), ids[0]);
    await until('the photo of the opened chat', async () => (await photoHere(d, ids[0])).photo > 2e6, 20000);
    await d.page.waitForFunction(name => [...document.querySelectorAll('#thread img')].some(i => i.alt === name), ids[0] + '.jpg', { timeout: 10000 });
    assert.doesNotMatch(await d.page.evaluate(() => document.getElementById('thread').innerText), /was not kept in storage/, 'the thread shows the photo, not the line');
    await settle(d);
    const got = await bytes.total();
    t.diagnostic(`opening the chat (2.8 MB of photo) downloaded ${got} bytes in ${bytes.urls.length} answers: ${bytes.urls.map(u => u.replace(/^.*\/api/, '')).join(' ')}`);
    assert.ok(got > 2.7e6 && got < 2.8e6 + 64 * 1024, `only the opened chat came down: ${got} bytes`);
    assert.ok(bytes.urls.some(u => /[?&]ids=opened-one(&|$)/.test(u)), `it was fetched by its id: ${bytes.urls.join(' ')}`);
    assert.deepEqual(await photoHere(d, ids[1]).then(h => [h.photo, h.slim]), [0, true], 'the other chat stays shortened here until it is opened');
    // It fits now (the other one is the shortened copy): the browser keeps it whole.
    const stored = await storedOn(d);
    assert.deepEqual(stored.filter(c => ids.includes(c.id)).map(c => [c.id, c.slim]), [[ids[0], false], [ids[1], true]]);
    assert.ok(stored.find(c => c.id === ids[0]).c.messages[0].content.find(b => b.type === 'image').source.data.length > 2e6, 'with its photo');
    assert.ok(ups.every(b => !b.includes(ids[0])), 'nothing of it went up: the server has it as it is');
    bytes.stop();
  });
});

test('a round with nothing changed sends and receives no chat content, and signs no chat again', async t => {
  await withStack(async (a, device) => {
    const d = await device();
    await addOn(d, chat('chat-calm-1', 'Calm one', words(30000)), chat('chat-calm-2', 'Calm two', words(30000)), chat('chat-calm-3', 'Calm three', 'A few words.'));
    await until('the chats on the server', async () => { await roundOf(d); return onServerAll(a, ['chat-calm-1', 'chat-calm-2', 'chat-calm-3']); });
    // A change that goes up: the round after it is the one with nothing changed.
    await d.sl(() => { const sl = window.__sl, c = sl.app.chats.find(x => x.id === 'chat-calm-1'); c.title = 'Calm one, renamed'; sl.saveChats(); });
    await until('the new title on the server', async () => { await roundOf(d); return ((await probe.chatOnServer(a, 'chat-calm-1')) || {}).title === 'Calm one, renamed'; });
    await sleep(1000);
    // Each chat counts how often it is written out whole (JSON.stringify of the chat itself: what a signature reads).
    const signs = () => d.sl(() => Object.fromEntries(window.__sl.app.chats.map(c => [c.id, c.__signs || 0])));
    await d.sl(() => { for (const c of window.__sl.app.chats) {
      Object.defineProperty(c, 'toJSON', { configurable: true, value() { Object.defineProperty(this, '__signs', { configurable: true, value: (this.__signs || 0) + 1 }); return Object.fromEntries(Object.entries(this)); } });
    } });
    const bytes = syncBytes(d), ups = [];
    d.page.on('request', r => { if (/\/api\/(batch|settings|projects)\b/.test(r.url())) ups.push(r.url() + ' ' + (r.postData() || '')); });
    for (let i = 0; i < 2; i++) await roundOf(d);
    await sleep(1500);                                   // the status line paints a moment after a round
    const got = await bytes.total();
    t.diagnostic(`two rounds with nothing changed: ${bytes.urls.length} answers of the pull, ${got} bytes in all, ${ups.length} uploads`);
    assert.deepEqual(ups, [], 'nothing went up');
    assert.ok(got < 4096, `the answers of the pulls are small: ${got} bytes`);
    assert.ok(bytes.urls.length > 0, 'the rounds asked the server');
    const counted = await signs();
    assert.deepEqual(Object.values(counted).filter(n => n > 0), [], `no chat was signed again: ${JSON.stringify(counted)}`);
    // One chat changed, and saveChats says which: the round after it signs that one, and no other.
    await d.sl(() => { const sl = window.__sl, c = sl.app.chats.find(x => x.id === 'chat-calm-3'); c.title = 'Calm three, renamed'; sl.saveChats(['chat-calm-3']);
      for (const x of sl.app.chats) Object.defineProperty(x, '__signs', { configurable: true, value: 0 }); });
    await until('the third title on the server', async () => { await roundOf(d); return ((await probe.chatOnServer(a, 'chat-calm-3')) || {}).title === 'Calm three, renamed'; });
    await sleep(1500);
    const after = await signs();
    assert.ok(after['chat-calm-3'] > 0, `the changed chat was signed: ${JSON.stringify(after)}`);
    assert.deepEqual(Object.entries(after).filter(([id, n]) => id !== 'chat-calm-3' && n > 0), [], 'and no other');
    bytes.stop();
  });
});

/* ---- the status line through every state (SYNC-DESIGN 9.6 and H8: the status line tells the truth; step G2) ---- */

const PASS = 'correct horse battery staple';
const AWAY = /\/api\/(sync|settings|projects|batch)\b/;
const sealing = () => import(pathToFileURL(path.join(probe.repoUnderTest(), 'web', 'app', 'core', 'seal.js')).href);
// The chats of device d that are not on the server as d has them: each chat as it travels (without what stays here) next
// to the server's copy, fetched back by the test and opened with the passphrase when it is sealed. Their titles.
async function notThere(a, d, pass) {
  const here = await d.page.evaluate(() => window.__sl.app.chats.filter(c => !c.private).map(c => {
    const { pending: _p, ...rest } = c, w = Object.fromEntries(Object.entries(rest).filter(([k]) => !k.startsWith('_')));
    return JSON.parse(JSON.stringify({ ...w, messages: (c.messages || []).map(m => { const { pending: _q, ...r } = m; return r; }) }));
  }));
  const copy = await probe.serverCopy(a), lock = copy.settings && copy.settings.data && copy.settings.data.lock;
  const seal = await sealing(), key = lock && lock.salt && pass ? await seal.deriveKey(pass, lock.salt) : null, out = [];
  for (const c of here) {
    const r = copy.chats.find(x => x.id === c.id);
    let there = r ? r.data : null;
    if (there && there.enc) { try { there = key ? await seal.unseal(there.enc, key) : null; } catch { there = null; } }
    if (!there || !isDeepStrictEqual(JSON.parse(JSON.stringify(there)), c)) out.push(c.title);
  }
  return out;
}
const lineOn = d => d.page.evaluate(() => ({ text: document.getElementById('syncState').textContent, detail: (document.getElementById('syncDetail') || {}).textContent || '' }));
// What the line says, a moment after the page had the time to paint it. That it tells the truth stops the test at once:
// it claims everything is on the server only when every chat of d equals the server's copy (today's "Synced at" counts
// as the claim), and when it counts what is not there, its detail names those chats (all of them, when there are three
// or fewer). That it is the line given is noted in wrong, and the test says so at its end.
async function says(a, d, want, pass, wrong) {
  let seen;
  const fits = x => (want.text instanceof RegExp ? want.text.test(x.text) : x.text === want.text) && (!('detail' in want) || x.detail === want.detail);
  await until(`the line ${want.text}`, async () => fits(seen = await lineOn(d)), 20000).catch(() => {});
  const missing = await notThere(a, d, pass);
  if (/^(Everything is on the server|Synced\b)/.test(seen.text)) assert.deepEqual(missing, [], `the line says "${seen.text}" while these chats are not on the server as this device has them`);
  else if (missing.length && missing.length <= 3 && /\d+ (changes?|chats?)\b/.test(seen.text)) for (const t of missing) assert.ok(seen.detail.includes(`“${t}”`), `the detail "${seen.detail}" names “${t}”, which is not on the server`);
  if (!fits(seen)) wrong.push(`"${seen.text}" / "${seen.detail}" where "${want.text}" / "${want.detail}"`);
  return { ...seen, missing };
}

// Seen failing against OLD (SYNC_REPO=$S/sync-page-old, today's page and server, step G2) with: the line says "Synced at
// 06:37 AM" while these chats are not on the server as this device has them: ['Lichen'] (a full store, the chat's upload
// on its way). Before that state today's line said "Synced at" where the chat too big for the server was to be named, and
// "Offline. Changes sync when the server can be reached." where two changes were only here.
// On the branch before the cure it failed on one state: after Lock now (offline, with a chat written there) the line still
// said "Offline. 1 change is only on this device.", its detail naming "Bramble": nothing drew it again as Sleutel locked,
// so a chat's title stayed in the page while locked. Cured in ui/syncstate.js (the line is drawn when the unlock dialog
// empties the page); core/sync.js status() counts and names no chat while locked (test/unit/sync-status.test.js).
test('the status line: offline, held too big, a full store, a session that ended, an older page seen, paused for a question and locked: the line names the chats behind its numbers, and says everything is on the server only when every chat here is the server\'s copy', async () => {
  const wrong = [];
  await withStack(async (a, device) => {
    const A = await device(), B = await device();
    const everything = (enc = '') => new RegExp(`^Everything is on the server${enc}\\. Checked at [^.]+\\.$`);
    const settled = async (d, pass) => { await until('every chat of the device on the server', async () => { await roundOf(d); return !(await notThere(a, d, pass)).length && (await d.sl(() => window.__sl.sync.state())) === 'ok'; }, 60000); };
    // Held too big: a chat over what this server takes (MAX_CHAT_MB 1) stays here; the others go.
    await addOn(A, chat('st-holiday', 'Holiday photos', 'Day one. '.repeat(150000)), chat('st-garden', 'Garden', 'Roses and tulips.'), chat('st-pond', 'Pond', 'Frogs and reeds.'), chat('st-orchard', 'Orchard', 'Apples and pears.'));
    await until('the small chats on the server', async () => { await roundOf(A); return onServerAll(a, ['st-garden', 'st-pond', 'st-orchard']); });
    await roundOf(A);
    await says(a, A, { text: '1 chat is too big for the server (over 1 MB) and is only on this device.', detail: 'Too big to sync: “Holiday photos”. Make it smaller.' }, undefined, wrong);
    await A.sl(() => { const sl = window.__sl, c = sl.app.chats.find(x => x.id === 'st-holiday'); c.messages[0].content = [{ type: 'text', text: 'Day one, in short.' }]; sl.saveChats(); });
    await settled(A);
    await says(a, A, { text: everything(), detail: '' }, undefined, wrong);

    // Offline: a new chat and a renamed one are only here.
    await A.page.route(AWAY, r => r.abort());
    try {
      await addOn(A, chat('st-fern', 'Fern', 'About ferns.'));
      await A.sl(() => { const sl = window.__sl, c = sl.app.chats.find(x => x.id === 'st-garden'); c.title = 'Garden notes'; c.updatedAt = Date.now(); sl.saveChats(); });
      await A.sl(() => window.__sl.sync.pull());
      await says(a, A, { text: 'Offline. 2 changes are only on this device.', detail: 'Not on the server yet: “Fern” and “Garden notes”.' }, undefined, wrong);
    } finally { await A.page.unroute(AWAY); }
    await settled(A);
    await says(a, A, { text: everything(), detail: '' }, undefined, wrong);

    // A full store: what this browser cannot keep is only in the tab until it is on the server.
    await fillUp(A, 2000);
    const held = [];
    await A.page.route(/\/api\/batch$/, r => { held.push(r); });
    try {
      await addOn(A, chat('st-lichen', 'Lichen', 'Lichen on the north side. '.repeat(400)));
      const going = roundOf(A).catch(e => e);       // held at the door until the line was read
      await until('the upload on its way', async () => held.length > 0);
      await says(a, A, { text: 'Browser storage is full: nothing more can be saved on this device. 1 change is only in this tab. Download a backup or free space.', detail: 'Not on the server yet: “Lichen”.' }, undefined, wrong);
      for (const r of held.splice(0)) await r.continue();
      await A.page.unroute(/\/api\/batch$/);
      await going;
      await until('the chat on the server', async () => { await roundOf(A); return onServerAll(a, ['st-lichen']); });
      await says(a, A, { text: 'Browser storage is full: nothing more can be saved on this device. Download a backup or free space.', detail: '' }, undefined, wrong);
    } finally {
      await A.page.unroute(/\/api\/batch$/).catch(() => {}); for (const r of held.splice(0)) await r.continue().catch(() => {});
      await A.page.evaluate(() => localStorage.removeItem('zz-test-filler'));
    }
    await A.sl(() => { const sl = window.__sl; sl.saveChats(); sl.saveSettings(); sl.saveProjects(); });
    await settled(A);

    // The session ended: the server answers 401.
    await A.page.route(AWAY, r => r.fulfill({ status: 401, contentType: 'application/json', body: JSON.stringify({ error: 'Not signed in through Cloudflare Access' }) }));
    try {
      await addOn(A, chat('st-ivy', 'Ivy', 'Ivy on the wall.'));
      await A.sl(() => window.__sl.sync.pull().catch(() => {}));
      await says(a, A, { text: 'Your session ended. 1 change is only on this device. Reload to sign in again.', detail: 'Not on the server yet: “Ivy”.' }, undefined, wrong);
    } finally { await A.page.unroute(AWAY); }
    await settled(A);

    // An older page used the account: an unlabelled pull and an upload of a chat, as the page before Release 1 sends them.
    const old = (route, init) => fetch(`http://127.0.0.1:${a.apiPort}/api/${route}`, init).then(r => r.status);
    assert.equal(await old('sync?since=0'), 200);
    assert.equal(await old('batch', { method: 'POST', headers: { 'content-type': 'application/json', 'x-sleutel': '1' }, body: JSON.stringify({ put: [chat('st-old', 'Written on an older page', 'An older page wrote this.')], del: [] }) }), 200);
    await until('the older page\'s chat here', async () => { await roundOf(A); return A.sl(() => window.__sl.app.chats.some(c => c.id === 'st-old')); });
    await settled(A);
    const seenAt = (await probe.serverCopy(a)).oldSeen;
    assert.ok(Number.isFinite(seenAt) && seenAt > 0, 'the server noted the older page');
    const oldLine = `An older version of the page was used with this account at ${await A.sl(ms => new Date(ms).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }), seenAt)}.`;
    await says(a, A, { text: everything(), detail: oldLine }, undefined, wrong);

    // Paused for a question: B turns encryption on (going on although an older page was about); A is asked for the
    // passphrase, puts it off (Not now) and writes a chat meanwhile.
    await until('B in step', async () => { await roundOf(B); return B.sl(() => window.__sl.app.chats.some(c => c.id === 'st-old')); });
    await B.sl(() => window.__sl.openSettingsTab('security'));
    await B.page.click('#lockRow button.btn-primary');
    await B.page.fill('#ed-p1', PASS); await B.page.fill('#ed-p2', PASS); await B.page.click('#edSave');
    await until('encryption on on B', async () => {
      if (await B.sl(() => document.getElementById('confirm').open)) { await B.page.click('#cfYes'); await sleep(300); }
      return (await B.page.textContent('#toast')) === 'Encryption is on';
    });
    await B.page.evaluate(() => { const d = document.getElementById('settings'); if (d.open) d.close(); });
    await until('the passphrase asked on A', async () => { await A.sl(() => window.__sl.sync.pull()); return A.sl(() => document.getElementById('unlock').open); });
    await A.page.click('#ulLater');
    await addOn(A, chat('st-reed', 'Reed', 'Reeds by the water.'));
    await says(a, A, { text: 'Encryption was turned on on another device. Enter the passphrase to go on syncing; 1 change waits here.', detail: `Not on the server yet: “Reed”. ${oldLine}` }, undefined, wrong);
    await A.sl(() => window.__sl.sync.askAgain());
    await A.page.waitForFunction(() => document.getElementById('unlock').open);
    await A.page.fill('#ulPass', PASS); await A.page.click('#ulGo');
    await A.page.waitForFunction(() => !document.getElementById('unlock').open, null, { timeout: 20000 });
    await settled(A, PASS);
    await says(a, A, { text: everything(', encrypted'), detail: oldLine }, PASS, wrong);

    // Locked, with a chat written offline before Lock now: the line says locked, and nothing more until it is unlocked.
    await A.page.route(AWAY, r => r.abort());
    try {
      await addOn(A, chat('st-bramble', 'Bramble', 'Brambles by the gate.'));
      await A.sl(() => window.__sl.openSettingsTab('security'));
      await A.page.locator('#lockRow button', { hasText: 'Lock now' }).click();
      await A.page.waitForSelector('#unlock[open]', { timeout: 20000 });
      await says(a, A, { text: 'Locked.', detail: oldLine }, PASS, wrong);
      await A.page.fill('#ulPass', PASS); await A.page.click('#ulGo');
      await A.page.waitForFunction(() => !document.getElementById('unlock').open, null, { timeout: 20000 });
      await A.sl(() => window.__sl.sync.pull().catch(() => {}));
      await says(a, A, { text: 'Offline. 1 change is only on this device.', detail: `Not on the server yet: “Bramble”. ${oldLine}` }, PASS, wrong);
    } finally { await A.page.unroute(AWAY); }
    await settled(A, PASS);
    await says(a, A, { text: everything(', encrypted'), detail: oldLine }, PASS, wrong);
  }, { MAX_CHAT_MB: '1' }).catch(e => { if (wrong.length) e.message += `\nThe line's words before: ${wrong.join('; ')}`; throw e; });
  assert.deepEqual(wrong, [], 'the line\'s words in each state');
});

/* ================= the repair of the lenses (data-loss) ================= */

// Seen failing on the branch before the repair (the data-loss lens's probe B, 1a058cd): after the reload the deleted chat
// was shown again and went up again, {kept: [chat-x, chat-y], shownAfterReload: [chat-x, chat-y], onServer: [chat-y,
// chat-x], deleted: []}: the copy of the list this browser kept still held it, and the start took it for a chat changed
// here (core/sync.js dropLeftovers and meta.left now; the unit test in test/unit/sync-local.test.js).
test('a chat deleted while the storage is full stays deleted after a reload, here and on the server', async () => {
  await withStack(async (a, device) => {
    const d = await device();
    await addOn(d, chat('chat-x', 'Old notes', 'Delete me later.'), chat('chat-y', 'Diary', 'Day one.'));
    await until('both on the server', async () => { await roundOf(d); return onServerAll(a, ['chat-x', 'chat-y']); });
    await fillUp(d, 2000);
    // The person goes on writing in the diary: the chat list no longer fits (it goes to the server all the same).
    await d.sl(() => { const sl = window.__sl, c = sl.app.chats.find(x => x.id === 'chat-y'); c.messages.push({ role: 'user', content: [{ type: 'text', text: 'Day two. '.repeat(3000) }] }); sl.saveChats(); });
    await until('the diary on the server', async () => { await roundOf(d); const r = await probe.chatOnServer(a, 'chat-y'); return r && r.messages.length === 3; });
    await d.sl(() => window.__sl.openChat('chat-x'));
    // Close of the toast makes the delete (since UX-FEATURES there is no question: it takes the place of Delete chat).
    await d.page.click('#topTitleBtn'); await d.page.click('.menu button:has-text("Delete")'); await d.page.click('#toast .toast-x');
    await until('the delete on the server', async () => { await roundOf(d); return (await deletedOn(a)).includes('chat-x'); });
    for (let i = 0; i < 2; i++) await roundOf(d);
    assert.deepEqual((await storedOn(d)).map(c => c.id).sort(), ['chat-x', 'chat-y'], 'the list this browser keeps still holds it');
    await d.page.reload();
    await d.page.waitForFunction(() => window.__sl && window.__sl.app && Array.isArray(window.__sl.app.chats) && window.__sl.sync.fresh());
    await settle(d);
    const shown = await d.page.evaluate(() => document.getElementById('chatList').innerText);
    assert.ok(!(await d.sl(() => window.__sl.app.chats.some(c => c.id === 'chat-x'))), 'it is not here again');
    assert.ok(!/Old notes/.test(shown), 'nor in the list of chats: ' + shown);
    const copy = await probe.serverCopy(a);
    assert.ok(!copy.chats.some(c => c.id === 'chat-x'), 'it stays deleted on the server');
    assert.ok(copy.deleted.some(([id]) => id === 'chat-x'));
  });
});

// Seen failing on the branch before the repair (the data-loss lens's probe A): {here: {title: 'Renamed on the phone',
// asides: [{path: 'title', value: 'Holiday photos', why: 'no-base'}]}, serverAsides: [the same], puts: ['photos-one']}: a
// shortened copy nothing changed here was merged without a base (p1Incoming row 5 left out every shortened copy), so the
// device that changed nothing sent a write, and every device showed the old title kept aside.
test('a shortened copy nothing changed here takes another device\'s new title: nothing is kept aside and this device sends nothing', async () => {
  await withStack(async (a, device) => {
    const d = await device();
    await noFileStore(d);
    const ids = ['photos-one', 'photos-two'];
    await seedOn(a, [photoChat(ids[0], 'Holiday photos', 2.8e6), photoChat(ids[1], 'More photos', 2.8e6)]);
    await until('both chats here and kept shortened', async () => { await roundOf(d); return (await storedOn(d)).filter(c => ids.includes(c.id) && c.slim).length === 2; });
    await d.page.reload();
    await d.page.waitForFunction(id => window.__sl && window.__sl.app && (window.__sl.app.chats || []).some(c => c.id === id && c._slim), ids[0]);
    await settle(d);
    const puts = [];
    d.page.on('request', r => { if (/\/api\/batch$/.test(r.url())) { try { puts.push(...(JSON.parse(r.postData() || '{}').put || []).map(c => c.id)); } catch {} } });
    await probe.asDevice(a, 'phone').editChat(ids[0], c => { c.title = 'Renamed on the phone'; c.updatedAt = Date.now(); });
    await until('the new title here', async () => { await roundOf(d); return (await d.sl(id => window.__sl.app.chats.find(c => c.id === id).title, ids[0])) === 'Renamed on the phone'; });
    await settle(d);
    const here = await d.sl(id => window.__sl.app.chats.find(x => x.id === id).asides || [], ids[0]);
    const server = await probe.chatOnServer(a, ids[0]);
    assert.deepEqual(here, [], 'nothing is kept aside here');
    assert.deepEqual((server && server.asides) || [], [], 'nor on the server');
    assert.deepEqual(puts, [], 'this device, which changed nothing, sends nothing');
  });
});
