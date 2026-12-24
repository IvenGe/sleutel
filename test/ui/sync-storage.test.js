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
