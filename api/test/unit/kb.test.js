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
  assert.deepEqual((await call(kb, 'GET', '/kb', { account })).body, { docs: [], quota: null, most: 1000 });
  await call(kb, 'PUT', '/kb/doc-1', { account, body: { data: 'aaaa' } });
  await call(kb, 'PUT', '/kb/doc-2', { account, body: { data: 'bb' } });
  files.disk.set('/users/ann/kb/doc-1.json.4242.1.tmp', {});       // left behind by a write that was cut off
  files.disk.set('/users/ann/kb/old.json', { rev: 5, data: 'no size yet' });
  files.disk.set('/users/ann/kb/empty.json', null);
  const r = await call(kb, 'GET', '/kb', { account });
  // Changed on purpose (IMPROVE4 note 3): each entry also says its size on the disk (bytes) and when it was written (at).
  assert.deepEqual(r.body.docs.sort((a, b) => a.id.localeCompare(b.id)).map(({ id, rev, size }) => ({ id, rev, size })), [{ id: 'doc-1', rev: 101, size: 6 }, { id: 'doc-2', rev: 102, size: 4 }, { id: 'old', rev: 5, size: 0 }]);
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

// The old record is read only to see whether a save may keep it again, and then only its head (the keys before data, from
// its first bytes, as files.js readProposalHead reads one), never its data: a project file can be 3,000,000 characters.
test('the old record is never read whole, and its head only when the save may keep it again', async () => {
  const { files, kb, account } = roomy({ quota: 1024 * MB });
  let whole = 0, heads = 0; const read = files.readJson, text = files.readText, head = files.readProposalHead;
  files.readJson = (...a) => { whole++; return read(...a); }; files.readText = (...a) => { whole++; return text(...a); };
  files.readProposalHead = (...a) => { heads++; return head(...a); };
  const put = data => call(kb, 'PUT', '/kb/doc-1', { account, body: { data } });
  assert.equal((await put({ text: 'a'.repeat(1000) })).status, 200);
  assert.equal(heads, 0, 'a new file reads nothing');
  assert.equal((await put({ text: 'c'.repeat(9000) })).status, 200);
  assert.equal(heads, 0, 'nor does one saved again much larger: it is checked as a new one');
  assert.equal((await put({ text: 'b'.repeat(9000) })).status, 200);
  assert.equal(heads, 1, 'one saved again no larger reads the head of the old record');
  assert.equal((await put(sealedOf('c'.repeat(9000)))).status, 200);
  assert.equal(heads, 2, 'and so does its sealed copy');
  assert.equal(whole, 0, 'the old record is never read whole');
});

// A client that saved one file in turn readable and sealed (the server never looks inside data.enc) took the allowance
// again at every step: readable at the size of its sealed copy (no larger than that), then sealed half again as large as
// that, and so on. Under FILES_MIN_FREE_MB it grew one record by steps down to the last 64 MB of the disk, and with a
// small quota it kept a readable copy past it. The allowance is measured on the size the file had when it was last
// checked as a new one (from, kept in the head of the record): kept again, a file is sealed at most half again that
// size, and readable no larger than it (past the few bytes of its revision and of from). A readable copy saved again at
// the size of the sealed one, or a sealed one saved again larger, is checked as a new file.
const encOf = n => ({ enc: 'e'.repeat(n) });
test('a project file saved in turn readable and sealed grows once, by its seal, under the minimum of the disk', async () => {
  let free = 10 * 1024 * MB;
  const { files, kb, account } = roomy({ free: () => free, minFree: 500 * MB, quota: 2048 * MB });
  const f = '/users/ann/kb/alt2.json', size = () => files.size(f);
  const put = data => call(kb, 'PUT', '/kb/alt2', { account, body: { data } });
  assert.equal((await put({ text: 'k'.repeat(1000000) })).status, 200);
  const checked = size();
  free = 480 * MB;                                                     // a new file is refused now (the test above)
  const steps = []; let n = 1000000;
  for (let i = 0; i < 6; i++) {
    let before = size(), r = await put(encOf(Math.floor(n * 1.45)));
    steps.push(['sealed', r.status]); if (r.status === 200) { free -= Math.max(0, size() - before); n = Math.floor(n * 1.45); }
    before = size(); r = await put({ text: 'k'.repeat(n) });
    steps.push(['readable', r.status]); if (r.status === 200) free -= Math.max(0, size() - before);
  }
  assert.deepEqual(steps, [['sealed', 200], ...Array.from({ length: 11 }, (_, i) => [i % 2 ? 'sealed' : 'readable', 507])], 'only the seal of the readable file is taken');
  assert.ok(size() <= checked * 1.5 + 4096, `the file is ${size()} bytes, at most half again the ${checked} it was checked at`);
  assert.ok(files.disk.get(f).data.enc, 'its sealed copy stays');
  assert.ok(free >= 480 * MB - checked, 'the disk gave what the seal added and nothing more');
});

