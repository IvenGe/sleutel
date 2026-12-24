// PROTOTYPE of design A, not the product's rules. Copied unchanged (but for this comment) from the design work,
// sync-design/work-A/proto/scenarios.test.mjs, where it tried design A before SYNC-DESIGN.md was final. SYNC-DESIGN 9.5 brings
// test/unit/sync-sim in line with the specification in later steps (the page's rules in step 2, the real engine in
// step 4); until then this shows what design A did, holes included (../probes says which).
// The findings of the review, played on the model: each must end without loss.   node --test scenarios.test.mjs
// They run twice (SYNC-DESIGN 9.5): as this file, on the prototype's server, and imported as
// scenarios.test.mjs?server=rules by ../server/a-on-rules.test.mjs, on a server whose every decision is a rule of
// api/lib/sync-rules.js (../server/a-server.mjs), named "on the server rules: ...". Where the specification differs
// from what the prototype's server did, the test says so (ON_RULES) and holds the specification there.
import nodeTest from 'node:test';
import assert from 'node:assert/strict';
import * as R from './rules.mjs';
import { Server as Prototype, Device, Tab, Disk } from './model.mjs';
const ON_RULES = new URL(import.meta.url).searchParams.get('server') === 'rules';
const Server = ON_RULES ? (await import('../server/a-server.mjs')).Server : Prototype;
const test = ON_RULES ? (name, ...rest) => nodeTest('on the server rules: ' + name, ...rest) : nodeTest;

const chat = (id, texts, extra = {}) => ({ id, title: 'Trip', pinned: false, createdAt: 1, updatedAt: 1, messages: texts.map(t => ({ role: 'user', text: t })), ...extra });
const say = (d, id, t) => { const c = d.chat(id); c.messages = [...c.messages, { role: 'user', text: t }]; c.updatedAt++; d.save(); };
const texts = c => c.messages.map(m => m.text).join(' ');
const setup = () => { const server = new Server(), A = new Device('A', server), B = new Device('B', server); A.st.chats.push(chat('chat1', ['q', 'a'])); A.round(); B.round(); return { server, A, B }; };
const rest = (...ds) => { for (let i = 0; i < 6; i++) ds.forEach(d => d.round()); };

