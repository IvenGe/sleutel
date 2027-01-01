'use strict';
// The files a person keeps on the server, per account and per chat (lib/chat-files.js): the seven routes under
// /files, settle (the files of one chat that are due go, decided from the state of the chat) and the sweep. The
// disk is the file store in memory (fakes.js fakeStore), the accounts are fake accounts, the clock is a fake one.
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const { PassThrough } = require('stream');
const createChatFiles = require('../../lib/chat-files');
const { fakeClock, fakeFiles, fakeAccount, fakeRes, call, fakeStore } = require('./fakes');

const MB = 1024 * 1024, DAY = 86400e3, HOUR = 3600e3, K = 65536;
const FID = 'Fid0000000000000000001', FID2 = 'Fid0000000000000000002', FID3 = 'Fid0000000000000000003';
const sha = b => crypto.createHash('sha256').update(b).digest('hex');
const bytes = (n, seed = 1) => { const b = Buffer.alloc(n); for (let i = 0; i < n; i++) b[i] = (i * 13 + seed) & 255; return b; };
const tick = () => new Promise(r => setImmediate(r));

function setup({ limits = {}, free } = {}) {
  const clock = fakeClock(), files = fakeFiles(), logged = [], deferred = [];
  const store = fakeStore({ now: clock.now, free: free || (() => Infinity) });
  const lim = { maxFile: 256 * MB, part: 8 * MB, quota: 2048 * MB, minFree: 0, graceMs: 7 * DAY, ...limits };
  const dirs = ['/users/ann', '/users/bob'];
  const cf = createChatFiles({ store, files, accountAt: dir => fakeAccount(files, dir), dirs: () => dirs, limits: lim, now: clock.now,
    log: (...a) => logged.push(a.join(' ')), defer: fn => deferred.push(fn) });
  const ann = fakeAccount(files, '/users/ann'), bob = fakeAccount(files, '/users/bob');
  const ask = (method, p, opts = {}) => call(cf, method, p, { account: ann, ...opts });
  // A part as the page sends it; open: the request stays open until the test ends it.
  const partReq = (body, headers = {}, { open = false } = {}) => {
    const req = new PassThrough();
    req.headers = { 'content-type': 'application/octet-stream', 'x-sleutel': '1', 'x-sha256': sha(body), 'content-length': String(body.length), ...headers };
    if (!open) req.end(body);
    return req;
  };
  const put = (chat, fid, n, body, opts) => ask('PUT', `/files/${chat}/${fid}/${n}`, { req: partReq(body), ...opts });
  const create = (chat, fid, size, part, opts) => ask('PUT', `/files/${chat}/${fid}`, { body: { size, part }, ...opts });
  // A whole file: create, every part, done.
  async function whole(chat, fid, data, part = K, opts = {}) {
    assert.equal((await create(chat, fid, data.length, part, opts)).status, 201);
    for (let n = 0; n * part < data.length; n++) assert.equal((await put(chat, fid, n, data.subarray(n * part, (n + 1) * part), opts)).status, 200);
    const d = await ask('POST', `/files/${chat}/${fid}/done`, opts);
    assert.equal(d.status, 200, JSON.stringify(d.body));
    return d.body;
  }
  const runDeferred = () => { while (deferred.length) deferred.shift()(); };
  return { clock, files, store, cf, ann, bob, ask, partReq, put, create, whole, logged, deferred, runDeferred, lim };
}

test('with FILES_QUOTA_MB=0 the store is off: there are no routes at all', () => {
  const { store, files } = setup();
  const off = createChatFiles({ store, files, accountAt: () => ({ idx: {} }), dirs: () => [], limits: { maxFile: MB, part: MB, quota: 0, minFree: 0, graceMs: 0 }, now: () => 0 });
  assert.deepEqual(off.routes, []);
  for (const fn of ['chatDeleted', 'settle', 'sweep']) assert.equal(typeof off[fn], 'function');
});

test('the seven routes, and only the part takes bytes; a path that fits none is no route', async () => {
  const { cf, ask } = setup();
  assert.deepEqual(cf.routes.map(r => [r[0], String(r[1]), r[3] || null]), [
    ['GET', '/files', null],
    ['PUT', '/^\\/files\\/([A-Za-z0-9_-]{4,64})\\/([A-Za-z0-9_-]{16,64})$/', null],
    ['PUT', '/^\\/files\\/([A-Za-z0-9_-]{4,64})\\/([A-Za-z0-9_-]{16,64})\\/(0|[1-9][0-9]{0,3})$/', { bytes: true }],
    ['POST', '/^\\/files\\/([A-Za-z0-9_-]{4,64})\\/([A-Za-z0-9_-]{16,64})\\/done$/', null],
    ['GET', '/^\\/files\\/([A-Za-z0-9_-]{4,64})\\/([A-Za-z0-9_-]{16,64})$/', null],
    ['DELETE', '/^\\/files\\/([A-Za-z0-9_-]{4,64})\\/([A-Za-z0-9_-]{16,64})$/', null],
    ['DELETE', '/^\\/files\\/([A-Za-z0-9_-]{4,64})$/', null]]);
  for (const [method, p] of [['GET', '/files/'], ['GET', '/files/abc/' + FID], ['GET', '/files/chat-1/' + FID.slice(0, 15)], ['GET', '/files/chat-1/' + FID + '/x'], ['PUT', '/files/chat-1/' + FID + '/00'],
    ['PUT', '/files/chat-1/' + FID + '/10000'], ['PUT', '/files/chat-1/' + FID + '/done'], ['POST', '/files/chat-1/' + FID], ['GET', '/files/chat%2D1/' + FID], ['GET', '/files/chat-1/' + FID + '%2E'],
    ['DELETE', '/files/chat.1'], ['GET', '/files/chat-1'], ['PUT', '/files'], ['DELETE', '/files']])
    assert.equal((await ask(method, p)).found, false, method + ' ' + p);
});

test('create: 201 for a new upload, 200 the same when asked again (have, its time refreshed), 409 for another size or part', async t => {
  const { ask, create, put, store, clock, ann } = setup();
  const a = await create('chat-1', FID, 3 * K + 5, K, { body: { size: 3 * K + 5, part: K, name: 'kept nowhere' } });
  assert.equal(a.status, 201); assert.deepEqual(a.body, { chat: 'chat-1', fid: FID, size: 3 * K + 5, part: K, parts: 4, have: [], done: 0 });
  const t0 = clock.now(), up = store.where(ann.dir, 'chat-1', FID).up;
  assert.deepEqual(store.readMeta(up), { v: 1, chat: 'chat-1', fid: FID, size: 3 * K + 5, part: K, parts: 4, made: t0, at: t0, done: 0 });
  await put('chat-1', FID, 2, bytes(K)); await put('chat-1', FID, 0, bytes(K));
  clock.tick(HOUR);
  const again = await create('chat-1', FID, 3 * K + 5, K);
  assert.equal(again.status, 200); assert.deepEqual(again.body, { chat: 'chat-1', fid: FID, size: 3 * K + 5, part: K, parts: 4, have: [0, 2], done: 0 });
  assert.equal(store.readMeta(up).at, t0 + HOUR); assert.equal(store.readMeta(up).made, t0);
  assert.deepEqual((await create('chat-1', FID, 3 * K + 6, K)).body, { error: 'exists', size: 3 * K + 5, part: K, done: 0 });
  assert.equal((await create('chat-1', FID, 3 * K + 5, 2 * K)).status, 409);
  assert.equal((await create('chat-2', FID, 10, K)).status, 201, 'the same fid in another chat is another file');
  for (const [b, status, body] of [[{ size: 0, part: K }, 400, { error: 'size' }], [{ size: '5', part: K }, 400, { error: 'size' }], [{ part: K }, 400, { error: 'size' }],
    [{ size: 256 * MB + 1, part: K * 128 }, 413, { error: 'too large', maxFile: 256 * MB }], [{ size: 10, part: K - 1 }, 400, { error: 'part', min: K, max: 8 * MB }],
    [{ size: 10, part: 8 * MB + 1 }, 400, { error: 'part', min: K, max: 8 * MB }]]) {
    const r = await ask('PUT', '/files/chat-3/' + FID, { body: b });
    assert.equal(r.status, status, JSON.stringify(b)); assert.deepEqual(r.body, body);
  }
  assert.equal(store.exists(store.where(ann.dir, 'chat-3', FID).up), false, 'a refused create writes nothing');
});

