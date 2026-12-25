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

// Histories that broke a promise beyond the 300 above (the 12000-history run of the data-loss lens), kept checked by seed.
// Seen failing before the repair: 4265 lost a title the same device had sent (p1Start row 1 sent an older stored copy over
// the copy a restored server went back to); 3473 left a device's view different from the server (p1Incoming row 5 merged a
// clean shortened copy without a base); 5169 lost a text written into a chat deleted here that the stored list still held
// (the start showed it again); 2861, 3718 and 4033 are Release 1's restoreDeletes limit for a delete made before a restore
// and sent after it, and 8637 a skill only a device that got an older storage back held, which the oracle now counts
// (both limits of the history itself, not of the page: ./sim.mjs).
test('P1 on the page\'s rules: the named histories 2861, 3473, 3718, 4033, 4265, 5169 and 8637 keep every promise', () => {
  const broken = [];
  for (const seed of [2861, 3473, 3718, 4033, 4265, 5169, 8637]) {
    try { history(seed); } catch (e) { broken.push(e && /^seed /.test(e.message) ? e.message : `seed ${seed}: ${e && e.stack}`); }
  }
  assert.deepEqual(broken, []);
});
