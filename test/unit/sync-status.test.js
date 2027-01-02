'use strict';
// The line that says how sync is doing (web/app/core/sync-status.js statusOf, SYNC-DESIGN 5.11 and H8): one test per
// row of 5.11's table, then the first match winning, the counts in the text and ", encrypted". Checked without a browser.
//   node --test test/unit/sync-status.test.js
// s is what the engine knows (core/sync.js status()): unsent {chats, deletes, docs} (N below is their sum), held
// {tooBig, otherKey, conflict}, net, lock, the storage (quota, tabNewer, room), busy work (busy, toFetch, converting),
// proposals, lastOk and encrypted; names holds the titles behind the numbers, for the detail.
const test = require('node:test'), assert = require('node:assert');
const fs = require('fs'), path = require('path'), { pathToFileURL } = require('url');

const FILE = path.join(__dirname, '..', '..', 'web', 'app', 'core', 'sync-status.js');
const load = () => import(pathToFileURL(FILE).href);
const is = assert.strictEqual, same = assert.deepStrictEqual;
const frozen = v => { if (v && typeof v === 'object' && !Object.isFrozen(v)) { Object.freeze(v); Object.values(v).forEach(frozen); } return v; };
// The time a round ended, and the clock text the tests use in place of the browser's own (timeOf).
const AT = Date.UTC(2026, 11, 24, 9, 41);
const clock = ms => (ms === AT ? '09:41' : '??:??');
// A state with nothing to say but row 20, and one row's state on top of it.
const calm = extra => frozen({ lastOk: AT, timeOf: clock, unsent: { chats: 0, deletes: 0, docs: 0 }, held: { tooBig: 0, otherKey: 0, conflict: 0 }, ...extra });
const line = async extra => (await load()).statusOf(calm(extra));
const row = async (extra, n, level, text) => { const r = await line(extra); same([r.row, r.level, r.text], [n, level, text]); return r; };
const three = { chats: 2, deletes: 0, docs: 1 };

test('row 1: not signed in: only on this device', async () => {
  await row({ phase: 'local' }, 1, 'info', 'Only on this device (not signed in).');
});

test('row 2: the server is older than this page: nothing is synced', async () => {
  await row({ net: 'old-server', unsent: three }, 2, 'bad', 'The server is older than this page. Nothing is synced; everything stays on this device.');
});

test('row 3: the account moved on to the newer sync: reload', async () => {
  await row({ net: 'sync2', unsent: three }, 3, 'waiting', 'This account now uses the newer sync. Reload the page to go on; nothing here is lost.');
});

test('row 4: the browser\'s storage is full: nothing more can be saved, and what is only in this tab', async () => {
  await row({ quota: true, unsent: three }, 4, 'bad', 'Browser storage is full: nothing more can be saved on this device. 3 changes are only in this tab. Download a backup or free space.');
  await row({ quota: true }, 4, 'bad', 'Browser storage is full: nothing more can be saved on this device. Download a backup or free space.');
  await row({ quota: 'no-store' }, 4, 'bad', 'This browser cannot keep chats; they are fetched at each start.');
  // The encrypted copy could not be written for another reason than a full storage (core/vault.js says why): that
  // reason, never that the storage is full.
  await row({ quota: 'not-saved', saveWhy: 'this browser did not store the encrypted copy (Access denied)', unsent: three }, 4, 'bad',
    'Encryption could not save: this browser did not store the encrypted copy (Access denied). 3 changes are only in this tab. Download a backup to keep a copy.');
  await row({ quota: 'not-saved' }, 4, 'bad', 'Encryption could not save. Download a backup to keep a copy.');
});

test('row 5: chats newer in this tab than in the storage', async () => {
  await row({ tabNewer: 2, unsent: three }, 5, 'bad', 'Browser storage is full: 2 chats are only in this tab and not on the server yet.');
  await row({ tabNewer: 1 }, 5, 'bad', 'Browser storage is full: 1 chat is only in this tab.');
});

test('row 6: encryption was turned on on another device', async () => {
  await row({ lock: 'ASK-ON', unsent: three }, 6, 'waiting', 'Encryption was turned on on another device. Enter the passphrase to go on syncing; 3 changes wait here.');
  await row({ lock: 'ASK-ON' }, 6, 'waiting', 'Encryption was turned on on another device. Enter the passphrase to go on syncing.');
});