test('saved in turn readable and sealed, a project file keeps no readable copy past the quota', async () => {
  const { files, kb, account } = roomy({ free: () => 10 * 1024 * MB, minFree: 0, quota: 1 * MB });
  const f = '/users/ann/kb/alt1.json', put = data => call(kb, 'PUT', '/kb/alt1', { account, body: { data } });
  let n = 100000;
  assert.equal((await put({ text: 'k'.repeat(n) })).status, 200);
  const readable = [];                                                 // the sizes of the readable copies the server took
  let ended = false;
  for (let i = 0; i < 12 && !ended; i++) {
    const s = Math.floor(n * 1.45);
    if ((await put(encOf(s))).status !== 200) { ended = true; break; }
    n = s;
    if ((await put({ text: 'k'.repeat(n) })).status !== 200) { ended = true; break; }
    readable.push(files.size(f));
  }
  assert.ok(ended, 'the steps end with a refusal');
  assert.ok(readable.length && readable.every(b => b <= MB), `every readable copy taken is within the quota of 1 MB: ${readable}`);
  assert.ok(files.size(f) <= 1.5 * MB, 'a sealed copy takes the account to half again its quota at the most');
  if (!files.disk.get(f).data.enc) assert.ok(files.size(f) <= MB, 'the copy that stays readable is within the quota');
});

// The few bytes a save again may add (its revision) were taken again at every save: a readable file saved again a few
// bytes larger each time grew without end under the minimum of the disk. They are counted from the size it was checked at.
test('a readable project file saved again a few bytes larger each time grows by them once under the minimum', async () => {
  let free = 10 * 1024 * MB;
  const { files, kb, account } = roomy({ free: () => free, minFree: 500 * MB, quota: 2048 * MB });
  const put = n => call(kb, 'PUT', '/kb/doc-1', { account, body: { data: { text: 'k'.repeat(n) } } });
  assert.equal((await put(1000000)).status, 200);
  free = 480 * MB;
  const got = [];
  for (let i = 1; i <= 4; i++) got.push((await put(1000000 + 30 * i)).status);
  assert.deepEqual(got, [200, 507, 507, 507]);
  assert.equal(files.disk.get('/users/ann/kb/doc-1.json').data.text.length, 1000030);
  assert.equal((await put(1000000)).status, 200, 'saved again as it was checked');
  assert.equal((await put(1000030)).status, 200, 'and a few bytes larger again: still within what it may add');
});

// On the disk: what a save again reads of the old record is its first bytes, never the whole file.
test('on the disk a project file saved again, sealed and readable again reads only the head of the old record', async t => {
  const fs = require('fs'), os = require('os'), path = require('path'), createFiles = require('../../lib/files');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sleutel-kb-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  let rev = 1700000000000;
  const kb = createKb({ files: createFiles({ now: Date.now, pid: process.pid }), nextRev: () => ++rev, free: () => 100 * 1024 * MB, minFree: 10 * MB, quota: 1024 * MB });
  const account = { dir: path.join(root, 'ann') }, file = path.join(root, 'ann', 'kb', 'doc-1.json');
  const put = data => call(kb, 'PUT', '/kb/doc-1', { account, body: { data } });
  const text = 'k'.repeat(2 * MB);
  assert.equal((await put({ text })).status, 200);
  const { openSync, readSync, readFileSync, closeSync } = fs, ours = new Set(), read = { whole: 0, bytes: 0 };
  fs.openSync = (p, ...a) => { const fd = openSync(p, ...a); if (String(p) === file) ours.add(fd); return fd; };
  fs.closeSync = fd => { ours.delete(fd); return closeSync(fd); };
  fs.readSync = (fd, ...a) => { const n = readSync(fd, ...a); if (ours.has(fd)) read.bytes += n; return n; };
  fs.readFileSync = (p, ...a) => { if (String(p) === file) read.whole++; return readFileSync(p, ...a); };
  t.after(() => Object.assign(fs, { openSync, readSync, readFileSync, closeSync }));
  assert.equal((await put({ text })).status, 200, 'saved again as it is');
  assert.equal((await put(sealedOf(text))).status, 200, 'sealed as encryption is turned on');
  assert.equal((await put({ text })).status, 200, 'readable again as it is turned off');
  assert.equal(read.whole, 0, 'the old record is never read whole');
  assert.ok(read.bytes <= 3 * 16384, `${read.bytes} bytes of the old records were read: their heads only`);
});

