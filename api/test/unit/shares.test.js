'use strict';
// Shared chats (lib/shares.js): making, listing and withdrawing a link, and the public page, on records kept in
// memory.
const test = require('node:test');
const assert = require('node:assert/strict');
const createShares = require('../../lib/shares');
const { endedPage } = require('../../lib/sharepage');
const { fakeClock, fakeFiles, fakeAccount, fakeRes, call } = require('./fakes');

// AT: the moment of the clock when a test starts. A link that was given no lifetime lives a week (WEEK).
const AT = Date.UTC(2026, 0, 15, 12), DAY = 864e5, WEEK = 7 * DAY, MINUTE = 60e3;
// dirs: the folders of the users, which the sweep goes through (accounts.dirs); the account in each is made as
// accounts.at makes it.
// queueFrom: from how many bytes the copy of a visit waits its turn behind the visits before it (a megabyte when not said).
// keptPages: how many bytes of drawn pages are kept (64 MB when not said; 0 keeps none).
// free, minFree: the free space of the disk (file-store.js free) and FILES_MIN_FREE_MB, for the floor of sync; without
// them nothing is refused for room.
function setup({ dirs = ['/users/ann', '/users/bob'], queueFrom, free, minFree, keptPages } = {}) {
  const clock = fakeClock(AT), files = fakeFiles(), logged = [];
  return { clock, files, logged, shares: createShares({ dir: '/data/shares', files, now: clock.now, log: (...a) => logged.push(a.join(' ')), dirs: () => dirs, at: dir => fakeAccount(files, dir), ...(queueFrom === undefined ? {} : { queueFrom }),
    ...(keptPages === undefined ? {} : { keptPages }),
    ...(free === undefined ? {} : { free }), ...(minFree === undefined ? {} : { minFree }) }), account: (dir = '/users/ann') => fakeAccount(files, dir) };
}
// The ETag of a shared page: 22 letters, digits, - or _ between quotes (shares.js tagOf).
const ETAG = /^"[A-Za-z0-9_-]{22}"$/;
const chat = (more = {}) => ({ id: 'chat-1', title: 'Trip to Rome', messages: [{ role: 'user', text: 'Where to eat?', files: ['map.pdf'] }, { role: 'assistant', text: 'Try Da Enzo.', model: 'claude-x' }], ...more });
// A visit of the public page: the page is made a message at a time (sharepage.js sharePageSoon), so a visit is awaited.
const serve = async (shares, pathname) => { const res = fakeRes(); await shares.publicPage.serve(res, pathname); return res; };

test('sharing a chat keeps a copy with only what the page shows, and gives the link', async () => {
  const { shares, files, account } = setup();
  const r = await call(shares, 'POST', '/share', { account: account(), body: { chat: chat() } });
  assert.equal(r.status, 200); assert.match(r.body.id, /^[A-Za-z0-9_-]{20}$/); assert.equal(r.body.url, '/share/' + r.body.id);
  // On purpose since links have a lifetime: a link that was given none (a page of before) ends a week after it was made,
  // and the copy, the line in the list and the answer say when.
  assert.deepEqual(r.body, { id: r.body.id, url: '/share/' + r.body.id, endsAt: AT + WEEK });
  // On purpose since IMPROVE3: the copy names its chat (chatId), so that its line can be made again from it when the list
  // was cut off.
  assert.deepEqual(files.disk.get(`/data/shares/${r.body.id}.json`), { at: AT, endsAt: AT + WEEK, owner: 'ann', chatId: 'chat-1', chat: { title: 'Trip to Rome',
    messages: [{ role: 'user', text: 'Where to eat?', files: ['map.pdf'], model: '' }, { role: 'assistant', text: 'Try Da Enzo.', files: [], model: 'claude-x' }] } });
  assert.deepEqual(files.disk.get('/users/ann/shares.json'), { list: [{ id: r.body.id, title: 'Trip to Rome', chatId: 'chat-1', at: AT, endsAt: AT + WEEK }] });
});

test('every link is new, also for the same chat', async () => {
  const { shares, files, account } = setup(), ids = new Set();
  for (let k = 0; k < 20; k++) ids.add((await call(shares, 'POST', '/share', { account: account(), body: { chat: chat() } })).body.id);
  assert.equal(ids.size, 20); assert.equal(files.disk.get('/users/ann/shares.json').list.length, 20);
});

test('the copy is cut to size and holds nothing else the browser sent', async () => {
  const { shares, files, account } = setup();
  // On purpose since IMPROVE2: the copy keeps the last 500 messages (the first one kept is the long one here) and says how
  // many came before (left), and a message cut to 200,000 characters says that the rest is not in the copy.
  const big = { id: '../../not-an-id', title: 't'.repeat(500), secret: 'dropped', messages: Array.from({ length: 600 }, (x, n) => ({ role: n !== 100 ? 'system' : 'user', text: 'x'.repeat(n !== 100 ? 5 : 250000), files: Array.from({ length: 30 }, () => 'f'.repeat(300)), model: 'm'.repeat(200), thinking: 'dropped' })) };
  const r = await call(shares, 'POST', '/share', { account: account(), body: { chat: big } });
  const copy = files.disk.get(`/data/shares/${r.body.id}.json`).chat;
  assert.deepEqual(Object.keys(copy), ['title', 'messages', 'left']); assert.equal(copy.title.length, 120); assert.equal(copy.messages.length, 500); assert.equal(copy.left, 100);
  assert.deepEqual(Object.keys(copy.messages[0]), ['role', 'text', 'files', 'model']);
  assert.equal(copy.messages[0].text, 'x'.repeat(200000) + '\n\n[The rest of this message is not in the shared copy.]'); assert.equal(copy.messages[0].files.length, 20); assert.equal(copy.messages[0].files[0].length, 200); assert.equal(copy.messages[0].model.length, 80);
  assert.equal(copy.messages[1].role, 'assistant');               // whoever is not the user is the assistant
  assert.equal(files.disk.get('/users/ann/shares.json').list[0].chatId, '');      // an id that is not usable is not kept
});

test('a chat without messages cannot be shared', async () => {
  const { shares, files, account } = setup();
  for (const body of [{}, { chat: {} }, { chat: { messages: [] } }, { chat: { messages: 'text' } }]) {
    const r = await call(shares, 'POST', '/share', { account: account(), body });
    assert.equal(r.status, 400); assert.deepEqual(r.body, { error: 'Nothing to share' });
  }
  assert.equal(files.disk.size, 0);
});

test('a chat with a message that is no message cannot be shared', async () => {
  const { shares, files, account } = setup();
  for (const messages of [[null], [{ role: 'user', text: 'fine' }, null], ['text'], [7], [{ role: 'user', text: 'fine' }, undefined]]) {
    const r = await call(shares, 'POST', '/share', { account: account(), body: { chat: { messages } } });
    assert.equal(r.status, 400, JSON.stringify(messages)); assert.deepEqual(r.body, { error: 'Every message of a shared chat has to be an object.' });
  }
  assert.equal(files.disk.size, 0);
});

test('the id of the chat is kept with the link only when it is a text that can be an id', async () => {
  const { shares, files, account } = setup();
  for (const id of [12345, ['chat-1'], null, 'a b']) await call(shares, 'POST', '/share', { account: account(), body: { chat: chat({ id }) } });
  assert.deepEqual(files.disk.get('/users/ann/shares.json').list.map(x => x.chatId), ['', '', '', '']);
});

test('GET /shares lists the links of the user, and none for someone who never shared', async () => {
  const { shares, account } = setup();
  assert.deepEqual((await call(shares, 'GET', '/shares', { account: account() })).body, { shares: [] });
  const { id } = (await call(shares, 'POST', '/share', { account: account(), body: { chat: chat() } })).body;
  // On purpose: the line says when the link ends, a week after it was made (no lifetime was chosen).
  assert.deepEqual((await call(shares, 'GET', '/shares', { account: account() })).body, { shares: [{ id, title: 'Trip to Rome', chatId: 'chat-1', at: AT, endsAt: AT + WEEK }] });
  assert.deepEqual((await call(shares, 'GET', '/shares', { account: account('/users/bob') })).body, { shares: [] });
});

test('withdrawing a link removes the copy and the entry in the list', async () => {
  const { shares, files, account } = setup();
  const one = (await call(shares, 'POST', '/share', { account: account(), body: { chat: chat() } })).body.id;
  const two = (await call(shares, 'POST', '/share', { account: account(), body: { chat: chat({ title: 'Other' }) } })).body.id;
  const r = await call(shares, 'DELETE', '/share/' + one, { account: account() });
  assert.equal(r.status, 200); assert.deepEqual(r.body, { ok: true }); assert.equal(r.bodyReads, 0);
  assert.equal(files.disk.has(`/data/shares/${one}.json`), false); assert.equal(files.disk.has(`/data/shares/${two}.json`), true);
  assert.deepEqual(files.disk.get('/users/ann/shares.json').list.map(x => x.id), [two]);
  assert.equal((await serve(shares, '/share/' + one)).status, 404);
});

test('when a chat is deleted, every link to it is taken back, and the links to other chats stay', async () => {
  const { shares, files, account } = setup(), share = async c => (await call(shares, 'POST', '/share', { account: account(), body: { chat: c } })).body.id;
  const one = await share(chat()), again = await share(chat({ title: 'Shared twice' })), other = await share(chat({ id: 'chat-2' })), loose = await share(chat({ id: undefined }));
  assert.equal(shares.dropChat(account(), 'chat-1'), 2);
  for (const id of [one, again]) { assert.equal(files.disk.has(`/data/shares/${id}.json`), false); assert.equal((await serve(shares, '/share/' + id)).status, 404); }
  for (const id of [other, loose]) assert.equal((await serve(shares, '/share/' + id)).status, 200);
  assert.deepEqual(files.disk.get('/users/ann/shares.json').list.map(x => [x.id, x.chatId]), [[other, 'chat-2'], [loose, '']]);
  assert.deepEqual((await call(shares, 'GET', '/shares', { account: account() })).body.shares.map(x => x.id), [other, loose]);
});

test('deleting a chat that was never shared, or of someone else, takes nothing back and writes nothing', async () => {
  const { shares, files, account } = setup();
  const id = (await call(shares, 'POST', '/share', { account: account(), body: { chat: chat() } })).body.id, before = JSON.stringify([...files.disk]);
  assert.equal(shares.dropChat(account(), 'chat-9'), 0);
  assert.equal(shares.dropChat(account('/users/bob'), 'chat-1'), 0);      // Bob deletes a chat of his own with the same id
  assert.equal(shares.dropChat(account(), ''), 0);                         // a link that names no chat belongs to no chat
  assert.equal(JSON.stringify([...files.disk]), before); assert.equal((await serve(shares, '/share/' + id)).status, 200);
});

test('a chat that was deleted cannot be shared: a device that had not heard of it yet is told so, and no link is made', async () => {
  const { shares, files, account } = setup();
  files.disk.set('/users/ann/index.json', { chats: { 'chat-2': 5, 'chat-3': 9 }, deleted: { 'chat-1': 7, 'chat-3': 6 } });
  const r = await call(shares, 'POST', '/share', { account: account(), body: { chat: chat() } });
  assert.equal(r.status, 409); assert.deepEqual(r.body, { error: 'This chat was deleted, so it cannot be shared.' });
  assert.deepEqual([...files.disk.keys()], ['/users/ann/index.json']);
  // a chat that is there, one that is back after it was deleted, one the server never had and a copy of no chat can be shared
  for (const c of [chat({ id: 'chat-2' }), chat({ id: 'chat-3' }), chat({ id: 'chat-new' }), chat({ id: undefined })]) assert.equal((await call(shares, 'POST', '/share', { account: account(), body: { chat: c } })).status, 200, c.id);
  assert.equal(files.disk.get('/users/ann/shares.json').list.length, 4);
});

test('dropDeleted takes back, in every folder, the links of chats that are gone, as an older server left them; every other link stays', async () => {
  const { shares, files, account } = setup(), share = async (c, dir) => (await call(shares, 'POST', '/share', { account: account(dir), body: { chat: c } })).body.id;
  const gone = await share(chat()), again = await share(chat({ title: 'Shared twice' })), kept = await share(chat({ id: 'chat-2' })), back = await share(chat({ id: 'chat-3' }));
  const unsure = await share(chat({ id: 'chat-4' })), unsent = await share(chat({ id: 'chat-5' })), loose = await share(chat({ id: undefined })), bobs = await share(chat(), '/users/bob');
  // then the chats were deleted, and the links stayed: chat-3 was sent again later; the file of chat-4 is still there, so it may not be gone
  files.disk.set('/users/ann/index.json', { chats: { 'chat-2': 5, 'chat-3': 9 }, deleted: { 'chat-1': 7, 'chat-3': 6, 'chat-4': 8 } });
  files.disk.set('/users/ann/chats/chat-4.json', { rev: 3, data: { id: 'chat-4' } });
  const folders = ['/users/ann', '/users/bob', '/users/nobody'];
  assert.equal(shares.dropDeleted(folders, account), 2);
  for (const id of [gone, again]) { assert.equal(files.disk.has(`/data/shares/${id}.json`), false); assert.equal((await serve(shares, '/share/' + id)).status, 404); }
  for (const id of [kept, back, unsure, unsent, loose, bobs]) assert.equal((await serve(shares, '/share/' + id)).status, 200);
  assert.deepEqual(files.disk.get('/users/ann/shares.json').list.map(x => x.id), [kept, back, unsure, unsent, loose]);
  const before = JSON.stringify([...files.disk]);
  assert.equal(shares.dropDeleted(folders, account), 0);
  assert.equal(JSON.stringify([...files.disk]), before);                     // nothing left to take back: nothing is written
});

test('dropDeleted: a folder that fails is logged, and the folders after it are done all the same', async () => {
  const { shares, files, logged, account } = setup();
  for (const dir of ['/users/ann', '/users/bob']) {
    await call(shares, 'POST', '/share', { account: account(dir), body: { chat: chat() } });
    files.disk.set(dir + '/index.json', { chats: {}, deleted: { 'chat-1': 7 } });
  }
  files.disk.set('/users/eve/index.json', null);      // an index that holds no index: nothing in it counts as deleted
  const at = dir => { if (dir === '/users/ann') throw new Error('EIO: i/o error'); return account(dir); };
  assert.equal(shares.dropDeleted(['/users/ann', '/users/eve', '/users/bob'], at), 1);
  assert.deepEqual(files.disk.get('/users/bob/shares.json').list, []); assert.equal(files.disk.get('/users/ann/shares.json').list.length, 1);
  assert.equal(logged.length, 1); assert.match(logged[0], /\/users\/ann.*EIO: i\/o error/);
});

test('a list of links that cannot be read does not stop a chat from being deleted', () => {
  const { shares, files, account } = setup();
  for (const record of [null, {}, { list: 'none' }, { list: [null, 'text', { chatId: 'chat-1' }, { id: '../../users/ann/index', chatId: 'chat-1' }] }]) {
    files.disk.set('/users/ann/shares.json', record); files.disk.set('/users/ann/index.json', { chats: {}, deleted: {} });
    assert.doesNotThrow(() => shares.dropChat(account(), 'chat-1'), JSON.stringify(record));
    assert.equal(files.disk.has('/users/ann/index.json'), true);            // and nothing but copies of links is ever removed
  }
});

