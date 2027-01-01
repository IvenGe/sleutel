'use strict';
// Keeping the devices of one user the same: every device sends what changed and asks for what changed elsewhere
// since the revision number it saw last. Here: the routes for that (/sync, /settings, /projects, /batch), and /me, which
// tells a page who signed in and what it needs to know of the account besides (the lock, the limits, the trash).
// Chats are kept one record each; the settings and the list of projects are each kept whole. Every record is a head
// (SYNC-DESIGN 3.1: who wrote it, when, the revisions before it, the shas of its versions, the data last), and every
// change of an account is one step of the account's change (accounts.change), made after the whole body was read: it reads
// the index, decides, and has the records, the moves to the trash, the proposals and the index written durably, the
// index last. Revisions are the account's own (sync-rules nextRev: one more than the last, never below the clock), and
// the "now" of a pull is the revision of the account, never a reading of the clock: a write in the same millisecond as
// a pull comes in the next one. A deleted chat goes to the trash (trash/<id>@<rev>.json, {at, by, rec}), and its
// tombstone stays for good: from here on no sync route removes a record from the disk.
//
// Release 1, step 1 (3.3, 3.5): a request is served by its label (sync-rules labelOf, oldRoute).
//   Unlabelled (P0, today's page, which sends no base): it never changes a record and is sent no record. Its pull
//   gets "nothing new" ({now: since, chats: [], deleted: []}); its puts and deletes, its settings and its projects
//   become proposals (legacy/<pid>.json), answered as done, which a newer page merges. Before that the lock guards
//   (lockGuardP0, envelopeOk) answer 401 to what would drop or go around the account's lock. An account whose old
//   pages are closed (idx.p0, or SYNC_OLD=closed) answers every unlabelled request 401. Every unlabelled request is
//   noted (oldSeen), in memory, and written with the next index write and when the process is stopped (flushSeen). A
//   chat it deletes stays, but its public links go at once (oldDeleted): today's page told the person they stop working.
//   Labelled (P1, pv: 1 and the id of its tab): the rules of 3.3. A batch names the base of every chat it puts or
//   deletes (the revision it last had of it): a put or a delete on another base is a conflict and changes nothing, a
//   put that does not fit the lock or is over MAX_CHAT_MB is refused, data equal to the stored data writes nothing, a
//   delete moves the record to the trash and leaves a tombstone for good, and done takes away the proposals whose
//   merge an earlier batch carried. A pull sends what changed after since, the tab's own writes as "same" (no echo),
//   the chats named in ids= whatever since is, with list=1 every id and its revision, with legacy=1 the proposals
//   that wait, and what the page needs to know besides: boot (when this process started), the proposals' count,
//   oldSeen, the lock and maxChat. It comes in pages of PAGE_MB (pageOf: more says another follows, now is the
//   cursor), built from the files' text: only the records of the page are read, and their data is copied into the
//   answer as the text it is, never parsed (first-sync-oom).
//   Its settings and projects are saved on their base too (applyDoc: another base is 409 conflict), sealed under the
//   lock when there is one (409 lock). The settings carry the account's lock, which changes only with the word that
//   names the change (lockGuardP1: on, off or change), not while an old page was about in the last 10 minutes (unless
//   the person said to go on: force) nor while proposals with content wait; an accepted change closes the account's old
//   pages for good (idx.p0), and turning the lock on removes the trash entries that are not sealed (6.4).
// Not here: where a user's records are and how a change is written (accounts.js), the rules of a record and of a
// proposal (sync-rules.js).
const path = require('path');
const { isId } = require('./ids');
const { labelOf, writerTag, lockOf, envelopeOk, secretsPlain, lockGuardP0, lockGuardP1, oldRoute, proposal, addProposal, proposalWeight, contentProposals, applyPut, applyDelete, applyDoc, pageOf } = require('./sync-rules');
// The head of a record, read from its text without parsing its data (files.js): here for the record a trash entry holds.
const { headOfText } = require('./files');
const { noRoom: underFloor } = require('./file-rules');