// A listing of the kb folder that the disk refuses for a moment (EIO) is never taken for an empty folder: a save would
// pass the quota on an empty list, so PUT /kb answers 500 (the router's answer to a route that throws) and writes
// nothing, and GET /kb answers 500, which the page takes as 'the server cannot say' (features/kb.js maybeSealed). A
// folder that is not there is still empty. refusing(files, code) makes every listing of /users/ann/kb fail with code:
// files.names gives [] for it, as files.js names does for any failure, and files.namesStrict throws it.
const KB_DIR = '/users/ann/kb';
function refusing(files, code) {
  const names = files.names, strict = files.namesStrict;
  files.names = dir => (dir === KB_DIR ? [] : names(dir));
  files.namesStrict = dir => { if (dir === KB_DIR) { if (code === 'ENOENT') return []; throw Object.assign(new Error(`${code}: refused, scandir '${dir}'`), { code }); } return strict(dir); };
  return () => Object.assign(files, { names, namesStrict: strict });
}
test('a listing of the project files that the disk refuses makes PUT /kb and GET /kb fail (500) and write nothing, never pass the quota', async () => {
  const { files, kb, account } = roomy({ quota: 3 * MB });
  const put = (id, data) => call(kb, 'PUT', '/kb/' + id, { account, body: { data } });
  const mb = n => ({ text: 'y'.repeat(n * MB - 100) });
  assert.equal((await put('doc-1', mb(1))).status, 200);
  assert.equal((await put('doc-2', mb(1))).status, 200);
  const back = refusing(files, 'EIO');
  await assert.rejects(put('doc-3', mb(2)), /EIO/, 'not 200: the two other files would be counted as none');
  assert.equal(files.disk.has(KB_DIR + '/doc-3.json'), false, 'nothing is written');
  await assert.rejects(call(kb, 'GET', '/kb', { account }), /EIO/, 'not an empty list');
  back();
  assert.deepEqual([(await put('doc-3', mb(2))).status], [507], 'once the disk lists again, the quota counts');
  assert.deepEqual((await call(kb, 'GET', '/kb', { account })).body.docs.map(d => d.id).sort(), ['doc-1', 'doc-2']);
});

test('a kb folder that is not there (ENOENT) is still empty: the first file is saved, and the list is empty', async () => {
  const { files, kb, account } = roomy();
  const back = refusing(files, 'ENOENT');
  assert.deepEqual((await call(kb, 'GET', '/kb', { account })).body.docs, []);
  assert.equal((await call(kb, 'PUT', '/kb/doc-1', { account, body: { data: 'x' } })).status, 200);
  back();
});

// The list of project files is read from the heads of their records (files.readProposalHead: the keys before data,
// from the first bytes of the file), never from the whole record: a person with many large project files no longer
// holds the server up each time the list is asked. Each entry says its size on the disk (bytes, what the quota counts)
// and when it was last written (at, ms); the answer says the account's quota of project files (null when there is none)
// and the most files it may keep (most).
test('GET /kb reads the heads of the records only: id, rev, size, bytes and at of each, with the quota and the most files', async () => {
  const { files, kb, account } = roomy({ quota: 5 * MB });
  await call(kb, 'PUT', '/kb/doc-1', { account, body: { data: { text: 'aaaa' } } });
  await call(kb, 'PUT', '/kb/doc-2', { account, body: { data: { enc: 'v1:' + 'b'.repeat(40) } } });
  files.times.set(KB_DIR + '/doc-1.json', 1700000000123); files.times.set(KB_DIR + '/doc-2.json', 1700000000456);
  const readJson = files.readJson;
  files.readJson = (f, d) => { if (f.startsWith(KB_DIR + '/')) throw new Error('a record was read whole: ' + f); return readJson(f, d); };
  const r = await call(kb, 'GET', '/kb', { account });
  assert.equal(r.status, 200);
  assert.deepEqual(r.body.docs.sort((a, b) => a.id.localeCompare(b.id)), [
    { id: 'doc-1', rev: 101, size: 15, bytes: files.size(KB_DIR + '/doc-1.json'), at: 1700000000123 },
    { id: 'doc-2', rev: 102, size: 53, bytes: files.size(KB_DIR + '/doc-2.json'), at: 1700000000456 }]);
  assert.equal(r.body.quota, 5 * MB); assert.equal(r.body.most, 1000);
  assert.deepEqual(Object.keys(r.body), ['docs', 'quota', 'most']);
  const none = createKb({ files, nextRev: () => 1 });      // a part built without a quota
  assert.equal((await call(none, 'GET', '/kb', { account })).body.quota, null);
});

