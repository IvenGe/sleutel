// PROTOTYPE of design A, not the product's rules. Copied unchanged (but for this comment) from the design work,
// sync-design/work-A/proto/rules.mjs, where it tried design A before SYNC-DESIGN.md was final. SYNC-DESIGN 9.5 brings
// test/unit/sync-sim in line with the specification in later steps (the page's rules in step 2, the real engine in
// step 4); until then this shows what design A did, holes included (../probes says which).
// Design A, the rules as pure functions (a prototype to check the design; no browser, no server needed).
// Words: a "wire chat" is a chat without its local-only fields (those that start with "_").
//   _rev   the server revision this copy is based on (0: never on the server)
//   _f     the signature of every field at _rev (the base of a three-way merge)
//   _send  upload although nothing changed: 'form' after the lock changed (the content is on the server), 'back' when a deleted chat is brought back
//   _behind the server has this newer revision, which could not be merged yet (the chat was busy)

export const hash = s => {                                   // 53 bits and the length: enough to tell versions apart
  let a = 0xdeadbeef, b = 0x41c6ce57;
  for (let i = 0; i < s.length; i++) { const c = s.charCodeAt(i); a = Math.imul(a ^ c, 2654435761); b = Math.imul(b ^ c, 1597334677); }
  a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909);
  b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
  return (4294967296 * (2097151 & b) + (a >>> 0)).toString(36) + '.' + s.length;
};
export const sig = v => v === undefined ? '' : hash(JSON.stringify(v));
export const eq = (a, b) => sig(a) === sig(b);
export const wire = c => { const o = {}; for (const k of Object.keys(c)) if (k[0] !== '_' && c[k] !== undefined) o[k] = c[k]; return o; };
export const fieldSigs = w => { const f = {}; for (const k of Object.keys(w)) if (k !== 'id' && k[0] !== '_' && w[k] !== undefined) f[k] = sig(w[k]); return f; };
const sameSigs = (a, b) => { for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) if ((a[k] || '') !== (b[k] || '')) return false; return true; };
// Changed here since _rev? A chat that is kept without its attachments (_slim) is compared with the messages as they were kept.
export const isDirty = c => { if (!c._rev || c._send) return true; const b = { ...(c._f || {}) }; if (c._slim) b.messages = c._slim; return !sameSigs(fieldSigs(c), b); };
// What only this device holds: a chat that was never uploaded, one with changed fields, one that is being brought
// back after a delete elsewhere (_send: 'back'). A chat that only waits to be sent again in the account's current
// form (_send: 'form', after the lock changed) is on the server already: it is dirty, not unsent.
export const isUnsent = c => isDirty(c._send === 'form' ? { ...c, _send: undefined } : c);
export const isPrefix = (a, b) => a.length <= b.length && a.every((m, i) => eq(m, b[i]));
export const forkId = (id, w) => 'v' + hash(id + JSON.stringify(fieldSigs(w))).replace('.', '-');   // the same conflict gives the same copy

// What to do with each field of a chat when both sides changed it.
const BOTH = { updatedAt: 'max', labels: 'union', maskWords: 'union', pinned: 'server', archived: 'server', unread: 'server', titled: 'server', projectId: 'server', envId: 'server',
  maskMap: 'talk', plan: 'talk', canvas: 'talk', brief: 'talk' };   // 'talk': belongs to the conversation, goes with the longer one; any other field: keep both versions (fork)

