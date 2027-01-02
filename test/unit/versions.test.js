'use strict';
// The rules of versions (web/app/chat/versions.js), checked without a browser.
//   node --test test/unit/*.test.js
// A message that has versions carries `versions` (one tail of the conversation per version) and `vi` (the one shown).
const test = require('node:test'), assert = require('node:assert');
const path = require('path'), { pathToFileURL } = require('url');

const load = () => import(pathToFileURL(path.join(__dirname, '..', '..', 'web', 'app', 'chat', 'versions.js')));
const user = (text, extra) => ({ role: 'user', content: [{ type: 'text', text }], ...extra });
const reply = (text, extra) => ({ role: 'assistant', content: [{ type: 'text', text }], ...extra });
const texts = chat => chat.messages.map(m => m.content.map(b => b.text || b.fileName).join('+'));
const copy = v => JSON.parse(JSON.stringify(v));
// What main.js hands over with setBranchFields: what a branch keeps of its chat, and what its messages lose.
const MAIN_FIELDS = { keep: ['projectId', 'private', 'labels', 'maskMap'], drop: ['compare'] };

test('the module needs no page: it imports nothing', async () => {
  const src = require('fs').readFileSync(path.join(__dirname, '..', '..', 'web', 'app', 'chat', 'versions.js'), 'utf8');
  assert.doesNotMatch(src, /^\s*import\s/m);
  assert.doesNotMatch(src, /\b(document|window|localStorage)\b/);
  // Changed on purpose by IMPROVE5 (note 18): editedReply is new.
  assert.deepStrictEqual(Object.keys(await load()).sort(),
    ['branchAt', 'branchOf', 'editedQuestion', 'editedReply', 'setBranchFields', 'setTail', 'stepVersion', 'stripV', 'tailFrom', 'versionsOf']);
});

test('stripV takes the versions off a message and leaves the message itself alone', async () => {
  const { stripV } = await load();
  const m = reply('a', { versions: [[reply('a')], [reply('b')]], vi: 0, usage: { in: 1, out: 2 } });
  assert.deepStrictEqual(stripV(m), reply('a', { usage: { in: 1, out: 2 } }));
  assert.strictEqual(m.versions.length, 2);
  assert.deepStrictEqual(stripV(user('q')), user('q'));
});

test('tailFrom gives the messages from i on, the first without its versions, the rest as they are', async () => {
  const { tailFrom } = await load();
  const later = reply('a2', { versions: [[reply('a2')], [reply('other')]], vi: 0 });
  const chat = { messages: [user('q1'), reply('a1', { versions: [[reply('a1'), user('q2'), later]], vi: 0 }), user('q2'), later] };
  const tail = tailFrom(chat, 1);
  assert.deepStrictEqual(tail[0], reply('a1'));
  assert.strictEqual(tail[1], chat.messages[2]);
  assert.strictEqual(tail[2], later, 'a later message keeps its own versions');
  assert.deepStrictEqual(tailFrom(chat, 4), []);
});

test('setTail puts one version in place of everything from i on', async () => {
  const { setTail } = await load();
  const chat = { messages: [user('q1'), reply('a1'), user('q2'), reply('a2')] };
  const versions = [[reply('a1'), user('q2'), reply('a2')], [reply('b1')]];
  setTail(chat, 1, versions, 1);
  assert.deepStrictEqual(texts(chat), ['q1', 'b1']);
  assert.strictEqual(chat.messages[1].versions, versions);
  assert.strictEqual(chat.messages[1].vi, 1);
  assert.strictEqual(versions[1][0].versions, undefined, 'the stored version itself is not changed');
  setTail(chat, 1, versions, 0);
  assert.deepStrictEqual(texts(chat), ['q1', 'a1', 'q2', 'a2']);
  assert.strictEqual(chat.messages[1].vi, 0);
});

