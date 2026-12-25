'use strict';
// Shared chats (lib/shares.js): making, listing and withdrawing a link, and the public page, on records kept in
// memory.
const test = require('node:test');
const assert = require('node:assert/strict');
const createShares = require('../../lib/shares');
const { fakeClock, fakeFiles, fakeAccount, fakeRes, call } = require('./fakes');

function setup() {
  const clock = fakeClock(Date.UTC(2026, 0, 15, 12)), files = fakeFiles(), logged = [];
  return { clock, files, logged, shares: createShares({ dir: '/data/shares', files, now: clock.now, log: (...a) => logged.push(a.join(' ')) }), account: (dir = '/users/ann') => fakeAccount(files, dir) };
}
const chat = (more = {}) => ({ id: 'chat-1', title: 'Trip to Rome', messages: [{ role: 'user', text: 'Where to eat?', files: ['map.pdf'] }, { role: 'assistant', text: 'Try Da Enzo.', model: 'claude-x' }], ...more });
const serve = (shares, pathname) => { const res = fakeRes(); shares.publicPage.serve(res, pathname); return res; };

test('sharing a chat keeps a copy with only what the page shows, and gives the link', async () => {
  const { shares, files, account } = setup();
  const r = await call(shares, 'POST', '/share', { account: account(), body: { chat: chat() } });
  assert.equal(r.status, 200); assert.match(r.body.id, /^[A-Za-z0-9_-]{20}$/); assert.equal(r.body.url, '/share/' + r.body.id);
  assert.deepEqual(files.disk.get(`/data/shares/${r.body.id}.json`), { at: Date.UTC(2026, 0, 15, 12), owner: 'ann', chat: { title: 'Trip to Rome',
    messages: [{ role: 'user', text: 'Where to eat?', files: ['map.pdf'], model: '' }, { role: 'assistant', text: 'Try Da Enzo.', files: [], model: 'claude-x' }] } });
  assert.deepEqual(files.disk.get('/users/ann/shares.json'), { list: [{ id: r.body.id, title: 'Trip to Rome', chatId: 'chat-1', at: Date.UTC(2026, 0, 15, 12) }] });
});

test('every link is new, also for the same chat', async () => {
  const { shares, files, account } = setup(), ids = new Set();
  for (let k = 0; k < 20; k++) ids.add((await call(shares, 'POST', '/share', { account: account(), body: { chat: chat() } })).body.id);
  assert.equal(ids.size, 20); assert.equal(files.disk.get('/users/ann/shares.json').list.length, 20);
});

test('the copy is cut to size and holds nothing else the browser sent', async () => {
  const { shares, files, account } = setup();
  const big = { id: '../../not-an-id', title: 't'.repeat(500), secret: 'dropped', messages: Array.from({ length: 600 }, (x, n) => ({ role: n ? 'system' : 'user', text: 'x'.repeat(n ? 5 : 250000), files: Array.from({ length: 30 }, () => 'f'.repeat(300)), model: 'm'.repeat(200), thinking: 'dropped' })) };
  const r = await call(shares, 'POST', '/share', { account: account(), body: { chat: big } });
  const copy = files.disk.get(`/data/shares/${r.body.id}.json`).chat;
  assert.deepEqual(Object.keys(copy), ['title', 'messages']); assert.equal(copy.title.length, 120); assert.equal(copy.messages.length, 500);
  assert.deepEqual(Object.keys(copy.messages[0]), ['role', 'text', 'files', 'model']);
  assert.equal(copy.messages[0].text.length, 200000); assert.equal(copy.messages[0].files.length, 20); assert.equal(copy.messages[0].files[0].length, 200); assert.equal(copy.messages[0].model.length, 80);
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
  assert.deepEqual((await call(shares, 'GET', '/shares', { account: account() })).body, { shares: [{ id, title: 'Trip to Rome', chatId: 'chat-1', at: Date.UTC(2026, 0, 15, 12) }] });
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
  assert.equal(serve(shares, '/share/' + one).status, 404);
});

