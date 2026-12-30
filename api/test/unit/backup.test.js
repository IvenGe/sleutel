'use strict';
// The nightly copy of the data folder (lib/backup.js): once a day after BACKUP_HOUR (UTC) DATA_DIR is copied into
// BACKUP_DIR/<date>, under <date>.part until it is whole and on the disk; the newest BACKUP_KEEP stay. Built on folders
// of its own in the temp directory, with a clock the tests move, the free space the tests say, and fs.promises seen
// through a wrapper that writes every call down and can fail, hold or change the folder at one of them.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { createBackup } = require('../../lib/backup');
const { fakeClock } = require('./fakes');

const MiB = 1024 * 1024, GiB = 1024 * MiB, DAY = 86400e3;
const RESERVE = 3 * GiB;                                   // FILES_MIN_FREE_MB (2048) and a gigabyte, as server.js gives it
const at = (d, h = 2, m = 0) => Date.UTC(2026, 11, d, h, m, 0);          // a moment in December 2026, UTC
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sleutel-backup-'));
test.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
const put = (f, v) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, v); };

// A data folder as the API leaves it: an account with a chat and a finished file, and a shared link.
const SITE = {
  'users/0a1b/meta.json': '{"email":"friend@example.test"}',
  'users/0a1b/chats/c1.json': '{"title":"chat one"}',
  'users/0a1b/files/c1/f1/meta.json': '{"v":1}',
  'users/0a1b/files/c1/f1/p0': 'the bytes of a file',
  'shares/s1.json': '{"chat":"c1"}',
};
let sites = 0;
function place(files = SITE) {
  const root = path.join(tmp, 'site-' + ++sites), data = path.join(root, 'data'), copies = path.join(root, 'copies');
  for (const [rel, v] of Object.entries(files)) put(path.join(data, rel), v);
  // Times with a fraction of a millisecond, as a disk keeps them.
  let s = 1767000000.123456;
  for (const rel of Object.keys(files)) { s += 3600.000317; fs.utimesSync(path.join(data, rel), s - 7, s); }
  return { root, data, copies };
}
// fs.promises as the copy gets it: every call written down as [name, ...the paths it was given], and per name a hook
// that runs first (it may throw as a disk that refuses, wait, or change the folder as the API does meanwhile). What is
// opened is followed too: a sync of it is written down as ['sync', path].
function watched() {
  const calls = [], hooks = {}, f = { ...fs.promises, calls, hooks };
  const paths = a => a.filter(x => typeof x === 'string');
  for (const name of Object.keys(fs.promises)) {
    if (typeof fs.promises[name] !== 'function' || name === 'open') continue;
    f[name] = async (...a) => { calls.push([name, ...paths(a)]); if (hooks[name]) await hooks[name](...a); return fs.promises[name](...a); };
  }
  f.open = async (p, ...rest) => {
    calls.push(['open', p]);
    if (hooks.open) await hooks.open(p, ...rest);
    const h = await fs.promises.open(p, ...rest);
    return new Proxy(h, { get(t, k) {
      if (k === 'sync') return async () => { calls.push(['sync', p]); if (hooks.sync) await hooks.sync(p); return t.sync(); };
      const v = t[k]; return typeof v === 'function' ? v.bind(t) : v;
    } });
  };
  return f;
}
// The copy of a place, on a clock at 02:00 on 30 December unless told otherwise; room: what free() says (bytes).
function copier(p, { keep = 14, hour = 2, clock = fakeClock(at(30)), fsp = watched(), dir = p.copies } = {}) {
  const logs = [], c = { clock, fsp, logs, room: Infinity };
  c.backup = createBackup({ dataDir: p.data, dir, keep, hour, reserve: RESERVE, now: clock.now, log: (...a) => logs.push(a.join(' ')), fsp,
    free: d => { (c.asked = c.asked || []).push(d); return typeof c.room === 'function' ? c.room(d) : c.room; } });
  return c;
}
// What a folder holds: 'd rel' for a folder, 'f rel' for a file, sorted; with contents, each file's text as well.
function tree(dir, { contents = false } = {}) {
  const out = [];
  (function walk(d, rel) {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const r = rel ? rel + '/' + e.name : e.name, p = path.join(d, e.name);
      if (e.isDirectory()) { out.push('d ' + r); walk(p, r); }
      else if (e.isFile()) out.push('f ' + r + (contents ? ' = ' + fs.readFileSync(p, 'utf8') : ''));
      else out.push('? ' + r);
    }
  })(dir, '');
  return out.sort();
}
const without = (list, ...gone) => list.filter(l => !gone.some(g => l.slice(2).split(' = ')[0] === g || l.slice(2).startsWith(g + '/')));
const names = dir => (fs.existsSync(dir) ? fs.readdirSync(dir).sort() : []);
const json = f => JSON.parse(fs.readFileSync(f, 'utf8'));
const copied = c => c.fsp.calls.filter(x => x[0] === 'copyFile').length;
const fail = (code, p) => Object.assign(new Error(`${code}: the disk refused, '${p}'`), { code });