// Three-way merge of a chat. L: this device's wire chat, S: the server's, baseF: the field signatures both started from.
// Gives { chat, dirty } (dirty: the result differs from the server's, so it must be uploaded) or { fork: true }.
export function mergeChat3(L, S, baseF) {
  const out = { id: S.id }, lm = L.messages || [], sm = S.messages || [];
  let dirty = false, fork = false;
  const longer = eq(lm, sm) ? '' : isPrefix(lm, sm) ? 'S' : isPrefix(sm, lm) ? 'L' : 'x';
  // Both sides added to the conversation and one holds all of the other's: the shorter one is an earlier moment of the
  // same conversation (an upload whose answer got lost), so what belongs to the conversation is taken from the longer one.
  const sameTalk = longer !== 'x' && longer !== '' && sig(lm) !== (baseF.messages || '') && sig(sm) !== (baseF.messages || '');
  // Both sides only added to what they started from, and all the server added are results of scheduled tasks (the
  // server writes those itself, into whatever the chat holds at that moment): the results come first, then what was
  // written here. Two people's additions are never joined like this: they stay two conversations.
  let n = 0; while (n < lm.length && n < sm.length && eq(lm[n], sm[n])) n++;
  const taskAdded = longer === 'x' && !!baseF.messages && sig(lm.slice(0, n)) === baseF.messages && sm.slice(n).every(m => m && m.task);
  for (const k of new Set([...Object.keys(S), ...Object.keys(L)])) {
    if (k === 'id') continue;
    const l = sig(L[k]), s = sig(S[k]), b = baseF[k] || '';
    let v;
    if (l === s || l === b) v = S[k];                                   // the same, or only the server changed it
    else if (s === b) { v = L[k]; dirty = true; }                       // only this device changed it
    else {
      const rule = k === 'messages' ? 'talk' : BOTH[k] || 'fork';
      if (rule === 'server') v = S[k];
      else if (rule === 'max') { v = Math.max(L[k] || 0, S[k] || 0); if (v !== S[k]) dirty = true; }
      else if (rule === 'union') { v = [...new Set([...(S[k] || []), ...(L[k] || [])])]; if (!eq(v, S[k])) dirty = true; }
      else if (k === 'messages' && taskAdded) { v = [...sm, ...lm.slice(n)]; dirty = true; }
      else if (rule === 'talk' && sameTalk && longer === 'S') v = S[k];
      else if (rule === 'talk' && sameTalk && longer === 'L') { v = L[k]; dirty = true; }
      else fork = true;
    }
    if (v !== undefined) out[k] = v;
  }
  return fork ? { fork: true } : { chat: out, dirty };
}
// The base of a merge is the version both sides certainly started from: the revision this copy was built on. Without
// one (a chat this copy believes was never uploaded, yet the server has it: an old copy of the storage, a backup
// imported twice) nothing is known, and every field that differs counts as changed on both sides.
export const baseOf = c => c._f || {};

// What a pull does with one record of the server. local: this device's copy (or nothing). ctx.busy: a reply is being
// written into the chat or one of its messages is being edited. ctx.del: the waiting delete of this chat, if the
// person deleted it here: { base: the revision they deleted, sent: the signatures of an upload whose answer never came }.
export function chatPullAction(local, rec, ctx = {}) {
  if (!local) {
    if (!ctx.del) return 'add';
    if (ctx.del.base === rec.rev) return 'ignore';                                  // the person deleted exactly this version: the delete is on its way
    return ctx.del.sent && sameSigs(fieldSigs(rec.data), ctx.del.sent) ? 'redelete' : 'undelete';   // this device's own last upload, or a change made elsewhere
  }
  if (local._rev === rec.rev) return 'skip';                                         // this device's own upload coming back, or seen before
  if (local._sent && sameSigs(fieldSigs(rec.data), local._sent)) return 'adopt';     // the server holds this device's last upload, whose answer got lost
  if (ctx.busy) return 'defer';
  return isDirty(local) ? 'merge' : 'take';
}
export function tombstoneAction(local, ctx = {}) {
  if (!local) return 'ignore';
  return ctx.busy || isDirty(local) ? 'resurrect' : 'remove';
}
// What to upload. Gives the chats to put (with the revision each is based on), the deletes, and what is held back and why.
export function planPush(chats, del, ctx = {}) {
  const put = [], held = { busy: [], slim: [], tooBig: [] };
  for (const c of chats) {
    if (c.private || !isDirty(c)) continue;
    if (ctx.busy && ctx.busy(c.id)) { held.busy.push(c.id); continue; }
    if (c._slim) { held.slim.push(c.id); continue; }
    const data = wire(c);
    if (ctx.max && JSON.stringify(data).length > ctx.max) { held.tooBig.push(c.id); continue; }
    put.push({ id: c.id, base: c._rev || 0, data, sigs: fieldSigs(data) });
  }
  return { put, del: Object.entries(del).map(([id, d]) => ({ id, base: d.base })), held };
}
// The person deletes a chat. Gives the waiting delete to keep, or nothing when the server cannot have the chat.
export function deleteNote(c) {
  return c._rev || c._sent || c._behind ? { base: c._rev || 0, ...(c._sent ? { sent: c._sent } : {}) } : null;
}

