// A page of Release 1 (P1) for the random histories of ./sim.mjs (SYNC-DESIGN 9.5): every decision it makes is a rule
// of the page, web/app/core/sync-rules.js (p1Start, p1Incoming, p1Cursor, p1Tombstone, p1Push, p1AfterPush, p1Delete,
// merge3 with SETTINGS_SCHEMA, mergeChat and unslim through p1Incoming, slimChat, signature, wire, descends), and it
// talks to the server of Release 1 whose every decision is a rule of api/lib/sync-rules.js
// (../server/rules-server.mjs), through its labelled routes, without HTTP. What is put together here is the round of
// 5.12 as the page part's engine (core/sync.js, steps E1 to E6) will run it: the start check (when the notes have no
// pv, are marked stale, or a pull brings another boot), the pull pages, the fetches by ids=, then the push in its
// steps, each answer through p1AfterPush. The engine itself is not this file: in step 4 (9.5) the real core/sync.js
// takes its place.
//
// What only version 2 has stays out, or stays in the prototypes (../a, ../c): a writer id (wid; the server here writes
// wid ''), version 2's store and its Q rules (c/store.mjs: this page keeps localStorage's three outcomes, all, the
// shortened copy, or nothing but the notes with the stale mark, p1WriteLocal), base copies (so a counter of two
// devices is the larger number, never the sum: 5.3 rule 5 without a base), the lock (6.6: L1 to L3b) and two tabs of
// one browser (11.2: a stated limit of Release 1).
//
// The browser's storage of a device is `disk`: the chats, the settings and the notes as the page last wrote them.
//   save()     what the page writes after a change and after each round: everything; with `small` (storage nearly
//              full) the chats it holds as the server has them are shortened (slimChat); with `full` the chat list
//              cannot be written at all, and only the notes go, with the stale mark (5.12 p1WriteLocal), naming each
//              chat the storage still holds as it holds it (its signature and revision as the notes said when that
//              list was written, a cursor no later), as core/sync.js storedNotes writes them; a delete the server took
//              meanwhile of a chat that list still holds is noted (meta.left)
//   reload()   the tab is opened again: memory is what the storage holds, a new tab id, no reply being written; a chat
//              deleted here (meta.del, meta.left) is not shown (core/sync.js dropLeftovers)
import * as R from '../../../../web/app/core/sync-rules.js';
export { R as rules };

const clone = v => (v === undefined ? undefined : JSON.parse(JSON.stringify(v)));
const isObj = x => !!x && typeof x === 'object' && !Array.isArray(x);
const own = (o, k) => isObj(o) && Object.prototype.hasOwnProperty.call(o, k);
const MB = 1 << 20;
export class Offline extends Error {}
export class Lost extends Error {}           // the server did what was asked; its answer never came

const NOTES = () => ({ since: 0, sig: {}, rev: {}, del: {}, set: '', proj: '' });
export const SETTINGS = () => ({ effort: 'medium', system: '', skills: [], spend: { days: {} } });

let tabs = 0;
export class P1Device {
  // server: a RulesServer. limits: what /api/me would say ({maxChat}).
  constructor(name, server, { maxChat = 32 * MB } = {}) {
    Object.assign(this, { name, server, maxChat });
    this.online = true; this.loseAck = () => false; this.busy = new Set(); this.notices = []; this.small = false; this.full = false;
    this.mem = { chats: [], S: SETTINGS(), meta: NOTES() };
    this.disk = clone(this.mem); this.history = [clone(this.disk)]; this.keptAs = { since: 0, sig: {}, rev: {} };
    this.newTab();
  }
  // A new tab knows nothing of the last one's fetches, except the chats the notes keep to come back (meta.back: a delete
  // here met a newer copy, as core/sync.js starts its fetch list from them), nor of its deletes: removedHere, the chats the
  // person deleted in this tab whose delete the server has not taken yet (core/sync.js removed).
  newTab() { this.tab = `${this.name}-${++tabs}`; this.fetch = new Set(Object.keys((this.mem && this.mem.meta && this.mem.meta.back) || {})); this.forced = new Set(); this.docs = false; this.removedHere = new Set(); }
  backHere(id) { const b = this.mem.meta.back; if (own(b, id)) delete b[id]; }
  get chats() { return this.mem.chats; }
  get S() { return this.mem.S; }
  get meta() { return this.mem.meta; }
  chat(id) { return this.mem.chats.find(c => c.id === id); }
  replace(c) { const i = this.mem.chats.findIndex(x => x.id === c.id); if (i >= 0) this.mem.chats[i] = c; else this.mem.chats.unshift(c); }
  removeHere(id) { this.mem.chats = this.mem.chats.filter(c => c.id !== id); }
  sigOf(c) { return R.signature('', c); }

