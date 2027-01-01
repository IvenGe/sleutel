'use strict';
// clients/build.sh for a release (DESIGN device-control §6.6, P12, decisions 4 and 5): it builds at the version it is
// given (SLEUTEL_VERSION, the tag's x.y.z, which the workflow and the owner's own build of that tag both pass), refuses
// one that is no x.y.z before it builds anything, and with SLEUTEL_MANIFEST=1 writes manifest.json with sleutel-sign
// manifest: the version, the day of the commit (so two builds of one tag write the same manifest) and the sha256 of every
// file of the release. It never writes the manifest's signature: only the owner signs, with the release key on their
// own computer. Each build goes into a fresh folder of the test, removed at its end.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const CLIENTS = path.join(__dirname, '..', '..', 'clients');
const GO = fs.existsSync('/usr/local/go/bin/go') ? '/usr/local/go/bin/go' : 'go';
const skip = spawnSync(GO, ['version']).status === 0 ? false : 'no Go toolchain here';
const env = { ...process.env, GO, GOTOOLCHAIN: 'local', CGO_ENABLED: '0', GOFLAGS: '-mod=readonly' };
delete env.SLEUTEL_APK;
const sha = f => crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex');

// The tools a release is built with are named in one place each, so that the owner's build of a tag and the
// workflow's make the same bytes: the Go version in clients/desktop/.go-version (every release program holds it), and
// the rcodesign version that signs the Mac bundle ad hoc in build.sh (RCODESIGN_VERSION).
const goPin = () => fs.readFileSync(path.join(CLIENTS, 'desktop', '.go-version'), 'utf8').trim();
const rcodesignPin = () => /^RCODESIGN_VERSION=([0-9.]+)$/m.exec(fs.readFileSync(path.join(CLIENTS, 'build.sh'), 'utf8'))[1];

// A stand-in rcodesign of the given version on a PATH of the test's own: it says its version and leaves the bundle
// as it is (the real one signs it ad hoc); build.sh needs the pinned one for a release.
function standIns(t, version) {
  const bin = fs.mkdtempSync(path.join(os.tmpdir(), 'slt-release-bin-'));
  t.after(() => fs.rmSync(bin, { recursive: true, force: true }));
  fs.writeFileSync(path.join(bin, 'rcodesign'), `#!/bin/sh\ncase "$1" in --version) echo "rcodesign ${version}" ;; sign) exit 0 ;; *) exit 2 ;; esac\n`, { mode: 0o755 });
  return `${bin}:${process.env.PATH}`;
}

test('build.sh refuses a version that is no x.y.z, before it builds anything', { skip, timeout: 120000 }, (t) => {
  const OUT = fs.mkdtempSync(path.join(os.tmpdir(), 'slt-release-badversion-'));
  t.after(() => fs.rmSync(OUT, { recursive: true, force: true }));
  for (const v of ['1.2', 'v1.2.3', '1.2.3-rc1', '1.2.3 ', '1234567.0.0']) {
    const r = spawnSync('sh', [path.join(CLIENTS, 'build.sh')], { env: { ...env, OUT, SLEUTEL_VERSION: v }, encoding: 'utf8' });
    assert.equal(r.status, 1, `${JSON.stringify(v)}: ${r.stderr}`);
    assert.match(r.stderr, /SLEUTEL_VERSION .* is no version x\.y\.z/);
    assert.deepEqual(fs.readdirSync(OUT), [], 'nothing was built');
  }
});

test('build.sh at SLEUTEL_VERSION with SLEUTEL_MANIFEST=1 writes manifest.json of every file of the release, and never its signature', { skip, timeout: 1800000 }, (t) => {
  const OUT = fs.mkdtempSync(path.join(os.tmpdir(), 'slt-release-manifest-'));
  const x = fs.mkdtempSync(path.join(os.tmpdir(), 'slt-release-unpack-'));
  t.after(() => { fs.rmSync(OUT, { recursive: true, force: true }); fs.rmSync(x, { recursive: true, force: true }); });
  const epoch = 1798761600; // 2027-01-01 00:00:00 UTC
  const r = spawnSync('sh', [path.join(CLIENTS, 'build.sh')], { env: { ...env, OUT, PATH: standIns(t, rcodesignPin()), SOURCE_DATE_EPOCH: String(epoch + 3600), SLEUTEL_VERSION: '9.8.7', SLEUTEL_MANIFEST: '1' }, encoding: 'utf8' });
  assert.equal(r.status, 0, `build.sh failed:\n${r.stdout}\n${r.stderr}`);
  const files = ['sleutel-client-linux-amd64.tar.gz', 'sleutel-client-linux-arm64.tar.gz', 'sleutel-client-macos.zip', 'sleutel-client-windows-amd64.zip', 'sleutel-client-windows-arm64.zip'];
  assert.deepEqual(fs.readdirSync(OUT).sort(), ['manifest.json', ...files, 'sleutel-sign'].sort(), 'no manifest.json.sig: only the owner signs');
  const m = JSON.parse(fs.readFileSync(path.join(OUT, 'manifest.json'), 'utf8'));
  assert.deepEqual(Object.keys(m), ['version', 'released', 'files']);
  assert.equal(m.version, '9.8.7');
  assert.equal(m.released, '2027-01-01', 'the day of the commit, read as UTC');
  assert.deepEqual(m.files, Object.fromEntries(files.map(f => [f, sha(path.join(OUT, f))])));
  // The update file names of update.json are the files the build makes, so Update finds this computer's file.
  const update = JSON.parse(fs.readFileSync(path.join(CLIENTS, 'protocol', 'vectors', 'update.json'), 'utf8'));
  for (const a of update.assets.filter(a => a.file && a.os !== 'android')) assert.ok(files.includes(a.file), `${a.os}/${a.arch}: ${a.file}`);
  // The program is built at the version given, as Update compares it with the manifest's.
  assert.equal(spawnSync('tar', ['-xzf', path.join(OUT, 'sleutel-client-linux-amd64.tar.gz'), '-C', x]).status, 0);
  // -trimpath leaves the link flags out of the build information, so the version set with -X is looked for in the bytes.
  assert.ok(fs.readFileSync(path.join(x, 'sleutel-client-linux-amd64', 'sleutel-client')).includes('9.8.7'), 'the program holds the version it was built at');
  assert.match(r.stdout, /Built sleutel-client 9\.8\.7/);
  assert.match(r.stdout, /manifest\.json lists 5 files; sign it with sleutel-sign sign on your own computer/);
  assert.match(r.stdout, /signed ad hoc with rcodesign/, 'a release\'s Mac bundle is signed ad hoc by build.sh itself, the same bytes on every computer');
  // The owner's steps 5 and 6 with the sleutel-sign this build left, a key made here for the test: every archive holds
  // what a client's Update takes out of it.
  const sign = path.join(OUT, 'sleutel-sign');
  const k = spawnSync(sign, ['keygen', path.join(x, 'test.key')], { encoding: 'utf8' });
  assert.equal(k.status, 0, k.stderr);
  const pub = /Public key: (\S+)/.exec(k.stdout)[1];
  assert.equal(spawnSync(sign, ['sign', path.join(x, 'test.key'), path.join(OUT, 'manifest.json')]).status, 0);
  const v = spawnSync(sign, ['verify', pub, path.join(OUT, 'manifest.json'), '--files'], { encoding: 'utf8' });
  assert.equal(v.status, 0, v.stderr);
  assert.match(v.stdout, /5 files match/);
});

