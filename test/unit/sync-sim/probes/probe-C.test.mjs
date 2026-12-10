// Judge "data safety": probes against design C's PROTOTYPE (../c), from the design work's
// sync-design/work-judge-safety/probe-C.mjs, a script that printed what happens and asserted nothing. Its cases are
// tests now, each asserting what C does (subject.mjs says how the two kinds of test work):
//   hole on C    b and b2 (a restore loses A's newer text, or the server silently went back), c (a counter at 5, not 3),
//                e (the newer title went to a notice); each has a safe twin through the page's P1 rules, todo until
//                the page part builds web/app/core/sync-rules.js. SYNC-DESIGN 9.4 names these four (section 8: S-C2,
//                S-C3, S-C6).
//   on C         a (a chat that went in as a stub is gone after the reload: the stub hole of probe-C2, whose twins are
//                there), d (safe: a lost answer of a chat upload), f (information: a delete against a pin elsewhere).
import test from 'node:test';
import assert from 'node:assert/strict';
import { Server } from '../c/server.mjs';
import { Device } from '../c/device.mjs';
import { MemStore } from '../c/store.mjs';
import { legacyHash } from '../c/rules.mjs';
import { p1, todo } from './subject.mjs';
import * as T from './twins.mjs';

const msg = (role, text, extra) => ({ role, content: [{ type: 'text', text }], ...extra });
const chat = (id, ...texts) => ({ id, title: 'T ' + id, createdAt: 1, updatedAt: 1, messages: texts.map((t, i) => msg(i % 2 ? 'assistant' : 'user', t)) });
const add = (d, id, ...texts) => { const c = structuredClone(d.mem.get(id)); for (const t of texts) c.messages.push(msg(c.messages.length % 2 ? 'assistant' : 'user', t)); c.updatedAt++; d.save(c); return c; };
const settle = (...devs) => { for (let i = 0; i < 6; i++) for (const d of devs) d.cycle(); };
const reload = d => { const n = new Device(d.name, d.server, d.durable); n.key = d.key; n.load(); return n; };
const texts = c => c ? c.messages.map(m => m.content[0].text).join(' ') : '(no chat)';
const snap = s => structuredClone({ idx: s.idx, files: [...s.files], trash: [...s.trash], blobs: s.blobs, lock: s.lock });
const putBack = (s, b) => { b = structuredClone(b); s.idx = b.idx; s.files = new Map(b.files); s.trash = new Map(b.trash); s.blobs = b.blobs; s.lock = b.lock; };
// The connection drops after the server wrote, once.
const loseFirstAnswer = server => { const push = server.push.bind(server); let lost = 0; server.push = req => { const a = push(req); if (!lost++) throw new Error('connection lost after the server wrote'); return a; }; };
const gone = 'the hole is gone from the prototype: update this test, and see whether its safe twin can lose its todo';

test('on C, case a: an unsent chat was stored whole, the store fills up, the tab closes: the chat that went in as a stub is gone after the reload', () => {
  const server = new Server(), store = new MemStore({ quota: 2600 });
  let d = new Device('d0', server, store);
  d.offline = true;
  d.save(chat('c1', 'a long question that the person typed on the train ' + 'x'.repeat(600), 'a long answer ' + 'y'.repeat(600)));
  assert.ok(store.chats.get('c1').body, 'c1 is stored whole');
  d.save(chat('c2', 'z'.repeat(900)));                                         // something else takes the rest of the room
  assert.deepEqual({ stub: store.chats.get('c2').stub, body: !!store.chats.get('c2').body }, { stub: 1, body: false }, 'the filler went in as a stub');
  add(d, 'c1', 'one more line');
  assert.match(d.status({ offline: true }).text, /only in this tab/);
  d = reload(d);                                                              // the tab was closed (phone, crash, battery)
  assert.ok(texts(d.mem.get('c1')).endsWith('one more line'), 'c1 is whole after the reload');
  assert.deepEqual(d.notices, [{ code: 'lost-in-reload', n: 1 }], 'the page says one chat was lost');
  d.offline = false; settle(d);
  assert.deepEqual([[...server.files.keys()], [...d.mem.keys()]], [['c1'], ['c1']], 'the filler chat is gone everywhere: ' + gone);
});

