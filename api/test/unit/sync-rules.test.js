'use strict';
// The server's rules of sync (api/lib/sync-rules.js, pure): SYNC-DESIGN 3.2, and its list of tests in 9.2. These are
// the record rules the routes use: the revision counter of an account, the label of a request and the tag of its
// writer, the lock a record is sealed under, the head of a version, the outcome of a put, a delete and a save of the
// settings or the projects, the digest the page compares with, and the pages of a pull. The functions decide; they
// write nothing (accounts.change writes what they decided). The last test ties the server to the page: both compute
// digestOf, and both must give the digests of the shared fixture test/fixtures/digest.json.
//   node --test api/test/unit/sync-rules.test.js
const { test } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const fs = require('fs'), path = require('path');
const R = require('../../lib/sync-rules');

const FIXTURE = JSON.parse(fs.readFileSync(path.join(__dirname, '..', '..', '..', 'test', 'fixtures', 'digest.json'), 'utf8'));
const T = 1764000000000;                                                  // a clock reading, as today's cursors are
const sha256 = text => crypto.createHash('sha256').update(text).digest('hex');
const sha = data => sha256(JSON.stringify(data)).slice(0, 16);           // written out here, not taken from the module
const chat = (id, text = 'Hello') => ({ id, title: 'Chat ' + id, updatedAt: 1, messages: [{ role: 'user', content: text }] });
const sealed = (id, k) => ({ id, updatedAt: 1, enc: 'c2VhbGVk.' + id, ...(k === undefined ? {} : { k }) });
const copy = v => JSON.parse(JSON.stringify(v));
// An index as Release 1 keeps it, and a head as the files hold one.
const index = (o = {}) => ({ rev: 0, chats: {}, deleted: {}, ...o });
const headOn = (rev, data, o = {}) => ({ rev, by: 'p1:tab-0', wid: '', k: R.kOf(data, ''), hist: [], shas: [sha(data)], at: rev, data, ...o });

// ---- nextRev -------------------------------------------------------------------------------------------------------

test('nextRev: revisions rise, also for writes in the same millisecond, and the index keeps the last one', () => {
  const idx = index();
  assert.deepEqual([R.nextRev(idx, T), R.nextRev(idx, T), R.nextRev(idx, T)], [T, T + 1, T + 2]);
  assert.equal(idx.rev, T + 2);
  assert.equal(R.nextRev(idx, T + 1000), T + 1000, 'a clock that moved on is the next revision');
});

test('nextRev: a clock that went back never makes a revision go back', () => {
  const idx = index({ rev: T + 5000 });
  assert.equal(R.nextRev(idx, T), T + 5001); assert.equal(R.nextRev(idx, T - 86400000), T + 5002);
  assert.equal(idx.rev, T + 5002);
});

test('nextRev: the floor: a revision is never below the clock, so it stays above every cursor today\'s pages hold', () => {
  assert.equal(R.nextRev(index({ rev: 17 }), T), T, 'a counter below the clock jumps to the clock');
  const today = { chats: { 'chat-1': T - 10 }, deleted: {} };            // an index of today: no rev yet
  assert.equal(R.nextRev(today, T), T); assert.equal(today.rev, T);
  const broken = index({ rev: T });
  assert.equal(R.nextRev(broken, NaN), T + 1, 'a clock that gives no number still lets revisions rise');
  assert.equal(R.nextRev(broken, undefined), T + 2);
});

// ---- labelOf, writerTag, kOf, lockOf ------------------------------------------------------------------------------

test('labelOf: v2 by the path, p1 by pv=1 in the query or pv: 1 in the body, everything else p0', () => {
  const q = s => new URLSearchParams(s);
  assert.equal(R.labelOf('/api/v2/pull', q(''), undefined), 'v2');
  assert.equal(R.labelOf('/v2/push', q(''), {}), 'v2', 'app.js hands the routes their path without /api');
  assert.equal(R.labelOf('/api/v2', q(''), undefined), 'v2');
  assert.equal(R.labelOf('/api/v2/pull', q('pv=1'), { pv: 1 }), 'v2', 'the path of version 2 wins over pv');
  assert.equal(R.labelOf('/v2x/pull', q(''), undefined), 'p0');
  assert.equal(R.labelOf('/sync', q('since=0&pv=1&tab=t1'), undefined), 'p1');
  assert.equal(R.labelOf('/sync', { since: '0', pv: '1' }, undefined), 'p1', 'a query as a plain object');
  assert.equal(R.labelOf('/batch', q(''), { pv: 1, put: [] }), 'p1');
  assert.equal(R.labelOf('/sync', q('since=0'), undefined), 'p0');
  assert.equal(R.labelOf('/sync', q('pv=2'), undefined), 'p0');
  assert.equal(R.labelOf('/sync', q('pv=01'), undefined), 'p0');
  assert.equal(R.labelOf('/batch', q(''), { pv: '1' }), 'p0', 'in the body pv is the number 1');
  assert.equal(R.labelOf('/batch', q(''), { pv: 2 }), 'p0');
  assert.equal(R.labelOf('/batch', q(''), null), 'p0');
  assert.equal(R.labelOf('/batch', q(''), [1]), 'p0');
  assert.equal(R.labelOf('/batch', undefined, undefined), 'p0');
});

