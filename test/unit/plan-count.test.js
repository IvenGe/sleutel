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