test('nothing is copied before the hour, then once that day', async () => {
  const p = place(), c = copier(p, { clock: fakeClock(at(30, 1, 59)) });
  await c.backup.tick();
  assert.deepEqual(names(p.copies), [], '01:59 UTC: nothing yet');
  c.clock.set(at(30, 2, 0)); await c.backup.tick();
  assert.deepEqual(names(p.copies), ['2026-12-30']);
  assert.deepEqual(without(tree(path.join(p.copies, '2026-12-30'), { contents: true }), 'backup.json'), tree(p.data, { contents: true }));
  const once = copied(c);
  assert.equal(once, 5, 'each file once');
  put(path.join(p.data, 'users/0a1b/chats/c2.json'), '{"title":"chat two"}');
  c.clock.set(at(30, 2, 30)); await c.backup.tick();
  c.clock.set(at(30, 23, 59)); await c.backup.tick();
  assert.equal(copied(c), once, 'not again that day');
  assert.deepEqual(names(p.copies), ['2026-12-30']);
  c.clock.set(at(31, 2, 0)); await c.backup.tick();
  assert.deepEqual(names(p.copies), ['2026-12-30', '2026-12-31'], 'the next day again');
  assert.ok(fs.existsSync(path.join(p.copies, '2026-12-31', 'users/0a1b/chats/c2.json')));
  // A clock set back a day finds that day's copy whole: nothing is made again.
  c.clock.set(at(30, 3, 0)); await c.backup.tick();
  assert.deepEqual(names(p.copies), ['2026-12-30', '2026-12-31']);
  assert.equal(copied(c), once + 1, 'the second night copied only the new chat');
});

test('a copy is the data folder as it is, without writes under way or uploads under way', async () => {
  const p = place({ ...SITE,
    'users/0a1b/chats/c1.json.123.456.tmp': 'half of a write',              // a write under way (files.js)
    'users/0a1b/files/c1/f2.up/meta.json': '{"v":1}',                       // an upload under way (file-store.js)
    'users/0a1b/files/c1/f2.up/p0': 'the first part',
    'users/0a1b/files/c1/f2.up/p1.123.456.tmp': 'a part coming in',
    'users/0a1b/files/c1/g.123.456.gone/meta.json': '{"v":1}',             // a file being removed (file-store.js)
    'users/0a1b/files/c1/g.123.456.gone/p0': 'going',
    'backup.json': '{"at":1}',                                              // what a copy put back left
  });
  fs.mkdirSync(path.join(p.data, 'users/0a1b/trash'));                      // an empty folder is a folder of the copy too
  const c = copier(p);
  await c.backup.tick();
  const copy = path.join(p.copies, '2026-12-30');
  assert.deepEqual(without(tree(copy, { contents: true }), 'backup.json'),
    without(tree(p.data, { contents: true }), 'users/0a1b/chats/c1.json.123.456.tmp', 'users/0a1b/files/c1/f2.up', 'users/0a1b/files/c1/g.123.456.gone', 'backup.json'));
  assert.notEqual(json(path.join(copy, 'backup.json')).at, 1, 'the copy says what it is itself');
  for (const rel of Object.keys(SITE)) {
    const a = fs.statSync(path.join(p.data, rel)), b = fs.statSync(path.join(copy, rel));
    assert.ok(Math.abs(a.mtimeMs - b.mtimeMs) < 1, `${rel}: ${a.mtimeMs} and ${b.mtimeMs}`);
    assert.equal(b.size, a.size);
  }
  // Only the server's user can read the copy.
  assert.equal(fs.statSync(copy).mode & 0o777, 0o700);
  assert.equal(fs.statSync(path.join(copy, 'users/0a1b/chats')).mode & 0o777, 0o700);
});