/* ---------------- settings and projects ---------------- */
const isObj = v => v && typeof v === 'object' && !Array.isArray(v);
const get = (o, k) => isObj(o) ? o[k] : undefined;
export const SPEC = {
  local: ['sideClosed', 'models', 'imageModels', 'effortOk', '_rev', '_auto'],       // stay on the device
  byId: ['skills', 'prompts', 'connectors', 'memory.items', 'sandbox.envs', 'council.agents', 'asides'],
  sets: ['allowed', 'mask.words'],
  sums: ['saved', 'spend.days'],
  text: ['system'],
};
const under = (list, path) => list.some(p => path === p || path.startsWith(p + '.'));
// Lists of things with an id: per item. An edit beats a delete; two different edits are both kept.
export function mergeList(b, m, t, newId, known) {
  const B = new Map((b || []).map(x => [x.id, x])), M = new Map((m || []).map(x => [x.id, x])), T = new Map((t || []).map(x => [x.id, x]));
  const out = [], extra = [];
  const other = x => { const c = { ...x, id: newId(x) }; if (typeof c.name === 'string') c.name += ' (other version)'; return c; };
  for (const [id, tv] of T) {
    const mv = M.get(id), bv = B.get(id);
    if (!mv) { if (!known || !bv || !eq(tv, bv)) out.push(tv); continue; }       // not here: added there, or deleted here while it changed there (it stays)
    if (eq(mv, tv) || (known && eq(mv, bv))) out.push(tv);
    else if (known && eq(tv, bv)) out.push(mv);
    else { out.push(tv); extra.push(other(mv)); }
  }
  for (const [id, mv] of M) {
    if (T.has(id)) continue;
    const bv = B.get(id);
    if (!known || !bv || !eq(mv, bv)) extra.push(mv);                               // added here, or deleted there while it changed here (it stays)
  }
  return [...out, ...extra];
}
// base: what both sides started from (null when unknown), mine: this device's, theirs: the server's.
// Gives the merged value; texts of this device that lose are added to asides.
export function merge3(b, m, t, path, ctx) {
  const known = ctx.known;
  // Two equal values are one value, except for counters: there both sides may have counted the same amount of different things.
  const counts = SPEC.sums.some(p => p === path || p.startsWith(path ? path + '.' : '') || path.startsWith(p + '.'));
  if (!counts && eq(m, t)) return t;
  if (known && eq(m, b)) return t;
  if (known && eq(t, b)) return m;
  if (under(SPEC.sums, path)) return mergeCount(b, m, t, ctx);
  if (under(SPEC.byId, path) && path.split('.').length <= 2 && (Array.isArray(m) || Array.isArray(t))) return mergeList(b, m, t, ctx.newId, known);
  if (SPEC.sets.includes(path)) { const gone = new Set([...(b || []).filter(x => !(m || []).includes(x)), ...(b || []).filter(x => !(t || []).includes(x))]); return [...new Set([...(t || []), ...(m || [])])].filter(x => !known || !gone.has(x)); }
  if (t === undefined) return m;                                                      // changed or added here, not (or no longer) on the server: it stays
  if (isObj(m) && isObj(t)) {
    const out = {};
    for (const k of new Set([...Object.keys(t), ...Object.keys(m)])) { const v = merge3(get(b, k), m[k], t[k], path ? path + '.' + k : k, ctx); if (v !== undefined) out[k] = v; }
    return out;
  }
  if (eq(m, t)) return t;
  if (SPEC.text.includes(path) && typeof m === 'string' && m.trim()) ctx.asides.push({ id: ctx.newId({ path, m }), key: path, value: m });
  return t;                                                                           // one value changed on both sides: the server's stays
}
// Counters: what was counted here since the base is added to the server's number. A device that never synced
// counted apart from the server (add); one whose base is not known (an upgrade) may have counted the same (larger of
// the two). A counter that is not there counts as nothing counted, so "Reset" on one device takes away what that
// device knew of and keeps what another device counted meanwhile; an entry that ends at nothing is left out.
function mergeCount(b, m, t, ctx) {
  if (isObj(m) || isObj(t) || isObj(b)) {
    const out = {};
    for (const k of new Set([...Object.keys(isObj(t) ? t : {}), ...Object.keys(isObj(m) ? m : {})])) { const v = mergeCount(get(b, k), get(m, k), get(t, k), ctx); if (v !== undefined) out[k] = v; }
    return Object.keys(out).length || (m !== undefined && t !== undefined) ? out : undefined;
  }
  if (typeof m !== 'number' && typeof t !== 'number') return t !== undefined ? t : m;
  const v = ctx.known ? Math.max(0, (t || 0) + (m || 0) - (b || 0)) : ctx.fresh ? (t || 0) + (m || 0) : Math.max(m || 0, t || 0);
  return v === 0 && (m === undefined || t === undefined) ? undefined : v;
}
export function mergeSettings(base, mine, theirs, newId, fresh) {
  const ctx = { known: !!base, asides: [], newId, fresh };
  const strip = o => { const c = { ...o }; for (const k of [...SPEC.local, 'lock', 'vault']) delete c[k]; return c; };
  const merged = merge3(base ? strip(base) : undefined, strip(mine), strip(theirs), '', ctx);
  if (ctx.asides.length) merged.asides = [...(merged.asides || []), ...ctx.asides];
  for (const k of [...SPEC.local, 'lock']) if (mine[k] !== undefined) merged[k] = mine[k];
  return merged;
}
export const syncedView = S => { const c = { ...S }; for (const k of SPEC.local) delete c[k]; return c; };

