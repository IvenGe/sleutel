'use strict';
// The release build of the Sleutel client for macOS (DESIGN device-control §6.4, §6.6, §7.14, §8 P8): clients/build.sh
// makes sleutel-client-macos.zip, holding Sleutel client.app with its Info.plist, its universal program (arm64 and
// x86_64, joined by the repository's own tools/lipo) and its Resources folder, with the commit's time, fixed modes and
// no owners; the program holds no test hook; a universal build with the test hook is refused by check-release.sh, which
// reads both of its slices. Two builds of one commit being the same bytes is tested with the other systems' files
// (windows-release.test.js). Nothing macOS runs here: the files are read. Without rcodesign on PATH the bundle is
// unsigned, and build.sh says so.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const zlib = require('node:zlib');

const CLIENTS = path.join(__dirname, '..', '..', 'clients');
const GO = fs.existsSync('/usr/local/go/bin/go') ? '/usr/local/go/bin/go' : 'go';
const have = cmd => spawnSync(cmd, ['--version'], { encoding: 'utf8' }).status === 0 || spawnSync(cmd, ['-v'], { encoding: 'utf8' }).status === 0;
const skip = spawnSync(GO, ['version']).status !== 0 ? 'no Go toolchain here' : !have('zip') ? 'no zip here' : false;
const env = { ...process.env, GO, GOTOOLCHAIN: 'local', CGO_ENABLED: '0', GOFLAGS: '-mod=readonly' };
const rcodesign = spawnSync('sh', ['-c', 'command -v rcodesign'], { encoding: 'utf8' }).status === 0;

let built;
function build() {
  if (built) return built;
  const OUT = fs.mkdtempSync(path.join(os.tmpdir(), 'slt-macos-'));
  const r = spawnSync('sh', [path.join(CLIENTS, 'build.sh')], { env: { ...env, OUT }, encoding: 'utf8' });
  assert.equal(r.status, 0, `build.sh failed:\n${r.stdout}\n${r.stderr}`);
  built = { OUT, log: r.stdout + r.stderr };
  return built;
}

// The entries of a zip, read from its central directory, with their unix modes.
function entries(buf) {
  let e = buf.length - 22;
  while (e >= 0 && buf.readUInt32LE(e) !== 0x06054b50) e--;
  assert.ok(e >= 0, 'not a zip');
  const n = buf.readUInt16LE(e + 10);
  let o = buf.readUInt32LE(e + 16);
  const out = [];
  for (let i = 0; i < n; i++) {
    assert.equal(buf.readUInt32LE(o), 0x02014b50);
    const method = buf.readUInt16LE(o + 10), time = buf.readUInt16LE(o + 12), date = buf.readUInt16LE(o + 14);
    const csize = buf.readUInt32LE(o + 20), nlen = buf.readUInt16LE(o + 28), xlen = buf.readUInt16LE(o + 30), clen = buf.readUInt16LE(o + 32);
    const mode = (buf.readUInt32LE(o + 38) >>> 16) & 0o7777, local = buf.readUInt32LE(o + 42);
    const name = buf.subarray(o + 46, o + 46 + nlen).toString('utf8');
    const lx = buf.readUInt16LE(local + 28), start = local + 30 + buf.readUInt16LE(local + 26) + lx;
    const raw = buf.subarray(start, start + csize);
    out.push({ name, method, time, date, xlen, lx, clen, mode, data: method === 8 ? zlib.inflateRawSync(raw) : raw });
    o += 46 + nlen + xlen + clen;
  }
  return out;
}

const commitTime = () => Number(spawnSync('git', ['-C', CLIENTS, 'log', '-1', '--format=%ct'], { encoding: 'utf8' }).stdout.trim());
const dos = s => { const d = new Date(s * 1000); return { date: ((d.getUTCFullYear() - 1980) << 9) | ((d.getUTCMonth() + 1) << 5) | d.getUTCDate(), time: (d.getUTCHours() << 11) | (d.getUTCMinutes() << 5) | (d.getUTCSeconds() >> 1) }; };
const appID = () => fs.readFileSync(path.join(CLIENTS, 'desktop', 'internal', 'app', 'app.go'), 'utf8').match(/const AppID = "([^"]+)"/)[1];

// A fat Mach-O's slices: CPU type, offset, size and alignment, big-endian.
function fat(b) {
  assert.equal(b.readUInt32BE(0), 0xcafebabe, 'a universal program (FAT_MAGIC)');
  const n = b.readUInt32BE(4), out = [];
  for (let i = 0; i < n; i++) {
    const o = 8 + 20 * i;
    out.push({ cpu: b.readUInt32BE(o), offset: b.readUInt32BE(o + 8), size: b.readUInt32BE(o + 12), align: b.readUInt32BE(o + 16) });
  }
  return out;
}

