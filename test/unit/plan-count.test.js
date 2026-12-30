'use strict';
// What a work plan asks and costs (web/app/core/plan-count.js), checked without a browser: how many requests a step
// asks, with and without Multi-agent, and the line above Start and Continue that says what the steps still to do ask,
// with a price only when one is known.
//   node --test test/unit/plan-count.test.js
const test = require('node:test'), assert = require('node:assert/strict');
const fs = require('fs'), path = require('path'), { pathToFileURL } = require('url');

const FILE = path.join(__dirname, '..', '..', 'web', 'app', 'core', 'plan-count.js');
const load = () => import(pathToFileURL(FILE));

test('it loads in Node, imports only ./prices.js, and fetches nothing', async () => {
  const src = fs.readFileSync(FILE, 'utf8');
  assert.deepEqual([...src.matchAll(/^import\s[^'"]*['"]([^'"]+)['"]/gm)].map(m => m[1]), ['./prices.js']);
  assert.doesNotMatch(src.split('\n').filter(l => !/^\s*\/\//.test(l)).join('\n'), /\bfetch\(|XMLHttpRequest|https?:\/\/|document\.|window\.|\bS\./);
  await load();
});

test('a step asks once, and with Multi-agent once more for every agent in every round', async () => {
  const { perStep } = await load();
  assert.equal(perStep({ on: false, agents: 3, rounds: 2 }), 1, 'Multi-agent off: the reply alone');
  assert.equal(perStep({ on: true, agents: 3, rounds: 2 }), 7);
  assert.equal(perStep({ on: true, agents: 5, rounds: 3 }), 16);
  assert.equal(perStep({ on: true, agents: 3, rounds: 1 }), 4);
});

test('the line of a plan says the steps to do, their requests, and a price only when one is known', async () => {
  const { costLine } = await load();
  assert.equal(costLine({ left: 3, per: 7 }), '3 steps to do: 21 requests (7 a step, with Multi-agent).');
  assert.equal(costLine({ left: 1, per: 1 }), '1 step to do: 1 request.');
  assert.equal(costLine({ left: 2, per: 1, price: 6 }), '2 steps to do: 2 requests, about $6.00.');
  assert.equal(costLine({ left: 0, per: 7, price: 6 }), '', 'nothing left to do: no line');
  for (const price of [null, NaN, -1, 0.0004]) assert.equal(costLine({ left: 2, per: 1, price }), '2 steps to do: 2 requests.', `no price for ${price}`);
  assert.equal(costLine({ left: 2, per: 1, price: 0.001 }), '2 steps to do: 2 requests, about $0.001.');
});

test('the limit is 10, 20, 40, 100 or 200 requests, and 40 when none of them is set', async () => {
  const { PLAN_LIMITS, PLAN_LIMIT, limitOf } = await load();
  assert.deepEqual(PLAN_LIMITS, [10, 20, 40, 100, 200]);
  assert.equal(PLAN_LIMIT, 40);
  for (const v of [undefined, null, 0, 41, -1, 'x', {}, [], [10], true, NaN, Infinity]) assert.equal(limitOf(v), 40, `limitOf(${JSON.stringify(v)})`);
  assert.equal(limitOf(10), 10);
  assert.equal(limitOf('100'), 100, 'a value as a select gives it');
  for (const n of PLAN_LIMITS) assert.equal(limitOf(n), n);
});

test('a run takes at least one step, and after its first never asks past the limit', async () => {
  const { stepsInRun, mayAsk } = await load();
  assert.equal(stepsInRun({ left: 10, per: 7, limit: 40 }), 5);
  assert.equal(stepsInRun({ left: 100, per: 1, limit: 40 }), 40);
  assert.equal(stepsInRun({ left: 3, per: 16, limit: 10 }), 1, 'a step that alone asks more than the limit still goes, one per run');
  assert.equal(stepsInRun({ left: 0, per: 7, limit: 40 }), 0);
  assert.equal(stepsInRun({ left: 6, per: 4, limit: 10 }), 2);
  assert.equal(stepsInRun({ left: 3, per: 4, limit: 40 }), 3, 'never more steps than are left');
  // the first step of a run always goes: a run from Continue goes on, whatever the count and the budget
  assert.equal(mayAsk({ first: true, used: 39, per: 16, limit: 10, over: true }), '');
  assert.equal(mayAsk({ first: true, used: 0, per: 1, limit: 40, over: true }), '');
  assert.equal(mayAsk({ first: false, used: 9, per: 4, limit: 10, over: false }), 'limit');
  assert.equal(mayAsk({ first: false, used: 8, per: 2, limit: 10, over: false }), '', 'just up to the limit goes');
  assert.equal(mayAsk({ first: false, used: 1, per: 1, limit: 40, over: true }), 'budget');
  assert.equal(mayAsk({ first: false, used: 39, per: 4, limit: 40, over: true }), 'limit', 'over the limit and the budget: the limit is said');
  // a run of stepsInRun steps is just what mayAsk lets go, from 0 requests as Start and Continue begin
  for (const [left, per, limit] of [[10, 7, 40], [6, 4, 10], [3, 16, 10], [100, 1, 40], [5, 3, 200]]) {
    let used = 0, first = true, k = 0;
    while (k < left && !mayAsk({ first, used, per, limit, over: false })) { first = false; used += per; k++; }
    assert.equal(k, stepsInRun({ left, per, limit }), `${left} steps of ${per} with a limit of ${limit}`);
  }
});

test('the line says where the plan pauses', async () => {
  const { costLine } = await load();
  assert.equal(costLine({ left: 10, per: 7, limit: 40 }), '10 steps to do: 70 requests (7 a step, with Multi-agent). It pauses after 5 steps (35 requests), at your limit of 40.');
  assert.equal(costLine({ left: 6, per: 4, limit: 10 }), '6 steps to do: 24 requests (4 a step, with Multi-agent). It pauses after 2 steps (8 requests), at your limit of 10.');
  assert.equal(costLine({ left: 3, per: 16, limit: 10 }), '3 steps to do: 48 requests (16 a step, with Multi-agent). It pauses after 1 step (16 requests), past your limit of 10, as the first step of a run always goes.');
  assert.equal(costLine({ left: 2, per: 4, limit: 10 }), '2 steps to do: 8 requests (4 a step, with Multi-agent).', 'all of it within the limit: no pause to speak of');
  assert.equal(costLine({ left: 3, per: 1, over: true }), "3 steps to do: 3 requests. This month's costs are over your budget, so it pauses after each step.");
  assert.equal(costLine({ left: 3, per: 7, limit: 10, over: true }), "3 steps to do: 21 requests (7 a step, with Multi-agent). This month's costs are over your budget, so it pauses after each step.", 'the budget says more than the limit');
  assert.equal(costLine({ left: 1, per: 1, over: true }), '1 step to do: 1 request.', 'one step left: Continue asks it, budget or not');
  assert.equal(costLine({ left: 2, per: 1, price: 6, limit: 40, over: true }), "2 steps to do: 2 requests, about $6.00. This month's costs are over your budget, so it pauses after each step.");
});

test('the request that names a new chat goes with the first step of a run, and the line counts it', async () => {
  const { costLine, stepsInRun, mayAsk } = await load();
  assert.equal(costLine({ left: 12, per: 1, limit: 10, extra: 1 }), '12 steps to do: 13 requests (one to name the chat). It pauses after 9 steps (10 requests), at your limit of 10.');
  assert.equal(costLine({ left: 3, per: 7, extra: 1 }), '3 steps to do: 22 requests (7 a step, with Multi-agent, and one to name the chat).');
  assert.equal(costLine({ left: 1, per: 1, price: 6, extra: 1 }), '1 step to do: 2 requests (one to name the chat), about $6.00.');
  assert.equal(costLine({ left: 0, per: 1, extra: 1 }), '', 'nothing left to do: no line');
  assert.equal(stepsInRun({ left: 12, per: 1, limit: 10, extra: 1 }), 9);
  assert.equal(stepsInRun({ left: 12, per: 1, limit: 10 }), 10, 'a chat with a name: the steps alone');
  assert.equal(stepsInRun({ left: 3, per: 10, limit: 10, extra: 1 }), 1, 'the first step always goes, with the name');
  // as runPlan counts: the first step and the name together, then each step while the run stays within the limit
  for (const [left, per, limit] of [[12, 1, 10], [10, 7, 40], [6, 4, 10], [3, 10, 10], [4, 9, 10], [5, 3, 200]]) {
    let used = 0, first = true, k = 0;
    while (k < left && !mayAsk({ first, used, per, limit, over: false })) { used += per + (first ? 1 : 0); first = false; k++; }
    assert.equal(k, stepsInRun({ left, per, limit, extra: 1 }), `${left} steps of ${per} and the name, with a limit of ${limit}`);
  }
});

test('a reply that ran commands asked once more for every round of them, counted as one for every command', async () => {
  const { commandRounds } = await load();
  assert.equal(commandRounds({ role: 'assistant', steps: [{ t: 'cmd' }, { t: 'route' }, { t: 'cmd' }, { t: 'agent' }, { t: 'search' }] }), 2);
  assert.equal(commandRounds({ role: 'assistant', content: [] }), 0, 'no steps: no rounds');
  assert.equal(commandRounds({ role: 'user', planStep: 1, steps: [{ t: 'cmd' }] }), 0, 'a question asked nothing');
  for (const m of [null, undefined, {}, { role: 'assistant', steps: 'cmd' }, { role: 'assistant', steps: [null, 3] }]) assert.equal(commandRounds(m), 0, JSON.stringify(m));
});

test('a paused plan says why and what Continue does', async () => {
  const { pausedWhy, pausedToast } = await load();
  assert.equal(pausedWhy('limit', { used: 9, limit: 10, step: 3 }), 'Paused after 9 requests, at your limit of 10 (Settings › Modes › Work plan). Continue goes on with step 3.');
  assert.equal(pausedWhy('budget', { step: 2, month: 2, budget: 1 }), "Paused: this month's costs, $2.00, are over your budget of $1.00 (Usage & costs). Continue goes on with step 2.");
  assert.equal(pausedToast('limit', 10), 'Work plan paused at your limit of 10 requests');
  assert.equal(pausedToast('budget', 40), 'Work plan paused: this month is over your budget');
});

// A step is never cut short, so a run can go past its limit: with a step that runs more rounds of commands than the step
// before (from which the next step is reckoned), or with its first step, which always goes. What the plan says then
// names the limit as passed, and why, and never says the run is at it.
test('a run that went past its limit says so, and why, also when the plan finishes', async () => {
  const { pausedWhy, pausedToast, finishedToast, costLine } = await load();
  assert.equal(pausedWhy('limit', { used: 11, limit: 10, step: 4, cause: 'commands' }), 'Paused after 11 requests, past your limit of 10, as a step ran commands (Settings › Modes › Work plan). Continue goes on with step 4.');
  assert.equal(pausedWhy('limit', { used: 16, limit: 10, step: 2, cause: 'first' }), 'Paused after 16 requests, past your limit of 10, as the first step of a run always goes (Settings › Modes › Work plan). Continue goes on with step 2.');
  assert.equal(pausedWhy('limit', { used: 20, limit: 10, step: 5 }), 'Paused after 20 requests, past your limit of 10 (Settings › Modes › Work plan). Continue goes on with step 5.', 'a limit lowered during the run: no cause to name');
  assert.equal(pausedWhy('limit', { used: 10, limit: 10, step: 3, cause: 'commands' }), 'Paused after 10 requests, at your limit of 10 (Settings › Modes › Work plan). Continue goes on with step 3.', 'at the limit: nothing passed');
  assert.equal(pausedToast('limit', 10, 11), 'Work plan paused after 11 requests, past your limit of 10');
  assert.equal(pausedToast('limit', 10, 10), 'Work plan paused at your limit of 10 requests');
  assert.equal(pausedToast('budget', 10, 30), 'Work plan paused: this month is over your budget');
  assert.equal(finishedToast(3), 'Work plan finished: 3 steps');
  assert.equal(finishedToast(1, { used: 1, limit: 10 }), 'Work plan finished: 1 step');
  assert.equal(finishedToast(4, { used: 10, limit: 10, cause: 'commands' }), 'Work plan finished: 4 steps');
  // the count is that of the last run only (a plan that paused and went on had runs before it), and the toast says so
  assert.equal(finishedToast(4, { used: 16, limit: 10, cause: 'commands' }), 'Work plan finished: 4 steps. Its last run asked 16 requests, past your limit of 10, as a step ran commands');
  assert.equal(finishedToast(1, { used: 17, limit: 10, cause: 'first' }), 'Work plan finished: 1 step. Its last run asked 17 requests, past your limit of 10, as the first step of a run always goes');
  // the line: a first step that alone asks more than the limit goes all the same, and the line says it passes the limit
  assert.equal(costLine({ left: 3, per: 16, limit: 10 }), '3 steps to do: 48 requests (16 a step, with Multi-agent). It pauses after 1 step (16 requests), past your limit of 10, as the first step of a run always goes.');
  assert.equal(costLine({ left: 3, per: 10, limit: 10, extra: 1 }), '3 steps to do: 31 requests (10 a step, with Multi-agent, and one to name the chat). It pauses after 1 step (11 requests), past your limit of 10, as the first step of a run always goes.');
  assert.equal(costLine({ left: 3, per: 10, limit: 10 }), '3 steps to do: 30 requests (10 a step, with Multi-agent). It pauses after 1 step (10 requests), at your limit of 10.');
  // one step left that alone asks more than the limit: the line says it goes past it, before Continue, not only the toast after
  assert.equal(costLine({ left: 1, per: 13, limit: 10 }), '1 step to do: 13 requests (13 a step, with Multi-agent). It goes past your limit of 10, as the first step of a run always goes.');
  assert.equal(costLine({ left: 1, per: 10, limit: 10, extra: 1 }), '1 step to do: 11 requests (10 a step, with Multi-agent, and one to name the chat). It goes past your limit of 10, as the first step of a run always goes.');
  assert.equal(costLine({ left: 1, per: 10, limit: 10 }), '1 step to do: 10 requests (10 a step, with Multi-agent).', 'at the limit: nothing passed');
  assert.equal(costLine({ left: 1, per: 13, limit: 10, over: true }), '1 step to do: 13 requests (13 a step, with Multi-agent). It goes past your limit of 10, as the first step of a run always goes.');
  // whatever the count, a text never says the run is at a limit it passed
  for (const limit of [10, 20, 40]) for (let used = 0; used <= 3 * limit; used++) for (const cause of ['commands', 'first', undefined]) {
    const texts = [pausedWhy('limit', { used, limit, step: 2, cause }), pausedToast('limit', limit, used), finishedToast(3, { used, limit, cause })];
    for (const t of texts.slice(0, 2)) assert.match(t, used > limit ? /past your limit of \d+/ : /at your limit of \d+/, t);
    if (used > limit) assert.match(texts[2], /, past your limit of \d+/, texts[2]); else assert.equal(texts[2], 'Work plan finished: 3 steps');
  }
  for (let per = 1; per <= 30; per++) for (const extra of [0, 1]) for (const limit of [10, 20]) {
    const line = costLine({ left: 5, per, limit, extra }), m = /It pauses after \d+ steps? \((\d+) requests?\), (at|past) your limit/.exec(line);
    if (m) assert.equal(m[2], +m[1] > limit ? 'past' : 'at', line);
    const one = costLine({ left: 1, per, limit, extra });
    assert.equal(/It goes past your limit of \d+/.test(one), per + extra > limit, one);
  }
});
