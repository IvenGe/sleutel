// The page of Release 1 (P1) as a Node client: the sync rules of SYNC-DESIGN 5.12 and the lock of 6.6, over HTTP, so
// that the API tests can talk to the server of Release 1 the way the page of Release 1 will. P1 is today's engine
// (test/helpers/p0-today.mjs, the page of bae6b0b) with the rules of 5.12: every request labelled (pv: 1 and the id of
// its tab, one per page load), a base on every write, the start check (p1Start), the incoming rows (p1Incoming), the
// cursor that never passes a busy chat (p1Cursor), tombstones (p1Tombstone), the proposals of old pages (p1Legacy),
// the push (p1Push, p1AfterPush), deletes only from meta.del (p1Delete), and the lock in its safe order with the word
// ('on', 'off', 'change'), force only after asking, and p1Lock before anything of a pull is taken.
//
// It is written from the design, before the page part exists: when the page part lands (web/app/core/sync-rules.js and
// core/sync.js), its own rules take the place of what is written here, and test/unit tests hold the two together the
// way test/unit/p0-today.test.js holds p0-today.mjs to today's page.
//
// The merges are handed in: new P1Device({ mergeChat, merge3 }). Without them the device uses the two stand-ins below,
// which are NOT the page's rules (5.2, 5.3): standInMergeChat keeps the messages of both sides by their signature (the
// server's first, then this side's that the server lacks) and the server's other values; standInMerge3 keeps the
// server's values and sets the other side's aside (a key only this side has is kept). The page part hands in mergeChat
// and merge3 of web/app/core/sync-rules.js.
//
// What the page does on its own with timers (a round 1.5 s after a change, a pull every 30 s, a retry after 20 s) is
// written down instead of done, as in the models of today's page: schedule() sets `due`, and flush() runs what is due.
//
//   const dev = new P1Device({ url: api.url, account: EMAIL });   // url: a text, or a function that gives it
//   await dev.init();                                               // GET /api/me, then a round (with the start check)
//   dev.addChat(chatOf('chat-1')); await dev.flush();               // the person writes; the round the change scheduled
//   dev.remove('chat-1');                                           // p1Delete: meta.del, sent with its base
//   await dev.lockOn('a passphrase');                               // 6.6: vault first, the route with lock 'on', then here
//   const again = dev.reload();                                     // the tab is closed and opened: a new tab id
import { Store, QUOTA, chatOf, b64, deriveKey, seal, unseal, hash, lockTag, signature, syncedSettings, secretsIn, secretsFrom, withoutSecrets,
  DEFAULT_SETTINGS, isChat, keyFor, settingsToTake } from './p0-today.mjs';

export { Store, QUOTA, chatOf, b64, deriveKey, seal, unseal };
export const SOURCE = 'SYNC-DESIGN 5.12 and 6.6 (Release 1, P1), on the page of bae6b0b (test/helpers/p0-today.mjs)';

/* ---------------- 5.1: signatures, the wire, the base ---------------- */
export const UNKNOWN = null;                      // the base of a merge that has none (P1 keeps no base copies)
export const legacyHash = hash;                   // today's FNV-1a plus the length, unchanged (5.1)
const isObj = x => !!x && typeof x === 'object' && !Array.isArray(x);
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const copy = x => (x === undefined ? x : JSON.parse(JSON.stringify(x)));
// The chat as it travels: no top-level key that starts with _ (_slim and the other local marks), no pending on messages.
export function wire(chat) {
  const out = {};
  for (const [k, v] of Object.entries(chat || {})) if (!k.startsWith('_')) out[k] = v;
  if (Array.isArray(out.messages)) out.messages = out.messages.map(m => { if (!isObj(m) || !('pending' in m)) return m; const { pending: _pending, ...rest } = m; return rest; });
  return out;
}
// descends(r, inc) (5.4): the record inc grew from revision r of this device.
export function descends(r, inc) {
  const hist = Array.isArray(inc && inc.hist) ? inc.hist : [];
  if (r === 0 || inc.rev === r) return true;
  if (hist.some(p => Array.isArray(p) && p[0] === r)) return true;
  return hist.length === 32 && hist.every(p => Array.isArray(p) && r < p[0]);
}

/* ---------------- the merges: STAND-INS, not the page's rules (5.2, 5.3) ---------------- */
const msgSig = m => legacyHash(JSON.stringify(wire({ messages: [m] }).messages[0]));
// mergeChat(base, mine, theirs) → {kind, chat, asides, notes}. Stand-in: the messages of both sides, kept by their
// signature: theirs in their order, then those of mine that theirs lacks (counted, so a message said twice stays twice).
// Every other value is theirs; a key only mine has is kept; mine's other values that differ go to asides (not updatedAt).
export function standInMergeChat(base, mine, theirs) {
  const m = wire(mine), t = wire(theirs);
  if (same(m, t)) return { kind: 'same', chat: theirs, asides: [], notes: [] };
  const left = new Map();
  for (const x of t.messages || []) { const s = msgSig(x); left.set(s, (left.get(s) || 0) + 1); }
  const extra = [];
  for (const x of m.messages || []) { const s = msgSig(x), n = left.get(s) || 0; if (n) left.set(s, n - 1); else extra.push(x); }
  const asides = [];
  for (const [k, v] of Object.entries(m)) if (k !== 'messages' && k !== 'updatedAt' && k in t && !same(v, t[k])) asides.push({ path: k, value: v });
  const chat = { ...m, ...t, messages: [...(t.messages || []), ...extra] };
  return { kind: extra.length || asides.length || Object.keys(m).some(k => !(k in t)) ? 'merged' : 'theirs', chat, asides, notes: [] };
}
// merge3(base, mine, theirs, schema, path) → {value, asides}. Stand-in: theirs' values stand; a value only mine has is
// kept; lists of items with an id keep theirs and add mine's unknown ones; the lock and the vault are always theirs.
export function standInMerge3(base, mine, theirs, schema, path = '') {
  const asides = [];
  const go = (m, t, p) => {
    if (same(m, t) || m === undefined) return t;
    if (t === undefined) return /(^|\.)(lock|vault)$/.test(p) ? undefined : m;
    if (/(^|\.)(lock|vault)$/.test(p)) return t;
    if (Array.isArray(m) && Array.isArray(t) && [...m, ...t].every(x => isObj(x) && 'id' in x)) {
      const ids = new Set(t.map(x => x.id));
      for (const x of m) { const y = t.find(z => z.id === x.id); if (y && !same(x, y)) asides.push({ path: p + '#' + x.id, value: x }); }
      return [...t, ...m.filter(x => !ids.has(x.id))];
    }
    if (isObj(m) && isObj(t)) {
      const out = {};
      for (const k of new Set([...Object.keys(t), ...Object.keys(m)])) { const v = go(m[k], t[k], p ? p + '.' + k : k); if (v !== undefined) out[k] = v; }
      return out;
    }
    asides.push({ path: p, value: m });
    return t;
  };
  return { value: go(mine, theirs, path), asides };
}
/* ---------------- the merges of the page part (web/app/core/sync-rules.js) ---------------- */
// The page's own mergeChat (5.2) and merge3 (5.3), as the model calls them: mergeChat(UNKNOWN, mine, theirs) and
// merge3(UNKNOWN, mine, theirs, 'settings' | 'projects'), and a proposal of an old page as mergeChat(UNKNOWN, proposal,
// the chat here, {shown: 'theirs'}), so that the conversation shown here stays shown (5.4 planLegacy; the stand-in
// ignores it). The page's rules read the model's UNKNOWN (null) as no base, and take the schemas by those names. They
// need no clock: an aside gets at 0 and dev '' without a ctx.
const PAGE_RULES = new URL('../../web/app/core/sync-rules.js', import.meta.url);
export async function pageMerges() {
  const R = await import(PAGE_RULES.href);
  return { mergeChat: (base, mine, theirs, ctx) => R.mergeChat(base, mine, theirs, ctx), merge3: (base, mine, theirs, schema, path = '') => R.merge3(base, mine, theirs, schema, path) };
}
// SYNC_P1_MERGES=page: every P1Device that is not handed its merges uses the page's (pageMerges) in place of the
// stand-ins. The tests of api/test/sync-v1.test.js build their devices without merges, so this is how they run on the
// page's rules (test/unit/sync-sim/p1-model-page.test.mjs runs them so); without it the stand-ins stay the default,
// which the test of the model's hand-in in sync-v1.test.js holds.
const PAGE = typeof process !== 'undefined' && process.env && process.env.SYNC_P1_MERGES === 'page' ? await pageMerges() : null;
// unslim(local, full): a slim copy (attachments cut) with the server's attachments put back where it cut them.
export function unslim(local, full) {
  const { _slim, ...rest } = local, theirs = (full && full.messages) || [];
  return { ...rest, messages: (local.messages || []).map((m, i) => !Array.isArray(m.content) || !theirs[i] ? m
    : { ...m, content: m.content.map((b, j) => (b && b.dropped && theirs[i].content && theirs[i].content[j]) || b) }) };
}