test('writerTag: p0: and 12 hex digits of the sha-256 of user agent and address, p1: the tab, d: the device, task: the task', () => {
  const ua = 'Mozilla/5.0 (X11; Linux x86_64) Firefox/140.0', addr = '192.0.2.7';
  const tag = R.writerTag({ label: 'p0', ua, addr });
  assert.equal(tag, 'p0:' + sha256(ua + ' ' + addr).slice(0, 12)); assert.match(tag, /^p0:[0-9a-f]{12}$/);
  assert.equal(R.writerTag({ label: 'p0', ua, addr }), tag, 'the same old page has the same tag');
  assert.notEqual(R.writerTag({ label: 'p0', ua, addr: '192.0.2.8' }), tag);
  assert.notEqual(R.writerTag({ label: 'p0', ua: ua + ' ', addr }), tag);
  assert.equal(R.writerTag({ label: 'p0' }), 'p0:' + sha256(' ').slice(0, 12), 'no user agent and no address');
  assert.equal(R.writerTag({ label: 'p1', tab: 'tab-1', ua, addr }), 'p1:tab-1');
  assert.equal(R.writerTag({ label: 'v2', dev: 'dev-A', ua, addr }), 'd:dev-A');
  assert.equal(R.writerTag({ task: 'task-1' }), 'task:task-1');
  assert.equal(R.writerTag({ label: 'p0', task: 'task-1', ua, addr }), 'task:task-1', 'a task writes as the task');
  assert.equal(R.writerTag({ label: 'p1', tab: 'tab-1', task: 'task-1' }), 'task:task-1', 'also when a labelled request (Run now) started it');
  assert.equal(R.writerTag({ label: 'v2', dev: 'dev-A', task: 'task-1' }), 'task:task-1');
});

test('kOf: plain data has no lock, sealed data its own k, or the lock it came under when it carries none (sealed by P0)', () => {
  assert.equal(R.kOf(chat('chat-1'), ''), ''); assert.equal(R.kOf(chat('chat-1'), 'F'), '');
  assert.equal(R.kOf(sealed('chat-1', 'F'), 'F'), 'F'); assert.equal(R.kOf(sealed('chat-1', 'G'), 'F'), 'G');
  assert.equal(R.kOf(sealed('chat-1'), 'F'), 'F'); assert.equal(R.kOf(sealed('chat-1'), ''), '');
  assert.equal(R.kOf({ enc: 'x' }, 'F'), 'F', 'projects sealed by P0');
  assert.equal(R.kOf({ id: 'chat-1', enc: '' }, 'F'), '', 'an empty enc seals nothing');
  assert.equal(R.kOf(null, 'F'), ''); assert.equal(R.kOf(undefined, 'F'), '');
});

test('lockOf: the lock of the settings and its fingerprint, its salt; none gives the fingerprint \'\'', () => {
  const lock = { salt: 'c2FsdA==', check: 'Y2hlY2s=' };
  assert.deepEqual(R.lockOf({ theme: 'dark', lock }), { fp: 'c2FsdA==', lock });
  for (const none of [{ theme: 'dark' }, { lock: null }, {}, null, undefined]) assert.deepEqual(R.lockOf(none), { fp: '', lock: null }, JSON.stringify(none));
});

// ---- envelopeOk, secretsPlain -------------------------------------------------------------------------------------

