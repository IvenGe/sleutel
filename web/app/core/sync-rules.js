// The rules of sync: which version of the settings, of the projects and of a chat wins when this device and the
// server differ, what a delete on another device does here, and what is too big to send. And the rules of Release 1
// (SYNC-DESIGN 5.1): the signature of a value, a chat as it travels, the kind of each field of a chat, what a chat's
// base keeps, how two lists of a set become one, whether the server's copy grew from this device's, the digest of the
// live chats and which chats changed here.

// Every function only looks at what it is given and answers. None changes what it is given, and nothing here touches
// the page, the storage, the network or the clock: core/sync.js asks, and does what the answer says.
import { addressesIn, secretsFrom, secretsIn } from './secrets.js';
import { mainOf } from './computers.js';

/* ---- Has it changed here since the last sync? ---- */

// A short signature of a text (FNV-1a, and the length). Sync remembers the signature of the settings, of the
// projects and of every chat as they last went up or came down: another signature now means "changed here since".
// Release 1 reads the notes today's page wrote with it (sync.v1: sig, set, proj), so its outputs stay these for good
// (test/unit/legacy-hash.test.js pins them). hash is the name today's callers in core/sync.js still use.
export const legacyHash = s => { let h = 0x811c9dc5; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193); } return (h >>> 0).toString(36) + '.' + s.length; };
export const hash = legacyHash;
// The tag goes into every signature, so a new passphrase or lock state re-sends everything.
export const lockTag = settings => settings.lock ? settings.lock.salt : '';
export const signature = (tag, value) => hash(tag + JSON.stringify(value));
// The settings that sync: all but the state of the sidebar, which stays per device. Saved passwords only sync while
// encryption is on (sealed, see core/wire.js): settings without a lock never carry them, whatever S holds.
export const syncedSettings = ({ sideClosed, ...rest }) => { if (!rest.lock) delete rest.passwords; return rest; };

/* ---- Release 1: signatures, the base of a chat and its fields (SYNC-DESIGN 5.1) ---- */

// A value as one text: JSON with the keys of every object sorted (as texts) and what is undefined left out (in a list
// it is null, as JSON writes it), so that two equal values give the same text whatever order their keys came in.
// undefined itself has no text: canon(undefined) is undefined.
export function canon(v) { return canonText(v, null); }
// seen (a WeakMap, or null): the texts of the objects already met, for a caller that compares the same parts many times
// over (merge3, while what it was given does not change).
function canonText(v, seen) {
  if (v === null || typeof v !== 'object') return JSON.stringify(v);
  if (seen && seen.has(v)) return seen.get(v);
  let out;
  if (typeof v.toJSON === 'function') out = canonText(v.toJSON(), seen);
  else if (Array.isArray(v)) out = '[' + v.map(x => canonText(x, seen) ?? 'null').join(',') + ']';
  else {
    const parts = [];
    for (const k of Object.keys(v).sort()) { const t = canonText(v[k], seen); if (t !== undefined) parts.push(JSON.stringify(k) + ':' + t); }
    out = '{' + parts.join(',') + '}';
  }
  if (seen) seen.set(v, out);
  return out;
}
// cyrb53 (seed 0) of a text: 53 bits, the same function as the server's (api/lib/sync-rules.js).
function cyrb53(str, seed = 0) {
  let h1 = 0xdeadbeef ^ seed, h2 = 0x41c6ce57 ^ seed;
  for (let i = 0; i < str.length; i++) { const ch = str.charCodeAt(i); h1 = Math.imul(h1 ^ ch, 2654435761); h2 = Math.imul(h2 ^ ch, 1597334677); }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507); h1 ^= Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507); h2 ^= Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return 4294967296 * (2097151 & h2) + (h1 >>> 0);
}
// The signature of a value: cyrb53 over canon(v), in base 36. Only for comparing: two different values give the same
// signature about once in 2^53. No value (undefined), no signature.
export const sigOf = v => { const t = canon(v); return t === undefined ? undefined : cyrb53(t).toString(36); };

// A chat as it travels: without its local marks (the top-level keys that start with _, such as _slim) and without
// pending on its messages (a reply still being written here).
const withoutPending = ({ pending: _pending, ...m }) => m;
export function wire(chat) {
  if (!chat || typeof chat !== 'object') return chat;
  const out = {};
  for (const k of Object.keys(chat)) if (!k.startsWith('_')) out[k] = chat[k];
  if (Array.isArray(out.messages)) out.messages = out.messages.map(m => m && typeof m === 'object' && 'pending' in m ? withoutPending(m) : m);
  return out;
}

// The kind of each field of a chat, which says how two copies of it become one (5.2): every key the app writes into a
// chat (test/unit/sync-rules.test.js lists them, from the code, and fails on a key this table does not know). Those
// marked * are not in 5.1's table; the kind is the one nearest their meaning, for the reason next to them.
//   id        never differs                       messages  the message rules of 5.2
//   text      theirs, mine to the asides           choice    theirs, mine to the asides
//   derived   follows from other fields             set       mergeSet          map    merge3 per key
//   max, min  the larger, the smaller              or        true when either is   asides  union by id
//   local     never sent, never compared (keys that start with _)     unknown   any other key: as text
const KINDS = new Map([
  ['id', 'id'], ['messages', 'messages'],
  ['title', 'text'], ['brief', 'text'],
  // * The canvas (features/canvas.js: a document with its versions) and the work plan (features/plan.js: its steps,
  //   which the person can edit, and how far it ran) are written by the person or the model, as a title is: theirs,
  //   and mine kept aside, never lost.
  ['canvas', 'text'], ['plan', 'text'],
  ['pinned', 'choice'], ['archived', 'choice'], ['projectId', 'choice'], ['taskId', 'choice'], ['branchOf', 'choice'],
  // * private (chat/send.js) is a switch the person sets when the chat starts. A chat that has it never leaves this
  //   browser (syncable, core/local.js), so it never meets another copy; were it ever false on one side, a choice.
  ['private', 'choice'],
  // * envId is derived (MULTI-COMPUTER 2.5; 5.1 had it a choice): when the merged chat has computers switched on, it is
  //   the main one of them (derivedEnvId below), with no aside; with none, a choice as before.
  ['envId', 'derived'],
  ['labels', 'set'], ['maskWords', 'set'],
  // * computers (MULTI-COMPUTER 2.5): the computers switched on, the main one last; [] means none, a missing key is an
  //   older page's chat. A set, in theirs' order and then what only mine added (mergeSet).
  ['computers', 'set'],
  // * namesSeen (features/mask.js): the marks of the texts the local model already read for names. Like maskWords, a
  //   set: a text read on either device was read, and a mark one side took away (forgotten) goes.
  ['namesSeen', 'set'],
  ['maskMap', 'map'],
  ['updatedAt', 'max'],
  // * archivedAt (ui/chat-menu.js, features/archived.js): when the chat went into the archive, a time that goes with
  //   archived. The later one, as updatedAt: a time is no value a person would want back from the asides.
  ['archivedAt', 'max'],
  ['createdAt', 'min'],
  ['unread', 'or'], ['titled', 'or'],
  ['asides', 'asides'],
]);
export const fieldKind = key => typeof key === 'string' && key.startsWith('_') ? 'local' : KINDS.get(key) || 'unknown';

// envId as it follows from the computers of a merged chat (MULTI-COMPUTER 2.5): the main one, the last that is a
// computer (mainOf of core/computers.js). With none switched on, or no list, nothing: envId is then a choice.
export const derivedEnvId = computers => Array.isArray(computers) && computers.length ? mainOf({ computers }) ?? undefined : undefined;