test('create after the file is done: 200 with every part and its done; another size: 409 with done', async () => {
  const { create, whole } = setup();
  const d = await whole('chat-1', FID, bytes(2 * K + 1));
  const r = await create('chat-1', FID, 2 * K + 1, K);
  assert.equal(r.status, 200); assert.deepEqual(r.body, { chat: 'chat-1', fid: FID, size: 2 * K + 1, part: K, parts: 3, have: [0, 1, 2], done: d.done });
  assert.deepEqual((await create('chat-1', FID, 5, K)).body, { error: 'exists', size: 2 * K + 1, part: K, done: d.done });
});

test('the quota, the count and the free disk are checked with the create in one step: two creates never pass the quota together', async () => {
  const s = setup({ limits: { quota: 10 * K, maxFile: 10 * K } });
  assert.equal((await s.create('chat-1', FID, 6 * K, K)).status, 201);
  const both = await Promise.all([s.create('chat-1', FID2, 3 * K, K), s.create('chat-2', FID3, 3 * K, K)]);
  assert.deepEqual(both.map(r => r.status).sort(), [201, 507]);
  assert.deepEqual(both.find(r => r.status === 507).body, { error: 'quota', used: 9 * K, quota: 10 * K });
  assert.equal((await s.create('chat-2', FID3, K, K)).status, 201, 'up to the quota exactly');
  assert.deepEqual((await s.create('chat-2', 'X'.repeat(16), 1, K)).body, { error: 'quota', used: 10 * K, quota: 10 * K });
  assert.equal((await s.ask('DELETE', '/files/chat-1/' + FID, { body: {} })).status, 200);
  assert.equal((await s.create('chat-2', 'X'.repeat(16), 1, K)).status, 201, 'a removed file gives its room back');

  const disk = setup({ limits: { minFree: 100 * K }, free: () => 105 * K });
  assert.equal((await disk.create('chat-1', FID, 5 * K, K)).status, 201);
  assert.deepEqual((await disk.create('chat-1', FID2, 5 * K + 1, K)).body, { error: 'disk' });
});

test('the count: 10000 files and uploads of an account at most', async () => {
  const s = setup();
  for (let i = 0; i < 10000; i++) s.store.makeUpload(`/users/ann/files/chat-${String(i % 50).padStart(4, '0')}/${'f'.repeat(10)}${String(i).padStart(6, '0')}.up`, { v: 1, size: 1, part: K, parts: 1, made: 1, at: 1, done: 0 });
  assert.deepEqual((await s.create('chat-1', FID, 1, K)).body, { error: 'count', max: 10000 });
  assert.equal((await s.create('chat-1', FID, 1, K, { account: s.bob })).status, 201, 'another account counts its own');
});

// Uploads of one byte laid straight into the store, as many as asked, spread over 30 chats (not through the routes:
// what is counted here is what a create reads).
function lay(s, n, dir = '/users/ann') {
  for (let i = 0; i < n; i++) s.store.makeUpload(`${dir}/files/chat-${String(i % 30).padStart(4, '0')}/${'f'.repeat(10)}${String(i).padStart(6, '0')}.up`,
    { v: 1, chat: 'chat', fid: 'f', size: 1, part: K, parts: 1, made: s.clock.now(), at: s.clock.now(), done: 0 });
}
// How often fn makes the store read a meta.json.
async function readsDuring(s, fn) {
  const real = s.store.readMeta;
  let reads = 0;
  s.store.readMeta = f => { reads++; return real(f); };
  try { return { result: await fn(), reads }; } finally { s.store.readMeta = real; }
}

test('a create reads what the account keeps once, then counts along: with 3000 files it costs what it costs with one', async () => {
  const s = setup({ limits: { quota: 1000 * K, maxFile: 1000 * K } });
  lay(s, 3000);
  const first = await readsDuring(s, () => s.create('chat-1', FID, K, K));
  assert.equal(first.result.status, 201); assert.ok(first.reads >= 3000, 'the first create of the account reads them all');
  const next = await readsDuring(s, () => s.create('chat-1', FID2, K, K));
  assert.equal(next.result.status, 201); assert.ok(next.reads < 10, `the next create read ${next.reads} metas`);
  const refused = await readsDuring(s, () => s.create('chat-1', FID3, 1000 * K, K));
  assert.deepEqual(refused.result.body, { error: 'quota', used: 3000 + 2 * K, quota: 1000 * K });
  assert.ok(refused.reads < 10, `a refused create read ${refused.reads} metas`);
});

test('what a create counts stays what is on the disk: after a create, a delete, a chat\'s delete, a settle, a sweep and a restart', async () => {
  const s = setup({ limits: { quota: 100 * K, maxFile: 100 * K, graceMs: 0 } });
  // What the account uses as a create sees it (the 507 of a create that can never fit tells it) and as GET /files reads it.
  const counted = async () => (await s.create('chat-x', 'Q'.repeat(16), 100 * K, K)).body.used;
  const onDisk = async () => (await s.ask('GET', '/files')).body.used;
  const same = async what => { const [c, d] = [await counted(), await onDisk()]; assert.equal(c, d, what); return d; };
  await s.whole('chat-1', FID, bytes(10)); await s.create('chat-1', FID2, 2 * K, K); await s.whole('chat-2', FID, bytes(20)); await s.create('chat-3', FID3, 3 * K, K);
  assert.equal(await same('after the creates'), 10 + 2 * K + 20 + 3 * K);
  await s.ask('DELETE', `/files/chat-1/${FID}`, { body: {} });
  assert.equal(await same('after a delete'), 2 * K + 20 + 3 * K);
  await s.ask('DELETE', '/files/chat-2', { body: {} });
  assert.equal(await same('after a chat\'s delete'), 2 * K + 3 * K);
  s.files.writeJson('/users/ann/index.json', { chats: {}, deleted: { 'chat-3': s.clock.now() } });
  s.cf.chatDeleted(s.ann, 'chat-3'); s.runDeferred();
  assert.equal(await same('after a settle'), 2 * K);
  await s.create('chat-4', FID, 4 * K, K);
  s.clock.tick(25 * HOUR); await s.cf.sweep();
  assert.equal((await s.ask('GET', '/files')).body.count, 0, 'the sweep took the unfinished uploads');
  await s.whole('chat-5', FID, bytes(30));
  assert.equal(await same('after a sweep'), 30);
  const again = createChatFiles({ store: s.store, files: s.files, accountAt: dir => fakeAccount(s.files, dir), dirs: () => ['/users/ann'], limits: s.lim, now: s.clock.now });
  assert.equal((await call(again, 'PUT', '/files/chat-x/' + 'Q'.repeat(16), { account: s.ann, body: { size: 100 * K, part: K } })).body.used, 30, 'after a restart');
});

test('GET /files lets other requests in while it reads the metas of many files', async () => {
  const s = setup();
  lay(s, 1200);
  let turns = 0, on = true;
  const spin = () => { if (on) { turns++; setImmediate(spin); } };
  setImmediate(spin);
  const r = await s.ask('GET', '/files');
  on = false;
  assert.equal(r.body.count, 1200); assert.equal(r.body.files.length, 1200); assert.equal(r.body.files[0].have, 0);
  assert.ok(turns >= 2, `other work had ${turns} turns while 1200 metas were read`);
});

test('a copy of a finished file for another chat (a branch): 201 with every part, the same bytes, and it outlives the chat it came from', async () => {
  const s = setup({ limits: { graceMs: 0 } }), data = bytes(3 * K + 9, 8);
  const d = await s.whole('chat-source', FID, data);
  const copy = (chat, fid, from, opts) => s.ask('PUT', `/files/${chat}/${fid}`, { body: { from }, ...opts });
  s.clock.tick(5000);
  const r = await copy('chat-branch', FID2, { chat: 'chat-source', fid: FID });
  assert.equal(r.status, 201);
  assert.deepEqual(r.body, { chat: 'chat-branch', fid: FID2, size: data.length, part: K, parts: 4, have: [0, 1, 2, 3], done: s.clock.now() });
  assert.notEqual(r.body.done, d.done);
  const again = await copy('chat-branch', FID2, { chat: 'chat-source', fid: FID });
  assert.equal(again.status, 200, 'asked again after a lost answer'); assert.deepEqual(again.body, r.body);
  assert.equal((await copy('chat-source', FID3, { chat: 'chat-source', fid: FID })).status, 201, 'a copy in the same chat under another fid');
  const l = (await s.ask('GET', '/files')).body;
  assert.equal(l.used, 3 * data.length, 'the quota counts every copy'); assert.equal(l.count, 3);
  const meta = s.store.readMeta(s.store.where(s.ann.dir, 'chat-branch', FID2).file);
  assert.deepEqual(meta, { v: 1, chat: 'chat-branch', fid: FID2, size: data.length, part: K, parts: 4, made: s.clock.now(), at: s.clock.now(), done: s.clock.now() });
  const res = fakeRes();
  await s.ask('GET', `/files/chat-branch/${FID2}`, { res, req: { headers: {} } });
  assert.equal(res.status, 200); assert.equal(res.text, data.toString('latin1'));
  // the chat it came from is deleted (no grace): its files go, the branch keeps its copy
  s.files.writeJson('/users/ann/index.json', { chats: { 'chat-branch': 1 }, deleted: { 'chat-source': s.clock.now() } });
  s.cf.chatDeleted(s.ann, 'chat-source'); s.runDeferred();
  assert.equal(s.store.exists(s.store.where(s.ann.dir, 'chat-source', FID).file), false);
  const after = fakeRes();
  await s.ask('GET', `/files/chat-branch/${FID2}`, { res: after, req: { headers: {} } });
  assert.equal(after.text, data.toString('latin1'));
  assert.equal((await s.create('chat-x', 'Q'.repeat(16), 256 * MB, 8 * MB)).status, 201, 'what the copy takes in the quota is counted along');
  assert.equal((await s.ask('GET', '/files')).body.used, data.length + 256 * MB);
});

