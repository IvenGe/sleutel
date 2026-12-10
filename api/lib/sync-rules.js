'use strict';
// The rules of sync on the server (SYNC-DESIGN 3.2), as pure functions: what a request is, who wrote a version, which
// lock a record is sealed under, what the head of a new version holds, and what a put, a delete or a save of the
// settings or the projects comes to. They read no disk, no clock and no environment: the time (now), the sizes
// (maxChat) and the lock (fp) come in as arguments. They write nothing either. The apply functions change the index
// they are handed (in memory: the counter, the chat's revision, its tombstone) and return what is to be written, the
// head of the new version or the move to the trash; accounts.change writes the record files first, then the trash
// moves, then the index, and writes nothing when its function throws.
const crypto = require('crypto');

const HIST = 32;            // earlier versions a head remembers as [rev, wid]
const SHAS = HIST + 1;      // the sha of this version and of the 32 before it
const SEALED_KEYS = new Set(['id', 'updatedAt', 'enc', 'k']);   // all a sealed chat may show
const PROJECTS_KEYS = new Set(['enc', 'k']);                    // all sealed projects may show

const isObject = x => !!x && typeof x === 'object' && !Array.isArray(x);
const hasEnc = data => isObject(data) && !!data.enc;
const filled = x => Array.isArray(x) ? x.length > 0 : isObject(x) ? Object.keys(x).length > 0 : !!x;
const textOf = data => JSON.stringify(data === undefined ? null : data);
const shaOfText = text => crypto.createHash('sha256').update(text).digest('hex').slice(0, 16);

// The next revision of an account: one more than the last, and never below the clock. Today's pages hold clock
// readings as their cursors, so a revision at least the clock stays above all of them; a clock that went back
// never makes a revision go back. idx.rev keeps it (the index is written by change).
function nextRev(idx, now) {
  const last = Number.isFinite(idx.rev) ? idx.rev : 0;
  idx.rev = Math.max(last + 1, Number.isFinite(now) ? now : 0);
  return idx.rev;
}

// Which page sent a request: 'v2' by its path (/api/v2/…, or /v2/… as app.js hands paths on), 'p1' by pv=1 in the
// query (URLSearchParams or a plain object) or pv: 1 in the body, else 'p0' (today's page, unlabelled).
function labelOf(path, query, body) {
  if (/^(?:\/api)?\/v2(?:\/|$)/.test(String(path || ''))) return 'v2';
  const pv = query && (typeof query.get === 'function' ? query.get('pv') : query.pv);
  if (pv === '1' || (isObject(body) && body.pv === 1)) return 'p1';
  return 'p0';
}

// Who wrote a version or a proposal, as `by`: a task as itself; a P1 tab and a version 2 device by their ids; an old
// page by a hash of its user agent and address (only shown to the person; no rule depends on it). The routes check
// the tab or device id before they ask for a tag.
function writerTag({ label, tab, dev, ua, addr, task } = {}) {
  if (task !== undefined && task !== null && task !== '') return 'task:' + task;
  if (label === 'p1') return 'p1:' + tab;
  if (label === 'v2') return 'd:' + dev;
  return 'p0:' + crypto.createHash('sha256').update(`${ua || ''} ${addr || ''}`).digest('hex').slice(0, 12);
}

// The lock a record is sealed under: '' when it is plain; its own k when it carries one; else fp, the lock it came
// under (today's page seals without k).
const kOf = (data, fp = '') => !hasEnc(data) ? '' : typeof data.k === 'string' ? data.k : fp;

// The first 16 hex digits of the sha-256 of the data's JSON text.
const sha = data => shaOfText(textOf(data));

// The head of a new version, with data the last key, so that the data can be copied out of the file text without
// parsing it. prev is the head of the version before (or null for a first version); a head of today's format
// ({rev, size, data}) counts with wid '', hist [] and shas []. ctx: {rev, by, wid, now, fp}.
function headOf(prev, data, ctx) {
  return {
    rev: ctx.rev, by: ctx.by, wid: ctx.wid || '', k: kOf(data, ctx.fp),
    hist: prev ? [[prev.rev, prev.wid || ''], ...(prev.hist || [])].slice(0, HIST) : [],
    shas: [sha(data), ...(prev ? prev.shas || [] : [])].slice(0, SHAS),
    at: ctx.now, data,
  };
}

