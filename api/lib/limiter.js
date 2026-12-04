'use strict';
// "At most so many a minute per person." Reading web pages and sandbox commands each have a limiter of their own.

module.exports = function createLimiter({ max, now }) {
  const seen = new Map();   // per person: the moments in the last minute at which they were let through
  let tidied = now();
  // Once a minute, everyone who was not let through in the last minute is forgotten. Without that the list would
  // hold each person who ever came by, for as long as the server runs.
  function tidy(t) {
    if (t >= tidied && t - tidied < 60000) return;
    tidied = t;
    for (const [who, l] of seen) if (!l.some(x => t - x < 60000)) seen.delete(who);
  }
  // True when this person may go ahead, and counts it; false when the minute is full.
  function allowed(who) { const t = now(); tidy(t); const l = (seen.get(who) || []).filter(x => t - x < 60000); if (l.length >= max) return false; l.push(t); seen.set(who, l); return true; }
  allowed.remembered = () => seen.size;      // for how many people a count is kept right now
  return allowed;
};
