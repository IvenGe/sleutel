// PROTOTYPE of design C, not the product's rules. Copied unchanged (but for this comment) from the design work,
// sync-design/work-C/proto/rules.test.mjs, where it tried design C before SYNC-DESIGN.md was final. SYNC-DESIGN 9.5 brings it
// in line with the specification in later steps: Q rules instead of stubs, wid and hist, asides, restore; until then
// this shows what design C did, holes included (../probes says which).
// Tries the rules of design-C.md on a model of the server and of devices: one scenario per finding of the
// review that is about rules, the cases around them, the upgrade, and a long random run that checks that the
// devices end up the same and that nothing anybody wrote is gone.
// They run twice (SYNC-DESIGN 9.5): as this file, on the prototype's server, and imported as rules.test.mjs?server=rules
// by ../server/c-on-rules.test.mjs, on a server whose every decision is a rule of api/lib/sync-rules.js
// (../server/c-server.mjs), named "on the server rules: ..."; the tests of the page's rules alone (pure) run once.
// Where the specification differs from what the prototype's server did, the test says so (ON_RULES) and holds the
// specification there.
import nodeTest from 'node:test';
import assert from 'node:assert/strict';
import { Server as Prototype } from './server.mjs';
const ON_RULES = new URL(import.meta.url).searchParams.get('server') === 'rules';
const { Server, startCheck } = ON_RULES ? await import('../server/c-server.mjs') : { Server: Prototype };
const test = ON_RULES ? (name, ...rest) => nodeTest('on the server rules: ' + name, ...rest) : nodeTest;
const pure = ON_RULES ? () => {} : nodeTest;
import { Device } from './device.mjs';
import { MemStore } from './store.mjs';
import { mergeChat, merge3, UNKNOWN, SETTINGS_POLICY, planPull, decideIncoming, statusOf, legacyHash, planImport, unslim, eq } from './rules.mjs';

const msg = (role, text, extra) => ({ role, content: [{ type: 'text', text }], ...extra });
const chat = (id, ...texts) => ({ id, title: 'T ' + id, createdAt: 1, updatedAt: 1, messages: texts.map((t, i) => msg(i % 2 ? 'assistant' : 'user', t)) });
const add = (d, id, ...texts) => { const c = structuredClone(d.mem.get(id)); for (const t of texts) c.messages.push(msg(c.messages.length % 2 ? 'assistant' : 'user', t)); c.updatedAt++; d.save(c); return c; };
const world = (n = 2, opt) => { const server = new Server(opt); return { server, devs: Array.from({ length: n }, (_, i) => new Device('d' + i, server)) }; };
const settle = (...devs) => { for (let i = 0; i < 6; i++) for (const d of devs) d.cycle(); };
const all = x => JSON.stringify(x);
const serverChats = s => Object.fromEntries([...s.files].map(([id, f]) => [id, f.data]));
const memChats = d => Object.fromEntries(d.mem);
const reload = d => { const n = new Device(d.name, d.server, d.durable); n.key = d.key; n.load(); return n; };

// ---------- the rules one by one ----------

pure('mergeChat: one side unchanged, prefix, task results, fork into versions, copy', () => {
  const base = chat('c1', 'q1', 'a1');
  const more = { ...base, messages: [...base.messages, msg('user', 'q2'), msg('assistant', 'a2')] };
  assert.equal(mergeChat(base, base, more).kind, 'theirs');
  assert.equal(mergeChat(base, more, base).kind, 'mine');
  assert.equal(mergeChat(null, base, more).kind, 'theirs');            // no base: the longer one has everything
  assert.equal(mergeChat(null, more, base).kind, 'mine');
  const task = { ...base, unread: true, messages: [...base.messages, msg('user', 'tq', { task: 't' }), msg('assistant', 'ta', { task: 't' })] };
  const r1 = mergeChat(base, more, task);
  assert.equal(r1.kind, 'merged');
  assert.deepEqual(r1.chat.messages.map(m => m.content[0].text), ['q1', 'a1', 'q2', 'a2', 'tq', 'ta']);
  assert.equal(r1.chat.unread, true);
  const other = { ...base, messages: [...base.messages, msg('user', 'x2'), msg('assistant', 'y2')] };
  const r2 = mergeChat(base, more, other);
  assert.equal(r2.kind, 'forked');
  assert.equal(r2.chat.messages.length, 4);
  assert.equal(r2.chat.messages[2].content[0].text, 'q2');             // what this device shows stays shown
  assert.equal(r2.chat.messages[2].vi, 1);
  assert.deepEqual(r2.chat.messages[2].versions.map(v => v.map(m => m.content[0].text)), [['x2', 'y2'], ['q2', 'a2']]);
  const again = mergeChat(other, r2.chat, other);                      // merging once more changes nothing
  assert.ok(eq(again.chat, r2.chat));
  const canvasA = { ...base, canvas: 'A' }, canvasB = { ...base, canvas: 'B' };
  assert.equal(mergeChat(base, canvasA, canvasB).kind, 'copy');
  const pinA = { ...base, pinned: true }, titleB = { ...base, title: 'Renamed' };
  const r3 = mergeChat(base, pinA, titleB);
  assert.equal(r3.kind, 'merged'); assert.equal(r3.chat.pinned, true); assert.equal(r3.chat.title, 'Renamed');
});

