'use strict';
// One command at a time per sandbox: a second request for the same sandbox waits for the first.
// Other parts may only ask whether a sandbox has work right now (busy.has), so that they leave it alone.

// Returns { queued, busy }.
module.exports = function createQueue() {
  const running = new Map();                       // sandbox name -> promise of the last command that was queued for it
  function queued(key, fn) {
    const prev = running.get(key) || Promise.resolve(), p = prev.catch(() => {}).then(fn);
    running.set(key, p);
    return p.finally(() => { if (running.get(key) === p) running.delete(key); });
  }
  return { queued, busy: { has: key => running.has(key) } };
};