/* ---------------- 5.12: the rules of P1, pure ---------------- */
// p1Start(meta, local, list, ctx) → {meta, fetchIds, restored}: the start check, against the content-free list
// (GET /api/sync?pv=1&list=1). local: {chats}; ctx: {sigOf, boot}. For each local chat the first row that holds.
export function p1Start(meta, local, list, { sigOf, boot }) {
  const m = copy(meta), fetchIds = [], restored = [], here = new Set();
  m.sig = m.sig || {}; m.rev = m.rev || {}; m.del = m.del || {};
  const live = new Map(list.chats || []), dead = new Map(list.deleted || []), since = m.since || 0;
  for (const c of local.chats) {
    const id = c.id, at = live.has(id) ? live.get(id) : dead.has(id) ? dead.get(id) : undefined, mine = m.rev[id];
    here.add(id);
    if (mine !== undefined && (at === undefined || at < mine)) {      // the server went back (a restore) or lost it
      delete m.sig[id]; m.rev[id] = at ?? 0; restored.push(id);
      // its copy there may be newer all the same: an older API, its clock behind the counter of Release 1, wrote it
      // during a way back (7.7). It is fetched and merged without a base before anything goes up, so that write stays.
      if (live.has(id)) fetchIds.push(id);
      continue;
    }
    if (m.sig[id] !== undefined && sigOf(c) === m.sig[id]) {          // the copy is what was last synced
      if (at !== undefined && at <= since) m.rev[id] = at; else delete m.rev[id];      // else no base yet: the pull brings the newer copy
      continue;
    }
    fetchIds.push(id);                                                 // changed here, or an old copy: merged without a base
  }
  for (const [id, rev] of live) if (!here.has(id) && m.del[id] === undefined && rev <= since) fetchIds.push(id);      // a store that lost it (H1)
  if ((list.settings || 0) < (m.setRev || 0)) { m.set = ''; m.setRev = list.settings || 0; }
  if ((list.projects || 0) < (m.projRev || 0)) { m.proj = ''; m.projRev = list.projects || 0; }
  m.pv = 1; m.boot = boot; delete m.stale;
  return { meta: m, fetchIds, restored };
}
// p1Incoming(local, rec, ctx) → {action, chat?, kind?}: a record of a pull page or an ids= answer (its data opened).
// ctx: {busy, forced, sig: meta.sig[id], rev: meta.rev[id], sigOf, mergeChat}. action: skip | own | take | same | merge.
export function p1Incoming(local, rec, ctx) {
  if (ctx.busy) return { action: 'skip' };
  if (rec.same) return { action: 'own' };
  if (!local) return { action: 'take', chat: rec.data };
  const mine = ctx.sigOf(local);
  if (mine === ctx.sigOf(rec.data)) return { action: 'same' };
  if (!ctx.forced && !local._slim && ctx.sig === mine && descends(ctx.rev ?? 0, rec)) return { action: 'take', chat: rec.data };
  const r = ctx.mergeChat(UNKNOWN, local._slim ? unslim(local, rec.data) : local, rec.data);
  if (r.kind === 'theirs' || r.kind === 'same' || ctx.sigOf(r.chat) === ctx.sigOf(rec.data)) return { action: 'take', chat: rec.data };
  return { action: 'merge', chat: r.chat, kind: r.kind, asides: r.asides || [] };
}
// p1Cursor(page, skipped) → since: a chat skipped as busy comes again in the next pull.
export const p1Cursor = (page, skipped) => skipped.length ? Math.min(page.now, Math.min(...skipped.map(r => r.rev)) - 1) : page.now;
// p1Tombstone(local, [id, rev], meta, sigOf) → both | remove | keep | none.
export function p1Tombstone(local, [id], meta, sigOf) {
  if (meta.del && meta.del[id] !== undefined) return 'both';          // deleted on both sides
  if (!local) return 'none';
  return sigOf(local) === (meta.sig || {})[id] ? 'remove' : 'keep';  // keep: changed here, the push brings it back
}
// p1Legacy(items, local, meta, ctx) → {chats, settings?, projects?, fetchIds, notices, done, merged, undeleted, deletes}:
// the proposals of old pages, oldest first, each merged into the result of the one before (5.4 planLegacy with P1's
// notes). local: {chats, settings, projects}; ctx: {mergeChat, merge3, sigOf, fp, fetchIds}. merged: {pid: what it went
// into}, done once the server accepted that (meta.legacyDone); done: pids whose result is already what is synced;
// deletes: one question per old page (by), never applied.
export function p1Legacy(items, local, meta, ctx) {
  const results = new Map(), out = { chats: [], fetchIds: [], notices: [], done: [], merged: {}, undeleted: [], deletes: [] }, byPage = new Map();
  const skip = new Set([...(meta.legacyDone || []), ...Object.keys(meta.legacyMerged || {})]);
  const current = id => results.has(id) ? results.get(id) : local.chats.find(c => c.id === id);
  const canOpen = k => !k || k === ctx.fp;
  let settings = local.settings, projects = local.projects;
  for (const p of items) {
    if (skip.has(p.pid)) continue;
    if (p.kind === 'del') {
      const q = byPage.get(p.by) || { kind: 'deletes', by: p.by, ids: [], titles: [], pids: [] };
      const c = current(p.id);
      q.pids.push(p.pid);
      if (c && !q.ids.includes(p.id)) { q.ids.push(p.id); q.titles.push(c.title || p.id); }
      byPage.set(p.by, q); continue;
    }
    if (!canOpen(p.k) || p.data == null) continue;                      // sealed under another lock: it waits (status row 14)
    if (p.kind === 'settings' || p.kind === 'projects') {
      const was = p.kind === 'settings' ? settings : projects, theirs = p.kind === 'settings' ? withoutLock(p.data) : p.data;
      const v = ctx.merge3(UNKNOWN, theirs, was, p.kind).value;
      if (same(v, was)) out.done.push(p.pid); else { out.merged[p.pid] = p.kind; if (p.kind === 'settings') settings = v; else projects = v; }
      continue;
    }
    if (!isChat(p.data)) continue;
    const id = p.id, c = current(id);
    if (c && (c._slim || (ctx.fetchIds && ctx.fetchIds.has(id)))) { out.fetchIds.push(id); continue; }      // fetched first; the item waits
    if (c) {
      const r = ctx.mergeChat(UNKNOWN, p.data, c, { shown: 'theirs' });
      if (ctx.sigOf(r.chat) === ctx.sigOf(c)) { if (ctx.sigOf(c) === (meta.sig || {})[id]) out.done.push(p.pid); else out.merged[p.pid] = id; }
      else { results.set(id, r.chat); out.merged[p.pid] = id; }
    } else if (meta.del && meta.del[id] !== undefined) {                 // deleted here meanwhile: the old page's change wins
      results.set(id, p.data); out.merged[p.pid] = id; out.undeleted.push(id); out.notices.push({ code: 'changed-after-delete', id });
    } else { results.set(id, p.data); out.merged[p.pid] = id; }          // a new record on rev 0 (the server's conflict tells of a tombstone)
  }
  out.chats = [...results.values()];
  if (settings !== local.settings) out.settings = settings;
  if (projects !== local.projects) out.projects = projects;
  out.deletes = [...byPage.values()];
  return out;
}
const withoutLock = ({ lock, vault, ...rest }) => rest;
// p1Push(chats, meta, limits, busy, ctx) → {put, base, del, held, needIds}. ctx: {sigOf, sizeOf, now}.
export function p1Push(chats, meta, limits, busy, { sigOf, sizeOf, now = Date.now() }) {
  const put = [], base = {}, held = {}, needIds = [], waiting = meta.held || {};
  for (const c of chats) {
    if (c.private || busy.has(c.id)) continue;
    const changed = sigOf(c) !== meta.sig[c.id];
    if (c._slim) { if (changed) needIds.push(c.id); continue; }
    if (!changed) continue;
    if (limits.maxChat && sizeOf(c) > limits.maxChat) { held[c.id] = 'too-big'; continue; }
    if (waiting[c.id] && waiting[c.id].why === 'conflict' && waiting[c.id].until > now) { held[c.id] = 'conflict'; continue; }
    put.push(c); base[c.id] = meta.rev[c.id] ?? 0;
  }
  const del = Object.keys(meta.del || {});
  for (const id of del) base[id] = meta.del[id];
  return { put, base, del, held, needIds };
}
// p1AfterPush(meta, sent, answer, now) → {meta, fetchIds, held, notices}. sent: {put: [{id, sig}], del: [id]}.
export function p1AfterPush(meta, sent, answer, now = Date.now()) {
  const m = copy(meta), fetchIds = [], held = {}, notices = [], revs = answer.revs || {}, dels = new Set(sent.del);
  m.conflicts = m.conflicts || {}; m.held = m.held || {};
  for (const { id, sig } of sent.put) if (revs[id] !== undefined) { m.rev[id] = revs[id]; m.sig[id] = sig; delete m.conflicts[id]; delete m.held[id]; }
  for (const id of sent.del) if (revs[id] !== undefined) { delete m.del[id]; delete m.sig[id]; delete m.rev[id]; }
  for (const c of answer.conflicts || []) {
    if (dels.has(c.id)) { delete m.del[c.id]; if (!c.gone) { fetchIds.push(c.id); notices.push({ code: 'changed-after-delete', id: c.id }); } continue; }
    const times = (m.conflicts[c.id] || []).filter(t => now - t < 60000).concat(now);
    m.conflicts[c.id] = times;
    if (times.length >= 3) { held[c.id] = 'conflict'; m.held[c.id] = { why: 'conflict', until: now + 60000 }; }
    fetchIds.push(c.id);
  }
  for (const r of answer.refused || []) { held[r.id] = r.why; if (r.why === 'too-big') m.held[r.id] = { why: 'too-big' }; }
  return { meta: m, fetchIds, held, notices };
}
// p1Delete(meta, ids): Delete chat and Delete all chats. A chat with a revision is deleted on that base; one that
// never reached the server is only removed here. Push sends meta.del and never anything inferred (H1).
export function p1Delete(meta, ids) {
  for (const id of ids) if (meta.rev[id] !== undefined) meta.del[id] = meta.rev[id];
  return meta;
}
// p1Lock(server, device, hasKey, lockSeen) → go | ask-on | ask-changed | ask-both | follow-off | ask-which | wait (6.6).
export function p1Lock(server, device, hasKey, lockSeen) {
  if (server === device) return 'go';
  if (!device) return 'ask-on';
  if (server) return hasKey ? 'ask-changed' : 'ask-both';
  if (!hasKey) return 'wait';
  return lockSeen === device ? 'follow-off' : 'ask-which';
}

