'use strict';
// Keeping the devices of a user the same (lib/storage.js): /sync, /settings, /projects and /batch, on records kept in
// memory. Every change goes through the account's change (accounts.change, here fakeChange): the records are written
// as heads (SYNC-DESIGN 3.1) under the account's own revisions (sync-rules nextRev: one more than the last, never below
// the clock), a deleted chat goes to the trash, and the index is written last. The clock stands at 1000 unless a test
// moves it, so a first revision is 1000 and the next ones count up from there.
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const createStorage = require('../../lib/storage');
const R = require('../../lib/sync-rules');
const { fakeClock, fakeFiles, fakeAccount, call } = require('./fakes');

const ANN = '/users/ann', INDEX = ANN + '/index.json', chatAt = id => `${ANN}/chats/${id}.json`, trashAt = name => `${ANN}/trash/${name}.json`;
function setup(hooks = {}) {
  const clock = fakeClock(1000), files = fakeFiles();
  const storage = createStorage({ files, now: clock.now, ...hooks });
  return { clock, files, storage, account: () => fakeAccount(files) };
}
// Who an unlabelled request is: today's page, named by its browser and address (sync-rules writerTag).
const P0 = (ua = '', addr = '') => 'p0:' + crypto.createHash('sha256').update(`${ua} ${addr}`).digest('hex').slice(0, 12);
// The head of a version as 3.1 has it, data the last key.
const head = (rev, data, { by = P0(), k = '', hist = [], shas = [R.sha(data)], at = 1000 } = {}) => ({ rev, by, wid: '', k, hist, shas, at, data });

test('PUT /settings and /projects keep the record whole, as a head under the next revision of the account', async () => {
  const { files, storage, account } = setup();
  let r = await call(storage, 'PUT', '/settings', { account: account(), body: { data: { theme: 'dark' } } });
  assert.equal(r.status, 200); assert.deepEqual(r.body, { rev: 1000 });
  assert.deepEqual(files.disk.get(ANN + '/settings.json'), head(1000, { theme: 'dark' }));
  assert.deepEqual(Object.keys(files.disk.get(ANN + '/settings.json')), ['rev', 'by', 'wid', 'k', 'hist', 'shas', 'at', 'data']);
  r = await call(storage, 'PUT', '/projects', { account: account(), body: { data: [] } });
  assert.deepEqual(r.body, { rev: 1001 }); assert.deepEqual(files.disk.get(ANN + '/projects.json'), head(1001, []));
  r = await call(storage, 'PUT', '/settings', { account: account(), body: { data: null } });      // null is something, too
  assert.deepEqual(files.disk.get(ANN + '/settings.json'), head(1002, null, { hist: [[1000, '']], shas: [R.sha(null), R.sha({ theme: 'dark' })] }));
  assert.deepEqual(files.disk.get(INDEX), { chats: {}, deleted: {}, rev: 1002 }, 'the counter of the account is in its index');
});

