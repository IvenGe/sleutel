'use strict';
// One message of a chat deleted (web/app/core/cut.js: cutSpan, cutChat, uncut), checked without a browser.
//   node --test test/unit/cut.test.js
// Delete message under a question takes it and the replies after it up to the next question; Delete reply under a reply
// takes that reply. What went is noted in chat.cut as marks (core/sync-rules.js cutMark: the message with the one
// before it), so that a merge with a copy that still holds it does not bring it back. Undo puts the chat back exactly as
// it was, but only while it is still what the delete left.
const test = require('node:test'), assert = require('node:assert');
const path = require('path'), fs = require('fs'), { pathToFileURL } = require('url');

const FILE = path.join(__dirname, '..', '..', 'web', 'app', 'core', 'cut.js');
const load = () => import(pathToFileURL(FILE).href);
const rules = () => import(pathToFileURL(path.join(__dirname, '..', '..', 'web', 'app', 'core', 'sync-rules.js')).href);
const is = assert.strictEqual, same = assert.deepStrictEqual;
const frozen = v => { if (v && typeof v === 'object' && !Object.isFrozen(v)) { Object.freeze(v); Object.values(v).forEach(frozen); } return v; };
const copy = v => JSON.parse(JSON.stringify(v));

const q = (text, extra) => ({ role: 'user', content: [{ type: 'text', text }], ...extra });
const r = (text, extra) => ({ role: 'assistant', content: [{ type: 'text', text }], ...extra });
const chatOf = (messages, extra = {}) => ({ id: 'c1', title: 'Trip', createdAt: 1, updatedAt: 1, messages, ...extra });
const texts = list => list.map(m => m.content.map(b => b.text).join('+'));
const stripV = ({ versions: _v, vi: _i, ...rest }) => rest;

