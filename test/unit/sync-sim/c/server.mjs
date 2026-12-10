// PROTOTYPE of design C, not the product's rules. Copied unchanged (but for this comment) from the design work,
// sync-design/work-C/proto/server.mjs, where it tried design C before SYNC-DESIGN.md was final. SYNC-DESIGN 9.5 brings it
// in line with the specification in later steps: Q rules instead of stubs, wid and hist, asides, restore; until then
// this shows what design C did, holes included (../probes says which).
// A model of the server side of design-C.md for one account, in memory: the v2 routes, the trash, the lock with
// its generation, and what the old routes do once the server is upgraded. No HTTP: a call is a request.
const clone = x => x === undefined ? undefined : JSON.parse(JSON.stringify(x));
const size = x => JSON.stringify(x).length;

export class Server {
  constructor({ maxChat = 32 << 20 } = {}) {
    this.idx = { rev: 0, chats: {}, deleted: {} };
    this.files = new Map(); this.trash = new Map(); this.blobs = {};
    this.lock = { gen: 0, state: 'off' };
    this.legacy = [];                 // what old pages sent and what could not simply be stored
    this.maxChat = maxChat; this.clock = 1000; this.log = [];
  }
  next() { return (this.idx.rev = Math.max(this.idx.rev + 1, this.clock)); }
  sealedOnly(data) { return data && data.enc && Object.keys(data).every(k => ['id', 'updatedAt', 'enc', 'k'].includes(k)); }
  plainSecrets(s) { return !!(s && (Object.keys(s.keys || {}).length || s.localKey || (s.connectors || []).length || ((s.memory || {}).items || []).length || (s.aside || []).length)); }

  // GET /api/v2/pull?since=
  pull(since = 0) {
    const reset = since > this.idx.rev;
    const from = reset ? 0 : since, changes = [];
    for (const [id, rev] of Object.entries(this.idx.chats)) if (rev > from) changes.push([id, rev, 0]);
    for (const [id, rev] of Object.entries(this.idx.deleted)) if (rev > from) changes.push([id, rev, 1]);
    changes.sort((a, b) => a[1] - b[1]);
    return { v: 2, cursor: this.idx.rev, changes, reset: reset || undefined, lock: clone(this.lock), legacy: this.legacy.length,
      settings: (this.blobs.settings || {}).rev || 0, projects: (this.blobs.projects || {}).rev || 0 };
  }
  // POST /api/v2/fetch
  fetch({ ids = [], settings, projects }) {
    const out = { chats: [], gone: [] };
    for (const id of ids) {
      if (this.files.has(id)) out.chats.push({ id, ...clone(this.files.get(id)) });
      else out.gone.push([id, this.idx.deleted[id] || 0]);
    }
    if (settings && this.blobs.settings) out.settings = clone(this.blobs.settings);
    if (projects && this.blobs.projects) out.projects = clone(this.blobs.projects);
    return out;
  }
  // POST /api/v2/push
  push({ lock = 0, chats = [], del = [], settings, projects }) {
    if (lock !== this.lock.gen) return { status: 409, error: 'lock', lock: clone(this.lock) };
    const on = this.lock.state === 'on', out = { status: 200, revs: {}, conflicts: [], refused: [] };
    for (const c of chats) {
      const cur = this.idx.chats[c.id], dead = this.idx.deleted[c.id];
      if (on && !this.sealedOnly(c.data)) { out.refused.push({ id: c.id, why: 'lock' }); continue; }
      if (size(c.data) > this.maxChat) { out.refused.push({ id: c.id, why: 'too-big' }); continue; }
      const ok = cur !== undefined ? c.base === cur : dead !== undefined ? c.base === dead : true;
      if (!ok) { out.conflicts.push(c.id); continue; }
      const rev = this.next();
      this.files.set(c.id, { rev, data: clone(c.data) });
      this.idx.chats[c.id] = rev; delete this.idx.deleted[c.id]; out.revs[c.id] = rev;
    }
    for (const d of del) {
      const cur = this.idx.chats[d.id];
      if (cur === undefined) { out.revs[d.id] = this.idx.deleted[d.id] || 0; continue; }      // already gone: done
      if (cur !== d.base) { out.conflicts.push(d.id); continue; }
      const rev = this.next();
      this.trash.set(d.id + '@' + rev, { id: d.id, at: this.clock, ...this.files.get(d.id) });   // never unlinked: 30 days in the trash
      this.files.delete(d.id); delete this.idx.chats[d.id]; this.idx.deleted[d.id] = rev; out.revs[d.id] = rev;
    }
    for (const [name, req] of [['settings', settings], ['projects', projects]]) {
      if (!req) continue;
      const cur = (this.blobs[name] || {}).rev || 0;
      if (on && (name === 'settings' ? this.plainSecrets(req.data) : !req.data.enc)) { out[name] = { refused: 'lock' }; continue; }
      if (req.base !== cur) { out[name] = { conflict: cur }; continue; }
      const data = clone(req.data); delete data.lock;                       // the lock is not a setting any more
      this.blobs[name] = { rev: this.next(), data }; out[name] = { rev: this.blobs[name].rev };
    }
    return out;
  }
  // PUT /api/v2/lock
  setLock(base, lock) {
    if (base !== this.lock.gen) return { status: 409, lock: clone(this.lock) };
    this.lock = { ...clone(lock), gen: this.lock.gen + 1 };
    return { status: 200, gen: this.lock.gen };
  }
  // GET /api/v2/legacy and POST /api/v2/legacy/done
  legacyList() { return clone(this.legacy); }
  legacyDone(ns) { this.legacy = this.legacy.filter(p => !ns.includes(p.n)); }
  restore(key) { const t = this.trash.get(key); if (!t || this.idx.chats[t.id]) return false; const rev = this.next(); this.files.set(t.id, { rev, data: t.data }); this.idx.chats[t.id] = rev; delete this.idx.deleted[t.id]; this.trash.delete(key); return true; }