/* ---------------- the page ---------------- */
const read = (store, k, d) => { try { const v = store.getItem(k); return v ? JSON.parse(v) : d; } catch { return d; } };
const newTab = () => 'tab-' + Math.random().toString(36).slice(2, 12);
const BATCH = 8e6;                               // chats go up in batches of 8 MB (5.12), at most maxBody
const NOTES = () => ({ since: 0, sig: {}, set: '', proj: '', rev: {}, del: {}, legacyDone: [], legacyMerged: {} });

export class P1Device {
  // url: the address of the API (without /api), or a function that gives it (an API that restarts gets another port).
  // account: the address this browser holds the data of. store: its localStorage (a Store; it may be one that today's
  // page wrote: its notes are read as P1 reads them). tab: the id of this page load (new for every instance).
  // mergeChat, merge3: the merges (the stand-ins above by default, the page's with SYNC_P1_MERGES=page). ask(kind, answer) → true | false: the answer of the
  // person to a question of the lock route ('old-pages': Continue anyway or Cancel); Cancel by default.
  constructor({ url, name = 'P1', account = '', store, quota = Infinity, fetch: f = globalThis.fetch, headers = {}, tab = newTab(), mergeChat = PAGE ? PAGE.mergeChat : standInMergeChat, merge3 = PAGE ? PAGE.merge3 : standInMerge3, ask = async () => false } = {}) {
    Object.assign(this, { url, name, fetch: f, headers, tab, mergeChat, merge3, ask });
    this.store = store || new Store({}, quota);
    if (account && this.store.getItem('sleutel.account') == null) this.store.items['sleutel.account'] = account;
    this.ACCT = this.store.getItem('sleutel.account') || '';
    const LSK = n => this.ACCT ? `sleutel.u.${this.ACCT}.${n}` : `sleutel.${n}`;
    this.LS = { SET: LSK('settings.v1'), CHATS: LSK('chats.v1'), PROJ: LSK('projects.v1'), SYNC: LSK('sync.v1'), VAULT: LSK('vault.v1') };
    this.S = Object.assign(DEFAULT_SETTINGS(), read(this.store, this.LS.SET, {}));
    if (this.S.lock) { this.S.keys = {}; this.S.localKey = ''; this.S.connectors = []; }
    this.chats = this.S.lock ? [] : read(this.store, this.LS.CHATS, []);
    this.projects = this.S.lock ? [] : read(this.store, this.LS.PROJ, []);
    this.meta = Object.assign(NOTES(), read(this.store, this.LS.SYNC, {}));
    for (const k of ['rev', 'del', 'sig', 'legacyMerged']) if (!isObj(this.meta[k])) this.meta[k] = {};
    if (!Array.isArray(this.meta.legacyDone)) this.meta.legacyDone = [];
    this.vaultKey = null; this.limits = { maxChat: null, maxBody: null }; this.busy = new Set(); this.forced = new Set(); this.fetchNext = new Set();
    this.on = false; this.state = this.ACCT ? 'starting' : 'local'; this.stopped = ''; this.due = null; this.running = null; this.again = false; this.writing = null;
    // What the page shows and does, for the tests to read: the requests (log), the questions it asks, its notices and
    // toasts, how often it drew the list again (renders), how often it ran the start check (starts), the last pull.
    this.log = []; this.questions = []; this.asked = []; this.notices = []; this.toasts = []; this.renders = 0; this.starts = 0; this.lastPull = null; this.oldSeen = 0;
  }
  get base() { return typeof this.url === 'function' ? this.url() : this.url; }