test('two devices continue the same chat: both conversations survive, as two chats', () => {
  const { server, A, B } = setup();
  say(A, 'chat1', 'laptop question'); A.round();
  say(B, 'chat1', 'phone question'); rest(A, B);                              // B had not pulled
  const all = Object.values(server.files).map(f => f.data);
  assert.equal(all.length, 2);
  assert.equal(texts(all.find(c => c.id === 'chat1')), 'q a laptop question');
  assert.equal(texts(all.find(c => c.conflictOf === 'chat1')), 'q a phone question');
  assert.match(all.find(c => c.conflictOf).title, /Trip \(other version\)/);
  assert.equal(A.st.chats.length, 2); assert.ok(B.notices.some(n => n.startsWith('both versions kept')));
});
test('one device adds a message while the other pins the chat: one chat with both changes', () => {
  const { server, A, B } = setup();
  say(A, 'chat1', 'more'); A.round();
  B.chat('chat1').pinned = true; B.save(); rest(A, B);
  assert.deepEqual(Object.keys(server.files), ['chat1']);
  assert.equal(texts(server.files.chat1.data), 'q a more'); assert.equal(server.files.chat1.data.pinned, true); assert.equal(A.chat('chat1').pinned, true);
});
test('the answer to an upload gets lost, the person goes on and renames: no copy, nothing lost', () => {
  const { server, A, B } = setup();
  say(A, 'chat1', 'more'); A.loseAck = () => true; A.only('push'); A.loseAck = () => false;                 // the upload arrives, its answer does not
  assert.equal(texts(server.files.chat1.data), 'q a more'); assert.ok(A.chat('chat1')._sent);
  say(A, 'chat1', 'even more'); A.chat('chat1').title = 'Rome'; A.save(); rest(A, B);
  assert.deepEqual(Object.keys(server.files), ['chat1']);
  assert.equal(texts(server.files.chat1.data), 'q a more even more'); assert.equal(B.chat('chat1').title, 'Rome');
});
test('a chat deleted on one device and changed on the other is kept', () => {
  const { server, A, B } = setup();
  say(B, 'chat1', 'written while A deletes');                                   // not synced yet
  A.st.del.chat1 = R.deleteNote(A.chat('chat1')); A.st.chats = []; A.save(); A.round();
  assert.deepEqual(Object.keys(server.files), []);
  rest(A, B);
  assert.equal(texts(server.files.chat1.data), 'q a written while A deletes'); assert.equal(A.st.chats.length, 1);
});
test('a chat changed on one device after the other deleted it (delete not sent yet) is kept', () => {
  const { server, A, B } = setup();
  A.online = false; A.st.del.chat1 = R.deleteNote(A.chat('chat1')); A.st.chats = []; A.save();
  say(B, 'chat1', 'B goes on'); B.round(); A.online = true; rest(A, B);
  assert.equal(texts(server.files.chat1.data), 'q a B goes on'); assert.equal(A.st.chats.length, 1); assert.deepEqual(A.st.del, {});
});
test('an old copy of the storage comes back: nothing is deleted and nothing old is put over something new', () => {
  const { server, A, B } = setup();
  const old = JSON.parse(JSON.stringify(A.stored));
  A.st.chats.push(chat('chat2', ['new chat'])); say(A, 'chat1', 'newer message'); A.round();
  A.reload(old);                                                               // the page starts with the storage of before
  rest(A, B);
  assert.deepEqual(Object.keys(server.files).sort(), ['chat1', 'chat2']); assert.deepEqual(server.idx.deleted, {});
  assert.equal(texts(server.files.chat1.data), 'q a newer message'); assert.equal(A.st.chats.length, 2);
});
test('settings: a key, a skill and a memory added on one device survive a change of another setting elsewhere', () => {
  const { server, A, B } = setup();
  A.st.S = { ...A.st.S, keys: { openai: 'sk-1' }, skills: [{ id: 's1', name: 'My new skill', instructions: 'x' }], memory: { on: true, items: [{ id: 'm1', text: 'likes tea' }] } }; A.save(); A.round();
  B.st.S = { ...B.st.S, effort: 'high', spend: { days: { d1: { n: 2 } } } }; B.save(); rest(A, B);              // B had not pulled
  const S = server.blobs.settings.data;
  assert.equal(S.effort, 'high'); assert.equal(S.keys.openai, 'sk-1'); assert.equal(S.skills.length, 1); assert.equal(S.memory.items.length, 1); assert.equal(S.spend.days.d1.n, 2);
  assert.deepEqual(R.syncedView(A.st.S), S);
});
test('settings: two different instructions: the server keeps one, the other is kept aside and shown', () => {
  const { server, A, B } = setup();
  A.st.S = { ...A.st.S, system: 'Answer in Dutch.' }; A.save(); B.st.S = { ...B.st.S, system: 'Answer briefly.' }; B.save();
  A.round(); rest(B, A);
  const S = server.blobs.settings.data;
  assert.equal(S.system, 'Answer in Dutch.'); assert.deepEqual(S.asides.map(a => [a.key, a.value]), [['system', 'Answer briefly.']]);
});
test('the device that uploaded a chat does not download it again', () => {
  const { server, A } = setup();
  say(A, 'chat1', 'x'.repeat(5000)); A.round();
  const r = server.sync({ since: A.st.since - 3, dev: 'A' });
  // the server of Release 1 says same: 1 (3.3), the prototype's same: true
  assert.deepEqual(r.chats, [{ id: 'chat1', rev: server.idx.chats.chat1, same: ON_RULES ? 1 : true }]);
  const before = A.chat('chat1'); A.round(); assert.equal(A.chat('chat1'), before);          // the same object: nothing on screen has to be drawn again
});
test('a reply is being written while the chat changes elsewhere: nothing is skipped for good', () => {
  const { server, A, B } = setup();
  B.busy.add('chat1'); say(B, 'chat1', 'phone question');
  say(A, 'chat1', 'laptop question'); A.round(); B.round();                    // B is busy: the record waits
  assert.equal(B.chat('chat1')._behind, server.idx.chats.chat1);
  B.busy.delete('chat1'); say(B, 'chat1', 'phone answer'); rest(A, B);
  const all = Object.values(server.files).map(f => texts(f.data)).sort();
  assert.deepEqual(all, ['q a laptop question', 'q a phone question phone answer']);
});
test('a record that had to wait for a busy chat is merged when the chat is free again, also when nothing changed here', () => {
  const { server, A, B } = setup();
  B.busy.add('chat1');                                                         // a message is open for editing on B
  say(A, 'chat1', 'laptop question'); A.round(); B.round();
  assert.equal(texts(B.chat('chat1')), 'q a');
  B.busy.delete('chat1'); B.round();                                           // the edit is given up
  assert.equal(texts(B.chat('chat1')), 'q a laptop question'); assert.ok(B.verified);
});
test('a chat deleted here while the server held a version this device had not merged comes back', () => {
  const { server, A, B } = setup();
  B.busy.add('chat1'); say(A, 'chat1', 'laptop question'); A.round(); B.round();      // B knows of the newer version, has not merged it
  B.busy.delete('chat1'); B.st.del.chat1 = R.deleteNote(B.chat('chat1')); B.st.chats = []; B.save();
  rest(A, B);
  assert.equal(texts(server.files.chat1.data), 'q a laptop question'); assert.equal(B.st.chats.length, 1); assert.deepEqual(B.st.del, {});
});
test('a new chat is deleted before the answer to its first upload came: it is deleted on the server too', () => {
  const server = new Server(), A = new Device('A', server), B = new Device('B', server);
  let calls = 0; A.st.chats.push(chat('chat9', ['q'])); A.loseAck = () => ++calls === 2; A.only('push'); A.loseAck = () => false;   // the settings go up, then the chat: its answer is lost
  assert.deepEqual(Object.keys(server.files), ['chat9']); assert.ok(A.chat('chat9')._sent); assert.equal(A.chat('chat9')._rev, undefined);
  const note = R.deleteNote(A.chat('chat9')); if (note) A.st.del.chat9 = note; A.st.chats = []; A.save();
  rest(A, B);
  assert.deepEqual(Object.keys(server.files), []); assert.equal(A.st.chats.length, 0); assert.equal(B.st.chats.length, 0);
});