test('envelopeOk: without a lock only plain data; with a lock only {id, updatedAt, enc, k} with enc set and k absent or the lock\'s', () => {
  assert.equal(R.envelopeOk(chat('chat-1'), ''), true, 'plain without a lock');
  assert.equal(R.envelopeOk(sealed('chat-1'), ''), false, 'sealed without a lock');
  assert.equal(R.envelopeOk(sealed('chat-1', 'F'), ''), false);
  assert.equal(R.envelopeOk(sealed('chat-1'), 'F'), true, 'sealed under the lock by today\'s page: no k');
  assert.equal(R.envelopeOk(sealed('chat-1', 'F'), 'F'), true, 'sealed under the lock with its k');
  assert.equal(R.envelopeOk({ enc: 'x' }, 'F'), true, 'only enc');
  assert.equal(R.envelopeOk(sealed('chat-1', 'G'), 'F'), false, 'a wrong k: sealed under another lock');
  assert.equal(R.envelopeOk({ ...sealed('chat-1', 'F'), k: '' }, 'F'), false, 'k says plain');
  assert.equal(R.envelopeOk(chat('chat-1'), 'F'), false, 'plain under a lock');
  assert.equal(R.envelopeOk({ ...sealed('chat-1'), title: 'Trip' }, 'F'), false, 'an extra key: readable beside the seal');
  assert.equal(R.envelopeOk({ ...sealed('chat-1'), messages: [] }, 'F'), false, 'an extra key');
  assert.equal(R.envelopeOk({ id: 'chat-1', updatedAt: 1, k: 'F' }, 'F'), false, 'no enc');
  assert.equal(R.envelopeOk({ id: 'chat-1', updatedAt: 1, enc: '' }, 'F'), false, 'an empty enc');
  assert.equal(R.envelopeOk(null, 'F'), false); assert.equal(R.envelopeOk('enc', 'F'), false); assert.equal(R.envelopeOk(['enc'], 'F'), false);
});

test('secretsPlain: each secret field readable counts; the settings today\'s page sends under a lock hold none', () => {
  const underLock = { theme: 'dark', model: 'm', keys: {}, localKey: '', connectors: [], memory: { on: true, items: [] }, maskSeen: {},
    passwords: { items: [], gone: [] }, asides: [], localUrl: 'http://127.0.0.1:11434', services: [{ id: 'svc-1', url: 'http://x' }],
    lock: { salt: 'F', check: 'c' }, vault: 'c2VhbGVk' };
  assert.equal(R.secretsPlain(underLock), false);
  for (const none of [{}, null, undefined, { keys: { openai: '' } }, { memory: { on: true } }, { memory: null }, { connectors: {} }]) {
    assert.equal(R.secretsPlain(none), false, JSON.stringify(none));
  }
  const each = {
    'a key in keys': { keys: { openai: 'sk-pretend' } },
    'the local key': { localKey: 'pretend-local-key' },
    'a connector': { connectors: [{ name: 'mail', token: 't' }] },
    'a memory item': { memory: { on: true, items: ['lives in Utrecht'] } },
    'an aside': { asides: [{ id: 'a1', path: 'system', value: 'old instructions' }] },
    'a saved password (the page added them after the design)': { passwords: { items: [{ id: 'p1', password: 'pw' }], gone: [] } },
    'a name the privacy mask found (the page added them after the design)': { maskSeen: { m1: 'Jan Jansen' } },
  };
  for (const [what, d] of Object.entries(each)) assert.equal(R.secretsPlain({ ...underLock, ...d }), true, what);
});

// ---- sha, headOf --------------------------------------------------------------------------------------------------

test('sha: the first 16 hex digits of the sha-256 of the data\'s JSON text', () => {
  const d = chat('chat-1');
  assert.equal(R.sha(d), sha(d)); assert.match(R.sha(d), /^[0-9a-f]{16}$/);
  assert.notEqual(R.sha(chat('chat-1', 'other')), R.sha(d));
  assert.notEqual(R.sha({ b: 1, a: 2 }), R.sha({ a: 2, b: 1 }), 'the text counts, key order included');
});

test('headOf: a first version has no earlier versions: hist is empty and shas holds only its own; data is the last key', () => {
  const data = chat('chat-1'), h = R.headOf(null, data, { rev: T, by: 'p1:tab-1', now: T + 7, fp: '' });
  assert.deepEqual(Object.keys(h), ['rev', 'by', 'wid', 'k', 'hist', 'shas', 'at', 'data']);
  assert.deepEqual(h, { rev: T, by: 'p1:tab-1', wid: '', k: '', hist: [], shas: [sha(data)], at: T + 7, data });
  assert.ok(JSON.stringify(h).endsWith(JSON.stringify(data) + '}'), 'the data can be copied out of the file text');
  const s = R.headOf(null, sealed('chat-1'), { rev: T, by: 'p0:abc', wid: 'dev-A.3', now: T, fp: 'F' });
  assert.equal(s.k, 'F', 'k by kOf: sealed by P0 under the lock'); assert.equal(s.wid, 'dev-A.3');
});

