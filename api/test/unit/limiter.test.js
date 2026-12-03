'use strict';
// "At most so many a minute per person" (lib/limiter.js), with a clock that only moves when the test says so.
const test = require('node:test');
const assert = require('node:assert/strict');
const createLimiter = require('../../lib/limiter');
const { fakeClock } = require('./fakes');

test('lets the first ones through and refuses the next in the same minute', () => {
  const clock = fakeClock(), allowed = createLimiter({ max: 3, now: clock.now });
  assert.deepEqual([allowed('ann'), allowed('ann'), allowed('ann'), allowed('ann'), allowed('ann')], [true, true, true, false, false]);
});

test('everyone has a count of their own', () => {
  const clock = fakeClock(), allowed = createLimiter({ max: 1, now: clock.now });
  assert.equal(allowed('ann'), true); assert.equal(allowed('ann'), false);
  assert.equal(allowed('bob'), true); assert.equal(allowed('bob'), false);
});

test('a minute after a call, its place is free again', () => {
  const clock = fakeClock(), allowed = createLimiter({ max: 2, now: clock.now });
  assert.equal(allowed('ann'), true);            // at 0 s
  clock.tick(30000); assert.equal(allowed('ann'), true);    // at 30 s
  clock.tick(29999); assert.equal(allowed('ann'), false);   // at 59.999 s: both still count
  clock.tick(1); assert.equal(allowed('ann'), true);        // at 60 s: the first one is a minute old
  assert.equal(allowed('ann'), false);
  clock.tick(30000); assert.equal(allowed('ann'), true);    // at 90 s: the second one is too
});

test('a call that was refused does not count', () => {
  const clock = fakeClock(), allowed = createLimiter({ max: 1, now: clock.now });
  assert.equal(allowed('ann'), true);
  for (let k = 0; k < 50; k++) { clock.tick(1000); assert.equal(allowed('ann'), false); }      // keeps asking for 50 s
  clock.tick(10000); assert.equal(allowed('ann'), true);                                        // a minute after the one that got through
});

test('two limiters do not share their counts', () => {
  const clock = fakeClock(), pages = createLimiter({ max: 1, now: clock.now }), commands = createLimiter({ max: 1, now: clock.now });
  assert.equal(pages('ann'), true); assert.equal(commands('ann'), true); assert.equal(pages('ann'), false);
});

test('the limits of the API: 60 pages and 120 commands a minute', () => {
  for (const max of [60, 120]) {
    const clock = fakeClock(), allowed = createLimiter({ max, now: clock.now });
    let through = 0; for (let k = 0; k < max + 25; k++) if (allowed('ann')) through++;
    assert.equal(through, max);
  }
});
