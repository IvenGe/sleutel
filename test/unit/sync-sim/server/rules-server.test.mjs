// The server of the random histories on the real rules (./rules-server.mjs: one account in memory, every decision a
// rule of api/lib/sync-rules.js), tried on what the prototypes' devices never drive: pages of a pull, a record file the
// disk lost, a change cut short by a crash, the lock and the trash, old pages' proposals, and the revision floor.
// SYNC-DESIGN 3.1 to 3.5, 9.5. mutants.sh breaks those rules in a copy of sync-rules.js, and a test here (or in
// ./a-on-rules.test.mjs, ./c-on-rules.test.mjs) must notice each break.
//   node --test test/unit/sync-sim/server/rules-server.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { RulesServer, Crash } from './rules-server.mjs';
import { Server as RulesA } from './a-server.mjs';
import { Device } from '../a/model.mjs';

const DAY = 86400e3;
const chat = (id, texts, extra = {}) => ({ id, title: 'Trip', pinned: false, createdAt: 1, updatedAt: 1, messages: texts.map(t => ({ role: 'user', text: t })), ...extra });
const ok = r => { assert.equal(r.status, 200, JSON.stringify(r.body)); return r.body; };
const put = (s, tab, c, base = 0) => { const b = ok(s.batch(tab, { put: [c], base: { [c.id]: base } })); assert.ok(b.revs[c.id], JSON.stringify(b)); return b.revs[c.id]; };
// Every page of a pull from since, as a P1 page takes them (while more): the pages, and what they brought.
function pages(s, tab, since = 0) {
  const out = [];
  for (let i = 0; i < 1000; i++) {
    const b = ok(s.pull(tab, { since }));
    out.push(b);
    assert.ok(b.chats.length + b.deleted.length + (b.settings ? 1 : 0) + (b.projects ? 1 : 0) > 0 || !b.more, 'a page that holds nothing says no more come (at least one a page)');
    if (!b.more) return out;
    assert.ok(b.now > since, 'the cursor moves on'); since = b.now;
  }
  throw new Error('the pull did not come to an end');
}
const revsOf = page => [...page.chats.map(c => c.rev), ...page.deleted.map(d => d[1]), ...(page.settings ? [page.settings.rev] : []), ...(page.projects ? [page.projects.rev] : [])];

test('a pull comes in pages, each with at least one record and none split over two pages; while more, every record comes once, in rising revisions; a record larger than a page comes alone (3.3 pageOf)', () => {
  const s = new RulesServer({ page: 300 });
  const sizes = [20, 900, 40, 40, 2000, 10, 10, 10];
  sizes.forEach((n, i) => put(s, 'tab-a', chat('c' + i, ['x'.repeat(n)])));
  const gone = s.index().chats.c2;
  ok(s.batch('tab-a', { del: ['c2'], base: { c2: gone } }));
  ok(s.putDoc('tab-a', 'settings', { base: 0, data: { theme: 'dark' } }));
  const got = pages(s, 'tab-b'), revs = got.flatMap(revsOf);
  assert.deepEqual(revs, [...revs].sort((a, b) => a - b), 'in rising revisions');
  assert.equal(new Set(revs).size, revs.length, 'each once');
  assert.deepEqual(got.flatMap(p => p.chats.map(c => c.id)).sort(), ['c0', 'c1', 'c3', 'c4', 'c5', 'c6', 'c7']);
  assert.deepEqual(got.flatMap(p => p.deleted), [['c2', s.index().deleted.c2]]);
  assert.ok(got.some(p => p.settings && p.settings.data.theme === 'dark'));
  for (const p of got) if (p.chats.some(c => c.id === 'c1' || c.id === 'c4')) assert.equal(revsOf(p).length, 1, 'a record over a page comes alone');
  assert.ok(got.length >= 5, 'in pages: ' + got.length);
  assert.equal(got.at(-1).now, s.index().rev, 'the last page ends on the revision of the account');
});

test('a chat file the disk lost is no delete: after the restart its repair writes no tombstone, no device deletes it, and a device that holds it puts it back at its start check (3.2 repairPlan: lost)', () => {
  const server = new RulesA(), A = new Device('A', server), B = new Device('B', server);
  A.st.chats.push(chat('chat1', ['q', 'a'])); A.round(); B.round();
  assert.ok(B.chat('chat1'));
  server.core.loseFile('chat1');      // the file is gone (a disk that broke, a backup without it), the index still lists it
  server.core.restart();
  A.st.partial = B.st.partial = true;      // a new boot: each page runs its start check at its next pull (5.12 p1Start)
  for (let i = 0; i < 4; i++) [A, B].forEach(d => d.round());
  assert.deepEqual(server.idx.deleted, {}, 'no tombstone for a file that is missing');
  assert.ok(server.core.log.some(l => /lost chat1/.test(l)), server.core.log.join('\n'));
  assert.deepEqual(Object.keys(server.files), ['chat1'], 'a device put it back');
  assert.ok(A.chat('chat1') && B.chat('chat1'), 'and both still hold it');
});