// After a pull, with nothing waiting: does this device hold exactly what the server lists?
export const digest = revs => { let n = 0, d = 0; for (const r of revs) { n++; d = (d + r) % 4294967296; } return { count: n, digest: d }; };
// local: { id: rev } of what this device holds, index: { chats: { id: rev }, deleted: { id: rev } } from the server.
export function reconcile(local, index) {
  const fetch = [], reupload = [], gone = [];
  for (const [id, rev] of Object.entries(index.chats)) if (local[id] !== rev) fetch.push(id);
  for (const id of Object.keys(local)) if (!(id in index.chats)) (id in index.deleted ? gone : reupload).push(id);
  return { fetch, reupload, gone };
}

/* ---------------- the storage of the old page ---------------- */
export const legacyHash = s => { let h = 0x811c9dc5; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193); } return (h >>> 0).toString(36) + '.' + s.length; };
// A chat from the storage of the old page meets the server's record for the first time. old: the signature the old
// page kept for it (of the version it last synced), tag: the old page's lock tag. Says what the base of the two is:
//   'same'    they are equal
//   'local'   the copy here is the base (unchanged since its last sync, or an old copy of the storage): the server's changes win
//   'server'  the server's copy is the base (it still has what this device last synced): what was changed here wins
//   'unknown' both changed, or the old notes do not know the chat
export function legacyBase(L, S, old, tag = '') {
  const h = c => legacyHash(tag + JSON.stringify(c)), hL = h(L), hS = h(S);
  if (hL === hS) return 'same';
  if (old && hL === old) return 'local';
  if (old && hS === old) {
    const lm = L.messages || [], sm = S.messages || [];
    return (!eq(lm, sm) && isPrefix(lm, sm)) || (eq(lm, sm) && (L.updatedAt || 0) < (S.updatedAt || 0)) ? 'local' : 'server';
  }
  return 'unknown';
}

