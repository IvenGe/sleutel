'use strict';
// A cache of a bounded size (web/app/core/bounded.js), as ui/markdown.js keeps what a redraw would make again with it:
// it forgets the least recently used entries past either of its two limits, checked without a browser.
//   node --test test/unit/*.test.js
const test = require('node:test'), assert = require('node:assert');
const fs = require('fs'), path = require('path'), { pathToFileURL } = require('url');

const FILE = path.join(__dirname, '..', '..', 'web', 'app', 'core', 'bounded.js');
const load = async () => (await import(pathToFileURL(FILE))).bounded;
const keys = (c, all) => all.filter(k => c.get(k) !== undefined);

test('the module needs no page: it imports nothing', async () => {
  const src = fs.readFileSync(FILE, 'utf8');
  assert.doesNotMatch(src, /^\s*import\s/m);
  assert.doesNotMatch(src, /\b(document|window|localStorage)\b/);
  assert.match(src, /^\/\/ /, 'it starts with a comment that says what it is for');
});

test('the same key gives the same value', async () => {
  const bounded = await load(), c = bounded(10, 1000);
  assert.strictEqual(c.size, 0);
  assert.strictEqual(c.get('a'), undefined);
  c.set('a', '<p>one</p>'); c.set('b', '<p>two</p>');
  assert.strictEqual(c.get('a'), '<p>one</p>');
  assert.strictEqual(c.get('a'), '<p>one</p>');
  assert.strictEqual(c.get('b'), '<p>two</p>');
  assert.strictEqual(c.size, 2);
  c.set('a', '<p>new</p>');
  assert.strictEqual(c.get('a'), '<p>new</p>', 'a key set again gives its new value');
  assert.strictEqual(c.size, 2);
  // A key that is a name of Object.prototype is a key as any other.
  assert.strictEqual(c.get('constructor'), undefined);
  assert.strictEqual(c.get('__proto__'), undefined);
  c.set('__proto__', 'x');
  assert.strictEqual(c.get('__proto__'), 'x');
});

test('past the count the least recently used goes', async () => {
  const bounded = await load(), c = bounded(3, 1e6);
  for (const k of ['a', 'b', 'c', 'd']) c.set(k, k.toUpperCase());
  assert.deepStrictEqual(keys(c, ['a', 'b', 'c', 'd']), ['b', 'c', 'd']);
  assert.strictEqual(c.size, 3);
  c.set('e', 'E');
  assert.deepStrictEqual(keys(c, ['a', 'b', 'c', 'd', 'e']), ['c', 'd', 'e']);
  c.set('c', 'C2');                      // set again: the most recent now
  c.set('f', 'F');
  assert.deepStrictEqual(keys(c, ['c', 'd', 'e', 'f']), ['c', 'e', 'f']);
});

test('past the size the least recently used goes', async () => {
  // What an entry holds is the length of its key and of its value together: a key here is a whole text.
  const bounded = await load(), c = bounded(100, 30);
  c.set('a', 'x'.repeat(9));            // 10
  c.set('b', 'x'.repeat(9));            // 20
  c.set('c', 'x'.repeat(9));            // 30: still within
  assert.deepStrictEqual(keys(c, ['a', 'b', 'c']), ['a', 'b', 'c']);
  c.set('d', 'x'.repeat(4));            // 35: a goes
  assert.deepStrictEqual(keys(c, ['a', 'b', 'c', 'd']), ['b', 'c', 'd']);
  c.set('e', 'x'.repeat(19));           // 45: b and c go
  assert.deepStrictEqual(keys(c, ['b', 'c', 'd', 'e']), ['d', 'e']);
  c.set('e', 'x');                      // smaller again: d stays
  c.set('f', 'x'.repeat(20));
  assert.deepStrictEqual(keys(c, ['d', 'e', 'f']), ['d', 'e', 'f']);
  assert.strictEqual(c.size, 3);
});