  /* ---- the browser's storage ---- */
  save() {
    const m = this.mem;
    if (this.full) {
      // core/sync.js storedNotes: the notes name the chats the stored list holds as it holds them
      const k = this.keptAs, sig = {}, rev = { ...m.meta.rev };
      for (const c of this.disk.chats) {
        if (own(k.sig, c.id)) sig[c.id] = k.sig[c.id];
        if (own(k.rev, c.id)) rev[c.id] = k.rev[c.id]; else delete rev[c.id];
      }
      this.disk = { chats: this.disk.chats, S: clone(m.S), meta: { ...clone(m.meta), sig, rev, since: Math.min(m.meta.since || 0, k.since), stale: { at: this.server.now } } };
    } else {
      const chats = this.small ? m.chats.map(c => (this.sigOf(c) === m.meta.sig[c.id] ? R.slimChat(c, { lockTag: '' }) : c)) : m.chats;
      if (m.meta.left && Object.keys(m.meta.left).length) m.meta.left = {};    // the list is written: it holds them no more
      this.disk = clone({ chats, S: m.S, meta: m.meta });
      this.keptAs = { since: m.meta.since || 0, sig: { ...m.meta.sig }, rev: { ...m.meta.rev } };
    }
    this.history.push(this.disk);
    if (this.history.length > 40) this.history.splice(1, 1);
  }
  reload(snapshot) {
    this.mem = clone(snapshot || this.disk); this.disk = clone(this.mem); this.busy.clear(); this.newTab();
    // as the engine's start (core/sync.js dropLeftovers): a chat deleted here that the stored list still holds is not shown
    this.mem.chats = this.mem.chats.filter(c => !own(this.mem.meta.del, c.id) && !own(this.mem.meta.left, c.id));
    this.keptAs = { since: this.mem.meta.since || 0, sig: { ...this.mem.meta.sig }, rev: { ...this.mem.meta.rev } };
  }

  /* ---- requests ---- */
  call(fn) {
    if (!this.online) throw new Offline('offline');
    const r = fn();
    if (this.loseAck()) throw new Lost('answer lost');
    return clone(r);
  }
  ok(r) { if (!r || r.status !== 200) throw new Lost(`HTTP ${r && r.status} ${JSON.stringify(r && r.body)}`); return r.body; }

  /* ---- the round (5.12) ---- */
  round() { try { this.pull(); this.fetchAll(); this.push(); return true; } catch (e) { if (!expected(e)) throw e; return false; } finally { this.save(); } }
  only(what) { try { if (what === 'push') { this.fetchAll(); this.push(); } else { this.pull(); this.fetchAll(); } return true; } catch (e) { if (!expected(e)) throw e; return false; } finally { this.save(); } }

