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
  assert.deepStrictEqual(Object.keys(await load()).sort(), ['againstHere', 'readOtherExport']);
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

// A question made of a picture or a file alone (ChatGPT keeps the names of attached files in metadata.attachments) was
// left out before, and the chat then began with the model's answer: the Messages API refuses such a list ('First message
// must be user'), so the chat could not be gone on with. The names stand as 'Attached: …', a picture without a name as
// 'Attached: a picture', and a conversation whose first question could not be read at all starts with a line that says so.
test('a question of a picture or a file alone keeps its place, and no chat starts with an answer', async () => {
  const { readOtherExport } = await load();
  const msg = (role, content, metadata = {}) => ({ author: { role }, content, recipient: 'all', metadata });
  const picture = { content_type: 'image_asset_pointer', asset_pointer: 'file-service://file-made-up-0002', width: 8, height: 8 };
  const conv = (id, title, list) => {
    const mapping = {}; let prev = null;
    list.forEach((m, i) => { const k = id + '-' + i; mapping[k] = { id: k, parent: prev, children: [], message: m }; if (prev) mapping[prev].children = [k]; prev = k; });
    return { id, title, create_time: 1, update_time: 2, mapping, current_node: prev };
  };
  const got = readOtherExport([
    conv('conv-plant', 'Photo of a plant', [msg('user', { content_type: 'multimodal_text', parts: [picture] }), msg('assistant', { content_type: 'text', parts: ['A fern that needs more light.'] })]),
    conv('conv-report', 'A report I sent', [
      msg('user', { content_type: 'text', parts: [''] }, { attachments: [{ id: 'file-1', name: 'report.pdf', mime_type: 'application/pdf' }] }),
      msg('assistant', { content_type: 'text', parts: ['It covers the garden budget.'] }),
      msg('user', { content_type: 'text', parts: ['What is the total?'] }, { attachments: [{ id: 'file-2', name: ' prices.xlsx ' }, { id: 'file-3', name: 'prices.xlsx' }, { id: 'file-4' }] }),
      msg('assistant', { content_type: 'text', parts: ['It is 420 in all.'] })]),
    conv('conv-two', 'Two photos', [msg('user', { content_type: 'multimodal_text', parts: [picture, picture, ''] }), msg('assistant', { content_type: 'text', parts: ['Two cats.'] })]),
    conv('conv-lost', 'Lost question', [msg('user', { content_type: 'tether_browsing_display', result: 'x' }), msg('assistant', { content_type: 'text', parts: ['An answer to it.'] })]),
  ]);
  assert.deepStrictEqual(got.chats.map(said), [
    [['user', 'Attached: a picture'], ['assistant', 'A fern that needs more light.']],
    [['user', 'Attached: report.pdf'], ['assistant', 'It covers the garden budget.'], ['user', 'What is the total?\n\nAttached: prices.xlsx'], ['assistant', 'It is 420 in all.']],
    [['user', 'Attached: 2 pictures'], ['assistant', 'Two cats.']],
    [['user', '(The first question of this conversation could not be imported.)'], ['assistant', 'An answer to it.']],
  ]);
  assert.strictEqual(got.pictures, 3);
  assert.deepStrictEqual(got.skipped, { chats: 0, messages: 1 }, 'the question that could not be read is counted');
  const claude = readOtherExport([{ uuid: 'conv-claude-answer-first', name: 'Answer first', chat_messages: [{ sender: 'assistant', text: 'Hello.' }, { sender: 'human', text: 'Hi.' }] }]);
  assert.deepStrictEqual(said(claude.chats[0]), [['user', '(The first question of this conversation could not be imported.)'], ['assistant', 'Hello.'], ['user', 'Hi.']]);
  for (const c of [...got.chats, ...claude.chats]) assert.strictEqual(c.messages[0].role, 'user');
});

