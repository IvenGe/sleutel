// Design A's random histories (sim.mjs) under node --test: three devices and one server, on fixed seeds, and every
// promise of the design is checked after each history (sim.mjs says which). It fails on the first broken one and
// names the seeds. SYNC-DESIGN 9.5: 300 histories, a few seconds. More by hand: SIM_SEEDS=60000 node --test ...
// This drives design A's PROTOTYPE (./rules.mjs, ./model.mjs); ../server/a-on-rules.test.mjs drives the same devices
// against the server rules of api/lib/sync-rules.js, and the page part points the devices at the page's rules.
import test from 'node:test';
import assert from 'node:assert/strict';
import { history } from './sim.mjs';

const N = Number(process.env.SIM_SEEDS) || 300, FIRST = 1;

test(`design A: ${N} random histories (seeds ${FIRST} to ${FIRST + N - 1}) keep every promise: nothing written is lost, nothing is deleted that nobody deleted, every device ends equal to the server`, () => {
  const broken = [];
  for (let seed = FIRST; seed < FIRST + N; seed++) {
    try { history(seed); } catch (e) { broken.push(e.message); }
  }
  assert.deepEqual(broken.slice(0, 20), [], `${broken.length} of ${N} histories broke a promise`);
});
