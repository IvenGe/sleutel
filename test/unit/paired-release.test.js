'use strict';
// The release of the Sleutel client that the page of this checkout names (web/app/paired/release.js) is the one its
// clients/VERSION names, as the API reads that file (api/server.js): the page asks the server nothing about paired
// devices while it names none, and a release commit that names a release in one of the two and not in the other fails here.
//   node --test test/unit/paired-release.test.js
const test = require('node:test'), assert = require('node:assert');
const fs = require('fs'), path = require('path'), { pathToFileURL } = require('url');

const ROOT = path.join(__dirname, '..', '..');
const load = () => import(pathToFileURL(path.join(ROOT, 'web', 'app', 'paired', 'release.js')).href);
// clients/VERSION as api/server.js reads it: a version, or none for anything else (and for no file).
const checkout = () => {
  try { const v = fs.readFileSync(path.join(ROOT, 'clients', 'VERSION'), 'utf8').trim(); return /^(none|\d+\.\d+\.\d+)$/.test(v) ? v : 'none'; } catch { return 'none'; }
};

test('the page names the release of the Sleutel client that clients/VERSION of its checkout names', async () => {
  const { RELEASE } = await load();
  assert.strictEqual(RELEASE, checkout());
});

test('it is a version or none, written as the page server of the tests replaces it (test/mock/server.js)', async () => {
  const { RELEASE } = await load();
  assert.match(RELEASE, /^(none|\d{1,6}\.\d{1,6}\.\d{1,6})$/);
  const text = fs.readFileSync(path.join(ROOT, 'web', 'app', 'paired', 'release.js'), 'utf8');
  assert.strictEqual(text.match(/^export const RELEASE = '[^']*';$/gm).length, 1, 'one line that names it');
});