test('a file that did not change since the last copy is linked to it, a changed one is copied', async () => {
  const p = place(), c = copier(p);
  await c.backup.tick();
  const first = path.join(p.copies, '2026-12-30'), second = path.join(p.copies, '2026-12-31');
  put(path.join(p.data, 'users/0a1b/chats/c1.json'), '{"title":"chat one, renamed"}');          // another size
  put(path.join(p.data, 'shares/s1.json'), '{"chat":"c9"}');                                     // the same size, a new time
  fs.utimesSync(path.join(p.data, 'shares/s1.json'), 1767900000, 1767900000);
  c.clock.set(at(31)); await c.backup.tick();
  for (const rel of ['users/0a1b/meta.json', 'users/0a1b/files/c1/f1/meta.json', 'users/0a1b/files/c1/f1/p0']) {
    const a = fs.statSync(path.join(first, rel)), b = fs.statSync(path.join(second, rel));
    assert.equal(b.ino, a.ino, rel + ' is linked'); assert.equal(b.nlink, 2, rel);
  }
  for (const rel of ['users/0a1b/chats/c1.json', 'shares/s1.json']) {
    const a = fs.statSync(path.join(first, rel)), b = fs.statSync(path.join(second, rel));
    assert.notEqual(b.ino, a.ino, rel + ' is copied'); assert.equal(b.nlink, 1, rel);
    assert.equal(fs.readFileSync(path.join(second, rel), 'utf8'), fs.readFileSync(path.join(p.data, rel), 'utf8'));
  }
  assert.equal(fs.readFileSync(path.join(first, 'shares/s1.json'), 'utf8'), '{"chat":"c1"}', 'the copy before stays as it was');
  const said = json(path.join(second, 'backup.json'));
  assert.deepEqual([said.files, said.copied, said.linked], [5, 2, 3]);
  // A change in the data folder never reaches a copy: no file of a copy is a file of the data folder.
  const data = new Set(Object.keys(SITE).map(rel => fs.statSync(path.join(p.data, rel)).ino));
  for (const copy of [first, second]) for (const rel of Object.keys(SITE)) assert.ok(!data.has(fs.statSync(path.join(copy, rel)).ino), rel);
});

test('a copy is under <date>.part until it is whole, then renamed, with backup.json', async () => {
  const p = place(), c = copier(p), seen = [];
  let calls = 0;
  c.fsp.hooks.copyFile = async () => {
    if (++calls !== 3) return;
    seen.push(names(p.copies));
    c.clock.tick(1500);
  };
  await c.backup.tick();
  assert.deepEqual(seen, [['2026-12-30.part']], 'while it copies, the copy is only a part');
  assert.deepEqual(names(p.copies), ['2026-12-30'], 'whole, it has its name, and the part is gone');
  const bytes = Object.values(SITE).reduce((n, v) => n + Buffer.byteLength(v), 0);
  // seq: the copies in the order they were made (1 for the first), whatever the clock said.
  assert.deepEqual(json(path.join(p.copies, '2026-12-30', 'backup.json')), { at: at(30), took: 1500, files: 5, copied: 5, linked: 0, bytes, seq: 1 });
});

test('every copied file and folder, backup.json and the folder of the copies are synced before the copy counts as whole', async () => {
  const p = place(), c = copier(p);
  await c.backup.tick();
  const copy = path.join(p.copies, '2026-12-30'), part = copy + '.part', calls = c.fsp.calls;
  const renamed = calls.findIndex(x => x[0] === 'rename' && x[1] === part && x[2] === copy);
  assert.ok(renamed > -1, 'the part is renamed');
  const synced = new Set(calls.slice(0, renamed).filter(x => x[0] === 'sync').map(x => path.resolve(x[1])));
  for (const line of ['d ', ...tree(copy)]) {
    const rel = line.slice(2), there = path.resolve(part, rel);
    assert.ok(synced.has(there), `${rel || 'the copy itself'} is synced before the rename`);
  }
  assert.ok(synced.has(path.resolve(part, 'backup.json')));
  const syncs = calls.slice(0, renamed).map((x, i) => [x, i]).filter(([x]) => x[0] === 'sync');
  const json = syncs.find(([x]) => path.resolve(x[1]) === path.resolve(part, 'backup.json'))[1];
  assert.ok(syncs.some(([x, i]) => i > json && path.resolve(x[1]) === path.resolve(part)), 'the copy is synced again once backup.json is in it');
  const after = calls.slice(renamed + 1).filter(x => x[0] === 'sync').map(x => path.resolve(x[1]));
  assert.ok(after.includes(path.resolve(p.copies)), 'the folder of the copies is synced after the rename');
  // A sync that fails is a copy that is not whole: it keeps no name.
  const q = place(), d = copier(q);
  d.fsp.hooks.sync = async f => { if (f.endsWith('p0')) throw fail('EIO', f); };
  await d.backup.tick();
  assert.deepEqual(names(q.copies), []);
  assert.deepEqual(d.backup.state().lastError, { at: at(30), why: 'EIO' });
});

