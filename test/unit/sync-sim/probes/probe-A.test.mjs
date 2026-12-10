// Judge "data safety": probes against design A's PROTOTYPE (../a), from the design work's
// sync-design/work-judge-safety/probe-A.test.mjs. There each test stated what a safe design must do, and cases 1 to 3
// failed on A: those are the holes. Here every case runs twice (subject.mjs says how):
//   hole on A    the case on A, asserting the hole; it fails the day A no longer shows it;
//   safe twin    the same case through the page's P1 rules (subject.mjs), asserting the safe outcome; todo until the
//                page part builds web/app/core/sync-rules.js.
// SYNC-DESIGN 9.4's "probe-A tests 1 to 4" are cases 1, 2, 3 and 5 of this file (the design's rows S-A1, S-A2, S-A3
// and S-B4 in section 8). Case 4 is information only and has no twin.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as R from '../a/rules.mjs';
import { Server, Device } from '../a/model.mjs';
import { p1, todo } from './subject.mjs';
import * as T from './twins.mjs';

const chat = (id, texts, extra = {}) => ({ id, title: 'Trip', pinned: false, createdAt: 1, updatedAt: 1, messages: texts.map(t => ({ role: 'user', text: t })), ...extra });
const say = (d, id, t) => { const c = d.chat(id); c.messages = [...c.messages, { role: 'user', text: t }]; c.updatedAt++; d.save(); };
const texts = c => c.messages.map(m => m.text).join(' ');
const setup = () => { const server = new Server(), A = new Device('A', server), B = new Device('B', server); A.st.chats.push(chat('chat1', ['q', 'a'])); A.round(); B.round(); return { server, A, B }; };
const rest = (...ds) => { for (let i = 0; i < 6; i++) ds.forEach(d => d.round()); };
const oldSig = c => R.legacyHash(JSON.stringify(c));
const everywhere = (server, ...ds) => [...Object.values(server.files).map(f => texts(f.data)), ...ds.flatMap(d => d.st.chats.map(texts))].join(' | ');
const gone = 'the hole is gone from the prototype: update this test, and see whether its safe twin can lose its todo';

// Case 1. The old page's storage stopped being written (full). After that the person EDITED an earlier message (not an
// append) and the old page synced it, so the old notes describe the newer version and the server holds exactly that.
// Then the new page starts on the frozen storage.
test('hole on A, case 1 (9.4 test 1): frozen old storage, the newer version on the server is an edit, not an append: the newer text is lost everywhere', () => {
  const server = new Server(), other = new Device('other', server);
  const mk = () => chat('old1', ['a', 'b REWRITTEN', 'new answer'], { updatedAt: 9 });
  const newer = mk();
  other.st.chats.push(mk()); other.round();
  const stored = [chat('old1', ['a', 'b', 'old answer'], { updatedAt: 5 })];
  const notes = { sig: { old1: oldSig(newer) } };
  assert.equal(R.legacyBase(stored[0], newer, notes.sig.old1), 'server', 'legacyBase calls the stale copy "changed here"');
  const A = new Device('A', server); A.importLegacy(stored, notes); rest(A, other);
  const all = everywhere(server, A, other);
  assert.equal(all, 'a b old answer | a b old answer | a b old answer', gone);
});

test('safe twin, case 1: the frozen copy is fetched and merged without a base; the newer version stays and the frozen one becomes a version', { todo: todo.p1 }, async () => {
  const P = await p1();
  const newer = T.chat('old1', ['a', 'b REWRITTEN', 'new answer'], { updatedAt: 9 });
  const frozen = T.chat('old1', ['a', 'b', 'old answer'], { updatedAt: 5 });
  const { start, inc } = T.startOnFrozen(P, { frozen, server: newer });
  assert.ok(start.fetchIds.includes('old1'), 'the copy here is not the one the notes describe: p1Start fetches it');
  assert.equal(inc.action, 'merge');
  for (const t of ['b REWRITTEN', 'new answer', 'old answer']) assert.ok(T.holds(inc.chat, t), `"${t}" is kept (H4)`);
});

// Case 2. Frozen storage, and the chat was renamed after the freeze (a rename does not touch updatedAt).
test('hole on A, case 2 (9.4 test 2): frozen old storage, the chat was renamed after the freeze: the stale name wins on the server', () => {
  const server = new Server(), other = new Device('other', server);
  const mk = () => chat('old1', ['a', 'b'], { title: 'Rome in May' });
  const newer = mk();
  other.st.chats.push(mk()); other.round();
  const stored = [chat('old1', ['a', 'b'], { title: 'Trip' })];
  const A = new Device('A', server); A.importLegacy(stored, { sig: { old1: oldSig(newer) } }); rest(A, other);
  assert.equal(server.files.old1.data.title, 'Trip', gone);
});

