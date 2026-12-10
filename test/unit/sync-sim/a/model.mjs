// PROTOTYPE of design A, not the product's rules. Copied unchanged (but for this comment) from the design work,
// sync-design/work-A/proto/model.mjs, where it tried design A before SYNC-DESIGN.md was final. SYNC-DESIGN 9.5 brings
// test/unit/sync-sim in line with the specification in later steps (the page's rules in step 2, the real engine in
// step 4); until then this shows what design A did, holes included (../probes says which).
// A model of the server (protocol v2) and of a device that follows the rules of design A. Used by sim.mjs.
import * as R from './rules.mjs';
const clone = v => v === undefined ? undefined : JSON.parse(JSON.stringify(v));

export class Server {
  constructor() { this.rev = 0; this.idx = { chats: {}, deleted: {}, by: {} }; this.files = {}; this.blobs = {}; this.trash = []; this.log = []; }
  next() { return ++this.rev; }
  sync({ since = 0, dev, ids, index }) {
    if (index) return clone({ chats: this.idx.chats, deleted: this.idx.deleted });
    const out = { now: this.next(), chats: [], deleted: [] };
    if (ids) { for (const id of ids) { if (this.idx.chats[id]) out.chats.push(clone(this.files[id])); else if (this.idx.deleted[id]) out.deleted.push({ id, rev: this.idx.deleted[id] }); else (out.missing = out.missing || []).push(id); } delete out.now; return out; }
    for (const name of ['settings', 'projects']) { const b = this.blobs[name]; if (b && b.rev > since) out[name] = clone({ rev: b.rev, by: b.by, data: b.data }); }
    for (const [id, rev] of Object.entries(this.idx.chats)) if (rev > since) out.chats.push(this.idx.by[id] === dev ? { id, rev, same: true } : clone(this.files[id]));
    for (const [id, rev] of Object.entries(this.idx.deleted)) if (rev > since) out.deleted.push({ id, rev });
    Object.assign(out, R.digest(Object.values(this.idx.chats)));
    return out;
  }
  batch({ put = [], del = [], dev }) {
    const done = {}, conflicts = [];
    for (const { id, base, data } of put) {
      const cur = this.idx.chats[id], tomb = this.idx.deleted[id];
      if (cur ? base !== cur : tomb ? base !== tomb : !!base) { conflicts.push(cur ? clone(this.files[id]) : tomb ? { id, rev: tomb, deleted: true } : { id, rev: 0, missing: true }); continue; }
      const rev = this.next(); this.files[id] = { id, rev, data: clone(data) }; this.idx.chats[id] = rev; this.idx.by[id] = dev; delete this.idx.deleted[id]; done[id] = rev;
    }
    for (const { id, base } of del) {
      const cur = this.idx.chats[id];
      if (!cur) { done[id] = this.idx.deleted[id] || 0; continue; }
      if (base !== cur) { conflicts.push(clone(this.files[id])); continue; }
      const rev = this.next(); this.trash.push(this.files[id]); delete this.files[id]; delete this.idx.chats[id]; delete this.idx.by[id]; this.idx.deleted[id] = rev; done[id] = rev; this.log.push(['del', id, dev]);
    }
    return { now: this.rev, done, conflicts };
  }
  // A scheduled task adds its question and its answer to a chat. The server reads and writes the record in one step,
  // so it needs no base; the writer is "server", so every device gets the record.
  task(id, texts, at) {
    if (!this.idx.chats[id]) return false;
    const data = clone(this.files[id].data);
    data.messages = [...data.messages, { role: 'user', text: texts[0], task: 't1' }, { role: 'assistant', text: texts[1], task: 't1' }];
    data.updatedAt = at; data.unread = true;
    const rev = this.next(); this.files[id] = { id, rev, data }; this.idx.chats[id] = rev; this.idx.by[id] = 'server';
    return true;
  }
  putBlob(name, { base, data, dev }) {
    const cur = this.blobs[name];
    if ((cur ? cur.rev : 0) !== base) return { status: 409, rev: cur.rev, by: cur.by, data: clone(cur.data) };
    const rev = this.next(); this.blobs[name] = { rev, by: dev, data: clone(data) };
    return { status: 200, rev };
  }
}

