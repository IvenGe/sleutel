'use strict';
// Keeping the devices of a user the same (lib/storage.js): /sync, /settings, /projects and /batch, on records
// kept in memory, with revision numbers that simply count up.
const test = require('node:test');
const assert = require('node:assert/strict');
const createStorage = require('../../lib/storage');
const { fakeClock, fakeFiles, fakeAccount, call } = require('./fakes');

function setup() {
  const clock = fakeClock(1000), files = fakeFiles(); let rev = 100;
  const storage = createStorage({ files, nextRev: () => ++rev, lastRev: () => rev, now: clock.now });
  return { clock, files, storage, account: () => fakeAccount(files) };
}

test('PUT /settings and /projects keep the record whole under a new revision number', async () => {
  const { files, storage, account } = setup();
  let r = await call(storage, 'PUT', '/settings', { account: account(), body: { data: { theme: 'dark' } } });
  assert.equal(r.status, 200); assert.deepEqual(r.body, { rev: 101 });
  assert.deepEqual(files.disk.get('/users/ann/settings.json'), { rev: 101, data: { theme: 'dark' } });
  r = await call(storage, 'PUT', '/projects', { account: account(), body: { data: [] } });
  assert.deepEqual(r.body, { rev: 102 }); assert.deepEqual(files.disk.get('/users/ann/projects.json'), { rev: 102, data: [] });
  r = await call(storage, 'PUT', '/settings', { account: account(), body: { data: null } });      // null is something, too
  assert.deepEqual(files.disk.get('/users/ann/settings.json'), { rev: 103, data: null });
});

test('PUT /settings tells of every save of the settings, once they are written; PUT /projects does not', async () => {
  const told = [], clock = fakeClock(1000), files = fakeFiles(); let rev = 100;
  const storage = createStorage({ files, nextRev: () => ++rev, lastRev: () => rev, now: clock.now, settingsSaved: (a, data) => told.push([a.dir, data, files.disk.get('/users/ann/settings.json').rev]) });
  await call(storage, 'PUT', '/settings', { account: fakeAccount(files), body: { data: { lock: { salt: 'x' }, sealed: 'v1:rest' } } });
  await call(storage, 'PUT', '/projects', { account: fakeAccount(files), body: { data: [] } });
  await call(storage, 'PUT', '/settings', { account: fakeAccount(files), body: { data: null } });
  await call(storage, 'PUT', '/settings', { account: fakeAccount(files), body: { other: 1 } });      // refused: nothing was saved
  assert.deepEqual(told, [['/users/ann', { lock: { salt: 'x' }, sealed: 'v1:rest' }, 101], ['/users/ann', null, 103]]);
});

test('PUT without data is refused and changes nothing', async () => {
  const { files, storage, account } = setup();
  const r = await call(storage, 'PUT', '/settings', { account: account(), body: { other: 1 } });
  assert.equal(r.status, 400); assert.deepEqual(r.body, { error: 'data missing' }); assert.equal(files.disk.size, 0);
});

test('only settings and projects can be put this way', async () => {
  const { storage, account } = setup();
  for (const path of ['/index', '/meta', '/tasks', '/settings/', '/settingsx']) assert.equal((await call(storage, 'PUT', path, { account: account(), body: { data: 1 } })).found, false, path);
});

test('POST /batch saves chats that changed and remembers the ones that were thrown away', async () => {
  const { files, storage, account } = setup();
  let r = await call(storage, 'POST', '/batch', { account: account(), body: { put: [{ id: 'chat-1', title: 'One' }, { id: 'chat-2', title: 'Two' }] } });
  assert.equal(r.status, 200); assert.deepEqual(r.body, { revs: { 'chat-1': 101, 'chat-2': 102 }, now: 102 });
  assert.deepEqual(files.disk.get('/users/ann/chats/chat-1.json'), { rev: 101, data: { id: 'chat-1', title: 'One' } });
  assert.deepEqual(files.disk.get('/users/ann/index.json'), { chats: { 'chat-1': 101, 'chat-2': 102 }, deleted: {} });
  r = await call(storage, 'POST', '/batch', { account: account(), body: { del: ['chat-1', 'never-seen'] } });
  assert.deepEqual(r.body, { revs: { 'chat-1': 103, 'never-seen': 104 }, now: 104 });
  assert.equal(files.disk.has('/users/ann/chats/chat-1.json'), false);
  assert.deepEqual(files.disk.get('/users/ann/index.json'), { chats: { 'chat-2': 102 }, deleted: { 'chat-1': 103, 'never-seen': 104 } });
  r = await call(storage, 'POST', '/batch', { account: account(), body: { put: [{ id: 'chat-1', title: 'Back' }] } });      // a chat that comes back is no longer thrown away
  assert.deepEqual(files.disk.get('/users/ann/index.json'), { chats: { 'chat-2': 102, 'chat-1': 105 }, deleted: { 'never-seen': 104 } });
});

