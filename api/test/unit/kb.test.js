'use strict';
// Knowledge files of projects (lib/kb.js): list, read, save and remove, on records kept in memory.
const test = require('node:test');
const assert = require('node:assert/strict');
const createKb = require('../../lib/kb');
const { fakeFiles, fakeAccount, call } = require('./fakes');

function setup() {
  const files = fakeFiles(); let rev = 100;
  return { files, kb: createKb({ files, nextRev: () => ++rev }), account: fakeAccount(files) };
}

test('a file is saved with its size and a revision number, and read back whole', async () => {
  const { files, kb, account } = setup();
  let r = await call(kb, 'PUT', '/kb/doc-1', { account, body: { data: { name: 'notes.txt', text: 'hello' } } });
  assert.equal(r.status, 200); assert.deepEqual(r.body, { rev: 101 });
  assert.deepEqual(files.disk.get('/users/ann/kb/doc-1.json'), { rev: 101, size: 35, data: { name: 'notes.txt', text: 'hello' } });      // the size is that of the data as JSON
  r = await call(kb, 'GET', '/kb/doc-1', { account });
  assert.equal(r.status, 200); assert.deepEqual(r.body, { rev: 101, size: 35, data: { name: 'notes.txt', text: 'hello' } });
});

test('saving without data is refused', async () => {
  const { files, kb, account } = setup();
  const r = await call(kb, 'PUT', '/kb/doc-1', { account, body: {} });
  assert.equal(r.status, 400); assert.deepEqual(r.body, { error: 'data missing' }); assert.equal(files.disk.size, 0);
});

test('a file that is not there is "Not found"', async () => {
  const { kb, account } = setup();
  const r = await call(kb, 'GET', '/kb/doc-9', { account });
  assert.equal(r.status, 404); assert.deepEqual(r.body, { error: 'Not found' });
});

test('the list gives id, revision number and size of every file, not the files themselves', async () => {
  const { files, kb, account } = setup();
  assert.deepEqual((await call(kb, 'GET', '/kb', { account })).body, { docs: [] });
  await call(kb, 'PUT', '/kb/doc-1', { account, body: { data: 'aaaa' } });
  await call(kb, 'PUT', '/kb/doc-2', { account, body: { data: 'bb' } });
  files.disk.set('/users/ann/kb/doc-1.json.4242.1.tmp', {});       // left behind by a write that was cut off
  files.disk.set('/users/ann/kb/old.json', { rev: 5, data: 'no size yet' });
  files.disk.set('/users/ann/kb/empty.json', null);
  const r = await call(kb, 'GET', '/kb', { account });
  assert.deepEqual(r.body.docs.sort((a, b) => a.id.localeCompare(b.id)), [{ id: 'doc-1', rev: 101, size: 6 }, { id: 'doc-2', rev: 102, size: 4 }, { id: 'old', rev: 5, size: 0 }]);
});

test('removing a file always answers ok, and does not read a body', async () => {
  const { files, kb, account } = setup();
  await call(kb, 'PUT', '/kb/doc-1', { account, body: { data: 'x' } });
  let r = await call(kb, 'DELETE', '/kb/doc-1', { account });
  assert.equal(r.status, 200); assert.deepEqual(r.body, { ok: true }); assert.equal(r.bodyReads, 0);
  assert.equal(files.disk.has('/users/ann/kb/doc-1.json'), false);
  r = await call(kb, 'DELETE', '/kb/doc-1', { account });
  assert.deepEqual(r.body, { ok: true });
});

test('an id that could leave the folder is no route at all', async () => {
  const { kb, account } = setup();
  for (const path of ['/kb/..', '/kb/a.b', '/kb/abc', '/kb/' + 'x'.repeat(65), '/kb/doc-1/more', '/kb/']) {
    for (const method of ['GET', 'PUT', 'DELETE']) assert.equal((await call(kb, method, path, { account, body: { data: 1 } })).found, false, method + ' ' + path);
  }
  assert.equal((await call(kb, 'POST', '/kb/doc-1', { account })).found, false);
});