test('under a lock, a delete of a record that is not sealed under it is refused, so nothing readable reaches the trash; once it is sealed under the lock it can be deleted (3.2 applyDelete, S-B7)', () => {
  const s = new RulesServer(), c = chat('chat1', ['readable']);
  const r1 = put(s, 'tab-a', c);
  ok(s.putDoc('tab-a', 'settings', { base: 0, data: { lock: { salt: 'fp-1', check: 'x' } }, lock: 'on' }));
  assert.deepEqual(ok(s.batch('tab-b', { del: ['chat1'], base: { chat1: r1 } })).refused, [{ id: 'chat1', why: 'lock' }]);
  assert.equal(s.index().chats.chat1, r1, 'the record stays'); assert.equal(s.disk.trash.size, 0, 'nothing went to the trash');
  const r2 = put(s, 'tab-a', { id: 'chat1', updatedAt: 2, enc: 'sealed text', k: 'fp-1' }, r1);
  assert.deepEqual(ok(s.batch('tab-b', { del: ['chat1'], base: { chat1: r2 } })).refused, []);
  assert.deepEqual([...s.disk.trash.values()].map(e => e.rec.k), ['fp-1'], 'what went to the trash is sealed');
  assert.ok(!JSON.stringify([...s.disk.trash.values()]).includes('readable'));
});

test('an old page\'s upload that brings nothing new is dropped: a version the record had, or the same upload again; one with something new waits once (3.5 addProposal)', () => {
  const s = new RulesServer(), v1 = chat('chat1', ['q']), v2 = chat('chat1', ['q', 'a']);
  const r1 = put(s, 'tab-a', v1); put(s, 'tab-a', v2, r1);
  ok(s.oldBatch({ put: [v1] }));
  assert.equal(s.disk.legacy.size, 0, 'a version the record had is known');
  const v3 = chat('chat1', ['q', 'written in the old tab']);
  ok(s.oldBatch({ put: [v3] })); ok(s.oldBatch({ put: [v3] }));
  assert.deepEqual([...s.disk.legacy.values()].map(p => [p.kind, p.id]), [['chat', 'chat1']], 'the same upload again waits once');
  ok(s.oldDoc('settings', { theme: 'dark' })); ok(s.oldDoc('settings', { theme: 'dark' }));
  assert.equal(s.disk.legacy.size, 2);
  assert.deepEqual(ok(s.oldPull(0)), { now: 0, chats: [], deleted: [] }, 'and its pulls bring nothing new');
});

test('revisions are at least the clock and only rise: after a day without a write, after the clock went back and after a restart; no cursor handed out is above the account\'s revision (3.2 nextRev)', () => {
  const s = new RulesServer({ now: Date.parse('2030-01-01T00:00:00Z') });
  const a = put(s, 'tab-a', chat('c1', ['q']));
  assert.ok(a >= s.now, `${a} at least the clock ${s.now}`);
  s.tick(DAY);
  const b = put(s, 'tab-a', chat('c2', ['q']));
  assert.ok(b >= s.now, `${b} at least the clock a day later, ${s.now}`);
  s.tick(-2 * DAY);      // the clock of the server went back
  const c = put(s, 'tab-a', chat('c3', ['q']));
  assert.ok(a < b && b < c);
  s.restart(); s.tick(3 * DAY);
  const d = put(s, 'tab-a', chat('c4', ['q']));
  assert.ok(c < d && d >= s.now);
  for (const [rev, at] of s.writes) assert.ok(rev >= at, `revision ${rev} given at ${at}`);
  assert.ok(s.cursors <= s.index().rev);
});