test('safe twin, case 2: the newer name stands, and the stale one goes to the chat\'s asides', { todo: todo.p1 }, async () => {
  const P = await p1();
  const newer = T.chat('old1', ['a', 'b'], { title: 'Rome in May' });
  const frozen = T.chat('old1', ['a', 'b'], { title: 'Trip' });
  const { start, inc } = T.startOnFrozen(P, { frozen, server: newer });
  assert.ok(start.fetchIds.includes('old1'));
  assert.equal(inc.chat.title, 'Rome in May');
  assert.ok(T.holds(inc.chat.asides, 'Trip'), 'the name that lost is kept aside (5.2 step 4)');
});

// Case 3. A server put back from a backup. Device A holds a newer, clean copy (acknowledged before the restore).
test('hole on A, case 3 (9.4 test 3): the server is put back to an older state; the newer, acknowledged message is lost everywhere', () => {
  const { server, A, B } = setup();
  const backup = JSON.parse(JSON.stringify({ rev: server.rev, idx: server.idx, files: server.files, blobs: server.blobs }));
  say(A, 'chat1', 'written after the backup'); A.round();
  assert.equal(texts(server.files.chat1.data), 'q a written after the backup');
  Object.assign(server, JSON.parse(JSON.stringify(backup)));                           // the restore
  server.rev += 1000;                                                                  // the clock went on
  A.st.partial = true;                                                                 // force the index check (the digest mismatch path leads here too)
  rest(A, B);
  assert.equal(everywhere(server, A, B), 'q a | q a | q a', gone);
});

test('safe twin, case 3: after the restart, the chat the server lost counts as changed here and goes up again on the restored revision', { todo: todo.p1 }, async () => {
  const P = await p1();
  const mine = T.add(T.chat('chat1', ['q', 'a']), 'written after the backup');
  const start = T.startAfterRestore(P, { local: mine, mine: 1002, list: { chats: [['chat1', 1001]] } });
  assert.equal((start.meta.sig || {}).chat1, undefined, 'p1Start row 1: the server went back, so the chat counts as changed here');
  assert.equal(start.meta.rev.chat1, 1001);
  const push = P.p1Push([mine], start.meta, { maxChat: 32 << 20 }, () => false);
  const up = push.put.find(c => c.id === 'chat1');
  assert.ok(up && T.holds(up, 'written after the backup'), 'the acknowledged message goes up again');
  assert.equal(push.base.chat1, 1001);
});

// Case 4. A delete made here, of a chat that another device only re-pinned meanwhile (no text written).
test('information on A, case 4: a delete here against a pin elsewhere', t => {
  const { server, A, B } = setup();
  A.online = false; A.st.del.chat1 = R.deleteNote(A.chat('chat1')); A.st.chats = []; A.save();
  B.chat('chat1').pinned = true; B.save(); B.round(); A.online = true; rest(A, B);
  t.diagnostic(`delete vs pin: the server has ${JSON.stringify(Object.keys(server.files))}; notices on A: ${JSON.stringify(A.notices)}`);
});

// Case 5. Counters: an upload of the settings whose answer is lost must not count twice. A has no hole here.
test('safe on A, case 5 (9.4 test 4): the answer to a settings upload is lost, and the cost counter is not doubled', () => {
  const { server, A, B } = setup();
  A.st.S = { ...A.st.S, spend: { days: { d1: { n: 3 } } } }; A.save();
  let n = 0; A.loseAck = () => ++n === 1; A.only('push'); A.loseAck = () => false;
  rest(A, B);
  assert.equal(server.blobs.settings.data.spend.days.d1.n, 3);
});

test('safe twin, case 5: the settings go up again as they are; without a base a counter is the larger number, never a sum', { todo: todo.p1 }, async () => {
  const P = await p1();
  // The server took the upload; its answer was lost. The next pull brings the settings as `same` (this tab wrote them)
  // or, after a reload, as another writer's: then they are merged without a base (5.12). Either way 3 goes up again.
  const spent = { theme: 'dark', spend: { days: { d1: { m: { n: 3 } } } } };
  const r = P.merge3(P.UNKNOWN, structuredClone(spent), structuredClone(spent), P.SETTINGS_SCHEMA);
  assert.equal(r.value.spend.days.d1.m.n, 3);
});