/* ---------------- the upgrade: the storage of the old page ---------------- */
const oldSig = c => R.legacyHash(JSON.stringify(c));
test('upgrade with a stored chat list that had stopped being written: nothing is deleted, the newer server copy stays', () => {
  // The review's case: the storage holds an old list, the old notes know newer versions and newer chats.
  const server = new Server(), other = new Device('other', server);
  other.st.chats.push(chat('old1', ['a', 'b', 'added later']), chat('new1', ['made after the storage was full'])); other.round();
  const stored = [chat('old1', ['a', 'b'])];
  const notes = { sig: { old1: oldSig(chat('old1', ['a', 'b', 'added later'])), new1: oldSig(chat('new1', ['made after the storage was full'])) } };
  const A = new Device('A', server); A.importLegacy(stored, notes); rest(A, other);
  assert.deepEqual(server.idx.deleted, {}); assert.deepEqual(Object.keys(server.files).sort(), ['new1', 'old1']);
  assert.equal(texts(server.files.old1.data), 'a b added later'); assert.equal(A.st.chats.length, 2);
});
test('upgrade with a change the old page had not sent yet: it is uploaded', () => {
  const server = new Server(), other = new Device('other', server);
  other.st.chats.push(chat('c1', ['a'])); other.round();
  const A = new Device('A', server);
  A.importLegacy([chat('c1', ['a', 'written offline'], { title: 'My name', updatedAt: 5 })], { sig: { c1: oldSig(chat('c1', ['a'])) } }); rest(A, other);
  assert.equal(texts(server.files.c1.data), 'a written offline'); assert.equal(other.chat('c1').title, 'My name'); assert.equal(Object.keys(server.files).length, 1);
});
test('upgrade of a device that had nothing unsent: it takes what changed on the server, without copies', () => {
  const server = new Server(), other = new Device('other', server);
  other.st.chats.push(chat('c1', ['a', 'b'], { title: 'Renamed elsewhere' })); other.round();
  const A = new Device('A', server);
  A.importLegacy([chat('c1', ['a'])], { sig: { c1: oldSig(chat('c1', ['a'])) } }); rest(A, other);
  assert.equal(A.chat('c1').title, 'Renamed elsewhere'); assert.equal(texts(A.chat('c1')), 'a b'); assert.equal(Object.keys(server.files).length, 1);
});
test('upgrade when both sides changed the chat and nothing is known: both versions are kept', () => {
  const server = new Server(), other = new Device('other', server);
  other.st.chats.push(chat('c1', ['a', 'server side'])); other.round();
  const A = new Device('A', server);
  A.importLegacy([chat('c1', ['a', 'this side'])], { sig: { c1: oldSig(chat('c1', ['a'])) } }); rest(A, other);
  assert.deepEqual(Object.values(server.files).map(f => texts(f.data)).sort(), ['a server side', 'a this side']);
});
test('upgrade: a chat deleted elsewhere is removed here when it was not changed here, and kept when it was', () => {
  const server = new Server(), other = new Device('other', server);
  other.st.chats.push(chat('c1', ['a']), chat('c2', ['b'])); other.round();
  for (const id of ['c1', 'c2']) { other.st.del[id] = R.deleteNote(other.chat(id)); } other.st.chats = []; other.save(); other.round();
  const A = new Device('A', server);
  A.importLegacy([chat('c1', ['a']), chat('c2', ['b', 'changed here'])], { sig: { c1: oldSig(chat('c1', ['a'])), c2: oldSig(chat('c2', ['b'])) } }); rest(A, other);
  assert.deepEqual(Object.keys(server.files), ['c2']); assert.equal(texts(server.files.c2.data), 'b changed here'); assert.equal(other.st.chats.length, 1);
});

