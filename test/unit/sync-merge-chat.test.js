'use strict';
// Two copies of one chat as one (web/app/core/sync-rules.js: mergeChat, fork, unslim; SYNC-DESIGN 5.2 and 9.1),
// checked without a browser.
//   node --test test/unit/sync-merge-chat.test.js
// mine is the copy on this device, theirs the one that came from the server (or a proposal, or another tab), base what
// both grew from (baseOf) or UNKNOWN. Nothing a person wrote may be lost: a message both sides continued differently
// becomes versions of that message, a field both sides changed keeps theirs and puts mine aside, and the result is
// always one chat. The rules behind the findings chat-overwrite-two-devices, task-result-lost-while-chat-answers and
// slim-copy-overwrites-edits (fix/SYNC.md), which the engine wires later, are the cases named after them.
const test = require('node:test'), assert = require('node:assert');
const path = require('path'), { pathToFileURL } = require('url');

const FILE = path.join(__dirname, '..', '..', 'web', 'app', 'core', 'sync-rules.js');
const rules = () => import(pathToFileURL(FILE).href);
const is = assert.strictEqual, same = assert.deepStrictEqual;

// Everything a rule is given here is frozen, all the way down: a rule that changes what it is given throws.
const frozen = v => { if (v && typeof v === 'object' && !Object.isFrozen(v)) { Object.freeze(v); Object.values(v).forEach(frozen); } return v; };
const copy = v => JSON.parse(JSON.stringify(v));

// Chats in the page's shape: a message is {role, content: [{type: 'text', text}]}.
const msg = (role, text, extra) => ({ role, content: [{ type: 'text', text }], ...extra });
const chat = (texts, extra = {}) => ({ id: 'c1', title: 'Trip', pinned: false, createdAt: 1, updatedAt: 1,
  messages: texts.map((t, i) => typeof t === 'string' ? msg(i % 2 ? 'assistant' : 'user', t) : t), ...extra });
const stripV = ({ versions, vi, ...rest }) => rest;
const CTX = Object.freeze({ now: 100, dev: 'd1' });
const byPath = list => [...list].sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));

/* ---- the whole copy ---- */

test('mergeChat: two copies that travel the same give same, theirs as it is', async () => {
  const r = await rules();
  const theirs = frozen(chat(['q', 'a'])), mine = frozen({ ...copy(theirs), _slim: true });       // a local mark does not count
  const out = r.mergeChat(r.UNKNOWN, mine, theirs);
  is(out.kind, 'same'); same(out.chat, theirs); same(out.asides, []); same(out.notes, []);
});

test('mergeChat: with a base, mine unchanged gives theirs, theirs unchanged gives mine', async () => {
  const r = await rules();
  const base = chat(['q', 'a']), b = frozen(r.baseOf(base)), changed = frozen(chat(['q', 'a', 'q2'], { title: 'Rome' }));
  const t = r.mergeChat(b, frozen(copy(base)), changed, CTX);
  is(t.kind, 'theirs'); same(t.chat, changed); same(t.asides, []);
  const m = r.mergeChat(b, changed, frozen(copy(base)), CTX);
  is(m.kind, 'mine'); same(m.chat, changed); same(m.asides, []);
  // an aside the base had that theirs no longer holds (put back or let go there) does not come back from mine
  const kept = chat(['q', 'a'], { asides: [{ id: 'x1', at: 1, dev: 'd2', path: 'title', value: 'Old', why: 'no-base' }] });
  const gone = frozen(chat(['q', 'a', 'q2'], { title: 'Old' }));
  const g = r.mergeChat(frozen(r.baseOf(kept)), frozen(copy(kept)), gone, CTX);
  is(g.kind, 'theirs'); same(g.chat, gone);
});

/* ---- messages ---- */

