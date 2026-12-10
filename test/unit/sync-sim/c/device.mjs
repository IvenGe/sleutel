// PROTOTYPE of design C, not the product's rules. Copied unchanged (but for this comment) from the design work,
// sync-design/work-C/proto/device.mjs, where it tried design C before SYNC-DESIGN.md was final. SYNC-DESIGN 9.5 brings it
// in line with the specification in later steps: Q rules instead of stubs, wid and hist, asides, restore; until then
// this shows what design C did, holes included (../probes says which).
// A device as design-C.md describes it: what the person does (save a chat, delete one, change settings), and
// one round of sync that only follows the rules in rules.mjs. Sealing is faked (a tag and base64), enough to
// see that nothing plain is stored or sent while encryption is on.
import { planPull, decideIncoming, planPush, afterPush, statusOf, mergeChat, unslim, merge3, UNKNOWN, SETTINGS_POLICY, PROJECTS_POLICY, eq, planImport } from './rules.mjs';
import { MemStore } from './store.mjs';

const clone = x => x === undefined ? undefined : JSON.parse(JSON.stringify(x));
// A copy gets an id nobody has: as the app makes ids for new chats. An id made from the old one and a counter
// would come back after a reload and write over an earlier copy (the random run found exactly that).
let made = 0; const fresh = p => p + (++made).toString(36) + 'u' + Math.floor(Math.random() * 1e9).toString(36);
const SECRET = ['keys', 'localKey', 'connectors', 'memory', 'aside'];
const seal = (x, kid) => ({ enc: 'E:' + kid + ':' + Buffer.from(JSON.stringify(x)).toString('base64') });
const unseal = (x, kid) => { const [, k, data] = x.enc.split(':'); if (k !== kid) throw new Error('key'); return JSON.parse(Buffer.from(data, 'base64').toString()); };

export class Device {
  constructor(name, server, store = new MemStore()) {
    Object.assign(this, { name, server, durable: store, queue: [], mem: new Map(), notices: [], offline: false, locked: false, key: '', n: 0, settings: {}, projects: [] });
    // this.store is the working state: what this page knows. The durable store trails it: every step goes
    // to a queue and is written in order; a step that fails waits at the head and nothing later passes it.
    // So what is stored is always an earlier state of the page, never a mix.
    this.store = store.copy();
    const apply = this.store.apply.bind(this.store);
    this.store.apply = (ops, patch) => { const r = apply(ops, patch); this.queue.push([ops, patch]); this.flush(); return r; };
    // Records of which only the marks were stored (no room): their content is fetched; changes that were only
    // in a tab that is gone are gone, and the page said so while it was open.
    const stubs = [...this.store.chats.values()].filter(r => r.stub);
    if (stubs.length) {
      const fetch = { ...this.store.notes.fetch }; for (const r of stubs) fetch[r.id] = 'stub';
      if (stubs.some(r => r.dirty)) this.notices.push({ code: 'lost-in-reload', n: stubs.filter(r => r.dirty).length });
      this.store.apply(stubs.flatMap(r => [{ op: 'putChat', rec: { id: r.id, rev: r.rev, seq: r.seq, k: r.k, stub: 1, body: null } }, { op: 'removeBase', id: r.id }]), { fetch });
    }
    this.load();
  }
  flush() { while (this.queue.length && this.durable.apply(...this.queue[0]).ok) this.queue.shift(); return !this.queue.length; }
  // The chats whose content is in this tab and not (yet) in the durable store.
  behind() {
    const ids = new Set(this.queue.flatMap(([ops]) => ops.map(o => o.id || (o.rec && o.rec.id)).filter(Boolean)));
    for (const r of this.durable.chats.values()) if (r.stub) ids.add(r.id);
    return [...ids].filter(id => this.mem.has(id) && this.store.chats.has(id));
  }
  // ----- forms: how a record is stored and sent -----
  kid() { const l = this.store.notes.lock; return l.state === 'on' ? l.kid : ''; }
  form(body) { const k = this.kid(); return k ? { id: body.id, updatedAt: body.updatedAt, k, ...seal(body, k) } : body; }
  canOpen(x) { return !(x && x.enc) || (!!this.key && x.enc.split(':')[1] === this.key); }
  open(x) { return x && x.enc ? unseal(x, this.key) : x; }
  docForm(name, body) {
    const k = this.kid(); if (!k) return body;
    if (name === 'projects') return seal(body, k);
    const pub = {}, sec = {}; for (const [key, v] of Object.entries(body)) (SECRET.includes(key) ? sec : pub)[key] = v;
    return { ...pub, vault: seal(sec, k) };
  }
  openDoc(name, x) {
    if (name === 'projects') return x && x.enc ? unseal(x, this.key) : x;
    if (!x || !x.vault) return x;
    const { vault, ...pub } = x; return { ...pub, ...unseal(vault, this.key) };
  }
  // A start of the page: memory is filled from the store, as far as the key that is here opens it.
  load() {
    this.mem.clear();
    this.locked = this.store.notes.lock.state === 'on' && !this.key;
    if (this.locked) return;
    for (const [id, r] of this.store.chats) if (!r.stub && this.canOpen(r.body)) this.mem.set(id, this.open(r.body));
    for (const n of ['settings', 'projects']) { const d = this.store.docs.get(n); if (d) this[n] = this.openDoc(n, d.body); }
  }
  marks() { return this.store.marks(); }