test('row 7: the passphrase was changed on another device', async () => {
  await row({ lock: 'ASK-CHANGED', unsent: { chats: 1, deletes: 0, docs: 0 } }, 7, 'waiting', 'The passphrase was changed on another device. Enter the new passphrase; 1 change waits here.');
  await row({ lock: 'ASK-CHANGED' }, 7, 'waiting', 'The passphrase was changed on another device. Enter the new passphrase.');
});

test('row 8: encryption was turned off on another device', async () => {
  await row({ lock: 'ASK-OFF', unsent: three }, 8, 'waiting', 'Encryption was turned off on another device. Enter your passphrase once to open what is stored here.');
  // Unlocked, a lock that went from the account (or never reached it) is a choice (step L3a, p1Lock's follow and ask-on-or-off).
  await row({ lock: 'ASK-ON-OR-OFF', unsent: three }, 8, 'waiting', 'Encryption is on on this device but not for your account. Choose to turn it on for the account or off here to go on syncing; 3 changes wait here.');
  await row({ lock: 'ASK-ON-OR-OFF' }, 8, 'waiting', 'Encryption is on on this device but not for your account. Choose to turn it on for the account or off here to go on syncing.');
});

test('row 9: locked', async () => {
  await row({ lock: 'LOCKED', unsent: three }, 9, 'waiting', 'Locked. 3 changes wait for your passphrase.');
  await row({ lock: 'LOCKED' }, 9, 'waiting', 'Locked.');
});

test('row 10: the session ended', async () => {
  await row({ net: 'auth', unsent: three }, 10, 'waiting', 'Your session ended. 3 changes are only on this device. Reload to sign in again.');
  await row({ net: 'auth' }, 10, 'waiting', 'Your session ended. Reload to sign in again.');
});

test('row 11: offline, and the server that did not take what was sent', async () => {
  await row({ net: 'offline', unsent: three }, 11, 'waiting', 'Offline. 3 changes are only on this device.');
  await row({ net: 'offline' }, 11, 'waiting', 'Offline.');
  // The server answered, but did not take the upload (413: too large for it; 507: no room left): no "Offline" then.
  await row({ net: 'offline', refused: 413, unsent: three }, 11, 'bad', 'The server did not take the last upload, as it was too large for it; trying again. 3 changes are only on this device.');
  await row({ net: 'offline', refused: 507, unsent: three }, 11, 'bad', 'The server did not take the last upload, as it has no room left; trying again. 3 changes are only on this device.');
});

test('row 12: syncing, downloading, encrypting', async () => {
  await row({ busy: true, unsent: three }, 12, 'busy', 'Syncing…');
  await row({ toFetch: 4, unsent: three }, 12, 'busy', 'Downloading 4 chats…');
  await row({ toFetch: 1 }, 12, 'busy', 'Downloading 1 chat…');
  await row({ converting: 5, busy: true }, 12, 'busy', 'Encrypting 5 chats…');
  await row({ converting: 1, decrypting: true }, 12, 'busy', 'Decrypting 1 chat…');
});

test('row 13: chats too big for the server, named in the detail until they fit', async () => {
  const r = await row({ held: { tooBig: 1, otherKey: 0, conflict: 0 }, unsent: three, maxChatMB: 32, names: { tooBig: ['Holiday photos'], unsent: ['Trip'] } },
    13, 'bad', '1 chat is too big for the server (over 32 MB) and is only on this device.');
  same(r.detail, ['Too big to sync: “Holiday photos”. Make it smaller.', 'Not on the server yet: “Trip”.']);
  await row({ held: { tooBig: 2, otherKey: 0, conflict: 0 }, maxChatMB: 1 }, 13, 'bad', '2 chats are too big for the server (over 1 MB) and are only on this device.');
});

test('row 14: chats sealed with an earlier passphrase', async () => {
  await row({ held: { tooBig: 0, otherKey: 1, conflict: 0 }, undecodable: 1 }, 14, 'waiting', '2 chats are sealed with an earlier passphrase and wait for the device that changed it.');
  await row({ undecodable: 1 }, 14, 'waiting', '1 chat is sealed with an earlier passphrase and waits for the device that changed it.');
});