// What a chat's base keeps, to merge against later (5.1): sig, the signature of the chat as it travels, and f, every
// field of it as its value when it is a set or a map (a copy, so that a change made in place later, as the mask adds to
// maskMap where it is, does not move the base), and as its signature otherwise; the messages as one signature. No
// second copy of a whole chat is ever kept.
const keptWhole = key => { const kind = fieldKind(key); return kind === 'set' || kind === 'map'; };
export function baseOf(chat) {
  const w = wire(chat);
  return { sig: sigOf(w), f: Object.fromEntries(Object.keys(w).filter(k => w[k] !== undefined).map(k => [k, keptWhole(k) ? JSON.parse(canon(w[k])) : sigOf(w[k])])) };
}

// Two lists of a set as one (5.2): the items of theirs in their order, then what only mine added, in mine's order.
// With a base (b, a list) what one side removed from it goes; without one, the union. Items are compared by value.
// [] is a value (nothing in the set); a side without the key (undefined, an older page's chat) adds nothing and
// removes nothing, and when neither has it, it stays missing.
export function mergeSet(b, m, t) {
  const M = Array.isArray(m) ? m : null, T = Array.isArray(t) ? t : null;
  if (!M || !T) { const one = T || M; return one ? [...one] : t; }
  const inB = Array.isArray(b) ? new Set(b.map(canon)) : null, inM = new Set(M.map(canon)), inT = new Set(T.map(canon));
  const out = [], taken = new Set(), add = (x, k) => { if (!taken.has(k)) { taken.add(k); out.push(x); } };
  for (const x of T) { const k = canon(x); if (!inB || !inB.has(k) || inM.has(k)) add(x, k); }
  for (const x of M) { const k = canon(x); if (!inT.has(k) && (!inB || !inB.has(k))) add(x, k); }
  return out;
}

// Did the server's copy (rec: {rev, hist: [[rev, wid], ...]}) grow from the one this device has, revision r (5.4)?
// Yes when r is 0 (this device never had one from the server), when it is the server's revision, when it is one the
// record remembers, or when the record remembers as many as the server keeps (HIST) and r is older than all of them:
// a record that old is taken as grown from it (a stated limit, 11.2). Else no: the server lost this device's version.
// Always true or false: what to do then (restore) is the caller's.
const HIST = 32;                // the [rev, wid] pairs a record of the server remembers (api/lib/sync-rules.js)
export function descends(r, rec) {
  if (r === 0) return true;
  if (!Number.isFinite(r) || !rec || typeof rec !== 'object') return false;
  if (r === rec.rev) return true;
  const revs = (Array.isArray(rec.hist) ? rec.hist : []).map(p => Array.isArray(p) ? p[0] : undefined);
  return revs.includes(r) || (revs.length >= HIST && revs.every(x => Number.isFinite(x) && r < x));
}

// The digest of a list of [id, rev] (3.2): cyrb53 over the lines id + ':' + rev, sorted by id (as < compares texts),
// joined with '\n', in base 36. The server gives the same (test/fixtures/digest.json pins both).
export function digestOf(pairs) {
  const sorted = [...pairs].sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
  return cyrb53(sorted.map(([id, rev]) => id + ':' + rev).join('\n')).toString(36);
}

// The chats changed since their signatures were taken (sigs: by id, an object or a Map, each sigOf(wire(chat))), each
// with the signature it has now: [{ chat, sig }]. A chat changed in place is found, as its signature is made anew.
// ids (one id, or a list or set of them): only those chats are looked at, so that a caller that knows which chat it
// changed has that one alone hashed.
const own = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
export function changedChats(chats, sigs, ids) {
  const only = ids == null ? null : new Set(typeof ids === 'string' ? [ids] : ids);
  const was = id => sigs instanceof Map ? sigs.get(id) : sigs && own(sigs, id) ? sigs[id] : undefined;
  const out = [];
  for (const chat of chats || []) {
    if (!chat || typeof chat !== 'object' || (only && !only.has(chat.id))) continue;
    const sig = sigOf(wire(chat));
    if (sig !== was(chat.id)) out.push({ chat, sig });
  }
  return out;
}

/* ---- Release 1: two copies of one chat as one (SYNC-DESIGN 5.2) ---- */

// "No base": what the two copies grew from is not known (P1 keeps no base; the import and proposals have none).
// mergeChat also takes null or undefined for it.
export const UNKNOWN = Symbol('no base');
const knownBase = base => !!base && base !== UNKNOWN && typeof base === 'object' && !!base.f && typeof base.f === 'object';
const isObj = x => !!x && typeof x === 'object' && !Array.isArray(x);
const sameValue = (a, b) => canon(a) === canon(b);
const sig36 = text => cyrb53(text).toString(36);                  // sigOf of the value whose canon text this is
// A key set as a plain property, also one named __proto__ (a chat from the server is data).
const put = (o, k, v) => Object.defineProperty(o, k, { value: v, enumerable: true, writable: true, configurable: true });

// The canon text of each message of a list, so that two lists are compared reading each message once, and the canon
// text of a chat from those of its messages (the same text as canon(chat)).
const textsOf = list => list.map(m => canon(m) ?? 'null');
const listText = texts => '[' + texts.join(',') + ']';
function chatText(w, texts) {
  const parts = [];
  for (const k of Object.keys(w).sort()) {
    const t = k === 'messages' && Array.isArray(w.messages) ? listText(texts) : canon(w[k]);
    if (t !== undefined) parts.push(JSON.stringify(k) + ':' + t);
  }
  return '{' + parts.join(',') + '}';
}
const lcpOf = (a, b) => { let i = 0; while (i < a.length && i < b.length && a[i] === b[i]) i++; return i; };
const startsWith = (long, short) => Array.isArray(long) && Array.isArray(short) && short.length <= long.length && short.every((m, k) => canon(m) === canon(long[k]));

// Versions in the shape of chat/versions.js: a message with versions carries `versions`, one tail of the conversation
// per version (its first message without versions and vi), and `vi`, the one that is shown; the shown tail is the
// messages from there on, and the page brings versions[vi] up to date only when the person switches away from it.
const stripV = ({ versions: _v, vi: _i, ...rest }) => rest;
const tailAt = (msgs, i) => msgs.slice(i).map((m, k) => (k === 0 ? stripV(m) : m));
function versionsAt(msgs, i) {
  const m = msgs[i];
  if (!isObj(m) || !Array.isArray(m.versions) || !m.versions.length) return { list: [tailAt(msgs, i)], vi: 0 };
  const vi = Number.isInteger(m.vi) && m.vi >= 0 && m.vi < m.versions.length ? m.vi : m.versions.length - 1;
  const list = m.versions.slice(); list[vi] = tailAt(msgs, i);
  return { list, vi };
}

// Two lists of messages that went different ways from message p on (both are longer than p and agree before it):
// both ways become versions of message p, what the page makes when a question is edited or an answer retried (design
// C's fork). Theirs come first, so the numbers other devices know stay what they were; the version shown is the one
// this device showed; a tail that is the start of another is not added twice (the longer one stays); versions either
// side already had are kept.
export function fork(M, T, p) {
  const t = versionsAt(T, p), m = versionsAt(M, p), list = t.list.slice();
  let shown = t.vi;
  m.list.forEach((tail, k) => {
    let at = list.findIndex(x => startsWith(x, tail));
    if (at < 0) { at = list.findIndex(x => startsWith(tail, x)); if (at >= 0) list[at] = tail; else at = list.push(tail) - 1; }
    if (k === m.vi) shown = at;
  });
  const head = T.slice(0, p), tail = list[shown];
  if (list.length === 1) return [...head, ...tail];
  return [...head, { ...tail[0], versions: list, vi: shown }, ...tail.slice(1)];
}

