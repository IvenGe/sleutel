// The server of Release 1 for one account, in memory, for the random histories and scenarios of test/unit/sync-sim
// (SYNC-DESIGN 9.5): every decision it makes is a rule of api/lib/sync-rules.js (nextRev, headOf, applyPut,
// applyDelete, applyDoc, lockGuardP0, lockGuardP1, envelopeOk, proposal, addProposal, pageOf, repairPlan, renumbered,
// trashDue), put together the way api/lib/accounts.js (change, the repair at an account's first request),
// api/lib/storage.js (the routes of 3.3 and 3.5), api/lib/tasks.js (3.6) and api/lib/trash.js (the clean-up, 3.4) put
// them together. No disk, no HTTP, no clock: a request is a call, the folder of the account is `disk`, and the clock
// is `now`, which the test moves (tick).
//
// What it adds for the histories, which the API cannot do by itself:
//   crashNext(k)    the next change of the account that writes anything stops after k of its writes, in the order of
//                   3.1 (trash removed, records, renumbers, moves to the trash, proposals written and removed, the
//                   index last), as when the process is killed: the request throws Crash, the process starts again (a
//                   new boot, nothing in memory), and the next request repairs what the change left (repairPlan)
//   restart()       the process starts again: a new boot, the repair at the next request, what was only in memory
//                   (oldSeen of old pages) is gone
//   loseFile(id), damage(id)   a record file that is gone, or cannot be read (a disk that broke)
//   backup(), restoreBackup(b)  the folder as it is, and put back with the process stopped (README: a restore)
//   writes, cursors  every revision written with the clock then ([rev, now]), and the highest cursor handed out
//
// Answers are {status, body} as the routes give them; the adapters (./a-server.mjs, ./c-server.mjs) translate them
// to what the prototypes' devices ask and read. A labelled request names its tab; `by` is 'p1:' + tab (writerTag).
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
// The rules of the server, from the checkout (mutants.sh copies this folder and sync-rules.js side by side, keeping
// the paths, and breaks its copy).
const R = require('../../../../api/lib/sync-rules.js');
export { R as rules };

const MB = 1 << 20;
const WHOLE = ['settings', 'projects'];
const copy = x => (x === undefined ? undefined : JSON.parse(JSON.stringify(x)));
const isObject = x => !!x && typeof x === 'object' && !Array.isArray(x);
const own = (o, k) => isObject(o) && Object.prototype.hasOwnProperty.call(o, k);
const bare = o => Object.assign(Object.create(null), isObject(o) ? o : {});
const bytes = x => Buffer.byteLength(JSON.stringify(x));
const finite = x => typeof x === 'number' && Number.isFinite(x);

// The process was killed in the middle of a change (crashNext).
export class Crash extends Error {}

export class RulesServer {
  // now: the clock (ms). maxChat, page, maxProposals, trashMax: bytes (MAX_CHAT_MB, PAGE_MB, PROPOSALS_MAX_MB,
  // TRASH_MAX_MB); trashDays: TRASH_DAYS; syncOld: SYNC_OLD.
  constructor({ now = 1764000000000, maxChat = 32 * MB, page = 16 * MB, maxProposals = 256 * MB, trashDays = 60, trashMax = 1024 * MB, syncOld = 'auto' } = {}) {
    Object.assign(this, { now, maxChat, page, maxProposals, trashDays, trashMax, syncOld });
    // The folder of the account: index.json, chats/<id>.json, settings.json and projects.json (heads), trash/ ({at,
    // by, rec}) and legacy/ (proposals), each by its name. unreadable: record files that cannot be read.
    this.disk = { index: null, chats: new Map(), docs: {}, trash: new Map(), legacy: new Map(), unreadable: new Set() };
    this.boots = 0; this.log = []; this.writes = []; this.cursors = 0; this.onStep = null;
    this.start();
  }
  start() { this.boots++; this.boot = this.now * 1000 + this.boots; this.met = false; this.seen = 0; this.crash = undefined; }
  restart() { this.start(); }
  tick(ms) { this.now += ms; }
  crashNext(k) { this.crash = Math.max(0, Math.floor(k)); }
  loseFile(id) { this.disk.chats.delete(id); }
  damage(id) { this.disk.unreadable.add(id); }
  backup() { return copy({ index: this.disk.index, chats: [...this.disk.chats], docs: this.disk.docs, trash: [...this.disk.trash], legacy: [...this.disk.legacy] }); }
  restoreBackup(b) {
    const x = copy(b);
    this.disk = { index: x.index, chats: new Map(x.chats), docs: x.docs, trash: new Map(x.trash), legacy: new Map(x.legacy), unreadable: new Set() };
    this.restart();
  }
  index() { return copy(this.disk.index || { chats: {}, deleted: {} }); }
  fp() { const s = this.disk.docs.settings; return R.lockOf(s ? s.data : null).fp; }