// Room on the disk (IMPROVE2): the server refuses a project file when the disk would be left with less than minFree, as it
// refuses server files (chat-files.js), and keeps at most quota bytes of project files per account (their sizes on disk,
// stat, never read) and 1,000 of them; a save that replaces a file counts only its new size. Without free, minFree or
// quota (a part built without them) nothing is refused.
const MB = 1024 * 1024;
function roomy({ free = () => 100 * MB, minFree = 10 * MB, quota = 5 * MB } = {}) {
  const files = fakeFiles(), frees = []; let rev = 100;
  const kb = createKb({ files, nextRev: () => ++rev, free: dir => { frees.push(dir); return free(dir); }, minFree, quota });
  return { files, frees, kb, account: fakeAccount(files) };
}
const recordBytes = (rev, data) => Buffer.byteLength(JSON.stringify({ rev, size: JSON.stringify(data).length, data }));
test('a project file that would leave the disk under its minimum is refused, and nothing is written', async () => {
  const text = 'x'.repeat(2 * MB);
  const { files, frees, kb, account } = roomy({ free: () => 11 * MB });
  const r = await call(kb, 'PUT', '/kb/doc-1', { account, body: { data: { text } } });
  assert.deepEqual([r.status, r.body], [507, { error: 'disk' }]);
  assert.equal(files.disk.size, 0); assert.deepEqual(frees, ['/users/ann']);
  const ok = roomy({ free: () => 11 * MB + recordBytes(101, { text: 'x' }) });      // a small one still fits
  assert.equal((await call(ok.kb, 'PUT', '/kb/doc-1', { account: ok.account, body: { data: { text: 'x' } } })).status, 200);
});

test('project files past the quota of the account, or past 1,000 of them, are refused; a replaced file counts only its new size', async () => {
  const { files, kb, account } = roomy({ quota: 3 * MB });
  const put = (id, data) => call(kb, 'PUT', '/kb/' + id, { account, body: { data } });
  const mb = n => ({ text: 'y'.repeat(n * MB - 100) });                // a record of a little less than n MB on the disk
  assert.equal((await put('doc-1', mb(1))).status, 200);
  assert.equal((await put('doc-2', mb(1))).status, 200);
  let r = await put('doc-3', mb(2));
  assert.deepEqual([r.status, r.body], [507, { error: 'quota' }]);
  assert.equal(files.disk.has('/users/ann/kb/doc-3.json'), false);
  assert.equal((await put('doc-2', mb(2))).status, 200, 'a file saved again counts with its new size, not its old one besides');
  assert.equal(files.disk.get('/users/ann/kb/doc-2.json').data.text.length, 2 * MB - 100);
  r = await put('doc-1', mb(2));
  assert.deepEqual([r.status, r.body], [507, { error: 'quota' }]);
  assert.equal(files.disk.get('/users/ann/kb/doc-1.json').data.text.length, MB - 100, 'the file as it was stays');
  // The records are counted by their size on the disk, never read; another account's files take nothing from this one.
  const other = fakeAccount(files, '/users/bob');
  assert.equal((await call(kb, 'PUT', '/kb/doc-9', { account: other, body: { data: mb(2) } })).status, 200);
  const many = roomy({ quota: 1024 * MB });
  for (let n = 0; n < 1000; n++) many.files.disk.set(`/users/ann/kb/old-${n}.json`, { rev: 1, size: 1, data: 'a' });
  r = await call(many.kb, 'PUT', '/kb/doc-new', { account: many.account, body: { data: 'b' } });
  assert.deepEqual([r.status, r.body], [507, { error: 'quota' }]);
  assert.equal((await call(many.kb, 'PUT', '/kb/old-7', { account: many.account, body: { data: 'c' } })).status, 200, 'the 1,000th saved again');
  let reads = 0; const read = many.files.readJson; many.files.readJson = (...a) => { reads++; return read(...a); };
  await call(many.kb, 'PUT', '/kb/old-8', { account: many.account, body: { data: 'd' } });
  assert.equal(reads, 0, 'the other records are not read');
});