// A conversation that had a name there keeps it here: titled, as a chat named by hand is, so that the first reply here
// does not ask a model for a new name (chat/send.js nameChat) with the imported question in it. 'Imported chat' stays
// unnamed, for the page to name.
test('a conversation with a name of its own keeps it (titled); one without is named by the page', async () => {
  const { readOtherExport } = await load();
  for (const file of ['chatgpt-conversations.json', 'claude-conversations.json']) {
    const got = readOtherExport(fixture(file));
    assert.ok(got.chats.length && got.chats.every(c => c.titled === true), file);
  }
  const nameless = readOtherExport([{ uuid: 'conv-nameless', name: '  ', chat_messages: [{ sender: 'human', text: 'hi' }] }]).chats[0];
  assert.deepStrictEqual([nameless.title, 'titled' in nameless], ['Imported chat', false]);
});

// The same conversation in a newer export, after more was said in it at ChatGPT or Claude.ai: the chat here from the
// import before gets the messages that came after (more), as long as it is as it was imported. One changed here since
// (a message of its own, an edit) stays as it is (changed); one that holds all the file has (the same, or gone on here)
// is the same. Messages are compared by their role and text.
test('againstHere: a newer export of a conversation imported before adds what came after, unless the chat was changed here', async () => {
  const { againstHere } = await load();
  const m = (role, text) => ({ role, content: [{ type: 'text', text }] });
  const v1 = { messages: [m('user', 'When do I plant beans?'), m('assistant', 'In May.')] };
  const v2 = { messages: [...v1.messages, m('user', 'And peas?'), m('assistant', 'In March.')] };
  // As imported: the two later messages come in.
  assert.deepStrictEqual(againstHere({ messages: v1.messages.map(x => ({ ...x, content: [...x.content] })) }, v2), { kind: 'more', more: v2.messages.slice(2) });
  // The same file again, or an older one: nothing to add.
  assert.deepStrictEqual(againstHere(v2, v2), { kind: 'same', more: [] });
  assert.deepStrictEqual(againstHere(v2, v1), { kind: 'same', more: [] });
  // Gone on here (a question of its own): everything of the file is here; with a newer file it was changed here.
  const onHere = { messages: [...v1.messages, m('user', 'And carrots?'), { ...m('assistant', 'In April.'), model: 'a-model', time: 5 }] };
  assert.deepStrictEqual(againstHere(onHere, v1), { kind: 'same', more: [] });
  assert.deepStrictEqual(againstHere(onHere, v2), { kind: 'changed', more: [] });
  // An answer edited here, or a text made of blocks other than text: changed, not 'same'.
  assert.deepStrictEqual(againstHere({ messages: [v1.messages[0], m('assistant', 'In late May.')] }, v2).kind, 'changed');
  assert.deepStrictEqual(againstHere({ messages: [v1.messages[0], { role: 'assistant', content: 'In May.' }] }, v2).kind, 'more', 'a text kept as a plain string reads as its text');
  assert.deepStrictEqual(againstHere({ messages: [] }, v1), { kind: 'more', more: v1.messages });
  assert.deepStrictEqual(againstHere({}, v1).kind, 'changed', 'a chat here without a list of messages is left alone');
});