test('a change cut short after any of its writes (the process killed) leaves only what the repair at the next request puts right: what an answer acknowledged stays, no chat is lost, and no tombstone is made up (3.1, 3.2)', () => {
  const build = () => {
    const s = new RulesServer();
    const a = put(s, 'tab-a', chat('c-old', ['q'])), b = put(s, 'tab-a', chat('c-gone', ['q']));
    return { s, a, b };
  };
  const { s: probe, a: a0, b: b0 } = build();
  let steps = 0;
  probe.onStep = () => { steps++; };
  ok(probe.batch('tab-b', { put: [chat('c-new', ['n']), chat('c-old', ['q', 'more'])], base: { 'c-old': a0, 'c-gone': b0 }, del: ['c-gone'] }));
  assert.ok(steps >= 4, 'the batch writes the records, the move to the trash and the index: ' + steps);
  for (let k = 0; k <= steps; k++) {
    const { s, a, b } = build();
    s.crashNext(k);
    assert.throws(() => s.batch('tab-b', { put: [chat('c-new', ['n']), chat('c-old', ['q', 'more'])], base: { 'c-old': a, 'c-gone': b }, del: ['c-gone'] }), Crash);
    const list = ok(s.pull('tab-c', { list: true })).list, live = Object.fromEntries(list.chats), dead = Object.fromEntries(list.deleted);
    const idx = s.index();
    assert.ok(live['c-old'], `k ${k}: the changed chat is there`);
    const old = s.disk.chats.get('c-old').data.messages.map(m => m.text).join(' ');
    assert.ok(['q', 'q more'].includes(old), `k ${k}: c-old holds one of its versions: ${old}`);
    if (live['c-gone'] === undefined) { assert.ok(dead['c-gone'] > b, `k ${k}: a delete that went halfway is finished`); assert.ok(s.disk.trash.has(`c-gone@${b}`), `k ${k}: and its record is in the trash`); }
    else assert.equal(dead['c-gone'], undefined, `k ${k}`);
    assert.deepEqual(Object.keys(dead).filter(id => id !== 'c-gone'), [], `k ${k}: no tombstone made up`);
    for (const [id, head] of s.disk.chats) assert.equal(idx.chats[id], head.rev, `k ${k}: ${id} is listed at its record's revision`);
    assert.ok(idx.rev >= Math.max(...Object.values(idx.chats), ...Object.values(idx.deleted)), `k ${k}: the floor`);
    const before = JSON.stringify([idx, [...s.disk.chats], [...s.disk.trash.keys()]]);
    s.restart(); ok(s.pull('tab-c', { list: true }));
    assert.equal(JSON.stringify([s.index(), [...s.disk.chats], [...s.disk.trash.keys()]]), before, `k ${k}: the next start finds nothing to do`);
  }
});

test('a repair cut short (the process killed in the middle of it) is done again at the next request, and comes to the same as one that was not cut short (3.2)', () => {
  const crashFolder = () => {
    const s = new RulesServer(), a = put(s, 'tab-a', chat('c1', ['q'])), b = put(s, 'tab-a', chat('c2', ['q']));
    // a batch cut short after its record files: two chats the index does not list at their revisions
    s.crashNext(2); assert.throws(() => s.batch('tab-b', { put: [chat('c1', ['q', 'more']), chat('c2', ['q', 'more'])], base: { c1: a, c2: b } }), Crash);
    return s;
  };
  const once = crashFolder(); ok(once.pull('tab-c', { list: true }));
  const facts = s => ({ chats: [...s.disk.chats].map(([id, h]) => [id, h.data.messages.length, s.index().chats[id] === h.rev]), dead: s.index().deleted });
  for (let k = 0; k < 3; k++) {
    const s = crashFolder();
    s.crashNext(k);
    assert.throws(() => s.pull('tab-c', { list: true }), Crash, `the repair is killed after ${k} of its writes`);
    ok(s.pull('tab-c', { list: true }));
    assert.deepEqual(facts(s), facts(once), `k ${k}`);
    assert.ok(s.index().rev >= Math.max(...Object.values(s.index().chats)), `k ${k}: the floor`);
  }
});

test('the clean-up of the trash removes what was deleted TRASH_DAYS ago, then the oldest while the trash holds more than TRASH_MAX_MB, and nothing else (3.4 trashDue)', () => {
  const s = new RulesServer({ trashDays: 3 });
  const del = id => { const r = s.index().chats[id]; ok(s.batch('tab-a', { del: [id], base: { [id]: r } })); };
  for (const id of ['c1', 'c2', 'c3', 'c4', 'c5']) put(s, 'tab-a', chat(id, ['x'.repeat(1000)]));
  del('c1');
  s.trashMax = Math.floor(3.5 * Buffer.byteLength(JSON.stringify([...s.disk.trash.values()][0])));      // three entries fit, four do not
  s.tick(DAY); del('c2'); s.tick(DAY); del('c3');
  assert.deepEqual(s.cleanUp(), [], 'nothing is due yet');
  s.tick(DAY);      // c1 was deleted three days ago
  assert.deepEqual(s.cleanUp().map(n => n.split('@')[0]), ['c1']);
  del('c4'); del('c5');      // four entries: over the cap
  assert.deepEqual(s.cleanUp().map(n => n.split('@')[0]), ['c2'], 'the oldest goes while the trash is over its cap');
  assert.deepEqual([...s.disk.trash.keys()].map(n => n.split('@')[0]).sort(), ['c3', 'c4', 'c5']);
  assert.deepEqual(Object.keys(s.index().deleted).sort(), ['c1', 'c2', 'c3', 'c4', 'c5'], 'the tombstones stay');
});