pure('mergeChat: a truncation here is not undone by an unchanged server copy; versions on both sides are joined', () => {
  const base = chat('c1', 'q1', 'a1', 'q2', 'a2');
  const cut = { ...base, messages: base.messages.slice(0, 2) };
  assert.equal(mergeChat(base, cut, base).kind, 'mine');
  // both devices asked for another answer to q1
  const regen = (c, text) => { const old = c.messages[1]; return { ...c, messages: [c.messages[0], { ...msg('assistant', text), versions: [[old, ...c.messages.slice(2)], [msg('assistant', text)]], vi: 1 }] }; };
  const A = regen(base, 'a1-A'), B = regen(base, 'a1-B');
  const r = mergeChat(base, A, B);
  assert.equal(r.kind, 'forked');
  const v = r.chat.messages[1].versions.map(t => t[0].content[0].text);
  assert.deepEqual(v, ['a1', 'a1-B', 'a1-A']);
  assert.equal(r.chat.messages[1].content[0].text, 'a1-A');
});

pure('merge3: per key, lists by id, sets, counters, text kept aside, delete against change', () => {
  const base = { theme: 'dark', system: 'be brief', allowed: ['a', 'b'], skills: [{ id: 's1', text: 'one' }, { id: 's2', text: 'two' }], spend: { days: { d1: { 'p::m': { in: 10, out: 5, n: 1 } } } } };
  const mine = structuredClone(base), theirs = structuredClone(base);
  mine.theme = 'light'; mine.skills.push({ id: 's3', text: 'three' }); mine.allowed = ['a', 'c']; mine.spend.days.d1['p::m'] = { in: 30, out: 6, n: 2 };
  mine.skills = mine.skills.filter(s => s.id !== 's2');                     // I removed s2
  theirs.system = 'be long'; theirs.skills[0].text = 'ONE'; theirs.allowed = ['a', 'b', 'd']; theirs.spend.days.d1['p::m'] = { in: 15, out: 9, n: 3 };
  const r = merge3(base, mine, theirs, SETTINGS_POLICY);
  assert.equal(r.value.theme, 'light'); assert.equal(r.value.system, 'be long');
  assert.deepEqual(r.value.skills, [{ id: 's1', text: 'ONE' }, { id: 's3', text: 'three' }]);
  assert.deepEqual(r.value.allowed, ['a', 'd', 'c']);
  assert.deepEqual(r.value.spend.days.d1['p::m'], { in: 35, out: 10, n: 4 });
  assert.equal(r.aside.length, 0);
  const m2 = { ...base, system: 'mine' }, t2 = { ...base, system: 'theirs', theme: 'x' };
  const r2 = merge3(base, { ...m2, theme: 'y' }, t2, SETTINGS_POLICY);
  assert.equal(r2.value.system, 'theirs'); assert.deepEqual(r2.aside, [{ path: 'system', value: 'mine' }]);
  assert.equal(r2.value.theme, 'x');                                        // a pick from a list: one of them stands, nothing kept aside
  const gone = { ...base, skills: [base.skills[0]] }, changed = structuredClone(base); changed.skills[1].text = 'TWO';
  assert.deepEqual(merge3(base, gone, changed, SETTINGS_POLICY).value.skills[1], { id: 's2', text: 'TWO' });   // the change stays
  // both devices added the same amount: the numbers are equal and still both additions count
  const c0 = { saved: { n: 2 }, system: 's' }, c1 = { saved: { n: 4 }, system: 's2' }, c2 = { saved: { n: 4 }, system: 's2' };
  assert.equal(merge3(c0, c1, c2, SETTINGS_POLICY).value.saved.n, 6);
  assert.equal(merge3(UNKNOWN, c1, c2, SETTINGS_POLICY).value.saved.n, 4);
  const u = merge3(UNKNOWN, { skills: [{ id: 'a', text: '1' }], n: 1 }, { skills: [{ id: 'b', text: '2' }] }, SETTINGS_POLICY);
  assert.deepEqual(u.value.skills.map(s => s.id), ['b', 'a']);
});

