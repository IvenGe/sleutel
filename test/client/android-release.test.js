'use strict';
// The Android app's release build (DESIGN device-control §6.5, §6.6, §7.14, §8 P10): SLEUTEL_APK=1 clients/build.sh
// makes sleutel-client-android.apk and its sha256 next to it, signed with APK Signature Scheme v3 by a key made for the
// build and thrown away (never one of the repository), and check-release.sh refuses an APK that is not signed, that asks
// for more permissions than the design names, or whose accessibility service another app could bind. It needs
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

let built = ''; // the signed APK of the first test, for the checks of the second

test('SLEUTEL_APK=1 build.sh makes the APK, signed by a key of the build alone, with its sha256, and check-release.sh refuses an unsigned one', { skip, timeout: 3600000 }, (t) => {
  const OUT = fs.mkdtempSync(path.join(os.tmpdir(), 'slt-release-apk-'));
  t.after(() => fs.rmSync(OUT, { recursive: true, force: true }));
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
  built = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'slt-release-kept-')), 'sleutel-client-android.apk');
  fs.copyFileSync(apk, built);
});

// Android's own tools, with aapt2 telling of the APK's manifest what a changed manifest would say: check-release.sh
// must refuse an APK that asks for more than the design's permissions (SYSTEM_ALERT_WINDOW: the frame is the
// accessibility service's own overlay) or whose accessibility service another app could bind.
function toolsSaying(edit, made) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'slt-fake-sdk-'));
  made.push(dir);
  const bt = path.join(dir, 'build-tools', '99.0.0');
  fs.mkdirSync(bt, { recursive: true });
  fs.symlinkSync(path.join(tools, 'apksigner'), path.join(bt, 'apksigner'));
  fs.writeFileSync(path.join(bt, 'aapt2'), `#!/bin/sh\n"${path.join(tools, 'aapt2')}" "$@" | ${edit}\n`, { mode: 0o755 });
  return dir;
}

test('check-release.sh refuses an APK that asks for more than the design allows or lets any app bind its accessibility service', { skip, timeout: 600000 }, (t) => {
  if (!built) return t.skip('the APK of the first test was not built');
  const made = []; // removed when the test ends, also when it fails
  t.after(() => { for (const d of [...made, path.dirname(built)]) fs.rmSync(d, { recursive: true, force: true }); });
  const check = (sdk) => spawnSync('sh', [path.join(CLIENTS, 'check-release.sh'), built], { env: { ...env, ANDROID_HOME: sdk }, encoding: 'utf8' });
  const same = toolsSaying('cat', made);
  assert.equal(check(same).status, 0, 'the APK as built passes: ' + check(same).stderr);
  const overlay = toolsSaying(`sed "s/^uses-permission: name='android.permission.INTERNET'/&\\nuses-permission: name='android.permission.SYSTEM_ALERT_WINDOW'/"`, made);
  const r1 = check(overlay);
  assert.notEqual(r1.status, 0, 'an APK that asks to draw over other apps is no release');
  assert.match(r1.stderr, /other permissions than the design names: .*android\.permission\.SYSTEM_ALERT_WINDOW/);
  const open = toolsSaying(`grep -v 'android.permission.BIND_ACCESSIBILITY_SERVICE'`, made);
  const r2 = check(open);
  assert.notEqual(r2.status, 0, 'an accessibility service any app can bind is no release');
  assert.match(r2.stderr, /accessibility service .*SleutelAccessibility is not bound by Android alone/);
});