const WHOLE = ['settings', 'projects'];   // the records that are kept whole; a new one is one more name here
const TAB = /^[A-Za-z0-9_-]{1,64}$/;      // the id of a tab of the page of Release 1 (the design names no rule: decision c)
const PID = /^(\d{13})-(\d{6})$/;         // the name of a proposal: the moment it came (ms, 13 digits) and a counter
const isObject = x => !!x && typeof x === 'object' && !Array.isArray(x);
// The index and the answers are keyed by chat ids, and an id may be the name of a property of every object
// (constructor, __proto__): only own properties count, and they are made as own properties.
const own = (o, k) => isObject(o) && Object.prototype.hasOwnProperty.call(o, k);
const put = (o, k, v) => Object.defineProperty(o, k, { value: v, writable: true, enumerable: true, configurable: true });
const revOf = (o, k) => (own(o, k) ? o[k] : undefined);
const limit = n => (typeof n === 'number' && n > 0 ? n : Infinity);
const mb = bytes => (bytes / 1048576).toFixed(1) + ' MB';
// Sealed projects as today's page sends them under a lock: {enc}, with no other key but k, and k absent or the lock's
// (3.3 PUT /api/projects; applyDoc holds the labelled half of the same rule).
// The data of the settings from their head (files.readHead: a read the disk refuses throws); null when there are none.
const settingsData = head => { if (!head) return null; try { return JSON.parse(head.text); } catch { return null; } };
const sealedProjects = (data, fp) => isObject(data) && !!data.enc && Object.keys(data).every(key => key === 'enc' || key === 'k') && (data.k === undefined || data.k === fp);
// The trash (3.1): trash/<id>@<rev>.json, {at, by, k, rec}, rec the record file as it was when it was deleted. An entry
// is plain when that record is not sealed: its k is '' (3.1: the k of its head, or kOf(data, '') for a record of the
// version before). The k is read from the first 16 KB of the entry (readTrashHead: the k of the record's head, or the
// one accounts.js wrote beside who and when), never from the whole entry: a trash of 1 GB is weighed in a few MB. Only
// an entry that holds neither (none the server writes) is read whole, one at a time: the text of rec (its last key) is
// cut out and read as a record's head. Null for a file that is no trash entry.
const TRASH = /^(.+)@(\d+)\.json$/;
function trashK(text) {
  const at = typeof text === 'string' ? text.indexOf('"rec":') : -1, end = at < 0 ? -1 : text.lastIndexOf('}');
  const head = end > at ? headOfText(text.slice(at + 6, end)) : null;
  return head && typeof head.k === 'string' ? head.k : null;
}
const kOfEntry = (read, f) => { const h = read.readTrashHead(f); return h && typeof h.rec.k === 'string' ? h.rec.k : trashK(read.readText(f)); };
// A labelled pull is answered with the text it is built as (3.3: the data of each record copied out of its file, never
// parsed and stringified again), with the headers of every JSON answer of the API (http.js send). Its text is kept as
// pieces, in order: short texts, and the data of each record as the text its file holds. They are written one after
// the other into the one buffer that is sent (bufferOf), so no text of the whole answer is ever made: a page of
// records is held once as the files' texts and once as the answer's bytes.
const JSON_HEADERS = { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' };
// A record as it is written, as the texts of its file one after the other (never joined: io.writeText writes them in
// order): the keys of its head, then its data as the text applyPut made of it, the last key (3.1).
const recordText = (head, text) => { const { data, ...keys } = head; return [JSON.stringify(keys).slice(0, -1) + ',"data":', text, '}']; };
// A record (or a proposal) as a pull sends it, in pieces: the fields of its head, then its data as the text the file holds.
const withData = (fields, text) => [JSON.stringify(fields).slice(0, -1) + ',"data":', text, '}'];
// The pieces of a JSON list of items, each item itself pieces.
const listOf = items => ['[', ...items.flatMap((item, i) => (i ? [',', ...item] : item)), ']'];
// The pieces of a JSON object, from its members in order: [key, the pieces of its value]; a member without them is left out.
const objectOf = members => {
  const out = [];
  for (const [key, value] of members) if (value !== undefined) out.push((out.length ? ',' : '{') + JSON.stringify(key) + ':', ...value);
  out.push(out.length ? '}' : '{}');
  return out;
};
// The bytes of the answer whose text these pieces are: their lengths counted in UTF-8, then each written in its place.
function bufferOf(pieces) {
  let size = 0;
  for (const p of pieces) size += Buffer.byteLength(p);
  const buf = Buffer.allocUnsafe(size);
  let at = 0;
  for (const p of pieces) at += buf.write(p, at);
  return buf;
}

// now(): the clock. boot: when this API process started (a pull tells it: a page that sees it change runs its start
// check, as after a restore from a backup). maxBody: the most a request's body may hold, in bytes (MAX_BODY_MB, as
// app.js reads bodies; /me tells it). log(...): where a skipped upload is written down. sync: the limits and the
// state of old pages, as config.js reads them: {old: 'auto' | 'closed' (SYNC_OLD), maxChat: the largest chat in bytes
// (MAX_CHAT_MB), maxProposals: what an account's proposals may hold in bytes (PROPOSALS_MAX_MB), page: what one answer
// of a pull holds in bytes (PAGE_MB)}; a limit not given is none.
// chatDeleted(account, id): told of every chat a user deleted, once its delete is written, for what else has to go with
// it (its public links, its files on the server). settingsSaved(account, data): told of every save of the settings, once
// it is written, for what follows from them elsewhere (with encryption switched on, the sandbox log keeps no commands).
// Neither is told of an old page's upload: a proposal changes no record. trashGone(account, id): told of every trash
// entry of a chat that was removed for good (a plain one, when the lock was turned on), once that is written, for the
// files on the server that its trash kept. oldDeleted(account, id): told of every chat an old page deleted, once its
// batch was taken (its del a proposal: the record stays), for what the person was told goes with it at once: today's
// page says the chat's shared link stops working too, so its public links go (server.js: shares.dropChat).
// isOwner(email): is this the owner of the site (OWNER_EMAIL, owner.js ownerCheck)? /me says so to them alone.
// free(dir): the free space of the data disk in bytes (file-store.js free), and minFree: what the server files keep free
// (FILES_MIN_FREE_MB). Chats and settings keep working inside the room that server files and project files leave them,
// but sync never writes the disk full: a batch, the settings and the projects are refused (507 { error: 'disk' }) when
// the disk would be left with less than its last 64 MB, or with less than minFree if that is lower (file-rules.js
// syncFloor: shared links and scheduled tasks keep the same floor). Without free, or with a minFree of 0, nothing of
// sync is refused.
module.exports = function createStorage({ files, now, boot = 0, maxBody, log = () => {}, sync = {}, chatDeleted = () => {}, settingsSaved = () => {}, trashGone = () => {}, oldDeleted = () => {},
  isOwner = () => false, free = null, minFree = 0 }) {
  const syncOld = sync.old === 'closed' ? 'closed' : 'auto', maxChat = limit(sync.maxChat), maxProposals = limit(sync.maxProposals), pageMax = limit(sync.page);
  // When an unlabelled request last came, per account (its folder): kept here, and written into the index (oldSeen)
  // with the next index write (3.5). Newer pages show it, and a lock change waits while one is about (lockGuardP1).
  const seen = new Map();
  // The proposals that wait in each account, as addProposal weighs them ({pid, kind, id, sha, size}, oldest first),
  // and the last pid given out: read from legacy/ at the account's first unlabelled upload in this process, then kept
  // here, so an upload does not read every proposal again. A change that fails leaves the folder in doubt: then the
  // list is read again.
  const waiting = new Map(), pending = new Map();      // pending: what waits after a change, until it is written

  const seenIn = new Map();      // folder → its account, for flushSeen
  const markSeen = a => { const t = now(); seenIn.set(a.dir, a); if (!(seen.get(a.dir) >= t)) seen.set(a.dir, t); };
  // When the process is stopped (server.js, on SIGTERM and SIGINT: docker stop, the updater's install, Ctrl+C): every
  // note of an old page goes into its account's index, in a change that sets only oldSeen (never back), so a lock change
  // right after the start still waits for an old tab that was about seconds before (lockGuardP1). A folder that refuses
  // it is logged and the others are done. A process that is killed (kill -9, a crash) keeps none of the notes since the
  // last index write. Gives how many accounts were written.
  function flushSeen() {
    let n = 0;
    for (const [dir, t] of seen) {
      const a = seenIn.get(dir);
      if (!a) continue;
      try { a.change(idx => { if (!(Number.isFinite(idx.oldSeen) && idx.oldSeen >= t)) idx.oldSeen = t; return null; }); n++; }
      catch (e) { log(path.basename(dir) + ': when an old page was seen could not be kept:', e && e.message); }
    }
    return n;
  }
  // When an unlabelled request last came: the later of the note in memory and the index's.
  const oldSeenOf = (a, idx) => Math.max(seen.get(a.dir) || 0, isObject(idx) && Number.isFinite(idx.oldSeen) ? idx.oldSeen : 0);
  // The request's label and who it is (3.2 writerTag): 'p1:' + its tab for a labelled request, else the old page of
  // this browser and address. tab: null for a labelled request without a usable tab id, which is refused.
  function whoSent(route, query, b, { ua, addr }) {
    const label = labelOf(route, query, b);
    if (label !== 'p1') return { label, by: writerTag({ label: 'p0', ua, addr }) };
    const tab = b && b.tab !== undefined ? b.tab : query.get('tab');
    return { label, by: typeof tab === 'string' && TAB.test(tab) ? writerTag({ label, tab }) : null };
  }
  // One change of the account for a request that is served. Under SYNC_OLD=closed it closes the account's old pages
  // for good (idx.p0, 3.5: it only moves from open to closed). When the index is written (its counter or p0 moved: the
  // only changes these routes make to it), the moment an old page was last seen goes with it. A refusal (an answer with
  // a status other than 200) touches nothing of the index.
  function step(a, fn) {
    return a.change((idx, io) => {
      const rev = idx.rev, p0 = idx.p0, out = fn(idx, io);
      if (out.status !== 200) return out;
      if (syncOld === 'closed') idx.p0 = 'closed';
      const t = seen.get(a.dir);
      if ((idx.rev !== rev || idx.p0 !== p0) && t > (Number.isFinite(idx.oldSeen) ? idx.oldSeen : 0)) idx.oldSeen = t;
      return out;
    });
  }
  // The lock of the account as its settings hold it (its fingerprint, '' without one): what a sealed record without k
  // was sealed under (kOf), and what an old page's upload must fit. Read in the change, from the disk; a read the disk
  // refuses throws (settingsData), so a lock is never taken for none for one moment.
  const lockIn = io => lockOf(settingsData(io.readHead(io.blob('settings')))).fp;

  /* ---- old pages: proposals (3.5) ---- */
  // The proposals that wait in the account, as this process knows them, or as legacy/ holds them (read once, each from
  // its first bytes: io.readProposalHead, so 256 MB of proposals are not read whole to weigh them). Gives a copy to
  // weigh a request's uploads against, and the counter of the pids. A listing or a read the disk refuses throws, so no
  // list is kept that misses what waits.
  function waitingIn(a, io) {
    let w = waiting.get(a.dir);
    if (!w) {
      w = { list: [], at: -1, n: -1 };
      for (const name of io.names('legacy').filter(n => n.endsWith('.json')).sort()) {
        const pid = name.slice(0, -5), f = path.join(io.dir, 'legacy', name), p = io.readProposalHead(f);
        if (!isObject(p) || typeof p.kind !== 'string') continue;      // not a proposal: it weighs nothing
        w.list.push({ pid, kind: p.kind, id: p.id, sha: p.sha, size: Number(p.size) || 0 });
        const m = PID.exec(pid);
        if (m && (+m[1] > w.at || (+m[1] === w.at && +m[2] > w.n))) { w.at = +m[1]; w.n = +m[2]; }
      }
      waiting.set(a.dir, w);
    }
    return { list: w.list.slice(), at: w.at, n: w.n };
  }
  // The next pid: the moment, never below the one before (a clock that went back), and a counter within it, so that
  // the names sort oldest first (3.5: a newer page merges the proposals of one record in the order they came).
  function nextPid(w, t) {
    let at = Math.max(Math.floor(Number.isFinite(t) ? t : 0), w.at), n = at === w.at ? w.n + 1 : 0;
    if (n > 999999) { at += 1; n = 0; }
    w.at = at; w.n = n;
    return String(at).padStart(13, '0') + '-' + String(n).padStart(6, '0');
  }
  // An old page's uploads, in the change of the account: each item built by proposal(), weighed by addProposal against
  // what waits and against the record (a version it had brings nothing new), and the ones added written as
  // legacy/<pid>.json. What waits is kept for the next request once the change is written. Gives 'full' when one did not
  // fit (the request then gets 507; the ones that fit are kept, and the page that sends them again hears they are known).
  function propose(a, idx, io, items, t) {
    const w = waitingIn(a, io), heads = (kind, id) => io.readHead(kind === 'chat' ? io.chatFile(id) : io.blob(kind));
    let full = false;
    for (const item of items) {
      const was = addProposal(idx, heads, w.list, item, maxProposals);
      if (was === 'full') full = true;
      if (was !== 'added') continue;
      item.pid = nextPid(w, t);
      io.writeProposal(item);
    }
    pending.set(a.dir, { list: w.list.map(({ pid, kind, id, sha, size }) => ({ pid, kind, id, sha, size })), at: w.at, n: w.n });
    return full;
  }
  // The change around run: what waits after it is kept once it is written (pending → waiting), else read again.
  function settle(a, run) {
    try { const out = run(); if (pending.has(a.dir)) waiting.set(a.dir, pending.get(a.dir)); return out; }
    catch (e) { waiting.delete(a.dir); throw e; }
    finally { pending.delete(a.dir); }
  }
  const FULL = { status: 507, body: { error: 'full' } };

  // An old page's batch: under the account's lock every put must be sealed under it (envelopeOk), or the whole request
  // gets 401 (a page that has not seen a lock change: 401 makes it say "reload"); a put over maxChat is skipped and
  // logged; every other put becomes a proposal of kind chat, every delete one of kind del (never carried out).
  function oldBatch(a, idx, io, puts, dels, by) {
    const t = now(), fp = puts.length ? lockIn(io) : '';
    for (const c of puts) if (!envelopeOk(c, fp)) return { status: 401, body: { error: c.enc ? 'lock' : 'plain' } };
    const items = [];
    for (const c of puts) {
      const item = proposal({ pid: '', kind: 'chat', id: c.id, by, at: t, fp, data: c });
      if (item.size > maxChat) { log(`${path.basename(a.dir)}: chat ${c.id} of an old page skipped: ${mb(item.size)}, over the largest a chat may be (${mb(maxChat)})`); continue; }
      items.push(item);
    }
    for (const id of dels) items.push(proposal({ pid: '', kind: 'del', id, by, at: t }));
    if (propose(a, idx, io, items, t)) return FULL;
    return { status: 200, body: { revs: {}, now: Number.isFinite(idx.rev) ? idx.rev : 0 } };
  }
  // An old page's settings or projects: the settings may not change the account's lock, nor carry a secret readable
  // under one (lockGuardP0); under a lock the projects come sealed under it. Then a proposal, answered with the
  // revision the server holds (today's page reads nothing from it).
  function oldDoc(a, idx, io, name, data, by) {
    const t = now(), fp = lockIn(io);
    if (name === 'settings') { const g = lockGuardP0(fp, lockOf(data).fp, secretsPlain(data)); if (g.status) return g; }
    else if (fp && !sealedProjects(data, fp)) return { status: 401, body: { error: 'plain' } };
    if (propose(a, idx, io, [proposal({ pid: '', kind: name, by, at: t, fp, data })], t)) return FULL;
    const cur = io.readHead(io.blob(name));
    return { status: 200, body: { rev: cur && Number.isFinite(cur.rev) ? cur.rev : 0 } };
  }

  /* ---- labelled requests: the page of Release 1 (3.3) ---- */
  // The index's lists of chats and tombstones as maps without a prototype, for the rules of sync-rules (applyPut,
  // applyDelete), which read idx.chats[id]: a chat named constructor or __proto__ is then only what the index holds.
  // The index is written as JSON, which is the same either way.
  const bare = o => Object.assign(Object.create(null), isObject(o) ? o : {});
  // A put on a tombstone's revision brings a deleted chat back (the person kept it on purpose): its head goes on from
  // the version in the trash, the newest trash/<id>@<rev>.json, so its history says where it came from. Only the head
  // of that entry is read (its first 16 KB: io.readTrashHead), never its data: a restore of 30 MB holds the chat once.
  function trashedHead(io, id) {
    let best = null, rev = -1;
    for (const name of io.names('trash')) {
      const m = /^(.+)@(\d+)\.json$/.exec(name);
      if (m && m[1] === id && +m[2] > rev) { rev = +m[2]; best = name; }
    }
    if (!best) return null;
    const entry = io.readTrashHead(path.join(io.dir, 'trash', best));
    return entry ? entry.rec : null;
  }
  // A labelled batch, in the change of the account: each put through applyPut on its base (base[id], 0 when it names
  // none: a new chat), each delete through applyDelete on its base, then the proposals named done are taken away. A
  // chat that comes twice in one request goes on from what the request wrote of it before: a delete after a put of
  // the same chat deletes what was put. Gives the answer and the chats it deleted (moved to the trash).
  function p1Batch(a, idx, io, b, puts, dels, by) {
    const t = now(), fp = lockIn(io), base = isObject(b.base) ? b.base : {}, wrote = new Map(), revs = {}, conflicts = [], refused = [], gone = [];
    idx.chats = bare(idx.chats); idx.deleted = bare(idx.deleted);
    const baseOf = id => (wrote.has(id) ? wrote.get(id).rev : revOf(base, id));
    // the head of the stored chat, from the first bytes of its file when it is one of Release 1 (its shas tell whether
    // a put brings anything new): a chat of 30 MB is not read whole to be written again
    const headNow = id => { if (wrote.has(id)) return wrote.get(id); const f = io.chatFile(id); return io.readHeadStart(f) || io.readHead(f); };
    for (const c of puts) {
      const id = c.id, at = baseOf(id) ?? 0, live = idx.chats[id] !== undefined;
      const prev = live ? headNow(id) : at !== 0 && idx.deleted[id] === at ? trashedHead(io, id) : null;
      const r = applyPut(idx, id, at, c, { now: t, by, wid: '', fp, maxChat, prev });
      if (r.refused) refused.push({ id, why: r.refused });
      else if (r.conflict) conflicts.push(r.conflict);
      else { if (r.head) { io.writeText(io.chatFile(id), recordText(r.head, r.text)); wrote.set(id, r.head); } put(revs, id, r.rev); }
    }
    for (const id of dels) {
      const live = idx.chats[id] !== undefined;
      const r = applyDelete(idx, id, baseOf(id), { now: t, by, fp, prev: live ? headNow(id) : null });
      if (r.refused) refused.push({ id, why: r.refused });
      else if (r.conflict) conflicts.push(r.conflict);
      else {
        put(revs, id, r.rev); wrote.delete(id);
        if (r.trash) { io.moveToTrash({ name: r.trash.name, id, at: r.trash.at, by: r.trash.by }); gone.push(id); }
      }
    }
    const done = (Array.isArray(b.done) ? b.done : []).filter(pid => typeof pid === 'string');
    if (done.length) {
      const w = waitingIn(a, io);
      for (const pid of new Set(done)) {
        const i = w.list.findIndex(p => p.pid === pid);
        if (i < 0) continue;      // not one that waits (taken away before, or never there): done all the same
        io.removeProposal(pid); w.list.splice(i, 1);
      }
      pending.set(a.dir, w);
    }
    return { status: 200, body: { revs, conflicts, refused, now: Number.isFinite(idx.rev) ? idx.rev : 0 }, gone };
  }
  // The trash entries of the account that are plain (trashK), by their names without .json, in the order of the names.
  const plainIn = io => io.names('trash').filter(n => TRASH.test(n)).sort().filter(n => kOfEntry(io, path.join(io.dir, 'trash', n)) === '').map(n => n.slice(0, -5));
  // A labelled save of the settings or the projects (3.3), in the change of the account: {base, data} and, for the
  // settings, the lock word (lock: 'on' | 'off' | 'change') and force. In this order:
  //   the settings: their lock, against the account's (lockGuardP1): a change needs the word that names it, and waits
  //     while an old page was about in the last 10 minutes (unless force is true) or proposals with content wait
  //     → 409 {error: 'lock', lock: fp} | {error: 'old-pages', oldSeen} | {error: 'proposals', n}
  //   base (none counts as 0, the first save) is not the revision stored → 409 {error: 'conflict', rev}
  //   with a lock after the write, settings with a secret readable, or projects that are not sealed under the account's
  //     lock → 409 {error: 'lock', lock: fp}
  //   data equal to what is stored → {rev}: nothing is written
  //   else the head is written under the next revision → {rev}
  // An accepted lock change closes the account's old pages for good (idx.p0), and turning the lock on removes the plain
  // trash entries in the same change (the page warned about them first: /me trash.plain, 6.4). Gives the answer and
  // the names of the trash entries it removed.
  function p1Doc(a, idx, io, name, b, by) {
    const t = now(), fp = lockIn(io), file = io.blob(name);
    let change = false;
    if (name === 'settings') {
      // once the account's old pages are shut out (idx.p0, or SYNC_OLD=closed), an old tab that was about can change
      // nothing: its 401s are still noted (the notice of 3.5), but a lock change does not wait for them
      const shut = idx.p0 === 'closed' || syncOld === 'closed';
      const g = lockGuardP1(fp, lockOf(b.data).fp, { word: b.lock, force: b.force, oldSeen: shut ? 0 : oldSeenOf(a, idx), now: t, proposals: contentProposals(waitingIn(a, io).list) });
      if (g.status) return g;
      change = g.change;
    }
    const r = applyDoc(io.readHead(file), b.base ?? 0, b.data, { kind: name, idx, now: t, by, wid: '', fp });
    if (r.conflict) return { status: 409, body: { error: 'conflict', rev: r.conflict.rev } };
    if (r.refused) return { status: 409, body: { error: 'lock', lock: fp } };
    if (r.head) io.write(file, r.head);
    const dropped = change && b.lock === 'on' ? plainIn(io) : [];
    if (change) idx.p0 = 'closed';
    for (const n of dropped) io.dropTrash(n);
    return { status: 200, body: { rev: r.rev }, dropped };
  }
  // The trash entries of each account that are known here, with their sizes and lock (folder → name → {size, k}): an
  // entry never changes once it is written, so /me reads only the ones that came since it last counted.
  const trashKs = new Map();
  // How many trash entries of the account are plain (/me trash.plain), read from the folder as it is now.
  function plainCount(a) {
    const dir = path.join(a.dir, 'trash'), known = trashKs.get(a.dir) || new Map(), there = new Map();
    for (const name of files.namesStrict(dir)) {
      if (!TRASH.test(name)) continue;
      const f = path.join(dir, name), size = files.size(f), was = known.get(name);
      there.set(name, was && was.size === size ? was : { size, k: kOfEntry(files, f) });
    }
    trashKs.set(a.dir, there);
    let n = 0;
    for (const e of there.values()) if (e.k === '') n++;
    return n;
  }
  // One proposal that waits, as a labelled pull with legacy=1 sends it, in pieces: {pid, kind, id, by, at, k, data}, its
  // data the text of its file (a del has none). Null for a file that cannot be read: it is passed over.
  function legacyItem(a, pid) {
    const f = path.join(a.dir, 'legacy', pid + '.json'), head = files.readHead(f);
    if (head && typeof head.kind === 'string') return withData({ pid, kind: head.kind, id: head.id, by: head.by, at: head.at, k: head.k }, head.text);
    const p = files.readJson(f, null);      // a del: no data, so no record's head
    if (!isObject(p) || typeof p.kind !== 'string') return null;
    return [JSON.stringify({ pid, kind: p.kind, id: p.id, by: p.by, at: p.at, k: p.k })];
  }
  // The proposals that wait, as legacy=1 sends them (3.3, 5.12): oldest first, after the pid legacyAfter names (the last
  // of the page before), as many as fit in room (what the records of the answer left of the page; at least one when the
  // answer holds no record), and left: how many come after them.
  function legacyPage(a, w, after, room, atLeastOne) {
    const rest = typeof after === 'string' && after ? w.list.filter(p => p.pid > after) : w.list, items = [];
    let used = 0, n = 0;
    for (const p of rest) {
      const size = proposalWeight(p);      // as addProposal weighs it: many small ones are not one page
      if (used + size > room && !(atLeastOne && n === 0)) break;
      n++; used += size;
      const item = legacyItem(a, p.pid);
      if (item) items.push(item);
    }
    return objectOf([['items', listOf(items)], ['left', [String(rest.length - n)]]]);
  }
  // A labelled pull (3.3), as the pieces of the text of its answer. since: the page's cursor; tag: its tab's ('p1:' +
  // its tab), whose own writes come as same. query: ids= (those records whatever since is, always with data; the names
  // settings and projects are those two), list=1 (every live and deleted id with its revision: the content-free list
  // the page's start check asks for, 5.12 p1Start, so it comes instead of what changed after since), legacy=1 (the
  // proposals that wait, with their content; legacyAfter=<pid>: those after it).
  // In pages (pageOf, PAGE_MB): the records that changed after since (chats, tombstones, the settings and the projects
  // together) in rising revisions while the sizes of their files add up to at most a page, at least one, and never two
  // pages for one revision. now is the cursor: the revision of the last record of the page while more follow, else the
  // account's (the highest revision it holds, when its index lost its counter). ids= comes in pages the same way: the
  // ids that did not fit are in left (more says there are), and its now stays at since; so does that of list=1.
  // Only the files of the records of the page are read, by their heads (files.readHead), and the data of each goes into
  // the answer as the text it is in the file: the process holds about one page of records at a time, however large
  // the account. The account was opened for this request, so its index is as it is now.
  function p1Pull(a, since, tag, query) {
    const idx = isObject(a.idx) ? a.idx : {}, chats = isObject(idx.chats) ? idx.chats : {}, deleted = isObject(idx.deleted) ? idx.deleted : {};
    const named = query.has('ids') ? new Set(String(query.get('ids')).split(',').filter(x => isId(x) || WHOLE.includes(x))) : null;
    const listOnly = !named && query.get('list') === '1';
    const wanted = (id, rev) => (named ? named.has(id) : !listOnly && rev > since);
    const asDoc = id => WHOLE.includes(id) && !!named;      // in ids=, these names are the settings and the projects
    let top = Number.isFinite(idx.rev) ? idx.rev : 0;
    const seenRev = rev => { if (Number.isFinite(rev) && rev > top) top = rev; };
    // the settings and the projects: their heads (small); the settings' data is read for the lock they hold
    const docs = {};
    let settings = null;
    for (const name of WHOLE) {
      const head = files.readHead(a.blob(name));
      if (!head || !Number.isFinite(head.rev)) continue;
      if (name === 'settings') { try { settings = JSON.parse(head.text); } catch { continue; } }
      docs[name] = head; seenRev(head.rev);
    }
    const live = [], tombs = [];
    for (const [id, rev] of Object.entries(chats)) { seenRev(rev); live.push([id, rev]); }
    for (const [id, rev] of Object.entries(deleted)) { seenRev(rev); tombs.push([id, rev]); }
    const byRev = (x, y) => x[1] - y[1];
    live.sort(byRev); tombs.sort(byRev);
    // what this pull sends, each with the size of its file (a tombstone: of its pair), in rising revisions
    const entries = [];
    for (const [id, rev] of live) if (!asDoc(id) && wanted(id, rev)) entries.push({ kind: 'chat', id, rev, size: files.size(a.chatFile(id)) });
    for (const [id, rev] of tombs) if (!asDoc(id) && wanted(id, rev)) entries.push({ kind: 'tomb', id, rev, size: Buffer.byteLength(JSON.stringify([id, rev])) });
    for (const name of WHOLE) if (docs[name] && wanted(name, docs[name].rev)) entries.push({ kind: 'doc', id: name, rev: docs[name].rev, size: files.size(a.blob(name)) });
    entries.sort((x, y) => x.rev - y.rev);
    const page = pageOf(entries, pageMax);
    const chatItems = [], tombItems = [], docItems = {};
    for (const e of page.take) {
      if (e.kind === 'tomb') { tombItems.push([JSON.stringify([e.id, e.rev])]); continue; }
      const head = e.kind === 'doc' ? docs[e.id] : files.readHead(a.chatFile(e.id));
      if (!head) continue;      // listed, but its record is gone: the repair of the next start takes it out
      const same = !named && head.by === tag, fields = e.kind === 'doc' ? { rev: e.rev } : { id: e.id, rev: e.rev };
      const item = same ? [JSON.stringify({ ...fields, same: 1 })] : withData({ ...fields, k: head.k, hist: head.hist }, head.text);
      if (e.kind === 'doc') docItems[e.id] = item; else chatItems.push(item);
    }
    const w = waitingIn(a, reader(a)), used = page.take.reduce((n, e) => n + e.size, 0);
    const legacy = query.get('legacy') === '1' ? legacyPage(a, w, query.get('legacyAfter'), pageMax - used, !page.take.length) : [String(w.list.length)];
    const list = query.get('list') === '1' ? [JSON.stringify({ chats: live, deleted: tombs, settings: docs.settings ? docs.settings.rev : 0, projects: docs.projects ? docs.projects.rev : 0 })] : undefined;
    // the cursor: an answer to ids= or to list=1 is no page of what changed, so its now stays at since
    const now = named || listOnly ? since : page.more ? page.cursor : top;
    const oldSeen = oldSeenOf(a, idx);
    const json = v => [JSON.stringify(v)];
    return objectOf([['now', json(now)], ['more', json(page.more)], ['left', named ? json(entries.slice(page.take.length).map(e => e.id)) : undefined],
      ['boot', json(boot)], ['legacy', legacy], ['oldSeen', json(oldSeen)], ['chats', listOf(chatItems)], ['deleted', listOf(tombItems)],
      ['settings', docItems.settings], ['projects', docItems.projects], ['lock', json(lockOf(settings).fp)], ['list', list],
      ['maxChat', json(Number.isFinite(maxChat) ? maxChat : null)]]);
  }
  // What a pull reads of the folder of an account outside a change, as io has it in one.
  const reader = a => ({ dir: a.dir, names: sub => files.namesStrict(path.join(a.dir, sub)), readProposalHead: f => files.readProposalHead(f) });
  // A labelled request is refused by its account's state only once it is on version 2 (idx.v2: 409 sync2), which
  // nothing in Release 1 sets; under SYNC_OLD=closed it is served (the main session's decision 1).
  const p1Refused = idx => { const how = oldRoute(idx, 'p1', syncOld); return how.status ? how : null; };
  // An unlabelled request is refused when the account's old pages are closed (idx.p0) or all are (SYNC_OLD=closed).
  const p0Refused = idx => { const how = oldRoute(idx, 'p0', syncOld); return how.status ? how : null; };
  // Whether a body would take the disk under the floor of sync (above): its length is what the request names, else
  // that of its JSON.
  const lengthOf = (req, b) => { const n = Number(req && req.headers && req.headers['content-length']); return Number.isSafeInteger(n) && n >= 0 ? n : Buffer.byteLength(JSON.stringify(b)); };
  const noRoom = (a, req, b) => underFloor(free, a.dir, lengthOf(req, b), minFree);

  const routes = [
    // Who signed in, which sync this server speaks (1: Release 1; 2 comes with version 2, 3.7), the largest chat and the
    // largest body in bytes (null: none), the account's lock (its fingerprint, '' without one) and how many of its trash
    // entries are plain, which turning the lock on removes (6.4). Any page asks it, today's too: it is no request of an
    // old page (oldSeen), and changes nothing. The owner of the site is told so (owner: true), so that their page shows
    // the people and the check of the server; for everyone else the answer is as it always was, without that key.
    ['GET', '/me', ({ email, account: a, reply }) => {
      const s = settingsData(files.readHead(a.blob('settings')));
      return reply(200, { email, sync: 1, maxChat: Number.isFinite(maxChat) ? maxChat : null, maxBody: Number.isFinite(maxBody) && maxBody > 0 ? maxBody : null,
        lock: lockOf(s).fp, trash: { plain: plainCount(a) }, ...(isOwner(email) ? { owner: true } : {}) });
    }],
    ['GET', '/sync', ({ account: a, query, reply, res }) => {
      const since = Math.max(0, parseInt(query.get('since') || '0', 10) || 0), { label, by } = whoSent('/sync', query, null, {});
      if (label === 'p0') {
        markSeen(a);
        const no = p0Refused(a.idx);
        if (no) return reply(no.status, no.body);
        return reply(200, { now: since, chats: [], deleted: [] });      // "nothing new": no record, no lock change (3.5)
      }
      if (!by) return reply(400, { error: 'tab' });      // a labelled pull names its tab: its own writes come as same
      const no = p1Refused(a.idx);
      if (no) return reply(no.status, no.body);
      const answer = bufferOf(p1Pull(a, since, by, query));      // built first: a failure is answered as one, before anything is sent
      res.writeHead(200, JSON_HEADERS);
      return res.end(answer);
    }],
    ['PUT', new RegExp('^/(' + WHOLE.join('|') + ')$'), async ({ account: a, match, query, body, reply, ua, addr, req }) => {
      const b = await body(), name = match[1];
      if (b.data === undefined) return reply(400, { error: 'data missing' });
      const { label, by } = whoSent('/' + name, query, b, { ua, addr });
      if (!by) return reply(400, { error: 'tab' });
      if (label === 'p0') markSeen(a);
      if (noRoom(a, req, b)) return reply(507, { error: 'disk' });
      const out = settle(a, () => step(a, (idx, io) => {
        if (label === 'p0') return p0Refused(idx) || oldDoc(a, idx, io, name, b.data, by);
        return p1Refused(idx) || p1Doc(a, idx, io, name, b, by);
      }));
      // told once the change is written: an accepted save of the settings, and the trash entries it removed
      if (label === 'p1' && out.status === 200) {
        if (name === 'settings') settingsSaved(a, b.data);
        for (const n of out.dropped) trashGone(a, TRASH.exec(n + '.json')[1]);
      }
      return reply(out.status, out.body);
    }],
    // Chats that changed (put) and chats that were thrown away (del), in one request, puts first, each on its base, and
    // the proposals a page merged (done). The change reads the index once the body is in: another request of the
    // account (or a scheduled task) may have changed it while this one waited for its body, and the bases tell.
    ['POST', '/batch', async ({ account: a, query, body, reply, ua, addr, req }) => {
      const b = await body();
      const { label, by } = whoSent('/batch', query, b, { ua, addr });
      if (!by) return reply(400, { error: 'tab' });
      const puts = (Array.isArray(b.put) ? b.put : []).filter(c => isObject(c) && isId(c.id)), dels = (Array.isArray(b.del) ? b.del : []).filter(isId);
      if (label === 'p0') markSeen(a);
      if (noRoom(a, req, b)) return reply(507, { error: 'disk' });
      const out = settle(a, () => step(a, (idx, io) => {
        if (label === 'p0') return p0Refused(idx) || oldBatch(a, idx, io, puts, dels, by);
        const no = p1Refused(idx);
        if (no) return no;
        return p1Batch(a, idx, io, b, puts, dels, by);
      }));
      // told of the chats whose delete was carried out (moved to the trash), once it is written; not of a delete that
      // met a conflict or was refused, nor of one of a chat that was gone already
      if (label === 'p1' && out.status === 200) for (const id of out.gone) chatDeleted(a, id);
      // an old page's deletes are kept aside as proposals, but what it told the person goes at once: the chat's
      // public links (not on a 401 or a 507: nothing of that request was taken)
      if (label === 'p0' && out.status === 200) for (const id of dels) oldDeleted(a, id);
      return reply(out.status, out.body);
    }],
  ];
  return { routes, flushSeen };
};
