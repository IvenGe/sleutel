// Judge check (upgrade), second part: the same frozen chat list (finding 2's precondition) in two more shapes. From the
// design work's sync-design/.judge-upgrade/checks/stale-variants.test.mjs, on the PROTOTYPES of design A (../a) and C
// (../c), unchanged but for the imports and the names:
//   hole on A    a frozen copy continued in the new page before its first round: the later messages are lost;
//   safe on C    a frozen copy with a Retry after the freeze, merged without a base: both answers stay;
//   safe twins   both shapes through the page's P1 rules (subject.mjs), todo until the page part; SYNC-DESIGN 9.4 and
//                the 10.1 step 2 gate.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as A from '../a/rules.mjs';
import { Server, Device } from '../a/model.mjs';
import * as C from '../c/rules.mjs';
import { p1, todo } from './subject.mjs';
import * as T from './twins.mjs';

const oldSig = c => A.legacyHash(JSON.stringify(c));
const m = (role, text) => ({ role, text });
const base = { id: 'c1', title: 'Trip', pinned: false, createdAt: 1, updatedAt: 1 };

test('hole on A: the person continues a frozen (prefix) copy before the first round: the later messages on the server are lost', t => {
  const synced = { ...base, updatedAt: 3, messages: [m('user', 'a'), m('assistant', 'b'), m('user', 'c synced after the freeze')] };
  const frozenThenContinued = { ...base, updatedAt: 4, messages: [m('user', 'a'), m('assistant', 'b'), m('user', 'typed in the new page')] };
  assert.equal(A.legacyBase(A.wire(frozenThenContinued), synced, oldSig(synced)), 'server');
  const server = new Server(), other = new Device('other', server);
  other.st.chats.push(JSON.parse(JSON.stringify(synced))); other.round();
  const dev = new Device('A', server);
  dev.importLegacy([frozenThenContinued], { sig: { c1: oldSig(synced) } });
  for (let i = 0; i < 4; i++) { dev.round(); other.round(); }
  const all = JSON.stringify(Object.values(server.files).map(f => f.data));
  t.diagnostic('A server holds: ' + JSON.stringify(Object.values(server.files).map(f => f.data.messages.map(x => x.text).join(' | '))));
  assert.ok(!all.includes('c synced after the freeze'), 'the hole is gone from the prototype: update this test, and see whether its safe twin can lose its todo');
});

test('safe on C: the frozen copy with a Retry after the freeze is merged without a base: both answers stay', t => {
  const q = { role: 'user', text: 'q' }, a1old = { role: 'assistant', text: 'first answer' }, a1new = { role: 'assistant', text: 'better answer after Retry' };
  const frozen = { ...base, messages: [q, a1old] };
  const synced = { ...base, updatedAt: 2, messages: [q, { ...a1new, versions: [[a1old], [a1new]], vi: 1 }] };
  const plan = C.planImport({ chats: [frozen], sig: { c1: C.legacyHash(JSON.stringify(synced)) } });
  assert.equal(plan.recs[0].start, 'check');                     // not clean: it is merged, not trusted
  const r = C.mergeChat(null, C.unslim(frozen, synced), synced);
  t.diagnostic('C merge kind: ' + r.kind + ' ' + JSON.stringify(r.chat.messages[1].versions));
  assert.ok(JSON.stringify(r.chat).includes('better answer after Retry') && JSON.stringify(r.chat).includes('first answer'));
});

test('safe twin, prefix continued: the frozen copy is fetched and merged without a base; the message synced after the freeze and the one typed in the new page both stay', { todo: todo.p1 }, async () => {
  const P = await p1();
  const synced = T.chat('c1', ['a', 'b', 'c synced after the freeze'], { updatedAt: 3 });
  const continued = T.chat('c1', ['a', 'b', 'typed in the new page'], { updatedAt: 4 });
  const { start, inc } = T.startOnFrozen(P, { frozen: continued, server: synced });
  assert.ok(start.fetchIds.includes('c1'));
  assert.equal(inc.action, 'merge');
  assert.ok(T.holds(inc.chat.messages, 'c synced after the freeze') && T.holds(inc.chat.messages, 'typed in the new page'));
});

test('safe twin, Retry: mergeChat without a base, on the copy unslim gives back, keeps both answers', { todo: todo.p1 }, async () => {
  const P = await p1();
  const first = T.msg('assistant', 'first answer'), better = T.msg('assistant', 'better answer after Retry');
  const frozen = T.chat('c1', [T.msg('user', 'q'), first]);
  const synced = T.chat('c1', [T.msg('user', 'q'), { ...better, versions: [[first], [better]], vi: 1 }], { updatedAt: 2 });
  const r = P.mergeChat(P.UNKNOWN, P.unslim(frozen, synced), synced);
  assert.ok(T.holds(r.chat.messages, 'better answer after Retry') && T.holds(r.chat.messages, 'first answer'));
});