test('a list of links that is damaged counts as empty: it does not stop someone from sharing, listing or withdrawing', async () => {
  for (const kept of [{}, { list: null }, { list: 'text' }, null, 'text', []]) {
    const { shares, files, account } = setup();
    files.disk.set('/users/ann/shares.json', kept);
    assert.deepEqual((await call(shares, 'GET', '/shares', { account: account() })).body, { shares: [] }, JSON.stringify(kept));
    assert.equal((await call(shares, 'DELETE', '/share/' + 'x'.repeat(20), { account: account() })).status, 404);
    const r = await call(shares, 'POST', '/share', { account: account(), body: { chat: chat() } });
    assert.equal(r.status, 200, JSON.stringify(kept));
    assert.deepEqual((await call(shares, 'GET', '/shares', { account: account() })).body.shares.map(x => x.id), [r.body.id]);      // the link is in the list, so it can be taken back
    assert.equal((await call(shares, 'DELETE', '/share/' + r.body.id, { account: account() })).status, 200); assert.equal(files.disk.has(`/data/shares/${r.body.id}.json`), false);
  }
  const { shares, files, account } = setup();
  files.disk.set('/users/ann/shares.json', { list: [null, 'text', { id: 'kept_0123456789abcdef', title: 'Kept', chatId: 'chat-1', at: 5 }] });      // what is no link in a list is passed over
  assert.deepEqual((await call(shares, 'GET', '/shares', { account: account() })).body.shares.map(x => x.id), ['kept_0123456789abcdef']);
});

test('only the one who shared a chat can withdraw the link', async () => {
  const { shares, files, account } = setup();
  const id = (await call(shares, 'POST', '/share', { account: account(), body: { chat: chat() } })).body.id;
  const r = await call(shares, 'DELETE', '/share/' + id, { account: account('/users/bob') });
  assert.equal(r.status, 404); assert.deepEqual(r.body, { error: 'Not found' });
  assert.equal(files.disk.has(`/data/shares/${id}.json`), true);
  assert.equal((await call(shares, 'DELETE', '/share/short', { account: account() })).found, false);
});

