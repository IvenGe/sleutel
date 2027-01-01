'use strict';
// The release of the Sleutel client (DESIGN device-control §6.6, P12, decisions 1 and 4): clients/ci/client-release.yml,
// read as text (no YAML package; the file keeps to the plain block style these readers expect). It runs on a tag
// client-v* alone; ubuntu builds every artefact with clients/build.sh and tests them, windows-latest runs the wintest
// tests with a build of the test hook, macos-latest checks, launches and signs the bundle; every step that uses a
// secret skips without it; the release is a draft; and no step names or reads a release private key or signs
// manifest.json, which only the owner signs on their own computer. Also: the lists every release checks are the shared
// ones, and the clients, the page and the workflow name one release page.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..', '..');
const CLIENTS = path.join(ROOT, 'clients');
const FILE = path.join(CLIENTS, 'ci', 'client-release.yml');
const read = f => fs.readFileSync(f, 'utf8');

// The workflow's lines without its comments (a # at the start of a line, or after a space).
const code = text => text.split('\n').map(l => l.replace(/(^|\s)#.*$/, '')).join('\n');

// The jobs of the workflow: name → { head: the lines before its steps, steps: [text of each step] }.
function jobs(text) {
  const lines = text.split('\n');
  const start = lines.indexOf('jobs:');
  assert.ok(start >= 0, 'the workflow has jobs');
  const out = {};
  let job = null, step = null;
  for (const l of lines.slice(start + 1)) {
    const j = /^ {2}([a-z][a-z0-9-]*):\s*$/.exec(l);
    if (j) { job = out[j[1]] = { head: '', steps: [] }; step = null; continue; }
    if (!job) continue;
    if (/^ {6}- /.test(l)) { step = job.steps.push(l + '\n') - 1; continue; }
    if (step === null) job.head += l + '\n'; else job.steps[step] += l + '\n';
  }
  return out;
}

const ifOf = step => (/^ {8}if: (.+)$/m.exec(step) || [])[1] || '';
const update = JSON.parse(read(path.join(CLIENTS, 'protocol', 'vectors', 'update.json')));
const assets = [...new Set(update.assets.map(a => a.file).filter(Boolean))];

test('the release workflow runs on a pushed tag client-v* alone, reads the repository only, and has the four jobs of the design', () => {
  const text = read(FILE);
  assert.ok(text.startsWith('# '), 'it starts with a comment that says what it is for');
  const on = code(text).split('\n');
  const at = on.indexOf('on:');
  const trigger = on.slice(at + 1, on.findIndex((l, i) => i > at && /^\S/.test(l))).join('\n');
  assert.equal(trigger.trim(), "push:\n    tags: ['client-v*']", 'a tag client-v* and nothing else: no branch, no pull request, no button');
  assert.match(code(text), /^permissions:\n {2}contents: read$/m, 'the workflow reads the repository and no more');
  const j = jobs(code(text));
  assert.deepEqual(Object.keys(j), ['build', 'windows', 'macos', 'release']);
  assert.match(j.build.head, /runs-on: ubuntu-latest/);
  assert.match(j.windows.head, /runs-on: windows-latest/);
  assert.match(j.macos.head, /runs-on: macos-latest/);
  assert.match(j.macos.head, /needs: build/, 'the Mac job checks the very bundle the build made');
  assert.match(j.release.head, /runs-on: ubuntu-latest/);
  assert.match(j.release.head, /needs: \[build, windows, macos\]/, 'a draft only once every job passed');
  assert.match(j.release.head, /permissions:\n {6}contents: write/, 'only the release job may write, to make the draft');
  for (const [name, job] of Object.entries(j)) if (name !== 'release') assert.doesNotMatch(job.head, /contents: write/, name);
  for (const u of code(text).match(/uses: \S+/g)) assert.match(u, /^uses: actions\/[a-z-]+@v\d+$/, 'only GitHub\'s own actions');
});

test('the ubuntu job builds every artefact with clients/build.sh at the tag\'s version, runs go test and the X11 tests, and checks every release program', () => {
  const b = jobs(code(read(FILE))).build;
  const all = b.head + b.steps.join('');
  assert.match(all, /GITHUB_REF_NAME#client-v/, 'the version is the tag\'s');
  assert.match(all, /\[0-9\]\{1,6\}\\\.\[0-9\]\{1,6\}\\\.\[0-9\]\{1,6\}/, 'a tag that names no x.y.z stops the build');
  assert.match(all, /SLEUTEL_VERSION=/);
  assert.match(all, /go vet \.\/\.\.\./);
  assert.match(all, /GOOS=windows go vet/);
  assert.match(all, /GOOS=darwin GOARCH=arm64 go vet/);
  assert.match(all, /go test -count=1 \.\/\.\.\./);
  assert.match(all, /xvfb-run -a -s '-screen 0 1920x1080x24' go test -count=1 -tags x11test \.\/\.\.\./);
  assert.match(all, /working-directory: clients\/sign\n\s+run: go test/);
  assert.match(all, /\.\/gradlew --max-workers=2 test lint/);
  const builds = b.steps.filter(s => /sh clients\/build\.sh/.test(s));
  assert.equal(builds.length, 2, 'one build with the owner\'s Android key, one without');
  for (const s of builds) assert.match(s, /SLEUTEL_APK: '1'/);
  assert.ok(builds.some(s => /SLEUTEL_APK_UNSIGNED: '1'/.test(s) && /if: env\.HAS_ANDROID_KEY != 'true'/.test(s)), 'without the key the APK is left unsigned, for the owner to sign');
  const check = b.steps.find(s => /check-release\.sh/.test(s) && !/build\.sh/.test(s));
  assert.ok(check, 'a step of its own checks the release programs out of the archives');
  for (const a of ['amd64', 'arm64']) assert.ok(check.includes('sleutel-client-linux-$a') && check.includes('sleutel-client-windows-$a'), a);
  assert.ok(check.includes('Sleutel client.app/Contents/MacOS/sleutel-client') && check.includes('.apk'));
  assert.match(all, /name: dist/, 'the artefacts go on to the other jobs');
});

test('the windows-latest job runs the wintest tests, and those that start the client use a build with the test hook', () => {
  const w = jobs(code(read(FILE))).windows;
  const all = w.head + w.steps.join('');
  assert.match(all, /go test -count=1 -p 1 -tags wintest \.\/\.\.\./, 'the runner runs elevated: the tests that start the client build it with the test hook themselves');
  assert.match(all, /-tags "wintest sleutel_testhooks"/, 'the test hook\'s own tests on Windows');
  assert.doesNotMatch(all, /secrets\./, 'the Windows job needs no secret');
});

test('every step that uses a secret skips without it, and no step names or reads a release private key or signs manifest.json', () => {
  const text = read(FILE), c = code(text), j = jobs(c);
  const flags = {};
  for (const job of Object.values(j)) for (const m of job.head.matchAll(/^ {6}(HAS_[A-Z0-9_]+): \$\{\{ (.+) \}\}$/gm)) flags[m[1]] = m[2];
  assert.ok(Object.keys(flags).length >= 3, 'the Android key and the Apple keys each have their flag');
  for (const [f, v] of Object.entries(flags)) assert.match(v, /^secrets\.[A-Z0-9_]+ != ''( && secrets\.[A-Z0-9_]+ != '')*$/, `${f} says whether its secrets are set, and nothing else`);
  let secretSteps = 0;
  for (const [name, job] of Object.entries(j)) {
    assert.doesNotMatch(job.head.replace(/^ {6}HAS_.*$/gm, ''), /secrets\./, `${name}: a secret is given only to the step that needs it`);
    for (const s of job.steps) {
      const signs = /secrets\.|apksigner sign|notarytool|stapler|security import|--sign "\$/.test(s);
      if (!signs) continue;
      secretSteps++;
      const cond = ifOf(s);
      assert.match(cond, /^(always\(\) && )?env\.HAS_[A-Z0-9_]+ == 'true'$/, `${name}: this step skips without its secret:\n${s}`);
      const used = [...s.matchAll(/secrets\.([A-Z0-9_]+)/g)].map(m => m[1]);
      const flag = /env\.(HAS_[A-Z0-9_]+)/.exec(cond)[1];
      for (const u of used) assert.ok(flags[flag].includes(`secrets.${u} != ''`) || /_ALIAS$|_PASSWORD$|_IDENTITY$|_KEY_ID$|_ISSUER$/.test(u), `${name}: ${u} is checked by ${flag}`);
    }
  }
  assert.ok(secretSteps >= 4, 'the Android key, the Developer ID, notarization, and the clean-up each skip without their secrets');
  // The release key is the owner's alone: no step signs with it, reads it or names it.
  assert.doesNotMatch(c, /sleutel-sign"? +(sign|keygen)\b|sleutel-release\.key|RELEASE_KEY|PRIVATE KEY|manifest\.json\.sig/i);
  assert.doesNotMatch(c, /secrets\.[A-Z_]*(RELEASE|MANIFEST|ED25519)/);
  assert.match(text, /manifest\.json\.sig/, 'the comment says the owner signs it');
});

test('the release job writes manifest.json with sleutel-sign manifest over every artefact, and makes a draft release', () => {
  const r = jobs(code(read(FILE))).release;
  const all = r.head + r.steps.join('');
  const manifest = r.steps.find(s => /sleutel-sign" manifest|sleutel-sign manifest/.test(s));
  assert.ok(manifest, 'manifest.json is written with sleutel-sign manifest');
  for (const a of assets.filter(a => !a.endsWith('.apk'))) assert.ok(manifest.includes(a), `the manifest lists ${a}, the file update.json names`);
  assert.ok(manifest.includes('sleutel-client-android*.apk'), 'and the APK, signed or left for the owner to sign');
  assert.match(manifest, /git log -1 --format=%ct/, 'released: the date of the commit, as build.sh writes it, so the owner\'s own build gives the same manifest');
  // Without a Developer ID the release holds the very Mac zip clients/build.sh made, which the owner's own build of the
  // tag makes too; only a bundle signed with the owner's Developer ID takes its place, and the job says so by its flag.
  const replace = r.steps.find(s => /cp mac\/sleutel-client-macos\.zip dist\/sleutel-client-macos\.zip/.test(s));
  assert.ok(replace && ifOf(replace) === "env.HAS_APPLE_CERT == 'true'", 'the Mac job\'s bundle replaces the build\'s only when it was signed with the Developer ID');
  const fetchMac = r.steps.find(s => /name: mac\b/.test(s));
  assert.ok(fetchMac && ifOf(fetchMac) === "env.HAS_APPLE_CERT == 'true'", 'and only then is it downloaded');
  const create = r.steps.find(s => /gh release create/.test(s));
  assert.ok(create && /--draft/.test(create), 'a draft, which the owner checks, signs and publishes');
  assert.match(create, /--verify-tag/);
  assert.match(create, /GH_TOKEN: \$\{\{ github\.token \}\}/, 'the job\'s own token, no secret of the owner');
  assert.doesNotMatch(all, /--latest|--draft=false|gh release edit/, 'the workflow never publishes');
});

test('the Mac job checks and launches the very bundle the build made and signed ad hoc, and with a Developer ID signs, notarizes and staples a copy', () => {
  const m = jobs(code(read(FILE))).macos;
  const all = m.steps.join('');
  assert.match(all, /codesign --verify --deep --strict/);
  assert.match(all, /spctl --assess --type execute/);
  assert.match(all, /"\$exe" run > /, 'it starts the app');
  assert.match(all, /check-release\.sh "\$app\/Contents\/MacOS\/sleutel-client"/);
  // The build's bundle is released as it is, signed ad hoc by clients/build.sh with the pinned rcodesign: nothing here
  // signs it again or zips it anew, so the owner's own build of the tag gives the same bytes.
  assert.doesNotMatch(all, /--sign - /, 'no second ad hoc signature');
  for (const s of m.steps.filter(s => /codesign --force|ditto -c/.test(s))) {
    assert.match(ifOf(s), /^env\.HAS_APPLE_(CERT|NOTARY) == 'true'$/, `only with the Developer ID:\n${s}`);
    assert.match(s, /mac-signed/, `on a copy of the bundle, never the build's own:\n${s}`);
  }
  const sign = m.steps.find(s => /--options runtime/.test(s));
  assert.ok(sign && ifOf(sign) === "env.HAS_APPLE_CERT == 'true'", 'the Developer ID with the hardened runtime');
  const notary = m.steps.find(s => /notarytool submit/.test(s));
  assert.ok(notary && ifOf(notary) === "env.HAS_APPLE_NOTARY == 'true'" && /stapler staple/.test(notary));
  const zip = m.steps.find(s => /ditto -c -k --norsrc --keepParent "Sleutel client\.app" "\$GITHUB_WORKSPACE\/mac/.test(s));
  assert.ok(zip && ifOf(zip) === "env.HAS_APPLE_CERT == 'true'", 'the signed copy is zipped whole, with no resource forks, for the release job');
  const upload = m.steps.find(s => /upload-artifact/.test(s));
  assert.ok(upload && ifOf(upload) === "env.HAS_APPLE_CERT == 'true'");
});

// The tools a release is built with are named once each (clients/build.sh, clients/desktop/.go-version), and the
// workflow takes them from there, so that a build on GitHub and the owner's own build of the tag make the same bytes.
test('the workflow builds with the Go of clients/desktop/.go-version, and the rcodesign and build-tools clients/build.sh names', () => {
  const c = code(read(FILE)), j = jobs(c);
  const setups = c.match(/uses: actions\/setup-go@v\d+\n(?: {8}.*\n)+/g) || [];
  assert.ok(setups.length >= 4, 'each job that builds Go sets it up');
  for (const s of setups) assert.match(s, /go-version-file: clients\/desktop\/\.go-version\n/, `the one pinned Go version:\n${s}`);
  assert.doesNotMatch(c, /go-version:/, 'no version written in the workflow itself');
  const b = j.build;
  const rc = b.steps.find(s => /cargo install/.test(s));
  assert.ok(rc, 'the build job installs rcodesign, with which clients/build.sh signs the Mac bundle ad hoc');
  assert.match(rc, /cargo install --locked --version "\$\(sed -n 's\/\^RCODESIGN_VERSION=\/\/p' clients\/build\.sh\)" apple-codesign/, 'the version build.sh names, with its locked dependencies');
  assert.ok(b.steps.indexOf(rc) < b.steps.findIndex(s => /sh clients\/build\.sh/.test(s)), 'before the build');
  const sdk = b.steps.find(s => /sdkmanager/.test(s));
  assert.match(sdk, /build-tools;\$\(sed -n 's\/\^ANDROID_BUILD_TOOLS=\/\/p' clients\/build\.sh\)/, 'the build-tools build.sh names');
  assert.match(fs.readFileSync(path.join(CLIENTS, 'desktop', '.go-version'), 'utf8'), /^\d+\.\d+\.\d+\n$/);
});

// The Windows and Mac tests run on the Go a release is built with, so what they pass is what the release holds.
test('every workflow under clients/ci sets up the Go of clients/desktop/.go-version', () => {
  const files = fs.readdirSync(path.join(CLIENTS, 'ci')).filter(f => f.endsWith('.yml')).sort();
  assert.ok(files.includes('windows-tests.yml') && files.includes('macos-tests.yml') && files.includes('client-release.yml'), files.join(' '));
  for (const f of files) {
    const c = code(read(path.join(CLIENTS, 'ci', f)));
    const setups = c.match(/uses: actions\/setup-go@v\d+\n(?: {8}.*\n)+/g) || [];
    assert.ok(setups.length >= 1, `${f} sets up Go`);
    for (const s of setups) assert.match(s, /go-version-file: clients\/desktop\/\.go-version\n/, `${f}:\n${s}`);
    assert.doesNotMatch(c, /go-version:/, `${f} writes no Go version of its own`);
  }
});

// The shared lists every client is built with: the Go client's copies (internal/protocol), the ones build.sh compares
// before it builds, the ones check-release.sh compares in an APK, and the Android core's resources are the same set.
test('build.sh and check-release.sh check every shared list a client is built with, files-deny.json included', () => {
  const copies = fs.readdirSync(path.join(CLIENTS, 'desktop', 'internal', 'protocol')).filter(f => f.endsWith('.json')).sort();
  assert.ok(copies.includes('files-deny.json') && copies.includes('risk.json'));
  const loop = f => {
    const m = /for f in ((?:[a-z-]+\.json ?)+); do/.exec(read(path.join(CLIENTS, f)));
    assert.ok(m, `${f} has its loop over the lists`);
    return m[1].trim().split(/\s+/).sort();
  };
  assert.deepEqual(loop('build.sh'), copies, 'build.sh compares each Go copy with the shared list');
  assert.deepEqual(loop('check-release.sh'), copies, 'check-release.sh compares each list in the APK with the shared one');
  const gradle = /include\(([^)]*)\)/.exec(read(path.join(CLIENTS, 'android', 'core', 'build.gradle.kts')))[1].match(/"[^"]+"/g).map(s => s.slice(1, -1)).sort();
  assert.deepEqual(gradle, copies, 'the Android core is built with the same lists');
});

// Settings › Paired devices › Get the Sleutel client, the desktop client's notice and the phone's all link the page of
// the tag client-v<version> of the one repository; the workflow makes the release of that tag.
test('the page, the clients and the workflow name one release page: the tag client-v<version> of the repository', () => {
  const page = /const RELEASES = '([^']+)'/.exec(read(path.join(ROOT, 'web', 'app', 'paired', 'settings.js')))[1];
  const app = read(path.join(CLIENTS, 'desktop', 'internal', 'app', 'app.go'));
  const id = /AppID = "([^"]+)"/.exec(app)[1].split('.');
  const goPage = `https://github.com/${id[2]}/${id[3]}/releases/tag/client-v`;
  assert.match(app, /Repository\(\) \+ "\/releases\/tag\/client-v" \+ version/);
  const kt = read(path.join(CLIENTS, 'android', 'core', 'src', 'main', 'kotlin', 'io', 'github', 'ivenge', 'sleutel', 'core', 'Update.kt'));
  const ktPage = /REPOSITORY = "([^"]+)"/.exec(kt)[1] + '/releases/tag/client-v';
  assert.match(kt, /"\$REPOSITORY\/releases\/tag\/client-v\$version"/);
  // GitHub reads an owner's name in any case; the page writes it as the owner does.
  assert.equal(page.toLowerCase(), goPage.toLowerCase());
  assert.equal(ktPage.toLowerCase(), goPage.toLowerCase());
  const yml = code(read(FILE));
  assert.match(yml, /gh release create "\$GITHUB_REF_NAME"/, 'the release is made for the pushed tag, client-v<version>');
});