test('branchAt keeps what is there as the first version and shows the new tail', async () => {
  const { branchAt } = await load();
  const chat = { messages: [user('q1'), reply('a1'), user('q2'), reply('a2')] };
  branchAt(chat, 2, [user('q2 edited')]);
  assert.deepStrictEqual(texts(chat), ['q1', 'a1', 'q2 edited']);
  const m = chat.messages[2];
  assert.strictEqual(m.vi, 1);
  assert.deepStrictEqual(m.versions, [[user('q2'), reply('a2')], [user('q2 edited')]]);
  // The reply to the edited question arrives, and the question is edited once more.
  chat.messages.push(reply('a2 edited'));
  branchAt(chat, 2, [user('q2 third')]);
  assert.deepStrictEqual(texts(chat), ['q1', 'a1', 'q2 third']);
  assert.strictEqual(chat.messages[2].vi, 2);
  assert.deepStrictEqual(chat.messages[2].versions, [[user('q2'), reply('a2')], [user('q2 edited'), reply('a2 edited')], [user('q2 third')]]);
});

test('branchAt from an earlier version saves that version where it was and adds the new one at the end', async () => {
  const { branchAt, stepVersion } = await load();
  const chat = { messages: [user('q'), reply('one')] };
  branchAt(chat, 1, [reply('two')]);
  branchAt(chat, 1, [reply('three')]);
  stepVersion(chat, 1, -1); stepVersion(chat, 1, -1);
  assert.deepStrictEqual(texts(chat), ['q', 'one']);
  chat.messages.push(user('follow-up'));
  branchAt(chat, 1, [reply('four')]);
  assert.strictEqual(chat.messages[1].vi, 3);
  assert.deepStrictEqual(chat.messages[1].versions.map(v => v.map(m => m.content[0].text)), [['one', 'follow-up'], ['two'], ['three'], ['four']]);
});

test('stepVersion walks through the versions, keeps what was added to the one on screen, and stops at both ends', async () => {
  const { branchAt, stepVersion } = await load();
  const chat = { messages: [user('q'), reply('one')] };
  branchAt(chat, 1, [reply('two')]);
  chat.messages.push(user('more'), reply('even more'));
  stepVersion(chat, 1, -1);
  assert.deepStrictEqual(texts(chat), ['q', 'one']);
  assert.strictEqual(chat.messages[1].vi, 0);
  stepVersion(chat, 1, -1);
  assert.strictEqual(chat.messages[1].vi, 0, 'there is nothing before the first version');
  stepVersion(chat, 1, 1);
  assert.deepStrictEqual(texts(chat), ['q', 'two', 'more', 'even more']);
  stepVersion(chat, 1, 1);
  assert.strictEqual(chat.messages[1].vi, 1, 'there is nothing after the last version');
  assert.deepStrictEqual(texts(chat), ['q', 'two', 'more', 'even more']);
  assert.strictEqual(chat.messages[1].versions.length, 2);
});

test('versions inside versions: a later message keeps its own versions when an earlier one is switched', async () => {
  const { branchAt, stepVersion } = await load();
  const chat = { messages: [user('q1'), reply('a1'), user('q2'), reply('a2')] };
  branchAt(chat, 3, [reply('a2 again')]);
  branchAt(chat, 0, [user('q1 edited')]);
  assert.deepStrictEqual(texts(chat), ['q1 edited']);
  stepVersion(chat, 0, -1);
  assert.deepStrictEqual(texts(chat), ['q1', 'a1', 'q2', 'a2 again']);
  assert.strictEqual(chat.messages[3].vi, 1);
  stepVersion(chat, 3, -1);
  assert.deepStrictEqual(texts(chat), ['q1', 'a1', 'q2', 'a2']);
});

test('versionsOf says what the switch shows, and nothing for a message with one version', async () => {
  const { versionsOf } = await load();
  assert.strictEqual(versionsOf(reply('a')), null);
  assert.strictEqual(versionsOf(reply('a', { versions: [[reply('a')]], vi: 0 })), null);
  assert.deepStrictEqual(versionsOf(reply('a', { versions: [[], [], []], vi: 0 })), { label: '1/3', first: true, last: false });
  assert.deepStrictEqual(versionsOf(reply('a', { versions: [[], [], []], vi: 1 })), { label: '2/3', first: false, last: false });
  assert.deepStrictEqual(versionsOf(reply('a', { versions: [[], [], []], vi: 2 })), { label: '3/3', first: false, last: true });
});