  /* ---- accounts.js: change and the repair at the first request ---- */
  change(fn) { this.meet(); return this.step(fn); }
  meet() {
    if (this.met) return;
    const lines = this.step((idx, io) => {
      const files = { chats: {} };
      for (const [id, head] of this.disk.chats) files.chats[id] = this.disk.unreadable.has(id) ? null : head.rev;
      for (const name of WHOLE) if (this.disk.docs[name]) files[name] = this.disk.docs[name].rev;
      const plan = R.repairPlan(idx, files, [...this.disk.trash.keys()], this.now);
      for (const key of Object.keys(idx)) delete idx[key];
      Object.assign(idx, { rev: plan.idx.rev }, plan.idx);
      for (const r of plan.renumbers) io.renumber(r);
      for (const m of plan.moves) io.moveToTrash(m);
      return plan.log;
    });
    this.met = true;
    for (const line of lines) this.log.push('repair: ' + line);
  }
  // One change: fn(idx, io) decides, synchronously, and what it asked for is written in the order of 3.1.
  step(fn) {
    const read = this.disk.index ? copy(this.disk.index) : {}, idx = isObject(read) ? read : {};
    if (!isObject(idx.chats)) idx.chats = {};
    if (!isObject(idx.deleted)) idx.deleted = {};
    const before = JSON.stringify(idx), w = { drops: [], records: [], renumbers: [], moves: [], props: [], removals: [] };
    const io = {
      head: id => (this.disk.unreadable.has(id) ? null : copy(this.disk.chats.get(id)) || null),
      doc: name => copy(this.disk.docs[name]) || null,
      trashed: id => this.trashedHead(id),
      waiting: () => [...this.disk.legacy.keys()].sort().map(pid => this.disk.legacy.get(pid)).map(({ pid, kind, id, sha, size }) => ({ pid, kind, id, sha, size })),
      write: (where, head) => w.records.push([where, copy(head)]),
      renumber: r => w.renumbers.push(r),
      moveToTrash: m => w.moves.push(m),
      writeProposal: p => w.props.push(copy(p)),
      removeProposal: pid => w.removals.push(pid),
      dropTrash: name => w.drops.push(name),
    };
    const answer = fn(idx, io), after = JSON.stringify(idx), d = this.disk;
    const steps = [
      ...w.drops.map(name => () => d.trash.delete(name)),
      ...w.records.map(([where, head]) => () => { if (WHOLE.includes(where)) d.docs[where] = head; else d.chats.set(where.chat, head); this.writes.push([head.rev, this.now]); }),
      ...w.renumbers.map(({ id, rev }) => () => { const h = d.chats.get(id); if (h) { d.chats.set(id, R.renumbered(h, rev)); this.writes.push([rev, this.now]); } }),
      ...w.moves.map(m => () => { const h = d.chats.get(m.id); if (!h) return; if (!m.drop) d.trash.set(m.name, { at: m.at, by: m.by, rec: copy(h) }); d.chats.delete(m.id); }),
      ...w.props.map(p => () => d.legacy.set(p.pid, p)),
      ...w.removals.map(pid => () => d.legacy.delete(pid)),
      ...(after !== before ? [() => { d.index = JSON.parse(after); }] : []),
    ];
    const stop = steps.length ? this.crash : undefined;
    steps.forEach((s, i) => {
      if (i === stop) this.die(`after ${i} of ${steps.length} writes`);
      s(); if (this.onStep) this.onStep(i);
    });
    if (stop !== undefined) this.die('after all its writes, before the answer');
    return answer;
  }
  die(when) { this.restart(); throw new Crash('the API was killed ' + when); }
  // The record a put on a tombstone's revision goes on from: the newest trash/<id>@<rev>.json (storage.js trashedHead).
  trashedHead(id) {
    let best = null, rev = -1;
    for (const [name, entry] of this.disk.trash) { const m = /^(.+)@(\d+)$/.exec(name); if (m && m[1] === id && +m[2] > rev) { rev = +m[2]; best = entry; } }
    return best && isObject(best.rec) ? copy(best.rec) : null;
  }

