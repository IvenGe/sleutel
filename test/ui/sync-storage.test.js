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
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { stack, open, done, sleep } = require('./lib');
const probe = require('./sync-probe');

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
async function withStack(fn) {
  const app2 = await stack({ repo: probe.repoUnderTest() }), devices = [];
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