test('hole on C, case b (9.4): a restore; A holds a newer acknowledged copy, B (cursor below the backup) changes the same chat first: A\'s newer text is lost everywhere', () => {
  const server = new Server(), A = new Device('A', server), B = new Device('B', server);
  A.save(chat('c1', 'q', 'a')); settle(A, B);
  const backup = snap(server);
  B.offline = true;
  server.clock += 10; add(A, 'c1', 'written by A after the backup'); A.cycle();
  assert.equal(texts(server.files.get('c1').data), 'q a written by A after the backup');
  putBack(server, backup); server.clock += 100000;                            // the restore; time went on
  B.offline = false; add(B, 'c1', 'written by B after the restore'); B.cycle();
  settle(A, B);
  assert.deepEqual([texts(A.mem.get('c1')), texts(B.mem.get('c1')), texts(server.files.get('c1').data)],
    Array(3).fill('q a written by B after the restore'), gone);
  assert.deepEqual(A.notices, [], 'and A is not told');
});

test('safe twin, case b: A\'s copy and B\'s write after the restore do not descend from each other: A merges them and both lines stay', { todo: todo.p1 }, async () => {
  const P = await p1();
  const before = T.chat('c1', ['q', 'a']), mine = T.add(before, 'written by A after the backup'), theirs = T.add(before, 'written by B after the restore');
  // A's copy was acknowledged at 1002. The backup holds c1 at 1001; B wrote on top of it after the restart, above the
  // revision floor (3.2), so the list's revision is higher than A's and its history does not hold 1002.
  const start = T.startAfterRestore(P, { local: mine, mine: 1002, list: { chats: [['c1', 101010]] } });
  const ctx = { busy: false, forced: start.fetchIds.includes('c1'), lockTag: '', sig: (start.meta.sig || {}).c1, rev: (start.meta.rev || {}).c1 };
  const inc = P.p1Incoming(mine, { id: 'c1', rev: 101010, hist: [[1001, 'w0'], [101010, 'wB']], data: theirs }, ctx);
  assert.equal(inc.action, 'merge', 'the server\'s copy did not grow from this one (descends is false): row 6');
  assert.ok(T.holds(inc.chat, 'written by A after the backup') && T.holds(inc.chat, 'written by B after the restore'));
});

test('hole on C, case b2 (9.4): a restore, and only a new chat of B raises the revision: the server silently went back, and A says everything is on the server', () => {
  const server = new Server(), A = new Device('A', server), B = new Device('B', server);
  A.save(chat('c1', 'q', 'a')); settle(A, B);
  const backup = snap(server);
  B.offline = true; A.offline = false;
  server.clock += 10; add(A, 'c1', 'written by A after the backup'); A.cycle(); A.offline = true;
  putBack(server, backup); server.clock += 100000;
  B.offline = false; B.save(chat('c9', 'another chat')); B.cycle();
  A.offline = false; settle(A, B);
  assert.deepEqual([texts(A.mem.get('c1')), texts(B.mem.get('c1')), texts(server.files.get('c1').data)],
    ['q a written by A after the backup', 'q a', 'q a'], gone);
  assert.equal(A.status().text, 'Everything is on the server.');
});

test('safe twin, case b2: the list shows the server went back below A\'s revision: the chat counts as changed here and goes up again', { todo: todo.p1 }, async () => {
  const P = await p1();
  const mine = T.add(T.chat('c1', ['q', 'a']), 'written by A after the backup');
  const start = T.startAfterRestore(P, { local: mine, mine: 1002, list: { chats: [['c1', 1001], ['c9', 101010]] } });
  assert.equal((start.meta.sig || {}).c1, undefined, 'p1Start row 1: changed here');
  assert.equal(start.meta.rev.c1, 1001);
  const push = P.p1Push([mine], start.meta, { maxChat: 32 << 20 }, () => false);
  const up = push.put.find(c => c.id === 'c1');
  assert.ok(up && T.holds(up, 'written by A after the backup'), 'A\'s line goes up again');
  assert.equal(push.base.c1, 1001);
  assert.deepEqual(push.del, [], 'nothing is deleted (H1)');
});

test('hole on C, case c (9.4): the answer to a settings upload is lost: the counter counts twice (5, where 3 was spent)', () => {
  const server = new Server(), A = new Device('A', server), B = new Device('B', server);
  A.setDoc('settings', s => { s.spend = { days: { d1: { m: { n: 1 } } } }; s.model = 'x'; }); settle(A, B);
  A.setDoc('settings', s => { s.spend.days.d1.m.n = 3; });
  loseFirstAnswer(server);
  assert.throws(() => A.cycle(), /connection lost/);
  settle(A, B);
  assert.deepEqual([server.blobs.settings.data.spend.days.d1.m.n, A.settings.spend.days.d1.m.n, B.settings.spend.days.d1.m.n], [5, 5, 5], gone);
});

