'use strict';
// How records are kept on disk (lib/files.js), in a temporary folder.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs'), os = require('os'), path = require('path');
const createFiles = require('../../lib/files');

function setup(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sleutel-files-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return { dir, files: createFiles({ now: () => 1700000000000, pid: 4242 }) };
}

test('what is written can be read back', t => {
  const { dir, files } = setup(t), f = path.join(dir, 'a.json');
  files.writeJson(f, { n: 1, list: ['x', { y: null }], text: 'hé €' });
  assert.deepEqual(files.readJson(f, 'nothing'), { n: 1, list: ['x', { y: null }], text: 'hé €' });
  assert.equal(fs.readFileSync(f, 'utf8'), '{"n":1,"list":["x",{"y":null}],"text":"hé €"}');
});

test('a file that is not there, or is not JSON, gives what the caller said to give', t => {
  const { dir, files } = setup(t), bad = path.join(dir, 'bad.json');
  assert.equal(files.readJson(path.join(dir, 'none.json'), 'nothing'), 'nothing');
  assert.equal(files.readJson(path.join(dir, 'none.json')), undefined);
  fs.writeFileSync(bad, '{"half":');
  assert.deepEqual(files.readJson(bad, { fresh: true }), { fresh: true });
  assert.equal(files.readJson(dir, null), null);                   // a folder is not a record either
});

test('a record that holds "null" is read as null, not as the fallback', t => {
  const { dir, files } = setup(t), f = path.join(dir, 'null.json');
  files.writeJson(f, null);
  assert.equal(files.readJson(f, 'nothing'), null);
});

test('writing makes the folders that are missing; folders and files are for the server alone', t => {
  const { dir, files } = setup(t), f = path.join(dir, 'users', 'abc', 'chats', 'c1.json');
  files.writeJson(f, { ok: true });
  assert.equal(fs.statSync(f).mode & 0o777, 0o600);
  for (const d of ['users', 'users/abc', 'users/abc/chats']) assert.equal(fs.statSync(path.join(dir, d)).mode & 0o777, 0o700, d);
});

test('a record is replaced in one go, and no temporary file stays behind', t => {
  const { dir, files } = setup(t), f = path.join(dir, 'a.json');
  files.writeJson(f, { v: 1 }); files.writeJson(f, { v: 2 });
  assert.deepEqual(files.readJson(f, null), { v: 2 });
  assert.deepEqual(fs.readdirSync(dir), ['a.json']);
});

test('the temporary file is named after the record, the process and the time', t => {
  const { dir, files } = setup(t), f = path.join(dir, 'a.json'), names = [];
  const real = fs.renameSync;
  t.mock.method(fs, 'renameSync', (from, to) => { names.push([from, to]); return real(from, to); });
  files.writeJson(f, {});
  assert.deepEqual(names, [[f + '.4242.1700000000000.tmp', f]]);
});

test('a record that cannot be written fails, and the old one stays', t => {
  const { dir, files } = setup(t), f = path.join(dir, 'a.json');
  files.writeJson(f, { v: 1 });
  assert.throws(() => files.writeJson(path.join(f, 'below-a-file.json'), {}), e => e.code === 'ENOTDIR' || e.code === 'EEXIST');
  assert.deepEqual(files.readJson(f, null), { v: 1 });
});

test('exists, remove and names', t => {
  const { dir, files } = setup(t), f = path.join(dir, 'kb', 'doc.json');
  assert.equal(files.exists(f), false); assert.deepEqual(files.names(path.join(dir, 'kb')), []);
  files.writeJson(f, {}); files.writeJson(path.join(dir, 'kb', 'other.json'), {});
  assert.equal(files.exists(f), true); assert.deepEqual(files.names(path.join(dir, 'kb')).sort(), ['doc.json', 'other.json']);
  files.remove(f); assert.equal(files.exists(f), false);
  assert.doesNotThrow(() => files.remove(f));                      // removing what is not there is fine
  assert.deepEqual(files.names(path.join(dir, 'kb')), ['other.json']);
  assert.deepEqual(files.names(path.join(dir, 'kb', 'other.json')), []);      // a file holds no names
});

test('modified gives when a file or a folder was changed last, and 0 for what is not there', t => {
  const { dir, files } = setup(t), f = path.join(dir, 'kb', 'doc.json'), then = new Date('2025-06-01T12:00:00Z');
  assert.equal(files.modified(f), 0); assert.equal(files.modified(path.join(dir, 'kb')), 0);
  files.writeJson(f, {}); fs.utimesSync(f, then, then);
  assert.equal(files.modified(f), then.getTime());
  assert.ok(Math.abs(files.modified(path.join(dir, 'kb')) - Date.now()) < 60000);      // a folder changes when a file in it comes or goes
});

/* ---------------- durable writes and the heads of records (SYNC-DESIGN 3.1) ---------------- */