test('mergeChat messages: equal', async () => {
  const r = await rules();
  const b = frozen(r.baseOf(chat(['q', 'a']))), mine = frozen(chat(['q', 'a'], { pinned: true })), theirs = frozen(chat(['q', 'a'], { title: 'Rome' }));
  const out = r.mergeChat(b, mine, theirs, CTX);
  same(out.chat.messages, theirs.messages); is(out.kind, 'merged'); is(out.chat.pinned, true); is(out.chat.title, 'Rome');
  same(out.notes, []); same(out.asides, []);
});

test('mergeChat messages: only theirs changed', async () => {
  const r = await rules();
  // theirs gave the last question another answer; this device only pinned the chat
  const b = frozen(r.baseOf(chat(['q', 'a']))), mine = frozen(chat(['q', 'a'], { pinned: true })), theirs = frozen(chat(['q', 'another answer'], { updatedAt: 2 }));
  const out = r.mergeChat(b, mine, theirs, CTX);
  same(out.chat.messages, theirs.messages); is(out.chat.pinned, true); same(out.notes, []);
  // without the base the same copies cannot tell who changed what: both answers stay, as versions
  same(r.mergeChat(r.UNKNOWN, mine, theirs, CTX).notes, [{ code: 'forked', at: 1 }]);
});

test('mergeChat messages: only mine changed', async () => {
  const r = await rules();
  const b = frozen(r.baseOf(chat(['q', 'a']))), mine = frozen(chat(['q', 'an answer edited here'])), theirs = frozen(chat(['q', 'a'], { title: 'Rome' }));
  const out = r.mergeChat(b, mine, theirs, CTX);
  same(out.chat.messages, mine.messages); is(out.chat.title, 'Rome'); is(out.kind, 'merged'); same(out.notes, []);
});

test('mergeChat messages: mine a prefix of theirs', async () => {
  const r = await rules();
  const mine = frozen(chat(['q', 'a'])), theirs = frozen(chat(['q', 'a', 'q2', 'a2'], { updatedAt: 2 }));
  const out = r.mergeChat(r.UNKNOWN, mine, theirs, CTX);
  is(out.kind, 'theirs'); same(out.chat, theirs); same(out.notes, []);
});

test('mergeChat messages: theirs a prefix of mine', async () => {
  const r = await rules();
  const mine = frozen(chat(['q', 'a', 'q2', 'a2'], { updatedAt: 2 })), theirs = frozen(chat(['q', 'a']));
  const out = r.mergeChat(r.UNKNOWN, mine, theirs, CTX);
  is(out.kind, 'mine'); same(out.chat, mine); same(out.notes, []);
});

test('mergeChat messages: a task\'s results added after a reply here go after that reply (task-result-lost-while-chat-answers)', async () => {
  const r = await rules();
  // This device asked a follow-up and got its answer; meanwhile the server ran the chat's task and added its question
  // and result (api/lib/tasks.js: each with task and at) after the copy it had.
  const mine = frozen(chat(['q', 'a', 'follow-up', 'its answer'], { updatedAt: 3 }));
  const run = msg('user', 'the task\'s prompt', { task: 't1', at: 5 }), result = msg('assistant', 'the task\'s result', { task: 't1', at: 5, provider: 'mock', model: 'm' });
  const theirs = frozen(chat(['q', 'a', run, result], { updatedAt: 5, unread: true }));
  const out = r.mergeChat(r.UNKNOWN, mine, theirs, CTX);
  same(out.chat.messages, [...mine.messages, run, result]); same(out.notes, []); is(out.kind, 'merged');
  is(out.chat.updatedAt, 5); is(out.chat.unread, true);
  // P1 merges without a base: the same server copy merged again adds the run once, not twice
  same(r.mergeChat(r.UNKNOWN, frozen(out.chat), theirs, CTX).chat.messages, out.chat.messages);
});