pure('planPull and decideIncoming: the table', () => {
  const recs = { clean: { rev: 5 }, dirty: { rev: 5, dirty: 1 }, same: { rev: 9 } }, tombs = { dead: { base: 5 }, dead2: { base: 5 } };
  const p = planPull([['clean', 7, 1], ['dirty', 7, 1], ['same', 9, 0], ['new', 8, 0], ['clean2', 6, 1], ['dead', 7, 1], ['dead2', 8, 0]], recs, tombs);
  assert.deepEqual(p.ops, [{ op: 'removeChat', id: 'clean' }, { op: 'rebase', id: 'dirty', rev: 7 }, { op: 'removeTomb', id: 'dead' }, { op: 'removeTomb', id: 'dead2' }]);
  assert.deepEqual(p.fetch, { new: 'new', dead2: 'changed' });
  assert.deepEqual(p.notices.map(n => n.code), ['kept-deleted-elsewhere', 'delete-undone']);
  assert.equal(decideIncoming(null, { rev: 3 }), 'take');
  assert.equal(decideIncoming({ rev: 3 }, { rev: 3 }), 'known');
  assert.equal(decideIncoming({ rev: 2 }, { rev: 3 }), 'take');
  assert.equal(decideIncoming({ rev: 2, dirty: 1 }, { rev: 3 }), 'merge');
  assert.equal(decideIncoming({ rev: 2 }, { rev: 3 }, { streaming: true }), 'defer');
  assert.equal(decideIncoming({ rev: 2 }, { rev: 3 }, { canOpen: false }), 'undecodable');
});

// ---------- the findings ----------

test('finding 2 (stale cache) and 1 (empty list after a failed unlock): a chat that is not here is never deleted there', () => {
  const { server, devs: [a] } = world(1);
  for (const id of ['c1aa', 'c2aa', 'c3aa']) a.save(chat(id, 'q', 'a'));
  a.cycle();
  a.durable.failNext = 1;                                 // the browser refuses the write
  const r = a.save(chat('c4aa', 'q4', 'a4'));
  assert.equal(r.stored, false);
  assert.match(a.status().text, /storage is full/);
  // a page that starts with nothing in memory (empty list, lost storage): nothing is inferred from that
  const b = new Device('d0', server, a.durable); b.mem.clear();
  b.cycle();
  assert.deepEqual(Object.keys(server.idx.deleted), []);
  assert.equal(server.files.size, 3);
  // and the chat that could not be stored was still sent by the page that had it
  a.durable.quota = a.durable.bytes() + 10;                // still no room, not even for the marks
  a.cycle();
  assert.equal(server.files.size, 4);
  assert.match(a.status().text, /1 chat does not fit on this device; it is on the server/);
  assert.equal(a.durable.chats.has('c4aa'), false);
  assert.ok(a.durable.notes.cursor < server.idx.chats.c4aa, 'the stored cursor did not pass a chat that is not stored');
  const c = reload(a); c.cycle();
  assert.ok(c.mem.has('c4aa'), 'after a reload it comes back from the server');
});