/* ---------------- added after the first run of the prototype ---------------- */
test('a scheduled task writes its result while the chat is being answered here: one chat with both', () => {
  const { server, A, B } = setup();
  B.busy.add('chat1'); say(B, 'chat1', 'follow-up question');                 // the reply is still being written on B
  server.task('chat1', ['task prompt', 'task result'], 9); B.round();         // the record waits: the chat is busy
  B.busy.delete('chat1'); say(B, 'chat1', 'the reply'); rest(A, B);
  assert.deepEqual(Object.keys(server.files), ['chat1']);
  assert.equal(texts(server.files.chat1.data), 'q a task prompt task result follow-up question the reply');
  assert.equal(texts(A.chat('chat1')), 'q a task prompt task result follow-up question the reply');
});
test('a scheduled task writes its result and this device uploads without having pulled: nothing is overwritten', () => {
  const { server, A, B } = setup();
  server.task('chat1', ['task prompt', 'task result'], 9);
  say(A, 'chat1', 'a follow-up'); A.only('push'); rest(A, B);
  assert.equal(texts(server.files.chat1.data), 'q a task prompt task result a follow-up'); assert.equal(Object.keys(server.files).length, 1);
});
test('a task result against an edit of an earlier message: two chats, because the device did more than add', () => {
  const { server, A, B } = setup();
  server.task('chat1', ['task prompt', 'task result'], 9);
  const c = A.chat('chat1'); c.messages = [{ role: 'user', text: 'q, edited' }]; c.updatedAt++; A.save(); rest(A, B);
  assert.deepEqual(Object.values(server.files).map(f => texts(f.data)).sort(), ['q a task prompt task result', 'q, edited']);
});
test('cost counter: "Reset" on one device keeps what another device counted meanwhile, and only that', () => {
  const { server, A, B } = setup();
  A.st.S = { ...A.st.S, spend: { days: { d1: { k: { n: 5 } } }, budget: 10 } }; A.save(); rest(A, B);
  B.online = false; B.st.S = { ...B.st.S, spend: { days: { d1: { k: { n: 7 } } }, budget: 10 } }; B.save();       // two more replies, not sent yet
  A.st.S = { ...A.st.S, spend: { days: {}, budget: 10 } }; A.save(); A.round();                                    // Reset on A
  assert.deepEqual(server.blobs.settings.data.spend, { days: {}, budget: 10 });
  B.online = true; rest(A, B);
  assert.deepEqual(server.blobs.settings.data.spend, { days: { d1: { k: { n: 2 } } }, budget: 10 }); assert.deepEqual(A.st.S.spend.days, { d1: { k: { n: 2 } } });
});
test('cost counter: "Reset" here while the server holds counts this device had not seen: those stay', () => {
  const { server, A, B } = setup();
  A.st.S = { ...A.st.S, spend: { days: { d1: { k: { n: 5 } } } } }; A.save(); rest(A, B);
  B.st.S = { ...B.st.S, spend: { days: { d1: { k: { n: 7 } }, d2: { k: { n: 1 } } } } }; B.save(); B.round();
  A.st.S = { ...A.st.S, spend: { days: {} } }; A.save(); rest(A, B);                                               // A had not pulled
  assert.deepEqual(server.blobs.settings.data.spend.days, { d1: { k: { n: 2 } }, d2: { k: { n: 1 } } });
});