test('mergeChat messages: two different tails become versions, theirs first, the shown one kept (chat-overwrite-two-devices)', async () => {
  const r = await rules();
  // The laptop's question and answer reached the server; the phone, which had not pulled yet, asked its own.
  const LQ = msg('user', 'LAPTOP question'), LA = msg('assistant', 'LAPTOP ANSWER'), PQ = msg('user', 'PHONE question'), PA = msg('assistant', 'PHONE ANSWER');
  const mine = frozen(chat(['q', 'Sure, where to?', PQ, PA], { updatedAt: 3 })), theirs = frozen(chat(['q', 'Sure, where to?', LQ, LA], { updatedAt: 2 }));
  const out = r.mergeChat(r.UNKNOWN, mine, theirs, CTX);
  const ms = out.chat.messages;
  is(ms.length, 4); same(ms.slice(0, 2), theirs.messages.slice(0, 2));
  same(ms[2].versions, [[LQ, LA], [PQ, PA]]); is(ms[2].vi, 1);                       // theirs keep number 1; the phone shows its own
  same(stripV(ms[2]), PQ); same(ms[3], PA);
  same(out.notes, [{ code: 'forked', at: 2 }]); is(out.kind, 'merged'); is(out.chat.id, 'c1');
  // merged once more with the same server copy: nothing new
  same(r.mergeChat(r.UNKNOWN, frozen(out.chat), theirs, CTX).chat.messages, ms);
});

test('mergeChat messages: a tail that is the start of another is not added twice', async () => {
  const r = await rules();
  const X1 = msg('user', 'x1'), X2 = msg('assistant', 'x2'), Y1 = msg('user', 'y1');
  // mine shows x1, the start of a version theirs already has: no third version
  const theirs = frozen(chat(['q', 'a', { ...Y1, versions: [[X1, X2], [Y1]], vi: 1 }]));
  const out = r.mergeChat(r.UNKNOWN, frozen(chat(['q', 'a', X1])), theirs, CTX);
  same(out.chat.messages[2].versions, [[X1, X2], [Y1]]); is(out.chat.messages[2].vi, 0);
  same(stripV(out.chat.messages[2]), X1); same(out.chat.messages[3], X2); is(out.chat.messages.length, 4);
  // a version theirs has that is the start of mine's tail is replaced by the longer one, not kept beside it
  const short = frozen(chat(['q', 'a', { ...Y1, versions: [[X1], [Y1]], vi: 1 }]));
  const longer = r.mergeChat(r.UNKNOWN, frozen(chat(['q', 'a', X1, X2])), short, CTX);
  same(longer.chat.messages[2].versions, [[X1, X2], [Y1]]); is(longer.chat.messages[2].vi, 0); same(longer.chat.messages[3], X2);
});

test('mergeChat messages: versions already there are kept', async () => {
  const r = await rules();
  const A = msg('assistant', 'first answer'), B = msg('assistant', 'answer after Retry'), C = msg('assistant', 'the other device\'s answer');
  const mine = frozen(chat(['q', { ...B, versions: [[A], [B]], vi: 1 }])), theirs = frozen(chat(['q', C]));
  const m1 = r.mergeChat(r.UNKNOWN, mine, theirs, CTX).chat.messages[1];
  same(m1.versions, [[C], [A], [B]]); is(m1.vi, 2); same(stripV(m1), B);
});

test('fork: what mergeChat does with two tails, on its own', async () => {
  const r = await rules();
  const M = frozen(chat(['q', 'a', 'mine']).messages), T = frozen(chat(['q', 'a', 'theirs']).messages);
  same(r.fork(M, T, 2), r.mergeChat(r.UNKNOWN, frozen(chat(['q', 'a', 'mine'])), frozen(chat(['q', 'a', 'theirs']))).chat.messages);
  same(r.fork(M, T, 2)[2].versions, [[T[2]], [M[2]]]);
});

/* ---- the other fields, by fieldKind ---- */