test('a copy: 400 for a source that is no {chat, fid}, 404 for one that is no finished file of this account, 409 exists, 507 quota and count', async () => {
  const s = setup({ limits: { quota: 10 * K, maxFile: 10 * K } });
  const copy = (chat, fid, from, opts) => s.ask('PUT', `/files/${chat}/${fid}`, { body: { from, size: 'ignored' }, ...opts });
  await s.whole('chat-1', FID, bytes(4 * K));
  for (const from of [null, 'chat-1/' + FID, [], { chat: 'a.b', fid: FID }, { chat: 'chat-1', fid: 'short' }, { chat: 'chat-1' }, { fid: FID }])
    assert.deepEqual((await copy('chat-2', FID2, from)).body, { error: 'from' }, JSON.stringify(from));
  await s.create('chat-1', FID3, 2 * K, K);
  for (const from of [{ chat: 'chat-1', fid: FID2 }, { chat: 'chat-9', fid: FID }, { chat: 'chat-1', fid: FID3 }]) {
    const r = await copy('chat-2', FID2, from);
    assert.equal(r.status, 404, JSON.stringify(from)); assert.deepEqual(r.body, { error: 'from' });
  }
  assert.deepEqual((await copy('chat-2', FID2, { chat: 'chat-1', fid: FID }, { account: s.bob })).body, { error: 'from' }, 'another account\'s file is no source');
  assert.deepEqual((await copy('chat-1', FID3, { chat: 'chat-1', fid: FID })).body, { error: 'exists', size: 2 * K, part: K, done: 0 }, 'an upload under that fid');
  await s.whole('chat-2', FID, bytes(10));
  assert.deepEqual((await copy('chat-2', FID, { chat: 'chat-1', fid: FID })).body, { error: 'exists', size: 10, part: K, done: s.store.readMeta('/users/ann/files/chat-2/' + FID).done });
  assert.deepEqual((await copy('chat-3', FID, { chat: 'chat-1', fid: FID })).body, { error: 'quota', used: 6 * K + 10, quota: 10 * K });
  assert.equal(s.store.exists('/users/ann/files/chat-3/' + FID + '.up'), false);
  assert.equal(s.store.chats(s.ann.dir).includes('chat-3'), false, 'a refused copy writes nothing');

  const count = setup();
  lay(count, 9999);
  await count.whole('chat-1', FID, bytes(10));      // the 10000th
  assert.deepEqual((await count.ask('PUT', `/files/chat-2/${FID}`, { body: { from: { chat: 'chat-1', fid: FID } } })).body, { error: 'count', max: 10000 });
});

test('a copy takes no room on the disk: it goes while a create of one byte would not; a full disk while it is made is 507', async () => {
  // A finished file laid straight into the store (a create would meet the full disk).
  const finished = t => { const w = t.store.where('/users/ann', 'chat-1', FID), m = { v: 1, chat: 'chat-1', fid: FID, size: 10, part: K, parts: 1, made: 1, at: 1, done: 0 }; t.store.makeUpload(w.up, m); t.store.finish(w.up, w.file, { ...m, done: 1 }); };
  const s = setup({ limits: { minFree: 100 * K }, free: () => 100 * K });
  finished(s);
  assert.deepEqual((await s.create('chat-2', FID2, 1, K)).body, { error: 'disk' });
  assert.equal((await s.ask('PUT', `/files/chat-2/${FID2}`, { body: { from: { chat: 'chat-1', fid: FID } } })).status, 201);
  s.store.full = true;
  assert.deepEqual((await s.ask('PUT', `/files/chat-3/${FID2}`, { body: { from: { chat: 'chat-1', fid: FID } } })).body, { error: 'disk' });
  const low = setup({ limits: { minFree: 100 * K }, free: () => 100 * K - 1 });
  finished(low);
  assert.deepEqual((await low.ask('PUT', `/files/chat-2/${FID2}`, { body: { from: { chat: 'chat-1', fid: FID } } })).body, { error: 'disk' }, 'the disk keeps its minimum');
});

test('a part: 200 with what is left; refused parts are read to their end first and leave nothing', async () => {
  const s = setup(), { ask, create, put, partReq, store, ann } = s, up = store.where(ann.dir, 'chat-1', FID).up;
  assert.deepEqual((await put('chat-1', FID, 0, bytes(K))).body, { error: 'Not found' });
  await create('chat-1', FID, 2 * K + 7, K);
  assert.deepEqual((await put('chat-1', FID, 1, bytes(K))).body, { n: 1, left: 2 });
  const refused = async (n, req, status, body) => {
    const r = await ask('PUT', `/files/chat-1/${FID}/${n}`, { req });
    assert.equal(r.status, status, JSON.stringify(r.body)); assert.deepEqual(r.body, body);
    assert.equal(req.readableEnded, true, 'the body was read to its end');
  };
  await refused(3, partReq(bytes(7)), 400, { error: 'part' });
  await refused(0, partReq(bytes(K), { 'x-sha256': undefined }), 400, { error: 'sha' });
  await refused(0, partReq(bytes(K), { 'x-sha256': 'AB'.repeat(32) }), 400, { error: 'sha' });
  await refused(0, partReq(bytes(K), { 'x-sha256': sha(bytes(K, 2)) }), 400, { error: 'sha' });
  await refused(0, partReq(bytes(K), { 'content-length': String(K + 1) }), 400, { error: 'length', want: K });
  await refused(2, partReq(bytes(8)), 400, { error: 'length', want: 7 });
  await refused(2, partReq(bytes(6), { 'content-length': undefined, 'x-sha256': sha(bytes(7)) }), 400, { error: 'length', want: 7 });
  await refused(2, partReq(bytes(9), { 'content-length': undefined, 'x-sha256': sha(bytes(7)) }), 400, { error: 'length', want: 7 });
  store.full = true;
  await refused(2, partReq(bytes(7)), 507, { error: 'disk' });
  store.full = false;
  assert.deepEqual(store.present(up), [1]);
  assert.deepEqual((await put('chat-1', FID, 2, bytes(7))).body, { n: 2, left: 1 }, 'chunked, the last part');
  await put('chat-1', FID, 0, bytes(K));
  assert.equal((await ask('POST', `/files/chat-1/${FID}/done`)).status, 200);
  await refused(0, partReq(bytes(K)), 409, { error: 'done' });
});

test('a part with too little free disk: 507 before a byte is written', async () => {
  const s = setup({ limits: { minFree: 10 * K }, free: () => 10 * K + 100 });
  await s.create('chat-1', FID, 100, K);
  assert.equal((await s.put('chat-1', FID, 0, bytes(100))).status, 200, 'exactly enough');
  const t = setup({ limits: { minFree: 10 * K }, free: () => 10 * K + 99 });
  t.store.makeUpload(t.store.where('/users/ann', 'chat-1', FID).up, { v: 1, chat: 'chat-1', fid: FID, size: 100, part: K, parts: 1, made: 1, at: 1, done: 0 });
  assert.deepEqual((await t.put('chat-1', FID, 0, bytes(100))).body, { error: 'disk' });
});

test('an upload removed while a part comes in: 409 gone, and it is not made again', async () => {
  const { ask, create, partReq, store, ann } = setup(), up = store.where(ann.dir, 'chat-1', FID).up, body = bytes(K);
  await create('chat-1', FID, 2 * K, K);
  const req = partReq(body, {}, { open: true }), going = ask('PUT', `/files/chat-1/${FID}/0`, { req });
  req.write(body.subarray(0, 100)); await tick();
  store.remove(up);                                  // removed by hand, or with the account
  req.end(body.subarray(100));
  assert.deepEqual((await going).body, { error: 'gone' });
  assert.equal(store.exists(up), false);
});

