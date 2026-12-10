'use strict';
// legacyHash: the signature today's page writes into its notes (sync.v1: sig, set, proj). Release 1 and version 2
// read those notes to tell a copy that was synced from one that changed (spec 5.1, 5.12 p1Start, 7.2 M3 to M5), so
// the function must give exactly today's outputs, for good. The outputs below were computed with today's code
// (web/app/core/sync-merge.js `hash` at ed2a796) and are pinned here.
//   node --test test/unit/legacy-hash.test.js
// Step 2 moves the function into core/sync-rules.js as legacyHash; until then it is sync-merge.js's hash.
const test = require('node:test'), assert = require('node:assert');
const fs = require('fs'), path = require('path'), { pathToFileURL } = require('url');

const CORE = path.join(__dirname, '..', '..', 'web', 'app', 'core');
const PINNED = [
  ['', 'ztntfp.0'],
  ['a', '1r9wi7g.1'],
  [JSON.stringify({ id: 'chat-1', title: 'Résumé ✓ 😀', pinned: false, createdAt: 1764000000000, updatedAt: 1764000000001, messages: [{ role: 'user', content: [{ type: 'text', text: 'Hello' }] }] }), 'zh9ct2.176'],
  ['c2FsdHNhbHRzYWx0c2FsdA==' + JSON.stringify({ theme: 'dark', keys: {}, memory: { on: true, items: [{ text: 'likes tea' }] } }), '1uyxh2q.102'],      // a lock tag, then settings
  ['x'.repeat(100000) + 'é\u0000￿', '173acqx.100003'],
];
// The page's legacyHash: core/sync-rules.js once step 2 made it, today's hash before.
async function legacyHash() {
  const rules = path.join(CORE, 'sync-rules.js');
  if (fs.existsSync(rules)) { const m = await import(pathToFileURL(rules).href); if (m.legacyHash) return m.legacyHash; }
  return (await import(pathToFileURL(path.join(CORE, 'sync-merge.js')).href)).hash;
}

test('legacyHash gives today\'s signatures on five fixed strings', async () => {
  const h = await legacyHash();
  for (const [s, out] of PINNED) assert.strictEqual(h(s), out, JSON.stringify(s.slice(0, 40)));
});

// Both models of today's page in the tests: p0-model.mjs (the page of ed2a796, and of main) and p0-today.mjs (the page
// of bae6b0b, which this server ships with).
for (const model of ['p0-model.mjs', 'p0-today.mjs']) test(`the model of today's page in the tests signs as today's page does (${model})`, async () => {
  const { hash, signature } = await import(pathToFileURL(path.join(__dirname, '..', 'helpers', model)).href);
  for (const [s, out] of PINNED) assert.strictEqual(hash(s), out);
  assert.strictEqual(signature('c2FsdHNhbHRzYWx0c2FsdA==', { theme: 'dark', keys: {}, memory: { on: true, items: [{ text: 'likes tea' }] } }), PINNED[3][1]);
});
