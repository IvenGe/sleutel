'use strict';
// The fixed facts about a sandbox (lib/sandbox.js) and what the runner remembers about sandboxes (lib/notes.js).
// The names matter most: a sandbox and its workspace on disk are found again by their name, so a name that came
// out differently after an upgrade would leave every stored workspace behind.
const test = require('node:test');
const assert = require('node:assert/strict');
const sandbox = require('../../lib/sandbox');
const createNotes = require('../../lib/notes');

const { BOX, boxName, nameOf, volBox } = sandbox, ANN = 'aaaaaaaa1111';

test('a sandbox is called what it has always been called', () => {
  assert.equal(boxName(ANN, { id: 'default', scope: 'chat' }, 'chat-1'), 'sbx-da5317fabd500b35040d');
  assert.equal(boxName(ANN, { id: 'proj', scope: 'shared' }, 'chat-1'), 'sbx-5ea95521bdcfacbedeb3');
  assert.equal(boxName(ANN, { id: 'proj' }, 'chat-2'), 'sbx-669b2b8f4b8d124a880b');
});

test('the name is one per user, environment and chat; all chats of a shared environment have the same one', () => {
  const chat = { id: 'work', scope: 'chat' }, shared = { id: 'work', scope: 'shared' };
  const names = [boxName(ANN, chat, 'chat-1'), boxName(ANN, chat, 'chat-2'), boxName(ANN, { id: 'other', scope: 'chat' }, 'chat-1'), boxName('bbbbbbbb2222', chat, 'chat-1'),
    boxName(ANN, shared, 'chat-1'), boxName('bbbbbbbb2222', shared, 'chat-1'), boxName(ANN, chat, '@shared')];
  assert.equal(new Set(names).size, names.length - 1);
  assert.equal(boxName(ANN, shared, 'chat-1'), boxName(ANN, shared, 'chat-2'));
  for (const n of names) assert.match(n, BOX);
});

// Kept from the runner as it was: a chat that is called "@shared" would get the sandbox of the shared environment
// with the same id. A chat cannot be called that: the name of a chat has no @ in it (routes.js).
test('a chat that could be called "@shared" would share the name of the shared environment', () => {
  assert.equal(boxName(ANN, { id: 'work', scope: 'chat' }, '@shared'), boxName(ANN, { id: 'work', scope: 'shared' }, 'chat-1'));
});

test('what counts as the name of a sandbox', () => {
  for (const name of ['sbx-0123456789abcdef0123', 'sbx-' + 'f'.repeat(20)]) assert.ok(BOX.test(name), name);
  for (const name of ['sbx-0123456789abcdef012', 'sbx-0123456789abcdef01234', 'sbx-0123456789ABCDEF0123', 'box-0123456789abcdef0123', ' sbx-0123456789abcdef0123', 'sbx-0123456789abcdef0123\n', 'sbx-build-0123456789abcdef', ''])
    assert.equal(BOX.test(name), false, JSON.stringify(name));
});

test('the name of a container as Docker lists it, and the sandbox a volume of a workspace belongs to', () => {
  assert.equal(nameOf({ Names: ['/sbx-0123456789abcdef0123'] }), 'sbx-0123456789abcdef0123');
  assert.deepEqual(sandbox.VOLS.map(s => volBox({ Name: `sbx-0123456789abcdef0123-${s}` })), ['sbx-0123456789abcdef0123', 'sbx-0123456789abcdef0123']);
  assert.deepEqual(sandbox.VOLS, ['ws', 'home']);
  assert.equal(volBox({ Name: 'something-else' }), 'something-else');
});

test('who works in a sandbox, what every program in it sees, and where the runner keeps its own files', () => {
  const { USER, MAX_OUT, BASE_ENV, TMP, KEEP, DISK_TMP, BUILT } = sandbox;
  assert.deepEqual({ USER, MAX_OUT, BASE_ENV, TMP, KEEP, DISK_TMP, BUILT }, { USER: '1000:1000', MAX_OUT: 524288, BASE_ENV: ['HOME=/home/sandbox', 'LANG=C.UTF-8', 'PYTHONUNBUFFERED=1', 'PIP_USER=1', 'MPLBACKEND=Agg'],
    TMP: '/tmp/.sleutel', KEEP: '/home/sandbox/.sleutel', DISK_TMP: '/var/tmp', BUILT: 'sleutel-sandbox-built' });
});

test('a runner that just started remembers nothing, and no two runners share what they remember', () => {
  const notes = createNotes(), other = createNotes();
  assert.deepEqual(Object.keys(notes), ['lastUse', 'idleMin', 'started', 'usage', 'disks', 'making', 'replaced']);
  for (const [name, what] of Object.entries(notes)) { assert.equal(what.size, 0, name); assert.notEqual(what, other[name], name); }
  assert.ok(notes.making instanceof Set);
  for (const name of ['lastUse', 'idleMin', 'started', 'usage', 'disks', 'replaced']) assert.ok(notes[name] instanceof Map, name);
});