test('a caller that leaves in the middle of a part gets no answer, and nothing of the part counts', async () => {
  const { ask, create, partReq, store, ann } = setup(), up = store.where(ann.dir, 'chat-1', FID).up, body = bytes(K);
  await create('chat-1', FID, 2 * K, K);
  const req = partReq(body, {}, { open: true }), going = ask('PUT', `/files/chat-1/${FID}/0`, { req });
  req.write(body.subarray(0, 100)); await tick();
  req.destroy(Object.assign(new Error('aborted'), { code: 'ECONNRESET' }));
  const r = await going;
  assert.equal(r.status, undefined); assert.deepEqual(store.present(up), []);
  assert.equal((await ask('PUT', `/files/chat-1/${FID}/0`, { req: partReq(body) })).status, 200, 'and the part is not busy any more');
});

test('busy: the same part twice at once is 409; a fifth part of an account at once is 429; another account is not held up', async () => {
  const { ask, create, partReq } = setup();
  await create('chat-1', FID, 8 * K, K);
  const open = [0, 1, 2, 3].map(n => { const req = partReq(bytes(K, n), {}, { open: true }); return { req, going: ask('PUT', `/files/chat-1/${FID}/${n}`, { req }) }; });
  await tick();
  const same = await ask('PUT', `/files/chat-1/${FID}/0`, { req: partReq(bytes(K, 0)) });
  assert.equal(same.status, 409); assert.deepEqual(same.body, { error: 'busy' });
  const fifth = await ask('PUT', `/files/chat-1/${FID}/4`, { req: partReq(bytes(K, 4)) });
  assert.equal(fifth.status, 429); assert.deepEqual(fifth.body, { error: 'many', parallel: 4 });
  assert.deepEqual((await ask('POST', `/files/chat-1/${FID}/done`)).body, { error: 'busy' }, 'a done waits for the parts that come in');
  assert.deepEqual((await ask('DELETE', `/files/chat-1/${FID}`, { body: {} })).body, { error: 'busy' });
  assert.deepEqual((await ask('DELETE', '/files/chat-1', { body: {} })).body, { removed: 0, busy: 1 });
  for (const o of open) o.req.end(bytes(K, open.indexOf(o)));
  for (const o of open) assert.equal((await o.going).status, 200);
  assert.equal((await ask('PUT', `/files/chat-1/${FID}/4`, { req: partReq(bytes(K, 4)) })).status, 200, 'free again');
});

test('the parts at once are counted per account', async () => {
  const s = setup();
  await s.create('chat-1', FID, 8 * K, K);
  await s.create('chat-1', FID, 8 * K, K, { account: s.bob });
  const open = [0, 1, 2, 3].map(n => { const req = s.partReq(bytes(K), {}, { open: true }); return { req, going: s.ask('PUT', `/files/chat-1/${FID}/${n}`, { req }) }; });
  await tick();
  assert.equal((await s.ask('PUT', `/files/chat-1/${FID}/0`, { account: s.bob, req: s.partReq(bytes(K)) })).status, 200);
  for (const o of open) o.req.end(bytes(K));
  await Promise.all(open.map(o => o.going));
});

test('done: 409 with the parts that are missing, 200 once all are there, 200 the same again; 404 for nothing', async () => {
  const { ask, create, put, store, ann, clock } = setup(), w = store.where(ann.dir, 'chat-1', FID);
  assert.deepEqual((await ask('POST', `/files/chat-1/${FID}/done`)).body, { error: 'Not found' });
  await create('chat-1', FID, 300 * K + 1, K);
  await put('chat-1', FID, 5, bytes(K));
  const missing = await ask('POST', `/files/chat-1/${FID}/done`);
  assert.equal(missing.status, 409);
  assert.equal(missing.body.error, 'parts'); assert.equal(missing.body.left, 300); assert.equal(missing.body.missing.length, 100);
  assert.deepEqual(missing.body.missing.slice(0, 7), [0, 1, 2, 3, 4, 6, 7]);
  for (let n = 0; n < 301; n++) if (n !== 5) await put('chat-1', FID, n, n === 300 ? bytes(1) : bytes(K));
  clock.tick(1000);
  const d = await ask('POST', `/files/chat-1/${FID}/done`);
  assert.deepEqual(d.body, { chat: 'chat-1', fid: FID, size: 300 * K + 1, part: K, parts: 301, done: clock.now() });
  assert.equal(store.exists(w.up), false); assert.equal(store.readMeta(w.file).done, clock.now()); assert.equal(store.readMeta(w.file).at, clock.now());
  clock.tick(1000);
  assert.deepEqual((await ask('POST', `/files/chat-1/${FID}/done`)).body, d.body, 'asked again after a lost answer');
});

test('done of an upload whose meta says done already (a crash before the rename) finishes it', async () => {
  const { ask, create, put, store, ann } = setup(), w = store.where(ann.dir, 'chat-1', FID);
  await create('chat-1', FID, 10, K); await put('chat-1', FID, 0, bytes(10));
  store.writeMeta(w.up, { ...store.readMeta(w.up), done: 12345, at: 12345 });
  assert.deepEqual((await ask('POST', `/files/chat-1/${FID}/done`)).body, { chat: 'chat-1', fid: FID, size: 10, part: K, parts: 1, done: 12345 });
  assert.equal(store.exists(w.up), false); assert.equal(store.exists(w.file), true);
});

test('download: the whole file or one range, with the headers that keep it a download; 416 past the end; 404; 409 while it comes in', async () => {
  const { ask, create, put, whole, store } = setup(), data = bytes(3 * K + 9, 4);
  await create('chat-1', FID2, 2 * K, K); await put('chat-1', FID2, 1, bytes(K));
  assert.deepEqual((await ask('GET', `/files/chat-1/${FID2}`)).body, { error: 'uploading', left: 1 });
  assert.deepEqual((await ask('GET', `/files/chat-1/${FID}`)).body, { error: 'Not found' });
  await whole('chat-1', FID, data);
  const get = async range => { const res = fakeRes(); await ask('GET', `/files/chat-1/${FID}`, { res, req: { headers: range === undefined ? {} : { range } } }); return res; };
  const all = await get();
  assert.equal(all.status, 200);
  assert.deepEqual(all.headers, { 'content-type': 'application/octet-stream', 'content-length': String(data.length), 'accept-ranges': 'bytes', 'cache-control': 'no-store',
    'x-content-type-options': 'nosniff', 'content-disposition': 'attachment', 'content-security-policy': "default-src 'none'; sandbox" });
  assert.equal(all.text, data.toString('latin1'));
  const part = await get(`bytes=${K - 3}-${K + 2}`);
  assert.equal(part.status, 206); assert.equal(part.headers['content-range'], `bytes ${K - 3}-${K + 2}/${data.length}`); assert.equal(part.headers['content-length'], '6');
  assert.equal(part.text, data.subarray(K - 3, K + 3).toString('latin1'));
  assert.equal((await get('bytes=-4')).text, data.subarray(-4).toString('latin1'));
  for (const past of [`bytes=${data.length}-`, 'bytes=-0']) {
    const r = await get(past);
    assert.equal(r.status, 416, past); assert.equal(r.headers['content-range'], `bytes */${data.length}`); assert.deepEqual(JSON.parse(r.text), { error: 'range', size: data.length });
  }
  for (const many of ['bytes=0-1,4-5', 'lines=1-2']) { const r = await get(many); assert.equal(r.status, 200, many); assert.equal(r.text.length, data.length); }
  assert.deepEqual(store.streams.at(-1), { folder: '/users/ann/files/chat-1/' + FID, start: 0, end: data.length - 1 });
});