test('finding 3 (lock dropped by a stale device): the lock is not a setting, old pushes and plain pushes are refused', () => {
  const { server, devs: [a, stale] } = world(2);
  a.save(chat('c1aa', 'SECRET-q', 'SECRET-a')); a.setDoc('settings', s => { s.keys = { openai: 'SECRET-key' }; s.theme = 'dark'; });
  settle(a, stale);
  stale.offline = true;
  assert.ok(a.turnOn('pass')); settle(a);
  assert.ok(!all([...server.files.values()]).includes('SECRET'), 'no plain chat on the server');
  assert.ok(!all(server.blobs).includes('SECRET'), 'no plain key on the server');
  assert.ok(!all([...a.durable.chats.values(), ...a.durable.bases.values(), ...a.durable.docs.values()]).includes('SECRET'), 'nothing plain in the store of the device');
  // the stale device still thinks there is no lock and has changes
  stale.save({ ...stale.mem.get('c1aa'), title: 'SECRET-title' }); stale.setDoc('settings', s => { s.theme = 'light'; });
  const raw = server.push({ lock: 0, chats: [{ id: 'c1aa', base: server.idx.chats.c1aa, data: stale.mem.get('c1aa') }], settings: { base: server.blobs.settings.rev, data: stale.settings } });
  assert.equal(raw.status, 409);
  // the server of Release 1 closes the old pages once the lock changed (3.3: idx.p0 closed): 401 to all they send;
  // the prototype's server answered them 409
  assert.equal(server.oldPut('settings', { ...stale.settings }).status, ON_RULES ? 401 : 409);           // an old page without the lock
  assert.equal(server.oldBatch({ put: [stale.mem.get('c1aa')] }).status, ON_RULES ? 401 : 409);
  stale.offline = false; stale.cycle();
  assert.equal(stale.locked, true);
  assert.equal(server.lock.state, 'on');
  assert.ok(!all([...server.files.values()]).includes('SECRET'));
  // finding 7: what the stale device had not sent is not dropped; after the passphrase it goes up sealed
  assert.match(stale.status().text, /Locked. 2 changes wait/);
  assert.ok(stale.unlock('pass')); settle(stale, a);
  assert.equal(a.mem.get('c1aa').title, 'SECRET-title');
  assert.equal(a.settings.theme, 'light');
  assert.ok(!all([...server.files.values()]).includes('SECRET') && !all(server.blobs).includes('SECRET'));
  assert.ok(!all([...stale.durable.chats.values(), ...stale.durable.bases.values(), ...stale.durable.docs.values()]).includes('SECRET'));
});

test('finding 1: turning encryption on fails at the server: nothing changed anywhere', () => {
  const { server, devs: [a, b] } = world(2);
  a.save(chat('c1aa', 'q', 'a')); settle(a, b);
  assert.ok(b.turnOn('one'));
  assert.equal(a.turnOn('two'), false);                   // a did not know yet: its request is refused
  assert.equal(a.store.notes.lock.state, 'off'); assert.equal(a.key, '');
  a.cycle(); assert.equal(a.locked, true);
  assert.ok(a.unlock('one')); settle(a, b);
  assert.ok(eq(memChats(a), memChats(b)));
});

test('finding 4 (settings): changes on two devices are put together, counters add up, text is kept aside', () => {
  const { server, devs: [a, b] } = world(2);
  a.setDoc('settings', s => Object.assign(s, { system: 'base', theme: 'dark', skills: [], spend: { days: { d: { m: { in: 1, out: 1, n: 1 } } } } }));
  settle(a, b);
  a.setDoc('settings', s => { s.system = 'from a'; s.spend.days.d.m.n += 2; });
  b.setDoc('settings', s => { s.theme = 'light'; s.skills.push({ id: 'k1', text: 'skill' }); s.spend.days.d.m.n += 5; });
  settle(a, b);
  for (const d of [a, b]) { assert.equal(d.settings.system, 'from a'); assert.equal(d.settings.theme, 'light'); assert.equal(d.settings.skills.length, 1); assert.equal(d.settings.spend.days.d.m.n, 8); }
  a.setDoc('settings', s => { s.system = 'A wins?'; }); b.setDoc('settings', s => { s.system = 'B wins?'; });
  a.cycle(); settle(b, a);
  assert.equal(a.settings.system, 'A wins?'); assert.equal(b.settings.system, 'A wins?');
  assert.deepEqual(a.settings.aside.map(x => [x.path, x.value]), [['system', 'B wins?']]);
  assert.ok(eq(a.settings, b.settings) && eq(server.blobs.settings.data, a.settings));
});

test('finding 5 (chat on two devices): both continuations stay, a reply that is being written is not overwritten', () => {
  const { server, devs: [a, b] } = world(2);
  a.save(chat('c1aa', 'q1', 'a1')); settle(a, b);
  add(a, 'c1aa', 'A-question', 'A-answer'); add(b, 'c1aa', 'B-question', 'B-answer');
  a.cycle(); settle(b, a);
  for (const d of [a, b]) for (const t of ['A-question', 'A-answer', 'B-question', 'B-answer']) assert.ok(all(d.mem.get('c1aa')).includes(t), d.name + ' has ' + t);
  assert.ok(eq(memChats(a), memChats(b)) && eq(memChats(a), serverChats(server)));
  assert.ok(b.notices.some(n => n.code === 'forked'));
  // a scheduled task writes into a chat while a device is answering in it
  const streaming = new Set(['c1aa']), before = a.mem.get('c1aa').messages.length;
  server.task('c1aa', 'daily');
  a.cycle({ streaming });
  assert.equal(a.mem.get('c1aa').messages.length, before, 'not replaced while the reply runs');
  assert.ok(a.store.notes.fetch.c1aa, 'it stays on the list of chats to fetch');
  const mine = add(a, 'c1aa', 'A2-question', 'A2-answer');            // the reply is finished
  settle(a, b);
  const texts = a.mem.get('c1aa').messages.map(m => m.content[0].text);
  assert.deepEqual(texts.slice(-4), ['A2-question', 'A2-answer', 'task: daily', 'result: daily']);
  assert.ok(eq(memChats(a), memChats(b)) && eq(memChats(a), serverChats(server)));
  assert.ok(mine);
});

