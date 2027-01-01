'use strict';
// The rules of the file store (lib/file-rules.js): what the id of a file looks like, how a file is cut into parts,
// what a create may ask for, what a Range header asks for, and when a file goes (the table of contract1 section 6).
// Pure: no disk, no clock, no settings.
const test = require('node:test');
const assert = require('node:assert/strict');
const rules = require('../../lib/file-rules');
const { FID, isFid, N, isSha, PART_MIN, MAX_PARTS, MAX_FILES, PARALLEL, WAIT_MS, UPLOAD_MS, partsOf, want, checkCreate, checkRoom, parseRange, fileFate, limitsOf } = rules;

const MB = 1024 * 1024, DAY = 86400e3, HOUR = 3600e3;
const LIMITS = { maxFile: 256 * MB, part: 8 * MB, quota: 2048 * MB, minFree: 2048 * MB, graceMs: 7 * DAY };

test('the constants are the ones of the contract', () => {
  assert.deepEqual({ PART_MIN, MAX_PARTS, MAX_FILES, PARALLEL, WAIT_MS, UPLOAD_MS }, { PART_MIN: 65536, MAX_PARTS: 10000, MAX_FILES: 10000, PARALLEL: 4, WAIT_MS: 7 * DAY, UPLOAD_MS: 24 * HOUR });
  assert.equal(FID.source, '^[A-Za-z0-9_-]{16,64}$');
});

test('the id of a file: 16 to 64 letters, digits, _ and -, and only a text', () => {
  for (const ok of ['a'.repeat(16), 'A0_-'.repeat(4), 'x'.repeat(64), 'AbCdEfGhIjKlMnOpQrStUv']) assert.equal(isFid(ok), true, ok);
  for (const bad of ['a'.repeat(15), 'a'.repeat(65), 'a'.repeat(15) + '.', 'a'.repeat(8) + '/' + 'a'.repeat(8), 'a'.repeat(14) + '%2', 'a'.repeat(16) + ' ', '', '..'.repeat(8),
    1234567890123456, ['a'.repeat(16)], null, undefined, { length: 16 }]) assert.equal(isFid(bad), false, String(bad));
});

test('the number of a part: 0 to 9999 without leading zeros; a sha: 64 lowercase hex', () => {
  for (const ok of ['0', '1', '9', '10', '9999']) assert.ok(N.test(ok), ok);
  for (const bad of ['00', '01', '10000', '-1', '1.0', ' 1', 'a', '']) assert.ok(!N.test(bad), bad);
  assert.equal(isSha('ab'.repeat(32)), true);
  for (const bad of ['AB'.repeat(32), 'ab'.repeat(31), 'ab'.repeat(33), 'g'.repeat(64), undefined, 12]) assert.equal(isSha(bad), false, String(bad));
});

test('a file is cut into parts of `part` bytes, the last one holds what is left', () => {
  assert.equal(partsOf(3 * PART_MIN, PART_MIN), 3);                      // size = k x part: k parts, all whole
  assert.deepEqual([0, 1, 2].map(n => want(3 * PART_MIN, PART_MIN, n)), [PART_MIN, PART_MIN, PART_MIN]);
  assert.equal(partsOf(3 * PART_MIN + 1, PART_MIN), 4);
  assert.deepEqual([0, 1, 2, 3].map(n => want(3 * PART_MIN + 1, PART_MIN, n)), [PART_MIN, PART_MIN, PART_MIN, 1]);
  assert.equal(partsOf(1, PART_MIN), 1); assert.equal(want(1, PART_MIN, 0), 1);       // smaller than a part: one part of its size
  assert.equal(partsOf(PART_MIN - 1, PART_MIN), 1); assert.equal(want(PART_MIN - 1, PART_MIN, 0), PART_MIN - 1);
  assert.equal(partsOf(MAX_PARTS * PART_MIN, PART_MIN), 10000); assert.equal(want(MAX_PARTS * PART_MIN, PART_MIN, 9999), PART_MIN);
  assert.equal(partsOf(20 * MB, 8 * MB), 3); assert.deepEqual([0, 1, 2].map(n => want(20 * MB, 8 * MB, n)), [8 * MB, 8 * MB, 4 * MB]);
});