test('a finished file whose meta cannot be read is never written onto: create, copy and done answer 409 exists; a delete clears it', async () => {
  const s = setup();
  await s.whole('chat-1', FID, bytes(3 * K));
  await s.whole('chat-2', FID, bytes(3 * K));
  const w = s.store.where(s.ann.dir, 'chat-1', FID);
  s.store.folders.get(w.file).meta = null;      // its meta.json reads as nothing: a disk fault, or a hand edit
  assert.equal((await s.ask('GET', '/files')).body.count, 1, 'it is not listed');
  assert.deepEqual((await s.ask('GET', `/files/chat-1/${FID}`, { req: { headers: {} } })).body, { error: 'Not found' });
  assert.deepEqual((await s.create('chat-1', FID, 3 * K, K)).body, { error: 'exists' });
  assert.deepEqual((await s.ask('PUT', `/files/chat-1/${FID}`, { body: { from: { chat: 'chat-2', fid: FID } } })).body, { error: 'exists' });
  assert.equal(s.store.exists(w.up), false, 'no upload is made beside it');
  // an upload beside it all the same (made before it lost its meta): its done would land on the file
  s.store.makeUpload(w.up, { v: 1, chat: 'chat-1', fid: FID, size: 3 * K, part: K, parts: 3, made: 1, at: s.clock.now(), done: 0 });
  for (let n = 0; n < 3; n++) await s.put('chat-1', FID, n, bytes(K));
  assert.deepEqual((await s.ask('POST', `/files/chat-1/${FID}/done`)).body, { error: 'exists' });
  assert.equal(s.store.exists(w.up), true); assert.equal(s.store.readMeta(w.file), null, 'the file is not replaced');
  assert.deepEqual((await s.ask('DELETE', `/files/chat-1/${FID}`, { body: {} })).body, { removed: true });
  assert.equal((await s.create('chat-1', FID, 3 * K, K)).status, 201, 'after a delete the fid can be used again');
});

test('a download broken off because a part of the file is short or gone is logged, by folder hash and ids', async () => {
  const s = setup();
  await s.whole('chat-1', FID, bytes(10));
  s.store.stream = async (f, m, start, end, res) => { res.destroy(); return 'broken'; };
  const res = fakeRes();
  await s.ask('GET', `/files/chat-1/${FID}`, { res, req: { headers: {} } });
  assert.equal(res.destroyed, true);
  assert.ok(s.logged.some(l => l === `files of ann: the file ${FID} of chat chat-1 could not be read whole: its download was broken off`), s.logged.join('\n'));
  s.store.stream = async () => 'left';
  const before = s.logged.length;
  await s.ask('GET', `/files/chat-1/${FID}`, { res: fakeRes(), req: { headers: {} } });
  assert.equal(s.logged.length, before, 'a caller who went away is not logged');
});

test('delete one file: removed true or false; delete a chat: every file and upload of it goes, the busy ones stay', async () => {
  const { ask, create, whole, partReq, store, ann } = setup();
  await whole('chat-1', FID, bytes(10)); await create('chat-1', FID2, 2 * K, K); await create('chat-1', FID3, 2 * K, K); await whole('chat-2', FID, bytes(10));
  assert.deepEqual((await ask('DELETE', `/files/chat-1/${FID}`, { body: {} })).body, { removed: true });
  assert.deepEqual((await ask('DELETE', `/files/chat-1/${FID}`, { body: {} })).body, { removed: false });
  const req = partReq(bytes(K), {}, { open: true }), going = ask('PUT', `/files/chat-1/${FID3}/0`, { req });
  await tick();
  assert.deepEqual((await ask('DELETE', '/files/chat-1', { body: {} })).body, { removed: 1, busy: 1 });
  req.end(bytes(K)); await going;
  assert.deepEqual((await ask('DELETE', '/files/chat-1', { body: {} })).body, { removed: 1, busy: 0 });
  assert.deepEqual(store.chats(ann.dir), ['chat-2'], 'the other chat keeps its file');
  assert.deepEqual((await ask('DELETE', '/files/chat-9', { body: {} })).body, { removed: 0, busy: 0 });
});

test('GET /files: the limits, what the account uses, and every file with the state of its chat and when it goes', async () => {
  const { ask, create, put, whole, files, bob, clock } = setup();
  files.writeJson('/users/ann/index.json', { chats: { 'chat-live': 5 }, deleted: { 'chat-gone': clock.now() + 10 } });
  const t0 = clock.now();
  await whole('chat-live', FID2, bytes(10));
  clock.tick(1000);
  await whole('chat-live', FID, bytes(20));
  await create('chat-gone', FID, 3 * K, K); await put('chat-gone', FID, 1, bytes(K));
  await whole('chat-new', FID, bytes(5));
  const r = await ask('GET', '/files');
  assert.equal(r.status, 200);
  assert.deepEqual(r.body.limits, { maxFile: 256 * MB, partMin: K, partMax: 8 * MB, quota: 2048 * MB, graceDays: 7, waitDays: 7, uploadHours: 24, parallel: 4 });
  assert.equal(r.body.used, 10 + 20 + 3 * K + 5); assert.equal(r.body.count, 4);
  const t1 = t0 + 1000;
  assert.deepEqual(r.body.files, [
    { chat: 'chat-gone', fid: FID, size: 3 * K, part: K, parts: 3, made: t1, at: t1, done: 0, have: 1, state: 'deleted', due: t1 + 24 * HOUR },
    { chat: 'chat-live', fid: FID2, size: 10, part: K, parts: 1, made: t0, at: t0, done: t0, state: 'live', due: null },
    { chat: 'chat-live', fid: FID, size: 20, part: K, parts: 1, made: t1, at: t1, done: t1, state: 'live', due: null },
    { chat: 'chat-new', fid: FID, size: 5, part: K, parts: 1, made: t1, at: t1, done: t1, state: 'waiting', due: t1 + 7 * DAY }]);
  const one = await ask('GET', '/files', { query: 'chat=chat-live' });
  assert.deepEqual(one.body.files.map(f => f.fid), [FID2, FID]); assert.equal(one.body.used, r.body.used, 'used and count are of the whole account'); assert.equal(one.body.count, 4);
  assert.deepEqual((await ask('GET', '/files', { query: 'chat=a.b' })).body, { error: 'chat' });
  assert.deepEqual((await ask('GET', '/files', { query: 'chat=' })).body, { error: 'chat' });
  assert.deepEqual((await ask('GET', '/files', { account: bob })).body, { limits: r.body.limits, used: 0, count: 0, files: [] });
});

test('two accounts never see each other\'s files, and a file is reachable only through its own chat id', async () => {
  const { ask, whole, bob, store } = setup();
  await whole('chat-1', FID, bytes(10));
  assert.deepEqual((await ask('GET', '/files', { account: bob })).body.files, []);
  assert.deepEqual((await ask('GET', `/files/chat-1/${FID}`, { account: bob, req: { headers: {} } })).body, { error: 'Not found' });
  assert.deepEqual((await ask('DELETE', `/files/chat-1/${FID}`, { account: bob, body: {} })).body, { removed: false });
  assert.deepEqual((await ask('DELETE', '/files/chat-1', { account: bob, body: {} })).body, { removed: 0, busy: 0 });
  assert.deepEqual((await ask('POST', `/files/chat-1/${FID}/done`, { account: bob })).body, { error: 'Not found' });
  assert.deepEqual((await ask('GET', `/files/chat-2/${FID}`, { req: { headers: {} } })).body, { error: 'Not found' });
  assert.equal(store.exists(`/users/ann/files/chat-1/${FID}`), true);
  assert.deepEqual(store.chats('/users/bob'), []);
});

test('the state of a chat: live, trash, proposal, deleted at d, waiting', async () => {
  const { ask, whole, files } = setup();
  files.writeJson('/users/ann/index.json', { chats: { 'chat-listed': 5 }, deleted: { 'chat-dead': 7, 'chat-trashed': 8, 'chat-both': 9 } });
  files.writeJson('/users/ann/chats/chat-file.json', { rev: 3, data: {} });
  files.writeJson('/users/ann/chats/chat-both.json', { rev: 10, data: {} });
  files.writeJson('/users/ann/trash/chat-trashed@4.json', { at: 1, by: '', rec: { rev: 4, data: {} } });
  files.writeJson('/users/ann/trash/chat-tmp@4.json.1.2.tmp', {});
  files.writeJson('/users/ann/legacy/0001-old.json', { pid: '0001-old', kind: 'chat', id: 'chat-proposed', by: 'p0:x', at: 1, k: '', sha: 's', size: 2, data: {} });
  files.writeJson('/users/ann/legacy/0002-old.json', { pid: '0002-old', kind: 'del', id: 'chat-del-proposed', by: 'p0:x', at: 1, k: '', sha: 'chat-del-proposed', size: 0 });
  for (const chat of ['chat-listed', 'chat-file', 'chat-both', 'chat-trashed', 'chat-proposed', 'chat-dead', 'chat-tmp', 'chat-del-proposed', 'chat-new']) await whole(chat, FID, bytes(3));
  const states = Object.fromEntries((await ask('GET', '/files')).body.files.map(f => [f.chat, f.state]));
  assert.deepEqual(states, { 'chat-both': 'live', 'chat-dead': 'deleted', 'chat-del-proposed': 'waiting', 'chat-file': 'live', 'chat-listed': 'live', 'chat-new': 'waiting',
    'chat-proposed': 'proposal', 'chat-tmp': 'waiting', 'chat-trashed': 'trash' });
});