// Watches the calls files.js makes to fs while fn runs, by the path each one is about (a descriptor counts as the
// path it was opened for). Gives the list of [what, path(, to)] in the order the calls were made.
function watchFs(t, { fail = () => null } = {}) {
  const calls = [], fds = new Map();
  const real = { openSync: fs.openSync, writeSync: fs.writeSync, fsyncSync: fs.fsyncSync, closeSync: fs.closeSync, renameSync: fs.renameSync, unlinkSync: fs.unlinkSync };
  const step = (what, ...args) => { calls.push([what, ...args]); const e = fail(what, ...args); if (e) throw e; };
  t.mock.method(fs, 'openSync', (f, ...rest) => { step('open', f); const fd = real.openSync(f, ...rest); fds.set(fd, f); return fd; });
  t.mock.method(fs, 'writeSync', (fd, ...rest) => { step('write', fds.get(fd)); return real.writeSync(fd, ...rest); });
  t.mock.method(fs, 'fsyncSync', fd => { step('fsync', fds.get(fd)); return real.fsyncSync(fd); });
  t.mock.method(fs, 'closeSync', fd => { const f = fds.get(fd); fds.delete(fd); step('close', f); return real.closeSync(fd); });
  t.mock.method(fs, 'renameSync', (from, to) => { step('rename', from, to); return real.renameSync(from, to); });
  t.mock.method(fs, 'unlinkSync', f => { step('unlink', f); return real.unlinkSync(f); });
  return { calls, open: () => [...fds.values()] };
}
const only = (calls, kinds) => calls.filter(c => kinds.includes(c[0]));

test('a durable write: the temporary file is written and fsynced, renamed into place, and then the folder is fsynced', t => {
  const { dir, files } = setup(t), f = path.join(dir, 'a.json'), tmp = f + '.4242.1700000000000.tmp';
  fs.writeFileSync(f, '{"v":1}');
  const w = watchFs(t);
  files.writeJsonDurable(f, { v: 2, text: 'hé €' });
  assert.deepEqual(only(w.calls, ['write', 'fsync', 'rename']).filter((c, i, all) => c[0] !== 'write' || all[i - 1]?.[0] !== 'write'),
    [['write', tmp], ['fsync', tmp], ['rename', tmp, f], ['fsync', dir]]);
  assert.deepEqual(w.open(), [], 'every file and folder that was opened is closed again');
  assert.equal(fs.readFileSync(f, 'utf8'), '{"v":2,"text":"hé €"}');
  assert.equal(fs.statSync(f).mode & 0o777, 0o600); assert.deepEqual(fs.readdirSync(dir), ['a.json']);
});

test('a durable write into folders that are not there yet makes them for the server alone, and fsyncs the folder above each new one', t => {
  const { dir, files } = setup(t), f = path.join(dir, 'users', 'abc', 'trash', 'c1@5.json');
  fs.mkdirSync(path.join(dir, 'users'));
  const w = watchFs(t);
  files.writeJsonDurable(f, { ok: true });
  const synced = only(w.calls, ['fsync']).map(c => c[1]);
  for (const d of [path.join(dir, 'users'), path.join(dir, 'users', 'abc'), path.join(dir, 'users', 'abc', 'trash')]) assert.ok(synced.includes(d), 'fsync of ' + d + ' in ' + synced.join(', '));
  assert.ok(synced.indexOf(path.join(dir, 'users', 'abc')) < synced.indexOf(f + '.4242.1700000000000.tmp'), 'the new folders are on disk before the record is written into them');
  for (const d of ['users/abc', 'users/abc/trash']) assert.equal(fs.statSync(path.join(dir, d)).mode & 0o777, 0o700, d);
  assert.deepEqual(files.readJson(f, null), { ok: true });
});

test('a durable write that fails leaves the record as it was, and no temporary file', t => {
  const { dir, files } = setup(t), f = path.join(dir, 'a.json');
  files.writeJsonDurable(f, { v: 1 });
  for (const at of ['write', 'fsync', 'rename']) {
    const w = watchFs(t, { fail: what => (what === at ? Object.assign(new Error('EIO: i/o error, ' + at), { code: 'EIO' }) : null) });
    assert.throws(() => files.writeJsonDurable(f, { v: 2 }), /EIO/, at);
    assert.deepEqual(files.readJson(f, null), { v: 1 }, at); assert.deepEqual(fs.readdirSync(dir), ['a.json'], at);
    assert.deepEqual(w.open(), [], at);
    t.mock.restoreAll();
  }
});

test('a file system that cannot fsync a folder (EINVAL) still takes a durable write; another failure of the folder fails it', t => {
  const { dir, files } = setup(t), f = path.join(dir, 'a.json');
  watchFs(t, { fail: (what, p) => (what === 'fsync' && p === dir ? Object.assign(new Error('EINVAL: invalid argument, fsync'), { code: 'EINVAL' }) : null) });
  files.writeJsonDurable(f, { v: 1 });
  assert.deepEqual(files.readJson(f, null), { v: 1 });
  t.mock.restoreAll();
  watchFs(t, { fail: (what, p) => (what === 'fsync' && p === dir ? Object.assign(new Error('EIO: i/o error, fsync'), { code: 'EIO' }) : null) });
  assert.throws(() => files.writeJsonDurable(f, { v: 2 }), /EIO/);
});

