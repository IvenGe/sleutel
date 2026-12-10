// Judge "data safety": the no-room rule of design C's store, on design C's PROTOTYPE (../c), from the design work's
// sync-design/work-judge-safety/probe-C2.mjs, a script that printed what happens and asserted nothing:
//   hole on C    cases 1 and 2: a chat stored whole, the store is full at the next line, the tab closes: the chat (1),
//                or what was changed offline (2), is gone after the reload. That is the stub rule (SYNC-DESIGN 8:
//                S-C1, Z-C1, Z-C2), closed by Q1 to Q5 of version 2's store (4.4).
//   safe twin    cases 1 and 2 through version 2's store (subject.mjs, todo.v2). They stay todo after the page part:
//                10.1 step 4 runs every probe against version 2, "probe-C2 included"; it is not in step 2's gate.
//   on C         cases 3 (the tab stays open: everything reaches the server) and 4 (information: opened offline,
//                this device shows its older copy; the newer one is on the server).
import test from 'node:test';
import assert from 'node:assert/strict';
import { Server } from '../c/server.mjs';
import { Device } from '../c/device.mjs';
import { MemStore } from '../c/store.mjs';
import { v2, todo } from './subject.mjs';
import * as T from './twins.mjs';

const msg = (role, text) => ({ role, content: [{ type: 'text', text }] });
const chat = (id, ...texts) => ({ id, title: 'T ' + id, createdAt: 1, updatedAt: 1, messages: texts.map((t, i) => msg(i % 2 ? 'assistant' : 'user', t)) });
const add = (d, id, ...texts) => { const c = structuredClone(d.mem.get(id)); for (const t of texts) c.messages.push(msg(c.messages.length % 2 ? 'assistant' : 'user', t)); c.updatedAt++; d.save(c); return c; };
const settle = (...devs) => { for (let i = 0; i < 6; i++) for (const d of devs) d.cycle(); };
const reload = d => { const n = new Device(d.name, d.server, d.durable); n.key = d.key; n.load(); return n; };
const texts = c => c ? c.messages.map(m => m.content[0].text).join(' / ') : '(no chat)';
const rec = (s, id) => { const r = s.chats.get(id); return r ? { stub: r.stub, hasContent: !!r.body, dirty: r.dirty, rev: r.rev } : '(none)'; };
const gone = 'the hole is gone from the prototype: update this test, and see whether its safe twin can lose its todo';

test('hole on C, case 1 (9.4): a chat never sent, stored whole; the store is full at the next line; the tab closes: the chat is gone everywhere', () => {
  const server = new Server(), store = new MemStore();
  let d = new Device('d0', server, store); d.offline = true;
  d.save(chat('c1', 'my long question, typed offline', 'the answer'));
  assert.deepEqual(rec(store, 'c1'), { stub: undefined, hasContent: true, dirty: 1, rev: 0 });
  store.quota = store.bytes() + 5;                                   // other sites, pictures, anything: no room left
  add(d, 'c1', 'one more line');
  assert.deepEqual(rec(store, 'c1'), { stub: 1, hasContent: false, dirty: 1, rev: 0 }, 'the stored content was replaced by a stub');
  d = reload(d);
  assert.deepEqual([texts(d.mem.get('c1')), d.notices], ['(no chat)', [{ code: 'lost-in-reload', n: 1 }]]);
  d.offline = false; store.quota = Infinity; settle(d);
  assert.deepEqual([texts(d.mem.get('c1')), texts((server.files.get('c1') || {}).data), rec(store, 'c1')], ['(no chat)', '(no chat)', '(none)'], gone);
});

test('safe twin, case 1: an apply that does not fit leaves the stored chat as it was, and a new page finds it whole (Q1)', { todo: todo.v2 }, async () => {
  const S = await v2();
  const backend = S.memBackend({ quota: Infinity });
  const store = S.openStore({ acct: '', backend }); await store.load();
  const c1 = T.chat('c1', ['my long question, typed offline', 'the answer']);
  assert.ok((await store.apply([{ op: 'edit', id: 'c1', box: { chat: c1, base: null }, size: JSON.stringify(c1).length, expectSeq: 0 }], {})).ok);
  backend.quota = backend.bytes() + 5;
  const more = T.add(c1, 'one more line');
  const r = await store.apply([{ op: 'edit', id: 'c1', box: { chat: more, base: null }, size: JSON.stringify(more).length, expectSeq: 1 }], {});
  assert.deepEqual([r.ok, r.reason], [false, 'quota']);
  const again = S.openStore({ acct: '', backend });                  // the tab closed; a new page opens the same store
  const loaded = await again.load();
  assert.ok(loaded.marks.c1, 'the chat is still known');
  const got = await again.get('c1');
  assert.ok(got.box && T.holds(got.box.chat, 'my long question, typed offline') && T.holds(got.box.chat, 'the answer'), 'nothing stored was replaced by less');
});