test('mergeChat fields: max, min and or', async () => {
  const r = await rules();
  const mine = frozen(chat(['q'], { updatedAt: 9, createdAt: 1, unread: false, titled: true, archivedAt: 4 }));
  const theirs = frozen(chat(['q'], { updatedAt: 5, createdAt: 2, unread: true, archivedAt: 7 }));
  for (const base of [r.UNKNOWN, frozen(r.baseOf(chat(['q'], { updatedAt: 0, createdAt: 3, unread: false, titled: false, archivedAt: 0 })))]) {
    const c = r.mergeChat(base, mine, theirs, CTX).chat;
    is(c.updatedAt, 9); is(c.createdAt, 1); is(c.unread, true); is(c.titled, true); is(c.archivedAt, 7);
    same(c.asides, undefined);
  }
});

test('mergeChat fields: a set with a base loses what one side removed', async () => {
  const r = await rules();
  const b = frozen(r.baseOf(chat(['q'], { labels: ['a', 'b'], maskWords: ['Sofie'] })));
  const mine = frozen(chat(['q'], { labels: ['a', 'b', 'c'], maskWords: ['Sofie', 'Jan'] })), theirs = frozen(chat(['q'], { labels: ['b'], maskWords: [] }));
  const c = r.mergeChat(b, mine, theirs, CTX).chat;
  same(c.labels, ['b', 'c']); same(c.maskWords, ['Jan']); same(c.asides, undefined);
});

test('mergeChat fields: a set without a base is the union', async () => {
  const r = await rules();
  const c = r.mergeChat(r.UNKNOWN, frozen(chat(['q'], { labels: ['a', 'c'] })), frozen(chat(['q'], { labels: ['b', 'a'] })), CTX).chat;
  same(c.labels, ['b', 'a', 'c']);
});

test('mergeChat fields: labels emptied here (the key goes, ui/search.js) are removed, not brought back', async () => {
  const r = await rules();
  const b = frozen(r.baseOf(chat(['q'], { labels: ['a', 'b'] })));
  const { labels: _l, ...none } = chat(['q']);
  is(r.mergeChat(b, frozen({ ...none }), frozen(chat(['q'], { labels: ['a', 'b', 'c'] })), CTX).chat.labels.join(), 'c');
  // all of them gone on both sides together: no key, as the page writes it
  const out = r.mergeChat(b, frozen({ ...none }), frozen(chat(['q'], { labels: ['b'], title: 'Rome' })), CTX);
  is('labels' in out.chat, false); is(out.chat.title, 'Rome');
});

test('mergeChat fields: a map key by key, each value a choice', async () => {
  const r = await rules();
  const N = n => `⟦NAME-${n}⟧`;
  const b = frozen(r.baseOf(chat(['q'], { maskMap: { [N(1)]: 'Sofie', [N(5)]: 'Els' } })));
  const mine = frozen(chat(['q'], { maskMap: { [N(1)]: 'Sofie', [N(2)]: 'Jan', [N(4)]: 'Anna' } }));          // removed 5
  const theirs = frozen(chat(['q'], { maskMap: { [N(1)]: 'Sofie', [N(5)]: 'Els', [N(3)]: 'Piet', [N(4)]: 'Bert' } }));
  const out = r.mergeChat(b, mine, theirs, CTX);
  same(out.chat.maskMap, { [N(1)]: 'Sofie', [N(3)]: 'Piet', [N(4)]: 'Bert', [N(2)]: 'Jan' });
  same(out.notes, [{ code: 'kept-theirs', path: 'maskMap.' + N(4) }]); same(out.asides, []); same(out.chat.asides, undefined);
  // without a base nothing counts as removed
  same(Object.keys(r.mergeChat(r.UNKNOWN, mine, theirs, CTX).chat.maskMap).sort(), [N(1), N(2), N(3), N(4), N(5)]);
});

