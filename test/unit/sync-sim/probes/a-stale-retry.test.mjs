// Judge check (upgrade): design A's upgrade import with a frozen chat list (finding 2's precondition) in which the
// person pressed Retry after the freeze. From the design work's sync-design/.judge-upgrade/checks/a-stale-retry.test.mjs,
// on design A's PROTOTYPE (../a), unchanged but for the imports and the names:
//   hole on A    the tests that show the loss; they fail the day A no longer shows it;
//   safe twin    the same case through the page's P1 rules (subject.mjs), todo until the page part; SYNC-DESIGN 9.4
//                and the 10.1 step 2 gate (section 8: S-A1, U-A1, Z-A1).
import test from 'node:test';
import assert from 'node:assert/strict';
import * as R from '../a/rules.mjs';
import { Server, Device } from '../a/model.mjs';
import { p1, todo } from './subject.mjs';
import * as T from './twins.mjs';

const oldSig = c => R.legacyHash(JSON.stringify(c));
const q = { role: 'user', text: 'q' }, a1old = { role: 'assistant', text: 'first answer' }, a1new = { role: 'assistant', text: 'better answer after Retry' };
const base = { id: 'c1', title: 'Trip', pinned: false, createdAt: 1, updatedAt: 1 };
const frozen = { ...base, messages: [q, a1old] };                                     // what chats.v1 still holds
const synced = { ...base, updatedAt: 2, messages: [q, { ...a1new, versions: [[a1old], [a1new]], vi: 1 }] };   // what the old page pushed after the freeze

test('hole on A: legacyBase calls the frozen copy "server" (unsent local changes)', () => {
  assert.equal(R.legacyBase(R.wire(frozen), synced, oldSig(synced)), 'server');
});
test('hole on A: after the import the server holds the frozen copy; the Retry answer is gone', t => {
  const server = new Server(), other = new Device('other', server);
  other.st.chats.push(JSON.parse(JSON.stringify(synced))); other.round();           // the server holds what the notes describe
  const A = new Device('A', server);
  A.importLegacy([frozen], { sig: { c1: oldSig(synced) } });
  for (let i = 0; i < 4; i++) { A.round(); other.round(); }
  const onServer = Object.values(server.files).map(f => f.data);
  const all = JSON.stringify(onServer);
  t.diagnostic('server holds: ' + JSON.stringify(onServer.map(c => c.messages.map(m => m.text + (m.versions ? ' [versions]' : '')))));
  assert.ok(!all.includes('better answer after Retry'), 'the hole is gone from the prototype: update this test, and see whether its safe twin can lose its todo');
});

test('safe twin: the frozen copy is fetched and merged without a base; the answer of the Retry stays, and the first answer too', { todo: todo.p1 }, async () => {
  const P = await p1();
  const m = (role, text, extra) => T.msg(role, text, extra);
  const first = m('assistant', 'first answer'), better = m('assistant', 'better answer after Retry');
  const frozenP = T.chat('c1', [m('user', 'q'), first]);
  const syncedP = T.chat('c1', [m('user', 'q'), { ...better, versions: [[first], [better]], vi: 1 }], { updatedAt: 2 });
  const { start, inc } = T.startOnFrozen(P, { frozen: frozenP, server: syncedP });
  assert.ok(start.fetchIds.includes('c1'));
  assert.equal(inc.action, 'merge');
  assert.ok(T.holds(inc.chat.messages, 'better answer after Retry') && T.holds(inc.chat.messages, 'first answer'));
});
