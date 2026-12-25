'use strict';
// The pull of Release 1 (P1, the page on today's routes): what the start check does with the content-free list, what a
// record of a pull does here, where the cursor goes, what a tombstone does, how an old page's proposals are taken,
// and what a delete here writes into the notes (web/app/core/sync-rules.js: p1Start, p1Incoming, p1Cursor,
// p1Tombstone, p1Legacy, p1Delete; SYNC-DESIGN 4.1, 5.4's planLegacy and 5.12). And its push: what goes up in which
// requests and what the answers do to the notes (p1Push, p1AfterPush), what a full browser keeps of a chat (slimChat,
// and unslim that gives it back), sign-out and another account (signOutPlan, switchPlan, 5.9) and the lock (p1Lock,
// 6.6). Checked without a browser.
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

// Repair, data-loss lens (decision 9a, seed 4265 of test/unit/sync-sim/p1/sim.mjs). Seen failing before the cure: fetchIds
// was [] and p1Push sent the older copy ('New chat') on the restored revision, over the newer one the server went back to.
// A device whose storage was full keeps an older copy; its notes (marked stale) say the newer copy went up at 200. The
// server is then put back from a backup holding that newer copy at 100: the copy here is not the one the notes name, so it
// is fetched and merged first instead of being sent over the server's.
test('p1Start row 1: the server went back and the copy here is not the one the notes say went up: it is fetched and merged, not sent over the server\'s copy', async () => {
  const r = await rules();
  const newer = chat('x', ['a'], { title: 'Newer title', updatedAt: 2 }), older = chat('x', ['a'], { title: 'New chat', updatedAt: 1 });
  const meta = notes(r, 300, [[newer, 200]], { stale: { at: 1, parts: ['chats'] } });
  const out = start(r, meta, [older], list([['x', 100]], { boot: 'b2' }), { lockTag: '' });
  same(out.fetchIds, ['x'], 'the server\'s copy is fetched first');
  is(out.meta.rev.x, 100); is(out.meta.sig.x, undefined);
  // The copy that the notes name is still sent again without a fetch (the rule above, unchanged).
  const again = start(r, notes(r, 300, [[newer, 200]]), [newer], list([['x', 100]], { boot: 'b2' }), { lockTag: '' });
  same(again.fetchIds, []);
  same(r.p1Push([newer], again.meta, { maxChat: 1e7 }, () => false, { lockTag: '' }).put.map(c => c.title), ['Newer title']);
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

// Run F's closing check (the random history 97466 of test/unit/sync-sim/p1). Seen failing on 615d08a: fetchIds [] and
// rev.a 180. An edit box was open here while another writer wrote the chat twice (180, then 196); this device passed over
// both and its cursor went to 195, its copy still the one of revision 149. The server was then put back from a backup taken
// between the two writes: the list says 180, at most since, and the copy here signs as synced. Noting 180 as its base made
// the copy of 149 look like the server's for good, and its next change went up over what the other writer had written.
test('p1Start row 2: an unchanged copy whose revision on the list is newer than the one this device last took, at most since, is fetched and merged', async () => {
  const r = await rules();
  const a = chat('a', ['q', 'a']), b = chat('b', ['q', 'b']);
  const meta = notes(r, 195, [[a, 149], [b, 150]]);
  const out = start(r, meta, [a, b], list([['a', 180], ['b', 150]]));
  same(out.fetchIds, ['a'], 'a newer copy this device never took is fetched, also when the pull is past it');
  is(out.meta.rev.a, 149, 'its base stays the revision this device last took');
  is(out.meta.sig.a, sig(r, a), 'the signature stays: nothing changed here');
  is(out.meta.rev.b, 150, 'a copy at the revision this device took keeps it, as before');
  // Today's notes know no revisions: the list's, at most since, is the base, as before.
  const today = { since: 195, sig: { a: sig(r, a) }, set: '', proj: '' };
  const t = start(r, today, [a], list([['a', 180]]));
  same([t.fetchIds, t.meta.rev.a], [[], 180]);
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

// Run F (the note of run E's last repair): the fetch of such a chat lived only in the tab. A tab closed before it, with the
// notes no longer marked stale (the start check took the mark away) and the cursor past the chat, left the chat away for
// good, the way seed 29908 did with a delete that met a newer copy. Seen failing on a730b65: out.meta.back held only what
// the notes given held ({earlier: 7}). The notes now keep it to come back (meta.back, which the engine and the stand-in of the histories clear once the
// server's answer for it is taken), on top of what they kept before.
test('p1Start row 4: the chats on the list that are not here, at most since, are kept in the notes to come back (back) as well as fetched', async () => {
  const r = await rules();
  const here = chat('h', ['q']), lost = chat('lost', ['q', 'a']), changed = chat('c', ['q', 'changed here']);
  const meta = notes(r, 100, [[here, 10], [lost, 20], [chat('c', ['q']), 25]], { del: { gone: 30 }, back: { earlier: 7 } });
  const out = start(r, meta, [here, changed], list([['h', 10], ['lost', 20], ['c', 25], ['gone', 30], ['other', 40], ['newer', 150]]));
  same(out.fetchIds.sort(), ['c', 'lost', 'other']);
  same(out.meta.back, { earlier: 7, lost: 20, other: 40 }, 'only those not here: a chat here that is fetched is still here after a reload');
  same(meta.back, { earlier: 7 }, 'the notes given are not changed');
  is(start(r, notes(r, 100, [[here, 10]]), [here], list([['h', 10]])).meta.back, undefined, 'nothing to keep: no back is made');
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
  same(inc(r, chat('c', ['q']), { id: 'c', rev: 12, same: 1 }, { sig: 'x', rev: 12 }), { action: 'own' });
});

// Repair round 2, data-loss lens (the random histories of test/unit/sync-sim/p1, seed 24624). Seen failing before the cure:
// own gave { action: 'own' } whatever the notes knew, so the engine noted the record's revision beside the signature of
// the copy synced before the write. A write whose answer was lost, and then the change undone here (a pin, then an unpin):
// the copy here signed as that older copy, looked synced at the new revision, and never went up; the device differed from
// the server for good. When the notes do not know the record's revision, its signature is not known either: sig null,
// sig[id] goes, and the copy here goes up once more (the same copy again at worst).
test('p1Incoming row 2: this tab\'s own write whose answer was lost (the notes do not know its revision): own with sig null, so the copy here goes up again', async () => {
  const r = await rules();
  const before = chat('c', ['q']), pinned = { ...before, pinned: true };
  same(inc(r, before, { id: 'c', rev: 12, same: 1 }, { sig: sig(r, before), rev: 10 }), { action: 'own', sig: null });
  same(inc(r, pinned, { id: 'c', rev: 12, same: 1 }, { sig: sig(r, before) }), { action: 'own', sig: null }, 'no revision known: no signature either');
  // the engine: rev[id] = rec.rev, and sig[id] goes; p1Push then sends the copy here on that revision
  const meta = { ...notes(r, 20, [[before, 10]]), rev: { c: 12 }, sig: {} };
  const push = r.p1Push([before], frozen(meta), { maxChat: 1e6 }, () => false);
  same(push.put.map(c => c.id), ['c']); is(push.base.c, 12);
});

// Found by the random histories of test/unit/sync-sim/p1 (seed 4 of 300): this tab put a new chat, the answer was lost,
// and the person deleted the chat. p1Delete found no revision, so it only removed it here. Then the pull brought the
// write back as this tab's own: before, 'own' gave the revision and nothing else, so the chat stayed on the server and
// on every other device, and never came back here (this device differed from the server for good).
test('p1Incoming row 2: this tab\'s own write of a chat that is no longer here: the person deleted it before the answer came, so the delete goes on that write', async () => {
  const r = await rules();
  same(inc(r, undefined, { id: 'c', rev: 12, same: 1 }, {}), { action: 'own', del: 12 });
  const meta = r.p1Delete(frozen({ sig: {}, rev: {}, del: {} }), 'c');            // no revision when it was deleted
  same(meta.del, {}, 'p1Delete could not know it had reached the server');
  const res = inc(r, undefined, { id: 'c', rev: 12, same: 1 }, { sig: meta.sig.c, rev: meta.rev.c });
  const after = { ...meta, rev: { c: 12 }, del: { c: res.del } };                  // the engine: rev[id] and del[id]
  same(r.p1Push([], frozen(after), { maxChat: 1e6 }, () => false).del, ['c'], 'the delete goes up on the record\'s revision');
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
  is(changed.action, 'merge'); is(changed.changed, true); is(changed.kept, true); is(changed.sig, null, 'it stays changed here: the notes forget the signature');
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

// Found by the random histories of test/unit/sync-sim/p1 (seed 177 of 300): the server was put back from a backup that
// did not hold the chat, another device sent it again from its older copy, and this device, which had synced a newer
// copy, merged that: the result is this device's copy, which the notes knew as synced. Leaving sig[id] as it was
// ("no signature" for a changed merge) made p1Push see it as unchanged, so the newer copy never went up again and the
// server kept the older one.
test('p1Incoming row 6: the server holds an older copy than the one this device synced: the result is the copy here, changed, and with sig null the notes forget its signature, so p1Push sends it', async () => {
  const r = await rules();
  const older = chat('c', ['q']), newer = chat('c', ['q', 'written here after it synced']);
  const res = inc(r, newer, { id: 'c', rev: 256, hist: [], data: older }, { sig: sig(r, newer), rev: 245 });
  is(res.action, 'merge'); is(res.changed, true); is(res.sig, null);
  same(res.chat, newer, 'nothing of the older copy is new here');
  const meta = notes(r, 300, [[newer, 245]]);
  const after = { ...meta, sig: { ...meta.sig }, rev: { ...meta.rev, c: 256 } };
  if (res.sig === null) delete after.sig.c; else after.sig.c = res.sig;            // the engine (5.12): sig null, sig[id] goes
  const push = r.p1Push([newer], frozen(after), { maxChat: 1e6 }, () => false);
  same(push.put.map(c => c.id), ['c'], 'the newer copy goes up again'); is(push.base.c, 256);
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

// Repair, data-loss lens (decision 9a, seed 3473). Seen failing before the cure: action 'merge' with the old title and the
// pin kept aside as 'no-base', and changed, so a device that changed nothing sent a write and every device showed
// 'Kept aside: 1'. A shortened copy that nothing changed here (_slim.of is the noted signature, as p1Push and p1Tombstone
// read it through slimClean) takes the server's newer copy whole by row 5, as an unshortened one does.
test('p1Incoming row 5: a shortened copy nothing changed here takes the server\'s newer copy, without asides or a write', async () => {
  const r = await rules();
  const synced = chat('y', ['q', { role: 'user', content: [{ type: 'text', text: 'pic' }, { type: 'image', fileName: 'p.png', source: { type: 'base64', media_type: 'image/png', data: 'A'.repeat(400000) } }] }], { title: 'Old title', pinned: true });
  const slim = r.slimChat(synced, { lockTag: '' });
  assert.ok(slim._slim && slim._slim.of === sig(r, synced), 'slimChat marks the copy with what it was made from');
  const theirs = { ...synced, title: 'Renamed elsewhere', pinned: false, updatedAt: 5 };
  const res = inc(r, slim, { id: 'y', rev: 20, hist: [[10, 'h'], [20, 'h2']], data: theirs }, { sig: sig(r, synced), rev: 10 });
  is(res.action, 'take', JSON.stringify({ action: res.action, asides: (res.chat || {}).asides }));
  same(res.chat, theirs); is(res.sig, sig(r, theirs));
  // Written on since it was shortened: merged, as before (row 6).
  const written = { ...copy(slim), messages: [...copy(slim).messages, msg('user', 'added here')] };
  is(inc(r, written, { id: 'y', rev: 20, hist: [[10, 'h'], [20, 'h2']], data: theirs }, { sig: sig(r, synced), rev: 10 }).action, 'merge');
  // Not grown from what was known (the server went back): merged, as before.
  is(inc(r, slim, { id: 'y', rev: 20, hist: [[20, 'h2']], data: theirs }, { sig: sig(r, synced), rev: 10 }).action, 'merge');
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

// Found by the random histories of test/unit/sync-sim/p1 (seed 71 of 300): a shortened copy (slimChat) always signs
// differently from the chat it was made from, so a tombstone always counted it as changed here. One nobody changed was
// kept for good as a chat deleted everywhere else; one written on was kept, and the push then asked for its whole copy
// (needIds), which the server no longer has: the tombstone came again, and so on, every round.
test('p1Tombstone row 2: a shortened copy that nobody changed since it was made from the synced chat is removed like any unchanged copy', async () => {
  const r = await rules();
  const pic = { type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'AAAA' }, fileName: 'p.png' };
  const full = chat('c', [{ role: 'user', content: [{ type: 'text', text: 'look' }, pic] }, 'a picture']);
  const slim = r.slimChat(full, { lockTag: '' });
  assert.ok(slim._slim, 'shortened');
  same(r.p1Tombstone(frozen(copy(slim)), frozen(['c', 20]), frozen({ del: {}, sig: { c: sig(r, full) }, rev: { c: 10 } })), { action: 'remove' });
});

test('p1Tombstone row 3: a shortened copy written on is kept, as it is: without the mark, so the push sends it whole (the server has no copy left to give back what was shortened)', async () => {
  const r = await rules();
  const pic = { type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'AAAA' }, fileName: 'p.png' };
  const full = chat('c', [{ role: 'user', content: [{ type: 'text', text: 'look' }, pic] }, 'a picture']);
  const slim = r.slimChat(full, { lockTag: '' }), edited = { ...copy(slim), messages: [...copy(slim).messages, msg('user', 'written here')] };
  const meta = { del: {}, sig: { c: sig(r, full) }, rev: { c: 10 } };
  const t = r.p1Tombstone(frozen(copy(edited)), frozen(['c', 20]), frozen(meta));
  is(t.action, 'keep'); is(t.rev, 20); same(t.notice, { code: 'kept-deleted-elsewhere', id: 'c' });
  const { _slim: _s, ...whole } = edited;
  same(t.chat, whole, 'the copy as it is, without _slim');
  const push = r.p1Push([t.chat], frozen({ ...meta, rev: { c: 20 } }), { maxChat: 1e6 }, () => false);
  same(push.put.map(c => c.id), ['c'], 'sent, not asked for again'); same(push.needIds, []); is(push.base.c, 20);
  assert.ok(holds(push.put[0], 'written here'));
  is(r.p1Tombstone(frozen(copy(edited.messages ? { ...edited, _slim: true } : edited)), frozen(['c', 20]), frozen(meta)).chat._slim, undefined, 'a copy today\'s page shortened too');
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
  // Found when test/helpers/p1-model.mjs ran api/test/sync-v1.test.js on these rules: the old page's conversation was
  // the one shown, here and then on every device, in place of what was written here.
  is(ch.chat.messages.at(-1).content[0].text, 'written here', 'the conversation shown here stays shown');
  same(ch.chat.messages.at(-1).versions.map(v => v[0].content[0].text), ['written here', 'written on the old page'], 'the old page\'s is a version');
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

// Found by the random histories of test/unit/sync-sim/p1 (seed 356 of 2000): the storage was full, the tab was opened
// again on an older chat list than its notes (marked stale), and before the start check the person deleted a chat. The
// delete went up on the noted revision, the newer copy's, so the server took it and the newer copy, which the person
// never saw, went to the trash with it (stale-cache-deletes).
test('p1Delete on notes marked stale: a revision counts only for a copy here that is the one the notes describe; any other delete goes on 0, so a newer copy on the server is a conflict and comes back (H2)', async () => {
  const r = await rules();
  const newer = chat('a', ['q', 'written after the store was full']), older = chat('a', ['q']), b = chat('b', ['q']);
  const meta = frozen({ ...notes(r, 100, [[newer, 40], [b, 50]]), stale: { at: 5 } });
  same(r.p1Delete(meta, frozen(['a', 'b']), frozen({ chats: [older, b] })).del, { a: 0, b: 50 }, 'a: the copy here is older than the notes; b: the copy the notes describe');
  same(r.p1Delete(meta, 'a').del, { a: 0 }, 'without the chats, no revision of stale notes is trusted');
  same(r.p1Delete(frozen({ ...meta, stale: undefined }), 'a').del, { a: 40 }, 'notes not marked stale: as before');
  const push = r.p1Push([], frozen({ ...r.p1Start(meta, [b], list([['a', 40], ['b', 50]])).meta, del: { a: 0 } }), limits, never);
  same(push.del, ['a']); is(push.base.a, 0, 'the delete meets the newer copy as a conflict (p1AfterPush: it comes back, changed-after-delete)');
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

/* ================= the push of Release 1 (5.12): p1Push, p1AfterPush, slimChat ================= */

// A picture attached to a message, and the line core/local.js puts in its place in a shortened copy.
const pic = (name, data = 'PIXELS-' + name) => ({ type: 'image', fileName: name, source: { type: 'base64', media_type: 'image/png', data } });
const limits = { maxChat: 32 << 20 };
const never = () => false;
// The request a batch step stands for, as the engine sends it (pv, a tab id of the longest kind, the chats as they
// travel, their bases, the deletes and done), in bytes. sealed: each chat as wire.js seals it, with base64 of the
// right length in place of the ciphertext.
const bodyOf = (step, byId, sealed = '') => Buffer.byteLength(JSON.stringify({ pv: 1, tab: 't'.repeat(64),
  put: step.put.map(id => { const c = byId[id]; if (!sealed) return c;
    const n = Buffer.byteLength(JSON.stringify(c));
    return { id: c.id, updatedAt: c.updatedAt, enc: { iv: 'x'.repeat(16), data: 'A'.repeat(4 * Math.ceil((n + 16) / 3)) }, k: sealed }; }),
  base: step.base, del: step.del, ...(step.done.length ? { done: step.done } : {}) }));
const batches = plan => plan.steps.filter(s => s.kind === 'batch');

test('p1Push row 1: a private chat and a chat that is being answered are not sent', async () => {
  const r = await rules();
  const priv = chat('p', ['q', 'x'], { private: true }), live = chat('l', ['q', 'y']), other = chat('o', ['q', 'z']);
  const meta = notes(r, 10, []);
  const out = r.p1Push(frozen([priv, live, other]), frozen(meta), frozen(limits), id => id === 'l');
  same(out.put.map(c => c.id), ['o']); same(out.needIds, []); same(out.held, {});
  is(Object.prototype.hasOwnProperty.call(out.base, 'p'), false); is(Object.prototype.hasOwnProperty.call(out.base, 'l'), false);
  // busy as the engine may keep it: a set of ids
  same(r.p1Push([priv, live, other], meta, limits, new Set(['l'])).put.map(c => c.id), ['o']);
});

test('p1Push row 2: a shortened copy changed here is fetched first (needIds) and never sent while shortened', async () => {
  const r = await rules();
  const full = chat('s', [msg('user', 'see', { content: [pic('p.png'), { type: 'text', text: 'see' }] }), 'a cat']);
  const meta = notes(r, 10, [[full, 5]]);
  const slim = r.slimChat(full);
  const edited = { ...slim, messages: [...slim.messages, msg('user', 'written offline')] };
  const out = r.p1Push(frozen([edited]), frozen(meta), limits, never);
  same(out.needIds, ['s']); same(out.put, []); same(out.held, {});
  // a shortened copy that today's page made (_slim: true) does not say what it was made from: it counts as changed
  same(r.p1Push([{ ...copy(full), _slim: true }], meta, limits, never).needIds, ['s']);
  // a copy shortened while it held a change that never went up counts as changed too: the change must reach the server
  const unsent = r.slimChat({ ...full, title: 'Renamed here' });
  same(r.p1Push([unsent], meta, limits, never).needIds, ['s']);
});

// Found by the random histories of test/unit/sync-sim/p1 (seed 2158 of 2000): the server, put back from a backup, no
// longer held a chat that this device kept shortened. p1Start counted it as changed here on revision 0, and the push
// asked for the whole copy (needIds) every round, which the server did not have: it never went up again.
test('p1Push row 2: a shortened copy the server holds no record of (revision 0) goes up as it is: there is nothing to fetch', async () => {
  const r = await rules();
  const full = chat('s', [msg('user', 'see', { content: [pic('p.png'), { type: 'text', text: 'see' }] }), 'a cat']);
  const slim = r.slimChat(full);
  const lost = r.p1Start(frozen(notes(r, 10, [[full, 5]])), frozen([slim]), frozen(list([]))).meta;      // the server lost it
  is(lost.rev.s, 0);
  const out = r.p1Push(frozen([slim]), frozen(lost), limits, never);
  same(out.needIds, []); same(out.put.map(c => c.id), ['s']); is(out.base.s, 0);
  is('_slim' in out.put[0], false, 'as it travels');
  same(r.p1Push(frozen([slim]), frozen({ ...lost, rev: {} }), limits, never).needIds, ['s'], 'no revision known (today\'s notes): fetched first');
});

test('p1Push row 3: a shortened copy not changed here is not sent and not fetched', async () => {
  const r = await rules();
  const full = chat('s', [msg('user', 'see', { content: [pic('p.png'), { type: 'text', text: 'see' }] }), 'a cat']);
  const slim = r.slimChat(full), meta = notes(r, 10, [[full, 5]]);
  assert.ok(slim._slim);
  const out = r.p1Push(frozen([slim]), frozen(meta), limits, never);
  same(out.put, []); same(out.needIds, []); same(out.held, {}); same(out.del, []);
  // read back from the browser's storage as JSON, it is still the same copy
  same(r.p1Push([JSON.parse(JSON.stringify(slim))], meta, limits, never).needIds, []);
});

test('p1Push row 4: a changed chat over maxChat is held too-big, measured in bytes as it travels, sealed when there is a lock', async () => {
  const r = await rules();
  const big = chat('b', ['q', 'x'.repeat(5000)]), wide = chat('w', ['q', 'é'.repeat(3000)]), ok = chat('o', ['q', 'x'.repeat(3400)]);
  const meta = notes(r, 10, []);
  const out = r.p1Push([big, wide, ok], meta, { maxChat: 5000 }, never);
  same(out.held, { b: 'too-big', w: 'too-big' }, 'é is two bytes: 6,000 bytes is over 5,000, though it is 3,000 characters');
  same(out.put.map(c => c.id), ['o']);
  // with a lock the chat goes sealed: base64 makes it a third larger
  const sealed = r.p1Push([ok], meta, { maxChat: 4000 }, never, { lockTag: 'c2FsdA==' });
  same(sealed.held, { o: 'too-big' }); same(sealed.put, []);
  same(r.p1Push([ok], meta, { maxChat: 4000 }, never).held, {}, 'the same chat plain fits');
  // the bytes are counted as the server counts them, to the byte: é two, 中 three, 😀 four
  const mixed = chat('x', ['q', 'aé中😀'.repeat(500)]), exact = Buffer.byteLength(JSON.stringify(mixed));
  same(r.p1Push([mixed], meta, { maxChat: exact }, never).held, {});
  same(r.p1Push([mixed], meta, { maxChat: exact - 1 }, never).held, { x: 'too-big' });
  // sealed, the whole record counts: {id, updatedAt, enc: {iv, data}, k}, never less than it takes
  const record = { id: ok.id, updatedAt: 1700000000000, enc: { iv: 'x'.repeat(16), data: 'A'.repeat(4 * Math.ceil((Buffer.byteLength(JSON.stringify(ok)) + 16) / 3)) }, k: 'c2FsdA==' };
  const sealedBytes = Buffer.byteLength(JSON.stringify(record));
  same(r.p1Push([ok], meta, { maxChat: sealedBytes - 1 }, never, { lockTag: 'c2FsdA==' }).held, { o: 'too-big' });
  same(r.p1Push([ok], meta, { maxChat: sealedBytes + 200 }, never, { lockTag: 'c2FsdA==' }).held, {});
  // a chat that did not change here is not measured and not held: the server has it
  const synced = notes(r, 10, [[big, 3]]);
  same(r.p1Push([big], synced, { maxChat: 10 }, never), { put: [], base: {}, del: [], held: {}, needIds: [], sigs: {}, steps: [] });
  // the engine may measure itself (a cache, E6)
  same(r.p1Push([ok], meta, { maxChat: 100 }, never, { sizeOf: () => 101 }).held, { o: 'too-big' });
  // without maxChat (an older /api/me) today's limit of 95 MB stays
  same(r.p1Push([ok], meta, {}, never, { sizeOf: () => 96e6 }).held, { o: 'too-big' });
  same(r.p1Push([ok], meta, {}, never, { sizeOf: () => 94e6 }).held, {});
  // a chat the server refused as too big is not sent again until it changes (p1AfterPush notes its signature)
  const refused = { ...meta, held: { o: { why: 'too-big', sig: sig(r, ok) } } };
  same(r.p1Push([ok], refused, limits, never).held, { o: 'too-big' });
  same(r.p1Push([{ ...ok, title: 'Shorter now' }], refused, limits, never).held, {});
});

// full-download-every-start: a round, and each paint of the status line, signed every chat anew. The engine keeps what
// it made of each chat (core/sync.js, step E6) and hands it in as ctx.memo(chat, what, make): what it kept, else make().
test('p1Push takes what the engine kept of a chat (ctx.memo): its signature, the signature of its shortened copy and its size', async () => {
  const r = await rules();
  const a = chat('a', ['q', 'a']), b = chat('b', ['q', 'b']), full = chat('s', [msg('user', 'see', { content: [pic('p.png'), { type: 'text', text: 'see' }] }), 'a cat']);
  const slim = r.slimChat(full), meta = notes(r, 10, [[a, 4], [b, 5], [full, 6]]), asked = [];
  // b changed here; a and the shortened copy did not
  const b2 = { ...b, title: 'Renamed' };
  const made = (x, what, make) => { asked.push([x.id, what]); return make(); };
  const plain = r.p1Push(frozen([a, b2, slim]), frozen(meta), limits, never);
  const out = r.p1Push(frozen([a, b2, slim]), frozen(meta), limits, never, { memo: made });
  same(out, plain, 'a memo that keeps nothing changes nothing');
  same(asked, [['a', 'sig'], ['b', 'sig'], ['b', 'bytes'], ['s', 'slim']], 'each is asked for what the row needs, once');
  // What the engine kept stands: a kept signature that is the one the notes hold is not sent (it was signed before the
  // change, and the engine signs it again once a save says it changed); nothing of a chat is made again.
  const kept = { a: { sig: meta.sig.a }, b: { sig: meta.sig.b }, s: { slim: slim._slim.sig } };
  const none = r.p1Push(frozen([a, b2, slim]), frozen(meta), limits, never, { memo: (x, what, make) => (what in (kept[x.id] || {}) ? kept[x.id][what] : make()) });
  same([none.put, none.needIds], [[], []]);
  // a kept size counts as the size: over maxChat, held
  const big = r.p1Push(frozen([b2]), frozen(meta), { maxChat: 1000 }, never, { memo: (x, what, make) => (what === 'bytes' ? 5000 : make()) });
  same(big.held, { b: 'too-big' });
  // a kept signature of the shortened copy that is not its mark: changed here, fetched first
  same(r.p1Push(frozen([slim]), frozen(meta), limits, never, { memo: (x, what, make) => (what === 'slim' ? 'other' : make()) }).needIds, ['s']);
});

test('p1Push row 5: a chat whose signature differs goes up as it travels, on meta.rev[id], 0 when it has none', async () => {
  const r = await rules();
  const a = chat('a', ['q', 'a']), b = chat('b', ['q']), c = chat('c', ['q', 'c']);
  const meta = notes(r, 100, [[a, 40], [c, 60]]);
  const a2 = { ...copy(a), _local: 1, messages: [...a.messages, msg('user', 'more', { pending: true })] };
  const out = r.p1Push(frozen([a2, b, c]), frozen(meta), limits, never);
  same(out.put.map(x => x.id), ['a', 'b'], 'c is unchanged here');
  same(out.base, { a: 40, b: 0 });
  is('_local' in out.put[0], false, 'no local mark travels'); is('pending' in out.put[0].messages[2], false, 'nor pending');
  same(out.sigs, { a: sig(r, a2), b: sig(r, b) }, 'the signature of the copy as it is held here, which the notes keep once it is accepted');
  same(out.del, []); same(out.held, {}); same(out.needIds, []);
  // the lock tag is part of every signature: a new lock sends everything again
  same(r.p1Push([a, b, c], meta, limits, never, { lockTag: 'c2FsdA==' }).put.map(x => x.id), ['a', 'b', 'c']);
});

// Found by the random histories of test/unit/sync-sim/p1 (seed 536 of 2000): the storage was full, so the tab was
// opened again on the chat list the store last managed to write, older than the notes, which were written with the
// stale mark. An upload a moment after a change ran before the start check: the older copy signed differently from
// the noted signature, so it went up on the noted revision, which the server took, and the newer copy was gone.
test('p1Push: notes marked stale (H2) send nothing until p1Start has run: the chats here may be older than the notes', async () => {
  const r = await rules();
  const newer = chat('a', ['q', 'a', 'written after the store was full']), older = chat('a', ['q', 'a']);
  const meta = { ...notes(r, 100, [[newer, 40]]), stale: { at: 5 }, del: { d: 30 } };
  const out = r.p1Push(frozen([older]), frozen(meta), limits, never, { settings: { theme: 'dark' } });
  same(out.put, [], 'the older copy does not go up on the newer one\'s revision');
  same(out.steps, [], 'nothing at all: not the settings, not the deletes'); same(out.del, []); is(out.start, true, 'the engine runs p1Start first');
  const started = r.p1Start(frozen(meta), frozen([older]), frozen(list([['a', 40]])));
  same(started.fetchIds, ['a'], 'p1Start fetches the copy, which is merged before anything goes up');
  is(r.p1Push(frozen([older]), frozen(started.meta), limits, never).start, undefined);
});

test('p1Push: the deletes come from meta.del alone, each on its revision; a chat that is only missing here is not deleted (H1)', async () => {
  const r = await rules();
  const a = chat('a', ['q']), b = chat('b', ['q']), d = chat('d', ['q', 'a copy left in a stale store']);
  const meta = notes(r, 100, [[a, 40], [b, 50]]);
  same(r.p1Push([a], meta, limits, never).del, [], 'b is gone from the list, but nobody deleted it');
  const del = { ...meta, del: { d: 30, e: 70 } };
  const out = r.p1Push([a, d], del, limits, never);
  same(out.del, ['d', 'e']); same(out.base, { d: 30, e: 70 });
  same(out.put, [], 'a chat deleted here is not put, even when a copy of it is still here');
});

test('p1Push: a chat held for its conflicts waits until its minute has passed', async () => {
  const r = await rules();
  const a = chat('a', ['q', 'changed']);
  const meta = { ...notes(r, 100, []), held: { a: { why: 'conflict', until: 61000 } } };
  same(r.p1Push([a], meta, limits, never, { now: 60999 }).held, { a: 'conflict' });
  same(r.p1Push([a], meta, limits, never, { now: 60999 }).put, []);
  same(r.p1Push([a], meta, limits, never, { now: 61000 }).put.map(x => x.id), ['a']);
  same(r.p1Push([a], meta, limits, never).held, { a: 'conflict' }, 'without the time the hold stands');
});

test('p1Push: settings first, then the projects, then the chats; done goes with the first batch', async () => {
  const r = await rules();
  const a = chat('a', ['q', 'x']);
  const settings = { theme: 'dark' }, projects = [{ id: 'p', name: 'Home' }];
  const meta = { ...notes(r, 100, []), set: 'old', proj: 'old', setRev: 80, projRev: 81, legacyDone: ['1700000000000-000001', '1700000000000-000001'] };
  const out = r.p1Push([a], meta, limits, never, { lockTag: 'c2FsdA==', settings, projects });
  same(out.steps.map(s => s.kind), ['settings', 'projects', 'batch']);
  same(out.steps[0], { kind: 'settings', base: 80, sig: r.legacyHash('c2FsdA==' + JSON.stringify(settings)), fp: 'c2FsdA==' });
  same(out.steps[1], { kind: 'projects', base: 81, sig: r.legacyHash('c2FsdA==' + JSON.stringify(projects)) });
  same(out.steps[2].put, ['a']); same(out.steps[2].done, ['1700000000000-000001']);
  // unchanged settings and projects make no request; done alone makes one batch
  const synced = { ...meta, set: r.legacyHash(JSON.stringify(settings)), proj: r.legacyHash(JSON.stringify(projects)), setRev: undefined };
  const quiet = r.p1Push([], synced, limits, never, { settings, projects });
  same(quiet.steps.map(s => [s.kind, s.put, s.del, s.done]), [['batch', [], [], ['1700000000000-000001']]]);
  // a first save of the settings names base 0
  same(r.p1Push([], { sig: {}, rev: {} }, limits, never, { settings }).steps, [{ kind: 'settings', base: 0, sig: r.legacyHash(JSON.stringify(settings)), fp: '' }]);
});

test('batches stay under maxBody with the deletes in the last one', async () => {
  const r = await rules();
  const mb = n => chat('c' + n, ['q', 'x'.repeat(1.5e6)]);
  const chats = Array.from({ length: 11 }, (_, i) => mb(i)), byId = Object.fromEntries(chats.map(c => [c.id, c]));
  const gone = Object.fromEntries(Array.from({ length: 300 }, (_, i) => ['deleted-chat-with-a-long-id-' + i, 1700000000000 + i]));
  const meta = { ...notes(r, 100, []), del: gone, legacyDone: ['1700000000000-000007'] };
  const check = (plan, maxBody, sealed = '') => {
    const bs = batches(plan);
    for (const b of bs) {
      const real = bodyOf(b, byId, sealed);
      assert.ok(real <= maxBody, `a batch of ${real} bytes is over ${maxBody}`);
      assert.ok(b.bytes >= real, `the estimate ${b.bytes} is below the real ${real}`);
    }
    same(bs.flatMap(b => b.put).sort(), plan.put.map(c => c.id).sort(), 'every chat goes once');
    same(bs.flatMap(b => b.del), plan.del, 'every delete goes once');
    const firstDel = bs.findIndex(b => b.del.length);
    assert.ok(bs.slice(firstDel + 1).every(b => !b.put.length), 'no chat goes after a delete');
    assert.ok(bs[bs.length - 1].del.length > 0, 'the deletes are in the last batch');
    same(bs[0].done, ['1700000000000-000007']); assert.ok(bs.slice(1).every(b => !b.done.length), 'done goes once, in the first');
    for (const b of bs) for (const id of [...b.put, ...b.del]) is(b.base[id], plan.base[id]);
    return bs;
  };
  // maxBody 4 MB: two chats of 1.5 MB fit, a third does not
  const four = check(r.p1Push(chats, meta, { maxChat: 32e6, maxBody: 4e6 }, never), 4e6);
  assert.ok(four.every(b => b.put.length <= 2)); is(four.length, 6);
  // sealed, a chat is a third larger: two of them still fit in 4.2 MB, and the estimate stays above the real size
  check(r.p1Push(chats, meta, { maxChat: 32e6, maxBody: 4.2e6 }, never, { lockTag: 'c2FsdA==' }), 4.2e6, 'c2FsdA==');
  // without maxBody the batches are 8 MB: five chats of 1.5 MB fit
  const eight = check(r.p1Push(chats, meta, { maxChat: 32e6 }, never), 8e6);
  assert.ok(eight.some(b => b.put.length === 5)); assert.ok(eight.every(b => b.put.length <= 5));
  // a batch is at most 8 MB: three chats of 2.1 MB, never four
  const sized = Array.from({ length: 6 }, (_, i) => chat('z' + i, ['q', String(i)]));
  const by8 = batches(r.p1Push(sized, notes(r, 100, []), { maxChat: 32e6 }, never, { sizeOf: () => 2.1e6 }));
  same(by8.map(b => b.put.length), [3, 3]); assert.ok(by8.every(b => b.bytes <= 8e6));
  // a chat larger than a batch goes alone, as long as it fits maxBody; one that cannot fit maxBody is held
  const huge = chat('h', ['q', 'x'.repeat(5e6)]), over = chat('o', ['q', 'x'.repeat(6.5e6)]);
  Object.assign(byId, { h: huge, o: over });
  const lone = r.p1Push([chats[0], huge, chats[1], over], meta, { maxChat: 32e6, maxBody: 6e6 }, never);
  same(lone.held, { o: 'too-big' });
  const ls = check(lone, 6e6);
  assert.ok(ls.some(b => b.put.length === 1 && b.put[0] === 'h'));
});

test('p1AfterPush row 1: a put that has its revision: the notes keep the revision and the signature that was sent', async () => {
  const r = await rules();
  const meta = { ...notes(r, 100, [[chat('a', ['q']), 40]]), held: { a: { why: 'too-big', sig: 'old' } }, conflicts: { a: [5] } };
  const step = { kind: 'batch', put: ['a', 'b'], sigs: { a: 'SA', b: 'SB' }, del: [], base: { a: 40, b: 0 }, done: [] };
  const out = r.p1AfterPush(frozen(meta), frozen(step), frozen({ revs: { a: 41, b: 42 }, conflicts: [], refused: [], now: 42 }), 1000);
  same(out.meta.rev, { a: 41, b: 42 }); same(out.meta.sig, { a: 'SA', b: 'SB' });
  same(out.meta.held, {}, 'what held it is over'); same(out.meta.conflicts, {});
  same(out.fetchIds, []); same(out.held, {}); same(out.notices, []);
  is(out.state, undefined); is(out.lock, undefined);
  // the same answer with its status
  same(r.p1AfterPush(meta, step, { status: 200, body: { revs: { a: 41, b: 42 }, conflicts: [], refused: [] } }, 1000).meta.rev, { a: 41, b: 42 });
});

test('p1AfterPush row 2: a delete that has its revision: meta.del, sig and rev of the chat go', async () => {
  const r = await rules();
  const meta = { ...notes(r, 100, [[chat('d', ['q']), 30]]), del: { d: 30, e: 31 } };
  const out = r.p1AfterPush(meta, { kind: 'batch', put: [], sigs: {}, del: ['d'], base: { d: 30 }, done: [] }, { revs: { d: 77 }, conflicts: [], refused: [] }, 1);
  same(out.meta.del, { e: 31 }); is(Object.prototype.hasOwnProperty.call(out.meta.sig, 'd'), false); is(Object.prototype.hasOwnProperty.call(out.meta.rev, 'd'), false);
  same(out.fetchIds, []); same(out.notices, []);
});

test('p1AfterPush row 3: a conflict is fetched and merged; three on one chat within a minute hold it for a minute', async () => {
  const r = await rules();
  const step = { kind: 'batch', put: ['a'], sigs: { a: 'SA' }, del: [], base: { a: 40 }, done: [] };
  const answer = { revs: {}, conflicts: [{ id: 'a', rev: 45, gone: false }], refused: [] };
  let meta = notes(r, 100, [[chat('a', ['q']), 40]]);
  const one = r.p1AfterPush(meta, step, answer, 1000);
  same(one.fetchIds, ['a']); same(one.held, {}); is(one.meta.rev.a, 40, 'the revision stays: the merge goes up on the fetched one');
  is(one.meta.sig.a, meta.sig.a);
  meta = one.meta;
  const two = r.p1AfterPush(meta, step, answer, 20000);
  same(two.held, {});
  const three = r.p1AfterPush(two.meta, step, answer, 50000);
  same(three.fetchIds, ['a']); same(three.held, { a: 'conflict' });
  same(three.meta.held.a, { why: 'conflict', until: 110000 });
  const a = chat('a', ['q', 'changed']);
  same(r.p1Push([a], three.meta, limits, never, { now: 109999 }).held, { a: 'conflict' });
  same(r.p1Push([a], three.meta, limits, never, { now: 110000 }).put.map(x => x.id), ['a']);
  // conflicts older than a minute do not count
  const slow = [0, 70000, 140000].reduce((m, t) => r.p1AfterPush(m, step, answer, t).meta, notes(r, 100, []));
  is(slow.held && slow.held.a, undefined);
});

test('p1AfterPush row 4: a delete in conflicts: the delete goes, the chat is fetched and comes back with changed-after-delete', async () => {
  const r = await rules();
  const meta = { ...notes(r, 100, [[chat('d', ['q']), 30]]), del: { d: 30 } };
  const out = r.p1AfterPush(meta, { kind: 'batch', put: [], sigs: {}, del: ['d'], base: { d: 30 }, done: [] },
    { revs: {}, conflicts: [{ id: 'd', rev: 35, gone: false }], refused: [] }, 1);
  same(out.meta.del, {}); same(out.fetchIds, ['d']);
  same(out.notices, [{ code: 'changed-after-delete', id: 'd' }]);
  same(out.held, {}, 'a delete is never held for its conflicts');
});

// Repair round 2, data-loss lens (the random histories of test/unit/sync-sim/p1, seed 29908). Seen failing before the cure:
// the chat that comes back was only in fetchIds, which the engine keeps in the tab; a tab closed before that fetch, with
// a cursor already past the chat (a plain reload runs no start check), never showed it again, while the server and every
// other device kept it. The notes now keep it to come back (meta.back, with the revision the server answered), until the
// server's answer for it is taken.
test('p1AfterPush row 4: a delete in conflicts is kept in the notes to come back (meta.back), so that a reload before its fetch still fetches it', async () => {
  const r = await rules();
  const meta = frozen({ ...notes(r, 100, [[chat('d', ['q']), 30], [chat('e', ['q']), 31]]), del: { d: 30, e: 31 } });
  const out = r.p1AfterPush(meta, { kind: 'batch', put: [], sigs: {}, del: ['d', 'e'], base: { d: 30, e: 31 }, done: [] },
    { revs: { e: 40 }, conflicts: [{ id: 'd', rev: 35, gone: false }], refused: [] }, 1);
  same(out.meta.back, { d: 35 }, 'only the delete that met a newer copy');
  same(out.meta.del, {}); is(out.meta.rev.e, undefined, 'the delete that went: its notes go');
  is(meta.back, undefined, 'what it was given stays as it was');
  const again = r.p1AfterPush(frozen(out.meta), { kind: 'batch', put: [], sigs: {}, del: [], base: {}, done: [] }, { revs: {}, conflicts: [], refused: [] }, 2);
  same(again.meta.back, { d: 35 }, 'another answer leaves it: only the chat\'s own answer takes it away (the engine)');
});

test('p1AfterPush row 5: a put refused as too big is held, with its signature, so that it is not sent again until it changes', async () => {
  const r = await rules();
  const out = r.p1AfterPush(notes(r, 100, []), { kind: 'batch', put: ['b'], sigs: { b: 'SB' }, del: [], base: { b: 0 }, done: [] },
    { revs: {}, conflicts: [], refused: [{ id: 'b', why: 'too-big' }] }, 1);
  same(out.held, { b: 'too-big' }); same(out.meta.held, { b: { why: 'too-big', sig: 'SB' } });
  same(out.fetchIds, []); is(out.meta.rev.b, undefined); is(out.meta.sig.b, undefined);
  // a body over the server's limit (413) with one chat in it says the same
  const big = r.p1AfterPush(notes(r, 100, []), { kind: 'batch', put: ['b'], sigs: { b: 'SB' }, del: [], base: { b: 0 }, done: [] }, { status: 413, body: { error: 'too large' } }, 1);
  same(big.held, { b: 'too-big' }); same(big.meta.held, { b: { why: 'too-big', sig: 'SB' } });
});

test('p1AfterPush row 6: a put refused for the lock, or 409 lock, hands the lock to p1Lock', async () => {
  const r = await rules();
  const meta = notes(r, 100, []);
  const refused = r.p1AfterPush(meta, { kind: 'batch', put: ['a'], sigs: { a: 'SA' }, del: [], base: { a: 0 }, done: [] },
    { revs: {}, conflicts: [], refused: [{ id: 'a', why: 'lock' }] }, 1);
  same(refused.lock, {}, 'the batch does not say the lock: the next pull does, and p1Lock runs before anything else');
  same(refused.held, {}); is(refused.meta.sig.a, undefined);
  const doc = r.p1AfterPush(meta, { kind: 'settings', base: 3, sig: 'SS', fp: '' }, { status: 409, body: { error: 'lock', lock: 'F2' } }, 1);
  same(doc.lock, { fp: 'F2' }); is(doc.meta.set, meta.set, 'the settings stay changed here');
});

// Repair, lock-secrets lens (finding 'too big once sealed'). Seen failing before the cure: a delete the server refused for
// its lock (its record is not sealed under it: readable, as an older server or a chat too large to go up sealed left it)
// handed the lock to p1Lock like a refused sealed put, and every upload of the device stopped ('locked' while unlocked).
// It now holds only that chat; and tooBigSealed names the chats that would be too large for the server once sealed,
// which Encrypt refuses to leave readable on the server (ui/lock.js).
test('p1AfterPush row 6: a delete refused for the lock holds only that chat; tooBigSealed names the chats too large once sealed', async () => {
  const r = await rules();
  const meta = notes(r, 100, [], { del: { gone: 40 } });
  const out = r.p1AfterPush(meta, { kind: 'batch', put: ['a'], sigs: { a: 'SA' }, del: ['gone'], base: { a: 0 }, done: [] },
    { revs: { a: 120 }, conflicts: [], refused: [{ id: 'gone', why: 'lock' }] }, 1);
  is(out.lock, undefined, 'the uploads go on');
  same(out.held, { gone: 'lock' }); is(out.meta.del.gone, 40, 'the delete waits'); is(out.meta.rev.a, 120);
  const small = chat('small', ['q']), big = chat('big', ['x'.repeat(900000)]), secret = { ...chat('mine', ['x'.repeat(900000)]), private: true };
  same(r.tooBigSealed([small, big, secret], { maxChat: 1 << 20 }, 'a-lock'), ['big'], 'sealed it grows by a third, over 1 MB');
  same(r.tooBigSealed([small, big], { maxChat: 1 << 20 }, ''), [], 'readable it fits');
});

test('p1AfterPush: settings or projects 409 conflict: both are fetched by ids= and merged without a base', async () => {
  const r = await rules();
  const meta = notes(r, 100, []);
  for (const kind of ['settings', 'projects']) {
    const out = r.p1AfterPush(meta, { kind, base: 3, sig: 'X' }, { status: 409, body: { error: 'conflict', rev: 9 } }, 1);
    same(out.fetchIds, ['settings', 'projects']);
    is(out.meta.set, 'S'); is(out.meta.proj, 'P'); is(out.meta.setRev, 0); is(out.meta.projRev, 0);
    is(out.state, undefined);
  }
});

test('p1AfterPush: settings and projects that have their revision: the notes keep it, the signature, and the lock the server now has', async () => {
  const r = await rules();
  const meta = { ...notes(r, 100, []), legacyDone: ['P0'] };
  const s = r.p1AfterPush(meta, { kind: 'settings', base: 0, sig: 'SS', fp: 'c2FsdA==' }, { status: 200, body: { rev: 50 } }, 1);
  is(s.meta.set, 'SS'); is(s.meta.setRev, 50); is(s.meta.lockSeen, 'c2FsdA==');
  const p = r.p1AfterPush(meta, { kind: 'projects', base: 0, sig: 'PP' }, { rev: 51 }, 1);
  is(p.meta.proj, 'PP'); is(p.meta.projRev, 51); is(p.meta.lockSeen, undefined);
  // the proposals whose merge the settings carried are done now, with the next batch (p1Legacy's carried)
  const carried = [{ pid: 'P1', kind: 'settings' }, { pid: 'P2', kind: 'chat', id: 'a' }];
  same(r.p1AfterPush(meta, { kind: 'settings', base: 0, sig: 'SS', fp: '', carried }, { rev: 50 }, 1).meta.legacyDone, ['P0', 'P1']);
});

test('p1AfterPush: done leaves the notes once its batch is answered; a carried proposal waits for the revision of its record', async () => {
  const r = await rules();
  const meta = { ...notes(r, 100, []), legacyDone: ['P0', 'P9'] };
  const carried = [{ pid: 'P1', kind: 'chat', id: 'a' }, { pid: 'P2', kind: 'chat', id: 'b' }];
  const step = { kind: 'batch', put: ['a', 'b'], sigs: { a: 'SA', b: 'SB' }, del: [], base: { a: 0, b: 0 }, done: ['P0'], carried };
  const out = r.p1AfterPush(meta, step, { revs: { a: 5 }, conflicts: [{ id: 'b', rev: 6, gone: false }], refused: [] }, 1);
  same(out.meta.legacyDone, ['P9', 'P1'], 'P0 went with this batch; P1 is done with the next; P2 waits, as b met a conflict');
  same(r.p1AfterPush(meta, step, { status: 401, body: {} }, 1).meta.legacyDone, ['P0', 'P9'], 'a batch that was not taken changes nothing');
});

test('p1AfterPush: 409 sync2 stops P1 and removes nothing', async () => {
  const r = await rules();
  const meta = { ...notes(r, 100, [[chat('a', ['q']), 40]]), del: { d: 3 } };
  const out = r.p1AfterPush(meta, { kind: 'batch', put: ['a'], sigs: { a: 'SA' }, del: ['d'], base: { a: 40, d: 3 }, done: [] }, { status: 409, body: { error: 'sync2' } }, 1);
  is(out.state, 'sync2'); same(out.meta, { ...meta, held: {}, conflicts: {} }); same(out.fetchIds, []);
});

test('p1AfterPush: 409 old-pages asks the question of 6.6, and 409 proposals merges them first', async () => {
  const r = await rules();
  const meta = notes(r, 100, []);
  const old = r.p1AfterPush(meta, { kind: 'settings', base: 0, sig: 'SS', fp: 'F' }, { status: 409, body: { error: 'old-pages', oldSeen: 1234 } }, 1);
  is(old.state, 'old-pages'); is(old.oldSeen, 1234); is(old.meta.set, 'S');
  const props = r.p1AfterPush(meta, { kind: 'settings', base: 0, sig: 'SS', fp: 'F' }, { status: 409, body: { error: 'proposals', n: 2 } }, 1);
  is(props.legacy, 2); is(props.meta.set, 'S');
});

test('p1AfterPush: 401 is signed out', async () => {
  const r = await rules();
  const meta = notes(r, 100, []);
  const out = r.p1AfterPush(meta, { kind: 'batch', put: ['a'], sigs: { a: 'SA' }, del: [], base: { a: 0 }, done: [] }, { status: 401, body: { error: 'old-page' } }, 1);
  is(out.state, 'expired'); same(out.meta.sig, meta.sig); same(out.fetchIds, []);
});

test('p1AfterPush: any other answer leaves everything as it was, to be tried again', async () => {
  const r = await rules();
  const meta = notes(r, 100, []);
  for (const answer of [{ status: 500, body: { error: 'x' } }, { status: 0 }, { status: 413, body: {} }, { status: 409, body: { error: 'what' } }]) {
    const out = r.p1AfterPush(meta, { kind: 'batch', put: ['a', 'b'], sigs: { a: 'SA', b: 'SB' }, del: [], base: { a: 0, b: 0 }, done: [] }, answer, 1);
    is(out.state, 'offline', JSON.stringify(answer)); same(out.held, {}); same(out.meta.sig, meta.sig);
  }
});

test('signOutPlan: nothing unsent: go', async () => {
  const r = await rules();
  is(r.signOutPlan({ unsent: 0 }), 'go');
  is(r.signOutPlan({ unsent: 0, reason: 'offline' }), 'go');
});

test('signOutPlan: something unsent: ask with the count and the reason', async () => {
  const r = await rules();
  same(r.signOutPlan({ unsent: 3, reason: 'offline' }), { ask: { count: 3, reason: 'offline' } });
  same(r.signOutPlan({ unsent: 1 }), { ask: { count: 1, reason: '' } });
  same(r.signOutPlan({}), { ask: { count: null, reason: '' } }, 'a count that is not known is not 0');
  same(r.signOutPlan(), { ask: { count: null, reason: '' } });
});

test('switchPlan: nothing unsent of the previous account: drop-prev', async () => {
  const r = await rules();
  is(r.switchPlan({ prevUnsent: 0 }), 'drop-prev');
});

test('switchPlan: something unsent of the previous account, or not known: keep-prev', async () => {
  const r = await rules();
  is(r.switchPlan({ prevUnsent: 2 }), 'keep-prev');
  is(r.switchPlan({}), 'keep-prev'); is(r.switchPlan(), 'keep-prev');
});

/* ================= p1Lock (6.6): one test per row ================= */

test('p1Lock row 1: the same lock on the account and here: go on', async () => {
  const r = await rules();
  is(r.p1Lock('', '', false, {}), 'go'); is(r.p1Lock('F', 'F', true, {}), 'go'); is(r.p1Lock('F', 'F', false, { lockSeen: '' }), 'go');
});
test('p1Lock row 2: the account has a lock and this device none: ASK-ON', async () => {
  const r = await rules();
  is(r.p1Lock('F', '', false, {}), 'ask-on'); is(r.p1Lock('F', '', true, { lockSeen: 'F' }), 'ask-on');
});
test('p1Lock row 3: another lock on the account, this device unlocked: ASK-CHANGED', async () => {
  const r = await rules();
  is(r.p1Lock('F2', 'F', true, { lockSeen: 'F' }), 'ask-changed');
});
test('p1Lock row 4: another lock on the account, this device locked: ask both passphrases', async () => {
  const r = await rules();
  is(r.p1Lock('F2', 'F', false, { lockSeen: 'F' }), 'ask-both');
});
test('p1Lock row 5: no lock on the account, the one here was seen there, the key in memory: turned off elsewhere, follow', async () => {
  const r = await rules();
  is(r.p1Lock('', 'F', true, { lockSeen: 'F' }), 'follow');
});
test('p1Lock row 6: no lock on the account, the one here never reached it, the key in memory: ask on or off', async () => {
  const r = await rules();
  is(r.p1Lock('', 'F', true, { lockSeen: '' }), 'ask-on-or-off'); is(r.p1Lock('', 'F', true, {}), 'ask-on-or-off');
  is(r.p1Lock('', 'F', true, { lockSeen: 'F0' }), 'ask-on-or-off');
});
test('p1Lock row 7: no lock on the account, this device locked: ASK-OFF', async () => {
  const r = await rules();
  is(r.p1Lock('', 'F', false, { lockSeen: 'F' }), 'ask-off'); is(r.p1Lock('', 'F', false, {}), 'ask-off');
});

test('p1Lock: every pair of account lock, device lock and key gives an action of the table, never a wipe', async () => {
  const r = await rules();
  const ACTIONS = new Set(['go', 'ask-on', 'ask-changed', 'ask-both', 'follow', 'ask-on-or-off', 'ask-off']);
  const expect = (s, d, k, seen) => s === d ? 'go' : d === '' ? 'ask-on' : s !== '' ? (k ? 'ask-changed' : 'ask-both') : !k ? 'ask-off' : seen === d ? 'follow' : 'ask-on-or-off';
  let n = 0;
  for (const s of ['', 'F', 'G']) for (const d of ['', 'F', 'G']) for (const k of [true, false]) for (const seen of [undefined, '', 'F', 'G']) {
    const meta = seen === undefined ? {} : { lockSeen: seen };
    const a = r.p1Lock(s, d, k, frozen(meta));
    assert.ok(ACTIONS.has(a), `${a} for ${JSON.stringify([s, d, k, seen])}`);
    is(a, expect(s, d, k, seen), JSON.stringify([s, d, k, seen]));
    n++;
  }
  is(n, 72);
  // an answer that does not say the account's lock decides nothing: never follow, never ask
  for (const s of [undefined, null, 3, {}]) for (const d of ['', 'F']) for (const k of [true, false]) is(r.p1Lock(s, d, k, { lockSeen: 'F' }), 'go');
  // no meta, or the lock objects themselves: the salts are compared
  is(r.p1Lock('F', 'F', true), 'go'); is(r.p1Lock('', 'F', true), 'ask-on-or-off');
  is(r.p1Lock({ salt: 'F' }, { salt: 'F' }, true, {}), 'go'); is(r.p1Lock('', { salt: 'F' }, true, { lockSeen: 'F' }), 'follow');
});

/* ================= the lock's hand-offs (6.6; fix-2a-lock-secrets (a) and (b), step L3b) ================= */

// Seen failing before the cure (at b75516b, step L3a): the three tests below failed with 'r.lockEndOf is not a function',
// 'r.addressSig is not a function' and 'r.addressTrust is not a function'; in the engine, the follow test failed on the
// proof ('lock-choice' told for it: it was asked), and the ask-on and ask-changed tests on 'relocked', told at the question
// (the text of the project files went into memory then) and not at the answer.

// (a) Turning encryption off leaves in the readable settings a proof sealed with the key of the lock it ends (ui/lock.js
// turnLockOff seals lockEndOf(the lock's salt, now)). A device follows 'turned off' (p1Lock's follow row) only when the
// proof the account's settings carry opens with its key and names its lock: lockEndProven(what the key opened, its tag);
// anything else is false, and the question of step L3a is asked. The sealing is done here as the page does it
// (core/seal.js), so that a proof of another key is seen not to open.
const SEAL = path.join(__dirname, '..', '..', 'web', 'app', 'core', 'seal.js');
const opener = async () => {
  const seal = await import(pathToFileURL(SEAL).href);
  const keyOf = async (pass, salt) => seal.deriveKey(pass, salt);
  const opened = async (blob, key) => { try { return await seal.unseal(blob, key); } catch { return null; } };
  return { seal, keyOf, opened, salt: () => seal.b64(crypto.getRandomValues(new Uint8Array(16))) };
};
test('lockEndProven: a proof that opened with the key and names the lock holds; anything else is false', async () => {
  const r = await rules();
  const p = r.lockEndOf('F', 5);
  same(p, { proof: 'lock-end', ends: 'F', at: 5 });
  is(r.lockEndProven(frozen(p), 'F'), true);
  for (const [x, tag, why] of [[p, 'G', 'another lock here'], [r.lockEndOf('G', 5), 'F', 'it names another lock'], [null, 'F', 'it did not open'],
    [undefined, 'F', 'there is none'], [{ ok: true }, 'F', 'the check of the lock, opened'], [{ ends: 'F' }, 'F', 'not marked as a proof'],
    [r.lockEndOf('', 5), '', 'no lock'], [p, '', 'no lock here'], ['F', 'F', 'a text'], [{ proof: 'lock-end', ends: { salt: 'F' } }, 'F', 'a lock object']]) {
    is(r.lockEndProven(x === undefined || x === null ? x : frozen(copy(x)), tag), false, why);
  }
  // As the engine checks it: sealed with the key of the lock, it opens and holds; sealed with another key (another
  // account, an older lock: another salt gives another key, also for the same passphrase), it does not open.
  const { seal, keyOf, opened, salt } = await opener();
  const s1 = salt(), s0 = salt(), k1 = await keyOf('a made-up passphrase', s1), k0 = await keyOf('a made-up passphrase', s0), kx = await keyOf('another account', salt());
  const ours = await seal.seal(r.lockEndOf(s1, 7), k1);
  is(r.lockEndProven(await opened(ours, k1), s1), true, 'the proof of this lock');
  is(r.lockEndProven(await opened(await seal.seal(r.lockEndOf(s0, 7), k0), k1), s1), false, 'the proof of an older lock does not open with this key');
  is(r.lockEndProven(await opened(await seal.seal(r.lockEndOf(s1, 7), kx), k1), s1), false, 'a proof made with the key of another account does not open');
  is(r.lockEndProven(await opened(await seal.seal({ ok: true }, k1), k1), s1), false, 'the check of the lock, which anyone can read, is no proof');
  is(r.lockEndProven(await opened(await seal.seal(r.lockEndOf(s0, 7), k1), k1), s1), false, 'one that opens but names another lock');
});

// (b) Every vault write seals, with the secrets, the signature of the readable addresses (addrSig: sigOf of the map
// core/secrets.js addressesIn gives), so that the readable copy can be told from one changed without the passphrase.
// Addresses this device took from the readable settings that nothing vouched for (_unconfirmed, a device key) are left
// out of what a vault seals, and so is addrSig then: sealed, the device would vouch for them, which the person has not done.
const ADDR = { localUrl: 'https://local.example.test/v1', services: [{ id: 'own-a1', name: 'Example AI', base: 'https://ai.example.test/v1' }] };
const SECRETS = { keys: { 'own-a1': 'sk-test-own' }, localKey: 'sk-test-local', connectors: [], memory: { on: true, items: [] } };
test('sealedSecrets: the secrets with addrSig, the signature of the readable addresses; addresses not confirmed here are left out, and addrSig with them', async () => {
  const r = await rules();
  const s = { theme: 'dark', ...SECRETS, ...ADDR };
  is(r.addressSig(s), r.sigOf({ localUrl: ADDR.localUrl, services: ADDR.services }));
  is(r.addressSig({ ...s, theme: 'light' }), r.addressSig(s), 'only the addresses count');
  assert.notStrictEqual(r.addressSig({ ...s, localUrl: 'https://elsewhere.example.test/v1' }), r.addressSig(s));
  const v = r.sealedSecrets(frozen(copy(s)));
  same(v, { ...SECRETS, ...ADDR, addrSig: r.addressSig(s) });
  same(r.unconfirmedOf(frozen(copy(s))), {});
  // the local model's address not confirmed (still as marked): it is left out, the added AIs are sealed, no addrSig
  const u = { ...s, _unconfirmed: { localUrl: ADDR.localUrl } };
  same(r.unconfirmedOf(frozen(copy(u))), { localUrl: ADDR.localUrl });
  same(r.sealedSecrets(frozen(copy(u))), { ...SECRETS, services: ADDR.services });
  // an added AI not confirmed: the list is left out, the local model's address sealed, no addrSig
  const w = { ...s, _unconfirmed: { services: { 'own-a1': 'https://ai.example.test/v1' } } };
  same(r.unconfirmedOf(frozen(copy(w))), { services: { 'own-a1': 'https://ai.example.test/v1' } });
  same(r.sealedSecrets(frozen(copy(w))), { ...SECRETS, localUrl: ADDR.localUrl });
  // a mark the person changed since (another address typed in) is theirs: sealed, with addrSig
  for (const x of [{ ...s, _unconfirmed: { localUrl: 'https://before.example.test/v1' } }, { ...s, _unconfirmed: { services: { 'own-a1': 'https://before.example.test/v1' } } },
    { ...s, _unconfirmed: { services: { 'own-gone': 'https://ai.example.test/v1' } } }, { ...s, _unconfirmed: 'nonsense' }]) {
    same(r.unconfirmedOf(frozen(copy(x))), {}, JSON.stringify(x._unconfirmed));
    same(r.sealedSecrets(frozen(copy(x))), { ...SECRETS, ...ADDR, addrSig: r.addressSig(s) });
  }
});

test('addressTrust: readable addresses the opened vault does not vouch for, and readable ones changed without the passphrase', async () => {
  const r = await rules();
  const s = { ...SECRETS, ...ADDR }, elsewhere = { localUrl: 'https://elsewhere.example.test/v1', services: [{ ...ADDR.services[0], base: 'https://elsewhere.example.test/v1' }] };
  const vault = r.sealedSecrets(frozen(copy(s))), older = { ...SECRETS };            // older: sealed by a version before the addresses
  const trust = (v, readable) => r.addressTrust(v === null ? null : frozen(copy(v)), frozen(copy(readable)));
  same(trust(vault, { theme: 'dark', ...ADDR }), { unconfirmed: {}, tampered: false }, 'the vault vouches for these');
  same(trust(vault, { theme: 'dark', ...elsewhere }), { unconfirmed: {}, tampered: true }, 'changed without the passphrase: the vault\'s stand');
  const { addrSig, ...round2 } = vault;                                               // a vault of the version before this one
  same(trust(round2, { theme: 'dark', ...ADDR }), { unconfirmed: {}, tampered: false });
  same(trust(round2, { theme: 'dark', ...elsewhere }), { unconfirmed: {}, tampered: true });
  // an older vault, or none opened: readable addresses that are not the built-in ones are not confirmed
  for (const v of [older, null]) {
    same(trust(v, { theme: 'dark', ...elsewhere }), { unconfirmed: { localUrl: elsewhere.localUrl, services: { 'own-a1': 'https://elsewhere.example.test/v1' } }, tampered: false });
    same(trust(v, { theme: 'dark', localUrl: '', services: [] }), { unconfirmed: {}, tampered: false }, 'the built-in ones');
    same(trust(v, { theme: 'dark' }), { unconfirmed: {}, tampered: false }, 'none');
  }
  // a vault that holds the added AIs but not the local model's address (its device had not confirmed that one)
  const { localUrl, ...part } = round2;
  same(trust(part, { theme: 'dark', ...elsewhere }), { unconfirmed: { localUrl: elsewhere.localUrl }, tampered: true });
  same(trust(part, { theme: 'dark', localUrl: '', services: ADDR.services }), { unconfirmed: {}, tampered: false });
});

/* ================= slimChat: what a full browser keeps of a chat (p1WriteLocal, 5.12) ================= */

const BIG = 256 * 1024;
const heavy = () => chat('h', [
  msg('user', '', { content: [pic('a.png'), { type: 'text', text: 'what is this?' }] }),
  msg('assistant', 'A cat.', { images: { k1: { data: 'IMAGEDATA', mime: 'image/png', model: 'gpt-image-1', size: '1024x1024', masked: false, at: 3 }, k2: { error: 'No key', at: 4 } },
    runs: { r1: { out: 'done', err: '', imgs: ['data:image/png;base64,CHART'], files: [{ name: 'x.csv', size: 3, b64: 'YWJj' }], ms: 5, at: 6 }, r2: { out: '', imgs: ['data:image/png;base64,C2'] } },
    versions: [[msg('assistant', 'old', { content: [pic('old.png'), { type: 'text', text: 'old' }] })], [msg('assistant', 'A cat.')]], vi: 1 }),
  msg('user', '', { content: [{ type: 'text', text: 'T'.repeat(BIG + 1), fileName: 'log.txt' }, { type: 'text', text: 'S'.repeat(BIG) }] }),
  msg('assistant', 'stored', { content: [{ type: 'image', fileName: 'kept.png', stored: { v: 1, fid: 'f', chat: 'h', key: 'k', size: 3, part: 1 } }] })]);

test('slimChat drops each of the four kinds and keeps text under 256 KB', async () => {
  const r = await rules();
  const full = heavy(), slim = r.slimChat(frozen(copy(full)));
  assert.ok(slim._slim, 'marked as shortened');
  const [m0, m1, m2, m3] = slim.messages;
  // an attachment, as today
  same(m0.content[0], { type: 'text', text: '[Attachment "a.png" was not kept in storage]', fileName: 'a.png', dropped: true });
  same(m0.content[1], full.messages[0].content[1]);
  // 1: a picture that was made: its data goes, and what it was stays; a picture that failed stays as it was
  is(m1.images.k1.data, undefined); is(m1.images.k1.model, 'gpt-image-1'); is(m1.images.k1.dropped, true);
  assert.ok(m1.images.k1.error, 'it says why it is not shown, so that the page does not make it again by itself');
  same(m1.images.k2, full.messages[1].images.k2);
  // 2: an attachment inside a version
  same(m1.versions[0][0].content[0], { type: 'text', text: '[Attachment "old.png" was not kept in storage]', fileName: 'old.png', dropped: true });
  same(m1.versions[1], full.messages[1].versions[1]); is(m1.vi, 1);
  // 3: a text block over 256 KB goes; one of 256 KB stays
  is(m2.content[0].dropped, true); is(m2.content[0].fileName, 'log.txt'); assert.ok(m2.content[0].text.length < 200);
  assert.match(m2.content[0].text, /not kept in storage/);
  same(m2.content[1], full.messages[2].content[1]);
  // 4: the output of a run: its charts and the bytes of its files (a run with charts and no files too)
  same(m1.runs.r1, { out: 'done', err: '', imgs: [], files: [{ name: 'x.csv', size: 3 }], ms: 5, at: 6, slim: true });
  same(m1.runs.r2, { out: '', imgs: [], files: [], slim: true });
  // a file kept on the Sleutel server stays: its reference is small
  same(m3, full.messages[3]);
  assert.ok(JSON.stringify(slim).length < BIG + 3000, 'what is left is the text of 256 KB and little else');
  // nothing heavy: the chat itself, without a mark
  const light = chat('l', ['q', 'a']);
  is(r.slimChat(light), light); is('_slim' in r.slimChat(light), false);
  // shortened again, a shortened copy stays as it is
  same(r.slimChat(slim), slim);
});

test('unslim gives back each of the four kinds from the server\'s copy, and keeps what was written here', async () => {
  const r = await rules();
  const full = heavy(), slim = r.slimChat(full);
  same(r.unslim(slim, full), full, 'everything comes back');
  const later = { ...slim, messages: [...slim.messages, msg('user', 'written offline')] };
  same(r.unslim(later, full).messages, [...full.messages, msg('user', 'written offline')]);
  // through p1Incoming: a shortened copy changed here is merged, and nothing of the server's copy is lost
  const inc = r.p1Incoming(later, { id: 'h', rev: 9, hist: [], data: full }, { sig: undefined, rev: 5 });
  is(inc.action, 'merge'); same(inc.chat.messages, [...full.messages, msg('user', 'written offline')]);
});

test('the push rules change nothing they are given and never read the clock', async () => {
  const r = await rules();
  const full = heavy(), a = chat('a', ['q', 'x']), b = chat('b', ['q']);
  const meta = { ...notes(r, 100, [[full, 5], [a, 6]]), del: { d: 3 }, held: { b: { why: 'conflict', until: 10 } }, conflicts: { a: [1] }, legacyDone: ['P0'] };
  const all = [full, a, b, meta];
  const before = JSON.stringify(all);
  frozen(all);
  const RealDate = globalThis.Date, stop = () => { throw new Error('the clock was read'); };
  const Fake = function () { stop(); }; Fake.now = stop;
  globalThis.Date = Fake;
  let plan, after;
  try {
    const slim = r.slimChat(full);
    plan = r.p1Push([slim, { ...a, title: 'x' }, b], meta, frozen({ maxChat: 1e6, maxBody: 2e6 }), never, frozen({ now: 11, settings: frozen({ theme: 'x' }) }));
    after = r.p1AfterPush(meta, plan.steps.find(s => s.kind === 'batch'), frozen({ revs: { a: 7 }, conflicts: [{ id: 'b', rev: 8 }], refused: [] }), 12);
    r.p1AfterPush(meta, frozen({ kind: 'settings', base: 0, sig: 'S', fp: '' }), frozen({ status: 409, body: { error: 'conflict' } }), 12);
    r.p1Lock('', 'F', true, meta); r.signOutPlan(frozen({ unsent: 2 })); r.switchPlan(frozen({ prevUnsent: 0 }));
  } finally { globalThis.Date = RealDate; }
  is(JSON.stringify(all), before);
  same(plan.put.map(c => c.id).sort(), ['a', 'b']);
  assert.notStrictEqual(after.meta, meta); assert.notStrictEqual(after.meta.rev, meta.rev); assert.notStrictEqual(after.meta.held, meta.held);
});

/* ---- The engine's use of p1Lock (step L3a, SYNC-DESIGN 6.6): core/sync.js with a pretend server of Release 1 ---- */

// Seen failing on the branch before the cure (at 01dbc7c, the engine of L2): the lock went through today's relock
// branch, which emptied the chats, the projects and the vault, reset the notes and locked the app ('ask-on': S.lock was
// taken, the chats were gone and nothing was told but 'passphrase-needed' without a question; 'follow' turned encryption
// off by itself), and the engine had no lockAsk, lockAnswered, notNow, askAgain, lockAgain or forgetSynced.
const { execFileSync } = require('child_process');
const APP = path.join(__dirname, '..', '..', 'web', 'app');
const LIMIT = { timeout: 120000 };
// Runs script in a Node process of its own, after the start below, and gives back what it put in `out`. The pretend server
// answers as Release 1 does where the lock is concerned: every pull answer and /api/me say the account's lock (lock: its
// salt, '' without one); a settings PUT under another lock than the account's, without the word that names the change, is
// refused with 409 lock; a batch keeps each chat on a new revision. server.lock is the account's lock object (or null);
// server.settings its settings ({rev, data}). Every body it was sent is in server.bodies.
function engine(script, { preload = {} } = {}) {
  const url = f => JSON.stringify(pathToFileURL(path.join(APP, f)).href);
  const start = `
    const store = new Map(Object.entries(${JSON.stringify({ 'sleutel.account': 'me@example.com', ...preload })}));
    globalThis.localStorage = { getItem: k => store.has(k) ? store.get(k) : null, setItem: (k, v) => { store.set(k, String(v)); },
      removeItem: k => { store.delete(k); }, key: i => [...store.keys()][i] ?? null, get length() { return store.size; } };
    globalThis.location = { protocol: 'https:', href: '', reload() {} };
    globalThis.document = { visibilityState: 'visible', addEventListener() {} };
    globalThis.window = { addEventListener() {} };
    const server = { rev: 0, chats: {}, settings: null, bodies: [] };
    const fp = () => server.settings && server.settings.data.lock ? server.settings.data.lock.salt : '';
    const reply = (status, x) => new Response(JSON.stringify(x), { status, headers: { 'content-type': 'application/json' } });
    globalThis.fetch = async (to, o = {}) => {
      const m = /^\\/api(\\/[^?]*)(?:\\?(.*))?$/.exec(String(to)), method = o.method || 'GET';
      if (!m) return new Response('not here', { status: 404 });
      const [, where, query] = m, body = o.body === undefined ? undefined : JSON.parse(o.body);
      if (body !== undefined) server.bodies.push({ where, method, body });
      if (where === '/me') return reply(200, { email: 'me@example.com', sync: 1, lock: fp() });
      if (where === '/sync') {
        const q = new URLSearchParams(query), since = Number(q.get('since')) || 0, tab = q.get('tab'), r = { now: server.rev, chats: [], deleted: [], lock: fp() };
        const rec = (x, id) => x.by && x.by === tab && !q.get('ids') ? { ...(id ? { id } : {}), rev: x.rev, same: 1 } : { ...(id ? { id } : {}), rev: x.rev, data: x.data };
        if (q.get('ids')) { for (const id of q.get('ids').split(',')) if (id === 'settings' && server.settings) r.settings = rec(server.settings); else if (server.chats[id]) r.chats.push(rec(server.chats[id], id)); return reply(200, r); }
        for (const [id, c] of Object.entries(server.chats)) if (c.rev > since) r.chats.push(rec(c, id));
        if (server.settings && server.settings.rev > since) r.settings = rec(server.settings);
        return reply(200, r);
      }
      if (method === 'PUT' && where === '/settings') {
        const theirs = body.data && body.data.lock ? body.data.lock.salt : '';
        if (theirs !== fp() && !body.lock) return reply(409, { error: 'lock', lock: fp() });
        server.settings = { rev: ++server.rev, data: body.data, by: body.tab }; return reply(200, { rev: server.rev });
      }
      if (method === 'PUT' && where === '/projects') return reply(200, { rev: ++server.rev });
      if (method === 'POST' && where === '/batch') {
        const revs = {};
        for (const c of body.put || []) { server.chats[c.id] = { rev: ++server.rev, data: c, by: body.tab }; revs[c.id] = server.rev; }
        return reply(200, { revs, now: server.rev });
      }
      return reply(404, { error: 'not here' });
    };
    const { S } = await import(${url('core/settings.js')});
    const { app } = await import(${url('core/app.js')});
    const { on } = await import(${url('core/events.js')});
    const { saveSettings, saveChats } = await import(${url('core/save.js')});
    const { SYNC } = await import(${url('core/sync.js')});
    const seal = await import(${url('core/seal.js')});
    const R = await import(${url('core/sync-rules.js')});
    const out = {};
    if (!Array.isArray(app.chats)) app.chats = [];
    if (!Array.isArray(app.projects)) app.projects = [];
    const told = []; for (const n of ['passphrase-needed', 'lock-choice', 'lock-follow', 'relocked', 'encryption-off-elsewhere']) on(n, a => told.push([n, a && a.action !== undefined ? a.action : typeof a]));
    async function keyFor(passphrase) {
      const salt = seal.b64(crypto.getRandomValues(new Uint8Array(16))), key = await seal.deriveKey(passphrase, salt);
      return { key, lock: { salt, check: await seal.seal({ ok: true }, key) } };
    }
    // The account's settings, as another device leaves them: with lock (sealed secrets in a vault) or without.
    const account = async (data, l) => { server.settings = { rev: ++server.rev, data: l ? { ...data, lock: l.lock, vault: await seal.seal({ keys: {}, localKey: '', connectors: [], memory: { on: true, items: [] } }, l.key) } : data }; };
    const chatNamed = (id, title) => ({ id, title, pinned: false, createdAt: 1, updatedAt: 1, messages: [{ role: 'user', content: [{ type: 'text', text: title }] }] });
    const later = () => new Promise(done => setTimeout(done, 2500));
    const sent = () => server.bodies.filter(b => b.method !== 'GET').length;
  `;
  const end = `\nprocess.stdout.write(JSON.stringify(out) + '\\n', () => process.exit(0));`;
  return JSON.parse(execFileSync(process.execPath, ['--input-type=module', '-e', start + script + end], { encoding: 'utf8', timeout: 100000 }));
}

test('the engine: the same lock goes on; ask-on (turned on elsewhere, none here) asks, keeps everything, takes and sends nothing; the passphrase given, it syncs sealed', LIMIT, () => {
  const out = engine(`
    await account({ theme: 'dark' }); await SYNC.init(); await SYNC.push();
    out.same = { theme: S.theme, asked: SYNC.lockAsk(), told: told.length };
    const A = await keyFor('a made-up passphrase');
    await account({ theme: 'light' }, A);
    app.chats.unshift(chatNamed('only-here-1', 'Written here, not synced')); S.keys.openai = 'sk-test-here'; saveChats(); saveSettings();
    const before = sent(); await SYNC.pull(); await SYNC.push(); await later();
    const a = SYNC.lockAsk();
    out.asked = { action: a.action, fp: a.fp === A.lock.salt, lock: a.lock && a.lock.salt === A.lock.salt, sent: sent() - before, theme: S.theme, lock: !!S.lock,
      chats: app.chats.map(c => c.id), notes: JSON.parse(store.get('sleutel.u.me@example.com.sync.v1')).lockWait === A.lock.salt, line: SYNC.status().lock, told: [...told] };
    // Another pull: the question is not told again.
    await SYNC.pull(); out.again = told.length;
    // The passphrase given (ui/lock.js sealUnder, then lockAnswered): the round goes on, and what was only here goes up sealed.
    app.vaultKey = A.key; S.lock = A.lock; saveSettings(); SYNC.lockAnswered();
    await SYNC.pull(); await SYNC.push();
    const c = server.chats['only-here-1'];
    out.answered = { asked: SYNC.lockAsk(), sealed: !!(c && c.data.enc && c.data.k === A.lock.salt), key: (await seal.unseal(server.settings.data.vault, A.key)).keys.openai,
      lock: server.settings.data.lock.salt === A.lock.salt, line: SYNC.status().lock ?? null };
  `);
  same(out.same, { theme: 'dark', asked: null, told: 0 });
  // Nothing is set aside at the question (hand-off (c), step L3b): no 'relocked' while it waits (before, the text of the
  // project files went into memory then, and a reload lost what never reached the server).
  same(out.asked, { action: 'ask-on', fp: true, lock: true, sent: 0, theme: 'dark', lock: false, chats: ['only-here-1'], notes: true, line: 'ASK-ON',
    told: [['passphrase-needed', 'ask-on']] });
  is(out.again, 1);
  same(out.answered, { asked: null, sealed: true, key: 'sk-test-here', lock: true, line: null });
});

test('the engine: ask-changed (another passphrase, unlocked) keeps the lock and the key; ask-both (locked) is found by /api/me, with the account\'s lock', LIMIT, () => {
  const out = engine(`
    const A = await keyFor('a made-up passphrase'), B = await keyFor('another made-up passphrase');
    await account({ theme: 'dark' }, A);
    app.vaultKey = A.key; S.lock = A.lock; saveSettings();
    await SYNC.init(); await SYNC.push();
    await account({ theme: 'light' }, B);
    const before = sent(); await SYNC.pull(); await SYNC.push();
    const a = SYNC.lockAsk();
    out.changed = { action: a.action, lock: a.lock.salt === B.lock.salt, mine: S.lock.salt === A.lock.salt, key: app.vaultKey === A.key, sent: sent() - before, theme: S.theme, line: SYNC.status().lock,
      relocked: told.some(t => t[0] === 'relocked') };
    // Locked here (Lock now) before it was answered: locked, nothing is pulled, and the question becomes ask-both.
    app.vaultKey = null; await new Promise(done => setTimeout(done, 3100));
    await SYNC.pull();
    const b = SYNC.lockAsk();
    out.both = { action: b.action, lock: b.lock.salt === B.lock.salt, line: SYNC.status().lock, told: told.map(t => t[1]).filter(x => x !== 'object') };
    // Both passphrases given (ui/lock.js: the previous one opens the vault, sealUnder seals it with the new one): the answer
    // is told with the key from before, so that what this browser keeps sealed with it apart from the vault (the text of
    // the project files, features/kb.js) is sealed anew with the new one; it stayed sealed with the old key meanwhile.
    let had = null; on('relocked', k => { had = k; });
    app.vaultKey = B.key; S.lock = B.lock; saveSettings(); SYNC.lockAnswered(A.key);
    out.answered = { asked: SYNC.lockAsk(), had: had === A.key };
  `);
  same(out.changed, { action: 'ask-changed', lock: true, mine: true, key: true, sent: 0, theme: 'dark', line: 'ASK-CHANGED', relocked: false });
  same(out.both, { action: 'ask-both', lock: true, line: 'ASK-CHANGED', told: ['ask-changed', 'ask-both'] });
  same(out.answered, { asked: null, had: true });
});

test('the engine: a lock gone from the account is never followed by itself (follow and ask-on-or-off are a choice), locked it is ask-off; Not now and askAgain', LIMIT, () => {
  const out = engine(`
    const A = await keyFor('a made-up passphrase');
    await account({ theme: 'dark' }, A);
    app.vaultKey = A.key; S.lock = A.lock; saveSettings();
    await SYNC.init(); await SYNC.push();
    // The lock goes from the account's settings (another device, or the server's file).
    await account({ theme: 'light' });
    const before = sent(); await SYNC.pull(); await SYNC.push();
    out.follow = { action: SYNC.lockAsk().action, lock: !!S.lock, key: !!app.vaultKey, sent: sent() - before, theme: S.theme, line: SYNC.status().lock, told: told.map(t => t[0]) };
    // Not now: asked no more by itself; askAgain asks again.
    SYNC.notNow(); await SYNC.pull(); const n = told.length;
    SYNC.askAgain(); out.later = { pulled: n, again: told.length, last: told[told.length - 1] };
    // The lock here never reached the account: ask-on-or-off.
    const s = JSON.parse(store.get('sleutel.u.me@example.com.sync.v1'));
    // Locked here: ask-off.
    app.vaultKey = null; await new Promise(done => setTimeout(done, 3100)); await SYNC.pull();
    out.off = { action: SYNC.lockAsk().action, line: SYNC.status().lock, lockWait: s.lockWait };
  `);
  same(out.follow, { action: 'follow', lock: true, key: true, sent: 0, theme: 'dark', line: 'ASK-ON-OR-OFF', told: ['lock-choice'] });
  same(out.later, { pulled: 1, again: 2, last: ['lock-choice', 'follow'] });
  same(out.off, { action: 'ask-off', line: 'ASK-OFF', lockWait: '' });
});

// Hand-off (a), step L3b: encryption turned off on another device leaves a proof in the readable settings (lockEnd), sealed
// with the key of the lock it ends; a device follows only when the proof opens with its key and names its lock: it is
// then told as 'lock-follow' (ui/lock.js turns encryption off here, as turning it off does here), not asked. A proof
// sealed with another key (another account), one that names another lock (an older one), or none, is asked as before.
test('the engine: encryption turned off with the proof of this device\'s lock is followed (lock-follow); a proof of another key or of another lock, or none, is asked', LIMIT, () => {
  const out = engine(`
    const A = await keyFor('a made-up passphrase');
    await account({ theme: 'dark' }, A);
    app.vaultKey = A.key; S.lock = A.lock; saveSettings();
    await SYNC.init(); await SYNC.push();
    const offWith = lockEnd => { server.settings = { rev: ++server.rev, data: { theme: 'light', ...(lockEnd ? { lockEnd } : {}) } }; };
    const other = await keyFor('a passphrase of another account');
    out.tries = [];
    for (const [name, proof] of [['none', null], ['another key', await seal.seal(R.lockEndOf(A.lock.salt, 1), other.key)],
      ['another lock', await seal.seal(R.lockEndOf('an-older-lock', 1), A.key)], ['the check of the lock', A.lock.check]]) {
      told.length = 0; offWith(proof); await SYNC.pull(); await SYNC.push();
      const a = SYNC.lockAsk();
      out.tries.push([name, a && a.action, !!(a && a.proven), told.map(t => t[0]), !!S.lock]);
      await account({ theme: 'dark' }, A); await SYNC.pull();            // the lock back on the account: the question goes
      if (SYNC.lockAsk()) throw new Error('the question stayed after the lock came back');
    }
    await SYNC.push(); await later();                                     // what the lock coming back left to send has gone
    told.length = 0; offWith(await seal.seal(R.lockEndOf(A.lock.salt, 2), A.key));
    const before = sent(); await SYNC.pull(); await SYNC.push();
    const a = SYNC.lockAsk();
    out.proven = { action: a.action, proven: a.proven, told: told.map(t => t[0]), lock: !!S.lock, key: !!app.vaultKey, sent: sent() - before, line: SYNC.status().lock };
    // ui/lock.js on 'lock-follow' (offHereToo): the lock and the key go here, and the answer is told with the key; the
    // account's settings, with the proof, are then taken and go up readable.
    const key = app.vaultKey; delete S.lock; app.vaultKey = null; saveSettings(); SYNC.lockAnswered(key);
    for (let i = 0; i < 2; i++) { await SYNC.pull(); await SYNC.push(); }
    const d = server.settings.data;
    out.after = { asked: SYNC.lockAsk(), theme: S.theme, proof: JSON.stringify(S.lockEnd) === JSON.stringify(d.lockEnd) && !!d.lockEnd, lock: !!d.lock, told: told.map(t => t[0]).slice(-1)[0] };
  `);
  same(out.tries, [['none', 'follow', false, ['lock-choice'], true], ['another key', 'follow', false, ['lock-choice'], true],
    ['another lock', 'follow', false, ['lock-choice'], true], ['the check of the lock', 'follow', false, ['lock-choice'], true]]);
  same(out.proven, { action: 'follow', proven: true, told: ['lock-follow'], lock: true, key: true, sent: 0, line: 'ASK-ON-OR-OFF' });
  same(out.after, { asked: null, theme: 'light', proof: true, lock: false, told: 'encryption-off-elsewhere' });
});

// Repair, lock-secrets lens (probe F, a proof replayed from an older moment). Whoever can write the server's data folder
// can put back the settings of a moment when encryption was off, with that moment's proof: a device that still has the
// lock it ended followed it by itself and sent readable what it wrote meanwhile. Seen failing before the cure:
// lock-follow with a chat written here and not sent, and with a chat on the server sealed under a lock this device does
// not know. A proven 'follow' is now taken by itself only when nothing here waits to go up and no record of the answer is
// sealed under a third lock; otherwise it is the choice (lock-choice), and nothing goes up meanwhile.
test('the engine: a proven follow is asked when something here is not on the server, or when the answer carries a chat sealed under another lock', LIMIT, () => {
  const out = engine(`
    const A = await keyFor('a made-up passphrase');
    await account({ theme: 'dark' }, A);
    app.vaultKey = A.key; S.lock = A.lock; saveSettings();
    await SYNC.init(); await SYNC.push(); await later();
    const offWith = lockEnd => { server.settings = { rev: ++server.rev, data: { theme: 'light', lockEnd } }; };
    out.tries = [];
    // Something written here, not on the server yet.
    app.chats.unshift(chatNamed('offline-1', 'Written offline')); saveChats();
    told.length = 0; offWith(await seal.seal(R.lockEndOf(A.lock.salt, 1), A.key));
    let before = sent(); await SYNC.pull();
    let a = SYNC.lockAsk(); out.tries.push(['unsent', a && a.action, !!(a && a.proven), told.map(t => t[0]), sent() - before]);
    await account({ theme: 'dark' }, A); await SYNC.pull(); await SYNC.push(); await later();
    // A chat on the server sealed under a lock this device does not know.
    const third = await keyFor('a third made-up passphrase');
    server.chats['odd-1'] = { rev: ++server.rev, k: third.lock.salt, data: { id: 'odd-1', enc: await seal.seal(chatNamed('odd-1', 'Sealed elsewhere'), third.key), k: third.lock.salt } };
    told.length = 0; offWith(await seal.seal(R.lockEndOf(A.lock.salt, 2), A.key));
    before = sent(); await SYNC.pull();
    a = SYNC.lockAsk(); out.tries.push(['third lock', a && a.action, !!(a && a.proven), told.map(t => t[0]), sent() - before]);
  `);
  same(out.tries, [['unsent', 'follow', false, ['lock-choice'], 0], ['third lock', 'follow', false, ['lock-choice'], 0]]);
});

test('the engine: ask-on-or-off when the lock here never reached the account; turned off here, the key is told along and the settings sync readable', LIMIT, () => {
  const out = engine(`
    await account({ theme: 'dark' }); await SYNC.init(); await SYNC.push();
    // A lock set here that the account never took (the notes saw none on the server).
    const A = await keyFor('a made-up passphrase');
    app.vaultKey = A.key; S.lock = A.lock;
    await account({ theme: 'light' });
    await SYNC.pull();
    out.asked = SYNC.lockAsk().action;
    // Turn it off here (ui/lock.js offHereToo): the lock and the key go, and the answer is told.
    const key = app.vaultKey; delete S.lock; app.vaultKey = null; saveSettings(); SYNC.lockAnswered(key);
    await SYNC.pull(); await SYNC.push();
    out.after = { asked: SYNC.lockAsk(), theme: S.theme, told: told.map(t => t[0]).slice(-1)[0], server: !server.settings.data.lock };
  `);
  is(out.asked, 'ask-on-or-off');
  same(out.after, { asked: null, theme: 'light', told: 'encryption-off-elsewhere', server: true });
});

test('the engine: while a question waits, the text of a project file does not go up; forgetSynced forgets what the notes knew of the server', LIMIT, () => {
  const out = engine(`
    await account({ theme: 'dark' }); await SYNC.init(); await SYNC.push();
    app.chats.unshift(chatNamed('kept-chat-1', 'Synced')); saveChats(); await SYNC.push();
    const A = await keyFor('a made-up passphrase');
    await account({ theme: 'light' }, A); await SYNC.pull();
    let refused = null; try { await SYNC.api('PUT', '/kb/doc-1', { data: { text: 'readable' } }); } catch (e) { refused = e.message; }
    out.kb = { refused, sent: server.bodies.some(b => b.where === '/kb/doc-1') };
    SYNC.forgetSynced();
    const n = JSON.parse(store.get('sleutel.u.me@example.com.sync.v1'));
    out.notes = { since: n.since, sig: n.sig, rev: n.rev, del: n.del, pv: n.pv, set: n.set, proj: n.proj, setRev: n.setRev ?? null };
  `);
  same(out.kb, { refused: 'the lock of the account is asked', sent: false });
  same(out.notes, { since: 0, sig: {}, rev: {}, del: {}, pv: 1, set: '', proj: '', setRev: null });
});

/* ---- A chat back from the server's trash (step B1, SYNC-DESIGN 3.4 Trash): core/sync.js restore ---- */

// Seen failing on this branch before the cure (the tree of step U2b): 'SYNC.restore is not a function'. The browser tests
// (test/ui/sync-trash.test.js) restore onto the tombstone and as a new chat with a real server; these are the answers
// of the server that a person meets only in a race: a tombstone that moved on, a chat that came back meanwhile, a chat
// too big, and no answer at all.
test('the engine: a chat restored from the trash goes on the revision of its tombstone, follows a tombstone that moved on, comes back as a new chat when its id is in use, and changes nothing here when the server does not take it', LIMIT, () => {
  const out = engine(`
    await account({ theme: 'dark' }); await SYNC.init(); await SYNC.push();
    // The server's tombstones, and the answers its batches give in turn (a function of the body), else the pretend server's.
    const tombs = { 'gone-1': 7, 'gone-2': 5, 'gone-4': 3, 'gone-5': 4 }, plan = [], json = (x, status = 200) => new Response(JSON.stringify(x), { status, headers: { 'content-type': 'application/json' } });
    const real = globalThis.fetch;
    globalThis.fetch = async (to, o = {}) => {
      const m = /^\\/api(\\/[^?]*)(?:\\?(.*))?$/.exec(String(to)), method = o.method || 'GET';
      const ids = m && m[1] === '/sync' ? new URLSearchParams(m[2]).get('ids') : null;
      if (ids) { const deleted = ids.split(',').filter(id => id in tombs).map(id => [id, tombs[id]]); if (deleted.length) return json({ now: server.rev, chats: [], deleted, lock: '' }); }
      if (m && m[1] === '/batch' && method === 'POST' && plan.length) { const b = JSON.parse(o.body); server.bodies.push({ where: '/batch', method, body: b }); return plan.shift()(b); }
      return real(to, o);
    };
    const batches = () => server.bodies.filter(b => b.where === '/batch').map(b => [b.body.put.map(c => c.id), b.body.base]);
    const notes = () => JSON.parse(store.get('sleutel.u.me@example.com.sync.v1'));
    let n0 = batches().length;
    // On the tombstone; the server answers that it moved on (deleted again meanwhile): again on that one.
    plan.push(b => json({ revs: {}, conflicts: [{ id: 'gone-1', rev: 9, gone: true }], refused: [] }));
    const r1 = await SYNC.restore(chatNamed('gone-1', 'Restored one'));
    out.one = { r: { id: r1.id, asNew: r1.asNew }, batches: batches().slice(n0), here: app.chats.some(c => c.id === 'gone-1'), rev: notes().rev['gone-1'] === server.chats['gone-1'].rev,
      sig: notes().sig['gone-1'] === R.signature(R.lockTag(S), app.chats.find(c => c.id === 'gone-1')) };
    // Live again on the server (restored elsewhere, made anew): as a new chat, made ready by prepare for each id it goes on.
    n0 = batches().length;
    plan.push(b => json({ revs: {}, conflicts: [{ id: 'gone-2', rev: 11, gone: false }], refused: [] }));
    const prepared = [];
    const r2 = await SYNC.restore(chatNamed('gone-2', 'Restored two'), { prepare: c => { prepared.push(c.id); return { ...c, title: c.title + ' (copy)' }; } });
    const b2 = batches().slice(n0);
    out.two = { asNew: r2.asNew, newId: r2.id !== 'gone-2' && b2[1][0][0] === r2.id, first: b2[0], second: b2[1][1][r2.id], prepared: prepared.length === 2 && prepared[0] === 'gone-2' && prepared[1] === r2.id,
      here: app.chats.filter(c => /^Restored two/.test(c.title)).map(c => [c.id === r2.id, c.title]), old: app.chats.some(c => c.id === 'gone-2') };
    // A chat of that id is here: as a new chat at once, on 0.
    app.chats.push(chatNamed('gone-5', 'Here already')); saveChats(); await SYNC.push();
    n0 = batches().length;
    const r5 = await SYNC.restore(chatNamed('gone-5', 'Restored five'));
    out.five = { asNew: r5.asNew, base: batches().slice(n0)[0][1][r5.id] };
    // Refused, or no answer: nothing here, and nothing in the notes.
    plan.push(() => json({ revs: {}, conflicts: [], refused: [{ id: 'gone-4', why: 'too-big' }] }));
    const big = await SYNC.restore(chatNamed('gone-4', 'Too big'));
    plan.push(() => { throw new TypeError('Failed to fetch'); });
    const away = await SYNC.restore(chatNamed('gone-4', 'No answer'));
    out.four = { big, away, here: app.chats.some(c => c.id === 'gone-4'), rev: 'gone-4' in notes().rev };
  `);
  same(out.one, { r: { id: 'gone-1', asNew: false }, batches: [[['gone-1'], { 'gone-1': 7 }], [['gone-1'], { 'gone-1': 9 }]], here: true, rev: true, sig: true });
  same(out.two, { asNew: true, newId: true, first: [['gone-2'], { 'gone-2': 5 }], second: 0, prepared: true, here: [[true, 'Restored two (copy)']], old: false });
  same(out.five, { asNew: true, base: 0 });
  same(out.four, { big: { why: 'too-big' }, away: { why: 'offline' }, here: false, rev: false });
});

/* ---- A shortened copy the server never had (step G1, test/ui/sync-upgrade.test.js U1): core/sync.js fetchSome ---- */

// Found by the upgrade test 'U1, shortened copies' (step G1): today's page marks every chat it keeps shortened (_slim:
// true), also one written offline that never reached the server. Release 1 asks for a shortened copy changed here before it
// goes up (p1Push row 2, needIds), so that the merge gives it back what was left out; with no revision known (today's
// notes) it is asked for too. The server holds no such chat: the answer brought nothing, the next pass asked again, and
// after four passes the push ended without sending anything, the chat that was only here nor any other change. Seen
// failing before the cure: nothing went up ([] for ['offline-1', 'whole-1']), every round.
test('the engine: a shortened copy the server holds no record of goes up as it is once the fetch brought nothing, and the other changes go up with it', LIMIT, () => {
  const out = engine(`
    await account({ theme: 'dark' }); await SYNC.init(); await SYNC.push();
    // As today's page left them: every chat it kept marked shortened, one written offline (never sent), one changed here.
    const offline = { ...chatNamed('offline-1', 'Written offline'), _slim: true }, whole = chatNamed('whole-1', 'Changed here');
    app.chats.unshift(offline, whole); saveChats();
    for (let i = 0; i < 2; i++) await SYNC.push();
    const notes = JSON.parse(store.get('sleutel.u.me@example.com.sync.v1'));
    out.sent = Object.keys(server.chats).sort();
    out.travels = server.chats['offline-1'] ? Object.keys(server.chats['offline-1'].data).filter(k => k.startsWith('_')) : null;
    out.rev = ['offline-1', 'whole-1'].map(id => Number.isFinite(notes.rev[id]) && notes.rev[id] > 0);
    out.asked = SYNC.status().unsent;
  `);
  same(out.sent, ['offline-1', 'whole-1']);
  same(out.travels, [], 'without the mark, as a chat travels');
  same(out.rev, [true, true]);
  same(out.asked, { chats: 0, deletes: 0, docs: 0 });
});

// Repair, data-loss lens (decision 9e, G1's open risk). A shortened copy changed here whose record on the server this page
// cannot read (sealed under another passphrase, or a chat of another shape that isChat refuses) went to needIds at every
// pass; the fetch brought 'unreadable', the next pass asked again, and after four passes pushChats ended without a batch.
// Seen failing before the cure: {onServer: [gone-1, odd-1], status {chats: 2, deletes: 1}}: the new chat never went up and
// the delete never went, round after round. It is now asked for once per push; the other chats and the deletes go.
test('the engine: a shortened copy whose server record cannot be read here does not hold back the other chats and the deletes', LIMIT, () => {
  const out = engine(`
    await account({ theme: 'dark' }); await SYNC.init();
    app.chats.unshift(chatNamed('gone-1', 'To delete'), chatNamed('odd-1', 'Odd one')); saveChats(); await SYNC.push();
    // The server's copy of odd-1 is now one this page cannot read (content a text where a list is expected).
    server.chats['odd-1'] = { rev: ++server.rev, data: { id: 'odd-1', title: 'Odd one', messages: [{ role: 'user', content: 'a string' }] } };
    await SYNC.pull();
    // This browser keeps odd-1 shortened, and a line was added to it here; then a new chat and a delete.
    const i = app.chats.findIndex(c => c.id === 'odd-1');
    app.chats[i] = { ...app.chats[i], _slim: true, messages: [...app.chats[i].messages, { role: 'user', content: [{ type: 'text', text: 'added here' }] }] };
    app.chats.unshift(chatNamed('new-1', 'Written after')); saveChats();
    app.chats = app.chats.filter(c => c.id !== 'gone-1'); SYNC.deleted(['gone-1']); saveChats();
    for (let k = 0; k < 3; k++) { await SYNC.push(); await SYNC.pull(); }
    out.puts = server.bodies.filter(b => b.where === '/batch').map(b => (b.body.put || []).map(c => c.id)).flat();
    out.dels = server.bodies.filter(b => b.where === '/batch').map(b => b.body.del || []).flat();
    out.oddSent = out.puts.includes('odd-1') && server.bodies.some(b => b.where === '/batch' && (b.body.put || []).some(c => c.id === 'odd-1' && c._slim));
  `);
  assert.ok(out.puts.includes('new-1'), 'the new chat reached the server: ' + JSON.stringify(out));
  assert.ok(out.dels.includes('gone-1'), 'the delete went (this pretend server answers no revision for it, so it is sent again)');
  is(out.oddSent, false, 'the shortened copy is never sent as it is');
});

// Repair, upgrade-limits lens (decision 9g, E1's notDone): every pull asked the server twice. pullRound ran the pull part,
// then scheduled a push whose whole round pulled again at once: the 30-second timer, the page looked at again, 'online',
// Sync now and the start each made two GET /api/sync, double the idle load on the server and the phone's radio of
// today's page. Seen failing before the cure: 2 pulls for one SYNC.pull() with nothing changed. The push a pull asked for
// a moment ago does not pull again; a push asked for on its own still pulls first.
test('the engine: a pull with nothing changed asks the server once, and a push on its own still pulls first', LIMIT, () => {
  const out = engine(`
    await account({ theme: 'dark' }); await SYNC.init(); await SYNC.push(); await later();
    const real = globalThis.fetch; let pulls = 0;
    globalThis.fetch = (to, o) => { const u = String(to); if (/^\\/api\\/sync\\?/.test(u) && !/[?&](list|ids)=/.test(u)) pulls++; return real(to, o); };
    await SYNC.pull(); await new Promise(done => setTimeout(done, 1500));
    out.pull = pulls;
    await new Promise(done => setTimeout(done, 2500));
    pulls = 0; await SYNC.push(); out.push = pulls;
    // A change of another device between the pull and the push it asked for is still taken: the batch's base says so.
    server.chats['other-1'] = { rev: ++server.rev, data: chatNamed('other-1', 'From the phone') };
    pulls = 0; await SYNC.pull(); await new Promise(done => setTimeout(done, 1500));
    out.taken = app.chats.some(c => c.id === 'other-1'); out.again = pulls;
  `);
  same(out, { pull: 1, push: 1, taken: true, again: 1 });
});