test('safe twin, case c: the settings whose answer was lost go up again as they are; merged without a base the counter stays 3', { todo: todo.p1 }, async () => {
  const P = await p1();
  // C kept the base of before the upload (n 1) and added the difference again: 3 + (3 - 1). P1 keeps no base: the
  // next pull brings the settings as `same`, or after a reload as another writer's, merged with UNKNOWN (5.12, 5.3 row 5).
  const after = { model: 'x', spend: { days: { d1: { m: { n: 3 } } } } };
  assert.equal(P.merge3(P.UNKNOWN, structuredClone(after), structuredClone(after), P.SETTINGS_SCHEMA).value.spend.days.d1.m.n, 3);
});

test('safe on C, case d: the answer to a chat upload is lost: the chat is on the server once, and clean', () => {
  const server = new Server(), A = new Device('A', server);
  A.save(chat('c1', 'q', 'a')); settle(A);
  add(A, 'c1', 'next');
  loseFirstAnswer(server);
  assert.throws(() => A.cycle(), /connection lost/);
  settle(A);
  assert.deepEqual([texts(A.mem.get('c1')), texts(server.files.get('c1').data), A.marks().c1.dirty, A.notices], ['q a next', 'q a next', undefined, []]);
});

test('hole on C, case e (9.4): an upgrade from a frozen old storage, the server holds an edit and a rename: the messages become versions, but the newer title went to a notice', () => {
  const server = new Server(), other = new Device('other', server);
  const newer = { ...chat('old1', 'a', 'b REWRITTEN', 'new question', 'new answer'), title: 'Rome in May' };
  other.save(newer); settle(other);
  const stale = { ...chat('old1', 'a', 'b', 'old question'), title: 'Trip' };
  const A = new Device('A', server);
  A.importLegacy({ chats: [stale], sig: { old1: legacyHash(JSON.stringify(newer)) }, since: 5 });
  settle(A, other);
  const c = server.files.get('old1').data;
  assert.deepEqual((c.messages.find(m => m.versions) || { versions: [] }).versions.map(v => v.map(m => m.content[0].text).join(' ')),
    ['b REWRITTEN new question new answer', 'b old question'], 'both conversations are kept as versions');
  assert.equal(c.title, 'Trip', gone);
  assert.ok(!JSON.stringify(c).includes('Rome in May'), 'the newer title is not in the chat at all');
  assert.deepEqual(A.notices[0], { code: 'title', theirs: 'Rome in May', id: 'old1' }, 'only in a notice of this tab');
});

test('safe twin, case e: the newer title stands and the stale one is kept aside; the two conversations become versions', { todo: todo.p1 }, async () => {
  const P = await p1();
  const newer = T.chat('old1', ['a', 'b REWRITTEN', 'new question', 'new answer'], { title: 'Rome in May' });
  const frozen = T.chat('old1', ['a', 'b', 'old question'], { title: 'Trip' });
  const { start, inc } = T.startOnFrozen(P, { frozen, server: newer });
  assert.ok(start.fetchIds.includes('old1'));
  assert.equal(inc.action, 'merge');
  assert.equal(inc.chat.title, 'Rome in May');
  assert.ok(T.holds(inc.chat.asides, 'Trip'));
  for (const t of ['b REWRITTEN', 'new question', 'new answer', 'old question']) assert.ok(T.holds(inc.chat.messages, t), `"${t}" is kept`);
});

test('information on C, case f: a delete here against a pin elsewhere', t => {
  const server = new Server(), A = new Device('A', server), B = new Device('B', server);
  A.save(chat('c1', 'q', 'a')); settle(A, B);
  A.offline = true; A.remove('c1');
  const c = structuredClone(B.mem.get('c1')); c.pinned = true; B.save(c); B.cycle();
  A.offline = false; settle(A, B);
  t.diagnostic(`server has c1: ${server.files.has('c1')}; A has it: ${A.mem.has('c1')}; A notices: ${JSON.stringify(A.notices)}; trash: ${JSON.stringify([...server.trash.keys()])}`);
});