/* ---------------- storage that is full ---------------- */
const big = 'x'.repeat(30000);
const photo = name => ({ type: 'image', fileName: name, source: { type: 'base64', media_type: 'image/png', data: 'P' + name + big } });
const heavyChat = () => ({ id: 'h1', title: 'Photos', updatedAt: 5, messages: [
  { role: 'user', content: [photo('a.png'), { type: 'text', text: 'what is this?' }] },
  { role: 'assistant', content: [{ type: 'text', text: 'A cat.' }], images: [{ name: 'made.png', data: 'M' + big }], versions: [[{ role: 'assistant', content: [photo('old.png')] }]] },
  { role: 'user', content: [{ type: 'text', text: 'T' + big, fileName: 'log.txt' }] }] });
const synced = c => ({ ...c, _rev: 7, _f: R.fieldSigs(c) });
test('a slim copy holds nothing heavy, counts as unchanged, and gets everything back from the server copy', () => {
  const full = synced(heavyChat()), slim = R.slimChat(full);
  assert.ok(JSON.stringify(slim).length < 2000); assert.ok(slim._slim); assert.equal(R.isDirty(slim), false);
  const back = R.rehydrate(slim, R.wire(full));
  assert.equal(back.missing, 0); assert.deepEqual(R.wire(back.chat), R.wire(full)); assert.equal(R.isDirty(back.chat), false);
  assert.equal(R.slimChat(synced({ id: 'c', title: 't', messages: [{ role: 'user', content: [{ type: 'text', text: 'hi' }] }] }))._slim, undefined);
});
test('a slim copy that was changed here is dirty, and keeps its changes and its attachments when it is made whole', () => {
  const full = synced(heavyChat()), slim = R.slimChat(full);
  const edited = { ...slim, messages: [...slim.messages.slice(1), { role: 'user', content: [{ type: 'text', text: 'written offline' }] }] };   // the first message removed, one added
  assert.equal(R.isDirty(edited), true);
  const back = R.rehydrate(edited, R.wire(full));
  assert.equal(back.missing, 0); assert.equal(back.chat._slim, undefined);
  assert.deepEqual(back.chat.messages, [...full.messages.slice(1), { role: 'user', content: [{ type: 'text', text: 'written offline' }] }]);
  assert.equal(R.planPush([edited], {}, {}).held.slim.length, 1);          // never uploaded while slim
});
test('what another device removed cannot be put back: the stub becomes plain text and the chat is whole again', () => {
  const full = synced(heavyChat()), slim = R.slimChat(full), server = R.wire(full);
  server.messages = server.messages.slice(1);                                  // the message with a.png was removed elsewhere
  const back = R.rehydrate(slim, server);
  assert.equal(back.missing, 1); assert.equal(back.chat._slim, undefined);
  assert.match(back.chat.messages[0].content[0].text, /a\.png.*no longer on the server/); assert.equal(back.chat.messages[2].content[0].text, 'T' + big);
});
test('storage levels: everything, then without attachments, then without the oldest chats; never without what is unsent', () => {
  const small = i => synced({ id: 's' + i, title: 't', updatedAt: i, messages: [{ role: 'user', content: [{ type: 'text', text: 'm'.repeat(500) }] }] });
  const unsent = { id: 'u1', title: 'not on the server', updatedAt: 1, messages: [{ role: 'user', content: [photo('new.png')] }] };
  const snap = { v: 2, since: 9, chats: [synced(heavyChat()), ...[1, 2, 3, 4, 5, 6, 7, 8].map(small), unsent], del: { gone1: { base: 3 } } };
  const room = n => s => s.length <= n, len = JSON.stringify(snap).length;
  assert.equal(R.fitSnapshot(snap, room(len)).level, 'full');
  const slim = R.fitSnapshot(snap, room(len - 1));
  assert.equal(slim.level, 'slim'); assert.ok(slim.snap.chats[0]._slim); assert.deepEqual(slim.snap.chats.find(c => c.id === 'u1'), unsent);
  const part = R.fitSnapshot(snap, room(JSON.stringify(slim.snap).length - 1500));
  assert.equal(part.level, 'partial'); assert.equal(part.snap.partial, true); assert.ok(part.leftOut >= 2);
  assert.ok(!part.snap.chats.some(c => c.id === 's1')); assert.ok(part.snap.chats.some(c => c.id === 's8'));          // the oldest go first
  assert.deepEqual(part.snap.chats.find(c => c.id === 'u1'), unsent); assert.deepEqual(part.snap.del, snap.del);
  assert.equal(R.fitSnapshot(snap, room(1000)).level, 'frozen');                 // the unsent chat alone does not fit: nothing is written
});