test('row 15: chats that could not be merged yet', async () => {
  await row({ held: { tooBig: 0, otherKey: 0, conflict: 3 } }, 15, 'waiting', '3 chats could not be merged yet; trying again.');
});

test('row 16: chats the server lost', async () => {
  await row({ lostOnServer: 2 }, 16, 'bad', 'The server lost 2 chats that this device no longer holds in full.');
});

test('row 17: changes not on the server yet, named in the detail', async () => {
  const r = await row({ unsent: { chats: 2, deletes: 1, docs: 2 }, names: { unsent: ['Fern', 'Moss'], docs: ['settings', 'projects'] } }, 17, 'waiting', '5 changes are not on the server yet.');
  same(r.detail, ['Not on the server yet: “Fern”, “Moss”, your settings, your projects and the delete of 1 chat.']);
  await row({ unsent: { chats: 1, deletes: 0, docs: 0 } }, 17, 'waiting', '1 change is not on the server yet.');
});

test('row 18: everything is on the server, and some chats do not fit here', async () => {
  await row({ room: 3 }, 18, 'ok', 'Everything is on the server. 3 chats do not fit on this device; they are fetched when opened.');
});

test('row 19: everything is on the server, and changes of an older page wait', async () => {
  await row({ proposals: 2 }, 19, 'ok', 'Everything is on the server. Changes from an older version of the page wait for you (2).');
});

test('row 20: everything is on the server, with the time of the check', async () => {
  const r = await row({}, 20, 'ok', 'Everything is on the server. Checked at 09:41.');
  same(r.detail, []);
});

test('the first match wins', async () => {
  // A state for which many rows hold gives the first of them, and each row given up in turn lets the next one speak.
  const all = { phase: 'local', net: 'old-server', quota: true, tabNewer: 1, lock: 'LOCKED', busy: true, held: { tooBig: 1, otherKey: 1, conflict: 1 },
    lostOnServer: 1, unsent: { chats: 1, deletes: 0, docs: 0 }, room: 1, proposals: 1 };
  const steps = [['phase', 1], ['net', 2], ['quota', 4], ['tabNewer', 5], ['lock', 9], ['busy', 12], ['tooBig', 13], ['otherKey', 14], ['conflict', 15],
    ['lostOnServer', 16], ['unsent', 17], ['room', 18], ['proposals', 19]];
  const s = JSON.parse(JSON.stringify(all));
  for (const [key, n] of steps) {
    is((await line(JSON.parse(JSON.stringify(s)))).row, n, `with ${key} the first that holds`);
    if (key in s.held) s.held[key] = 0; else delete s[key];
  }
  is((await line(JSON.parse(JSON.stringify(s)))).row, 20);
  // Each net and lock word has its own row, before the busy work: offline is said while a round would be running.
  for (const [extra, n] of [[{ net: 'sync2' }, 3], [{ lock: 'ASK-ON' }, 6], [{ lock: 'ASK-CHANGED' }, 7], [{ lock: 'ASK-OFF' }, 8], [{ lock: 'ASK-ON-OR-OFF' }, 8], [{ net: 'auth' }, 10], [{ net: 'offline' }, 11]])
    is((await line({ ...extra, busy: true, toFetch: 3 })).row, n);
  // The line never says everything is on the server before a round has ended well: without lastOk it is still syncing.
  const s0 = (await load()).statusOf(frozen({ unsent: { chats: 0, deletes: 0, docs: 0 } }));
  same([s0.row, s0.level, s0.text], [12, 'busy', 'Syncing…']);
});

