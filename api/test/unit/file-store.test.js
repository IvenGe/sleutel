'use strict';
// How the bytes of a stored file lie on disk (lib/file-store.js), in a temporary folder: an upload under way in
// files/<chat>/<fid>.up with its meta.json and the parts that arrived whole, a finished file in files/<chat>/<fid>.
// The requests are streams the test writes into; no server runs.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs'), os = require('os'), path = require('path'), crypto = require('crypto');
const { PassThrough, Writable } = require('stream');
const createFiles = require('../../lib/files');
const createFileStore = require('../../lib/file-store');

const T0 = Date.UTC(2026, 5, 1, 12);
const sha = b => crypto.createHash('sha256').update(b).digest('hex');
const bytes = (n, seed = 1) => { const b = Buffer.alloc(n); for (let i = 0; i < n; i++) b[i] = (i * 31 + seed * 7) & 255; return b; };
const tick = () => new Promise(r => setImmediate(r));
const modeOf = f => fs.statSync(f).mode & 0o777;

function setup(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sleutel-file-store-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const dir = path.join(root, 'users', 'a'.repeat(32));
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  let clock = T0;
  const now = () => clock, files = createFiles({ now, pid: 4242 }), store = createFileStore({ files, now, pid: 4242 });
  const meta = (size, part, more = {}) => ({ v: 1, chat: 'chat-1', fid: 'F'.repeat(22), size, part, parts: Math.ceil(size / part), made: T0, at: T0, done: 0, ...more });
  const upload = (size, part, chat = 'chat-1', fid = 'F'.repeat(22)) => { const w = store.where(dir, chat, fid), m = { ...meta(size, part), chat, fid }; store.makeUpload(w.up, m); return { w, m }; };
  return { root, dir, store, files, meta, upload, setNow: t => { clock = t; } };
}
// Sends body into a write of part n, as the chunks of a request; gives what the write came to.
async function send(store, folder, n, body, { want = body.length, hash = sha(body), chunk = 1000 } = {}) {
  const req = new PassThrough(), going = store.writePart(folder, n, req, { want, sha: hash });
  for (let at = 0; at < body.length; at += chunk) { req.write(body.subarray(at, at + chunk)); await tick(); }
  req.end();
  return going;
}
// An answer that keeps what is written to it; slow makes it take one small piece at a time (backpressure).
function sink({ slow = false } = {}) {
  const got = [];
  const w = new Writable({ highWaterMark: slow ? 1 : 16384, write(c, e, cb) { got.push(Buffer.from(c)); slow ? setImmediate(cb) : cb(); } });
  w.bytes = () => Buffer.concat(got);
  w.finished = new Promise(r => w.on('finish', () => r('finish')).on('close', () => r('close')));
  return w;
}

test('where a file of a chat is: files/<chat>/<fid>, and its upload beside it as <fid>.up', t => {
  const { dir, store } = setup(t), fid = 'F'.repeat(22);
  assert.deepEqual(store.where(dir, 'chat-1', fid), { chat: path.join(dir, 'files', 'chat-1'), up: path.join(dir, 'files', 'chat-1', fid + '.up'), file: path.join(dir, 'files', 'chat-1', fid) });
});

test('an upload is made with its meta.json; folders are for the server alone (0700), files too (0600)', t => {
  const { dir, store, upload } = setup(t), { w, m } = upload(10, 4);
  assert.deepEqual(store.readMeta(w.up), m);
  for (const f of [path.join(dir, 'files'), w.chat, w.up]) assert.equal(modeOf(f), 0o700, f);
  assert.equal(modeOf(path.join(w.up, 'meta.json')), 0o600);
  assert.deepEqual(store.chats(dir), ['chat-1']); assert.deepEqual(store.list(w.chat), [m.fid + '.up']);
  assert.equal(store.exists(w.up), true); assert.equal(store.exists(w.file), false);
  assert.deepEqual(store.present(w.up), []);
});

