'use strict';
// The pull of Release 1 (P1, the page on today's routes): what the start check does with the content-free list, what a
// record of a pull does here, where the cursor goes, what a tombstone does, how an old page's proposals are taken,
// and what a delete here writes into the notes (web/app/core/sync-rules.js: p1Start, p1Incoming, p1Cursor,
// p1Tombstone, p1Legacy, p1Delete; SYNC-DESIGN 4.1, 5.4's planLegacy and 5.12), checked without a browser.
//   node --test test/unit/sync-p1.test.js
// meta is the notes sync.v1: today's {since, sig, set, proj} and P1's {pv, rev, del, setRev, projRev, boot, stale,
// legacyDone}. sig[id] is today's signature, legacyHash(lockTag + JSON(chat)), of the copy last synced. The rules
// behind H1 (a delete is never inferred), H2 (notes marked stale are not trusted) and H7 (the cursor is the server's),
// which the engine wires later (E1, E4, E5), and the findings named next to a case (fix/SYNC.md).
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
const chat = (id, texts, extra = {}) => ({ id, title: 'Trip', pinned: false, createdAt: 1, updatedAt: 1,
  messages: texts.map((t, i) => typeof t === 'string' ? msg(i % 2 ? 'assistant' : 'user', t) : t), ...extra });
// Today's signature of a chat (the notes' sig): the lock tag (the lock's salt, '' without one) and the chat's JSON.
const sig = (r, c, tag = '') => r.legacyHash(tag + JSON.stringify(c));
const holds = (x, text) => JSON.stringify(x === undefined ? null : x).includes(text);
// The notes of a P1 page that synced the chats given (each at the revision given), at cursor since.
const notes = (r, since, synced, extra = {}) => ({ since, pv: 1, boot: 'b1', set: 'S', proj: 'P', setRev: 0, projRev: 0, del: {},
  sig: Object.fromEntries(synced.map(([c]) => [c.id, sig(r, c)])), rev: Object.fromEntries(synced.map(([c, rev]) => [c.id, rev])), ...extra });
const list = (chats, extra = {}) => ({ chats, deleted: [], settings: 0, projects: 0, boot: 'b1', ...extra });
const start = (r, meta, local, l, ctx) => r.p1Start(frozen(copy(meta)), frozen(copy(local)), frozen(copy(l)), ctx && frozen(ctx));

/* ================= p1Start: the start check (5.12), one test per row ================= */

test('p1Start row 1: the list\'s revision is below this device\'s: the server went back, so the chat counts as changed here on the list\'s revision', async () => {
  const r = await rules();
  const a = chat('a', ['q', 'written after the backup']), b = chat('b', ['q']);
  const meta = notes(r, 1002, [[a, 1002], [b, 900]]);
  // a: live at 1001 on the list, below 1002; b: deleted at 800 on the list (a restore from before it was deleted again)
  const out = start(r, meta, [a, b], list([['a', 1001]], { deleted: [['b', 800]] }));
  is(Object.prototype.hasOwnProperty.call(out.meta.sig, 'a'), false, 'a counts as changed here: it goes up again');
  is(out.meta.rev.a, 1001, 'on the revision the server holds now');
  is(Object.prototype.hasOwnProperty.call(out.meta.sig, 'b'), false);
  is(out.meta.rev.b, 800, 'a deleted one goes up on its tombstone\'s revision, which brings it back');
  same(out.fetchIds, [], 'nothing to fetch: the copy here is the newer one');
});

test('p1Start row 1: a chat this device had synced that is in neither list: the server lost it, it counts as changed here on revision 0', async () => {
  const r = await rules();
  const a = chat('a', ['q', 'a']), old = chat('t', ['from today\'s page']);
  const meta = notes(r, 50, [[a, 40]]);
  const out = start(r, meta, [a], list([]));
  is(out.meta.sig.a, undefined); is(out.meta.rev.a, 0);
  same(out.fetchIds, []);
  // Today's notes know no revisions: a chat with a signature that the server does not hold is lost there too.
  const today = { since: 50, sig: { t: sig(r, old) }, set: '', proj: '' };
  const out2 = start(r, today, [old], list([]));
  is(out2.meta.sig.t, undefined, 'it goes up again'); is(out2.meta.rev.t, 0);
  // Run again on its own result: nothing moves (rev 0 stays, nothing is fetched).
  const again = start(r, out.meta, [a], list([]));
  same(again.meta.rev, { a: 0 }); same(again.fetchIds, []);
});

test('p1Start row 2: the copy is what was last synced: its revision is the list\'s when that is at most since; above since it has no base yet', async () => {
  const r = await rules();
  const a = chat('a', ['q', 'a']), b = chat('b', ['q', 'b']);
  // Today's notes: no revisions yet (no pv).
  const today = { since: 100, sig: { a: sig(r, a), b: sig(r, b) }, set: '', proj: '' };
  const out = start(r, today, [a, b], list([['a', 90], ['b', 150]]));
  is(out.meta.rev.a, 90, 'a: the list\'s revision, at most since, is this copy\'s base');
  is(Object.prototype.hasOwnProperty.call(out.meta.rev, 'b'), false, 'b: the server has a newer copy, which the pull brings');
  is(out.meta.sig.a, sig(r, a)); is(out.meta.sig.b, sig(r, b), 'the signatures stay: neither counts as changed here');
  same(out.fetchIds, []);
  // A P1 page's own revision stays when the list's is above since (the probes' case b: the pull's descends decides).
  const p1 = notes(r, 1002, [[a, 1002]]);
  is(start(r, p1, [a], list([['a', 101010]])).meta.rev.a, 1002);
});