test('the counts are in the text', async () => {
  const counts = { chats: 4, deletes: 2, docs: 1 };          // N = 7
  for (const extra of [{ quota: true }, { lock: 'ASK-ON' }, { lock: 'ASK-CHANGED' }, { lock: 'LOCKED' }, { net: 'auth' }, { net: 'offline' }, {}])
    assert.match((await line({ ...extra, unsent: counts })).text, /\b7 changes\b/, JSON.stringify(extra));
  for (const [extra, n] of [[{ tabNewer: 6 }, 6], [{ toFetch: 6 }, 6], [{ converting: 6 }, 6], [{ held: { tooBig: 6, otherKey: 0, conflict: 0 } }, 6],
    [{ held: { tooBig: 0, otherKey: 4, conflict: 0 }, undecodable: 2 }, 6], [{ held: { tooBig: 0, otherKey: 0, conflict: 6 } }, 6], [{ lostOnServer: 6 }, 6], [{ room: 6 }, 6], [{ proposals: 6 }, 6]])
    assert.match((await line(extra)).text, new RegExp(`\\b${n}\\b`), JSON.stringify(extra));
  // The detail names the chats behind the numbers: at most three by name, the rest counted.
  const r = await line({ unsent: { chats: 5, deletes: 0, docs: 0 }, names: { unsent: ['A', 'B', 'C', 'D', 'E'] } });
  same(r.detail, ['Not on the server yet: “A”, “B”, “C” and 2 more.']);
  same((await line({ unsent: { chats: 4, deletes: 0, docs: 1 }, names: { unsent: ['A', 'B', 'C', 'D'], docs: ['settings'] } })).detail,
    ['Not on the server yet: “A”, “B”, “C”, 1 more chat and your settings.']);
  same((await line({ unsent: { chats: 1, deletes: 0, docs: 0 }, names: { unsent: [''] } })).detail, ['Not on the server yet: “Untitled chat”.']);
  same((await line({ held: { tooBig: 0, otherKey: 0, conflict: 1 }, names: { conflict: ['Notes'] } })).detail, ['Could not be merged yet: “Notes”.']);
  same((await line({ held: { tooBig: 0, otherKey: 1, conflict: 0 }, names: { otherKey: ['Old'] } })).detail, ['Sealed with an earlier passphrase: “Old”.']);
  // An older page seen on the account is named in the detail too, with its time.
  same((await line({ oldSeen: AT })).detail, ['An older version of the page was used with this account at 09:41.']);
});

test('", encrypted" when encryption is on, and only then', async () => {
  is((await line({ encrypted: true })).text, 'Everything is on the server, encrypted. Checked at 09:41.');
  is((await line({ encrypted: false })).text, 'Everything is on the server. Checked at 09:41.');
  // The clock text is the browser's when the caller names none (today's "Synced at" did the same).
  const r = (await load()).statusOf(frozen({ lastOk: AT, encrypted: true }));
  is(r.row, 20); assert.match(r.text, /^Everything is on the server, encrypted\. Checked at \d.*\.$/);
});

