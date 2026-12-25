// The tests of the server with a page of Release 1 (api/test/sync-v1.test.js, its P1 model test/helpers/p1-model.mjs)
// run once more with the page's own merges (web/app/core/sync-rules.js: mergeChat, merge3) in place of the model's
// stand-ins: SYNC_P1_MERGES=page makes them the model's default (SYNC-DESIGN 10.1 step 2, the page part's step R6).
// The tests that pin what the stand-ins make of a merge, where the page's rules make something else on purpose, are
// KNOWN below with their reason; the lines that let them hold for both merges are in the page part's lines for the merge
// (api/ is the server part's). Every other test must pass. A KNOWN test that passes is reported, to be taken off.
//   node --test test/unit/sync-sim/p1-model-page.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('../../../', import.meta.url));
const KNOWN = new Map([
  ['Release 1 and today\'s pages together: an old page and the page of Release 1 change one account: after a round of the newer page the record holds both',
    'the stand-in puts the old page\'s message after the new page\'s; the page\'s mergeChat makes the two tails versions, the one written here shown (5.2, 5.4 planLegacy)'],
  ['Release 1 and today\'s pages together: a scheduled task writes while a round of the page of Release 1 uploads the same chat',
    'the stand-in puts the page\'s message after the task\'s; the page\'s mergeChat adds the task\'s results after this device\'s messages (5.2: [...M, ...T.slice(p)])'],
  ['the model of the page of Release 1 (test/helpers/p1-model.mjs) merges with what it is handed: its stand-ins by default',
    'it pins the stand-ins as the default, which SYNC_P1_MERGES=page changes'],
]);

test('api/test/sync-v1.test.js on the page\'s merges: every test passes but those that pin the stand-ins\' way of merging', { timeout: 600000 }, t => {
  const env = { ...process.env, SYNC_P1_MERGES: 'page' };
  delete env.NODE_TEST_CONTEXT;                                    // a run of its own, not a child of this one
  const run = spawnSync(process.execPath, ['--test', '--test-reporter=tap', 'api/test/sync-v1.test.js'], { cwd: ROOT, env, encoding: 'utf8', maxBuffer: 64 << 20 });
  const out = run.stdout || '';
  const failed = [...out.matchAll(/^not ok \d+ - (.*)$/gm)].map(m => m[1].replace(/ # .*$/, ''));
  const passed = [...out.matchAll(/^ok \d+ - (.*)$/gm)].map(m => m[1]);
  const known = name => [...KNOWN.keys()].find(k => name.startsWith(k));
  assert.ok(passed.length > 90, `the run gave ${passed.length} passing tests: ${(run.stderr || '').slice(-2000)}`);
  assert.deepEqual(failed.filter(n => !known(n)), [], 'tests that fail on the page\'s merges for another reason');
  for (const [k, why] of KNOWN) if (!failed.some(n => n.startsWith(k))) t.diagnostic(`known but passing now (take it off): ${k} (${why})`);
});