test('mergeChat fields: asides are a union by id', async () => {
  const r = await rules();
  const A1 = { id: 'x1', at: 1, dev: 'd2', path: 'title', value: 'one', why: 'no-base' }, A2 = { id: 'x2', at: 2, dev: 'd1', path: 'brief', value: 'two', why: 'no-base' };
  const c = r.mergeChat(r.UNKNOWN, frozen(chat(['q'], { asides: [A2, A1] })), frozen(chat(['q'], { asides: [A1] })), CTX).chat;
  same(c.asides, [A1, A2]);
});

test('mergeChat fields: text, choice and unknown give theirs and put mine aside, with why', async () => {
  const r = await rules();
  const doc = { title: 'Plan', versions: [{ text: 'mine' }], vi: 0 };
  const mine = frozen(chat(['q'], { title: 'Trip to Rome', projectId: 'p2', colour: 'blue', canvas: doc }));
  const theirs = frozen(chat(['q'], { title: 'Rome', projectId: 'p3', colour: 'green', canvas: { ...doc, versions: [{ text: 'theirs' }] }, brief: 'a short line' }));
  const aside = (p, value, why) => ({ id: r.sigOf([p, value]), at: 100, dev: 'd1', path: p, value, why });
  const b = frozen(r.baseOf(chat(['q'], { title: 'Trip', projectId: 'p1', colour: 'red' })));
  for (const [base, why] of [[b, 'both-changed'], [r.UNKNOWN, 'no-base']]) {
    const out = r.mergeChat(base, mine, theirs, CTX);
    is(out.chat.title, 'Rome'); is(out.chat.projectId, 'p3'); is(out.chat.colour, 'green'); same(out.chat.canvas, theirs.canvas);
    is(out.chat.brief, 'a short line');                                // mine had none: nothing to put aside
    const want = [aside('title', 'Trip to Rome', why), aside('projectId', 'p2', why), aside('colour', 'blue', why), aside('canvas', doc, why)];
    same(byPath(out.chat.asides), byPath(want)); same(byPath(out.asides), byPath(want)); is(out.kind, 'merged');
  }
});

/* ---- asides ---- */

test('mergeChat asides: deterministic, so merging twice gives one aside', async () => {
  const r = await rules();
  const mine = frozen(chat(['q'], { title: 'Trip to Rome' })), theirs = frozen(chat(['q'], { title: 'Rome' }));
  const first = r.mergeChat(r.UNKNOWN, mine, theirs, CTX);
  is(first.chat.asides.length, 1);
  const again = r.mergeChat(r.UNKNOWN, mine, frozen(first.chat), { now: 200, dev: 'd9' });
  same(again.chat.asides, first.chat.asides); same(again.asides, []);                // the first one stays, at 100 from d1
  same(r.mergeChat(r.UNKNOWN, frozen(first.chat), theirs, CTX).chat.asides, first.chat.asides);
  same(r.mergeChat(r.UNKNOWN, mine, theirs, { now: 300, dev: 'd3' }).chat.asides[0].id, first.chat.asides[0].id);
});

test('mergeChat asides: a dismissed aside stays dismissed', async () => {
  const r = await rules();
  const mine = frozen(chat(['q'], { title: 'Trip to Rome' })), theirs = frozen(chat(['q'], { title: 'Rome' }));
  const first = r.mergeChat(r.UNKNOWN, mine, theirs, CTX).chat;
  const gone = { id: first.asides[0].id, dismissed: 150 }, dismissed = frozen({ ...copy(first), asides: [gone] });
  // an old copy that still holds the value sends it again: it does not come back
  const again = r.mergeChat(r.UNKNOWN, mine, dismissed, CTX);
  same(again.chat.asides, [gone]); same(again.asides, []);
  same(r.mergeChat(r.UNKNOWN, frozen(first), dismissed, CTX).chat.asides, [gone]);
  same(r.mergeChat(r.UNKNOWN, dismissed, frozen(first), CTX).chat.asides, [gone]);
});

/* ---- whole cases ---- */

