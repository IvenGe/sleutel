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
//   Labelled (P1, pv: 1 and the id of its tab): for now still today's answers, as step 1's first part made them (a
//   stand-in): a put is written whatever it brings, a delete goes through, a pull gets every record. The rules of 3.3
//   (bases, conflicts, the lock word) replace it in the next part; its label already names the writer ('p1:' + tab).
// Not here: where a user's records are and how a change is written (accounts.js), the rules of a record and of a
// proposal (sync-rules.js).
const path = require('path');
const { isId } = require('./ids');
const { nextRev, labelOf, writerTag, headOf, lockOf, envelopeOk, secretsPlain, lockGuardP0, oldRoute, proposal, addProposal } = require('./sync-rules');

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

// now(): the clock. log(...): where a skipped upload is written down. sync: the limits and the state of old pages, as
// config.js reads them: {old: 'auto' | 'closed' (SYNC_OLD), maxChat: the largest chat in bytes (MAX_CHAT_MB),
// maxProposals: what an account's proposals may hold in bytes (PROPOSALS_MAX_MB)}; a limit not given is none.
// chatDeleted(account, id): told of every chat a user deleted, once its delete is written, for what else has to go with
// it (its public links, its files on the server). settingsSaved(account, data): told of every save of the settings, once
// it is written, for what follows from them elsewhere (with encryption switched on, the sandbox log keeps no commands).
// Neither is told of an old page's upload: a proposal changes no record.
module.exports = function createStorage({ files, now, log = () => {}, sync = {}, chatDeleted = () => {}, settingsSaved = () => {} }) {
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

  /* ---- labelled requests: today's routes, as a stand-in for the rules of 3.3 ---- */
  // A chat put as today's routes take it: written whatever it brings, under the next revision of the account. Its head
  // goes on from the version it replaces, live or deleted, as applyPut's does; a chat put twice in one request goes on
  // from the first of the two (written: what this change writes, by id).
  function putChat(idx, io, data, { t, by, fp, written }) {
    const id = data.id, live = own(idx.chats, id), cur = live ? idx.chats[id] : revOf(idx.deleted, id) || 0;
    const prev = written.get(id) || (live ? io.readHead(io.chatFile(id)) : null);
    const rev = nextRev(idx, t), head = headOf(cur ? { rev: cur, wid: prev && prev.wid, hist: prev && prev.hist, shas: prev && prev.shas } : null, data, { rev, by, wid: '', now: t, fp });
    io.write(io.chatFile(id), head); written.set(id, head);
    put(idx.chats, id, rev); delete idx.deleted[id];
    return rev;
  }
  // A delete as today's routes take it: a live chat's record goes to the trash whole, named by the version that was
  // deleted; a tombstone under the next revision of the account, also for a chat the server never had (devices that
  // hold it hear of it). The tombstone is kept for good.
  function deleteChat(idx, io, id, { t, by }) {
    if (own(idx.chats, id)) io.moveToTrash({ name: `${id}@${idx.chats[id]}`, id, at: t, by });
    const rev = nextRev(idx, t);
    delete idx.chats[id]; put(idx.deleted, id, rev);
    return rev;
  }
  // What changed after since: whole records cut down to their rev and data, the ids of the chats deleted, and now: the
  // revision of the account (the highest revision it holds, when its index lost its counter), as the cursor of the next
  // pull. The account was opened for this request, so its index is as it is now.
  function pull(a, since) {
    const idx = a.idx || {}, out = { now: 0, chats: [], deleted: [] };
    let top = Number.isFinite(idx.rev) ? idx.rev : 0;
    const later = rev => { if (Number.isFinite(rev) && rev > top) top = rev; return rev > since; };
    for (const name of WHOLE) {
      const b = files.readJson(a.blob(name), null);
      if (isObject(b) && later(b.rev)) out[name] = { rev: b.rev, data: b.data };
    }
    for (const [id, rev] of Object.entries(isObject(idx.chats) ? idx.chats : {})) if (later(rev)) { const c = files.readJson(a.chatFile(id), null); if (isObject(c)) out.chats.push({ rev: c.rev, data: c.data }); }
    for (const [id, rev] of Object.entries(isObject(idx.deleted) ? idx.deleted : {})) if (later(rev)) out.deleted.push(id);
    out.now = top;
    return out;
  }
  // A labelled request is refused by its account's state only once it is on version 2 (idx.v2: 409 sync2), which
  // nothing in Release 1 sets; under SYNC_OLD=closed it is served (the main session's decision 1).
  const p1Refused = idx => { const how = oldRoute(idx, 'p1', syncOld); return how.status ? how : null; };
  // An unlabelled request is refused when the account's old pages are closed (idx.p0) or all are (SYNC_OLD=closed).
  const p0Refused = idx => { const how = oldRoute(idx, 'p0', syncOld); return how.status ? how : null; };

  const routes = [
    ['GET', '/sync', ({ account: a, query, reply }) => {
      const since = Math.max(0, parseInt(query.get('since') || '0', 10) || 0), { label } = whoSent('/sync', query, null, {});
      if (label === 'p0') {
        markSeen(a);
        const no = p0Refused(a.idx);
        if (no) return reply(no.status, no.body);
        return reply(200, { now: since, chats: [], deleted: [] });      // "nothing new": no record, no lock change (3.5)
      }
      const no = p1Refused(a.idx);
      if (no) return reply(no.status, no.body);
      return reply(200, pull(a, since));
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
    // Chats that changed (put) and chats that were thrown away (del), in one request, puts first. The change reads the
    // index once the body is in: another request of the account may have changed it while this one waited for its body.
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
        const t = now(), revs = {}, ctx = { t, by, fp: puts.length ? lockIn(io) : '', written: new Map() };
        for (const c of puts) put(revs, c.id, putChat(idx, io, c, ctx));
        for (const id of dels) put(revs, id, deleteChat(idx, io, id, ctx));
        return { status: 200, body: { revs, now: Number.isFinite(idx.rev) ? idx.rev : 0 } };
      }));
      if (label === 'p1' && out.status === 200) for (const id of dels) chatDeleted(a, id);
      return reply(out.status, out.body);
    }],
  ];
  return { routes };
};