  /* ---- storage.js: the routes ---- */
  // A served change (storage.js step): under SYNC_OLD=closed it closes the old pages; oldSeen goes with an index write.
  served(fn) {
    return this.change((idx, io) => {
      const rev = idx.rev, p0 = idx.p0, out = fn(idx, io);
      if (out.status !== 200) return out;
      if (this.syncOld === 'closed') idx.p0 = 'closed';
      if ((idx.rev !== rev || idx.p0 !== p0) && this.seen > (finite(idx.oldSeen) ? idx.oldSeen : 0)) idx.oldSeen = this.seen;
      return out;
    });
  }
  oldSeenOf(idx) { return Math.max(this.seen, finite(idx && idx.oldSeen) ? idx.oldSeen : 0); }
  p0Refused(idx) { const how = R.oldRoute(idx, 'p0', this.syncOld); return how.status ? { status: how.status, body: how.body } : null; }
  p1Refused(idx) { const how = R.oldRoute(idx, 'p1', this.syncOld); return how.status ? { status: how.status, body: how.body } : null; }
  hand(now) { if (now > this.cursors) this.cursors = now; return now; }

  // GET /api/sync?pv=1&tab= (3.3): since, ids (a list: those records, whatever since is, always with data), list (the
  // content-free list instead of what changed), legacy (the proposals that wait), legacyAfter.
  pull(tab, { since = 0, ids, list = false, legacy = false, legacyAfter } = {}) {
    this.meet();
    const idx = this.disk.index || {}, no = this.p1Refused(idx);
    if (no) return no;
    const tag = R.writerTag({ label: 'p1', tab }), chats = isObject(idx.chats) ? idx.chats : {}, deleted = isObject(idx.deleted) ? idx.deleted : {};
    const named = ids ? new Set(ids) : null, listOnly = !named && list;
    const wanted = (id, rev) => (named ? named.has(id) : !listOnly && rev > since);
    const asDoc = id => WHOLE.includes(id) && !!named;
    let top = finite(idx.rev) ? idx.rev : 0;
    const seenRev = rev => { if (finite(rev) && rev > top) top = rev; };
    const docs = {};
    for (const name of WHOLE) if (this.disk.docs[name] && finite(this.disk.docs[name].rev)) { docs[name] = this.disk.docs[name]; seenRev(docs[name].rev); }
    const live = Object.entries(chats).sort((x, y) => x[1] - y[1]), tombs = Object.entries(deleted).sort((x, y) => x[1] - y[1]);
    for (const [, rev] of [...live, ...tombs]) seenRev(rev);
    const entries = [];
    for (const [id, rev] of live) if (!asDoc(id) && wanted(id, rev)) entries.push({ kind: 'chat', id, rev, size: this.disk.chats.has(id) ? bytes(this.disk.chats.get(id)) : 0 });
    for (const [id, rev] of tombs) if (!asDoc(id) && wanted(id, rev)) entries.push({ kind: 'tomb', id, rev, size: bytes([id, rev]) });
    for (const name of WHOLE) if (docs[name] && wanted(name, docs[name].rev)) entries.push({ kind: 'doc', id: name, rev: docs[name].rev, size: bytes(docs[name]) });
    entries.sort((x, y) => x.rev - y.rev);
    const page = R.pageOf(entries, this.page), out = { chats: [], deleted: [] };
    for (const e of page.take) {
      if (e.kind === 'tomb') { out.deleted.push([e.id, e.rev]); continue; }
      const head = e.kind === 'doc' ? docs[e.id] : this.disk.unreadable.has(e.id) ? null : this.disk.chats.get(e.id);
      if (!head) continue;      // listed, but its record is gone: the repair of the next start takes it out
      const same = !named && head.by === tag, fields = e.kind === 'doc' ? { rev: e.rev } : { id: e.id, rev: e.rev };
      const item = same ? { ...fields, same: 1 } : { ...fields, k: head.k, hist: copy(head.hist), data: copy(head.data) };
      if (e.kind === 'doc') out[e.id] = item; else out.chats.push(item);
    }
    const waiting = [...this.disk.legacy.keys()].sort(), used = page.take.reduce((n, e) => n + e.size, 0);
    let legacyAnswer = waiting.length;
    if (legacy) {
      const rest = typeof legacyAfter === 'string' && legacyAfter ? waiting.filter(pid => pid > legacyAfter) : waiting, items = [];
      let room = 0, n = 0;
      for (const pid of rest) {
        const p = this.disk.legacy.get(pid), size = Number(p.size) || 0;
        if (room + size > this.page - used && !(!page.take.length && n === 0)) break;
        n++; room += size;
        items.push(copy({ pid, kind: p.kind, id: p.id, by: p.by, at: p.at, k: p.k, ...(p.kind === 'del' ? {} : { data: p.data }) }));
      }
      legacyAnswer = { items, left: rest.length - n };
    }
    const now = named || listOnly ? since : page.more ? page.cursor : top;
    if (!named && !listOnly) this.hand(now);
    const s = this.disk.docs.settings;
    return { status: 200, body: { now, more: page.more, ...(named ? { left: entries.slice(page.take.length).map(e => e.id) } : {}), boot: this.boot, legacy: legacyAnswer,
      oldSeen: this.oldSeenOf(idx), ...out, lock: R.lockOf(s ? s.data : null).fp,
      ...(list ? { list: { chats: live, deleted: tombs, settings: docs.settings ? docs.settings.rev : 0, projects: docs.projects ? docs.projects.rev : 0 } } : {}), maxChat: this.maxChat } };
  }