test('the fifteenth copy takes the oldest away, and nothing else in the folder is ever removed', async () => {
  const p = place(), c = copier(p, { clock: fakeClock(at(1)) });
  const mine = { 'mine/notes.txt': 'kept', 'notes.txt': 'kept too', '2026-12-30x/a': 'not a copy', '2026-12-30.part.old/a': 'not a part', '2026-11-3/a': 'not a day' };
  for (const [rel, v] of Object.entries(mine)) put(path.join(p.copies, rel), v);
  for (let d = 1; d <= 15; d++) { c.clock.set(at(d)); await c.backup.tick(); }
  const days = Array.from({ length: 14 }, (_, i) => `2026-12-${String(i + 2).padStart(2, '0')}`);
  assert.deepEqual(names(p.copies).filter(n => /^\d{4}-\d{2}-\d{2}$/.test(n)), days, '14 kept, the oldest gone');
  for (const [rel, v] of Object.entries(mine)) assert.equal(fs.readFileSync(path.join(p.copies, rel), 'utf8'), v, rel + ' stays');
  c.clock.set(at(16)); await c.backup.tick();
  assert.deepEqual(names(p.copies).filter(n => /^\d{4}-\d{2}-\d{2}$/.test(n)), [...days.slice(1), '2026-12-16']);
  // What stays still holds the files of the copies that went (they were linked).
  assert.equal(fs.readFileSync(path.join(p.copies, '2026-12-16', 'users/0a1b/files/c1/f1/p0'), 'utf8'), SITE['users/0a1b/files/c1/f1/p0']);
});

test('a disk too full stops the copy before it starts, or on the way, leaves no .part and keeps the copies before', async () => {
  const p = place(), c = copier(p, { clock: fakeClock(at(27)) });
  await c.backup.tick();
  const before = tree(path.join(p.copies, '2026-12-27'), { contents: true });
  const kept = () => { assert.deepEqual(names(p.copies), ['2026-12-27']); assert.deepEqual(tree(path.join(p.copies, '2026-12-27'), { contents: true }), before); };
  // Under what the file store keeps free and a gigabyte: nothing is copied at all.
  c.room = RESERVE - 1; c.clock.set(at(28)); const calls = copied(c);
  await c.backup.tick();
  kept(); assert.equal(copied(c), calls, 'not one file');
  assert.deepEqual(c.backup.state().lastError, { at: at(28), why: 'disk' });
  assert.deepEqual(c.logs.filter(l => /stopped/.test(l)), ['the nightly copy of the data stopped (disk); the copies before it are kept']);
  c.clock.set(at(28, 3)); await c.backup.tick();
  assert.equal(c.logs.filter(l => /stopped/.test(l)).length, 1, 'tried once that day');
  // The disk fills while it copies.
  c.room = Infinity; c.clock.set(at(29));
  put(path.join(p.data, 'users/0a1b/chats/c1.json'), '{"title":"chat one, renamed"}'); put(path.join(p.data, 'shares/s1.json'), '{"chat":"c1","more":1}');
  let n = 0;
  c.fsp.hooks.copyFile = async (src, dst) => { if (++n === 2) throw fail('ENOSPC', dst); };
  await c.backup.tick();
  kept(); assert.deepEqual(c.backup.state().lastError, { at: at(29), why: 'disk' });
  c.fsp.hooks.copyFile = null;
  // The data disk cannot be read.
  c.clock.set(at(30));
  c.fsp.hooks.opendir = async d => { if (d.endsWith('users')) throw fail('EIO', d); };
  await c.backup.tick();
  kept(); assert.deepEqual(c.backup.state().lastError, { at: at(30), why: 'EIO' });
  c.fsp.hooks.opendir = null;
  // More than 64 MiB copied: the free space is asked again, and it is too little now (the big file took it).
  const big = 'users/0a1b/files/c1/big/p0';
  put(path.join(p.data, big), ''); fs.truncateSync(path.join(p.data, big), 65 * MiB);
  c.room = () => (fs.existsSync(path.join(p.copies, '2026-12-31.part', big)) ? RESERVE - 1 : Infinity);
  c.clock.set(at(31)); await c.backup.tick();
  kept(); assert.deepEqual(c.backup.state().lastError, { at: at(31), why: 'disk' });
  assert.ok(c.fsp.calls.some(x => x[0] === 'copyFile' && x[1] === path.join(p.data, big)), 'it stopped after the big file');
  fs.rmSync(path.join(p.data, 'users/0a1b/files/c1/big'), { recursive: true });
  assert.equal(c.logs.filter(l => /stopped/.test(l)).length, 4, c.logs.join('\n'));
});

test('a .part left by a restart goes at the next copy', async () => {
  const p = place();
  put(path.join(p.copies, '2026-12-29.part', 'users/0a1b/meta.json'), 'half');
  put(path.join(p.copies, '2026-12-30.part', 'shares/s1.json'), 'half');
  const c = copier(p);
  await c.backup.tick();
  assert.deepEqual(names(p.copies), ['2026-12-30']);
  assert.deepEqual(without(tree(path.join(p.copies, '2026-12-30'), { contents: true }), 'backup.json'), tree(p.data, { contents: true }));
  // Also before the hour: the first tick of a process takes away what a process before it left (only one runs at a time).
  const q = place();
  put(path.join(q.copies, '2026-12-29.part', 'a'), 'half'); put(path.join(q.copies, 'notes.txt'), 'mine');
  const d = copier(q, { clock: fakeClock(at(30, 1)) });
  await d.backup.tick();
  assert.deepEqual(names(q.copies), ['notes.txt']);
});