test('an edited question keeps its files and gets the new text', async () => {
  const { editedQuestion } = await load();
  const img = { type: 'image', fileName: 'a.png', source: { media_type: 'image/png', data: 'AAAA' } }, doc = { type: 'text', text: '<file name="n.txt">\nx\n</file>', fileName: 'n.txt' };
  const m = { role: 'user', content: [img, doc, { type: 'text', text: 'old' }], planStep: true, versions: [], vi: 0 };
  const q = editedQuestion(m, 'new');
  assert.deepStrictEqual(q, { role: 'user', content: [img, doc, { type: 'text', text: 'new' }] });
  assert.strictEqual(q.content[0], img, 'the files are the same objects, not copies');
  assert.deepStrictEqual(editedQuestion(user('old'), 'new'), user('new'));
});

test('a branch of a chat: the messages up to i as shown, without versions, Compare answers or a reply in the making', async () => {
  const { branchOf, setBranchFields } = await load();
  setBranchFields(MAIN_FIELDS);
  const chat = {
    id: 'c1', title: 'Trip', pinned: true, archived: true, createdAt: 1, updatedAt: 2, projectId: 'p1', private: false, labels: ['a', 'b'], maskMap: { '⟦NAME-1⟧': 'Jan' }, canvas: { title: 'x' },
    messages: [user('q1'), reply('a1', { versions: [[reply('a1')], [reply('other')]], vi: 0, compare: [{ model: 'm', text: 't' }], usage: { in: 1, out: 1 } }), user('q2'), reply('', { pending: true })],
  };
  const before = copy(chat);
  const nc = branchOf(chat, 3, 'new-id', 1234);
  assert.deepStrictEqual(chat, before, 'the chat itself is not touched');
  assert.deepStrictEqual(nc, {
    id: 'new-id', title: 'Branch of Trip', pinned: false, createdAt: 1234, updatedAt: 1234,
    messages: [user('q1'), reply('a1', { usage: { in: 1, out: 1 } }), user('q2')], branchOf: 'c1', projectId: 'p1', private: false, labels: ['a', 'b'], maskMap: { '⟦NAME-1⟧': 'Jan' },
  });
  assert.deepStrictEqual(Object.keys(nc), ['id', 'title', 'pinned', 'createdAt', 'updatedAt', 'messages', 'branchOf', 'projectId', 'private', 'labels', 'maskMap'], 'stored in this order');
  assert.notStrictEqual(nc.messages[0], chat.messages[0]);
  assert.notStrictEqual(nc.labels, chat.labels);
  assert.notStrictEqual(nc.maskMap, chat.maskMap);
  assert.deepStrictEqual(branchOf(chat, 0, 'x', 5).messages, [user('q1')]);
});

test('the title of a branch: one "Branch of", at most 60 characters, and a name for a chat without one', async () => {
  const { branchOf, setBranchFields } = await load();
  setBranchFields(MAIN_FIELDS);
  const of = title => branchOf({ id: 'c', title, messages: [] }, 0, 'n', 1);
  assert.strictEqual(of('Branch of Branch of Trip').title, 'Branch of Trip');
  assert.strictEqual(of('').title, 'Branch of chat');
  assert.strictEqual(of(undefined).title, 'Branch of chat');
  assert.strictEqual(of('x'.repeat(80)).title, 'Branch of ' + 'x'.repeat(50));
  assert.deepStrictEqual(Object.keys(of('Plain')), ['id', 'title', 'pinned', 'createdAt', 'updatedAt', 'messages', 'branchOf'], 'a chat without project, labels or mask gives none');
});