// A field kept aside: mine, when theirs stands where both changed it (or without a base). Its id comes from its content,
// so the same merge made again, here or on another device, gives the same aside, never a second one.
const asideOf = (key, value, at, dev, why) => ({ id: sigOf([key, value]), at, dev, path: key, value, why });
const asideKey = x => isObj(x) && typeof x.id === 'string' ? 'i:' + x.id : 'c:' + canon(x);
const dismissed = x => isObj(x) && own(x, 'dismissed');
// The asides of both copies and the new ones as one list, one entry per id: the first one met, unless another with that
// id was dismissed (Dismiss puts {id, dismissed: at} in its place), so that a copy still holding the value does not
// bring it back. Of two dismissals the earlier stays, whichever side it came from.
function unionAsides(...lists) {
  const at = new Map(), out = [];
  for (const list of lists) for (const x of Array.isArray(list) ? list : []) {
    const k = asideKey(x), i = at.get(k);
    if (i === undefined) { at.set(k, out.length); out.push(x); continue; }
    if (dismissed(x) && (!dismissed(out[i]) || x.dismissed < out[i].dismissed)) out[i] = x;
  }
  return out;
}

// A map (maskMap: placeholder → the hidden text) key by key, each value a choice: what one side changed stands, a
// change beats a removal, without a base nothing counts as removed, and where both set a key to different values
// theirs stands. That last one is only noted, not kept aside: it is a pairing the mask made, which it makes again for
// the other text the next time it is needed, and no value a person would want to put back.
function mergeMap(path, b, m, t, hasBase, notes) {
  const B = hasBase ? (isObj(b) ? b : {}) : null, Mo = isObj(m) ? m : {}, To = isObj(t) ? t : {}, out = [];
  for (const k of new Set([...Object.keys(To), ...Object.keys(Mo), ...(B ? Object.keys(B) : [])])) {
    const mv = own(Mo, k) ? Mo[k] : undefined, tv = own(To, k) ? To[k] : undefined, bv = B && own(B, k) ? B[k] : undefined;
    let v;
    if (sameValue(mv, tv) || (B && sameValue(mv, bv))) v = tv;
    else if (B && sameValue(tv, bv)) v = mv;
    else if (mv === undefined || tv === undefined) v = mv === undefined ? tv : mv;
    else { v = tv; notes.push({ code: 'kept-theirs', path: path + '.' + k }); }
    if (v !== undefined) out.push([k, v]);
  }
  return Object.fromEntries(out);
}

// labels has no key when it holds none (ui/search.js deletes it): with a base, a copy without the key removed them all.
// For the other sets a missing key is a copy that never had one (an older page's), which adds and removes nothing.
const NO_KEY_IS_EMPTY = new Set(['labels']);
function mergeSetField(key, b, m, t, hasBase) {
  const empty = NO_KEY_IS_EMPTY.has(key);
  if (empty && hasBase && Array.isArray(b)) { if (m === undefined) m = []; if (t === undefined) t = []; }
  const v = mergeSet(b, m, t);
  return empty && Array.isArray(v) && !v.length ? undefined : v;
}

// Two copies of one chat as one (5.2). base: baseOf of what both grew from, or UNKNOWN. mine: the copy here. theirs:
// the copy from the server, a proposal or another tab. ctx {now, dev}: the time and this device, written into an
// aside; without them an aside has at 0 and dev ''. Nothing here reads the clock, and nothing given is changed.
// Gives {kind, chat, asides, notes}: one chat, as it travels (without local marks and pending), never a second copy:
//   kind    'same' (both copies travel the same), 'theirs' or 'mine' (the result is that copy), else 'merged'
//   asides  the asides this merge added to chat.asides (not those either copy had already)
//   notes   {code: 'forked', at}: messages became versions from message at on;
//           {code: 'kept-theirs', path}: a value of a map that both set differently, theirs kept
// Messages: the longer when one holds all of the other, a scheduled task's results added after this device's messages,
// else versions (fork). Every other field by its kind (fieldKind): numbers and flags by max, min and or, sets by
// mergeSet, maps key by key, asides by id; a text, a choice or an unknown key keeps theirs and puts mine aside (why:
// 'both-changed', or 'no-base' when it cannot be known who changed it). envId follows the merged computers when some
// are switched on (MULTI-COMPUTER 2.5), with no aside. A chat's updatedAt is the larger of the two, never the time of
// the merge: switching a computer on or off does not move a chat up the list.
export function mergeChat(base, mine, theirs, ctx) {
  const at = ctx && Number.isFinite(ctx.now) ? ctx.now : 0, dev = ctx && typeof ctx.dev === 'string' ? ctx.dev : '';
  const wm = wire(mine), wt = wire(theirs);
  if (!isObj(wt)) return { kind: 'mine', chat: wm, asides: [], notes: [] };
  if (!isObj(wm)) return { kind: 'theirs', chat: wt, asides: [], notes: [] };
  const b = knownBase(base) ? base : null, f = b ? b.f : null;
  const M = Array.isArray(wm.messages) ? wm.messages : [], T = Array.isArray(wt.messages) ? wt.messages : [];
  const mt = textsOf(M), tt = textsOf(T), mText = chatText(wm, mt), tText = chatText(wt, tt);
  if (mText === tText) return { kind: 'same', chat: wt, asides: [], notes: [] };
  if (b && sig36(mText) === b.sig) return { kind: 'theirs', chat: wt, asides: [], notes: [] };
  if (b && sig36(tText) === b.sig) return { kind: 'mine', chat: wm, asides: [], notes: [] };

  // The messages (5.2 step 3).
  const notes = [], B = f && own(f, 'messages') ? f.messages : undefined, p = lcpOf(mt, tt);
  let messages;
  if (p === mt.length && p === tt.length) messages = T;
  else if (b && sig36(listText(mt)) === B) messages = T;              // only they changed the conversation
  else if (b && sig36(listText(tt)) === B) messages = M;              // only this device did
  else if (p === mt.length) messages = T;                             // theirs holds all of mine and more
  else if (p === tt.length) messages = M;
  else if (T.slice(p).every(x => isObj(x) && !!x.task)) {
    // The server added a scheduled task's question and result (api/lib/tasks.js) to the copy it had: they go after
    // this device's messages. One that is here already (this copy was merged before, without a base) is not added again.
    const here = new Set(mt), added = T.slice(p).filter((x, k) => !here.has(tt[p + k]));
    messages = added.length ? [...M, ...added] : M;
  } else { messages = fork(M, T, p); notes.push({ code: 'forked', at: p }); }

  // Every other field (5.2 step 4), envId after computers, which it follows.
  const value = new Map(), made = [];
  const baseHas = (k, v) => !own(f, k) ? v === undefined : keptWhole(k) ? canon(v) === canon(f[k]) : sigOf(v) === f[k];
  const settled = (k, m, t) => sameValue(m, t) || (b && baseHas(k, m)) ? [t] : b && baseHas(k, t) ? [m] : null;
  const setAside = (k, m) => { if (m !== undefined) made.push(asideOf(k, m, at, dev, b ? 'both-changed' : 'no-base')); };
  const keys = new Set([...Object.keys(wt), ...Object.keys(wm), ...(f ? Object.keys(f) : [])]);
  for (const k of keys) {
    const kind = fieldKind(k);
    if (kind === 'id' || kind === 'messages' || kind === 'asides' || kind === 'local' || kind === 'derived') continue;
    const m = wm[k], t = wt[k], done = settled(k, m, t);
    let v;
    if (done) [v] = done;
    else if (kind === 'max') v = m === undefined ? t : t === undefined ? m : m > t ? m : t;
    else if (kind === 'min') v = m === undefined ? t : t === undefined ? m : m < t ? m : t;
    else if (kind === 'or') v = m || t;
    else if (kind === 'set') v = mergeSetField(k, f && own(f, k) ? f[k] : undefined, m, t, !!b);
    else if (kind === 'map') v = mergeMap(k, f && own(f, k) ? f[k] : undefined, m, t, !!b, notes);
    else { v = t; setAside(k, m); }                                    // text, choice, unknown
    value.set(k, v);
  }
  for (const k of keys) {
    if (fieldKind(k) !== 'derived') continue;
    const m = wm[k], t = wt[k], done = settled(k, m, t), main = derivedEnvId(value.get('computers'));
    let v;
    if (done) [v] = done;
    else if (main !== undefined) v = main;                             // the main one of the computers switched on
    else { v = t; setAside(k, m); }                                    // none switched on: a choice, as before
    value.set(k, v);
  }

  // The chat (5.2 step 5): theirs, with the values above, the messages and the asides of both and of this merge.
  const chat = { ...wt };
  for (const [k, v] of value) { if (v === undefined) delete chat[k]; else put(chat, k, v); }
  if (Array.isArray(wt.messages) || Array.isArray(wm.messages)) chat.messages = messages;
  const asides = unionAsides(wt.asides, wm.asides, made);
  if (asides.length) chat.asides = asides; else if (own(wt, 'asides')) chat.asides = wt.asides; else delete chat.asides;
  const had = new Set([...(Array.isArray(wt.asides) ? wt.asides : []), ...(Array.isArray(wm.asides) ? wm.asides : [])].map(asideKey));
  const fresh = made.filter(x => !had.has(asideKey(x)));
  const text = chatText(chat, messages === T ? tt : messages === M ? mt : textsOf(Array.isArray(chat.messages) ? chat.messages : []));
  if (text === tText) return { kind: 'theirs', chat: wt, asides: fresh, notes };
  if (text === mText) return { kind: 'mine', chat: wm, asides: fresh, notes };
  return { kind: 'merged', chat, asides: fresh, notes };
}

