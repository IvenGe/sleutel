'use strict';
// The release build of the Sleutel client for Windows (DESIGN device-control §6.6, §7.14, §8 P7): clients/build.sh
// makes sleutel-client-windows-amd64.zip and -arm64.zip, each holding sleutel-client.exe alone, with the commit's time;
// the program is one of the Windows desktop (no console window at sign-in), carries its manifest (no administrator,
// per-monitor-v2 DPI awareness) and the name Windows lists it by; two builds of one commit are the same bytes; and a
// build with the test hook is refused. Nothing Windows runs here: the files are read.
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

// Two builds of one commit, under the umask most computers give their users (022) and the one Ubuntu gives its ordinary
// users (002): the files a build writes take their modes from it, and the archives hold those modes.
let built;
function builds() {
  if (built) return built;
  const outs = [['022', 1], ['002', 2]].map(([umask, n]) => [umask, fs.mkdtempSync(path.join(os.tmpdir(), `slt-release-${n}-`))]);
  for (const [umask, OUT] of outs) {
    const r = spawnSync('sh', ['-c', `umask ${umask}; exec sh "$0"`, path.join(CLIENTS, 'build.sh')], { env: { ...env, OUT }, encoding: 'utf8' });
    assert.equal(r.status, 0, `build.sh under umask ${umask} failed:\n${r.stdout}\n${r.stderr}`);
  }
  built = outs.map(([, OUT]) => OUT);
  return built;
}

// The entries of a zip, read from its central directory.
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
    const local = buf.readUInt32LE(o + 42);
    const name = buf.subarray(o + 46, o + 46 + nlen).toString('utf8');
    const lx = buf.readUInt16LE(local + 28), start = local + 30 + buf.readUInt16LE(local + 26) + lx;
    const raw = buf.subarray(start, start + csize);
    out.push({ name, method, time, date, xlen, lx, clen, data: method === 8 ? zlib.inflateRawSync(raw) : raw });
    o += 46 + nlen + xlen + clen;
  }
  return out;
}

// A PE program's machine, subsystem and resource section.
function pe(b) {
  assert.equal(b.toString('latin1', 0, 2), 'MZ');
  const h = b.readUInt32LE(0x3c);
  assert.equal(b.toString('latin1', h, h + 4), 'PE\0\0');
  const machine = b.readUInt16LE(h + 4), sections = b.readUInt16LE(h + 6), optSize = b.readUInt16LE(h + 20);
  const opt = h + 24;
  const subsystem = b.readUInt16LE(opt + 68);
  let rsrc = null;
  for (let i = 0; i < sections; i++) {
    const s = opt + optSize + 40 * i;
    if (b.toString('latin1', s, s + 8).replace(/\0+$/, '') === '.rsrc') rsrc = b.subarray(b.readUInt32LE(s + 20), b.readUInt32LE(s + 20) + b.readUInt32LE(s + 16));
  }
  return { machine, subsystem, rsrc };
}

const commitTime = () => Number(spawnSync('git', ['-C', CLIENTS, 'log', '-1', '--format=%ct'], { encoding: 'utf8' }).stdout.trim());
const dos = s => { const d = new Date(s * 1000); return { date: ((d.getUTCFullYear() - 1980) << 9) | ((d.getUTCMonth() + 1) << 5) | d.getUTCDate(), time: (d.getUTCHours() << 11) | (d.getUTCMinutes() << 5) | (d.getUTCSeconds() >> 1) }; };

test('build.sh makes the release files of every system, and two builds of one commit are the same bytes, whatever the umask of who builds', { skip, timeout: 1800000 }, () => {
  const [a, b] = builds();
  const names = fs.readdirSync(a).sort();
  assert.deepEqual(names, ['sleutel-client-linux-amd64.tar.gz', 'sleutel-client-linux-arm64.tar.gz', 'sleutel-client-macos.zip', 'sleutel-client-windows-amd64.zip', 'sleutel-client-windows-arm64.zip', 'sleutel-sign']);
  assert.deepEqual(fs.readdirSync(b).sort(), names);
  for (const n of names) assert.ok(fs.readFileSync(path.join(a, n)).equals(fs.readFileSync(path.join(b, n))), `${n} differs between two builds of one commit (umask 022 and 002)`);
  // The program and its folder are rwxr-xr-x in the Linux archive, and the program in the Windows zip.
  const tv = spawnSync('tar', ['tvzf', path.join(b, 'sleutel-client-linux-amd64.tar.gz')], { encoding: 'utf8' }).stdout.trim().split('\n').map(l => l.split(/\s+/)[0]);
  assert.deepEqual(tv, ['drwxr-xr-x', '-rwxr-xr-x']);
  const zipped = fs.readFileSync(path.join(b, 'sleutel-client-windows-amd64.zip'));
  let c = zipped.length - 22;
  while (zipped.readUInt32LE(c) !== 0x06054b50) c--;
  assert.equal((zipped.readUInt32LE(zipped.readUInt32LE(c + 16) + 38) >>> 16) & 0o777, 0o755, 'sleutel-client.exe is rwxr-xr-x in the zip');
});