test('headOf: hist grows by the previous [rev, wid] and shas by this version\'s sha, from a head of today\'s format too', () => {
  const v1 = chat('chat-1', 'one'), v2 = chat('chat-1', 'two'), v3 = chat('chat-1', 'three');
  const h1 = R.headOf(null, v1, { rev: 100, by: 'p1:a', wid: 'dev-A.1', now: 100, fp: '' });
  const h2 = R.headOf(h1, v2, { rev: 200, by: 'p1:b', now: 200, fp: '' });
  const h3 = R.headOf(h2, v3, { rev: 300, by: 'task:t', wid: 'dev-B.9', now: 300, fp: '' });
  assert.deepEqual(h2.hist, [[100, 'dev-A.1']]); assert.deepEqual(h3.hist, [[200, ''], [100, 'dev-A.1']]);
  assert.deepEqual(h3.shas, [sha(v3), sha(v2), sha(v1)]);
  assert.deepEqual(h1.hist, [], 'the previous head is left as it was'); assert.deepEqual(h1.shas, [sha(v1)]);
  const old = { rev: 50, size: 99, data: v1 };                             // a file of today: {rev, size, data}
  const h = R.headOf(old, v2, { rev: 60, by: 'p1:a', now: 60, fp: '' });
  assert.deepEqual(h.hist, [[50, '']]); assert.deepEqual(h.shas, [sha(v2)]);
});

test('headOf: hist stops at 32 earlier versions and shas at this version\'s and the 32 before', () => {
  let h = null;
  for (let i = 1; i <= 40; i++) h = R.headOf(h, chat('chat-1', 'v' + i), { rev: i, by: 'p1:a', wid: 'w.' + i, now: i, fp: '' });
  assert.equal(h.hist.length, 32); assert.deepEqual(h.hist[0], [39, 'w.39']); assert.deepEqual(h.hist[31], [8, 'w.8']);
  assert.equal(h.shas.length, 33); assert.equal(h.shas[0], sha(chat('chat-1', 'v40'))); assert.equal(h.shas[32], sha(chat('chat-1', 'v8')));
});

// ---- applyPut -----------------------------------------------------------------------------------------------------

const putCtx = (o = {}) => ({ now: T, by: 'p1:tab-1', fp: '', maxChat: 32 * 1024 * 1024, ...o });

test('applyPut: a new chat on base 0 is written with the next revision and a first head', () => {
  const idx = index({ rev: T - 5 }), data = chat('chat-1');
  const r = R.applyPut(idx, 'chat-1', 0, data, putCtx({ wid: 'dev-A.1' }));
  assert.deepEqual(r, { rev: T, head: { rev: T, by: 'p1:tab-1', wid: 'dev-A.1', k: '', hist: [], shas: [sha(data)], at: T, data } });
  assert.deepEqual(idx, index({ rev: T, chats: { 'chat-1': T } }), 'the index change: the counter and the chat');
});

test('applyPut: a put on the current revision becomes the next version; hist gets the pair [current rev, its wid]', () => {
  const v1 = chat('chat-1', 'one'), v2 = chat('chat-1', 'two');
  const prev = headOn(T - 100, v1, { wid: 'dev-A.4', hist: [[T - 200, 'dev-B.1']], shas: [sha(v1), 'aaaaaaaaaaaaaaaa'] });
  const idx = index({ rev: T - 50, chats: { 'chat-1': T - 100, 'chat-2': T - 50 } });
  const r = R.applyPut(idx, 'chat-1', T - 100, v2, putCtx({ prev }));
  assert.equal(r.rev, T);
  assert.deepEqual(r.head.hist, [[T - 100, 'dev-A.4'], [T - 200, 'dev-B.1']]);
  assert.deepEqual(r.head.shas, [sha(v2), sha(v1), 'aaaaaaaaaaaaaaaa']);
  assert.deepEqual(idx.chats, { 'chat-1': T, 'chat-2': T - 50 }); assert.equal(idx.rev, T);
  const two = index({ rev: T }), a = R.applyPut(two, 'chat-a', 0, chat('chat-a'), putCtx()), b = R.applyPut(two, 'chat-b', 0, chat('chat-b'), putCtx());
  assert.deepEqual([a.rev, b.rev], [T + 1, T + 2], 'two puts of one batch in one millisecond: rising revisions');
});

test('applyPut: a base that is not the current revision is a conflict, and nothing changes', () => {
  const prev = headOn(T - 100, chat('chat-1'));
  const idx = index({ rev: T - 100, chats: { 'chat-1': T - 100 } }), before = copy(idx);
  assert.deepEqual(R.applyPut(idx, 'chat-1', T - 300, chat('chat-1', 'mine'), putCtx({ prev })), { conflict: { id: 'chat-1', rev: T - 100, gone: false } });
  assert.deepEqual(R.applyPut(idx, 'chat-1', 0, chat('chat-1', 'mine'), putCtx({ prev })), { conflict: { id: 'chat-1', rev: T - 100, gone: false } }, 'base 0: this device never had the server\'s copy');
  assert.deepEqual(R.applyPut(idx, 'chat-new', 7, chat('chat-new'), putCtx()), { conflict: { id: 'chat-new', rev: 0, gone: false } }, 'a base for a chat the server never had');
  assert.deepEqual(idx, before);
});

