// Random histories of three pages of Release 1 on the page's own rules (web/app/core/sync-rules.js) and the server of
// Release 1 on its own rules (api/lib/sync-rules.js): SYNC-DESIGN 9.5 for P1 (./sim.mjs says what happens in a history
// and what is checked after it, ./device.mjs what the page does). A history that breaks a promise names its seed.
//   node --test test/unit/sync-sim/p1/sim.test.mjs        (SIM_SEEDS=4000 for more histories)
//   node test/unit/sync-sim/p1/sim.mjs 300 1                (the same histories, with their statistics)
import test from 'node:test';
import assert from 'node:assert/strict';
import { history, stats } from './sim.mjs';

const N = Number(process.env.SIM_SEEDS) || 300, FIRST = 1;
test(`P1 on the page's rules: ${N} random histories (seeds ${FIRST} to ${FIRST + N - 1}) keep every promise: nothing written is lost, nothing is deleted that nobody deleted, every device ends equal to the server`, () => {
  const broken = [];
  for (let seed = FIRST; seed < FIRST + N; seed++) {
    try { history(seed); } catch (e) { broken.push(e && /^seed /.test(e.message) ? e.message : `seed ${seed}: ${e && e.stack}`); }
  }
  assert.deepEqual(broken.slice(0, 20), [], `${broken.length} of ${N} histories broke a promise`);
  // the histories reach what they are for: merges that keep both sides, deletes, restores, full storage, tasks
  for (const k of ['kept', 'deletes', 'restores', 'restarts', 'stale', 'slim', 'tasks']) assert.ok(stats[k] > N / 10, `${k}: ${stats[k]}`);
});