test('the macOS zip holds Sleutel client.app: its Info.plist, its universal program and its Resources, with the commit\'s time and fixed modes', { skip, timeout: 1800000 }, () => {
  const { OUT, log } = build();
  const zip = fs.readFileSync(path.join(OUT, 'sleutel-client-macos.zip'));
  const es = entries(zip);
  assert.deepEqual(es.map(e => e.name), ['Sleutel client.app/', 'Sleutel client.app/Contents/', 'Sleutel client.app/Contents/Info.plist',
    'Sleutel client.app/Contents/MacOS/', 'Sleutel client.app/Contents/MacOS/sleutel-client', 'Sleutel client.app/Contents/Resources/'],
  'the bundle alone, at the top of the zip, its folders included');
  const when = dos(commitTime() - commitTime() % 2);
  for (const e of es) {
    assert.equal(e.xlen + e.lx + e.clen, 0, `${e.name}: no extra fields (owners, times of this computer) nor comments`);
    assert.deepEqual({ date: e.date, time: e.time }, when, `${e.name}: the commit's time (its even second), read as UTC`);
    assert.equal(e.mode, e.name.endsWith('/') || e.name.endsWith('/sleutel-client') ? 0o755 : 0o644, `${e.name}: its mode`);
  }
  const plist = es.find(e => e.name.endsWith('Info.plist')).data.toString('utf8');
  assert.match(plist, /^<\?xml version="1\.0" encoding="UTF-8"\?>\n<!DOCTYPE plist PUBLIC "-\/\/Apple\/\/DTD PLIST 1\.0\/\/EN"/);
  const key = k => (plist.match(new RegExp(`<key>${k}</key>\\n\\t<(string>([^<]*)</string|true/|false/)>`)) || [])[0];
  assert.match(key('CFBundleIdentifier'), new RegExp(`<string>${appID().replace(/\./g, '\\.')}</string>`), 'the client\'s permanent identifier');
  assert.match(key('CFBundleExecutable'), /<string>sleutel-client<\/string>/);
  assert.match(key('CFBundlePackageType'), /<string>APPL<\/string>/);
  assert.match(key('LSUIElement'), /<true\/>/, 'an app of the menu bar only');
  assert.match(key('LSMinimumSystemVersion'), /<string>14\.0<\/string>/);
  assert.doesNotMatch(plist, /FolderUsageDescription/, 'no folder texts until Files asks for folders: they would mislead where macOS holds the client answerable for a command');
  const prog = es.find(e => e.name.endsWith('/sleutel-client')).data;
  const slices = fat(prog);
  assert.deepEqual(slices.map(s => [s.cpu, s.align]), [[0x01000007, 12], [0x0100000c, 14]], 'x86_64 then arm64, at Apple\'s alignments');
  for (const s of slices) {
    assert.equal(s.offset % 2 ** s.align, 0);
    assert.equal(prog.readUInt32LE(s.offset), 0xfeedfacf, 'each slice a 64-bit Mach-O');
  }
  assert.ok(!prog.includes(Buffer.from('sleutel/client/internal/testhook.Marker')), 'a release holds no test hook');
  if (!rcodesign) {
    assert.ok(!es.some(e => e.name.includes('_CodeSignature')), 'unsigned without rcodesign');
    assert.match(log, /rcodesign is not on PATH, so Sleutel client\.app is not signed/);
  }
  fs.rmSync(OUT, { recursive: true, force: true });
  built = null;
});

test('a universal macOS build with the test hook is refused for a release, slice by slice, and the release program is not', { skip, timeout: 900000 }, () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'slt-machook-'));
  const desk = path.join(CLIENTS, 'desktop');
  const slice = (arch, tags) => {
    const out = path.join(dir, `${tags ? 'hook' : 'plain'}-${arch}`);
    const args = ['build', '-trimpath', '-ldflags', '-w -buildid=', ...(tags ? ['-tags', tags] : []), '-o', out, './cmd/sleutel-client'];
    const b = spawnSync(GO, args, { cwd: desk, env: { ...env, GOOS: 'darwin', GOARCH: arch }, encoding: 'utf8' });
    assert.equal(b.status, 0, b.stderr);
    return out;
  };
  const join = (out, a, b) => assert.equal(spawnSync(GO, ['run', './tools/lipo', '-create', '-o', out, a, b], { cwd: desk, env, encoding: 'utf8' }).status, 0);
  const check = bin => spawnSync('sh', [path.join(CLIENTS, 'check-release.sh'), bin], { env, encoding: 'utf8' });
  // The test hook in one slice only is enough to refuse the whole program.
  const hooked = path.join(dir, 'hooked');
  join(hooked, slice('arm64', 'sleutel_testhooks'), slice('amd64', ''));
  const r = check(hooked);
  assert.equal(r.status, 1, r.stdout + r.stderr);
  assert.match(r.stderr, /holds the test hook/);
  const plain = path.join(dir, 'plain');
  join(plain, slice('arm64', ''), slice('amd64', ''));
  const ok = check(plain);
  assert.equal(ok.status, 0, ok.stdout + ok.stderr);
  // A universal program without both slices is no release of the Mac client.
  const one = path.join(dir, 'one');
  fs.copyFileSync(path.join(dir, 'plain-arm64'), one);
  assert.equal(check(one).status, 0, 'a thin Mach-O is read with go tool nm as it is');
  fs.rmSync(dir, { recursive: true, force: true });
});