// A run of Python output as core/local.js keeps it in a shortened copy (runsWithout): no charts, no bytes of its files.
const runShort = r => isObj(r) && ((Array.isArray(r.imgs) && r.imgs.length) || (Array.isArray(r.files) && r.files.some(x => isObj(x) && x.b64)))
  ? { ...r, imgs: [], files: r.files.map(x => { if (!isObj(x)) return x; const { b64: _b, ...rest } = x; return rest; }), slim: true } : r;
// An attached file (an image or a PDF): a block that carries its bytes (source) or the reference to them on the
// Sleutel server (stored, core/stored-rules.js).
const attached = b => isObj(b) && b.type !== 'text' && (isObj(b.source) || isObj(b.stored));
// Is m the shortened copy core/local.js made of t (withoutFiles)? Every attached file of t is in m a line of text with
// its file name, marked dropped, at the same place; every other block is the same; its runs are the same or shortened;
// and nothing else of the message differs.
function shortOf(m, t) {
  if (!isObj(m) || !isObj(t) || !Array.isArray(m.content) || !Array.isArray(t.content) || m.content.length !== t.content.length) return false;
  const blocks = m.content.every((x, k) => { const y = t.content[k];
    return isObj(x) && x.dropped === true ? attached(y) && y.fileName === x.fileName : canon(x) === canon(y); });
  const { content: _mc, runs: mr, ...mRest } = m, { content: _tc, runs: tr, ...tRest } = t;
  if (!blocks || canon(mRest) !== canon(tRest)) return false;
  if (sameValue(mr, tr)) return true;
  if (!isObj(mr) || !isObj(tr) || Object.keys(mr).length !== Object.keys(tr).length) return false;
  return Object.keys(mr).every(k => own(tr, k) && (sameValue(mr[k], tr[k]) || sameValue(mr[k], runShort(tr[k]))));
}
// A copy that today's code stored without its attachments (_slim, core/local.js) gets them back from the server's copy
// (design C's unslim): each message that is the shortened copy of the message at the same place on the server becomes
// that message again, attachments, file names and runs as they were. A message changed here keeps its placeholders, a
// message added here stays. The result is no longer marked _slim. A chat that is not slim is given back as it is.
export function unslim(local, server) {
  if (!isObj(local) || !local._slim) return local;
  const { _slim: _s, ...rest } = local, T = isObj(server) && Array.isArray(server.messages) ? server.messages : [];
  if (!Array.isArray(local.messages)) return rest;
  return { ...rest, messages: local.messages.map((m, i) => (shortOf(m, T[i]) ? T[i] : m)) };
}

/* ---- Release 1: the settings and the projects, path by path (SYNC-DESIGN 5.3) ---- */

// A path as its parts: {k} a key of an object, {i} the id of an item of a list. 'skills#abc.name' is [{k: 'skills'},
// {i: 'abc'}, {k: 'name'}]. A path given as text is read this way; merge3 carries the parts as they are, so a key with
// a dot in it (a model id such as gpt-5.6 under spend.days) stays one part. As text again for asides and notes.
function partsOf(path) {
  const out = [];
  if (typeof path !== 'string' || path === '') return out;
  let item = false, cur = '';
  const push = () => { if (item || cur !== '' || out.length) out.push(item ? { i: cur } : { k: cur }); };
  for (const ch of path) { if (ch === '.' || ch === '#') { push(); item = ch === '#'; cur = ''; } else cur += ch; }
  push();
  return out;
}
const textOf = parts => parts.map((p, n) => ('i' in p ? '#' + p.i : (n ? '.' : '') + p.k)).join('');
const partMatches = (pat, part) => ('i' in pat) === ('i' in part) && ((pat.i ?? pat.k) === '*' || (pat.i ?? pat.k) === (part.i ?? part.k));
// A schema from its rows [pattern, kind], the first row that matches deciding: * stands for any key or any id. It is a
// function (path as text, and its parts when merge3 has them) → kind, and 'unknown' for a path no row names. strip
// takes parts off the front first (PROJECTS_SCHEMA reads 'projects#p1.name' as '#p1.name').
function schemaOf(rows, strip = p => p) {
  const table = rows.map(([pattern, kind]) => [partsOf(pattern), kind]);
  return Object.freeze((path, parts) => {
    const p = strip(Array.isArray(parts) ? parts : partsOf(path));
    for (const [pat, kind] of table) if (pat.length === p.length && pat.every((x, n) => partMatches(x, p[n]))) return kind;
    return 'unknown';
  });
}

