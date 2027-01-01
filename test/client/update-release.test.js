'use strict';
// A release binary checks updates with the release key it was built with, and nothing else (DESIGN device-control §6.6,
// P12, decision 1): the one place where Update can take a test's key and release server is in the update package's
// file of the tag sleutel_testhooks, whose mark is sleutel/client/internal/update.TestReleaseHook. clients/check-release.sh
// refuses a binary that holds it, also one that holds nothing else of the test hook, and takes the same program built
// without the tag. Both are built from clients/desktop/internal/update/testdata/hookbin into a fresh folder of the test.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const CLIENTS = path.join(__dirname, '..', '..', 'clients');
const DIR = path.join(CLIENTS, 'desktop');
const GO = fs.existsSync('/usr/local/go/bin/go') ? '/usr/local/go/bin/go' : 'go';
const skip = spawnSync(GO, ['version']).status === 0 ? false : 'no Go toolchain here';
const env = { ...process.env, GOTOOLCHAIN: 'local', CGO_ENABLED: '0', GO };

test('check-release.sh refuses a binary whose Update can take a test\'s release key, and takes the same program without it', { skip, timeout: 600000 }, () => {
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'sleutel-update-release-'));
  try {
    const build = (name, tags) => {
      const r = spawnSync(GO, ['build', ...tags, '-o', path.join(out, name), './internal/update/testdata/hookbin'], { cwd: DIR, env, encoding: 'utf8' });
      assert.equal(r.status, 0, r.stderr);
      return path.join(out, name);
    };
    const check = bin => spawnSync('sh', [path.join(CLIENTS, 'check-release.sh'), bin], { env, encoding: 'utf8' });
    const nm = bin => spawnSync(GO, ['tool', 'nm', bin], { env, encoding: 'utf8', maxBuffer: 1 << 28 }).stdout;
    const hooked = build('hooked', ['-tags', 'sleutel_testhooks']);
    assert.match(nm(hooked), /sleutel\/client\/internal\/update\.TestReleaseHook/, 'the build with the tag holds the mark');
    assert.doesNotMatch(nm(hooked), /sleutel\/client\/internal\/testhook\.Marker/, 'and nothing else of the test hook');
    const refused = check(hooked);
    assert.equal(refused.status, 1, refused.stderr);
    assert.match(refused.stderr, /lets Update take a test's release key \(sleutel\/client\/internal\/update\.TestReleaseHook\); a release never does/);
    const plain = build('plain', []);
    assert.doesNotMatch(nm(plain), /TestReleaseHook/);
    const taken = check(plain);
    assert.equal(taken.status, 0, taken.stderr);
  } finally { fs.rmSync(out, { recursive: true, force: true }); }
});
