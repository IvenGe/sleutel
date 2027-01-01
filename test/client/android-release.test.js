'use strict';
// The Android app's release build (DESIGN device-control §6.5, §6.6, §7.14, §8 P10): SLEUTEL_APK=1 clients/build.sh
// makes sleutel-client-android.apk and its sha256 next to it, signed with APK Signature Scheme v3 by a key made for the
// build and thrown away (never one of the repository), and check-release.sh refuses an APK that is not signed. It needs
// the Android SDK (ANDROID_HOME) and a Gradle build, so it is skipped where there is none.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const CLIENTS = path.join(__dirname, '..', '..', 'clients');
const GO = fs.existsSync('/usr/local/go/bin/go') ? '/usr/local/go/bin/go' : 'go';
const SDK = process.env.ANDROID_HOME || process.env.ANDROID_SDK_ROOT || '';
const tools = SDK && fs.existsSync(path.join(SDK, 'build-tools')) ? fs.readdirSync(path.join(SDK, 'build-tools')).sort().map(v => path.join(SDK, 'build-tools', v)).pop() : '';
const skip = !tools ? 'no Android SDK here (ANDROID_HOME)' : spawnSync(GO, ['version']).status !== 0 ? 'no Go toolchain here' : false;
const env = { ...process.env, GO, GOTOOLCHAIN: 'local', CGO_ENABLED: '0', GOFLAGS: '-mod=readonly', SLEUTEL_APK: '1' };

test('SLEUTEL_APK=1 build.sh makes the APK, signed by a key of the build alone, with its sha256, and check-release.sh refuses an unsigned one', { skip, timeout: 3600000 }, () => {
  const OUT = fs.mkdtempSync(path.join(os.tmpdir(), 'slt-release-apk-'));
  const r = spawnSync('sh', [path.join(CLIENTS, 'build.sh')], { env: { ...env, OUT }, encoding: 'utf8' });
  assert.equal(r.status, 0, `build.sh failed:\n${r.stdout}\n${r.stderr}`);
  assert.match(r.stderr, /signed with a key made for this build and thrown away/);
  const apk = path.join(OUT, 'sleutel-client-android.apk');
  const sum = fs.readFileSync(apk + '.sha256', 'utf8');
  assert.equal(sum, `${crypto.createHash('sha256').update(fs.readFileSync(apk)).digest('hex')}  sleutel-client-android.apk\n`);
  const v = spawnSync(path.join(tools, 'apksigner'), ['verify', '--verbose', '--print-certs', apk], { encoding: 'utf8' });
  assert.equal(v.status, 0, v.stdout + v.stderr);
  assert.match(v.stdout, /Verified using v3 scheme \(APK Signature Scheme v3\): true/);
  assert.ok(!fs.existsSync(apk + '.idsig'), 'no v4 signature file beside it');
  assert.match(v.stdout, /key made for one build and thrown away/, 'the certificate is the build\'s own');
  assert.deepEqual(fs.readdirSync(OUT).filter(n => /\.(p12|jks|keystore)$/.test(n)), [], 'no key is left in the release folder');
  const unsigned = path.join(CLIENTS, 'android', 'app', 'build', 'outputs', 'apk', 'release', 'app-release-unsigned.apk');
  const c = spawnSync('sh', [path.join(CLIENTS, 'check-release.sh'), unsigned], { env, encoding: 'utf8' });
  assert.notEqual(c.status, 0, 'an unsigned APK is no release');
  assert.match(c.stderr, /signature does not verify/);
  fs.rmSync(OUT, { recursive: true, force: true });
});