test('writeTextDurable writes a text as it is; readText gives it back, and null for a file that is not there', t => {
  const { dir, files } = setup(t), f = path.join(dir, 'x', 't.json');
  assert.equal(files.readText(f), null);
  files.writeTextDurable(f, '{"at":1,"rec":{"rev":5,"data":"é"}}');
  assert.equal(files.readText(f), '{"at":1,"rec":{"rev":5,"data":"é"}}');
  assert.equal(fs.statSync(f).mode & 0o777, 0o600);
  assert.equal(files.readText(path.join(dir, 'x')), null);      // a folder is no text
});

test('removeDurable takes a file away and fsyncs its folder; a file that is not there is fine', t => {
  const { dir, files } = setup(t), f = path.join(dir, 'chats', 'c1.json');
  files.writeJsonDurable(f, { rev: 1 });
  const w = watchFs(t);
  files.removeDurable(f);
  assert.deepEqual(only(w.calls, ['unlink', 'fsync']), [['unlink', f], ['fsync', path.join(dir, 'chats')]]);
  assert.equal(files.exists(f), false);
  assert.doesNotThrow(() => files.removeDurable(f));
});

test('rename moves a file, also into a folder that is not there yet, and fsyncs both folders; size gives its bytes', t => {
  const { dir, files } = setup(t), from = path.join(dir, 'chats', 'c1.json'), to = path.join(dir, 'trash', 'c1@5.json');
  files.writeJsonDurable(from, { rev: 5, data: 'é' });
  assert.equal(files.size(from), Buffer.byteLength('{"rev":5,"data":"é"}')); assert.equal(files.size(to), 0);
  const w = watchFs(t);
  files.rename(from, to);
  assert.equal(files.exists(from), false); assert.deepEqual(files.readJson(to, null), { rev: 5, data: 'é' });
  const synced = only(w.calls, ['fsync']).map(c => c[1]);
  assert.ok(synced.includes(path.join(dir, 'trash')) && synced.includes(path.join(dir, 'chats')), synced.join(', '));
  assert.equal(fs.statSync(path.join(dir, 'trash')).mode & 0o777, 0o700);
  assert.equal(files.size(to), 21); assert.equal(files.size(path.join(dir, 'none.json')), 0);
  assert.throws(() => files.rename(from, to), e => e.code === 'ENOENT');      // what is not there cannot be moved
});

// Data that makes a careless reader of the text go wrong: quotes, braces and "data": inside strings, escapes.
const TRICKY = { id: 'chat-1', title: 'a "quoted" {brace} [bracket] \\ back\\slash', messages: [{ role: 'user', content: [{ type: 'text', text: '"data": {"rev": 9}, }' }] }, { data: [1, 2.5e3, -1e-7, null, true, false, 'é€😀\n\t\u0000'] }], nested: { data: { data: 'x' } } };

test('readHead reads the head of a record and hands its data back as text, without parsing the data', t => {
  const { dir, files } = setup(t), f = path.join(dir, 'chats', 'chat-1.json');
  const head = { rev: 1700000000005, by: 'p1:tab-"data":', wid: 'w,"data":{', k: '', hist: [[1700000000001, 'w0']], shas: ['0123456789abcdef'], at: 1700000000005, data: TRICKY };
  files.writeJsonDurable(f, head);
  const parsed = [], parse = JSON.parse;
  t.mock.method(JSON, 'parse', (s, ...rest) => { parsed.push(String(s)); return parse(s, ...rest); });
  const h = files.readHead(f);
  t.mock.restoreAll();
  const { data, ...rest } = head;
  assert.deepEqual(h, { ...rest, text: JSON.stringify(data) });
  assert.equal(h.text, JSON.stringify(TRICKY), 'the data slice is the JSON text of the data');
  assert.deepEqual(JSON.parse(h.text), TRICKY);
  assert.equal(parsed.some(s => s.includes('quoted') || s.includes('nested')), false, 'the data itself was not parsed: ' + parsed.join(' | '));
});