test('when a chat is deleted, every link to it is taken back, and the links to other chats stay', async () => {
  const { shares, files, account } = setup(), share = async c => (await call(shares, 'POST', '/share', { account: account(), body: { chat: c } })).body.id;
  const one = await share(chat()), again = await share(chat({ title: 'Shared twice' })), other = await share(chat({ id: 'chat-2' })), loose = await share(chat({ id: undefined }));
  assert.equal(shares.dropChat(account(), 'chat-1'), 2);
  for (const id of [one, again]) { assert.equal(files.disk.has(`/data/shares/${id}.json`), false); assert.equal(serve(shares, '/share/' + id).status, 404); }
  for (const id of [other, loose]) assert.equal(serve(shares, '/share/' + id).status, 200);
  assert.deepEqual(files.disk.get('/users/ann/shares.json').list.map(x => [x.id, x.chatId]), [[other, 'chat-2'], [loose, '']]);
  assert.deepEqual((await call(shares, 'GET', '/shares', { account: account() })).body.shares.map(x => x.id), [other, loose]);
});

test('deleting a chat that was never shared, or of someone else, takes nothing back and writes nothing', async () => {
  const { shares, files, account } = setup();
  const id = (await call(shares, 'POST', '/share', { account: account(), body: { chat: chat() } })).body.id, before = JSON.stringify([...files.disk]);
  assert.equal(shares.dropChat(account(), 'chat-9'), 0);
  assert.equal(shares.dropChat(account('/users/bob'), 'chat-1'), 0);      // Bob deletes a chat of his own with the same id
  assert.equal(shares.dropChat(account(), ''), 0);                         // a link that names no chat belongs to no chat
  assert.equal(JSON.stringify([...files.disk]), before); assert.equal(serve(shares, '/share/' + id).status, 200);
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
  for (const id of [gone, again]) { assert.equal(files.disk.has(`/data/shares/${id}.json`), false); assert.equal(serve(shares, '/share/' + id).status, 404); }
  for (const id of [kept, back, unsure, unsent, loose, bobs]) assert.equal(serve(shares, '/share/' + id).status, 200);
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
    const res = serve(shares, path);
    assert.equal(res.status, 200);
    assert.deepEqual(res.headers, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer', 'x-frame-options': 'DENY',
      'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'; img-src data:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'" });
    assert.ok(res.text.includes('<title>Trip to Rome · Sleutel</title>')); assert.ok(res.text.includes('Try Da Enzo.'));
  }
});

test('a link that does not exist, or is not a link at all, gives a page that says so', async () => {
  const { shares, files } = setup();
  files.disk.set('/data/shares/short.json', { at: 1, chat: { messages: [] } });      // a record under a name no link can have
  for (const path of ['/share/' + 'a'.repeat(20), '/share/short', '/share/', '/share/a/b', '/share/../users', '/share/' + 'a'.repeat(33), '/share/%2e%2e']) {
    const res = serve(shares, path);
    assert.equal(res.status, 404, path); assert.equal(res.headers['content-type'], 'text/html; charset=utf-8'); assert.equal(res.headers['x-frame-options'], 'DENY');
    assert.equal(res.text, '<!doctype html><meta charset="utf-8"><title>Not found</title><p style="font-family:system-ui;padding:40px">This shared chat does not exist (anymore).</p>');
  }
});

test('a copy on disk that cannot be shown is a link that is not there: no answer is begun and then left half', () => {
  const { shares, files } = setup(), id = 'a'.repeat(20);
  for (const damaged of [{}, { at: 1 }, { at: 1, chat: null }, { at: 1, chat: 'text' }, { at: 1, chat: { messages: 'text' } }, { at: 1, chat: { messages: [null] } }, null, 'text', []]) {
    files.disk.set(`/data/shares/${id}.json`, damaged);
    let res; assert.doesNotThrow(() => { res = serve(shares, '/share/' + id); }, JSON.stringify(damaged));
    assert.equal(res.status, 404, JSON.stringify(damaged)); assert.equal(res.writableEnded, true); assert.match(res.text, /This shared chat does not exist \(anymore\)\./);
  }
  files.disk.set(`/data/shares/${id}.json`, { at: 1, chat: {} });      // a copy without messages is an empty page, as before
  assert.equal(serve(shares, '/share/' + id).status, 200);
});

test('a copy that cannot be shown is written down in the log, so that whoever runs the server can find out why a link shows as gone', () => {
  const { shares, files, logged } = setup(), id = 'b'.repeat(20);
  files.disk.set(`/data/shares/${id}.json`, { at: 1, owner: 'x', chat: { title: 'Plans', messages: 5 } });
  assert.equal(serve(shares, '/share/' + id).status, 404);
  assert.equal(logged.length, 1); assert.match(logged[0], new RegExp(id + '.*cannot be shown'));
  serve(shares, '/share/' + 'c'.repeat(20)); assert.equal(logged.length, 1);      // a link that is simply not there is no failure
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
