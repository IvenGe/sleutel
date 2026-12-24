'use strict';
// Keeping the devices of one user the same: every device sends what changed and asks for what changed elsewhere
// since the revision number it saw last. Here: the routes for that (/sync, /settings, /projects, /batch).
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
//   noted (oldSeen), in memory, and written with the next index write.
//   Labelled (P1, pv: 1 and the id of its tab): the rules of 3.3. A batch names the base of every chat it puts or
//   deletes (the revision it last had of it): a put or a delete on another base is a conflict and changes nothing, a
//   put that does not fit the lock or is over MAX_CHAT_MB is refused, data equal to the stored data writes nothing, a
//   delete moves the record to the trash and leaves a tombstone for good, and done takes away the proposals whose
//   merge an earlier batch carried. A pull sends what changed after since, the tab's own writes as "same" (no echo),
//   the chats named in ids= whatever since is, with list=1 every id and its revision, with legacy=1 the proposals
//   that wait, and what the page needs to know besides: boot (when this process started), the proposals' count,
//   oldSeen, the lock and maxChat. One answer holds everything for now (more: false); the pages of 3.3 come next.
//   Its settings and projects are saved as today's routes save them for now (the base and the lock word of 3.3 come
//   in the step after); a pull already sends them with their heads.
// Not here: where a user's records are and how a change is written (accounts.js), the rules of a record and of a
// proposal (sync-rules.js).
const path = require('path');
const { isId } = require('./ids');
const { nextRev, labelOf, writerTag, headOf, lockOf, envelopeOk, secretsPlain, lockGuardP0, oldRoute, proposal, addProposal, applyPut, applyDelete } = require('./sync-rules');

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
const sealedProjects = (data, fp) => isObject(data) && !!data.enc && Object.keys(data).every(key => key === 'enc' || key === 'k') && (data.k === undefined || data.k === fp);

