'use strict';
// The desktop client builds for every system it is made for (clients/README.md, DESIGN device-control §8, the pure
// parts of P7 and P8): code of one system's files that another system's files use must exist for that system too, or
// the Windows and macOS builds stop at a name only the Linux files define. Each build is go vet, so the tests' files are
// checked as well; nothing runs.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const path = require('node:path');

const fs = require('node:fs');
const DIR = path.join(__dirname, '..', '..', 'clients', 'desktop');
const GO = fs.existsSync('/usr/local/go/bin/go') ? '/usr/local/go/bin/go' : 'go';
const go = spawnSync(GO, ['version'], { encoding: 'utf8' });
const skip = go.status === 0 ? false : 'no Go toolchain here';

for (const goos of ['linux', 'windows', 'darwin']) {
  test(`the client builds for ${goos} (go vet ./... with GOOS=${goos})`, { skip, timeout: 600000 }, () => {
    const r = spawnSync(GO, ['vet', './...'], { cwd: DIR, encoding: 'utf8', env: { ...process.env, GOTOOLCHAIN: 'local', GOFLAGS: '-mod=mod', GOOS: goos, GOARCH: 'amd64', CGO_ENABLED: '0' } });
    assert.equal(r.status, 0, `go vet for ${goos} failed:\n${(r.stderr || '') + (r.stdout || '')}`);
  });
}