  // ----- what a page of before the upgrade still sends -----
  oldSync() { return { status: 401 }; }                                    // the old page says: reload to sign in again
  propose(kind, id, data) {
    const text = JSON.stringify(data);
    if (this.legacy.some(p => p.kind === kind && p.id === id && p.text === text)) return;   // a retry of the same request
    this.legacy.push({ n: (this.legacy.at(-1) || { n: 0 }).n + 1, kind, id, data: clone(data), text });
  }
  oldPut(name, data) {                                                     // PUT /api/settings | /api/projects
    const on = this.lock.state === 'on';
    if (on && (name === 'settings' ? this.plainSecrets(data) || !data.vault : !data.enc)) return { status: 409 };
    const d = clone(data); delete d.lock;
    if (!this.blobs[name]) this.blobs[name] = { rev: this.next(), data: d }; else this.propose(name, name, d);
    return { status: 200, rev: this.blobs[name].rev };
  }
  oldBatch({ put = [], del = [] }) {                                       // POST /api/batch
    const on = this.lock.state === 'on', revs = {};
    if (on && put.some(c => !this.sealedOnly(c))) return { status: 409 };
    for (const c of put) {
      if (this.idx.chats[c.id] === undefined && this.idx.deleted[c.id] === undefined) {
        const rev = this.next(); this.files.set(c.id, { rev, data: clone(c) }); this.idx.chats[c.id] = rev; revs[c.id] = rev;
      } else { this.propose('chat', c.id, c); revs[c.id] = this.idx.chats[c.id] || this.idx.deleted[c.id]; }
    }
    for (const id of del) { this.log.push('old delete not carried out: ' + id); revs[id] = this.idx.rev; }
    return { status: 200, revs, now: this.idx.rev };
  }
  // ----- a scheduled task adds its question and answer to a chat -----
  task(id, text) {
    const old = this.files.get(id);
    if (old && old.data.enc) return false;
    const chat = old ? clone(old.data) : { id, title: 'Task', messages: [] };
    chat.messages.push({ role: 'user', content: [{ type: 'text', text: 'task: ' + text }], task: 't1' }, { role: 'assistant', content: [{ type: 'text', text: 'result: ' + text }], task: 't1' });
    chat.unread = true;
    const rev = this.next(); this.files.set(id, { rev, data: chat }); this.idx.chats[id] = rev; delete this.idx.deleted[id];
    return true;
  }
}
