'use strict';
// The trash of an account (lib/trash.js, SYNC-DESIGN 3.4 Trash and Clean-up), on records in memory (fakes.js): the
// routes a page of Release 1 uses to list the deleted chats, fetch one to restore it and delete one for good, and the
// clean-up that removes what is older than TRASH_DAYS and, past TRASH_MAX_MB, the oldest (sync-rules trashDue). A trash
// entry is trash/<id>@<rev>.json, {at, by, rec}: rec the record file as it was when the chat was deleted (3.1).
//   node --test api/test/unit/trash.test.js
const test = require('node:test');
const assert = require('node:assert/strict');
const { fakeClock, fakeFiles, fakeAccount, call } = require('./fakes');
const createTrash = require('../../lib/trash');

const DAY = 86400e3, HOUR = 3600e3, ANN = '/users/ann', BOB = '/users/bob';
const JSON_HEADERS = { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' };
const chatData = (id, text = 'Hello ' + id) => ({ id, title: 'Chat ' + id, updatedAt: 1, messages: [{ role: 'user', content: [{ type: 'text', text }] }] });
// A record as Release 1 writes it (3.1), data the last key.
const rec = (id, rev, o = {}) => ({ rev, by: 'p1:tab-2', wid: '', k: '', hist: [[rev - 1, '']], shas: ['0123456789abcdef'], at: rev, ...o, data: o.data || chatData(id) });
// What a route answered: in JSON through reply, or (the fetch) the text it wrote into res.
const answerOf = r => (r.status !== undefined ? { status: r.status, body: r.body } : { status: r.res.status, headers: r.res.headers, text: r.res.text, body: r.res.text === null ? undefined : JSON.parse(r.res.text) });

// A trash part on fake files, with its clock, the accounts of dirs, and what it told (trashGone) and logged.
function setup({ dirs = [ANN], days = 60, maxBytes = Infinity, page = Infinity, accountAt } = {}) {
  const clock = fakeClock(), files = fakeFiles(), told = [], lines = [], opened = [];
  const trash = createTrash({ files, now: clock.now, days, maxBytes, page, dirs: () => dirs, log: (...a) => lines.push(a.join(' ')), trashGone: (a, id) => told.push([a.dir, id]),
    accountAt: accountAt || (dir => { opened.push(dir); return fakeAccount(files, dir); }) });
  // a trash entry of chat id at revision rev, deleted at `at` by `by`
  const put = (dir, id, rev, { at = clock.now(), by = 'p1:tab-1', record } = {}) => { files.disk.set(`${dir}/trash/${id}@${rev}.json`, { at, by, rec: record || rec(id, rev) }); return `${id}@${rev}`; };
  const names = dir => files.names(dir + '/trash').sort();
  return { clock, files, trash, told, lines, opened, put, names, account: (dir = ANN) => fakeAccount(files, dir) };
}
// Every file a part touched while fn ran (read, sized, listed, written or removed), by wrapping the fake files.
async function touched(files, fn) {
  const seen = [], kept = {};
  for (const m of ['readJson', 'readText', 'readHead', 'readTrashHead', 'readTrash', 'size', 'names', 'namesStrict', 'exists', 'writeJsonDurable', 'writeTextDurable', 'removeDurable', 'rename']) {
    kept[m] = files[m];
    files[m] = (f, ...a) => { seen.push([m, f]); return kept[m](f, ...a); };
  }
  try { await fn(); } finally { Object.assign(files, kept); }
  return seen;
}

/* ---- GET /v2/trash ---- */

test('GET /v2/trash lists the deleted chats of the account, newest first: tid, id, rev, by (who deleted it), at (when), size (bytes of the entry) and k (the lock its record is sealed under)', async () => {
  const s = setup(), t0 = s.clock.now();
  s.put(ANN, 'chat-old', 100, { at: t0 - 3 * DAY, by: 'p1:tab-a' });
  s.put(ANN, 'chat-new', 300, { at: t0 - DAY, by: 'repair' });
  s.put(ANN, 'chat-sealed', 200, { at: t0 - 2 * DAY, record: rec('chat-sealed', 200, { k: 'salt-1', data: { id: 'chat-sealed', updatedAt: 1, enc: 'c2VhbGVk', k: 'salt-1' } }) });
  s.put(ANN, 'chat-old', 50, { at: t0 - 3 * DAY, by: 'p1:tab-a' });      // the same chat deleted twice: both versions are kept
  s.put(BOB, 'chat-bob', 400);                                            // another account: never listed here
  const size = name => s.files.size(`${ANN}/trash/${name}.json`);
  const r = answerOf(await call(s.trash, 'GET', '/v2/trash', { account: s.account() }));
  assert.equal(r.status, 200);
  assert.deepEqual(r.body, { items: [
    { tid: 'chat-new@300', id: 'chat-new', rev: 300, by: 'repair', at: t0 - DAY, size: size('chat-new@300'), k: '' },
    { tid: 'chat-sealed@200', id: 'chat-sealed', rev: 200, by: 'p1:tab-1', at: t0 - 2 * DAY, size: size('chat-sealed@200'), k: 'salt-1' },
    { tid: 'chat-old@100', id: 'chat-old', rev: 100, by: 'p1:tab-a', at: t0 - 3 * DAY, size: size('chat-old@100'), k: '' },
    { tid: 'chat-old@50', id: 'chat-old', rev: 50, by: 'p1:tab-a', at: t0 - 3 * DAY, size: size('chat-old@50'), k: '' },
  ] }, 'newest first; at the same moment the higher revision first');
  assert.ok(r.body.items.every(i => i.size > 100));
});

test('GET /v2/trash: an empty trash, and names that are no trash entry are passed over: no tid, an id the chat rules refuse, a temporary file, a file that holds no entry', async () => {
  const s = setup();
  assert.deepEqual(answerOf(await call(s.trash, 'GET', '/v2/trash', { account: s.account() })).body, { items: [] }, 'no trash folder at all');
  s.put(ANN, 'chat-ok', 7);
  for (const name of ['notes.txt', 'chat-1@abc.json', 'abc@5.json', 'chat-1@05.json', 'chat-1@5.5.json', 'chat-1@5.json.4242.1700000000000.tmp', 'chat-1@5'])
    s.files.disk.set(`${ANN}/trash/${name}`, { at: 1, by: 'x', rec: rec('chat-1', 5) });
  s.files.disk.set(`${ANN}/trash/chat-bad@5.json`, { hello: 'not an entry' });
  s.files.disk.set(`${ANN}/trash/chat-norec@6.json`, { at: 1, by: 'x', rec: { rev: 6 } });
  assert.deepEqual(answerOf(await call(s.trash, 'GET', '/v2/trash', { account: s.account() })).body.items.map(i => i.tid), ['chat-ok@7']);
});

test('GET /v2/trash: a record of the version before ({rev, size, data}) has its k from its data (kOf, 3.1), read whole once; every entry is read once in a process, and a listing after that reads only the names and the sizes', async () => {
  const s = setup();
  s.put(ANN, 'chat-1', 10, { record: { rev: 10, size: 50, data: { id: 'chat-1', updatedAt: 1, enc: 'c2VhbGVk', k: 'salt-old' } } });
  s.put(ANN, 'chat-2', 20);
  const account = s.account();      // made here: an account reads its index when it is made, as accounts.open does before the route
  const first = await touched(s.files, async () => assert.deepEqual(answerOf(await call(s.trash, 'GET', '/v2/trash', { account })).body.items.map(i => [i.tid, i.k]), [['chat-2@20', ''], ['chat-1@10', 'salt-old']]));
  assert.deepEqual(first.filter(([m]) => m === 'readTrashHead').map(([, f]) => f).sort(), [`${ANN}/trash/chat-1@10.json`, `${ANN}/trash/chat-2@20.json`]);
  assert.deepEqual(first.filter(([m]) => m === 'readTrash').map(([, f]) => f), [`${ANN}/trash/chat-1@10.json`], 'only the one whose head does not hold its k is read whole');
  const again = await touched(s.files, async () => assert.equal(answerOf(await call(s.trash, 'GET', '/v2/trash', { account })).body.items.length, 2));
  assert.deepEqual([...new Set(again.map(([m]) => m))].sort(), ['namesStrict', 'size'], 'the listing a disk refuses throws (namesStrict): no trash is shown empty');
  s.put(ANN, 'chat-2', 20, { at: 5, by: 'p1:tab-9', record: rec('chat-2', 20, { data: chatData('chat-2', 'longer, so the entry has another size') }) });
  const changed = await touched(s.files, async () => assert.deepEqual(answerOf(await call(s.trash, 'GET', '/v2/trash', { account })).body.items.map(i => [i.tid, i.by]), [['chat-1@10', 'p1:tab-1'], ['chat-2@20', 'p1:tab-9']]));
  assert.deepEqual(changed.filter(([m]) => m === 'readTrashHead').map(([, f]) => f), [`${ANN}/trash/chat-2@20.json`], 'an entry of another size is read again');
});

test('GET /v2/trash: an entry that holds the k of its record beside who and when (as accounts.js writes it) is never read whole, also for a record of the version before (limits)', async () => {
  const s = setup();
  s.files.disk.set(`${ANN}/trash/chat-1@10.json`, { at: 5, by: 'p1:tab-1', k: 'salt-old', rec: { rev: 10, size: 50, data: { id: 'chat-1', updatedAt: 1, enc: 'c2VhbGVk', k: 'salt-old' } } });
  s.files.disk.set(`${ANN}/trash/chat-2@20.json`, { at: 6, by: 'p1:tab-1', k: '', rec: { rev: 20, data: chatData('chat-2') } });
  const seen = await touched(s.files, async () => assert.deepEqual(answerOf(await call(s.trash, 'GET', '/v2/trash', { account: s.account() })).body.items.map(i => [i.tid, i.k]), [['chat-2@20', ''], ['chat-1@10', 'salt-old']]));
  assert.deepEqual(seen.filter(([m]) => m === 'readTrash' || m === 'readText'), [], 'read from their first 16 KB only');
});

/* ---- POST /v2/trash/fetch ---- */

test('POST /v2/trash/fetch gives the named entries in the order asked, each {tid, id, rev, k, data} with its data as the text its file holds, with the headers of every answer of the API; left: none', async () => {
  const s = setup(), a = s.put(ANN, 'chat-a', 10), b = s.put(ANN, 'chat-b', 20, { record: rec('chat-b', 20, { k: 'salt-1', data: { id: 'chat-b', updatedAt: 2, enc: 'c2VhbGVk', k: 'salt-1' } }) });
  const c = await call(s.trash, 'POST', '/v2/trash/fetch', { account: s.account(), body: { tids: [b, a, b] } }), r = answerOf(c);
  assert.equal(r.status, 200); assert.deepEqual(r.headers, JSON_HEADERS);
  assert.deepEqual(r.body, { items: [
    { tid: b, id: 'chat-b', rev: 20, k: 'salt-1', data: { id: 'chat-b', updatedAt: 2, enc: 'c2VhbGVk', k: 'salt-1' } },
    { tid: a, id: 'chat-a', rev: 10, k: '', data: chatData('chat-a') },
  ], left: [] }, 'a tid named twice comes once');
  assert.ok(r.text.includes(`"data":${JSON.stringify(chatData('chat-a'))}}`), 'the data is the text of the file');
  const gone = answerOf(await call(s.trash, 'POST', '/v2/trash/fetch', { account: s.account(), body: { tids: ['chat-gone@5', a] } }));
  assert.deepEqual(gone.body, { items: [{ tid: a, id: 'chat-a', rev: 10, k: '', data: chatData('chat-a') }], left: [] }, 'an entry no longer in the trash is in neither list');
  assert.deepEqual(answerOf(await call(s.trash, 'POST', '/v2/trash/fetch', { account: s.account(), body: { tids: [] } })).body, { items: [], left: [] });
});

test('POST /v2/trash/fetch comes in pages: up to max bytes of entries (by their files\' sizes), always at least one; the rest is in left, in the order asked; max is at most PAGE_MB and PAGE_MB when not given', async () => {
  const s = setup({ page: 2600 }), tids = ['chat-1', 'chat-2', 'chat-3', 'chat-4'].map((id, i) => s.put(ANN, id, 20 + i, { record: rec(id, 20 + i, { data: chatData(id, 'x'.repeat(1000)) }) }));
  const size = s.files.size(`${ANN}/trash/${tids[0]}.json`);
  assert.ok(tids.every(tid => s.files.size(`${ANN}/trash/${tid}.json`) === size), 'all of one size');
  assert.ok(size > 1000 && size < 1300, 'each entry ' + size + ' bytes: two fit in a page of 2600, three do not');
  const fetch = async body => answerOf(await call(s.trash, 'POST', '/v2/trash/fetch', { account: s.account(), body })).body;
  const ids = r => [r.items.map(i => i.tid), r.left];
  assert.deepEqual(ids(await fetch({ tids, max: 10 })), [[tids[0]], tids.slice(1)], 'one entry over max still comes');
  assert.deepEqual(ids(await fetch({ tids, max: 2 * size })), [tids.slice(0, 2), tids.slice(2)], 'two fit exactly');
  assert.deepEqual(ids(await fetch({ tids: [tids[3], tids[1], tids[0]], max: 2 * size - 1 })), [[tids[3]], [tids[1], tids[0]]]);
  assert.deepEqual(ids(await fetch({ tids })), [tids.slice(0, 2), tids.slice(2)], 'no max: PAGE_MB (2600 bytes here)');
  assert.deepEqual(ids(await fetch({ tids, max: 1e12 })), [tids.slice(0, 2), tids.slice(2)], 'a larger max is PAGE_MB: the API holds about a page at a time');
  for (const max of [0, -5, 'lots', null]) assert.deepEqual(ids(await fetch({ tids, max })), [tids.slice(0, 2), tids.slice(2)], 'max ' + max + ' counts as not given');
  assert.deepEqual(ids(await fetch({ tids: ['chat-gone@1', ...tids], max: 10 })), [[tids[0]], tids.slice(1)], 'what is gone takes no room');
  const small = s.put(ANN, 'chat-small', 30, { record: rec('chat-small', 30, { data: { id: 'chat-small' } }) });
  assert.deepEqual(ids(await fetch({ tids: [tids[0], tids[1], small], max: size + 300 })), [[tids[0]], [tids[1], small]], 'the first that does not fit ends the page: what comes after it waits its turn');
});

test('POST /v2/trash/fetch copies the data out of the file as the text it is: white space, 1.50 and escapes stay', async () => {
  const s = setup(), a = s.put(ANN, 'chat-a', 10), text = ' { "id" : "chat-a" , "n" : 1.50, "t": "\\u00e9 \\"}\\" ]" } ';
  const read = s.files.readTrash;
  s.files.readTrash = f => { const e = read(f); return e && { ...e, rec: { ...e.rec, text } }; };      // as a file written by hand holds it
  const r = answerOf(await call(s.trash, 'POST', '/v2/trash/fetch', { account: s.account(), body: { tids: [a] } }));
  assert.equal(r.text, `{"items":[{"tid":"${a}","id":"chat-a","rev":10,"k":"","data":${text}}],"left":[]}`);
});

// IMPROVE5 (server-3): a fetch that names many chats that are not there (made up) no longer holds up the API. The trash
// folder is listed once and only what is in it is looked at (its size, then its text); a list of more than 100,000 tids
// (MAX_TIDS; the page asks at most what fits in 4 MB of titles, far fewer) is refused before any of them is read.
test('POST /v2/trash/fetch: more than 100,000 tids is refused with 400 before anything is read; of 5,000 made-up tids and 2 real ones only the 2 are looked at', async () => {
  const s = setup(), a = s.put(ANN, 'chat-a', 10), b = s.put(ANN, 'chat-b', 20);
  const many = n => Array.from({ length: n }, (_, i) => 'chat-' + String(i).padStart(6, '0') + '@1');
  for (const route of ['/v2/trash/fetch', '/v2/trash/drop']) {
    const account = s.account();
    const seen = await touched(s.files, async () => assert.deepEqual(answerOf(await call(s.trash, 'POST', route, { account, body: { tids: [a, ...many(100000)] } })), { status: 400, body: { error: 'tid' } }, route));
    assert.deepEqual(seen.filter(([m]) => m === 'size' || m === 'namesStrict'), [], route + ': no size and no listing');
    assert.deepEqual(seen, [], route + ': nothing read at all');
  }
  assert.deepEqual(s.names(ANN), [a + '.json', b + '.json'], 'nothing was dropped');
  const account = s.account(), made = many(5000);
  let r;
  const seen = await touched(s.files, async () => { r = answerOf(await call(s.trash, 'POST', '/v2/trash/fetch', { account, body: { tids: [...made.slice(0, 2500), b, ...made.slice(2500), a] } })); });
  assert.equal(r.status, 200);
  assert.deepEqual(r.body, { items: [{ tid: b, id: 'chat-b', rev: 20, k: '', data: chatData('chat-b') }, { tid: a, id: 'chat-a', rev: 10, k: '', data: chatData('chat-a') }], left: [] }, 'the two real ones, in the order asked');
  assert.deepEqual(seen.filter(([m]) => m === 'size').map(([, f]) => f), [`${ANN}/trash/${b}.json`, `${ANN}/trash/${a}.json`], 'the size of only the two that are there');
  assert.deepEqual(seen.filter(([m]) => m === 'namesStrict').map(([, f]) => f), [`${ANN}/trash`], 'the trash is listed once');
  assert.equal(answerOf(await call(s.trash, 'POST', '/v2/trash/fetch', { account: s.account(), body: { tids: many(100000) } })).status, 200, '100,000 is still taken');
  const page = setup({ page: 2600 }), tids = ['chat-1', 'chat-2', 'chat-3'].map((id, i) => page.put(ANN, id, 20 + i, { record: rec(id, 20 + i, { data: chatData(id, 'x'.repeat(1000)) }) }));
  const ids = x => [x.body.items.map(i => i.tid), x.body.left];
  assert.deepEqual(ids(answerOf(await call(page.trash, 'POST', '/v2/trash/fetch', { account: page.account(), body: { tids: [made[0], tids[0], made[1], tids[1], made[2], tids[2], made[3]] } }))),
    [tids.slice(0, 2), [tids[2], made[3]]], 'left is as before: from the first that does not fit on, in the order asked');
});

test('POST /v2/trash/fetch: a listing of the trash the disk refuses fails the request (500), and is never taken for an empty trash', async () => {
  const s = setup(), a = s.put(ANN, 'chat-a', 10), list = s.files.namesStrict;
  s.files.namesStrict = dir => { if (dir === `${ANN}/trash`) throw Object.assign(new Error('EIO: i/o error, scandir ' + dir), { code: 'EIO' }); return list(dir); };
  await assert.rejects(call(s.trash, 'POST', '/v2/trash/fetch', { account: s.account(), body: { tids: [a] } }), { code: 'EIO' });
  s.files.namesStrict = list;
  assert.equal(answerOf(await call(s.trash, 'POST', '/v2/trash/fetch', { account: s.account(), body: { tids: [a] } })).body.items.length, 1, 'once the disk answers again');
  const none = setup();
  assert.deepEqual(answerOf(await call(none.trash, 'POST', '/v2/trash/fetch', { account: none.account(), body: { tids: ['chat-a@10'] } })).body, { items: [], left: [] }, 'an account with no trash folder has nothing in it');
});

/* ---- POST /v2/trash/drop ---- */

test('POST /v2/trash/drop deletes the named entries for good, in one change of the account that writes no index; the file store is told of each chat once it is written; a tid not there is done all the same', async () => {
  const s = setup(), a = s.put(ANN, 'chat-a', 10), a2 = s.put(ANN, 'chat-a', 5), b = s.put(ANN, 'chat-b', 20), keep = s.put(ANN, 'chat-keep', 30), bob = s.put(BOB, 'chat-a', 10);
  s.files.disk.set(`${ANN}/index.json`, { rev: 40, chats: {}, deleted: { 'chat-a': 11, 'chat-b': 21, 'chat-keep': 31 } });
  const idx = JSON.stringify(s.files.disk.get(`${ANN}/index.json`));
  const r = answerOf(await call(s.trash, 'POST', '/v2/trash/drop', { account: s.account(), body: { tids: [a, b, a2, 'chat-never@3', a] } }));
  assert.deepEqual(r, { status: 200, body: { ok: true } });
  assert.deepEqual(s.names(ANN), [keep + '.json']);
  assert.deepEqual(s.files.log, [['remove', `${ANN}/trash/${a}.json`], ['remove', `${ANN}/trash/${b}.json`], ['remove', `${ANN}/trash/${a2}.json`]], 'each once; no index written');
  assert.equal(JSON.stringify(s.files.disk.get(`${ANN}/index.json`)), idx, 'the tombstones stay, and nothing of version 2 is set (idx.v2)');
  assert.deepEqual(s.told, [[ANN, 'chat-a'], [ANN, 'chat-b']], 'once per chat: its files are settled as after a delete');
  assert.deepEqual(s.names(BOB), [bob + '.json'], 'the same tid in another account stays');
});

test('POST /v2/trash/drop: when the disk refuses, the request fails (500) and the file store is told nothing', async () => {
  const s = setup(), a = s.put(ANN, 'chat-a', 10);
  s.files.removeDurable = f => { throw Object.assign(new Error('EIO: i/o error, unlink ' + f), { code: 'EIO' }); };
  await assert.rejects(call(s.trash, 'POST', '/v2/trash/drop', { account: s.account(), body: { tids: [a] } }), { code: 'EIO' });
  assert.deepEqual(s.told, []); assert.deepEqual(s.names(ANN), [a + '.json']);
});

/* ---- what a tid is ---- */

test('a tid is <id>@<rev>, the id under the rules of a chat id and rev a decimal number: anything else gets 400, and the request reads and removes nothing', async () => {
  const s = setup();
  s.put(ANN, 'chat-1', 5);
  s.files.disk.set('/users/bob/trash/chat-1@5.json', { at: 1, by: 'x', rec: rec('chat-1', 5) });
  const bad = ['../bob/trash/chat-1@5', '../../users/bob/trash/chat-1@5', 'chat-1@5/../../bob', '/users/bob/trash/chat-1@5', 'chat-1@5.json', 'chat-1', 'chat-1@', '@5', 'chat-1@5.5', 'chat-1@05', 'chat-1@-5', 'chat-1@1e3',
    'abc@5', 'chat.1@5', 'chat 1@5', 'chat-1@5@6', 'x'.repeat(65) + '@5', 'chat-1@' + '9'.repeat(17), '', 5, null, {}, ['chat-1@5']];
  for (const route of ['/v2/trash/fetch', '/v2/trash/drop']) {
    for (const tid of bad) {
      const account = s.account();
      const seen = await touched(s.files, async () => assert.deepEqual(answerOf(await call(s.trash, 'POST', route, { account, body: { tids: ['chat-1@5', tid] } })), { status: 400, body: { error: 'tid' } }, `${route} ${JSON.stringify(tid)}`));
      assert.deepEqual(seen, [], `${route} ${JSON.stringify(tid)}: nothing read`);
    }
    for (const tids of [undefined, 'chat-1@5', { 0: 'chat-1@5' }, 7])
      assert.deepEqual(answerOf(await call(s.trash, 'POST', route, { account: s.account(), body: tids === undefined ? {} : { tids } })), { status: 400, body: { error: 'tid' } }, `${route} tids ${JSON.stringify(tids)}`);
  }
  assert.deepEqual(s.names(ANN), ['chat-1@5.json']); assert.ok(s.files.disk.has('/users/bob/trash/chat-1@5.json'));
  assert.equal(answerOf(await call(s.trash, 'POST', '/v2/trash/fetch', { account: s.account(), body: { tids: ['chat_1-A@0', 'Chat-1@1764000000123'] } })).status, 200, 'the rules of ids.js: letters, digits, _ and -, 4 to 64; a revision of up to 16 digits');
});

/* ---- the clean-up ---- */

test('cleanUp: over every account, the entries deleted TRASH_DAYS ago or more go, each account in one change of its own; an account with nothing due is not changed; the file store is told; the log names the folder, never an address', () => {
  const s = setup({ dirs: [ANN, BOB, '/users/carol'] }), t0 = s.clock.now();
  const old = s.put(ANN, 'chat-old', 10, { at: t0 - 61 * DAY }), edge = s.put(ANN, 'chat-edge', 11, { at: t0 - 60 * DAY }), young = s.put(ANN, 'chat-young', 12, { at: t0 - 59 * DAY });
  const bobs = s.put(BOB, 'chat-bob', 13, { at: t0 - DAY });
  assert.equal(s.trash.cleanUp(), 2);
  assert.deepEqual(s.names(ANN), [young + '.json']); assert.deepEqual(s.names(BOB), [bobs + '.json']);
  assert.deepEqual(s.files.log, [['remove', `${ANN}/trash/${old}.json`], ['remove', `${ANN}/trash/${edge}.json`]], 'oldest first, and no index written');
  assert.deepEqual(s.opened, [ANN], 'only the account with something due is opened for a change');
  assert.deepEqual(s.told, [[ANN, 'chat-old'], [ANN, 'chat-edge']]);
  assert.equal(s.lines.length, 1);
  assert.deepEqual(s.lines, ['trash of ann: removed for good 2 deleted chats (2 kept 60 days): chat-old@10 chat-edge@11']);
  assert.equal(s.trash.cleanUp(), 0, 'nothing more is due'); assert.equal(s.lines.length, 1);
});

test('cleanUp: past TRASH_MAX_MB the oldest go first, until the trash holds no more than that; the file store is told once per chat', () => {
  const s = setup({ maxBytes: 0 }), t0 = s.clock.now();
  const tids = ['chat-c', 'chat-a', 'chat-b'].map((id, i) => s.put(ANN, id, 10 + i, { at: t0 - (3 - i) * HOUR }));
  s.put(ANN, 'chat-a', 9, { at: t0 - 5 * HOUR });
  const size = s.files.size(`${ANN}/trash/${tids[0]}.json`), all = s.names(ANN).reduce((n, name) => n + s.files.size(`${ANN}/trash/${name}`), 0);
  const capped = setup({ maxBytes: all - 1 });
  for (const [name, v] of s.files.disk) capped.files.disk.set(name, v);
  assert.equal(capped.trash.cleanUp(), 1);
  assert.deepEqual(capped.names(ANN), ['chat-a@11.json', 'chat-b@12.json', 'chat-c@10.json'], 'one byte over: the oldest (chat-a@9) goes');
  const half = setup({ maxBytes: 2 * size + 10 });
  for (const [name, v] of s.files.disk) half.files.disk.set(name, v);
  assert.equal(half.trash.cleanUp(), 2);
  assert.deepEqual(half.names(ANN), ['chat-a@11.json', 'chat-b@12.json']);
  assert.deepEqual(half.told, [[ANN, 'chat-a'], [ANN, 'chat-c']]);
  assert.deepEqual(half.lines, ['trash of ann: removed for good 2 deleted chats (2 the oldest past the ' + Math.round((2 * size + 10) / 1048576 * 1000) / 1000 + ' MB it keeps): chat-a@9 chat-c@10']);
  assert.equal(s.trash.cleanUp(), 4, 'a cap of nothing: all go');
  assert.deepEqual(s.told, [[ANN, 'chat-a'], [ANN, 'chat-c'], [ANN, 'chat-b']], 'chat-a once, although two of its versions went');
});

test('cleanUp: an account whose change fails is logged and the next one is still cleaned; the clean-up never throws', () => {
  const s = setup({ dirs: [ANN, BOB], accountAt: dir => ({ ...fakeAccount(s.files, dir), change: fn => { if (dir === ANN) throw new Error('disk full'); return fakeAccount(s.files, dir).change(fn); } }) }), t0 = s.clock.now();
  s.put(ANN, 'chat-a', 1, { at: t0 - 90 * DAY }); s.put(BOB, 'chat-b', 2, { at: t0 - 90 * DAY });
  assert.equal(s.trash.cleanUp(), 1);
  assert.deepEqual(s.names(ANN), ['chat-a@1.json']); assert.deepEqual(s.names(BOB), []);
  assert.ok(s.lines.some(l => l.startsWith('trash of ann:') && l.includes('disk full')), s.lines.join('\n'));
  assert.deepEqual(s.told, [[BOB, 'chat-b']]);
  const broken = setup({ dirs: [ANN] });
  broken.trash = createTrash({ files: broken.files, now: broken.clock.now, days: 60, maxBytes: Infinity, dirs: () => { throw new Error('no users folder'); }, accountAt: dir => fakeAccount(broken.files, dir), log: (...a) => broken.lines.push(a.join(' ')) });
  assert.equal(broken.trash.cleanUp(), 0);
  assert.ok(broken.lines.some(l => l.includes('no users folder')), broken.lines.join('\n'));
});

test('cleanUp: an entry whose moment cannot be read is not listed and goes at the next clean-up; one that is no entry at all, or not a tid, is left alone', async () => {
  const s = setup(), t0 = s.clock.now();
  s.put(ANN, 'chat-ok', 1, { at: t0 - DAY });
  s.files.disk.set(`${ANN}/trash/chat-when@2.json`, { at: 'yesterday', by: 'x', rec: rec('chat-when', 2) });
  s.files.disk.set(`${ANN}/trash/chat-bad@3.json`, { hello: 1 });
  s.files.disk.set(`${ANN}/trash/notes.txt`, 'hello');
  assert.deepEqual(answerOf(await call(s.trash, 'GET', '/v2/trash', { account: s.account() })).body.items.map(i => i.tid), ['chat-ok@1']);
  assert.equal(s.trash.cleanUp(), 1);
  assert.deepEqual(s.names(ANN), ['chat-bad@3.json', 'chat-ok@1.json', 'notes.txt']);
});

test('tick: from the 30-second interval the clean-up runs at most once an hour (the first one at the start); a clock that went back runs it at once', () => {
  const s = setup(), t0 = s.clock.now();
  s.put(ANN, 'chat-1', 1, { at: t0 - 60 * DAY + 30 * 60e3 });      // due half an hour after the start
  s.put(ANN, 'chat-2', 2, { at: t0 - 60 * DAY + 3 * HOUR });       // due three hours after the start
  assert.equal(s.trash.cleanUp(), 0, 'the clean-up at the start');
  s.clock.tick(30e3); s.trash.tick();
  s.clock.set(t0 + 40 * 60e3); s.trash.tick();
  assert.equal(s.names(ANN).length, 2, 'due, but less than an hour since the last clean-up');
  s.clock.set(t0 + HOUR - 1); s.trash.tick();
  assert.equal(s.names(ANN).length, 2);
  s.clock.set(t0 + HOUR); s.trash.tick();
  assert.deepEqual(s.names(ANN), ['chat-2@2.json'], 'an hour after the last one');
  s.clock.set(t0 + 3 * HOUR + 30e3); s.trash.tick();
  assert.deepEqual(s.names(ANN), [], 'two hours on: the next');
  s.put(ANN, 'chat-3', 3, { at: t0 - 90 * DAY });
  s.clock.set(t0 + 3 * HOUR + 60e3); s.trash.tick();
  assert.equal(s.names(ANN).length, 1, 'within the hour: not yet');
  s.clock.set(t0); s.trash.tick();
  assert.deepEqual(s.names(ANN), [], 'the clock went back: the clean-up runs, and counts its hour from now');
  const fresh = setup();
  fresh.put(ANN, 'chat-9', 9, { at: t0 - 90 * DAY });
  fresh.trash.tick();
  assert.deepEqual(fresh.names(ANN), [], 'a tick before any clean-up runs one');
});

test('the routes of the trash are served whatever the label, and touch no index: nothing of version 2 is set (idx.v2), no old page is noted', async () => {
  const s = setup(), a = s.put(ANN, 'chat-a', 10);
  s.files.disk.set(`${ANN}/index.json`, { rev: 11, chats: {}, deleted: { 'chat-a': 11 }, p0: 'open', oldSeen: 0 });
  for (const query of ['', 'pv=1&tab=tab-1']) {
    assert.equal(answerOf(await call(s.trash, 'GET', '/v2/trash', { account: s.account(), query })).status, 200);
    assert.equal(answerOf(await call(s.trash, 'POST', '/v2/trash/fetch', { account: s.account(), query, body: { tids: [a] } })).status, 200);
  }
  assert.equal(answerOf(await call(s.trash, 'POST', '/v2/trash/drop', { account: s.account(), body: { tids: [a] } })).status, 200);
  assert.deepEqual(s.files.disk.get(`${ANN}/index.json`), { rev: 11, chats: {}, deleted: { 'chat-a': 11 }, p0: 'open', oldSeen: 0 });
  assert.equal(s.files.log.filter(([, f]) => f.endsWith('index.json')).length, 0);
  assert.deepEqual(s.trash.routes.map(([method, p]) => [method, String(p)]), [['GET', '/v2/trash'], ['POST', '/v2/trash/fetch'], ['POST', '/v2/trash/drop']], 'no other route of version 2');
});