// The kind of every setting the code uses (S in core/settings.js; test/unit/sync-merge3.test.js lists them, and fails on
// one that is not here). What each kind does is merge3's, below:
//   device     what a device fetches or decides for itself: its model lists, the image models it was given, the effort
//              each model took (chat/send.js learns it), its sidebar, and the model it falls back to on its own (_auto,
//              5.10). Never sent, never taken.
//   lock       the lock, and the sealed vault that travels with the settings while encryption is on: they move only
//              with the lock's own steps (6.3), and the vault is opened and merged as the secrets it holds, not here.
//   passwords  the saved passwords, item by item with their own deletions (mergePasswords).
//   asides     what a merge kept aside (S.asides), a union by id; gone the removals of list items (_gone), by list.
//   text       what a person wrote: theirs stands, mine is kept aside. A key and an address count as written.
//   value      a switch or a pick: theirs stands. object: key by key. list: items by id. set: mergeSet. counter: added.
// A path no row names is merged by what it holds: a string as a text, two objects key by key, two lists of items with an
// id by id, anything else as a value.
const SETTINGS_ROWS = [
  ['sideClosed', 'device'], ['models', 'device'], ['imageModels', 'device'], ['effortOk', 'device'], ['_auto', 'device'],
  ['lock', 'lock'], ['vault', 'lock'], ['passwords', 'passwords'], ['asides', 'asides'], ['_gone', 'gone'],
  ['name', 'text'], ['system', 'text'], ['localUrl', 'text'], ['localKey', 'text'], ['prices', 'text'],
  ['apiKey', 'text'],                                         // the key of the first version (core/settings.js moves it)
  ['keys', 'object'], ['keys.*', 'text'],
  ['skills', 'list'], ['skills#*', 'object'], ['skills#*.on', 'value'], ['skills#*.name', 'text'], ['skills#*.instructions', 'text'],
  ['connectors', 'list'], ['connectors#*', 'object'], ['connectors#*.on', 'value'],
  ['prompts', 'list'], ['prompts#*', 'object'],
  ['services', 'list'], ['services#*', 'object'],
  ['memory', 'object'], ['memory.on', 'value'], ['memory.items', 'list'], ['memory.items#*', 'object'], ['memory.items#*.text', 'text'], ['memory.items#*.at', 'value'],
  ['maskSeen', 'object'], ['maskSeen.*', 'set'],              // by the mark of a text, the names found in it
  ['mask', 'object'], ['mask.words', 'set'], ['mask.seen', 'object'], ['mask.seen.*', 'set'], ['mask.*', 'value'],
  ['compare', 'object'], ['compare.models', 'set'], ['compare.*', 'value'],
  ['council', 'object'], ['council.agents', 'list'], ['council.agents#*', 'object'], ['council.agents#*.name', 'text'], ['council.agents#*.role', 'text'],
  ['council.agents#*.model', 'value'], ['council.svcs', 'set'], ['council.svcModel', 'object'], ['council.svcModel.*', 'value'], ['council.*', 'value'],
  ['sandbox', 'object'], ['sandbox.envs', 'list'], ['sandbox.envs#*', 'object'], ['sandbox.seeded', 'object'], ['sandbox.seeded.*', 'value'], ['sandbox.*', 'value'],
  ['voice', 'object'], ['voice.*', 'value'], ['look', 'object'], ['look.*', 'value'], ['vaultOpts', 'object'], ['vaultOpts.*', 'value'],
  ['tierModels', 'object'], ['tierModels.*', 'value'],
  ['spend', 'object'], ['spend.days', 'object'], ['spend.days.*', 'object'], ['spend.days.*.*', 'object'],
  ['spend.days.*.*.in', 'counter'], ['spend.days.*.*.out', 'counter'], ['spend.days.*.*.n', 'counter'], ['spend.budget', 'value'], ['spend.warned', 'value'],
  ['saved', 'object'], ['saved.*', 'counter'],
  ['allowed', 'set'],                                         // the models Save tokens may use
  ...['theme', 'effort', 'provider', 'model', 'imageModel', 'modelPicked', 'maxTokens', 'autoTitle', 'fileHint', 'saveWeb', 'readLinks', 'webSearch',
    'research', 'saveTokens', 'saveExtreme', 'saveLocal', 'planMode', 'planReview', 'allModels'].map(k => [k, 'value']),
];
export const SETTINGS_SCHEMA = schemaOf(SETTINGS_ROWS);
// The projects (features/projects.js, features/kb.js): a list of {id, name, instructions, kb: [{id, name, size, at}]}.
// Either the list itself or {projects, _gone, asides}, so that the removals of projects can travel beside them.
export const PROJECTS_SCHEMA = schemaOf([
  ['', 'list'], ['#*', 'object'], ['#*.name', 'text'], ['#*.instructions', 'text'], ['#*.files', 'list'], ['#*.files#*', 'object'],
  ['#*.kb', 'list'], ['#*.kb#*', 'object'], ['#*.kb#*.name', 'text'], ['#*.color', 'value'], ['#*.icon', 'value'], ['#*.envId', 'value'],
  ['asides', 'asides'], ['_gone', 'gone'],
], p => (p.length && p[0].k === 'projects' ? p.slice(1) : p));

// The id of a list item, as text; an item without one is known by its value.
const idOf = x => (isObj(x) && (typeof x.id === 'string' || Number.isFinite(x.id)) ? String(x.id) : undefined);
const keyOfItem = x => { const id = idOf(x); return id !== undefined ? 'i:' + id : 'c:' + canon(x); };
const byKey = list => { const map = new Map(); for (const x of Array.isArray(list) ? list : []) { const k = keyOfItem(x); if (!map.has(k)) map.set(k, x); } return map; };
const own2 = (o, k) => (isObj(o) && own(o, k) ? o[k] : undefined);
// A kind that does not fit what both sides hold (an older or broken copy) gives way to what they hold.
const FITS = { object: isObj, gone: isObj, list: Array.isArray, set: Array.isArray, asides: Array.isArray };
function inferred(m, t) {
  const vs = [m, t].filter(v => v !== undefined);
  if (vs.some(v => typeof v === 'string')) return 'text';
  if (vs.length && vs.every(isObj)) return 'object';
  if (vs.length && vs.every(Array.isArray) && vs.some(a => a.length) && vs.every(a => a.every(x => idOf(x) !== undefined))) return 'list';
  return 'value';
}
function kindAt(st, parts, m, t) {
  const kind = st.kindOf(textOf(parts), parts), fit = FITS[kind];
  return kind && kind !== 'unknown' && (!fit || [m, t].every(v => v === undefined || fit(v))) ? kind : inferred(m, t);
}
// Is there a counter at or below this path in v? Then equal copies with a base still add (rule 6 does not apply).
function counterIn(st, parts, v) {
  if (st.kindOf(textOf(parts), parts) === 'counter') return true;
  if (isObj(v)) return Object.keys(v).some(k => counterIn(st, [...parts, { k }], v[k]));
  return Array.isArray(v) && v.some(x => idOf(x) !== undefined && counterIn(st, [...parts, { i: idOf(x) }], x));
}
const num = x => (Number.isFinite(x) ? x : 0);
// The kinds that are decided by their own rule wherever they are, also inside a value taken whole from one side.
function special(st, kind, m, t) {
  if (kind === 'device') return m;
  if (kind === 'lock') return t;
  return m === undefined && t === undefined ? undefined : mergePasswords(m, t, st.now).passwords;
}
const SPECIAL = new Set(['device', 'lock', 'passwords']);
// v, a value taken whole from one side (rules 3, 4, 6 and 7), with what is below it of those kinds put right: the
// device keys mine, the lock theirs, the saved passwords merged.
function whole(st, parts, v, m, t) {
  if (!isObj(v)) return v;
  let out = null;
  for (const k of new Set([...Object.keys(v), ...(isObj(m) ? Object.keys(m) : []), ...(isObj(t) ? Object.keys(t) : [])])) {
    const p = [...parts, { k }], kind = st.kindOf(textOf(p), p), had = own(v, k) ? v[k] : undefined;
    const x = SPECIAL.has(kind) ? special(st, kind, own2(m, k), own2(t, k)) : isObj(had) ? whole(st, p, had, own2(m, k), own2(t, k)) : had;
    if (x === had) continue;
    out = out || { ...v };
    if (x === undefined) delete out[k]; else put(out, k, x);
  }
  return out || v;
}
// The removals of the list items at the top: {listPath: [ids]}, each device adding an id at the end when the person
// removes the item. As one: the rows 3, 4, 6 and 7 as for any value, else the union of both, by list.
function goneOf(st, hasBase, b, m, t) {
  const g = x => (isObj(x) ? x : undefined), B = g(b), M = g(m), T = g(t);
  if (hasBase && st.same(M, B)) return T;
  if (hasBase && st.same(T, B)) return M;
  if (st.same(M, T) || !M || !T) return T || M;
  const out = {};
  for (const lp of new Set([...Object.keys(T), ...Object.keys(M)])) put(out, lp, [...(Array.isArray(T[lp]) ? T[lp] : []), ...(Array.isArray(M[lp]) ? M[lp] : [])]);
  return out;
}
// One list of removals: without the ids of items that stayed (a change beats a removal), each id once, at most 1000.
// Over 1000 the oldest go: an id counts as new as its newest place from the end of the lists it came from.
const GONE_MAX = 1000;
function goneList(ids, kept, sides) {
  const list = [...new Set((Array.isArray(ids) ? ids : []).filter(x => typeof x === 'string' || Number.isFinite(x)).map(String))].filter(id => !kept.has(id));
  if (list.length <= GONE_MAX) return list;
  const age = new Map();
  for (const side of sides) { const s = [...new Set((Array.isArray(side) ? side : []).map(String))]; s.forEach((id, n) => { const a = s.length - 1 - n; if (!age.has(id) || a < age.get(id)) age.set(id, a); }); }
  const keep = new Set(list.map((id, n) => [id, age.has(id) ? age.get(id) : Infinity, n]).sort((x, y) => x[1] - y[1] || x[2] - y[2]).slice(0, GONE_MAX).map(x => x[0]));
  return list.filter(id => keep.has(id));
}