let uidN = 0;
export const uid = () => 'id' + (++uidN).toString(36).padStart(4, '0');
export class Device {
  constructor(name, server) { this.name = name; this.server = server; this.online = true; this.loseAck = () => false; this.busy = new Set(); this.notices = [];
    this.st = { dev: name, since: 0, del: {}, chats: [], S: { effort: 'medium', system: '', skills: [], spend: { days: {} }, memory: { on: true, items: [] } }, base: null };
    this.stored = clone(this.st); this.history = [clone(this.st)]; }
  // What a page start does: memory is what was last stored.
  reload(snapshot) { this.st = clone(snapshot || this.stored); this.stored = clone(this.st); this.busy.clear(); }
  // small: the browser's storage is nearly full, so chats that are on the server unchanged are left out of the stored copy.
  save() { this.stored = clone(this.st); if (this.small) { const keep = this.small(); this.stored.chats = this.stored.chats.filter(c => R.isDirty(c) || c._behind || keep()); this.stored.partial = true; } this.history.push(this.stored); }
  chat(id) { return this.st.chats.find(c => c.id === id); }
  call(fn) { if (!this.online) throw new Error('offline'); const r = fn(); if (this.loseAck()) throw new Error('answer lost'); return clone(r); }
  take(local, rec) { for (const k of Object.keys(local)) delete local[k]; Object.assign(local, clone(rec.data), { _rev: rec.rev, _f: R.fieldSigs(rec.data) }); }
  // One record of the server against this device's copy.
  apply(rec, ignoreBusy) {
    const st = this.st, local = this.chat(rec.id);
    if (rec.same) { if (local && local._rev === rec.rev) return; const r = this.call(() => this.server.sync({ ids: [rec.id] })); for (const x of r.chats) this.apply(x, ignoreBusy); for (const d of r.deleted) this.tomb(d); return; }
    const act = R.chatPullAction(local, rec, { busy: !ignoreBusy && this.busy.has(rec.id), del: st.del[rec.id] });
    if (act === 'adopt') { local._rev = rec.rev; local._f = local._sent; delete local._sent; }
    else if (act === 'redelete') st.del[rec.id] = { base: rec.rev };
    else if (act === 'add' || act === 'undelete') { delete st.del[rec.id]; st.chats.push({ ...clone(rec.data), _rev: rec.rev, _f: R.fieldSigs(rec.data) }); if (act === 'undelete') this.notices.push('kept: changed elsewhere after the delete here'); }
    else if (act === 'take') this.take(local, rec);
    else if (act === 'defer') local._behind = rec.rev;
    else if (act === 'merge') {
      const L = R.wire(local), m = R.mergeChat3(L, rec.data, R.baseOf(local));
      if (m.fork) {
        // The server's version keeps the id; this device's version becomes a chat of its own.
        const copy = { ...L, id: R.forkId(rec.id, L), title: (L.title || 'Chat') + ' (other version)', conflictOf: rec.id };
        if (!this.chat(copy.id)) st.chats.push(copy);
        this.take(local, rec); this.notices.push('both versions kept: ' + rec.id);
      } else {
        for (const k of Object.keys(local)) delete local[k];
        Object.assign(local, clone(m.chat), { _rev: rec.rev, _f: R.fieldSigs(rec.data) });       // dirty when it differs from the server's
      }
    }
  }
  tomb({ id, rev }) {
    const st = this.st, local = this.chat(id);
    if (st.del[id] !== undefined) delete st.del[id];
    const act = R.tombstoneAction(local, { busy: this.busy.has(id) });
    if (act === 'remove') st.chats.splice(st.chats.indexOf(local), 1);
    else if (act === 'resurrect') { local._rev = rev; local._send = 'back'; delete local._behind; this.notices.push('kept: deleted elsewhere, changed here'); }
  }
  pull() {
    const st = this.st, r = this.call(() => this.server.sync({ since: st.since, dev: st.dev }));
    if (r.settings && !(st.base && st.base.rev === r.settings.rev)) {
      const rec = r.settings;
      if (st.sent && rec.by === st.dev && R.sig(rec.data) === st.sent) { st.base = { rev: rec.rev, data: rec.data }; st.sent = null; }     // this device's own upload, whose answer got lost
      else {
      st.S = R.mergeSettings(st.base && st.base.data, st.S, rec.data, () => uid(), !st.base); st.base = { rev: rec.rev, data: rec.data }; st.sent = null; }
    }
    for (const rec of r.chats) this.apply(rec);
    for (const d of r.deleted) this.tomb(d);
    st.since = r.now;
    const late = st.chats.filter(c => c._behind && !this.busy.has(c.id)).map(c => c.id);
    if (late.length) { const x = this.call(() => this.server.sync({ ids: late })); for (const rec of x.chats) { delete this.chat(rec.id)._behind; this.apply(rec, true); } for (const d of x.deleted) this.tomb(d); }
    // An upload whose answer never came is settled now: had it arrived, its record would have been in this answer.
    for (const c of st.chats) if (c._sent && !c._behind) delete c._sent;
    for (const d of Object.values(st.del)) delete d.sent;
    st.sent = null;
    // A stored copy that left chats out: ask the server for its list and fetch what is missing here.
    if (st.partial) {
      const idx = this.call(() => this.server.sync({ index: true })), mine = Object.fromEntries(st.chats.filter(c => c._rev).map(c => [c.id, c._behind || c._rev]));
      const todo = R.reconcile(mine, idx);
      if (todo.fetch.length) { const x = this.call(() => this.server.sync({ ids: todo.fetch })); for (const rec of x.chats) this.apply(rec); for (const d of x.deleted) this.tomb(d); }
      for (const id of todo.gone) this.tomb({ id, rev: idx.deleted[id] });
      for (const id of todo.reupload) { const c = this.chat(id); c._rev = 0; delete c._f; }
      delete st.partial;
    }
    // Does this device hold what the server lists? (only when nothing is held back)
    this.verified = !st.chats.some(c => c._behind) && R.eq(R.digest([...st.chats.filter(c => c._rev).map(c => c._rev), ...Object.values(st.del).filter(d => d.base).map(d => d.base)]), { count: r.count, digest: r.digest });
  }
  push() {
    const st = this.st;
    // Nothing is uploaded while the fate of an earlier upload is not known: the pull tells.
    if (st.sent || st.chats.some(c => c._sent) || Object.values(st.del).some(d => d.sent)) this.pull();
    for (let i = 0; i < 4; i++) {
      const mine = R.syncedView(st.S);
      if (st.base && R.eq(mine, R.syncedView(st.base.data))) break;
      st.sent = R.sig(mine);
      const r = this.call(() => this.server.putBlob('settings', { base: st.base ? st.base.rev : 0, data: mine, dev: st.dev }));
      st.sent = null;                                            // answered: applied (200) or refused (409), either way its fate is known
      if (r.status === 200) { st.base = { rev: r.rev, data: mine }; st.sent = null; break; }
      st.S = R.mergeSettings(st.base && st.base.data, st.S, r.data, () => uid(), !st.base); st.base = { rev: r.rev, data: r.data }; st.sent = null;
    }
    for (let i = 0; i < 4; i++) {
      const plan = R.planPush(st.chats, st.del, { busy: id => this.busy.has(id) });
      if (!plan.put.length && !plan.del.length) break;
      for (const p of plan.put) this.chat(p.id)._sent = p.sigs;
      const r = this.call(() => this.server.batch({ put: plan.put.map(({ id, base, data }) => ({ id, base, data })), del: plan.del, dev: st.dev }));
      for (const p of plan.put) if (!r.done[p.id]) { const c = this.chat(p.id); if (c) delete c._sent; }      // refused: it did not arrive
      for (const p of plan.put) if (r.done[p.id]) { const c = this.chat(p.id); if (c) { c._rev = r.done[p.id]; c._f = p.sigs; delete c._send; delete c._sent; } else if (st.del[p.id]) st.del[p.id] = { base: r.done[p.id] }; }
      for (const d of plan.del) if (d.id in r.done) delete st.del[d.id];
      for (const c of r.conflicts) {
        if (c.deleted) this.tomb(c);
        else if (c.missing) { const l = this.chat(c.id); if (l) { l._rev = 0; delete l._f; } }
        else this.apply(c, true);
      }
    }
  }
  // The first start of the new page with the storage of the old page: chats without revisions, and the old notes
  // (notes.sig: per chat the signature of the version the old page last synced). Nothing is deleted because it is missing here.
  importLegacy(chats, notes) {
    const st = this.st; st.chats = clone(chats); st.since = 0; st.del = {};
    const r = this.call(() => this.server.sync({ since: 0, dev: '' }));
    for (const rec of r.chats) {
      const local = this.chat(rec.id);
      if (local) {
        const b = R.legacyBase(R.wire(local), rec.data, notes.sig[rec.id]);
        if (b === 'same' || b === 'server') { local._rev = rec.rev; local._f = R.fieldSigs(rec.data); continue; }
        if (b === 'local') local._f = R.fieldSigs(local);
      }
      this.apply(rec);
    }
    for (const d of r.deleted) {
      const local = this.chat(d.id); if (!local) continue;
      if (notes.sig[d.id] && R.legacyHash(JSON.stringify(R.wire(local))) === notes.sig[d.id]) st.chats.splice(st.chats.indexOf(local), 1);
      else { local._rev = d.rev; local._send = 'back'; }
    }
    st.since = r.now; this.push(); this.save();
  }
  round() { try { this.pull(); this.push(); return true; } catch (e) { return false; } finally { this.save(); } }
  // The page also uploads without asking first what changed elsewhere (a moment after every change).
  only(what) { try { this[what](); return true; } catch (e) { return false; } finally { this.save(); } }
  unsent() { const p = R.planPush(this.st.chats, this.st.del, {}); return p.put.length + p.del.length + (this.st.base && R.eq(R.syncedView(this.st.S), R.syncedView(this.st.base.data)) ? 0 : 1); }
}