test('meta.json that is not one of ours reads as nothing', t => {
  const { store, upload } = setup(t), { w, m } = upload(10, 4);
  for (const bad of ['{"half":', '[]', 'null', JSON.stringify({ ...m, v: 2 }), JSON.stringify({ ...m, size: 0 }), JSON.stringify({ ...m, parts: 7 }), JSON.stringify({ ...m, at: 'x' }), JSON.stringify({ ...m, done: -1 })]) {
    fs.writeFileSync(path.join(w.up, 'meta.json'), bad);
    assert.equal(store.readMeta(w.up), null, bad);
  }
  assert.equal(store.readMeta(path.join(w.chat, 'nothing')), null);
});

test('a part is stored only whole and with the right sha; the time of the upload moves on', async t => {
  const { store, upload, setNow } = setup(t), { w } = upload(2500, 1000), b = bytes(1000);
  setNow(T0 + 5000);
  assert.equal(await send(store, w.up, 0, b, { chunk: 300 }), 'ok');
  assert.deepEqual(fs.readFileSync(path.join(w.up, 'p0')), b);
  assert.equal(modeOf(path.join(w.up, 'p0')), 0o600);
  assert.deepEqual(fs.readdirSync(w.up).sort(), ['meta.json', 'p0'], 'no temporary file stays');
  assert.equal(store.readMeta(w.up).at, T0 + 5000);
  assert.deepEqual(store.present(w.up), [0]);
  assert.equal(await send(store, w.up, 2, bytes(500, 3)), 'ok', 'the last part holds what is left');
  assert.deepEqual(store.present(w.up), [0, 2]);
  assert.deepEqual(store.missing(w.up, store.readMeta(w.up)), [1]);
});

test('while a part comes in it is a temporary file named like those of files.js; the folder is not changed otherwise', async t => {
  const { store, upload } = setup(t), { w } = upload(2000, 1000), b = bytes(1000), req = new PassThrough();
  const going = store.writePart(w.up, 1, req, { want: 1000, sha: sha(b) });
  req.write(b.subarray(0, 400)); await tick();
  const names = fs.readdirSync(w.up).sort();
  assert.equal(names.length, 2); assert.match(names[1], /^p1\.4242\.\d+\.tmp$/);
  assert.deepEqual(store.leftovers(w.up), [names[1]]);
  req.end(b.subarray(400));
  assert.equal(await going, 'ok');
  assert.deepEqual(store.leftovers(w.up), []);
});

test('a cut-off stream, a short body, a long body and a wrong sha each leave no part and no temporary file', async t => {
  const { store, upload } = setup(t), { w } = upload(2000, 1000), b = bytes(1000);
  const cut = new PassThrough(), cutting = store.writePart(w.up, 0, cut, { want: 1000, sha: sha(b) });
  cut.write(b.subarray(0, 500)); await tick();
  cut.destroy(Object.assign(new Error('aborted'), { code: 'ECONNRESET' }));
  assert.equal(await cutting, 'aborted');
  assert.equal(await send(store, w.up, 0, b.subarray(0, 999), { want: 1000, hash: sha(b) }), 'length', 'short');
  assert.equal(await send(store, w.up, 0, Buffer.concat([b, Buffer.from('x')]), { want: 1000, hash: sha(b) }), 'length', 'long');
  assert.equal(await send(store, w.up, 0, Buffer.concat([b, bytes(5000)]), { want: 1000, hash: sha(b) }), 'length', 'much too long: read to its end, not kept');
  const other = Buffer.from(b); other[10] ^= 1;
  assert.equal(await send(store, w.up, 0, other, { hash: sha(b) }), 'sha');
  assert.deepEqual(fs.readdirSync(w.up), ['meta.json']);
  assert.deepEqual(store.present(w.up), []);
});

test('a part sent again replaces the one there', async t => {
  const { store, upload } = setup(t), { w } = upload(2000, 1000);
  assert.equal(await send(store, w.up, 0, bytes(1000, 1)), 'ok');
  assert.equal(await send(store, w.up, 0, bytes(1000, 2)), 'ok');
  assert.deepEqual(fs.readFileSync(path.join(w.up, 'p0')), bytes(1000, 2));
  assert.deepEqual(fs.readdirSync(w.up).sort(), ['meta.json', 'p0']);
});