test('the module needs no page and no chat layer: it imports only from core', async () => {
  const src = fs.readFileSync(FILE, 'utf8');
  assert.doesNotMatch(src, /\b(document|window|localStorage)\b/);
  for (const m of src.matchAll(/^\s*import[^'"]*['"]([^'"]+)['"]/gm)) assert.match(m[1], /^\.\/[\w-]+\.js$/, `${m[1]} is not a module of core`);
  same(Object.keys(await load()).sort(), ['CUT_MAX', 'cutChat', 'cutSpan', 'uncut']);
  is((await load()).CUT_MAX, 1000);
});

test('cutSpan: a question goes with the replies after it, up to the next question; a reply goes alone', async () => {
  const { cutSpan } = await load();
  const list = frozen([q('q1'), r('r1'), q('q2'), r('r2a'), r('r2b'), q('q3'), r('r3')]);
  same(cutSpan(list, 0), { from: 0, to: 2 });
  same(cutSpan(list, 2), { from: 2, to: 5 });
  same(cutSpan(list, 5), { from: 5, to: 7 });
  same(cutSpan(list, 1), { from: 1, to: 2 });
  same(cutSpan(list, 4), { from: 4, to: 5 });
  // a question without a reply (one that failed, or the last one)
  same(cutSpan(frozen([q('q1'), r('r1'), q('q2')]), 2), { from: 2, to: 3 });
  same(cutSpan(frozen([q('q1'), q('q2'), r('r2')]), 0), { from: 0, to: 1 });
});

test('cutSpan: nothing is offered for a message being written, one with versions, or a place that is not there', async () => {
  const { cutSpan } = await load();
  const writing = frozen([q('q1'), r('r1'), q('q2'), r('', { pending: true })]);
  same(cutSpan(writing, 3), { why: 'pending' });
  same(cutSpan(writing, 2), { why: 'pending' }, 'a question whose reply is being written');
  same(cutSpan(writing, 1), { from: 1, to: 2 }, 'an earlier reply can go');
  const tail = [q('q2'), r('r2')], other = [q('q2 edited'), r('r2 again')];
  const edited = frozen([q('q1'), r('r1'), { ...q('q2'), versions: [tail, other], vi: 0 }, r('r2')]);
  same(cutSpan(edited, 2), { why: 'versions' }, 'a question that was edited');
  const retried = frozen([q('q1'), r('r1'), q('q2'), { ...r('r2'), versions: [[r('r2')], [r('r2 again')]], vi: 1 }]);
  same(cutSpan(retried, 3), { why: 'versions' }, 'a reply that was retried');
  same(cutSpan(retried, 2), { why: 'versions' }, 'a question whose reply has versions');
  same(cutSpan(retried, 0), { from: 0, to: 2 });
  // a single version is no switch under the message: it can go
  same(cutSpan(frozen([q('q1'), { ...r('r1'), versions: [[r('r1')]], vi: 0 }]), 1), { from: 1, to: 2 });
  for (const i of [-1, 4, 1.5, '1', null, undefined, NaN]) same(cutSpan(edited, i), { why: 'none' }, String(i));
  same(cutSpan(frozen([q('q1'), null]), 1), { why: 'none' });
  same(cutSpan(null, 0), { why: 'none' });
});

test('cutChat: the chat without the span, and the marks of what went, each with the message before it', async () => {
  const { cutChat } = await load(), { cutMark } = await rules();
  const list = [q('q1'), r('r1'), q('q2'), r('r2'), q('q3'), r('r3')];
  const chat = frozen(chatOf(list));
  const x = cutChat(chat, 2);
  same(texts(x.messages), ['q1', 'r1', 'q3', 'r3']);
  is(x.from, 2);
  same(x.removed, [list[2], list[3]]);
  same(x.marks, [cutMark(list[1], list[2]), cutMark(list[2], list[3])]);
  same(x.cut, x.marks);
  is(x.was.messages, chat.messages); is(x.was.cut, undefined);
  // the first message has '' before it, and marks already there stay; a message that marks as one that went before
  // (the very same text after the very same message) is counted: its mark is the second of them (see the test below)
  const y = cutChat(frozen(chatOf(list, { cut: ['older', cutMark(undefined, list[0])] })), 0);
  same(texts(y.messages), ['q2', 'r2', 'q3', 'r3']);
  same(y.marks, [cutMark(undefined, list[0]) + '~2', cutMark(list[0], list[1])]);
  same(y.cut, ['older', cutMark(undefined, list[0]), cutMark(undefined, list[0]) + '~2', cutMark(list[0], list[1])]);
  same(y.was.cut, ['older', cutMark(undefined, list[0])]);
  // a reply alone: a question then stands before the next one
  const z = cutChat(chat, 1);
  same(texts(z.messages), ['q1', 'q2', 'r2', 'q3', 'r3']);
  same(z.marks, [cutMark(list[0], list[1])]);
  same(chat, chatOf(list), 'what it was given is unchanged');
});

// Two messages with the very same text after the very same message ('continue' twice, a question asked again after its
// reply failed) give one mark: chat.cut counts them, 'p.s', 'p.s~2', 'p.s~3', so that a merge takes from the other copy
// as many of them as went here, not every message that reads the same.
test('cutChat: messages that mark alike are counted, also in one span and against the marks the chat had', async () => {
  const { cutChat } = await load(), { cutMark } = await rules();
  const list = [q('About figs'), r('Figs are sweet.'), q('Is that so?'), q('Is that so?'), q('Is that so?')];
  const m = cutMark(list[1], list[2]);
  const x = cutChat(frozen(chatOf(list)), 2);
  same(x.marks, [m]);
  const y = cutChat(frozen(chatOf(x.messages, { cut: x.cut })), 2);
  same(texts(y.messages), ['About figs', 'Figs are sweet.', 'Is that so?']);
  same(y.marks, [m + '~2']); same(y.cut, [m, m + '~2']);
  const z = cutChat(frozen(chatOf(y.messages, { cut: y.cut })), 2);
  same(z.marks, [m + '~3']); same(z.cut, [m, m + '~2', m + '~3']);
  // a gap left by an older mark that went (past CUT_MAX) is taken again: the cut still holds one mark per message
  same(cutChat(frozen(chatOf(y.messages, { cut: [m + '~2'] })), 2).cut, [m + '~2', m]);
  // a question with two replies that read the same: the second reply marks after the first, so both are 'p.s' once
  const twice = [q('q1'), r('OK.'), r('OK.')], t = cutChat(frozen(chatOf(twice)), 0);
  same(t.marks, [cutMark(undefined, twice[0]), cutMark(twice[0], twice[1]), cutMark(twice[1], twice[2])]);
});

test('cutChat: an earlier message with versions has the version it shows brought up to the chat without the span', async () => {
  const { cutChat } = await load();
  // q1 was edited (two versions; the second shows) and so was q2 later in that version; their stored copies of the shown
  // tail are from before the last questions, and still hold what goes now.
  const shownQ2 = [q('q2b'), r('r2b'), q('q3'), r('r3'), q('q4'), r('r4')];
  const q2 = { ...q('q2b'), versions: [[q('q2a'), r('r2a')], shownQ2], vi: 1 };
  const shownQ1 = [q('q1b'), r('r1b'), q2, r('r2b'), q('q3'), r('r3')];
  const list = [{ ...q('q1b'), versions: [[q('q1a'), r('r1a')], shownQ1], vi: 1 }, r('r1b'), q2, r('r2b'), q('q3'), r('r3'), q('q4'), r('r4')];
  const x = cutChat(frozen(chatOf(list)), 4);
  same(texts(x.messages), ['q1b', 'r1b', 'q2b', 'r2b', 'q4', 'r4']);
  const [m0, , m2] = x.messages;
  same(m2.versions[0], [q('q2a'), r('r2a')], 'the other version stays as it was');
  same(texts(m2.versions[1]), ['q2b', 'r2b', 'q4', 'r4']); is(m2.vi, 1);
  same(m0.versions[0], [q('q1a'), r('r1a')]);
  same(m0.versions[1], [stripV(x.messages[0]), ...x.messages.slice(1)], 'the shown tail, as it is now, with the versions of q2 in it');
  is(JSON.stringify(x.messages).includes('"q3"'), false, 'no copy keeps what went');
});

test(`cutChat: at most CUT_MAX marks; the oldest go`, async () => {
  const { cutChat, CUT_MAX } = await load();
  const many = Array.from({ length: CUT_MAX }, (_, k) => 'm' + k);
  const x = cutChat(frozen(chatOf([q('q1'), r('r1'), q('q2'), r('r2')], { cut: many })), 2);
  is(x.cut.length, CUT_MAX);
  same(x.cut.slice(0, 2), ['m2', 'm3']);
  same(x.cut.slice(-2), x.marks);
});

test('cutChat: a span cutSpan refuses gives why, and nothing else', async () => {
  const { cutChat } = await load();
  same(cutChat(frozen(chatOf([q('q1'), r('', { pending: true })])), 1), { why: 'pending' });
  same(cutChat(frozen(chatOf([q('q1')])), 3), { why: 'none' });
  same(cutChat(null, 0), { why: 'none' });
});

test('uncut: the chat as it was, its messages and its cut, while it is what the delete left; null once it is not', async () => {
  const { cutChat, uncut } = await load();
  const list = [q('q1'), r('r1'), q('q2'), r('r2')];
  const chat = frozen(chatOf(list, { cut: ['older'] })), x = cutChat(chat, 2);
  const after = frozen({ ...chat, messages: x.messages, cut: x.cut });
  same(uncut(after, x), { messages: chat.messages, cut: ['older'] });
  is(uncut(after, x).messages, chat.messages, 'the very messages it had');
  same(uncut(frozen(copy(after)), x), { messages: chat.messages, cut: ['older'] }, 'a copy that reads the same (saved and read again) counts');
  // a question sent meanwhile, a reply retried, another mark: the delete stands
  is(uncut(frozen({ ...after, messages: [...x.messages, q('q3')] }), x), null);
  is(uncut(frozen({ ...after, messages: [x.messages[0], r('r1 again')] }), x), null);
  is(uncut(frozen({ ...after, cut: [...x.cut, 'another'] }), x), null);
  is(uncut(null, x), null);
  // a chat that had no cut gets none back
  const plain = frozen(chatOf(list)), y = cutChat(plain, 1);
  same(uncut(frozen({ ...plain, messages: y.messages, cut: y.cut }), y), { messages: plain.messages, cut: undefined });
});