/* ---------------- when the browser's storage is full ---------------- */
const HEAVY = 20000;                                                     // characters: a longer text is left out of a slim copy
const isFileBlock = b => isObj(b) && (b.type === 'image' || b.type === 'document');
// A copy of a value without what is heavy: attached pictures and documents, and every text over HEAVY characters
// (an attached text file, a page that was read, a picture that was made, a file a run made). Each leaves a stub
// that names what was there by its signature, so that it can be found again whatever else changed.
export function slimValue(v) {
  if (Array.isArray(v)) return v.map(slimValue);
  if (!isObj(v)) return v;
  if (isFileBlock(v)) return { type: 'text', text: `[Attachment "${v.fileName || 'file'}" was not kept in storage]`, fileName: v.fileName, dropped: true, was: sig(v) };
  const out = {}, cut = {};
  for (const k of Object.keys(v)) { if (typeof v[k] === 'string' && v[k].length > HEAVY) { out[k] = ''; cut[k] = sig(v[k]); } else out[k] = slimValue(v[k]); }
  if (Object.keys(cut).length) out._cut = cut;
  return out;
}
// The chat as it is stored when room is short; the chat itself when nothing in it is heavy.
export function slimChat(c) { const messages = slimValue(c.messages || []); return eq(messages, c.messages || []) ? c : { ...c, messages, _slim: sig(messages) }; }
function heavyIn(v, map) {
  if (Array.isArray(v)) v.forEach(x => heavyIn(x, map));
  else if (isObj(v)) { if (isFileBlock(v)) map.set(sig(v), v); else for (const k of Object.keys(v)) { if (typeof v[k] === 'string' && v[k].length > HEAVY) map.set(sig(v[k]), v[k]); else heavyIn(v[k], map); } }
  return map;
}
function fill(v, map, st) {
  if (Array.isArray(v)) return v.map(x => fill(x, map, st));
  if (!isObj(v)) return v;
  if (v.dropped && v.was) { if (map.has(v.was)) return map.get(v.was); st.missing++; return { type: 'text', text: `[Attachment "${v.fileName || 'file'}" is no longer on the server]`, fileName: v.fileName }; }
  const out = {};
  for (const k of Object.keys(v)) if (k !== '_cut') out[k] = fill(v[k], map, st);
  for (const [k, s] of Object.entries(v._cut || {})) { if (map.has(s)) out[k] = map.get(s); else st.missing++; }
  return out;
}
// A slim chat gets back what was left out, from the server's copy: found by signature, not by place, so it does not
// matter what was added, removed or edited here or there meanwhile. missing: how many could not be found (another
// device removed them); their stubs become plain text. The result is a whole chat again.
export function rehydrate(local, serverData) {
  const st = { missing: 0 }, { _slim, ...rest } = local;
  return { chat: { ...rest, messages: fill(local.messages || [], heavyIn(serverData.messages || [], new Map()), st) }, missing: st.missing };
}
// Which form of the snapshot fits in the browser's storage. fits(text) says whether the browser took it. What is not
// on the server yet is never shortened and never left out.
//   'full'     everything
//   'slim'     chats that are on the server unchanged are stored without what is heavy
//   'partial'  as slim, and the oldest of those chats are left out (leftOut: how many)
//   'frozen'   nothing fits: the stored snapshot stays as it was
export function fitSnapshot(snap, fits) {
  if (fits(JSON.stringify(snap))) return { level: 'full', snap };
  const safe = c => !isUnsent(c) && !c._behind;
  let chats = snap.chats.map(c => safe(c) ? slimChat(c) : c), cur = { ...snap, chats };
  if (fits(JSON.stringify(cur))) return { level: 'slim', snap: cur };
  const oldestFirst = chats.filter(safe).sort((a, b) => (a.updatedAt || 0) - (b.updatedAt || 0));
  let out = 0;
  while (out < oldestFirst.length) {
    out = Math.min(oldestFirst.length, out + Math.max(1, Math.ceil((oldestFirst.length - out) / 4)));
    const gone = new Set(oldestFirst.slice(0, out));
    cur = { ...snap, chats: chats.filter(c => !gone.has(c)), partial: true };
    if (fits(JSON.stringify(cur))) return { level: 'partial', snap: cur, leftOut: out };
  }
  return { level: 'frozen' };
}