test('readHead reads a record of today\'s format ({rev, data} or {rev, size, data}) with what 3.1 says is missing', t => {
  const { dir, files } = setup(t), f = name => path.join(dir, 'chats', name + '.json');
  files.writeJson(f('plain'), { rev: 5, data: TRICKY });
  files.writeJson(f('sized'), { rev: 6, size: 12, data: { id: 'sized', title: 'x' } });
  files.writeJson(f('sealed'), { rev: 7, data: { id: 'sealed', updatedAt: 3, enc: 'v1:abc' } });
  files.writeJson(f('sealed-k'), { rev: 8, data: { id: 'sealed-k', updatedAt: 3, enc: 'v1:abc', k: 'salt-F' } });
  files.writeJson(f('k-not-sealed'), { rev: 9, data: { id: 'k', enc: '', k: 'salt-F' } });
  files.writeJson(f('odd-k'), { rev: 10, data: { id: 'odd', enc: { parts: ['a'] }, k: 7 } });
  files.writeJson(f('not-an-object'), { rev: 11, data: ['enc', 'k'] });
  const empty = { by: 'p0:', wid: '', hist: [], shas: [] };
  assert.deepEqual(files.readHead(f('plain')), { rev: 5, ...empty, k: '', text: JSON.stringify(TRICKY) });
  assert.deepEqual(files.readHead(f('sized')), { rev: 6, size: 12, ...empty, k: '', text: '{"id":"sized","title":"x"}' });
  assert.equal(files.readHead(f('sealed')).k, '');           // sealed by today's page: k '' (kOf(data, ''))
  assert.equal(files.readHead(f('sealed-k')).k, 'salt-F');
  assert.equal(files.readHead(f('k-not-sealed')).k, '');     // no enc: plain, whatever k says
  assert.equal(files.readHead(f('odd-k')).k, '');            // sealed, k no text: the fp, which is '' here
  assert.equal(files.readHead(f('not-an-object')).k, '');
  for (const name of ['plain', 'sized', 'sealed', 'sealed-k']) assert.deepEqual(JSON.parse(files.readHead(f(name)).text), files.readJson(f(name)).data, name);
});

test('readHead: data that is no object, data that is not the last key, and white space between the parts', t => {
  const { dir, files } = setup(t), f = path.join(dir, 'r.json');
  for (const data of [null, 'text "with" quotes', 12.5, [], {}, [[{}], '}'], true]) {
    files.writeJsonDurable(f, { rev: 3, by: 'task:t1', wid: '', k: '', hist: [], shas: [], at: 3, data });
    assert.equal(files.readHead(f).text, JSON.stringify(data), JSON.stringify(data));
  }
  fs.writeFileSync(f, '{"data":{"a":[1,{"b":"}"}]},"rev":4,"by":"p1:t"}');       // written by hand, data first
  assert.deepEqual(files.readHead(f), { rev: 4, by: 'p1:t', wid: '', k: '', hist: [], shas: [], text: '{"a":[1,{"b":"}"}]}' });
  fs.writeFileSync(f, ' {\n  "rev" : 5 ,\n  "data" : { "a" : 1 }\n}\n');           // pretty-printed by a person
  assert.deepEqual(files.readHead(f), { rev: 5, by: 'p0:', wid: '', k: '', hist: [], shas: [], text: '{ "a" : 1 }' });
});

test('readHead gives null for a file that is not there or is no record', t => {
  const { dir, files } = setup(t), f = path.join(dir, 'r.json');
  assert.equal(files.readHead(f), null);
  for (const text of ['', 'null', '[1,2]', '"text"', '{"rev":5}', '{"rev":5,"data":', '{"rev":5,"data":{"a":"b}', '{"rev":5,"data":{}} trailing', '{"rev":5,"data":{},}', '{"rev":x,"data":{}}', '{rev:5,"data":{}}']) {
    fs.writeFileSync(f, text);
    assert.equal(files.readHead(f), null, text);
  }
  assert.equal(files.readHead(dir), null);
});

test('rewriteHead writes a record again with the head it is given for the head it holds, and its data as the text it was, data last; false and nothing written for what is no record', t => {
  const { dir, files } = setup(t), f = path.join(dir, 'chats', 'chat-1.json');
  // today's format: the head as stored is {rev}, nothing filled in; the data text stays byte for byte (spaces, escapes, emoji)
  const dataText = '{ "id" : "chat-1", "t": "a \\"quoted\\" {brace} \\u00e9 😀", "n": [1, 2.50] }';
  fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, '{"rev":120,"data":' + dataText + '}');
  const seen = [];
  assert.equal(files.rewriteHead(f, head => { seen.push(head); return { ...head, rev: 1700000000300, hist: [[head.rev, '']] }; }), true);
  assert.deepEqual(seen, [{ rev: 120 }]);
  assert.equal(fs.readFileSync(f, 'utf8'), '{"rev":1700000000300,"hist":[[120,""]],"data":' + dataText + '}');
  assert.equal(files.readHead(f).text, dataText);
  assert.deepEqual(fs.readdirSync(path.dirname(f)), ['chat-1.json'], 'written durably: no temporary file stays');
  // a head of Release 1 keeps what it holds; a stored key that is no head key stays too, and data is never in the head handed over
  const head = { rev: 5, by: 'p1:tab-"data":', wid: 'w,"data":{', k: '', hist: [[1, 'w0']], shas: ['0123456789abcdef'], at: 5, data: TRICKY };
  files.writeJsonDurable(f, head);
  files.rewriteHead(f, h => { assert.equal('data' in h, false); return { ...h, rev: 6, data: 'not this' }; });
  assert.deepEqual(files.readJson(f), { ...head, rev: 6 });
  // what is no record is left as it is
  for (const text of ['', '{"rev":5}', '{"rev":5,"data":{"a":"b}', 'null']) {
    fs.writeFileSync(f, text);
    assert.equal(files.rewriteHead(f, () => assert.fail('no head to rewrite')), false, text); assert.equal(fs.readFileSync(f, 'utf8'), text);
  }
  assert.equal(files.rewriteHead(path.join(dir, 'none.json'), () => ({})), false);
  assert.equal(fs.existsSync(path.join(dir, 'none.json')), false);
});