test('a full disk while a part is written: "disk", and the temporary file goes', async t => {
  const { store, upload } = setup(t), { w } = upload(2000, 1000), real = fs.writeSync;
  let calls = 0;
  t.mock.method(fs, 'writeSync', (...a) => { if (++calls === 2) throw Object.assign(new Error('ENOSPC: no space left on device'), { code: 'ENOSPC' }); return real(...a); });
  assert.equal(await send(store, w.up, 0, bytes(1000), { chunk: 300 }), 'disk');
  t.mock.restoreAll();
  assert.deepEqual(fs.readdirSync(w.up), ['meta.json']);
});

test('a part is stored when the disk has room for it but not for the time in its meta: "ok", and no temporary meta stays', async t => {
  const { store, upload, setNow } = setup(t), { w } = upload(2000, 1000), real = fs.writeFileSync;
  setNow(T0 + 5000);
  const failMeta = code => t.mock.method(fs, 'writeFileSync', (f, ...a) => {
    if (String(f).includes('meta.json.')) { real(f, '{"half'); throw Object.assign(new Error(code + ': the disk, write'), { code }); }
    return real(f, ...a);
  });
  failMeta('ENOSPC');
  assert.equal(await send(store, w.up, 0, bytes(1000)), 'ok');
  t.mock.restoreAll();
  assert.deepEqual(fs.readdirSync(w.up).sort(), ['meta.json', 'p0']);
  assert.deepEqual(store.present(w.up), [0]);
  assert.equal(store.readMeta(w.up).at, T0, 'only the time of the upload did not move on');
  failMeta('EIO');
  await assert.rejects(send(store, w.up, 1, bytes(1000, 2)), { code: 'EIO' }, 'another failure of the disk is no full disk: it is thrown');
  t.mock.restoreAll();
  assert.deepEqual(fs.readdirSync(w.up).sort(), ['meta.json', 'p0', 'p1'], 'and leaves no temporary meta either');
});

test('a part never makes a folder: not one that was removed while it came in, and not one that never was', async t => {
  const { dir, store, upload } = setup(t), { w } = upload(2000, 1000), b = bytes(1000), req = new PassThrough();
  const going = store.writePart(w.up, 0, req, { want: 1000, sha: sha(b) });
  req.write(b.subarray(0, 500)); await tick();
  fs.rmSync(w.chat, { recursive: true });                      // the account's files were removed (by hand, or a delete)
  req.end(b.subarray(500));
  assert.equal(await going, 'gone');
  assert.equal(fs.existsSync(w.chat), false);
  const never = store.where(dir, 'chat-2', 'G'.repeat(22));
  assert.equal(await send(store, never.up, 0, b), 'gone');
  assert.equal(fs.existsSync(never.chat), false);
  assert.throws(() => store.writeMeta(never.up, { v: 1 }), { code: 'ENOENT' }, 'meta is not written into a folder that is not there');
  assert.equal(fs.existsSync(never.chat), false);
});

test('finish renames the upload to the file; it reads back whole and by every range across the part edges', async t => {
  const { store, upload, setNow } = setup(t), { w, m } = upload(10, 3), all = bytes(10, 9);
  for (let n = 0; n < 4; n++) assert.equal(await send(store, w.up, n, all.subarray(n * 3, n * 3 + 3)), 'ok');
  assert.deepEqual(store.missing(w.up, m), []);
  setNow(T0 + 9000);
  const done = { ...store.readMeta(w.up), done: T0 + 9000, at: T0 + 9000 };
  store.finish(w.up, w.file, done);
  assert.equal(fs.existsSync(w.up), false);
  assert.deepEqual(store.readMeta(w.file), done);
  assert.deepEqual(fs.readdirSync(w.file).sort(), ['meta.json', 'p0', 'p1', 'p2', 'p3']);
  for (let start = 0; start < 10; start++) for (let end = start; end < 10; end++) {
    const out = sink();
    assert.equal(await store.stream(w.file, done, start, end, out), 'done');
    assert.deepEqual(out.bytes(), all.subarray(start, end + 1), `${start}-${end}`);
  }
});

