'use strict';
// The small helpers everything else uses (lib/util.js) and the look at the disk of the server (lib/freespace.js).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { hash, fail, range, envList } = require('../../lib/util');
const createFreeSpace = require('../../lib/freespace');
const { tempDir } = require('./fakes');

test('a print of a text: always the same for the same text, 64 characters', () => {
  assert.equal(hash(''), 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855');
  assert.equal(hash('abc'), 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
  assert.notEqual(hash('abc'), hash('abd'));
});

test('a refusal is an error that carries the status to answer with', () => {
  const e = fail(507, 'The disk of the server is nearly full.');
  assert.ok(e instanceof Error);
  assert.deepEqual([e.code, e.message], [507, 'The disk of the server is nearly full.']);
});

test('a number that was asked for is brought within its limits; what is not a number counts as not asked', () => {
  assert.deepEqual([range(5, 1, 10, 3), range(0, 1, 10, 3), range(99, 1, 10, 3), range('7', 1, 10, 3), range(2.5, 1, 10, 3)], [5, 1, 10, 7, 2.5]);
  for (const v of [undefined, null, '', 'many', NaN, Infinity, -Infinity, {}, [1, 2]]) assert.equal(range(v, 1, 10, 3), 3, String(v));
  assert.deepEqual([range(true, 0, 10, 3), range([4], 0, 10, 3), range(' 6 ', 0, 10, 3)], [1, 4, 6], 'what reads as a number is one');
  assert.equal(range(5, 1, 10, 99), 5, 'the default is not capped: whoever gives it does that');
});

test('lists of variables are joined: a later one with the same name takes the place of the earlier one, where that stood', () => {
  assert.deepEqual(envList(['A=1', 'B=2'], ['C=3', 'A=9'], undefined, null, ['B=']), ['A=9', 'B=', 'C=3']);
  assert.deepEqual(envList(['PATH=/bin', 'FLAG', 'X=a=b'], ['FLAG=on', 'X=c']), ['PATH=/bin', 'FLAG=on', 'X=c'], 'a word without = is the name itself; the name ends at the first =');
  assert.deepEqual(envList(), []);
});

test('how much room the disk of the server has left, in MB; nothing when it cannot be looked at', t => {
  const dir = tempDir(t), free = createFreeSpace({ PROBE: dir })();
  assert.ok(Number.isInteger(free) && free >= 0, String(free));
  assert.equal(createFreeSpace({ PROBE: path.join(dir, 'not-there') })(), null);
  // With a disk that is made up: the blocks that an ordinary user may still use, times their size, in whole MB.
  const asked = [];
  t.mock.method(fs, 'statfsSync', p => { asked.push(p); return { bavail: 256255, bfree: 999999, blocks: 9999999, bsize: 4096 }; });
  assert.deepEqual([createFreeSpace({ PROBE: '/probe' })(), asked], [1000, ['/probe']]);
  t.mock.method(fs, 'statfsSync', () => ({ bavail: 12n, bsize: 1048576n }));
  assert.equal(createFreeSpace({ PROBE: '/probe' })(), 12, 'whichever kind of number the system gives');
});