test('p1Start row 2: an unchanged copy of a chat the list shows deleted at most since is fetched, so that its tombstone is applied (p1Tombstone)', async () => {
  const r = await rules();
  const a = chat('a', ['q']);
  const meta = notes(r, 100, [[a, 60]]);
  const out = start(r, meta, [a], list([], { deleted: [['a', 70]] }));
  same(out.fetchIds, ['a'], 'ids= answers a deleted chat with its tombstone');
  is(out.meta.sig.a, sig(r, a)); is(out.meta.rev.a, 60, 'nothing else changes');
  // Above since the pull brings the tombstone: no fetch.
  same(start(r, meta, [a], list([], { deleted: [['a', 120]] })).fetchIds, []);
});

test('p1Start row 3: a copy whose signature differs or is missing is fetched and merged without a base; nothing is inferred from it', async () => {
  const r = await rules();
  const frozenCopy = chat('old1', ['a', 'b', 'old answer']), newer = chat('old1', ['a', 'b REWRITTEN', 'new answer']);
  const slim = chat('s', ['q'], { _slim: true }), changed = chat('c', ['q', 'edited here']), unsigned = chat('u', ['q']);
  // A frozen store (probe-A case 1): the notes describe the newer copy the server holds, the copy here is older.
  const meta = { since: 7, sig: { old1: sig(r, newer), s: sig(r, chat('s', ['q'])), c: sig(r, chat('c', ['q'])) }, set: '', proj: '' };
  const out = start(r, meta, [frozenCopy, slim, changed, unsigned], list([['old1', 7], ['s', 5], ['c', 6], ['u', 3]]));
  same(out.fetchIds, ['old1', 's', 'c', 'u'], 'each is fetched: a stale copy, a shortened one, one changed here, one never signed');
  same(out.meta.sig, meta.sig, 'the signatures stay as they were');
  same(out.meta.rev, {}, 'no base is taken from notes that do not describe the copy here');
  // A chat that is on no list and was never synced is new here: nothing to fetch, it goes up on revision 0.
  same(start(r, { since: 7, sig: {}, set: '', proj: '' }, [unsigned], list([])).fetchIds, []);
});

test('p1Start row 4: a live chat that is not here, not deleted here and at most since is fetched: absence never means deleted (H1)', async () => {
  const r = await rules();
  const here = chat('h', ['q']), lost = chat('lost', ['q', 'a']);
  // The store lost 'lost' (it stopped saving); its signature is still in the notes. 'gone' was deleted here.
  const meta = notes(r, 100, [[here, 10], [lost, 20]], { del: { gone: 30 } });
  const out = start(r, meta, [here], list([['h', 10], ['lost', 20], ['gone', 30], ['newer', 150]]));
  same(out.fetchIds, ['lost'], 'it comes back; the one deleted here does not, and the pull brings the one above since');
  is(out.meta.sig.lost, sig(r, lost)); is(out.meta.rev.lost, 20);
  same(out.meta.del, { gone: 30 }, 'nothing is turned into a delete, and no delete is dropped');
});

test('p1Start row 5: settings or projects below setRev or projRev count as changed here, on the list\'s revision', async () => {
  const r = await rules();
  const meta = notes(r, 500, [], { set: 'S', proj: 'P', setRev: 400, projRev: 300 });
  const out = start(r, meta, [], list([], { settings: 350, projects: 300 }));
  is(out.meta.set, '', 'the settings go up again'); is(out.meta.setRev, 350);
  is(out.meta.proj, 'P', 'the projects are where they were'); is(out.meta.projRev, 300);
  const lost = start(r, meta, [], list([], { settings: 0, projects: 0 }));
  is(lost.meta.set, ''); is(lost.meta.setRev, 0); is(lost.meta.proj, ''); is(lost.meta.projRev, 0);
  // Today's notes have no setRev: nothing to compare, nothing changes.
  const today = start(r, { since: 5, sig: {}, set: 'S', proj: 'P' }, [], list([], { settings: 3, projects: 2 }));
  is(today.meta.set, 'S'); is(today.meta.proj, 'P'); is(today.meta.setRev, undefined);
});

test('p1Start row 6: always pv 1, the boot of the answer, and the stale mark removed; the rest of the notes is kept', async () => {
  const r = await rules();
  const meta = { since: 5, sig: {}, set: 'S', proj: 'P', stale: { at: 3 }, lockSeen: 'salt', legacyDone: ['p1'], held: { x: 'too-big' } };
  const out = start(r, meta, [], list([], { boot: 'b7' }));
  is(out.meta.pv, 1); is(out.meta.boot, 'b7'); is('stale' in out.meta, false);
  is(out.meta.since, 5, 'the cursor stays: it is the server\'s (H7)');
  is(out.meta.lockSeen, 'salt'); same(out.meta.legacyDone, ['p1']); same(out.meta.held, { x: 'too-big' }); is(out.meta.set, 'S'); is(out.meta.proj, 'P');
  same(out.meta.rev, {}); same(out.meta.del, {});
});