test('a branch takes from its chat only the fields it was given, and its messages lose only the fields named', async () => {
  const { branchOf, setBranchFields } = await load();
  const chat = { id: 'c', title: 'T', projectId: 'p1', labels: ['a'], canvas: { title: 'x' }, plan: { steps: [] },
    messages: [user('q'), reply('a', { compare: [{ text: 't' }], images: { k: { data: 'AAAA' } } })] };
  setBranchFields({ keep: [], drop: [] });
  const bare = branchOf(chat, 1, 'n', 1);
  assert.deepStrictEqual(Object.keys(bare), ['id', 'title', 'pinned', 'createdAt', 'updatedAt', 'messages', 'branchOf'], 'nothing is kept unless it was named');
  assert.deepStrictEqual(bare.messages[1], reply('a', { compare: [{ text: 't' }], images: { k: { data: 'AAAA' } } }));
  setBranchFields({ keep: ['canvas', 'labels', 'missing'], drop: ['images'] });
  const nc = branchOf(chat, 1, 'n', 1);
  assert.deepStrictEqual(Object.keys(nc).slice(7), ['canvas', 'labels'], 'in the order given; a field the chat lacks is not added');
  assert.deepStrictEqual(nc.canvas, { title: 'x' });
  assert.notStrictEqual(nc.canvas, chat.canvas, 'a copy, not the same object');
  assert.deepStrictEqual(nc.messages[1], reply('a', { compare: [{ text: 't' }] }));
  assert.deepStrictEqual(chat.messages[1].images, { k: { data: 'AAAA' } }, 'the chat itself keeps everything');
  setBranchFields(MAIN_FIELDS);
});

// main.js marks the copies (mark: copied), so that what a branch cost leaves out what was paid for in the chat it came
// from (core/prices.js chatCost); the price under a copied reply stays.
test('a branch marks its copied messages with the fields it was given, and only those', async () => {
  const { branchOf, setBranchFields } = await load();
  const chat = { id: 'c', title: 'T', messages: [user('q'), reply('a', { usage: { in: 1, out: 1 }, titleUsage: { in: 1, out: 1 } })] };
  setBranchFields({ keep: [], drop: ['titleUsage'], mark: ['copied'] });
  const nc = branchOf(chat, 1, 'n', 1);
  assert.deepStrictEqual(nc.messages, [{ ...user('q'), copied: true }, reply('a', { usage: { in: 1, out: 1 }, copied: true })]);
  assert.deepStrictEqual(chat.messages[1], reply('a', { usage: { in: 1, out: 1 }, titleUsage: { in: 1, out: 1 } }), 'the chat itself is not marked');
  assert.deepStrictEqual(branchOf({ id: 'b', title: 'B', messages: nc.messages }, 1, 'm', 2).messages, nc.messages, 'a branch of a branch: still copies');
  setBranchFields({ keep: [], drop: [] });
  assert.deepStrictEqual(branchOf(chat, 0, 'n', 1).messages, [user('q')], 'nothing is marked unless it was named');
  setBranchFields(MAIN_FIELDS);
});

// IMPROVE5 note 15: a question of a pasted text (or of a file) edited with an empty box is sent again with its blocks
// alone: no empty text block goes to the model. Seen failing on the base: the edited question held { type: 'text', text: '' }.
test('an edited question with no text keeps its attachments and pasted texts, without an empty text block', async () => {
  const { editedQuestion } = await load();
  const pasted = { type: 'text', fileName: 'Pasted text.txt', pasted: true, text: '<file name="Pasted text.txt">\nrow 1\nrow 2\n</file>' };
  const file = { type: 'text', fileName: 'notes.txt', text: '<file name="notes.txt">\nnote\n</file>' };
  assert.deepStrictEqual(editedQuestion({ role: 'user', content: [pasted] }, ''), { role: 'user', content: [pasted] });
  assert.deepStrictEqual(editedQuestion({ role: 'user', content: [file, pasted, { type: 'text', text: 'old' }] }, ''), { role: 'user', content: [file, pasted] });
  assert.deepStrictEqual(editedQuestion({ role: 'user', content: [pasted, { type: 'text', text: 'old' }] }, 'new'), { role: 'user', content: [pasted, { type: 'text', text: 'new' }] });
});