// What fs.readSync and fs.readFileSync read while fn runs: the bytes of each, and the files read whole.
function readsDuring(t, fn) {
  const seen = { bytes: 0, calls: 0, whole: [] }, readSync = fs.readSync, readFileSync = fs.readFileSync;
  t.mock.method(fs, 'readSync', (...a) => { const n = readSync(...a); seen.bytes += n; seen.calls++; return n; });
  t.mock.method(fs, 'readFileSync', (f, ...a) => { seen.whole.push(String(f)); return readFileSync(f, ...a); });
  try { seen.result = fn(); } finally { t.mock.restoreAll(); }
  return seen;
}

test('revOf reads the revision of a record from its first bytes and its last ones: of a chat of a few MB, at most 64 KB and 64 bytes, and never the whole file', t => {
  const { dir, files } = setup(t), f = path.join(dir, 'chats', 'chat-big.json');
  const big = { id: 'chat-big', messages: Array.from({ length: 3000 }, (_, i) => ({ role: 'user', content: [{ type: 'text', text: `message ${i} "rev": 1, "data": {` + 'x'.repeat(1000) }] })) };
  files.writeJson(f, { rev: 1700000000123, data: big });
  assert.ok(fs.statSync(f).size > 3e6);
  const seen = readsDuring(t, () => files.revOf(f));
  assert.equal(seen.result, 1700000000123);
  assert.ok(seen.bytes <= 65536 + 64, 'bytes read: ' + seen.bytes); assert.deepEqual(seen.whole, []);
  // a head of Release 1, with its hist and shas before the data
  files.writeJsonDurable(f, { rev: 1700000000124, by: 'p1:tab-"data":', wid: 'w,"data":{', k: '', hist: Array.from({ length: 32 }, (_, i) => [1700000000000 + i, 'dev-A.' + i]), shas: ['0123456789abcdef'], at: 5, data: big });
  assert.equal(readsDuring(t, () => files.revOf(f)).result, 1700000000124);
  // a small file is read once, whole, and its head the same way
  files.writeJson(f, { rev: 7, size: 2, data: {} }); assert.equal(files.revOf(f), 7);
  fs.writeFileSync(f, ' {\n "rev" : 8 ,\n "data" : { "a" : 1 }\n}\n'); assert.equal(files.revOf(f), 8, 'white space between the parts');
});

test('revOf gives null when the first and last bytes cannot tell the revision: no file, no record, a file cut off, data before rev, a head longer than it reads', t => {
  const { dir, files } = setup(t), f = path.join(dir, 'r.json'), cut = '{"rev":5,"data":{"id":"chat-1","messages":[{"role":"user","content":"' + 'y'.repeat(100000);
  assert.equal(files.revOf(f), null); assert.equal(files.revOf(dir), null);
  for (const text of ['', 'null', '[1,2]', '{"rev":5}', '{"rev":5,"by":"p1"}', '{"rev":x,"data":{}}', '{rev:5,"data":{}}', '{"rev":"5","data":{}}', '{"data":{"a":1},"rev":5}', '{"rev":5,"data":{"a":"b"', cut, cut + '"}]}']) {
    fs.writeFileSync(f, text);
    assert.equal(files.revOf(f), null, text.slice(0, 60));
  }
  fs.writeFileSync(f, JSON.stringify({ rev: 9, hist: Array.from({ length: 30 }, (_, i) => [i, 'w' + i]), data: {} }));
  assert.equal(files.revOf(f, 64), null, 'its head goes on past the bytes read'); assert.equal(files.revOf(f), 9);
  fs.writeFileSync(f, '{"rev":123456789012,"data":{"x":"' + 'z'.repeat(100) + '"}}');
  assert.equal(files.revOf(f, 14), null, 'a number cut where the bytes end'); assert.equal(files.revOf(f), 123456789012);
});

// ---- trash entries (SYNC-DESIGN 3.1: trash/<id>@<rev>.json, {at, by, rec}) ----
// An entry as lib/accounts.js writes it: the moment and who deleted the chat first, then the record file, text for text.
const trashText = (at, by, recText) => `{"at":${JSON.stringify(at)},"by":${JSON.stringify(by)},"rec":${recText}}`;
const bigChat = id => ({ id, messages: Array.from({ length: 3000 }, (_, i) => ({ role: 'user', content: [{ type: 'text', text: `message ${i} "rec": {"data": "at": 1,` + 'x'.repeat(1000) }] })) });