test('applyPut: a put against a tombstone is a conflict that says gone; on the tombstone\'s revision it brings the chat back', () => {
  const idx = index({ rev: T - 10, deleted: { 'chat-1': T - 10 } }), before = copy(idx);
  assert.deepEqual(R.applyPut(idx, 'chat-1', T - 300, chat('chat-1'), putCtx()), { conflict: { id: 'chat-1', rev: T - 10, gone: true } });
  assert.deepEqual(R.applyPut(idx, 'chat-1', 0, chat('chat-1'), putCtx()), { conflict: { id: 'chat-1', rev: T - 10, gone: true } });
  assert.deepEqual(idx, before);
  // A restore from the trash: the page puts the entry on the tombstone's revision. The trashed head may come as prev;
  // its data equal to the restored data still writes, because nothing is stored live.
  const trashed = headOn(T - 20, chat('chat-1'), { wid: 'dev-A.2' });
  const r = R.applyPut(idx, 'chat-1', T - 10, chat('chat-1'), putCtx({ prev: trashed }));
  assert.equal(r.rev, T); assert.deepEqual(r.head.hist, [[T - 10, 'dev-A.2']]); assert.deepEqual(r.head.shas, [sha(chat('chat-1')), sha(chat('chat-1'))]);
  assert.deepEqual(idx, index({ rev: T, chats: { 'chat-1': T } }), 'the tombstone goes');
  const bare = index({ rev: T - 10, deleted: { 'chat-2': T - 10 } }), r2 = R.applyPut(bare, 'chat-2', T - 10, chat('chat-2'), putCtx());
  assert.deepEqual(r2.head.hist, [[T - 10, '']], 'without the trashed head: the tombstone\'s revision alone');
});

test('applyPut: data byte-equal to the stored data writes nothing and answers the current revision', () => {
  const data = chat('chat-1'), idx = index({ rev: T - 100, chats: { 'chat-1': T - 100 } }), before = copy(idx);
  assert.deepEqual(R.applyPut(idx, 'chat-1', T - 100, data, putCtx({ prev: headOn(T - 100, data) })), { rev: T - 100 }, 'the stored data as parsed');
  const { data: _, ...head } = headOn(T - 100, data);
  assert.deepEqual(R.applyPut(idx, 'chat-1', T - 100, copy(data), putCtx({ prev: { ...head, text: JSON.stringify(data) } })), { rev: T - 100 }, 'the stored data as the text readHead gives');
  assert.deepEqual(idx, before, 'the counter does not move either');
  const reordered = { title: data.title, id: data.id, updatedAt: data.updatedAt, messages: data.messages };
  assert.equal(R.applyPut(idx, 'chat-1', T - 100, reordered, putCtx({ prev: headOn(T - 100, data) })).rev, T, 'only byte-equal counts: other key order is written');
});

test('applyPut: refused \'lock\' when the data does not fit the lock (envelopeOk), before the base is looked at', () => {
  const idx = index({ rev: T - 100, chats: { 'chat-1': T - 100 } }), before = copy(idx);
  assert.deepEqual(R.applyPut(idx, 'chat-1', T - 100, chat('chat-1'), putCtx({ fp: 'F' })), { refused: 'lock' }, 'plain under a lock');
  assert.deepEqual(R.applyPut(idx, 'chat-1', T - 100, sealed('chat-1', 'G'), putCtx({ fp: 'F' })), { refused: 'lock' }, 'sealed under another lock');
  assert.deepEqual(R.applyPut(idx, 'chat-1', T - 100, sealed('chat-1'), putCtx({ fp: '' })), { refused: 'lock' }, 'sealed without a lock');
  assert.deepEqual(R.applyPut(idx, 'chat-1', 3, chat('chat-1'), putCtx({ fp: 'F' })), { refused: 'lock' }, 'refused before the conflict');
  assert.deepEqual(idx, before);
  const r = R.applyPut(idx, 'chat-1', T - 100, sealed('chat-1'), putCtx({ fp: 'F' }));
  assert.equal(r.rev, T); assert.equal(r.head.k, 'F', 'sealed by today\'s page without k: k is the lock it came under');
});