// IMPROVE5 note 18 (ideas-5): the last reply edited by the person (ui/versions.js editReply). It holds one text block of
// the new text and says when it was edited; what belonged to how it was written goes (the answers of other models,
// an error, a Stop, a cut-off, the marks of a reply in the making, what the mask read of it), its steps, sources,
// service, model and tokens stay. It was paid for with its original version (copied: core/prices.js counts that one
// only), and the privacy mask reads it for names as the person's own text (masked: false). branchAt keeps the original
// as version 1. Seen failing on the base: versions.js had no editedReply.
test('an edited reply holds the new text and its mark, keeps its steps and tokens, and drops what was of its writing', async () => {
  const { editedReply, branchAt } = await load();
  const steps = [{ t: 'search', text: 'capitals' }], sources = [{ url: 'https://example.test/', title: 'Atlas' }], usage = { in: 12, out: 7 };
  const m = reply('The capital is **Lyon**.', { provider: 'anthropic', model: 'claude-sonnet-5', steps, sources, usage, reasoning: 'Think.',
    compare: [{ text: 'other' }], error: 'x', stopped: true, stopReason: 'max_tokens', unfinished: true, pending: true, masked: true, namesRead: 'abc',
    versions: [[reply('old')]], vi: 0 });
  const e = editedReply(m, 'The capital is **Paris**.', 42);
  assert.deepStrictEqual(e, { role: 'assistant', content: [{ type: 'text', text: 'The capital is **Paris**.' }], provider: 'anthropic', model: 'claude-sonnet-5',
    steps, sources, usage, reasoning: 'Think.', edited: 42, copied: true, masked: false });
  assert.strictEqual(m.content[0].text, 'The capital is **Lyon**.', 'the original is left as it was');
  assert.strictEqual(typeof editedReply(reply('a'), 'b').edited, 'number', 'when, by the clock, without a time given');
  const chat = { messages: [user('Capital?'), reply('The capital is Lyon.')] };
  branchAt(chat, 1, [editedReply(chat.messages[1], 'The capital is Paris.', 42)]);
  assert.deepStrictEqual(texts(chat), ['Capital?', 'The capital is Paris.']);
  assert.deepStrictEqual([chat.messages[1].vi, chat.messages[1].versions.map(v => v[0].content[0].text)], [1, ['The capital is Lyon.', 'The capital is Paris.']]);
});

// IMPROVE5 step 4 fix round (check-server-and-privacy, should): the edited reply of a run of a scheduled task kept the
// task's mark, so the server's cut of old runs (api/lib/tasks.js withoutOldRuns) took it out with its question once the
// chat passed 400 messages, the original in its versions too, and the person's words were gone everywhere. It drops the
// mark as a reply asked again with Retry has none, so the server keeps it and its question. What the mark told stays:
// it read the web unless the task searched nothing (web: true, which features/memory.js and paired/run.js read), and
// its tokens, which the server counted and the page never priced, do not become a price under it. Seen failing on the
// branch: editedReply kept task 'task-1' and the usage.
test('an edited reply of a scheduled task loses the task mark and its tokens, and keeps what it read of the web', async () => {
  const { editedReply } = await load();
  const run = extra => reply('Today: sunny.', { provider: 'anthropic', model: 'claude-sonnet-5', task: 'task-1', at: 5, usage: { in: 900, out: 40 }, ...extra });
  const searched = editedReply(run({ web: true }), 'Today: rain later.', 42);
  assert.deepStrictEqual(searched, { role: 'assistant', content: [{ type: 'text', text: 'Today: rain later.' }], provider: 'anthropic', model: 'claude-sonnet-5', at: 5,
    web: true, edited: 42, copied: true, masked: false });
  assert.strictEqual(editedReply(run({}), 'x', 42).web, true, 'a reply of a task from before the mark counts as one that searched');
  assert.strictEqual(editedReply(run({ web: false }), 'x', 42).web, false, 'a task with web search off searched nothing');
  // A reply of the person's own chat keeps its tokens, as before, and gets no web mark.
  const own = editedReply(reply('a', { usage: { in: 1, out: 2 } }), 'b', 42);
  assert.deepStrictEqual([own.usage, 'web' in own, 'task' in own], [{ in: 1, out: 2 }, false, false]);
});