test('hole on C, case 2 (9.4): a chat on the server, changed offline and stored whole; the store is full at the next line; the tab closes: the offline work is gone', () => {
  const server = new Server(), store = new MemStore();
  let d = new Device('d0', server, store);
  d.save(chat('c1', 'q', 'a')); settle(d);
  d.offline = true;
  add(d, 'c1', 'three paragraphs written on the train', 'the answer to them');
  assert.deepEqual([rec(store, 'c1'), store.bases.has('c1')], [{ stub: undefined, hasContent: true, dirty: 1, rev: 1000 }, true]);
  store.quota = store.bytes() + 5;
  add(d, 'c1', 'one more line');
  assert.deepEqual([rec(store, 'c1'), store.bases.has('c1')], [{ stub: 1, hasContent: false, dirty: 1, rev: 1000 }, false], 'content and base were replaced by a stub');
  d = reload(d);
  assert.deepEqual([texts(d.mem.get('c1')), d.notices], ['(no chat)', [{ code: 'lost-in-reload', n: 1 }]]);
  d.offline = false; store.quota = Infinity; settle(d);
  assert.deepEqual([texts(d.mem.get('c1')), texts(server.files.get('c1').data)], ['q / a', 'q / a'], gone);
});

test('safe twin, case 2: the changed chat keeps its last stored content and base when the next line does not fit; a new page finds the offline work (Q1, Q3)', { todo: todo.v2 }, async () => {
  const S = await v2();
  const backend = S.memBackend({ quota: Infinity });
  const store = S.openStore({ acct: '', backend }); await store.load();
  const onServer = T.chat('c1', ['q', 'a']);
  assert.ok((await store.apply([{ op: 'putChat', rec: { id: 'c1', rev: 1000, k: '', dirty: 0, seq: 0, box: { chat: onServer, base: null } } }], {})).ok);
  const offline = T.add(onServer, 'three paragraphs written on the train', 'the answer to them');
  assert.ok((await store.apply([{ op: 'edit', id: 'c1', box: { chat: offline, base: { sig: 'base of rev 1000' } }, size: JSON.stringify(offline).length, expectSeq: 0 }], {})).ok);
  backend.quota = backend.bytes() + 5;
  const more = T.add(offline, 'one more line');
  const r = await store.apply([{ op: 'edit', id: 'c1', box: { chat: more, base: { sig: 'base of rev 1000' } }, size: JSON.stringify(more).length, expectSeq: 1 }], {});
  assert.equal(r.ok, false);
  const again = S.openStore({ acct: '', backend });
  const loaded = await again.load();
  assert.equal(loaded.marks.c1.dirty, 1, 'still changed here: it goes up at the next round');
  const got = await again.get('c1');
  assert.ok(got.box && T.holds(got.box.chat, 'three paragraphs written on the train') && got.box.base, 'the offline work and its base are kept');
});

test('safe on C, case 3: as case 2, but the tab stays open and goes online: everything reaches the server', () => {
  const server = new Server(), store = new MemStore();
  const d = new Device('d0', server, store);
  d.save(chat('c1', 'q', 'a')); settle(d);
  d.offline = true; add(d, 'c1', 'written on the train');
  store.quota = store.bytes() + 5; add(d, 'c1', 'one more line');
  d.offline = false; settle(d);
  assert.deepEqual([texts(server.files.get('c1').data), rec(store, 'c1'), d.status().text],
    ['q / a / written on the train / one more line', { stub: undefined, hasContent: true, dirty: undefined, rev: 1001 }, 'Everything is on the server.']);
});

test('information on C, case 4: a full store; a chat stored whole is changed elsewhere; this device opened offline shows its older copy', t => {
  const server = new Server(), store = new MemStore();
  let d = new Device('d0', server, store); const other = new Device('d1', server);
  d.save(chat('c1', 'q', 'a')); settle(d, other);
  store.quota = store.bytes() + 5;
  add(other, 'c1', 'a line from the other device'); other.cycle(); d.cycle();
  t.diagnostic(`store ${JSON.stringify(rec(store, 'c1'))}; status: ${d.status().text}`);
  d = reload(d); d.offline = true;
  t.diagnostic(`opened offline: ${texts(d.mem.get('c1'))}; on the server: ${texts(server.files.get('c1').data)}`);
  assert.equal(texts(server.files.get('c1').data), 'q / a / a line from the other device', 'the newer copy is on the server');
});