test('a file is read part by part, as slowly as the answer takes it', async t => {
  const { store, upload } = setup(t), size = 300000, part = 65536, { w, m } = upload(size, part), all = bytes(size, 5);
  for (let n = 0; n < m.parts; n++) assert.equal(await send(store, w.up, n, all.subarray(n * part, (n + 1) * part), { chunk: 65536 }), 'ok');
  store.finish(w.up, w.file, { ...m, done: T0 });
  const out = sink({ slow: true });
  assert.equal(await store.stream(w.file, m, 0, size - 1, out), 'done');
  assert.equal(await out.finished, 'finish');
  assert.deepEqual(out.bytes(), all);
});

test('a part that is gone while the file is read breaks the answer off', async t => {
  const { store, upload } = setup(t), { w, m } = upload(10, 3), all = bytes(10);
  for (let n = 0; n < 4; n++) await send(store, w.up, n, all.subarray(n * 3, n * 3 + 3));
  store.finish(w.up, w.file, { ...m, done: T0 });
  fs.unlinkSync(path.join(w.file, 'p2'));
  const out = sink();
  assert.equal(await store.stream(w.file, m, 0, 9, out), 'broken');
  assert.equal(out.destroyed, true); assert.equal(out.writableFinished, false);
});

test('an answer whose caller left is not written on', async t => {
  const { store, upload } = setup(t), { w, m } = upload(10, 3), all = bytes(10);
  for (let n = 0; n < 4; n++) await send(store, w.up, n, all.subarray(n * 3, n * 3 + 3));
  store.finish(w.up, w.file, { ...m, done: T0 });
  const out = sink(); out.destroy();
  assert.equal(await store.stream(w.file, m, 0, 9, out), 'left');
});

test('remove takes the folder, and the chat folder when that is empty then', async t => {
  const { dir, store, upload } = setup(t), a = upload(10, 4, 'chat-1', 'A'.repeat(22)), b = upload(10, 4, 'chat-1', 'B'.repeat(22));
  assert.equal(store.remove(a.w.up), true);
  assert.equal(fs.existsSync(a.w.up), false); assert.equal(fs.existsSync(a.w.chat), true, 'another file is still in the chat');
  assert.equal(store.remove(a.w.up), false, 'a folder that is not there');
  assert.equal(store.remove(b.w.up), true);
  assert.equal(fs.existsSync(b.w.chat), false);
  assert.deepEqual(store.chats(dir), []);
  assert.equal(fs.existsSync(path.join(dir, 'files')), true, 'files/ itself stays');
});

test('a removal first renames the folder out of the way: a stop in the middle leaves <name>.<pid>.<ms>.gone, never a file without its meta', async t => {
  const { store, upload } = setup(t), { w, m } = upload(10, 4);
  for (let n = 0; n < 3; n++) await send(store, w.up, n, bytes(n < 2 ? 4 : 2, n));
  store.finish(w.up, w.file, { ...m, done: T0 });
  // The process stops while the folder is taken away: meta.json went first (the order readdir gives on ext4).
  t.mock.method(fs, 'rmSync', p => { fs.unlinkSync(path.join(p, 'meta.json')); throw Object.assign(new Error('stopped'), { code: 'EINTR' }); });
  assert.throws(() => store.remove(w.file), /stopped/);
  t.mock.restoreAll();
  assert.equal(fs.existsSync(w.file), false, 'the file is not there under its own name any more');
  const left = store.list(w.chat);
  assert.equal(left.length, 1); assert.match(left[0], new RegExp(`^${m.fid}\\.4242\\.\\d+\\.gone$`));
  assert.equal(store.isGone(left[0]), true);
  store.removeGone(w.chat, left[0]);
  assert.deepEqual(store.list(w.chat), []);
  const up = upload(10, 4, 'chat-1', 'U'.repeat(22));
  assert.equal(store.remove(up.w.up), true);
  assert.equal(fs.existsSync(up.w.up), false); assert.equal(fs.existsSync(up.w.chat), false, 'the chat folder goes with its last file, as before');
});