test('readTrashHead reads who deleted a chat, when, and the head of its record from the first 16 KB of its trash entry, never the whole file; no data, and k only when the head holds it', t => {
  const { dir, files } = setup(t), f = path.join(dir, 'trash', 'chat-big@1700000000100.json');
  const rec = { rev: 1700000000100, by: 'p1:tab-"rec":', wid: 'w,"data":{', k: 'salt-1', hist: Array.from({ length: 32 }, (_, i) => [1700000000000 + i, 'dev-A.' + i]), shas: ['0123456789abcdef'], at: 1700000000099, data: bigChat('chat-big') };
  files.writeTextDurable(f, trashText(1700000000200, 'p1:tab-1', JSON.stringify(rec)));
  assert.ok(fs.statSync(f).size > 3e6);
  const seen = readsDuring(t, () => files.readTrashHead(f));
  assert.deepEqual(seen.result, { at: 1700000000200, by: 'p1:tab-1', rec: { rev: 1700000000100, by: 'p1:tab-"rec":', wid: 'w,"data":{', k: 'salt-1', hist: rec.hist, shas: rec.shas, at: 1700000000099 } });
  assert.ok(seen.bytes <= 16384, 'bytes read: ' + seen.bytes); assert.deepEqual(seen.whole, []);
  // a record of the version before ({rev, size, data}) has no k in its head: k is null here, and readTrash reads it
  files.writeTextDurable(f, trashText(5, 'repair', JSON.stringify({ rev: 4, size: 9, data: { id: 'chat-big', updatedAt: 1, enc: 'c2VhbGVk', k: 'salt-2' } })));
  assert.deepEqual(files.readTrashHead(f), { at: 5, by: 'repair', rec: { rev: 4, size: 9, by: 'p0:', wid: '', k: null, hist: [], shas: [] } }, 'what is missing filled in as 3.1 says, but k');
  assert.equal(files.readTrash(f).rec.k, 'salt-2');
  // white space between the parts, as a hand-made file may have it
  fs.writeFileSync(f, ' {\n "at" : 7 ,\n "by" : "p0:0123" ,\n "rec" : { "rev" : 3 , "k" : "" , "data" : { "id" : "chat-big" } }\n}\n');
  assert.deepEqual(files.readTrashHead(f), { at: 7, by: 'p0:0123', rec: { rev: 3, by: 'p0:', wid: '', k: '', hist: [], shas: [] } });
});

test('readTrashHead reads the whole entry when its first 16 KB cannot tell: a head longer than that, the record before the moment', t => {
  const { dir, files } = setup(t), f = path.join(dir, 'trash', 'chat-1@3.json');
  files.writeTextDurable(f, trashText(9, 'p1:tab-' + 'b'.repeat(20000), JSON.stringify({ rev: 3, k: '', data: { id: 'chat-1' } })));
  const long = readsDuring(t, () => files.readTrashHead(f));
  assert.deepEqual(long.result, { at: 9, by: 'p1:tab-' + 'b'.repeat(20000), rec: { rev: 3, by: 'p0:', wid: '', k: '', hist: [], shas: [] } });
  assert.deepEqual(long.whole, [f], 'read whole once the first bytes did not tell');
  fs.writeFileSync(f, '{"rec":{"rev":3,"k":"s","data":{"id":"chat-1"}},"by":"p1:tab-1","at":11}');
  assert.deepEqual(files.readTrashHead(f), { at: 11, by: 'p1:tab-1', rec: { rev: 3, by: 'p0:', wid: '', k: 's', hist: [], shas: [] } }, 'in another order: read whole');
});

test('readTrash reads a trash entry whole: who deleted it, when, and the head of its record with its data as the text it is (never parsed); k as 3.1 says for a record of the version before', t => {
  const { dir, files } = setup(t), f = path.join(dir, 'trash', 'chat-1@3.json');
  const dataText = '{ "id" : "chat-1", "n": 1.50, "t": "h\\u00e9 € 🌍 \\"}\\" ]" }';
  files.writeTextDurable(f, trashText(1700000000200, 'p1:tab-1', `{"rev":3,"by":"p1:tab-2","wid":"","k":"","hist":[[1,""]],"shas":["0123456789abcdef"],"at":2,"data":${dataText}}`));
  assert.deepEqual(files.readTrash(f), { at: 1700000000200, by: 'p1:tab-1', rec: { rev: 3, by: 'p1:tab-2', wid: '', k: '', hist: [[1, '']], shas: ['0123456789abcdef'], at: 2, text: dataText } });
  files.writeTextDurable(f, trashText(5, 'p1:tab-1', JSON.stringify({ rev: 3, data: { id: 'chat-1', updatedAt: 1, enc: 'c2VhbGVk' } })));
  assert.deepEqual(files.readTrash(f).rec, { rev: 3, by: 'p0:', wid: '', k: '', hist: [], shas: [], text: '{"id":"chat-1","updatedAt":1,"enc":"c2VhbGVk"}' }, 'sealed by today\'s page without k: k is kOf(data, \'\')');
});

