// Design A's scenarios and random histories (../a) on a server whose every decision is a rule of
// api/lib/sync-rules.js (./a-server.mjs over ./rules-server.mjs), in place of the prototype's own server: SYNC-DESIGN
// 9.5. The devices stay design A's prototypes until the page part brings the page's own rules. The histories here have
// more events than on the prototype, which its server does not know: the process killed in the middle of a change
// (and the repair at the next request), a restart (a new boot: each page runs its start check), pages of a pull from
// 200 bytes up, days that pass (the clock, and the clean-up of the trash); after each history the revisions were never
// below the clock, and no cursor handed out is above the account's revision.
//   node --test test/unit/sync-sim/server/a-on-rules.test.mjs        (SIM_SEEDS=2000 for more histories)
import test from 'node:test';
import assert from 'node:assert/strict';
import { history } from '../a/sim.mjs';
import { Server } from './a-server.mjs';
await import('../a/scenarios.test.mjs?server=rules');

const N = Number(process.env.SIM_SEEDS) || 300, FIRST = 1;
test(`on the server rules: design A, ${N} random histories (seeds ${FIRST} to ${FIRST + N - 1}) with crashes, restarts, pages and days keep every promise: nothing written is lost, nothing is deleted that nobody deleted, every device ends equal to the server`, () => {
  const broken = [];
  for (let seed = FIRST; seed < FIRST + N; seed++) {
    try { history(seed, { Server, events: true }); } catch (e) { broken.push(e.message); }
  }
  assert.deepEqual(broken.slice(0, 20), [], `${broken.length} of ${N} histories broke a promise`);
});