  // POST /api/batch {pv: 1, tab, put, base, del, done} (3.3, storage.js p1Batch).
  batch(tab, { put = [], base = {}, del = [], done = [] } = {}) {
    const by = R.writerTag({ label: 'p1', tab }), gone = [];
    const out = this.served((idx, io) => {
      const no = this.p1Refused(idx);
      if (no) return no;
      const t = this.now, fp = this.fp(), wrote = new Map(), revs = {}, conflicts = [], refused = [];
      idx.chats = bare(idx.chats); idx.deleted = bare(idx.deleted);
      const baseOf = id => (wrote.has(id) ? wrote.get(id).rev : own(base, id) ? base[id] : undefined);
      const headNow = id => (wrote.has(id) ? wrote.get(id) : io.head(id));
      for (const c of put.map(copy)) {
        const id = c.id, at = baseOf(id) ?? 0, live = idx.chats[id] !== undefined;
        const prev = live ? headNow(id) : at !== 0 && idx.deleted[id] === at ? io.trashed(id) : null;
        const r = R.applyPut(idx, id, at, c, { now: t, by, wid: '', fp, maxChat: this.maxChat, prev });
        if (r.refused) refused.push({ id, why: r.refused });
        else if (r.conflict) conflicts.push(r.conflict);
        else { if (r.head) { io.write({ chat: id }, r.head); wrote.set(id, r.head); } revs[id] = r.rev; }
      }
      for (const id of del) {
        const live = idx.chats[id] !== undefined;
        const r = R.applyDelete(idx, id, baseOf(id), { now: t, by, fp, prev: live ? headNow(id) : null });
        if (r.refused) refused.push({ id, why: r.refused });
        else if (r.conflict) conflicts.push(r.conflict);
        else { revs[id] = r.rev; wrote.delete(id); if (r.trash) { io.moveToTrash({ name: r.trash.name, id, at: r.trash.at, by: r.trash.by }); gone.push(id); } }
      }
      const waiting = new Set(io.waiting().map(p => p.pid));
      for (const pid of new Set(done)) if (waiting.has(pid)) io.removeProposal(pid);
      return { status: 200, body: { revs, conflicts, refused, now: finite(idx.rev) ? idx.rev : 0 } };
    });
    if (out.status === 200) this.hand(out.body.now);
    return out;
  }

