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
  // ... and goes last in the list, so that envId is the last key there too (core/computers.js reads it so anyway)
  same(pick.chat.computers, ['', 'q', 'z']);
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

// The rules of the computers themselves (core/computers.js), for the copies below: switched with a time, as the page
// switches (sandbox/envs.js switchComputer), and computersOf, as the page reads the merged chat.
const computers = () => import(pathToFileURL(path.join(__dirname, '..', '..', 'web', 'app', 'core', 'computers.js')).href);
const seen = async c => (await computers()).computersOf(c);

test('mergeChat without a base: a computer switched off on one device stays off when the other only wrote something', async () => {
  // Release 1 merges a chat changed on both devices without a base (p1Incoming row 6): a set would be the union then.
  const r = await rules(), { switched } = await computers();
  const before = chat(['q', 'a'], { computers: ['', 'cquiet'], envId: 'cquiet' });
  const off = { ...before, ...switched(before, 'cquiet', false, '', 2000) }, wrote = { ...copy(before), messages: [...before.messages, msg('user', 'q2'), msg('assistant', 'a2')], updatedAt: 9 };
  for (const [m, t] of [[off, wrote], [wrote, off]]) {
    const out = r.mergeChat(r.UNKNOWN, frozen(copy(m)), frozen(copy(t)), CTX).chat;
    same([await seen(out), out.computers, out.envId], [[''], [''], ''], 'what the other device switched off stays off');
    is(out.messages.length, 4, 'the message is kept');
    same(out.computersAt, { cquiet: 2000 });
  }
  // Every one switched off stays off.
  const none = { ...off, ...switched(off, '', false, '', 2001) };
  for (const [m, t] of [[none, wrote], [wrote, none]]) same(await seen(r.mergeChat(r.UNKNOWN, frozen(copy(m)), frozen(copy(t)), CTX).chat), []);
  // One switched on is kept (guard), and so is one switched off and on again later.
  const on = { ...before, ...switched(before, 'cfront', true, '', 2000) };
  for (const [m, t] of [[on, wrote], [wrote, on]]) same(await seen(r.mergeChat(r.UNKNOWN, frozen(copy(m)), frozen(copy(t)), CTX).chat), ['', 'cquiet', 'cfront']);
  const again = { ...off, ...switched(off, 'cquiet', true, '', 3000) };
  for (const [m, t] of [[off, again], [again, off]]) same(await seen(r.mergeChat(r.UNKNOWN, frozen(copy(m)), frozen(copy(t)), CTX).chat), ['', 'cquiet']);
  // Two devices switch different ones off at once: both stay off, and envId is the one left.
  const three = chat(['q', 'a'], { computers: ['', 'cquiet', 'cfront'], envId: 'cfront' });
  const b = { ...three, ...switched(three, 'cfront', false, '', 2000) }, a = { ...three, ...switched(three, 'cquiet', false, '', 2100) };
  for (const [m, t] of [[b, a], [a, b]]) { const out = r.mergeChat(r.UNKNOWN, frozen(copy(m)), frozen(copy(t)), CTX).chat; same([out.computers, out.envId], [[''], '']); }
  // With a base the set already does it: what one side took out goes (2.5's first example, through the times too).
  const base = frozen(r.baseOf(chat(['q'], { computers: [''], envId: '' }))), plain = chat(['q'], { computers: [''], envId: '' });
  const quiet = { ...plain, ...switched(plain, 'q', true, '', 10) }, noDefault = { ...plain, ...switched(plain, '', false, '', 11) };
  const one = r.mergeChat(base, frozen(copy(quiet)), frozen(copy(noDefault)), CTX);
  same([one.chat.computers, one.chat.envId, one.chat.computersAt, one.asides], [['q'], 'q', { q: 10, '': 11 }, []]);
});

test('mergeChat: envId is the last of the merged computers; a value one side changed is not kept for itself', async () => {
  const r = await rules();
  const three = frozen(r.baseOf(chat(['q'], { computers: ['', 'cquiet', 'cfront'], envId: 'cfront' })));
  // One side switches off the main one, the other another one: Default is left, and is the main one.
  for (const [m, t] of [[{ computers: ['', 'cquiet'], envId: 'cquiet' }, { computers: ['', 'cfront'], envId: 'cfront' }], [{ computers: ['', 'cfront'], envId: 'cfront' }, { computers: ['', 'cquiet'], envId: 'cquiet' }]]) {
    const out = r.mergeChat(three, frozen(chat(['q'], m)), frozen(chat(['q'], t)), CTX).chat;
    same([out.computers, out.envId, await seen(out)], [[''], '', ['']]);
  }
  // One side makes Default the main one again, the other switches one off: envId is the last key.
  const out = r.mergeChat(three, frozen(chat(['q'], { computers: ['cquiet', 'cfront', ''], envId: '' })), frozen(chat(['q'], { computers: ['', 'cfront'], envId: 'cfront' })), CTX).chat;
  is(out.envId, out.computers[out.computers.length - 1], JSON.stringify(out));
  same(out.asides, undefined);
});

test('mergeChat: a move of a page that knows only envId is kept as the main computer, last in the list', async () => {
  const r = await rules(), { switched } = await computers();
  const two = chat(['q', 'a'], { computers: ['', 'cquiet'], envId: 'cquiet' });
  // Without a base: the older page moved the chat while this one wrote a message (design 2.4).
  const moved = { ...copy(two), envId: 'cstill' }, wrote = { ...copy(two), messages: [...two.messages, msg('user', 'q2'), msg('assistant', 'a2')] };
  for (const [m, t] of [[moved, wrote], [wrote, moved]]) {
    const out = r.mergeChat(r.UNKNOWN, frozen(copy(m)), frozen(copy(t)), CTX);
    same([out.chat.computers, out.chat.envId, await seen(out.chat), out.asides], [['', 'cquiet', 'cstill'], 'cstill', ['', 'cquiet', 'cstill'], []]);
  }
  // With a base: the older page moved it while another device switched a computer on, whichever side merges.
  const b = frozen(r.baseOf(two)), older = { ...copy(two), envId: 'z' }, newer = { ...copy(two), computers: ['', 'cquiet', 's'], envId: 's' };
  for (const [m, t] of [[older, newer], [newer, older]]) {
    const out = r.mergeChat(b, frozen(copy(m)), frozen(copy(t)), CTX);
    same([out.chat.computers, out.chat.envId, out.asides], [['', 'cquiet', 's', 'z'], 'z', []]);
  }
  // Both copies moved it, each to another computer: theirs is the main one, and mine is kept aside, as for a choice.
  const twoMoves = r.mergeChat(r.UNKNOWN, frozen({ ...copy(two), envId: 'cback' }), frozen({ ...copy(wrote), envId: 'cstill' }), CTX);
  same([twoMoves.chat.computers, twoMoves.chat.envId, twoMoves.asides.map(a => [a.path, a.value])], [['', 'cquiet', 'cstill'], 'cstill', [['envId', 'cback']]]);
  // A pick of a computer that is on but not the main one (envId in the list, not its last) makes it the main one.
  const toDefault = { ...copy(two), envId: '' };
  for (const [m, t] of [[toDefault, wrote], [wrote, toDefault]]) same((r.mergeChat(r.UNKNOWN, frozen(copy(m)), frozen(copy(t)), CTX).chat).computers.slice(-1), ['']);
  const bt = frozen(r.baseOf(two)), out = r.mergeChat(bt, frozen(copy(toDefault)), frozen({ ...copy(two), title: 'Rome' }), CTX).chat;
  same([out.computers, out.envId, out.title], [['cquiet', ''], '', 'Rome']);
  // A move the base says that side did not make is not one: the other side's switch decides.
  const keptBase = frozen(r.baseOf(moved)), gone = r.mergeChat(keptBase, frozen(copy(moved)), frozen({ ...copy(moved), computers: [''], envId: '' }), CTX).chat;
  same([gone.computers, gone.envId], [[''], '']);
  // An older page's move to a computer this page switched off with a time, without a base: the switch decides, as the
  // move may be older (a copy that still holds it), and a computer switched off does not come back.
  const here = chat(['q', 'a'], { computers: ['', 'cquiet', 'cback'], envId: 'cback' });
  const off = { ...here, ...switched(here, 'cback', false, '', 3000), messages: [...here.messages, msg('user', 'q2'), msg('assistant', 'a2')] }, stale = { ...copy(two), envId: 'cback' };
  for (const [m, t] of [[off, stale], [stale, off]]) same(await seen(r.mergeChat(r.UNKNOWN, frozen(copy(m)), frozen(copy(t)), CTX).chat), ['', 'cquiet']);
});