// One path of the settings or the projects: the first rule of 5.3 that applies.
function node(st, parts, b, m, t, hasBase) {
  const kind = kindAt(st, parts, m, t);
  if (SPECIAL.has(kind)) return special(st, kind, m, t);                                  // rule 1, rule 2, the passwords
  if (kind === 'asides') return unionAsides(t, m);                                         // an aside is never merged away
  if (hasBase && st.same(m, b)) return whole(st, parts, t, m, t);                         // rule 3
  if (hasBase && st.same(t, b)) return whole(st, parts, m, m, t);                         // rule 4
  if (kind === 'counter') return hasBase ? Math.max(0, num(t) + (num(m) - num(b))) : Math.max(num(m), num(t));   // rule 5
  if (st.same(m, t) && !(hasBase && counterIn(st, parts, m))) return whole(st, parts, t, m, t);                 // rule 6
  if (m === undefined || t === undefined) return whole(st, parts, m === undefined ? t : m, m, t);               // rule 7
  if (kind === 'object') return object(st, parts, b, m, t, hasBase);                       // rule 8
  if (kind === 'list') return list(st, parts, b, m, t, hasBase);                           // rule 9
  if (kind === 'set') return mergeSet(hasBase ? b : undefined, m, t);                      // rule 10
  const path = textOf(parts);
  if (kind === 'text' && m !== '') st.asides.push(asideOf(path, m, st.at, st.dev, hasBase ? 'both-changed' : 'no-base'));   // rule 12
  else if (kind !== 'text') st.notes.push({ code: 'kept-theirs', path });                  // rule 11 (and gone below the top)
  return t;
}
// Rule 8: key by key, in theirs' order and then mine's. At the top the removals (_gone) are merged first, so that the
// lists below know them, and written last, without the ids of the items that stayed; the asides come last as well,
// with the ones this merge made.
function object(st, parts, b, m, t, hasBase) {
  const out = {}, top = parts.length === st.top, late = [];
  for (const k of new Set([...Object.keys(t), ...Object.keys(m), ...(top ? ['_gone', 'asides'] : [])])) {
    const p = [...parts, { k }], kind = st.kindOf(textOf(p), p);
    if (top && (kind === 'gone' || kind === 'asides')) { late.push([k, kind]); continue; }
    const v = node(st, p, hasBase ? own2(b, k) : undefined, own2(m, k), own2(t, k), hasBase);
    if (v !== undefined) put(out, k, v);
  }
  for (const [k, kind] of late) {
    if (kind === 'asides') { const v = unionAsides(own2(t, k), own2(m, k), st.asides); if (v.length || own(t, k) || own(m, k)) put(out, k, v); continue; }
    if (!st.gone) continue;
    const g = {};
    for (const lp of Object.keys(st.gone)) { const ids = goneList(st.gone[lp], st.kept.get(lp) || new Set(), [own2(own2(t, k), lp), own2(own2(m, k), lp)]); if (ids.length) put(g, lp, ids); }
    put(out, k, g);
  }
  return out;
}
// Rule 9: the items by id, theirs' order and then mine's new ones, each merged with its base item. An id among the
// removals (_gone) is left out, unless, with a base, the side that still has the item changed it since: then the item
// stays and its id leaves the removals. Without a base what is left out is kept aside (why: 'removed-elsewhere'), so a
// merge without a base can bring back nothing that was removed and lose no edit either.
function list(st, parts, b, m, t, hasBase) {
  const lp = textOf(parts), gone = new Set(st.gone && Array.isArray(st.gone[lp]) ? st.gone[lp].map(String) : []);
  const B = hasBase ? byKey(b) : null, M = byKey(m), T = byKey(t), out = [];
  for (const key of [...T.keys(), ...[...M.keys()].filter(k => !T.has(k))]) {
    const mi = M.get(key), ti = T.get(key), bi = B ? B.get(key) : undefined, id = key.startsWith('i:') ? key.slice(2) : undefined;
    const p = [...parts, { i: id !== undefined ? id : key.slice(2) }];
    if (id !== undefined && gone.has(id)) {
      if (hasBase && [mi, ti].some(x => x !== undefined && !st.same(x, bi))) { if (!st.kept.has(lp)) st.kept.set(lp, new Set()); st.kept.get(lp).add(id); }
      else {
        if (!hasBase) for (const x of mi !== undefined && ti !== undefined && st.same(mi, ti) ? [ti] : [mi, ti]) if (x !== undefined) st.asides.push(asideOf(textOf(p), x, st.at, st.dev, 'removed-elsewhere'));
        continue;
      }
    }
    const v = node(st, p, bi, mi, ti, hasBase);
    if (v !== undefined) out.push(v);
  }
  return out;
}

