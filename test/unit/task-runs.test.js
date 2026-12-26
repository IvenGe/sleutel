'use strict';
// The history of a scheduled task in words (web/app/features/task-runs.js), checked without a browser: how long a run
// took, a run as Options › Run history lists it, and how many tasks put a mark on Scheduled tasks in the rail.
//   node --test test/unit/*.test.js
const test = require('node:test'), assert = require('node:assert/strict');
const fs = require('fs'), path = require('path'), { pathToFileURL } = require('url');

const FILE = path.join(__dirname, '..', '..', 'web', 'app', 'features', 'task-runs.js');
const load = () => import(pathToFileURL(FILE));

test('the module needs no page: it imports nothing', () => {
  const src = fs.readFileSync(FILE, 'utf8');
  assert.doesNotMatch(src, /^\s*import\s/m);
  assert.doesNotMatch(src, /\b(document|window|localStorage)\b/);
  assert.match(src, /^\/\/ /, 'it starts with a comment that says what it is for');
});

test('how long a run took, in words', async () => {
  const { took } = await load();
  assert.equal(took(0), 'under a second'); assert.equal(took(400), 'under a second'); assert.equal(took(999), 'under a second');
  assert.equal(took(1000), '1 s'); assert.equal(took(12000), '12 s'); assert.equal(took(59400), '59 s');
  assert.equal(took(60000), '1 min'); assert.equal(took(185000), '3 min 5 s');
  for (const ms of [NaN, -1, undefined, null, '12000', Infinity]) assert.equal(took(ms), '', String(ms));      // not known: nothing is said
});

test('a run as Run history lists it: when, how long, the tokens and how it ended, and whether it was by hand or took two tries', async () => {
  const { runLine } = await load();
  assert.equal(runLine({ at: 1, took: 12000, in: 3, out: 4 }, 'Today at 07:30'), 'Today at 07:30 · 12 s · 3 tokens in, 4 out · done');
  assert.equal(runLine({ at: 1, took: 800, in: 0, out: 0, error: 'Invalid API key.', hand: true }, 'Yesterday at 09:00'),
    'Yesterday at 09:00 · under a second · no tokens counted · failed: Invalid API key. · by hand');
  assert.equal(runLine({ at: 1, took: 185000, in: 1234, out: 567, tries: 2 }, 'Mon 14 Dec at 08:00'), 'Mon 14 Dec at 08:00 · 3 min 5 s · 1,234 tokens in, 567 out · done · 2 tries');
  assert.equal(runLine({ at: 1, took: 5000, in: 0, out: 12, error: 'The answer could not be saved.', hand: true, tries: 2 }, 'Today at 10:15'),
    'Today at 10:15 · 5 s · 0 tokens in, 12 out · failed: The answer could not be saved. · by hand · 2 tries');
  assert.equal(runLine({ at: 1, took: 3000, in: 1234567, out: 0 }, 'Today at 10:15'), 'Today at 10:15 · 3 s · 1,234,567 tokens in, 0 out · done');
});

test('the runs of a task, the newest first; what is no run is passed over', async () => {
  const { runsOf } = await load();
  const a = { at: 1, took: 1, in: 0, out: 0 }, b = { at: 2, took: 1, in: 0, out: 0, error: 'x' };
  assert.deepEqual(runsOf({ runs: [a, b] }), [b, a]);
  assert.deepEqual(runsOf({ runs: [null, 'text', { at: 'soon' }, a] }), [a]);
  for (const t of [{}, { runs: 'none' }, { runs: null }]) assert.deepEqual(runsOf(t), []);
  const t = { runs: [a, b] }; runsOf(t); assert.deepEqual(t.runs, [a, b], 'the task keeps its order');
});

test('the tasks whose last run failed, as the mark on Scheduled tasks counts them', async () => {
  const { failedFor } = await load();
  const t = more => ({ id: 'x', repeat: 'daily', enabled: true, ...more });
  assert.equal(failedFor([]), 0);
  assert.equal(failedFor([t({ lastResult: 'ok' }), t({ lastResult: 'running' }), t({ lastResult: 'paused: encryption is on' }), t({})]), 0);
  assert.equal(failedFor([t({ lastResult: 'error: Bad key.' })]), 1);
  assert.equal(failedFor([t({ lastResult: 'error: Bad key.', enabled: false })]), 0, 'a task that is paused waits for nothing');
  assert.equal(failedFor([t({ repeat: 'once', enabled: false, lastRun: 5, lastResult: 'error: Bad key.' })]), 1, 'a task that ran once and is done: its row says Done');
  assert.equal(failedFor([t({ repeat: 'once', enabled: false, lastResult: 'error: Bad key.' })]), 0, 'switched off before it ever ran');
  assert.equal(failedFor([t({ lastResult: 'error: one' }), t({ lastResult: 'ok' }), t({ lastResult: 'error: two' }), t({ lastResult: 'running' }), t({ lastResult: 'error: three', enabled: false })]), 2);
  for (const list of [null, undefined, 'none', [null, 'text', 5]]) assert.equal(failedFor(list), 0, JSON.stringify(list));
});

test('a task that fails for a moment and is asked once more puts no mark: it waits for its retry', async () => {
  const { failedFor, runLine } = await load();
  const t = more => ({ id: 'x', repeat: 'daily', enabled: true, lastResult: 'error: Overloaded.', ...more });
  assert.equal(failedFor([t({ retryAt: 1767000300000, retryOf: 1767000000000 })]), 0);
  assert.equal(failedFor([t({ repeat: 'once', enabled: false, lastRun: 5, retryAt: 1767000300000 })]), 0, 'a task that runs once is asked once more too');
  assert.equal(failedFor([t({ retryAt: 1767000300000 }), t({}), t({ retryAt: null })]), 2, 'once the retry is over, or none was planned, it counts');
  // The retry that failed as well: one line of the history, with both tries.
  assert.equal(runLine({ at: 1, took: 2000, in: 0, out: 0, error: 'Overloaded.', hand: true, tries: 2 }, 'Today at 13:00'), 'Today at 13:00 · 2 s · no tokens counted · failed: Overloaded. · by hand · 2 tries');
});

test('a task the server is running puts no mark: while its retry is asked, as while it waited, it may well go right', async () => {
  const { failedFor } = await load();
  // As GET /tasks gives it while the retry is asked: the planned moment is gone, the mark of a run going on is there.
  const t = more => ({ id: 'x', repeat: 'daily', enabled: true, lastResult: 'error: Overloaded.', lastRun: 1767000000000, ...more });
  assert.equal(failedFor([t({ running: { at: 1767000000000, began: 1767000300000, tries: 2 } })]), 0);
  assert.equal(failedFor([t({ repeat: 'once', enabled: false, running: { at: 1767000000000, began: 1767000300000, tries: 2 } })]), 0);
  assert.equal(failedFor([t({ running: { at: 1767086400000, began: 1767086400000, tries: 1 } })]), 0, 'a new run under way: the failure before it is not the last word yet');
  assert.equal(failedFor([t({ running: null }), t({ running: 'x' }), t({})]), 3, 'what is no mark of a run counts as none');
});