test('mergeChat: an older page\'s proposal that moved envId keeps it aside once this chat has computers switched', async () => {
  // p1Legacy merges a proposal of a page that knows only envId as mine (mergeChat(UNKNOWN, proposal, here)).
  const r = await rules();
  const plain = r.mergeChat(r.UNKNOWN, frozen(chat(['q'], { envId: 'cstill' })), frozen(chat(['q'], { envId: 'cquiet' })), CTX);
  same([plain.chat.envId, plain.asides.map(a => [a.path, a.value, a.why])], ['cquiet', [['envId', 'cstill', 'no-base']]]);
  const listed = r.mergeChat(r.UNKNOWN, frozen(chat(['q'], { envId: 'cstill' })), frozen(chat(['q'], { computers: ['', 'cquiet'], envId: 'cquiet' })), CTX);
  same([listed.chat.computers, listed.chat.envId, listed.asides.map(a => [a.path, a.value, a.why])], [['', 'cquiet'], 'cquiet', [['envId', 'cstill', 'no-base']]]);
  // The same value, or a copy of this page with a list, gives none.
  same(r.mergeChat(r.UNKNOWN, frozen(chat(['q'], { envId: 'cquiet', updatedAt: 9 })), frozen(chat(['q'], { computers: ['', 'cquiet'], envId: 'cquiet' })), CTX).asides, []);
  same(r.mergeChat(r.UNKNOWN, frozen(chat(['q'], { computers: ['', 'cfront'], envId: 'cfront' })), frozen(chat(['q'], { computers: ['', 'cquiet'], envId: 'cquiet' })), CTX).asides, []);
  // A proposal whose computer the other copy switched off since (with a time) is not kept aside: the switch decides.
  const offThere = chat(['q'], { computers: ['', 'cquiet'], envId: 'cquiet', computersAt: { cstill: 2000 } });
  same(r.mergeChat(r.UNKNOWN, frozen(chat(['q'], { envId: 'cstill' })), frozen(offThere), CTX).asides, []);
});

test('mergeChat without a base: a one-computer chat (envId alone) keeps nothing aside when the other device switched a computer on', async () => {
  // A chat of an older page, or one this page pinned by its first command (core/computers.js pinOf), has envId alone.
  // Its computer is still on in the merged chat, so nothing was decided twice: no "Kept aside" for the person to press.
  const r = await rules(), { switched } = await computers();
  for (const one of [{ envId: 'cquiet' }, { envId: '' }]) {
    const pinned = chat(['q', 'a'], one), wrote = { ...copy(pinned), messages: [...pinned.messages, msg('user', 'q2'), msg('assistant', 'a2')] };
    const on = { ...copy(pinned), ...switched(pinned, 'cfront', true, '', 2000) };
    for (const [m, t] of [[wrote, on], [on, wrote]]) {
      const out = r.mergeChat(r.UNKNOWN, frozen(copy(m)), frozen(copy(t)), CTX);
      same([await seen(out.chat), out.chat.envId, out.asides, out.chat.messages.length], [[one.envId, 'cfront'], 'cfront', [], 4], JSON.stringify(one));
    }
    // The other device switched this chat's computer off and another on: that switch decides, and nothing goes aside.
    const away = { ...on, ...switched(on, one.envId, false, '', 2100) };
    const out = r.mergeChat(r.UNKNOWN, frozen(copy(wrote)), frozen(copy(away)), CTX);
    same([await seen(out.chat), out.asides], [['cfront'], []], JSON.stringify(one));
  }
});

test('mergeChat: an older page picks again a computer this page switched off before; the pick is kept, with and without a base', async () => {
  // The older page (it knows only envId) pulled the switch-off with its time and then picked that computer, while this
  // page wrote a message: the pick is newer than the switch, so the chat runs where the person moved it.
  const r = await rules(), { switched, mainOf } = await computers();
  const start = chat(['q', 'a'], { computers: ['', 'cquiet'], envId: 'cquiet' });
  const off = { ...start, ...switched(start, 'cquiet', false, '', 2000) }, pick = { ...copy(off), envId: 'cquiet' };
  const wrote = { ...copy(off), messages: [...off.messages, msg('user', 'q2'), msg('assistant', 'a2')], updatedAt: 9 };
  for (const base of [r.UNKNOWN, frozen(r.baseOf(off))]) for (const [m, t] of [[wrote, pick], [pick, wrote]]) {
    const out = r.mergeChat(base, frozen(copy(m)), frozen(copy(t)), CTX);
    same([mainOf(out.chat), out.chat.envId, out.chat.computers, out.chat.messages.length, out.asides], ['cquiet', 'cquiet', ['', 'cquiet'], 4, []]);
  }
  // Guard: a move the older page made before this page switched that computer off stays off (the copy only still holds it).
  const moved = { ...copy(start), envId: 'cback' };
  const read = { ...moved, ...switched(moved, 'cback', false, '', 3000), messages: [...start.messages, msg('user', 'q2'), msg('assistant', 'a2')] };
  const stale = { ...copy(moved), messages: [...start.messages, msg('user', 'q3')] };
  for (const [m, t] of [[read, stale], [stale, read]]) same(await seen(r.mergeChat(r.UNKNOWN, frozen(copy(m)), frozen(copy(t)), CTX).chat), ['', 'cquiet']);
});