// Changed on purpose (IMPROVE4, the list trusts the head of a whole record only): old.json, whose data is a text (a page
// always sends an object), does not end as a whole record with object data does (files.revOf), so it is read whole too.
test('GET /kb reads a record whole only when its head gives no rev or it does not end as a whole record, and leaves out one that cannot be read at all', async () => {
  const { files, kb, account } = roomy();
  files.disk.set(KB_DIR + '/data-first.json', { data: 'x', rev: 7, size: 3 });       // keys in another order: the head has no rev
  files.disk.set(KB_DIR + '/old.json', { rev: 5, data: 'no size yet' });
  files.disk.set(KB_DIR + '/empty.json', null);
  files.disk.set(KB_DIR + '/broken.json', { rev: 9, size: 1, data: 'x' });
  const head = files.readProposalHead, whole = [];
  files.readProposalHead = f => { if (f.endsWith('/broken.json')) throw Object.assign(new Error('EIO: i/o error, read'), { code: 'EIO' }); return head(f); };
  const readJson = files.readJson;
  files.readJson = (f, d) => { whole.push(f.slice(KB_DIR.length + 1)); return f.endsWith('/broken.json') ? d : readJson(f, d); };
  const docs = (await call(kb, 'GET', '/kb', { account })).body.docs.sort((a, b) => a.id.localeCompare(b.id));
  assert.deepEqual(docs.map(d => [d.id, d.rev, d.size]), [['data-first', 7, 3], ['old', 5, 0]]);
  assert.deepEqual(whole.sort(), ['broken.json', 'data-first.json', 'empty.json', 'old.json']);
});

// On the disk: GET /kb trusts the head of a record only when the record is whole (files.revOf reads its first bytes and
// its last ones): one cut off where it was being written is read whole, and left out as it cannot be read, as before
// heads were read (GET /kb/<id> of it answers 404). A record whose data is no object is read whole and listed. When the
// stat of a record fails, its entry says neither bytes nor at (never 0: at 0 would read as sent in 1970).
function onDisk(t, more = {}) {
  const fs = require('fs'), os = require('os'), path = require('path'), createFiles = require('../../lib/files');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sleutel-kb-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  let rev = 1700000000000;
  const files = createFiles({ now: Date.now, pid: process.pid }), kb = createKb({ files, nextRev: () => ++rev, ...more });
  const account = { dir: path.join(root, 'ann') }, dir = path.join(root, 'ann', 'kb');
  fs.mkdirSync(dir, { recursive: true });
  const write = (id, text) => fs.writeFileSync(path.join(dir, id + '.json'), text);
  return { fs, path, files, kb, account, dir, write };
}
test('on the disk GET /kb leaves out a record cut off where it was written, as GET /kb/<id> does, and lists the whole ones', async t => {
  const { fs, path, kb, account, dir, write } = onDisk(t);
  write('whole000', JSON.stringify({ rev: 10, size: 900008, data: { text: 'w'.repeat(900000) } }));
  write('cut00000', JSON.stringify({ rev: 11, size: 900008, data: { text: 'q'.repeat(900000) } }).slice(0, 500000));
  write('plain000', JSON.stringify({ rev: 12, size: 7, data: 'a text' }));
  const docs = (await call(kb, 'GET', '/kb', { account })).body.docs.sort((a, b) => a.id.localeCompare(b.id));
  assert.deepEqual(docs.map(d => [d.id, d.rev, d.size]), [['plain000', 12, 7], ['whole000', 10, 900008]], 'the cut record is not listed');
  assert.equal((await call(kb, 'GET', '/kb/cut00000', { account })).status, 404, 'as it cannot be read');
  const whole = docs.find(d => d.id === 'whole000'), st = fs.statSync(path.join(dir, 'whole000.json'));
  assert.deepEqual([whole.bytes, whole.at], [st.size, Math.floor(st.mtimeMs)]);
});