test('many folders are removed in one go: every rename first, then one fsync per chat folder, and only then are parts taken apart', async t => {
  const { dir, store, upload } = setup(t);
  const a = [1, 2, 3, 4, 5].map(i => upload(10, 4, 'chat-1', String(i).repeat(22)).w.up), b = [6, 7].map(i => upload(10, 4, 'chat-2', String(i).repeat(22)).w.up);
  const steps = [], fsync = fs.fsyncSync, rename = fs.renameSync, rm = fs.rmSync;
  t.mock.method(fs, 'fsyncSync', fd => { steps.push('fsync'); return fsync(fd); });
  t.mock.method(fs, 'renameSync', (from, to) => { steps.push('rename'); return rename(from, to); });
  t.mock.method(fs, 'rmSync', (p, o) => { steps.push('rm'); return rm(p, o); });
  const missing = store.where(dir, 'chat-1', 'N'.repeat(22)).up;
  assert.deepEqual(store.removeAll([...a, missing, ...b]), [true, true, true, true, true, false, true, true]);
  t.mock.restoreAll();
  assert.deepEqual(steps, [...Array(8).fill('rename'), 'fsync', 'fsync', ...Array(7).fill('rm')]);
  assert.deepEqual(store.chats(dir), [], 'both chat folders went with their last file');
  assert.deepEqual(store.removeAll([]), []);
  // One folder alone is removed as before.
  const c = upload(10, 4, 'chat-3', 'C'.repeat(22));
  assert.equal(store.remove(c.w.up), true); assert.equal(store.remove(c.w.up), false);
});

test('a rename that fails stops the removal: what was renamed before it is still taken apart, and the failure is thrown', async t => {
  const { dir, store, upload } = setup(t);
  const [x, y, z] = ['X', 'Y', 'Z'].map(l => upload(10, 4, 'chat-1', l.repeat(22)).w.up), rename = fs.renameSync;
  let calls = 0;
  t.mock.method(fs, 'renameSync', (from, to) => { if (++calls === 2) throw Object.assign(new Error('EACCES: permission denied, rename'), { code: 'EACCES' }); return rename(from, to); });
  assert.throws(() => store.removeAll([x, y, z]), /EACCES/);
  t.mock.restoreAll();
  assert.equal(fs.existsSync(x), false); assert.equal(fs.existsSync(y), true); assert.equal(fs.existsSync(z), true);
  assert.deepEqual(store.list(store.where(dir, 'chat-1').chat).filter(n => store.isGone(n)), [], 'no .gone folder is left');
});

test('the names a removal cut short are told from files and uploads', t => {
  const { store } = setup(t), fid = 'F'.repeat(22);
  for (const name of [fid + '.4242.1700000000000.gone', fid + '.up.1.2.gone']) assert.equal(store.isGone(name), true, name);
  for (const name of [fid, fid + '.up', fid + '.gone', 'notes.gone', fid + '.1.x.gone', fid + '.1.2.gone.tmp']) assert.equal(store.isGone(name), false, name);
});

test('a copy of a finished file shares its parts (hard links): it reads back whole, and stays whole when the first one goes', async t => {
  const { store, upload, setNow } = setup(t), { w, m } = upload(10, 4), all = bytes(10, 6);
  for (let n = 0; n < 3; n++) await send(store, w.up, n, all.subarray(n * 4, n * 4 + 4));
  store.finish(w.up, w.file, { ...m, done: T0 });
  setNow(T0 + 7000);
  const to = store.where(path.dirname(path.dirname(w.chat)), 'chat-2', 'C'.repeat(22));
  const meta = { ...m, chat: 'chat-2', fid: 'C'.repeat(22), made: T0 + 7000, at: T0 + 7000, done: 0 };
  assert.equal(store.copy(w.file, to.up, to.file, meta, { ...meta, done: T0 + 7000 }), 'ok');
  assert.equal(fs.existsSync(to.up), false);
  assert.deepEqual(store.readMeta(to.file), { ...meta, done: T0 + 7000 });
  assert.deepEqual(fs.readdirSync(to.file).sort(), ['meta.json', 'p0', 'p1', 'p2']);
  for (let n = 0; n < 3; n++) {
    const a = fs.statSync(path.join(w.file, 'p' + n)), b = fs.statSync(path.join(to.file, 'p' + n));
    assert.equal(a.ino, b.ino, 'p' + n + ' is the same bytes on the disk'); assert.equal(b.nlink, 2); assert.equal(b.mode & 0o777, 0o600);
  }
  for (const f of [to.chat, to.file]) assert.equal(modeOf(f), 0o700, f);
  assert.equal(store.remove(w.file), true);
  const out = sink();
  assert.equal(await store.stream(to.file, store.readMeta(to.file), 0, 9, out), 'done');
  assert.deepEqual(out.bytes(), all);
  assert.equal(fs.statSync(path.join(to.file, 'p0')).nlink, 1);
});