test('a create: the size, then the limit, then the part; other keys are ignored', () => {
  assert.equal(checkCreate({ size: 1, part: PART_MIN }, LIMITS), null);
  assert.equal(checkCreate({ size: 256 * MB, part: 8 * MB, name: 'secret.pdf', type: 'application/pdf' }, LIMITS), null);
  for (const size of [undefined, null, 0, -1, 1.5, '5', NaN, Infinity, 2 ** 53, [1], true])
    assert.deepEqual(checkCreate({ size, part: PART_MIN }, LIMITS), [400, { error: 'size' }], String(size));
  assert.deepEqual(checkCreate({ size: 256 * MB + 1, part: 8 * MB }, LIMITS), [413, { error: 'too large', maxFile: 256 * MB }]);
  assert.deepEqual(checkCreate({ size: 256 * MB + 1, part: 'x' }, LIMITS), [413, { error: 'too large', maxFile: 256 * MB }], 'the size comes before the part');
  const part = [400, { error: 'part', min: PART_MIN, max: 8 * MB }];
  for (const p of [undefined, PART_MIN - 1, 8 * MB + 1, PART_MIN + 0.5, String(PART_MIN), 0, -PART_MIN]) assert.deepEqual(checkCreate({ size: 100, part: p }, LIMITS), part, String(p));
  assert.equal(checkCreate({ size: 100, part: 8 * MB }, LIMITS), null, 'a part may be larger than the file');
  const big = { ...LIMITS, maxFile: 1024 * MB };
  assert.equal(checkCreate({ size: MAX_PARTS * PART_MIN, part: PART_MIN }, big), null, '10000 parts');
  assert.deepEqual(checkCreate({ size: MAX_PARTS * PART_MIN + 1, part: PART_MIN }, big), part, '10001 parts are refused');
  assert.deepEqual(checkCreate(null, LIMITS), [400, { error: 'size' }]);
});

test('room for a new file: the quota, then the count, then the free disk', () => {
  const room = (size, used, count, free) => checkRoom(size, LIMITS, { used, count, free });
  assert.equal(room(10, 2048 * MB - 10, 0, Infinity), null, 'up to the quota exactly');
  assert.deepEqual(room(11, 2048 * MB - 10, 0, Infinity), [507, { error: 'quota', used: 2048 * MB - 10, quota: 2048 * MB }]);
  assert.equal(room(10, 0, MAX_FILES - 1, Infinity), null);
  assert.deepEqual(room(10, 0, MAX_FILES, Infinity), [507, { error: 'count', max: 10000 }]);
  assert.equal(room(10, 0, 0, 2048 * MB + 10), null, 'free space minus the size may be exactly the minimum');
  assert.deepEqual(room(11, 0, 0, 2048 * MB + 10), [507, { error: 'disk' }]);
  assert.equal(checkRoom(10, { ...LIMITS, minFree: 0 }, { used: 0, count: 0, free: 10 }), null, 'tests set FILES_MIN_FREE_MB=0');
  // A copy (its parts are links to those of a finished file) counts in the quota, but takes nothing on the disk.
  assert.equal(checkRoom(MB, LIMITS, { used: 0, count: 0, free: 2048 * MB, takes: 0 }), null, 'a copy needs no free space but the minimum');
  assert.deepEqual(checkRoom(MB, LIMITS, { used: 0, count: 0, free: 2048 * MB - 1, takes: 0 }), [507, { error: 'disk' }], 'and the disk keeps its minimum');
  assert.deepEqual(checkRoom(11, LIMITS, { used: 2048 * MB - 10, count: 0, free: Infinity, takes: 0 }), [507, { error: 'quota', used: 2048 * MB - 10, quota: 2048 * MB }]);
});

test('a Range header: one byte range is taken, a suffix too; past the end is 416; several ranges and junk mean the whole file', () => {
  const S = 100;
  assert.equal(parseRange(undefined, S), null);
  assert.equal(parseRange('', S), null);
  assert.deepEqual(parseRange('bytes=0-9', S), { start: 0, end: 9 });
  assert.deepEqual(parseRange('bytes=10-', S), { start: 10, end: 99 });
  assert.deepEqual(parseRange('bytes=-10', S), { start: 90, end: 99 });
  assert.deepEqual(parseRange('bytes=-200', S), { start: 0, end: 99 }, 'a suffix longer than the file is the whole file');
  assert.deepEqual(parseRange('bytes=90-200', S), { start: 90, end: 99 }, 'an end past the file is the last byte');
  assert.deepEqual(parseRange('bytes=99-99', S), { start: 99, end: 99 });
  assert.deepEqual(parseRange('Bytes=1-2', S), { start: 1, end: 2 }, 'the unit is read in any case');
  for (const past of ['bytes=100-', 'bytes=100-200', 'bytes=-0', 'bytes=99999999999999999999-']) assert.equal(parseRange(past, S), 'unsatisfiable', past);
  for (const junk of ['bytes=0-1,5-6', 'bytes=0-1, 5-6', 'bytes=5-1', 'bytes=1000-1', 'items=0-5', 'bytes=abc', 'bytes=-', 'bytes=1-2-3', '0-5', 'bytes 0-5', 'bytes=0x1-2'])
    assert.equal(parseRange(junk, S), null, junk);
  assert.deepEqual(parseRange(` bytes = ${'1'.repeat(15)} - ${'2'.repeat(15)} `, 1e15), { start: 111111111111111, end: 222222222222222 }, 'a real range with every space it may have is taken');
});

test('a long Range header is no range, and is read in no time: it never holds the server up for the others', () => {
  // A pattern with spaces around an empty number takes time that grows with the square of the header's length: 15000
  // spaces took some 90 ms of the one event loop that serves every account.
  for (const header of ['bytes=' + ' '.repeat(15000) + 'x', 'bytes=0-' + ' '.repeat(15000) + 'x', ' '.repeat(15000) + 'bytes=0-1', 'bytes=0-1' + ' '.repeat(200)]) {
    const t0 = process.hrtime.bigint(), r = parseRange(header, 100), ms = Number(process.hrtime.bigint() - t0) / 1e6;
    assert.equal(r, null, header.trim());
    assert.ok(ms < 5, `${ms.toFixed(1)} ms for a header of ${header.length} characters`);
  }
});