test('chatDeleted settles the chat after the request (deferred), and never throws', async () => {
  const s = setup({ limits: { graceMs: 0 } });
  await s.whole('chat-1', FID, bytes(3));
  s.files.writeJson('/users/ann/index.json', { chats: {}, deleted: { 'chat-1': s.clock.now() } });
  s.cf.chatDeleted(s.ann, 'chat-1');
  assert.equal(s.store.exists(`/users/ann/files/chat-1/${FID}`), true, 'not inside the request: the index is saved after it');
  assert.equal(s.deferred.length, 1);
  s.runDeferred();
  assert.equal(s.store.exists(`/users/ann/files/chat-1/${FID}`), false);
  assert.ok(s.logged.some(l => l.includes('/users/ann') === false && l.includes('ann') && l.includes('chat-1')), s.logged.join('\n'));
  assert.ok(!s.logged.some(l => l.includes('@')), 'no e-mail address in the log');
  const broken = createChatFiles({ store: { ...s.store, list: () => { throw new Error('disk on fire'); } }, files: s.files, accountAt: () => ({ idx: {} }), dirs: () => [], limits: s.lim, now: s.clock.now, log: (...a) => s.logged.push(a.join(' ')), defer: fn => fn() });
  assert.doesNotThrow(() => broken.chatDeleted(s.ann, 'chat-1'));
  assert.ok(s.logged.some(l => l.includes('disk on fire')));
  const noDefer = createChatFiles({ store: s.store, files: s.files, accountAt: () => ({ idx: {} }), dirs: () => [], limits: s.lim, now: s.clock.now, log: () => {}, defer: () => { throw new Error('no'); } });
  assert.doesNotThrow(() => noDefer.chatDeleted(s.ann, 'chat-1'));
});

test('settle keeps the files of live, trash, proposal and waiting chats, and removes those of a deleted chat when its grace is over', async () => {
  const s = setup(), { files, clock, cf, store, whole } = s;
  const d = clock.now() + 50;
  files.writeJson('/users/ann/index.json', { chats: { 'chat-live': 1 }, deleted: { 'chat-dead': d, 'chat-trashed': d, 'chat-proposed': d } });
  files.writeJson('/users/ann/trash/chat-trashed@1.json', { at: 1, by: '', rec: { rev: 1, data: {} } });
  files.writeJson('/users/ann/legacy/0001-old.json', { pid: '0001-old', kind: 'chat', id: 'chat-proposed', by: 'p0:x', at: 1, k: '', sha: 's', size: 2, data: {} });
  for (const chat of ['chat-live', 'chat-dead', 'chat-trashed', 'chat-proposed', 'chat-new']) await whole(chat, FID, bytes(3));
  clock.tick(30 * DAY);
  for (const chat of ['chat-live', 'chat-dead', 'chat-trashed', 'chat-proposed', 'chat-new']) cf.settle('/users/ann', chat);
  assert.deepEqual(store.chats('/users/ann').sort(), ['chat-live', 'chat-proposed', 'chat-trashed']);
  const t = setup();
  await t.whole('chat-dead', FID, bytes(3));
  const d2 = t.clock.now() + 1;
  t.files.writeJson('/users/ann/index.json', { chats: {}, deleted: { 'chat-dead': d2 } });
  t.clock.set(d2 + 7 * DAY - 1); t.cf.settle('/users/ann', 'chat-dead');
  assert.equal(t.store.exists(`/users/ann/files/chat-dead/${FID}`), true, 'one ms before the grace is over');
  t.clock.set(d2 + 7 * DAY); t.cf.settle('/users/ann', 'chat-dead');
  assert.equal(t.store.exists(`/users/ann/files/chat-dead/${FID}`), false);
});

test('the files of a chat go in one removal (one fsync per chat folder, not one per file): settle, a chat\'s delete and one file\'s delete', async () => {
  const s = setup({ limits: { graceMs: 0 } }), { store, create, whole, ask, cf, files, clock } = s;
  const fids = Array.from({ length: 6 }, (_, i) => 'Fid' + String(i).padStart(19, '0'));
  for (const fid of fids) await whole('chat-dead', fid, bytes(3));
  await create('chat-dead', 'Up' + '0'.repeat(20), 2 * K, K);
  files.writeJson('/users/ann/index.json', { chats: {}, deleted: { 'chat-dead': clock.now() } });
  store.removals.length = 0;
  assert.equal(cf.settle('/users/ann', 'chat-dead'), 7);
  assert.equal(store.removals.length, 1, 'one removal for the whole chat');
  assert.equal(store.removals[0].length, 7);
  for (const fid of fids) await whole('chat-2', fid, bytes(3));
  store.removals.length = 0;
  assert.deepEqual((await ask('DELETE', '/files/chat-2', { body: {} })).body, { removed: 6, busy: 0 });
  assert.equal(store.removals.length, 1);
  await whole('chat-3', FID, bytes(3));
  store.removals.length = 0;
  assert.deepEqual((await ask('DELETE', `/files/chat-3/${FID}`, { body: {} })).body, { removed: true });
  assert.equal(store.removals.length, 1, 'the file and its upload in one removal');
  const g = await ask('GET', '/files');
  assert.equal(g.body.used, 0); assert.equal(g.body.count, 0);
});

test('a removal that fails part way makes the next create count the disk again', async () => {
  const s = setup({ limits: { quota: 3 * K, maxFile: 3 * K } }), { store, create, whole, ask } = s;
  await whole('chat-1', FID, bytes(K)); await whole('chat-1', FID2, bytes(K));
  const real = store.removeAll;
  store.removeAll = list => { store.folders.delete(list[0]); throw Object.assign(new Error('EACCES: permission denied, rename'), { code: 'EACCES' }); };
  await assert.rejects(ask('DELETE', '/files/chat-1', { body: {} }), /EACCES/);
  store.removeAll = real;
  // One file went before the failure: the account keeps one file of K, so two more of K fit (3 K), a third does not.
  assert.equal((await create('chat-2', FID, K, K)).status, 201);
  assert.equal((await create('chat-2', FID2, K, K)).status, 201);
  assert.equal((await create('chat-2', FID3, K, K)).status, 507);
});

test('settle never removes a file that is busy', async () => {
  const s = setup({ limits: { graceMs: 0 } });
  await s.create('chat-1', FID, 2 * K, K);
  s.files.writeJson('/users/ann/index.json', { chats: {}, deleted: { 'chat-1': s.clock.now() } });
  const req = s.partReq(bytes(K), {}, { open: true }), going = s.ask('PUT', `/files/chat-1/${FID}/0`, { req });
  await tick();
  s.cf.settle('/users/ann', 'chat-1');
  assert.equal(s.store.exists(`/users/ann/files/chat-1/${FID}.up`), true);
  req.end(bytes(K)); await going;
  s.cf.settle('/users/ann', 'chat-1');
  assert.equal(s.store.exists(`/users/ann/files/chat-1/${FID}.up`), false);
});

test('with no grace, an upload whose part was still coming in during its chat\'s delete goes 7 days after it was last sent (as the README says)', async () => {
  const s = setup({ limits: { graceMs: 0 } });
  await s.create('chat-1', FID, 2 * K, K); await s.put('chat-1', FID, 0, bytes(K));
  const req = s.partReq(bytes(K, 2), {}, { open: true }), going = s.ask('PUT', `/files/chat-1/${FID}/1`, { req });
  await tick();
  s.clock.tick(1000);
  const d = s.clock.now();
  s.files.writeJson('/users/ann/index.json', { chats: {}, deleted: { 'chat-1': d } });
  s.cf.chatDeleted(s.ann, 'chat-1'); s.runDeferred();
  assert.equal(s.store.exists(`/users/ann/files/chat-1/${FID}.up`), true, 'busy: it stays');
  s.clock.tick(1000);
  req.end(bytes(K, 2)); assert.equal((await going).status, 200);
  assert.equal((await s.ask('POST', `/files/chat-1/${FID}/done`)).status, 200);
  const e = (await s.ask('GET', '/files')).body.files[0];
  assert.equal(e.state, 'deleted'); assert.ok(e.at > d); assert.equal(e.due, e.at + 7 * DAY);
  s.clock.set(e.due - 1); s.cf.settle('/users/ann', 'chat-1');
  assert.equal(s.store.exists(`/users/ann/files/chat-1/${FID}`), true);
  s.clock.set(e.due); s.cf.settle('/users/ann', 'chat-1');
  assert.equal(s.store.exists(`/users/ann/files/chat-1/${FID}`), false);
});