test('a copy whose source lost a part comes to "gone" and leaves nothing; another failure leaves nothing either', async t => {
  const { store, upload } = setup(t), { w, m } = upload(10, 4);
  for (let n = 0; n < 3; n++) await send(store, w.up, n, bytes(n < 2 ? 4 : 2, n));
  store.finish(w.up, w.file, { ...m, done: T0 });
  fs.unlinkSync(path.join(w.file, 'p2'));
  const to = store.where(path.dirname(path.dirname(w.chat)), 'chat-2', 'C'.repeat(22)), meta = { ...m, chat: 'chat-2', fid: 'C'.repeat(22) };
  assert.equal(store.copy(w.file, to.up, to.file, meta, { ...meta, done: T0 }), 'gone');
  assert.equal(fs.existsSync(to.chat), false, 'not even the chat folder stays');
  fs.writeFileSync(path.join(w.file, 'p2'), bytes(2, 2), { mode: 0o600 });
  const real = fs.linkSync;
  let calls = 0;
  t.mock.method(fs, 'linkSync', (...a) => { if (++calls === 2) throw Object.assign(new Error('EIO: i/o error, link'), { code: 'EIO' }); return real(...a); });
  assert.throws(() => store.copy(w.file, to.up, to.file, meta, { ...meta, done: T0 }), { code: 'EIO' });
  t.mock.restoreAll();
  assert.equal(fs.existsSync(to.chat), false);
  calls = 0;
  t.mock.method(fs, 'linkSync', (...a) => { if (++calls === 3) throw Object.assign(new Error('ENOSPC: no space left on device, link'), { code: 'ENOSPC' }); return real(...a); });
  assert.equal(store.copy(w.file, to.up, to.file, meta, { ...meta, done: T0 }), 'disk', 'a full disk (a folder of many links can need a block)');
  t.mock.restoreAll();
  assert.equal(fs.existsSync(to.chat), false);
  assert.deepEqual(fs.readdirSync(w.file).sort(), ['meta.json', 'p0', 'p1', 'p2'], 'the source is as it was');
});

test('leftovers are the temporary files of writes that stopped; a name can be taken away', t => {
  const { store, upload } = setup(t), { w } = upload(10, 4);
  for (const name of ['p0.1.1700000000000.tmp', 'meta.json.77.1700000000001.tmp', 'p1', 'p0.tmp', 'notes']) fs.writeFileSync(path.join(w.up, name), 'x');
  assert.deepEqual(store.leftovers(w.up).sort(), ['meta.json.77.1700000000001.tmp', 'p0.1.1700000000000.tmp']);
  store.removeName(w.up, 'p0.1.1700000000000.tmp');
  assert.deepEqual(store.leftovers(w.up), ['meta.json.77.1700000000001.tmp']);
  assert.ok(store.changed(w.up) > 0);
  assert.equal(store.changed(path.join(w.chat, 'nothing')), 0);
});

test('the free space of the data disk is read from the account folder (or the nearest folder that is there)', t => {
  const { dir, store } = setup(t);
  const free = store.free(dir);
  assert.ok(Number.isFinite(free) && free > 0, String(free));
  assert.ok(Number.isFinite(store.free(path.join(dir, 'not', 'there'))));
});