test('on the disk a record whose stat fails is listed without bytes and without at, never at 0', async t => {
  const { fs, kb, account, write } = onDisk(t);
  write('fine0000', JSON.stringify({ rev: 1, size: 14, data: { text: 'ok' } }));
  write('nostat00', JSON.stringify({ rev: 2, size: 14, data: { text: 'no' } }));
  const statSync = fs.statSync;
  fs.statSync = function (p, ...a) { if (String(p).endsWith('nostat00.json')) throw Object.assign(new Error('EIO: i/o error, stat'), { code: 'EIO' }); return statSync.call(this, p, ...a); };
  t.after(() => { fs.statSync = statSync; });
  const docs = (await call(kb, 'GET', '/kb', { account })).body.docs.sort((a, b) => a.id.localeCompare(b.id));
  fs.statSync = statSync;
  assert.deepEqual(docs.find(d => d.id === 'nostat00'), { id: 'nostat00', rev: 2, size: 14 });
  const fine = docs.find(d => d.id === 'fine0000');
  assert.ok(fine.bytes > 0 && fine.at > 1.6e12, JSON.stringify(fine));
});

// The quota counts the other project files by their sizes on the disk. files.size gives 0 for a stat the disk refuses
// as well as for a file that is not there, so a save passed the quota while the stats of the others failed. Now such a
// stat fails the save (500, the router's answer to a route that throws) and nothing is written, as a refused listing does.
test('on the disk a save whose quota cannot be counted, as the stats of the other files fail, is refused and writes nothing', async t => {
  const { fs, path, kb, account, dir, write } = onDisk(t, { quota: 10 * MB });
  for (let i = 0; i < 9; i++) write('full000' + i, JSON.stringify({ rev: i, size: MB, data: { text: 'a'.repeat(MB) } }));
  const put = id => call(kb, 'PUT', '/kb/' + id, { account, body: { data: { text: 'n'.repeat(3 * MB) } } });
  const statSync = fs.statSync;
  fs.statSync = function (p, ...a) { if (/full000\d\.json$/.test(String(p))) throw Object.assign(new Error('EIO: i/o error, stat'), { code: 'EIO' }); return statSync.call(this, p, ...a); };
  t.after(() => { fs.statSync = statSync; });
  await assert.rejects(put('newfile0'), /EIO/, 'not 200 past the quota: the nine others would be counted as nothing');
  fs.statSync = statSync;
  assert.equal(fs.existsSync(path.join(dir, 'newfile0.json')), false, 'nothing is written');
  assert.deepEqual((await put('newfile0')).status, 507, 'once the disk answers again, the quota counts them');
  write('empty000', '');
  assert.equal((await call(kb, 'PUT', '/kb/small000', { account, body: { data: { text: 's' } } })).status, 200, 'an empty file and one that is not there count as 0; only a refused stat fails');
});

// IMPROVE5 (server-1): a read of a project file that the disk refuses for a moment (EMFILE under load, EIO) is no "Not
// found": the page would take the file for gone from the server. GET /kb/<id> answers 500 then (the router's answer to a
// route that throws), and the page keeps the file's mark and asks again; a file that is not there, or a record cut off
// where it was written, is still 404.
test('on the disk a read of a project file that the disk refuses answers 500, never 404; not there and cut off are still 404', async t => {
  const { fs, path, kb, account, dir, write } = onDisk(t);
  const put = await call(kb, 'PUT', '/kb/doc00001', { account, body: { data: { name: 'notes.md', text: 'readable text of a project file' } } });
  assert.equal(put.status, 200);
  const file = path.join(dir, 'doc00001.json'), readFileSync = fs.readFileSync;
  let left = 1;
  fs.readFileSync = function (f, ...a) { if (left > 0 && path.resolve(String(f)) === file) { left--; throw Object.assign(new Error('EMFILE: too many open files, open ' + f), { code: 'EMFILE' }); } return readFileSync.call(this, f, ...a); };
  t.after(() => { fs.readFileSync = readFileSync; });
  await assert.rejects(call(kb, 'GET', '/kb/doc00001', { account }), { code: 'EMFILE' }, 'not 404: the file is there');
  fs.readFileSync = readFileSync;
  const again = await call(kb, 'GET', '/kb/doc00001', { account });
  assert.equal(again.status, 200);
  assert.deepEqual(again.body, { rev: put.body.rev, size: JSON.stringify({ name: 'notes.md', text: 'readable text of a project file' }).length, data: { name: 'notes.md', text: 'readable text of a project file' } });
  assert.deepEqual([(await call(kb, 'GET', '/kb/doc00009', { account })).status, (await call(kb, 'GET', '/kb/doc00009', { account })).body], [404, { error: 'Not found' }], 'not there');
  write('cut00001', JSON.stringify({ rev: 11, size: 900008, data: { text: 'q'.repeat(900000) } }).slice(0, 500000));
  write('empty001', '');
  for (const id of ['cut00001', 'empty001']) assert.deepEqual([(await call(kb, 'GET', '/kb/' + id, { account })).status], [404], id + ': cut off, or empty');
});
