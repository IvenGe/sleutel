'use strict';
// The export of ChatGPT or Claude.ai as Import reads it (web/app/core/import-other.js readOtherExport), checked without
// a browser. The two files under test/fixtures/import are made up by hand in the shapes those exports have.
//   node --test test/unit/import-other.test.js
const test = require('node:test'), assert = require('node:assert');
const fs = require('fs'), path = require('path'), { pathToFileURL } = require('url');

const FILE = path.join(__dirname, '..', '..', 'web', 'app', 'core', 'import-other.js');
const FIX = path.join(__dirname, '..', 'fixtures', 'import');
const load = () => import(pathToFileURL(FILE));
const fixture = name => JSON.parse(fs.readFileSync(path.join(FIX, name), 'utf8'));
const CHAT_ID = /^[A-Za-z0-9_-]{4,64}$/;                  // the ids the sync takes (api/lib/ids.js)
const said = c => c.messages.map(m => [m.role, m.content.map(b => b.type === 'text' ? b.text : b.type).join('|')]);

test('the module needs no page: it reads, and touches nothing of the screen or the storage', async () => {
  const src = fs.readFileSync(FILE, 'utf8');
  assert.doesNotMatch(src, /(?<!['"])\b(document|window|localStorage|fetch)\b(?!['"])/);
  assert.deepStrictEqual(Object.keys(await load()).sort(), ['readOtherExport']);
});

test('a ChatGPT export: each conversation a chat, the branch that was shown, without what ChatGPT hid', async () => {
  const { readOtherExport } = await load();
  const got = readOtherExport(fixture('chatgpt-conversations.json'));
  assert.strictEqual(got.from, 'chatgpt');
  assert.deepStrictEqual(got.skipped, { chats: 0, messages: 0 });
  assert.strictEqual(got.pictures, 1, 'the picture of the second conversation is counted, not imported');
  assert.deepStrictEqual(got.chats.map(c => c.id), ['chatgpt-6a1f0c2e-1111-4a00-8000-00000000c0a1', 'chatgpt-6a1f0c2e-2222-4a00-8000-00000000c0a2', 'chatgpt-6a1f0c2e-3333-4a00-8000-00000000c0a3']);
  assert.ok(got.chats.every(c => CHAT_ID.test(c.id)));
  assert.deepStrictEqual(got.chats.map(c => c.title), ['Spring trip', 'What is in this picture', 'A haiku about rain']);
  assert.ok(got.chats.every(c => JSON.stringify(c.labels) === '["chatgpt"]' && c.pinned === false));
  // The edited question is the one on the branch from current_node up: the first question and its answer are left.
  assert.deepStrictEqual(said(got.chats[0]), [
    ['user', 'Where should we go in spring, near the sea?'], ['assistant', 'Try the coast.\nThe dunes are quiet in April.'],
    ['user', 'And in autumn?'], ['assistant', 'The lakes in the hills.']]);
  // The hidden system message and the picture are left out; the text of the question stays.
  assert.deepStrictEqual(said(got.chats[1]), [['user', 'What is in this picture?'], ['assistant', 'A cat asleep on a chair.']]);
  // The empty answer is left out, the one after it stays.
  assert.deepStrictEqual(said(got.chats[2]), [['user', 'Write a haiku about rain.'], ['assistant', 'Soft rain on the roof\nthe kettle starts to murmur\nsomeone reads aloud']]);
  // The times of the file, in milliseconds; a message gets no model, time or cost.
  assert.deepStrictEqual(got.chats.map(c => [c.createdAt, c.updatedAt]), [[1767000000500, 1767003600250], [1767100000000, 1767100300000], [1767200000000, 1767200060000]]);
  for (const c of got.chats) for (const m of c.messages) assert.deepStrictEqual(Object.keys(m).sort(), ['content', 'role']);
});

test('a Claude.ai export: each conversation a chat, text blocks joined, the names of attached files as the last line', async () => {
  const { readOtherExport } = await load();
  const got = readOtherExport(fixture('claude-conversations.json'));
  assert.strictEqual(got.from, 'claude');
  assert.deepStrictEqual(got.skipped, { chats: 0, messages: 0 });
  assert.deepStrictEqual(got.chats.map(c => c.id), ['claude-0b7e5a10-1111-4c00-8000-0000000000c1', 'claude-0b7e5a10-2222-4c00-8000-0000000000c2']);
  assert.ok(got.chats.every(c => CHAT_ID.test(c.id) && JSON.stringify(c.labels) === '["claude-ai"]'));
  assert.deepStrictEqual(got.chats.map(c => c.title), ['Soup for four', 'Notes on the report']);
  assert.deepStrictEqual(said(got.chats[0]), [['user', 'A soup for four people?'], ['assistant', 'Lentil soup with carrots.\n\nIt takes about forty minutes.']]);
  const [ask, answer] = said(got.chats[1]);
  assert.deepStrictEqual(ask[1].split('\n').pop(), 'Attached: report.pdf');
  assert.ok(ask[1].startsWith('What does the report say about the budget?'));
  assert.ok(!ask[1].includes('made up for this test'), 'what the file held is not imported');
  assert.deepStrictEqual(answer, ['assistant', 'It says the garden budget grows a little.'], 'a message without content blocks keeps its text');
  assert.deepStrictEqual(got.chats.map(c => [c.createdAt, c.updatedAt]), [[Date.parse('2026-12-01T10:00:00Z'), Date.parse('2026-12-01T10:05:30.250Z')], [Date.parse('2026-12-02T08:00:00Z'), Date.parse('2026-12-02T08:20:00Z')]]);
});

test('a file that is neither gives null: a Sleutel export, a list of numbers, an empty list, {} and null', async () => {
  const { readOtherExport } = await load();
  const sleutel = { app: 'sleutel', version: 2, chats: [{ id: 'c-one', title: 'One', updatedAt: 1, messages: [{ role: 'user', content: [{ type: 'text', text: 'hi' }] }] }] };
  for (const j of [sleutel, sleutel.chats, [1, 2, 3], [], {}, null, undefined, 'not json', '[{"mapping": 5}]']) assert.strictEqual(readOtherExport(j), null, JSON.stringify(j));
  assert.strictEqual(readOtherExport(JSON.stringify(fixture('claude-conversations.json'))).chats.length, 2, 'the text of the file is read as well');
});

test('an id the sync would refuse becomes a safe one, the same every time; a second conversation with the same id is one chat', async () => {
  const { readOtherExport } = await load();
  const conv = id => ({ id, title: 'Odd id', create_time: 1, update_time: 2, current_node: 'x', mapping: { x: { id: 'x', parent: null, children: [],
    message: { author: { role: 'user' }, content: { content_type: 'text', parts: ['hello'] }, recipient: 'all' } } } });
  const odd = ['a b/../c', 'x'.repeat(80), 'ab', 'é-accent'];
  const one = readOtherExport(odd.map(conv)), two = readOtherExport(odd.map(conv));
  assert.strictEqual(one.chats.length, 4);
  assert.ok(one.chats.every(c => CHAT_ID.test(c.id) && c.id.startsWith('chatgpt-')), one.chats.map(c => c.id).join());
  assert.deepStrictEqual(one.chats.map(c => c.id), two.chats.map(c => c.id));
  assert.strictEqual(new Set(one.chats.map(c => c.id)).size, 4);
  assert.strictEqual(readOtherExport([conv('same-id-1'), conv('same-id-1')]).chats.length, 1);
  const claude = uuid => ({ uuid, name: '', chat_messages: [{ sender: 'human', text: 'hi' }] });
  const c = readOtherExport([claude('with space'), claude('with space')]);
  assert.deepStrictEqual([c.chats.length, CHAT_ID.test(c.chats[0].id), c.chats[0].id.startsWith('claude-'), c.chats[0].title], [1, true, true, 'Imported chat']);
});

test('what cannot be read is counted: a conversation with no message to read is a chat left out, an unreadable message a message', async () => {
  const { readOtherExport } = await load();
  const node = (id, parent, message) => ({ id, parent, children: [], message });
  const text = (role, t) => ({ author: { role }, content: { content_type: 'text', parts: [t] }, recipient: 'all' });
  const chatgpt = readOtherExport([
    { id: 'conv-good', title: 'Good', current_node: 'g2', mapping: { g1: node('g1', null, text('user', 'hi')), g2: node('g2', 'g1', { author: { role: 'assistant' }, content: { content_type: 'code', text: 'x' }, recipient: 'all' }) } },
    { id: 'conv-bad', title: 'Bad', current_node: 'b1', mapping: { b1: node('b1', null, { author: { role: 'user' }, content: { content_type: 'code', text: 'print(1)' }, recipient: 'all' }) } },
    { id: 'conv-broken', title: 'Broken', mapping: 'not a mapping' },
    5,
  ]);
  assert.deepStrictEqual([chatgpt.chats.map(c => c.id), chatgpt.skipped], [['chatgpt-conv-good'], { chats: 3, messages: 1 }]);
  const claude = readOtherExport([
    { uuid: 'conv-claude-1', name: 'Fine', chat_messages: [{ sender: 'human', text: 'hi' }, { sender: 'robot', text: 'beep' }, null] },
    { uuid: 'conv-claude-2', name: 'Unreadable', chat_messages: [5, null] },
    { uuid: 'conv-claude-3', name: 'Never used', chat_messages: [] },
  ]);
  assert.deepStrictEqual([claude.chats.map(c => c.title), claude.skipped], [['Fine'], { chats: 1, messages: 2 }], 'a conversation that had no messages to begin with is no chat left out');
});

test('a branch that points back at itself, or a current node that is gone, still ends', async () => {
  const { readOtherExport } = await load();
  const msg = t => ({ author: { role: 'user' }, content: { content_type: 'text', parts: [t] }, recipient: 'all' });
  const loop = readOtherExport([{ id: 'conv-loop', title: 'Loop', current_node: 'a', mapping: { a: { id: 'a', parent: 'b', children: ['b'], message: msg('one') }, b: { id: 'b', parent: 'a', children: ['a'], message: msg('two') } } }]);
  assert.deepStrictEqual(said(loop.chats[0]), [['user', 'two'], ['user', 'one']]);
  const gone = readOtherExport([{ id: 'conv-gone', title: 'Gone', current_node: 'nowhere', mapping: { a: { id: 'a', parent: null, children: ['b'], message: msg('first') }, b: { id: 'b', parent: 'a', children: [], message: msg('last') } } }]);
  assert.deepStrictEqual(said(gone.chats[0]), [['user', 'first'], ['user', 'last']], 'without its current node the last leaf is read');
  const proto = readOtherExport([{ id: 'conv-proto', title: 'Proto', current_node: '__proto__', mapping: JSON.parse('{"__proto__": {"id": "__proto__", "parent": null, "children": [], "message": {"author": {"role": "user"}, "content": {"content_type": "text", "parts": ["kept"]}, "recipient": "all"}}}') }]);
  assert.deepStrictEqual(said(proto.chats[0]), [['user', 'kept']]);
});