// Two tabs of one browser: one device id and one storage (disk), each tab with its own memory. Every tab writes the
// whole snapshot, and next to it a record of its own with what it has not sent.
export class Disk { constructor() { this.snap = null; this.rescue = {}; } }
export class Tab extends Device {
  constructor(tab, dev, server, disk) { super(dev, server); this.name = tab; this.tab = tab; this.disk = disk; if (disk.snap) this.st = clone(disk.snap); else disk.snap = clone(this.st); }
  save(full = true) { if (full) { this.disk.snap = clone(this.st); this.disk.by = this.tab; } const mine = R.unsentOf(this.st); if (mine) this.disk.rescue[this.tab] = clone(mine); else delete this.disk.rescue[this.tab]; }
  // A page start: the snapshot as it was written last, by whichever tab.
  reload() { this.st = clone(this.disk.snap); this.busy.clear(); this.takeOver(this.disk.by); }
  // The records of other tabs are folded in, stored as this tab's own, and only then removed. A tab that is still
  // open writes its record again at its next change. Done at a page start, and in a round for records that are old.
  takeOver(writer) {                                                      // writer: at a page start, the tab that wrote the snapshot
    const done = [];
    const tabs = Object.keys(this.disk.rescue).filter(t => t !== this.tab).sort((a, b) => (b === writer) - (a === writer));   // the writer's record first: it belongs to the snapshot
    for (const tab of tabs) if (R.foldRescue(this.st, clone(this.disk.rescue[tab]), () => uid(), this.busy, tab === writer)) done.push(tab);
    this.save(); for (const tab of done) delete this.disk.rescue[tab];
  }
}