test('p1Start on a new boot sends back what the server lost', async () => {
  const r = await rules();
  // The API restarted from a backup (a new boot): it holds 'kept' as this device does, 'back' at an older revision,
  // and 'lost' not at all. A chat in the backup that this device no longer has comes back.
  const kept = chat('kept', ['q']), back = chat('back', ['q', 'acknowledged after the backup']), lost = chat('lost', ['q', 'new after the backup']);
  const meta = notes(r, 2000, [[kept, 1000], [back, 1500], [lost, 1800]]);
  const out = start(r, meta, [kept, back, lost], list([['kept', 1000], ['back', 1400], ['other', 900]], { boot: 'b2' }));
  is(out.meta.boot, 'b2');
  is(out.meta.sig.kept, sig(r, kept)); is(out.meta.rev.kept, 1000);
  is(out.meta.sig.back, undefined); is(out.meta.rev.back, 1400);
  is(out.meta.sig.lost, undefined); is(out.meta.rev.lost, 0);
  same(out.fetchIds, ['other']);
});

test('p1Start leaves a private chat and a chat deleted here alone', async () => {
  const r = await rules();
  const priv = chat('p', ['secret'], { private: true }), left = chat('d', ['q']);
  // Whatever the notes or the list say of them (a private chat never reaches the server; the delete here stands).
  const meta = notes(r, 100, [], { del: { d: 40 }, sig: { p: 'older', d: 'older' }, rev: { p: 50 } });
  const out = start(r, meta, [priv, left], list([['d', 40], ['p', 30]]));
  same(out.fetchIds, []); same(out.meta.rev, { p: 50 }); same(out.meta.sig, { p: 'older', d: 'older' }); same(out.meta.del, { d: 40 });
  same(start(r, { ...meta, rev: {} }, [priv], list([['p', 30]])).fetchIds, [], 'not fetched either');
});

test('p1Start reads the lock tag from ctx; without one it is \'\' (the probes pass none)', async () => {
  const r = await rules();
  const a = chat('a', ['q']);
  const meta = { since: 100, sig: { a: sig(r, a, 'salt1') }, set: '', proj: '' };
  is(start(r, meta, [a], list([['a', 90]]), { lockTag: 'salt1' }).meta.rev.a, 90, 'the copy is the one last synced under the lock');
  same(start(r, meta, [a], list([['a', 90]])).fetchIds, ['a'], 'without the tag the signature differs');
});

/* ================= p1Incoming: a record of a pull or of ids= (5.12), one test per row ================= */

const inc = (r, local, rec, ctx) => r.p1Incoming(local === undefined ? undefined : frozen(copy(local)), frozen(copy(rec)), frozen({ lockTag: '', ...ctx }));

test('p1Incoming row 1: a busy chat is skipped (task-result-lost-while-chat-answers, editor-edits-lost-after-sync)', async () => {
  const r = await rules();
  const here = chat('c', ['q', msg('assistant', '', { pending: true })]), theirs = chat('c', ['q', 'a', 'task result']);
  same(inc(r, here, { id: 'c', rev: 9, hist: [[9, 'w']], data: theirs }, { busy: true }), { action: 'skip' });
  same(inc(r, here, { id: 'c', rev: 9, same: 1 }, { busy: id => id === 'c' }), { action: 'skip' }, 'busy may be asked per id');
  is(inc(r, here, { id: 'c', rev: 9, hist: [], data: theirs }, { busy: id => id === 'x' }).action !== 'skip', true);
});

test('p1Incoming row 2: this tab\'s own write comes back as same: own, nothing taken (own-push-echo)', async () => {
  const r = await rules();
  same(inc(r, chat('c', ['q']), { id: 'c', rev: 12, same: 1 }, { sig: 'x', rev: 10 }), { action: 'own' });
  same(inc(r, undefined, { id: 'c', rev: 12, same: 1 }, {}), { action: 'own' });
});

test('p1Incoming row 3: no copy here: take, as it travels (no pending), with its signature', async () => {
  const r = await rules();
  const theirs = chat('c', ['q', msg('assistant', 'a', { pending: true })], { _slim: true });
  const out = inc(r, undefined, { id: 'c', rev: 3, hist: [[3, 'w']], data: theirs }, {});
  is(out.action, 'take');
  same(out.chat, chat('c', ['q', 'a']));
  is(out.sig, sig(r, out.chat));
});

test('p1Incoming row 4: the copy here and the server\'s give the same signature: same, nothing replaced (sync-echo-redraw)', async () => {
  const r = await rules();
  const here = chat('c', ['q', 'a']);
  same(inc(r, here, { id: 'c', rev: 5, hist: [[5, 'w']], data: here }, { sig: 'older', rev: 2, forced: true }), { action: 'same', sig: sig(r, here) });
  // under a lock the signature carries the lock's salt
  same(inc(r, here, { id: 'c', rev: 5, hist: [], data: here }, { lockTag: 'salt' }), { action: 'same', sig: sig(r, here, 'salt') });
});

