// PROTOTYPE of design C, not the product's rules. Copied unchanged (but for this comment) from the design work,
// sync-design/work-C/proto/store.mjs, where it tried design C before SYNC-DESIGN.md was final. SYNC-DESIGN 9.5 brings it
// in line with the specification in later steps: Q rules instead of stubs, wid and hist, asides, restore; until then
// this shows what design C did, holes included (../probes says which).
// The store of one device as design-C.md describes it, kept in memory: the kind the tests use. One call of
// apply() is one step: all of it is stored or none of it, and the sync notes go in the same step as what they
// describe. It can be told to run out of room (quota) or to fail (failNext), to try what the rest does then.
const clone = x => x === undefined ? undefined : JSON.parse(JSON.stringify(x));
const sizeOf = x => JSON.stringify(x).length;

export class MemStore {
  constructor({ quota = Infinity } = {}) {
    this.chats = new Map();     // id -> { id, rev, dirty?, seq, k, size, body }
    this.bases = new Map();     // id -> { k, body }: the chat as the server had it, kept only while the chat is dirty
    this.tombs = new Map();     // id -> { id, base, at }: deleted here by the person, not yet on the server
    this.docs = new Map();      // 'settings' | 'projects' | 'settings.base' | 'projects.base' | 'device'
    this.notes = { cursor: 0, fetch: {}, refused: {}, lock: { gen: 0, state: 'off' } };
    this.quota = quota; this.failNext = 0; this.steps = 0;
  }
  bytes(s = this) { let n = sizeOf(s.notes); for (const m of [s.chats, s.bases, s.tombs, s.docs]) for (const v of m.values()) n += sizeOf(v); return n; }
  marks() { const o = {}; for (const [id, r] of this.chats) o[id] = { rev: r.rev, dirty: r.dirty, seq: r.seq, size: r.size, sealedWith: r.k, stub: r.stub }; return o; }
  tombMap() { return Object.fromEntries(this.tombs); }
  docMarks() { const o = {}; for (const n of ['settings', 'projects']) { const d = this.docs.get(n); if (d) o[n] = { rev: d.rev, dirty: d.dirty, seq: d.seq }; } return o; }

  copy() { const s = new MemStore(); for (const k of ['chats', 'bases', 'tombs', 'docs']) s[k] = new Map(this[k]); s.notes = clone(this.notes); return s; }

  apply(ops, notesPatch) {
    if (this.failNext > 0) { this.failNext--; return { ok: false, reason: 'error' }; }
    const over = s => this.bytes(s) > this.quota && this.bytes(s) > this.bytes();
    let s = this.next(ops, notesPatch, false), stubbed;
    if (over(s)) {
      // No room: the same step without the content of its chats. The marks, the cursor, the list of chats to
      // fetch and the tombstones are then still exact; a record only says that its content is not here.
      s = this.next(ops, notesPatch, true); stubbed = s.stubbed;
      if (over(s)) return { ok: false, reason: 'quota' };
    }
    delete s.stubbed;
    Object.assign(this, s); this.steps++;
    return stubbed && stubbed.length ? { ok: true, stubbed } : { ok: true };
  }
  next(ops, notesPatch, stub) {
    const s = { chats: new Map(this.chats), bases: new Map(this.bases), tombs: new Map(this.tombs), docs: new Map(this.docs), notes: { ...this.notes, ...clone(notesPatch || {}) }, stubbed: [] };
    const put = rec => { if (stub) { s.stubbed.push(rec.id); s.bases.delete(rec.id); rec = { ...rec, stub: 1, body: null }; } s.chats.set(rec.id, { ...rec, size: rec.size || sizeOf(rec.body) }); };
    for (const o of ops) {
      const rec = s.chats.get(o.id);
      switch (o.op) {
        case 'edit':        // the person (or a reply) changed a chat: the mark and the content in one step
          if (rec && !rec.dirty && rec.rev && !rec.stub && !stub) s.bases.set(o.id, { k: rec.k, body: rec.body });
          put({ id: o.id, rev: rec ? rec.rev : 0, dirty: 1, seq: (rec ? rec.seq : 0) + 1, k: o.k || '', size: sizeOf(o.body), body: clone(o.body) });
          break;
        case 'delete':      // the person deleted a chat: the only place a tombstone is made
          s.tombs.set(o.id, { id: o.id, base: o.base !== undefined ? o.base : rec ? rec.rev : 0, at: o.at || 0 });
          s.chats.delete(o.id); s.bases.delete(o.id);
          break;
        case 'putChat': put({ ...clone(o.rec), size: sizeOf(o.rec.body) }); break;
        case 'putBase': if (!stub && !(s.chats.get(o.id) || {}).stub) s.bases.set(o.id, { k: o.k || '', body: clone(o.body) }); break;
        case 'removeBase': s.bases.delete(o.id); break;
        case 'removeChat': s.chats.delete(o.id); s.bases.delete(o.id); break;
        case 'putTomb': s.tombs.set(o.tomb.id, clone(o.tomb)); break;
        case 'removeTomb': s.tombs.delete(o.id); break;
        case 'rebase': if (rec) { s.chats.set(o.id, { ...rec, rev: o.rev, dirty: 1 }); s.bases.delete(o.id); } break;
        case 'clean': if (rec) { const { dirty, ...r } = rec; s.chats.set(o.id, { ...r, rev: o.rev }); s.bases.delete(o.id); } break;
        case 'synced': if (rec) { s.chats.set(o.id, { ...rec, rev: o.rev }); if (!stub && !rec.stub) s.bases.set(o.id, { k: o.k || '', body: clone(o.body) }); } break;
        case 'putDoc': s.docs.set(o.name, clone(o.value)); break;
        case 'removeDoc': s.docs.delete(o.name); break;
        default: throw new Error('unknown op ' + o.op);
      }
    }
    return s;
  }
}