// What Claude.ai made in an artifact and ChatGPT wrote in a canvas is part of the answer as it was shown: it comes in, in
// its place among the text of the answer, as a line with its title and a code block of its text. What the tools of the
// service did (a search, the analysis tool, their results) stays out and is not counted, as before.
const FENCE = '```';
test('a Claude.ai artifact comes in in its place as its title and a code block; an update as its changed part', async () => {
  const { readOtherExport } = await load();
  const code = 'def add(a, b):\n    return a + b';
  const answer = content => ({ uuid: 'conv-artifact', name: 'Adder', created_at: '2026-12-01T10:00:00Z', updated_at: '2026-12-01T10:05:00Z', chat_messages: [
    { sender: 'human', text: 'Write an add function', content: [{ type: 'text', text: 'Write an add function' }] },
    { sender: 'assistant', text: 'Here it is.\n\n```\nThis block is not supported on your current device yet.\n```\n\nCall add(1, 2).', content }] });
  const got = readOtherExport([answer([
    { type: 'text', text: 'Here it is.' },
    { type: 'tool_use', name: 'artifacts', input: { id: 'add', type: 'application/vnd.ant.code', language: 'python', title: 'add.py', command: 'create', content: code } },
    { type: 'tool_result', name: 'artifacts', content: [{ type: 'text', text: 'OK' }] },
    { type: 'text', text: 'Call add(1, 2).' }])]);
  assert.deepStrictEqual(said(got.chats[0])[1], ['assistant', `Here it is.\n\n**add.py**\n\n${FENCE}python\n${code}\n${FENCE}\n\nCall add(1, 2).`]);
  assert.deepStrictEqual(got.skipped, { chats: 0, messages: 0 });
  // An update is its changed part; a rewrite is the artifact whole; the language comes from its type where none is named.
  const more = readOtherExport([answer([
    { type: 'tool_use', name: 'artifacts', input: { id: 'add', command: 'update', title: 'add.py', old_str: 'a + b', new_str: 'return a + b + 0' } },
    { type: 'tool_use', name: 'artifacts', input: { id: 'page', command: 'rewrite', type: 'text/html', content: '<p>Hello</p>' } },
    { type: 'tool_use', name: 'artifacts', input: { id: 'pic', command: 'create', type: 'image/svg+xml', title: 'Dot', content: '<svg></svg>' } },
    { type: 'tool_use', name: 'artifacts', input: { id: 'app', command: 'create', type: 'application/vnd.ant.react', title: 'App', content: 'export default () => null;' } },
    { type: 'tool_use', name: 'artifacts', input: { id: 'flow', command: 'create', type: 'application/vnd.ant.mermaid', title: 'Flow', content: 'graph TD; A-->B' } },
    { type: 'tool_use', name: 'artifacts', input: { id: 'doc', command: 'create', type: 'text/markdown', title: 'Notes', content: '# Notes' } }])]);
  assert.deepStrictEqual(said(more.chats[0])[1][1].split('\n\n'), [
    '**add.py** (changed part)', `${FENCE}\nreturn a + b + 0\n${FENCE}`,
    '**Artifact**', `${FENCE}html\n<p>Hello</p>\n${FENCE}`,
    '**Dot**', `${FENCE}svg\n<svg></svg>\n${FENCE}`,
    '**App**', `${FENCE}jsx\nexport default () => null;\n${FENCE}`,
    '**Flow**', `${FENCE}mermaid\ngraph TD; A-->B\n${FENCE}`,
    '**Notes**', `${FENCE}markdown\n# Notes\n${FENCE}`]);
  // A text that holds a fence of its own gets a longer one, so that the block holds the whole text.
  const inner = 'Write it so:\n```js\nx()\n```\nand so: ````';
  const fenced = readOtherExport([answer([{ type: 'tool_use', name: 'artifacts', input: { id: 'md', command: 'create', type: 'text/markdown', title: 'Readme', content: inner } }])]);
  assert.strictEqual(said(fenced.chats[0])[1][1], `**Readme**\n\n\`\`\`\`\`markdown\n${inner}\n\`\`\`\`\``);
  // Other tools (a search, the analysis tool) and their results add nothing and are not counted.
  const tools = readOtherExport([answer([
    { type: 'tool_use', name: 'web_search', input: { query: 'add function' } }, { type: 'tool_result', name: 'web_search', content: [{ type: 'text', text: 'results' }] },
    { type: 'tool_use', name: 'repl', input: { code: 'console.log(1)' } }, { type: 'text', text: 'Done.' }])]);
  assert.deepStrictEqual([said(tools.chats[0])[1], tools.skipped], [['assistant', 'Done.'], { chats: 0, messages: 0 }]);
});