// The account's lock, as the settings hold it, and its fingerprint: its salt, or '' without a lock.
function lockOf(settingsData) {
  const lock = isObject(settingsData) && isObject(settingsData.lock) ? settingsData.lock : null;
  return { fp: lock && typeof lock.salt === 'string' ? lock.salt : '', lock };
}

// Does a chat fit the lock? Without one (fp ''): it is plain. With one: it is sealed, shows nothing but id,
// updatedAt, enc and k, and k is absent (sealed by today's page) or the lock's.
function envelopeOk(data, fp) {
  if (fp === '') return !hasEnc(data);
  return hasEnc(data) && Object.keys(data).every(key => SEALED_KEYS.has(key)) && (data.k === undefined || data.k === fp);
}

// Do the settings d hold a secret readable: a key, the local key, a connector, a memory item, an aside, and the two
// secrets the page added after the design (a saved password, a name the privacy mask found)? Under a lock the page
// sends them all empty and the real ones sealed in its vault.
function secretsPlain(d) {
  if (!isObject(d)) return false;
  return (isObject(d.keys) && Object.values(d.keys).some(Boolean)) || !!d.localKey || filled(d.connectors)
    || (isObject(d.memory) && filled(d.memory.items)) || filled(d.asides)
    || (isObject(d.passwords) && filled(d.passwords.items)) || filled(d.maskSeen);
}

// The stored data's JSON text from a head: the text readHead slices out of the file, or the parsed data.
const storedText = head => !head ? undefined : typeof head.text === 'string' ? head.text : head.data === undefined ? undefined : textOf(head.data);
// The lock of a stored record: its head's k, or for a file of today's format kOf(data, '').
const kOfHead = head => !head ? '' : typeof head.k === 'string' ? head.k : kOf(head.data, '');

// A put of chat id on base. ctx: {now, by, wid, fp: the account's lock, maxChat: bytes, prev: the head stored now
// (live, or the trashed one for a restore; may carry its data as text)}. In this order:
//   data does not fit the lock (envelopeOk)            → {refused: 'lock'}
//   its JSON text is over maxChat bytes                 → {refused: 'too-big'}
//   base is not the current revision (live or tombstone) → {conflict: {id, rev: current, gone: is a tombstone}}
//   live, and byte-equal to the stored data             → {rev: current}: nothing to write
//   else → {rev, head}: write head as the chat's file; the index now has chats[id] = rev and no tombstone for id.
// Only the last outcome changes idx.
function applyPut(idx, id, base, data, ctx) {
  const chats = idx.chats || {}, deleted = idx.deleted || {};
  const live = chats[id] !== undefined, cur = live ? chats[id] : deleted[id] ?? 0;
  if (!envelopeOk(data, ctx.fp || '')) return { refused: 'lock' };
  const text = textOf(data);
  if (Buffer.byteLength(text) > (ctx.maxChat ?? Infinity)) return { refused: 'too-big' };
  if (base !== cur) return { conflict: { id, rev: cur, gone: !live && cur !== 0 } };
  if (live && storedText(ctx.prev) === text) return { rev: cur };
  const prev = ctx.prev, rev = nextRev(idx, ctx.now);
  const head = headOf(cur ? { rev: cur, wid: prev && prev.wid, hist: prev && prev.hist, shas: prev && prev.shas } : null, data, { ...ctx, rev, fp: ctx.fp || '' });
  idx.chats = chats; idx.deleted = deleted;
  chats[id] = rev; delete deleted[id];
  return { rev, head };
}