test('when a file goes: the table of the contract, row by row', () => {
  const G = 7 * DAY, at = Date.UTC(2026, 5, 1), now = at;
  const due = (row, grace = G) => fileFate({ done: at, at, ...row }, now, grace).due;
  // a finished file
  for (const state of ['live', 'trash', 'proposal']) assert.equal(due({ state }), null, state);
  assert.equal(due({ state: 'deleted', deletedAt: at + 5 }), at + 5 + G, 'deleted at d, at <= d: d + grace');
  assert.equal(due({ state: 'deleted', deletedAt: at }), at + G, 'at = d counts as before the delete');
  assert.equal(due({ state: 'deleted', deletedAt: at + 5 }, 0), at + 5, 'grace 0: at d');
  assert.equal(due({ state: 'deleted', deletedAt: at - 5 }), at + WAIT_MS, 'at > d: it came after the delete, at + 7 days');
  assert.equal(due({ state: 'deleted', deletedAt: at - 5 }, 0), at + WAIT_MS, 'also with grace 0');
  assert.equal(due({ state: 'waiting' }), at + WAIT_MS, 'a chat being made: at + 7 days');
  assert.equal(due({ state: 'deleted', deletedAt: 'x' }), at + WAIT_MS, 'a tombstone that is no number counts as waiting');
  // an upload (done 0): min(at + 24 h, the row)
  const up = (row, grace = G) => fileFate({ done: 0, at, ...row }, now, grace).due;
  for (const state of ['live', 'trash', 'proposal']) assert.equal(up({ state }), at + UPLOAD_MS, state);
  assert.equal(up({ state: 'deleted', deletedAt: at + 5 }), at + UPLOAD_MS, 'd + 7 d is later than at + 24 h');
  assert.equal(up({ state: 'deleted', deletedAt: at + 5 }, 0), at + 5, 'd is earlier than at + 24 h');
  assert.equal(up({ state: 'deleted', deletedAt: at - 5 }), at + UPLOAD_MS);
  assert.equal(up({ state: 'waiting' }), at + UPLOAD_MS);
});

test('a file goes at the first look at or after its due time, never before', () => {
  const at = 1e12, row = { state: 'waiting', at, done: at };
  assert.deepEqual(fileFate(row, at + WAIT_MS - 1, 0), { due: at + WAIT_MS, go: false });
  assert.deepEqual(fileFate(row, at + WAIT_MS, 0), { due: at + WAIT_MS, go: true });
  assert.deepEqual(fileFate({ ...row, state: 'live' }, at + 1e15, 0), { due: null, go: false });
});

test('the limits as GET /files tells them, from config.files', () => {
  assert.deepEqual(limitsOf(LIMITS), { maxFile: 256 * MB, partMin: 65536, partMax: 8 * MB, quota: 2048 * MB, graceDays: 7, waitDays: 7, uploadHours: 24, parallel: 4 });
  assert.equal(limitsOf({ ...LIMITS, graceMs: 0 }).graceDays, 0);
});

// The floor of sync (IMPROVE3): what the disk keeps free under chats, settings, projects, shared links and scheduled
// tasks: its last 64 MB, or FILES_MIN_FREE_MB (minFree) if that is lower; none with a minFree of 0. noRoom(free, dir,
// bytes, minFree): whether writing bytes more would take the disk under it; never without free (a part built without
// the free space of the disk, as a unit test may).
test('the floor of sync is the last 64 MB of the disk, or FILES_MIN_FREE_MB if that is lower, and a write is refused under it', () => {
  const { syncFloor, noRoom } = rules;
  assert.deepEqual([syncFloor(2048 * MB), syncFloor(64 * MB), syncFloor(40 * MB), syncFloor(0), syncFloor(-5), syncFloor(undefined)], [64 * MB, 64 * MB, 40 * MB, 0, 0, 0]);
  const asked = [], free = n => dir => { asked.push(dir); return n; };
  assert.equal(noRoom(free(10 * MB), '/users/ann', 100, 2048 * MB), true, 'ten MB left');
  assert.equal(noRoom(free(100 * MB), '/users/ann', 100, 2048 * MB), false, 'room enough');
  assert.equal(noRoom(free(65 * MB), '/users/ann', 2 * MB, 2048 * MB), true, 'what it writes counts');
  assert.equal(noRoom(free(50 * MB), '/users/ann', 100, 40 * MB), false, 'above a floor of 40 MB');
  assert.equal(noRoom(free(39 * MB), '/users/ann', 100, 40 * MB), true, 'under a floor of 40 MB');
  assert.equal(noRoom(free(0), '/users/ann', 100, 0), false, 'FILES_MIN_FREE_MB 0 refuses nothing');
  assert.equal(noRoom(null, '/users/ann', 100, 2048 * MB), false, 'without free nothing is refused');
  assert.ok(asked.every(d => d === '/users/ann'), 'the free space is read on the account folder');
});
