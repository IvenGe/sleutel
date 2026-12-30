'use strict';
// What an answer of Claude costs the site's key, for the ledger of what each person spends on it (ledger.js). The twin of
// the Claude version lines of PRICE_DEFAULT in web/app/core/prices.js, in CommonJS: the API's image holds api/ only, so it
// cannot load the page's module. test/unit/server-prices.test.js keeps the two alike; change both or neither.

// Per million tokens in dollars: [name, input, output, cached read], Anthropic's list prices of December 2026, matched as
// the page matches them (first line whose name the model's id holds). The page's family lines are left out on purpose:
// a model no version line names costs TOP, so that a new name, a typo or a model of the future never passes a limit.
const PRICES = [
  ['claude-fable-5-2', 8, 40, 0.2],
  ['claude-mythos-5-2', 8, 40, 0.2],
  ['claude-fable-5-1', 10, 50, 0.25],
  ['claude-mythos-5-1', 10, 50, 0.25],
  ['claude-fable-5', 10, 50, 1],
  ['claude-opus-5-6', 4, 20, 0.2],
  ['claude-opus-5-5', 4, 20, 0.2],
  ['claude-opus-5', 5, 25, 0.5],
  ['claude-opus-4-8', 5, 25, 0.5],
  ['claude-opus-4-7', 5, 25, 0.5],
  ['claude-opus-4-6', 5, 25, 0.5],
  ['claude-sonnet-5-6', 2, 10, 0.1],
  ['claude-sonnet-5-5', 2, 10, 0.1],
  ['claude-sonnet-5', 2, 10, 0.2],
  ['claude-sonnet-4-6', 3, 15, 0.3],
  ['claude-haiku-5-5', 0.1, 0.5, 0.01],
  ['claude-haiku-4-5', 1, 5, 0.1],
];
// The most of each column: what a model the table does not know costs.
const TOP = { input: Math.max(...PRICES.map(p => p[1])), output: Math.max(...PRICES.map(p => p[2])), cached: Math.max(...PRICES.map(p => p[3])) };
// The models that cost more for a request with a long prompt (more tokens than the number), and what they cost then.
const LONGER = [['claude-haiku-5-5', 1e5, { input: 0.5, output: 2.5, cached: 0.05 }]];

// A model id as the lines are matched: in lower case, and a version written with a dot (anthropic/claude-opus-5.5) as
// Anthropic writes it (claude-opus-5-5). The same as idOf of the page.
const idOf = v => String(v == null ? '' : v).toLowerCase().replace(/(claude-[a-z]+-\d+)\.(\d+)/g, '$1-$2');
// Whether a line's name counts for a model: the id holds it, no digit follows it there, and a name that ends in a version
// is not taken by a later version (claude-opus-5 not by claude-opus-5-5) but by a dated id of its own version. As holds of the page.
function holds(id, name) {
  for (let at = id.indexOf(name); at >= 0; at = id.indexOf(name, at + 1)) {
    const after = id.slice(at + name.length);
    if (/^\d/.test(after)) continue;
    if (/\d$/.test(name) && /^-\d{1,2}(?!\d)/.test(after)) continue;
    return true;
  }
  return false;
}
// The price of a model: { input, output, cached } per million tokens in dollars; TOP for one no line names.
function priceOf(model) {
  const id = idOf(model), line = PRICES.find(([name]) => holds(id, name));
  return line ? { input: line[1], output: line[2], cached: line[3] } : { ...TOP };
}

// A count of tokens as the ledger takes it: a whole number of at least 0; anything else is nothing.
const count = v => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? Math.round(v) : 0);
// Prices in thousandths of a dollar per million tokens are whole numbers (the smallest is $0.01), so that the sum is
// worked out in whole numbers and rounded up once: in floating point 30 tokens at $0.10 would come to 3.0000000000000004
// micro-dollars, and a micro-dollar too many.
const milli = p => BigInt(Math.round(p * 1000));
// What an answer cost in whole micro-dollars ($ per million × tokens), rounded up. u: { in, out, cr, cw, cw1h, searches,
// fast, geo } as usage.js reads it: in is the input that was neither read from the cache nor written to it, cw what was
// written to it (cw1h of that for an hour, at twice the input price; the rest for five minutes, at 1.25 times), cr what was
// read from it. Fast mode costs twice, US-only inference 1.1 times; a web search is $10 per thousand, whatever the model.
// Not counted: other surcharges Anthropic may bill (the time of code execution).
function costOf(model, u) {
  const x = u && typeof u === 'object' ? u : {}, tokens = { in: count(x.in), out: count(x.out), cr: count(x.cr), cw: count(x.cw) };
  const cw1h = Math.min(count(x.cw1h), tokens.cw), searches = count(x.searches);
  let p = priceOf(model);
  for (const [name, from, dearer] of LONGER) if (holds(idOf(model), name) && tokens.in + tokens.cr + tokens.cw > from) p = dearer;
  const [pin, pout, pcached] = [milli(p.input), milli(p.output), milli(p.cached)];
  // In quarters, so that 1.25 is a whole number (5 quarters); then in tenths for 1.1.
  let sum = BigInt(tokens.in) * pin * 4n + BigInt(tokens.cw - cw1h) * pin * 5n + BigInt(cw1h) * pin * 8n + BigInt(tokens.cr) * pcached * 4n + BigInt(tokens.out) * pout * 4n;
  sum = sum * (x.fast === true ? 2n : 1n) * (x.geo === true ? 11n : 10n);
  const per = 1000n * 4n * 10n;      // thousandths, quarters, tenths
  return Number((sum + per - 1n) / per) + searches * 10000;
}

module.exports = { PRICES, TOP, priceOf, costOf };
