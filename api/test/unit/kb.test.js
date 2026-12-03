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
