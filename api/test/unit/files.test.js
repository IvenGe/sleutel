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
