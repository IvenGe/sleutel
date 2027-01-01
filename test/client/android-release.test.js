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

// A release is built with the rcodesign build.sh names (it signs the Mac bundle ad hoc): a stand-in of that version on a
// PATH of the test's own, which leaves the bundle as it is.
function withRcodesign(t) {
  const version = /^RCODESIGN_VERSION=([0-9.]+)$/m.exec(fs.readFileSync(path.join(CLIENTS, 'build.sh'), 'utf8'))[1];
  const bin = fs.mkdtempSync(path.join(os.tmpdir(), 'slt-release-bin-'));
  t.after(() => fs.rmSync(bin, { recursive: true, force: true }));
  fs.writeFileSync(path.join(bin, 'rcodesign'), `#!/bin/sh\ncase "$1" in --version) echo "rcodesign ${version}" ;; sign) exit 0 ;; *) exit 2 ;; esac\n`, { mode: 0o755 });
  return `${bin}:${process.env.PATH}`;
}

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

// The release workflow without the owner's Android key (DESIGN device-control §6.6, P12, decision 4): the APK is left
// unsigned, as sleutel-client-android-unsigned.apk, for the owner to sign with their release key on their own computer.
// It is built at the version given, listed in manifest.json, and check-release.sh checks all of it but the signature
// only when asked to (SLEUTEL_APK_UNSIGNED=1); without that, an unsigned APK is still no release. No key is made.
test('SLEUTEL_APK_UNSIGNED=1 build.sh leaves the APK unsigned for the owner, at the version given, in manifest.json, and checks all of it but the signature', { skip, timeout: 3600000 }, (t) => {
  const OUT = fs.mkdtempSync(path.join(os.tmpdir(), 'slt-release-unsigned-'));
  t.after(() => fs.rmSync(OUT, { recursive: true, force: true }));
  const r = spawnSync('sh', [path.join(CLIENTS, 'build.sh')], { env: { ...env, OUT, PATH: withRcodesign(t), SLEUTEL_APK_UNSIGNED: '1', SLEUTEL_VERSION: '9.8.7', SLEUTEL_MANIFEST: '1' }, encoding: 'utf8' });
  assert.equal(r.status, 0, `build.sh failed:\n${r.stdout}\n${r.stderr}`);
  assert.match(r.stderr, /sleutel-client-android-unsigned\.apk is not signed: sign it with your release key/);
  const apk = path.join(OUT, 'sleutel-client-android-unsigned.apk');
  assert.ok(fs.existsSync(apk));
  assert.ok(!fs.existsSync(path.join(OUT, 'sleutel-client-android.apk')), 'no APK a phone could install by mistake');
  assert.deepEqual(fs.readdirSync(OUT).filter(n => /\.(p12|jks|keystore|idsig)$/.test(n)), [], 'no key was made, none is left');
  const v = spawnSync(path.join(tools, 'apksigner'), ['verify', apk], { encoding: 'utf8' });
  assert.notEqual(v.status, 0, 'it carries no signature');
  const badging = spawnSync(path.join(tools, 'aapt2'), ['dump', 'badging', apk], { encoding: 'utf8' }).stdout;
  assert.match(badging, /versionName='9\.8\.7'/, 'the app is the version of the release');
  assert.match(badging, /versionCode='90807'/);
  const m = JSON.parse(fs.readFileSync(path.join(OUT, 'manifest.json'), 'utf8'));
  assert.equal(m.version, '9.8.7');
  assert.equal(m.files['sleutel-client-android-unsigned.apk'], crypto.createHash('sha256').update(fs.readFileSync(apk)).digest('hex'));
  const asked = spawnSync('sh', [path.join(CLIENTS, 'check-release.sh'), apk], { env: { ...env, SLEUTEL_APK_UNSIGNED: '1' }, encoding: 'utf8' });
  assert.equal(asked.status, 0, asked.stderr);
  assert.match(asked.stderr, /is not signed yet: its signature is the owner's to add/);
  const plain = spawnSync('sh', [path.join(CLIENTS, 'check-release.sh'), apk], { env, encoding: 'utf8' });
  assert.notEqual(plain.status, 0, 'without SLEUTEL_APK_UNSIGNED an unsigned APK is no release');
  assert.match(plain.stderr, /signature does not verify/);
  // The owner's step (clients/README.md, Making a release): apksigner signs it into sleutel-client-android.apk, which
  // check-release.sh then takes as a release. The key stands in for the owner's: made here, in the test's folder, and
  // removed with it.
  const keys = fs.mkdtempSync(path.join(os.tmpdir(), 'slt-release-ownerkey-'));
  t.after(() => fs.rmSync(keys, { recursive: true, force: true }));
  const kenv = { ...env, SLT_TEST_PASS: crypto.randomBytes(18).toString('hex') };
  const kt = spawnSync('keytool', ['-genkeypair', '-keystore', path.join(keys, 'owner.p12'), '-storetype', 'PKCS12', '-alias', 'sleutel', '-keyalg', 'EC', '-groupname', 'secp256r1',
    '-validity', '2', '-dname', 'CN=Made for one test', '-storepass:env', 'SLT_TEST_PASS', '-keypass:env', 'SLT_TEST_PASS'], { env: kenv, encoding: 'utf8' });
  assert.equal(kt.status, 0, kt.stderr);
  const signed = path.join(OUT, 'sleutel-client-android.apk');
  const sg = spawnSync(path.join(tools, 'apksigner'), ['sign', '--ks', path.join(keys, 'owner.p12'), '--ks-key-alias', 'sleutel', '--ks-pass', 'env:SLT_TEST_PASS',
    '--v1-signing-enabled', 'false', '--v2-signing-enabled', 'true', '--v3-signing-enabled', 'true', '--v4-signing-enabled', 'false', '--out', signed, apk], { env: kenv, encoding: 'utf8' });
  assert.equal(sg.status, 0, sg.stderr);
  const taken = spawnSync('sh', [path.join(CLIENTS, 'check-release.sh'), signed], { env, encoding: 'utf8' });
  assert.equal(taken.status, 0, 'the APK the owner signed is a release: ' + taken.stderr);
});

// Android orders an app's versions by versionCode, major*10000 + minor*100 + patch: the Gradle build itself refuses a
// version whose minor or patch is above 99 (or whose code would pass 2100000000), also where build.sh is not used.
test('the Android app is not built at a version Android could not order', { skip, timeout: 600000 }, () => {
  for (const v of ['0.100.0', '1.2.100']) {
    const r = spawnSync('./gradlew', ['--max-workers=2', '--console=plain', '--quiet', 'help'], { cwd: path.join(CLIENTS, 'android'), env: { ...env, SLEUTEL_VERSION: v }, encoding: 'utf8' });
    assert.notEqual(r.status, 0, `${v} is refused`);
    assert.match(r.stdout + r.stderr, /versionCode/, v);
  }
});