  /* -- one labelled request: pv 1 and the tab, in the query of a GET and in the body of a write -- */
  async call(method, route, body) {
    const [p, q = ''] = route.split('?'), labelled = method === 'GET' && p === '/sync' ? `${p}?${q ? q + '&' : ''}pv=1&tab=${this.tab}` : route;
    const sent = body ? { pv: 1, tab: this.tab, ...body } : undefined, text = sent ? JSON.stringify(sent) : undefined;
    const entry = { method, path: p, query: q, size: text ? text.length : 0 };
    if (p === '/batch' && sent) Object.assign(entry, { put: (sent.put || []).map(c => c.id), del: sent.del || [], done: sent.done || [] });
    if ((p === '/settings' || p === '/projects') && sent) Object.assign(entry, { base: sent.base, lock: sent.lock, force: !!sent.force });
    this.log.push(entry);
    let r;
    try { r = await this.fetch(this.base + '/api' + labelled, { method, redirect: 'manual', headers: { ...this.headers, ...(text ? { 'content-type': 'application/json', 'x-sleutel': '1' } : {}) }, body: text }); }
    catch (e) { entry.status = 0; throw e; }
    const answer = await r.text(); let json; try { json = JSON.parse(answer); } catch {}
    Object.assign(entry, { status: r.status, got: answer.length, answer: json });
    return { status: r.status, json };
  }
  // A request whose every answer but 200 stops the round: 401 (the session), 409 sync2, anything else (offline).
  async json(method, route, body) {
    const r = await this.call(method, route, body);
    if (r.status === 200) return r.json;
    if (r.status === 401 || (r.status >= 300 && r.status < 400)) throw Object.assign(new Error('signed out'), { auth: true });
    if (r.status === 409 && r.json && r.json.error === 'sync2') throw Object.assign(new Error('sync2'), { sync2: true });
    throw Object.assign(new Error('HTTP ' + r.status), { status: r.status, answer: r.json });
  }

  /* -- what the page shows -- */
  setState(s) { this.state = s; }
  // The server runs a version before Release 1 (its /api/me says no sync, its pulls carry no boot): a tab left open
  // after the updater went back (7.7). It sends nothing more, takes nothing, and asks to be reloaded: the older page
  // that version serves is the one to use. A labelled batch to it would be written without a look at any base.
  older() { this.on = false; this.stopped = 'older'; this.due = null; this.setState('older'); }
  notice(n) { this.notices.push(n); }
  toast(text) { this.toasts.push(text); }
  lockState() { return !this.S.lock ? 'off' : this.vaultKey ? 'on' : 'locked'; }
  paused() { return !!this.S.lock && !this.vaultKey; }

  /* -- signatures and the wire -- */
  sigOf(c) { return signature(lockTag(this.S), c); }
  setSig() { return signature(lockTag(this.S), syncedSettings(this.S)); }
  projSig() { return signature(lockTag(this.S), this.projects); }
  async open(x) { if (x && x.enc) { if (!this.vaultKey) return null; try { return await unseal(x.enc, this.vaultKey); } catch { return null; } } return x; }
  async wireChat(c) { const w = wire(c); return this.S.lock ? { id: c.id, updatedAt: c.updatedAt, enc: await seal(w, this.vaultKey), k: this.S.lock.salt } : w; }
  async wireProjects() { return this.S.lock ? { enc: await seal(this.projects, this.vaultKey), k: this.S.lock.salt } : this.projects; }
  async wireSettings() { const d = syncedSettings(this.S); return this.S.lock ? { ...withoutSecrets(d), vault: await seal(secretsIn(this.S), this.vaultKey) } : d; }
  sizeOf(c) { const n = Buffer.byteLength(JSON.stringify(wire(c))); return this.S.lock ? Math.ceil(n * 4 / 3) + 64 : n; }

