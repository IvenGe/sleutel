'use strict';
// Revision numbers (lib/revisions.js), with a clock that only moves when the test says so.
const test = require('node:test');
const assert = require('node:assert/strict');
const createRevisions = require('../../lib/revisions');
const { fakeClock } = require('./fakes');

test('a revision number is the time of the change', () => {
  const clock = fakeClock(1700000000000), revisions = createRevisions({ now: clock.now });
  assert.equal(revisions.next(), 1700000000000);
  clock.tick(1500); assert.equal(revisions.next(), 1700000001500);
});

test('two changes in the same millisecond still get different numbers, the later one the higher', () => {
  const clock = fakeClock(1700000000000), revisions = createRevisions({ now: clock.now });
  assert.deepEqual([revisions.next(), revisions.next(), revisions.next()], [1700000000000, 1700000000001, 1700000000002]);
  clock.tick(1); assert.equal(revisions.next(), 1700000000003);      // the clock is behind the numbers now
  clock.tick(1000); assert.equal(revisions.next(), 1700000001001);   // and has caught up again
});

test('the numbers never go back, also when the clock is put back', () => {
  const clock = fakeClock(1700000000000), revisions = createRevisions({ now: clock.now });
  revisions.next(); clock.set(1600000000000);
  assert.equal(revisions.next(), 1700000000001); assert.equal(revisions.next(), 1700000000002);
});

test('last gives the last number that was given out, without giving out a new one', () => {
  const clock = fakeClock(1700000000000), revisions = createRevisions({ now: clock.now });
  assert.equal(revisions.last(), 0);
  revisions.next(); revisions.next();
  assert.equal(revisions.last(), 1700000000001); assert.equal(revisions.last(), 1700000000001);
});

test('every set of numbers counts for itself', () => {
  const clock = fakeClock(5), a = createRevisions({ now: clock.now }), b = createRevisions({ now: clock.now });
  a.next(); a.next();
  assert.equal(a.last(), 6); assert.equal(b.last(), 0); assert.equal(b.next(), 5);
});