test('settings: a value removed on one device and changed on the other stays', () => {
  const { server, A, B } = setup();
  A.st.S = { ...A.st.S, prices: 'x' }; A.save(); rest(A, B);
  const { prices, ...without } = A.st.S; A.st.S = without; A.save(); A.round();        // back to the built-in prices on A
  B.st.S = { ...B.st.S, prices: 'y' }; B.save(); rest(B, A);                           // B had not pulled
  assert.equal(server.blobs.settings.data.prices, 'y'); assert.equal(A.st.S.prices, 'y');
});

/* ---------------- two tabs of one browser ---------------- */
const twoTabs = () => { const server = new Server(), other = new Device('other', server), disk = new Disk(), T1 = new Tab('t1', 'C', server, disk), T2 = new Tab('t2', 'C', server, disk);
  T1.st.chats.push(chat('chat1', ['q', 'a'])); T1.save(); T1.round(); T2.reload(); T2.round(); other.round(); return { server, other, disk, T1, T2 }; };
test('two tabs without a connection each write something; the tab that saves last does not lose the other one\'s work', () => {
  const { server, other, disk, T1, T2 } = twoTabs();
  T1.online = T2.online = false;
  T1.st.chats.push(chat('new1', ['written in tab 1'])); say(T1, 'chat1', 'more in tab 1');           // say() saves
  T2.st.chats.push(chat('new2', ['written in tab 2'])); T2.save();                                    // tab 2 saves last: its snapshot knows nothing of tab 1's work
  assert.ok(!disk.snap.chats.some(c => c.id === 'new1'));
  const T3 = new Tab('t3', 'C', server, disk); T3.reload();                                         // both tabs were closed; the page is opened again
  assert.deepEqual(T3.st.chats.map(c => c.id).sort(), ['chat1', 'new1', 'new2']); assert.equal(texts(T3.chat('chat1')), 'q a more in tab 1');
  assert.deepEqual(disk.rescue, { t3: disk.rescue.t3 });                                              // the records of the closed tabs were taken over
  rest(T3, other);
  assert.deepEqual(Object.keys(server.files).sort(), ['chat1', 'new1', 'new2']); assert.equal(texts(server.files.chat1.data), 'q a more in tab 1');
});
test('two tabs change the same chat without a connection: both versions are kept, once each', () => {
  const { server, other, disk, T1, T2 } = twoTabs();
  T1.online = T2.online = false;
  say(T1, 'chat1', 'tab 1 goes on'); say(T2, 'chat1', 'tab 2 goes on');
  const T3 = new Tab('t3', 'C', server, disk); T3.reload(); rest(T3, other);
  assert.deepEqual(Object.values(server.files).map(f => texts(f.data)).sort(), ['q a tab 1 goes on', 'q a tab 2 goes on']);
  const T4 = new Tab('t4', 'C', server, disk); T4.reload(); rest(T4, T3, other);                    // opening it again makes no further copies
  assert.equal(Object.keys(server.files).length, 2); assert.equal(other.st.chats.length, 2);
});
test('one tab deletes a chat, another tab changed it: the chat stays', () => {
  const { server, other, disk, T1, T2 } = twoTabs();
  T1.online = T2.online = false;
  say(T2, 'chat1', 'tab 2 goes on');
  T1.st.del.chat1 = R.deleteNote(T1.chat('chat1')); T1.st.chats = []; T1.save();                      // tab 1 deletes it, and saves last
  const T3 = new Tab('t3', 'C', server, disk); T3.reload(); rest(T3, other);
  assert.equal(texts(server.files.chat1.data), 'q a tab 2 goes on'); assert.deepEqual(T3.st.del, {});
});
test('one tab deletes a chat that no tab changed: it is deleted, also when another tab saves after it', () => {
  const { server, other, disk, T1, T2 } = twoTabs();
  T1.online = T2.online = false;
  T1.st.del.chat1 = R.deleteNote(T1.chat('chat1')); T1.st.chats = []; T1.save();
  T2.chat('chat1'); T2.st.chats.push(chat('new2', ['x'])); T2.save();                                 // tab 2 still shows chat1 and saves last
  const T3 = new Tab('t3', 'C', server, disk); T3.reload(); rest(T3, other);
  assert.deepEqual(Object.keys(server.files), ['new2']); assert.equal(other.st.chats.length, 1);
});
test('two tabs change different settings without a connection: both changes are kept', () => {
  const { server, other, disk, T1, T2 } = twoTabs();
  T1.online = T2.online = false;
  T1.st.S = { ...T1.st.S, skills: [{ id: 's1', name: 'From tab 1', instructions: 'x' }] }; T1.save();
  T2.st.S = { ...T2.st.S, effort: 'high' }; T2.save();
  const T3 = new Tab('t3', 'C', server, disk); T3.reload(); rest(T3, other);
  assert.equal(server.blobs.settings.data.effort, 'high'); assert.deepEqual(server.blobs.settings.data.skills.map(x => x.name), ['From tab 1']);
});
test('two open tabs both upload what they hold: the second upload is refused, compared and found equal', () => {
  const { server, other, disk, T1, T2 } = twoTabs();
  say(T1, 'chat1', 'more'); T2.reload();                                                        // tab 2 is opened and takes tab 1's unsent message over
  assert.equal(texts(T2.chat('chat1')), 'q a more');
  T2.round(); T1.round(); rest(T1, T2, other);
  assert.equal(Object.keys(server.files).length, 1); assert.equal(texts(server.files.chat1.data), 'q a more'); assert.ok(T1.verified && T2.verified);
});