test('applyPut: refused \'too-big\' over maxChat, counted in bytes of the JSON text; maxChat itself is taken', () => {
  const data = { id: 'chat-1', updatedAt: 1, messages: [{ role: 'user', content: 'é'.repeat(1000) }] };
  const bytes = Buffer.byteLength(JSON.stringify(data));
  assert.ok(bytes > JSON.stringify(data).length, 'two bytes for each é');
  const idx = index(), before = copy(idx);
  assert.deepEqual(R.applyPut(idx, 'chat-1', 0, data, putCtx({ maxChat: bytes - 1 })), { refused: 'too-big' });
  assert.deepEqual(R.applyPut(idx, 'chat-1', 5, data, putCtx({ maxChat: bytes - 1 })), { refused: 'too-big' }, 'refused before the conflict');
  assert.deepEqual(idx, before);
  assert.equal(R.applyPut(idx, 'chat-1', 0, data, putCtx({ maxChat: bytes })).rev, T);
});

// ---- applyDelete --------------------------------------------------------------------------------------------------

const delCtx = (o = {}) => ({ now: T, by: 'p1:tab-1', fp: '', ...o });

test('applyDelete: a live chat on its revision moves to trash/<id>@<rev> and gets a tombstone with the next revision', () => {
  const idx = index({ rev: T - 50, chats: { 'chat-1': T - 100, 'chat-2': T - 50 } });
  const r = R.applyDelete(idx, 'chat-1', T - 100, delCtx({ prev: headOn(T - 100, chat('chat-1')) }));
  assert.deepEqual(r, { rev: T, trash: { name: 'chat-1@' + (T - 100), id: 'chat-1', rev: T - 100, at: T, by: 'p1:tab-1' } });
  assert.deepEqual(idx, index({ rev: T, chats: { 'chat-2': T - 50 }, deleted: { 'chat-1': T } }));
});

test('applyDelete: a live chat on another revision is a conflict, and nothing changes', () => {
  const idx = index({ rev: T - 50, chats: { 'chat-1': T - 50 } }), before = copy(idx);
  assert.deepEqual(R.applyDelete(idx, 'chat-1', T - 100, delCtx({ prev: headOn(T - 50, chat('chat-1')) })), { conflict: { id: 'chat-1', rev: T - 50, gone: false } });
  assert.deepEqual(R.applyDelete(idx, 'chat-1', undefined, delCtx({ prev: headOn(T - 50, chat('chat-1')) })), { conflict: { id: 'chat-1', rev: T - 50, gone: false } }, 'no base');
  assert.deepEqual(idx, before);
});

test('applyDelete: a chat that is not live is already gone: done with its tombstone\'s revision, or 0, and nothing changes', () => {
  const idx = index({ rev: T - 10, deleted: { 'chat-1': T - 10 } }), before = copy(idx);
  assert.deepEqual(R.applyDelete(idx, 'chat-1', T - 100, delCtx()), { rev: T - 10 });
  assert.deepEqual(R.applyDelete(idx, 'chat-never', 0, delCtx()), { rev: 0 });
  assert.deepEqual(R.applyDelete(idx, 'chat-1', T - 100, delCtx({ fp: 'F' })), { rev: T - 10 }, 'also under a lock');
  assert.deepEqual(idx, before);
});

test('applyDelete: with a lock, a record not sealed under it is refused \'lock\', so no readable chat reaches the trash (S-B7)', () => {
  const live = () => index({ rev: T - 100, chats: { 'chat-1': T - 100 } });
  const cases = [
    ['a plain chat under a lock', 'F', headOn(T - 100, chat('chat-1')), false],
    ['a chat sealed under another lock', 'F', headOn(T - 100, sealed('chat-1', 'G'), { k: 'G' }), false],
    ['a chat of today\'s format sealed by P0: its k counts as kOf(data, \'\')', 'F', { rev: T - 100, data: sealed('chat-1') }, false],
    ['a chat sealed under a lock that went away: the device makes it plain first', '', headOn(T - 100, sealed('chat-1', 'G'), { k: 'G' }), false],
    ['a chat sealed under the lock', 'F', headOn(T - 100, sealed('chat-1', 'F'), { k: 'F' }), true],
    ['a plain chat without a lock', '', headOn(T - 100, chat('chat-1')), true],
    ['a plain chat of today\'s format without a lock', '', { rev: T - 100, size: 10, data: chat('chat-1') }, true],
  ];
  for (const [what, fp, prev, ok] of cases) {
    const idx = live(), before = copy(idx), r = R.applyDelete(idx, 'chat-1', T - 100, delCtx({ fp, prev }));
    if (ok) { assert.equal(r.rev, T, what); assert.equal(r.trash.name, 'chat-1@' + (T - 100), what); } else { assert.deepEqual(r, { refused: 'lock' }, what); assert.deepEqual(idx, before, what); }
  }
  const stale = index({ rev: T - 50, chats: { 'chat-1': T - 50 } });
  assert.deepEqual(R.applyDelete(stale, 'chat-1', T - 100, delCtx({ fp: 'F', prev: headOn(T - 50, chat('chat-1')) })), { conflict: { id: 'chat-1', rev: T - 50, gone: false } }, 'an old base is a conflict first: the newer version may be sealed');
});