  // PUT /api/settings and /api/projects {pv: 1, tab, base, data, lock, force} (3.3, storage.js p1Doc).
  putDoc(tab, name, { base, data, lock, force } = {}) {
    const by = R.writerTag({ label: 'p1', tab });
    return this.served((idx, io) => {
      const no = this.p1Refused(idx);
      if (no) return no;
      const t = this.now, fp = this.fp();
      let change = false;
      if (name === 'settings') {
        const g = R.lockGuardP1(fp, R.lockOf(data).fp, { word: lock, force, oldSeen: this.oldSeenOf(idx), now: t, proposals: R.contentProposals(io.waiting()) });
        if (g.status) return g;
        change = g.change;
      }
      const r = R.applyDoc(io.doc(name), base ?? 0, copy(data), { kind: name, idx, now: t, by, wid: '', fp });
      if (r.conflict) return { status: 409, body: { error: 'conflict', rev: r.conflict.rev } };
      if (r.refused) return { status: 409, body: { error: 'lock', lock: fp } };
      if (r.head) io.write(name, r.head);
      if (change) idx.p0 = 'closed';
      // turning the lock on removes the plain trash entries: those whose record's k is '' (its head's k, or for a
      // record of the version before kOf(data, ''), as storage.js trashK reads it)
      if (change && lock === 'on') for (const [n, e] of this.disk.trash) if ((e.rec && typeof e.rec.k === 'string' ? e.rec.k : R.kOf(e.rec && e.rec.data, '')) === '') io.dropTrash(n);
      return { status: 200, body: { rev: r.rev } };
    });
  }