// A zip holds a time in whole two seconds. A commit made at an odd second is written as the even second before it, not
// the one after (which zip on its own would write, and which can fall in the next minute, hour or day): the program's
// time is never later than the commit's, and it is the same on every computer that builds it.
test('a commit made at an odd second gives the program the even second before it', { skip, timeout: 1800000 }, () => {
  const OUT = fs.mkdtempSync(path.join(os.tmpdir(), 'slt-release-odd-'));
  // 2026-01-01 00:00:59 UTC: rounded up, it would be 00:01:00.
  const r = spawnSync('sh', [path.join(CLIENTS, 'build.sh')], { env: { ...env, OUT, SOURCE_DATE_EPOCH: '1767225659' }, encoding: 'utf8' });
  assert.equal(r.status, 0, `build.sh failed:\n${r.stdout}\n${r.stderr}`);
  for (const arch of ['amd64', 'arm64']) {
    const [e] = entries(fs.readFileSync(path.join(OUT, `sleutel-client-windows-${arch}.zip`)));
    assert.deepEqual({ date: e.date, time: e.time }, dos(1767225658), `${arch}: 2026-01-01 00:00:58, the even second before the commit's`);
  }
  fs.rmSync(OUT, { recursive: true, force: true });
});

for (const [arch, machine] of [['amd64', 0x8664], ['arm64', 0xaa64]]) {
  test(`the Windows ${arch} zip holds sleutel-client.exe alone, a program of the Windows desktop with its manifest and name`, { skip, timeout: 1800000 }, () => {
    const zip = fs.readFileSync(path.join(builds()[0], `sleutel-client-windows-${arch}.zip`));
    const es = entries(zip);
    assert.deepEqual(es.map(e => e.name), ['sleutel-client.exe'], 'the program alone, at the top of the zip');
    const [e] = es;
    assert.equal(e.xlen + e.lx + e.clen, 0, 'no extra fields (owners, times of this computer) nor comments');
    assert.deepEqual({ date: e.date, time: e.time }, dos(commitTime()), "the program's time is the commit's, read as UTC");
    const p = pe(e.data);
    assert.equal(p.machine, machine);
    assert.equal(p.subsystem, 2, 'a program of the Windows desktop (subsystem 2): started at sign-in, it opens no console window');
    assert.ok(p.rsrc, 'the program has resources');
    const utf16 = s => Buffer.from(s, 'utf16le');
    assert.ok(p.rsrc.includes(utf16('Sleutel client')), 'the version information names it Sleutel client, as Startup apps and Other system tray icons list it');
    assert.ok(p.rsrc.includes(Buffer.from('<requestedExecutionLevel level="asInvoker" uiAccess="false"/>')), 'the manifest asks for no administrator');
    assert.ok(p.rsrc.includes(Buffer.from('PerMonitorV2')), 'the manifest makes the coordinates physical pixels on every monitor');
    assert.ok(!e.data.includes(Buffer.from('sleutel/client/internal/testhook.Marker')), 'a release holds no test hook');
  });
}

test('a Windows build with the test hook, or without its manifest, is refused for a release, and the release program is not', { skip, timeout: 900000 }, () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'slt-hook-'));
  const exe = path.join(dir, 'sleutel-client.exe');
  const b = spawnSync(GO, ['build', '-trimpath', '-tags', 'sleutel_testhooks', '-o', exe, './cmd/sleutel-client'], { cwd: path.join(CLIENTS, 'desktop'), env: { ...env, GOOS: 'windows', GOARCH: 'amd64' }, encoding: 'utf8' });
  assert.equal(b.status, 0, b.stderr);
  const r = spawnSync('sh', [path.join(CLIENTS, 'check-release.sh'), exe], { env, encoding: 'utf8' });
  assert.equal(r.status, 1);
  assert.match(r.stderr, /holds the test hook/);
  // A Windows build without its manifest (a plain go build, not build.sh) is refused too.
  const plain = path.join(dir, 'plain.exe');
  assert.equal(spawnSync(GO, ['build', '-trimpath', '-o', plain, './cmd/sleutel-client'], { cwd: path.join(CLIENTS, 'desktop'), env: { ...env, GOOS: 'windows', GOARCH: 'amd64' }, encoding: 'utf8' }).status, 0);
  const bare = spawnSync('sh', [path.join(CLIENTS, 'check-release.sh'), plain], { env, encoding: 'utf8' });
  assert.equal(bare.status, 1);
  assert.match(bare.stderr, /no manifest of its own/);
  const zipped = entries(fs.readFileSync(path.join(builds()[0], 'sleutel-client-windows-amd64.zip')))[0].data;
  fs.writeFileSync(path.join(dir, 'release.exe'), zipped);
  const ok = spawnSync('sh', [path.join(CLIENTS, 'check-release.sh'), path.join(dir, 'release.exe')], { env, encoding: 'utf8' });
  assert.equal(ok.status, 0, ok.stderr);
});