test('a ChatGPT canvas comes in as its name and a code block; a rewrite and a changed part as such; one that cannot be read is counted', async () => {
  const { readOtherExport } = await load();
  const letter = 'Dear neighbour, the hedge between our gardens has grown over the path.';
  const conv = (id, list) => {
    const mapping = {}; let prev = null;
    list.forEach(([role, recipient, content], i) => { const k = `${id}-${i}`; mapping[k] = { id: k, parent: prev, children: [], message: { author: { role }, recipient, content } }; if (prev) mapping[prev].children = [k]; prev = k; });
    return { id, title: 'Letter', create_time: 1764583200, update_time: 1764583300, mapping, current_node: prev };
  };
  const code = json => ({ content_type: 'code', language: 'json', text: JSON.stringify(json) });
  const text = t => ({ content_type: 'text', parts: [t] });
  const got = readOtherExport([conv('conv-canvas', [
    ['user', 'all', text('Write a letter to my neighbour about the hedge')],
    ['assistant', 'canmore.create_textdoc', code({ name: 'Letter', type: 'document', content: letter })],
    ['tool', 'all', text('Successfully created text document')],
    ['assistant', 'all', text('I drafted the letter in the canvas.')],
    ['user', 'all', text('Make it shorter.')],
    ['assistant', 'canmore.update_textdoc', code({ updates: [{ pattern: '.*', multiple: false, replacement: 'Dear neighbour, please trim the hedge.' }] })],
    ['assistant', 'canmore.update_textdoc', code({ updates: [{ pattern: 'please', replacement: 'kindly' }, { pattern: '(?s)^.*$', replacement: 'All of it anew.' }] })],
    ['assistant', 'canmore.create_textdoc', text(JSON.stringify({ name: 'add', type: 'code/python', content: 'print(1 + 2)' }))],
    ['assistant', 'browser', code({ query: 'hedge law' })],
    ['assistant', 'all', text('Both are in the canvas.')]])]);
  assert.deepStrictEqual(said(got.chats[0]), [
    ['user', 'Write a letter to my neighbour about the hedge'],
    ['assistant', `**Letter**\n\n${FENCE}\n${letter}\n${FENCE}`],
    ['assistant', 'I drafted the letter in the canvas.'],
    ['user', 'Make it shorter.'],
    ['assistant', `**Letter** (rewritten)\n\n${FENCE}\nDear neighbour, please trim the hedge.\n${FENCE}`],
    ['assistant', `**Letter** (changed part)\n\n${FENCE}\nkindly\n${FENCE}\n\n**Letter** (rewritten)\n\n${FENCE}\nAll of it anew.\n${FENCE}`],
    ['assistant', `**add**\n\n${FENCE}python\nprint(1 + 2)\n${FENCE}`],
    ['assistant', 'Both are in the canvas.']]);
  assert.deepStrictEqual(got.skipped, { chats: 0, messages: 0 }, 'the message to the browser tool adds nothing and counts nothing');
  // A canvas whose JSON does not parse is a message that could not be read; an update before any canvas is named 'Canvas'.
  const broken = readOtherExport([conv('conv-canvas-broken', [
    ['user', 'all', text('Draft it')],
    ['assistant', 'canmore.update_textdoc', code({ updates: [{ pattern: 'x', replacement: 'y' }] })],
    ['assistant', 'canmore.create_textdoc', { content_type: 'code', text: '{"name": "Letter", "content": "cut off' }],
    ['assistant', 'all', text('Done.')]])]);
  assert.deepStrictEqual(said(broken.chats[0]), [['user', 'Draft it'], ['assistant', `**Canvas** (changed part)\n\n${FENCE}\ny\n${FENCE}`], ['assistant', 'Done.']]);
  assert.deepStrictEqual(broken.skipped, { chats: 0, messages: 1 });
});