test('under the minimum of the disk and the quota a project file is saved as before', async () => {
  const { files, kb, account } = roomy();
  const r = await call(kb, 'PUT', '/kb/doc-1', { account, body: { data: { name: 'notes.txt', text: 'hello' } } });
  assert.deepEqual([r.status, r.body], [200, { rev: 101 }]);
  assert.deepEqual(files.disk.get('/users/ann/kb/doc-1.json'), { rev: 101, size: 35, data: { name: 'notes.txt', text: 'hello' } });
});

// The quota holds for the first file of an account too, and for the only one saved again larger (more than half again
// its size: see below), not only when the account has other files to count.
test('a first project file over the quota is refused, and so is the only one saved again much larger', async () => {
  const { files, kb, account } = roomy({ quota: 1 * MB });
  const put = (id, data) => call(kb, 'PUT', '/kb/' + id, { account, body: { data } });
  let r = await put('doc-1', { text: 'z'.repeat(MB + 10) });
  assert.deepEqual([r.status, r.body], [507, { error: 'quota' }]);
  assert.equal(files.disk.size, 0);
  assert.equal((await put('doc-1', { text: 'z'.repeat(MB / 4) })).status, 200);
  r = await put('doc-1', { text: 'z'.repeat(MB + 10) });
  assert.deepEqual([r.status, r.body], [507, { error: 'quota' }]);
  assert.equal(files.disk.get('/users/ann/kb/doc-1.json').data.text.length, MB / 4, 'the file as it was stays');
});

// A file sealed as encryption is turned on goes up again about a third larger (core/seal.js: base64 of the ciphertext).
// Refused, its readable copy would stay on the server after the person was told that encryption is on; so a record that
// replaces one and is at most half again as large is held to the floor of sync on what it adds (as chats and settings are,
// storage.js: the last 64 MB, or minFree if that is lower) and may take the account to half again its quota. A new file,
// and one saved again more than half again as large, are checked as before.
const sealedOf = text => ({ enc: { iv: 'A'.repeat(16), data: Buffer.from(JSON.stringify({ text })).toString('base64') } });
test('a project file saved again sealed, about a third larger, is taken under the minimum of the disk and past the quota', async () => {
  let free = 90 * MB;
  const { files, kb, account } = roomy({ free: () => free, minFree: 100 * MB, quota: 3 * MB });
  const put = (id, data) => call(kb, 'PUT', '/kb/' + id, { account, body: { data } });
  free = 200 * MB;
  const one = 'r'.repeat(MB), two = 's'.repeat(1.9 * MB);
  assert.equal((await put('doc-1', { text: one })).status, 200);
  assert.equal((await put('doc-2', { text: two })).status, 200);
  free = 90 * MB;                                                      // under minFree (100 MB), above the floor of sync (64 MB)
  let r = await put('doc-3', { text: 'n' });
  assert.deepEqual([r.status, r.body], [507, { error: 'disk' }], 'a new file is still refused under the minimum');
  r = await put('doc-2', sealedOf(two));                              // 1.9 MB a third larger: the account at about 3.5 MB of 3
  assert.deepEqual([r.status, r.body], [200, { rev: 104 }]);
  assert.ok(files.disk.get('/users/ann/kb/doc-2.json').data.enc, 'the sealed copy replaced the readable one');
  r = await put('doc-1', sealedOf(one));                              // the account at about 4 MB, under half again its quota
  assert.deepEqual([r.status, r.body], [200, { rev: 105 }]);
  assert.ok(files.disk.get('/users/ann/kb/doc-1.json').data.enc);
  r = await put('doc-1', { text: 'w'.repeat(2.5 * MB) });             // more than half again as large: checked as a new file
  assert.deepEqual([r.status, r.body], [507, { error: 'disk' }]);
  free = 200 * MB;
  r = await put('doc-1', { text: 'w'.repeat(2.5 * MB) });
  assert.deepEqual([r.status, r.body], [507, { error: 'quota' }]);
  // Under the floor of sync even a copy sealed again is refused, and the disk is never written full.
  assert.equal((await put('doc-1', { text: one })).status, 200, 'readable again (encryption turned off)');
  free = 63 * MB;
  r = await put('doc-1', sealedOf(one));
  assert.deepEqual([r.status, r.body], [507, { error: 'disk' }]);
  assert.equal(files.disk.get('/users/ann/kb/doc-1.json').data.text, one);
  free = 64.5 * MB;
  assert.equal((await put('doc-1', sealedOf(one))).status, 200, 'what it adds (about 0.33 MB) is counted, not its whole size');
});