test('readTrash and readTrashHead give null for what is no trash entry: no file, no object, no record in it, a record without data, a file cut off (readTrash), text after it', t => {
  const { dir, files } = setup(t), f = path.join(dir, 'trash', 'x@1.json');
  assert.equal(files.readTrash(f), null); assert.equal(files.readTrashHead(f), null);
  fs.mkdirSync(path.dirname(f));
  for (const text of ['', 'null', '[1]', '{"at":1,"by":"x"}', '{"at":1,"by":"x","rec":5}', '{"at":1,"by":"x","rec":{"rev":1}}', '{"at":1,"by":"x","rec":{"rev":1,"data":{}}}x',
    '{"at":1,"by":"x","rec":{"rev":1,"data":{"a":"b"', '{at:1,"rec":{"rev":1,"data":{}}}']) {
    fs.writeFileSync(f, text);
    assert.equal(files.readTrash(f), null, text);
  }
  for (const text of ['', 'null', '[1]', '{"at":1,"by":"x"}', '{"at":1,"by":"x","rec":5}', '{"at":1,"by":"x","rec":{"rev":1}}', '{at:1,"rec":{"rev":1,"data":{}}}']) {
    fs.writeFileSync(f, text);
    assert.equal(files.readTrashHead(f), null, text);
  }
  fs.writeFileSync(f, '{"at":"soon","by":7,"rec":{"rev":1,"k":"","data":{}}}');
  assert.deepEqual(files.readTrashHead(f), { at: null, by: '', rec: { rev: 1, by: 'p0:', wid: '', k: '', hist: [], shas: [] } }, 'a moment that is no number and a by that is no text');
});

/* ---- a read the disk refuses for one moment (EMFILE, EIO, ENOMEM) is no file that is not there ---- */
// Makes the next reads of file f (readFileSync, openSync, readdirSync) fail with code, as a disk that refuses for now.
function refuseOnce(t, f, code, n = 1) {
  const fail = () => Object.assign(new Error(`${code}: injected, ${f}`), { code });
  for (const m of ['readFileSync', 'openSync', 'readdirSync']) {
    const real = fs[m];
    t.mock.method(fs, m, (p, ...a) => { if (n > 0 && String(p) === f) { n--; throw fail(); } return real.call(fs, p, ...a); });
  }
}

test('the strict reads of the synced records: a file that is not there (or is no file) reads as not there, and a read the disk refuses throws, never null or empty', t => {
  const { dir, files } = setup(t), rec = path.join(dir, 'chats', 'chat-1.json'), idx = path.join(dir, 'index.json');
  files.writeJsonDurable(rec, { rev: 5, by: 'p1:tab-1', wid: '', k: '', hist: [], shas: ['0123456789abcdef'], at: 5, data: { id: 'chat-1' } });
  files.writeJsonDurable(idx, { rev: 5, chats: { 'chat-1': 5 }, deleted: { 'chat-2': 4 } });
  // not there, or no file: as before
  assert.equal(files.readJsonIfThere(path.join(dir, 'none.json')), undefined);
  assert.equal(files.readText(path.join(dir, 'none.json')), null); assert.equal(files.readText(dir), null, 'a folder is no record');
  assert.equal(files.readHead(path.join(dir, 'none.json')), null); assert.equal(files.readHeadStart(path.join(dir, 'none.json')), null);
  assert.deepEqual(files.namesStrict(path.join(dir, 'nothing-here')), []); assert.deepEqual(files.namesStrict(path.join(rec, 'x')), [], 'a path through a file holds nothing');
  // a text that is no JSON is no index: readJsonIfThere throws a SyntaxError (accounts.js puts such an index aside)
  fs.writeFileSync(path.join(dir, 'cut.json'), '{"rev":5,"chats":{');
  assert.throws(() => files.readJsonIfThere(path.join(dir, 'cut.json')), SyntaxError);
  // refused for one moment: thrown, and read once it lets go
  for (const [what, fn, f] of [['readJsonIfThere', () => files.readJsonIfThere(idx), idx], ['readText', () => files.readText(rec), rec], ['readHead', () => files.readHead(rec), rec],
    ['readHeadStart', () => files.readHeadStart(rec), rec], ['readTrashHead', () => files.readTrashHead(rec), rec], ['readProposalHead', () => files.readProposalHead(rec), rec],
    ['namesStrict', () => files.namesStrict(path.join(dir, 'chats')), path.join(dir, 'chats')]]) {
    for (const code of ['EMFILE', 'EIO', 'ENOMEM']) {
      refuseOnce(t, f, code);
      assert.throws(fn, e => e.code === code, `${what} on ${code}`);
      t.mock.restoreAll();
    }
  }
  assert.deepEqual(files.readJsonIfThere(idx).deleted, { 'chat-2': 4 });
  assert.deepEqual(files.namesStrict(path.join(dir, 'chats')), ['chat-1.json']);
  // the lenient ones stay as they were: what is no record of sync (meta, settings of tasks) is read as before
  refuseOnce(t, idx, 'EIO'); assert.equal(files.readJson(idx, 'nothing'), 'nothing'); t.mock.restoreAll();
  refuseOnce(t, path.join(dir, 'chats'), 'EIO'); assert.deepEqual(files.names(path.join(dir, 'chats')), []); t.mock.restoreAll();
});