  /* ---- old pages (3.5): unlabelled requests ---- */
  markSeen() { if (!(this.seen >= this.now)) this.seen = this.now; }
  // the proposals an old page's request brings, weighed by addProposal and written under pids that sort oldest first
  propose(idx, io, items) {
    const list = io.waiting(), heads = (kind, id) => (kind === 'chat' ? io.head(id) : io.doc(kind));
    let full = false, last = list.length ? list[list.length - 1].pid : '';
    for (const item of items) {
      const was = R.addProposal(idx, heads, list, item, this.maxProposals);
      if (was === 'full') full = true;
      if (was !== 'added') continue;
      item.pid = this.nextPid(last); last = item.pid;
      io.writeProposal(item);
    }
    return full;
  }
  nextPid(last) {
    const m = /^(\d{13})-(\d{6})$/.exec(last || ''), at0 = m ? +m[1] : -1, n0 = m ? +m[2] : -1;
    let at = Math.max(Math.floor(this.now), at0), n = at === at0 ? n0 + 1 : 0;
    if (n > 999999) { at += 1; n = 0; }
    return String(at).padStart(13, '0') + '-' + String(n).padStart(6, '0');
  }
  oldPull(since = 0) {
    this.markSeen(); this.meet();
    const no = this.p0Refused(this.disk.index || {});
    return no || { status: 200, body: { now: since, chats: [], deleted: [] } };
  }
  oldBatch({ put = [], del = [] } = {}, by = 'p0:0123456789ab') {
    this.markSeen();
    return this.served((idx, io) => {
      const no = this.p0Refused(idx);
      if (no) return no;
      const t = this.now, fp = put.length ? this.fp() : '';
      for (const c of put) if (!R.envelopeOk(c, fp)) return { status: 401, body: { error: c.enc ? 'lock' : 'plain' } };
      const items = [];
      for (const c of put.map(copy)) { const item = R.proposal({ pid: '', kind: 'chat', id: c.id, by, at: t, fp, data: c }); if (item.size <= this.maxChat) items.push(item); else this.log.push('skipped ' + c.id); }
      for (const id of del) items.push(R.proposal({ pid: '', kind: 'del', id, by, at: t }));
      if (this.propose(idx, io, items)) return { status: 507, body: { error: 'full' } };
      return { status: 200, body: { revs: {}, now: finite(idx.rev) ? idx.rev : 0 } };
    });
  }
  oldDoc(name, data, by = 'p0:0123456789ab') {
    this.markSeen();
    return this.served((idx, io) => {
      const no = this.p0Refused(idx);
      if (no) return no;
      const t = this.now, fp = this.fp();
      if (name === 'settings') { const g = R.lockGuardP0(fp, R.lockOf(data).fp, R.secretsPlain(data)); if (g.status) return g; }
      else if (fp && !(isObject(data) && data.enc && Object.keys(data).every(k => k === 'enc' || k === 'k') && (data.k === undefined || data.k === fp))) return { status: 401, body: { error: 'plain' } };
      if (this.propose(idx, io, [R.proposal({ pid: '', kind: name, by, at: t, fp, data: copy(data) })])) return { status: 507, body: { error: 'full' } };
      const cur = io.doc(name);
      return { status: 200, body: { rev: cur && finite(cur.rev) ? cur.rev : 0 } };
    });
  }

  /* ---- tasks.js: a scheduled task writes its answer (3.6) ---- */
  // edit(chat) changes the chat (or a new one when there is none) in place. Under a lock nothing is written; a sealed
  // chat is left as it is. Gives the revision written, or null.
  task(id, edit, taskId = 't1') {
    return this.change((idx, io) => {
      if (this.fp() !== '') return null;
      const rec = io.head(id), kept = rec ? rec.data : null;
      if (kept && kept.enc) return null;
      const chat = kept || { id, title: 'Task', pinned: false, createdAt: this.now, messages: [] };
      edit(chat);
      const old = own(idx.chats, id) ? idx.chats[id] : rec && finite(rec.rev) ? rec.rev : own(idx.deleted, id) ? idx.deleted[id] : 0;
      const rev = R.nextRev(idx, this.now), prev = rec || {};
      io.write({ chat: id }, R.headOf(old ? { rev: old, wid: prev.wid, hist: prev.hist, shas: prev.shas } : null, chat, { rev, by: R.writerTag({ task: taskId }), wid: '', now: this.now, fp: '' }));
      idx.chats[id] = rev; delete idx.deleted[id];
      return rev;
    });
  }

  /* ---- trash.js: the clean-up of the trash (3.4) ---- */
  // What trashDue makes due goes for good, in one change of the account; the tombstones stay. Gives the names removed.
  cleanUp() {
    const entries = [...this.disk.trash].map(([tid, e]) => ({ tid, at: e.at, size: bytes(e) }));
    const due = R.trashDue(entries, this.now, this.trashDays, this.trashMax);
    if (!due.length) return [];
    this.change((idx, io) => { for (const tid of due) io.dropTrash(tid); });
    return due;
  }
}