  // ----- what the person does -----
  save(chat) {                                               // saveChat(chat): this chat changed
    this.mem.set(chat.id, clone(chat));
    this.store.apply([{ op: 'edit', id: chat.id, k: this.kid(), body: this.form(chat) }]);
    return { ok: true, stored: !this.queue.length && !(this.durable.chats.get(chat.id) || {}).stub };
  }
  remove(id) {                                               // the person deleted it
    const m = this.marks()[id];
    this.store.apply([{ op: 'delete', id, base: m ? m.rev : 0 }]);
    this.mem.delete(id);
  }
  setDoc(name, fn) {
    const next = clone(this[name]), out = fn(next); this[name] = out === undefined ? next : out;
    const d = this.store.docs.get(name) || { rev: 0, seq: 0 }, ops = [];
    if (!d.dirty && d.rev) ops.push({ op: 'putDoc', name: name + '.base', value: { body: d.body } });
    ops.push({ op: 'putDoc', name, value: { rev: d.rev, dirty: 1, seq: d.seq + 1, body: this.docForm(name, this[name]) } });
    return this.store.apply(ops);
  }

  // ----- sync -----
  cycle(opt = {}) {
    if (this.offline) return this.status({ offline: true });
    for (let i = 0; i < 4 && this.round(opt.streaming || new Set()); i++);
    return this.status();
  }
  status(extra = {}) {
    const m = this.marks(), n = this.store.notes;
    return statusOf({ locked: this.locked, toFetch: Object.keys(n.fetch).length, dirty: Object.values(m).filter(r => r.dirty).length, tombs: this.store.tombs.size,
      docsDirty: Object.values(this.store.docMarks()).filter(d => d.dirty).length, unstored: this.behind().filter(id => m[id].dirty).length, unkept: this.behind().filter(id => !m[id].dirty).length, encrypted: n.lock.state === 'on',
      refused: { ...n.refused, ...Object.fromEntries((this.skipped || []).filter(x => x.why === 'too-big').map(x => [x.id, x.why])) }, ...extra });
  }
  round(streaming) {
    const st = this.store, sv = this.server;
    const p = sv.pull(st.notes.cursor);
    if (p.lock.gen !== st.notes.lock.gen) this.lockChanged(p.lock);
    if (this.locked) return false;
    // Chats of which only the marks could be stored are offered to the store again: room may have come free.
    if (this.flush()) for (const r of [...this.durable.chats.values()]) {
      const w = this.store.chats.get(r.id), b = this.store.bases.get(r.id);
      if (r.stub && w && !w.stub) this.store.apply([{ op: 'putChat', rec: w }, ...(b ? [{ op: 'putBase', id: r.id, k: b.k, body: b.body }] : [])]);
    }
    if (p.reset) {      // the server knows less than this device saw before (it was put back from a backup): offer everything again
      st.apply([...st.chats.keys()].flatMap(id => [{ op: 'rebase', id, rev: st.chats.get(id).rev }]), { cursor: 0 });
      return true;
    }
    const first = st.notes.cursor === 0 && st.notes.imported;
    const plan = planPull(p.changes, this.marks(), st.tombMap(), streaming);
    const fetch = { ...st.notes.fetch }; for (const id of plan.unfetch) delete fetch[id]; Object.assign(fetch, plan.fetch);
    // After an upgrade: what the old notes called synced and the server does not have at all is offered again.
    const sweep = first ? [...st.chats.values()].filter(r => !r.dirty && !r.rev && !p.changes.some(c => c[0] === r.id)).map(r => ({ op: 'rebase', id: r.id, rev: 0 })) : [];
    if (!st.apply([...plan.ops, ...sweep], { cursor: p.cursor, fetch, ...(first ? { imported: 'pulled' } : {}) }).ok) return false;   // nothing moved, the cursor neither
    this.mirror(plan.ops);
    this.notices.push(...plan.notices);

    const ids = Object.keys(fetch), docs = st.docMarks(), want = n => p[n] !== ((docs[n] || {}).rev || 0);
    if (ids.length || want('settings') || want('projects')) {
      const f = sv.fetch({ ids, settings: want('settings'), projects: want('projects') });
      for (const c of f.chats) this.incoming(c, streaming);
      if (f.gone.length) {                                   // deleted on the server between the list and the fetch
        const g = planPull(f.gone.map(([id, rev]) => [id, rev, 1]), this.marks(), st.tombMap(), streaming), left = { ...st.notes.fetch };
        for (const id of g.unfetch) delete left[id];
        if (st.apply(g.ops, { fetch: left }).ok) this.mirror(g.ops);
        this.notices.push(...g.notices);
      }
      for (const n of ['settings', 'projects']) if (f[n]) this.incomingDoc(n, f[n]);
    }
    const merged = p.legacy ? this.legacy() : [];

    const plan2 = planPush(this.marks(), st.tombMap(), st.docMarks(), st.notes, { maxChat: sv.maxChat }, { kid: this.kid() });
    this.skipped = plan2.skipped;
    if (!plan2.chats.length && !plan2.del.length && !plan2.settings && !plan2.projects) { if (merged.length) sv.legacyDone(merged); return false; }
    const sent = {};
    const req = { lock: st.notes.lock.gen, del: plan2.del, chats: plan2.chats.map(c => ({ id: c.id, base: c.base, data: (sent[c.id] = this.form(this.mem.get(c.id))) })) };
    for (const n of ['settings', 'projects']) if (plan2[n]) req[n] = { base: plan2[n].base, data: (sent[n] = this.docForm(n, this[n])) };
    if (this.midPush) this.midPush(req);                     // a hook for tests: something happens while the request is under way
    const a = sv.push(req);
    if (a.status === 409) { this.lockChanged(a.lock); return !this.locked; }
    const r = afterPush(plan2, a, this.marks(), st.tombMap());
    const ops = r.ops.map(o => o.op === 'synced' ? { ...o, k: this.kid(), body: sent[o.id] } : o);
    let again = Object.keys(r.fetch).length > 0;
    for (const n of ['settings', 'projects']) {
      const ans = a[n], d = st.docs.get(n); if (!ans) continue;
      if (ans.rev && d.seq === plan2[n].seq) ops.push({ op: 'putDoc', name: n, value: { rev: ans.rev, seq: d.seq, body: d.body } }, { op: 'removeDoc', name: n + '.base' });
      else if (ans.rev) ops.push({ op: 'putDoc', name: n, value: { ...d, rev: ans.rev } }, { op: 'putDoc', name: n + '.base', value: { body: sent[n] } });
      else if (ans.conflict !== undefined) again = true;
    }
    const ok = st.apply(ops, { fetch: { ...st.notes.fetch, ...r.fetch }, refused: r.refused }).ok;
    if (ok && merged.length && !again) sv.legacyDone(merged);
    return again;
  }
  // What a step of the store means for what is in memory, also for chats the store has no room for.
  mirror(ops) {
    for (const o of ops) {
      if (o.op === 'removeChat') this.mem.delete(o.id);
    }
  }
  incoming(c, streaming) {
    const st = this.store, rec = this.marks()[c.id] || null, fetch = { ...st.notes.fetch };
    const what = decideIncoming(rec, c, { streaming: streaming.has(c.id), canOpen: this.canOpen(c.data) });
    if (what === 'defer' || what === 'undecodable') return;  // stays on the list of chats to fetch
    delete fetch[c.id];
    if (what === 'known') return void st.apply([], { fetch });
    const theirs = this.open(c.data);
    const take = () => {
      this.mem.set(c.id, theirs);
      st.apply([{ op: 'putChat', rec: { id: c.id, rev: c.rev, seq: rec ? rec.seq : 0, k: this.kid(), body: this.form(theirs) } }, { op: 'removeBase', id: c.id }], { fetch });
    };
    if (what === 'take') return take();
    const b = st.bases.get(c.id), base = b && this.canOpen(b.body) ? this.open(b.body) : null;
    const mine = base ? this.mem.get(c.id) : unslim(this.mem.get(c.id), theirs);
    const r = mergeChat(base, mine, theirs);
    this.notices.push(...r.notes.map(n => ({ ...n, id: c.id })));
    if (r.kind === 'same' || r.kind === 'theirs') return take();
    if (r.kind === 'copy') {
      take();
      const id = fresh('copy');
      this.save({ ...r.copy, id, title: (r.copy.title || 'Chat') + ' (copy from this device)' });
      this.notices.push({ code: 'copy', id: c.id, copy: id });
      return;
    }
    // mine | merged | forked: what the server has is what both now start from; the result still has to go up
    this.mem.set(c.id, r.chat);
    st.apply([{ op: 'putChat', rec: { id: c.id, rev: c.rev, dirty: 1, seq: rec.seq + 1, k: this.kid(), body: this.form(r.chat) } },
      { op: 'putBase', id: c.id, k: this.kid(), body: this.form(theirs) }], { fetch });
  }
  incomingDoc(name, b) {
    const st = this.store, d = st.docs.get(name), theirs = this.openDoc(name, b.data);
    if (d && d.rev === b.rev) return;
    const put = (body, dirty, base) => st.apply([{ op: 'putDoc', name, value: { rev: b.rev, seq: (d ? d.seq : 0) + 1, ...(dirty ? { dirty: 1 } : {}), body: this.docForm(name, body) } },
      base ? { op: 'putDoc', name: name + '.base', value: { body: this.docForm(name, base) } } : { op: 'removeDoc', name: name + '.base' }]);
    if (!d || !d.dirty) { put(theirs, false); this[name] = theirs; return; }
    const baseRec = st.docs.get(name + '.base');
    const r = merge3(baseRec ? this.openDoc(name, baseRec.body) : UNKNOWN, this[name], theirs, name === 'settings' ? SETTINGS_POLICY : PROJECTS_POLICY);
    let value = r.value;
    const aside = r.aside.filter(a => a.path !== 'aside');
    if (aside.length && name === 'settings') value = { ...value, aside: [...(value.aside || []), ...aside.map(a => ({ id: fresh('a'), ...a }))] };
    if (eq(value, theirs)) { put(theirs, false); this[name] = theirs; }
    else { put(value, true, theirs); this[name] = value; }
    if (aside.length && name === 'projects') this.setDoc('settings', s => { s.aside = [...(s.aside || []), ...aside.map(a => ({ id: fresh('a'), ...a, path: 'projects' + a.path }))]; });
    if (aside.length) this.notices.push({ code: 'kept-aside', name, n: aside.length });
  }
  // What pages of before the upgrade sent after it: each is put together with what is here, as a version of
  // which nobody knows what it started from, and then cleared on the server.
  legacy() {
    const done = [];
    for (const p of this.server.legacyList()) {
      if (p.kind === 'chat') {
        if (!this.canOpen(p.data)) continue;
        const theirs = this.open(p.data), cur = this.mem.get(p.id);
        if (!cur) this.save(theirs);
        else {
          const r = mergeChat(null, unslim(theirs, cur), cur);
          if (r.kind === 'mine' || r.kind === 'merged' || r.kind === 'forked') this.save(r.chat);
          if (r.kind === 'copy') this.save({ ...r.copy, id: fresh('old'), title: (r.copy.title || 'Chat') + ' (copy from an older tab)' });
        }
      } else {
        let x; try { x = this.openDoc(p.kind, p.data); } catch { continue; }
        const r = merge3(UNKNOWN, x, this[p.kind], p.kind === 'settings' ? SETTINGS_POLICY : PROJECTS_POLICY);
        const aside = r.aside.filter(a => a.path !== 'aside');
        if (!eq(r.value, this[p.kind])) this.setDoc(p.kind, () => r.value);
        if (aside.length) this.setDoc('settings', s => { for (const a of aside) if (!(s.aside || []).some(o => o.path === a.path && eq(o.value, a.value))) s.aside = [...(s.aside || []), { id: fresh('a'), ...a }]; });
      }
      done.push(p.n);
    }
    return done;
  }