test('p1Incoming row 5: unchanged here, not shortened, not forced, and the server\'s copy grew from this one: take', async () => {
  const r = await rules();
  const here = chat('c', ['q', 'a']), theirs = chat('c', ['q', 'a', 'q2', 'a2'], { title: 'Rome' });
  const ctx = { sig: sig(r, here), rev: 5 };
  const out = inc(r, here, { id: 'c', rev: 8, hist: [[5, 'w1'], [8, 'w2']], data: theirs }, ctx);
  is(out.action, 'take'); same(out.chat, theirs); is(out.sig, sig(r, theirs));
  // No revision known (today's notes): descends from 0, take.
  is(inc(r, here, { id: 'c', rev: 8, hist: [[8, 'w2']], data: theirs }, { sig: sig(r, here) }).action, 'take');
  // The server's own record of this revision (r === rec.rev) is taken too.
  is(inc(r, here, { id: 'c', rev: 5, hist: [[5, 'w1']], data: theirs }, ctx).action, 'take');
});

test('p1Incoming row 6: changed here, shortened, forced, or not grown from this copy: merged without a base, the result changed here', async () => {
  const r = await rules();
  const base = chat('c', ['q', 'a']);
  const mine = chat('c', ['q', 'a', 'written by A after the backup']), theirs = chat('c', ['q', 'a', 'written by B after the restore']);
  // changed here (the notes' signature is of the base), although the server's copy grew from this device's revision:
  // versions, nothing lost (chat-overwrite-two-devices)
  const grown = { id: 'c', rev: 9, hist: [[5, 'w1'], [9, 'w2']], data: theirs };
  const changed = inc(r, mine, grown, { sig: sig(r, base), rev: 5, now: 7, dev: 'd1' });
  is(changed.action, 'merge'); is(changed.changed, true); is(changed.kept, true); is(changed.sig, undefined, 'it stays changed here: no signature');
  assert.ok(holds(changed.chat, 'written by A after the backup') && holds(changed.chat, 'written by B after the restore'));
  // forced: merged even when the notes say unchanged and the server's copy grew from this one
  is(inc(r, base, grown, { sig: sig(r, base), rev: 5 }).action, 'take', 'not forced: row 5');
  const forced = inc(r, base, grown, { sig: sig(r, base), rev: 5, forced: true });
  is(forced.action, 'merge'); is(forced.changed, false, 'nothing of here was lost: the server\'s copy, synced'); is(forced.sig, sig(r, theirs));
  // unchanged here, but the server's copy did not grow from this one (probe-C case b: 1002 is not in its history)
  const restored = inc(r, mine, { id: 'c', rev: 101010, hist: [[1001, 'w0'], [101010, 'wB']], data: theirs }, { sig: sig(r, mine), rev: 1002 });
  is(restored.action, 'merge');
  assert.ok(holds(restored.chat, 'written by A after the backup') && holds(restored.chat, 'written by B after the restore'));
  // forced (p1Start asked for it): merged even when the notes say unchanged
  is(inc(r, base, { id: 'c', rev: 9, hist: [[9, 'w']], data: mine }, { sig: sig(r, base), rev: 5, forced: true }).action, 'merge');
  // a renamed chat: theirs stands, mine aside (probe-A case 2)
  const renamed = inc(r, chat('c', ['q'], { title: 'Trip' }), { id: 'c', rev: 9, hist: [], data: chat('c', ['q'], { title: 'Rome in May' }) }, { forced: true, now: 7, dev: 'd1' });
  is(renamed.chat.title, 'Rome in May'); assert.ok(holds(renamed.chat.asides, 'Trip')); same(renamed.asides.map(a => a.value), ['Trip']);
});

test('p1Incoming row 6: a shortened copy is given its attachments back first (slim-copy-overwrites-edits); a result that is the server\'s copy is synced', async () => {
  const r = await rules();
  const pic = { type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'AAAA' }, fileName: 'cat.png' };
  const full = chat('c', [{ role: 'user', content: [pic, { type: 'text', text: 'what is this' }] }, 'a cat']);
  const slim = { ...copy(full), _slim: true };
  slim.messages[0].content[0] = { type: 'text', text: '[cat.png was removed to save space]', dropped: true, fileName: 'cat.png' };
  // only shortened, nothing written here: the result is the server's copy, marked synced
  const back = inc(r, slim, { id: 'c', rev: 9, hist: [[9, 'w']], data: full }, { sig: sig(r, full), rev: 9 });
  is(back.action, 'merge'); is(back.changed, false); same(back.chat, full); is(back.sig, sig(r, full)); is(back.kept, false);
  // a shortened copy is never taken over whole by row 5, even when the notes were taken of it
  is(inc(r, slim, { id: 'c', rev: 9, hist: [[9, 'w']], data: full }, { sig: sig(r, slim), rev: 9 }).action, 'merge');
  // written on the shortened copy: kept, and the attachment is back
  const edited = { ...copy(slim), messages: [...copy(slim).messages, msg('user', 'and this one?')] };
  const out = inc(r, edited, { id: 'c', rev: 9, hist: [[9, 'w']], data: full }, { sig: sig(r, full), rev: 9 });
  is(out.action, 'merge'); is(out.changed, true);
  assert.ok(holds(out.chat, 'and this one?')); assert.ok(holds(out.chat.messages[0], 'AAAA'), 'the attachment came back');
  is('_slim' in out.chat, false);
});