test('finding 9 (own echo): what a device sent itself is not downloaded again', () => {
  const { server, devs: [a] } = world(1);
  let bodies = 0; const f = server.fetch.bind(server); server.fetch = q => { const r = f(q); bodies += r.chats.length; return r; };
  for (let i = 0; i < 20; i++) a.save(chat('chat' + i, 'q', 'a'));
  a.cycle(); a.cycle(); add(a, 'chat3', 'more'); a.cycle(); a.cycle();
  assert.equal(bodies, 0);
  const steps = a.durable.steps; a.cycle();
  assert.ok(a.durable.steps - steps <= 1, 'a round with nothing new writes at most the notes');
});

test('a delete is only what the person did: delete against edit, delete undone by a change, ack lost, edit during upload', () => {
  const { server, devs: [a, b] } = world(2);
  a.save(chat('c1aa', 'q1', 'a1')); a.save(chat('c2aa', 'q', 'a')); a.save(chat('c3aa', 'q', 'a')); settle(a, b);
  // a deletes, b edits without knowing
  a.remove('c1aa'); a.cycle(); add(b, 'c1aa', 'B-more'); settle(b, a);
  assert.ok(all(a.mem.get('c1aa')).includes('B-more') && server.files.has('c1aa'));
  assert.ok(b.notices.some(n => n.code === 'kept-deleted-elsewhere'));
  assert.equal(server.trash.size, 1, 'the deleted version is in the trash');
  // b deletes c2 while a changed it and a came first
  add(a, 'c2aa', 'A-more'); a.cycle(); b.remove('c2aa'); settle(b, a);
  assert.ok(b.mem.has('c2aa') && all(b.mem.get('c2aa')).includes('A-more'));
  assert.ok(b.notices.some(n => n.code === 'delete-undone'));
  // a plain delete goes through and reaches the other device
  a.remove('c3aa'); settle(a, b);
  assert.ok(!b.mem.has('c3aa') && !server.files.has('c3aa'));
  // the answer to an upload is lost: the next round finds its own content and settles
  add(a, 'c2aa', 'again'); const push = server.push.bind(server); server.push = q => { push(q); server.push = push; return { status: 200, revs: {}, conflicts: [], refused: [] }; };
  a.cycle(); a.cycle();
  assert.match(a.status().text, /Everything is on the server/);
  // the person goes on while the upload is under way: the chat stays marked
  a.midPush = () => { a.midPush = null; add(a, 'c2aa', 'typed during upload'); };
  add(a, 'c2aa', 'before upload'); a.cycle();
  settle(a, b);
  assert.ok(all(b.mem.get('c2aa')).includes('typed during upload'));
  // deleted while its first upload was under way: it does not come back
  a.save(chat('c9aa', 'q')); a.midPush = () => { a.midPush = null; a.remove('c9aa'); };
  settle(a, b);
  assert.ok(!server.files.has('c9aa') && !a.mem.has('c9aa') && !b.mem.has('c9aa'));
});

test('too big for the server: that chat waits with a reason, the others go up', () => {
  const { server, devs: [a] } = world(1, { maxChat: 2000 });
  a.save(chat('big1', 'x'.repeat(5000))); a.save(chat('ok11', 'q'));
  const s = a.cycle();
  assert.ok(server.files.has('ok11') && !server.files.has('big1'));
  assert.match(s.text, /1 chat is too big/);
});