test('mergeChat: a pin against a message gives one chat with both', async () => {
  const r = await rules();
  const base = chat(['q', 'a']), mine = frozen(chat(['q', 'a'], { pinned: true })), theirs = frozen(chat(['q', 'a', 'q2', 'a2'], { updatedAt: 2 }));
  const out = r.mergeChat(frozen(r.baseOf(base)), mine, theirs, CTX);
  is(out.kind, 'merged'); is(out.chat.pinned, true); same(out.chat.messages, theirs.messages); is(out.chat.updatedAt, 2); same(out.asides, []);
  // without a base the pin cannot be told from an unpin: theirs stands and mine is kept aside, the messages all there
  const blind = r.mergeChat(r.UNKNOWN, mine, theirs, CTX);
  is(blind.chat.pinned, false); same(blind.chat.messages, theirs.messages);
  same(blind.asides.map(a => [a.path, a.value, a.why]), [['pinned', true, 'no-base']]);
});

test('mergeChat: two titles give theirs and an aside', async () => {
  const r = await rules();
  const out = r.mergeChat(frozen(r.baseOf(chat(['q']))), frozen(chat(['q'], { title: 'Trip to Rome' })), frozen(chat(['q'], { title: 'Rome' })), CTX);
  is(out.chat.title, 'Rome');
  same(out.chat.asides, [{ id: r.sigOf(['title', 'Trip to Rome']), at: 100, dev: 'd1', path: 'title', value: 'Trip to Rome', why: 'both-changed' }]);
});

test('mergeChat: the result is one chat, never a second', async () => {
  const r = await rules();
  // everything differs: messages, a text, a choice, an unknown key, a document
  const mine = frozen(chat(['q', 'mine'], { title: 'A', projectId: 'p1', colour: 'blue', canvas: { title: 'x', versions: [{ text: '1' }], vi: 0 }, plan: { steps: ['a'] } }));
  const theirs = frozen(chat(['q', 'theirs'], { title: 'B', projectId: 'p2', colour: 'red', canvas: { title: 'x', versions: [{ text: '2' }], vi: 0 }, plan: { steps: ['b'] } }));
  const out = r.mergeChat(r.UNKNOWN, mine, theirs, CTX);
  same(Object.keys(out).sort(), ['asides', 'chat', 'kind', 'notes']);
  is(out.kind, 'merged'); is(out.chat.id, 'c1'); is(out.chat.messages.length, 2);
  is(JSON.stringify(out).includes('"copy"'), false);
  for (const text of ['mine', 'theirs', '"A"', 'p1', 'blue', '"1"', '["a"]']) assert.ok(JSON.stringify(out.chat).includes(text), text + ' is in the one chat');
});

test('mergeChat: MULTI-COMPUTER 2.5\'s two examples (envId q)', async () => {
  const r = await rules();
  // base Default on; mine switches Quiet on, theirs switches Default off (none left: envId is not written, it stays)
  const b = frozen(r.baseOf(chat(['q'], { computers: [''], envId: '' })));
  const one = r.mergeChat(b, frozen(chat(['q'], { computers: ['', 'q'], envId: 'q' })), frozen(chat(['q'], { computers: [], envId: '' })), CTX);
  same(one.chat.computers, ['q']); is(one.chat.envId, 'q'); same(one.asides, []);
  // no base, mine ['q'], theirs ['']
  const two = r.mergeChat(r.UNKNOWN, frozen(chat(['q'], { computers: ['q'], envId: 'q' })), frozen(chat(['q'], { computers: [''], envId: '' })), CTX);
  same(two.chat.computers, ['', 'q']); is(two.chat.envId, 'q'); same(two.asides, []);
});

