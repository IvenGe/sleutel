'use strict';
// The owner's release steps in clients/README.md, Making a release (DESIGN device-control §6.6, §7, P12, decision 5),
// held to what keeps a release safe: the owner signs only bytes they built themselves. The draft the workflow made is
// downloaded to be compared and never signed; the Windows programs, the APK and, with a Developer ID, the Mac bundle are
// signed in the owner's own build (clients/dist), the manifest is written anew there and signed there, and every file
// is uploaded from there. The first command of the steps runs as written (in a copy of clients/sign, a key made for the
// test in a folder of its own, removed at the end).
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const CLIENTS = path.join(__dirname, '..', '..', 'clients');
const README = fs.readFileSync(path.join(CLIENTS, 'README.md'), 'utf8');
const GO = fs.existsSync('/usr/local/go/bin/go') ? '/usr/local/go/bin/go' : 'go';
const skip = spawnSync(GO, ['version']).status === 0 ? false : 'no Go toolchain here';

// A part of the README: from its heading to the next heading of the same or a higher level.
function part(heading) {
  const lines = README.split('\n');
  const at = lines.findIndex(l => l === heading);
  assert.ok(at >= 0, `the README has ${heading}`);
  const level = /^#+/.exec(heading)[0].length;
  const end = lines.findIndex((l, i) => i > at && /^#+ /.test(l) && /^#+/.exec(l)[0].length <= level);
  return lines.slice(at, end < 0 ? undefined : end).join('\n');
}
// The numbered steps of a part: number → its text (with its indented lines).
function steps(text) {
  const out = {};
  let n = null;
  for (const l of text.split('\n')) {
    const m = /^(\d+)\. /.exec(l);
    if (m) { n = Number(m[1]); out[n] = l + '\n'; continue; }
    if (n !== null && (/^ {3}/.test(l) || l === '')) out[n] += l + '\n';
    else if (n !== null && /^\S/.test(l)) n = null;
  }
  return out;
}
const flat = s => s.replace(/\s+/g, ' ');

test('the first release step runs as written: it builds sleutel-sign and makes the release key', { skip, timeout: 300000 }, (t) => {
  const once = steps(part('### Once'));
  const cmd = /`(cd clients\/sign && [^`]+)`/.exec(flat(once[1]));
  assert.ok(cmd, 'step 1 gives the command');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'slt-readme-walk-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  fs.cpSync(path.join(CLIENTS, 'sign'), path.join(root, 'clients', 'sign'), { recursive: true, filter: s => !/\/(sleutel-sign|sign)$/.test(s) || fs.statSync(s).isDirectory() });
  const home = path.join(root, 'home');
  fs.mkdirSync(home);
  const r = spawnSync('sh', ['-c', cmd[1]], { cwd: root, env: { ...process.env, HOME: home, PATH: `${path.dirname(GO)}:${process.env.PATH}`, GOTOOLCHAIN: 'local', GOFLAGS: '-mod=readonly' }, encoding: 'utf8' });
  assert.equal(r.status, 0, `the command as the README writes it: ${r.stdout}${r.stderr}`);
  assert.match(r.stdout, /Public key: \S+/);
  assert.ok(fs.existsSync(path.join(home, 'sleutel-release.key')), 'the key is where the README says');
  // What go build leaves in clients/sign is never committed by mistake.
  assert.match(fs.readFileSync(path.join(CLIENTS, 'sign', '.gitignore'), 'utf8'), /^\/sleutel-sign$/m);
});

test('every release is signed from the owner\'s own build: the draft is compared, never signed', () => {
  const s = steps(part('### Every release (here 0.5.0)'));
  const all = flat(Object.values(s).join(''));
  // Step 4: the owner builds the tag and compares; the draft's files are for the comparison only.
  assert.match(flat(s[4]), /only to compare/, 'the draft is downloaded to be compared');
  assert.match(flat(s[4]), /No line may differ/);
  assert.match(flat(s[4]), /clients\/desktop\/\.go-version/, 'the owner builds with the Go the workflow used');
  assert.match(flat(s[4]), /rcodesign/, 'and the rcodesign that signs the Mac bundle ad hoc');
  assert.doesNotMatch(all, /by their signatures instead|Check those by their signature/, 'a signature that names no one proves nothing');
  // Steps 5 to 7 happen in clients/dist, the owner's own build of the tag.
  for (const n of [5, 6, 7]) assert.match(flat(s[n]), /clients\/dist/, `step ${n} works in clients/dist`);
  assert.doesNotMatch(flat(s[5] + s[6] + s[7]), /release-0\.5\.0/, 'nothing downloaded from the draft is signed or uploaded');
  assert.match(flat(s[5]), /\.\/sleutel-sign manifest 0\.5\.0/, 'the manifest is written anew with the sleutel-sign of the build');
  assert.match(flat(s[6]), /\.\/sleutel-sign sign ~\/sleutel-release\.key manifest\.json/);
  assert.match(flat(s[6]), /\.\/sleutel-sign verify <[^>]+> manifest\.json --files/);
  assert.match(flat(s[7]), /gh release upload client-v0\.5\.0 --clobber manifest\.json manifest\.json\.sig/, 'every listed file goes up from the owner\'s own build');
  // The Windows bullet: the signed program takes the name Update takes out of the zip, alone.
  const win = flat(s[5]);
  assert.match(win, /-out signed\.exe/);
  assert.match(win, /mv signed\.exe sleutel-client\.exe/);
  assert.match(win, /zip -X -D -9 sleutel-client-windows-amd64\.zip sleutel-client\.exe/);
  assert.match(win, /check-release\.sh sleutel-client\.exe/);
  // The Mac with a Developer ID: signed and notarized on the owner's own computer, never the runner's bundle.
  assert.match(win, /rcodesign sign .*--code-signature-flags runtime/);
  assert.match(win, /rcodesign notary-submit .*--staple/);
  // Before publishing, the draft holds exactly the owner's files.
  assert.match(flat(s[8]), /gh release view client-v0\.5\.0 --json assets/);
});

test('the README says what signing one release with the OS\'s means commits every later release to', () => {
  const t = flat(part('### Signed or not: what people see'));
  assert.match(t, /sign every later release with a certificate of the same subject/);
  assert.match(t, /same Team ID/);
});