// A chat imported before artifacts and canvases came in holds the text of its answers without them, and no message for a
// canvas. It is still the same conversation: the same file again adds nothing and does not say it was changed here, a
// newer file adds what was said since, and a chat changed here since is still left as it is.
test('againstHere: a chat imported before artifacts and canvases came in is the same conversation, and a newer file adds what came after', async () => {
  const { readOtherExport, againstHere } = await load();
  const m = (role, text) => ({ role, content: [{ type: 'text', text }] });
  // Claude.ai: an answer with an artifact between its two texts, and one that was an artifact alone.
  const claude = extra => [{ uuid: 'conv-before', name: 'Adder', created_at: '2026-12-01T10:00:00Z', updated_at: '2026-12-01T10:05:00Z', chat_messages: [
    { sender: 'human', text: 'Write an add function', content: [{ type: 'text', text: 'Write an add function' }] },
    { sender: 'assistant', text: 'x', content: [{ type: 'text', text: 'Here it is.' },
      { type: 'tool_use', name: 'artifacts', input: { id: 'add', type: 'application/vnd.ant.code', language: 'python', title: 'add.py', command: 'create', content: 'def add(a, b):\n    return a + b' } },
      { type: 'tool_result', name: 'artifacts', content: [{ type: 'text', text: 'OK' }] }, { type: 'text', text: 'Call add(1, 2).' }] },
    { sender: 'human', text: 'Now subtract', content: [{ type: 'text', text: 'Now subtract' }] },
    { sender: 'assistant', text: '', content: [{ type: 'tool_use', name: 'artifacts', input: { id: 'sub', command: 'create', type: 'application/vnd.ant.code', title: 'sub.py', content: 'def sub(a, b):\n    return a - b' } }] },
    { sender: 'human', text: 'Thanks', content: [{ type: 'text', text: 'Thanks' }] },
    { sender: 'assistant', text: 'Glad to help.', content: [{ type: 'text', text: 'Glad to help.' }] },
    ...extra] }];
  // As such an import made it: the answer without its artifact, and the answer that was an artifact alone left out.
  const claudeThen = () => ({ messages: [m('user', 'Write an add function'), m('assistant', 'Here it is.\n\nCall add(1, 2).'), m('user', 'Now subtract'), m('user', 'Thanks'), m('assistant', 'Glad to help.')] });
  const later = [{ sender: 'human', content: [{ type: 'text', text: 'And times?' }] }, { sender: 'assistant', content: [{ type: 'text', text: 'a * b' }] }];
  assert.deepStrictEqual(againstHere(claudeThen(), readOtherExport(claude([])).chats[0]), { kind: 'same', more: [] }, 'the same Claude.ai file again');
  const newer = readOtherExport(claude(later)).chats[0];
  assert.deepStrictEqual(againstHere(claudeThen(), newer), { kind: 'more', more: newer.messages.slice(6) }, 'a newer Claude.ai file adds what was said since');
  assert.deepStrictEqual(newer.messages.slice(6).map(x => x.content[0].text), ['And times?', 'a * b']);
  // An answer of an artifact alone at the end of the file cannot be told from one said since: it comes in.
  const last = readOtherExport(claude([{ sender: 'human', content: [{ type: 'text', text: 'And divide?' }] },
    { sender: 'assistant', content: [{ type: 'tool_use', name: 'artifacts', input: { id: 'div', command: 'create', title: 'div.py', content: 'a / b' } }] }])).chats[0];
  assert.deepStrictEqual(againstHere({ messages: [...claudeThen().messages, m('user', 'And divide?')] }, last), { kind: 'more', more: last.messages.slice(7) });
  const edited = claudeThen(); edited.messages[1] = m('assistant', 'Here it is, changed here.');
  assert.deepStrictEqual(againstHere(edited, newer).kind, 'changed', 'an answer edited here is still a change');
  // ChatGPT: the canvases were left out, the rest came in.
  const mapping = {}, list = [['user', 'all', 'Write a letter'], ['assistant', 'canmore.create_textdoc', JSON.stringify({ name: 'Letter', type: 'document', content: 'Dear neighbour' })],
    ['tool', 'all', 'ok'], ['assistant', 'all', 'I drafted the letter in the canvas.'], ['user', 'all', 'Shorter'],
    ['assistant', 'canmore.update_textdoc', JSON.stringify({ updates: [{ pattern: '.*', replacement: 'Dear you' }] })], ['assistant', 'all', 'Done.'], ['user', 'all', 'Thanks'], ['assistant', 'all', 'You are welcome.']];
  list.forEach(([role, recipient, t], i) => { mapping['n' + i] = { id: 'n' + i, parent: i ? 'n' + (i - 1) : null, children: i < list.length - 1 ? ['n' + (i + 1)] : [], message: { author: { role }, recipient, content: { content_type: 'text', parts: [t] } } }; });
  const gpt = last => [{ id: 'conv-gpt-before', title: 'Letter', create_time: 1764583200, update_time: 1764583300, mapping, current_node: 'n' + last }];
  const gptThen = () => ({ messages: [m('user', 'Write a letter'), m('assistant', 'I drafted the letter in the canvas.'), m('user', 'Shorter'), m('assistant', 'Done.')] });
  assert.deepStrictEqual(againstHere(gptThen(), readOtherExport(gpt(6)).chats[0]), { kind: 'same', more: [] }, 'the same ChatGPT file again');
  const gptNewer = readOtherExport(gpt(8)).chats[0];
  assert.deepStrictEqual(againstHere(gptThen(), gptNewer), { kind: 'more', more: gptNewer.messages.slice(6) }, 'a newer ChatGPT file adds what was said since');
  assert.deepStrictEqual(gptNewer.messages.slice(6).map(x => x.content[0].text), ['Thanks', 'You are welcome.']);
  const gone = gptThen(); gone.messages.push(m('user', 'A question of my own'));
  assert.deepStrictEqual(againstHere(gone, gptNewer).kind, 'changed', 'a question asked here is still a change');
  // A chat imported with the artifacts and canvases is compared as it is.
  const now = readOtherExport(gpt(6)).chats[0];
  assert.deepStrictEqual(againstHere({ messages: now.messages.slice() }, gptNewer), { kind: 'more', more: gptNewer.messages.slice(6) });
  assert.deepStrictEqual(againstHere({ messages: now.messages.slice() }, readOtherExport(gpt(6)).chats[0]), { kind: 'same', more: [] });
});