test('p1Incoming: a chat deleted here (ctx.del) is not taken back from a pull; its own write moves the delete\'s base', async () => {
  const r = await rules();
  const theirs = chat('c', ['q', 'a']);
  // the cursor stayed below (a busy chat was skipped): the deleted chat comes again; the push's delete decides
  same(inc(r, undefined, { id: 'c', rev: 12, hist: [[12, 'w']], data: theirs }, { del: 12 }), { action: 'deleted' });
  same(inc(r, undefined, { id: 'c', rev: 15, hist: [[12, 'w'], [15, 'x']], data: theirs }, { del: 12 }), { action: 'deleted' },
    'changed elsewhere after the delete: the delete\'s conflict brings it back, with its notice (p1AfterPush)');
  // this tab wrote it (answer lost), then the person deleted it: the delete is of that write
  same(inc(r, undefined, { id: 'c', rev: 12, same: 1 }, { del: 10 }), { action: 'own', del: 12 });
  // busy still comes first
  same(inc(r, undefined, { id: 'c', rev: 12, hist: [], data: theirs }, { del: 12, busy: true }), { action: 'skip' });
});

test('p1Incoming: a record without a readable chat is unreadable; nothing is taken', async () => {
  const r = await rules();
  same(inc(r, chat('c', ['q']), { id: 'c', rev: 3, hist: [], data: { id: 'c', updatedAt: 1, enc: 'sealed' } }, {}), { action: 'unreadable' });
  same(inc(r, undefined, { id: 'c', rev: 3, hist: [] }, {}), { action: 'unreadable' });
  same(inc(r, undefined, { id: 'c', rev: 3, hist: [], data: chat('other', ['q']) }, {}), { action: 'unreadable' }, 'not this id');
});

/* ================= p1Cursor (5.12) ================= */

test('p1Cursor: nothing skipped: the page\'s now', async () => {
  const r = await rules();
  is(r.p1Cursor(frozen({ now: 120 }), frozen([])), 120);
  is(r.p1Cursor(frozen({ now: 120 })), 120);
});

test('p1Cursor stays below a skipped chat', async () => {
  const r = await rules();
  is(r.p1Cursor(frozen({ now: 120 }), frozen([110])), 109, 'the skipped chat comes again in the next pull');
  is(r.p1Cursor(frozen({ now: 120 }), frozen([[ 'a', 115 ], { id: 'b', rev: 104 }, 118])), 103, 'below the lowest');
  is(r.p1Cursor(frozen({ now: 100 }), frozen([150])), 100, 'never above the page\'s now');
});

/* ================= p1Tombstone (5.12), one test per row ================= */

test('p1Tombstone row 1: deleted here too: the delete is done on both sides', async () => {
  const r = await rules();
  same(r.p1Tombstone(undefined, frozen(['c', 20]), frozen({ del: { c: 12 }, sig: {}, rev: { c: 12 } })), { action: 'both' });
  same(r.p1Tombstone(frozen(chat('c', ['q'])), frozen(['c', 20]), frozen({ del: { c: 12 }, sig: {}, rev: {} })), { action: 'both' }, 'a copy left here goes too');
});

test('p1Tombstone row 2: a copy unchanged here is removed', async () => {
  const r = await rules();
  const c = chat('c', ['q']);
  same(r.p1Tombstone(frozen(copy(c)), frozen(['c', 20]), frozen({ del: {}, sig: { c: sig(r, c, 'salt') }, rev: { c: 10 } }), frozen({ lockTag: 'salt' })), { action: 'remove' });
});

test('p1Tombstone row 3: a copy changed here is kept on the tombstone\'s revision, with its notice', async () => {
  const r = await rules();
  const c = chat('c', ['q']), edited = chat('c', ['q', 'written here']);
  same(r.p1Tombstone(frozen(edited), frozen(['c', 20]), frozen({ del: {}, sig: { c: sig(r, c) }, rev: { c: 10 } })),
    { action: 'keep', rev: 20, notice: { code: 'kept-deleted-elsewhere', id: 'c' } });
  is(r.p1Tombstone(frozen(edited), frozen(['c', 20]), frozen({ sig: {} })).action, 'keep', 'never synced: changed here');
});

test('p1Tombstone row 4: no copy here: nothing', async () => {
  const r = await rules();
  same(r.p1Tombstone(undefined, frozen(['c', 20]), frozen({ del: {}, sig: {}, rev: {} })), { action: 'none' });
});

/* ================= p1Legacy: an old page's proposals (5.4's planLegacy with P1's notes) ================= */

const item = (pid, kind, id, data, extra = {}) => ({ pid, kind, id, by: 'p0:aaaa', at: 50, k: '', data, ...extra });
const leg = (r, items, local, meta, ctx) => r.p1Legacy(frozen(copy(items)), frozen(copy(local)), frozen(copy(meta)), frozen({ lockTag: '', now: 70, dev: 'd1', ...ctx }));
const P = n => '00017660000000' + String(n).padStart(2, '0') + '-000000';

test('p1Legacy: a chat sealed with another passphrase waits, and so does what comes after it for that chat', async () => {
  const r = await rules();
  const here = chat('c', ['q']);
  const out = leg(r, [item(P(1), 'chat', 'c', chat('c', ['q', 'x']), { k: 'old-salt' }), item(P(2), 'chat', 'c', chat('c', ['q', 'y']))],
    { chats: [here] }, notes(r, 100, [[here, 10]]), { lockTag: 'new-salt' });
  same(out.changed, []); same(out.done, []); same(out.carried, []); same(out.waiting, [P(1), P(2)]);
  // A sealed chat the engine could not open waits too.
  same(leg(r, [item(P(3), 'chat', 'c', { id: 'c', updatedAt: 2, enc: 'x' }, { k: 'salt' })], { chats: [here] }, notes(r, 100, [[here, 10]]), { lockTag: 'salt' }).waiting, [P(3)]);
});