test('old pages after the upgrade: nothing they send can delete or overwrite', () => {
  const { server, devs: [a] } = world(1);
  a.save(chat('c1aa', 'q1', 'a1')); a.save(chat('c2aa', 'q', 'a')); a.setDoc('settings', s => { s.system = 'now'; s.skills = [{ id: 'k1', text: 'x' }]; }); settle(a);
  add(a, 'c1aa', 'newer on the server'); settle(a);
  // an old page's pull: on Release 1 "nothing new" (3.5), on the prototype's server 401
  assert.equal(server.oldSync().status, ON_RULES ? 200 : 401);
  // an old page with a stale, shortened copy and an empty list of everything else
  const stale = { ...chat('c1aa', 'q1', 'a1'), _slim: true };
  const r = server.oldBatch({ put: [stale, { ...chat('c2aa', 'q', 'a', 'typed in the old tab') }], del: ['c2aa', 'c1aa'] });
  assert.equal(r.status, 200);
  server.oldPut('settings', { system: 'old tab', skills: [], lock: null });
  assert.equal(server.files.size, 2); assert.deepEqual(Object.keys(server.idx.deleted), []);
  settle(a);
  assert.ok(all(a.mem.get('c1aa')).includes('newer on the server'));
  assert.ok(all(a.mem.get('c2aa')).includes('typed in the old tab'));
  assert.equal(a.settings.system, 'now');
  assert.deepEqual(a.settings.aside.map(x => x.value), ['old tab']);
  assert.equal(a.settings.skills.length, 1);
  // on Release 1 the old page's two deletes stay, for a page that asks the person (5.4, which design C's device does
  // not ask); what had content is cleared once it is put together
  assert.deepEqual(server.legacy.map(p => [p.kind, p.id]), ON_RULES ? [['del', 'c2aa'], ['del', 'c1aa']] : [], 'cleared once it is put together');
  assert.ok(eq(memChats(a), serverChats(server)));
});

test('the upgrade (findings 2 and 6): old storage becomes the store, a shortened stale copy does not win, nothing is deleted', () => {
  const server = new Server(), old = new Device('old', server);
  const pic = { type: 'image', fileName: 'p.png', data: 'PIXELS' };
  const withPic = { ...chat('pic1', 'see'), messages: [{ role: 'user', content: [pic, { type: 'text', text: 'see' }] }, msg('assistant', 'nice')] };
  old.save(withPic); old.save(chat('same', 'q', 'a')); old.save(chat('gone', 'q', 'a')); old.save(chat('edit', 'q', 'a')); old.setDoc('settings', s => { s.system = 'server'; });
  settle(old);
  add(old, 'pic1', 'newer elsewhere'); settle(old);
  // what the old code left on this device
  const slim = { ...withPic, _slim: true, messages: [{ role: 'user', content: [{ type: 'text', text: '[Attachment "p.png" was not kept in storage]', fileName: 'p.png', dropped: true }, { type: 'text', text: 'see' }] }, msg('assistant', 'nice')] };
  const same = chat('same', 'q', 'a'), edited = { ...chat('edit', 'q', 'a', 'typed before the upgrade') }, only = chat('only', 'never sent');
  const sig = { pic1: 'x', same: legacyHash(JSON.stringify(same)), gone: 'whatever', edit: legacyHash(JSON.stringify(chat('edit', 'q', 'a'))) };
  const plan = planImport({ chats: [slim, same, edited, only], sig, since: 5 });
  assert.deepEqual(plan.recs.map(r => r.start), ['check', 'clean', 'check', 'new']);
  assert.deepEqual(plan.fetch, { gone: 'missing-here' });
  const dev = new Device('new', server);
  assert.ok(dev.importLegacy({ chats: [slim, same, edited, only], sig, since: 5, settings: { data: { system: 'local' } } }).ok);
  settle(dev);
  assert.deepEqual(Object.keys(server.idx.deleted), []);
  assert.ok(dev.mem.has('gone'), 'what was missing here is fetched, not deleted');
  assert.ok(all(dev.mem.get('pic1')).includes('newer elsewhere') && all(dev.mem.get('pic1')).includes('PIXELS'));
  assert.ok(all(server.files.get('pic1')).includes('PIXELS'));
  assert.ok(all(server.files.get('edit')).includes('typed before the upgrade'));
  assert.ok(server.files.has('only'));
  assert.equal(dev.settings.system, 'server'); assert.deepEqual(dev.settings.aside.map(x => x.value), ['local']);
  assert.match(dev.status().text, /Everything is on the server/);
  // a dirty shortened copy that goes on from the server's copy gets its attachment back before it is sent
  const u = unslim({ ...slim, messages: [...slim.messages, msg('user', 'more')] }, withPic);
  assert.equal(u.messages[0].content[0].data, 'PIXELS'); assert.equal(u._slim, undefined);
});