  // ----- encryption (the lock is a record of its own on the server, with a generation) -----
  turnOn(pass) {
    const lock = { state: 'on', kid: 'k' + (++this.n) + this.name, check: pass };
    const a = this.server.setLock(this.store.notes.lock.gen, lock);
    if (a.status !== 200) return false;                      // nothing changed anywhere
    this.key = lock.kid;
    this.store.apply([], { lock: { ...lock, gen: a.gen } });
    this.reform(true);
    return true;
  }
  turnOff() {
    const old = this.store.notes.lock, a = this.server.setLock(old.gen, { state: 'off', prev: { kid: old.kid, check: old.check } });
    if (a.status !== 200) return false;
    this.store.apply([], { lock: { state: 'off', prev: { kid: old.kid, check: old.check }, gen: a.gen } });
    this.reform(true);
    return true;
  }
  // Every record in the form the lock asks for, one by one. With upload they are also marked to be sent again.
  reform(upload) {
    for (const [id, body] of this.mem) {
      const r = this.store.chats.get(id); if (!r) continue;
      if (upload) this.store.apply([{ op: 'edit', id, k: this.kid(), body: this.form(body) }, { op: 'removeBase', id }]);
      else if (r.k !== this.kid()) {
        const b = this.store.bases.get(id);
        this.store.apply([{ op: 'putChat', rec: { ...r, k: this.kid(), body: this.form(body) } }, ...(b && this.canOpen(b.body) ? [{ op: 'putBase', id, k: this.kid(), body: this.form(this.open(b.body)) }] : [])]);
      }
    }
    for (const n of ['settings', 'projects']) {
      const d = this.store.docs.get(n); if (!d) continue;
      // The copy both sides started from changes form together with the record; it is only dropped when the
      // record is sent again as a whole anyway, or when the key that is here does not open it.
      const b = this.store.docs.get(n + '.base'); let base = null;
      if (b && !upload) { try { base = { op: 'putDoc', name: n + '.base', value: { body: this.docForm(n, this.openDoc(n, b.body)) } }; } catch { base = null; } }
      this.store.apply([{ op: 'putDoc', name: n, value: { ...d, ...(upload ? { dirty: 1, seq: d.seq + 1 } : {}), body: this.docForm(n, this[n]) } }, base || { op: 'removeDoc', name: n + '.base' }]);
    }
  }
  lockChanged(lock) {
    const old = this.store.notes.lock;
    this.store.apply([], { lock });
    if (lock.state === 'on' && this.key !== lock.kid) { this.locked = true; return; }   // someone has to type the passphrase
    if (lock.state === 'off' && old.state === 'on' && !this.key) { this.locked = true; return; }   // what is sealed here needs the passphrase once more
    if (lock.state === 'off') { this.reform(false); this.key = ''; } else this.reform(false);
  }
  unlock(pass) {
    const lock = this.store.notes.lock, want = lock.state === 'on' ? lock : lock.prev;
    if (!want || pass !== want.check) return false;
    this.key = want.kid; this.locked = false;
    for (const [id, r] of this.store.chats) if (!r.stub && this.canOpen(r.body)) this.mem.set(id, this.open(r.body));
    for (const n of ['settings', 'projects']) { const d = this.store.docs.get(n); if (d) { try { this[n] = this.openDoc(n, d.body); } catch { /* sealed with another key */ } } }
    this.reform(false);
    if (lock.state === 'off') this.key = '';
    return true;
  }

  // ----- the upgrade: what the old code left in localStorage becomes the content of the store -----
  importLegacy(legacy) {
    const plan = planImport(legacy), ops = [];
    for (const r of plan.recs) ops.push({ op: 'putChat', rec: { id: r.id, rev: 0, seq: 1, k: '', body: r.body, ...(r.start === 'clean' ? {} : { dirty: 1 }) } });
    for (const n of ['settings', 'projects']) if (legacy[n]) ops.push({ op: 'putDoc', name: n, value: { rev: 0, seq: 1, body: legacy[n].data, ...(legacy[n].clean ? {} : { dirty: 1 }) } });
    const r = this.store.apply(ops, { cursor: 0, imported: 'stored' });
    if (r.ok) this.load();
    return r;
  }
}
