// Design A's server (../a/model.mjs Server) as its devices call it, with every decision made by the rules of
// api/lib/sync-rules.js (./rules-server.mjs) instead of the prototype's own: SYNC-DESIGN 9.5. This file only
// translates between the prototype's wire and the routes of Release 1 (3.3), the way the page of Release 1 asks:
//   sync({since, dev})         a labelled pull of tab dev, page after page while more (5.12: the page pulls while more);
//                              a tab's own write comes as {id, rev, same: 1}; tombstones as {id, rev}; the settings as
//                              {rev, by, data}, by the tab that wrote them (a tab's own write: the head's data, which the
//                              page holds already); count and digest of what the index lists, as design A's devices check
//   sync({ids}), sync({index}) ids= and list=1
//   batch({put, del, dev})     a labelled batch, each chat on its base; a conflict comes back as the record the page then
//                              fetches by ids= ({id, rev, data}), {id, rev, deleted: true} for a tombstone, or
//                              {id, rev: 0, missing: true} for a chat the server does not have
//   putBlob(name, {base, data, dev})   PUT /api/settings on its base; a conflict with the record as it is (the page
//                              fetches it by ids=settings)
//   task(id, texts, at)        a scheduled task writes its question and its answer (3.6)
// and shows what design A's tests read of its server (files, idx, blobs, rev), from the account's folder.
// Where the specification and the prototype differ, the specification decides (the tests that see it say so).
import { RulesServer } from './rules-server.mjs';
import * as A from '../a/rules.mjs';

const copy = x => (x === undefined ? undefined : JSON.parse(JSON.stringify(x)));
const ok = r => { if (r.status !== 200) throw new Error(`${r.status} ${JSON.stringify(r.body)}`); return r.body; };
const tabOf = dev => (dev ? String(dev) : 'none');

export class Server {
  constructor(opts = {}) { this.core = new RulesServer(opts); }
  get rev() { return this.core.index().rev || 0; }
  get idx() {
    const i = this.core.index(), by = {};
    for (const [id, h] of this.core.disk.chats) by[id] = String(h.by).replace(/^p1:/, '');
    return { chats: { ...i.chats }, deleted: { ...i.deleted }, by };
  }
  get files() {
    const out = {}, i = this.core.index();
    for (const id of Object.keys(i.chats)) { const h = this.core.disk.chats.get(id); if (h) out[id] = { id, rev: h.rev, data: copy(h.data) }; }
    return out;
  }
  get blobs() {
    const out = {};
    for (const name of ['settings', 'projects']) { const h = this.core.disk.docs[name]; if (h) out[name] = { rev: h.rev, by: String(h.by).replace(/^p1:/, ''), data: copy(h.data) }; }
    return out;
  }
  get trash() { return [...this.core.disk.trash.values()].map(e => ({ id: e.rec.data && e.rec.data.id, rev: e.rec.rev, data: copy(e.rec.data) })); }
  get log() { return this.core.log; }
  get boot() { return this.core.boot; }

  // a record of a pull as design A's devices take it
  rec(c) { return c.same ? { id: c.id, rev: c.rev, same: 1 } : { id: c.id, rev: c.rev, data: c.data }; }
  // ids= while some did not fit (left), as the page asks again with left
  fetch(tab, ids) {
    const chats = [], deleted = [], found = new Set();
    let want = [...ids];
    for (let i = 0; want.length && i < 1000; i++) {
      const b = ok(this.core.pull(tab, { ids: want }));
      for (const c of b.chats) { chats.push(this.rec(c)); found.add(c.id); }
      for (const [id, rev] of b.deleted) { deleted.push({ id, rev }); found.add(id); }
      if (b.settings) found.add('settings');
      if (!b.more) break;
      want = b.left;
    }
    return { chats, deleted, missing: ids.filter(id => !found.has(id)) };
  }
  sync({ since = 0, dev, ids, index } = {}) {
    const tab = tabOf(dev);
    if (index) {
      const list = ok(this.core.pull(tab, { list: true })).list;
      return { chats: Object.fromEntries(list.chats), deleted: Object.fromEntries(list.deleted) };
    }
    if (ids) { const f = this.fetch(tab, ids), out = { chats: f.chats, deleted: f.deleted }; if (f.missing.length) out.missing = f.missing; return out; }
    const out = { now: since, chats: [], deleted: [] };
    let cursor = since;
    for (let i = 0; i < 100000; i++) {
      const b = ok(this.core.pull(tab, { since: cursor }));
      for (const c of b.chats) out.chats.push(this.rec(c));
      for (const [id, rev] of b.deleted) out.deleted.push({ id, rev });
      for (const name of ['settings', 'projects']) {
        const d = b[name]; if (!d) continue;
        const h = this.core.disk.docs[name];
        out[name] = d.same ? { rev: d.rev, by: tab, data: copy(h.data) } : { rev: d.rev, by: String(h.by).replace(/^p1:/, ''), data: d.data };
      }
      out.now = b.now;
      if (!b.more) break;
      if (!(b.now > cursor)) throw new Error('a page of the pull did not move its cursor on');
      cursor = b.now;
    }
    Object.assign(out, A.digest(Object.values(this.core.index().chats)));
    return out;
  }
  batch({ put = [], del = [], dev } = {}) {
    const tab = tabOf(dev), base = {};
    for (const p of put) base[p.id] = p.base;
    for (const d of del) base[d.id] = d.base;
    const b = ok(this.core.batch(tab, { put: put.map(p => p.data), base, del: del.map(d => d.id) }));
    const conflicts = [], live = b.conflicts.filter(c => !c.gone && c.rev).map(c => c.id), got = live.length ? this.fetch(tab, live) : { chats: [] };
    for (const c of b.conflicts) {
      if (c.gone) conflicts.push({ id: c.id, rev: c.rev, deleted: true });
      else if (!c.rev) conflicts.push({ id: c.id, rev: 0, missing: true });
      else { const rec = got.chats.find(x => x.id === c.id); if (rec) conflicts.push(rec); }
    }
    return { now: b.now, done: { ...b.revs }, conflicts };
  }
  task(id, texts, at) {
    if (this.core.index().chats[id] === undefined) return false;
    return this.core.task(id, data => {
      data.messages = [...(data.messages || []), { role: 'user', text: texts[0], task: 't1' }, { role: 'assistant', text: texts[1], task: 't1' }];
      data.updatedAt = at; data.unread = true;
    }) !== null;
  }
  putBlob(name, { base, data, dev } = {}) {
    const r = this.core.putDoc(tabOf(dev), name, { base, data });
    if (r.status === 200) return { status: 200, rev: r.body.rev };
    const h = this.core.disk.docs[name];
    return { status: 409, rev: h ? h.rev : 0, by: h ? String(h.by).replace(/^p1:/, '') : '', data: h ? copy(h.data) : undefined };
  }
}