  // The start check: the content-free list, then p1Start; what it asks for is fetched, forced, in this round. A chat of the
  // list that this device lost is kept in the notes to come back as well (p1Start puts it in meta.back): a tab closed
  // before the fetch leaves it to the next tab (newTab), as the engine does.
  start() {
    const b = this.call(() => this.ok(this.server.pull(this.tab, { list: true })));
    const r = R.p1Start(this.mem.meta, this.mem.chats, { ...b.list, boot: b.boot }, { lockTag: '' });
    this.mem.meta = r.meta;
    for (const id of r.fetchIds) { this.fetch.add(id); this.forced.add(id); }
    if (this.mem.meta.set === '') this.docs = true;
  }
  pull() {
    if (!this.mem.meta.pv || this.mem.meta.stale) this.start();
    let cursor = this.mem.meta.since || 0, skipped = [], starts = 0;
    for (let i = 0; i < 10000; i++) {
      const b = this.call(() => this.ok(this.server.pull(this.tab, { since: cursor })));
      if (b.boot !== this.mem.meta.boot) {                           // the API started again: the start check first
        if (++starts > 2) throw new Lost('the boot keeps changing');
        this.start(); cursor = this.mem.meta.since || 0; skipped = []; continue;
      }
      if (b.settings) this.takeSettings(b.settings);
      skipped.push(...this.take(b.chats, b.deleted, true));
      if (!b.more) { cursor = b.now; break; }
      if (!(b.now > cursor)) throw new Error('a page of the pull did not move its cursor on');
      cursor = b.now;
    }
    this.mem.meta.since = R.p1Cursor({ now: cursor }, skipped);
  }
  // The records of a pull page or of an ids= answer. Gives the revisions skipped (busy): the cursor stays below them.
  take(chats = [], deleted = [], paged) {
    const meta = this.mem.meta, skipped = [], now = this.server.now;
    for (const rec of chats) {
      const id = rec.id, local = this.chat(id);
      const res = R.p1Incoming(local, rec, { busy: this.busy.has(id), forced: this.forced.has(id), lockTag: '', sig: meta.sig[id], rev: meta.rev[id], del: own(meta.del, id) ? meta.del[id] : undefined, now, dev: this.name });
      if (res.action === 'skip') { if (paged) skipped.push(rec.rev); else this.fetch.add(id); continue; }
      this.forced.delete(id); this.fetch.delete(id); this.backHere(id);
      // this tab's own write of a chat that is no longer here: deleted by the person in this tab, the delete is of that
      // revision; else (the list here lost it, or the server was put back after it took the delete) it is fetched again
      if (res.action === 'own') { meta.rev[id] = rec.rev; if (res.sig === null) delete meta.sig[id]; if (res.del !== undefined) { if (own(meta.del, id) || this.removedHere.has(id)) meta.del[id] = res.del; else if (!local) this.fetch.add(id); } }
      else if (res.action === 'take' || res.action === 'same') { if (res.action === 'take') this.replace(res.chat); meta.sig[id] = res.sig; meta.rev[id] = rec.rev; }
      else if (res.action === 'merge') {
        this.replace(res.chat); meta.rev[id] = rec.rev;
        if (res.sig === null) delete meta.sig[id]; else meta.sig[id] = res.sig;       // null: changed here, it goes up
        if (res.kept) this.notices.push('kept: ' + id);
      }
    }
    for (const [id, rev] of deleted) {
      const local = this.chat(id);
      if (local && this.busy.has(id)) { if (paged) skipped.push(rev); else this.fetch.add(id); continue; }
      this.forced.delete(id); this.fetch.delete(id); this.backHere(id);
      const t = R.p1Tombstone(local, [id, rev], meta, { lockTag: '' });
      if (t.action === 'both' || t.action === 'remove') { delete meta.del[id]; delete meta.sig[id]; delete meta.rev[id]; this.removedHere.delete(id); if (local) this.removeHere(id); }   // a delete done, as core/sync.js takeTomb
      else if (t.action === 'keep') { meta.rev[id] = rev; if (t.chat) this.replace(t.chat); this.notices.push('kept: deleted elsewhere, changed here: ' + id); }
    }
    return skipped;
  }
  // The settings of a pull or an ids= answer: taken when unchanged here and grown from what this device had, else
  // merged without a base (merge3), and then they stay changed here and go up on the record's revision.
  takeSettings(rec) {
    const meta = this.mem.meta;
    if (rec.same) { if (!(Number.isFinite(meta.setRev) && rec.rev <= meta.setRev)) meta.set = ''; meta.setRev = rec.rev; return; }   // as core/sync.js: a lost answer goes up once more
    const theirs = rec.data;
    if (!isObj(theirs)) return;
    const take = this.sigOf(this.mem.S) === meta.set && R.descends(meta.setRev || 0, rec);
    const value = take ? theirs : R.merge3(R.UNKNOWN, this.mem.S, theirs, R.SETTINGS_SCHEMA, '', { now: this.server.now, dev: this.name }).value;
    this.mem.S = clone(value); meta.setRev = rec.rev;
    // merged into something that is not theirs: changed here, so the noted signature goes (it may be the very copy the
    // notes knew as synced, after a server went back)
    meta.set = take || R.canon(value) === R.canon(theirs) ? this.sigOf(this.mem.S) : '';
  }
  // What waits to be fetched by ids= (start check, conflicts, shortened copies changed here), page after page (left).
  fetchAll() {
    for (let round = 0; round < 3 && (this.fetch.size || this.docs); round++) {
      let want = [...this.fetch, ...(this.docs ? ['settings'] : [])];
      this.docs = false;
      for (let i = 0; want.length && i < 1000; i++) {
        const b = this.call(() => this.ok(this.server.pull(this.tab, { since: this.mem.meta.since || 0, ids: want })));
        if (b.settings) this.takeSettings(b.settings);
        const found = new Set([...(b.chats || []).map(c => c.id), ...(b.deleted || []).map(d => d[0])]);
        this.take(b.chats, b.deleted, false);
        for (const id of want) if (!found.has(id) && !(b.left || []).includes(id)) { this.fetch.delete(id); this.forced.delete(id); this.backHere(id); }
        if (!b.more) break;
        want = b.left;
      }
    }
  }
  push() {
    for (let i = 0; i < 4; i++) {
      const meta = this.mem.meta, now = this.server.now;
      const p = R.p1Push(this.mem.chats, meta, { maxChat: this.maxChat }, id => this.busy.has(id), { lockTag: '', now, settings: this.mem.S });
      if (p.start) { this.start(); this.fetchAll(); continue; }                      // stale notes: the start check first
      if (p.needIds.length) { for (const id of p.needIds) this.fetch.add(id); this.fetchAll(); }
      if (!p.steps.length) return;
      for (const step of p.steps) {
        let answer;
        if (step.kind === 'settings') answer = this.call(() => this.server.putDoc(this.tab, 'settings', { base: step.base, data: clone(this.mem.S) }));
        else if (step.kind === 'batch') {
          const put = step.put.map(id => R.wire(this.chat(id)));
          answer = this.call(() => this.server.batch(this.tab, { put, base: step.base, del: step.del, done: step.done }));
        } else continue;
        const a = R.p1AfterPush(this.mem.meta, step, answer, now);
        this.mem.meta = a.meta;
        // a delete the server took while the stored list, which cannot be written, still holds the chat (meta.left)
        const took = answer && answer.status === 200 && answer.body && answer.body.revs ? answer.body.revs : {};
        if (step.kind === 'batch') for (const id of step.del || []) if (own(took, id)) this.removedHere.delete(id);   // a delete taken is done
        if (step.kind === 'batch' && this.full) for (const id of step.del || []) if (own(took, id) && !own(a.meta.del, id) && this.disk.chats.some(c => c.id === id)) { a.meta.left = { ...(a.meta.left || {}), [id]: 1 }; }
        for (const n of a.notices) this.notices.push(n.code + ': ' + n.id);
        for (const id of a.fetchIds) { if (id === 'settings') this.docs = true; else if (id !== 'projects') this.fetch.add(id); }
        if (a.state) throw new Lost('state ' + a.state);
      }
      this.fetchAll();
    }
  }

  /* ---- what the person does ---- */
  remove(id) { this.removedHere.add(id); this.mem.meta = R.p1Delete(this.mem.meta, id, { chats: this.mem.chats, lockTag: '' }); this.removeHere(id); }
  // What is not on the server yet, as sign-out and the warning before closing count it (5.9, 5.12): chats whose
  // signature is not the noted one (a busy one too), deletes, the settings. The stale mark is left out here: the
  // histories close a tab whose storage is full only when the work in it reached the server.
  unsent() {
    const m = this.mem.meta;
    const chats = this.mem.chats.filter(c => !c.private && !(c._slim && isObj(c._slim) && c._slim.of === m.sig[c.id] && c._slim.sig === R.sigOf(R.wire(c))) && this.sigOf(c) !== m.sig[c.id]).length;
    return chats + Object.keys(m.del || {}).length + (this.sigOf(this.mem.S) === m.set ? 0 : 1);
  }
}
// A failed request leaves the round; anything else is a fault of the test or of a rule.
export const expected = e => e instanceof Offline || e instanceof Lost || !!(e && e.constructor && e.constructor.name === 'Crash');