// now(): the clock. boot: when this API process started (a pull tells it: a page that sees it change runs its start
// check, as after a restore from a backup). log(...): where a skipped upload is written down. sync: the limits and the
// state of old pages, as config.js reads them: {old: 'auto' | 'closed' (SYNC_OLD), maxChat: the largest chat in bytes
// (MAX_CHAT_MB), maxProposals: what an account's proposals may hold in bytes (PROPOSALS_MAX_MB)}; a limit not given is
// none.
// chatDeleted(account, id): told of every chat a user deleted, once its delete is written, for what else has to go with
// it (its public links, its files on the server). settingsSaved(account, data): told of every save of the settings, once
// it is written, for what follows from them elsewhere (with encryption switched on, the sandbox log keeps no commands).
// Neither is told of an old page's upload: a proposal changes no record.
module.exports = function createStorage({ files, now, boot = 0, log = () => {}, sync = {}, chatDeleted = () => {}, settingsSaved = () => {} }) {
  const syncOld = sync.old === 'closed' ? 'closed' : 'auto', maxChat = limit(sync.maxChat), maxProposals = limit(sync.maxProposals);
  // When an unlabelled request last came, per account (its folder): kept here, and written into the index (oldSeen)
  // with the next index write (3.5). Newer pages show it, and a lock change waits while one is about (lockGuardP1).
  const seen = new Map();
  // The proposals that wait in each account, as addProposal weighs them ({pid, kind, id, sha, size}, oldest first),
  // and the last pid given out: read from legacy/ at the account's first unlabelled upload in this process, then kept
  // here, so an upload does not read every proposal again. A change that fails leaves the folder in doubt: then the
  // list is read again.
  const waiting = new Map(), pending = new Map();      // pending: what waits after a change, until it is written

  const markSeen = a => { const t = now(); if (!(seen.get(a.dir) >= t)) seen.set(a.dir, t); };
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
  // was sealed under (kOf), and what an old page's upload must fit. Read in the change, from the disk.
  const lockIn = io => { const s = io.readFile(io.blob('settings'), null); return lockOf(isObject(s) ? s.data : null).fp; };

  /* ---- old pages: proposals (3.5) ---- */
  // The proposals that wait in the account, as this process knows them, or as legacy/ holds them (read once). Gives a
  // copy to weigh a request's uploads against, and the counter of the pids.
  function waitingIn(a, io) {
    let w = waiting.get(a.dir);
    if (!w) {
      w = { list: [], at: -1, n: -1 };
      for (const name of io.names('legacy').filter(n => n.endsWith('.json')).sort()) {
        const pid = name.slice(0, -5), f = path.join(io.dir, 'legacy', name), p = io.readHead(f) || io.readFile(f, null);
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
  // the version in the trash, the newest trash/<id>@<rev>.json, so its history says where it came from.
  function trashedHead(io, id) {
    let best = null, rev = -1;
    for (const name of io.names('trash')) {
      const m = /^(.+)@(\d+)\.json$/.exec(name);
      if (m && m[1] === id && +m[2] > rev) { rev = +m[2]; best = name; }
    }
    if (!best) return null;
    const entry = io.readFile(path.join(io.dir, 'trash', best), null);
    return isObject(entry) && isObject(entry.rec) ? entry.rec : null;
  }
  // A labelled batch, in the change of the account: each put through applyPut on its base (base[id], 0 when it names
  // none: a new chat), each delete through applyDelete on its base, then the proposals named done are taken away. A
  // chat that comes twice in one request goes on from what the request wrote of it before: a delete after a put of
  // the same chat deletes what was put. Gives the answer and the chats it deleted (moved to the trash).
  function p1Batch(a, idx, io, b, puts, dels, by) {
    const t = now(), fp = lockIn(io), base = isObject(b.base) ? b.base : {}, wrote = new Map(), revs = {}, conflicts = [], refused = [], gone = [];
    idx.chats = bare(idx.chats); idx.deleted = bare(idx.deleted);
    const baseOf = id => (wrote.has(id) ? wrote.get(id).rev : revOf(base, id));
    const headNow = id => (wrote.has(id) ? wrote.get(id) : io.readHead(io.chatFile(id)));
    for (const c of puts) {
      const id = c.id, at = baseOf(id) ?? 0, live = idx.chats[id] !== undefined;
      const prev = live ? headNow(id) : at !== 0 && idx.deleted[id] === at ? trashedHead(io, id) : null;
      const r = applyPut(idx, id, at, c, { now: t, by, wid: '', fp, maxChat, prev });
      if (r.refused) refused.push({ id, why: r.refused });
      else if (r.conflict) conflicts.push(r.conflict);
      else { if (r.head) { io.write(io.chatFile(id), r.head); wrote.set(id, r.head); } put(revs, id, r.rev); }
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
  // The proposals that wait, as a labelled pull with legacy=1 sends them: oldest first, each with its content (a del has
  // none). A file that cannot be read is passed over.
  function legacyItems(a, w) {
    const items = [];
    for (const { pid } of w.list) {
      const p = files.readJson(path.join(a.dir, 'legacy', pid + '.json'), null);
      if (!isObject(p) || typeof p.kind !== 'string') continue;
      const item = { pid, kind: p.kind, id: p.id, by: p.by, at: p.at, k: p.k };
      if (p.kind !== 'del') item.data = p.data;
      items.push(item);
    }
    return items;
  }
  // A labelled pull (3.3). since: the page's cursor; tag: its tab's ('p1:' + its tab), whose own writes come as same.
  // query: ids= (those records whatever since is, always with data; the names settings and projects are those two),
  // list=1 (every live and deleted id with its revision: the content-free list the page's start check asks for, 5.12
  // p1Start, so it comes instead of what changed after since), legacy=1 (the proposals that wait, with their content).
  // Built from the heads of the files (files.readHead), the data out of its text. The account was opened for this
  // request, so its index is as it is now.
  function p1Pull(a, since, tag, query) {
    const idx = isObject(a.idx) ? a.idx : {}, chats = isObject(idx.chats) ? idx.chats : {}, deleted = isObject(idx.deleted) ? idx.deleted : {};
    const named = query.has('ids') ? new Set(String(query.get('ids')).split(',').filter(x => isId(x) || WHOLE.includes(x))) : null;
    const listOnly = !named && query.get('list') === '1';
    const wanted = (id, rev) => (named ? named.has(id) : !listOnly && rev > since);
    let top = Number.isFinite(idx.rev) ? idx.rev : 0;
    const seenRev = rev => { if (Number.isFinite(rev) && rev > top) top = rev; };
    const dataOf = head => { try { return { ok: true, data: JSON.parse(head.text) }; } catch { return { ok: false }; } };
    const out = { now: 0, more: false, boot, legacy: 0, oldSeen: 0, chats: [], deleted: [] };
    const docs = {};
    for (const name of WHOLE) {
      const head = files.readHead(a.blob(name)), got = head ? dataOf(head) : { ok: false };
      if (!head || !got.ok || !Number.isFinite(head.rev)) continue;
      docs[name] = { head, data: got.data }; seenRev(head.rev);
    }
    const live = [], tombs = [];
    for (const [id, rev] of Object.entries(chats)) { seenRev(rev); live.push([id, rev]); }
    for (const [id, rev] of Object.entries(deleted)) { seenRev(rev); tombs.push([id, rev]); }
    const byRev = (x, y) => x[1] - y[1];
    live.sort(byRev); tombs.sort(byRev);
    for (const [id, rev] of live) {
      if (WHOLE.includes(id) && named) continue;      // in ids=, these names are the settings and the projects
      if (!wanted(id, rev)) continue;
      const head = files.readHead(a.chatFile(id));
      if (!head) continue;      // listed, but its record is gone: the repair of the next start takes it out
      if (!named && head.by === tag) { out.chats.push({ id, rev, same: 1 }); continue; }
      const got = dataOf(head);
      if (got.ok) out.chats.push({ id, rev, k: head.k, hist: head.hist, data: got.data });
    }
    for (const [id, rev] of tombs) if (!(WHOLE.includes(id) && named) && wanted(id, rev)) out.deleted.push([id, rev]);
    for (const name of WHOLE) {
      const doc = docs[name];
      if (!doc || !wanted(name, doc.head.rev)) continue;
      out[name] = !named && doc.head.by === tag ? { rev: doc.head.rev, same: 1 } : { rev: doc.head.rev, k: doc.head.k, hist: doc.head.hist, data: doc.data };
    }
    // The cursor: the revision of the account (the highest revision it holds, when its index lost its counter). An
    // answer to ids= or to list=1 is no page of what changed: its now stays at since.
    out.now = named || listOnly ? since : top;
    const w = waitingIn(a, reader(a));
    out.legacy = query.get('legacy') === '1' ? { items: legacyItems(a, w), left: 0 } : w.list.length;
    out.oldSeen = Math.max(seen.get(a.dir) || 0, Number.isFinite(idx.oldSeen) ? idx.oldSeen : 0);
    out.lock = lockOf(docs.settings ? docs.settings.data : null).fp;
    if (query.get('list') === '1') {
      out.list = { chats: live, deleted: tombs, settings: docs.settings ? docs.settings.head.rev : 0, projects: docs.projects ? docs.projects.head.rev : 0 };
    }
    out.maxChat = Number.isFinite(maxChat) ? maxChat : null;
    return out;
  }
  // What a pull reads of the folder of an account outside a change, as io has it in one.
  const reader = a => ({ dir: a.dir, names: sub => files.names(path.join(a.dir, sub)), readHead: f => files.readHead(f), readFile: (f, d) => files.readJson(f, d) });
  // A labelled request is refused by its account's state only once it is on version 2 (idx.v2: 409 sync2), which
  // nothing in Release 1 sets; under SYNC_OLD=closed it is served (the main session's decision 1).
  const p1Refused = idx => { const how = oldRoute(idx, 'p1', syncOld); return how.status ? how : null; };
  // An unlabelled request is refused when the account's old pages are closed (idx.p0) or all are (SYNC_OLD=closed).
  const p0Refused = idx => { const how = oldRoute(idx, 'p0', syncOld); return how.status ? how : null; };

  const routes = [
    ['GET', '/sync', ({ account: a, query, reply }) => {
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
      return reply(200, p1Pull(a, since, by, query));
    }],
    ['PUT', new RegExp('^/(' + WHOLE.join('|') + ')$'), async ({ account: a, match, query, body, reply, ua, addr }) => {
      const b = await body(), name = match[1];
      if (b.data === undefined) return reply(400, { error: 'data missing' });
      const { label, by } = whoSent('/' + name, query, b, { ua, addr });
      if (!by) return reply(400, { error: 'tab' });
      if (label === 'p0') markSeen(a);
      const out = settle(a, () => step(a, (idx, io) => {
        if (label === 'p0') return p0Refused(idx) || oldDoc(a, idx, io, name, b.data, by);
        const no = p1Refused(idx);
        if (no) return no;
        const t = now(), file = io.blob(name), rev = nextRev(idx, t);
        io.write(file, headOf(io.readHead(file), b.data, { rev, by, wid: '', now: t, fp: name === 'settings' ? lockOf(b.data).fp : lockIn(io) }));
        return { status: 200, body: { rev } };
      }));
      if (label === 'p1' && out.status === 200 && name === 'settings') settingsSaved(a, b.data);
      return reply(out.status, out.body);
    }],
    // Chats that changed (put) and chats that were thrown away (del), in one request, puts first, each on its base, and
    // the proposals a page merged (done). The change reads the index once the body is in: another request of the
    // account (or a scheduled task) may have changed it while this one waited for its body, and the bases tell.
    ['POST', '/batch', async ({ account: a, query, body, reply, ua, addr }) => {
      const b = await body();
      const { label, by } = whoSent('/batch', query, b, { ua, addr });
      if (!by) return reply(400, { error: 'tab' });
      const puts = (Array.isArray(b.put) ? b.put : []).filter(c => isObject(c) && isId(c.id)), dels = (Array.isArray(b.del) ? b.del : []).filter(isId);
      if (label === 'p0') markSeen(a);
      const out = settle(a, () => step(a, (idx, io) => {
        if (label === 'p0') return p0Refused(idx) || oldBatch(a, idx, io, puts, dels, by);
        const no = p1Refused(idx);
        if (no) return no;
        return p1Batch(a, idx, io, b, puts, dels, by);
      }));
      // told of the chats whose delete was carried out (moved to the trash), once it is written; not of a delete that
      // met a conflict or was refused, nor of one of a chat that was gone already
      if (label === 'p1' && out.status === 200) for (const id of out.gone) chatDeleted(a, id);
      return reply(out.status, out.body);
    }],
  ];
  return { routes };
};