test('the sweep: due files, stale uploads, leftovers, finished uploads; busy files and unknown names stay (logged once)', async () => {
  const s = setup(), { store, clock, cf, files, create, put, whole, ask, partReq, logged } = s;
  await whole('chat-live', FID, bytes(3));
  files.writeJson('/users/ann/index.json', { chats: { 'chat-live': 1 }, deleted: {} });
  await create('chat-stale', FID, 2 * K, K); await put('chat-stale', FID, 0, bytes(K));
  await create('chat-busy', FID, 2 * K, K);
  await create('chat-crash', FID, 10, K); await put('chat-crash', FID, 0, bytes(10));
  const crash = store.where('/users/ann', 'chat-crash', FID);
  store.writeMeta(crash.up, { ...store.readMeta(crash.up), done: clock.now() });
  await whole('chat-new', FID, bytes(3));
  await create('chat-left', FID, 2 * K, K);
  const left = store.where('/users/ann', 'chat-left', FID).up;
  store.folders.get(left).names.add('p1.1.1700000000000.tmp');
  store.folders.set('/users/ann/files/not.an.id/x', { meta: null, parts: new Map(), names: new Set(), changed: 0 });
  store.folders.set('/users/ann/files/chat-live/notes.txt', { meta: null, parts: new Map(), names: new Set(), changed: 0 });
  store.folders.set('/users/bob/files/chat-b/' + FID + '.up', { meta: null, parts: new Map(), names: new Set(), changed: clock.now() });
  const req = partReq(bytes(K), {}, { open: true }), going = ask('PUT', `/files/chat-busy/${FID}/0`, { req });
  await tick();
  clock.tick(25 * HOUR);
  await cf.sweep();
  const has = p => store.exists('/users/ann/files/' + p);
  assert.equal(has('chat-live/' + FID), true, 'a live chat keeps its file');
  assert.equal(has('chat-stale/' + FID + '.up'), false, 'an upload unfinished for 24 h goes');
  assert.equal(has('chat-busy/' + FID + '.up'), true, 'a busy one stays');
  assert.equal(has('chat-crash/' + FID), true, 'an upload whose meta says done is finished'); assert.equal(has('chat-crash/' + FID + '.up'), false);
  assert.equal(has('chat-new/' + FID), true, 'a chat being made keeps its files for 7 days');
  assert.equal(has('chat-left/' + FID + '.up'), false, 'a stale upload goes, leftovers and all');
  assert.equal(store.exists('/users/ann/files/not.an.id/x'), true); assert.equal(has('chat-live/notes.txt'), true);
  assert.equal(store.exists('/users/bob/files/chat-b/' + FID + '.up'), false, 'an upload folder without meta goes 24 h after it was changed');
  const told = logged.filter(l => l.includes('not.an.id')).length;
  assert.equal(told, 1);
  clock.tick(6 * DAY);
  await cf.sweep();
  assert.equal(logged.filter(l => l.includes('not.an.id')).length, 1, 'logged once');
  assert.equal(has('chat-new/' + FID), false, 'after 7 days a chat that never came loses its files');
  assert.equal(has('chat-crash/' + FID), false);
  assert.equal(has('chat-live/' + FID), true);
  req.end(bytes(K)); await going;
  assert.ok(!logged.some(l => l.includes('@')));
});

test('the sweep removes what a removal cut short left (<name>.<pid>.<ms>.gone) and never takes it for a file', async () => {
  const s = setup();
  await s.whole('chat-1', FID, bytes(3));
  s.files.writeJson('/users/ann/index.json', { chats: { 'chat-1': 1 }, deleted: {} });
  const gone = `/users/ann/files/chat-1/${FID2}.4242.1700000000000.gone`, goneUp = `/users/ann/files/chat-2/${FID}.up.4242.1700000000001.gone`;
  for (const f of [gone, goneUp]) s.store.folders.set(f, { meta: null, parts: new Map([[0, Buffer.alloc(3)]]), names: new Set(), changed: 0 });
  assert.equal((await s.ask('GET', '/files')).body.count, 1, 'not listed and not counted');
  await s.cf.sweep();
  assert.equal(s.store.exists(gone), false); assert.equal(s.store.exists(goneUp), false);
  assert.equal(s.store.exists(`/users/ann/files/chat-1/${FID}`), true, 'the file beside it stays');
  assert.ok(s.logged.some(l => l.includes(FID2 + '.4242.1700000000000.gone') && l.includes('cut short')), s.logged.join('\n'));
  assert.ok(!s.logged.some(l => l.includes('no file id')), s.logged.join('\n'));
});

test('the sweep removes the leftovers of an upload that is not busy and keeps the upload', async () => {
  const s = setup();
  await s.create('chat-1', FID, 2 * K, K);
  const up = s.store.where('/users/ann', 'chat-1', FID).up;
  s.store.folders.get(up).names.add('p1.1.1700000000000.tmp').add('meta.json.1.1700000000001.tmp');
  await s.cf.sweep();
  assert.deepEqual(s.store.leftovers(up), []);
  assert.equal(s.store.exists(up), true);
});

test('the sweep goes on after a chat that fails: a full disk that keeps a crash-left upload from finishing keeps no other chat\'s files', async () => {
  const s = setup({ limits: { graceMs: 0 } }), d = s.clock.now(), chats = ['chat-aaaa', 'chat-bbbb', 'chat-cccc', 'chat-dddd', 'chat-eeee', 'chat-ffff'];
  // chat-aaaa is walked first: an upload a crash left done (finishing it writes its meta: the disk is full), and a file.
  await s.create('chat-aaaa', FID, 10, K); await s.put('chat-aaaa', FID, 0, bytes(10));
  const crash = s.store.where('/users/ann', 'chat-aaaa', FID);
  s.store.writeMeta(crash.up, { ...s.store.readMeta(crash.up), done: d });
  for (const chat of chats) await s.whole(chat, FID2, bytes(5));
  s.clock.tick(1000);
  s.files.writeJson('/users/ann/index.json', { chats: {}, deleted: Object.fromEntries(chats.map(c => [c, d + 500])) });
  const finish = s.store.finish, list = s.store.list;
  s.store.finish = (from, to, meta) => { if (from.includes('/chat-aaaa/')) throw Object.assign(new Error('ENOSPC: no space left on device, write'), { code: 'ENOSPC' }); return finish(from, to, meta); };
  s.store.list = f => { if (f.endsWith('/chat-cccc')) throw Object.assign(new Error('EACCES: permission denied, scandir'), { code: 'EACCES' }); return list(f); };
  const removed = await s.cf.sweep();
  for (const chat of ['chat-bbbb', 'chat-dddd', 'chat-eeee', 'chat-ffff']) assert.equal(s.store.exists(`/users/ann/files/${chat}/${FID2}`), false, chat + ' lost its file');
  assert.equal(s.store.exists(`/users/ann/files/chat-aaaa/${FID2}`), false, 'the chat whose upload could not be finished is settled all the same');
  assert.equal(s.store.exists(`/users/ann/files/chat-cccc/${FID2}`), true, 'the chat that could not be read is left for the next sweep');
  assert.equal(removed, 6, 'what went is counted: five files and the crash-left upload of a deleted chat');
  assert.ok(s.logged.some(l => l.includes('the upload ' + FID + ' of chat chat-aaaa could not be finished: ENOSPC')), s.logged.join('\n'));
  assert.ok(s.logged.some(l => l.includes('the sweep of chat chat-cccc failed: EACCES')), s.logged.join('\n'));
  s.store.list = list;
  assert.equal(await s.cf.sweep(), 1, 'the next sweep takes what was left');
});

test('the sweep goes on after an account that fails, and yields between accounts', async () => {
  const s = setup(), seen = [];
  const store = { ...s.store, chats: dir => { seen.push(dir); if (dir === '/users/ann') throw new Error('unreadable'); return []; } };
  const cf = createChatFiles({ store, files: s.files, accountAt: dir => fakeAccount(s.files, dir), dirs: () => ['/users/ann', '/users/bob'], limits: s.lim, now: s.clock.now, log: (...a) => s.logged.push(a.join(' ')) });
  const going = cf.sweep();
  assert.deepEqual(seen, ['/users/ann'], 'one account per turn');
  await going;
  assert.deepEqual(seen, ['/users/ann', '/users/bob']);
  assert.ok(s.logged.some(l => l.includes('unreadable')));
});