test('p1Legacy: a shortened copy here is fetched first; the proposal waits for the next run', async () => {
  const r = await rules();
  const slim = chat('c', ['q'], { _slim: true }), other = chat('o', ['q']);
  const out = leg(r, [item(P(1), 'chat', 'c', chat('c', ['q', 'x'])), item(P(2), 'chat', 'o', chat('o', ['q', 'y']))],
    { chats: [slim, other] }, notes(r, 100, [[other, 10]]), { fetchIds: ['o'] });
  same(out.fetchIds, ['c']);
  same(out.changed, [], 'o is on the round\'s fetch list already: it waits as well');
  same(out.done, []); same(out.carried, []);
});

test('p1Legacy: a chat here is merged without a base; the chat here stands, the old page\'s values become versions and asides', async () => {
  const r = await rules();
  const here = chat('c', ['q', 'a', 'written here'], { title: 'Rome' }), old = chat('c', ['q', 'a', 'written on the old page'], { title: 'Trip' });
  const out = leg(r, [item(P(1), 'chat', 'c', old)], { chats: [here] }, notes(r, 100, [[here, 40]]));
  is(out.changed.length, 1);
  const [ch] = out.changed;
  is(ch.kind, 'chat'); is(ch.id, 'c'); is(ch.base, 40); is(ch.kept, true); is(ch.undelete, undefined);
  is(ch.chat.title, 'Rome', 'the value here stands');
  assert.ok(holds(ch.chat.asides, 'Trip'), 'the old page\'s title is kept aside');
  assert.ok(holds(ch.chat, 'written here') && holds(ch.chat, 'written on the old page'), 'both conversations stay (versions)');
  same(out.carried, [{ pid: P(1), kind: 'chat', id: 'c' }]); same(out.done, []); same(out.notices, []);
});

test('p1Legacy: a chat deleted here that an old page changed comes back: the change wins, meta.del goes, notice changed-after-delete', async () => {
  const r = await rules();
  const old = chat('c', ['q', 'a', 'written after the delete']);
  const out = leg(r, [item(P(1), 'chat', 'c', old)], { chats: [] }, notes(r, 100, [], { del: { c: 30 }, rev: { c: 30 } }));
  same(out.changed, [{ kind: 'chat', id: 'c', chat: old, base: 30, kept: false, undelete: true }]);
  same(out.notices, [{ code: 'changed-after-delete', id: 'c' }]);
  same(out.carried, [{ pid: P(1), kind: 'chat', id: 'c' }]);
});

test('p1Legacy: nothing here and nothing deleted here: the old page\'s chat comes as new, on revision 0', async () => {
  const r = await rules();
  const old = chat('n', ['q', 'only on the old page'], { _x: 1 });
  const out = leg(r, [item(P(1), 'chat', 'n', old)], { chats: [] }, notes(r, 100, []));
  same(out.changed, [{ kind: 'chat', id: 'n', chat: chat('n', ['q', 'only on the old page']), base: 0, kept: false }]);
  same(out.notices, []);
});

test('p1Legacy: settings and projects by merge3 without a base, the values here standing; device keys and the lock stay this device\'s', async () => {
  const r = await rules();
  const S = { theme: 'dark', system: 'Answer in Dutch.', models: { openai: ['here'] }, lock: { salt: 'L' }, memory: { on: true, items: [{ id: 'm1', text: 'here' }] } };
  const oldS = { theme: 'light', system: 'Short answers.', models: { openai: ['old page'] }, effortOk: { x: 1 }, memory: { on: true, items: [{ id: 'm2', text: 'old page' }] } };
  const projects = [{ id: 'p1', name: 'Home' }], oldProjects = [{ id: 'p1', name: 'House' }, { id: 'p2', name: 'Work' }];
  const meta = notes(r, 100, [], { set: sig(r, S, 'L'), proj: sig(r, projects, 'L'), setRev: 80, projRev: 90 });
  const out = leg(r, [item(P(1), 'settings', 'settings', oldS), item(P(2), 'projects', 'projects', oldProjects)], { chats: [], settings: S, projects }, meta, { lockTag: 'L' });
  const s = out.changed.find(x => x.kind === 'settings'), p = out.changed.find(x => x.kind === 'projects');
  is(s.value.theme, 'dark'); is(s.value.system, 'Answer in Dutch.', 'the text here stands');
  assert.ok(holds(s.value.asides, 'Short answers.'), 'the old page\'s text is kept aside');
  same(s.value.models, S.models, 'a device key stays this device\'s'); is('effortOk' in s.value, false, 'and none comes from the old page');
  same(s.value.lock, { salt: 'L' }, 'the lock is never moved by a proposal');
  same(s.value.memory.items.map(x => x.id), ['m1', 'm2'], 'an item only the old page had is added');
  same(p.value.map(x => [x.id, x.name]), [['p1', 'Home'], ['p2', 'Work']]);
  // The projects are a plain list, which holds no asides: the old page's name comes with the entry, for the caller.
  same(p.asides.map(a => [a.path, a.value, a.dev]), [['#p1.name', 'House', 'p0:aaaa']]); is(p.kept, true);
  same(out.carried, [{ pid: P(1), kind: 'settings' }, { pid: P(2), kind: 'projects' }]); same(out.done, []);
  // Only an aside to keep (the names differ, nothing else): still an entry, or the old page's name would be lost.
  const only = leg(r, [item(P(3), 'projects', 'projects', [{ id: 'p1', name: 'House' }])], { chats: [], settings: S, projects }, meta, { lockTag: 'L' });
  same(only.changed.map(x => [x.kind, x.value, x.asides.map(a => a.value)]), [['projects', projects, ['House']]]);
  // The same proposal with nothing new for projects synced here: done at once.
  same(leg(r, [item(P(4), 'projects', 'projects', projects)], { chats: [], settings: S, projects }, meta, { lockTag: 'L' }).done, [P(4)]);
});

