'use strict';
// The server's rules of sync (api/lib/sync-rules.js, pure): SYNC-DESIGN 3.2, and its list of tests in 9.2. These are
// the record rules the routes use: the revision counter of an account, the label of a request and the tag of its
// writer, the lock a record is sealed under, the head of a version, the outcome of a put, a delete and a save of the
// settings or the projects, the digest the page compares with, and the pages of a pull. Then the rules for old pages
// and the lock (3.3, 3.5): the lock guards of an unlabelled and a labelled request, how a request is served by the
// state of its account (oldRoute), what an old page's upload comes to (addProposal), and the repair at an account's
// first request after a start (repairPlan). The functions decide; they write nothing (accounts.change writes what
// they decided). The digestOf test ties the server to the page: both compute digestOf, and both must give the digests
// of the shared fixture test/fixtures/digest.json.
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
  assert.deepEqual(r, { rev: T, head: { rev: T, by: 'p1:tab-1', wid: 'dev-A.1', k: '', hist: [], shas: [sha(data)], at: T, data }, text: JSON.stringify(data) }, 'with the data\'s JSON text, made once: the file is written from it');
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

test('applyPut: a stored head read from the first bytes of its file (no data: files.readHeadStart) tells by its shas whether a put brings anything new; the data is turned into text once (limits)', () => {
  const v1 = chat('chat-1', 'one'), v2 = chat('chat-1', 'two'), { data, ...headOnly } = headOn(T - 100, v1, { wid: 'dev-A.4', shas: [sha(v1), 'aaaaaaaaaaaaaaaa'] });
  const idx = index({ rev: T - 50, chats: { 'chat-1': T - 100 } }), before = copy(idx);
  assert.deepEqual(R.applyPut(idx, 'chat-1', T - 100, copy(v1), putCtx({ prev: headOnly })), { rev: T - 100 }, 'equal data: nothing to write');
  assert.deepEqual(idx, before);
  const r = R.applyPut(idx, 'chat-1', T - 100, v2, putCtx({ prev: headOnly }));
  assert.deepEqual([r.rev, r.head.hist, r.head.shas, r.text], [T, [[T - 100, 'dev-A.4']], [sha(v2), sha(v1), 'aaaaaaaaaaaaaaaa'], JSON.stringify(v2)]);
  const calls = { n: 0 }, real = JSON.stringify;
  JSON.stringify = (...a) => { if (a[0] === v2) calls.n++; return real(...a); };
  try { R.applyPut(index({ rev: T, chats: { 'chat-1': T - 100 } }), 'chat-1', T - 100, v2, putCtx({ prev: headOnly })); } finally { JSON.stringify = real; }
  assert.equal(calls.n, 1, 'the data is stringified once');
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

// ---- lockGuardP0, lockGuardP1 (3.3) -------------------------------------------------------------------------------

const MIN = 60 * 1000;
const OK = { ok: true };

test('lockGuardP0: an unlabelled request may not change the lock, nor send a secret readable under one; both get 401, which today\'s page shows as "reload"', () => {
  const change = { status: 401, body: { error: 'lock' } }, plain = { status: 401, body: { error: 'plain' } };
  const rows = [
    ['', '', false, OK, 'no lock, and none sent'],
    ['', '', true, OK, 'no lock: readable secrets are as they are today'],
    ['F', 'F', false, OK, 'the lock kept, the secrets sealed'],
    ['F', 'F', true, plain, 'the lock kept, a secret readable'],
    ['', 'F', false, change, 'turning it on from an old page'],
    ['', 'F', true, change, 'turning it on, with secrets readable'],
    ['F', '', false, change, 'dropping it: a page that missed the lock (lock-dropped-by-stale-device)'],
    ['F', '', true, change, 'dropping it, with secrets readable'],
    ['F', 'G', false, change, 'another passphrase'],
    ['F', 'G', true, change, 'another passphrase, with secrets readable'],
  ];
  for (const [cur, next, p, want, what] of rows) assert.deepEqual(R.lockGuardP0(cur, next, p), want, what);
  assert.deepEqual(R.lockGuardP0(undefined, '', true), OK, 'a fingerprint that is not there counts as no lock');
  assert.deepEqual(R.lockGuardP0('', null, false), OK);
});

const guard1 = (cur, next, o = {}) => R.lockGuardP1(cur, next, { now: T, oldSeen: 0, proposals: 0, ...o });
const SAME = { ok: true, change: false }, CHANGE = { ok: true, change: true };
const lock409 = fp => ({ status: 409, body: { error: 'lock', lock: fp } });
const oldPages = oldSeen => ({ status: 409, body: { error: 'old-pages', oldSeen } });
const waiting = n => ({ status: 409, body: { error: 'proposals', n } });
const CHANGES = [['', 'F', 'on'], ['F', '', 'off'], ['F', 'G', 'change']];

test('lockGuardP1: every row of the table: a lock change needs the word that names it; any other pair or word is 409 lock with the account\'s fingerprint', () => {
  const rows = [
    ['F', 'F', undefined, SAME, 'the lock kept'],
    ['', '', undefined, SAME, 'no lock, and none sent'],
    ['F', 'F', null, SAME, 'null is no word'],
    ['F', 'F', '', SAME, 'an empty word is no word'],
    ['', 'F', 'on', CHANGE, 'turning it on'],
    ['F', '', 'off', CHANGE, 'turning it off'],
    ['F', 'G', 'change', CHANGE, 'another passphrase'],
    ['', 'F', undefined, lock409(''), 'a lock without the word'],
    ['F', '', undefined, lock409('F'), 'settings without the lock and without the word: a page that missed the lock'],
    ['F', 'G', undefined, lock409('F'), 'another lock without the word: a page that missed a change'],
    ['F', 'F', 'on', lock409('F'), 'a word with no change'],
    ['', '', 'off', lock409(''), 'off with nothing to turn off'],
    ['F', 'F', 'change', lock409('F'), 'change to the same lock'],
    ['', 'F', 'off', lock409(''), 'a word that does not match the change'],
    ['', 'F', 'change', lock409('')],
    ['F', '', 'on', lock409('F')],
    ['F', '', 'change', lock409('F')],
    ['F', 'G', 'on', lock409('F')],
    ['F', 'G', 'off', lock409('F')],
    ['', 'F', 'ON', lock409(''), 'words are exact'],
    ['', 'F', 'yes', lock409(''), 'an unknown word'],
    ['', 'F', true, lock409(''), 'a word that is no string'],
  ];
  for (const [cur, next, word, want, what] of rows) assert.deepEqual(guard1(cur, next, { word }), want, what || `${cur} → ${next} with ${word}`);
  assert.deepEqual(guard1('F', '', { word: 'on', oldSeen: T - 1, proposals: 3 }), lock409('F'), 'a wrong word is 409 lock before old pages and proposals are looked at');
});

test('lockGuardP1: a lock change while an old page was about in the last 10 minutes is 409 old-pages unless force; without a change it needs no force', () => {
  for (const [cur, next, word] of CHANGES) {
    assert.deepEqual(guard1(cur, next, { word, oldSeen: T - 1 }), oldPages(T - 1), word);
    assert.deepEqual(guard1(cur, next, { word, oldSeen: T - 10 * MIN + 1 }), oldPages(T - 10 * MIN + 1), word + ': just within 10 minutes');
    assert.deepEqual(guard1(cur, next, { word, oldSeen: T - 10 * MIN }), CHANGE, word + ': 10 minutes ago is no longer about');
    assert.deepEqual(guard1(cur, next, { word, oldSeen: 0 }), CHANGE, word + ': never seen');
    assert.deepEqual(guard1(cur, next, { word, oldSeen: undefined }), CHANGE, word + ': never seen, in an index of today');
    assert.deepEqual(guard1(cur, next, { word, oldSeen: T + 5 * MIN }), oldPages(T + 5 * MIN), word + ': seen "later" (a clock that went back) counts as about');
    assert.deepEqual(guard1(cur, next, { word, oldSeen: T - 1, force: true }), CHANGE, word + ': force, the person said to go on');
    assert.deepEqual(guard1(cur, next, { word, oldSeen: T - 1, force: 'yes' }), oldPages(T - 1), word + ': force is true and nothing else');
  }
  assert.deepEqual(guard1('', 'F', { word: 'on', oldSeen: T - 1, now: undefined }), oldPages(T - 1), 'no clock reading: the old page counts as about (the guard asks rather than lets through)');
  assert.deepEqual(guard1('F', 'F', { oldSeen: T - 1 }), SAME, 'no lock change: an old page about is no reason to refuse a save');
  assert.deepEqual(guard1('F', '', { oldSeen: T - 1 }), lock409('F'), 'no word: 409 lock, whatever old pages do');
});

test('lockGuardP1: a lock change while proposals with content wait is 409 proposals with their count, force or not; old-pages is asked first', () => {
  for (const [cur, next, word] of CHANGES) {
    assert.deepEqual(guard1(cur, next, { word, proposals: 1 }), waiting(1), word);
    assert.deepEqual(guard1(cur, next, { word, proposals: 3, force: true }), waiting(3), word + ': force does not pass proposals');
    assert.deepEqual(guard1(cur, next, { word, proposals: 2, oldSeen: T - 1 }), oldPages(T - 1), word + ': old pages first, then the merge');
    assert.deepEqual(guard1(cur, next, { word, proposals: 0 }), CHANGE, word + ': none wait');
    assert.deepEqual(guard1(cur, next, { word }), CHANGE, word + ': none counted');
  }
  assert.deepEqual(guard1('F', 'F', { proposals: 5 }), SAME, 'without a lock change proposals may wait');
});

// ---- oldRoute (3.5) -----------------------------------------------------------------------------------------------

const OLD = { serve: 'old', seen: true }, CLOSED = { status: 401, body: { error: 'old-page' }, seen: true };
const P1 = { serve: 'p1' }, SYNC2 = { status: 409, body: { error: 'sync2' } };

test('oldRoute: every cell of 3.5\'s table: an open account serves an old page as proposals, a closed one answers it 401; a labelled page gets 3.3, or sync2 once the account is on version 2', () => {
  const cells = [
    [{ p0: 'open' }, 'p0', OLD, 'open, unlabelled: after the lock guard, pulls get nothing new and uploads become proposals'],
    [{ p0: 'closed' }, 'p0', CLOSED, 'closed, unlabelled: 401 to every request'],
    [{ p0: 'open', v2: true }, 'p0', OLD, 'version 2 does not change how an open account serves an old page'],
    [{ p0: 'closed', v2: true }, 'p0', CLOSED],
    [{ p0: 'open' }, 'p1', P1, 'open, labelled: the rules of 3.3'],
    [{ p0: 'closed' }, 'p1', P1, 'closed, labelled: the rules of 3.3'],
    [{ p0: 'open', v2: false }, 'p1', P1],
    [{ p0: 'open', v2: true }, 'p1', SYNC2, 'open, labelled, on version 2: P1 stops and asks for a reload'],
    [{ p0: 'closed', v2: true }, 'p1', SYNC2, 'closed, labelled, on version 2'],
    [{ rev: 5, chats: {}, deleted: {} }, 'p0', OLD, 'an index without p0 (written before Release 1) is open'],
    [{ rev: 5, chats: {}, deleted: {} }, 'p1', P1, 'an index without v2 is not on version 2'],
    [{ p0: 'open', v2: 'true' }, 'p1', P1, 'v2 is true and nothing else: P1 never stops for good on a stray value'],
    [{ p0: 'open' }, 'v2', { serve: 'v2' }, 'a version 2 route: 3.5 does not restrict it (3.4 has its own 404)'],
  ];
  for (const [idx, label, want, what] of cells) {
    const before = copy(idx);
    assert.deepEqual(R.oldRoute(idx, label), want, what || JSON.stringify(idx) + ' ' + label);
    assert.deepEqual(idx, before, 'the index is only read');
  }
  assert.deepEqual(R.oldRoute(null, 'p0'), OLD, 'an account with no index yet is open');
  assert.throws(() => R.oldRoute({}, 'p2'), { name: 'TypeError', message: /label/ }, 'a label labelOf never gives is a programming error');
});

test('oldRoute: SYNC_OLD=closed answers every unlabelled request 401 in any account; a labelled one is still served (no 409 sync2 in Release 1)', () => {
  assert.deepEqual(R.oldRoute({ p0: 'open' }, 'p0', 'closed'), CLOSED);
  assert.deepEqual(R.oldRoute({}, 'p0', 'closed'), CLOSED);
  assert.deepEqual(R.oldRoute({ p0: 'open' }, 'p1', 'closed'), P1);
  assert.deepEqual(R.oldRoute({ p0: 'open', v2: true }, 'p1', 'closed'), SYNC2);
  assert.deepEqual(R.oldRoute({ p0: 'open' }, 'p0', 'auto'), OLD, 'auto: the state of the account decides');
  assert.deepEqual(R.oldRoute({ p0: 'closed' }, 'p0', 'auto'), CLOSED);
});

// ---- proposal, addProposal, contentProposals (3.5) ----------------------------------------------------------------

const MB = 1024 * 1024;
const OLD_PAGE = 'p0:0123456789ab';
const prop = (kind, id, data, o = {}) => R.proposal({ pid: o.pid || `pid-${kind}-${id}`, kind, id, by: o.by || OLD_PAGE, at: o.at || T, fp: o.fp || '', data });
const delOf = (id, o = {}) => R.proposal({ pid: o.pid || 'pid-del-' + id, kind: 'del', id, by: o.by || OLD_PAGE, at: o.at || T, fp: o.fp || '' });
// heads(kind, id): the head of the record a proposal is for, as the route reads it (null when there is none).
const headsOf = map => (kind, id) => (kind === 'chat' ? (map.chats || {})[id] : map[kind]) || null;
const size = data => Buffer.byteLength(JSON.stringify(data));

test('proposal: the file of a proposal, {pid, kind, id, by, at, k, sha, size, data}, with data the last key; sha and size are of the data\'s JSON text, in bytes', () => {
  const c = chat('chat-1', 'Grüße aus Köln');
  const p = R.proposal({ pid: 'pid-1', kind: 'chat', id: 'chat-1', by: OLD_PAGE, at: T, fp: '', data: c });
  assert.deepEqual(p, { pid: 'pid-1', kind: 'chat', id: 'chat-1', by: OLD_PAGE, at: T, k: '', sha: sha(c), size: size(c), data: c });
  assert.deepEqual(Object.keys(p), ['pid', 'kind', 'id', 'by', 'at', 'k', 'sha', 'size', 'data'], 'data last, so its text can be copied out of the file');
  assert.notEqual(p.size, JSON.stringify(c).length, 'bytes, not characters');
  assert.equal(prop('chat', 'chat-1', sealed('chat-1'), { fp: 'F' }).k, 'F', 'sealed by today\'s page without k: the lock it came under');
  assert.equal(prop('chat', 'chat-1', sealed('chat-1', 'G'), { fp: 'F' }).k, 'G', 'its own k');
  assert.equal(prop('projects', 'projects', { enc: 'x' }, { fp: 'F' }).k, 'F', 'sealed projects');
  assert.equal(prop('settings', 'settings', { theme: 'dark', lock: { salt: 'F', check: 'c' }, vault: 'x', keys: {} }, { fp: 'F' }).k, 'F', 'settings: the lock their vault is sealed under');
  assert.equal(prop('settings', 'settings', { theme: 'dark' }).k, '', 'settings without a lock');
  assert.equal(R.proposal({ pid: 'pid-s', kind: 'settings', by: OLD_PAGE, at: T, fp: '', data: { theme: 'dark' } }).id, 'settings', 'the settings and the projects take their kind as their id');
  assert.equal(R.proposal({ pid: 'pid-p', kind: 'projects', by: OLD_PAGE, at: T, fp: '', data: [] }).id, 'projects');
});

test('proposal: a del has no data and is keyed by its id: sha is the id, size 0', () => {
  const d = delOf('chat-1', { fp: 'F' });
  assert.deepEqual(d, { pid: 'pid-del-chat-1', kind: 'del', id: 'chat-1', by: OLD_PAGE, at: T, k: '', sha: 'chat-1', size: 0 });
  assert.throws(() => R.proposal({ pid: 'x', kind: 'blob', id: 'x', data: 1 }), { name: 'TypeError', message: /chat, del, settings or projects/ }, 'only the four kinds');
});

test('addProposal: a new upload is added, to the list it is handed, so a batch that sends one chat twice keeps it once', () => {
  const idx = index({ chats: { 'chat-1': T - 10 } }), heads = headsOf({ chats: { 'chat-1': headOn(T - 10, chat('chat-1')) } }), list = [];
  const p = prop('chat', 'chat-1', chat('chat-1', 'new'));
  assert.equal(R.addProposal(idx, heads, list, p, 256 * MB), 'added');
  assert.deepEqual(list, [p]);
  assert.equal(R.addProposal(idx, heads, list, prop('chat', 'chat-1', chat('chat-1', 'new'), { pid: 'pid-again' }), 256 * MB), 'known');
  assert.deepEqual(list, [p]);
  assert.equal(R.addProposal(idx, heads, list, prop('chat', 'chat-new', chat('chat-new'))), 'added', 'without a limit');
  assert.equal(R.addProposal(index(), null, [], prop('chat', 'chat-2', chat('chat-2')), MB), 'added', 'without heads: no record known');
  assert.deepEqual(idx, index({ chats: { 'chat-1': T - 10 } }), 'the index is only read');
});

test('addProposal: the same kind, id and sha as a waiting proposal is known, whoever sent it and when: nothing written', () => {
  const c = chat('chat-1', 'from an old page'), list = [prop('chat', 'chat-1', c)], before = copy(list);
  assert.equal(R.addProposal(index(), null, list, prop('chat', 'chat-1', c, { pid: 'pid-2', by: 'p0:ffffffffffff', at: T + 9 }), MB), 'known');
  assert.deepEqual(list, before);
  assert.equal(R.addProposal(index(), null, list, prop('chat', 'chat-2', { ...c, id: 'chat-2' }), MB), 'added', 'another id');
  const s = { theme: 'dark' }, docs = [prop('settings', 'settings', s)];
  assert.equal(R.addProposal(index(), null, docs, prop('settings', 'settings', s, { pid: 'pid-s2' }), MB), 'known', 'the settings again');
  assert.equal(R.addProposal(index(), null, docs, prop('projects', 'projects', s), MB), 'added', 'another kind');
});

test('addProposal: content whose sha is in the record\'s shas is known: the old page sent back a version the record had', () => {
  const v1 = chat('chat-1', 'q'), v2 = chat('chat-1', 'q a'), v3 = chat('chat-1', 'q a more'), v4 = chat('chat-1', 'q a more new');
  const idx = index({ chats: { 'chat-1': T - 10 } }), heads = headsOf({ chats: { 'chat-1': headOn(T - 10, v3, { shas: [sha(v3), sha(v2), sha(v1)] }) } }), list = [];
  for (const v of [v1, v2, v3]) assert.equal(R.addProposal(idx, heads, list, prop('chat', 'chat-1', v), MB), 'known', JSON.stringify(v.messages));
  assert.deepEqual(list, []);
  assert.equal(R.addProposal(idx, heads, list, prop('chat', 'chat-1', v4), MB), 'added');
  const s1 = { theme: 'dark' }, p1 = [{ id: 'proj-1', name: 'Garden' }];
  const docs = headsOf({ settings: headOn(T - 20, s1), projects: headOn(T - 30, p1) });
  assert.equal(R.addProposal(idx, docs, [], prop('settings', 'settings', s1), MB), 'known', 'the settings the record has');
  assert.equal(R.addProposal(idx, docs, [], prop('projects', 'projects', p1), MB), 'known', 'the projects the record has');
  assert.equal(R.addProposal(idx, docs, [], prop('settings', 'settings', { theme: 'light' }), MB), 'added');
  assert.equal(R.addProposal(idx, docs, [], prop('settings', 'settings', p1), MB), 'added', 'the shas of the settings, not of the projects');
});

test('addProposal: only a live chat\'s shas count; a head of today\'s format has none (3.1)', () => {
  const v = chat('chat-1'), heads = headsOf({ chats: { 'chat-1': headOn(T - 10, v) } });
  assert.equal(R.addProposal(index({ deleted: { 'chat-1': T - 5 } }), heads, [], prop('chat', 'chat-1', v), MB), 'added', 'a chat that was deleted: the page that merges decides');
  assert.equal(R.addProposal(index(), heads, [], prop('chat', 'chat-1', v), MB), 'added', 'a chat the index does not list');
  const today = headsOf({ chats: { 'chat-1': { rev: T - 10, size: 10, data: v } } });
  assert.equal(R.addProposal(index({ chats: { 'chat-1': T - 10 } }), today, [], prop('chat', 'chat-1', v), MB), 'added', 'today\'s format: shas []');
});

test('addProposal: every proposal weighs at least PROPOSAL_MIN (4 KB): many small ones (a del, a short chat) stop at the limit too, bounding their files and the list of what waits (limits)', () => {
  assert.equal(R.PROPOSAL_MIN, 4096);
  assert.deepEqual([R.proposalWeight(delOf('chat-a')), R.proposalWeight(prop('chat', 'chat-a', chat('chat-a'))), R.proposalWeight({ size: 5000 }), R.proposalWeight({})], [4096, 4096, 5000, 4096]);
  const list = [];
  let n = 0;
  while (R.addProposal(index(), null, list, delOf('chat-' + n), 10 * 4096) === 'added') n++;
  assert.equal(n, 10, 'ten of them in 40 KB, however small');
  assert.equal(R.addProposal(index(), null, list, prop('chat', 'chat-x', chat('chat-x')), 10 * 4096), 'full');
});

test('addProposal: past the limit is full (the route answers 507): nothing is added; known is decided before full', () => {
  const a = prop('chat', 'chat-a', chat('chat-a', 'x'.repeat(5000))), b = prop('chat', 'chat-b', chat('chat-b', 'y'.repeat(4500)));
  const total = a.size + b.size;
  let list = [a];
  assert.equal(R.addProposal(index(), null, list, b, total), 'added', 'up to the limit itself');
  list = [a]; const before = copy(list);
  assert.equal(R.addProposal(index(), null, list, b, total - 1), 'full', 'one byte over');
  assert.deepEqual(list, before);
  assert.equal(R.addProposal(index(), null, list, prop('chat', 'chat-a', a.data, { pid: 'pid-x' }), 0), 'known', 'the same proposal again is known, also at a full list');
  const v = chat('chat-1'), heads = headsOf({ chats: { 'chat-1': headOn(T - 10, v) } });
  assert.equal(R.addProposal(index({ chats: { 'chat-1': T - 10 } }), heads, list, prop('chat', 'chat-1', v), 0), 'known', 'a version the record had is known, also at a full list');
  assert.equal(R.addProposal(index(), null, [a], delOf('chat-z'), a.size + R.PROPOSAL_MIN), 'added', 'a del weighs what a small proposal weighs (PROPOSAL_MIN): at the limit it still fits');
  assert.equal(R.addProposal(index(), null, [a], delOf('chat-z'), a.size + R.PROPOSAL_MIN - 1), 'full', 'past it a del is full too');
});

test('addProposal: a later upload never replaces an earlier one: an older copy sent after a newer one is a proposal of its own', () => {
  const v2 = chat('chat-1', 'q a'), v4 = chat('chat-1', 'q a more new'), first = prop('chat', 'chat-1', v4);
  const list = [first], kept = copy(first);
  assert.equal(R.addProposal(index({ chats: { 'chat-1': T - 10 } }), headsOf({ chats: { 'chat-1': headOn(T - 10, chat('chat-1', 'q')) } }), list, prop('chat', 'chat-1', v2, { pid: 'pid-later' }), MB), 'added');
  assert.deepEqual(list.map(p => p.pid), [first.pid, 'pid-later'], 'both wait, the earlier first');
  assert.deepEqual(list[0], kept, 'the earlier one is untouched');
});

test('addProposal: a del is keyed by its id: the same delete twice is known, two ids are two proposals, and the record\'s shas are not looked at', () => {
  // heads answers for chat-1 whatever kind is asked, and its shas hold the id: a del must not look there.
  const list = [], heads = (kind, id) => (id === 'chat-1' ? headOn(T - 10, chat('chat-1'), { shas: ['chat-1'] }) : null), idx = index({ chats: { 'chat-1': T - 10 } });
  assert.equal(R.addProposal(idx, heads, list, delOf('chat-1'), MB), 'added');
  assert.equal(R.addProposal(idx, heads, list, delOf('chat-1', { pid: 'pid-again', by: 'p0:ffffffffffff' }), MB), 'known');
  assert.equal(R.addProposal(idx, heads, list, delOf('chat-2'), MB), 'added');
  assert.equal(R.addProposal(idx, heads, list, prop('chat', 'chat-1', chat('chat-1', 'new')), MB), 'added', 'a put and a del of one chat are two proposals');
  assert.deepEqual(list.map(p => [p.kind, p.id]), [['del', 'chat-1'], ['del', 'chat-2'], ['chat', 'chat-1']]);
});

test('addProposal: an item without its sha or size, or of another kind, is a programming error (build it with proposal())', () => {
  const c = chat('chat-1');
  const built = { name: 'TypeError', message: /built by proposal\(\)/ };
  assert.throws(() => R.addProposal(index(), null, [], { pid: 'x', kind: 'chat', id: 'chat-1', data: c }, MB), built, 'no sha');
  assert.throws(() => R.addProposal(index(), null, [], { pid: 'x', kind: 'chat', id: 'chat-1', sha: sha(c), data: c }, MB), built, 'no size');
  assert.throws(() => R.addProposal(index(), null, [], { ...prop('chat', 'chat-1', c), kind: 'blob' }, MB), built, 'another kind');
});

test('contentProposals: the proposals that carry data, which a lock change waits for: every kind but del', () => {
  assert.equal(R.contentProposals([]), 0);
  assert.equal(R.contentProposals(undefined), 0);
  assert.equal(R.contentProposals([delOf('chat-1'), delOf('chat-2')]), 0, 'deletes hold nothing plain or sealed');
  assert.equal(R.contentProposals([prop('chat', 'chat-1', chat('chat-1')), delOf('chat-1'), prop('settings', 'settings', {}), prop('projects', 'projects', [])]), 3);
});

// ---- repairPlan (3.2) ---------------------------------------------------------------------------------------------

// What the first request of an account finds on disk: the revision of each chat file (null when it cannot be read),
// and of the settings and the projects (0 when there are none); trash: the names in trash/.
const onDisk = (chats, o = {}) => ({ chats, settings: 0, projects: 0, ...o });
const moved = (id, rev, o = {}) => ({ name: `${id}@${rev}`, id, rev, at: T, by: 'repair', ...o });

test('repairPlan: an index that matches the files needs nothing: the same index, no moves, no log, only the floor; the index handed in is left as it was', () => {
  const idx = index({ rev: T - 5, chats: { 'chat-a': T - 10, 'chat-b': T - 5 }, deleted: { 'chat-c': T - 20 }, p0: 'open', oldSeen: T - 99 }), before = copy(idx);
  const r = R.repairPlan(idx, onDisk({ 'chat-a': T - 10, 'chat-b': T - 5 }), ['chat-c@' + (T - 30)], T);
  assert.deepEqual(r, { idx: { ...before, rev: T }, moves: [], renumbers: [], log: [] });
  assert.deepEqual(idx, before);
});

test('repairPlan: a chat named __proto__ (or constructor) is an id like any other: listed at its file\'s revision it stays, listed again it takes its revision in the index, and its file not there it is lost, never a change of the index\'s prototype', () => {
  const own = (o, k) => Object.prototype.hasOwnProperty.call(o, k) ? o[k] : undefined, ids = o => Object.keys(o).sort();
  const files = { chats: Object.defineProperty({}, '__proto__', { value: T - 5, enumerable: true, writable: true, configurable: true }) };
  const listed = R.repairPlan(index({ rev: T - 5, chats: JSON.parse(`{"__proto__":${T - 5},"constructor":${T - 6}}`) }), { chats: { ...files.chats, constructor: T - 6 } }, [], T);
  assert.deepEqual(ids(listed.idx.chats), ['__proto__', 'constructor']); assert.equal(own(listed.idx.chats, '__proto__'), T - 5);
  assert.deepEqual(listed.log, []); assert.equal(Object.getPrototypeOf(listed.idx.chats), Object.prototype, 'an ordinary object, every id an own property');
  const relisted = R.repairPlan(index({ rev: T - 5 }), files, [], T);
  assert.deepEqual(ids(relisted.idx.chats), ['__proto__']); assert.equal(own(relisted.idx.chats, '__proto__'), T + 1);
  assert.deepEqual(relisted.renumbers, [{ id: '__proto__', from: T - 5, rev: T + 1 }]);
  assert.equal(JSON.stringify(relisted.idx.chats), `{"__proto__":${T + 1}}`, 'written as JSON with it');
  const lost = R.repairPlan(index({ rev: T - 5, chats: JSON.parse(`{"__proto__":${T - 5}}`) }), onDisk({}), [`__proto__@${T - 5}`], T);
  assert.deepEqual(ids(lost.idx.chats), []); assert.equal(own(lost.idx.deleted, '__proto__'), T + 1, 'its delete finished from the trash');
});

test('repairPlan with lost (an index not there, or damaged and put aside): a chat the trash holds that has no file and no listing gets a tombstone at the next revision; one with a file, a listing or a tombstone is left as the rest of the plan says', () => {
  const trash = [`chat-gone@${T - 50}.json`, `chat-gone@${T - 40}`, `chat-back@${T - 30}`, `chat-listed@${T - 20}`, 'not-an-entry', `chat-dead@${T - 9}`];
  const r = R.repairPlan(index({ rev: 0, chats: { 'chat-listed': T - 20 }, deleted: { 'chat-dead': T - 8 } }), onDisk({ 'chat-back': T - 25, 'chat-listed': T - 20 }), trash, T, { lost: true });
  assert.deepEqual(r.idx.deleted, { 'chat-dead': T - 8, 'chat-gone': T + 2 });
  assert.deepEqual(Object.keys(r.idx.chats).sort(), ['chat-back', 'chat-listed']);
  assert.match(r.log.join('\n'), new RegExp(`deleted chat-gone at ${T + 2}, the index was lost: its file is in the trash as chat-gone@${T - 40}`));
  assert.deepEqual(R.repairPlan(index(), onDisk({}), trash, T).idx.deleted, {}, 'without lost the trash makes no tombstone');
});

test('repairPlan row 1: a chat file whose id the index does not list is listed, at the next revision above the floor, and its record takes that revision', () => {
  const r = R.repairPlan(index({ rev: T - 10, chats: { 'chat-a': T - 10 } }), onDisk({ 'chat-a': T - 10, 'chat-b': T - 7 }), [], T);
  assert.deepEqual(r.idx.chats, { 'chat-a': T - 10, 'chat-b': T + 1 }); assert.deepEqual(r.idx.deleted, {});
  assert.deepEqual(r.renumbers, [{ id: 'chat-b', from: T - 7, rev: T + 1 }]);
  assert.deepEqual(r.moves, []); assert.deepEqual(r.log, [`listed chat-b at ${T + 1}, its file at ${T - 7}`]);
});

test('repairPlan row 2: a file newer than its tombstone is live again and the tombstone goes (a put after a delete whose index write did not happen)', () => {
  const r = R.repairPlan(index({ rev: T - 20, deleted: { 'chat-a': T - 20 } }), onDisk({ 'chat-a': T - 10 }), [], T);
  assert.deepEqual([r.idx.chats, r.idx.deleted, r.moves, r.renumbers], [{ 'chat-a': T + 1 }, {}, [], [{ id: 'chat-a', from: T - 10, rev: T + 1 }]]);
  assert.deepEqual(r.log, [`restored chat-a at ${T + 1}, its file at ${T - 10}, after its delete at ${T - 20}`]);
  const both = R.repairPlan(index({ rev: T - 20, chats: { 'chat-a': T - 30 }, deleted: { 'chat-a': T - 20 } }), onDisk({ 'chat-a': T - 10 }), [], T);
  assert.deepEqual([both.idx.chats, both.idx.deleted], [{ 'chat-a': T + 1 }, {}], 'also when the index lists it as well');
});

test('repairPlan row 3: a file not newer than its tombstone goes to the trash as <id>@<its rev>; the tombstone stays (a delete whose move did not happen)', () => {
  for (const file of [T - 20, T - 10]) {
    const r = R.repairPlan(index({ rev: T - 10, deleted: { 'chat-a': T - 10 } }), onDisk({ 'chat-a': file }), [], T);
    assert.deepEqual(r.moves, [moved('chat-a', file)], String(file));
    assert.deepEqual([r.idx.chats, r.idx.deleted], [{}, { 'chat-a': T - 10 }]);
    assert.deepEqual(r.log, [`trashed chat-a@${file}, deleted at ${T - 10}`]);
  }
  const listed = R.repairPlan(index({ rev: T - 10, chats: { 'chat-a': T - 20 }, deleted: { 'chat-a': T - 10 } }), onDisk({ 'chat-a': T - 20 }), [], T);
  assert.deepEqual([listed.idx.chats, listed.idx.deleted, listed.moves], [{}, { 'chat-a': T - 10 }, [moved('chat-a', T - 20)]], 'also when the index lists it as well');
  const had = R.repairPlan(index({ rev: T - 10, deleted: { 'chat-a': T - 10 } }), onDisk({ 'chat-a': T - 20 }), [`chat-a@${T - 20}.json`], T);
  assert.deepEqual(had.moves, [moved('chat-a', T - 20, { drop: true })], 'the trash has that version already: the file goes, the entry (and who deleted it) stays');
  assert.deepEqual(had.log, [`trashed chat-a@${T - 20}, deleted at ${T - 10} (the trash had it)`]);
});

test('repairPlan row 4: a listed chat whose file has another revision is listed again, above the floor, and its record takes that revision (an index write that did not happen)', () => {
  const r = R.repairPlan(index({ rev: T - 30, chats: { 'chat-a': T - 30, 'chat-b': T - 5 } }), onDisk({ 'chat-a': T - 10, 'chat-b': T - 8 }), [], T);
  assert.deepEqual(r.idx.chats, { 'chat-a': T + 1, 'chat-b': T + 2 }, 'newer or older: the file says what is there, and every device gets it again');
  assert.deepEqual(r.renumbers, [{ id: 'chat-a', from: T - 10, rev: T + 1 }, { id: 'chat-b', from: T - 8, rev: T + 2 }]);
  assert.deepEqual(r.moves, []);
  assert.deepEqual(r.log, [`moved chat-a from ${T - 30} to ${T + 1}, its file at ${T - 10}`, `moved chat-b from ${T - 5} to ${T + 2}, its file at ${T - 8}`]);
});

test('repairPlan row 5: a listed chat without its file, found in the trash as <id>@<listed rev>, is deleted with a tombstone of the next revision above the floor', () => {
  const r = R.repairPlan(index({ rev: T - 5, chats: { 'chat-a': T - 10, 'chat-b': T - 5 } }), onDisk({ 'chat-b': T - 5 }), [`chat-a@${T - 10}`], T);
  assert.deepEqual([r.idx.chats, r.idx.deleted, r.idx.rev], [{ 'chat-b': T - 5 }, { 'chat-a': T + 1 }, T + 1], 'the floor is the clock (T); the tombstone comes after it');
  assert.deepEqual(r.moves, []);
  assert.deepEqual(r.log, [`deleted chat-a at ${T + 1}, its file is in the trash as chat-a@${T - 10}`]);
  const json = R.repairPlan(index({ chats: { 'chat-a': T - 10 } }), onDisk({}), [`chat-a@${T - 10}.json`], T);
  assert.deepEqual(json.idx.deleted, { 'chat-a': T + 1 }, 'a trash name with its .json');
  const other = R.repairPlan(index({ chats: { 'chat-a': T - 10 } }), onDisk({}), [`chat-a@${T - 30}`], T);
  assert.deepEqual([other.idx.chats, other.idx.deleted, other.log], [{}, {}, ['lost chat-a']], 'another version in the trash is not this one');
});

test('repairPlan row 6: a listed chat with no file and nothing in the trash leaves the list with no tombstone, logged as lost <id>', () => {
  const r = R.repairPlan(index({ rev: T - 10, chats: { 'chat-a': T - 10, 'chat-b': T - 20 } }), onDisk({ 'chat-b': T - 20 }), [], T);
  assert.deepEqual([r.idx.chats, r.idx.deleted, r.moves, r.log], [{ 'chat-b': T - 20 }, {}, [], ['lost chat-a']]);
  const older = R.repairPlan(index({ rev: T - 10, chats: { 'chat-a': T - 10 }, deleted: { 'chat-a': T - 40 } }), onDisk({}), [], T);
  assert.deepEqual([older.idx.chats, older.idx.deleted, older.log], [{}, { 'chat-a': T - 40 }, ['lost chat-a']], 'a tombstone older than the listing stays as it was: none is written');
  const newer = R.repairPlan(index({ rev: T - 10, chats: { 'chat-a': T - 40 }, deleted: { 'chat-a': T - 10 } }), onDisk({}), [], T);
  assert.deepEqual([newer.idx.chats, newer.idx.deleted, newer.log], [{}, { 'chat-a': T - 10 }, [`unlisted chat-a, deleted at ${T - 10}`]], 'listed and deleted later: the delete stands and nothing is lost');
});

test('repairPlan: the floor: idx.rev ends at least every revision in chats, deleted, settings and projects, and now; the revisions of a lost chat count too', () => {
  const cases = [
    ['the clock', index({ rev: T - 100, chats: { 'chat-a': T - 50 } }), onDisk({ 'chat-a': T - 50 }), T],
    ['a chat', index({ rev: T - 100, chats: { 'chat-a': T + 3 } }), onDisk({ 'chat-a': T + 3 }), T + 3],
    ['a chat only on disk (listed after it)', index({ rev: T - 100 }), onDisk({ 'chat-a': T + 4 }), T + 5],
    ['a tombstone', index({ rev: T - 100, deleted: { 'chat-a': T + 5 } }), onDisk({}), T + 5],
    ['the settings', index({ rev: T - 100 }), onDisk({}, { settings: T + 6 }), T + 6],
    ['the projects', index({ rev: T - 100 }), onDisk({}, { projects: T + 7 }), T + 7],
    ['the index\'s own counter', index({ rev: T + 8 }), onDisk({}), T + 8],
    ['a lost chat: a page may hold its revision as a cursor', index({ rev: T - 100, chats: { 'chat-a': T + 9 } }), onDisk({}), T + 9],
    ['an index of today, without rev', { chats: { 'chat-a': T - 50 }, deleted: { 'chat-b': T + 2 } }, onDisk({ 'chat-a': T - 50 }), T + 2],
  ];
  for (const [what, idx, files, want] of cases) assert.equal(R.repairPlan(idx, files, [], T).idx.rev, want, what);
  const r = R.repairPlan(index({ rev: T - 100, chats: { 'chat-a': T - 10 } }), onDisk({ 'chat-b': T + 7 }), [`chat-a@${T - 10}`], T);
  assert.deepEqual([r.idx.deleted, r.idx.chats, r.idx.rev], [{ 'chat-a': T + 8 }, { 'chat-b': T + 9 }, T + 9], 'a tombstone it writes, and a chat it lists, come after every revision on disk');
  const two = R.repairPlan(index({ rev: T - 100, chats: { 'chat-a': T - 10, 'chat-b': T - 20 } }), onDisk({}), [`chat-a@${T - 10}`, `chat-b@${T - 20}`], T);
  assert.deepEqual(two.idx.deleted, { 'chat-a': T + 1, 'chat-b': T + 2 }, 'each its own revision');
});

test('repairPlan: what a crash left, all at once: never a tombstone for a missing file (the 9.3 folder)', () => {
  // The folder of sync-v1's repair test: index writes that did not happen, a delete half done, a file that is gone.
  const idx = { chats: { 'chat-ok': 100, 'chat-after-delete': 300, 'chat-deleted-late': 150, 'chat-moved': 130, 'chat-lost': 160, 'chat-trashed': 170 }, deleted: { 'chat-after-delete': 200, 'chat-deleted-late': 250 } };
  const files = onDisk({ 'chat-ok': 100, 'chat-after-delete': 300, 'chat-deleted-late': 150, 'chat-unlisted': 120, 'chat-moved': 140 });
  const before = copy(idx), r = R.repairPlan(idx, files, ['chat-trashed@170.json'], T);
  assert.deepEqual(idx, before, 'the index handed in is left as it was');
  assert.deepEqual(r.idx, { rev: T + 4, chats: { 'chat-after-delete': T + 1, 'chat-moved': T + 2, 'chat-ok': 100, 'chat-unlisted': T + 4 }, deleted: { 'chat-deleted-late': 250, 'chat-trashed': T + 3 } });
  assert.deepEqual(r.moves, [{ name: 'chat-deleted-late@150', id: 'chat-deleted-late', rev: 150, at: T, by: 'repair' }]);
  assert.deepEqual(r.renumbers, [{ id: 'chat-after-delete', from: 300, rev: T + 1 }, { id: 'chat-moved', from: 140, rev: T + 2 }, { id: 'chat-unlisted', from: 120, rev: T + 4 }]);
  assert.deepEqual(r.log, [
    `restored chat-after-delete at ${T + 1}, its file at 300, after its delete at 200`,
    'trashed chat-deleted-late@150, deleted at 250',
    'lost chat-lost',
    `moved chat-moved from 130 to ${T + 2}, its file at 140`,
    `deleted chat-trashed at ${T + 3}, its file is in the trash as chat-trashed@170`,
    `listed chat-unlisted at ${T + 4}, its file at 120`,
  ], 'one line per repair, by id');
  assert.ok(!('chat-lost' in r.idx.deleted), 'a missing file is no delete');
});

test('repairPlan: a file whose revision cannot be read is left alone: not listed, not moved, not dropped from the list', () => {
  const r = R.repairPlan(index({ rev: T - 10, chats: { 'chat-a': T - 10 }, deleted: { 'chat-c': T - 5 } }), onDisk({ 'chat-a': null, 'chat-b': NaN, 'chat-c': undefined }), [], T);
  assert.deepEqual([r.idx.chats, r.idx.deleted, r.moves], [{ 'chat-a': T - 10 }, { 'chat-c': T - 5 }, []]);
  assert.deepEqual(r.log, ['unreadable chat-a', 'unreadable chat-b', 'unreadable chat-c']);
});

test('repairPlan: an index of today, or none, is read as far as it goes; the fields it does not repair stay', () => {
  const none = R.repairPlan(null, onDisk({ 'chat-a': T - 10 }), [], T);
  assert.deepEqual(none.idx, { rev: T + 1, chats: { 'chat-a': T + 1 }, deleted: {} }, 'no index: every file is listed');
  const today = R.repairPlan({ chats: { 'chat-a': T - 10 } }, onDisk({ 'chat-a': T - 10 }), [], T);
  assert.deepEqual(today.idx, { rev: T, chats: { 'chat-a': T - 10 }, deleted: {} });
  const kept = R.repairPlan(index({ rev: T - 10, p0: 'closed', oldSeen: T - 3, v2: false }), onDisk({}), [], T);
  assert.deepEqual(kept.idx, index({ rev: T, p0: 'closed', oldSeen: T - 3, v2: false }));
  assert.deepEqual(R.repairPlan(index(), { chats: { 'chat-a': T - 10 } }, undefined, T).idx.chats, { 'chat-a': T + 1 }, 'settings, projects and trash may be left out');
});

test('repairPlan: a chat it lists, moves or restores takes the next revision above the floor, so a device whose cursor came after the file was written still gets it; its record is renumbered to that revision (renumbers)', () => {
  // The files were written between T - 30 and T - 10. A device synced after that: its cursor, a clock reading, is T - 5.
  // At the start the repair runs at T. Listed at the file's own revision, these chats would stay below that cursor.
  const cursor = T - 5;
  const idx = index({ rev: T - 20, chats: { 'chat-moved': T - 25, 'chat-same': T - 15 }, deleted: { 'chat-back': T - 20 } }), before = copy(idx);
  const r = R.repairPlan(idx, onDisk({ 'chat-back': T - 10, 'chat-listed': T - 30, 'chat-moved': T - 12, 'chat-same': T - 15 }), [], T);
  assert.deepEqual(r.idx, { rev: T + 3, chats: { 'chat-back': T + 1, 'chat-listed': T + 2, 'chat-moved': T + 3, 'chat-same': T - 15 }, deleted: {} });
  for (const id of ['chat-back', 'chat-listed', 'chat-moved']) assert.ok(r.idx.chats[id] > cursor, id + ' reaches the device');
  assert.deepEqual(r.renumbers, [{ id: 'chat-back', from: T - 10, rev: T + 1 }, { id: 'chat-listed', from: T - 30, rev: T + 2 }, { id: 'chat-moved', from: T - 12, rev: T + 3 }], 'each record takes the revision the index lists');
  assert.deepEqual(r.moves, []);
  assert.deepEqual(r.log, [
    `restored chat-back at ${T + 1}, its file at ${T - 10}, after its delete at ${T - 20}`,
    `listed chat-listed at ${T + 2}, its file at ${T - 30}`,
    `moved chat-moved from ${T - 25} to ${T + 3}, its file at ${T - 12}`,
  ]);
  assert.deepEqual(idx, before, 'the index handed in is left as it was');
  // a chat listed at its file's revision is no repair: nothing renumbered
  assert.deepEqual(R.repairPlan(index({ chats: { 'chat-a': T - 10 } }), onDisk({ 'chat-a': T - 10 }), [], T).renumbers, []);
  // the revisions follow the floor: a file ahead of the clock (a clock that went back) is passed too
  const ahead = R.repairPlan(index(), onDisk({ 'chat-a': T + 50, 'chat-b': T - 10 }), [], T);
  assert.deepEqual(ahead.idx.chats, { 'chat-a': T + 51, 'chat-b': T + 52 });
});

test('renumbered: the head of a record that keeps its data and takes another revision: what it held stays, and hist starts with the revision it had and its wid', () => {
  const head = { rev: 100, by: 'p1:tab-a', wid: 'dev-A.1', k: '', hist: [[50, 'dev-B.2']], shas: ['0123456789abcdef'], at: 100 }, before = copy(head);
  const h = R.renumbered(head, T);
  assert.deepEqual(h, { rev: T, by: 'p1:tab-a', wid: 'dev-A.1', k: '', hist: [[100, 'dev-A.1'], [50, 'dev-B.2']], shas: ['0123456789abcdef'], at: 100 });
  assert.equal(Object.keys(h)[0], 'rev', 'rev stays the first key');
  assert.deepEqual(head, before, 'the head handed in is left as it was');
  assert.deepEqual(R.renumbered({ rev: 100 }, T), { rev: T, hist: [[100, '']] }, 'today\'s format: nothing is filled in but hist');
  assert.deepEqual(R.renumbered({ rev: 100, size: 9 }, T), { rev: T, size: 9, hist: [[100, '']] });
  const full = R.renumbered({ rev: 100, hist: Array.from({ length: 32 }, (_, i) => [99 - i, '']) }, T);
  assert.equal(full.hist.length, 32, 'hist stops at 32'); assert.deepEqual([full.hist[0], full.hist[31]], [[100, ''], [69, '']]);
});

// ---- trashDue (3.4 Clean-up) -----------------------------------------------------------------------------------------

const DAY = 86400e3;
// A trash entry as the clean-up weighs it: its tid (<id>@<rev>), when the chat was deleted (at) and its file's bytes.
const entry = (tid, at, size = 100) => ({ tid, at, size });

test('trashDue: days: an entry deleted at least TRASH_DAYS ago is due, a younger one stays; the entries handed in are left as they were', () => {
  const list = [entry('chat-old@1', T - 61 * DAY), entry('chat-edge@2', T - 60 * DAY), entry('chat-young@3', T - 60 * DAY + 1), entry('chat-new@4', T - DAY), entry('chat-now@5', T)];
  const before = copy(list);
  assert.deepEqual(R.trashDue(list, T, 60, Infinity), ['chat-old@1', 'chat-edge@2'], 'kept 60 days: on the 60th day it goes');
  assert.deepEqual(list, before);
  assert.deepEqual(R.trashDue(list, T, 1, Infinity), ['chat-old@1', 'chat-edge@2', 'chat-young@3', 'chat-new@4'], 'one day');
  assert.deepEqual(R.trashDue(list, T, 365, Infinity), [], 'nothing is a year old');
  assert.deepEqual(R.trashDue([], T, 60, 1000), [], 'an empty trash');
  assert.deepEqual(R.trashDue([entry('chat-later@6', T + DAY)], T, 60, Infinity), [], 'deleted after now (a clock that went back): not due');
});

test('trashDue: size cap: while the trash holds more than maxBytes the oldest go first; at the cap exactly, nothing goes', () => {
  const list = [entry('chat-c@3', T - 3000, 400), entry('chat-a@1', T - 5000, 400), entry('chat-d@4', T - 1000, 400), entry('chat-b@2', T - 4000, 400)];
  assert.deepEqual(R.trashDue(list, T, 60, 1000), ['chat-a@1', 'chat-b@2'], '1600 bytes: two go, 800 stay');
  assert.deepEqual(R.trashDue(list, T, 60, 1600), [], 'at the cap exactly: nothing');
  assert.deepEqual(R.trashDue(list, T, 60, 1599), ['chat-a@1'], 'one byte over: the oldest goes');
  assert.deepEqual(R.trashDue(list, T, 60, 0), ['chat-a@1', 'chat-b@2', 'chat-c@3', 'chat-d@4'], 'a cap of nothing: everything goes');
  assert.deepEqual(R.trashDue([entry('chat-big@9', T, 5000)], T, 60, 1000), ['chat-big@9'], 'one entry larger than the cap goes as well');
});

test('trashDue: the old ones by days first, and they no longer count for the size; then the oldest of the rest; the list is oldest first', () => {
  const list = [entry('chat-y@5', T - 2 * DAY, 300), entry('chat-old@1', T - 90 * DAY, 5000), entry('chat-x@4', T - 3 * DAY, 300), entry('chat-z@6', T - DAY, 300), entry('chat-older@0', T - 100 * DAY, 10)];
  assert.deepEqual(R.trashDue(list, T, 60, 600), ['chat-older@0', 'chat-old@1', 'chat-x@4'], 'the two old ones, then x: 600 bytes stay');
  assert.deepEqual(R.trashDue(list, T, 60, 900), ['chat-older@0', 'chat-old@1'], 'without the old ones the rest fits');
});

test('trashDue: oldest first means by the moment of the delete, then by tid; a moment that cannot be read counts as the oldest (an entry nobody can list or restore), a size that is no number as 0', () => {
  const tie = [entry('chat-b@2', T - 1000, 400), entry('chat-a@1', T - 1000, 400), entry('chat-c@3', T - 1000, 400)];
  assert.deepEqual(R.trashDue(tie, T, 60, 400), ['chat-a@1', 'chat-b@2'], 'same moment: by tid');
  const odd = [entry('chat-ok@1', T - 1000, 400), { tid: 'chat-broken@2', at: null, size: 400 }, { tid: 'chat-nosize@3', at: T - 2000, size: undefined }];
  assert.deepEqual(R.trashDue(odd, T, 60, Infinity), ['chat-broken@2'], 'no moment: due by days at once');
  assert.deepEqual(R.trashDue(odd, T, 60, 0), ['chat-broken@2', 'chat-nosize@3', 'chat-ok@1'], 'the one without a size weighs nothing, but still goes in its turn at a cap of 0');
  assert.deepEqual(R.trashDue(odd, T, 60, 400), ['chat-broken@2'], 'without the broken one, 400 bytes stay: at the cap');
  assert.deepEqual(R.trashDue([entry('chat-ok@1', T - 1000, 400)], T, 60, 399), ['chat-ok@1']);
});

test('trashDue: a number of days or a cap that is no number means no such rule (the API always hands both: config.js)', () => {
  const list = [entry('chat-a@1', T - 90 * DAY, 400), entry('chat-b@2', T - DAY, 400)];
  assert.deepEqual(R.trashDue(list, T, undefined, 500), ['chat-a@1'], 'no days: only the cap');
  assert.deepEqual(R.trashDue(list, T, 60, undefined), ['chat-a@1'], 'no cap: only the days');
  assert.deepEqual(R.trashDue(list, T, NaN, NaN), []);
});