// ---- applyDoc -----------------------------------------------------------------------------------------------------

const docCtx = (kind, o = {}) => ({ kind, idx: index({ rev: T - 1000 }), now: T, by: 'p1:tab-1', fp: '', ...o });
const LOCK = { salt: 'F', check: 'c' };

test('applyDoc: the first save on base 0, and a save on the current revision, take the account\'s next revision', () => {
  const s1 = { theme: 'dark' }, ctx = docCtx('settings');
  const r = R.applyDoc(null, 0, s1, ctx);
  assert.deepEqual(r, { rev: T, head: { rev: T, by: 'p1:tab-1', wid: '', k: '', hist: [], shas: [sha(s1)], at: T, data: s1 } });
  assert.equal(ctx.idx.rev, T, 'the account\'s counter moved');
  const s2 = { theme: 'light' }, r2 = R.applyDoc(r.head, T, s2, { ...ctx, wid: 'dev-A.2' });
  assert.equal(r2.rev, T + 1); assert.deepEqual(r2.head.hist, [[T, '']]); assert.deepEqual(r2.head.shas, [sha(s2), sha(s1)]); assert.equal(r2.head.wid, 'dev-A.2');
  const p = R.applyDoc({ rev: T - 2000, data: [{ id: 'p1', name: 'Old' }] }, T - 2000, [{ id: 'p1', name: 'New' }], docCtx('projects'));
  assert.equal(p.rev, T); assert.deepEqual(p.head.hist, [[T - 2000, '']], 'projects of today\'s format');
});

test('applyDoc: a base that is not the current revision is a conflict with the current revision, and nothing changes', () => {
  const cur = headOn(T - 100, { theme: 'dark' }), ctx = docCtx('settings');
  assert.deepEqual(R.applyDoc(cur, T - 300, { theme: 'light' }, ctx), { conflict: { rev: T - 100 } });
  assert.deepEqual(R.applyDoc(cur, 0, { theme: 'light' }, ctx), { conflict: { rev: T - 100 } });
  assert.deepEqual(R.applyDoc(null, T - 100, { theme: 'light' }, ctx), { conflict: { rev: 0 } }, 'a base for settings the server never had');
  assert.equal(ctx.idx.rev, T - 1000);
});

test('applyDoc: data byte-equal to the stored data writes nothing', () => {
  const data = { theme: 'dark', model: 'm' }, ctx = docCtx('settings');
  assert.deepEqual(R.applyDoc(headOn(T - 100, data), T - 100, copy(data), ctx), { rev: T - 100 });
  const { data: _, ...head } = headOn(T - 100, data);
  assert.deepEqual(R.applyDoc({ ...head, text: JSON.stringify(data) }, T - 100, copy(data), ctx), { rev: T - 100 });
  assert.equal(ctx.idx.rev, T - 1000);
});

test('applyDoc: settings with a lock after the write may hold no readable secret (secretsPlain), checked after the base', () => {
  const cur = headOn(T - 100, { theme: 'dark' });
  const plainUnderLock = { theme: 'dark', lock: LOCK, keys: { openai: 'sk-pretend' }, vault: 'x' };
  assert.deepEqual(R.applyDoc(cur, T - 100, plainUnderLock, docCtx('settings', { fp: 'F' })), { refused: 'lock' });
  assert.deepEqual(R.applyDoc(cur, T - 100, plainUnderLock, docCtx('settings', { fp: '' })), { refused: 'lock' }, 'a lock turned on by this save counts');
  assert.deepEqual(R.applyDoc(cur, 5, plainUnderLock, docCtx('settings', { fp: 'F' })), { conflict: { rev: T - 100 } }, 'the base first, as 3.3 orders the checks');
  const sealedSecrets = { theme: 'dark', lock: LOCK, keys: {}, localKey: '', vault: 'x' };
  assert.equal(R.applyDoc(cur, T - 100, sealedSecrets, docCtx('settings', { fp: 'F' })).rev, T);
  assert.equal(R.applyDoc(cur, T - 100, { theme: 'dark', keys: { openai: 'sk-pretend' } }, docCtx('settings', { fp: '' })).rev, T, 'without a lock secrets are kept readable');
  assert.equal(R.applyDoc(cur, T - 100, { theme: 'dark', lock: null, keys: { openai: 'sk-pretend' } }, docCtx('settings', { fp: 'F' })).rev, T, 'a save that turns the lock off');
});