test('POST /batch tells of every chat that is deleted, for what has to go with it', async () => {
  const told = [], clock = fakeClock(1000), files = fakeFiles(); let rev = 100;
  const storage = createStorage({ files, nextRev: () => ++rev, lastRev: () => rev, now: clock.now, chatDeleted: (a, id) => told.push([a.dir, id]) });
  await call(storage, 'POST', '/batch', { account: fakeAccount(files), body: { put: [{ id: 'chat-1' }, { id: 'chat-2' }, { id: 'chat-3' }], del: ['chat-2'] } });
  assert.deepEqual(told, [['/users/ann', 'chat-2']]);                    // a chat that is stored or changed is not deleted
  await call(storage, 'POST', '/batch', { account: fakeAccount(files), body: { del: ['chat-1', 'never-seen', null, 'a/b', 12345] } });
  assert.deepEqual(told, [['/users/ann', 'chat-2'], ['/users/ann', 'chat-1'], ['/users/ann', 'never-seen']]);      // only what can be the id of a chat
});

test('POST /batch: put and del in one request, puts first', async () => {
  const { files, storage, account } = setup();
  const r = await call(storage, 'POST', '/batch', { account: account(), body: { put: [{ id: 'chat-1' }], del: ['chat-1'] } });
  assert.deepEqual(r.body, { revs: { 'chat-1': 102 }, now: 102 });
  assert.deepEqual(files.disk.get('/users/ann/index.json'), { chats: {}, deleted: { 'chat-1': 102 } });
});

test('POST /batch skips what has no usable id and still answers', async () => {
  const { files, storage, account } = setup();
  const r = await call(storage, 'POST', '/batch', { account: account(), body: { put: [null, {}, { id: 'abc' }, { id: '../../etc/passwd' }, { id: 'x'.repeat(65) }, { id: 'good-id' }], del: [null, '', 'a/b', '..'] } });
  assert.deepEqual(r.body, { revs: { 'good-id': 101 }, now: 101 });
  assert.deepEqual([...files.disk.keys()].sort(), ['/users/ann/chats/good-id.json', '/users/ann/index.json']);
});

test('POST /batch: an id that is no text is no id, also when it would read as one', async () => {
  const { files, storage, account } = setup();
  const r = await call(storage, 'POST', '/batch', { account: account(), body: { put: [{ id: 12345 }, { id: ['abcd'] }, { id: { toString: 'x' } }, { id: true }, 'text', 7, { id: 'good-id' }], del: [12345, ['good-id'], {}, true] } });
  assert.deepEqual(r.body, { revs: { 'good-id': 101 }, now: 101 });
  assert.deepEqual([...files.disk.keys()].sort(), ['/users/ann/chats/good-id.json', '/users/ann/index.json']);
  assert.deepEqual(files.disk.get('/users/ann/index.json'), { chats: { 'good-id': 101 }, deleted: {} });
});

test('POST /batch with nothing in it saves the index as it is', async () => {
  const { files, storage, account } = setup();
  for (const body of [{}, { put: 'no list', del: { no: 'list' } }]) {
    const r = await call(storage, 'POST', '/batch', { account: account(), body });
    assert.deepEqual(r.body, { revs: {}, now: 100 });
  }
  assert.deepEqual(files.disk.get('/users/ann/index.json'), { chats: {}, deleted: {} });
});

test('GET /sync gives everything to a device that has nothing yet', async () => {
  const { storage, account, clock } = setup();
  await call(storage, 'PUT', '/settings', { account: account(), body: { data: { theme: 'dark' } } });      // 101
  await call(storage, 'POST', '/batch', { account: account(), body: { put: [{ id: 'chat-1' }, { id: 'chat-2' }] } });      // 102, 103
  await call(storage, 'POST', '/batch', { account: account(), body: { del: ['chat-2'] } });      // 104
  clock.set(5000);
  const r = await call(storage, 'GET', '/sync', { account: account() });
  assert.equal(r.status, 200);
  assert.deepEqual(r.body, { now: 5000, chats: [{ rev: 102, data: { id: 'chat-1' } }], deleted: ['chat-2'], settings: { rev: 101, data: { theme: 'dark' } } });
  assert.equal(r.bodyReads, 0);
});