test('the public page is under /share/ and shows the copy, to anyone, with headers that lock the page down', async () => {
  const { shares, account } = setup();
  assert.equal(shares.publicPage.under, '/share/');
  const id = (await call(shares, 'POST', '/share', { account: account(), body: { chat: chat() } })).body.id;
  for (const path of ['/share/' + id, '/share/' + id + '/']) {
    const res = await serve(shares, path);
    assert.equal(res.status, 200);
    // Changed on purpose by IMPROVE5 (note 8): the page names the version of its copy (etag: a tag that tells nothing of
    // the copy file itself, see 'the ETag of a page ...' below).
    const { etag, ...rest } = res.headers;
    assert.match(etag, ETAG);
    assert.deepEqual(rest, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer', 'x-frame-options': 'DENY',
      'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'; img-src data:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'" });
    assert.ok(res.text.includes('<title>Trip to Rome · Sleutel</title>')); assert.ok(res.text.includes('Try Da Enzo.'));
  }
});

test('a link that does not exist, or is not a link at all, gives a page that says so', async () => {
  const { shares, files } = setup();
  files.disk.set('/data/shares/short.json', { at: 1, chat: { messages: [] } });      // a record under a name no link can have
  for (const path of ['/share/' + 'a'.repeat(20), '/share/short', '/share/', '/share/a/b', '/share/../users', '/share/' + 'a'.repeat(33), '/share/%2e%2e']) {
    const res = await serve(shares, path);
    assert.equal(res.status, 404, path); assert.equal(res.headers['content-type'], 'text/html; charset=utf-8'); assert.equal(res.headers['x-frame-options'], 'DENY');
    assert.equal(res.text, '<!doctype html><meta charset="utf-8"><title>Not found</title><p style="font-family:system-ui;padding:40px">This shared chat does not exist (anymore).</p>');
  }
});

test('a copy on disk that cannot be shown is a link that is not there: no answer is begun and then left half', async () => {
  const { shares, files } = setup(), id = 'a'.repeat(20);
  for (const damaged of [{}, { at: 1 }, { at: 1, chat: null }, { at: 1, chat: 'text' }, { at: 1, chat: { messages: 'text' } }, { at: 1, chat: { messages: [null] } }, null, 'text', []]) {
    files.disk.set(`/data/shares/${id}.json`, damaged);
    let res; await assert.doesNotReject(async () => { res = await serve(shares, '/share/' + id); }, JSON.stringify(damaged));
    assert.equal(res.status, 404, JSON.stringify(damaged)); assert.equal(res.writableEnded, true); assert.match(res.text, /This shared chat does not exist \(anymore\)\./);
  }
  files.disk.set(`/data/shares/${id}.json`, { at: 1, chat: {} });      // a copy without messages is an empty page, as before
  assert.equal((await serve(shares, '/share/' + id)).status, 200);
});

test('a copy that cannot be shown is written down in the log, so that whoever runs the server can find out why a link shows as gone', async () => {
  const { shares, files, logged } = setup(), id = 'b'.repeat(20);
  files.disk.set(`/data/shares/${id}.json`, { at: 1, owner: 'x', chat: { title: 'Plans', messages: 5 } });
  assert.equal((await serve(shares, '/share/' + id)).status, 404);
  assert.equal(logged.length, 1); assert.match(logged[0], new RegExp(id + '.*cannot be shown'));
  await serve(shares, '/share/' + 'c'.repeat(20)); assert.equal(logged.length, 1);      // a link that is simply not there is no failure
});

// A read of the list of links that the disk refuses for one moment (EMFILE, EIO) is not an empty list: what is written
// after it would hold only the new link, and the person's other links could then never be taken back.
const refuseOnce = (files, file, code = 'EMFILE') => {
  const read = files.readText; let left = 1;
  files.readText = f => { if (f === file && left > 0) { left--; throw Object.assign(new Error(`${code}: refused, open '${f}'`), { code }); } return read(f); };
};

test('a read of the list of links the disk refuses for one moment: sharing fails, nothing is written, and the links there were stay', async () => {
  const { shares, files, account } = setup();
  const first = await call(shares, 'POST', '/share', { account: account(), body: { chat: chat() } });
  const before = [...files.disk.keys()].sort();
  refuseOnce(files, '/users/ann/shares.json');
  await assert.rejects(call(shares, 'POST', '/share', { account: account(), body: { chat: chat({ id: 'chat-2' }) } }), /EMFILE/);
  assert.deepEqual([...files.disk.keys()].sort(), before);                 // no copy without a line in the list
  assert.deepEqual(files.disk.get('/users/ann/shares.json').list.map(x => x.id), [first.body.id]);
  const again = await call(shares, 'POST', '/share', { account: account(), body: { chat: chat({ id: 'chat-2' }) } });
  assert.deepEqual(files.disk.get('/users/ann/shares.json').list.map(x => x.id), [first.body.id, again.body.id]);
  assert.equal(shares.dropChat(account(), 'chat-1'), 1); assert.equal(files.disk.has(`/data/shares/${first.body.id}.json`), false);
});

test('a read of the list of links the disk refuses for one moment: listing and withdrawing fail, and nothing is removed', async () => {
  const { shares, files, account } = setup();
  const r = await call(shares, 'POST', '/share', { account: account(), body: { chat: chat() } });
  refuseOnce(files, '/users/ann/shares.json', 'EIO');
  await assert.rejects(call(shares, 'GET', '/shares', { account: account() }), /EIO/);
  refuseOnce(files, '/users/ann/shares.json');
  await assert.rejects(call(shares, 'DELETE', '/share/' + r.body.id, { account: account() }), /EMFILE/);
  assert.equal(files.disk.has(`/data/shares/${r.body.id}.json`), true); assert.equal(files.disk.get('/users/ann/shares.json').list.length, 1);
  assert.equal((await call(shares, 'DELETE', '/share/' + r.body.id, { account: account() })).status, 200);
  assert.equal(files.disk.has(`/data/shares/${r.body.id}.json`), false);
});

test('a delete of a chat while the disk refuses the list of links for one moment: the delete goes on, it is logged, and the next round takes the links back', async () => {
  const { shares, files, account, logged } = setup();
  const r = await call(shares, 'POST', '/share', { account: account(), body: { chat: chat() } });
  const other = await call(shares, 'POST', '/share', { account: account(), body: { chat: chat({ id: 'chat-2' }) } });
  refuseOnce(files, '/users/ann/shares.json');
  assert.equal(shares.dropChat(account(), 'chat-1'), 0);                 // does not throw: who deletes a chat is not stopped
  assert.equal(files.disk.has(`/data/shares/${r.body.id}.json`), true);
  assert.equal(logged.length, 1); assert.match(logged[0], /chat-1.*EMFILE/);
  refuseOnce(files, '/users/ann/shares.json');
  assert.equal(shares.retry(), 0);                                      // the disk still refuses: it stays owed
  assert.equal(shares.retry(), 1);
  assert.equal(files.disk.has(`/data/shares/${r.body.id}.json`), false);
  assert.deepEqual(files.disk.get('/users/ann/shares.json').list.map(x => x.id), [other.body.id]);
  assert.equal(shares.retry(), 0);                                      // nothing owed any more
  assert.equal(logged.length, 1);                                       // written down once, not every half minute
});

test('a list of links that is damaged still counts as empty with the strict read: only a refused read fails', async () => {
  const { shares, files, account } = setup();
  files.disk.set('/users/ann/shares.json', undefined);
  const read = files.readText; files.readText = f => (f === '/users/ann/shares.json' ? '{"list": [cut off' : read(f));
  assert.deepEqual((await call(shares, 'GET', '/shares', { account: account() })).body, { shares: [] });
  assert.equal(shares.dropChat(account(), 'chat-1'), 0);
});

/* ---- how long a link lives ---- */

// The headers of every answer of the public page: the 404 of a link that is not there, and the 410 of one that ended.
const HEAD = { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer', 'x-frame-options': 'DENY',
  'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'; img-src data:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'" };
const NOT_THERE = '<!doctype html><meta charset="utf-8"><title>Not found</title><p style="font-family:system-ui;padding:40px">This shared chat does not exist (anymore).</p>';
// A link made by ann, or by the one whose folder is dir; ttl as the page sends it, none when it is left out.
const make = async (shares, account, { ttl, dir = '/users/ann', c = chat() } = {}) =>
  (await call(shares, 'POST', '/share', { account: account(dir), body: ttl === undefined ? { chat: c } : { chat: c, ttl } })).body;

test('a new link lives a week unless the person chose a day, a month or until stopped', async () => {
  // Only the four words the page sends count, as they are written; anything else (another word, a number, a list, an
  // object, the name of a property every object has) is a week, as is a link of a page from before, which sends none.
  const cases = [['day', DAY], ['week', WEEK], ['month', 30 * DAY], ['none', null], [undefined, WEEK], ['year', WEEK], ['Week', WEEK], [-1, WEEK], [86400000, WEEK],
    ['__proto__', WEEK], ['constructor', WEEK], ['toString', WEEK], [{}, WEEK], [['day'], WEEK], [null, WEEK]];
  for (const [ttl, life] of cases) {
    const { shares, files, account } = setup(), why = JSON.stringify(ttl) || 'none sent';
    const r = await make(shares, account, { ttl }), end = life === null ? {} : { endsAt: AT + life };
    assert.deepEqual(r, { id: r.id, url: '/share/' + r.id, ...end }, why);
    const copy = files.disk.get(`/data/shares/${r.id}.json`);
    assert.deepEqual({ ...copy, chat: null }, { at: AT, ...end, owner: 'ann', chatId: 'chat-1', chat: null }, why);       // until stopped: no end is kept at all (chatId: on purpose since IMPROVE3)
    assert.deepEqual(files.disk.get('/users/ann/shares.json').list, [{ id: r.id, title: 'Trip to Rome', chatId: 'chat-1', at: AT, ...end }], why);
    assert.deepEqual((await call(shares, 'GET', '/shares', { account: account() })).body.shares, [{ id: r.id, title: 'Trip to Rome', chatId: 'chat-1', at: AT, ...end }], why);
  }
});

// A day, a week and a month are days of the calendar of the person who shares, as the page sends its time zone (tz): a
// link made at noon ends at noon that many days later there, also across a change of summer time, when that is 23 or 25
// hours a day. A page that sends no zone, or one that does not exist, gets days of 24 hours, as before.
test('a link ends at the same time of day on the calendar of its sharer, also across a change of summer time', async () => {
  const cases = [
    // made at, ttl, tz, ends at
    [Date.UTC(2027, 2, 25, 11), 'week', 'Europe/Brussels', Date.UTC(2027, 3, 1, 10)],         // Thu 25 March 12:00 CET -> Thu 1 April 12:00 CEST
    [Date.UTC(2027, 2, 27, 11), 'day', 'Europe/Brussels', Date.UTC(2027, 2, 28, 10)],          // Sat 27 March 12:00 -> Sun 28 March 12:00: 23 hours
    [Date.UTC(2027, 9, 1, 10, 15, 30, 250), 'month', 'Europe/Brussels', Date.UTC(2027, 9, 31, 11, 15, 30, 250)],      // the seconds stay
    [Date.UTC(2027, 2, 13, 17), 'day', 'America/New_York', Date.UTC(2027, 2, 14, 16)],         // the night New York goes forward
    [Date.UTC(2027, 0, 15, 12), 'week', 'Europe/Brussels', Date.UTC(2027, 0, 22, 12)],         // no change in between: a week of 24 hours
    [Date.UTC(2027, 2, 25, 11), 'week', 'Mars/Olympus', Date.UTC(2027, 3, 1, 11)],            // a zone that does not exist
    [Date.UTC(2027, 2, 25, 11), 'week', 12, Date.UTC(2027, 3, 1, 11)],
    [Date.UTC(2027, 2, 25, 11), 'none', 'Europe/Brussels', null],
  ];
  for (const [at, ttl, tz, end] of cases) {
    const files = fakeFiles(), shares = createShares({ dir: '/data/shares', files, now: fakeClock(at).now });
    const r = (await call(shares, 'POST', '/share', { account: fakeAccount(files, '/users/ann'), body: { chat: chat(), ttl, tz } })).body, why = `${ttl} from ${new Date(at).toISOString()} in ${tz}`;
    assert.equal(r.endsAt, end === null ? undefined : end, `${why}: ${Number.isFinite(r.endsAt) ? new Date(r.endsAt).toISOString() : r.endsAt}`);
    const copy = files.disk.get(`/data/shares/${r.id}.json`);
    assert.equal(copy.endsAt, end === null ? undefined : end, why);
    assert.equal(Object.hasOwn(copy, 'tz'), false, 'the zone is not kept');
  }
});

test('an ended link answers 410 with a page that says so from the moment it ends, and nothing of the chat', async () => {
  const { shares, clock, account } = setup();
  const r = await make(shares, account, { ttl: 'day' });
  clock.set(r.endsAt - 1);
  assert.equal((await serve(shares, r.url)).status, 200);
  clock.set(r.endsAt);
  for (const p of [r.url, r.url + '/']) {
    const res = await serve(shares, p);
    assert.equal(res.status, 410, p); assert.deepEqual(res.headers, HEAD); assert.equal(res.writableEnded, true);
    assert.equal(res.text, endedPage()); assert.equal(/Rome|Enzo|eat|map\.pdf|claude-x/.test(res.text), false);
  }
  clock.set(r.endsAt + 3 * DAY);                    // also when no sweep came by: the page never waits for one
  assert.equal((await serve(shares, r.url)).status, 410);
  const kept = await make(shares, account, { ttl: 'none' });
  clock.set(AT + 3650 * DAY); assert.equal((await serve(shares, kept.url)).status, 200);      // a link until stopped works for years
});

test('a copy whose end is damaged counts as ended', async () => {
  // NaN cannot be kept in JSON (it is written as null), so the damaged ends are a text, null, a list and an object.
  const { shares, files } = setup(), id = 'd'.repeat(20);
  const copy = endsAt => ({ at: AT, endsAt, owner: 'ann', chat: { title: 'Plans', messages: [{ role: 'user', text: 'the secret plans', files: [], model: '' }] } });
  for (const endsAt of ['soon', null, [], {}, true, String(AT + WEEK)]) {
    files.disk.set(`/data/shares/${id}.json`, copy(endsAt));
    const res = await serve(shares, '/share/' + id);
    assert.equal(res.status, 410, JSON.stringify(endsAt)); assert.equal(res.text, endedPage()); assert.equal(res.text.includes('secret'), false);
  }
  const { endsAt, ...without } = copy(0);              // a copy without the key, as every link of before has: until it is stopped
  files.disk.set(`/data/shares/${id}.json`, without);
  assert.equal((await serve(shares, '/share/' + id)).status, 200);
});

test('GET /shares lists only links that have not ended', async () => {
  const { shares, files, clock, account } = setup();
  const day = await make(shares, account, { ttl: 'day' }), week = await make(shares, account), none = await make(shares, account, { ttl: 'none' });
  const list = files.disk.get('/users/ann/shares.json').list;
  // A line of before (no end: until stopped), and one whose end is damaged (it counts as ended, as its copy does).
  list.push({ id: 'old_0123456789abcdef', title: 'Old', chatId: '', at: 5 }, { id: 'bad_0123456789abcdef', title: 'Damaged', chatId: '', at: 5, endsAt: 'soon' });
  files.disk.set('/users/ann/shares.json', { list });
  const ids = async () => (await call(shares, 'GET', '/shares', { account: account() })).body.shares.map(x => x.id);
  assert.deepEqual(await ids(), [day.id, week.id, none.id, 'old_0123456789abcdef']);
  clock.set(day.endsAt); assert.deepEqual(await ids(), [week.id, none.id, 'old_0123456789abcdef']);
  clock.set(week.endsAt); assert.deepEqual(await ids(), [none.id, 'old_0123456789abcdef']);
  assert.equal(files.disk.get('/users/ann/shares.json').list.length, 5);      // a list is only read: the sweep takes the lines off
  const [line] = (await call(shares, 'GET', '/shares', { account: account() })).body.shares;
  assert.deepEqual(line, { id: none.id, title: 'Trip to Rome', chatId: 'chat-1', at: AT });                 // as stored, with nothing added
});

test('the sweep takes ended links off the list and the disk, and the address says it ended for 30 days, then that it does not exist', async () => {
  const { shares, files, clock, account } = setup();
  const day = await make(shares, account, { ttl: 'day' }), week = await make(shares, account), none = await make(shares, account, { ttl: 'none' });
  const bobs = await make(shares, account, { ttl: 'day', dir: '/users/bob' });
  const disk = () => JSON.stringify([...files.disk].sort(([a], [b]) => a.localeCompare(b)));
  const ids = dir => files.disk.get(dir + '/shares.json').list.map(x => x.id), copy = id => files.disk.has(`/data/shares/${id}.json`);
  const tomb = id => files.disk.get(`/data/shares/${id}.ended.json`);
  let before = disk();
  shares.tick();                                      // the first tick after a start sweeps: nothing has ended, so nothing is written
  assert.equal(disk(), before);
  clock.set(day.endsAt);
  shares.tick();
  assert.deepEqual(ids('/users/ann'), [week.id, none.id]); assert.deepEqual(ids('/users/bob'), []);
  for (const r of [day, bobs]) {
    assert.equal(copy(r.id), false); assert.deepEqual(tomb(r.id), { endsAt: r.endsAt });      // the tombstone holds the end and nothing else
    const res = await serve(shares, r.url); assert.equal(res.status, 410); assert.deepEqual(res.headers, HEAD); assert.equal(res.text, endedPage());
  }
  assert.equal(copy(week.id) && copy(none.id), true);
  // A tick within ten minutes of the last sweep does nothing; ten minutes after it, it sweeps again.
  clock.set(week.endsAt - 5 * 60e3); shares.tick();
  clock.set(week.endsAt); shares.tick();
  assert.deepEqual(ids('/users/ann'), [week.id, none.id]); assert.equal(copy(week.id), true);
  assert.equal((await serve(shares, week.url)).status, 410);
  clock.set(week.endsAt + 5 * 60e3); shares.tick();
  assert.deepEqual(ids('/users/ann'), [none.id]); assert.equal(copy(week.id), false); assert.deepEqual(tomb(week.id), { endsAt: week.endsAt });
  // A tombstone that holds no end (written by hand, damaged) goes at the next sweep; a clock that went back sweeps too.
  files.disk.set('/data/shares/bad_0123456789abcdef.ended.json', { endsAt: 'soon' });
  files.disk.set('/data/shares/bad_0123456789abcdef.ended.json.12.34.tmp', { endsAt: 'soon' });      // no tombstone of a link: left alone
  clock.set(week.endsAt + 6 * 60e3); shares.tick();
  assert.equal(files.disk.has('/data/shares/bad_0123456789abcdef.ended.json'), true);
  clock.set(week.endsAt); shares.tick();
  assert.equal(files.disk.has('/data/shares/bad_0123456789abcdef.ended.json'), false); assert.equal(files.disk.has('/data/shares/bad_0123456789abcdef.ended.json.12.34.tmp'), true);
  // Thirty days after its end the address is one that does not exist (also before a sweep came), and the tombstone goes.
  clock.set(day.endsAt + 30 * DAY - 11 * 60e3); shares.tick();
  assert.deepEqual(tomb(day.id), { endsAt: day.endsAt });
  clock.set(day.endsAt + 30 * DAY - 1); assert.equal((await serve(shares, day.url)).status, 410);
  clock.set(day.endsAt + 30 * DAY); assert.equal((await serve(shares, day.url)).status, 404);
  shares.tick();
  for (const r of [day, bobs]) { assert.equal(tomb(r.id), undefined); const res = await serve(shares, r.url); assert.equal(res.status, 404); assert.equal(res.text, NOT_THERE); }
  assert.deepEqual(tomb(week.id), { endsAt: week.endsAt }); assert.equal((await serve(shares, week.url)).status, 410);
  assert.equal((await serve(shares, none.url)).status, 200); assert.deepEqual(ids('/users/ann'), [none.id]);
});

test('a link from before lifetimes lives until it is stopped, and the sweep leaves it', async () => {
  const { shares, files, clock, account } = setup(), id = 'old_0123456789abcdef', at = Date.UTC(2023, 10, 14);
  files.disk.set(`/data/shares/${id}.json`, { at, owner: 'ann', chat: { title: 'Old', messages: [{ role: 'user', text: 'still here', files: [], model: '' }] } });
  files.disk.set('/users/ann/shares.json', { list: [{ id, title: 'Old', chatId: 'chat-1', at }] });
  const before = JSON.stringify([...files.disk]);
  clock.set(AT + 3650 * DAY); shares.tick();
  assert.equal(JSON.stringify([...files.disk]), before);
  const res = await serve(shares, '/share/' + id); assert.equal(res.status, 200); assert.ok(res.text.includes('still here'));
  // On purpose since the list says when a link was last opened: it was, just now.
  assert.deepEqual((await call(shares, 'GET', '/shares', { account: account() })).body.shares, [{ id, title: 'Old', chatId: 'chat-1', at, lastOpened: AT + 3650 * DAY }]);
  assert.equal((await call(shares, 'DELETE', '/share/' + id, { account: account() })).status, 200);
  assert.equal((await serve(shares, '/share/' + id)).status, 404);
});

test('Stop sharing an ended link the sweep has not taken yet works and leaves nothing', async () => {
  const { shares, files, clock, account } = setup();
  const r = await make(shares, account, { ttl: 'day' }), other = await make(shares, account);
  clock.set(r.endsAt + 1);
  assert.equal((await serve(shares, r.url)).status, 410);
  const gone = await call(shares, 'DELETE', '/share/' + r.id, { account: account() });
  assert.equal(gone.status, 200); assert.deepEqual(gone.body, { ok: true });
  assert.deepEqual([...files.disk.keys()].filter(f => f.includes(r.id)), []);
  assert.deepEqual(files.disk.get('/users/ann/shares.json').list.map(x => x.id), [other.id]);
  shares.tick();                                      // and the sweep brings nothing back
  assert.deepEqual([...files.disk.keys()].filter(f => f.includes(r.id)), []);
  assert.equal((await serve(shares, r.url)).status, 404);     // as a link that was stopped: who stopped it meant it to be gone
});

test('the sweep goes on past a folder that fails, and logs it', async () => {
  const { shares, files, clock, logged, account } = setup({ dirs: ['/users/ann', '/users/bob'] });
  const ann = await make(shares, account, { ttl: 'day' }), bob = await make(shares, account, { ttl: 'day', dir: '/users/bob' });
  clock.set(ann.endsAt);
  refuseOnce(files, '/users/ann/shares.json', 'EIO');
  shares.tick();
  assert.deepEqual(files.disk.get('/users/bob/shares.json').list, []); assert.deepEqual(files.disk.get(`/data/shares/${bob.id}.ended.json`), { endsAt: bob.endsAt });
  assert.equal(files.disk.get('/users/ann/shares.json').list.length, 1); assert.equal(files.disk.has(`/data/shares/${ann.id}.json`), true);
  assert.equal((await serve(shares, ann.url)).status, 410);                                   // the copy is still there, and still says it ended
  assert.equal(logged.length, 1); assert.match(logged[0], /\/users\/ann.*EIO/);
  clock.set(ann.endsAt + 10 * 60e3); shares.tick();                                  // the next sweep takes it
  assert.deepEqual(files.disk.get('/users/ann/shares.json').list, []); assert.deepEqual(files.disk.get(`/data/shares/${ann.id}.ended.json`), { endsAt: ann.endsAt });
  // A list of folders that cannot be made is logged too, and the tombstones are swept all the same.
  const { shares: other, files: f2, clock: c2, logged: l2 } = setup();
  f2.disk.set('/data/shares/bad_0123456789abcdef.ended.json', { endsAt: 'soon' });
  const broken = createShares({ dir: '/data/shares', files: f2, now: c2.now, log: (...a) => l2.push(a.join(' ')), dirs: () => { throw new Error('EIO: no folders'); }, at: dir => fakeAccount(f2, dir) });
  broken.tick(); other.tick();
  assert.equal(f2.disk.has('/data/shares/bad_0123456789abcdef.ended.json'), false); assert.match(l2.join('\n'), /EIO: no folders/);
});

/* ---- updating a link, and when it was last opened ---- */

// The note of when a link was last opened, next to its copy.
const OPENED = id => `/data/shares/${id}.opened.json`;
// Update link: a PUT of the chat as the page has it now, by ann or by the one whose folder is dir.
const update = (shares, account, id, body, dir = '/users/ann') => call(shares, 'PUT', '/share/' + id, { account: account(dir), body });
// All that is on the disk, to see that a refused update wrote nothing.
const everything = files => JSON.stringify([...files.disk].sort(([a], [b]) => a.localeCompare(b)));
// The chat of chat() later on: its answer was asked again (the old one is gone) and a question and its answer came.
const later = (more = {}) => chat({ title: 'Trip to Rome and Naples', messages: [{ role: 'user', text: 'Where to eat?', files: ['map.pdf'] }, { role: 'assistant', text: 'Try Roscioli.', model: 'claude-y' },
  { role: 'user', text: 'And in Naples?' }, { role: 'assistant', text: 'Try Sorbillo.', model: 'claude-y' }], ...more });
// A route called by hand, with a body that takes its time: during() runs while it comes, before the route has it.
async function slowCall(shares, method, pathname, { account, body, during }) {
  const { createRouter } = require('../../lib/http'), router = createRouter();
  for (const route of shares.routes) router.add(...route);
  const route = router.find(method, pathname), out = {};
  await route.handler({ account, match: route.match, body: async () => { during(); return body; }, reply: (status, b) => { out.status = status; out.body = b; } });
  return out;
}

test('PUT /share/:id puts a new copy under the same address and keeps its first day and its end', async () => {
  const { shares, files, clock, account } = setup();
  const r = await make(shares, account, { ttl: 'week' });
  clock.tick(DAY);
  const u = await update(shares, account, r.id, { chat: later() });
  assert.equal(u.status, 200);
  assert.deepEqual(u.body, { id: r.id, url: r.url, endsAt: AT + WEEK, updatedAt: AT + DAY });
  // chatId: on purpose since IMPROVE3, as a new copy.
  assert.deepEqual(files.disk.get(`/data/shares/${r.id}.json`), { at: AT, updatedAt: AT + DAY, endsAt: AT + WEEK, owner: 'ann', chatId: 'chat-1', chat: { title: 'Trip to Rome and Naples', messages: [
    { role: 'user', text: 'Where to eat?', files: ['map.pdf'], model: '' }, { role: 'assistant', text: 'Try Roscioli.', files: [], model: 'claude-y' },
    { role: 'user', text: 'And in Naples?', files: [], model: '' }, { role: 'assistant', text: 'Try Sorbillo.', files: [], model: 'claude-y' }] } });
  // The same address shows the chat as it is now, and not the answer that is gone; its first day and its end stay.
  const page = await serve(shares, r.url);
  assert.equal(page.status, 200); assert.ok(page.text.includes('Try Sorbillo.')); assert.ok(page.text.includes('Try Roscioli.')); assert.equal(page.text.includes('Da Enzo'), false);
  assert.ok(page.text.includes('Shared with Sleutel · 15 January 2026')); assert.ok(page.text.includes('This link works until 22 January 2026 at 12:00 UTC.'));
  const line = { id: r.id, title: 'Trip to Rome and Naples', chatId: 'chat-1', at: AT, endsAt: AT + WEEK, updatedAt: AT + DAY };
  assert.deepEqual(files.disk.get('/users/ann/shares.json').list, [line]);
  assert.deepEqual((await call(shares, 'GET', '/shares', { account: account() })).body.shares, [{ ...line, lastOpened: AT + DAY }]);      // opened just now
  // Again a day later: the update is of that moment; the end still does not move.
  clock.tick(DAY);
  assert.deepEqual((await update(shares, account, r.id, { chat: chat() })).body, { id: r.id, url: r.url, endsAt: AT + WEEK, updatedAt: AT + 2 * DAY });
  assert.ok((await serve(shares, r.url)).text.includes('Try Da Enzo.'));
  assert.deepEqual(files.disk.get('/users/ann/shares.json').list, [{ ...line, title: 'Trip to Rome', updatedAt: AT + 2 * DAY }]);
  // A link until stopped stays one: no end is added.
  const none = await make(shares, account, { ttl: 'none' });
  const n = await update(shares, account, none.id, { chat: later() });
  assert.deepEqual(n.body, { id: none.id, url: none.url, updatedAt: AT + 2 * DAY });
  assert.equal(Object.hasOwn(files.disk.get(`/data/shares/${none.id}.json`), 'endsAt'), false);
  assert.equal(Object.hasOwn(files.disk.get('/users/ann/shares.json').list[1], 'endsAt'), false);
});

test('only the one who shared it can update a link, and only while it works', async () => {
  const { shares, files, clock, account } = setup();
  const r = await make(shares, account, { ttl: 'day' });
  let before = everything(files);
  const bobs = await update(shares, account, r.id, { chat: later() }, '/users/bob');
  assert.equal(bobs.status, 404); assert.deepEqual(bobs.body, { error: 'Not found' }); assert.equal(everything(files), before);
  // From the moment it ends, before the sweep and after it: the address says so to anyone (GET /share/:id), and so
  // does an update.
  clock.set(r.endsAt); before = everything(files);
  for (const dir of ['/users/ann', '/users/bob']) {
    const u = await update(shares, account, r.id, { chat: later() }, dir);
    assert.equal(u.status, 410, dir); assert.deepEqual(u.body, { error: 'This link has ended.' }); assert.equal(everything(files), before);
  }
  shares.tick(); before = everything(files);
  assert.deepEqual(files.disk.get(`/data/shares/${r.id}.ended.json`), { endsAt: r.endsAt });
  const swept = await update(shares, account, r.id, { chat: later() });
  assert.equal(swept.status, 410); assert.deepEqual(swept.body, { error: 'This link has ended.' }); assert.equal(everything(files), before);
  // It ends while the body of the update comes: what counts is the moment the body is there.
  const soon = await make(shares, account, { ttl: 'day' });
  clock.set(soon.endsAt - 1); before = everything(files);
  const late = await slowCall(shares, 'PUT', '/share/' + soon.id, { account: account(), body: { chat: later() }, during: () => clock.set(soon.endsAt) });
  assert.equal(late.status, 410); assert.deepEqual(late.body, { error: 'This link has ended.' }); assert.equal(everything(files), before);
  // A link that was stopped (here, or on another device) is not there any more.
  const stopped = await make(shares, account);
  assert.equal((await call(shares, 'DELETE', '/share/' + stopped.id, { account: account() })).status, 200);
  before = everything(files);
  const gone = await update(shares, account, stopped.id, { chat: later() });
  assert.equal(gone.status, 404); assert.deepEqual(gone.body, { error: 'Not found' }); assert.equal(everything(files), before);
  assert.equal((await call(shares, 'PUT', '/share/short', { account: account(), body: { chat: later() } })).found, false);
});

test('a link is updated only with its own chat, and not once that chat is deleted', async () => {
  const { shares, files, account } = setup();
  const r = await make(shares, account), loose = await make(shares, account, { c: chat({ id: undefined }) });
  let before = everything(files);
  for (const c of [later({ id: 'chat-2' }), later({ id: undefined }), later({ id: 12 })]) {
    const u = await update(shares, account, r.id, { chat: c });
    assert.equal(u.status, 409, JSON.stringify(c.id)); assert.deepEqual(u.body, { error: 'This link is of another chat.' }); assert.equal(everything(files), before);
  }
  for (const c of [later(), later({ id: undefined })]) {
    const u = await update(shares, account, loose.id, { chat: c });
    assert.equal(u.status, 409); assert.deepEqual(u.body, { error: 'This link belongs to no chat, so it cannot be updated.' }); assert.equal(everything(files), before);
  }
  // A device that has not heard of the delete yet: its link stays as it was (the delete takes it back).
  files.disk.set('/users/ann/index.json', { chats: {}, deleted: { 'chat-1': 7 } }); before = everything(files);
  const u = await update(shares, account, r.id, { chat: later() });
  assert.equal(u.status, 409); assert.deepEqual(u.body, { error: 'This chat was deleted, so it cannot be shared.' }); assert.equal(everything(files), before);
});

test('an update of a link whose chat another device deleted says the chat was deleted, also once the delete took the link along', async () => {
  const { shares, files, account } = setup();
  const r = await make(shares, account), other = await make(shares, account, { c: chat({ id: 'chat-2' }) });
  // The delete of the other device reached the server, and took the links of the chat along (its line and its copy):
  // the page that asks has to hear that the chat is gone (and fetch that news), not that someone stopped the link.
  files.disk.set('/users/ann/index.json', { chats: {}, deleted: { 'chat-1': 7 } });
  assert.equal(shares.dropChat(account(), 'chat-1'), 1);
  let before = everything(files);
  const u = await update(shares, account, r.id, { chat: later() });
  assert.equal(u.status, 409); assert.deepEqual(u.body, { error: 'This chat was deleted, so it cannot be shared.' }); assert.equal(everything(files), before);
  // A link stopped while its chat is still there was stopped, and someone else has no such link of their own.
  assert.equal((await call(shares, 'DELETE', '/share/' + other.id, { account: account() })).status, 200);
  before = everything(files);
  for (const [id, c, dir] of [[other.id, later({ id: 'chat-2' }), '/users/ann'], [r.id, later(), '/users/bob']]) {
    const g = await update(shares, account, id, { chat: c }, dir);
    assert.equal(g.status, 404, dir); assert.deepEqual(g.body, { error: 'Not found' }); assert.equal(everything(files), before);
  }
});

test('an update never brings back a link whose copy says it ended, also when its line in the list has no end', async () => {
  const { shares, files, clock, account } = setup();
  const r = await make(shares, account, { ttl: 'day' });
  // The line lost its end (a hand edit, or the folder of the user restored apart from the copies); the copy kept it,
  // and the copy is what the address shows.
  const { list } = files.disk.get('/users/ann/shares.json'); delete list[0].endsAt; files.disk.set('/users/ann/shares.json', { list });
  clock.set(r.endsAt);
  assert.equal((await serve(shares, r.url)).status, 410);
  const before = everything(files);
  const u = await update(shares, account, r.id, { chat: later() });
  assert.equal(u.status, 410); assert.deepEqual(u.body, { error: 'This link has ended.' }); assert.equal(everything(files), before);
  assert.equal((await serve(shares, r.url)).status, 410);
});

test('an update is cut to size as a new link is, refused as a new link is, and keeps nothing else the browser sent', async () => {
  const { shares, files, clock, account } = setup();
  const r = await make(shares, account);
  clock.tick(60e3);
  // On purpose since IMPROVE2: the last 500 messages are kept (the long one is the first of them) and the answer says how
  // many were left out (cut).
  const big = { id: 'chat-1', title: 't'.repeat(500), secret: 'dropped', messages: Array.from({ length: 600 }, (x, n) => ({ role: n !== 100 ? 'system' : 'user', text: 'x'.repeat(n !== 100 ? 5 : 250000), files: Array.from({ length: 30 }, () => 'f'.repeat(300)), model: 'm'.repeat(200), thinking: 'dropped' })) };
  const u = await update(shares, account, r.id, { chat: big, at: 1, endsAt: AT + 3650 * DAY, updatedAt: 2, owner: 'eve', ttl: 'none', id: 'x'.repeat(20) });
  assert.deepEqual(u.body, { id: r.id, url: r.url, endsAt: AT + WEEK, updatedAt: AT + 60e3, cut: 100 });
  const copy = files.disk.get(`/data/shares/${r.id}.json`), fresh = await make(shares, account, { c: big });
  assert.deepEqual({ ...copy, chat: null }, { at: AT, updatedAt: AT + 60e3, endsAt: AT + WEEK, owner: 'ann', chatId: 'chat-1', chat: null });      // chatId: on purpose since IMPROVE3
  assert.deepEqual(copy.chat, files.disk.get(`/data/shares/${fresh.id}.json`).chat);          // as a new link of the same chat is kept
  assert.equal(copy.chat.title.length, 120); assert.equal(copy.chat.messages.length, 500); assert.equal(copy.chat.messages[0].text.slice(0, 200001), 'x'.repeat(200000) + '\n');
  assert.deepEqual(files.disk.get('/users/ann/shares.json').list[0], { id: r.id, title: 't'.repeat(120), chatId: 'chat-1', at: AT, endsAt: AT + WEEK, updatedAt: AT + 60e3 });
  assert.equal(files.disk.has('/data/shares/' + 'x'.repeat(20) + '.json'), false);
  // Refused as a new link is, before the list of links is read: nothing is written.
  let reads = 0; const read = files.readText; files.readText = f => { if (f === '/users/ann/shares.json') reads++; return read(f); };
  const before = everything(files);
  for (const [body, error] of [[{}, 'Nothing to share'], [{ chat: {} }, 'Nothing to share'], [{ chat: { id: 'chat-1', messages: [] } }, 'Nothing to share'], [{ chat: { id: 'chat-1', messages: 'text' } }, 'Nothing to share'],
    [{ chat: { id: 'chat-1', messages: [{ role: 'user', text: 'fine' }, null] } }, 'Every message of a shared chat has to be an object.'], [{ chat: { id: 'chat-1', messages: ['text'] } }, 'Every message of a shared chat has to be an object.']]) {
    const v = await update(shares, account, r.id, body);
    assert.equal(v.status, 400, JSON.stringify(body)); assert.deepEqual(v.body, { error }); assert.equal(v.bodyReads, 1);
  }
  assert.equal(reads, 0); assert.equal(everything(files), before);
});

test('opening a link notes when, at most once a minute, and nothing about who', async () => {
  const { shares, files, clock, logged, account } = setup();
  const r = await make(shares, account);
  // What a request of a visitor carries (an address, a browser, a sign-in): the page is never given it.
  const WHO = { 'user-agent': 'Mozilla/5.0 (X11; Linux x86_64) Firefox/150.0', 'x-forwarded-for': '203.0.113.7', 'cf-connecting-ip': '203.0.113.7', 'cf-access-authenticated-user-email': 'eve@example.com', referer: 'https://mail.example.com/' };
  const visit = async () => { const res = fakeRes(); res.req = { headers: WHO, socket: { remoteAddress: '203.0.113.7' } }; await shares.publicPage.serve(res, r.url); return res; };
  let notes = 0; const write = files.writeJson; files.writeJson = (f, v) => { if (f.endsWith('.opened.json')) notes++; return write(f, v); };
  clock.tick(5e3);
  assert.equal((await visit()).status, 200);
  assert.deepEqual(files.disk.get(OPENED(r.id)), { at: AT + 5e3 }); assert.equal(notes, 1);
  for (let i = 1; i < 30; i++) { clock.set(AT + 5e3 + i * 1900); assert.equal((await visit()).status, 200); }      // 30 opens within the same minute
  assert.equal(notes, 1); assert.deepEqual(files.disk.get(OPENED(r.id)), { at: AT + 5e3 });
  clock.set(AT + 65e3); await visit();                                                                              // a minute after the note
  assert.equal(notes, 2); assert.deepEqual(files.disk.get(OPENED(r.id)), { at: AT + 65e3 });
  const line = (await call(shares, 'GET', '/shares', { account: account() })).body.shares[0];
  assert.deepEqual(line, { id: r.id, title: 'Trip to Rome', chatId: 'chat-1', at: AT, endsAt: AT + WEEK, lastOpened: AT + 65e3 });
  assert.equal(Object.hasOwn(files.disk.get('/users/ann/shares.json').list[0], 'lastOpened'), false);       // the list as stored stays as it was
  // A link that is not there, and one that ended, note nothing.
  const ended = await make(shares, account, { ttl: 'day' });
  assert.equal((await serve(shares, '/share/' + 'z'.repeat(20))).status, 404);
  clock.set(ended.endsAt); assert.equal((await serve(shares, ended.url)).status, 410);
  assert.equal(files.disk.has(OPENED('z'.repeat(20))), false); assert.equal(files.disk.has(OPENED(ended.id)), false); assert.equal(notes, 2);
  // A note the disk refuses is logged, and the page is shown all the same.
  files.writeJson = (f, v) => { if (f.endsWith('.opened.json')) throw Object.assign(new Error('EIO: i/o error'), { code: 'EIO' }); return write(f, v); };
  clock.tick(2 * 60e3);
  const res = await visit();
  assert.equal(res.status, 200); assert.ok(res.text.includes('Try Da Enzo.'));
  assert.equal(logged.length, 1); assert.match(logged[0], /EIO/);
  // Nothing anywhere holds who opened it: the notes hold a time and nothing else.
  for (const [f, v] of files.disk) for (const what of ['203.0.113.7', 'Firefox', 'eve@', 'mail.example']) assert.equal(JSON.stringify(v).includes(what), false, `${f} holds ${what}`);
  for (const l of logged) for (const what of ['203.0.113.7', 'Firefox', 'eve@', 'mail.example']) assert.equal(l.includes(what), false, l);
  assert.deepEqual(Object.keys(files.disk.get(OPENED(r.id))), ['at']);
});

test('what the server keeps in memory of the opens stays small, and a link opened within the minute is still noted once', async () => {
  const { shares, files, clock } = setup(), copy = { at: AT, owner: 'ann', chat: { title: 'Many', messages: [{ role: 'user', text: 'hi', files: [], model: '' }] } };
  const id = n => 'link_' + String(n).padStart(15, '0');
  for (let n = 0; n < 1001; n++) files.disk.set(`/data/shares/${id(n)}.json`, copy);
  let notes = 0; const write = files.writeJson; files.writeJson = (f, v) => { if (f.endsWith('.opened.json')) notes++; return write(f, v); };
  for (let n = 0; n < 999; n++) await serve(shares, '/share/' + id(n));                 // 999 links opened at the same moment
  clock.tick(30e3); await serve(shares, '/share/' + id(999));                             // and one half a minute later: 1000 kept
  clock.tick(31e3); await serve(shares, '/share/' + id(1000));                            // the 999 are older than a minute now and go
  assert.equal(notes, 1001);
  clock.tick(1e3); await serve(shares, '/share/' + id(999));                              // 32 s after its note: still not again
  assert.equal(notes, 1001);
  await serve(shares, '/share/' + id(0)); assert.equal(notes, 1002);                     // a minute after its note: again
  // A clock that went back notes the open at the time it gives now.
  clock.set(AT - 3e3); await serve(shares, '/share/' + id(0));
  assert.equal(notes, 1003); assert.deepEqual(files.disk.get(OPENED(id(0))), { at: AT - 3e3 });
});

test('a link that was never opened has no lastOpened', async () => {
  const { shares, files, account } = setup();
  const r = await make(shares, account), other = await make(shares, account, { c: chat({ id: 'chat-2' }) });
  assert.deepEqual((await call(shares, 'GET', '/shares', { account: account() })).body.shares.map(x => Object.hasOwn(x, 'lastOpened')), [false, false]);
  // A note that is damaged (written by hand) gives no time either.
  for (const note of [{ at: 'soon' }, { at: null }, [], 'text', null, {}]) {
    files.disk.set(OPENED(r.id), note);
    const [line] = (await call(shares, 'GET', '/shares', { account: account() })).body.shares;
    assert.deepEqual(line, { id: r.id, title: 'Trip to Rome', chatId: 'chat-1', at: AT, endsAt: AT + WEEK }, JSON.stringify(note));
  }
  assert.equal(files.disk.has(OPENED(other.id)), false);
});

test('Stop sharing, a deleted chat and the sweep take the note along', async () => {
  const { shares, files, clock, account } = setup();
  const stopped = await make(shares, account), deleted = await make(shares, account, { c: chat({ id: 'chat-2' }) }), ends = await make(shares, account, { ttl: 'day', c: chat({ id: 'chat-3' }) });
  const kept = await make(shares, account, { c: chat({ id: 'chat-4' }) });
  for (const r of [stopped, deleted, ends, kept]) { assert.equal((await serve(shares, r.url)).status, 200); assert.deepEqual(files.disk.get(OPENED(r.id)), { at: AT }); }
  const of = id => [...files.disk.keys()].filter(f => f.includes(id)).sort();
  assert.equal((await call(shares, 'DELETE', '/share/' + stopped.id, { account: account() })).status, 200);
  assert.deepEqual(of(stopped.id), []);
  assert.equal(shares.dropChat(account(), 'chat-2'), 1);
  assert.deepEqual(of(deleted.id), []);
  clock.set(ends.endsAt); shares.tick();
  assert.deepEqual(of(ends.id), [`/data/shares/${ends.id}.ended.json`]);
  assert.deepEqual(of(kept.id), [`/data/shares/${kept.id}.json`, OPENED(kept.id)]);
});

/* ---- a long shared chat is drawn a message at a time ---- */
// The page of a visit is made a message at a time (sharepage.js sharePageSoon), so that the API answers everyone else
// while a long shared chat is drawn. Meanwhile the link may be stopped, may end, or may be taken by the sweep, and the
// visitor may leave: the answer is the one the link has once its page is made, and an open is noted only for a page
// that was shown.
const long = (n = 40) => chat({ messages: Array.from({ length: n }, (_, k) => ({ role: k % 2 ? 'assistant' : 'user', text: 'Line ' + k })) });
const turns = n => (async () => { for (let k = 0; k < n; k++) await new Promise(r => setImmediate(r)); })();

test('the API gets a turn after each message while a long shared chat is drawn for a visitor', async () => {
  const { shares, account } = setup();
  const r = await make(shares, account, { c: long() });
  let seen = 0, drawing = true; const tick = () => { if (drawing) { seen++; setImmediate(tick); } };
  setImmediate(tick);
  let res; try { res = await serve(shares, r.url); } finally { drawing = false; }
  assert.equal(res.status, 200); assert.ok(res.text.includes('<p>Line 39</p>'));
  assert.ok(seen >= 40, `the API had ${seen} turns while 40 messages were drawn`);
});

test('a link stopped, ended or swept while its page was drawn answers as it is then, and a visitor who left gets nothing', async () => {
  const { shares, files, clock, account } = setup();
  const visit = async (r, meanwhile) => { const res = fakeRes(), v = shares.publicPage.serve(res, r.url); await turns(5); assert.equal(res.status, null, 'still drawn'); meanwhile(res); await v; return res; };
  const stopped = await make(shares, account, { c: long() });
  let res = await visit(stopped, () => call(shares, 'DELETE', '/share/' + stopped.id, { account: account() }));
  assert.deepEqual([res.status, res.text], [404, NOT_THERE]); assert.equal(files.disk.has(OPENED(stopped.id)), false);
  const ends = await make(shares, account, { ttl: 'day', c: long() });
  res = await visit(ends, () => clock.set(ends.endsAt));
  assert.deepEqual([res.status, res.text], [410, endedPage()]); assert.equal(files.disk.has(OPENED(ends.id)), false);
  clock.set(AT);
  const swept = await make(shares, account, { ttl: 'day', c: long() });
  res = await visit(swept, () => { clock.set(swept.endsAt); shares.sweep(); });
  assert.deepEqual([res.status, res.text], [410, endedPage()]); assert.equal(files.disk.has(`/data/shares/${swept.id}.ended.json`), true);
  assert.equal(files.disk.has(OPENED(swept.id)), false);
  clock.set(AT);
  const left = await make(shares, account, { c: long() });
  res = await visit(left, r => r.destroy());
  assert.deepEqual([res.status, res.text], [null, null]); assert.equal(files.disk.has(OPENED(left.id)), false);
  // Without any of that, the same visit shows the page and notes the open.
  res = await visit(left, () => {});
  assert.equal(res.status, 200); assert.ok(res.text.includes('<p>Line 39</p>')); assert.deepEqual(files.disk.get(OPENED(left.id)), { at: AT });
});

// Visitors who open long shared chats at the same moment are drawn one at a time, in the order they came, so that the API
// holds the page of one of them at a time, not of each (with each drawn at once, a few visitors of one long chat ran the
// API out of memory). The copy of a visit is read only once the page before it is answered; a visitor who left while
// waiting is drawn nothing and its copy is not read; and a visit that fails does not hold up the ones after it.
test('visits at the same moment are drawn one at a time, in the order they came, each copy read only once the page before is answered', async () => {
  // Every copy waits its turn here, short as the copies of this test are. No page is kept (keptPages 0), so that every
  // visit draws its page, as every visit did before IMPROVE5 (note 8): a page kept is answered without a turn.
  const { shares, files, account } = setup({ queueFrom: 0, keptPages: 0 });
  const one = await make(shares, account, { c: long() }), two = await make(shares, account, { c: long() }), three = await make(shares, account, { c: long() });
  const name = f => [one, two, three].findIndex(r => f === `/data/shares/${r.id}.json`) + 1;
  const seen = [], read = files.readJson;
  files.readJson = (f, d) => { if (name(f)) seen.push('read ' + name(f)); return read(f, d); };
  const visit = (r, k) => { const res = fakeRes(), end = res.end; res.end = b => { seen.push(res.status + ' ' + k); end(b); }; return { res, done: shares.publicPage.serve(res, r.url) }; };
  let v = [visit(one, 1), visit(two, 2), visit(three, 3)];
  await Promise.all(v.map(x => x.done));
  assert.deepEqual(seen, ['read 1', '200 1', 'read 2', '200 2', 'read 3', '200 3']);
  for (const x of v) assert.ok(x.res.text.includes('<p>Line 39</p>'));
  // A visitor who left while waiting for their turn is drawn nothing, and the one after them is drawn.
  seen.length = 0;
  v = [visit(one, 1), visit(two, 2), visit(three, 3)];
  v[1].res.destroy();
  await Promise.all(v.map(x => x.done));
  assert.deepEqual(seen, ['read 1', '200 1', 'read 3', '200 3']); assert.deepEqual([v[1].res.status, v[1].res.text], [null, null]);
  // A visit that fails (here a read that throws) fails alone: the visit after it still has its turn.
  seen.length = 0;
  files.readJson = (f, d) => { if (name(f) === 1) throw Object.assign(new Error('EIO: i/o error'), { code: 'EIO' }); if (name(f)) seen.push('read ' + name(f)); return read(f, d); };
  v = [visit(one, 1), visit(two, 2)];
  await assert.rejects(v[0].done, /EIO/); await v[1].done;
  assert.deepEqual(seen, ['read 2', '200 2']);
});

// Only a visit of a long copy waits its turn: a visit of a link that is not there, of one that ended and of a short chat
// draws little or nothing, so it is answered at once, also while the long pages of others are drawn (it waited behind
// them, and with some twenty visits of a long chat ahead of it, nginx gave up on it). Long copies still wait for each
// other.
test('a visit of a short chat, of an ended link or of one not there is answered at once while long copies are drawn', async () => {
  const { shares, files, account, clock } = setup();
  const big = () => chat({ messages: Array.from({ length: 12 }, (_, k) => ({ role: k % 2 ? 'assistant' : 'user', text: `Part ${k} ` + 'x'.repeat(100000) })) });
  const one = await make(shares, account, { c: big() }), two = await make(shares, account, { c: big() });
  const short = await make(shares, account), soon = await make(shares, account, { ttl: 'day' });
  assert.ok(files.size(`/data/shares/${one.id}.json`) > 1 << 20, 'the long copies are over a megabyte');
  clock.set(AT + 2 * DAY);
  const seen = [];
  const visit = (url, k) => { const res = fakeRes(), end = res.end; res.end = b => { seen.push(res.status + ' ' + k); end(b); }; return { res, done: shares.publicPage.serve(res, url) }; };
  const v = [visit(one.url, 'one'), visit(two.url, 'two'), visit('/share/' + 'n'.repeat(20), 'missing'), visit(soon.url, 'ended'), visit(short.url, 'short')];
  await Promise.all(v.map(x => x.done));
  assert.deepEqual(seen, ['404 missing', '410 ended', '200 short', '200 one', '200 two']);
  assert.ok(v[0].res.text.includes('Part 11 xxx') && v[1].res.text.includes('Part 11 xxx') && v[4].res.text.includes('Try Da Enzo.'));
});

// A chat of more than 500 messages: the copy keeps its last 500, so that the link shows how the chat goes on now, and how
// many came before them (left, only when there were some). The answer says so (cut), so that the page can tell the
// person; a shorter chat is answered as before. A message longer than 200,000 characters keeps its first 200,000 and a
// line that says the rest is not in the copy.
const numbered = n => chat({ messages: Array.from({ length: n }, (_, i) => ({ role: i % 2 ? 'assistant' : 'user', text: `message ${i + 1}` })) });
test('a shared chat of more than 500 messages keeps its last 500 and says how many came before', async () => {
  const { shares, files, account } = setup();
  const r = await call(shares, 'POST', '/share', { account: account(), body: { chat: numbered(600) } });
  assert.equal(r.status, 200);
  assert.deepEqual(r.body, { id: r.body.id, url: '/share/' + r.body.id, endsAt: AT + WEEK, cut: 100 });
  const copy = files.disk.get(`/data/shares/${r.body.id}.json`).chat;
  assert.equal(copy.messages.length, 500); assert.equal(copy.messages[0].text, 'message 101'); assert.equal(copy.messages.at(-1).text, 'message 600');
  assert.equal(copy.left, 100);
  const page = await serve(shares, r.body.url);
  assert.ok(page.text.includes('The first 100 messages of this chat are not in this copy.'));
  assert.ok(page.text.includes('message 600'));
  // A chat of 500 messages or fewer: the copy and the answer as before, without left or cut.
  for (const n of [400, 500]) {
    const s = await call(shares, 'POST', '/share', { account: account(), body: { chat: numbered(n) } });
    assert.deepEqual(s.body, { id: s.body.id, url: '/share/' + s.body.id, endsAt: AT + WEEK }, String(n));
    const c = files.disk.get(`/data/shares/${s.body.id}.json`).chat;
    assert.deepEqual(Object.keys(c), ['title', 'messages']); assert.equal(c.messages.length, n); assert.equal(c.messages[0].text, 'message 1');
    assert.equal((await serve(shares, s.body.url)).text.includes('class="left"'), false);
  }
});

test('Update link of a chat of more than 500 messages keeps its last 500 and says how many came before', async () => {
  const { shares, files, clock, account } = setup();
  const r = await make(shares, account);
  clock.tick(DAY);
  const u = await update(shares, account, r.id, { chat: numbered(600) });
  assert.deepEqual(u.body, { id: r.id, url: r.url, endsAt: AT + WEEK, updatedAt: AT + DAY, cut: 100 });
  const copy = files.disk.get(`/data/shares/${r.id}.json`).chat;
  assert.equal(copy.left, 100); assert.equal(copy.messages[0].text, 'message 101'); assert.equal(copy.messages.at(-1).text, 'message 600');
  const v = await update(shares, account, r.id, { chat: numbered(400) });
  assert.deepEqual(v.body, { id: r.id, url: r.url, endsAt: AT + WEEK, updatedAt: AT + DAY });
  assert.equal(Object.hasOwn(files.disk.get(`/data/shares/${r.id}.json`).chat, 'left'), false);
});

test('a message longer than 200,000 characters is kept to its first 200,000 and a line that says the rest is not in the copy', async () => {
  const { shares, files, account } = setup();
  const long = 'a'.repeat(199990) + 'END OF HEAD' + 'b'.repeat(50000), whole = 'w'.repeat(200000);
  const r = await call(shares, 'POST', '/share', { account: account(), body: { chat: chat({ messages: [{ role: 'user', text: whole }, { role: 'assistant', text: long }] }) } });
  const [first, second] = files.disk.get(`/data/shares/${r.body.id}.json`).chat.messages;
  assert.equal(first.text, whole, 'a message of exactly 200,000 characters stays whole');
  assert.equal(second.text, long.slice(0, 200000) + '\n\n[The rest of this message is not in the shared copy.]');
  assert.equal(second.text.includes('b'), false);
});

// A reply cut inside a code block: the code block is closed before the line about the rest (as the share page reads code
// blocks: a line that starts with ``` opens one, a line of ``` alone closes it), so that the share page shows that line
// as a note under the code, not as a line of the code. A question of one's own is shown as it was written, never as
// Markdown, so it gets no fence of its own.
test('a reply cut inside a code block gets its code block closed before the line about the rest', async () => {
  const { shares, files, account } = setup();
  const fence = '`'.repeat(3), code = 'Here is the script:\n\n' + fence + 'js\n' + 'const line = 1;\n'.repeat(20000);
  const closed = 'Before.\n' + fence + '\nshort\n' + fence + '\n' + 'after '.repeat(40000), mine = fence + '\n' + 'q'.repeat(210000);
  const r = await call(shares, 'POST', '/share', { account: account(), body: { chat: chat({ messages: [{ role: 'user', text: mine }, { role: 'assistant', text: code }, { role: 'assistant', text: closed }] }) } });
  const [own, open, shut] = files.disk.get(`/data/shares/${r.body.id}.json`).chat.messages;
  const REST = '\n\n[The rest of this message is not in the shared copy.]';
  assert.equal(open.text, code.slice(0, 200000) + '\n' + fence + REST);
  assert.equal(shut.text, closed.slice(0, 200000) + REST, 'a code block that was closed gets no fence');
  assert.equal(own.text, mine.slice(0, 200000) + REST, 'a question of one\'s own gets no fence');
  const page = (await serve(shares, r.body.url)).text;
  const between = page.slice(page.indexOf('const line = 1;'), page.indexOf('[The rest of this message is not in the shared copy.]', page.indexOf('const line = 1;')));
  assert.match(between, /<\/pre>/, 'the code block ends before the note of the cut reply');
});

/* ---- room on the disk (IMPROVE3) ---- */

// A shared link keeps the floor of sync, as chats and settings do: when the disk is down to its last 64 MB, or to
// FILES_MIN_FREE_MB if that is lower, a new copy or an update is refused with 507 { error: 'disk' } and nothing is
// written; what the copy would take counts.
test('a new link and an update are refused when the disk is down to the floor of sync, and nothing is written', async () => {
  const MB = 1024 * 1024, asked = [];
  let room = 100 * MB;
  const low = setup({ free: dir => { asked.push(dir); return room; }, minFree: 2048 * MB });
  const made = await make(low.shares, low.account);                             // a link there was before the disk filled up
  room = 10 * MB; asked.length = 0;
  const before = everything(low.files);
  const r = await call(low.shares, 'POST', '/share', { account: low.account(), body: { chat: chat() } });
  assert.deepEqual([r.status, r.body], [507, { error: 'disk' }]);
  const u = await update(low.shares, low.account, made.id, { chat: later() });
  assert.deepEqual([u.status, u.body], [507, { error: 'disk' }]);
  assert.equal(everything(low.files), before, 'nothing written');
  assert.ok(asked.length >= 2 && asked.every(d => d === '/users/ann'), 'the free space of the disk of the account');
  // With room, with FILES_MIN_FREE_MB 0, or without free, as before.
  for (const [how, opts] of [['room enough', { free: () => 100 * MB, minFree: 2048 * MB }], ['FILES_MIN_FREE_MB 0', { free: () => 0, minFree: 0 }], ['without free', {}]]) {
    const s = setup(opts), r2 = await call(s.shares, 'POST', '/share', { account: s.account(), body: { chat: chat() } });
    assert.equal(r2.status, 200, how);
    assert.equal((await update(s.shares, s.account, r2.body.id, { chat: later() })).status, 200, how);
  }
  // What the copy takes counts: 65 MB free and a copy of 2 MB is under the floor of 64 MB.
  const tight = setup({ free: () => 65 * MB, minFree: 2048 * MB });
  const big = chat({ messages: Array.from({ length: 20 }, (x, n) => ({ role: n % 2 ? 'assistant' : 'user', text: 'y'.repeat(100000) })) });
  assert.equal((await call(tight.shares, 'POST', '/share', { account: tight.account(), body: { chat: big } })).status, 507);
  assert.equal((await call(tight.shares, 'POST', '/share', { account: tight.account(), body: { chat: chat() } })).status, 200);
});

/* ---- a copy without its line in a list (IMPROVE3) ---- */

// The copies of links on the disk, by the name of their file: no tombstone, no note of when it was opened.
const copiesOn = files => [...files.disk.keys()].filter(f => /^\/data\/shares\/[A-Za-z0-9_-]{16,32}\.json$/.test(f)).sort();
const refuseWrite = (files, file) => {
  const write = files.writeJson;
  files.writeJson = (f, v) => { if (f === file) throw Object.assign(new Error('ENOSPC: no space left on device, write'), { code: 'ENOSPC' }); return write(f, v); };
  return () => { files.writeJson = write; };
};

// POST /share writes the copy, then the line in the list. When the line cannot be written (a full disk, EIO) the person
// gets no link, and a copy nobody could take back would stay on the disk with the whole chat in it: it is taken away.
test('a new link whose line in the list cannot be written leaves no copy of the chat behind, and the error goes on', async () => {
  const { shares, files, account } = setup();
  const kept = await make(shares, account);                                       // a link there was before
  const undo = refuseWrite(files, '/users/ann/shares.json');
  await assert.rejects(call(shares, 'POST', '/share', { account: account(), body: { chat: chat({ id: 'chat-2' }) } }), { code: 'ENOSPC' });
  undo();
  assert.deepEqual(copiesOn(files), [`/data/shares/${kept.id}.json`], 'only the copy of the link there was');
  assert.deepEqual(files.disk.get('/users/ann/shares.json').list.map(x => x.id), [kept.id]);
});

// A copy that no list names (a write that failed halfway, on a server of before) goes with the sweep once it is a day
// old; one younger than that may be a link being made, and every copy a list names stays, however old its file is.
test('the sweep takes away a copy that no list names once it is a day old; a younger one, and every copy a list names, stay', async () => {
  const { shares, files, clock, account } = setup();
  const ann = await make(shares, account), bob = await make(shares, account, { dir: '/users/bob' }), none = await make(shares, account, { ttl: 'none' });
  const left = 'left_0123456789abcdef', young = 'young_0123456789abcde', old = 'old_0123456789abcdefg';
  const copy = (id, at) => { files.disk.set(`/data/shares/${id}.json`, { at, owner: 'ann', chat: { title: 'Nobody has it', messages: [{ role: 'user', text: 'private words', files: [], model: '' }] } }); files.times.set(`/data/shares/${id}.json`, at); };
  copy(left, AT); files.disk.set(OPENED(left), { at: AT });
  copy(young, AT + DAY - 60e3);
  copy(old, Date.UTC(2023, 10, 14));
  files.disk.set('/data/shares/keep_0123456789abcdef.ended.json', { endsAt: AT + DAY });          // a tombstone: not a copy
  files.disk.set(`/data/shares/${left}.json.12.34.tmp`, { at: AT });                              // nor is a file being written
  clock.set(AT + DAY + 1); shares.tick();
  assert.deepEqual(copiesOn(files), [ann, bob, none].map(r => `/data/shares/${r.id}.json`).concat(`/data/shares/${young}.json`).sort(), 'the copies of a day and more that no list names are gone');
  assert.equal(files.disk.has(OPENED(left)), false, 'with the note of when it was opened');
  assert.equal(files.disk.has('/data/shares/keep_0123456789abcdef.ended.json'), true);
  assert.equal(files.disk.has(`/data/shares/${left}.json.12.34.tmp`), true);
  assert.equal((await serve(shares, '/share/' + left)).status, 404);
  assert.equal((await serve(shares, none.url)).status, 200, 'a link that works is not touched');
  clock.set(AT + 2 * DAY); shares.tick();
  assert.equal(files.disk.has(`/data/shares/${young}.json`), false, 'a day later the younger one goes too');
  assert.equal(files.disk.has(`/data/shares/${none.id}.json`), true);
});

// A folder whose list could not be read may name any copy: the sweep then takes away no copy for lacking a line, that
// time, so that a link that works is never taken for one nobody has. The next sweep does.
test('a sweep in which a list could not be read, or the folders could not be listed, takes away no copy for lacking a line', async () => {
  const { shares, files, clock, account } = setup();
  const ann = await make(shares, account, { ttl: 'none' });
  files.disk.set('/data/shares/left_0123456789abcdef.json', { at: AT, owner: 'ann', chat: { title: 'Left', messages: [] } });
  clock.set(AT + 2 * DAY);
  refuseOnce(files, '/users/ann/shares.json', 'EIO');
  shares.tick();
  assert.deepEqual(copiesOn(files), [`/data/shares/${ann.id}.json`, '/data/shares/left_0123456789abcdef.json'].sort());
  clock.set(AT + 2 * DAY + 10 * 60e3); shares.tick();
  assert.deepEqual(copiesOn(files), [`/data/shares/${ann.id}.json`]);
  // Folders that cannot be listed, or a sweep that goes through no folder: no copy goes for lacking a line.
  const f2 = fakeFiles(), c2 = fakeClock(AT + 2 * DAY), l2 = [];
  f2.disk.set('/data/shares/left_0123456789abcdef.json', { at: AT, owner: 'ann', chat: { title: 'Left', messages: [] } });
  createShares({ dir: '/data/shares', files: f2, now: c2.now, log: (...a) => l2.push(a.join(' ')), dirs: () => { throw new Error('EIO: no folders'); }, at: dir => fakeAccount(f2, dir) }).sweep();
  createShares({ dir: '/data/shares', files: f2, now: c2.now }).sweep();
  assert.equal(f2.disk.has('/data/shares/left_0123456789abcdef.json'), true);
});

// A list that was cut off (a crash while it was written: writeJson does not wait for the disk), or that holds no list,
// names no link the sweep can see, though its copies are links that work: the sweep takes that folder for one whose list
// could not be read, and no copy goes for lacking a line. So does a sweep that found no folder of a user at all (the
// listing of users/ failed: accounts.dirs gives none then), while copies are on the disk.
test('a list that cannot be read as a list, or no folder of a user at all, makes the sweep take away no copy for lacking a line', async () => {
  for (const text of ['{"list":[{"id":"abc', '{"lost":true}', 'null']) {
    const { shares, files, clock, account, logged } = setup();
    const ann = await make(shares, account, { ttl: 'none' });
    const read = files.readText;
    files.readText = f => (f === '/users/ann/shares.json' ? text : read(f));
    clock.set(AT + 2 * DAY); shares.tick();
    assert.equal(files.disk.has(`/data/shares/${ann.id}.json`), true, `the copy of a link that works stays (${text})`);
    assert.ok(logged.some(l => /the ended links in \/users\/ann could not be swept/.test(l)), text);
    files.readText = read;
    assert.equal((await serve(shares, ann.url)).status, 200, text);
  }
  const { shares, files, clock, account } = setup();
  const ann = await make(shares, account, { ttl: 'none' });
  clock.set(AT + 2 * DAY);
  createShares({ dir: '/data/shares', files, now: clock.now, dirs: () => [], at: dir => fakeAccount(files, dir) }).sweep();
  assert.equal(files.disk.has(`/data/shares/${ann.id}.json`), true, 'no folder found: no copy goes');
  assert.equal((await serve(shares, ann.url)).status, 200);
});

// A list that was cut off (a crash while it was written) is made again at the next new link, delete of a chat or load of
// the list of links: it holds the links of before, made again from the copies this folder owns (each copy names its owner, and the chat it is of), so that the sweep never takes them for copies nobody has: a
// link given out until it is stopped still opens two days later, can be updated and stopped, and goes with its chat. A
// link that ended is listed again for the sweep to make its tombstone; the copies of another person are not, and a copy
// of a chat that was deleted while the list could not be read is taken back. A copy of before, which names no chat,
// comes back as a link of no chat: it is stopped from Settings › Data controls, and the delete of its chat does not take
// it along.
test('a link, the delete of a chat or the list of links after a list that was cut off keeps the links of before: they are made again from the copies of this folder', async () => {
  const { shares, files, clock, account } = setup();
  const LIST = '/users/ann/shares.json';
  const kept = await make(shares, account, { ttl: 'none' }), week = await make(shares, account, { c: chat({ id: 'chat-2', title: 'Notes' }) });
  const day = await make(shares, account, { ttl: 'day', c: chat({ id: 'chat-3' }) }), gone = await make(shares, account, { ttl: 'none', c: chat({ id: 'chat-4' }) });
  const bob = await make(shares, account, { dir: '/users/bob', ttl: 'none' });
  const old = 'old_0123456789abcdefg', oldLine = { id: old, title: 'From before', chatId: 'chat-9', at: AT - DAY };
  files.disk.set(`/data/shares/${old}.json`, { at: AT - DAY, owner: 'ann', chat: { title: 'From before', messages: [{ role: 'user', text: 'old words', files: [], model: '' }] } });
  files.disk.set(LIST, { list: [oldLine, ...files.disk.get(LIST).list] });
  files.disk.set('/data/shares/bad_0123456789abcdefg.json', 'not a copy');                         // a damaged copy: skipped
  // The crash: the list is cut off. It reads as cut off until it is written again.
  files.disk.set(LIST, undefined);
  const read = files.readText; files.readText = f => (f === LIST && files.disk.get(LIST) === undefined ? `{"list":[{"id":"${kept.id}","ti` : read(f));
  files.disk.set('/users/ann/index.json', { chats: {}, deleted: { 'chat-4': 7 } });
  // Changed on purpose by IMPROVE3 (the delete of a chat and the list of links make a list that was cut off again): the
  // delete of chat-4 found no line (0), and the list of links was empty until the next new link.
  assert.equal(shares.dropChat(account(), 'chat-4'), 1, 'the delete of chat-4 takes its link back from the list made again');
  assert.equal(files.disk.has(`/data/shares/${gone.id}.json`), false);
  clock.set(AT + 2 * DAY);
  assert.deepEqual((await call(shares, 'GET', '/shares', { account: account() })).body.shares.map(x => x.id), [old, kept.id, week.id]);
  const next = await make(shares, account, { c: chat({ id: 'chat-5', title: 'Shared again' }) });
  const byId = list => [...list].sort((x, y) => (x.id < y.id ? -1 : 1));
  assert.deepEqual(byId(files.disk.get(LIST).list), byId([
    { id: kept.id, title: 'Trip to Rome', chatId: 'chat-1', at: AT }, { id: week.id, title: 'Notes', chatId: 'chat-2', at: AT, endsAt: AT + WEEK },
    { id: day.id, title: 'Trip to Rome', chatId: 'chat-3', at: AT, endsAt: AT + DAY }, { id: old, title: 'From before', chatId: '', at: AT - DAY },
    { id: next.id, title: 'Shared again', chatId: 'chat-5', at: AT + 2 * DAY, endsAt: AT + 2 * DAY + WEEK }]));
  assert.deepEqual(files.disk.get('/users/bob/shares.json').list.map(x => x.id), [bob.id], 'the list of another person is not touched');
  clock.tick(1); shares.tick();
  for (const [r, status] of [[kept, 200], [week, 200], [{ url: '/share/' + old }, 200], [bob, 200], [next, 200], [day, 410], [gone, 404]]) assert.equal((await serve(shares, r.url)).status, status, r.url);
  assert.deepEqual((await call(shares, 'GET', '/shares', { account: account() })).body.shares.map(x => x.id).sort(), [kept.id, week.id, old, next.id].sort());
  assert.equal((await call(shares, 'PUT', '/share/' + kept.id, { account: account(), body: { chat: chat() } })).status, 200, 'Update link still works');
  assert.equal(shares.dropChat(account(), 'chat-2'), 1, 'a delete of its chat takes the link along'); assert.equal(files.disk.has(`/data/shares/${week.id}.json`), false);
  assert.equal((await call(shares, 'DELETE', '/share/' + old, { account: account() })).status, 200, 'Stop sharing works');
  assert.equal((await serve(shares, '/share/' + old)).status, 404);
});

// The lines are made again only from what could be read: a listing of the copies, or a read of one, that the disk refuses
// for a moment (EMFILE, EIO) fails the new link, writes nothing and leaves the list that was cut off as it is, so that no
// link is left out of the list for good; the next try makes them again.
test('a new link after a list that was cut off fails, and writes nothing, when the disk refuses a read of the copies', async () => {
  for (const refuse of ['namesStrict', 'readJsonIfThere']) {
    const { shares, files, account } = setup();
    const LIST = '/users/ann/shares.json', kept = await make(shares, account, { ttl: 'none' });
    files.disk.set(LIST, undefined);
    const read = files.readText; files.readText = f => (f === LIST && files.disk.get(LIST) === undefined ? '{"list":[{"id":"' : read(f));
    const real = files[refuse]; let left = 1;
    files[refuse] = (...args) => { if (left > 0 && (refuse === 'namesStrict' || args[0].endsWith(kept.id + '.json'))) { left--; throw Object.assign(new Error('EMFILE: refused'), { code: 'EMFILE' }); } return real(...args); };
    const before = [...files.disk.keys()].sort();
    await assert.rejects(call(shares, 'POST', '/share', { account: account(), body: { chat: chat({ id: 'chat-2' }) } }), /EMFILE/, refuse);
    assert.deepEqual([...files.disk.keys()].sort(), before, `nothing is written (${refuse})`);
    assert.equal(files.disk.get(LIST), undefined, refuse);
    const again = await make(shares, account, { c: chat({ id: 'chat-2' }) });
    assert.deepEqual(files.disk.get(LIST).list.map(x => x.id), [kept.id, again.id], refuse);
  }
});

// Stop sharing, Update link, the delete of a chat and the list of links work on a list that was cut off (a crash while it
// was written) as on one that is whole: the list is made again from the copies of this folder and written at once, so that
// a link the page still shows is taken back when it is stopped, not answered 404 while it keeps opening (the page takes a
// 404 for 'already stopped'). A copy of a chat deleted while the list could not be read is taken back with it. The list
// of links is made again too, and shown also when the disk refuses to write it back.
test('Stop sharing, Update link, the delete of a chat and the list of links work on a list that was cut off', async () => {
  const { shares, files, clock, account } = setup();
  const LIST = '/users/ann/shares.json';
  const stop = await make(shares, account, { ttl: 'none', c: chat({ id: 'chat-1', title: 'Stop me' }) });
  const upd = await make(shares, account, { ttl: 'none', c: chat({ id: 'chat-2', title: 'Update me' }) });
  const del = await make(shares, account, { ttl: 'none', c: chat({ id: 'chat-3', title: 'Delete my chat' }) });
  const meanwhile = await make(shares, account, { ttl: 'none', c: chat({ id: 'chat-4', title: 'Deleted meanwhile' }) });
  const bob = await make(shares, account, { dir: '/users/bob', ttl: 'none' });
  const bobList = files.disk.get('/users/bob/shares.json');
  // The crash cuts the list to nothing, the usual shape of a power cut. It reads as cut off until it is written again.
  const cut = () => files.disk.set(LIST, undefined);
  const read = files.readText; files.readText = f => (f === LIST && files.disk.get(LIST) === undefined ? '' : read(f));
  const ids = () => files.disk.get(LIST).list.map(x => x.id);
  cut();
  files.disk.set('/users/ann/index.json', { chats: {}, deleted: { 'chat-4': 7 } });
  // The list of links: made again, written at once, without the link of the chat deleted meanwhile, whose copy goes.
  const write = files.writeJson; let refuse = 1;
  files.writeJson = (f, v) => { if (f === LIST && refuse-- > 0) throw Object.assign(new Error('ENOSPC: no room'), { code: 'ENOSPC' }); return write(f, v); };
  assert.deepEqual((await call(shares, 'GET', '/shares', { account: account() })).body.shares.map(x => x.id), [stop.id, upd.id, del.id], 'shown also when the list cannot be written back');
  assert.equal(files.disk.get(LIST), undefined, 'the write was refused');
  assert.deepEqual((await call(shares, 'GET', '/shares', { account: account() })).body.shares.map(x => x.id), [stop.id, upd.id, del.id]);
  assert.deepEqual(ids(), [stop.id, upd.id, del.id], 'the list is whole again');
  assert.equal((await serve(shares, meanwhile.url)).status, 404, 'the link of the chat deleted meanwhile is taken back');
  // Stop sharing on a list that was cut off takes the link back at once.
  cut();
  assert.equal((await call(shares, 'DELETE', '/share/' + stop.id, { account: account() })).status, 200);
  assert.equal((await serve(shares, stop.url)).status, 404);
  assert.deepEqual(ids(), [upd.id, del.id]);
  // Update link on a list that was cut off.
  cut();
  const put = await call(shares, 'PUT', '/share/' + upd.id, { account: account(), body: { chat: chat({ id: 'chat-2', title: 'Updated' }) } });
  assert.equal(put.status, 200);
  assert.deepEqual(files.disk.get(LIST).list.map(x => [x.id, x.title]), [[upd.id, 'Updated'], [del.id, 'Delete my chat']]);
  // The delete of a chat on a list that was cut off takes its link along.
  cut();
  files.disk.set('/users/ann/index.json', { chats: {}, deleted: { 'chat-3': 8, 'chat-4': 7 } });
  assert.equal(shares.dropChat(account(), 'chat-3'), 1);
  assert.equal((await serve(shares, del.url)).status, 404);
  assert.deepEqual(ids(), [upd.id]);
  // Two days, a new link and a sweep later, what was stopped stays stopped.
  clock.set(AT + 2 * DAY);
  const next = await make(shares, account, { ttl: 'none', c: chat({ id: 'chat-5' }) });
  clock.tick(1); shares.tick();
  for (const [r, status] of [[stop, 404], [del, 404], [meanwhile, 404], [upd, 200], [next, 200], [bob, 200]]) assert.equal((await serve(shares, r.url)).status, status, r.url);
  assert.deepEqual(ids(), [upd.id, next.id]);
  assert.deepEqual(files.disk.get('/users/bob/shares.json'), bobList, 'the list of another person is not touched');
});

// IMPROVE3 (c7, recent-5): the rules of a copy, the same on the page (web/app/features/shares.js copyOf) and here: the
// last messages of the chat, at most 500 of them and at most 8,000,000 characters of text in all, each text counted as
// the copy keeps it (cut to 200,000 and the line about the rest). Walking back from the last message, a message that
// would take the total past 8,000,000 ends the copy; the last message is always kept. The page says how many messages
// came before the ones it sends (before), and the copy's left, and the answer's cut, add those the server left out itself.
const sized = (n, size, more = {}) => chat({ messages: Array.from({ length: n }, (_, i) => ({ role: i % 2 ? 'assistant' : 'user', text: String(i + 1).padEnd(size, i % 2 ? 'a' : 'q') })), ...more });
test('a copy holds at most 8,000,000 characters of text: of 45 messages of 200,000 characters the last 40', async () => {
  const { shares, files, account } = setup();
  const r = await call(shares, 'POST', '/share', { account: account(), body: { chat: sized(45, 200000) } });
  assert.equal(r.status, 200);
  assert.deepEqual(r.body, { id: r.body.id, url: '/share/' + r.body.id, endsAt: AT + WEEK, cut: 5 });
  const copy = files.disk.get(`/data/shares/${r.body.id}.json`).chat;
  assert.equal(copy.messages.length, 40); assert.equal(copy.left, 5);
  assert.equal(copy.messages.reduce((n, m) => n + m.text.length, 0), 8000000);
  assert.ok(copy.messages[0].text.startsWith('6'), 'the first message kept is the 6th'); assert.ok(copy.messages.at(-1).text.startsWith('45'));
  assert.ok((await serve(shares, r.body.url)).text.includes('The first 5 messages of this chat are not in this copy.'));
});

test('the messages the page says came before count in left and cut', async () => {
  const { shares, files, account } = setup();
  const r = await call(shares, 'POST', '/share', { account: account(), body: { chat: numbered(500), before: 200 } });
  assert.deepEqual(r.body, { id: r.body.id, url: '/share/' + r.body.id, endsAt: AT + WEEK, cut: 200 });
  const copy = files.disk.get(`/data/shares/${r.body.id}.json`).chat;
  assert.equal(copy.messages.length, 500); assert.equal(copy.left, 200); assert.equal(copy.messages[0].text, 'message 1');
  assert.ok((await serve(shares, r.body.url)).text.includes('The first 200 messages of this chat are not in this copy.'));
  // What the page sent before and what the server left out itself add up.
  const s = await call(shares, 'POST', '/share', { account: account(), body: { chat: numbered(510), before: 7 } });
  assert.equal(s.body.cut, 17); assert.equal(files.disk.get(`/data/shares/${s.body.id}.json`).chat.left, 17);
  // The most before can be: a billion.
  const t = await call(shares, 'POST', '/share', { account: account(), body: { chat: numbered(3), before: 1e9 } });
  assert.equal(t.body.cut, 1e9);
});

test('a before that is no whole number from 0 to 1,000,000,000 counts as none', async () => {
  const { shares, files, account } = setup();
  for (const before of ['5', -1, 1.5, 2e9, NaN, null, true, [3], { n: 3 }, 1e9 + 1]) {
    const r = await call(shares, 'POST', '/share', { account: account(), body: { chat: numbered(20), before } });
    assert.equal(r.status, 200, JSON.stringify(before));
    assert.deepEqual(r.body, { id: r.body.id, url: '/share/' + r.body.id, endsAt: AT + WEEK }, JSON.stringify(before));
    assert.equal(Object.hasOwn(files.disk.get(`/data/shares/${r.body.id}.json`).chat, 'left'), false, JSON.stringify(before));
  }
});

test('the last message is always kept, also when it alone is 200,000 characters', async () => {
  const { shares, files, account } = setup();
  const last = 'z'.repeat(200000), messages = [{ role: 'user', text: 'Read this' }, { role: 'assistant', text: last }];
  const r = await call(shares, 'POST', '/share', { account: account(), body: { chat: chat({ messages }) } });
  assert.deepEqual(files.disk.get(`/data/shares/${r.body.id}.json`).chat.messages.map(m => m.text), ['Read this', last]);
  // Walking back, the message that would take the total past 8,000,000 ends the copy, even when a shorter one came before it.
  const many = [{ role: 'user', text: 'short' }, ...Array.from({ length: 40 }, (_, i) => ({ role: i % 2 ? 'user' : 'assistant', text: 'w'.repeat(199999) })), { role: 'user', text: 'x'.repeat(250000) }];
  const s = await call(shares, 'POST', '/share', { account: account(), body: { chat: chat({ messages: many }) } });
  const copy = files.disk.get(`/data/shares/${s.body.id}.json`).chat;
  // 200,055 for the last one (cut, with the line about the rest) and 39 of 199,999: 8,000,016 would be too many with the 40th.
  assert.equal(copy.messages.length, 39); assert.equal(s.body.cut, 3); assert.equal(copy.messages.at(-1).text.length, 200055);
});

test('a copy that the page cut already is kept as it came: cutting it again changes nothing', async () => {
  const { shares, files, account } = setup();
  const fence = '`'.repeat(3), REST = '\n\n[The rest of this message is not in the shared copy.]';
  const code = 'Here:\n' + fence + 'sh\n' + 'echo hi\n'.repeat(30000), mine = 'm'.repeat(250000);
  const once = [code.slice(0, 200000) + '\n' + fence + REST, mine.slice(0, 200000) + REST];
  const r = await call(shares, 'POST', '/share', { account: account(), body: { chat: chat({ messages: [{ role: 'user', text: once[1] }, { role: 'assistant', text: once[0] }] }) } });
  assert.deepEqual(files.disk.get(`/data/shares/${r.body.id}.json`).chat.messages.map(m => m.text), [once[1], once[0]]);
});

test('a long chat as the page sends it is shared, and one an older page sends whole keeps to the rules', async () => {
  // 700 messages of 64,000 characters: 44.8 million characters, more than the 40 MB a request may bring (MAX_BODY_MB).
  // The page sends its last 125 (8,000,000 characters) and says the 575 before them; an older page that sent a chat of
  // that size whole was refused with 413, and one under the limit gets the same rules here.
  const { shares, files, account } = setup();
  const whole = sized(700, 64000), body = { chat: { ...whole, messages: whole.messages.slice(-125) }, before: 575 };
  assert.ok(JSON.stringify(body).length < 40 * 1024 * 1024, 'the page\'s copy fits in a request');
  const r = await call(shares, 'POST', '/share', { account: account(), body });
  assert.equal(r.status, 200); assert.equal(r.body.cut, 575);
  const copy = files.disk.get(`/data/shares/${r.body.id}.json`).chat;
  assert.equal(copy.messages.length, 125); assert.equal(copy.left, 575); assert.ok(copy.messages.at(-1).text.startsWith('700'));
  const s = await call(shares, 'POST', '/share', { account: account(), body: { chat: sized(600, 64000) } });
  assert.equal(s.body.cut, 475); assert.equal(files.disk.get(`/data/shares/${s.body.id}.json`).chat.messages.length, 125);
});

test('Update link keeps to the same rules and counts the page\'s before', async () => {
  const { shares, files, clock, account } = setup();
  const r = await make(shares, account);
  clock.tick(DAY);
  const u = await update(shares, account, r.id, { chat: sized(45, 200000), before: 10 });
  assert.deepEqual(u.body, { id: r.id, url: r.url, endsAt: AT + WEEK, updatedAt: AT + DAY, cut: 15 });
  const copy = files.disk.get(`/data/shares/${r.id}.json`).chat;
  assert.equal(copy.messages.length, 40); assert.equal(copy.left, 15);
  const v = await update(shares, account, r.id, { chat: numbered(30), before: 'many' });
  assert.deepEqual(v.body, { id: r.id, url: r.url, endsAt: AT + WEEK, updatedAt: AT + DAY });
});

/* ---- a link of one reply (IMPROVE5 note 7) ---- */

// Share this reply (web/app/features/shares.js shareReplyButton) sends the question and the reply alone, with part: true.
// The copy and its line in the list say so (part: true), GET /shares gives it, so that Settings says 'One reply' and offers
// no Update link, and an update of such a link is refused with 409: Update link would put the whole chat under an address
// that was given out for one reply. Only part === true counts; a link without it is made as before.
const PART = 'This link shares one reply; make a new link for it instead.';
const onePart = () => chat({ messages: [{ role: 'user', text: 'Where to eat?', files: ['map.pdf'] }, { role: 'assistant', text: 'Try Da Enzo.', model: 'claude-x' }] });
test('a link of one reply keeps part on its copy and its line, GET /shares gives it, and it cannot be updated', async () => {
  const { shares, files, account } = setup();
  const r = await call(shares, 'POST', '/share', { account: account(), body: { chat: onePart(), before: 0, part: true, ttl: 'week' } });
  assert.equal(r.status, 200);
  // Changed on purpose by the fix round of IMPROVE5 step 2: the answer and the line name the first words of what the link
  // shares (label), so that several links of one chat can be told apart in Settings.
  assert.deepEqual(r.body, { id: r.body.id, url: '/share/' + r.body.id, endsAt: AT + WEEK, label: 'Where to eat?' });
  assert.deepEqual(files.disk.get(`/data/shares/${r.body.id}.json`), { at: AT, endsAt: AT + WEEK, owner: 'ann', chatId: 'chat-1', part: true, chat: { title: 'Trip to Rome',
    messages: [{ role: 'user', text: 'Where to eat?', files: ['map.pdf'], model: '' }, { role: 'assistant', text: 'Try Da Enzo.', files: [], model: 'claude-x' }] } });
  const line = { id: r.body.id, title: 'Trip to Rome', chatId: 'chat-1', at: AT, endsAt: AT + WEEK, part: true, label: 'Where to eat?' };
  assert.deepEqual(files.disk.get('/users/ann/shares.json').list, [line]);
  assert.deepEqual((await call(shares, 'GET', '/shares', { account: account() })).body.shares, [line]);
  // Update link of it: refused, and nothing on the disk changes.
  const before = everything(files);
  const u = await update(shares, account, r.body.id, { chat: later() });
  assert.equal(u.status, 409); assert.deepEqual(u.body, { error: PART }); assert.equal(everything(files), before);
  // Stop sharing and the delete of its chat take it back as any link.
  assert.equal(shares.dropChat(account(), 'chat-1'), 1);
  assert.equal(files.disk.has(`/data/shares/${r.body.id}.json`), false); assert.deepEqual(files.disk.get('/users/ann/shares.json').list, []);
});

test('only part: true makes a link of one reply; a link without it is made as before', async () => {
  const { shares, files, account } = setup();
  for (const part of [undefined, false, 'true', 1, {}, [true]]) {
    const r = await call(shares, 'POST', '/share', { account: account(), body: { chat: chat(), ...(part === undefined ? {} : { part }) } });
    assert.equal(r.status, 200, JSON.stringify(part));
    assert.equal(Object.hasOwn(files.disk.get(`/data/shares/${r.body.id}.json`), 'part'), false, JSON.stringify(part));
    assert.equal(Object.hasOwn(files.disk.get('/users/ann/shares.json').list.at(-1), 'part'), false, JSON.stringify(part));
    assert.equal(Object.hasOwn(files.disk.get('/users/ann/shares.json').list.at(-1), 'label'), false, 'only a link of one reply has a label');
    assert.equal(Object.hasOwn(r.body, 'label'), false);
    assert.equal((await update(shares, account, r.body.id, { chat: later() })).status, 200, 'an ordinary link is updated as before');
  }
});

test('a link of one reply is refused an update also when only its copy says part, and its line made again from the copy keeps part', async () => {
  const { shares, files, account } = setup();
  const LIST = '/users/ann/shares.json';
  const r = (await call(shares, 'POST', '/share', { account: account(), body: { chat: onePart(), part: true } })).body;
  // The line lost its mark (written by hand, or by an older server restored over it): the copy is what the address shows.
  const { list } = files.disk.get(LIST); delete list[0].part; files.disk.set(LIST, { list });
  let before = everything(files);
  let u = await update(shares, account, r.id, { chat: later() });
  assert.equal(u.status, 409); assert.deepEqual(u.body, { error: PART }); assert.equal(everything(files), before);
  // A list cut off by a crash is made again from the copies: the line of the link of one reply says part again.
  files.disk.set(LIST, 'cut off'); const read = files.readText; files.readText = f => (f === LIST ? '{"list":[{"id":"' : read(f));
  const lines = (await call(shares, 'GET', '/shares', { account: account() })).body.shares;
  assert.deepEqual(lines, [{ id: r.id, title: 'Trip to Rome', chatId: 'chat-1', at: AT, endsAt: AT + WEEK, part: true, label: 'Where to eat?' }]);
  files.readText = read; before = everything(files);
  u = await update(shares, account, r.id, { chat: later() });
  assert.equal(u.status, 409); assert.deepEqual(u.body, { error: PART }); assert.equal(everything(files), before);
});

// The fix round of IMPROVE5 step 2 (the review's person lens): Settings named every link of one reply by the chat's title
// alone, with the same detail and the same buttons ('Copy link to Three turns'), so several replies shared from one chat
// could not be told apart, by a screen reader least of all. The line of a link of one reply names the first words of what
// it shares (label): of the first message of its copy with text (the question, or the reply when the question holds only
// files), at most 60 characters, on one line. The copy holds that text already, and the list is its owner's own; a line
// made again from the copies gets it again from the copy.
test('the line of a link of one reply names the first words of what it shares, at most 60 characters', async () => {
  const { shares, files, account } = setup();
  const LIST = '/users/ann/shares.json';
  const post = async messages => (await call(shares, 'POST', '/share', { account: account(), body: { chat: chat({ messages }), part: true } })).body;
  const long = await post([{ role: 'user', text: '  Which of these\n\nplants   grows best in the deep shade under an old beech tree in my garden?' }, { role: 'assistant', text: 'Ferns.' }]);
  const label = 'Which of these plants grows best in the deep shade under an…';
  assert.equal([...label].length, 60); assert.equal(long.label, label);
  const files1 = await post([{ role: 'user', text: '', files: ['plan.pdf'] }, { role: 'assistant', text: 'The plan has **three** parts.' }]);
  assert.equal(files1.label, 'The plan has **three** parts.', 'a question of files alone: the words of the reply');
  const alone = await post([{ role: 'assistant', text: 'A reply that stands first.' }]);
  assert.equal(alone.label, 'A reply that stands first.');
  const wide = await post([{ role: 'user', text: '😀'.repeat(70) }, { role: 'assistant', text: 'Yes.' }]);
  assert.equal(wide.label, '😀'.repeat(59) + '…', 'characters are not cut in half');
  const byId = Object.fromEntries(files.disk.get(LIST).list.map(x => [x.id, x.label]));
  assert.deepEqual([byId[long.id], byId[files1.id], byId[alone.id], byId[wide.id]], [label, 'The plan has **three** parts.', 'A reply that stands first.', '😀'.repeat(59) + '…']);
  // A list cut off by a crash is made again from the copies, labels too.
  files.disk.set(LIST, 'cut off'); const read = files.readText; files.readText = f => (f === LIST ? '{"list":[{"id":"' : read(f));
  const lines = (await call(shares, 'GET', '/shares', { account: account() })).body.shares;
  files.readText = read;
  assert.deepEqual(Object.fromEntries(lines.map(x => [x.id, x.label])), byId);
});

/* ---- the drawn page of a copy is kept per version (IMPROVE5 note 8) ---- */

// A visit of a long shared chat drew its whole page anew every time (the review of 0cd4726, s5: 20 views of a page of
// 14 MB took the API 4.4 s of CPU, against 0.25 s for one), and nothing limits how often anyone opens a public link. The
// page drawn is kept in memory by its link, with the size and the time of change of its copy file and its end: a visit of
// the same version is answered from it, once the link is checked not to have ended (the kept end and the clock) and its
// copy to be still there; the answer names the version (ETag "<size>-<time>"), and a visit that names it
// (If-None-Match) gets 304 and no body. Stop sharing, Update link, the sweep and the delete of a chat drop the kept page
// of their link at once. At most keptPages bytes (64 MB) are kept in all, the least recently shown first to go, and no
// page over keptPage (16 MB). Whatever a visit notes (when it was opened) stays.
// The fake disk gives every file a time of change of its own, which a write changes (as the real one does).
function timed(files) {
  let tick = 1; const write = files.writeJson;
  files.writeJson = (f, v) => { write(f, v); files.times.set(f, tick++); };
  return files;
}
const counting = files => { const seen = []; const read = files.readJson; files.readJson = (f, d) => { if (/\/data\/shares\/[^/]+(?<!opened|ended)\.json$/.test(f)) seen.push(f); return read(f, d); }; return seen; };
const visitWith = async (shares, url, headers = {}) => { const res = fakeRes(); res.req = { headers }; await shares.publicPage.serve(res, url); return res; };
test('a page is drawn once per version of its copy: a visit of the same version is answered from the page kept, with its ETag, and notes the open', async () => {
  const { shares, files, clock, account } = setup(); timed(files);
  const r = await make(shares, account, { c: long() }), reads = counting(files);
  const first = await visitWith(shares, r.url);
  assert.equal(first.status, 200); assert.ok(first.text.includes('<p>Line 39</p>'));
  // Changed on purpose by the fix round of IMPROVE5 step 2: the tag names the version without its size or time of change.
  assert.match(first.headers.etag, ETAG); assert.equal(reads.length, 1);
  clock.tick(2 * MINUTE);
  const again = await visitWith(shares, r.url + '/');
  assert.deepEqual([again.status, again.text, again.headers.etag], [200, first.text, first.headers.etag]);
  assert.equal(reads.length, 1, 'the copy was not read again'); assert.deepEqual(files.disk.get(OPENED(r.id)), { at: AT + 2 * MINUTE }, 'the open is noted');
  // A visit that names the version it has gets 304 and no body, with the headers of the page; one that names another, the page.
  clock.tick(2 * MINUTE);
  const same = await visitWith(shares, r.url, { 'if-none-match': first.headers.etag });
  assert.deepEqual([same.status, same.text], [304, '']); assert.equal(same.headers.etag, first.headers.etag);
  assert.equal(same.headers['cache-control'], 'no-store'); assert.equal(Object.hasOwn(same.headers, 'content-type'), false);
  assert.deepEqual(files.disk.get(OPENED(r.id)), { at: AT + 4 * MINUTE }, 'a 304 is an open too');
  for (const inm of ['W/' + first.headers.etag, `"other", ${first.headers.etag}`, '*']) assert.equal((await visitWith(shares, r.url, { 'if-none-match': inm })).status, 304, inm);
  for (const inm of ['"1-1"', first.headers.etag.slice(1, -1), '']) assert.equal((await visitWith(shares, r.url, { 'if-none-match': inm })).status, 200, inm);
  assert.equal(reads.length, 1);
});

test('the first visit that finds nothing kept answers 304 to a version it has without drawing the page', async () => {
  // No page is kept (keptPages 0): the tag comes from a first visit, and the visit after it finds nothing kept.
  const { shares, files, account } = setup({ keptPages: 0 }); timed(files);
  const r = await make(shares, account, { c: long() });
  const etag = (await visitWith(shares, r.url)).headers.etag;
  assert.match(etag, ETAG);
  const res = await visitWith(shares, r.url, { 'if-none-match': etag });
  assert.deepEqual([res.status, res.text, res.headers.etag], [304, '', etag]);
});

test('Stop sharing, Update link, the delete of a chat, the sweep and the end of a link show at the next visit, also once the page was kept', async () => {
  const { shares, files, clock, account } = setup(); timed(files);
  const stop = await make(shares, account, { c: long() }), upd = await make(shares, account, { c: long() }), gone = await make(shares, account, { c: long(), ...{} });
  const del = await make(shares, account, { c: chat({ id: 'chat-2', messages: long().messages }) }), ends = await make(shares, account, { ttl: 'day', c: chat({ id: 'chat-3', messages: long().messages }) });
  const swept = await make(shares, account, { ttl: 'day', c: chat({ id: 'chat-4', messages: long().messages }) });
  for (const r of [stop, upd, gone, del, ends, swept]) assert.equal((await serve(shares, r.url)).status, 200);
  assert.equal((await call(shares, 'DELETE', '/share/' + stop.id, { account: account() })).status, 200);
  assert.deepEqual([(await serve(shares, stop.url)).status, (await serve(shares, stop.url)).text], [404, NOT_THERE]);
  assert.equal((await update(shares, account, upd.id, { chat: later() })).status, 200);
  const shown = await serve(shares, upd.url);
  assert.ok(shown.text.includes('Try Sorbillo.') && !shown.text.includes('Line 39'), 'Update link shows the new copy at once');
  assert.equal(shares.dropChat(account(), 'chat-2'), 1);
  assert.equal((await serve(shares, del.url)).status, 404);
  // A copy that went from the disk some other way (restored by hand, a sweep of a copy no list names) is not shown either.
  files.disk.delete(`/data/shares/${gone.id}.json`);
  assert.equal((await serve(shares, gone.url)).status, 404);
  // The end comes: 410 from the moment it comes, kept page or not, before the sweep and after it.
  clock.set(ends.endsAt - 1); assert.equal((await serve(shares, ends.url)).status, 200);
  clock.set(ends.endsAt);
  const e = await serve(shares, ends.url);
  assert.deepEqual([e.status, e.text, e.headers], [410, endedPage(), HEAD]);
  assert.equal((await visitWith(shares, ends.url, { 'if-none-match': '*' })).status, 410, 'an ended link never answers 304');
  shares.sweep();
  assert.equal((await serve(shares, swept.url)).status, 410);
  assert.equal((await serve(shares, upd.url)).status, 200, 'a link that works still does');
});

test('a copy changed on the disk another way is drawn anew, and a page being drawn while its link changes is not kept', async () => {
  const { shares, files, account } = setup(); timed(files);
  const r = await make(shares, account, { c: long() }), reads = counting(files);
  assert.equal((await serve(shares, r.url)).status, 200);
  // The same size, another time of change (written again as it was): drawn anew.
  const copy = files.disk.get(`/data/shares/${r.id}.json`); files.writeJson(`/data/shares/${r.id}.json`, copy);
  assert.equal((await serve(shares, r.url)).status, 200); assert.equal(reads.length, 2);
  assert.equal((await serve(shares, r.url)).status, 200); assert.equal(reads.length, 2, 'that version is kept in its turn');
  // An update while the page of the version before is drawn: that visit gets the page it drew, as before, and it is not
  // kept for the next one, which shows the update.
  const v = await make(shares, account, { c: long() }), res = fakeRes(), visit = shares.publicPage.serve(res, v.url);
  await turns(5);
  assert.equal((await update(shares, account, v.id, { chat: later() })).status, 200);
  await visit;
  assert.equal(res.status, 200); assert.ok(res.text.includes('Line 39'));
  assert.ok((await serve(shares, v.url)).text.includes('Try Sorbillo.'));
});

test('at most keptPages bytes of pages are kept, the least recently shown going first, and no page over keptPage', async () => {
  const clock = fakeClock(AT), files = timed(fakeFiles());
  const shares = createShares({ dir: '/data/shares', files, now: clock.now, dirs: () => ['/users/ann'], at: dir => fakeAccount(files, dir), keptPages: 3 * 9000, keptPage: 20000 });
  const account = () => fakeAccount(files, '/users/ann'), reads = counting(files);
  const sized = n => chat({ messages: [{ role: 'assistant', text: 'x'.repeat(n) }] });
  const a = await make(shares, account, { c: sized(5000) }), b = await make(shares, account, { c: sized(5000) }), c = await make(shares, account, { c: sized(5000) });
  const d = await make(shares, account, { c: sized(5000) }), big = await make(shares, account, { c: sized(30000) });
  const visit = async r => { const before = reads.length; assert.equal((await serve(shares, r.url)).status, 200); return reads.length > before ? 'drawn' : 'kept'; };
  assert.ok((await serve(shares, a.url)).text.length > 5000 && (await serve(shares, a.url)).text.length < 9000, 'a page of some 5 KB');
  assert.deepEqual([await visit(b), await visit(c), await visit(a)], ['drawn', 'drawn', 'kept']);
  assert.equal(await visit(d), 'drawn');                      // the fourth page takes the place of the one shown least recently: b
  assert.deepEqual([await visit(a), await visit(c), await visit(d), await visit(b)], ['kept', 'kept', 'kept', 'drawn']);
  assert.deepEqual([await visit(big), await visit(big)], ['drawn', 'drawn'], 'a page over keptPage is never kept');
});

// The fix round of IMPROVE5 step 2 (the review's server-and-privacy lens): the ETag was "<size>-<mtimeMs>" of the copy
// file, which handed any visitor the moment the person shared the link or last chose Update link, to the fraction of a
// millisecond, where the page says only the day it was shared. The tag is a hash of the link and that version with a
// secret the API makes when it starts: it names the version and tells nothing of it. After a restart a visitor gets one
// page again.
test('the ETag of a page names its version and tells nothing of when its copy was written or how large it is', async () => {
  const { shares, files, clock, account } = setup(); timed(files);
  const r = await make(shares, account, { c: long() }), file = `/data/shares/${r.id}.json`;
  files.times.set(file, 1798850761441.3926);
  const first = await visitWith(shares, r.url), tag = first.headers.etag;
  assert.match(tag, ETAG);
  for (const told of [String(files.size(file)), '1798850761441', '3926']) assert.equal(tag.includes(told), false, `the tag ${tag} holds ${told}`);
  assert.equal((await visitWith(shares, r.url)).headers.etag, tag, 'the same version, the same tag');
  assert.equal((await visitWith(shares, r.url, { 'if-none-match': tag })).status, 304);
  // Another copy of the same size and time of change has a tag of its own.
  const other = await make(shares, account, { c: long() }); files.times.set(`/data/shares/${other.id}.json`, 1798850761441.3926);
  assert.equal(files.size(`/data/shares/${other.id}.json`), files.size(file));
  assert.notEqual((await visitWith(shares, other.url)).headers.etag, tag);
  // Update link: a new version, a new tag.
  clock.tick(1500); assert.equal((await update(shares, account, r.id, { chat: later() })).status, 200);
  const updated = await visitWith(shares, r.url, { 'if-none-match': tag });
  assert.equal(updated.status, 200); assert.match(updated.headers.etag, ETAG); assert.notEqual(updated.headers.etag, tag);
  // The API started again (a new instance over the same disk): the tag of the same version is another one, and a visit
  // with the old tag gets the page.
  const again = createShares({ dir: '/data/shares', files, now: clock.now, dirs: () => ['/users/ann'], at: dir => fakeAccount(files, dir) });
  const after = await visitWith(again, r.url, { 'if-none-match': updated.headers.etag });
  assert.equal(after.status, 200); assert.match(after.headers.etag, ETAG); assert.notEqual(after.headers.etag, updated.headers.etag);
});

// The fix round of IMPROVE5 step 2 (the review's server-and-privacy lens): a first visit with If-None-Match: * was answered
// 304 before the page was drawn, so a copy that cannot be drawn (a damaged file) answered 304 to it, where the same visit
// without the header gets the page of a link that is not there. On a first visit only the exact tag of the version counts;
// a page drawn of it answers '*' with 304, as a page kept does.
test('If-None-Match: * on a first visit is answered as the page is: 404 for a copy that cannot be drawn', async () => {
  const { shares, files, account } = setup(); timed(files);
  const bad = await make(shares, account, { c: chat() }), file = `/data/shares/${bad.id}.json`;
  files.disk.set(file, { ...files.disk.get(file), chat: { title: 'Trip to Rome', messages: [null] } });
  for (const inm of [undefined, '*', 'W/*', '"a", *']) {
    const res = await visitWith(shares, bad.url, inm === undefined ? {} : { 'if-none-match': inm });
    assert.deepEqual([res.status, res.text], [404, NOT_THERE], String(inm));
  }
  assert.equal(files.disk.has(OPENED(bad.id)), false, 'no open was noted');
  // A copy that can be drawn: '*' gets 304 on a first visit too, once its page is drawn, and the page is kept.
  const good = await make(shares, account, { c: long() }), reads = counting(files);
  const star = await visitWith(shares, good.url, { 'if-none-match': '*' });
  assert.deepEqual([star.status, star.text], [304, '']); assert.match(star.headers.etag, ETAG);
  const next = await visitWith(shares, good.url);
  assert.deepEqual([next.status, next.headers.etag], [200, star.headers.etag]); assert.ok(next.text.includes('Line 39'));
  assert.equal(reads.length, 1, 'the page drawn for the visit with * was kept');
});