test('p1Legacy: a delete of an old page is never applied; one notice per old page lists its deletes', async () => {
  const r = await rules();
  const a = chat('a', ['q']), b = chat('b', ['q']), c = chat('c', ['q']);
  const items = [item(P(1), 'del', 'a', undefined), item(P(2), 'del', 'b', undefined), item(P(3), 'del', 'c', undefined, { by: 'p0:bbbb' }),
    item(P(4), 'del', 'gone', undefined)];
  const out = leg(r, items, { chats: [a, b, c] }, notes(r, 100, [[a, 1], [b, 2], [c, 3]]));
  same(out.changed, []);
  same(out.notices, [{ code: 'old-page-deleted', by: 'p0:aaaa', ids: ['a', 'b'], pids: [P(1), P(2)] }, { code: 'old-page-deleted', by: 'p0:bbbb', ids: ['c'], pids: [P(3)] }]);
  same(out.done, [P(4)], 'a delete of a chat that is not here asks nothing: it is done');
  same(out.carried, []);
  // A chat the old page made and then deleted: it is here after its proposal, so the person is asked.
  const made = leg(r, [item(P(5), 'chat', 'n', chat('n', ['q'])), item(P(6), 'del', 'n', undefined)], { chats: [] }, notes(r, 100, []));
  same(made.notices, [{ code: 'old-page-deleted', by: 'p0:aaaa', ids: ['n'], pids: [P(6)] }]);
});

test('p1Legacy: proposals of one record are taken oldest first, each into the result of the one before', async () => {
  const r = await rules();
  const here = chat('c', ['q'], { title: 'Here' });
  // given newest first: the pids put them in order
  const items = [item(P(2), 'chat', 'c', chat('c', ['q', 'second'], { title: 'Second' })), item(P(1), 'chat', 'c', chat('c', ['q', 'first'], { title: 'First' }))];
  const out = leg(r, items, { chats: [here] }, notes(r, 100, [[here, 5]]));
  const [ch] = out.changed;
  is(ch.chat.title, 'Here');
  same(ch.chat.asides.map(a => a.value), ['First', 'Second'], 'the older one first');
  assert.ok(holds(ch.chat, 'first') && holds(ch.chat, 'second'));
  same(out.carried.map(x => x.pid), [P(1), P(2)]);
});

test('p1Legacy never sends done in the batch that carries the merge', async () => {
  const r = await rules();
  const here = chat('c', ['q']);
  // P(1)'s merge went up and was accepted (meta.legacyDone); P(2) is merged now and goes up with this push.
  const meta = notes(r, 100, [[here, 5]], { legacyDone: [P(1)] });
  const out = leg(r, [item(P(1), 'chat', 'c', chat('c', ['q', 'one'])), item(P(2), 'chat', 'c', chat('c', ['q', 'two']))], { chats: [here] }, meta);
  same(out.done, [P(1)], 'only what the server accepted');
  same(out.carried, [{ pid: P(2), kind: 'chat', id: 'c' }]);
  assert.ok(holds(out.changed[0].chat, 'two')); assert.ok(!holds(out.changed[0].chat, '"one"'), 'what was accepted is not merged again');
  // Accepted pids are sent even when the server's page did not list them again.
  same(leg(r, [], { chats: [] }, { ...meta, legacyDone: [P(7)] }).done, [P(7)]);
});

test('p1Legacy: a proposal with nothing new is done at once for a chat synced here, and waits for the push of a chat changed here', async () => {
  const r = await rules();
  const synced = chat('s', ['q', 'a']), dirty = chat('d', ['q', 'a', 'unsent']);
  const meta = notes(r, 100, [[synced, 5], [chat('d', ['q', 'a']), 6]]);
  const out = leg(r, [item(P(1), 'chat', 's', chat('s', ['q'])), item(P(2), 'chat', 'd', chat('d', ['q', 'a']))], { chats: [synced, dirty] }, meta);
  same(out.changed, []);
  same(out.done, [P(1)], 'its content is on the server already');
  same(out.carried, [{ pid: P(2), kind: 'chat', id: 'd' }], 'its content goes up with the chat changed here');
});

/* ================= p1Delete (5.12) ================= */

