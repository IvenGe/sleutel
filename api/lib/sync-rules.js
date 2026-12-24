'use strict';
// The rules of sync on the server (SYNC-DESIGN 3.2), as pure functions: what a request is, who wrote a version, which
// lock a record is sealed under, what the head of a new version holds, and what a put, a delete or a save of the
// settings or the projects comes to. Then the rules for old pages and the lock (3.3, 3.5): the lock guards of an
// unlabelled and a labelled request, how a request is served by the state of its account (oldRoute), what an old
// page's upload comes to (proposal, addProposal), the repair at an account's first request (repairPlan), and which
// entries of the trash its clean-up removes (trashDue, 3.4). They read no disk, no clock and no environment: the time
// (now), the sizes (maxChat, the proposals' limit, the trash's) and the lock (fp) come in as arguments. They write
// nothing either. The apply functions change the index they are handed (in memory: the counter, the chat's revision,
// its tombstone) and return what is to be written, the head of the new version or the move to the trash;
// accounts.change writes the record files first, then the trash moves, then the index, and writes nothing when its
// function throws.
const crypto = require('crypto');

const HIST = 32;            // earlier versions a head remembers as [rev, wid]
const SHAS = HIST + 1;      // the sha of this version and of the 32 before it
const SEALED_KEYS = new Set(['id', 'updatedAt', 'enc', 'k']);   // all a sealed chat may show
const PROJECTS_KEYS = new Set(['enc', 'k']);                    // all sealed projects may show