test('a file removed while it is copied is passed over', async () => {
  const p = place(), c = copier(p), d = rel => path.join(p.data, rel);
  c.fsp.hooks.lstat = async f => { if (f === d('shares/s1.json')) fs.rmSync(f, { force: true }); };
  c.fsp.hooks.copyFile = async src => { if (src === d('users/0a1b/chats/c1.json')) fs.rmSync(src, { force: true }); };
  c.fsp.hooks.opendir = async f => { if (f === d('users/0a1b/files/c1/f1')) fs.rmSync(f, { recursive: true, force: true }); };
  await c.backup.tick();
  assert.deepEqual(names(p.copies), ['2026-12-30']);
  assert.deepEqual(without(tree(path.join(p.copies, '2026-12-30'), { contents: true }), 'backup.json'), tree(p.data, { contents: true }));
  assert.equal(c.backup.state().lastError, null);
  assert.equal(json(path.join(p.copies, '2026-12-30', 'backup.json')).files, 1);
});

test('a link in the data folder is not followed', async () => {
  const p = place(), secret = path.join(p.root, 'secret.txt');
  fs.writeFileSync(secret, 'not of the data');
  fs.symlinkSync('/etc', path.join(p.data, 'users/0a1b/etc'));
  fs.symlinkSync(secret, path.join(p.data, 'users/0a1b/outside'));
  fs.symlinkSync('meta.json', path.join(p.data, 'users/0a1b/inner'));
  const c = copier(p);
  await c.backup.tick();
  const copy = path.join(p.copies, '2026-12-30');
  assert.deepEqual(without(tree(copy), 'backup.json'), tree(p.data).filter(l => !l.startsWith('? ')));
  for (const n of ['etc', 'outside', 'inner']) assert.throws(() => fs.lstatSync(path.join(copy, 'users/0a1b', n)), { code: 'ENOENT' });
  assert.ok(!c.fsp.calls.some(x => x.slice(1).some(a => a.startsWith('/etc') || a === secret)), 'nothing behind a link was asked for');
});

test('a backup folder inside the data folder, equal to it or around it copies nothing and says why', async () => {
  const p = place(), link = path.join(p.root, 'through-a-link');
  fs.symlinkSync(path.join(p.data, 'users'), link);
  const before = tree(p.data, { contents: true });
  for (const dir of [p.data, path.join(p.data, 'copies'), path.join(p.data, 'users', 'copies'), path.join(p.data, '..copies'), p.root, path.dirname(p.root), link, path.join(link, 'copies'), p.data + '/']) {
    const c = copier(p, { dir });
    await c.backup.tick(); await c.backup.tick();
    assert.deepEqual(tree(p.data, { contents: true }), before, dir + ': the data folder is as it was');
    assert.equal(c.backup.state().why, 'inside', dir);
    assert.equal(c.backup.state().last, null);
    assert.deepEqual(c.logs, ['BACKUP_DIR is the data folder, inside it or around it: no nightly copy is made'], 'said once, without a path: ' + dir);
    assert.ok(!c.fsp.calls.some(x => ['copyFile', 'mkdir', 'rm', 'link', 'rename'].includes(x[0])), dir);
  }
  // A folder next to it whose name only starts the same is another folder.
  const c = copier(p, { dir: p.data + '-copies' });
  await c.backup.tick();
  assert.equal(c.backup.state().why, null);
  assert.deepEqual(names(p.data + '-copies'), ['2026-12-30']);
});

test('two ticks at once make one copy', async () => {
  const p = place(), c = copier(p);
  await Promise.all([c.backup.tick(), c.backup.tick(), c.backup.tick()]);
  assert.equal(copied(c), 5);
  assert.deepEqual(names(p.copies), ['2026-12-30']);
  await Promise.all([c.backup.tick(), c.backup.tick()]);
  assert.equal(copied(c), 5);
  // While a copy runs, a tick does nothing at all, also once the next day has come.
  const q = place(), d = copier(q);
  let release, n = 0;
  const held = new Promise(r => { release = r; });
  d.fsp.hooks.copyFile = async () => { if (++n === 1) await held; };
  const first = d.backup.tick();
  while (n === 0) await new Promise(r => setImmediate(r));
  const calls = d.fsp.calls.length;
  d.clock.set(at(31));
  const second = d.backup.tick();
  await new Promise(r => setTimeout(r, 20));
  assert.equal(d.fsp.calls.length, calls, 'nothing while it copies');
  release(); await Promise.all([first, second]);
  assert.deepEqual(names(q.copies), ['2026-12-30'], 'the next day waits for a tick of its own');
});