test('p1Delete marks a chat that has a revision with that revision', async () => {
  const r = await rules();
  const meta = frozen({ since: 9, sig: { a: 'sa', b: 'sb' }, rev: { a: 7, b: 8 }, del: { z: 3 } });
  const out = r.p1Delete(meta, frozen(['a']));
  same(out.del, { z: 3, a: 7 });
  is(out.sig.a, 'sa'); is(out.rev.a, 7, 'its notes stay until the server answers the delete (p1AfterPush)');
  same(r.p1Delete(meta, 'b').del, { z: 3, b: 8 }, 'one id');
  same(r.p1Delete(meta, new Set(['a', 'b'])).del, { z: 3, a: 7, b: 8 }, 'a set of ids (Delete all chats)');
});

test('p1Delete never marks a chat without a revision', async () => {
  const r = await rules();
  const meta = frozen({ since: 9, sig: { n: 'sn', l: 'sl' }, rev: { l: 0 }, del: {} });
  const out = r.p1Delete(meta, frozen(['n', 'l', 'never']));
  same(out.del, {}, 'a chat that never reached the server (or that the server lost) is only removed');
  same(out.sig, {}); same(out.rev, {}, 'and nothing of it is remembered');
});

/* ================= all of them ================= */

test('no function changes what it is given', async () => {
  const r = await rules();
  const a = chat('a', ['q', 'a'], { labels: ['x'] }), b = chat('b', ['q'], { _slim: true }), c = chat('c', ['q', 'mine']);
  const meta = notes(r, 100, [[a, 50], [c, 60]], { del: { d: 30 }, stale: { at: 1 }, legacyDone: [P(1)], setRev: 80 });
  const lst = list([['a', 40], ['b', 30], ['c', 60], ['e', 20]], { deleted: [['f', 10]], settings: 70, boot: 'b9' });
  const items = [item(P(1), 'chat', 'a', chat('a', ['q'])), item(P(2), 'chat', 'c', chat('c', ['q', 'old'], { title: 'Old' })), item(P(3), 'del', 'a', undefined),
    item(P(4), 'settings', 'settings', { theme: 'x', asides: [] }), item(P(5), 'projects', 'projects', [{ id: 'p', name: 'x' }]), item(P(6), 'chat', 'd', chat('d', ['q']))];
  const local = { chats: [a, b, c], settings: { theme: 'y', models: { m: 1 } }, projects: [{ id: 'p', name: 'y' }] };
  const all = [meta, lst, items, local];
  const before = JSON.stringify(all);
  frozen(all);
  r.p1Start(meta, local.chats, lst, frozen({ lockTag: '' }));
  for (const rec of [{ id: 'c', rev: 70, hist: [[70, 'w']], data: chat('c', ['q', 'theirs']) }, { id: 'a', rev: 51, same: 1 }, { id: 'b', rev: 31, hist: [], data: chat('b', ['q', 'x']) }]) {
    r.p1Incoming(local.chats.find(x => x.id === rec.id), frozen(rec), frozen({ busy: false, forced: false, lockTag: '', sig: meta.sig[rec.id], rev: meta.rev[rec.id], now: 5, dev: 'd' }));
  }
  r.p1Cursor(frozen({ now: 5 }), frozen([[ 'a', 3 ]]));
  r.p1Tombstone(c, frozen(['c', 80]), meta); r.p1Tombstone(a, frozen(['a', 80]), meta);
  r.p1Legacy(items, local, meta, frozen({ lockTag: '', now: 5, dev: 'd', fetchIds: [] }));
  r.p1Delete(meta, frozen(['a', 'b']));
  is(JSON.stringify(all), before);
  // The notes that come back are new objects: the engine can keep the ones it had until it stores these.
  const out = r.p1Start(meta, local.chats, lst);
  assert.notStrictEqual(out.meta, meta); assert.notStrictEqual(out.meta.sig, meta.sig); assert.notStrictEqual(out.meta.rev, meta.rev); assert.notStrictEqual(out.meta.del, meta.del);
  const d = r.p1Delete(meta, ['a']);
  assert.notStrictEqual(d, meta); assert.notStrictEqual(d.del, meta.del);
});

test('none of them reads the clock', async () => {
  const r = await rules();
  const RealDate = globalThis.Date, stop = () => { throw new Error('the clock was read'); };
  const Fake = function () { stop(); }; Fake.now = stop;
  const a = chat('a', ['q', 'x'], { title: 'Trip' }), b = chat('a', ['q', 'y'], { title: 'Rome' });
  globalThis.Date = Fake;
  let merged, legacy;
  try {
    r.p1Start({ since: 1, sig: {} }, [a], { chats: [['a', 1]], deleted: [], settings: 0, projects: 0, boot: 'x' });
    merged = r.p1Incoming(a, { id: 'a', rev: 2, hist: [], data: b }, { forced: true });
    r.p1Cursor({ now: 3 }, [2]); r.p1Tombstone(a, ['a', 4], { sig: {} }); r.p1Delete({ rev: { a: 1 } }, ['a']);
    legacy = r.p1Legacy([{ pid: P(1), kind: 'chat', id: 'a', by: 'p0:x', at: 1, k: '', data: b }, { pid: P(2), kind: 'settings', id: 'settings', by: 'p0:x', at: 1, k: '', data: { system: 'x' } }],
      { chats: [a], settings: { system: 'y' } }, { sig: {}, rev: {} });
  } finally { globalThis.Date = RealDate; }
  same(merged.asides.map(x => [x.at, x.dev]), [[0, '']], 'without now and dev an aside has at 0 and dev \'\'');
  is(legacy.changed.length, 2);
});