test('statusOf is pure: it imports nothing, changes nothing it is given and never reads the clock', async () => {
  const text = fs.readFileSync(FILE, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
  same([...text.matchAll(/^\s*import\b.*$/gm)].map(m => m[0]), [], 'sync-status.js imports nothing');
  for (const name of ['window', 'document', 'localStorage', 'sessionStorage', 'fetch', 'Date.now', 'performance'])
    assert.ok(!new RegExp(`(?<![\\w$.])${name.replace('.', '\\.')}\\b`).test(text), `sync-status.js names ${name}`);
  const { statusOf } = await load(), now = Date.now;
  Date.now = () => { throw new Error('the clock was read'); };
  try { for (const extra of [{}, { net: 'offline', unsent: three }, { held: { tooBig: 1, otherKey: 0, conflict: 0 }, names: { tooBig: ['X'] } }]) statusOf(calm(extra)); }
  finally { Date.now = now; }
});

// What the engine gives the line while Sleutel is locked (core/sync.js status(), step G2's status-line proof): a locked
// page holds no chat to name (ui/lock.js lockNow empties the list once the key is gone), and the line is made of what the
// engine knows then. Between the moment the key goes and the moment the list is emptied, or should anything still be in
// it, the line counts and names none of those chats: a locked page shows no title of a chat. Run in a Node process of its
// own, with a pretend browser storage and no server. Seen failing before the cure (core/sync.js unsentNow read the list
// while locked): "Locked. 2 changes wait for your passphrase." with "Not on the server yet: “Bramble” and “Heather”.".
test('locked, the engine gives the line no chat to count or name, whatever the list of chats still holds', { timeout: 60000 }, () => {
  const { execFileSync } = require('child_process');
  const APP = path.join(__dirname, '..', '..', 'web', 'app'), url = f => JSON.stringify(pathToFileURL(path.join(APP, f)).href);
  const script = `
    const store = new Map([['sleutel.account', 'me@example.com']]);
    globalThis.localStorage = { getItem: k => store.has(k) ? store.get(k) : null, setItem: (k, v) => { store.set(k, String(v)); }, removeItem: k => { store.delete(k); },
      key: i => [...store.keys()][i] ?? null, get length() { return store.size; } };
    globalThis.location = { protocol: 'https:', href: '', reload() {} };
    globalThis.document = { visibilityState: 'visible', addEventListener() {} };
    globalThis.window = { addEventListener() {} };
    globalThis.fetch = async () => new Response('no server here', { status: 503 });
    const { S } = await import(${url('core/settings.js')});
    const { app } = await import(${url('core/app.js')});
    const { SYNC } = await import(${url('core/sync.js')});
    const { statusOf } = await import(${url('core/sync-status.js')});
    const chat = (id, title) => ({ id, title, createdAt: 1, updatedAt: 1, messages: [{ role: 'user', content: [{ type: 'text', text: 'About ' + id }] }] });
    app.chats = [chat('chat-bramble', 'Bramble'), chat('chat-heather', 'Heather')];
    const view = () => { const s = SYNC.status(), l = statusOf(s); return { unsent: s.unsent, names: s.names.unsent, lock: s.lock || null, text: l.text, detail: l.detail }; };
    const out = { open: view() };
    S.lock = { salt: 'c2FsdC1vZi1hLXRlc3Q=', check: { iv: 'x', data: 'y' } }; app.vaultKey = null;     // locked: the key is gone
    out.locked = view();
    process.stdout.write(JSON.stringify(out) + '\\n', () => process.exit(0));`;
  const out = JSON.parse(execFileSync(process.execPath, ['--input-type=module'], { input: script, encoding: 'utf8', timeout: 50000 }));
  same(out.open.names, ['Bramble', 'Heather'], 'unlocked, the chats not on the server are named');
  same({ unsent: out.locked.unsent, names: out.locked.names, lock: out.locked.lock, text: out.locked.text, detail: out.locked.detail },
    { unsent: { chats: 0, deletes: 0, docs: 0 }, names: [], lock: 'LOCKED', text: 'Locked.', detail: [] }, 'locked, none of them is counted or named');
});

// IMPROVE1 note (12), errors-4: the Sleutel server answered, with an error of its own (500 or more: the API failed, or
// nginx answered 502 to 504 while the API restarted). The line says so, never 'Offline.', which sent the person to
// check a connection that works. Seen failing before the cure: 'Offline. 2 changes are only on this device.' for 502.
test('row 11: the Sleutel server that does not answer is named, not the connection', async () => {
  const two = { chats: 2, deletes: 0, docs: 0 };
  await row({ net: 'offline', refused: 502, unsent: two }, 11, 'bad', 'The Sleutel server is not answering right now (error 502). 2 changes are only on this device. Sleutel tries again every 20 seconds.');
  await row({ net: 'offline', refused: 500 }, 11, 'bad', 'The Sleutel server is not answering right now (error 500). Sleutel tries again every 20 seconds.');
  await row({ net: 'offline', refused: 503, unsent: { chats: 1, deletes: 0, docs: 0 } }, 11, 'bad', 'The Sleutel server is not answering right now (error 503). 1 change is only on this device. Sleutel tries again every 20 seconds.');
  // The exact state of the finding, as core/sync.js status() gives it after a round that met a 502.
  const s = (await load()).statusOf(frozen({ phase: 'signed-in', net: 'offline', refused: 502, unsent: { chats: 2 }, lastOk: 1 }));
  is(s.text, 'The Sleutel server is not answering right now (error 502). 2 changes are only on this device. Sleutel tries again every 20 seconds.');
  // The rows of the refused upload and of plain Offline say what they said.
  await row({ net: 'offline', refused: 413, unsent: three }, 11, 'bad', 'The server did not take the last upload, as it was too large for it; trying again. 3 changes are only on this device.');
  await row({ net: 'offline', refused: 507, unsent: three }, 11, 'bad', 'The server did not take the last upload, as it has no room left; trying again. 3 changes are only on this device.');
  await row({ net: 'offline', unsent: three }, 11, 'waiting', 'Offline. 3 changes are only on this device.');
  await row({ net: 'offline' }, 11, 'waiting', 'Offline.');
  // Changed on purpose by IMPROVE5 (note 9, errors-1): a status under 500 that is no refused upload said plain 'Offline.';
  // the server that answered 404 is now named (see the next test).
  await row({ net: 'offline', refused: 404 }, 11, 'bad', 'The Sleutel server refused to sync (error 404). Sleutel tries again every 20 seconds.');
  // Only while offline: once a round ended well the refusal is gone from the line.
  await row({ refused: 502 }, 20, 'ok', 'Everything is on the server. Checked at 09:41.');
});

// IMPROVE5 note (9), errors-1 of the review of 1b71d6a: the Sleutel server, or what stands in front of it (the rate limit
// of nginx or Cloudflare, a firewall page), answered the round with a status of 400 to 499 that is no refused upload.
// The device's connection is fine, so the line names the server and says that Sleutel tries again, never 'Offline.',
// which sent the person to check a connection that works. Seen failing before the cure: 'Offline. 1 change is only on
// this device.' for 429, 403 and 404 (the probe errors/p1-sync-4xx of the review saw the same in the page).
test('row 11: a Sleutel server that refused the round (400 to 499) is named, never Offline', async () => {
  const s = (await load()).statusOf(frozen({ phase: 'signed-in', net: 'offline', refused: 429, lastOk: 1, unsent: { chats: 1 } }));
  assert.ok(!s.text.startsWith('Offline.'), s.text);
  same([s.row, s.level, s.text], [11, 'bad', 'The Sleutel server is refusing requests for a moment (error 429). 1 change is only on this device. Sleutel tries again every 20 seconds.']);
  await row({ net: 'offline', refused: 429 }, 11, 'bad', 'The Sleutel server is refusing requests for a moment (error 429). Sleutel tries again every 20 seconds.');
  await row({ net: 'offline', refused: 403, unsent: three }, 11, 'bad', 'The Sleutel server refused to sync (error 403). 3 changes are only on this device. Sleutel tries again every 20 seconds.');
  await row({ net: 'offline', refused: 404, unsent: { chats: 1, deletes: 0, docs: 0 } }, 11, 'bad', 'The Sleutel server refused to sync (error 404). 1 change is only on this device. Sleutel tries again every 20 seconds.');
  await row({ net: 'offline', refused: 400 }, 11, 'bad', 'The Sleutel server refused to sync (error 400). Sleutel tries again every 20 seconds.');
  await row({ net: 'offline', refused: 499 }, 11, 'bad', 'The Sleutel server refused to sync (error 499). Sleutel tries again every 20 seconds.');
  // The rows before it say what they said: the refused upload (413, 507) and the server that fails (500 and more).
  await row({ net: 'offline', refused: 413, unsent: three }, 11, 'bad', 'The server did not take the last upload, as it was too large for it; trying again. 3 changes are only on this device.');
  await row({ net: 'offline', refused: 507, unsent: three }, 11, 'bad', 'The server did not take the last upload, as it has no room left; trying again. 3 changes are only on this device.');
  await row({ net: 'offline', refused: 502 }, 11, 'bad', 'The Sleutel server is not answering right now (error 502). Sleutel tries again every 20 seconds.');
  // A round with no answer at all is Offline, as before; so is a status that is no status of an answer.
  await row({ net: 'offline', unsent: three }, 11, 'waiting', 'Offline. 3 changes are only on this device.');
  await row({ net: 'offline', refused: 399 }, 11, 'waiting', 'Offline.');
  await row({ net: 'offline', refused: NaN }, 11, 'waiting', 'Offline.');
  // The rows before row 11 come first, as ever: a session that ended is no refusal.
  await row({ net: 'auth', refused: 403 }, 10, 'waiting', 'Your session ended. Reload to sign in again.');
  // Only while offline: once a round ended well the refusal is gone from the line.
  await row({ refused: 429 }, 20, 'ok', 'Everything is on the server. Checked at 09:41.');
});