// A delete of chat id on base. ctx: {now, by, fp, prev: the head stored now}. In this order:
//   not live → {rev: its tombstone's revision, or 0}: already gone, done; nothing changes
//   live on another revision → {conflict: {id, rev: current, gone: false}}
//   the stored record is not sealed under the account's lock (its k is not fp) → {refused: 'lock'} (S-B7: no readable
//     chat reaches the trash under a lock; the device seals it first, or makes it plain when the lock went away)
//   else → {rev, trash: {name: '<id>@<base>', id, rev: base, at, by}}: move the file to trash/<name>.json as
//     {at, by, rec}; the index now has deleted[id] = rev, the next revision, and no chats[id].
function applyDelete(idx, id, base, ctx) {
  const chats = idx.chats || {}, deleted = idx.deleted || {};
  if (chats[id] === undefined) return { rev: deleted[id] ?? 0 };
  if (chats[id] !== base) return { conflict: { id, rev: chats[id], gone: false } };
  if (kOfHead(ctx.prev) !== (ctx.fp || '')) return { refused: 'lock' };
  const rev = nextRev(idx, ctx.now);
  idx.chats = chats; idx.deleted = deleted;
  delete chats[id]; deleted[id] = rev;
  return { rev, trash: { name: `${id}@${base}`, id, rev: base, at: ctx.now, by: ctx.by } };
}

// A save of the settings or the projects (ctx.kind) on base. cur is the head stored now (or null). ctx: {kind, idx:
// the account's index (for its counter), now, by, wid, fp: the account's lock}. In the order of 3.3:
//   base is not cur's revision → {conflict: {rev: current}}
//   with a lock after the write: settings that hold a secret readable (secretsPlain), or projects that are not
//     sealed {enc, k} with k absent or the lock's → {refused: 'lock'}. The lock after the write is the settings'
//     own (lockOf(data)); for the projects it is the account's, fp.
//   byte-equal to the stored data → {rev: current}: nothing to write
//   else → {rev, head}: write head as the document's file; ctx.idx.rev is the new revision.
function applyDoc(cur, base, data, ctx) {
  if (ctx.kind !== 'settings' && ctx.kind !== 'projects') throw new TypeError('applyDoc is for the settings or projects, not ' + ctx.kind);
  const rev0 = cur ? cur.rev : 0;
  if (base !== rev0) return { conflict: { rev: rev0 } };
  if (ctx.kind === 'settings' ? lockOf(data).fp !== '' && secretsPlain(data)
    : (ctx.fp || '') !== '' && !(hasEnc(data) && Object.keys(data).every(key => PROJECTS_KEYS.has(key)) && (data.k === undefined || data.k === ctx.fp))) return { refused: 'lock' };
  if (cur && storedText(cur) === textOf(data)) return { rev: rev0 };
  const rev = nextRev(ctx.idx, ctx.now);
  return { rev, head: headOf(cur, data, { ...ctx, rev, fp: ctx.fp || '' }) };
}

// cyrb53 (seed 0) of a text, as the page computes it.
function cyrb53(str, seed = 0) {
  let h1 = 0xdeadbeef ^ seed, h2 = 0x41c6ce57 ^ seed;
  for (let i = 0; i < str.length; i++) {
    const ch = str.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761); h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507); h1 ^= Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507); h2 ^= Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return 4294967296 * (2097151 & h2) + (h1 >>> 0);
}

// The digest of a list of [id, rev]: cyrb53 over the lines id + ':' + rev, sorted by id (as < compares strings),
// joined with '\n', in base 36. The page has the same function (test/fixtures/digest.json pins both).
function digestOf(pairs) {
  const sorted = [...pairs].sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
  return cyrb53(sorted.map(([id, rev]) => id + ':' + rev).join('\n')).toString(36);
}

// One page of a pull: entries ({rev, size, …}) in rising rev while their sizes add up to at most max, always at
// least one. cursor: the rev of the last entry taken when more come, else null (the caller answers idx.rev).
// Entries of one revision are never split over two pages, so a pull from the cursor misses none.
function pageOf(entries, max) {
  const sorted = [...entries].sort((a, b) => a.rev - b.rev), take = [];
  let total = 0;
  for (const e of sorted) {
    const last = take[take.length - 1];
    const size = Number(e.size) || 0;
    if (take.length && total + size > max && e.rev !== last.rev) break;
    take.push(e); total += size;
  }
  const more = take.length < sorted.length;
  return { take, more, cursor: more ? take[take.length - 1].rev : null };
}

module.exports = { HIST, SHAS, nextRev, labelOf, writerTag, kOf, sha, headOf, lockOf, envelopeOk, secretsPlain, applyPut, applyDelete, applyDoc, digestOf, pageOf };