test('a tab is closed with work that was not sent; a tab that stays open takes it over and sends it', () => {
  const { server, other, disk, T1, T2 } = twoTabs();
  T1.online = false; say(T1, 'chat1', 'typed in tab 1, never sent'); T1.st.chats.push(chat('new1', ['also tab 1'])); T1.save();
  T2.st.chats.push(chat('new2', ['tab 2'])); T2.save();                                               // tab 2 replaces the stored snapshot; tab 1 is closed here
  T2.takeOver(); assert.deepEqual(Object.keys(disk.rescue), ['t2']);
  rest(T2, other);
  assert.equal(texts(server.files.chat1.data), 'q a typed in tab 1, never sent'); assert.deepEqual(Object.keys(server.files).sort(), ['chat1', 'new1', 'new2']); assert.deepEqual(disk.rescue, {});
});
test('a record of another tab that names a chat a reply is being written into waits', () => {
  const { server, other, disk, T1, T2 } = twoTabs();
  T1.online = false; say(T1, 'chat1', 'tab 1');
  T2.busy.add('chat1'); T2.takeOver(); assert.ok(disk.rescue.t1); assert.equal(texts(T2.chat('chat1')), 'q a');
  T2.busy.clear(); T2.takeOver(); assert.ok(!disk.rescue.t1); assert.equal(texts(T2.chat('chat1')), 'q a tab 1');
});
test('the stored snapshot holds a newer copy from the server than the one a closed tab had changed: the server decides, nothing is lost', () => {
  const { server, other, disk, T1, T2 } = twoTabs();
  T1.online = false; say(T1, 'chat1', 'tab 1, on the old copy');
  say(other, 'chat1', 'other device'); other.round(); T2.round(); T2.save();                          // tab 2 holds the newer copy, unchanged
  const T3 = new Tab('t3', 'C', server, disk); T3.reload(); rest(T3, other);
  assert.deepEqual(Object.values(server.files).map(f => texts(f.data)).sort(), ['q a other device', 'q a tab 1, on the old copy']);
});

