'use strict';
// "At most so many a minute per person." Reading web pages and sandbox commands each have a limiter of their own.
// per: the stretch of time the count is over, in ms (a minute; pairing codes of paired devices count over an hour).
// most: how many people it counts at once at most, for a limiter that only helps a guard behind it and whose callers can
// name themselves (an address in a header): a new one past that is let through uncounted, to the guard, so made-up
// names cannot fill the memory.

module.exports = function createLimiter({ max, now, per = 60000, most = Infinity }) {
  const seen = new Map();   // per person: the moments in the last stretch at which they were let through
  let tidied = now();
  // Once a stretch, everyone who was not let through in the last one is forgotten. Without that the list would
  // hold each person who ever came by, for as long as the server runs.
  function tidy(t) {
    if (t >= tidied && t - tidied < per) return;
    tidied = t;
    for (const [who, l] of seen) if (!l.some(x => t - x < per)) seen.delete(who);
  }
  // True when this person may go ahead, and counts it; false when the stretch is full.
  function allowed(who) { const t = now(); tidy(t); if (seen.size >= most && !seen.has(who)) return true; const l = (seen.get(who) || []).filter(x => t - x < per); if (l.length >= max) return false; l.push(t); seen.set(who, l); return true; }
  allowed.remembered = () => seen.size;      // for how many people a count is kept right now
  return allowed;
};
