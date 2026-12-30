'use strict';
// What Claude costs is worked out twice: by the page (PRICE_DEFAULT in web/app/core/prices.js, for the person's own costs)
// and by the server, for the ledger of what each person spends on the site's key (api/lib/prices.js, for
// api/lib/ledger.js; the API's image holds api/ only, so it has a copy of its own). These tests keep the Claude version
// lines of the two alike, and pin how the server counts what the page does not: cache writes of an hour, fast mode, web
// searches, US-only inference, and a model no line names, which the server counts at the most of its table.
//   node --test test/unit/*.test.js
const test = require('node:test'), assert = require('node:assert/strict');
const path = require('path'), { pathToFileURL } = require('url');

const page = () => import(pathToFileURL(path.join(__dirname, '..', '..', 'web', 'app', 'core', 'prices.js')));
const server = () => require('../../api/lib/prices.js');
const LINE = /^\s*([^#=]+?)\s*=\s*([\d.]+)\s*\/\s*([\d.]+)(?:\s*\/\s*([\d.]+))?/;
// The version lines of the page's table: every line before '# Claude by family', as [name, input, output, cached].
async function versionLines() {
  const { PRICE_DEFAULT } = await page(), text = PRICE_DEFAULT.slice(0, PRICE_DEFAULT.indexOf('# Claude by family'));
  return text.split('\n').map(l => l.match(LINE)).filter(Boolean).map(x => [x[1], +x[2], +x[3], +x[4]]);
}

test('the server prices Claude as the page does, by version', async () => {
  const lines = await versionLines(), { priceOf } = await page(), s = server();
  assert.ok(lines.length >= 17 && lines.every(([name]) => name.startsWith('claude-')), 'the version lines are read from the page');
  assert.deepEqual(s.PRICES, lines);                // the same names, in the same order, at the same prices, and no other name
  for (const [name] of lines) for (const id of [name, name + '-20270101', name.toUpperCase()]) {
    const [input, output, , cached] = priceOf('anthropic', id);
    assert.deepEqual(s.priceOf(id), { input, output, cached }, id);
  }
});

test('a model no version names costs the most of the table', async () => {
  const lines = await versionLines(), s = server(), most = { input: Math.max(...lines.map(l => l[1])), output: Math.max(...lines.map(l => l[2])), cached: Math.max(...lines.map(l => l[3])) };
  assert.deepEqual(s.TOP, most); assert.deepEqual(most, { input: 10, output: 50, cached: 1 });
  // A version of the future, a new name, a typo, the family alone (the page prices those by family: the server does not),
  // and names that are no model at all.
  for (const id of ['claude-opus-6', 'claude-opus-5-7', 'claude-new', 'claude-sonne-5', 'opus', 'claude-sonnet', 'claude', '?', '', '__proto__', 'constructor', 'toString', null, undefined, 42, 'x'.repeat(10000)]) {
    assert.deepEqual(s.priceOf(id), most, String(id).slice(0, 40));
  }
  assert.equal(s.costOf('claude-opus-6', { in: 1000, out: 100 }), 1000 * 10 + 100 * 50);
});

test('a dated id or one with a dot takes its version', () => {
  const s = server();
  for (const [id, want] of [['claude-opus-5-20260101', [5, 25, 0.5]], ['claude-opus-5-5-20270101', [4, 20, 0.2]], ['anthropic/claude-opus-5.5', [4, 20, 0.2]], ['CLAUDE-OPUS-5-6', [4, 20, 0.2]],
    ['claude-sonnet-5-6-20270101', [2, 10, 0.1]], ['claude-sonnet-5', [2, 10, 0.2]], ['claude-haiku-4-5-20251001', [1, 5, 0.1]], ['claude-fable-5-2', [8, 40, 0.2]], ['claude-mythos-5-1', [10, 50, 0.25]]]) {
    assert.deepEqual(s.priceOf(id), { input: want[0], output: want[1], cached: want[2] }, id);
  }
});

test('cache writes cost 1.25 or 2 times input, reads the cached price, fast doubles, a search costs a cent', () => {
  const { costOf } = server();
  // Claude Opus 5.5: $4 in, $20 out, $0.20 a cached read, per million tokens: a token of each is that many micro-dollars.
  const u = { in: 1000, cw: 1000, cw1h: 400, cr: 10000, out: 500 };
  assert.equal(costOf('claude-opus-5-5', u), 1000 * 4 + 600 * 5 + 400 * 8 + 10000 * 0.2 + 500 * 20);      // 22,200 µ$
  assert.equal(costOf('claude-opus-5-5', { ...u, fast: true }), 44400);
  assert.equal(costOf('claude-opus-5-5', { ...u, fast: true, searches: 3 }), 44400 + 30000);
  assert.equal(costOf('claude-opus-5-5', { searches: 1 }), 10000);
  // Exact, also where adding up in floating point would give a micro-dollar too many, and parts of one go up.
  assert.equal(costOf('claude-haiku-5-5', { in: 30 }), 3);
  assert.equal(costOf('claude-opus-5-5', { cr: 15 }), 3);
  assert.equal(costOf('claude-haiku-5-5', { in: 7 }), 1);
  assert.equal(costOf('claude-haiku-5-5', { cr: 3 }), 1);
  assert.equal(costOf('claude-haiku-5-5', {}), 0);
  // What is no count counts nothing.
  assert.equal(costOf('claude-opus-5-5', { in: -5, out: '7', cr: NaN, cw: null, searches: Infinity }), 0);
  assert.equal(costOf('claude-opus-5-5', null), 0);
});

test('claude-haiku-5-5 over 100,000 tokens of prompt costs its higher price', () => {
  const { costOf } = server();
  assert.equal(costOf('claude-haiku-5-5', { in: 100000 }), 10000);                 // at $0.10
  assert.equal(costOf('claude-haiku-5-5', { in: 100001 }), 50001);                 // at $0.50: 50,000.5 µ$, rounded up
  assert.equal(costOf('claude-haiku-5-5-20270101', { in: 100001, out: 10 }), 50001 + 25);
  // The prompt is all of the input: what was read from the cache and written to it too.
  assert.equal(costOf('claude-haiku-5-5', { in: 50000, cr: 30000, cw: 20001 }), Math.ceil(50000 * 0.5 + 20001 * 0.5 * 1.25 + 30000 * 0.05));
  assert.equal(costOf('claude-haiku-4-5', { in: 200000 }), 200000);
});

test('US-only inference costs 1.1 times, and its searches do not', () => {
  const { costOf } = server();
  assert.equal(costOf('claude-opus-5-5', { in: 1000, out: 100, searches: 2, geo: true }), 6600 + 20000);
  assert.equal(costOf('claude-opus-5-5', { in: 1000, out: 100, searches: 2, geo: true, fast: true }), 13200 + 20000);
  assert.equal(costOf('claude-opus-5-5', { in: 1000, out: 100, geo: false }), 6000);
});

test('the server\'s copy is CommonJS, says whose twin it is, and needs nothing else', () => {
  const src = require('fs').readFileSync(path.join(__dirname, '..', '..', 'api', 'lib', 'prices.js'), 'utf8');
  assert.match(src, /^'use strict';\n\/\/ /); assert.match(src, /web\/app\/core\/prices\.js/); assert.match(src, /test\/unit\/server-prices\.test\.js/);
  assert.doesNotMatch(src, /\brequire\(/); assert.doesNotMatch(src, /^\s*(import|export)\s/m);
});