const isObject = x => !!x && typeof x === 'object' && !Array.isArray(x);
const hasEnc = data => isObject(data) && !!data.enc;
const filled = x => Array.isArray(x) ? x.length > 0 : isObject(x) ? Object.keys(x).length > 0 : !!x;
const textOf = data => JSON.stringify(data === undefined ? null : data);
// A long text in parts of about size characters, never between the two halves of a character written as a surrogate
// pair, so that the UTF-8 of the parts one after the other is the UTF-8 of the whole: a chat of 30 MB is hashed and
// written without its bytes in memory at once.
function* utf8Parts(text, size = 1 << 20) {
  for (let i = 0; i < text.length;) {
    let j = Math.min(i + size, text.length);
    if (j < text.length) { const c = text.charCodeAt(j - 1); if (c >= 0xd800 && c <= 0xdbff) j = j - 1 > i ? j - 1 : j + 1; }
    yield text.slice(i, j);
    i = j;
  }
}
const shaOfText = text => { const h = crypto.createHash('sha256'); for (const part of utf8Parts(text)) h.update(part, 'utf8'); return h.digest('hex').slice(0, 16); };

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
// ({rev, size, data}) counts with wid '', hist [] and shas []. ctx: {rev, by, wid, now, fp, text}; text: the data's
// JSON text when the caller has it already (applyPut), so that a chat of 30 MB is not turned into text again.
function headOf(prev, data, ctx) {
  return {
    rev: ctx.rev, by: ctx.by, wid: ctx.wid || '', k: kOf(data, ctx.fp),
    hist: prev ? [[prev.rev, prev.wid || ''], ...(prev.hist || [])].slice(0, HIST) : [],
    shas: [typeof ctx.text === 'string' ? shaOfText(ctx.text) : sha(data), ...(prev ? prev.shas || [] : [])].slice(0, SHAS),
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
// Is the stored data the data whose JSON text this is? By its text when the head holds it or its data; a head read from
// the first bytes of its file (files.readHeadStart: no data) by the sha of its version, shas[0].
function sameData(head, text) {
  const stored = storedText(head);
  if (stored !== undefined) return stored === text;
  return !!head && Array.isArray(head.shas) && typeof head.shas[0] === 'string' && head.shas[0] === shaOfText(text);
}
// The lock of a stored record: its head's k, or for a file of today's format kOf(data, '').
const kOfHead = head => !head ? '' : typeof head.k === 'string' ? head.k : kOf(head.data, '');

// A put of chat id on base. ctx: {now, by, wid, fp: the account's lock, maxChat: bytes, prev: the head stored now
// (live, or the trashed one for a restore; may carry its data as text, or only its head: then its shas tell)}. In
// this order:
//   data does not fit the lock (envelopeOk)            → {refused: 'lock'}
//   its JSON text is over maxChat bytes                 → {refused: 'too-big'}
//   base is not the current revision (live or tombstone) → {conflict: {id, rev: current, gone: is a tombstone}}
//   live, and byte-equal to the stored data             → {rev: current}: nothing to write (sameData)
//   else → {rev, head, text}: write head as the chat's file, its data as text (the data's JSON text, made once: the
//          caller writes the file from it); the index now has chats[id] = rev and no tombstone for id.
// Only the last outcome changes idx.
function applyPut(idx, id, base, data, ctx) {
  const chats = idx.chats || {}, deleted = idx.deleted || {};
  const live = chats[id] !== undefined, cur = live ? chats[id] : deleted[id] ?? 0;
  if (!envelopeOk(data, ctx.fp || '')) return { refused: 'lock' };
  const text = textOf(data);
  if (Buffer.byteLength(text) > (ctx.maxChat ?? Infinity)) return { refused: 'too-big' };
  if (base !== cur) return { conflict: { id, rev: cur, gone: !live && cur !== 0 } };
  if (live && sameData(ctx.prev, text)) return { rev: cur };
  const prev = ctx.prev, rev = nextRev(idx, ctx.now);
  const head = headOf(cur ? { rev: cur, wid: prev && prev.wid, hist: prev && prev.hist, shas: prev && prev.shas } : null, data, { ...ctx, rev, fp: ctx.fp || '', text });
  idx.chats = chats; idx.deleted = deleted;
  chats[id] = rev; delete deleted[id];
  return { rev, head, text };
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

// ---- The lock guards (3.3) ---------------------------------------------------------------------------------------

const OLD_PAGES_MS = 10 * 60 * 1000;      // an old page counts as about for 10 minutes after its last request
const fpOf = fp => (typeof fp === 'string' ? fp : '');
// The lock words of a labelled settings save, each with the change it names (cur → next).
const LOCK_WORDS = {
  on: (cur, next) => cur === '' && next !== '',
  off: (cur, next) => cur !== '' && next === '',
  change: (cur, next) => cur !== '' && next !== '' && next !== cur,
};

// An unlabelled settings save (today's page). curFp: the account's lock; nextFp: the lock of the settings it sends
// (lockOf(data).fp); plain: secretsPlain(data). It may not change the lock (a page that missed a lock change would drop
// it: lock-dropped-by-stale-device), nor send a secret readable under one. Either gets 401, which today's page shows
// as "Your session ended. Reload the page": it keeps its work and sends nothing more.
//   → {ok: true} | {status: 401, body: {error: 'lock' | 'plain'}}
function lockGuardP0(curFp, nextFp, plain) {
  const cur = fpOf(curFp);
  if (fpOf(nextFp) !== cur) return { status: 401, body: { error: 'lock' } };
  if (cur !== '' && plain) return { status: 401, body: { error: 'plain' } };
  return { ok: true };
}

// A labelled settings save (P1), by the table of 3.3. curFp: the account's lock; nextFp: the lock of the settings it
// sends; word: its lock word ('on', 'off', 'change', or none: undefined, null or ''); force: true when the person said
// to go on although an old page is about; oldSeen: when the account last saw an unlabelled request (0: never); now;
// proposals: how many proposals with content wait (contentProposals). In this order:
//   the same lock and no word → {ok: true, change: false}
//   any other pair, or a word that does not name the change → 409 {error: 'lock', lock: curFp}
//   a lock change while an old page was about in the last 10 minutes (now - oldSeen < 10 min), without force
//     → 409 {error: 'old-pages', oldSeen}
//   a lock change while proposals with content wait (force or not) → 409 {error: 'proposals', n}: the page merges
//     them first, so nothing plain stays on the server after turning on, and nothing sealed under a lock that goes
//   else → {ok: true, change: true}: the route closes old pages out (idx.p0 = 'closed') in the same change
// A missing or unreadable now counts the old page as about: the guard errs on the side of asking.
function lockGuardP1(curFp, nextFp, { word, force, oldSeen, now, proposals } = {}) {
  const cur = fpOf(curFp), next = fpOf(nextFp), none = word === undefined || word === null || word === '';
  const named = !none && typeof word === 'string' && Object.prototype.hasOwnProperty.call(LOCK_WORDS, word) && LOCK_WORDS[word](cur, next);
  if (none ? cur !== next : !named) return { status: 409, body: { error: 'lock', lock: cur } };
  if (none) return { ok: true, change: false };
  if (force !== true && oldSeen > 0 && !(now - oldSeen >= OLD_PAGES_MS)) return { status: 409, body: { error: 'old-pages', oldSeen } };
  if (proposals > 0) return { status: 409, body: { error: 'proposals', n: proposals } };
  return { ok: true, change: true };
}

// ---- Old pages (3.5) ----------------------------------------------------------------------------------------------

// How a request is served, by its label (labelOf) and the state of its account. syncOld is the setting SYNC_OLD
// ('auto' or 'closed'); 'closed' counts as idx.p0 'closed' in every account (and the route closes idx.p0 at the
// account's next change). By the main session's decision, a labelled request is served under SYNC_OLD=closed as well:
// Release 1 has no version 2 page to reload into, so there is no 409 sync2 for it unless idx.v2 is set.
//   p0, open   → {serve: 'old', seen: true}: after lockGuardP0 (settings) or envelopeOk (batch), a pull gets "nothing
//                new" ({now: since, chats: [], deleted: []}, no settings or projects), and every put and delete becomes
//                a proposal answered as done ({revs: {}, now: idx.rev}; settings and projects {rev: cur.rev})
//   p0, closed → {status: 401, body: {error: 'old-page'}, seen: true}
//   p1         → {serve: 'p1'}: the rules of 3.3; or, once idx.v2 is set, {status: 409, body: {error: 'sync2'}}
//   v2         → {serve: 'v2'}: 3.5 does not restrict version 2 (3.4 answers 404 outside SYNC_V2 by itself)
// seen: the route sets oldSeen = now for this request, also when it answers 401 (every unlabelled request does).
// The index is only read; one without p0 (written before Release 1) is open, one without v2 is not on version 2.
function oldRoute(idx, label, syncOld = 'auto') {
  const i = idx || {};
  if (label === 'p0') return i.p0 === 'closed' || syncOld === 'closed' ? { status: 401, body: { error: 'old-page' }, seen: true } : { serve: 'old', seen: true };
  if (label === 'p1') return i.v2 === true ? { status: 409, body: { error: 'sync2' } } : { serve: 'p1' };
  if (label === 'v2') return { serve: 'v2' };
  throw new TypeError('oldRoute: a label is p0, p1 or v2, not ' + label);
}

const KINDS = new Set(['chat', 'del', 'settings', 'projects']);
const own = (obj, key) => (obj && Object.prototype.hasOwnProperty.call(obj, key) ? obj[key] : undefined);

// The file of a proposal (legacy/<pid>.json): {pid, kind, id, by, at, k, sha, size, data}, data the last key, so the
// P1 pull can copy its text out unparsed. sha and size are of the data's JSON text (size in bytes). k: the lock the
// data is sealed under: for a chat or the projects kOf(data, fp) (today's page seals without k), for the settings the
// lock their vault is sealed under (lockOf). A del has no data: its sha is its id, its size 0, its k ''. The settings
// and the projects take their kind as their id. pid comes from the route (pids sort oldest first by name).
function proposal({ pid, kind, id, by, at, fp = '', data }) {
  if (!KINDS.has(kind)) throw new TypeError('a proposal is of kind chat, del, settings or projects, not ' + kind);
  const key = id === undefined && (kind === 'settings' || kind === 'projects') ? kind : id;
  if (kind === 'del') return { pid, kind, id: key, by, at, k: '', sha: key, size: 0 };
  const text = textOf(data);
  return { pid, kind, id: key, by, at, k: kind === 'settings' ? lockOf(data).fp : kOf(data, fpOf(fp)), sha: shaOfText(text), size: Buffer.byteLength(text), data };
}

// What a proposal weighs against PROPOSALS_MAX_MB: the bytes of its data, and at least PROPOSAL_MIN (4 KB, about what
// its file takes on a disk and its entry in the list of what waits takes in memory), so that many small ones (a del,
// a short chat) are bounded too: 256 MB of them is at most 65 536 proposals.
const PROPOSAL_MIN = 4096;
const proposalWeight = p => Math.max(PROPOSAL_MIN, Number(p && p.size) || 0);

// What an old page's upload comes to, by the table of 3.5. item: built by proposal(). list: the account's waiting
// proposals ({kind, id, sha, size}, oldest first); an added item is pushed onto it, so the next item of the same
// request is weighed against it too. heads(kind, id): the head of the record (null when there is none); idx: the
// account's index (a chat's shas count only while it is live). maxBytes: PROPOSALS_MAX_MB in bytes (none: no limit).
//   the same kind, id and sha as a waiting proposal                               → 'known': nothing written
//   a chat, settings or projects whose sha is in the record's shas (3.1; a head of
//     today's format has none)                                                    → 'known': a version it had
//   the waiting proposals and this one would pass maxBytes (each weighed by
//     proposalWeight)                                                             → 'full': the route answers 507
//   else                                                                          → 'added'
// A proposal is never replaced: a later upload of the same record with other content is one more. A del is keyed by
// its id (its sha) and never meets the record's shas. Every answer to the old page is "done", except 507.
function addProposal(idx, heads, list, item, maxBytes) {
  if (!item || !KINDS.has(item.kind) || typeof item.sha !== 'string' || !Number.isFinite(item.size)) throw new TypeError('addProposal takes an item built by proposal(): {pid, kind, id, by, at, k, sha, size, data}');
  if (list.some(p => p.kind === item.kind && p.id === item.id && p.sha === item.sha)) return 'known';
  if (item.kind !== 'del' && typeof heads === 'function' && (item.kind !== 'chat' || own(idx && idx.chats, item.id) !== undefined)) {
    const head = heads(item.kind, item.id);
    if (head && Array.isArray(head.shas) && head.shas.includes(item.sha)) return 'known';
  }
  let total = proposalWeight(item);
  for (const p of list) total += proposalWeight(p);
  if (total > (maxBytes ?? Infinity)) return 'full';
  list.push(item);
  return 'added';
}

// How many proposals carry data (every kind but del): a lock change waits for them (lockGuardP1).
const contentProposals = list => (Array.isArray(list) ? list.filter(p => p && p.kind !== 'del').length : 0);

// ---- The repair at an account's first request (3.2) ---------------------------------------------------------------

const finite = x => typeof x === 'number' && Number.isFinite(x);

// What a crash left in an account, put right at its first request after a start. idx: the index as read (one of
// today's format, or none, is read as far as it goes); files: {chats: {id: rev of chats/<id>.json, or null when the
// file cannot be read}, settings: rev, projects: rev}; trash: the names in trash/ (with or without .json); now.
// → {idx: the repaired index (a new object; the one handed in is left as it was), moves, renumbers, log}. By the
// table of 3.2, for each id in the files or the index, in id order:
//   a file, and the index lists it as deleted at d:
//     file rev > d  → listed again, the tombstone goes (a put after a delete whose index write did not happen)
//     file rev <= d → the file moves to trash/<id>@<rev>.json, the tombstone stays (a delete whose move did not
//                     happen); when the trash has that name already, the move says drop: the file goes, the entry
//                     (and who deleted it) stays
//   a file the index does not list → listed (a put whose index write did not happen, or that POST /batch's race of
//                     the versions before left out)
//   a file whose rev is not chats[id] → listed again (an index write that did not happen)
//   chats[id] and no file:
//     a tombstone at least as new → the delete stands: chats[id] goes
//     trash/<id>@<chats[id]>.json → the delete is finished: deleted[id] = nextRev, chats[id] goes
//     nothing in the trash → chats[id] goes, no tombstone, log 'lost <id>' (devices that hold it upload it again at
//                            their start check, 5.4)
//   a file that cannot be read is left alone: neither listed, moved nor dropped from the list (log 'unreadable <id>')
// A chat listed (again) takes the next revision above the floor, not its file's: a device that synced after the
// file was written holds a cursor above the file's revision, and would never get it. Its record takes that revision
// too (renumbers: [{id, from: the file's rev, rev}], written with renumbered), so the index and the record agree and
// the next start finds nothing to do.
// With lost (the index was not there, or was damaged and put aside: its tombstones are gone), the trash stands in for
// them: a chat that has an entry trash/<id>@<rev>.json, no file and no listing gets a tombstone at the next revision
// (log 'deleted <id> …, the index was lost'), so a device that still holds it does not bring it back.
// The floor first: idx.rev = max(idx.rev, every revision the index or the files name, settings, projects, now), so a
// tombstone the repair writes comes after all of them. moves: [{name, id, rev, at: now, by: 'repair', drop?}], the
// shape of applyDelete's trash: the file chats/<id>.json goes to trash/<name>.json as {at, by, rec}. log: one line
// per repair. The lists are kept as maps without a prototype while it works, and handed back with every id an own
// property: a chat named __proto__ or constructor is only what they hold.
function repairPlan(idx, files, trash, now, { lost = false } = {}) {
  const bare = o => Object.assign(Object.create(null), isObject(o) ? o : {});
  const src = idx || {}, chats = bare(src.chats), deleted = bare(src.deleted);
  const out = { ...src, chats, deleted }, moves = [], renumbers = [], log = [];
  const relist = (id, from) => { const rev = nextRev(out, now); chats[id] = rev; renumbers.push({ id, from, rev }); return rev; };
  const disk = bare(files && files.chats);
  const inTrash = new Set([...(trash || [])].map(name => String(name).replace(/\.json$/, '')));
  let floor = 0;
  for (const rev of [src.rev, ...Object.values(chats), ...Object.values(deleted), ...Object.values(disk), files && files.settings, files && files.projects, now]) if (finite(rev) && rev > floor) floor = rev;
  out.rev = floor;
  const ids = [...new Set([...Object.keys(disk), ...Object.keys(chats)])].sort();
  for (const id of ids) {
    const listed = own(chats, id), d = own(deleted, id);
    if (Object.prototype.hasOwnProperty.call(disk, id)) {
      const rev = disk[id];
      if (!finite(rev)) { log.push('unreadable ' + id); continue; }
      if (d !== undefined && rev > d) { delete deleted[id]; log.push(`restored ${id} at ${relist(id, rev)}, its file at ${rev}, after its delete at ${d}`); }
      else if (d !== undefined) {
        const name = `${id}@${rev}`, drop = inTrash.has(name);
        delete chats[id];
        moves.push({ name, id, rev, at: now, by: 'repair', ...(drop ? { drop: true } : {}) });
        log.push(`trashed ${name}, deleted at ${d}${drop ? ' (the trash had it)' : ''}`);
      } else if (listed === undefined) log.push(`listed ${id} at ${relist(id, rev)}, its file at ${rev}`);
      else if (listed !== rev) log.push(`moved ${id} from ${listed} to ${relist(id, rev)}, its file at ${rev}`);
    } else {
      delete chats[id];
      if (d !== undefined && d >= listed) log.push(`unlisted ${id}, deleted at ${d}`);
      else if (inTrash.has(`${id}@${listed}`)) { deleted[id] = nextRev(out, now); log.push(`deleted ${id} at ${deleted[id]}, its file is in the trash as ${id}@${listed}`); }
      else log.push('lost ' + id);
    }
  }
  if (lost) {
    const newest = new Map();      // id → the name of its newest entry (the version a restore takes)
    for (const name of inTrash) { const m = /^(.+)@(\d+)$/.exec(name); if (m && !(newest.has(m[1]) && +/@(\d+)$/.exec(newest.get(m[1]))[1] > +m[2])) newest.set(m[1], name); }
    for (const [id, name] of [...newest].sort((x, y) => (x[0] < y[0] ? -1 : 1))) {
      if (Object.prototype.hasOwnProperty.call(disk, id) || own(chats, id) !== undefined || own(deleted, id) !== undefined) continue;
      deleted[id] = nextRev(out, now);
      log.push(`deleted ${id} at ${deleted[id]}, the index was lost: its file is in the trash as ${name}`);
    }
  }
  out.chats = plain(chats); out.deleted = plain(deleted);
  return { idx: out, moves, renumbers, log };
}
// A map without a prototype as an ordinary object, every key an own property (also __proto__: defined, never set).
function plain(o) {
  const out = {};
  for (const k of Object.keys(o)) Object.defineProperty(out, k, { value: o[k], writable: true, enumerable: true, configurable: true });
  return out;
}

// The head of a record that keeps its data and takes revision rev (the repair's renumbers): what the head held stays
// (who wrote the data, when, under which lock, its shas: the data did not change), and hist starts with the revision
// it had and its wid, as headOf's does, so a device that holds that revision sees the record grew from it (5.4).
// head is the head as stored, without data; a head of today's format ({rev} or {rev, size}) gets hist and nothing else.
function renumbered(head, rev) {
  const hist = Array.isArray(head.hist) ? head.hist : [];
  return { ...head, rev, hist: [[head.rev, typeof head.wid === 'string' ? head.wid : ''], ...hist].slice(0, HIST) };
}

// ---- The clean-up of the trash (3.4) -------------------------------------------------------------------------------

const DAY_MS = 86400e3;
// Which entries of an account's trash go for good. entries: [{tid, at, size}], at the moment the chat was deleted and
// size the bytes of its entry; now; days: TRASH_DAYS; maxBytes: TRASH_MAX_MB in bytes. First what was deleted days
// ago or more (on its day it goes), then, while what stays holds more than maxBytes, the oldest of the rest. → [tid],
// oldest first: by the moment, then by tid. A moment that is no number counts as the oldest (an entry the server did
// not write: nobody can list or restore it), a size that is no number as 0; days or maxBytes that is no finite number
// means no such rule. The entries handed in are left as they were.
function trashDue(entries, now, days, maxBytes) {
  const list = [...(entries || [])].map(e => ({ tid: e.tid, at: finite(e.at) ? e.at : -Infinity, size: finite(e.size) && e.size > 0 ? e.size : 0 }))
    .sort((x, y) => (x.at - y.at) || (x.tid < y.tid ? -1 : x.tid > y.tid ? 1 : 0));
  const due = new Set();
  if (finite(days)) for (const e of list) if (now - e.at >= days * DAY_MS) due.add(e);
  if (finite(maxBytes)) {
    let total = 0;
    for (const e of list) if (!due.has(e)) total += e.size;
    for (const e of list) {
      if (total <= maxBytes) break;
      if (due.has(e)) continue;
      due.add(e); total -= e.size;
    }
  }
  return list.filter(e => due.has(e)).map(e => e.tid);
}

module.exports = {
  HIST, SHAS, OLD_PAGES_MS, utf8Parts, nextRev, labelOf, writerTag, kOf, sha, headOf, lockOf, envelopeOk, secretsPlain, applyPut, applyDelete, applyDoc,
  digestOf, pageOf, lockGuardP0, lockGuardP1, oldRoute, proposal, addProposal, proposalWeight, PROPOSAL_MIN, contentProposals, repairPlan, renumbered, trashDue,
};