  /* -- localStorage (p1WriteLocal: everything, else the slim copy, else nothing and the stale mark) -- */
  vaultContents() { return { chats: this.chats.filter(c => !c.private), projects: this.projects, ...secretsIn(this.S) }; }
  saveVault() {
    if (!this.vaultKey) return;
    const key = this.vaultKey, data = this.vaultContents();
    this.writing = (async () => { const v = await seal(data, key); try { this.store.setItem(this.LS.VAULT, JSON.stringify(v)); } catch { this.markStale(); } })();
  }
  markStale() { this.meta.stale = { at: Date.now() }; this.saveMeta(); this.toast('Browser storage is full; your latest changes are only in this tab until they reach the server'); }
  writeSettingsLocal() { try { this.store.setItem(this.LS.SET, JSON.stringify(this.S.lock ? withoutSecrets(this.S) : this.S)); } catch { this.markStale(); } if (this.S.lock) this.saveVault(); }
  writeProjectsLocal() { if (this.S.lock) { this.saveVault(); return; } try { this.store.setItem(this.LS.PROJ, JSON.stringify(this.projects)); } catch { this.markStale(); } }
  writeChatsLocal() {
    if (this.S.lock) { this.saveVault(); return 'all'; }
    const keep = this.chats.filter(c => !c.private);
    try { this.store.setItem(this.LS.CHATS, JSON.stringify(keep)); return 'all'; } catch {}
    const slim = keep.map(c => ({ ...c, _slim: true, messages: c.messages.map(m => ({ ...m, content: (m.content || []).map(b => (b.type === 'image' || b.type === 'document' || (b.type === 'text' && (b.text || '').length > 256 * 1024))
      ? { type: 'text', text: `[Attachment "${b.fileName || 'file'}" was not kept in storage]`, fileName: b.fileName, dropped: true } : b) })) }));
    try { this.store.setItem(this.LS.CHATS, JSON.stringify(slim)); return 'slim'; } catch {}
    this.markStale(); return 'none';
  }
  saveMeta() { try { this.store.setItem(this.LS.SYNC, JSON.stringify(this.meta)); } catch {} }

  /* -- the start -- */
  async init() {
    let me;
    try { me = await this.json('GET', '/me'); }
    catch (e) { this.setState(e.auth ? 'expired' : 'offline'); if (!e.auth) this.due = { what: 'init', ms: 20000 }; return; }
    if (String(me && me.email || '').toLowerCase() !== this.ACCT) { this.setState('other-account'); return; }      // p1FirstSignIn and switchPlan: not modelled
    if (!me || me.sync !== 1) { this.older(); return; }
    this.limits = { maxChat: me.maxChat ?? null, maxBody: me.maxBody ?? null };
    this.on = true;
    if (this.paused()) { this.setState('locked'); return; }
    await this.round();
  }
  // p1Start: the content-free list, then the rows of p1Start. Runs before the first round (notes of today's page, or
  // the stale mark) and whenever an answer carries another boot (the API started again, as after a restore).
  async start() {
    const r = await this.json('GET', `/sync?since=${this.meta.since || 0}&list=1`);
    if (!r || r.boot === undefined || !r.list) { this.older(); return false; }
    const out = p1Start(this.meta, { chats: this.chats }, r.list, { sigOf: c => this.sigOf(c), boot: r.boot });
    this.meta = out.meta; this.starts++;
    for (const id of out.fetchIds) { this.forced.add(id); this.fetchNext.add(id); }
    if (out.restored.length) this.notice({ code: 'restored-to-server', ids: out.restored });
    this.saveMeta();
  }

  /* -- one round: every page of the pull (while more), the proposals (legacy > 0), the fetches by ids=, the push -- */
  async round() {
    if (!this.on || this.stopped) return;
    if (this.paused()) { this.setState('locked'); return; }
    if (this.running) { this.again = true; return this.running; }
    this.due = null;
    this.running = this.roundOnce().finally(() => { this.running = null; });
    await this.running;
    if (this.again) { this.again = false; await this.round(); }
  }
  push() { return this.round(); }       // P1 never uploads before it has seen the server's newer copies (5.12)
  async roundOnce() {
    try {
      this.setState('syncing');
      if ((!this.meta.pv || this.meta.stale) && await this.start() === false) return;
      let legacy = 0;
      for (let starts = 0, pages = 0; pages < 1000; pages++) {
        const r = await this.json('GET', '/sync?since=' + (this.meta.since || 0));
        this.lastPull = r;
        if (!r || r.boot === undefined) { this.older(); return; }                                     // an older server: nothing of it is taken, nothing goes up
        if (r.boot !== this.meta.boot && starts < 2) { starts++; if (await this.start() === false) return; continue; }      // the round stops after that pull, checks, and starts again
        if (!(await this.takeLock(r.lock || ''))) return;
        const skipped = await this.takePage(r);
        this.meta.since = p1Cursor(r, skipped); this.saveMeta();
        if (r.oldSeen) this.oldSeen = r.oldSeen;
        if (!r.more) { legacy = r.legacy || 0; break; }
      }
      if (legacy > 0 && !this.paused()) await this.takeLegacy();
      if (this.fetchNext.size) await this.fetchIds([...this.fetchNext]);
      if (await this.pushNow() === false) return;
      this.lastOk = Date.now(); this.setState('ok');
    } catch (e) {
      if (e.sync2) { this.stopped = 'sync2'; this.setState('sync2'); return; }      // status row 3: nothing is removed
      this.setState(e.auth ? 'expired' : 'offline');
      if (!e.auth) this.due = { what: 'round', ms: 20000 };
      this.error = e;
    }
  }