test('mergeChat: envId follows the merged computers without an aside, and is a choice without them', async () => {
  const r = await rules();
  // both switched one on: the main one is the last of the merged list, whichever side's it is
  const b = frozen(r.baseOf(chat(['q'], { computers: ['', 'q'], envId: 'q' })));
  const both = r.mergeChat(b, frozen(chat(['q'], { computers: ['', 'q', 'r'], envId: 'r' })), frozen(chat(['q'], { computers: ['', 'q', 's'], envId: 's' })), CTX);
  same(both.chat.computers, ['', 'q', 's', 'r']); is(both.chat.envId, 'r'); same(both.asides, []);
  // a pick made only here (sandbox/menu.js pickEnv writes envId alone) stays
  const pick = r.mergeChat(b, frozen(chat(['q'], { computers: ['', 'q'], envId: 'z' })), frozen(chat(['q'], { computers: ['', 'q'], envId: 'q', title: 'Rome' })), CTX);
  is(pick.chat.envId, 'z'); is(pick.chat.title, 'Rome');
  // no computers: today's choice, theirs, with mine aside
  const old = r.mergeChat(r.UNKNOWN, frozen(chat(['q'], { envId: 'a' })), frozen(chat(['q'], { envId: 'b' })), CTX);
  is(old.chat.envId, 'b'); same(old.asides.map(a => [a.path, a.value]), [['envId', 'a']]);
});

test('mergeChat: computers never change updatedAt', async () => {
  const r = await rules();
  const b = frozen(r.baseOf(chat(['q'], { computers: [''], envId: '', updatedAt: 5 })));
  const out = r.mergeChat(b, frozen(chat(['q'], { computers: ['', 'q'], envId: 'q', updatedAt: 5 })), frozen(chat(['q'], { computers: ['', 'r'], envId: 'r', updatedAt: 5 })), { now: 999, dev: 'd1' });
  same(out.chat.computers, ['', 'r', 'q']); is(out.chat.updatedAt, 5);
});

test('mergeChat: deep-frozen inputs are not changed', async () => {
  const r = await rules();
  const base = chat(['q', 'a'], { labels: ['a'], maskMap: { '⟦NAME-1⟧': 'Sofie' }, computers: [''], envId: '' });
  const mine = chat(['q', 'a', 'mine', { ...msg('assistant', 'b'), versions: [[msg('assistant', 'old')], [msg('assistant', 'b')]], vi: 1 }],
    { title: 'A', labels: ['a', 'b'], maskMap: { '⟦NAME-1⟧': 'Sofie', '⟦NAME-2⟧': 'Jan' }, computers: ['', 'q'], envId: 'q', asides: [{ id: 'k', dismissed: 3 }], _slim: true });
  const theirs = chat(['q', 'a', 'theirs', msg('user', 'run', { task: 't', at: 2 })], { title: 'B', labels: [], maskMap: {}, computers: [], envId: '', asides: [{ id: 'k', at: 1, dev: '', path: 'title', value: 'x', why: 'no-base' }] });
  const before = JSON.stringify([base, mine, theirs]), b = frozen(r.baseOf(base));
  for (const x of [b, r.UNKNOWN]) { r.mergeChat(x, frozen(mine), frozen(theirs), CTX); r.mergeChat(x, frozen(theirs), frozen(mine), CTX); }
  r.unslim(frozen(mine), frozen(theirs)); r.fork(frozen(mine.messages), frozen(theirs.messages), 2);
  is(JSON.stringify([base, mine, theirs]), before);
});

test('mergeChat and unslim never read the clock; without ctx an aside has at 0 and dev \'\'', async () => {
  const r = await rules();
  const RealDate = globalThis.Date, stop = () => { throw new Error('the clock was read'); };
  const Fake = function () { stop(); }; Fake.now = stop;
  globalThis.Date = Fake;
  let out;
  try {
    out = r.mergeChat(r.UNKNOWN, frozen(chat(['q', 'x'], { title: 'Trip to Rome' })), frozen(chat(['q', 'y'], { title: 'Rome' })));
    r.unslim(frozen(chat(['q'], { _slim: true })), frozen(chat(['q'])));
  } finally { globalThis.Date = RealDate; }
  same(out.asides.map(a => [a.at, a.dev]), [[0, '']]);
});

