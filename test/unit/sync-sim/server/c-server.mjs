// Design C's server (../c/server.mjs) as its devices call it, with every decision made by the rules of
// api/lib/sync-rules.js (./rules-server.mjs) instead of the prototype's own: SYNC-DESIGN 9.5. This file only
// translates between design C's wire (its v2 routes, a lock record with a generation, the old routes) and the routes of
// Release 1 (3.3, 3.5), the way the page of Release 1 asks:
//   pull(since)       what changed after since, from the content-free list (list=1), with the account's revision as
//                     the cursor, and the lock as design C's record. Release 1 has no `reset`: a page that sees a new
//                     boot runs its start check (5.12 p1Start), which startCheck() below does on a design C device
//   fetch({ids, settings, projects})   ids= (the page asks again with left), a chat the server does not have or holds
//                     a tombstone of as gone
//   push({lock, chats, del, settings, projects})   PUT /api/settings and /api/projects on their bases, then one
//                     labelled batch; the lock the device believes in (the generation it sends) is the lock its settings
//                     carry, so a device that missed a lock change gets 409 lock from the settings, or a refusal of its
//                     chats, either of which design C's device hears as its 409 lock
//   setLock(gen, lock)   PUT /api/settings with the word that names the change from the lock the device believes in
//                     (on, off, change) and its settings in the form the new lock asks for (their secrets sealed in the
//                     vault, or opened); the generation stands for the base of that save: a device that missed a lock
//                     change is refused, as the word or the base refuses it on Release 1
//   legacyList(), legacyDone(ns)   the proposals with content (legacy=1), and a batch that names them done; a delete
//                     of an old page waits for the person (5.4), which design C's device does not ask: it is not listed
//   oldSync(), oldPut(name, data), oldBatch({put, del})   today's page, unlabelled (3.5)
//   task(id, text)    a scheduled task writes its question and its answer (3.6)
// and shows what design C's tests read of its server (idx, files, trash, blobs, lock, legacy, clock).

// The start check of the page of Release 1 after a new boot (5.12 p1Start, its first row), on a design C device: a chat
// whose revision here is above the one the server's list holds, or that the list does not hold at all, counts as
// changed here, on the list's revision (0 when it is not there), and the whole list is read again (cursor 0). The server
// went back (a backup put back): what it lost goes up again on the revisions it has.
export function startCheck(server, device) {
  const list = ok(server.core.pull(TAB, { list: true })).list, live = Object.fromEntries(list.chats), dead = Object.fromEntries(list.deleted);
  const ops = [];
  for (const [id, r] of device.store.chats) {
    const there = live[id] ?? dead[id];
    if (r.rev && (there === undefined || there < r.rev)) ops.push({ op: 'rebase', id, rev: there ?? 0 });
  }
  return device.store.apply(ops, { cursor: 0 });
}
import { RulesServer } from './rules-server.mjs';

const TAB = 'c-devices';      // design C's devices send no id; they share one tab (no rule of theirs reads `same`)
const SECRET = ['keys', 'localKey', 'connectors', 'memory', 'aside'];
const copy = x => (x === undefined ? undefined : JSON.parse(JSON.stringify(x)));
const ok = r => { if (r.status !== 200) throw new Error(`${r.status} ${JSON.stringify(r.body)}`); return r.body; };
// design C's sealing (../c/device.mjs): a tag of the key and base64, enough to see that nothing plain goes up
const seal = (x, kid) => ({ enc: 'E:' + kid + ':' + Buffer.from(JSON.stringify(x)).toString('base64') });
const unseal = x => JSON.parse(Buffer.from(x.enc.split(':')[2], 'base64').toString());
const withoutLock = d => { if (!d || typeof d !== 'object' || Array.isArray(d)) return d; const { lock: _lock, ...rest } = d; return rest; };

export class Server {
  constructor({ maxChat = 32 << 20 } = {}) {
    this.core = new RulesServer({ maxChat });
    this.maxChat = maxChat;
    this.gens = [{ state: 'off' }]; this.gen = 0;      // design C's lock record, one per generation
  }
  get clock() { return this.core.now; }
  set clock(t) { this.core.now = t; }
  get idx() { const i = this.core.index(); return { rev: i.rev || 0, chats: { ...i.chats }, deleted: { ...i.deleted } }; }
  get files() {
    const out = new Map(), i = this.core.index();
    for (const id of Object.keys(i.chats)) { const h = this.core.disk.chats.get(id); if (h) out.set(id, { rev: h.rev, data: copy(h.data) }); }
    return out;
  }
  get trash() { return new Map([...this.core.disk.trash].map(([name, e]) => [name, { id: e.rec.data && e.rec.data.id, at: e.at, rev: e.rec.rev, data: copy(e.rec.data) }])); }
  get blobs() {
    const out = {};
    for (const name of ['settings', 'projects']) { const h = this.core.disk.docs[name]; if (h) out[name] = { rev: h.rev, data: withoutLock(copy(h.data)) }; }
    return out;
  }
  get lock() { return { gen: this.gen, ...copy(this.gens[this.gen]) }; }
  get legacy() { return [...this.core.disk.legacy.keys()].sort().map(pid => copy(this.core.disk.legacy.get(pid))); }
  log() { return this.core.log; }

