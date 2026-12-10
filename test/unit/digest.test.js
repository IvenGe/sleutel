'use strict';
// digestOf: the short summary of an account's live chats (id and revision of each) that the server sends at the end
// of every pull and the page computes over its own copy (spec 3.2, 5.4). When the two differ, the page runs its
// check. The page and the server compute it each in their own code, so both are pinned to the same outputs: the
// shared fixture test/fixtures/digest.json. Its server half is in api/test/unit/sync-rules.test.js.
//   node --test test/unit/digest.test.js
const test = require('node:test'), assert = require('node:assert');
const fs = require('fs'), path = require('path'), { pathToFileURL } = require('url');

const FIXTURE = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'fixtures', 'digest.json'), 'utf8'));
const RULES = path.join(__dirname, '..', '..', 'web', 'app', 'core', 'sync-rules.js');

// The definition, written out once more here, so that the fixture itself is checked: cyrb53 with seed 0 over the
// sorted lines, in base 36.
const cyrb53 = (str, seed = 0) => {
  let h1 = 0xdeadbeef ^ seed, h2 = 0x41c6ce57 ^ seed;
  for (let i = 0, ch; i < str.length; i++) { ch = str.charCodeAt(i); h1 = Math.imul(h1 ^ ch, 2654435761); h2 = Math.imul(h2 ^ ch, 1597334677); }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507); h1 ^= Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507); h2 ^= Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return 4294967296 * (2097151 & h2) + (h1 >>> 0);
};
const reference = pairs => cyrb53([...pairs].sort((a, b) => a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0).map(([id, rev]) => id + ':' + rev).join('\n')).toString(36);

test('the fixture holds what the definition of digestOf gives', () => {
  assert.ok(FIXTURE.cases.length >= 8);
  for (const c of FIXTURE.cases) assert.strictEqual(reference(c.pairs), c.digest, c.what);
  const [, , shuffled, sorted, changed] = FIXTURE.cases;
  assert.strictEqual(shuffled.digest, sorted.digest, 'the order the pairs come in does not matter');
  assert.notStrictEqual(changed.digest, sorted.digest, 'one revision changes the digest');
  assert.strictEqual(reference([['a', 1]]), cyrb53('a:1').toString(36));
});

test('the page\'s digestOf gives the digests of the fixture (step 2, core/sync-rules.js)', { todo: 'step 2 of the specification writes core/sync-rules.js' }, async () => {
  const { digestOf } = await import(pathToFileURL(RULES).href);
  for (const c of FIXTURE.cases) assert.strictEqual(digestOf(c.pairs), c.digest, c.what);
  const pairs = FIXTURE.cases[2].pairs, copy = JSON.parse(JSON.stringify(pairs));
  digestOf(pairs); assert.deepStrictEqual(pairs, copy, 'what it is given is not changed (sorted in place)');
});
