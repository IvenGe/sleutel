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
