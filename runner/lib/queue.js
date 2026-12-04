'use strict';
// One command at a time per sandbox: a second request for the same sandbox waits for the first, but not for ever.
// Other parts may only ask whether a sandbox has work right now (busy.has), so that they leave it alone.

// sleep(ms): a promise that ends after ms. Returns { queued, busy }.
module.exports = function createQueue({ sleep } = {}) {
  const running = new Map();                       // sandbox name -> promise of the last command that was queued for it
  // fn runs when the commands queued before it for that sandbox are done, and its answer is the answer. waitMs: how
  // long it may wait for that; when its turn has not come by then, fn never runs and the answer is what late() gives.
  // Its place in the line stays taken until the command before it is done, so the one after it waits for that one.
  function queued(key, fn, { waitMs = Infinity, late } = {}) {
    const prev = running.get(key);
    let state = 'waits';                           // then 'runs', or 'gave up'
    const p = (prev || Promise.resolve()).catch(() => {}).then(() => { if (state === 'gave up') return; state = 'runs'; return fn(); });
    running.set(key, p);
    const done = p.finally(() => { if (running.get(key) === p) running.delete(key); });
    if (!prev || !(waitMs < Infinity)) return done;
    return new Promise((resolve, reject) => {
      sleep(waitMs).then(() => { if (state === 'waits') { state = 'gave up'; resolve(late()); } });
      done.then(v => { if (state !== 'gave up') resolve(v); }, e => { if (state !== 'gave up') reject(e); });
    });
  }
  return { queued, busy: { has: key => running.has(key) } };
};