  /* -- what a pull brings -- */
  async takePage(r) {
    let redraw = false;
    const skipped = [];
    if (r.settings) await this.takeDoc('settings', r.settings);
    if (r.projects) { if (await this.takeDoc('projects', r.projects)) redraw = true; }
    for (const rec of r.chats || []) {
      const id = rec.id, local = this.chat(id);
      let data;
      if (!rec.same) { data = await this.open(rec.data); if (!isChat(data)) { this.meta.held = { ...this.meta.held, [id]: { why: 'other-key' } }; continue; } }
      const got = p1Incoming(local, { ...rec, data }, { busy: this.busy.has(id), forced: this.forced.has(id), sig: this.meta.sig[id], rev: this.meta.rev[id], sigOf: c => this.sigOf(c), mergeChat: this.mergeChat });
      if (got.action !== 'skip') this.forced.delete(id);
      if (got.action === 'skip') skipped.push(rec);
      else if (got.action === 'own') this.meta.rev[id] = rec.rev;
      else if (got.action === 'same') { this.meta.sig[id] = this.sigOf(local); this.meta.rev[id] = rec.rev; }
      else {
        this.replace(got.chat); this.meta.rev[id] = rec.rev; redraw = true;
        if (got.action === 'take') this.meta.sig[id] = this.sigOf(got.chat);
        else if (got.kind === 'merged') this.toast(`Two versions of '${got.chat.title || id}' were kept`);
      }
    }
    for (const pair of r.deleted || []) {
      const [id, rev] = pair, local = this.chat(id);
      if (local && this.busy.has(id)) { skipped.push({ rev }); continue; }
      const what = p1Tombstone(local, pair, this.meta, c => this.sigOf(c));
      if (what === 'keep') { this.meta.rev[id] = rev; this.notice({ code: 'kept-deleted-elsewhere', id }); continue; }
      if (what === 'both') delete this.meta.del[id];
      if (local) { this.chats = this.chats.filter(c => c.id !== id); redraw = true; }
      delete this.meta.sig[id]; delete this.meta.rev[id];
    }
    if (redraw) { this.renders++; this.writeChatsLocal(); }
    return skipped;
  }
  // The settings or the projects of a pull (after p1Lock): taken when not changed here and grown from what this device
  // had; else merged (merge3), and the result stays changed and goes up on the record's revision. Gives whether it changed.
  async takeDoc(name, rec) {
    const isS = name === 'settings', revKey = isS ? 'setRev' : 'projRev', sigKey = isS ? 'set' : 'proj', sigNow = () => isS ? this.setSig() : this.projSig();
    if (rec.same) { this.meta[revKey] = rec.rev; return false; }
    let theirs;
    if (isS) {
      const { values, vault } = settingsToTake(this.S, rec.data), opened = vault && this.vaultKey ? await this.open({ enc: vault }) : null;
      theirs = opened ? { ...values, ...secretsFrom(opened) } : values;
      delete theirs.sideClosed;
    } else { theirs = await this.open(rec.data); if (!Array.isArray(theirs)) return false; }
    const before = sigNow(), mine = isS ? syncedSettings(this.S) : this.projects;
    const take = before === this.meta[sigKey] && descends(this.meta[revKey] || 0, rec);
    const value = take ? theirs : this.merge3(UNKNOWN, mine, theirs, name).value;
    if (isS) { const side = this.S.sideClosed; for (const k of Object.keys(this.S)) if (!(k in value) && k !== 'lock') delete this.S[k]; Object.assign(this.S, copy(value), { sideClosed: side }); this.writeSettingsLocal(); }
    else { this.projects = copy(value); this.writeProjectsLocal(); }
    this.meta[revKey] = rec.rev;
    // else it stays changed here, and goes up with base rec.rev: the noted signature goes, as the merge may give the very
    // copy the notes knew as synced (a server that went back; found by test/unit/sync-sim/p1, seed 1918)
    this.meta[sigKey] = take || same(value, theirs) ? sigNow() : '';
    this.saveMeta();
    return sigNow() !== before;
  }
  // p1Lock before anything of a pull is taken or sent. Gives true to go on.
  async takeLock(fp) {
    const mine = lockTag(this.S), act = p1Lock(fp, mine, !!this.vaultKey, this.meta.lockSeen);
    if (act === 'go') { if (this.meta.lockSeen !== fp) { this.meta.lockSeen = fp; this.saveMeta(); } return true; }
    if (act === 'follow-off') { await this.leaveLock(); this.meta.lockSeen = ''; this.saveMeta(); return true; }      // turned off elsewhere: follow
    if (!this.questions.some(q => q.kind === act)) this.questions.push({ kind: act, fp });
    if (act === 'ask-on') { this.meta.lockWait = fp; this.saveMeta(); }
    this.stopped = act; this.setState('ask');
    return false;
  }

  /* -- the proposals of old pages (legacy=1, in pages: legacyAfter) -- */
  async takeLegacy() {
    for (let after = '', i = 0; i < 1000; i++) {
      const r = await this.json('GET', `/sync?since=${this.meta.since || 0}&legacy=1${after ? '&legacyAfter=' + after : ''}`), items = [];
      for (const p of r.legacy.items) items.push({ ...p, data: p.kind === 'del' ? undefined : await this.open(p.data) });
      const out = p1Legacy(items, { chats: this.chats, settings: syncedSettings(this.S), projects: this.projects }, this.meta,
        { mergeChat: this.mergeChat, merge3: this.merge3, sigOf: c => this.sigOf(c), fp: lockTag(this.S), fetchIds: this.fetchNext });
      for (const c of out.chats) this.replace(c);
      for (const id of out.undeleted) delete this.meta.del[id];
      for (const id of out.fetchIds) this.fetchNext.add(id);
      if (out.settings) { const side = this.S.sideClosed; Object.assign(this.S, copy(out.settings), { sideClosed: side }); this.writeSettingsLocal(); }
      if (out.projects) { this.projects = copy(out.projects); this.writeProjectsLocal(); }
      Object.assign(this.meta.legacyMerged, out.merged);
      this.meta.legacyDone.push(...out.done);
      for (const n of out.notices) this.notice(n);
      for (const q of out.deletes) {
        if (!q.ids.length) { this.meta.legacyDone.push(...q.pids); continue; }      // chats no longer here: nothing to ask
        const asked = this.questions.find(x => x.kind === 'deletes' && x.by === q.by);      // one question per old page
        if (!asked) { this.questions.push(q); continue; }
        q.pids.forEach((pid, i) => { if (!asked.pids.includes(pid)) asked.pids.push(pid); });
        q.ids.forEach((id, i) => { if (!asked.ids.includes(id)) { asked.ids.push(id); asked.titles.push(q.titles[i]); } });
      }
      if (out.chats.length) { this.renders++; this.writeChatsLocal(); }
      this.saveMeta();
      const items0 = r.legacy.items;
      if (!r.legacy.left || !items0.length) break;
      after = items0[items0.length - 1].pid;
    }
  }
  // The person's answer to "An older version of the page on another device deleted n chats": 'delete' (Delete them
  // here too: p1Delete, on their bases) or 'keep' (Keep them). Either way the proposals are done with the next batch.
  answer(q, choice) {
    this.questions = this.questions.filter(x => x !== q);
    if (q.kind !== 'deletes') return;
    if (choice === 'delete') this.removeAll(q.ids.filter(id => this.chat(id)));
    this.meta.legacyDone.push(...q.pids); this.saveMeta(); this.schedule();
  }

  /* -- fetches by ids= (in pages: left); the cursor does not move -- */
  async fetchIds(ids) {
    for (const id of ids) this.fetchNext.delete(id);
    for (let left = ids, i = 0; left.length && i < 1000; i++) {
      const r = await this.json('GET', `/sync?since=${this.meta.since || 0}&ids=${left.join(',')}`);
      await this.takePage(r);
      left = Array.isArray(r.left) ? r.left : [];
    }
  }