test('past half again the quota a copy sealed again is refused, and with no minimum only the free space counts', async () => {
  const { files, kb, account } = roomy({ free: () => 30 * MB, minFree: 0, quota: 2 * MB });
  const put = (id, data) => call(kb, 'PUT', '/kb/' + id, { account, body: { data } });
  const text = 'a'.repeat(0.3 * MB);
  files.disk.set('/users/ann/kb/big-1.json', { rev: 1, size: 1, data: 'b'.repeat(2.8 * MB) });   // the quota was lowered since
  assert.equal((await put('doc-1', { text: 'x' })).status, 507, 'a new file past the quota');
  files.disk.set('/users/ann/kb/doc-1.json', { rev: 2, size: 1, data: { text } });
  let r = await put('doc-1', sealedOf(text));                         // 2.8 + 0.4 MB: past 3 MB, half again the quota
  assert.deepEqual([r.status, r.body], [507, { error: 'quota' }]);
  assert.equal(files.disk.get('/users/ann/kb/doc-1.json').data.text, text);
  files.disk.set('/users/ann/kb/big-1.json', { rev: 1, size: 1, data: 'b'.repeat(2.5 * MB) });
  r = await put('doc-1', sealedOf(text));                             // 2.5 + 0.4 MB: under 3 MB
  assert.equal(r.status, 200);
  assert.ok(files.disk.get('/users/ann/kb/doc-1.json').data.enc);
  const tight = roomy({ free: () => 0.2 * MB, minFree: 0, quota: 1024 * MB });
  const one = 'c'.repeat(MB);
  tight.files.disk.set('/users/ann/kb/doc-1.json', { rev: 1, size: 1, data: { text: one } });
  r = await call(tight.kb, 'PUT', '/kb/doc-1', { account: tight.account, body: { data: sealedOf(one) } });
  assert.deepEqual([r.status, r.body], [507, { error: 'disk' }], 'what it adds (about 0.33 MB) is more than the disk has');
  const room = roomy({ free: () => 0.5 * MB, minFree: 0, quota: 1024 * MB });
  room.files.disk.set('/users/ann/kb/doc-1.json', { rev: 1, size: 1, data: { text: one } });
  assert.equal((await call(room.kb, 'PUT', '/kb/doc-1', { account: room.account, body: { data: sealedOf(one) } })).status, 200);
});