test('PUT /settings tells of every save of the settings, once they are written; PUT /projects does not', async () => {
  const told = [], clock = fakeClock(1000), files = fakeFiles();
  const storage = createStorage({ files, now: clock.now, settingsSaved: (a, data) => told.push([a.dir, data, files.disk.get(ANN + '/settings.json').rev]) });
  await call(storage, 'PUT', '/settings', { account: fakeAccount(files), body: { data: { lock: { salt: 'x' }, sealed: 'v1:rest' } } });
  await call(storage, 'PUT', '/projects', { account: fakeAccount(files), body: { data: [] } });
  await call(storage, 'PUT', '/settings', { account: fakeAccount(files), body: { data: null } });
  await call(storage, 'PUT', '/settings', { account: fakeAccount(files), body: { other: 1 } });      // refused: nothing was saved
  assert.deepEqual(told, [[ANN, { lock: { salt: 'x' }, sealed: 'v1:rest' }, 1000], [ANN, null, 1002]]);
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

test('POST /batch saves chats as heads under the revisions of the account, and moves the ones that are thrown away to the trash', async () => {
  const { files, storage, account } = setup();
  let r = await call(storage, 'POST', '/batch', { account: account(), body: { put: [{ id: 'chat-1', title: 'One' }, { id: 'chat-2', title: 'Two' }] } });
  assert.equal(r.status, 200); assert.deepEqual(r.body, { revs: { 'chat-1': 1000, 'chat-2': 1001 }, now: 1001 });
  const one = head(1000, { id: 'chat-1', title: 'One' });
  assert.deepEqual(files.disk.get(chatAt('chat-1')), one);
  assert.deepEqual(files.disk.get(INDEX), { rev: 1001, chats: { 'chat-1': 1000, 'chat-2': 1001 }, deleted: {} });
  r = await call(storage, 'POST', '/batch', { account: account(), body: { del: ['chat-1', 'never-seen'] } });
  assert.deepEqual(r.body, { revs: { 'chat-1': 1002, 'never-seen': 1003 }, now: 1003 });
  assert.equal(files.disk.has(chatAt('chat-1')), false);
  assert.deepEqual(files.disk.get(trashAt('chat-1@1000')), { at: 1000, by: P0(), rec: one }, 'the record whole, named by the version that was deleted');
  assert.deepEqual([...files.disk.keys()].filter(f => f.includes('/trash/')), [trashAt('chat-1@1000')], 'what the server never had leaves nothing in the trash');
  assert.deepEqual(files.disk.get(INDEX), { rev: 1003, chats: { 'chat-2': 1001 }, deleted: { 'chat-1': 1002, 'never-seen': 1003 } });
  r = await call(storage, 'POST', '/batch', { account: account(), body: { put: [{ id: 'chat-1', title: 'Back' }] } });      // a chat that comes back is no longer thrown away
  assert.deepEqual(files.disk.get(INDEX), { rev: 1004, chats: { 'chat-2': 1001, 'chat-1': 1004 }, deleted: { 'never-seen': 1003 } });
  assert.deepEqual(files.disk.get(chatAt('chat-1')).hist, [[1002, '']], 'it goes on from its delete');
  assert.ok(files.disk.has(trashAt('chat-1@1000')), 'and the trash keeps what was deleted');
});

test('POST /batch writes in one change: the records first, then the moves to the trash, the index last, each durably', async () => {
  const { files, storage, account } = setup();
  await call(storage, 'POST', '/batch', { account: account(), body: { put: [{ id: 'chat-2' }] } });      // 1000
  files.log.length = 0;
  await call(storage, 'POST', '/batch', { account: account(), body: { del: ['chat-2'], put: [{ id: 'chat-1' }] } });
  assert.deepEqual(files.log, [['write', chatAt('chat-1')], ['write', trashAt('chat-2@1000')], ['remove', chatAt('chat-2')], ['write', INDEX]]);
});

test('POST /batch: a chat put twice in one request has the first of the two as its version before', async () => {
  const { files, storage, account } = setup();
  const a = { id: 'chat-1', title: 'a' }, b = { id: 'chat-1', title: 'b' };
  const r = await call(storage, 'POST', '/batch', { account: account(), body: { put: [a, b] } });
  assert.deepEqual(r.body, { revs: { 'chat-1': 1001 }, now: 1001 });
  assert.deepEqual(files.disk.get(chatAt('chat-1')), head(1001, b, { hist: [[1000, '']], shas: [R.sha(b), R.sha(a)] }));
});

test('a record grows a history: the revisions before it, and the shas of its versions (3.1 headOf)', async () => {
  const { files, storage, account } = setup();
  const v = n => ({ id: 'chat-1', n });
  for (let n = 1; n <= 3; n++) await call(storage, 'POST', '/batch', { account: account(), body: { put: [v(n)] } });
  assert.deepEqual(files.disk.get(chatAt('chat-1')), head(1002, v(3), { hist: [[1001, ''], [1000, '']], shas: [R.sha(v(3)), R.sha(v(2)), R.sha(v(1))] }));
  // a record of the version before Release 1 ({rev, data}) counts as a head without a history
  files.disk.set(chatAt('chat-old'), { rev: 900, data: v(0) }); files.disk.set(INDEX, { ...files.disk.get(INDEX), chats: { ...files.disk.get(INDEX).chats, 'chat-old': 900 } });
  await call(storage, 'POST', '/batch', { account: account(), body: { put: [{ id: 'chat-old', n: 1 }] } });
  assert.deepEqual(files.disk.get(chatAt('chat-old')), head(1003, { id: 'chat-old', n: 1 }, { hist: [[900, '']] }));
});

test('POST /batch tells of every chat that is deleted once the change is written, and of none when the disk refuses it', async () => {
  const told = [], clock = fakeClock(1000), files = fakeFiles();
  const storage = createStorage({ files, now: clock.now, chatDeleted: (a, id) => told.push([a.dir, id, files.disk.get(INDEX).deleted[id]]) });
  await call(storage, 'POST', '/batch', { account: fakeAccount(files), body: { put: [{ id: 'chat-1' }, { id: 'chat-2' }, { id: 'chat-3' }], del: ['chat-2'] } });
  assert.deepEqual(told, [[ANN, 'chat-2', 1003]]);                    // a chat that is stored or changed is not deleted; told once its tombstone is written
  await call(storage, 'POST', '/batch', { account: fakeAccount(files), body: { del: ['chat-1', 'never-seen', null, 'a/b', 12345] } });
  assert.deepEqual(told, [[ANN, 'chat-2', 1003], [ANN, 'chat-1', 1004], [ANN, 'never-seen', 1005]]);      // only what can be the id of a chat
  const write = files.writeJsonDurable;
  files.writeJsonDurable = (f, v) => { if (f === INDEX) throw Object.assign(new Error('ENOSPC: no space left on device'), { code: 'ENOSPC' }); return write(f, v); };
  await assert.rejects(call(storage, 'POST', '/batch', { account: fakeAccount(files), body: { del: ['chat-3'] } }), /ENOSPC/);
  assert.equal(told.length, 3, 'a delete the index does not hold is not told');
});

test('PUT /settings does not tell of a save the disk refused', async () => {
  const told = [], clock = fakeClock(1000), files = fakeFiles();
  const storage = createStorage({ files, now: clock.now, settingsSaved: (a, data) => told.push(data) });
  files.writeJsonDurable = () => { throw Object.assign(new Error('EROFS: read-only file system'), { code: 'EROFS' }); };
  await assert.rejects(call(storage, 'PUT', '/settings', { account: fakeAccount(files), body: { data: { lock: { salt: 'x' } } } }), /EROFS/);
  assert.deepEqual(told, []);
});

test('who wrote a version: an unlabelled request is today\'s page, named by its browser and address; a labelled one is its tab (3.2 writerTag)', async () => {
  const { files, storage, account } = setup();
  await call(storage, 'POST', '/batch', { account: account(), ua: 'Firefox/140', addr: '203.0.113.5', body: { put: [{ id: 'chat-1' }, { id: 'chat-2' }] } });
  assert.equal(files.disk.get(chatAt('chat-1')).by, P0('Firefox/140', '203.0.113.5')); assert.match(P0('Firefox/140', '203.0.113.5'), /^p0:[0-9a-f]{12}$/);
  await call(storage, 'POST', '/batch', { account: account(), ua: 'Safari', addr: '198.51.100.7', body: { del: ['chat-2'] } });
  assert.equal(files.disk.get(trashAt('chat-2@1001')).by, P0('Safari', '198.51.100.7'), 'the trash keeps who deleted it');
  await call(storage, 'POST', '/batch', { account: account(), body: { pv: 1, tab: 'tab-1', put: [{ id: 'chat-1' }] } });
  assert.equal(files.disk.get(chatAt('chat-1')).by, 'p1:tab-1');
  await call(storage, 'POST', '/batch', { account: account(), query: 'pv=1&tab=tab-q', body: { put: [{ id: 'chat-1' }] } });
  assert.equal(files.disk.get(chatAt('chat-1')).by, 'p1:tab-q', 'a label and its tab may come in the query');
  await call(storage, 'PUT', '/settings', { account: account(), body: { pv: 1, tab: 'tab-2', data: {} } });
  await call(storage, 'PUT', '/projects', { account: account(), ua: 'Edge', body: { pv: '1', tab: 'tab-3', data: [] } });      // pv as text is no label
  assert.deepEqual([files.disk.get(ANN + '/settings.json').by, files.disk.get(ANN + '/projects.json').by], ['p1:tab-2', P0('Edge', '')]);
});

test('a labelled write needs the id of its tab: without one, or with one that is no id, it is refused and nothing is written (decision c)', async () => {
  const { files, storage, account } = setup();
  for (const tab of [undefined, '', 'a b', 'x'.repeat(65), 7, '../tab', 'tab.1']) {
    for (const [method, route, body] of [['POST', '/batch', { put: [{ id: 'chat-1' }], del: ['chat-2'] }], ['PUT', '/settings', { data: {} }], ['PUT', '/projects', { data: [] }]]) {
      const r = await call(storage, method, route, { account: account(), body: { pv: 1, tab, ...body } });
      assert.equal(r.status, 400, `${route} ${JSON.stringify(tab)}`); assert.deepEqual(r.body, { error: 'tab' });
    }
  }
  assert.equal(files.disk.size, 0);
  assert.equal((await call(storage, 'POST', '/batch', { account: account(), body: { pv: 1, tab: 'A-z_0'.repeat(12) + 'abcd', put: [{ id: 'chat-1' }] } })).status, 200, '64 characters is an id');
});

test('a sealed chat or projects without k are kept with the lock they came under (3.1 kOf)', async () => {
  const { files, storage, account } = setup();
  await call(storage, 'PUT', '/settings', { account: account(), body: { data: { lock: { salt: 'F', check: 'v1:ok' }, vault: 'v1:keys' } } });
  await call(storage, 'POST', '/batch', { account: account(), body: { put: [{ id: 'chat-1', updatedAt: 5, enc: 'v1:sealed' }, { id: 'chat-2', enc: 'v1:sealed', k: 'G' }, { id: 'chat-3', title: 'Readable' }] } });
  await call(storage, 'PUT', '/projects', { account: account(), body: { data: { enc: 'v1:sealed' } } });
  assert.deepEqual(['chat-1', 'chat-2', 'chat-3'].map(id => files.disk.get(chatAt(id)).k), ['F', 'G', '']);
  assert.equal(files.disk.get(ANN + '/projects.json').k, 'F'); assert.equal(files.disk.get(ANN + '/settings.json').k, '');
});

test('POST /batch: put and del in one request, puts first', async () => {
  const { files, storage, account } = setup();
  const r = await call(storage, 'POST', '/batch', { account: account(), body: { put: [{ id: 'chat-1' }], del: ['chat-1'] } });
  assert.deepEqual(r.body, { revs: { 'chat-1': 1001 }, now: 1001 });
  assert.deepEqual(files.disk.get(INDEX), { rev: 1001, chats: {}, deleted: { 'chat-1': 1001 } });
  assert.deepEqual(files.disk.get(trashAt('chat-1@1000')).rec, head(1000, { id: 'chat-1' }), 'the trash has what was put');
});

test('POST /batch skips what has no usable id and still answers', async () => {
  const { files, storage, account } = setup();
  const r = await call(storage, 'POST', '/batch', { account: account(), body: { put: [null, {}, { id: 'abc' }, { id: '../../etc/passwd' }, { id: 'x'.repeat(65) }, { id: 'good-id' }], del: [null, '', 'a/b', '..'] } });
  assert.deepEqual(r.body, { revs: { 'good-id': 1000 }, now: 1000 });
  assert.deepEqual([...files.disk.keys()].sort(), [chatAt('good-id'), INDEX]);
});

test('POST /batch: an id that is no text is no id, also when it would read as one', async () => {
  const { files, storage, account } = setup();
  const r = await call(storage, 'POST', '/batch', { account: account(), body: { put: [{ id: 12345 }, { id: ['abcd'] }, { id: { toString: 'x' } }, { id: true }, 'text', 7, { id: 'good-id' }], del: [12345, ['good-id'], {}, true] } });
  assert.deepEqual(r.body, { revs: { 'good-id': 1000 }, now: 1000 });
  assert.deepEqual([...files.disk.keys()].sort(), [chatAt('good-id'), INDEX]);
  assert.deepEqual(files.disk.get(INDEX), { rev: 1000, chats: { 'good-id': 1000 }, deleted: {} });
});

test('POST /batch: a chat named like a property of every object (constructor, __proto__) is kept, listed, pulled and deleted like any other', async () => {
  const { files, storage, account } = setup();
  const r = await call(storage, 'POST', '/batch', { account: account(), body: { put: [{ id: 'constructor' }, { id: '__proto__' }, { id: 'toString' }] } });
  assert.deepEqual(JSON.parse(JSON.stringify(r.body.revs)), { constructor: 1000, ['__proto__']: 1001, toString: 1002 });
  assert.deepEqual(Object.keys(files.disk.get(INDEX).chats), ['constructor', '__proto__', 'toString']);
  const s = await call(storage, 'GET', '/sync', { account: account() });
  assert.deepEqual(s.body.chats.map(c => c.data.id), ['constructor', '__proto__', 'toString']);
  await call(storage, 'POST', '/batch', { account: account(), body: { del: ['__proto__', 'hasOwnProperty'] } });
  assert.deepEqual(Object.keys(files.disk.get(INDEX).chats), ['constructor', 'toString']); assert.deepEqual(Object.keys(files.disk.get(INDEX).deleted), ['__proto__', 'hasOwnProperty']);
  assert.ok(files.disk.has(trashAt('__proto__@1001')));
  assert.deepEqual((await call(storage, 'GET', '/sync', { account: account(), query: 'since=1002' })).body.deleted, ['__proto__', 'hasOwnProperty']);
});

test('POST /batch with nothing in it writes nothing, and says the revision of the account', async () => {
  const { files, storage, account } = setup();
  for (const body of [{}, { put: 'no list', del: { no: 'list' } }]) {
    const r = await call(storage, 'POST', '/batch', { account: account(), body });
    assert.deepEqual(r.body, { revs: {}, now: 0 });
  }
  assert.equal(files.disk.size, 0);
  files.disk.set(INDEX, { rev: 4321, chats: {}, deleted: {} });
  assert.deepEqual((await call(storage, 'POST', '/batch', { account: account(), body: {} })).body, { revs: {}, now: 4321 });
});

test('GET /sync gives everything to a device that has nothing yet, the heads cut down to rev and data', async () => {
  const { storage, account, clock } = setup();
  await call(storage, 'PUT', '/settings', { account: account(), body: { data: { theme: 'dark' } } });      // 1000
  await call(storage, 'POST', '/batch', { account: account(), body: { put: [{ id: 'chat-1' }, { id: 'chat-2' }] } });      // 1001, 1002
  await call(storage, 'POST', '/batch', { account: account(), body: { del: ['chat-2'] } });      // 1003
  clock.set(5000);
  const r = await call(storage, 'GET', '/sync', { account: account() });
  assert.equal(r.status, 200);
  assert.deepEqual(r.body, { now: 1003, chats: [{ rev: 1001, data: { id: 'chat-1' } }], deleted: ['chat-2'], settings: { rev: 1000, data: { theme: 'dark' } } });
  assert.equal(r.bodyReads, 0);
});

test('GET /sync gives only what changed after the number the device saw last', async () => {
  const { storage, account } = setup();
  await call(storage, 'PUT', '/settings', { account: account(), body: { data: 1 } });      // 1000
  await call(storage, 'PUT', '/projects', { account: account(), body: { data: 2 } });      // 1001
  await call(storage, 'POST', '/batch', { account: account(), body: { put: [{ id: 'chat-1' }, { id: 'chat-2' }] } });      // 1002, 1003
  await call(storage, 'POST', '/batch', { account: account(), body: { del: ['chat-0'] } });      // 1004
  const sync = async since => (await call(storage, 'GET', '/sync', { account: account(), query: 'since=' + since })).body;
  assert.deepEqual(await sync(1000), { now: 1004, chats: [{ rev: 1002, data: { id: 'chat-1' } }, { rev: 1003, data: { id: 'chat-2' } }], deleted: ['chat-0'], projects: { rev: 1001, data: 2 } });
  assert.deepEqual(await sync(1002), { now: 1004, chats: [{ rev: 1003, data: { id: 'chat-2' } }], deleted: ['chat-0'] });
  assert.deepEqual(await sync(1004), { now: 1004, chats: [], deleted: [] });
});

test('GET /sync: "now" is the revision of the account, never a reading of the clock, so a change in the same millisecond comes in the next sync (index-race)', async () => {
  const { storage, account, clock } = setup();
  const sync = async since => (await call(storage, 'GET', '/sync', { account: account(), query: 'since=' + since })).body;
  assert.equal((await sync(0)).now, 0, 'an account without revisions');
  await call(storage, 'POST', '/batch', { account: account(), body: { put: [{ id: 'chat-1' }] } });      // 1000: the clock stands still
  const first = await sync(0);
  assert.equal(first.now, 1000);
  await call(storage, 'POST', '/batch', { account: account(), body: { put: [{ id: 'chat-2' }] } });      // 1001, in the same millisecond
  assert.deepEqual((await sync(first.now)).chats.map(c => c.data.id), ['chat-2']);
  clock.set(50);                                                                                           // the clock went back
  await call(storage, 'PUT', '/settings', { account: account(), body: { data: 1 } });                     // 1002
  assert.deepEqual(await sync(1001), { now: 1002, chats: [], deleted: [], settings: { rev: 1002, data: 1 } });
});

test('GET /sync: an index without its counter (a folder the repair could not put right) answers the highest revision it holds', async () => {
  const { files, storage, account } = setup();
  files.disk.set(INDEX, { chats: { 'chat-1': 900 }, deleted: { 'chat-2': 950 } });
  files.disk.set(chatAt('chat-1'), { rev: 900, data: { id: 'chat-1' } }); files.disk.set(ANN + '/settings.json', { rev: 970, data: {} });
  assert.equal((await call(storage, 'GET', '/sync', { account: account() })).body.now, 970);
});

test('GET /sync: a "since" that is not a number counts as 0', async () => {
  const { storage, account } = setup();
  await call(storage, 'POST', '/batch', { account: account(), body: { put: [{ id: 'chat-1' }] } });
  for (const since of ['abc', '-5', '', 'NaN']) assert.equal((await call(storage, 'GET', '/sync', { account: account(), query: 'since=' + since })).body.chats.length, 1, since);
});

test('GET /sync skips a chat that is in the index but whose record is gone', async () => {
  const { files, storage, account } = setup();
  await call(storage, 'POST', '/batch', { account: account(), body: { put: [{ id: 'chat-1' }, { id: 'chat-2' }] } });
  files.disk.delete(chatAt('chat-1'));
  assert.deepEqual((await call(storage, 'GET', '/sync', { account: account() })).body.chats, [{ rev: 1001, data: { id: 'chat-2' } }]);
});

test('a tombstone is kept for good: every pull after more writes still has it, and so has the index (3.1)', async () => {
  const { files, storage, account } = setup();
  await call(storage, 'POST', '/batch', { account: account(), body: { put: [{ id: 'chat-1' }] } });
  const d = (await call(storage, 'POST', '/batch', { account: account(), body: { del: ['chat-1'] } })).body.revs['chat-1'];
  for (let i = 0; i < 3; i++) await call(storage, 'POST', '/batch', { account: account(), body: { put: [{ id: 'chat-x' + i }] } });
  await call(storage, 'PUT', '/settings', { account: account(), body: { data: {} } });
  assert.deepEqual((await call(storage, 'GET', '/sync', { account: account() })).body.deleted, ['chat-1']);
  assert.deepEqual(files.disk.get(INDEX).deleted, { 'chat-1': d });
});

test('POST /batch: two uploads that overlap both stay in the index, though each opened the account before the other\'s body came (index-race)', async () => {
  const { files, storage } = setup();
  await call(storage, 'POST', '/batch', { account: fakeAccount(files), body: { put: [{ id: 'chat-old' }] } });      // 1000
  const batch = storage.routes.find(([m, p]) => m === 'POST' && p === '/batch')[2], answers = [];
  const slowBody = () => { let send; const body = new Promise(r => (send = r)); return { body: () => body, send }; };
  const upload = (laptop) => batch({ account: fakeAccount(files), query: new URLSearchParams(), ua: '', addr: '', body: laptop.body, reply: (status, b) => answers.push([status, b]) });
  // as app.js does: the account is opened when the request comes in, and the route then waits for the body
  const laptop = slowBody(), phone = slowBody(), first = upload(laptop), second = upload(phone);
  phone.send({ put: [{ id: 'chat-of-the-phone' }], del: ['chat-old'] }); await second;      // 1001, 1002
  laptop.send({ put: [{ id: 'chat-of-the-laptop' }] }); await first;      // 1003
  assert.deepEqual(answers.map(([s, b]) => [s, b.revs]), [[200, { 'chat-of-the-phone': 1001, 'chat-old': 1002 }], [200, { 'chat-of-the-laptop': 1003 }]]);
  assert.deepEqual(files.disk.get(INDEX), { rev: 1003, chats: { 'chat-of-the-phone': 1001, 'chat-of-the-laptop': 1003 }, deleted: { 'chat-old': 1002 } });
});