/* ---------------- more than one tab of the same browser ---------------- */
// Two tabs share the browser's storage and each writes the whole snapshot, so the tab that writes last would drop
// what the other had not sent yet. Each tab therefore also keeps a record of its own with what it has not sent
// (rescue: { chats, del, settings }); nobody else writes that record. At a page start the records that are found
// are folded into the snapshot that was loaded. The same record is what a tab writes when the snapshot itself no
// longer fits in the storage.
// t: a chat from such a record, m: the copy this tab holds (or nothing).
//   'add'      not held here: it is added
//   'skip'     the same content as the copy here
//   'replace'  the copy here is unchanged (it is what the server has, or had): the record's takes its place and
//              keeps its own base, so that the server refuses it when it has moved on, and the normal rules follow
//   'merge'    two unsent versions: merged on the base of the earlier one; chat is the result
//   'fork'     they cannot be one chat: keep stays under the id, copy becomes a chat of its own
// Which of two unsent versions counts as the later one depends on the two versions only, so every tab decides the same.
const later = (a, b) => (a._rev || 0) !== (b._rev || 0) ? (a._rev || 0) > (b._rev || 0) : (a.updatedAt || 0) !== (b.updatedAt || 0) ? (a.updatedAt || 0) > (b.updatedAt || 0) : sig(wire(a)) > sig(wire(b));
export function foldChat(m, t, sameTab = false) {
  if (!m) return { action: 'add' };
  if (sameSigs(fieldSigs(m), fieldSigs(t))) return { action: 'skip' };
  if (!isDirty(m) || sameTab) return { action: 'replace' };            // sameTab: the record is a later state of the very copy that is held
  const [lo, hi] = later(t, m) ? [m, t] : [t, m];
  const r = mergeChat3(wire(lo), wire(hi), lo._f || {});
  if (r.fork) { const L = wire(lo); return { action: 'fork', keep: hi, copy: { ...L, id: forkId(hi.id, L), title: (L.title || 'Chat') + ' (other version)', conflictOf: hi.id } }; }
  const local = {}; for (const k of ['_rev', '_f', '_sent', '_behind']) if (hi[k] !== undefined) local[k] = hi[k];
  return { action: 'merge', chat: { ...r.chat, ...local } };
}
// What a tab has not sent: the record it keeps for itself. Nothing when everything is on the server.
export function unsentOf(st) {
  const chats = st.chats.filter(c => !c.private && isUnsent(c)), settings = st.base && eq(syncedView(st.S), syncedView(st.base.data)) ? null : { rev: st.base ? st.base.rev : 0, data: syncedView(st.S) };
  return chats.length || Object.keys(st.del).length || settings ? { chats, del: st.del, ...(settings ? { settings } : {}) } : null;
}
// Folds one record into the state that was loaded from the snapshot (st is changed). newId: makes an id for an item
// of the settings that is kept twice.
// sameTab: the snapshot that st was loaded from was written by the tab that wrote this record. A tab writes its
// record before its snapshot, so the record is then the later state and simply takes the place of what is held.
export function foldRescue(st, rescue, newId, busy = new Set(), sameTab = false) {
  const find = id => st.chats.find(c => c.id === id);
  const waits = (rescue.chats || []).some(c => busy.has(c.id)) || Object.keys(rescue.del || {}).some(id => busy.has(id));
  if (waits) return null;   // a reply is being written into one of them: the record waits
  for (const t of rescue.chats || []) {
    const m = find(t.id), a = foldChat(m, t, sameTab);
    delete st.del[t.id];                                                 // changed in one tab, deleted in another: the change stays
    if (a.action === 'add') st.chats.push(t);
    else if (a.action === 'replace') st.chats[st.chats.indexOf(m)] = t;
    else if (a.action === 'merge') st.chats[st.chats.indexOf(m)] = a.chat;
    else if (a.action === 'fork') { st.chats[st.chats.indexOf(m)] = a.keep; if (!find(a.copy.id)) st.chats.push(a.copy); }
  }
  for (const [id, d] of Object.entries(rescue.del || {})) {
    const m = find(id);
    if (sameTab) { if (m) st.chats.splice(st.chats.indexOf(m), 1); st.del[id] = d; continue; }   // the later state of the same memory: the person deleted it
    if (!m) { if (!(rescue.chats || []).some(c => c.id === id)) st.del[id] = d; }
    else if (!isDirty(m) && (m._rev || 0) === d.base) { st.chats.splice(st.chats.indexOf(m), 1); st.del[id] = d; }
  }
  if (rescue.settings && sameTab) st.S = { ...st.S, ...rescue.settings.data };
  else if (rescue.settings) st.S = mergeSettings(st.base && st.base.rev === rescue.settings.rev ? st.base.data : null, st.S, rescue.settings.data, newId, false);
  return st;
}