// The allowance above is for a file kept again as the lock now is, and for nothing else: a readable file saved again
// sealed, or one saved again no larger (readable again as encryption is turned off, sealed again with a new passphrase).
// A readable file saved again and again, each time a little larger but never sealed, is held to the minimum of the disk
// and the quota as a new one is: growing by steps of less than half again, it would pass the quota and write the disk
// down to its last 64 MB, under FILES_MIN_FREE_MB, where the server files and new project files of everyone are refused.
test('a readable project file grown by steps, never sealed, stops at the quota and at the minimum of the disk', async () => {
  let free = 10 * 1024 * MB;
  const { files, kb, account } = roomy({ free: () => free, minFree: 500 * MB, quota: 1 * MB });
  const put = (id, n) => call(kb, 'PUT', '/kb/' + id, { account, body: { data: { text: 'k'.repeat(n) } } });
  const onDisk = () => [...files.disk.keys()].filter(f => f.startsWith('/users/ann/kb/')).reduce((n, f) => n + files.size(f), 0);
  const steps = [];
  let n = 100000; steps.push((await put('grow', n)).status);
  for (let i = 0; i < 8; i++) { n = Math.floor(n * 1.4); steps.push((await put('grow', n)).status); }
  assert.deepEqual(steps, [200, 200, 200, 200, 200, 200, 200, 507, 507], 'grown past the quota of 1 MB it is refused');
  assert.ok(onDisk() <= MB, `the account keeps ${onDisk()} bytes of project files, at most the quota`);
  assert.equal(files.disk.get('/users/ann/kb/grow.json').data.text.length, 752953, 'the file as it was last taken stays');
  // Under FILES_MIN_FREE_MB (500 MB) a new file is refused, and so is a readable one saved again larger.
  const big = roomy({ free: () => free, minFree: 500 * MB, quota: 2048 * MB });
  const bput = (id, k) => call(big.kb, 'PUT', '/kb/' + id, { account: big.account, body: { data: { text: 'k'.repeat(k) } } });
  assert.equal((await bput('grow2', 1000000)).status, 200);
  free = 480 * MB;
  let r = await bput('new-one', 10);
  assert.deepEqual([r.status, r.body], [507, { error: 'disk' }]);
  const grown = [];
  n = 1000000;
  for (let i = 0; i < 4; i++) { n = Math.floor(n * 1.45); r = await bput('grow2', n); grown.push([r.status, r.body.error]); }
  assert.deepEqual(grown, [[507, 'disk'], [507, 'disk'], [507, 'disk'], [507, 'disk']]);
  assert.equal(big.files.disk.get('/users/ann/kb/grow2.json').data.text.length, 1000000);
  // The same file saved again as it is, or smaller, is taken there (what it adds is nothing), and so is its sealed copy.
  assert.equal((await bput('grow2', 1000000)).status, 200, 'saved again at the same size');
  assert.equal((await bput('grow2', 900000)).status, 200, 'saved again smaller');
  r = await call(big.kb, 'PUT', '/kb/grow2', { account: big.account, body: { data: sealedOf('k'.repeat(900000)) } });
  assert.equal(r.status, 200, 'sealed as encryption is turned on');
  assert.ok(big.files.disk.get('/users/ann/kb/grow2.json').data.enc);
  // A sealed file saved again sealed and larger (it was sealed already) is no seal of a readable copy: refused.
  r = await call(big.kb, 'PUT', '/kb/grow2', { account: big.account, body: { data: sealedOf('k'.repeat(1200000)) } });
  assert.deepEqual([r.status, r.body], [507, { error: 'disk' }]);
  r = await call(big.kb, 'PUT', '/kb/grow2', { account: big.account, body: { data: sealedOf('k'.repeat(900000)) } });
  assert.equal(r.status, 200, 'sealed again at the same size (a new passphrase)');
});

test('the old record is read only when a sealed copy that is larger decides it', async () => {
  const { files, kb, account } = roomy({ quota: 1024 * MB });
  let reads = 0; const read = files.readJson; files.readJson = (...a) => { reads++; return read(...a); };
  const put = data => call(kb, 'PUT', '/kb/doc-1', { account, body: { data } });
  assert.equal((await put({ text: 'a'.repeat(1000) })).status, 200);
  assert.equal((await put({ text: 'b'.repeat(1000) })).status, 200);
  assert.equal((await put({ text: 'c'.repeat(3000) })).status, 200);
  assert.equal(reads, 0, 'a readable record saved again is not read');
  assert.equal((await put(sealedOf('c'.repeat(3000)))).status, 200);
  assert.equal(reads, 1, 'a larger sealed copy reads the old record once, to see that it was readable');
});