// The settings (or the projects) of this device and of the other side as one (5.3). base: what both grew from, or
// UNKNOWN (null and undefined count as none). schema: SETTINGS_SCHEMA, PROJECTS_SCHEMA, their names 'settings' and
// 'projects', or any function path → kind. path: where the values are, written before every path of an aside or a
// note ('' for the whole settings). ctx {now, dev}: the time and this device, for an aside and for the saved passwords
// (a deletion older than 90 days is forgotten); without them an aside has at 0 and dev '', and nothing is forgotten.
// Nothing here reads the clock, and nothing given is changed (the result may share parts with what was given).
// Gives {value, asides, notes}:
//   value   the merged value. At the top of the settings it holds the asides of both and the new ones (S.asides), and
//           the removals (_gone) as merged.
//   asides  the asides this merge made: {id, at, dev, path, value, why}, why 'both-changed', 'no-base' or
//           'removed-elsewhere'. Their id comes from their content: the same merge made twice gives one aside.
//   notes   {code: 'kept-theirs', path}: a switch or a pick both changed, where theirs stands (a stated limit, 11.2)
export function merge3(base, mine, theirs, schema, path = '', ctx) {
  const kindOf = typeof schema === 'function' ? schema : schema === 'settings' ? SETTINGS_SCHEMA : schema === 'projects' ? PROJECTS_SCHEMA : () => 'unknown';
  const hasBase = base !== UNKNOWN && base != null, parts = partsOf(path);
  const seen = new WeakMap(), same = (a, b) => canonText(a, seen) === canonText(b, seen);
  const st = { kindOf, same, top: parts.length, asides: [], notes: [], kept: new Map(), gone: null,
    at: ctx && Number.isFinite(ctx.now) ? ctx.now : 0, now: ctx && Number.isFinite(ctx.now) ? ctx.now : 0, dev: ctx && typeof ctx.dev === 'string' ? ctx.dev : '' };
  const goneKey = [...parts, { k: '_gone' }];
  if (isObj(mine) && isObj(theirs) && kindOf(textOf(goneKey), goneKey) === 'gone') st.gone = goneOf(st, hasBase, own2(base, '_gone'), own2(mine, '_gone'), own2(theirs, '_gone')) || null;
  const value = node(st, parts, hasBase ? base : undefined, mine, theirs, hasBase);
  return { value, asides: st.asides, notes: st.notes };
}

/* ---- Release 1: what a person changed in a form, and the model choice (SYNC-DESIGN 5.3, 5.10) ---- */

// The paths the person changed in a form (5.3). filled: what each field held when the form was filled; current: what
// it holds at Done. Objects are followed key by key ('keys.openai'); anything else counts as one value. A field changed
// and changed back is no change. Only these paths go into the settings, so a form filled before a pull cannot write its
// old values over what the pull brought (settings-form-overwrites-synced).
export function formChanges(filled, current) {
  const out = [];
  const walk = (at, f, c) => {
    if ((isObj(f) || isObj(c)) && (f === undefined || isObj(f)) && (c === undefined || isObj(c))) {
      for (const k of new Set([...Object.keys(c || {}), ...Object.keys(f || {})])) walk(at ? at + '.' + k : k, own2(f, k), own2(c, k));
    } else if (!sameValue(f, c)) out.push(at);
  };
  walk('', filled, current);
  return out;
}

// Which service and model a chat goes to (5.10), from stored, the choice in the settings ({provider, model}); lists,
// the models of each service (by service, or a function of it; models as {id} or ids), the one the caller would pick
// first at the front; locked: encryption is on and the vault is not open; loaded: the settings and the lists are there
// to judge by; ready: whether a service can be used (a function, or the list of ready services in their order). The
// first ready service is the first in that list, else in the order of lists. picked: what the person chose just now.
// Gives {provider, model, auto, save}:
//   locked or not loaded           the stored choice as it is
//   a ready service, model listed  the stored choice (also when its list is not known yet: it cannot be judged)
//   a ready service, model not     that service and the first of its list, auto
//   a service that is not ready    the first ready service and its first model, auto (none ready: the stored choice)
// auto: a fallback this device uses for now; it goes to the device's own S._auto, never into the stored choice. save is
// true only for picked, the person's choice: nothing else ever changes the stored choice (lock-resets-model).
export function chooseModel({ stored, lists, locked, loaded, ready, picked } = {}) {
  if (isObj(picked)) return { provider: picked.provider, model: picked.model, auto: false, save: true };
  const s = isObj(stored) ? stored : {}, keep = { provider: s.provider, model: s.model, auto: false, save: false };
  if (locked || !loaded) return keep;
  const listOf = p => {
    const l = typeof lists === 'function' ? lists(p) : own2(lists, p);
    return (Array.isArray(l) ? l : []).map(x => (isObj(x) ? x.id : x)).filter(id => typeof id === 'string' && id);
  };
  const order = Array.isArray(ready) ? ready : ready instanceof Set ? [...ready] : isObj(lists) ? Object.keys(lists) : [];
  const isReady = typeof ready === 'function' ? p => typeof p === 'string' && !!ready(p) : Array.isArray(ready) || ready instanceof Set ? p => order.includes(p) : () => false;
  if (isReady(s.provider)) {
    const l = listOf(s.provider);
    return !l.length || l.includes(s.model) ? keep : { provider: s.provider, model: l[0], auto: true, save: false };
  }
  const p = order.find(x => x !== s.provider && isReady(x));
  return p === undefined ? keep : { provider: p, model: listOf(p)[0] || '', auto: true, save: false };
}

/* ---- The settings ---- */

// What to do with the settings the server sent. dirty: the settings were changed here since the last sync.
// first: this browser syncs for the first time (or for the first time after it had to start over).
// moved: the server's lock is not the one this device last saw there: another device turned encryption on or off, or
// changed the passphrase, since. Settings changed here then sync as on a first sync, so that the account's lock wins:
// kept, they would go up over it, without the lock or with the old one (and saved passwords would go on every device).
//   'keep'    changed here: they stay, and go up with the next push
//   'take'    not changed here: the server's replace them
//   'mix'     changed here before the first sync, or before this device learned of the lock that moved: the server's
//             replace them, but the keys only this device has are kept, and the mix goes up with the next push
//   'relock'  encryption was turned on, or the passphrase changed, on another device: this device takes the new lock
//             and has to be unlocked with that passphrase before anything else is read
export function settingsVerdict(serverLock, localLock, dirty, first, moved = false) {
  if (dirty && !first && !moved) return 'keep';
  if (serverLock && JSON.stringify(serverLock) !== JSON.stringify(localLock || null)) return 'relock';
  return dirty ? 'mix' : 'take';
}

// What the settings here get when the server's are taken. values: everything the server sent, except that the state
// of the sidebar stays as it is here, that settings without a usable memory keep the memory of this device, and that
// saved passwords never come from the readable settings (with encryption on they come from the vault, merged with
// those of this device; without it there are none). vault: the sealed secrets the server sent along. lockOff:
// encryption was turned off on another device.
export function settingsToTake(local, server) {
  const { vault, ...values } = server;
  delete values.passwords;
  values.sideClosed = local.sideClosed;
  const memory = 'memory' in values ? values.memory : local.memory;
  if (!memory || !Array.isArray(memory.items)) values.memory = local.memory || { on: true, items: [] };
  return { values, vault, lockOff: !('lock' in server) };
}

// The secrets (secrets.js says which settings they are): with encryption on they are not among the settings the
// server can read, but in the sealed vault next to them. This is what a device has of them before it takes the
// server's settings; the keys are copied, because the settings get other keys before these are used.
export const secretsOf = settings => ({ ...secretsIn(settings), keys: { ...settings.keys } });
// With encryption on, the secrets come from the vault the server sent (opened) when it could be opened here.
// Otherwise this device keeps the ones it had (mine). A vault sealed by an older version has no addresses: those of this
// device stay then, never the ones the server can read (whoever changed those without the passphrase would get the keys).
export const secretsToUse = (opened, mine) => opened ? { ...addressesIn(mine), ...secretsFrom(opened) } : mine;
// For the verdict 'mix': the keys of both. Where both have a key for the same provider, the one that was taken wins.
export const keysOfBoth = (here, taken) => ({ ...here, ...taken });