/* ---- unslim ---- */

// A chat as core/local.js writes it when storage is full (withoutFiles): every attached image or document becomes a
// line of text with its file name, marked dropped, and a run keeps no charts and no file bytes (runsWithout).
const PIC = { type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'iVBORw0KGgo=' }, fileName: 'a.png' };
const PDF = { type: 'document', source: { type: 'base64', media_type: 'application/pdf', data: 'JVBERi0=' }, fileName: 'b.pdf' };
const RUN = { code: 'print(1)', out: '1', imgs: ['data:image/png;base64,AAA='], files: [{ name: 'x.csv', b64: 'eA==' }] };
const dropped = b => ({ type: 'text', text: `[Attachment "${b.fileName || 'file'}" was not kept in storage]`, fileName: b.fileName, dropped: true });
const full = () => chat([msg('user', 'look', { content: [{ type: 'text', text: 'look' }, PIC, PDF] }), msg('assistant', 'seen', { runs: { r1: RUN } })]);
const slimOf = c => ({ ...c, _slim: true, messages: c.messages.map(m => ({ ...m,
  ...(m.runs ? { runs: Object.fromEntries(Object.entries(m.runs).map(([k, x]) => [k, { ...x, imgs: [], files: x.files.map(({ b64, ...f }) => f), slim: true }])) } : {}),
  content: m.content.map(b => b.type === 'image' || b.type === 'document' ? dropped(b) : b) })) });

test('unslim: an attachment comes back at the same place and file name', async () => {
  const r = await rules();
  const server = frozen(full()), local = frozen({ ...slimOf(full()), pinned: true });
  const out = r.unslim(local, server);
  same(out.messages, server.messages); is('_slim' in out, false); is(out.pinned, true);
  same(out.messages[0].content.map(b => b.fileName), [undefined, 'a.png', 'b.pdf']);
});

test('unslim: a message changed here keeps its placeholder', async () => {
  const r = await rules();
  const server = frozen(full()), slim = slimOf(full());
  const edited = { ...slim.messages[0], content: [{ type: 'text', text: 'look at these' }, ...slim.messages[0].content.slice(1)] };
  const local = frozen({ ...slim, messages: [edited, slim.messages[1], msg('user', 'asked here')] });
  const out = r.unslim(local, server);
  same(out.messages[0], edited); same(out.messages[1], server.messages[1]); same(out.messages[2], msg('user', 'asked here'));
  // a placeholder whose place on the server holds another file is kept too
  const moved = frozen({ ...server, messages: [{ ...server.messages[0], content: [server.messages[0].content[0], { ...PIC, fileName: 'other.png' }, PDF] }, server.messages[1]] });
  same(r.unslim(frozen(slimOf(full())), moved).messages[0], slimOf(full()).messages[0]);
});

test('unslim: a chat that is not slim is unchanged', async () => {
  const r = await rules();
  const local = frozen(chat(['q', 'a'])), out = r.unslim(local, frozen(full()));
  is(out, local); same(out, chat(['q', 'a']));
});

test('unslim, then mergeChat: what was written on a slim copy stays, and its attachments come back (slim-copy-overwrites-edits)', async () => {
  const r = await rules();
  // storage was full, so this device kept a slim copy; then the person asked a follow-up and got an answer
  const server = frozen(full()), slim = slimOf(full());
  const local = frozen({ ...slim, updatedAt: 2, messages: [...slim.messages, msg('user', 'and now?'), msg('assistant', 'the reply')] });
  const out = r.mergeChat(r.UNKNOWN, r.unslim(local, server), server, CTX);
  is(out.kind, 'mine'); same(out.chat.messages, [...server.messages, msg('user', 'and now?'), msg('assistant', 'the reply')]);
  is('_slim' in out.chat, false);
});