test('GET /sync gives only what changed after the number the device saw last', async () => {
  const { storage, account } = setup();
  await call(storage, 'PUT', '/settings', { account: account(), body: { data: 1 } });      // 101
  await call(storage, 'PUT', '/projects', { account: account(), body: { data: 2 } });      // 102
  await call(storage, 'POST', '/batch', { account: account(), body: { put: [{ id: 'chat-1' }, { id: 'chat-2' }] } });      // 103, 104
  await call(storage, 'POST', '/batch', { account: account(), body: { del: ['chat-0'] } });      // 105
  const sync = async since => (await call(storage, 'GET', '/sync', { account: account(), query: 'since=' + since })).body;
  assert.deepEqual(await sync(101), { now: 1000, chats: [{ rev: 103, data: { id: 'chat-1' } }, { rev: 104, data: { id: 'chat-2' } }], deleted: ['chat-0'], projects: { rev: 102, data: 2 } });
  assert.deepEqual(await sync(103), { now: 1000, chats: [{ rev: 104, data: { id: 'chat-2' } }], deleted: ['chat-0'] });
  assert.deepEqual(await sync(105), { now: 1000, chats: [], deleted: [] });
});

test('GET /sync: "now" is the last revision number when that is ahead of the clock', async () => {
  const { storage, account, clock } = setup();
  clock.set(50);
  assert.equal((await call(storage, 'GET', '/sync', { account: account() })).body.now, 100);
  clock.set(101);
  assert.equal((await call(storage, 'GET', '/sync', { account: account() })).body.now, 101);
});

test('GET /sync: a "since" that is not a number counts as 0', async () => {
  const { storage, account } = setup();
  await call(storage, 'POST', '/batch', { account: account(), body: { put: [{ id: 'chat-1' }] } });
  for (const since of ['abc', '-5', '', 'NaN']) assert.equal((await call(storage, 'GET', '/sync', { account: account(), query: 'since=' + since })).body.chats.length, 1, since);
});

test('GET /sync skips a chat that is in the index but whose record is gone', async () => {
  const { files, storage, account } = setup();
  await call(storage, 'POST', '/batch', { account: account(), body: { put: [{ id: 'chat-1' }, { id: 'chat-2' }] } });
  files.disk.delete('/users/ann/chats/chat-1.json');
  assert.deepEqual((await call(storage, 'GET', '/sync', { account: account() })).body.chats, [{ rev: 102, data: { id: 'chat-2' } }]);
});

test('POST /batch: two uploads that overlap both stay in the index, though each opened the account before the other\'s body came (index-race)', async () => {
  const { files, storage } = setup();
  await call(storage, 'POST', '/batch', { account: fakeAccount(files), body: { put: [{ id: 'chat-old' }] } });      // 101
  const batch = storage.routes.find(([m, p]) => m === 'POST' && p === '/batch')[2], answers = [];
  const slowBody = () => { let send; const body = new Promise(r => (send = r)); return { body: () => body, send }; };
  const upload = (laptop) => batch({ account: fakeAccount(files), body: laptop.body, reply: (status, b) => answers.push([status, b]) });
  // as app.js does: the account is opened when the request comes in, and the route then waits for the body
  const laptop = slowBody(), phone = slowBody(), first = upload(laptop), second = upload(phone);
  phone.send({ put: [{ id: 'chat-of-the-phone' }], del: ['chat-old'] }); await second;      // 102, 103
  laptop.send({ put: [{ id: 'chat-of-the-laptop' }] }); await first;      // 104
  assert.deepEqual(answers.map(([s, b]) => [s, b.revs]), [[200, { 'chat-of-the-phone': 102, 'chat-old': 103 }], [200, { 'chat-of-the-laptop': 104 }]]);
  assert.deepEqual(files.disk.get('/users/ann/index.json'), { chats: { 'chat-of-the-phone': 102, 'chat-of-the-laptop': 104 }, deleted: { 'chat-old': 103 } });
});