test('two open tabs change the same chat without a connection and take over each other\'s records: two versions, not three', () => {
  const { server, other, disk, T1, T2 } = twoTabs();
  T1.online = T2.online = false;
  say(T1, 'chat1', 'tab 1 goes on'); say(T2, 'chat1', 'tab 2 goes on');
  T2.takeOver(); T1.save(); T1.takeOver(); T2.takeOver();                                             // each folds the other's record, in turn
  T1.online = T2.online = true; rest(T1, T2, other);
  assert.deepEqual(Object.values(server.files).map(f => texts(f.data)).sort(), ['q a tab 1 goes on', 'q a tab 2 goes on']);
  assert.equal(other.st.chats.length, 2); assert.equal(T1.st.chats.length, 2); assert.equal(T2.st.chats.length, 2);
});
test('the storage is full, so only the record of what is unsent is still written; an earlier message is edited; after a reload there is one chat, the edited one', () => {
  const { server, other, disk, T1 } = twoTabs();
  T1.online = false; say(T1, 'chat1', 'first try');                                                   // snapshot and record written
  const c = T1.chat('chat1'); c.messages = [c.messages[0], { role: 'user', text: 'a, edited' }, { role: 'user', text: 'second try' }]; c.updatedAt++;
  T1.save(false);                                                                                     // the snapshot no longer fits: the record only
  assert.equal(texts(disk.snap.chats[0]), 'q a first try');
  const T3 = new Tab('t3', 'C', server, disk); T3.reload(); rest(T3, other);
  assert.deepEqual(Object.values(server.files).map(f => texts(f.data)), ['q a, edited second try']); assert.equal(other.st.chats.length, 1);
});

test('a chat that only waits to be sent again in the account\'s current form is on the server: not in the record of what is unsent, and it may be kept slim', () => {
  const again = { ...synced(heavyChat()), _send: 'form' }, back = { ...synced({ ...heavyChat(), id: 'h2' }), _send: 'back' };
  assert.ok(R.isDirty(again) && !R.isUnsent(again)); assert.ok(R.isDirty(back) && R.isUnsent(back));
  assert.ok(R.isUnsent({ ...again, title: 'renamed here' }));                                        // changed as well: unsent
  const st = { chats: [again, back], del: {}, S: {}, base: { rev: 1, data: {} } };
  assert.deepEqual(R.unsentOf(st).chats.map(c => c.id), ['h2']);
  const fit = R.fitSnapshot({ v: 2, chats: [again, back], del: {} }, s => s.length < 150000);
  assert.equal(fit.level, 'slim'); assert.ok(fit.snap.chats[0]._slim); assert.equal(fit.snap.chats[1]._slim, undefined);
});

test('the storage is full and a chat with unsent changes is deleted: after a reload it stays deleted, here and on the server', () => {
  const { server, other, disk, T1 } = twoTabs();
  T1.online = false; say(T1, 'chat1', 'unsent');                                                       // snapshot and record hold the changed chat
  T1.st.del.chat1 = R.deleteNote(T1.chat('chat1')); T1.st.chats = []; T1.save(false);                 // then it is deleted; only the record can still be written
  assert.equal(disk.snap.chats.length, 1);
  const T3 = new Tab('t3', 'C', server, disk); T3.reload(); assert.equal(T3.st.chats.length, 0); rest(T3, other);
  assert.deepEqual(Object.keys(server.files), []); assert.equal(other.st.chats.length, 0);
});