  /* -- the push: settings, projects, then chats in batches with the deletes in the last, done in the first -- */
  async pushNow() {
    if (this.paused()) return true;
    for (const name of ['settings', 'projects']) if (await this.pushDoc(name) === false) return false;
    const ctx = { sigOf: c => this.sigOf(c), sizeOf: c => this.sizeOf(c) };
    let plan = p1Push(this.chats, this.meta, this.limits, this.busy, ctx);
    if (plan.needIds.length) { await this.fetchIds(plan.needIds); plan = p1Push(this.chats, this.meta, this.limits, this.busy, ctx); }
    for (const [id, why] of Object.entries(plan.held)) { if (why === 'too-big' && !(this.meta.held && this.meta.held[id])) this.toast('A chat is too big for the server and stays only on this device.'); this.meta.held = { ...this.meta.held, [id]: { ...(this.meta.held || {})[id], why } }; }
    const wired = [];
    for (const c of plan.put) wired.push({ id: c.id, sig: this.sigOf(c), data: await this.wireChat(c) });
    const limit = Math.min(BATCH, this.limits.maxBody || Infinity) * 0.9, batches = [];
    let cur = [], size = 0;
    for (const w of wired) { const n = Buffer.byteLength(JSON.stringify(w.data)); if (cur.length && size + n > limit) { batches.push(cur); cur = []; size = 0; } cur.push(w); size += n; }
    if (cur.length || plan.del.length) batches.push(cur);
    const doneNow = [...new Set(this.meta.legacyDone)];
    if (!batches.length && doneNow.length) batches.push([]);
    const refetch = new Set();
    for (let i = 0; i < batches.length; i++) {
      const b = batches[i], del = i === batches.length - 1 ? plan.del : [], base = {};
      for (const w of b) base[w.id] = plan.base[w.id];
      for (const id of del) base[id] = plan.base[id];
      const r = await this.call('POST', '/batch', { put: b.map(w => w.data), base, del, ...(i === 0 && doneNow.length ? { done: doneNow } : {}) });
      if (r.status === 409 && r.json && r.json.error === 'sync2') throw Object.assign(new Error('sync2'), { sync2: true });
      if (r.status === 401) throw Object.assign(new Error('signed out'), { auth: true });
      if (r.status !== 200) throw Object.assign(new Error('HTTP ' + r.status), { status: r.status, answer: r.json });
      if (i === 0 && doneNow.length) this.meta.legacyDone = this.meta.legacyDone.filter(p => !doneNow.includes(p));
      const after = p1AfterPush(this.meta, { put: b.map(w => ({ id: w.id, sig: w.sig })), del }, r.json);
      this.meta = after.meta;
      for (const id of after.fetchIds) refetch.add(id);
      for (const n of after.notices) this.notice(n);
      // a proposal whose result the server now holds is done, and named so in the next batch (never in this one)
      for (const [pid, id] of Object.entries(this.meta.legacyMerged)) if (r.json.revs && r.json.revs[id] !== undefined && b.some(w => w.id === id)) { delete this.meta.legacyMerged[pid]; this.meta.legacyDone.push(pid); }
      if ((r.json.refused || []).some(x => x.why === 'lock')) this.lockCheck = true;
      this.saveMeta();
    }
    if (refetch.size) { await this.fetchIds([...refetch]); this.schedule(); }      // merged now, sent again in the next round
    return true;
  }
  // PUT /settings or /projects on its base, while changed here: 409 conflict fetches it (ids=), merges and sends again.
  async pushDoc(name) {
    const isS = name === 'settings', revKey = isS ? 'setRev' : 'projRev', sigKey = isS ? 'set' : 'proj';
    for (let tries = 0; tries < 3; tries++) {
      const sig = isS ? this.setSig() : this.projSig();
      if (sig === this.meta[sigKey]) return true;
      const r = await this.call('PUT', '/' + name, { base: this.meta[revKey] || 0, data: isS ? await this.wireSettings() : await this.wireProjects() });
      if (r.status === 200) {
        this.meta[sigKey] = sig; this.meta[revKey] = r.json.rev;
        for (const [pid, what] of Object.entries(this.meta.legacyMerged)) if (what === name) { delete this.meta.legacyMerged[pid]; this.meta.legacyDone.push(pid); }
        this.saveMeta(); return true;
      }
      if (r.status === 409 && r.json && r.json.error === 'conflict') { await this.refetchDoc(name); continue; }
      if (r.status === 409 && r.json && r.json.error === 'lock') return this.takeLock(r.json.lock || '');
      if (r.status === 409 && r.json && r.json.error === 'sync2') throw Object.assign(new Error('sync2'), { sync2: true });
      if (r.status === 401) throw Object.assign(new Error('signed out'), { auth: true });
      throw Object.assign(new Error('HTTP ' + r.status), { status: r.status, answer: r.json });
    }
    return true;
  }
  // GET ids=<name>, then merge3 without a base: the result stays changed and goes up on the record's revision.
  async refetchDoc(name) {
    const r = await this.json('GET', `/sync?since=${this.meta.since || 0}&ids=${name}`);
    if (r[name]) await this.takeDoc(name, r[name]);
  }

  /* -- the timers, run by the test -- */
  schedule(ms = 1500) { if (this.on && !this.paused() && !this.stopped) this.due = { what: 'round', ms }; }
  async idle() { if (this.running) await this.running; await this.writing; }
  async flush() {
    await this.idle();
    const d = this.due; this.due = null;
    if (d && d.what === 'round') await this.round();
    if (d && d.what === 'init') await this.init();
    await this.idle();
  }

  /* -- what the person does -- */
  chat(id) { return this.chats.find(c => c.id === id); }
  // A chat put in the place of the one with its id (code that waits looks chats up by id, 5.7).
  replace(c) { const i = this.chats.findIndex(x => x.id === c.id); if (i >= 0) this.chats[i] = c; else this.chats.unshift(c); }
  saveChats() { const kept = this.writeChatsLocal(); this.schedule(); return kept; }
  addChat(c) { this.chats.unshift(c); return this.saveChats(); }
  edit(id, fn, now = Date.now()) { const c = this.chat(id); fn(c); c.updatedAt = Math.max(now, (c.updatedAt || 0) + 1); return this.saveChats(); }
  say(id, text, now) { return this.edit(id, c => { c.messages.push({ role: c.messages.length % 2 ? 'assistant' : 'user', content: [{ type: 'text', text }] }); }, now); }
  // Delete chat (p1Delete): the chat leaves the list in the same notes write that marks it in meta.del.
  remove(id) { return this.removeAll([id]); }
  removeAll(ids) { p1Delete(this.meta, ids); this.chats = this.chats.filter(c => !ids.includes(c.id)); this.saveMeta(); return this.saveChats(); }
  // An open editor or a reply being written (app.busy): a pull skips the chat, and the cursor waits for it.
  setBusy(id, on = true) { if (on) this.busy.add(id); else this.busy.delete(id); }
  changeSettings(fn) { fn(this.S); this.writeSettingsLocal(); this.schedule(); }
  changeProjects(fn) { fn(this.projects); this.writeProjectsLocal(); this.schedule(); }