test('applyDoc: projects under a lock must be sealed {enc, k} with k the lock\'s (or absent, as today\'s page seals them)', () => {
  const cur = headOn(T - 100, { enc: 'old' }, { k: 'F' });
  const cases = [
    ['sealed with the lock\'s k', { enc: 'x', k: 'F' }, true],
    ['sealed without k', { enc: 'x' }, true],
    ['sealed under another lock', { enc: 'x', k: 'G' }, false],
    ['a readable list', [{ id: 'p1', name: 'Trip' }], false],
    ['a readable name beside the seal', { enc: 'x', k: 'F', names: ['Trip'] }, false],
    ['nothing sealed', { enc: '', k: 'F' }, false],
  ];
  for (const [what, data, ok] of cases) {
    const ctx = docCtx('projects', { fp: 'F' }), r = R.applyDoc(cur, T - 100, data, ctx);
    if (ok) { assert.equal(r.rev, T, what); assert.equal(r.head.k, 'F', what); } else { assert.deepEqual(r, { refused: 'lock' }, what); assert.equal(ctx.idx.rev, T - 1000, what); }
  }
  assert.equal(R.applyDoc(cur, T - 100, [{ id: 'p1', name: 'Trip' }], docCtx('projects', { fp: '' })).rev, T, 'without a lock a readable list');
  assert.throws(() => R.applyDoc(cur, T - 100, {}, docCtx('chats')), /settings or projects/, 'only the two documents');
});

// ---- digestOf, pageOf ---------------------------------------------------------------------------------------------

test('digestOf gives the digests of the fixture the page is pinned to', () => {
  for (const c of FIXTURE.cases) {
    const pairs = copy(c.pairs);
    assert.equal(R.digestOf(pairs), c.digest, c.what);
    assert.deepEqual(pairs, c.pairs, 'the pairs are left in their order');
  }
});

test('pageOf: entries in rising rev while the total stays within max; the cursor is the last rev taken when more come', () => {
  const e = (rev, size) => ({ id: 'chat-' + rev, rev, size });
  assert.deepEqual(R.pageOf([], 100), { take: [], more: false, cursor: null });
  assert.deepEqual(R.pageOf([e(1, 10), e(2, 10)], 100), { take: [e(1, 10), e(2, 10)], more: false, cursor: null }, 'all fit: the caller uses idx.rev');
  assert.deepEqual(R.pageOf([e(1, 10), e(2, 10), e(3, 10)], 25), { take: [e(1, 10), e(2, 10)], more: true, cursor: 2 }, 'the limit');
  assert.deepEqual(R.pageOf([e(1, 10), e(2, 15), e(3, 10)], 25), { take: [e(1, 10), e(2, 15)], more: true, cursor: 2 }, 'a total equal to max is taken');
  assert.deepEqual(R.pageOf([e(1, 50), e(2, 10)], 25), { take: [e(1, 50)], more: true, cursor: 1 }, 'at least one entry, however big');
  assert.deepEqual(R.pageOf([e(1, 50)], 25), { take: [e(1, 50)], more: false, cursor: null });
  assert.deepEqual(R.pageOf([e(3, 10), e(1, 10), e(2, 10)], 25), { take: [e(1, 10), e(2, 10)], more: true, cursor: 2 }, 'taken in rising rev whatever order they come in');
  const tomb = { id: 'chat-2', rev: 2 };                                   // a tombstone: no content, no size
  assert.deepEqual(R.pageOf([e(1, 10), tomb, e(3, 10), e(4, 10)], 15), { take: [e(1, 10), tomb], more: true, cursor: 2 }, 'an entry without a size counts nothing, and the limit still holds after it');
});

test('pageOf: paging from each cursor brings every entry exactly once, and never splits one revision over two pages', () => {
  const entries = [];
  for (let i = 1; i <= 30; i++) entries.push({ id: 'chat-' + i, rev: 1000 + i * 3, size: (i * 7) % 11 + 1 });
  const seen = []; let since = 0, pages = 0;
  for (;;) {
    const p = R.pageOf(entries.filter(x => x.rev > since), 12); pages++;
    assert.ok(p.take.length >= 1);
    seen.push(...p.take.map(x => x.id));
    if (!p.more) break;
    since = p.cursor;
  }
  assert.deepEqual(seen, entries.map(x => x.id)); assert.ok(pages > 3, 'several pages');
  const same = [{ id: 'a', rev: 5, size: 10 }, { id: 'b', rev: 6, size: 10 }, { id: 'c', rev: 6, size: 10 }, { id: 'd', rev: 7, size: 10 }];
  assert.deepEqual(R.pageOf(same, 15).take.map(x => x.id), ['a'], 'b and c share a revision: both wait for the next page');
  assert.deepEqual(R.pageOf(same.slice(1), 15), { take: [same[1], same[2]], more: true, cursor: 6 }, 'or come together, past max');
});