test('the copies give way when the disk is low: the oldest goes at most every ten minutes, the newest stays', async () => {
  const p = place(), c = copier(p, { clock: fakeClock(at(27)) });
  for (const d of [27, 28, 29]) { c.clock.set(at(d)); await c.backup.tick(); }
  const copies = () => names(p.copies);
  c.clock.set(at(29, 10)); await c.backup.tick();
  assert.deepEqual(copies(), ['2026-12-27', '2026-12-28', '2026-12-29'], 'with room, nothing goes');
  c.room = RESERVE - 1;
  c.clock.set(at(29, 10, 1)); await c.backup.tick();
  assert.deepEqual(copies(), ['2026-12-28', '2026-12-29'], 'the oldest goes');
  c.clock.set(at(29, 10, 6)); await c.backup.tick();
  assert.deepEqual(copies(), ['2026-12-28', '2026-12-29'], 'not within ten minutes');
  c.clock.set(at(29, 10, 11)); await c.backup.tick();
  assert.deepEqual(copies(), ['2026-12-29']);
  for (const m of [21, 31, 41]) { c.clock.set(at(29, 10, m)); await c.backup.tick(); }
  assert.deepEqual(copies(), ['2026-12-29'], 'the newest stays');
  assert.deepEqual(c.logs.filter(l => /low/.test(l)), ['the disk is low: the oldest nightly copies give way to the data (the newest is kept)'], 'said once that day');
  assert.equal(fs.readFileSync(path.join(p.copies, '2026-12-29', 'users/0a1b/files/c1/f1/p0'), 'utf8'), SITE['users/0a1b/files/c1/f1/p0'], 'still whole');
  // The next night, still low: no copy, and the newest stays.
  c.clock.set(at(30)); await c.backup.tick();
  assert.deepEqual(copies(), ['2026-12-29']);
  assert.equal(c.backup.state().lastError.why, 'disk');
});

test('a failure is logged by its code, never a path', async () => {
  const p = place(), c = copier(p);
  c.fsp.hooks.opendir = async d => { if (d.endsWith('chats')) throw fail('EACCES', d); };
  await c.backup.tick();
  assert.deepEqual(c.backup.state().lastError, { at: at(30), why: 'EACCES' });
  assert.deepEqual(c.logs, ['the nightly copy of the data stopped (EACCES); the copies before it are kept']);
  // A copy that cannot be taken away when an older one is due to go: said by its code, and the copy counts. (A copy that
  // goes is renamed <date>.gone first: here that rename is refused, so the copy stays whole under its name.)
  const q = place(), d = copier(q, { keep: 1 });
  await d.backup.tick();
  d.fsp.hooks.rename = async f => { if (path.basename(f) === '2026-12-30') throw fail('EBUSY', f); };
  d.clock.set(at(31)); await d.backup.tick();
  assert.deepEqual(names(q.copies), ['2026-12-30', '2026-12-31']);
  assert.equal(d.backup.state().last.name, '2026-12-31');
  assert.ok(d.logs.some(l => /EBUSY/.test(l)), d.logs.join('\n'));
  // A folder of the copies that cannot be looked at: said in the state at once, in the log once a day, and no copy until it can.
  const r = place(), e = copier(r);
  e.fsp.hooks.realpath = async f => { if (f === r.copies || f.startsWith(r.copies + path.sep)) throw fail('ELOOP', f); };
  for (const m of [0, 1, 2]) { e.clock.set(at(30, 2, m)); await e.backup.tick(); }
  assert.deepEqual(e.backup.state().lastError, { at: at(30, 2, 2), why: 'ELOOP' });
  assert.deepEqual(e.logs, ['the folder of the nightly copies could not be looked at (ELOOP); no copy is made until it can']);
  assert.deepEqual(names(r.copies), []);
  e.fsp.hooks.realpath = null; e.clock.set(at(30, 3)); await e.backup.tick();
  assert.deepEqual(names(r.copies), ['2026-12-30'], 'once it can, the copy of the day is made');
  for (const l of [...c.logs, ...d.logs, ...e.logs]) assert.ok(!l.includes(tmp) && !l.includes('/'), l);
  for (const s of [c.backup.state(), d.backup.state(), e.backup.state()]) assert.ok(!JSON.stringify(s).includes('/'), JSON.stringify(s));
});