// IMPROVE5 n4 (note 27): an update of a Claude.ai artifact often names no title of its own, and then came in as
// '**Artifact** (changed part)' (seen by the check of the person of IMPROVE4 step 2). It now takes the title of the last
// artifact of the same id created or rewritten before it in that conversation, else Artifact as before. A chat imported
// with the old name is still the same conversation: the same file adds nothing and a newer one what came after.
test('an update of a Claude.ai artifact takes the title of the artifact it changes; a chat imported with Artifact still takes what came after', async () => {
  const { readOtherExport, againstHere } = await load();
  const use = input => ({ type: 'tool_use', name: 'artifacts', input });
  const ask = text => ({ sender: 'human', text, content: [{ type: 'text', text }] });
  const conv = (uuid, msgs) => ({ uuid, name: 'Adder', created_at: '2026-12-01T10:00:00Z', updated_at: '2026-12-01T10:05:00Z', chat_messages: msgs });
  const MSGS = [ask('Write an add function'),
    { sender: 'assistant', text: 'x', content: [use({ id: 'add', type: 'application/vnd.ant.code', language: 'python', title: 'add.py', command: 'create', content: 'def add(a, b):\n    return a + b' })] },
    ask('Make it safer'),
    { sender: 'assistant', text: 'x', content: [{ type: 'text', text: 'Changed.' }, use({ id: 'add', command: 'update', old_str: 'a + b', new_str: 'int(a) + int(b)' })] },
    ask('And a page'),
    { sender: 'assistant', text: 'x', content: [use({ id: 'ghost', command: 'update', old_str: 'x', new_str: '<p>Hi</p>' })] }];
  const got = readOtherExport([conv('conv-titles', MSGS)]).chats[0];
  assert.deepStrictEqual(said(got).slice(3).map(([, t]) => t), [
    `Changed.\n\n**add.py** (changed part)\n\n${FENCE}\nint(a) + int(b)\n${FENCE}`, 'And a page',
    `**Artifact** (changed part)\n\n${FENCE}\n<p>Hi</p>\n${FENCE}`], 'the title of the artifact it changes; Artifact for an id never created');
  // The last one created or rewritten before it counts (a rewrite that names no title leaves the one it had, and is named
  // after it too: changed on purpose in the fix round of this step, where the check of the person found an untitled
  // rewrite come in as Artifact between updates named after the artifact); an update's own title is kept; another
  // conversation has titles of its own.
  const two = readOtherExport([conv('conv-rewrite', [ask('Go'), { sender: 'assistant', text: 'x', content: [
    use({ id: 'add', command: 'create', title: 'add.py', content: 'a' }), use({ id: 'add', command: 'rewrite', title: 'sum.py', content: 'b' }),
    use({ id: 'add', command: 'update', new_str: 'c' }), use({ id: 'add', command: 'update', title: 'plus.py', new_str: 'd' }),
    use({ id: 'add', command: 'rewrite', content: 'f' }), use({ id: 'add', command: 'update', new_str: 'g' })] }]),
  conv('conv-other', [ask('Go on'), { sender: 'assistant', text: 'x', content: [use({ id: 'add', command: 'update', new_str: 'e' })] }])]).chats;
  assert.deepStrictEqual(said(two[0])[1][1].split('\n\n').filter(l => l.startsWith('**')),
    ['**add.py**', '**sum.py**', '**sum.py** (changed part)', '**plus.py** (changed part)', '**sum.py**', '**sum.py** (changed part)']);
  assert.deepStrictEqual(said(two[1])[1][1].split('\n\n')[0], '**Artifact** (changed part)');
  // As the import of IMPROVE4 made that conversation, with every untitled update and rewrite named Artifact: the same file
  // again adds nothing.
  const heads4 = ['**add.py**', '**sum.py**', '**Artifact** (changed part)', '**plus.py** (changed part)', '**Artifact**', '**Artifact** (changed part)'];
  let k = 0;
  const was4 = said(two[0])[1][1].split('\n\n').map(l => (l.startsWith('**') ? heads4[k++] : l)).join('\n\n');
  assert.equal(k, 6);
  const then4 = { messages: [two[0].messages[0], { role: 'assistant', content: [{ type: 'text', text: was4 }] }] };
  assert.deepStrictEqual(againstHere(then4, two[0]), { kind: 'same', more: [] }, 'the IMPROVE4 copy with an untitled rewrite is the same conversation');
  // As the import of IMPROVE4 made it: every update named Artifact.
  const then = { messages: got.messages.map(x => ({ role: x.role, content: [{ type: 'text', text: x.content[0].text.replace('**add.py** (changed part)', '**Artifact** (changed part)') }] })) };
  assert.notDeepStrictEqual(then.messages[3], got.messages[3]);
  assert.deepStrictEqual(againstHere(then, readOtherExport([conv('conv-titles', MSGS)]).chats[0]), { kind: 'same', more: [] }, 'the same file again');
  const newer = readOtherExport([conv('conv-titles', [...MSGS, ask('Thanks'), { sender: 'assistant', text: 'x', content: [{ type: 'text', text: 'Glad to help.' }] }])]).chats[0];
  assert.deepStrictEqual(againstHere(then, newer), { kind: 'more', more: newer.messages.slice(6) }, 'a newer file adds what came after');
  const edited = { messages: then.messages.slice() }; edited.messages[3] = { role: 'assistant', content: [{ type: 'text', text: 'Changed here.' }] };
  assert.deepStrictEqual(againstHere(edited, newer).kind, 'changed', 'an answer changed here is still a change');
});