  /* -- 6.6: the lock in P1 -- */
  // enableLock in its safe order: the lock and the key; everything sealed into vault.v1, read back and opened; then,
  // with an account, PUT /settings with lock 'on' (or 'change'), where old-pages asks the person first and goes again
  // with force only on Continue anyway, conflict merges, proposals merge them (a round, and the round that names them
  // done) and go again; only once the server took it, the lock is set here and every chat goes up again sealed.
  async lockOn(pass, salt = b64(crypto.getRandomValues(new Uint8Array(16)))) { return this.setLock(pass, salt, 'on'); }
  async lockChange(pass, salt = b64(crypto.getRandomValues(new Uint8Array(16)))) { return this.setLock(pass, salt, 'change'); }
  async setLock(pass, salt, word) {
    await this.idle();
    if ((word === 'on') !== !this.S.lock || (word === 'change' && !this.vaultKey)) throw new Error('the lock is ' + this.lockState());
    const key = await deriveKey(pass, salt), lock = { salt, check: await seal({ ok: true }, key) }, before = this.store.getItem(this.LS.VAULT);
    const undo = why => { try { if (before == null) this.store.removeItem(this.LS.VAULT); else this.store.setItem(this.LS.VAULT, before); } catch {} this.toast(`Encryption could not be turned on: ${why}. Nothing was changed.`); return false; };
    try {
      const data = this.vaultContents();
      this.store.setItem(this.LS.VAULT, JSON.stringify(await seal(data, key)));
      const back = await unseal(JSON.parse(this.store.getItem(this.LS.VAULT)), key);
      if (back.chats.length !== data.chats.length || back.projects.length !== data.projects.length) throw new Error('the copy read back differs');
    } catch (e) { return undo(e.message); }
    if (this.on) {
      let force = false;
      for (let tries = 0; ; tries++) {
        if (tries > 8) return undo('the server did not take it');
        const vault = await seal(secretsIn(this.S), key), data = { ...withoutSecrets(syncedSettings(this.S)), lock, vault };
        const r = await this.call('PUT', '/settings', { base: this.meta.setRev || 0, data, lock: word, ...(force ? { force: true } : {}) });
        if (r.status === 200) { this.meta.setRev = r.json.rev; break; }
        const error = r.json && r.json.error;
        if (r.status === 409 && error === 'old-pages') { this.asked.push('old-pages'); if (await this.ask('old-pages', r.json)) { force = true; continue; } return undo('an older page is open'); }
        if (r.status === 409 && error === 'conflict') { await this.refetchDoc('settings'); continue; }
        if (r.status === 409 && error === 'proposals') { await this.round(); await this.round(); continue; }
        if (r.status === 409 && error === 'lock') { undo('the account has another lock'); await this.takeLock(r.json.lock || ''); return false; }
        return undo(r.status === 401 ? 'the session ended' : 'the server answered ' + r.status);
      }
    }
    this.S.lock = lock; this.vaultKey = key;
    try { this.store.removeItem(this.LS.CHATS); this.store.removeItem(this.LS.PROJ); } catch {}
    this.writeSettingsLocal();
    this.meta.set = this.setSig(); this.meta.lockSeen = salt; this.saveMeta();
    this.schedule();       // the lock tag changed every signature: every chat (and the projects) goes up again sealed, on its base
    await this.idle();
    return true;
  }
  // turnLockOff: the route with lock 'off' and the secrets readable; then the readable copies here, and only after
  // they were written, vault.v1 goes; then the lock and the key.
  async lockOff() {
    await this.idle();
    if (!this.S.lock || !this.vaultKey) throw new Error('the lock is ' + this.lockState());
    if (this.on) {
      for (let tries = 0; ; tries++) {
        if (tries > 8) return false;
        const { lock: _lock, ...plain } = syncedSettings(this.S);
        const r = await this.call('PUT', '/settings', { base: this.meta.setRev || 0, data: plain, lock: 'off' });
        if (r.status === 200) { this.meta.setRev = r.json.rev; break; }
        const error = r.json && r.json.error;
        if (r.status === 409 && error === 'old-pages') { this.asked.push('old-pages'); if (await this.ask('old-pages', r.json)) continue; return false; }
        if (r.status === 409 && error === 'conflict') { await this.refetchDoc('settings'); continue; }
        if (r.status === 409 && error === 'proposals') { await this.round(); await this.round(); continue; }
        if (r.status === 409 && error === 'lock') { await this.takeLock(r.json.lock || ''); return false; }
        return false;
      }
    }
    await this.leaveLock();
    this.meta.set = this.setSig(); this.meta.lockSeen = ''; this.saveMeta();
    this.schedule();
    return true;
  }
  // Steps 2 and 3 of turning off: readable copies first, then vault.v1 goes, then the lock and the key.
  async leaveLock() {
    const lock = this.S.lock;
    delete this.S.lock;
    try { this.store.setItem(this.LS.CHATS, JSON.stringify(this.chats.filter(c => !c.private))); this.store.setItem(this.LS.PROJ, JSON.stringify(this.projects)); this.store.setItem(this.LS.SET, JSON.stringify(this.S)); }
    catch { this.S.lock = lock; return false; }
    this.store.removeItem(this.LS.VAULT); this.vaultKey = null;
    return true;
  }
  // ASK-ON: the account has a lock this device did not have. The passphrase opens its check: steps 2, 3 and 5 of
  // enableLock without the route, then the settings are merged, and the round goes on.
  async unlockAs(pass) {
    const r = await this.json('GET', `/sync?since=${this.meta.since || 0}&ids=settings`), lock = r.settings && r.settings.data && r.settings.data.lock;
    const key = lock && await keyFor(pass, lock);
    if (!key) throw new Error('That passphrase does not open the lock of the account.');
    this.store.setItem(this.LS.VAULT, JSON.stringify(await seal(this.vaultContents(), key)));
    this.S.lock = lock; this.vaultKey = key;
    try { this.store.removeItem(this.LS.CHATS); this.store.removeItem(this.LS.PROJ); } catch {}
    this.meta.lockSeen = lock.salt; delete this.meta.lockWait;
    this.questions = this.questions.filter(q => q.kind !== 'ask-on'); this.stopped = '';
    await this.takeDoc('settings', r.settings);
    await this.round();
  }
  // The unlock dialog: the passphrase as typed, then trimmed. A lock without vault.v1 (half on) gives empty lists and
  // notes that fetch everything and take nothing for deleted.
  async unlock(pass) {
    await this.idle();
    const key = await keyFor(pass, this.S.lock);
    if (!key) throw new Error('That passphrase does not open the lock.');
    const v = read(this.store, this.LS.VAULT, null), data = v ? await unseal(v, key) : null;
    if (!data) this.meta = { ...NOTES(), pv: 1 };
    const d = data || {};
    this.vaultKey = key; this.chats = Array.isArray(d.chats) ? d.chats : []; this.projects = Array.isArray(d.projects) ? d.projects : [];
    Object.assign(this.S, secretsFrom(d));
    if (this.on) await this.round();
  }
  // Lock now: refused while a vault write is pending; keeps the models (lock-resets-model).
  async lockNow() {
    await this.idle(); this.saveVault(); await this.idle();
    this.vaultKey = null; this.chats = []; this.projects = []; this.S.keys = {}; this.S.localKey = ''; this.S.connectors = []; this.S.memory = { on: this.S.memory.on, items: [] };
    this.setState('locked');
  }

  // The tab is closed and opened again: a new page load (a new tab id) on what localStorage kept. It still has to init().
  reload(more = {}) { return new P1Device({ url: this.url, name: this.name, store: this.store, fetch: this.fetch, headers: this.headers, mergeChat: this.mergeChat, merge3: this.merge3, ask: this.ask, ...more }); }
}
