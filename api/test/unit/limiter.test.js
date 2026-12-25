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

test('who was not let through in the last minute is forgotten, so the list does not grow with everyone who ever came by', () => {
  const clock = fakeClock(), allowed = createLimiter({ max: 2, now: clock.now });
  for (let k = 0; k < 1000; k++) allowed('person-' + k);
  assert.equal(allowed.remembered(), 1000);
  clock.tick(45000); assert.equal(allowed('ann'), true); assert.equal(allowed('ann'), true);      // Ann comes by 45 s later
  clock.tick(20000); assert.equal(allowed('bob'), true);                                           // and Bob 20 s after that: the thousand are a minute old
  assert.equal(allowed.remembered(), 2);
  assert.equal(allowed('ann'), false);                                                             // what still counts is kept: Ann's minute is full
  clock.tick(60000); assert.equal(allowed('cas'), true);
  assert.equal(allowed.remembered(), 1);
  assert.equal(allowed('person-5'), true);                                                         // and who was forgotten starts afresh
});

test('a clock that is put back does not stop the forgetting', () => {
  const clock = fakeClock(), allowed = createLimiter({ max: 1, now: clock.now });
  clock.tick(3600e3); allowed('ann');
  clock.tick(-3600e3); assert.equal(allowed('bob'), true);      // an hour back
  clock.tick(60000); assert.equal(allowed('cas'), true);
  assert.equal(allowed.remembered(), 2);                         // Bob is forgotten; Ann, whose call lies in the future now, is kept until it is a minute old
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

test('a limiter can count over another stretch of time than a minute: 10 pairing codes an hour (paired devices)', () => {
  const clock = fakeClock(), allowed = createLimiter({ max: 10, per: 3600e3, now: clock.now });
  for (let k = 0; k < 10; k++) { assert.equal(allowed('ann'), true); clock.tick(60000); }
  assert.equal(allowed('ann'), false, 'the eleventh within the hour');
  clock.tick(3600e3 - 10 * 60000); assert.equal(allowed('ann'), true, 'an hour after the first one, its place is free');
  assert.equal(allowed('ann'), false);
  clock.tick(2 * 3600e3); allowed('bob');
  assert.equal(allowed.remembered(), 1, 'who was not let through within the stretch is forgotten');
});

test('most: a limiter that only helps counts at most so many people at once; a new one past that goes through uncounted', () => {
  const clock = fakeClock(), allowed = createLimiter({ max: 1, now: clock.now, most: 3 });
  assert.deepEqual(['a', 'b', 'c'].map(allowed), [true, true, true]);
  assert.equal(allowed('a'), false, 'one already counted is still held to its count');
  assert.deepEqual(['d', 'e', 'd'].map(allowed), [true, true, true], 'new ones go on to the guard behind it, and are not remembered');
  assert.equal(allowed.remembered(), 3);
  clock.tick(60000);
  assert.equal(allowed('d'), true); assert.equal(allowed('d'), false, 'a minute later the old ones are forgotten and d is counted');
  assert.equal(createLimiter({ max: 1, now: clock.now }).remembered(), 0, 'without most nothing changes');
});