/* ---- The saved passwords ---- */

// Saved passwords (core/passwords.js) are not taken whole like the other secrets: two devices may each have added,
// changed or deleted some since they last synced, and the settings go up whole. So the saved passwords of this device
// and those of the server's vault are merged, item by item, on every verdict but 'relock' (that device cannot open the
// server's vault until it is unlocked with the other passphrase; its next pull merges).

// Does this side (settings, secrets or an opened vault) have saved passwords? Without them on either side nothing is
// merged, so that settings without saved passwords stay exactly as they were.
export const hasPasswords = x => !!x && typeof x === 'object' && 'passwords' in x;
// On 'keep' the settings here go up over the server's. Their saved passwords first take in those of the server's vault,
// when this device can open it: encryption is on here, with the same lock as the server's. (On 'take' and 'mix' that
// says too whether the vault is opened: with another lock there is no key here for it.)
export const mergesOnKeep = (serverLock, localLock) => !!localLock && JSON.stringify(serverLock) === JSON.stringify(localLock);

// A deletion is kept for 90 days, so that a device that was away for less than that still learns of it.
const FORGET_AFTER = 90 * 24 * 60 * 60 * 1000;
// Saved passwords in the shape the merge works on, whatever a device holds: secrets.js says what that shape is.
const tidied = p => secretsFrom({ passwords: p }).passwords;
// A time as a number; one that is missing or broken counts as the oldest there can be.
const timeOf = t => Number.isFinite(t) ? t : 0;
// What a copy of the saved passwords holds, whatever the order: each item as the version it is (its id and time) and
// each deletion (its id and time). forgotten: the deletions the merge forgot for their age, which count for nothing.
const contents = (p, forgotten) => JSON.stringify([p.items.map(x => JSON.stringify([x.id, timeOf(x.updatedAt)])).sort(),
  p.gone.filter(g => !forgotten.has(g.id)).map(g => JSON.stringify([g.id, timeOf(g.at)])).sort()]);

// The saved passwords of this device (mine) and of the server's vault (theirs), { items, gone } each or undefined, as
// one. now: the time it is (the merge does not read the clock itself).
//   items     the items of both, by id; where both have one, the newer version (updatedAt) wins, and on the same time
//             the one of this device. This device's items come first, in their order, then the server's.
//   gone      the deletions of both ({ id, at }), the latest per id. A deletion wins over a version made at or before
//             its time; a version made later wins, and the deletion goes. Deletions older than 90 days are forgotten.
// sendBack: the server's copy lacks something of the result (an item, a newer version or a deletion), so the settings
// have to go up again. gained: this device's copy did. Forgetting an old deletion is no reason for either: every
// device forgets it in its own time, and counting it would let two devices whose clocks differ send it to and fro.
// Neither the order of the lists nor two different versions with the same time count either: on a tie each device
// keeps its own, and counting it would make both send their own for ever.
export function mergePasswords(mine, theirs, now) {
  const here = tidied(mine), there = tidied(theirs), items = new Map(), gone = new Map(), forgotten = new Set();
  for (const x of [...here.items, ...there.items]) { const y = items.get(x.id); if (!y || timeOf(x.updatedAt) > timeOf(y.updatedAt)) items.set(x.id, x); }
  for (const g of [...here.gone, ...there.gone]) { const h = gone.get(g.id); if (!h || timeOf(g.at) > timeOf(h.at)) gone.set(g.id, g); }
  for (const [id, g] of gone) {
    if (items.has(id)) { if (timeOf(items.get(id).updatedAt) <= timeOf(g.at)) items.delete(id); else { gone.delete(id); continue; } }
    if (now - timeOf(g.at) > FORGET_AFTER) { gone.delete(id); forgotten.add(id); }
  }
  const passwords = { items: [...items.values()], gone: [...gone.values()] }, after = contents(passwords, forgotten);
  return { passwords, sendBack: contents(there, forgotten) !== after, gained: contents(here, forgotten) !== after };
}

/* ---- The projects ---- */

// The list of projects after the server's list (theirs) came in. Not changed here since the last sync (changedHere):
// the server's list replaces the one here. Changed here: the list here stays as it is, so that the change goes up with
// the next push, and only gains the projects of the server it does not know.
export const projectsAfterPull = (here, theirs, changedHere) => changedHere ? here.concat(theirs.filter(unknownTo(here))) : theirs;
// The test for one project of the server's list: does the list here not know it? A project is known by its id, and the
// ids are those the list has at the moment this is asked.
export function unknownTo(projects) { const ids = new Set(projects.map(p => p.id)); return p => !ids.has(p.id); }

/* ---- The chats ---- */

// What the server sent is a chat only with an id and a list of messages (what could not be opened is null).
export const isChat = x => !!(x && x.id && Array.isArray(x.messages));
// A private chat never leaves this browser. A chat that had to be shortened here (storage was full) is not sent
// either: the full one is on the server.
export const syncable = chat => !chat.private && !chat._slim;
// The server sent a chat that is here too (local; undefined when it is not). The one here stays when it was changed
// since the last sync (its signature is no longer synced, the one it had then) and is not older than the server's.
// In every other case the server's replaces it; a shortened copy always gives way.
export const localChatWins = (local, server, synced, sigOf) =>
  !!local && !local._slim && synced !== sigOf(local) && (local.updatedAt || 0) >= (server.updatedAt || 0);
// A chat that is here was deleted on another device. It goes here too, unless it was changed here since the last
// sync. A chat without a signature of a last sync goes as well.
export const deleteApplies = (local, synced, sigOf) => !synced || synced === sigOf(local);
// The chats that went up or came down once (sigs: their signatures by id) and are no longer here were deleted
// here: their ids go to the server as deletes.
export function deletedHere(sigs, chats) { const live = new Set(chats.map(c => c.id)); return Object.keys(sigs).filter(id => !live.has(id)); }
// The chats a device had before it joined an encrypted account (carried) are put back after it is unlocked. This
// gives the ones to add to chats, the list as it is after the pull: where the server has a chat with the same id,
// the server's stays.
export function carriedBack(chats, carried) {
  const add = [];
  for (const c of carried) { const same = x => x.id === c.id; if (!chats.some(same) && !add.some(same)) add.push(c); }
  return add;
}

/* ---- What goes up ---- */

// The size of a chat as it goes over the line.
export const wireSize = c => JSON.stringify(c).length;
// The requests that carry the changed chats (put) and the deletes (del) to the server, one { put, del } at a time.
// Chats go together until the next would take the request over 8 MB; a chat that is bigger by itself goes alone. The
// deletes go with the last request. A chat over 95 MB is not sent at all (Cloudflare limit: 100 MB per request):
// tooBig(chat) is called when its turn comes, so after the requests before it and before the ones after it.
// A chat is measured only when its turn comes, because it can change while an earlier request is on its way.
export function* uploadBatches(put, del, { tooBig, sizeOf = wireSize }) {
  let batch = [], size = 0;
  for (const c of put) {
    const n = sizeOf(c);
    if (n > 95e6) { tooBig(c); continue; }
    if (batch.length && size + n > 8e6) { yield { put: batch, del: [] }; batch = []; size = 0; }
    batch.push(c); size += n;
  }
  if (batch.length || del.length) yield { put: batch, del };
}
