'use strict';
// The server's rules of sync (api/lib/sync-rules.js, pure): spec 3.2, and list 9.2 of the specification. Step 1
// writes the module and the tests of 9.2 here; step 0 leaves the one test that ties the server to the page: both
// compute digestOf, and both must give the digests of the shared fixture test/fixtures/digest.json.
//   node --test api/test/unit/sync-rules.test.js
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs'), path = require('path');

const FIXTURE = JSON.parse(fs.readFileSync(path.join(__dirname, '..', '..', '..', 'test', 'fixtures', 'digest.json'), 'utf8'));

test('digestOf gives the digests of the fixture the page is pinned to', { todo: 'step 1 of the specification writes api/lib/sync-rules.js' }, () => {
  const { digestOf } = require('../../lib/sync-rules');
  for (const c of FIXTURE.cases) assert.equal(digestOf(c.pairs), c.digest, c.what);
});
