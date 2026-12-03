'use strict';
// "At most so many a minute per person." Reading web pages and sandbox commands each have a limiter of their own.

module.exports = function createLimiter({ max, now }) {
  const seen = new Map();   // per person: the moments in the last minute at which they were let through
  // True when this person may go ahead, and counts it; false when the minute is full.
  return function allowed(who) { const t = now(), l = (seen.get(who) || []).filter(x => t - x < 60000); if (l.length >= max) return false; l.push(t); seen.set(who, l); return true; };
};