  // The lock a generation stands for, as the settings carry it ({salt, check}), or none.
  lockOf(gen) { const l = this.gens[gen]; return l && l.state === 'on' ? { salt: l.kid, check: l.check } : null; }
  pull(since = 0) {
    const b = ok(this.core.pull(TAB, { list: true })), cursor = this.core.index().rev || 0;
    const changes = [...b.list.chats.filter(([, rev]) => rev > since).map(([id, rev]) => [id, rev, 0]), ...b.list.deleted.filter(([, rev]) => rev > since).map(([id, rev]) => [id, rev, 1])].sort((x, y) => x[1] - y[1]);
    this.core.hand(cursor);
    return { v: 2, cursor, changes, lock: this.lock, legacy: this.legacyList().length, settings: b.list.settings, projects: b.list.projects };
  }
  fetch({ ids = [], settings, projects } = {}) {
    const out = { chats: [], gone: [] }, found = new Set();
    let want = [...ids, ...(settings ? ['settings'] : []), ...(projects ? ['projects'] : [])];
    for (let i = 0; want.length && i < 1000; i++) {
      const b = ok(this.core.pull(TAB, { ids: want }));
      for (const c of b.chats) { out.chats.push({ id: c.id, rev: c.rev, data: c.data }); found.add(c.id); }
      for (const [id, rev] of b.deleted) { out.gone.push([id, rev]); found.add(id); }
      for (const name of ['settings', 'projects']) if (b[name]) out[name] = { rev: b[name].rev, data: withoutLock(b[name].data) };
      if (!b.more) break;
      want = b.left;
    }
    for (const id of ids) if (!found.has(id)) out.gone.push([id, 0]);
    return out;
  }
  push({ lock = 0, chats = [], del = [], settings, projects } = {}) {
    const stale = () => ({ status: 409, error: 'lock', lock: this.lock }), out = { status: 200, revs: {}, conflicts: [], refused: [] };
    const believed = this.lockOf(lock);
    for (const [name, req] of [['settings', settings], ['projects', projects]]) {
      if (!req) continue;
      const data = name === 'settings' ? { ...withoutLock(req.data), ...(believed ? { lock: believed } : {}) } : req.data;
      const r = this.core.putDoc(TAB, name, { base: req.base, data });
      if (r.status === 200) out[name] = { rev: r.body.rev };
      else if (r.body.error === 'conflict') out[name] = { conflict: r.body.rev };
      else if (lock !== this.gen) return stale();
      else out[name] = { refused: 'lock' };
    }
    const base = {};
    for (const c of chats) base[c.id] = c.base;
    for (const d of del) base[d.id] = d.base;
    const b = ok(this.core.batch(TAB, { put: chats.map(c => c.data), base, del: del.map(d => d.id) }));
    if (lock !== this.gen && b.refused.some(r => r.why === 'lock')) return stale();
    Object.assign(out.revs, b.revs);
    out.conflicts = b.conflicts.map(c => c.id); out.refused = b.refused;
    return out;
  }
  setLock(base, lock) {
    if (base !== this.gen) return { status: 409, lock: this.lock };
    const cur = this.gens[this.gen], word = lock.state === 'on' ? (cur.state === 'on' ? 'change' : 'on') : 'off';
    const h = this.core.disk.docs.settings, stored = withoutLock(h ? copy(h.data) : {});
    const plain = stored.vault ? (() => { const { vault, ...pub } = stored; return { ...pub, ...unseal(vault) }; })() : stored;
    let data = plain;
    if (lock.state === 'on') {
      const pub = {}, sec = {};
      for (const [key, v] of Object.entries(plain)) (SECRET.includes(key) ? sec : pub)[key] = v;
      data = { ...pub, vault: seal(sec, lock.kid), lock: { salt: lock.kid, check: lock.check } };
    }
    const r = this.core.putDoc(TAB, 'settings', { base: h ? h.rev : 0, data, lock: word });
    if (r.status !== 200) return { status: 409, lock: this.lock };
    this.gens.push(copy(lock)); this.gen = this.gens.length - 1;
    return { status: 200, gen: this.gen };
  }
  legacyList() { return this.legacy.filter(p => p.kind !== 'del').map(p => ({ n: p.pid, kind: p.kind, id: p.id, data: p.data })); }
  legacyDone(ns) { ok(this.core.batch(TAB, { done: ns })); }
  restore(key) {
    const e = this.core.disk.trash.get(key), d = e && this.core.index().deleted[e.rec.data.id];
    if (!e || d === undefined) return false;
    return !!ok(this.core.batch(TAB, { put: [e.rec.data], base: { [e.rec.data.id]: d } })).revs[e.rec.data.id];
  }
  oldSync() { return { status: this.core.oldPull(0).status }; }
  oldPut(name, data) { const r = this.core.oldDoc(name, data); return { status: r.status, ...(r.status === 200 ? { rev: r.body.rev } : {}) }; }
  oldBatch({ put = [], del = [] } = {}) { const r = this.core.oldBatch({ put, del }); return { status: r.status, ...(r.status === 200 ? r.body : {}) }; }
  task(id, text) {
    return this.core.task(id, chat => {
      chat.messages.push({ role: 'user', content: [{ type: 'text', text: 'task: ' + text }], task: 't1' }, { role: 'assistant', content: [{ type: 'text', text: 'result: ' + text }], task: 't1' });
      chat.unread = true;
    }) !== null;
  }
  // The folder as it is, and put back with the API stopped (README: a restore), which starts it again.
  backup() { return this.core.backup(); }
  restoreBackup(b) { this.core.restoreBackup(b); }
}