// A listing of trash/ or legacy/ that the disk refuses for a moment (EIO, EACCES, EMFILE) never reads as empty: the
// chat would be taken for deleted, and once its grace was over its files would go although it can still be restored
// from Deleted chats. refuseOnce makes the listing of one folder fail once, as the disk would: files.names gives []
// for it, as files.js names does for any failure, and files.namesStrict throws it, unless it says the folder is not
// there (ENOENT), which is an empty folder for both.
function refuseOnce(files, folder, code) {
  let left = 1;
  const listing = (real, strict) => dir => {
    if (left && dir === folder) { left--; const e = Object.assign(new Error(`${code}: refused, scandir '${dir}'`), { code }); if (strict && code !== 'ENOENT') throw e; return []; }
    return real(dir);
  };
  files.names = listing(files.names, false); files.namesStrict = listing(files.namesStrict, true);
  return () => left;
}
for (const code of ['EIO', 'EACCES', 'EMFILE']) {
  test(`a chat in Deleted chats keeps its files when the listing of trash/ fails once (${code}): the sweep removes nothing and says why, the next keeps them`, async () => {
    const s = setup(), { files, clock, cf, store, whole, logged } = s, d = clock.now();
    await whole('chat-trashed', FID, bytes(3));
    files.writeJson('/users/ann/index.json', { chats: {}, deleted: { 'chat-trashed': d } });
    files.writeJson('/users/ann/trash/chat-trashed@' + d + '.json', { at: d, by: 'tab', rec: { rev: d - 5, data: { id: 'chat-trashed', messages: [] } } });
    clock.tick(30 * DAY);      // the grace of a deleted chat is long over; a chat in the trash can still be restored
    const left = refuseOnce(files, '/users/ann/trash', code);
    assert.equal(await cf.sweep(), 0);
    assert.equal(left(), 0, 'the refused listing was asked');
    assert.equal(store.exists(`/users/ann/files/chat-trashed/${FID}`), true, 'the file of a chat that can still be restored stays');
    assert.ok(logged.some(l => l.includes('the sweep of chat chat-trashed failed:') && l.includes(code)), logged.join('\n'));
    assert.equal(await cf.sweep(), 0, 'the next sweep, which can list, keeps it too');
    assert.equal(store.exists(`/users/ann/files/chat-trashed/${FID}`), true);
  });
}

test('a trash/ that is not there (ENOENT) is still empty: the files of a deleted chat go once its grace is over', async () => {
  const s = setup(), { files, clock, cf, store, whole } = s, d = clock.now();
  await whole('chat-dead', FID, bytes(3));
  files.writeJson('/users/ann/index.json', { chats: {}, deleted: { 'chat-dead': d } });
  clock.tick(30 * DAY);
  refuseOnce(files, '/users/ann/trash', 'ENOENT');
  assert.equal(await cf.sweep(), 1);
  assert.equal(store.exists(`/users/ann/files/chat-dead/${FID}`), false);
});

test('a listing of legacy/ that the disk refuses keeps the files of a chat an old page proposed; GET /files and settle after a delete say so', async () => {
  const s = setup(), { files, clock, cf, store, whole, logged, ask } = s, d = clock.now();
  // chat-a-dead is swept first: its state asks for the listing of legacy/, which fails; chat-proposed comes next in the
  // same sweep and must not read the half-made list as empty.
  await whole('chat-a-dead', FID, bytes(3)); await whole('chat-proposed', FID, bytes(3));
  files.writeJson('/users/ann/index.json', { chats: {}, deleted: { 'chat-a-dead': d, 'chat-proposed': d } });
  files.writeJson('/users/ann/legacy/0001-old.json', { pid: '0001-old', kind: 'chat', id: 'chat-proposed', by: 'p0:x', at: 1, k: '', sha: 's', size: 2, data: {} });
  clock.tick(30 * DAY);
  refuseOnce(files, '/users/ann/legacy', 'EIO');
  assert.equal(await cf.sweep(), 0, 'the chat whose state could not be read keeps its file until a sweep that can list');
  assert.equal(store.exists(`/users/ann/files/chat-a-dead/${FID}`), true);
  assert.equal(store.exists(`/users/ann/files/chat-proposed/${FID}`), true, 'the next chat reads legacy/ again, which lists now');
  assert.ok(logged.some(l => l.includes('the sweep of chat chat-a-dead failed:') && l.includes('EIO')), logged.join('\n'));
  assert.equal(await cf.sweep(), 1, 'the next sweep takes the file of the deleted chat only');
  assert.equal(store.exists(`/users/ann/files/chat-a-dead/${FID}`), false);
  assert.equal(store.exists(`/users/ann/files/chat-proposed/${FID}`), true);
  refuseOnce(files, '/users/ann/trash', 'EIO');
  await assert.rejects(ask('GET', '/files'), /EIO/, 'GET /files fails (500) rather than say what is in the trash is deleted');
  refuseOnce(files, '/users/ann/trash', 'EMFILE');
  cf.chatDeleted(s.ann, 'chat-proposed'); s.runDeferred();
  assert.equal(store.exists(`/users/ann/files/chat-proposed/${FID}`), true);
  assert.ok(logged.some(l => l.includes('could not be settled after its delete') && l.includes('EMFILE')), logged.join('\n'));
  assert.equal((await ask('GET', '/files')).body.files[0].state, 'proposal', 'once the disk lists again');
});

// The same on the real disk: the real files.js, file-store.js, accounts.js and chat-files.js on a temporary folder; only
// fs.readdirSync of the account's trash/ fails, once.
for (const code of ['EIO', 'EMFILE']) {
  test(`on the real disk, a chat in Deleted chats keeps its file when one listing of trash/ fails (${code})`, async () => {
    const fs = require('fs'), os = require('os'), path = require('path');
    const createFiles = require('../../lib/files'), createFileStore = require('../../lib/file-store'), createAccounts = require('../../lib/accounts');
    const data = fs.mkdtempSync(path.join(os.tmpdir(), 'sleutel-trash-')), users = path.join(data, 'users'), dir = path.join(users, 'a'.repeat(32));
    const deletedAt = Date.UTC(2026, 11, 1), at = deletedAt + 10 * DAY, chat = 'chatgone1', fid = 'f'.repeat(22);
    try {
      fs.mkdirSync(path.join(dir, 'trash'), { recursive: true }); fs.mkdirSync(path.join(dir, 'chats'));
      fs.writeFileSync(path.join(dir, 'index.json'), JSON.stringify({ chats: {}, deleted: { [chat]: deletedAt }, rev: deletedAt }));
      fs.writeFileSync(path.join(dir, 'trash', chat + '@' + deletedAt + '.json'), JSON.stringify({ at: deletedAt, by: 'tab', rec: { rev: deletedAt - 5, data: { id: chat, messages: [] } } }));
      const folder = path.join(dir, 'files', chat, fid); fs.mkdirSync(folder, { recursive: true });
      fs.writeFileSync(path.join(folder, 'p0'), Buffer.alloc(1000, 7));
      fs.writeFileSync(path.join(folder, 'meta.json'), JSON.stringify({ v: 1, chat, fid, size: 1000, part: 65536, parts: 1, made: deletedAt - DAY, at: deletedAt - DAY, done: deletedAt - DAY }));
      const files = createFiles({ now: () => at, pid: process.pid }), store = createFileStore({ files, now: () => at, pid: process.pid });
      const accounts = createAccounts({ dir: users, files, now: () => at, started: at }), logged = [];
      const cf = createChatFiles({ store, files, accountAt: accounts.at, dirs: accounts.dirs, limits: { maxFile: 100 * MB, part: 8 * MB, quota: 1024 * MB, minFree: 0, graceMs: 7 * DAY }, now: () => at, log: (...a) => logged.push(a.join(' ')) });
      assert.equal(await cf.sweep(), 0, 'a sweep that can list the trash keeps the file');
      const real = fs.readdirSync; let refuse = 1;
      fs.readdirSync = function (p, ...rest) {
        if (refuse && String(p) === path.join(dir, 'trash')) { refuse--; throw Object.assign(new Error(`${code}: refused, scandir '${p}'`), { code }); }
        return real.call(this, p, ...rest);
      };
      let removed; try { removed = await cf.sweep(); } finally { fs.readdirSync = real; }
      assert.equal(refuse, 0, 'the listing was refused');
      assert.equal(removed, 0, 'the file of a chat that can still be restored stays');
      assert.ok(fs.existsSync(path.join(folder, 'p0')));
      assert.ok(logged.some(l => l.includes('failed') && l.includes(code)), logged.join('\n'));
      assert.equal(await cf.sweep(), 0, 'the next sweep, which can list, keeps it too');
      assert.ok(fs.existsSync(path.join(folder, 'p0')));
    } finally { fs.rmSync(data, { recursive: true, force: true }); }
  });
}