test('a release is built only with the Go of clients/desktop/.go-version and the rcodesign build.sh names, and says which it needs', { skip, timeout: 120000 }, (t) => {
  const OUT = fs.mkdtempSync(path.join(os.tmpdir(), 'slt-release-pins-'));
  t.after(() => fs.rmSync(OUT, { recursive: true, force: true }));
  assert.match(goPin(), /^\d+\.\d+\.\d+$/, 'clients/desktop/.go-version holds one Go version, x.y.z');
  assert.match(rcodesignPin(), /^\d+\.\d+\.\d+$/);
  // Another Go: a stand-in go that says another version and is the real one otherwise.
  const bin = fs.mkdtempSync(path.join(os.tmpdir(), 'slt-release-go-'));
  t.after(() => fs.rmSync(bin, { recursive: true, force: true }));
  fs.writeFileSync(path.join(bin, 'go'), `#!/bin/sh\nif [ "$1 $2" = "env GOVERSION" ]; then echo go1.0.0; exit 0; fi\nexec "${GO}" "$@"\n`, { mode: 0o755 });
  const build = extra => spawnSync('sh', [path.join(CLIENTS, 'build.sh')], { env: { ...env, OUT, SLEUTEL_VERSION: '9.8.7', ...extra }, encoding: 'utf8' });
  let r = build({ GO: path.join(bin, 'go'), PATH: standIns(t, rcodesignPin()) });
  assert.equal(r.status, 1, r.stdout + r.stderr);
  assert.ok(r.stderr.includes(`go${goPin()}`) && r.stderr.includes('clients/desktop/.go-version'), r.stderr);
  assert.deepEqual(fs.readdirSync(OUT), [], 'nothing was built');
  // No rcodesign, or another one.
  r = build({ PATH: `/usr/bin:/bin` });
  assert.equal(r.status, 1, r.stdout + r.stderr);
  assert.ok(r.stderr.includes(`rcodesign ${rcodesignPin()}`), r.stderr);
  r = build({ PATH: standIns(t, '0.0.1') });
  assert.equal(r.status, 1, r.stdout + r.stderr);
  assert.ok(r.stderr.includes(`rcodesign ${rcodesignPin()}`), r.stderr);
  assert.deepEqual(fs.readdirSync(OUT), [], 'nothing was built');
});

// Android's versionCode is major*10000 + minor*100 + patch (app/build.gradle.kts), and Android installs an APK over the
// app only when its code is higher: a minor or patch above 99 would give a newer version a lower or equal code, and a
// code above 2100000000 is none Android takes. So an APK of such a version is refused before anything is built.
test('build.sh refuses an APK of a version Android could not order, before it builds anything', { skip, timeout: 120000 }, (t) => {
  const OUT = fs.mkdtempSync(path.join(os.tmpdir(), 'slt-release-code-'));
  t.after(() => fs.rmSync(OUT, { recursive: true, force: true }));
  for (const v of ['0.10.100', '0.100.0', '210000.0.0']) {
    const r = spawnSync('sh', [path.join(CLIENTS, 'build.sh')], { env: { ...env, OUT, SLEUTEL_APK: '1', SLEUTEL_VERSION: v, PATH: standIns(t, rcodesignPin()) }, encoding: 'utf8' });
    assert.equal(r.status, 1, `${v}: ${r.stdout}${r.stderr}`);
    assert.match(r.stderr, /Android/, v);
    assert.match(r.stderr, /99/, v);
    assert.deepEqual(fs.readdirSync(OUT), [], `${v}: nothing was built`);
  }
});