test('the server was put back from a backup: devices offer what they have again', () => {
  const { server, devs: [a, b] } = world(2);
  a.save(chat('c1aa', 'q1', 'a1')); settle(a, b);
  // on Release 1 the folder is put back with the API stopped (README), which starts it again: a new boot
  const backup = ON_RULES ? server.backup() : structuredClone({ idx: server.idx, files: [...server.files] });
  add(a, 'c1aa', 'after the backup'); a.save(chat('c2aa', 'new after the backup')); settle(a, b);
  if (ON_RULES) server.restoreBackup(backup); else { server.idx = backup.idx; server.files = new Map(backup.files); }
  server.clock += 5;
  // on Release 1 the devices see a new boot and run the start check of 5.12 (p1Start), not design C's reset: what the
  // server lost goes up again on the revision its list holds (0 for a chat it does not have), not on the device's own
  if (ON_RULES) for (const d of [b, a]) startCheck(server, d);
  settle(b, a);
  assert.ok(all(server.files.get('c1aa')).includes('after the backup') && server.files.has('c2aa'));
});

pure('status line says why', () => {
  assert.equal(statusOf({}).level, 'ok');
  assert.match(statusOf({ encrypted: true }).text, /encrypted/);
  assert.match(statusOf({ offline: true, dirty: 2 }).text, /2 changes are only on this device/);
  assert.match(statusOf({ unstored: 1, dirty: 1 }).text, /only in this tab and not on the server/);
  assert.match(statusOf({ oldServer: true }).text, /older than this page/);
});

// ---------- a long random run ----------