test('get keeps an entry', async () => {
  const bounded = await load(), byCount = bounded(3, 1e6);
  for (const k of ['a', 'b', 'c']) byCount.set(k, k);
  assert.strictEqual(byCount.get('a'), 'a');      // a is the most recent now, b the oldest
  byCount.set('d', 'd');
  assert.deepStrictEqual(keys(byCount, ['a', 'b', 'c', 'd']), ['a', 'c', 'd']);
  const bySize = bounded(100, 20);
  bySize.set('a', 'x'.repeat(9)); bySize.set('b', 'x'.repeat(9));
  assert.strictEqual(bySize.get('a'), 'x'.repeat(9));
  bySize.set('c', 'x'.repeat(9));
  assert.deepStrictEqual(keys(bySize, ['a', 'b', 'c']), ['a', 'c']);
});

test('a value longer than the size is not kept', async () => {
  const bounded = await load(), c = bounded(10, 20);
  c.set('a', 'small');
  c.set('big', 'x'.repeat(21));
  assert.strictEqual(c.get('big'), undefined, 'not kept');
  assert.strictEqual(c.get('a'), 'small', 'and nothing else went for it');
  c.set('a', 'x'.repeat(40));
  assert.strictEqual(c.get('a'), undefined, 'a key set again to a value too long holds nothing, not its old value');
  assert.strictEqual(c.size, 0);
  c.set('k', 'x'.repeat(19));              // key and value: exactly the size
  assert.strictEqual(c.get('k'), 'x'.repeat(19));
});

test('clear forgets every entry, and the cache is as new after it', async () => {
  const bounded = await load(), c = bounded(3, 20);
  c.set('a', 'x'.repeat(9)); c.set('b', 'x'.repeat(9));
  c.clear();
  assert.strictEqual(c.size, 0);
  assert.deepStrictEqual(keys(c, ['a', 'b']), []);
  c.set('c', 'x'.repeat(19));               // the whole size is free again
  assert.strictEqual(c.get('c'), 'x'.repeat(19));
});

// The thread is drawn in order, and with a plain LRU a draw larger than the cache finds nothing the next time: the
// oldest goes, and that is what the next draw asks for first. Given what round it is, the cache keeps what this round
// used and leaves out what does not fit any more, so the next round still finds the part it holds; what only an
// earlier round used goes first, so a new chat still comes in.
test('a round larger than the cache still finds the part it holds the next round', async () => {
  const bounded = await load();
  let round = 1;
  const c = bounded(3, 1e6, () => round), all = ['a', 'b', 'c', 'd', 'e'];
  for (const k of all) if (c.get(k) === undefined) c.set(k, k.toUpperCase());
  assert.deepStrictEqual(keys(c, all), ['a', 'b', 'c'], 'what came first in the round is kept, what did not fit is left out');
  round = 2;
  const hits = all.filter(k => { const v = c.get(k); if (v === undefined) c.set(k, k.toUpperCase()); return v !== undefined; });
  assert.deepStrictEqual(hits, ['a', 'b', 'c'], 'the next round finds the part that was kept');
  round = 3;
  for (const k of ['x', 'y']) c.set(k, k);
  assert.deepStrictEqual(keys(c, ['a', 'b', 'c', 'x', 'y']), ['c', 'x', 'y'], 'what only an earlier round used goes first');
  assert.strictEqual(c.size, 3);
});

test('a round larger than the size still finds the part it holds', async () => {
  const bounded = await load();
  let round = 1;
  const c = bounded(100, 30, () => round), all = ['a', 'b', 'c', 'd'];
  for (const k of all) if (c.get(k) === undefined) c.set(k, 'x'.repeat(9));     // 10 each: three fit
  assert.deepStrictEqual(keys(c, all), ['a', 'b', 'c']);
  round = 2;
  c.get('a'); c.get('c');               // used in this round
  c.set('b', 'x'.repeat(19));           // set again, larger: 40 with a and c of this round, so b is left out
  assert.deepStrictEqual(keys(c, all), ['a', 'c']);
  round = 3;
  c.set('e', 'x'.repeat(19));           // 40: a, the oldest and of round 2, goes for it
  assert.deepStrictEqual(keys(c, ['a', 'c', 'e']), ['c', 'e']);
});