test('mergeChat: computersAt is each computer\'s latest time of both copies, with or without a base', async () => {
  const r = await rules();
  const m = chat(['q'], { computers: [''], envId: '', computersAt: { a: 5, b: 9 } }), t = chat(['q'], { computers: [''], envId: '', computersAt: { a: 7, c: 1 }, title: 'R' });
  same(r.mergeChat(r.UNKNOWN, frozen(copy(m)), frozen(copy(t)), CTX).chat.computersAt, { a: 7, b: 9, c: 1 });
  same(r.mergeChat(frozen(r.baseOf(chat(['q'], { computers: [''], envId: '' }))), frozen(copy(m)), frozen(copy(t)), CTX).chat.computersAt, { a: 7, b: 9, c: 1 });
  // Neither has times: none is written.
  is('computersAt' in r.mergeChat(r.UNKNOWN, frozen(chat(['q'], { computers: ['a'], envId: 'a' })), frozen(chat(['q'], { computers: ['b'], envId: 'b' })), CTX).chat, false);
  is(r.fieldKind('computersAt'), 'derived');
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

/* ---- a message deleted (core/cut.js, chat.cut) ---- */

// Delete message (ui/message-delete.js) takes a question and its reply out of the chat, Delete reply a reply; chat.cut
// keeps a mark of each message that went, with the message before it (cutMark). Without the rule below every merge with
// a copy that still holds it (P1 merges a chat changed here with UNKNOWN, p1Incoming row 6) brings it back: whole when it
// was at the end (theirs holds all of mine and more), as versions when it was in the middle (fork).
const marksOf = async (list, from, to) => { const r = await rules(); return list.slice(from, to).map((m, k) => r.cutMark(list[from + k - 1], m)); };
const QA = ['q1', 'r1', 'q2', 'r2', 'q3', 'r3'].map((t, i) => msg(i % 2 ? 'assistant' : 'user', t));
const textsOf = c => c.messages.map(m => m.content.map(b => b.text).join('+'));
const noVersions = c => c.messages.every(m => !m.versions);

test('a message deleted here stays deleted when theirs still holds it', async () => {
  const r = await rules(), cut = await marksOf(QA, 2, 4);
  const mine = frozen(chat(QA.slice(0, 2), { cut })), theirs = frozen(chat(QA.slice(0, 4)));
  const out = r.mergeChat(r.UNKNOWN, mine, theirs, CTX);
  same(textsOf(out.chat), ['q1', 'r1']); is(out.kind, 'mine'); same(out.notes, []);
  same(out.chat.cut, cut);
});

test('a message deleted here stays deleted when theirs still holds it and theirs added after it', async () => {
  const r = await rules(), cut = await marksOf(QA, 2, 4);
  const mine = frozen(chat(QA.slice(0, 2), { cut })), theirs = frozen(chat(QA));
  const out = r.mergeChat(r.UNKNOWN, mine, theirs, CTX);
  same(textsOf(out.chat), ['q1', 'r1', 'q3', 'r3']); same(out.notes, [], 'no forked note'); is(noVersions(out.chat), true);
  // and the same with the copies the other way round: the deleting side is theirs
  const back = r.mergeChat(r.UNKNOWN, frozen(chat(QA)), frozen(chat(QA.slice(0, 2), { cut })), CTX);
  same(textsOf(back.chat), ['q1', 'r1', 'q3', 'r3']); same(back.notes, []); same(back.chat.cut, cut);
});

test('a message deleted in the middle: no versions', async () => {
  const r = await rules(), cut = await marksOf(QA, 2, 4);
  const mine = frozen(chat([...QA.slice(0, 2), ...QA.slice(4)], { cut })), theirs = frozen(chat(QA));
  const out = r.mergeChat(r.UNKNOWN, mine, theirs, CTX);
  same(textsOf(out.chat), ['q1', 'r1', 'q3', 'r3']); same(out.notes, []); is(noVersions(out.chat), true);
  // a reply alone in the middle: its question then stands before the next one
  const one = await marksOf(QA, 3, 4);
  const reply = r.mergeChat(r.UNKNOWN, frozen(chat([...QA.slice(0, 3), ...QA.slice(4)], { cut: one })), frozen(chat(QA)), CTX);
  same(textsOf(reply.chat), ['q1', 'r1', 'q2', 'q3', 'r3']); same(reply.notes, []); is(noVersions(reply.chat), true);
});

test('a message deleted, with a base: the delete here and the addition there both stay', async () => {
  const r = await rules(), cut = await marksOf(QA, 2, 4);
  const base = frozen(r.baseOf(chat(QA.slice(0, 4))));
  const mine = frozen(chat(QA.slice(0, 2), { cut, updatedAt: 2 })), theirs = frozen(chat(QA, { updatedAt: 3 }));
  const out = r.mergeChat(base, mine, theirs, CTX);
  same(textsOf(out.chat), ['q1', 'r1', 'q3', 'r3']); same(out.notes, []); is(out.kind, 'merged');
  same(out.chat.cut, cut); is(out.chat.updatedAt, 3);
  // only this side changed the chat since the base: mine as it is
  const alone = r.mergeChat(base, mine, frozen(chat(QA.slice(0, 4))), CTX);
  is(alone.kind, 'mine'); same(textsOf(alone.chat), ['q1', 'r1']);
});

test('the same question asked twice: only the one deleted goes', async () => {
  const r = await rules();
  // "continue" twice, with different replies; the first pair is deleted on mine
  const list = [msg('user', 'q1'), msg('assistant', 'r1'), msg('user', 'continue'), msg('assistant', 'rA'), msg('user', 'continue'), msg('assistant', 'rB')];
  const cut = await marksOf(list, 2, 4), mine = frozen(chat([...list.slice(0, 2), ...list.slice(4)], { cut })), theirs = frozen(chat(list));
  const out = r.mergeChat(r.UNKNOWN, mine, theirs, CTX);
  same(textsOf(out.chat), ['q1', 'r1', 'continue', 'rB']); same(out.notes, []);
  const back = r.mergeChat(r.UNKNOWN, theirs, mine, CTX);
  same(textsOf(back.chat), ['q1', 'r1', 'continue', 'rB']); same(back.notes, []);
  // the second pair deleted, the same way
  const cut2 = await marksOf(list, 4, 6), mine2 = frozen(chat(list.slice(0, 4), { cut: cut2 }));
  same(textsOf(r.mergeChat(r.UNKNOWN, mine2, theirs, CTX).chat), ['q1', 'r1', 'continue', 'rA']);
  same(textsOf(r.mergeChat(r.UNKNOWN, theirs, mine2, CTX).chat), ['q1', 'r1', 'continue', 'rA']);
  // the very same reply twice: the deleting side keeps its second pair, which moved up to the place of the first
  const twice = [msg('user', 'q1'), msg('assistant', 'r1'), msg('user', 'continue'), msg('assistant', 'same'), msg('user', 'continue'), msg('assistant', 'same')];
  const cut3 = await marksOf(twice, 2, 4), mine3 = frozen(chat([...twice.slice(0, 2), ...twice.slice(4)], { cut: cut3 }));
  same(textsOf(r.mergeChat(r.UNKNOWN, mine3, frozen(chat(twice)), CTX).chat), ['q1', 'r1', 'continue', 'same']);
  same(textsOf(r.mergeChat(r.UNKNOWN, frozen(chat(twice)), mine3, CTX).chat), ['q1', 'r1', 'continue', 'same']);
});

test('a question with the text of a deleted one, asked after the same message where the delete was not seen, stays with its reply', async () => {
  const r = await rules();
  const deleted = [msg('user', 'q1'), msg('assistant', 'r1'), msg('user', 'c'), msg('assistant', 'rA')], cut = await marksOf(deleted, 2, 4);
  const theirs = frozen(chat(deleted.slice(0, 2), { cut }));
  const mine = frozen(chat([msg('user', 'q1'), msg('assistant', 'r1'), msg('user', 'c'), msg('assistant', 'rC')]));
  same(textsOf(r.mergeChat(r.UNKNOWN, mine, theirs, CTX).chat), ['q1', 'r1', 'c', 'rC']);
  same(textsOf(r.mergeChat(r.UNKNOWN, theirs, mine, CTX).chat), ['q1', 'r1', 'c', 'rC']);
  // a reply that has its mark goes alone, and the question before it stays
  same(r.withoutCut(mine.messages, [r.cutMark(mine.messages[2], mine.messages[3])]).map(m => m.content[0].text), ['q1', 'r1', 'c']);
});

test('a shortened copy of an attached file marks as the whole message', async () => {
  const r = await rules();
  const whole = full(), slim = r.slimChat(whole, { lockTag: '' });
  assert.notDeepStrictEqual(slim.messages[0], whole.messages[0], 'the copy is shortened');
  is(r.cutMark(undefined, slim.messages[0]), r.cutMark(undefined, whole.messages[0]));
  is(r.cutMark(slim.messages[0], slim.messages[1]), r.cutMark(whole.messages[0], whole.messages[1]));
  // and so does a file moved to the Sleutel server: its reference in the place of its bytes
  const moved = { ...whole.messages[0], content: [whole.messages[0].content[0], { type: 'image', stored: { chat: 'c1', fid: 'f1', size: 9 }, fileName: 'a.png' }, PDF] };
  is(r.cutMark(undefined, moved), r.cutMark(undefined, whole.messages[0]));
  // another text, another file, another role or another message before it: another mark
  const marks = new Set([r.cutMark(undefined, whole.messages[0]), r.cutMark(undefined, { ...whole.messages[0], content: [{ type: 'text', text: 'look!' }, PIC, PDF] }),
    r.cutMark(undefined, { ...whole.messages[0], content: [{ type: 'text', text: 'look' }, PIC] }), r.cutMark(undefined, { ...whole.messages[0], role: 'assistant' }),
    r.cutMark(msg('assistant', 'before'), whole.messages[0]), r.cutMark(undefined, { ...whole.messages[0], task: 't1' })]);
  is(marks.size, 6);
});

test('a copy the filter changed is never given back as it came', async () => {
  const r = await rules(), cut = await marksOf(QA, 2, 4);
  const out = r.mergeChat(r.UNKNOWN, frozen(chat(QA.slice(0, 2), { cut })), frozen(chat(QA)), CTX);
  is(out.kind, 'merged'); same(textsOf(out.chat), ['q1', 'r1', 'q3', 'r3']);
  const back = r.mergeChat(r.UNKNOWN, frozen(chat(QA)), frozen(chat(QA.slice(0, 2), { cut })), CTX);
  is(back.kind, 'merged'); same(textsOf(back.chat), ['q1', 'r1', 'q3', 'r3']);
});

test('cut merges as a set: the marks of both sides stay', async () => {
  const r = await rules(), a = await marksOf(QA, 2, 4), b = await marksOf(QA, 5, 6);
  const mine = frozen(chat([...QA.slice(0, 2), ...QA.slice(4)], { cut: a })), theirs = frozen(chat(QA.slice(0, 5), { cut: b }));
  const out = r.mergeChat(r.UNKNOWN, mine, theirs, CTX);
  same([...out.chat.cut].sort(), [...a, ...b].sort());
  same(textsOf(out.chat), ['q1', 'r1', 'q3'], 'both deletes stand');
  // with a base, a mark one side dropped (the oldest, past CUT_MAX) goes
  const base = frozen(r.baseOf(chat(QA.slice(0, 2), { cut: ['old', ...a] })));
  same(r.mergeChat(base, frozen(chat(QA.slice(0, 2), { cut: a, updatedAt: 2 })), frozen(chat(QA.slice(0, 2), { cut: ['old', ...a], title: 'Rome' })), CTX).chat.cut, a);
});

test('without cut on either side the merge is as before', async () => {
  const r = await rules();
  // a fork: both continued differently
  const mine = frozen(chat(['q1', 'r1', 'q2', 'mine'])), theirs = frozen(chat(['q1', 'r1', 'q2', 'theirs']));
  const out = r.mergeChat(r.UNKNOWN, mine, theirs, CTX);
  same(out.notes, [{ code: 'forked', at: 3 }]);
  same(out.chat.messages[3].versions.map(t => t.map(m => m.content[0].text)), [['theirs'], ['mine']]);
  is('cut' in out.chat, false);
  // an empty cut on both sides changes nothing of that
  const withEmpty = r.mergeChat(r.UNKNOWN, frozen({ ...copy(mine), cut: [] }), frozen({ ...copy(theirs), cut: [] }), CTX);
  same(withEmpty.notes, out.notes); same(withEmpty.chat.messages, out.chat.messages); same(withEmpty.chat.cut, []);
  // theirs holds all of mine and more
  const longer = r.mergeChat(r.UNKNOWN, frozen(chat(['q1', 'r1'])), frozen(chat(['q1', 'r1', 'q2', 'r2'])), CTX);
  is(longer.kind, 'theirs'); same(textsOf(longer.chat), ['q1', 'r1', 'q2', 'r2']);
});

/* ---- deletes one after the other, on one device or on both (core/cut.js cutChat, as ui/message-delete.js makes them) ---- */

// A message deleted after the one before it went marks with the one that stood before it then, which the other copy
// may not hold there (two pairs deleted one after the other at one place, a reply and then the next pair), or not at
// all (the device that deleted it had deleted its neighbour first, or the other device deleted that neighbour). Every
// way, what either side deleted stays deleted and what nobody deleted stays, in the merge both ways round, with the base
// and without it, and the same merge made again with either side changes nothing.
const cutLib = () => import(pathToFileURL(path.join(__dirname, '..', '..', 'web', 'app', 'core', 'cut.js')).href);
const deleteAt = async (c, ...at) => { const { cutChat } = await cutLib(); for (const i of at) { const x = cutChat(c, i); assert.ok(!x.why, `delete at ${i}: ${x.why}`); c = { ...c, messages: x.messages, cut: x.cut }; } return c; };
// Every text a chat holds, its messages and every version of them, all the way down.
const heldTexts = c => { const out = []; const walk = l => { for (const m of l || []) { if (!m || typeof m !== 'object') continue; out.push(m.content[0].text); (m.versions || []).forEach(walk); } }; walk(c.messages); return out; };
async function bothWays(start, a, b, want) {
  const r = await rules();
  for (const [name, base] of [['base', r.baseOf(start)], ['unknown', r.UNKNOWN]]) {
    for (const [dir, mine, theirs] of [['a<-b', a, b], ['b<-a', b, a]]) {
      const out = r.mergeChat(base, frozen(copy(mine)), frozen(copy(theirs)), CTX).chat;
      same(textsOf(out), want, `${name} ${dir}`);
      same(heldTexts(out), want, `${name} ${dir}: no version keeps more`);
      for (const w of [mine, theirs]) same(textsOf(r.mergeChat(r.UNKNOWN, frozen(copy(out)), frozen(copy(w)), CTX).chat), want, `${name} ${dir}: made again`);
    }
  }
}

test('two pairs deleted one after the other at one place: a copy that still holds both, and asked on, keeps neither', async () => {
  const start = chat(['About pears', 'Pears are soft.', 'And plums?', 'Plums are sweet.', 'And figs?', 'Figs are sticky.']);
  const a = await deleteAt(start, 2, 2);
  same(textsOf(a), ['About pears', 'Pears are soft.']);
  const b = { ...start, messages: [...start.messages, msg('user', 'say: Quinces are yellow.'), msg('assistant', 'Quinces are yellow.')] };
  await bothWays(start, a, b, ['About pears', 'Pears are soft.', 'say: Quinces are yellow.', 'Quinces are yellow.']);
});

test('two pairs deleted from the top, one after the other: a copy that asked on keeps neither', async () => {
  const start = chat(['q1', 'r1', 'q2', 'r2', 'q3', 'r3']);
  const a = await deleteAt(start, 0, 0);
  same(textsOf(a), ['q3', 'r3']);
  const b = { ...start, messages: [...start.messages, msg('user', 'q4'), msg('assistant', 'r4')] };
  await bothWays(start, a, b, ['q3', 'r3', 'q4', 'r4']);
});

test('a reply deleted and then the pair after it: a copy that asked on keeps neither', async () => {
  const start = chat(['q1', 'r1', 'q2', 'r2', 'q3', 'r3']);
  const a = await deleteAt(start, 3, 3);
  same(textsOf(a), ['q1', 'r1', 'q2']);
  const b = { ...start, messages: [...start.messages, msg('user', 'q4'), msg('assistant', 'r4')] };
  await bothWays(start, a, b, ['q1', 'r1', 'q2', 'q4', 'r4']);
});

test('neighbouring pairs deleted on two devices before they synced: neither comes back', async () => {
  const start = chat(['q0', 'r1', 'q2', 'r3', 'q4', 'r5']);
  const a = await deleteAt(start, 2);                        // q2 and r3
  const b0 = await deleteAt(start, 4);                       // q4 and r5, marked after r3, which a no longer holds
  const b = { ...b0, messages: [...b0.messages, msg('user', 'Q6'), msg('assistant', 'R7')] };
  await bothWays(start, a, b, ['q0', 'r1', 'Q6', 'R7']);
  // both deleted the same pair, and one of them the question after it first (marked after the pair)
  const s2 = chat(['q0', 'r1', 'q2', 'r3', 'q4', 'r5', 'q6', 'r7']);
  const a2 = await deleteAt(s2, 4, 2), b2 = await deleteAt(s2, 2);
  await bothWays(s2, a2, b2, ['q0', 'r1', 'q6', 'r7']);
});

test('a deleted pair does not come back through the versions of an earlier question that another device switched', async () => {
  const v0 = [msg('user', 'q1 old'), msg('assistant', 'r1 old')];
  const v1 = [msg('user', 'q1 new'), msg('assistant', 'r1 new'), msg('user', 'q2'), msg('assistant', 'r2')];
  const start = { ...chat([]), messages: [{ ...v1[0], versions: [v0, v1], vi: 1 }, ...v1.slice(1)] };
  const a = await deleteAt(start, 2);
  // b shows the other version: chat/versions.js has copied the tail it showed, the pair with it, into versions[1]
  const b = { ...start, messages: [{ ...v0[0], versions: [v0, v1], vi: 0 }, ...v0.slice(1)] };
  const r = await rules();
  for (const [name, base] of [['base', r.baseOf(start)], ['unknown', r.UNKNOWN]]) {
    for (const [dir, mine, theirs] of [['a<-b', a, b], ['b<-a', b, a]]) {
      const out = r.mergeChat(base, frozen(copy(mine)), frozen(copy(theirs)), CTX).chat, held = heldTexts(out);
      is(held.includes('q2') || held.includes('r2'), false, `${name} ${dir}: ${JSON.stringify(held)}`);
      for (const t of ['q1 old', 'r1 old', 'q1 new', 'r1 new']) is(held.includes(t), true, `${name} ${dir}: ${t} stays`);
    }
  }
  // a version left without its messages goes, and one version left is none
  const edited = { ...chat(['q1', 'r1']), messages: [msg('user', 'q1'), msg('assistant', 'r1'), { ...msg('user', 'q2 again'), versions: [[msg('user', 'q2'), msg('assistant', 'r2')], [msg('user', 'q2 again'), msg('assistant', 'r2 again')]], vi: 1 }, msg('assistant', 'r2 again')] };
  const cut = await marksOf([msg('user', 'q1'), msg('assistant', 'r1'), msg('user', 'q2'), msg('assistant', 'r2')], 2, 4);
  const out = r.mergeChat(r.UNKNOWN, frozen(chat(['q1', 'r1'], { cut })), frozen(edited), CTX).chat;
  same(textsOf(out), ['q1', 'r1', 'q2 again', 'r2 again']); is(noVersions(out), true);
});

// The same as a property: two devices start from one chat; each deletes (cutChat) and asks at random; their copies are
// merged both ways, with the base and without it. Every text is different, so a message is known by its text.
function rng(seed) { let s = Math.imul(seed, 2654435761) >>> 0 || 1; const f = () => { s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; s >>>= 0; return s / 4294967296; }; for (let i = 0; i < 8; i++) f(); return f; }
test('deletes and questions on two devices at random: nothing deleted comes back, nothing else is lost, a merge made again changes nothing', async () => {
  const r = await rules(), { cutChat } = await cutLib(), bad = [];
  for (let seed = 1; seed <= 1000; seed++) {
    const rand = rng(seed); let n = 0; const fresh = p => `${p}${seed}.${n++}`;
    const base = [];
    for (let i = Math.floor(rand() * 7); i > 0; i--) { base.push(msg('user', fresh('q'))); if (rand() < 0.9) base.push(msg('assistant', fresh('r'))); }
    const start = chat(base), gone = new Set(), added = new Set();
    const side = () => {
      let c = copy(start);
      for (let k = Math.floor(rand() * 5); k > 0; k--) {
        if (rand() < 0.55 && c.messages.length) {
          const x = cutChat(c, Math.floor(rand() * c.messages.length));
          if (x.why) continue;
          x.removed.forEach(m => gone.add(m.content[0].text)); c = { ...c, messages: x.messages, cut: x.cut };
        } else {
          const more = [msg('user', fresh('Q'))]; if (rand() < 0.85) more.push(msg('assistant', fresh('R')));
          more.forEach(m => added.add(m.content[0].text)); c = { ...c, messages: [...c.messages, ...more] };
        }
      }
      return c;
    };
    const a = side(), b = side();
    const want = [...base.map(m => m.content[0].text), ...added].filter(t => !gone.has(t));
    for (const [name, b0] of [['base', r.baseOf(start)], ['unknown', r.UNKNOWN]]) {
      for (const [dir, mine, theirs] of [['a<-b', a, b], ['b<-a', b, a]]) {
        const out = r.mergeChat(b0, mine, theirs, CTX).chat, held = new Set(heldTexts(out));
        const back = [...gone].filter(t => held.has(t)), lost = want.filter(t => !held.has(t));
        const again = [mine, theirs].some(w => { const y = r.mergeChat(r.UNKNOWN, out, w, CTX).chat; return canonOf(textsOf(y)) !== canonOf(textsOf(out)) || canonOf([...new Set(heldTexts(y))].sort()) !== canonOf([...held].sort()); });
        if (back.length || lost.length || again) bad.push({ seed, name, dir, back, lost, again });
      }
    }
  }
  same(bad.slice(0, 5), [], `${bad.length} failing merges`);
});
const canonOf = v => JSON.stringify(v);

/* ---- texts that repeat ('yes', 'continue', 'OK.'): chat.cut counts the messages that mark alike ---- */

// Two messages with the very same text after the very same message mark alike (cutMark). The cut counts them
// ('p.s', 'p.s~2', core/cut.js cutChat), and a merge takes from the other copy at most as many messages of a mark as
// it has copies: whole questions with their replies first, then replies alone, each with the nearest message before it
// that can have stood there when it went. Before, one mark took every message that read the same where a deleted one
// could have stood: a second lone question with the text of a deleted one (its reply had failed), or a second reply
// just like a deleted one, went with it, and what the other device asked after them came out as versions.
test('two lone questions with one text, the first deleted: the second stays, and so does what the other device asked on', async () => {
  const start = chat([msg('user', 'About figs'), msg('assistant', 'Figs are sweet.'), msg('user', 'Is that so?'), msg('user', 'Is that so?')]);
  const a = await deleteAt(start, 2);
  same(textsOf(a), ['About figs', 'Figs are sweet.', 'Is that so?']);
  const b = { ...start, messages: [...start.messages, msg('user', 'And dates?'), msg('assistant', 'Dates are sweeter.')] };
  await bothWays(start, a, b, ['About figs', 'Figs are sweet.', 'Is that so?', 'And dates?', 'Dates are sweeter.']);
  // both of them deleted, one after the other: both go, there as well
  const both = await deleteAt(start, 2, 2);
  same(textsOf(both), ['About figs', 'Figs are sweet.']);
  await bothWays(start, both, b, ['About figs', 'Figs are sweet.', 'And dates?', 'Dates are sweeter.']);
});

test('two replies that read the same, the first deleted: the second stays', async () => {
  const start = chat([msg('user', 'Check the logs'), msg('assistant', 'Done.'), msg('assistant', 'Done.')]);
  const a = await deleteAt(start, 1);
  same(textsOf(a), ['Check the logs', 'Done.']);
  const b = { ...start, messages: [...start.messages, msg('user', 'Thanks'), msg('assistant', 'You are welcome.')] };
  await bothWays(start, a, b, ['Check the logs', 'Done.', 'Thanks', 'You are welcome.']);
});

test('a message deleted after the other device took an earlier delete of one that marks alike: it goes there too', async () => {
  const r = await rules();
  const start = chat([msg('user', 'About figs'), msg('assistant', 'Figs are sweet.'), msg('user', 'yes'), msg('user', 'yes'), msg('user', 'And dates?')]);
  const a1 = await deleteAt(start, 2);
  // b has taken a's first delete (and asked on); then a deletes the second 'yes', which now stands where the first stood
  const b = r.mergeChat(r.UNKNOWN, frozen(copy({ ...start, messages: [...start.messages, msg('assistant', 'Dates are sweeter.')] })), frozen(copy(a1)), CTX).chat;
  same(textsOf(b), ['About figs', 'Figs are sweet.', 'yes', 'And dates?', 'Dates are sweeter.']);
  const a = await deleteAt(a1, 2);
  same(textsOf(a), ['About figs', 'Figs are sweet.', 'And dates?']);
  for (const [dir, mine, theirs] of [['a<-b', a, b], ['b<-a', b, a]]) {
    same(textsOf(r.mergeChat(r.UNKNOWN, frozen(copy(mine)), frozen(copy(theirs)), CTX).chat), ['About figs', 'Figs are sweet.', 'And dates?', 'Dates are sweeter.'], dir);
  }
});

test('two pairs that read the same, the second deleted: the first stays, and what the other device asked on', async () => {
  const start = chat([msg('user', 'yes'), msg('assistant', 'Done.'), msg('user', 'yes'), msg('assistant', 'Done.')]);
  const a = await deleteAt(start, 2);
  const b = { ...start, messages: [...start.messages, msg('user', 'Thanks')] };
  await bothWays(start, a, b, ['yes', 'Done.', 'Thanks']);
});

// A stated limit (sync-rules.js, above markOf): a mark cannot tell apart two messages with the very same text after
// messages with the very same text. Here the reply deleted is the second 'Done.' after a 'yes'; the first one, after the
// first 'yes', is taken in its place. Nothing that stays is lost: the copy that still had the deleted reply then stands
// beside the other as a version.
test('a stated limit: a reply that reads like an earlier one, after a question that reads like the earlier one\'s, may come back as a version, and nothing else is lost', async () => {
  const r = await rules();
  const start = chat([msg('user', 'yes'), msg('assistant', 'Done.'), msg('assistant', 'More to do.'), msg('user', 'yes'), msg('assistant', 'Done.')]);
  const a = await deleteAt(start, 4);
  const b = { ...start, messages: [...start.messages, msg('user', 'Thanks')] };
  for (const [name, base] of [['base', r.baseOf(start)], ['unknown', r.UNKNOWN]]) {
    for (const [dir, mine, theirs] of [['a<-b', a, b], ['b<-a', b, a]]) {
      const held = heldTexts(r.mergeChat(base, frozen(copy(mine)), frozen(copy(theirs)), CTX).chat);
      for (const t of ['yes', 'Done.', 'More to do.', 'Thanks']) is(held.includes(t), true, `${name} ${dir}: ${t} stays`);
    }
  }
});

// The same as a property: texts repeat often; one device deletes at random, the other asks on. Which messages went is
// known by a hidden id (mid) while they are deleted; the copies that are merged have no such id, as the page's messages
// have none, so where two orders of the same texts read the same the result is right either way. What the merge gives
// is checked as the person sees it: the texts of the chat as it should be, no version that keeps more, and the same
// merge made again changes nothing; for a chat in which two messages read the same after messages that read the same
// (the stated limit above) only that nothing which should stay is lost, in the chat or its versions.
test('texts that repeat, deleted on one device while the other asks on: nothing deleted comes back, nothing else is lost', async () => {
  const r = await rules(), { cutChat } = await cutLib(), bad = [];
  const bare = list => list.map(({ mid: _m, ...m }) => m);
  let limited = 0;
  for (let seed = 1; seed <= 1500; seed++) {
    const rand = rng(seed); let n = 0;
    const one = role => { const t = rand() < 0.35 ? (role === 'user' ? ['continue', 'yes'] : ['OK.', 'Done.'])[Math.floor(rand() * 2)] : `${role[0]}${seed}.${n}`; return msg(role, t, { mid: 'm' + n++ }); };
    const base = [];
    for (let i = 1 + Math.floor(rand() * 7); i > 0; i--) { base.push(one('user')); for (let k = rand() < 0.85 ? 1 + Math.floor(rand() * 2) : 0; k > 0; k--) base.push(one('assistant')); }
    const gone = new Set();
    let a = copy(chat(base));
    for (let k = 1 + Math.floor(rand() * 4); k > 0 && a.messages.length; k--) {
      const x = cutChat(a, Math.floor(rand() * a.messages.length));
      if (x.why) continue;
      x.removed.forEach(m => gone.add(m.mid)); a = { ...a, messages: x.messages, cut: x.cut };
    }
    const more = [];
    for (let k = Math.floor(rand() * 3); k > 0; k--) { more.push(one('user')); if (rand() < 0.8) more.push(one('assistant')); }
    const want = textsOf({ messages: [...base, ...more].filter(m => !gone.has(m.mid)) });
    const pairs = base.map((m, i) => canonOf([i ? base[i - 1].content[0].text : '', m.role, m.content[0].text]));
    const alike = pairs.some((p, i) => pairs.indexOf(p) !== i);
    if (alike) limited++;
    const start = chat(bare(base)), A = { ...a, messages: bare(a.messages) }, B = chat(bare([...base, ...more]));
    for (const [name, b0] of [['base', r.baseOf(start)], ['unknown', r.UNKNOWN]]) {
      for (const [dir, mine, theirs] of [['a<-b', A, B], ['b<-a', B, A]]) {
        const out = r.mergeChat(b0, mine, theirs, CTX).chat, got = textsOf(out), held = heldTexts(out);
        const left = [...held], lost = want.filter(t => { const at = left.indexOf(t); if (at < 0) return true; left.splice(at, 1); return false; });
        if (lost.length) { bad.push({ seed, name, dir, want, lost }); continue; }
        if (alike) continue;
        const again = [mine, theirs].some(w => canonOf(heldTexts(r.mergeChat(r.UNKNOWN, out, w, CTX).chat)) !== canonOf(held));
        if (canonOf(got) !== canonOf(want) || canonOf(held) !== canonOf(want) || again) bad.push({ seed, name, dir, want, got, held, again });
      }
    }
  }
  same(bad.slice(0, 3), [], `${bad.length} failing merges`);
  assert.ok(limited < 150, `${limited} chats of the limit: the property still checks most chats whole`);
});

// IMPROVE5 (n1): the chat of a scheduled task keeps what the person wrote, and the server takes out only the oldest runs
// of that task past 400 messages (api/lib/tasks.js withoutOldRuns). A device that wrote in that chat meanwhile got back a
// copy without its oldest runs and with the new one, and the merge forked the whole conversation at its first message.
// Now a copy of theirs that lacks only task messages of mine and adds only task messages at its end merges as mine
// without those task messages, then the new ones: no versions, no note. The scenarios of the probe (improve4-1
// recheck-2 task-merge.mjs): A own messages first, then 396 runs; B own messages in the middle; C own at the start and
// in the middle. The server cut its 2 oldest runs and added one run (question and result).
test('mergeChat messages: the chat of a task whose oldest runs the server took out does not fork; every own message stays, in order, and the new run comes after mine', async () => {
  const r = await rules();
  const runs = (n, from = 0) => Array.from({ length: n }, (x, k) => msg(k % 2 ? 'assistant' : 'user', 'run ' + (from + k), { task: 'task-1', at: 10 + from + k }));
  const own = (n, tag) => Array.from({ length: n }, (x, k) => msg(k % 2 ? 'assistant' : 'user', tag + ' ' + k, { at: 5000 + k }));
  const mineNew = [msg('user', 'my new question on the phone', { at: 9e12 }), msg('assistant', 'my new answer', { at: 9e12 + 1 })];
  const newRun = [msg('user', 'Weather today?', { task: 'task-1', at: 8e12 }), msg('assistant', 'Today: sunny.', { task: 'task-1', at: 8e12, provider: 'anthropic', model: 'claude-x' })];
  const texts = list => list.map(m => m.content[0].text);
  for (const [name, messages] of [['A', [...own(4, 'start'), ...runs(396)]], ['B', [...runs(200), ...own(4, 'mid'), ...runs(196, 200)]], ['C', [...own(2, 'start'), ...runs(200), ...own(2, 'mid'), ...runs(196, 200)]]]) {
    const before = chat(messages, { taskId: 'task-1' }), base = frozen(r.baseOf(before));
    const mine = frozen({ ...copy(before), messages: [...copy(messages), ...mineNew] });
    // What the server wrote: its copy without the 2 oldest runs of the task, and the new run at its end.
    const dropped = new Set(messages.filter(m => m.task).slice(0, 2));
    const theirs = frozen({ ...copy(before), messages: [...copy(messages.filter(m => !dropped.has(m))), ...newRun], updatedAt: 8e12, unread: true });
    for (const b of [base, r.UNKNOWN]) {
      const out = r.mergeChat(b, mine, theirs, CTX);
      is(out.chat.messages.some(m => m.versions), false, name + ': no versions');
      same(out.notes, [], name + ': no note');
      same(texts(out.chat.messages.filter(m => !m.task)), texts(mine.messages.filter(m => !m.task)), name + ': every own message, in order');
      same(texts(out.chat.messages.slice(-4)), [...texts(mineNew), ...texts(newRun)], name + ': the new run after the new messages of this device');
      is(out.chat.messages.length, mine.messages.length - 2 + 2, name + ': the 2 oldest runs gone, the new one there');
      same(r.mergeChat(r.UNKNOWN, frozen(out.chat), theirs, CTX).chat.messages, out.chat.messages, name + ': merged again, the same');
    }
  }
});

test('mergeChat messages: a copy that lacks a message of mine without a task, or adds one, still forks', async () => {
  const r = await rules();
  const run = (k, role = k % 2 ? 'assistant' : 'user') => msg(role, 'run ' + k, { task: 't1', at: 10 + k });
  const messages = [run(0), run(1), msg('user', 'my question', { at: 500 }), msg('assistant', 'its answer', { at: 501 }), run(2), run(3)];
  const mine = frozen(chat([...messages, msg('user', 'new here', { at: 900 })]));
  // theirs lacks an own message (not a task's): that is no cut of the server, so it forks as before
  const lacksOwn = frozen(chat([run(1), messages[3], run(2), run(3), run(4), run(5)]));
  const a = r.mergeChat(r.UNKNOWN, mine, lacksOwn, CTX);
  same(a.notes.map(n => n.code), ['forked']);
  // theirs cut a run and added a message that is no task's
  const addsOwn = frozen(chat([run(1), ...messages.slice(2), msg('user', 'asked on the laptop', { at: 950 })]));
  same(r.mergeChat(r.UNKNOWN, mine, addsOwn, CTX).notes.map(n => n.code), ['forked']);
  // No cut of the server, so every message of mine stays: a short chat (the server cuts only past 400 messages); a copy
  // the server went back to from a backup, which lacks the newest runs and not the oldest; and runs that hold words of
  // the person (edited here, or with versions).
  const runs = (n, from = 0) => Array.from({ length: n }, (x, k) => run(from + k));
  const keeps = (name, mineList, theirsList) => {
    const out = r.mergeChat(r.UNKNOWN, frozen(chat(mineList)), frozen(chat(theirsList)), CTX), texts = list => list.flatMap(m => [m.content[0].text, ...(m.versions || []).flat().map(x => x.content[0].text)]);
    for (const t of texts(mineList)) assert.ok(texts(out.chat.messages).includes(t), `${name}: “${t}” stays`);
  };
  const newRun = [msg('user', 'new run', { task: 't1', at: 8000 }), msg('assistant', 'its result', { task: 't1', at: 8000 })], mineNew = [msg('user', 'new here', { at: 900 })];
  keeps('short', [...runs(6), ...mineNew], [...runs(6).slice(2), ...newRun]);
  const long = [msg('user', 'own', { at: 1 }), msg('assistant', 'own answer', { at: 2 }), ...runs(398)];
  keeps('restored from a backup', [...long, ...mineNew], [...long.slice(0, -2), ...newRun]);
  const edited = [...long.slice(0, 2), { ...long[2], content: [{ type: 'text', text: 'the person changed this run' }], edited: 7 }, ...long.slice(3)];
  keeps('edited', [...edited, ...mineNew], [...long.slice(0, 2), ...long.slice(4), ...newRun]);
  const withVersions = [...long.slice(0, 2), { ...long[2], versions: [[long[2]], [msg('user', 'a version of the person', { at: 3 })]], vi: 1 }, ...long.slice(3)];
  keeps('versions', [...withVersions, ...mineNew], [...long.slice(0, 2), ...long.slice(4), ...newRun]);
  // IMPROVE5 fix round (check-server-and-privacy, must): a copy of theirs that is older than mine, as after the server
  // went back to last night's copy (restore.js): it still holds the oldest runs this device no longer has, and lacks the
  // newest. The runs of mine it holds further on are no cut of the server, and none of mine may go.
  keeps('an older copy (the server went back)', [...long.slice(0, 2), ...long.slice(4), ...newRun, ...mineNew], long);
  keeps('an older copy, nothing changed here', [...long.slice(0, 2), ...long.slice(4), ...newRun], long);
});

// IMPROVE5 fix round (check-person): the person deleted a pair of the chat of a task here (Delete message or Delete
// reply) while the server ran the task and took out its oldest run. The server still holds 400 messages; its copy read
// without the pair deleted here holds 398. It is the copy the server holds that says whether it cut, so this does not
// fork either, the pair stays deleted and the run the server took out does not come back.
test('mergeChat messages: a pair deleted here in the chat of a task whose oldest run the server took out does not fork either', async () => {
  const r = await rules();
  const runs = (n, from = 0) => Array.from({ length: n }, (x, k) => msg(k % 2 ? 'assistant' : 'user', 'run ' + (from + k), { task: 'task-1', at: 10 + from + k }));
  const own = (n, tag) => Array.from({ length: n }, (x, k) => msg(k % 2 ? 'assistant' : 'user', tag + ' ' + k, { at: 5000 + k }));
  const mineNew = [msg('user', 'my new question', { at: 9e12 }), msg('assistant', 'my new answer', { at: 9e12 + 1 })];
  const newRun = [msg('user', 'Weather today?', { task: 'task-1', at: 8e12 }), msg('assistant', 'Today: sunny.', { task: 'task-1', at: 8e12 })];
  const texts = list => list.map(m => m.content[0].text);
  for (const [name, messages, at] of [['an own pair near the end', [...runs(392), ...own(4, 'late'), ...runs(4, 392)], 392],
    ['the first own pair', [...own(4, 'start'), ...runs(396)], 0], ['a run in the middle', [...own(4, 'start'), ...runs(396)], 200]]) {
    const before = chat(messages, { taskId: 'task-1' }), base = frozen(r.baseOf(before)), cut = await marksOf(messages, at, at + 2);
    const gone = texts(messages.slice(at, at + 2));
    const mine = frozen({ ...copy(before), messages: [...copy([...messages.slice(0, at), ...messages.slice(at + 2)]), ...mineNew], cut });
    const dropped = new Set(messages.filter(m => m.task).slice(0, 2));
    const theirs = frozen({ ...copy(before), messages: [...copy(messages.filter(m => !dropped.has(m))), ...newRun], updatedAt: 8e12, unread: true });
    is(theirs.messages.length, 400, name + ': the server holds 400 messages');
    for (const b of [base, r.UNKNOWN]) {
      const out = r.mergeChat(b, mine, theirs, CTX), got = texts(out.chat.messages);
      is(out.chat.messages.some(m => m.versions), false, name + ': no versions');
      same(out.notes, [], name + ': no note');
      same(texts(out.chat.messages.filter(m => !m.task)), texts(mine.messages.filter(m => !m.task)), name + ': every own message, in order');
      for (const t of gone) is(got.includes(t), false, `${name}: “${t}” stays deleted`);
      for (const m of dropped) is(got.includes(m.content[0].text), false, `${name}: “${m.content[0].text}”, taken out by the server, does not come back`);
      same(got.slice(-4), [...texts(mineNew), ...texts(newRun)], name + ': the new run after the new messages of this device');
      is(out.chat.messages.length, mine.messages.length, name + ': the oldest run gone, the new one there');
      same(out.chat.cut, cut, name + ': the marks of the delete stay');
    }
  }
});

// A copy this device merged before (the server's cut and its run taken in after this device's new messages) that had
// not reached the server when the task ran again: the server cut again and added one more run. The runs it took out
// stay out, and the run both hold is there once (what the guard against an older copy must not refuse).
test('mergeChat messages: the chat of a task merged before, cut again by the server before this copy reached it, does not fork and holds each run once', async () => {
  const r = await rules();
  const run = k => [msg('user', 'run ' + k, { task: 'task-1', at: 10 + k }), msg('assistant', 'result ' + k, { task: 'task-1', at: 10 + k })];
  const runs = (a, b) => { const out = []; for (let k = a; k <= b; k++) out.push(...run(k)); return out; };
  const own = [msg('user', 'own', { at: 1 }), msg('assistant', 'own answer', { at: 2 })];
  const mineNew = [msg('user', 'asked here', { at: 5000 }), msg('assistant', 'answered here', { at: 5001 })];
  const newRun1 = run(500), newRun2 = run(501);
  const mine = frozen(chat([...own, ...runs(1, 198), ...mineNew, ...newRun1], { taskId: 'task-1' }));
  const theirs = frozen(chat([...own, ...runs(2, 198), ...newRun1, ...newRun2], { taskId: 'task-1', updatedAt: 8e12 }));
  is(theirs.messages.length, 400);
  const texts = list => list.map(m => m.content[0].text);
  for (const b of [frozen(r.baseOf(chat([...own, ...runs(1, 198), ...mineNew], { taskId: 'task-1' }))), r.UNKNOWN]) {
    const out = r.mergeChat(b, mine, theirs, CTX);
    is(out.chat.messages.some(m => m.versions), false, 'no versions');
    same(out.notes, []);
    same(texts(out.chat.messages), texts([...own, ...runs(2, 198), ...mineNew, ...newRun1, ...newRun2]), 'run 1 stays out, run 500 once, run 501 last');
  }
});

// IMPROVE5 step 4 fix round (check-server-and-privacy, should): the person edits the reply of the first run in the chat
// of a scheduled task (Edit reply, as ui/versions.js does it: branchAt with chat/versions.js editedReply). Later runs fill
// the chat to 400 messages, and one more runs on the server (api/lib/tasks.js runTask, whose cut of old runs takes out
// the oldest messages of that task). The edited reply holds words of the person: the server keeps it with its question,
// as it keeps a reply asked again with Retry, and the merge on a device without changes of its own keeps them too. Seen
// failing on the branch: the edited reply kept the task's mark, the server cut it, and the merge took the server's copy
// without the person's words.
// Round 2 (recheck, should): also once the person clicked Previous version to look at the task's own answer
// (chat/versions.js stepVersion): the answer on top is the task's again, with its mark, and the edited one is in its
// versions. Seen failing on the branch: the server cut the run with both versions, and the merge took its copy.
const taskChat = async () => {
  const V = await import(pathToFileURL(path.join(__dirname, '..', '..', 'web', 'app', 'chat', 'versions.js')).href);
  const createTasks = require('../../api/lib/tasks'), { fakeClock, fakeFiles, fakeAccount } = require('../../api/test/unit/fakes');
  const runs = (n, from = 0) => Array.from({ length: n }, (x, k) => msg(k % 2 ? 'assistant' : 'user', 'run ' + (from + k), { task: 'task-1', at: 10 + from + k }));
  // edited(back): the first run, its reply edited, and with back the task's own reply shown again (Previous version).
  const edited = back => { const first = { messages: runs(2) }; V.branchAt(first, 1, [V.editedReply(first.messages[1], 'MY OWN VERSION of the weather', 123)]); if (back) V.stepVersion(first, 1, -1); return first.messages; };
  // asked(): the first run, its question edited (Edit message) and answered, then the task's own question shown again.
  const asked = () => { const first = { messages: runs(2) }; V.branchAt(first, 0, [V.editedQuestion(first.messages[0], 'MY OWN VERSION of the question'), msg('assistant', 'its answer', { at: 12 })]); V.stepVersion(first, 0, -1); return first.messages; };
  // run(messages): a server that holds the chat as it is here runs the task once and gives back what it wrote.
  const run = async messages => {
    const clock = fakeClock(Date.UTC(2026, 5, 1, 8, 0, 0)), files = fakeFiles(), ANN = '/users/ann';
    const tasks = createTasks({ files, userDirs: () => [ANN], accountAt: dir => fakeAccount(files, dir), settingsOf: () => ({}),
      ask: async () => ({ text: 'Today: sunny.', usage: { in: 1, out: 1 } }), services: ['anthropic'], now: clock.now, log: () => {} });
    files.disk.set(ANN + '/chats/tasktask-1.json', { rev: 5, data: copy(chat(messages, { id: 'tasktask-1', title: 'Weather', taskId: 'task-1' })) });
    await tasks.runTask(ANN, { id: 'task-1', title: 'Weather', prompt: 'Weather today?', time: '08:00', repeat: 'daily', days: [], tz: 'Europe/Brussels', provider: 'anthropic', model: 'claude-x', web: false, enabled: true });
    return frozen(files.disk.get(ANN + '/chats/tasktask-1.json').data);
  };
  return { runs, edited, asked, run, words: ms => JSON.stringify(ms).includes('MY OWN VERSION') };
};
test('mergeChat messages: an edited reply in the chat of a scheduled task survives the server\'s cut of old runs', async () => {
  const r = await rules(), { runs, edited, run, words } = await taskChat();
  for (const back of [false, true]) {
    const name = back ? 'the original shown' : 'the edit shown', messages = [...edited(back), ...runs(398, 2)];
    const before = chat(messages, { id: 'tasktask-1', title: 'Weather', taskId: 'task-1' });
    const base = frozen(r.baseOf(before)), mine = frozen(copy(before));
    const theirs = await run(messages);
    is(words(theirs.messages), true, name + ': the server kept the edited reply');
    same(theirs.messages.slice(0, 2).map(m => m.content[0].text), ['run 0', back ? 'run 1' : 'MY OWN VERSION of the weather'], name + ': with its question, in its place');
    same(theirs.messages[1].versions.map(v => v[0].content[0].text), ['run 1', 'MY OWN VERSION of the weather'], name + ': and the original in its versions');
    is(theirs.messages[1].vi, back ? 0 : 1, name);
    is(theirs.messages.slice(-1)[0].content[0].text, 'Today: sunny.', name + ': the new run is there');
    for (const b of [base, r.UNKNOWN]) {
      const out = r.mergeChat(b, mine, theirs, CTX);
      is(words(out.chat.messages), true, name + ': the merge keeps the person\'s words');
      same(out.notes, [], name + ': no note');
    }
  }
});

// IMPROVE5 step 4 round 2 (recheck, should): the server keeps a run that holds the person's words, also while the task's
// own answer is shown, and takes out the next oldest run instead (api/lib/tasks.js withoutOldRuns). A device that wrote
// in that chat meanwhile, where the person's own messages sit between the runs, merges that cut as any cut of the
// server (withoutCutRuns): no fork, the run the server took out stays out, the new run after this device's messages.
// Seen failing before the cure of withoutCutRuns: the run kept before the cut read as an older run that stayed, and the
// chat forked at its third message.
test('mergeChat messages: the server\'s cut of a task chat whose first run holds versions of the person does not fork', async () => {
  const r = await rules(), { runs, edited, asked, run, words } = await taskChat();
  const own = (n, tag) => Array.from({ length: n }, (x, k) => msg(k % 2 ? 'assistant' : 'user', tag + ' ' + k, { at: 5000 + k }));
  const mineNew = [msg('user', 'my new question on the phone', { at: 9e12 }), msg('assistant', 'my new answer', { at: 9e12 + 1 })];
  const texts = list => list.map(m => m.content[0].text);
  for (const [name, first, shown] of [['the edit shown', edited(false), 'MY OWN VERSION of the weather'], ['the original shown', edited(true), 'run 1'],
    ['the task\'s own question shown again', asked(), 'run 1']]) {
    const messages = [...first, ...runs(198, 2), ...own(4, 'mid'), ...runs(196, 200)];
    is(messages.length, 400);
    const before = chat(messages, { id: 'tasktask-1', title: 'Weather', taskId: 'task-1' });
    const base = frozen(r.baseOf(before)), mine = frozen({ ...copy(before), messages: [...copy(messages), ...mineNew] });
    const theirs = await run(messages);
    same(texts(theirs.messages.slice(0, 4)), ['run 0', shown, 'run 4', 'run 5'], name + ': the server kept the first run and took out the next oldest');
    for (const b of [base, r.UNKNOWN]) {
      const out = r.mergeChat(b, mine, theirs, CTX), label = name + (b === base ? ', with a base' : ', without a base');
      same(out.notes, [], label + ': no note');
      is(out.chat.messages.filter(m => m.versions).length, 1, label + ': no versions but those of the person');
      is(words(out.chat.messages), true, label + ': the person\'s words stay');
      same(texts(out.chat.messages.filter(m => !m.task)), texts(mine.messages.filter(m => !m.task)), label + ': every own message, in order');
      same(texts(out.chat.messages), [...texts(theirs.messages.slice(0, -2)), ...texts(mineNew), ...texts(theirs.messages.slice(-2))], label + ': the cut of the server, the new messages of this device, then the new run');
    }
  }
});
