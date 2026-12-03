'use strict';
// Revision numbers: every change of a record gets a number that is higher than every number given out before,
// and a device asks for everything after the number it saw last. The numbers follow the clock, so they also say
// when; they never go back, not when the clock does and not when two changes fall in the same millisecond.

module.exports = function createRevisions({ now }) {
  let last = 0;
  return {
    next: () => (last = Math.max(last + 1, now())),   // the number for a change that is made now
    last: () => last,                                 // the last number that was given out (0: none since the server started)
  };
};