test('state gives the last good copy, the last failure and the next time', async () => {
  const p = place(), c = copier(p, { clock: fakeClock(at(30, 1)) });
  const empty = { set: true, keep: 14, hour: 2, last: null, lastError: null, next: at(30), why: null };
  assert.deepEqual(c.backup.state(), empty, 'before the first tick');
  await c.backup.tick();
  assert.deepEqual(c.backup.state(), empty, 'before the hour');
  c.clock.set(at(30, 2, 5)); await c.backup.tick();
  const made = json(path.join(p.copies, '2026-12-30', 'backup.json'));
  assert.deepEqual(c.backup.state(), { ...empty, last: { name: '2026-12-30', ...made }, next: at(31) });
  assert.equal(made.at, at(30, 2, 5));
  c.room = RESERVE - 1; c.clock.set(at(31, 2, 1)); await c.backup.tick();
  assert.deepEqual(c.backup.state(), { ...empty, last: { name: '2026-12-30', ...made }, lastError: { at: at(31, 2, 1), why: 'disk' }, next: Date.UTC(2027, 0, 1, 2) });
  // After a restart, the last good copy is read from the folder of the copies.
  const again = copier(p, { clock: fakeClock(at(31, 9)) });
  again.room = RESERVE - 1;
  await again.backup.tick();
  assert.deepEqual(again.backup.state().last, { name: '2026-12-30', ...made });
  // Not set up: no folder, or BACKUP_KEEP=0. Nothing is made, not even the folder.
  for (const opts of [{ dir: '' }, { keep: 0 }]) {
    const q = place(), d = copier(q, opts);
    await d.backup.tick();
    assert.deepEqual(d.backup.state(), { set: false });
    assert.ok(!fs.existsSync(q.copies));
    assert.deepEqual(d.fsp.calls, []);
  }
});

// A copy that goes is renamed <date>.gone first and then taken away: a stop while it goes (the update's docker stop, a
// kill, a power cut) leaves a .gone, which the next start takes away, and never a folder with the name of a copy that is
// not whole. The stop is played by an rm that takes some of the files and then fails.
test('a stop while an old copy is taken away never leaves a copy with a name that is not whole', async () => {
  const p = place(), c = copier(p, { keep: 1, clock: fakeClock(at(29)) });
  await c.backup.tick();
  let stopped = '';
  c.fsp.hooks.rm = async f => {
    if (stopped || !path.basename(f).startsWith('2026-12-29')) return;
    stopped = path.basename(f);
    fs.rmSync(path.join(f, 'users/0a1b/chats'), { recursive: true });
    throw fail('EINTR', f);
  };
  c.clock.set(at(30)); await c.backup.tick();
  assert.ok(stopped, 'the copy of the 29th was being taken away');
  const data = tree(p.data, { contents: true });
  for (const name of names(p.copies).filter(n => /^\d{4}-\d{2}-\d{2}$/.test(n))) {
    assert.deepEqual(without(tree(path.join(p.copies, name), { contents: true }), 'backup.json'), data, name + ' has the name of a whole copy');
  }
  assert.deepEqual(names(p.copies), ['2026-12-29.gone', '2026-12-30']);
  assert.equal(c.backup.state().last.name, '2026-12-30');
  // The next start takes away what the stop left, also before the hour, and the copy of the 30th is the last one.
  const again = copier(p, { keep: 1, clock: fakeClock(at(31, 1)) });
  await again.backup.tick();
  assert.deepEqual(names(p.copies), ['2026-12-30']);
  assert.equal(again.backup.state().last.name, '2026-12-30');
  for (const l of [...c.logs, ...again.logs]) assert.ok(!l.includes('/'), l);
});

// A clock set ahead for a moment (a server that starts before its clock is put right) names a copy after a day to come.
// The copies are ordered by when they were made, not by their names: a new copy is linked to the one made just before
// it, the ones kept are the ones made last, and the last one made is the one a restart says.
test('a copy made while the clock was a year ahead is not taken for the newest', async () => {
  const p = place(), c = copier(p, { keep: 2, clock: fakeClock(at(27)) });
  await c.backup.tick();
  c.clock.set(Date.UTC(2027, 11, 27, 2)); await c.backup.tick();          // a year ahead, for one tick
  c.clock.set(at(28, 1)); put(path.join(p.data, 'users/0a1b/chats/c1.json'), '{"title":"chat one, on the 28th"}');
  c.clock.set(at(28)); await c.backup.tick();
  c.clock.set(at(29)); await c.backup.tick();                             // nothing changed since the 28th
  const said = json(path.join(p.copies, '2026-12-29', 'backup.json'));
  assert.deepEqual([said.files, said.copied, said.linked], [5, 0, 5], 'every file of the 29th is linked to the copy of the 28th');
  assert.deepEqual(names(p.copies), ['2026-12-28', '2026-12-29'], 'the two made last are kept');
  assert.equal(c.backup.state().last.name, '2026-12-29');
  const again = copier(p, { keep: 2, clock: fakeClock(at(29, 9)) });
  await again.backup.tick();
  assert.equal(again.backup.state().last.name, '2026-12-29', 'after a restart too');
});