function rng(seed) { return () => (seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296; }

test('random run: devices end up the same, counters are exact, nothing written is gone', () => {
  for (let seed = 1; seed <= (+process.env.SEEDS || 60); seed++) {
    const rnd = rng(seed), pick = l => l[Math.floor(rnd() * l.length)];
    const N = +process.env.DEVS || 3, STEPS = +process.env.STEPS || 120;
    const server = new Server(); let devs = Array.from({ length: N }, (_, i) => new Device('d' + i, server));
    const tokens = new Set(), released = new Set(); let n = 0, bumps = 0, sys = [];
    const tok = () => { const t = 'tok' + (++n) + 'x'; tokens.add(t); return t; };
    // Settings are one record: a save that the browser refused is made good by the next save (here: at once).
    const set = (d, fn) => d.setDoc('settings', fn);
    const seen = (d, id) => { for (const t of all(d.mem.get(id)).match(/tok\d+x/g) || []) released.add(t); };
    devs[0].setDoc('settings', s => Object.assign(s, { system: 's0', skills: [], saved: { n: 0 } })); devs.forEach(d => d.cycle());
    for (let step = 0; step < STEPS; step++) {
      const i = Math.floor(rnd() * N), d = devs[i], ids = [...d.mem.keys()], r = rnd();
      if (d.locked) continue;
      if (r < 0.10 || !ids.length) d.save(chat('c' + (++n) + 'id', tok(), tok()));
      else if (r < 0.40) add(d, pick(ids), tok(), tok());
      else if (r < 0.46) { const c = structuredClone(d.mem.get(pick(ids))); c.pinned = !c.pinned; d.save(c); }
      else if (r < 0.50) { const c = structuredClone(d.mem.get(pick(ids))); if (c.canvas) released.add(c.canvas); c.canvas = tok(); d.save(c); }   // replacing what is shown here is the person's choice
      else if (r < 0.55) {                                   // another answer: a version, as the app makes it
        const c = structuredClone(d.mem.get(pick(ids))), at = c.messages.length - 1, last = c.messages[at];
        if (at > 0 && last.role === 'assistant') { const { versions, vi, ...bare } = last; const keep = versions ? versions.slice() : []; keep[versions ? vi : 0] = [bare]; keep.push([msg('assistant', tok())]); c.messages[at] = { ...keep.at(-1)[0], versions: keep, vi: keep.length - 1 }; d.save(c); }
      }
      else if (r < 0.60) { const id = pick(ids); seen(d, id); d.remove(id); }
      else if (r < 0.66) set(d, s => { s.saved.n++; bumps++; });
      else if (r < 0.70) set(d, s => { released.add(s.system); s.system = tok(); sys.push(s.system); });   // replacing what this device shows is the person's choice
      else if (r < 0.74) set(d, s => { s.skills.push({ id: 'k' + (++n), text: tok() }); });
      else if (r < 0.77) {                                   // the page is reloaded; what was only in this tab goes with it
        if (d.queue.some(([ops]) => ops.some(o => o.op === 'putDoc'))) continue;                     // (not with a settings change still waiting: the count would be off)
        for (const id of d.behind()) seen(d, id); devs[i] = reload(d);
      }
      else if (r < 0.79) d.durable.failNext = 1;                                                     // the next write fails
      else if (r < 0.81) d.durable.quota = d.durable.quota === Infinity ? d.durable.bytes() + 300 : Infinity;   // the store runs full, or gets room again
      else d.cycle(rnd() < 0.15 && ids.length ? { streaming: new Set([pick(ids)]) } : {});
    }
    for (const d of devs) { d.durable.failNext = 0; d.durable.quota = Infinity; }
    for (let k = 0; k < 8; k++) devs.forEach(d => d.cycle());
    const end = all({ chats: serverChats(server), settings: server.blobs.settings.data });
    for (const d of devs) {
      assert.match(d.status().text, /Everything is on the server/, `seed ${seed} ${d.name}: ${d.status().text}`);
      assert.ok(eq(memChats(d), serverChats(server)), `seed ${seed}: ${d.name} has the chats of the server`);
      assert.ok(eq(d.settings, server.blobs.settings.data), `seed ${seed}: ${d.name} has the settings of the server`);
      assert.equal(d.store.bases.size, 0, 'no copies kept once everything is synced');
      assert.equal(d.queue.length, 0); assert.ok(eq([...d.durable.chats.values()], [...d.store.chats.values()]), `seed ${seed}: the store holds what the page holds`);
    }
    assert.equal(server.blobs.settings.data.saved.n, bumps, `seed ${seed}: the counter is exact`);
    for (const t of tokens) if (!released.has(t)) assert.ok(end.includes(t), `seed ${seed}: ${t} is still there`);
  }
});

test('encryption turned off elsewhere while this device is locked with changes that were not sent', () => {
  const { server, devs: [a, b0] } = world(2);
  a.save(chat('c1aa', 'q1', 'a1')); settle(a, b0);
  assert.ok(a.turnOn('pass')); a.cycle(); b0.cycle(); assert.ok(b0.unlock('pass')); settle(a, b0);
  add(b0, 'c1aa', 'typed on b, sealed, not sent');           // b is offline from here
  assert.ok(!all([...b0.durable.chats.values(), ...b0.durable.bases.values()]).includes('typed on b'));
  assert.ok(a.turnOff()); settle(a);
  assert.ok(all(server.files.get('c1aa')).includes('q1'), 'plain on the server again');
  const b = new Device('d1', server, b0.durable);                // b starts again: locked, no key in memory
  assert.equal(b.locked, true);
  b.cycle();
  assert.equal(b.locked, true, 'what is sealed here still needs the passphrase once');
  assert.match(b.status().text, /Locked. 1 change waits/);
  assert.equal(b.unlock('wrong'), false);
  assert.ok(b.unlock('pass')); settle(b, a);
  assert.ok(all(a.mem.get('c1aa')).includes('typed on b'));
  assert.ok(eq(memChats(a), memChats(b)) && eq(memChats(a), serverChats(server)));
  assert.match(b.status().text, /Everything is on the server\.$/);
});

test('no room: only the marks are stored; the content comes back from the server; what was never sent is reported', () => {
  const { server, devs: [a0] } = world(1);
  a0.save(chat('c1aa', 'q', 'a')); a0.cycle();
  a0.durable.quota = a0.durable.bytes() + 400;
  assert.equal(a0.save(chat('bigA', 'x'.repeat(5000), 'KEEP-A')).stored, false);
  assert.equal(a0.durable.chats.get('bigA').stub, 1); assert.equal(a0.durable.chats.get('bigA').dirty, 1);
  assert.match(a0.status().text, /storage is full: 1 chat is only in this tab/);
  a0.cycle();
  assert.match(a0.status().text, /1 chat does not fit on this device; it is on the server/);
  assert.equal(a0.durable.chats.get('bigA').rev, server.idx.chats.bigA);
  const a1 = reload(a0);
  assert.ok(!a1.mem.has('bigA') && a1.store.notes.fetch.bigA === 'stub');
  a1.cycle();
  assert.ok(all(a1.mem.get('bigA')).includes('KEEP-A'));
  a1.offline = true; a1.save(chat('bigB', 'y'.repeat(5000)));          // never sent, never stored
  a1.durable.quota += 1500;                                             // room for a small change, not for bigB
  add(a1, 'c1aa', 'small change fits');
  const a2 = reload(a1);
  assert.deepEqual(a2.notices.map(n => n.code), ['lost-in-reload']);
  a2.cycle();
  assert.ok(!a2.mem.has('bigB') && all(a2.mem.get('c1aa')).includes('small change fits') && all(server.files.get('c1aa')).includes('small change fits'));
  assert.deepEqual(Object.keys(server.idx.deleted), []);
});