test('readHeadStart reads the head of a record of Release 1 from its first 64 KB, without its data; a record of the version before (no shas or k in its head) or a head longer than that gives null', t => {
  const { dir, files } = setup(t), f = path.join(dir, 'chat-big.json');
  const head = { rev: 9, by: 'p1:tab-1', wid: 'w', k: 'salt-1', hist: [[8, '']], shas: ['0123456789abcdef', 'fedcba9876543210'], at: 9 };
  files.writeTextDurable(f, JSON.stringify({ ...head, data: bigChat('chat-big') }));
  const seen = readsDuring(t, () => files.readHeadStart(f));
  assert.deepEqual(seen.result, head); assert.ok(seen.bytes <= 65536, 'bytes read: ' + seen.bytes); assert.deepEqual(seen.whole, []);
  files.writeTextDurable(f, JSON.stringify({ rev: 4, size: 9, data: { id: 'chat-big' } }));
  assert.equal(files.readHeadStart(f), null, 'today\'s format: its k is in its data');
  files.writeTextDurable(f, JSON.stringify({ ...head, hist: Array.from({ length: 5000 }, (_, i) => [i, 'x'.repeat(20)]), data: {} }));
  assert.equal(files.readHeadStart(f), null, 'a head longer than 64 KB');
  files.writeTextDurable(f, JSON.stringify({ ...head, text: 'not the data', data: { id: 'x' } }));
  assert.equal(files.readHeadStart(f).text, undefined, 'text is where the data goes: never a stored key');
});

test('readProposalHead reads a proposal\'s head from its first 16 KB, without its data; a delete (no data) is read whole; what is no object gives null', t => {
  const { dir, files } = setup(t), f = path.join(dir, 'legacy', '0001700000000-000000.json');
  const head = { pid: '0001700000000-000000', kind: 'chat', id: 'chat-big', by: 'p0:0123456789ab', at: 1, k: '', sha: '0123456789abcdef', size: 3e6 };
  files.writeTextDurable(f, JSON.stringify({ ...head, data: bigChat('chat-big') }));
  const seen = readsDuring(t, () => files.readProposalHead(f));
  assert.deepEqual(seen.result, head); assert.ok(seen.bytes <= 16384, 'bytes read: ' + seen.bytes); assert.deepEqual(seen.whole, []);
  const del = { pid: 'p', kind: 'del', id: 'chat-1', by: 'p0:x', at: 1, k: '', sha: 'chat-1', size: 0 };
  files.writeTextDurable(f, JSON.stringify(del)); assert.deepEqual(files.readProposalHead(f), del);
  files.writeTextDurable(f, '[1,2]'); assert.equal(files.readProposalHead(f), null);
  files.writeTextDurable(f, '{"pid":'); assert.equal(files.readProposalHead(f), null);
  assert.equal(files.readProposalHead(path.join(dir, 'none.json')), null);
});

// A write the disk refuses halfway (ENOSPC, EIO, EDQUOT) leaves what it wrote in its temporary file: writeJson takes
// that file away, as the durable write does, and fails. Nothing else sweeps such a file (the folders of project files
// are no part of the repair), so without this it would take its room for good. The disk is played by fs.writeFileSync,
// which writes the first half of the bytes and then throws, as a full disk does.
test('a write the disk refuses halfway fails and leaves no temporary file, and the old record stays', t => {
  const { dir, files } = setup(t), f = path.join(dir, 'tasks.json');
  files.writeJson(f, { v: 1 });
  const real = fs.writeFileSync;
  t.mock.method(fs, 'writeFileSync', (file, data, opts) => {
    const bytes = Buffer.from(String(data));
    real(file, bytes.subarray(0, bytes.length >> 1), opts);
    throw Object.assign(new Error('ENOSPC: no space left on device, write'), { code: 'ENOSPC' });
  });
  assert.throws(() => files.writeJson(f, { v: 2, text: 'y'.repeat(5000) }), { code: 'ENOSPC' });
  t.mock.restoreAll();
  assert.deepEqual(fs.readdirSync(dir), ['tasks.json'], 'no *.tmp');
  assert.deepEqual(files.readJson(f, null), { v: 1 });
});