test('when the disk is low, the copy made last stays, also with a copy named after a day to come', async () => {
  const p = place(), c = copier(p, { clock: fakeClock(at(27)) });
  await c.backup.tick();
  c.clock.set(Date.UTC(2027, 11, 27, 2)); await c.backup.tick();          // a year ahead, for one tick
  c.clock.set(at(28, 1)); put(path.join(p.data, 'users/0a1b/chats/c1.json'), '{"title":"second"}');
  c.clock.set(at(28)); await c.backup.tick();
  c.clock.set(at(29, 1)); put(path.join(p.data, 'users/0a1b/chats/c1.json'), '{"title":"third"}');
  c.clock.set(at(29)); await c.backup.tick();
  c.room = RESERVE - 1;
  for (let m = 1; m < 60; m += 11) { c.clock.set(at(29, 10, m)); await c.backup.tick(); }
  assert.deepEqual(names(p.copies), ['2026-12-29']);
  assert.equal(fs.readFileSync(path.join(p.copies, '2026-12-29', 'users/0a1b/chats/c1.json'), 'utf8'), '{"title":"third"}');
});

// The free space is looked at before a file that takes what was copied past the next look, with that file's size: one
// file larger than the gigabyte of margin never takes the disk under what the file store keeps free.
test('one file larger than the margin is looked at before it is copied', async () => {
  const big = 'users/0a1b/files/c1/big/p0', size = 1536 * MiB;
  for (const [room, copies] of [[RESERVE + 100 * MiB, false], [RESERVE + 2 * GiB, true]]) {
    const p = place();
    put(path.join(p.data, big), ''); fs.truncateSync(path.join(p.data, big), size);       // sparse: it takes no room here
    const c = copier(p), real = c.fsp.copyFile;
    let free = room, lowest = room, tried = false;
    c.room = () => free;
    // The big file as the disk would take it: its bytes come off what is free (nothing of it is written here).
    c.fsp.copyFile = async (src, dst, mode) => {
      if (src !== path.join(p.data, big)) return real(src, dst, mode);
      tried = true;
      await fs.promises.writeFile(dst, '', { flag: 'wx' });
      free -= size; lowest = Math.min(lowest, free);
    };
    await c.backup.tick();
    assert.ok(lowest >= RESERVE, `${room}: the disk went to ${lowest} free, under the reserve of ${RESERVE}`);
    if (copies) {
      assert.ok(tried, 'a large file with room for it is copied');
      assert.deepEqual([names(p.copies), c.backup.state().lastError], [['2026-12-30'], null]);
    } else {
      assert.ok(!tried, 'a file with no room for it is not copied');
      assert.deepEqual([names(p.copies), c.backup.state().lastError], [[], { at: at(30), why: 'disk' }]);
    }
  }
});

// Once the copy has its name it is whole: when the folder of the copies then cannot be put on the disk, that is logged
// and the copy counts. The copies before it stay that night, as the new name may not be on the disk yet.
test('a folder sync that fails after the rename leaves the copy counted, and the copies before it', async () => {
  const p = place(), c = copier(p, { keep: 1, clock: fakeClock(at(29)) });
  await c.backup.tick();
  c.fsp.hooks.sync = async f => { if (path.resolve(f) === path.resolve(p.copies) && fs.existsSync(path.join(p.copies, '2026-12-30'))) throw fail('EIO', f); };
  c.clock.set(at(30)); await c.backup.tick();
  const s = c.backup.state();
  assert.deepEqual([s.last && s.last.name, s.lastError], ['2026-12-30', null]);
  assert.deepEqual(names(p.copies), ['2026-12-29', '2026-12-30'], 'the copy before stays that night');
  assert.ok(c.logs.some(l => l === 'the folder of the nightly copies could not be put on the disk (EIO)'), c.logs.join('\n'));
  assert.ok(c.logs.some(l => /the nightly copy of the data is made/.test(l)) && !c.logs.some(l => /stopped/.test(l)), c.logs.join('\n'));
  c.fsp.hooks.sync = null;
  c.clock.set(at(31)); await c.backup.tick();
  assert.deepEqual(names(p.copies), ['2026-12-31'], 'the next night the copies before go');
});

// What a copy left that cannot be taken away (a folder the API can no longer write, a file made immutable by hand) is
// never taken for a copy: it is said, and the copy of every later night is still made, also after a restart.
test('a leftover that cannot be taken away does not stop the copies of the nights after it', async () => {
  const p = place(), c = copier(p, { keep: 1, clock: fakeClock(at(29)) });
  await c.backup.tick();
  c.fsp.hooks.rm = async f => { if (/^\d{4}-\d{2}-\d{2}(\.gone)?$/.test(path.basename(f))) throw fail('EACCES', f); };
  for (const d of [30, 31]) { c.clock.set(at(d)); await c.backup.tick(); }
  assert.ok(names(p.copies).includes('2026-12-31'), 'the copy of the 31st is made: ' + names(p.copies));
  assert.equal(c.backup.state().last.name, '2026-12-31');
  const again = copier(p, { keep: 1, clock: fakeClock(at(31, 9)), fsp: c.fsp });
  await again.backup.tick();
  assert.equal(again.backup.state().last && again.backup.state().last.name, '2026-12-31', 'after a restart the check says the last whole copy');
  for (const l of [...c.logs, ...again.logs]) assert.ok(!l.includes('/'), l);
});
