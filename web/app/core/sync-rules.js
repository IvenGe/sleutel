// The rules of sync: which version of the settings and of the projects wins when this device and the server differ,
// and which chats come back after an encrypted account was joined. And the rules of Release 1
// (SYNC-DESIGN 5.1): the signature of a value, a chat as it travels, the kind of each field of a chat, what a chat's
// base keeps, how two lists of a set become one, whether the server's copy grew from this device's, the digest of the
// live chats and which chats changed here; the merges (5.2, 5.3), and the page of Release 1 on them (5.9, 5.12, 6.6):
// the start check, the pull, the push and its answers, the shortened copy, sign-out, another account and the lock.

// Every function only looks at what it is given and answers. None changes what it is given, and nothing here touches
// the page, the storage, the network or the clock: core/sync.js asks, and does what the answer says.
import { addressesIn, secretsFrom, secretsIn } from './secrets.js';
import { computersOf, mainOf, mergeStamps, mergeSwitches, stampsOf } from './computers.js';

/* ---- Has it changed here since the last sync? ---- */

// A short signature of a text (FNV-1a, and the length). Sync remembers the signature of the settings, of the
// projects and of every chat as they last went up or came down: another signature now means "changed here since".
// Release 1 reads the notes today's page wrote with it (sync.v1: sig, set, proj), so its outputs stay these for good
// (test/unit/legacy-hash.test.js pins them).
export const legacyHash = s => { let h = 0x811c9dc5; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193); } return (h >>> 0).toString(36) + '.' + s.length; };
// The tag goes into every signature, so a new passphrase or lock state re-sends everything.
export const lockTag = settings => settings.lock ? settings.lock.salt : '';
export const signature = (tag, value) => legacyHash(tag + JSON.stringify(value));
// The settings that sync: all but what each device keeps for itself (the paths SETTINGS_SCHEMA calls device: the state
// of the sidebar, the lists of models it fetched, the image models it was given, the efforts the models took and the
// model it falls back to on its own, _auto). They are left out of what goes up, of the signature the notes keep (set),
// and of what a device takes, so that a list of models fetched anew is no change of the settings (the page-load hole
// of settings-last-writer-wins). The models a person took from a catalog (OpenRouter) are a choice, and sync.
// Saved passwords only sync while encryption is on (sealed, see core/wire.js): settings without a lock never carry them,
// whatever S holds; and settings with a lock never carry the proof that encryption was turned off (lockEnd, below), so
// that turning it on again removes it from the account. With a lock the asides (S.asides, what a merge kept aside) belong to the sealed part: until the
// vault holds them they stay out of what goes up, which the server would refuse readable (secretsPlain).
// A model this device uses for now in place of the stored choice (chat/models.js marks it in S._auto, with the choice it
// stands in for) is not sent: while it is in place, the stored choice goes up (5.10, lock-resets-model).
export function syncedSettings(s) {
  const out = {};
  for (const k of Object.keys(s)) {
    const kind = SETTINGS_SCHEMA(k, [{ k }]);
    if (kind === 'device') continue;
    if (k === 'models' && isObj(s.models)) {
      const kept = Object.keys(s.models).filter(p => SETTINGS_SCHEMA('', [{ k }, { k: p }]) !== 'device');
      if (kept.length) put(out, k, Object.fromEntries(kept.map(p => [p, s.models[p]])));
      continue;
    }
    put(out, k, s[k]);
  }
  if (!out.lock) delete out.passwords; else { delete out.asides; delete out.lockEnd; }
  const a = s._auto;
  if (isObj(a) && isObj(a.stored) && s.provider === a.provider && s.model === a.model) {
    for (const k of ['provider', 'model']) { if (a.stored[k] === undefined) delete out[k]; else put(out, k, a.stored[k]); }
  }
  return out;
}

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
  //   the main one of them (derivedEnvId below), the last, with no aside; with none, a choice as before. A move of a
  //   page that knows only envId is kept, as the main one (mergeChat).
  ['envId', 'derived'],
  ['labels', 'set'], ['maskWords', 'set'],
  // * maskKeep (features/mask.js openMaskPanel): the hidden values the person sends as they are. Like maskWords, a set:
  //   a value marked on either device is sent as it is, and a mark one side took away goes.
  ['maskKeep', 'set'],
  // * computers (MULTI-COMPUTER 2.5): the computers switched on, the main one last; [] means none, a missing key is an
  //   older page's chat. A set, in theirs' order and then what only mine added (mergeSet); without a base, by the times
  //   the computers were switched (computersAt, core/computers.js mergeSwitches).
  ['computers', 'set'],
  // * computersAt (core/computers.js switched): when each computer was last switched on or off. Derived: each one's
  //   latest time of both copies (mergeStamps).
  ['computersAt', 'derived'],
  // * namesSeen (features/mask.js): the marks of the texts the local model already read for names. Like maskWords, a
  //   set: a text read on either device was read, and a mark one side took away (forgotten) goes.
  ['namesSeen', 'set'],
  // * cut (core/cut.js): the marks of the messages the person deleted (cutMark), so that a copy that still holds one does
  //   not bring it back (mergeChat). A set: a delete on either device stands; a mark one side let go (the oldest, past
  //   CUT_MAX) goes.
  ['cut', 'set'],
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
// this device showed (theirsShown: the one theirs showed, for a proposal of an old page merged into the chat here); a
// tail that is the start of another is not added twice (the longer one stays); versions either side already had are
// kept.
export function fork(M, T, p, theirsShown = false) {
  const t = versionsAt(T, p), m = versionsAt(M, p), list = t.list.slice();
  let shown = t.vi;
  m.list.forEach((tail, k) => {
    let at = list.findIndex(x => startsWith(x, tail));
    if (at < 0) { at = list.findIndex(x => startsWith(tail, x)); if (at >= 0) list[at] = tail; else at = list.push(tail) - 1; }
    if (k === m.vi && !theirsShown) shown = at;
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
export function unionAsides(...lists) {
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

// A message the person deleted (core/cut.js, ui/message-delete.js) is marked in chat.cut by what it says and what stood
// before it when it went: cutMark(prev, m), the signatures of the marks of both apart, 'p.s' (markOf: '' for no
// message), so that a message whose neighbour before it had gone first, here or on the other device, is still known. A
// message marks by its role, the texts of its text blocks that are no file (no fileName, no dropped mark), the name of
// every file in it and the scheduled task it came from: so a file moved to the Sleutel server, and the shortened copy of
// a picture, a document or a text file that a full storage kept (slimChat), mark as the whole message does. A typed text
// over 256 KB that a shortened copy left out marks otherwise (a stated limit: the deleting side refuses a shortened chat,
// and a merge gives a shortened copy its texts back first, unslim). Messages that mark alike are counted (core/cut.js),
// and a mark takes no more messages than went with it. Stated limits as well, all of messages with the very same text
// after messages with the very same text, which no mark tells apart: a question and its reply with the very texts of a
// deleted pair, after the same message (or after one that went before it), on a device that had not seen the delete,
// go with it; of two such messages (or pairs) in one chat the one that went may not be the one taken from the other
// copy, which then stands beside this one as a version (a 'Done.' after a 'yes' twice; or once the messages between
// went, 'continue' and 'Done.' twice); and a lone question or reply asked on one device can go by the mark of one with
// its very text that the other device asked and deleted before the two copies met (so it was never on the first), when it
// stands after the very same texts or where that one would stand once the messages that went are left out: the one of
// these limits that loses a message. Two devices that each delete one of two such messages before they meet name both
// marks alike, so neither copy is filtered and both come back, as versions. And a page from before chat.cut merges
// without this rule (cut is an unknown field there, kept as text), so it can bring a deleted message back once, as a
// version, and where its copy and the other hold different marks it may keep one of them aside.
function markOf(m) {
  if (!isObj(m)) return '';
  const blocks = Array.isArray(m.content) ? m.content.filter(isObj) : typeof m.content === 'string' ? [{ type: 'text', text: m.content }] : [];
  return [typeof m.role === 'string' ? m.role : '',
    blocks.filter(b => b.type === 'text' && typeof b.text === 'string' && b.fileName === undefined && !b.dropped).map(b => b.text),
    blocks.filter(b => typeof b.fileName === 'string').map(b => b.fileName),
    typeof m.task === 'string' ? m.task : null];
}
const sigMark = m => sigOf(markOf(m));
export const cutMark = (prev, m) => sigMark(prev) + '.' + sigMark(m);
// Marks by the message they name: its signature → what stood before it when it went (a signature) → how many messages
// went so. core/cut.js counts the messages that mark alike: 'p.s', 'p.s~2', 'p.s~3' are three.
function byMessage(marks) {
  const by = new Map(), seen = new Set();
  for (const x of Array.isArray(marks) ? marks : []) {
    const at = typeof x === 'string' ? x.indexOf('.') : -1;
    if (at < 0 || seen.has(x)) continue;
    seen.add(x);
    const rest = x.slice(at + 1), n = rest.indexOf('~'), s = n < 0 ? rest : rest.slice(0, n), p = x.slice(0, at);
    if (!by.has(s)) by.set(s, new Map());
    by.get(s).set(p, (by.get(s).get(p) || 0) + 1);
  }
  return by;
}
// The filter of withoutCut for those marks; own: the marks of the copy the list is from, which say what stood before a
// message that went there. One filter for a list and the tails of its versions (cutAll), so that a mark taken in one of
// them is taken.
function cutter(marks, own) {
  const wanted = byMessage(marks), before = byMessage(own), taken = new Map(), reach = new Map();
  // p, and what stood before p when p itself went from this copy, and before that (a chain of deletes): a message that
  // went from the other copy stood before the one marked there, so it is still on this list unless it went here too.
  // Not the other copy's own marks: a message there that reads like one on this list would lead to what stood before
  // that one, and take a mark for a message nobody deleted (a second 'OK.' after a 'continue').
  const reachOf = p => {
    if (!reach.has(p)) {
      const seen = new Set(), todo = [p];
      while (todo.length) { const q = todo.pop(); if (seen.has(q)) continue; seen.add(q); for (const r of (before.get(q) || new Map()).keys()) todo.push(r); }
      reach.set(p, seen);
    }
    return reach.get(p);
  };
  const cut = (list, prev) => {
    if (!Array.isArray(list) || !wanted.size) return list;
    const sig = list.map(sigMark), first = sigMark(prev), gone = list.map(() => false);
    // The last message before k that is still there (-1: none; prev stands before the list).
    const lastKept = k => { let p = k - 1; while (p >= 0 && gone[p]) p--; return p; };
    // The mark message k takes ('' for none), with the marks taken so far (used): one that names it with what stood
    // before it when it went, of which not every message has been taken yet. What stood there is one of the messages
    // from the one before it here back to low, the last one kept (those between went before it, so one of them may
    // have stood there then), prev for the first of the list, or a message that went from this copy after one of those.
    // The nearest of them first: a message that reads like an earlier one that went takes the mark of its own place.
    // So a mark takes at most as many messages as went with it: a second lone 'yes' after a deleted one stays.
    const take = (k, low, used) => {
      const from = wanted.get(sig[k]);
      if (!from) return '';
      for (let p = k - 1; p >= low; p--) {
        const here = p < 0 ? first : sig[p];
        for (const [c, n] of from) {
          const key = c + '.' + sig[k];
          if ((used.get(key) || 0) < n && reachOf(c).has(here)) return key;
        }
      }
      return '';
    };
    const use = (used, key) => used.set(key, (used.get(key) || 0) + 1);
    // Each question with the replies after it, up to the next question, [from, to, a question?]; a reply before the
    // first question stands alone.
    const groups = [];
    for (let i = 0; i < list.length;) {
      const q = isObj(list[i]) && list[i].role === 'user';
      let j = i + 1;
      if (q) while (j < list.length && !(isObj(list[j]) && list[j].role === 'user')) j++;
      groups.push([i, j, q]); i = j;
    }
    // Whole questions with their replies first (Delete message takes them together), then replies alone (Delete
    // reply), and again until nothing more goes: a reply that went alone can bring a question after it next to what
    // stood before it when it went. A question goes with its replies only when every one of them takes a mark; they
    // are tried on a copy of what was taken, which counts only if they go. So a reply that reads like one of a
    // deleted pair does not take that pair's mark before the pair itself is found (two 'yes', 'Done.' pairs).
    for (let more = true; more;) {
      more = false;
      for (const [i, j, q] of groups) {
        if (!q || gone[i] || !wanted.has(sig[i])) continue;
        const low = lastKept(i), trial = new Map(taken);
        let all = true;
        for (let k = i; k < j && all; k++) if (!gone[k]) { const key = take(k, low, trial); if (key) use(trial, key); else all = false; }
        if (!all) continue;
        trial.forEach((n, key) => taken.set(key, n)); gone.fill(true, i, j); more = true;
      }
      for (const [i, j, q] of groups) for (let k = q ? i + 1 : i; k < j; k++) {
        if (gone[k]) continue;
        const key = take(k, lastKept(k), taken);
        if (key) { use(taken, key); gone[k] = true; more = true; }
      }
    }
    const out = list.filter((_, k) => !gone[k]);
    return out.length === list.length ? list : out;
  };
  cut.none = !wanted.size;
  return cut;
}
// The messages of list without those marks names: a question with the replies after it, up to the next question, when
// every one of them is marked, and a reply on its own when it is. So a question with the text of a deleted one, asked
// after the same message on a device that had not seen the delete, stays with its own reply (its reply marks otherwise).
// prev: the message before the list (none for a chat's own); own: as cutter (none: no chain). list itself when nothing
// goes.
export function withoutCut(list, marks, prev, own) { return cutter(marks, own)(list, prev); }
// withoutCut for the tails of the versions as well (chat/versions.js): another device keeps the tail of a version it
// does not show as it was, with what was deleted in it since. A tail left without messages goes; one version left is
// none. The tail of the version shown is the list itself, which the page brings up to date when it switches away.
function cutAll(cut, list, prev) {
  const top = cut(list, prev);
  if (cut.none || !Array.isArray(top)) return top;
  let changed = top !== list;
  const out = top.map((m, i) => {
    if (!isObj(m) || !Array.isArray(m.versions) || !m.versions.length) return m;
    const vi = Number.isInteger(m.vi) && m.vi >= 0 && m.vi < m.versions.length ? m.vi : m.versions.length - 1, at = i ? top[i - 1] : prev;
    const vs = m.versions.map((t, k) => (k === vi || !Array.isArray(t) ? t : cutAll(cut, t, at)));
    if (vs.every((t, k) => t === m.versions[k])) return m;
    changed = true;
    const keep = vs.map((_, k) => k).filter(k => k === vi || !Array.isArray(vs[k]) || vs[k].length);
    return keep.length < 2 ? stripV(m) : { ...m, versions: keep.map(k => vs[k]), vi: keep.indexOf(vi) };
  });
  return changed ? out : list;
}

// Two copies of one chat as one (5.2). base: baseOf of what both grew from, or UNKNOWN. mine: the copy here. theirs:
// the copy from the server, a proposal or another tab. ctx {now, dev, shown}: the time and this device, written into an
// aside (without them an aside has at 0 and dev ''); shown 'theirs' keeps the version theirs showed where the messages
// fork (p1Legacy: the chat here is theirs, and what it shows stays shown), else the one mine showed. Nothing here reads the clock, and nothing given is changed.
// Gives {kind, chat, asides, notes}: one chat, as it travels (without local marks and pending), never a second copy:
//   kind    'same' (both copies travel the same), 'theirs' or 'mine' (the result is that copy), else 'merged'
//   asides  the asides this merge added to chat.asides (not those either copy had already)
//   notes   {code: 'forked', at}: messages became versions from message at on;
//           {code: 'kept-theirs', path}: a value of a map that both set differently, theirs kept
// Messages: the longer when one holds all of the other, a scheduled task's results added after this device's messages
// (also when the server took out the task's oldest runs meanwhile: withoutCutRuns), else versions (fork). Every other field by its kind (fieldKind): numbers and flags by max, min and or, sets by
// mergeSet, maps key by key, asides by id; a text, a choice or an unknown key keeps theirs and puts mine aside (why:
// 'both-changed', or 'no-base' when it cannot be known who changed it). envId follows the merged computers when some
// are switched on (MULTI-COMPUTER 2.5), with no aside. A chat's updatedAt is the larger of the two, never the time of
// the merge: switching a computer on or off does not move a chat up the list.
// The chat of a scheduled task that this device changed while the server ran the task: the server keeps what the person
// wrote and, past TASK_KEEP messages, takes out only the oldest runs of the task it runs (api/lib/tasks.js
// withoutOldRuns: KEEP_MESSAGES), then adds the new run at the end. theirs then holds mine in order without the oldest
// task messages of that task, and after that only that task's messages. Gives mine without those, then the ones theirs
// added (one here already is not added again): no versions. Taken for the server's cut only when it can be one: the
// server's copy as it came (held: before the messages this device deleted are taken out of it) holds at least
// TASK_KEEP - 1 messages (the server cuts down to 400, or 399 as it takes a run's question and answer together), what
// theirs lacks are plain messages of that task (no versions, not edited here: those hold words of the person) that it
// holds nowhere (a copy that holds them further on is older than mine, as after the server went back to last night's
// copy: nothing of mine goes then), and the oldest of it here (before them, only what the server keeps too: a run that
// holds words of the person, whole, that is a message of the task with versions or edited, and the other message of its
// run, or a question whose answer has no task mark, asked again or edited). A message without a task is never left out.
// null for any other copy (one the server went back to from a backup lacks newer runs, not the oldest), and when theirs
// lacks none of mine (a run added after this device's messages, in mergeChat).
const TASK_KEEP = 400;
function withoutCutRuns(M, mt, T, tt, held = T.length) {
  if (held < TASK_KEEP - 1) return null;
  const cut = new Set();
  let i = 0, j = 0;
  while (i < M.length && j < T.length) {
    if (mt[i] === tt[j]) { i++; j++; } else if (isObj(M[i]) && M[i].task) cut.add(i++); else break;
  }
  const added = T.slice(j), id = added.length && isObj(added[0]) ? added[0].task : undefined;
  if (!cut.size || !id || !added.every(x => isObj(x) && x.task === id)) return null;
  const inTheirs = new Set(tt);
  for (const k of cut) if (inTheirs.has(mt[k])) return null;   // theirs holds it further on: no cut of the server
  const plain = m => isObj(m) && m.task === id && m.versions === undefined && m.edited === undefined, last = Math.max(...cut);
  for (let k = 0; k <= last; k++) {
    const m = M[k];
    if (cut.has(k)) { if (!plain(m)) return null; continue; }
    // The person's message, another task's, or one of the task that holds words of the person: the server keeps it.
    if (!plain(m)) continue;
    const next = M[k + 1], prev = M[k - 1];
    const withAnswer = m.role === 'user' && isObj(next) && next.role === 'assistant' && !plain(next);
    const withQuestion = m.role === 'assistant' && isObj(prev) && prev.role === 'user' && prev.task === id && !plain(prev);
    if (!withAnswer && !withQuestion) return null;       // an older run of the task stayed: no cut of the oldest ones
  }
  const here = new Set(mt), fresh = added.filter((x, k) => !here.has(tt[j + k]));
  return [...M.filter((x, k) => !cut.has(k)), ...fresh];
}
export function mergeChat(base, mine, theirs, ctx) {
  const at = ctx && Number.isFinite(ctx.now) ? ctx.now : 0, dev = ctx && typeof ctx.dev === 'string' ? ctx.dev : '';
  const wm = wire(mine), wt = wire(theirs);
  if (!isObj(wt)) return { kind: 'mine', chat: wm, asides: [], notes: [] };
  if (!isObj(wm)) return { kind: 'theirs', chat: wt, asides: [], notes: [] };
  const b = knownBase(base) ? base : null, f = b ? b.f : null;
  const givenM = Array.isArray(wm.messages) ? wm.messages : [], givenT = Array.isArray(wt.messages) ? wt.messages : [];
  const gm = textsOf(givenM), gt = textsOf(givenT), mText = chatText(wm, gm), tText = chatText(wt, gt);
  if (mText === tText) return { kind: 'same', chat: wt, asides: [], notes: [] };
  if (b && sig36(mText) === b.sig) return { kind: 'theirs', chat: wt, asides: [], notes: [] };
  if (b && sig36(tText) === b.sig) return { kind: 'mine', chat: wm, asides: [], notes: [] };

  // A message deleted on one side (cut) leaves the other side's copy before the message rules, also from the versions it
  // keeps: mine without the marks theirs has and mine lacks, theirs without those mine has and theirs lacks, each read
  // with the messages of its own list, and its own marks saying what stood before a message that went from it. Not a
  // side by its own marks: a second message just like the deleted one, which moved up to its place, stays. mText and tText stay
  // those of the copies as given, so that 'theirs' or 'mine' below is only ever that copy as it came; a copy the filter
  // changed comes out 'merged'. cut itself merges as a set, below.
  const cm = new Set(Array.isArray(wm.cut) ? wm.cut : []), ct = new Set(Array.isArray(wt.cut) ? wt.cut : []);
  const M = cutAll(cutter([...ct].filter(x => !cm.has(x)), [...cm]), givenM), T = cutAll(cutter([...cm].filter(x => !ct.has(x)), [...ct]), givenT);
  const mt = textsOf(M), tt = textsOf(T);

  // The messages (5.2 step 3). Who changed the conversation since the base is read from the copies as given: a copy
  // the filter left reading like the base may still hold what it asked since (the very texts of a pair the other side
  // deleted, asked again), which the rules after it keep.
  const notes = [], B = f && own(f, 'messages') ? f.messages : undefined, p = lcpOf(mt, tt);
  let messages, runsCut;
  if (p === mt.length && p === tt.length) messages = T;
  else if (b && sig36(listText(gm)) === B) messages = T;              // only they changed the conversation
  else if (b && sig36(listText(gt)) === B) messages = M;              // only this device did
  else if (p === mt.length) messages = T;                             // theirs holds all of mine and more
  else if (p === tt.length) messages = M;
  else if ((runsCut = withoutCutRuns(M, mt, T, tt, givenT.length))) messages = runsCut;
  else if (T.slice(p).every(x => isObj(x) && !!x.task)) {
    // The server added a scheduled task's question and result (api/lib/tasks.js) to the copy it had: they go after
    // this device's messages. One that is here already (this copy was merged before, without a base) is not added again.
    const here = new Set(mt), added = T.slice(p).filter((x, k) => !here.has(tt[p + k]));
    messages = added.length ? [...M, ...added] : M;
  } else { messages = fork(M, T, p, !!ctx && ctx.shown === 'theirs'); notes.push({ code: 'forked', at: p }); }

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
    // The computers without a base (Release 1, 5.12 row 6): a union would bring back a computer switched off on one
    // device whenever the other one wrote anything in the chat, and the next message would run commands on it again.
    else if (kind === 'set') v = k === 'computers' && !b ? mergeSwitches(wm, wt) : mergeSetField(k, f && own(f, k) ? f[k] : undefined, m, t, !!b);
    else if (kind === 'map') v = mergeMap(k, f && own(f, k) ? f[k] : undefined, m, t, !!b, notes);
    else { v = t; setAside(k, m); }                                    // text, choice, unknown
    value.set(k, v);
  }
  // envId is the main one of the merged computers, the last of them: a value one side changed (settled) is not kept for
  // itself, as the other side may have switched that computer off. Kept is a move of a page that knows only envId: a
  // copy whose envId is not the last of its own list, which computersOf reads as the main one. It goes last in the list,
  // so that envId is the last key here too, unless the base says that side did not change it, or the other copy has
  // that computer off and switched it later than the moving copy knew (a copy that still holds an old move does not
  // bring it back; a pick made after the moving copy pulled that switch is newer, and is kept). A copy without a list
  // (an older page's proposal, p1Legacy) whose envId would be lost has it kept aside, as before: not when that computer
  // is still on in the merged chat (a chat pinned by envId alone, whose other copy switched one more on), nor when the
  // other copy switched it off later than that copy knew.
  const offSince = (y, x, v) => stampsOf(y)[v] > (stampsOf(x)[v] || 0) && !(Array.isArray(y.computers) && y.computers.includes(v));
  const movedIn = (x, y, v) => {
    if (!Array.isArray(x.computers) || typeof v !== 'string') return false;
    const read = computersOf(x), own = computersOf({ computers: x.computers });
    return own.length > 0 && read[read.length - 1] === v && own[own.length - 1] !== v && !offSince(y, x, v);
  };
  for (const k of keys) {
    if (fieldKind(k) !== 'derived') continue;
    if (k === 'computersAt') { const s = mergeStamps(wm, wt); value.set(k, Object.keys(s).length ? s : undefined); continue; }
    const m = wm[k], t = wt[k], done = settled(k, m, t), list = value.get('computers'), main = derivedEnvId(list);
    const kept = x => done === null || sameValue(done[0], x);
    const move = main === undefined ? undefined : movedIn(wt, wm, t) && kept(t) ? t : movedIn(wm, wt, m) && kept(m) ? m : undefined;
    let v;
    if (main === undefined) { if (done) [v] = done; else { v = t; setAside(k, m); } }   // none switched on: a choice, as before
    else if (move !== undefined) {
      v = move; value.set('computers', [...list.filter(x => x !== move), move]);
      if (move === t && m !== t && movedIn(wm, wt, m) && kept(m)) setAside(k, m);            // both moved it: theirs, mine aside
    }
    else {
      v = main;
      if (!Array.isArray(wm.computers) && typeof m === 'string' && m !== v && kept(m) && !list.includes(m) && !offSince(wt, wm, m)) setAside(k, m);
    }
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
// A run with charts and no list of files gets an empty one, as runsWithout gives it.
const runShort = r => isObj(r) && ((Array.isArray(r.imgs) && r.imgs.length) || (Array.isArray(r.files) && r.files.some(x => isObj(x) && x.b64)))
  ? { ...r, imgs: [], files: (Array.isArray(r.files) ? r.files : []).map(x => { if (!isObj(x)) return x; const { b64: _b, ...rest } = x; return rest; }), slim: true } : r;
// An attached file (an image or a PDF): a block that carries its bytes (source) or the reference to them on the
// Sleutel server (stored, core/stored-rules.js).
const attached = b => isObj(b) && b.type !== 'text' && (isObj(b.source) || isObj(b.stored));
// Is m the shortened copy core/local.js made of t (withoutFiles)? Every attached file of t is in m a line of text with
// its file name, marked dropped, at the same place; every other block is the same; its runs are the same or shortened;
// and nothing else of the message differs. Or is it what slimChat makes of t (Release 1's shortened copy, below)?
function shortOf(m, t) {
  const made = slimMessage(t);
  if (made !== t && canon(m) === canon(made)) return true;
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

// What a browser whose storage is full keeps of a chat (p1WriteLocal's shortened copy, 5.12; pictures-fill-storage,
// chat-store-overflow-deletes-on-server, storage-full-deletes-chats). As today (core/local.js withoutFiles), each
// attached picture or document becomes a line of text with its file name, marked dropped, and the runs of Python lose
// their charts and the bytes of their files. In addition:
//   a picture that was made (m.images[*], features/visuals.js) loses its data; what it was stays, marked dropped, with
//     a line that says why, so that the page shows that line and does not make the picture again by itself;
//   the messages inside m.versions are shortened in the same way;
//   a text block over 256 KB (an attached text file, a long paste) becomes a line that says so, with its file name.
// A file kept on the Sleutel server stays: its reference is small, and it is the only way back to the file. unslim
// gives every one of these back from the server's copy (shortOf).
const KEEP_TEXT = 256 * 1024;                     // characters, as the browser's storage counts them
const PICTURE_GONE = 'This picture was not kept, as this browser\'s storage was full.';
const nameOf = b => (typeof b.fileName === 'string' ? { fileName: b.fileName } : {});
function slimBlock(b) {
  if (attached(b) && !isObj(b.stored)) return { type: 'text', text: `[Attachment "${b.fileName || 'file'}" was not kept in storage]`, ...nameOf(b), dropped: true };
  if (isObj(b) && b.type === 'text' && typeof b.text === 'string' && b.text.length > KEEP_TEXT) {
    return { type: 'text', text: `[A text of ${Math.ceil(b.text.length / 1024)} KB was not kept in storage]`, ...nameOf(b), dropped: true };
  }
  return b;
}
// A list or a map whose values are each given to fn: the same one when fn changed none of them.
function eachOf(v, fn) {
  if (Array.isArray(v)) { const out = v.map(fn); return out.some((x, i) => x !== v[i]) ? out : v; }
  if (!isObj(v)) return v;
  let out = null;
  for (const k of Object.keys(v)) { const x = fn(v[k]); if (x !== v[k]) { out = out || { ...v }; put(out, k, x); } }
  return out || v;
}
const slimPicture = x => { if (!isObj(x) || typeof x.data !== 'string') return x; const { data: _d, ...rest } = x; return { ...rest, dropped: true, error: PICTURE_GONE }; };
const slimMessages = list => eachOf(list, slimMessage);
function slimMessage(m) {
  if (!isObj(m)) return m;
  let out = null;
  const set = (k, v) => { if (v !== m[k]) { out = out || { ...m }; put(out, k, v); } };
  if (Array.isArray(m.content)) set('content', eachOf(m.content, slimBlock));
  if (own(m, 'images')) set('images', eachOf(m.images, slimPicture));
  if (own(m, 'runs') && isObj(m.runs)) set('runs', eachOf(m.runs, runShort));
  if (Array.isArray(m.versions)) set('versions', eachOf(m.versions, tail => (Array.isArray(tail) ? slimMessages(tail) : tail)));
  return out || m;
}
// The shortened copy of a chat: the chat itself when nothing in it is heavy. Otherwise it is marked _slim with what it
// was made from: of, the signature of the chat (ctx.lockTag, as the notes' sig), and sig, the signature of the copy as
// it travels. So a shortened copy that nobody changed since (sig) of the chat as it was last synced (of is sig[id])
// is known as unchanged here (p1Push), also after a reload. A copy shortened while it held a change that never went up,
// a copy changed since, and a copy today's page shortened (_slim: true) count as changed: they are fetched and merged
// before they go up. A shortened copy is shortened again only when something heavy came in since.
export function slimChat(chat, ctx) {
  if (!isObj(chat) || !Array.isArray(chat.messages)) return chat;
  const messages = slimMessages(chat.messages);
  if (messages === chat.messages) return chat;
  const out = { ...chat, messages };
  put(out, '_slim', { of: signature(tagOf(ctx), chat), sig: sigOf(wire(out)) });
  return out;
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
//              each model took (chat/send.js learns it), its sidebar, the model it falls back to on its own (_auto, 5.10),
//              and the addresses it took that nothing vouched for (_unconfirmed). Never sent, never taken.
//   lock       the lock, the sealed vault that travels with the settings while encryption is on, and the proof that
//              encryption was turned off (lockEnd): they move only with the lock's own steps (6.3), and the vault is opened
//              and merged as the secrets it holds, not here.
//   passwords  the saved passwords, item by item with their own deletions (mergePasswords).
//   asides     what a merge kept aside (S.asides), a union by id; gone the removals of list items (_gone), by list.
//   text       what a person wrote: theirs stands, mine is kept aside. A key and an address count as written.
//   value      a switch or a pick: theirs stands. object: key by key. list: items by id. set: mergeSet. counter: added.
//   max        a time that only ever moves on: the later of the two.
// A path no row names is merged by what it holds: a string as a text, two objects key by key, two lists of items with an
// id by id, anything else as a value.
const SETTINGS_ROWS = [
  ['sideClosed', 'device'], ['imageModels', 'device'], ['effortOk', 'device'], ['_auto', 'device'],
  ['toolsetOk', 'device'],                                    // the Claude models this browser saw refuse the computer toolset (paired/actions.js)
  ['pairedTold', 'device'],                                   // the paired devices this browser said once what is kept of their use (sandbox/tool.js)
  ['_unconfirmed', 'device'],                                 // addresses this device took that nothing vouched for (unconfirmedOf)
  // The lists of models a device fetched from each service are its own; OpenRouter's (core/providers.js: catalog) holds
  // the models the person took from its catalog, which refreshModels never asks for: a pick, which syncs.
  ['models', 'object'], ['models.openrouter', 'value'], ['models.*', 'device'],
  ['lock', 'lock'], ['vault', 'lock'], ['lockEnd', 'lock'], ['passwords', 'passwords'], ['asides', 'asides'], ['_gone', 'gone'],
  ['passwordsGone', 'max'],                                   // when encryption was last turned off (passwordsAfter)
  ['name', 'text'], ['system', 'text'], ['localUrl', 'text'], ['localKey', 'text'], ['prices', 'text'],
  ['apiKey', 'text'],                                         // the key of the first version (core/settings.js moves it)
  ['keys', 'object'], ['keys.*', 'text'],
  ['skills', 'list'], ['skills#*', 'object'], ['skills#*.on', 'value'], ['skills#*.name', 'text'], ['skills#*.instructions', 'text'],
  ['connectors', 'list'], ['connectors#*', 'object'], ['connectors#*.on', 'value'],
  ['prompts', 'list'], ['prompts#*', 'object'],
  ['services', 'list'], ['services#*', 'object'], ['services#*.pictures', 'value'],   // This model can see pictures (chat/vision.js)
  ['memory', 'object'], ['memory.on', 'value'], ['memory.items', 'list'], ['memory.items#*', 'object'], ['memory.items#*.text', 'text'], ['memory.items#*.at', 'value'],
  ['maskSeen', 'object'], ['maskSeen.*', 'set'],              // by the mark of a text, the names found in it
  ['mask', 'object'], ['mask.words', 'set'], ['mask.seen', 'object'], ['mask.seen.*', 'set'], ['mask.*', 'value'],
  ['compare', 'object'], ['compare.models', 'set'], ['compare.*', 'value'],
  ['council', 'object'], ['council.agents', 'list'], ['council.agents#*', 'object'], ['council.agents#*.name', 'text'], ['council.agents#*.role', 'text'],
  ['council.agents#*.model', 'value'], ['council.svcs', 'set'], ['council.svcModel', 'object'], ['council.svcModel.*', 'value'], ['council.*', 'value'],
  // The commands that run without asking, of the default environment and of each of one's own (sandbox/allow.js), are
  // sets: one taken out on a device stays out, where as a value it came back from a device that added one meanwhile.
  ['sandbox', 'object'], ['sandbox.envs', 'list'], ['sandbox.envs#*', 'object'], ['sandbox.envs#*.allow', 'set'], ['sandbox.seeded', 'object'], ['sandbox.seeded.*', 'value'],
  ['sandbox.allow', 'set'], ['sandbox.*', 'value'],
  ['voice', 'object'], ['voice.*', 'value'], ['look', 'object'], ['look.*', 'value'], ['vaultOpts', 'object'], ['vaultOpts.*', 'value'],
  ['tierModels', 'object'], ['tierModels.*', 'value'],
  ['spend', 'object'], ['spend.days', 'object'], ['spend.days.*', 'object'], ['spend.days.*.*', 'object'],
  ['spend.days.*.*.in', 'counter'], ['spend.days.*.*.out', 'counter'], ['spend.days.*.*.n', 'counter'], ['spend.budget', 'value'], ['spend.warned', 'value'],
  ['spend.days.*.*.cr', 'counter'], ['spend.days.*.*.cw', 'counter'],   // of the input, what was read from a cache and written to it
  ['spend.asked', 'value'],                                   // the day Send last asked about the budget (features/costs.js)
  ['saved', 'object'], ['saved.*', 'counter'],
  ['allowed', 'set'],                                         // the models Save tokens may use
  ...['theme', 'effort', 'provider', 'model', 'imageModel', 'modelPicked', 'maxTokens', 'autoTitle', 'fileHint', 'saveWeb', 'readLinks', 'webSearch',
    'research', 'saveTokens', 'saveExtreme', 'saveLocal', 'planMode', 'planReview', 'planLimit', 'allModels'].map(k => [k, 'value']),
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
  if (kind === 'max') return m === undefined ? t : t === undefined ? m : Math.max(num(m), num(t));                // a time that moves on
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

// The ids of the items of each list in v, by the path merge3 gives the list ('skills', 'memory.items', 'projects' and
// 'projects#<id>.kb' for the projects as {projects}), the lists inside the items included. A list is what schema calls
// one (SETTINGS_SCHEMA, PROJECTS_SCHEMA or their names) and holds only items with an id; an empty one is left out. The
// notes keep this of the settings and of the projects as they last went up or came down (setIds, projIds): only ids,
// never values, so the notes hold no secret.
export function listIds(v, schema, path = '') {
  const kindOf = typeof schema === 'function' ? schema : schema === 'projects' ? PROJECTS_SCHEMA : SETTINGS_SCHEMA, out = {};
  const walk = (x, parts) => {
    if (Array.isArray(x)) {
      if (!x.length || !x.every(y => idOf(y) !== undefined) || kindOf(textOf(parts), parts) !== 'list') return;
      put(out, textOf(parts), x.map(idOf));
      for (const y of x) walk(y, [...parts, { i: idOf(y) }]);
    } else if (isObj(x)) {
      for (const k of Object.keys(x)) if (k !== '_gone' && k !== 'asides') walk(x[k], [...parts, { k }]);
    }
  };
  walk(v, partsOf(path));
  return out;
}
// The items that went from the lists since the ids before (listIds as last synced): for each list, the ids v no longer
// holds, in the shape of _gone ({listPath: [ids]}). Of this device's settings they are what the person removed here; of
// the server's, what was removed elsewhere. P1 merges without a base, so this is what tells a removal from an item
// the other side added (5.3 rule 9): a removed skill or project does not come back from a copy that still holds it.
export function removedIds(before, v, schema, path = '') {
  const now = listIds(v, schema, path), out = {};
  for (const lp of Object.keys(isObj(before) ? before : {})) {
    const has = new Set(own(now, lp) ? now[lp] : []), gone = (Array.isArray(before[lp]) ? before[lp] : []).filter(id => typeof id === 'string' && !has.has(id));
    if (gone.length) put(out, lp, gone);
  }
  return out;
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

/* ---- Release 1: the pull of the page on today's routes (P1, SYNC-DESIGN 4.1, 5.12) ---- */

// The notes (meta, sync.v1) these read and give back: today's {since, sig, set, proj} and P1's {pv, rev, del, setRev,
// projRev, boot, stale, legacyDone}. sig[id] is today's signature of the copy last synced, signature(lockTag, chat)
// (legacyHash of the lock's salt and the chat's JSON); rev[id] the server's revision of the chat as last seen, the base
// of its next upload; del[id] the revision a chat had when the person deleted it here, the only source of deletes (H1).
// A chat id is data: the notes are read with own properties only and written as plain properties (put), so that an id
// such as __proto__ is a chat like any other. The lock tag comes in ctx.lockTag ('' without one, as the probes call).
const tagOf = ctx => (isObj(ctx) && typeof ctx.lockTag === 'string' ? ctx.lockTag : '');
const mapOf = o => (isObj(o) ? { ...o } : {});
const at = (o, k) => (isObj(o) && own(o, k) ? o[k] : undefined);
const revAt = (o, k) => { const v = at(o, k); return Number.isFinite(v) ? v : undefined; };
// [[id, rev]] as a Map; what is not such a pair is passed over.
const pairsOf = list => new Map((Array.isArray(list) ? list : []).filter(p => Array.isArray(p) && typeof p[0] === 'string' && Number.isFinite(p[1])).map(p => [p[0], p[1]]));
const idsOf = ids => (typeof ids === 'string' ? [ids] : ids == null ? [] : [...ids]).filter(id => typeof id === 'string');
const chatsIn = local => (Array.isArray(local) ? local : isObj(local) && Array.isArray(local.chats) ? local.chats : []).filter(c => isObj(c) && typeof c.id === 'string' && c.id);

// The start check (5.12), with the content-free list of GET /api/sync?pv=1&list=1 ({chats: [[id, rev]], deleted:
// [[id, rev]], settings, projects}, that answer's boot added as list.boot). It runs before the first round when the notes
// are today's (no pv), when they are marked stale (H2), and when an answer brings another boot (the API restarted, as
// after a restore from a backup). For each chat here the first row that holds:
//   the list's revision (live or deleted) is below rev[id], or the chat is on neither list while this device had synced
//     it (rev[id] or sig[id] set: today's notes know no revisions): the server went back or lost it. It counts as
//     changed here (sig[id] goes), on the list's revision, or 0, and goes up in this round. When the server still holds
//     it and the copy here is not the one the notes name (nor a clean shortened copy of it), it is fetched first and
//     merged: an older copy kept by a full storage never goes up over the newer one the server went back to.
//   on neither list and never synced: new here, nothing to fetch; it goes up on 0.
//   the copy is what was last synced (its signature is sig[id]): live on the list at most since, rev[id] is the list's
//     revision; above since it has no base yet (rev[id] as it was) and the pull brings the newer copy. Live at most
//     since but newer than rev[id]: a copy this device never took (passed over while the chat was busy, and the server
//     put back from a backup taken after it), which the pull will not bring again: fetched and merged, rev[id] as it
//     was. Deleted on the list at most since: fetched, so that the tombstone of the ids= answer goes through p1Tombstone
//     (the pull would not bring it again).
//   the signature differs or is missing (changed here, shortened, or an older copy that a store stopped saving):
//     fetched (fetchIds), and the copy that comes is merged without a base (p1Incoming, forced).
// A private chat never meets the server, and a chat deleted here (del[id]) keeps its delete: neither is looked at.
// Then each live chat of the list that is not here, not deleted here, at most since (a store that lost it): fetched, and
// kept in the notes to come back (back[id], its revision on the list) until the server's answer for it is taken, as the
// pull is past it and a tab closed before the fetch leaves notes no longer marked stale. Absence never means deleted (H1).
// The settings and the projects below setRev or projRev: the server went back, they count as changed here (set or proj
// ''), on the list's revision. Always: pv 1, the boot, stale removed; since stays (H7).
// Gives {meta, fetchIds}: new notes (the sig, rev and del maps are new objects, and back when it grew) and the ids to
// fetch by ids=.
export function p1Start(meta, local, list, ctx) {
  const m = isObj(meta) ? meta : {}, l = isObj(list) ? list : {}, tag = tagOf(ctx);
  const out = { ...m, sig: mapOf(m.sig), rev: mapOf(m.rev), del: mapOf(m.del) };
  const since = Number.isFinite(m.since) ? m.since : 0, live = pairsOf(l.chats), gone = pairsOf(l.deleted);
  const wanted = new Set(), here = new Set();
  for (const c of chatsIn(local)) {
    const id = c.id;
    here.add(id);
    if (c.private || own(out.del, id)) continue;
    const L = live.has(id) ? live.get(id) : gone.get(id), mine = revAt(out.rev, id), synced = at(out.sig, id);
    if (L !== undefined ? mine !== undefined && L < mine : mine !== undefined || synced !== undefined) {
      delete out.sig[id]; put(out.rev, id, L ?? 0);
      // The server went back (put back from a backup): the copy here goes up again, but only when it is the one the notes
      // say went up; an older copy (the storage was full, so the notes are newer than it) is fetched and merged first, so
      // it never replaces the newer copy the server went back to.
      if (L !== undefined && signature(tag, c) !== synced && !slimClean(c, m)) wanted.add(id);
      continue;
    }
    if (L === undefined) continue;
    if (signature(tag, c) !== synced) { wanted.add(id); continue; }
    if (L <= since) { if (live.has(id) && !(mine !== undefined && L > mine)) put(out.rev, id, L); else wanted.add(id); }
  }
  let back = null;
  for (const [id, L] of live) if (!here.has(id) && !own(out.del, id) && L <= since) { wanted.add(id); put(back = back || mapOf(m.back), id, L); }
  if (back) out.back = back;
  for (const [name, set, rev] of [['settings', 'set', 'setRev'], ['projects', 'proj', 'projRev']]) {
    const L = Number.isFinite(l[name]) ? l[name] : 0;
    if (Number.isFinite(out[rev]) && L < out[rev]) { out[set] = ''; out[rev] = L; }
  }
  out.pv = 1;
  if (l.boot !== undefined) out.boot = l.boot;
  delete out.stale;
  return { meta: out, fetchIds: [...wanted] };
}

// A record of a pull page or of an ids= answer ({id, rev, hist, data}, or {id, rev, same: 1}), and local the copy here
// (undefined when there is none). ctx: {busy (true, or a function of the id), forced (p1Start asked for it), lockTag,
// sig: meta.sig[id], rev: meta.rev[id], del: meta.del[id], now, dev}. The first row that holds (5.12):
//   1 busy (a reply is being written in it, 5.7)     skip: the cursor must not pass it (p1Cursor)
//   2 same (this tab's own write)                    own: rev[id] = rec.rev, nothing else (no echo). When the notes
//                                                    do not know that revision (rev[id] is another: the write's answer
//                                                    was lost), sig is null: the signature of what was sent is not
//                                                    known either, so sig[id] goes and the copy here goes up once more
//                                                    (a change undone here meanwhile would else look synced). When the
//                                                    chat was deleted here after that write, the delete is of it: del
//                                                    gives the revision for del[id]. So it does when the chat is no
//                                                    longer here at all: the person deleted it before the write's
//                                                    answer came, so p1Delete knew no revision and only removed it
//     deleted here (ctx.del), any other record       deleted: nothing taken; the push's delete decides (a delete in its
//                                                    conflicts brings the chat back with changed-after-delete)
//     no readable chat of this id in rec.data        unreadable: nothing taken (status row 14)
//   3 no copy here                                   take
//   4 the copy here and rec.data sign the same       same: sig[id] and rev[id] set; nothing replaced (sync-echo-redraw)
//   5 not forced, unchanged here (sig is the copy's,  take
//     or it is a shortened copy of the copy sig
//     names that nothing changed since: slimClean),
//     and the server's copy grew from rev[id]
//     (descends, 0 when unknown)
//   6 otherwise                                      merge: mergeChat without a base (a shortened copy given back its
//                                                    attachments first, unslim); rev[id] = rec.rev. changed: the result
//                                                    holds something the server's copy lacks, so it stays changed here
//                                                    and goes up on rec.rev, and sig is null: sig[id] goes, as the
//                                                    result may be the very copy the notes knew as synced (the server
//                                                    went back and another device sent an older copy); otherwise it is
//                                                    the server's copy, and sig is its signature. kept: versions or
//                                                    asides were made (the toast "Two versions of ... were kept").
// take, same and merge give sig, the signature to note (null: none, sig[id] goes), and own gives sig null only as row 2
// says. A taken chat is as it travels (wire: no local marks, no pending).
export function p1Incoming(local, rec, ctx) {
  const c = isObj(ctx) ? ctx : {}, r = isObj(rec) ? rec : {}, id = r.id, tag = tagOf(c);
  if (typeof c.busy === 'function' ? c.busy(id) : c.busy) return { action: 'skip' };
  const del = Number.isFinite(c.del) ? c.del : undefined;
  if (r.same) return del === undefined && isObj(local) ? (c.rev === r.rev ? { action: 'own' } : { action: 'own', sig: null }) : { action: 'own', del: r.rev };
  if (del !== undefined) return { action: 'deleted' };
  if (!isChat(r.data) || r.data.id !== id) return { action: 'unreadable' };
  if (!isObj(local)) { const chat = wire(r.data); return { action: 'take', chat, sig: signature(tag, chat) }; }
  const here = signature(tag, local);
  if (here === signature(tag, r.data)) return { action: 'same', sig: here };
  // Unchanged here: the copy the notes say is synced, or the shortened copy of it (slimClean: _slim.of is that signature
  // and nothing changed it since). Either takes the server's copy whole when it grew from what was known.
  const clean = local._slim ? slimClean(local, { sig: { [id]: c.sig } }) : c.sig === here;
  if (!c.forced && clean && descends(Number.isFinite(c.rev) ? c.rev : 0, r)) {
    const chat = wire(r.data);
    return { action: 'take', chat, sig: signature(tag, chat) };
  }
  const out = mergeChat(UNKNOWN, local._slim ? unslim(local, r.data) : local, r.data, { now: c.now, dev: c.dev });
  const changed = out.kind !== 'theirs' && out.kind !== 'same', kept = out.asides.length > 0 || out.notes.some(n => n.code === 'forked');
  const res = { action: 'merge', chat: out.chat, kind: out.kind, changed, kept, asides: out.asides, notes: out.notes };
  res.sig = changed ? null : signature(tag, out.chat);
  return res;
}

// The cursor after a pull page (5.12): its now, or just below the lowest revision of a chat that was skipped (row 1), so
// that the chat comes again with the next pull (task-result-lost-while-chat-answers, editor-edits-lost-after-sync).
// skipped: revisions, [id, rev] pairs or records. The start rule "since = 0 when a chat is shortened" is gone
// (full-download-every-start): a shortened chat gets its attachments by ids= when it is opened or changed.
export function p1Cursor(page, skipped) {
  const now = isObj(page) ? page.now : page;
  let low = Infinity;
  for (const s of Array.isArray(skipped) ? skipped : []) {
    const rev = Number.isFinite(s) ? s : Array.isArray(s) ? s[1] : isObj(s) ? s.rev : undefined;
    if (Number.isFinite(rev) && rev - 1 < low) low = rev - 1;
  }
  if (low === Infinity) return now;
  return Number.isFinite(now) ? Math.min(now, low) : low;
}

// A tombstone [id, rev] of a pull page or of an ids= answer, and local the copy here (undefined when there is none)
// (5.12). ctx.lockTag for the signature. The first row that holds:
//   deleted here too (del[id])         both: the delete is done on both sides; del[id] goes, and the copy here if any
//   no copy here                       none
//   a copy unchanged here              remove: the copy goes (sig[id] is its signature, or it is a shortened copy that
//                                      nobody changed since slimChat made it of the chat as last synced)
//   a copy changed here                keep: rev[id] = rev, so that the push brings it back on the tombstone's revision;
//                                      the notice kept-deleted-elsewhere. A shortened copy comes with chat, the copy as
//                                      it is without its mark, to put in its place: the server has no copy left to give
//                                      back what was shortened, so the push sends what is here instead of asking for it
export function p1Tombstone(local, pair, meta, ctx) {
  const [id, rev] = Array.isArray(pair) ? pair : isObj(pair) ? [pair.id, pair.rev] : [];
  const m = isObj(meta) ? meta : {};
  if (isObj(m.del) && own(m.del, id)) return { action: 'both' };
  if (!isObj(local)) return { action: 'none' };
  if (signature(tagOf(ctx), local) === at(m.sig, id) || slimClean(local, m)) return { action: 'remove' };
  const out = { action: 'keep', rev, notice: { code: 'kept-deleted-elsewhere', id } };
  if (local._slim) { const { _slim: _s, ...whole } = local; out.chat = whole; }
  return out;
}

// Delete chat and "Delete all chats" (5.12): for each id that has a revision on the server, del[id] = rev[id], written
// in the same notes as the chat list without it; its sig and rev stay until the server answers the delete. A chat that
// never reached the server (no revision, or 0: the server lost it) is only removed, and its notes go with it. ids: one
// id, or a list or set of them. ctx {chats, lockTag}: the chats here. Notes marked stale (H2) may be newer than the
// chats here (the chat list could not be written): a revision of theirs counts only for a chat whose copy here signs as
// sig[id]; any other gets del[id] = 0, so that the server, when it holds a copy, answers with a conflict and the chat
// comes back (changed-after-delete) instead of a delete of a version the person never saw. Gives new notes.
export function p1Delete(meta, ids, ctx) {
  const m = isObj(meta) ? meta : {}, out = { ...m, sig: mapOf(m.sig), rev: mapOf(m.rev), del: mapOf(m.del) };
  const here = new Map(chatsIn(isObj(ctx) ? ctx.chats : undefined).map(c => [c.id, c])), tag = tagOf(ctx);
  for (const id of idsOf(ids)) {
    if (m.stale && !own(out.del, id) && !(here.has(id) && signature(tag, here.get(id)) === at(out.sig, id))) { put(out.del, id, 0); continue; }
    const rev = revAt(out.rev, id);
    if (rev !== undefined && rev > 0) put(out.del, id, rev);
    else if (!own(out.del, id)) { delete out.sig[id]; delete out.rev[id]; }
  }
  return out;
}

// The settings with the device paths of here (SETTINGS_SCHEMA's device rows, at the top and below an object): an old page's model
// lists, sidebar or automatic model never come with its proposal. merge3 keeps mine's, and in a proposal mine is the
// old page.
function devicesOf(v, here, parts = []) {
  if (!isObj(v)) return v;
  let out = null;
  for (const k of new Set([...Object.keys(v), ...(isObj(here) ? Object.keys(here) : [])])) {
    const p = [...parts, { k }], kind = SETTINGS_SCHEMA('', p), was = own(v, k) ? v[k] : undefined, h = isObj(here) && own(here, k) ? here[k] : undefined;
    // a device path, also one below an object (the lists of models fetched: models.<service>)
    const x = kind === 'device' ? h : kind === 'object' && isObj(was) ? devicesOf(was, h, p) : was;
    if (x === was) continue;
    out = out || { ...v };
    if (x === undefined) delete out[k]; else put(out, k, x);
  }
  return out || v;
}
// The proposals of old pages (5.4's planLegacy with P1's notes, 5.12), as a labelled pull with legacy=1 sends them:
// items [{pid, kind: 'chat' | 'del' | 'settings' | 'projects', id, by, at, k, data}], each data opened by the caller
// where it could be. local: {chats, settings, projects}, the settings as they sync (the notes' set is their
// signature), the projects as the list (proj); an array is the chats alone. ctx: {lockTag, now, dev, busy, fetchIds:
// the ids the round fetches already}. Taken per record, oldest first (by pid), each merged into the result of the one
// before. For a chat, the first row that holds:
//   sealed under another lock (k neither '' nor lockTag), or no readable chat of that id in data: waits, and so does
//     what comes after it for that chat (waiting: status row 14)
//   the copy here is shortened (_slim): fetched first (fetchIds), the items wait for the next run; so they do while
//     its id is on the round's fetch list or the chat is busy
//   a copy here: mergeChat(UNKNOWN, proposal, the chat here): the values here stand, the old page's become versions and
//     asides, and the conversation shown here stays the one shown (shown 'theirs')
//   deleted here (del[id]): the old page changed it after it was deleted, so the change wins: it comes back, del[id]
//     goes (undelete), notice changed-after-delete
//   nothing here: the old page's chat, new, on revision 0
// The settings and the projects: merge3(UNKNOWN, proposal, the value here) (the lock and the vault are never taken
// from it, nor are the device keys). A del is never applied: one notice per old page (by) lists the chats here it
// deleted, and its pids go done only after the person answered (Delete them here too / Keep them); a del of a chat
// that is not here asks nothing and is done.
// Gives {changed, fetchIds, notices, done, carried, waiting}:
//   changed   one entry per record whose result differs from what is here, to put in its place and count as changed
//             here: {kind: 'chat', id, chat, base, kept, undelete?} (base: rev[id], else del[id], else 0) or
//             {kind: 'settings' | 'projects', value, kept, asides}. asides: those the merge made. The settings hold
//             them in value.asides as well; the projects, a plain list, hold none, so the caller keeps them (with their
//             paths, projects#<id>.<field>).
//   carried   [{pid, kind, id?}]: the proposals whose result goes up with this round's push. Once the server accepts
//             that upload (a revision for the chat, or for the settings or the projects), their pids go into
//             legacyDone. A proposal with nothing new for a copy changed here is carried too: the push of that copy
//             holds it.
//   done      the pids to send with the next batch: meta.legacyDone (results the server accepted) and the proposals whose
//             content the server holds already (nothing new for a copy synced here). Never a pid whose result goes up
//             in that same batch.
//   notices   {code: 'changed-after-delete', id} and {code: 'old-page-deleted', by, ids, pids}
export function p1Legacy(items, local, meta, ctx) {
  const c = isObj(ctx) ? ctx : {}, tag = tagOf(c), m = isObj(meta) ? meta : {}, l = isObj(local) && !Array.isArray(local) ? local : {};
  const chats = new Map();
  for (const x of chatsIn(local)) if (!chats.has(x.id)) chats.set(x.id, x);
  const accepted = [...new Set(Array.isArray(m.legacyDone) ? m.legacyDone.filter(p => typeof p === 'string') : [])];
  const done = [...accepted], carried = [], changed = [], notices = [], fetchIds = [], waiting = [], dels = [];
  const fetching = new Set(idsOf(c.fetchIds)), busy = id => (typeof c.busy === 'function' ? !!c.busy(id) : false);
  const list = (Array.isArray(items) ? items : []).filter(x => isObj(x) && typeof x.pid === 'string' && x.pid && !accepted.includes(x.pid));
  list.sort((x, y) => (x.pid < y.pid ? -1 : x.pid > y.pid ? 1 : 0));
  const records = new Map();
  for (const it of list) {
    if (it.kind === 'del') { if (typeof it.id === 'string') dels.push(it); continue; }
    const key = it.kind === 'chat' ? (typeof it.id === 'string' ? 'c:' + it.id : null) : it.kind === 'settings' || it.kind === 'projects' ? it.kind : null;
    if (!key) continue;
    if (!records.has(key)) records.set(key, []);
    records.get(key).push(it);
  }
  const by = it => (typeof it.by === 'string' ? it.by : typeof c.dev === 'string' ? c.dev : '');
  const settle = (took, kind, id, clean, entry) => {
    const pids = took.map(pid => (id === undefined ? { pid, kind } : { pid, kind, id }));
    if (entry) { changed.push(entry); carried.push(...pids); } else if (clean) done.push(...took); else carried.push(...pids);
  };
  for (const [key, group] of records) {
    if (key.startsWith('c:')) {
      const id = key.slice(2), here = chats.get(id), del = revAt(m.del, id);
      if (here && here._slim) { fetchIds.push(id); continue; }
      if (fetching.has(id) || busy(id)) continue;
      let cur = here ? wire(here) : undefined, kept = false;
      const took = [];
      for (const it of group) {
        const k = typeof it.k === 'string' ? it.k : '';
        if ((k !== '' && k !== tag) || !isChat(it.data) || it.data.id !== id) { waiting.push(...group.slice(group.indexOf(it)).map(x => x.pid)); break; }
        took.push(it.pid);
        if (cur === undefined) { cur = wire(it.data); continue; }
        const r = mergeChat(UNKNOWN, it.data, cur, { now: c.now, dev: by(it), shown: 'theirs' });
        cur = r.chat; kept = kept || r.asides.length > 0 || r.notes.some(n => n.code === 'forked');
      }
      if (!took.length) continue;
      const same = here !== undefined && canon(cur) === canon(wire(here));
      const base = revAt(m.rev, id) ?? del ?? 0;
      settle(took, 'chat', id, here !== undefined && signature(tag, here) === at(m.sig, id),
        same ? null : { kind: 'chat', id, chat: cur, base, kept, ...(del !== undefined ? { undelete: true } : {}) });
      if (!same) chats.set(id, cur);
      if (!same && del !== undefined) notices.push({ code: 'changed-after-delete', id });
      continue;
    }
    const kind = key, here = l[kind];
    if (here === undefined) continue;
    let cur = here;
    const took = [], made = [];
    for (const it of group) {
      const d = it.data;
      if (!(kind === 'settings' ? isObj(d) && !own(d, 'enc') : Array.isArray(d))) { waiting.push(...group.slice(group.indexOf(it)).map(x => x.pid)); break; }
      const r = merge3(UNKNOWN, d, cur, kind, '', { now: c.now, dev: by(it) });
      cur = kind === 'settings' ? devicesOf(r.value, here) : r.value;
      made.push(...r.asides);
      took.push(it.pid);
    }
    if (!took.length) continue;
    // The settings hold their asides (S.asides); the projects, as a plain list, cannot: theirs come in the entry, and
    // count as something to keep.
    const same = canon(cur) === canon(here) && (kind === 'settings' || !made.length);
    settle(took, kind, undefined, signature(tag, here) === (kind === 'settings' ? m.set : m.proj), same ? null : { kind, value: cur, kept: made.length > 0, asides: made });
  }
  const ask = new Map();
  for (const it of dels) {
    if (!chats.has(it.id)) { done.push(it.pid); continue; }
    const who = typeof it.by === 'string' ? it.by : '';
    if (!ask.has(who)) ask.set(who, { ids: [], pids: [] });
    const g = ask.get(who);
    if (!g.ids.includes(it.id)) g.ids.push(it.id);
    g.pids.push(it.pid);
  }
  for (const [who, g] of ask) notices.push({ code: 'old-page-deleted', by: who, ids: g.ids, pids: g.pids });
  return { changed, fetchIds, notices, done, carried, waiting };
}

// An older page is about (SYNC-DESIGN 7.3): every answer of a pull says when the server last had a request of one (oldSeen,
// an unlabelled request: the page before Release 1, still open on another device or tab), and the person is told, once:
// "An older version of the page was used with this account at time on another device or tab. Reload it there." The same
// older page that goes on asking (its requests less than 10 minutes apart, as the server counts an older page as about,
// lockGuardP1) is told of no more, one seen again after a longer gap is, and nothing older than 24 hours is. At the first
// start after the update (notes of the page before: ctx.fromBefore), what the server saw before this page was loaded
// (ctx.loadedAt) may be this browser's own page before the reload: it is not told of, but noted as such (oldOwn), so that
// another older page seen after it is told of at once. notes: the notes (oldHeard, the latest oldSeen heard; oldOwn).
// Gives {tell} and, where something is to be noted, oldHeard (and oldOwn).
export const OLD_PAGE_GAP = 10 * 60e3;
const OLD_PAGE_TOLD_WITHIN = 24 * 3600e3;
export function oldPageSeen(t, notes, ctx = {}) {
  const n = isObj(notes) ? notes : {}, heard = Number.isFinite(n.oldHeard) ? n.oldHeard : 0;
  if (typeof t !== 'number' || !Number.isFinite(t) || t <= 0 || t <= heard) return { tell: false };
  if (ctx.fromBefore && Number.isFinite(ctx.loadedAt) && t <= ctx.loadedAt) return { tell: false, oldHeard: t, oldOwn: t };
  const recent = Number.isFinite(ctx.now) && ctx.now - t < OLD_PAGE_TOLD_WITHIN;
  return { tell: recent && (t - heard > OLD_PAGE_GAP || heard === n.oldOwn), oldHeard: t };
}

/* ---- Release 1: the push, sign-out, another account and the lock (SYNC-DESIGN 5.9, 5.12, 6.6) ---- */

// The size of a text in bytes as UTF-8, as the server counts a body and a chat (maxChat, maxBody).
function utf8Bytes(text) {
  let n = 0;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    if (c < 0x80) n += 1;
    else if (c < 0x800) n += 2;
    else if (c >= 0xd800 && c < 0xdc00 && i + 1 < text.length && (text.charCodeAt(i + 1) & 0xfc00) === 0xdc00) { n += 4; i++; }
    else n += 3;
  }
  return n;
}
const jsonBytes = v => utf8Bytes(JSON.stringify(v));
// A chat as it goes up, in bytes: as it travels (wire), or, with a lock, as core/wire.js seals it: {id, updatedAt,
// enc: {iv, data}, k}, the data the base64 of the ciphertext (16 bytes more than the text), the rest at most 160 bytes
// besides its id and the lock's salt.
const SEALED_EXTRA = 160;
function wireBytes(c, tag) {
  const n = jsonBytes(wire(c));
  return tag ? 4 * Math.ceil((n + 16) / 3) + SEALED_EXTRA + jsonBytes(c.id) + utf8Bytes(tag) : n;
}
const posNum = x => (Number.isFinite(x) && x > 0 ? x : undefined);
const BATCH = 8e6;              // bytes of a batch, as the page before Release 1 cut them
const CUT = 95e6;               // today's limit for one chat (Cloudflare lets 100 MB through), when /api/me names no maxChat
const ENVELOPE = 256;           // {"pv":1,"tab":"…","put":[…],"base":{…},"del":[…],"done":[…]} around what a batch carries
const busyOf = busy => (typeof busy === 'function' ? id => !!busy(id) : busy instanceof Set ? id => busy.has(id) : Array.isArray(busy) ? id => busy.includes(id) : () => false);
// A shortened copy (slimChat) that nobody changed since, of the chat as this device last synced it. slimSig: how the
// signature of the copy as it travels is had (p1Push: what the engine kept of it).
const slimClean = (c, m, slimSig = () => sigOf(wire(c))) => isObj(c._slim) && typeof c._slim.of === 'string' && c._slim.of === at(m.sig, c.id) && c._slim.sig === slimSig();

// The chats that would be too large for the server once sealed under the lock tag (5.12 p1Push's estimate): a readable
// copy of one of them on the server could not be replaced by a sealed one when encryption goes on.
export function tooBigSealed(chats, limits, tag) {
  const maxChat = posNum(isObj(limits) ? limits.maxChat : undefined) ?? CUT;
  return chatsIn(chats).filter(c => !c.private && !(wireBytes(c, tag) <= maxChat)).map(c => c.id);
}

// What goes up in a round (5.12), and in which requests. chats: the chats here. meta: the notes. limits: {maxChat,
// maxBody} of /api/me, in bytes (a missing maxBody leaves the batches at 8 MB; a missing maxChat keeps today's 95 MB).
// busy: a function of the id, or a set of ids, of the chats whose reply is being written (5.7). ctx: {lockTag ('' when
// missing, as the probes call it), now (for a hold), sizeOf (the bytes a chat takes as it goes up; by default as
// above), settings (the settings as they sync, whose signature the notes keep in set), projects (the list, proj), memo
// (chat, what, make): what the engine kept of a chat, else make(): 'sig' its signature as the notes keep it, 'slim' the
// signature of its shortened copy as it travels, 'bytes' its size as it goes up. The engine makes each once per change
// of the chat (core/sync.js), so that a round with nothing changed signs no chat again (full-download-every-start)}.
// Notes marked stale (meta.stale: the chat list could not be written, so the chats here may be older than the notes,
// H2) send nothing at all, and give start: true: the engine runs p1Start, whose fetches are merged before anything goes
// up. Otherwise, for each chat, the first row that holds:
//   deleted here (meta.del: a copy left in a stale store)   not sent: the delete goes
//   private, or busy                                       not sent (as today)
//   shortened (_slim) and changed here                     needIds: fetched and merged (p1Incoming row 6, with unslim)
//                                                          in this round, then sent whole
//   shortened and not changed (slimChat's mark)            not sent (as today)
//   (a shortened copy on revision 0, a chat the server holds no record of, as p1Start row 1 leaves one the server lost,
//   has nothing to fetch: it goes on through the rows below, and up as it is)
//   its signature is meta.sig[id]                          not sent: the server has it
//   refused as too big with this signature (meta.held)     held 'too-big' (not sent again until it changes)
//   held for its conflicts until a time not yet reached    held 'conflict' (without now the hold stands)
//   over maxChat, or too big for a body of maxBody alone   held 'too-big' (the status line names it; a toast once)
//   otherwise                                              put: the chat as it travels (wire; the engine seals it and
//                                                          adds k), base[id] = meta.rev[id] ?? 0, sigs[id] its signature
// Deletes: del = the ids of meta.del, base[id] = meta.del[id]. Nothing else is ever deleted (H1).
// steps: the requests in their order: the settings ({kind: 'settings', base: meta.setRev ?? 0, sig, fp: the lock tag})
// when their signature is not meta.set, the projects ({kind: 'projects', base: meta.projRev ?? 0, sig}) likewise, then
// the batches {kind: 'batch', put: [ids], sigs, del: [ids], base, done: [pids], bytes}: each at most 8 MB and never
// over maxBody (bytes is the body's size, an upper bound); a chat larger than a batch goes alone; the deletes in the
// last batch (in more than one at the end when they do not fit); meta.legacyDone in the first (p1Legacy: never in the
// batch that carries the merge), also alone when nothing else goes.
// Gives {put, base, del, held, needIds, sigs, steps}, and start: true for stale notes.
export function p1Push(chats, meta, limits, busy, ctx) {
  const m = isObj(meta) ? meta : {}, l = isObj(limits) ? limits : {}, c = isObj(ctx) ? ctx : {}, tag = tagOf(c);
  if (m.stale) return { put: [], base: {}, del: [], held: {}, needIds: [], sigs: {}, steps: [], start: true };
  const busyHere = busyOf(busy), sizeOf = typeof c.sizeOf === 'function' ? c.sizeOf : x => wireBytes(x, tag);
  const memo = typeof c.memo === 'function' ? c.memo : (x, what, make) => make();
  const maxChat = posNum(l.maxChat) ?? CUT, maxBody = posNum(l.maxBody), cap = maxBody ? Math.min(BATCH, maxBody) : BATCH;
  const room = maxBody ? maxBody - ENVELOPE : Infinity;
  const sent = [], base = {}, held = {}, needIds = [], sigs = {}, items = [];
  const baseBytes = (id, rev) => jsonBytes(id) + 1 + String(rev).length + 1;
  for (const x of chatsIn(chats)) {
    const id = x.id;
    if ((isObj(m.del) && own(m.del, id)) || x.private || busyHere(id)) continue;
    if (x._slim && revAt(m.rev, id) !== 0) { if (!slimClean(x, m, () => memo(x, 'slim', () => sigOf(wire(x))))) needIds.push(id); continue; }
    const s = memo(x, 'sig', () => signature(tag, x));
    if (s === at(m.sig, id)) continue;
    const h = at(m.held, id);
    if (isObj(h) && h.why === 'too-big' && h.sig === s) { put(held, id, 'too-big'); continue; }
    if (isObj(h) && h.why === 'conflict' && !(c.now >= (Number.isFinite(h.until) ? h.until : -Infinity))) { put(held, id, 'conflict'); continue; }
    const rev = revAt(m.rev, id) ?? 0, n = memo(x, 'bytes', () => sizeOf(x)), bytes = n + 1 + baseBytes(id, rev);
    if (!(n <= maxChat) || !(bytes <= room)) { put(held, id, 'too-big'); continue; }
    sent.push(wire(x)); put(base, id, rev); put(sigs, id, s);
    items.push({ id, bytes });
  }
  const del = Object.keys(isObj(m.del) ? m.del : {}).filter(id => revAt(m.del, id) !== undefined);
  for (const id of del) put(base, id, m.del[id]);
  const steps = [];
  for (const [name, set, rev, extra] of [['settings', 'set', 'setRev', { fp: tag }], ['projects', 'proj', 'projRev', {}]]) {
    if (c[name] === undefined) continue;
    const sig = signature(tag, c[name]);
    if (sig !== m[set]) steps.push({ kind: name, base: Number.isFinite(m[rev]) ? m[rev] : 0, sig, ...extra });
  }
  const done = [...new Set(Array.isArray(m.legacyDone) ? m.legacyDone.filter(p => typeof p === 'string') : [])];
  const fresh = () => ({ kind: 'batch', put: [], sigs: {}, del: [], base: {}, done: [], bytes: ENVELOPE });
  let cur = null;
  // the batch these bytes go in: the current one, or a new one when they would take a batch that holds something
  // over the cap (alone, a chat may be larger than a batch: room above kept it within maxBody)
  const startIfFull = bytes => {
    if (cur && (cur.put.length || cur.del.length || cur.done.length) && cur.bytes + bytes > cap) { steps.push(cur); cur = null; }
    if (!cur) cur = fresh();
    cur.bytes += bytes;
  };
  if (done.length) { cur = fresh(); for (const pid of done) { cur.done.push(pid); cur.bytes += jsonBytes(pid) + 1; } }
  for (const { id, bytes } of items) { startIfFull(bytes); cur.put.push(id); put(cur.sigs, id, sigs[id]); put(cur.base, id, base[id]); }
  for (const id of del) { startIfFull(jsonBytes(id) + 1 + baseBytes(id, base[id])); cur.del.push(id); put(cur.base, id, base[id]); }
  if (cur) steps.push(cur);
  return { put: sent, base, del, held, needIds, sigs, steps };
}

// The answer to one request of p1Push's steps (sent: that step; for a batch, carried: p1Legacy's carried may come
// along), and the notes after it. answer: {status, body} as it came, or the body of a 200 alone. now: the time it came
// (for the conflicts; the rules do not read the clock). The rows (5.12):
//   200 batch: revs[id] of a put            rev[id] = rev, sig[id] = the signature sent (sigs); its hold and its
//                                           conflicts are over
//              revs[id] of a delete         del[id], sig[id] and rev[id] go
//              conflicts, of a put          fetchIds += id: fetched, merged (row 6), sent again in the next round; the
//                                           third conflict on one chat within a minute holds it 'conflict' a minute
//                                           (meta.held[id] = {why, until})
//              conflicts, of a delete       del[id] goes, fetchIds += id, the notice changed-after-delete: the chat
//                                           comes back, as it was changed elsewhere. Until the server's answer for it
//                                           is taken, the notes keep it to come back (back[id] = the conflict's
//                                           revision): a reload before that fetch still makes it (the cursor may be
//                                           past the chat, and a reload runs no start check)
//              refused too-big              held: meta.held[id] = {why: 'too-big', sig}, not sent again until it changes
//              refused lock                 lock: {}: the next pull says the account's lock, and p1Lock runs first
//              done                         its pids leave meta.legacyDone; a carried proposal whose record got its
//                                           revision goes in (done with the next batch, never with this one)
//   200 settings or projects {rev}          set / proj = the signature sent, setRev / projRev = rev; the settings also
//                                           lockSeen = the lock tag they carried; carried proposals of that kind go in
//   409 conflict (settings or projects)     fetchIds settings and projects: GET ids=settings,projects, merge3 without a
//                                           base, then they go up again
//   409 lock                                lock: {fp}: p1Lock with the account's lock
//   409 proposals (a lock change)           legacy: n: p1Legacy first, a round, then the change again
//   409 sync2                               state 'sync2': P1 stops syncing; nothing is removed (status row 3)
//   409 old-pages                           state 'old-pages' with oldSeen: the question of 6.6
//   401                                     state 'expired' (status row 10, as today)
//   413 of a batch with one chat            that chat held too-big, as a refusal
//   anything else                           state 'offline': nothing changes, the round is tried again later
// Gives {meta, fetchIds, held, notices} and, where a row says so, state, oldSeen, lock, legacy. The notes are new
// objects (sig, rev, del, held, conflicts, back and legacyDone copied).
export function p1AfterPush(meta, sent, answer, now) {
  const m = isObj(meta) ? meta : {}, s = isObj(sent) ? sent : {}, t = Number.isFinite(now) ? now : 0;
  const out = { ...m, sig: mapOf(m.sig), rev: mapOf(m.rev), del: mapOf(m.del), held: mapOf(m.held), conflicts: mapOf(m.conflicts) };
  if (isObj(m.back)) out.back = mapOf(m.back);
  if (Array.isArray(m.legacyDone)) out.legacyDone = [...m.legacyDone];
  const res = { meta: out, fetchIds: [], held: {}, notices: [] };
  const a = isObj(answer) ? answer : {}, withStatus = Number.isFinite(a.status);
  const status = withStatus ? a.status : 200, body = withStatus ? (isObj(a.body) ? a.body : isObj(a.json) ? a.json : {}) : a;
  const kind = s.kind === 'settings' || s.kind === 'projects' ? s.kind : 'batch';
  const puts = idsOf(s.put), dels = new Set(idsOf(s.del)), sigs = isObj(s.sigs) ? s.sigs : {};
  const carried = (Array.isArray(s.carried) ? s.carried : []).filter(x => isObj(x) && typeof x.pid === 'string');
  const accept = pid => { out.legacyDone = out.legacyDone || []; if (!out.legacyDone.includes(pid)) out.legacyDone.push(pid); };
  const holdBig = id => { put(res.held, id, 'too-big'); put(out.held, id, { why: 'too-big', sig: at(sigs, id) }); };
  if (status === 401) return { ...res, state: 'expired' };
  if (status === 409) {
    const error = body.error;
    if (error === 'sync2') return { ...res, state: 'sync2' };
    if (error === 'old-pages') return { ...res, state: 'old-pages', ...(Number.isFinite(body.oldSeen) ? { oldSeen: body.oldSeen } : {}) };
    if (error === 'lock') return { ...res, lock: typeof body.lock === 'string' ? { fp: body.lock } : {} };
    if (error === 'proposals') return { ...res, legacy: Number.isFinite(body.n) && body.n > 0 ? body.n : 1 };
    if (error === 'conflict' && kind !== 'batch') return { ...res, fetchIds: ['settings', 'projects'] };
    return { ...res, state: 'offline' };
  }
  if (status === 413 && kind === 'batch' && puts.length === 1) { holdBig(puts[0]); return res; }
  if (status !== 200) return { ...res, state: 'offline' };
  if (kind !== 'batch') {
    if (!Number.isFinite(body.rev) || typeof s.sig !== 'string') return res;
    if (kind === 'settings') { out.set = s.sig; out.setRev = body.rev; if (typeof s.fp === 'string') out.lockSeen = s.fp; }
    else { out.proj = s.sig; out.projRev = body.rev; }
    for (const x of carried) if (x.kind === kind) accept(x.pid);
    return res;
  }
  const revs = isObj(body.revs) ? body.revs : {}, forget = id => { delete out.held[id]; delete out.conflicts[id]; };
  for (const id of puts) {
    const rev = revAt(revs, id);
    if (rev === undefined) continue;
    put(out.rev, id, rev);
    if (typeof at(sigs, id) === 'string') put(out.sig, id, sigs[id]); else delete out.sig[id];
    forget(id);
  }
  for (const id of dels) if (revAt(revs, id) !== undefined) { delete out.del[id]; delete out.sig[id]; delete out.rev[id]; forget(id); }
  for (const x of Array.isArray(body.conflicts) ? body.conflicts : []) {
    if (!isObj(x) || typeof x.id !== 'string') continue;
    const id = x.id;
    if (!res.fetchIds.includes(id)) res.fetchIds.push(id);
    if (dels.has(id)) {
      delete out.del[id]; res.notices.push({ code: 'changed-after-delete', id });
      out.back = out.back || {}; put(out.back, id, Number.isFinite(x.rev) ? x.rev : 0);
      continue;
    }
    const before = at(out.conflicts, id), times = (Array.isArray(before) ? before : []).filter(x2 => Number.isFinite(x2) && t - x2 < 60000).concat(t);
    put(out.conflicts, id, times);
    if (times.length >= 3) { put(res.held, id, 'conflict'); put(out.held, id, { why: 'conflict', until: t + 60000 }); }
  }
  for (const x of Array.isArray(body.refused) ? body.refused : []) {
    if (!isObj(x) || typeof x.id !== 'string') continue;
    // A delete refused for the lock (the server's copy is not sealed under it: a readable copy an older server wrote, or one
    // too large to go up sealed) holds only that chat; it does not stop everything else from going up.
    if (x.why === 'lock') { if (dels.has(x.id)) put(res.held, x.id, 'lock'); else res.lock = res.lock || {}; continue; }
    if (x.why === 'too-big') holdBig(x.id); else put(res.held, x.id, typeof x.why === 'string' ? x.why : 'refused');
  }
  const sentDone = idsOf(s.done);
  if (sentDone.length && out.legacyDone) out.legacyDone = out.legacyDone.filter(pid => !sentDone.includes(pid));
  for (const x of carried) if (x.kind === 'chat' && puts.includes(x.id) && revAt(revs, x.id) !== undefined) accept(x.pid);
  return res;
}

// Sign-out (5.9; P1 counts as 5.12 says: chats whose signature differs, meta.del, settings and projects changed,
// meta.stale). unsent: that count, after a round the engine ran and waited for (at most 20 s); reason: why they are not
// on the server (offline, signed out, ...). With nothing unsent: 'go' (this browser forgets its copy, then the
// session ends). Otherwise the page asks "N changes are not on the server yet (reason)" with Stay signed in, Download
// them first and Sign out and remove them, and only the last removes them (local-copy-dropped-unsynced). A count that
// is not known is not 0: it asks too (count null).
export function signOutPlan(arg) {
  const a = isObj(arg) ? arg : {};
  if (a.unsent === 0) return 'go';
  return { ask: { count: Number.isFinite(a.unsent) && a.unsent > 0 ? a.unsent : null, reason: typeof a.reason === 'string' ? a.reason : '' } };
}
// Another address signed in than the one this browser holds the data of (5.9). prevUnsent: the count of the previous
// account, as for sign-out. Nothing unsent: 'drop-prev', its copy is removed, as today, for privacy. Something unsent,
// or a count that is not known: 'keep-prev', its keys stay untouched and the new account's page offers to send,
// download or remove them.
export const switchPlan = arg => (isObj(arg) && arg.prevUnsent === 0 ? 'drop-prev' : 'keep-prev');

// The lock in P1 (6.6), on every pull before anything of it is applied or sent (lock-dropped-by-stale-device).
// server: the account's lock as the answer says it (its salt; '' without one), device: this device's (lockTag(S)),
// hasKey: the key is in memory (unlocked), meta: the notes (lockSeen: the account's lock as this device last saw it).
// A lock object stands for its salt. The actions:
//   the same lock                                    'go'             go on
//   a lock on the account, none here                 'ask-on'         pause, keep everything, meta.lockWait = the
//                                                                     account's lock, ask for its passphrase
//   another lock on the account, the key here        'ask-changed'    pause, ask for the new passphrase
//   another lock on the account, locked here         'ask-both'       ask both passphrases
//   no lock on the account, the key here, and the    'follow'         turned off elsewhere: steps 2 and 3 of turning
//     lock here is the one it had (lockSeen)                          off, then go on
//   no lock on the account, the key here, and the    'ask-on-or-off'  this device's lock never reached the account:
//     account never had it                                            Turn it on for the account / Turn it off here
//   no lock on the account, locked here              'ask-off'        ask once, open vault.v1, then as the two above
// An answer that does not say the account's lock decides nothing: 'go' (the server refuses what does not fit its lock,
// and that answer brings it). There is no action that removes data here: P1 never wipes for a lock change. The table
// is the design's; the engine takes 'follow' only once L3b's proof holds, and asks until then.
const fpOf = x => (typeof x === 'string' ? x : isObj(x) && typeof x.salt === 'string' ? x.salt : undefined);
export function p1Lock(server, device, hasKey, meta) {
  const s = fpOf(server);
  if (s === undefined) return 'go';
  const d = fpOf(device) ?? '';
  if (s === d) return 'go';
  if (d === '') return 'ask-on';
  if (s !== '') return hasKey ? 'ask-changed' : 'ask-both';
  if (!hasKey) return 'ask-off';
  return at(meta, 'lockSeen') === d ? 'follow' : 'ask-on-or-off';
}

// The proof that encryption was turned off (hand-off (a) of fix-2a-lock-secrets, step L3b). The lock can be taken out of
// the readable settings by whoever can write them without the passphrase: the server, its files, a stale device. So
// turning encryption off (ui/lock.js turnLockOff) also puts in the readable settings a proof (lockEnd), sealed with the key
// of the lock it ends, that names that lock: lockEndOf(the lock's salt, when). Only someone with the passphrase can make
// it. A device takes p1Lock's 'follow' only when the account's settings carry a proof that opens with its key (core/sync.js
// opens it) and names its lock: lockEndProven(what the key opened, or null when it did not open; this device's tag).
// Anything else is false, and the person is asked (step L3a's question). A proof of an older lock or of another account
// does not open with this key (another salt gives another key), and the check of the lock, which anyone can read, opens
// but is no proof. Turning the lock on again removes it (syncedSettings).
export const LOCK_END = 'lock-end';
export const lockEndOf = (tag, at) => ({ proof: LOCK_END, ends: tag, at });
export const lockEndProven = (opened, tag) => isObj(opened) && opened.proof === LOCK_END && typeof tag === 'string' && tag !== '' && opened.ends === tag;

// The addresses the keys are sent to (hand-off (b) of fix-2a-lock-secrets, step L3b). They are no secret, so the readable
// settings carry them, and the vault seals them with the keys (core/secrets.js): a device that opens it takes them from
// there. Every vault write also seals the signature of the readable addresses (addrSig: addressSig, sigOf of the map
// addressesIn gives), so the readable copy can be told from one changed without the passphrase. A vault that an older
// version sealed has neither; a device that never synced has no addresses of its own to keep in their place, and takes the
// readable ones (it must not send its empty ones to every device), but those that are not the built-in ones (no local
// model, no added AI) are not confirmed: no key and no chat goes to them (core/settings.js ready and keyOf) until the
// person confirms them (ui/lock.js asks; core/sync.js confirmAddresses), and no vault seals them meanwhile, as sealing
// them would vouch for them. The device keeps that mark for itself (_unconfirmed: {localUrl, services: {id: base}}).
export const addressSig = s => sigOf(addressesIn(isObj(s) ? s : {}));
// The addresses of s its device has not confirmed, as they were marked: one the person changed since is theirs.
export function unconfirmedOf(s) {
  const m = isObj(s) && isObj(s._unconfirmed) ? s._unconfirmed : null, out = {};
  if (!m) return out;
  if (typeof m.localUrl === 'string' && m.localUrl !== '' && m.localUrl === s.localUrl) out.localUrl = m.localUrl;
  if (isObj(m.services) && Array.isArray(s.services)) {
    const left = s.services.filter(x => isObj(x) && typeof x.id === 'string' && own(m.services, x.id) && m.services[x.id] === x.base);
    if (left.length) out.services = Object.fromEntries(left.map(x => [x.id, x.base]));
  }
  return out;
}
// What a vault seals of the settings s: their secrets and addresses (core/secrets.js secretsIn) with addrSig; an address
// not confirmed here is left out, and addrSig with it.
export function sealedSecrets(s) {
  const out = secretsIn(s), u = unconfirmedOf(s);
  if (u.localUrl) delete out.localUrl;
  if (u.services) delete out.services;
  if (!u.localUrl && !u.services) out.addrSig = addressSig(s);
  return out;
}
// What the readable addresses are worth next to the vault that came with them (opened; null when it could not be).
// unconfirmed: those the vault does not hold and that are not the built-in ones, as unconfirmedOf marks them; tampered:
// the vault vouches for other readable addresses than these (by addrSig, or by the addresses it holds when it is of the
// version before), so the readable copy was changed without the passphrase and goes up again as the vault has it.
export function addressTrust(opened, readable) {
  const v = isObj(opened) ? opened : {}, r = isObj(readable) ? readable : {}, unconfirmed = {};
  const hasUrl = typeof v.localUrl === 'string', hasServices = Array.isArray(v.services);
  if (!hasUrl && typeof r.localUrl === 'string' && r.localUrl !== '') unconfirmed.localUrl = r.localUrl;
  if (!hasServices && Array.isArray(r.services)) {
    const list = r.services.filter(x => isObj(x) && typeof x.id === 'string');
    if (list.length) unconfirmed.services = Object.fromEntries(list.map(x => [x.id, x.base]));
  }
  const tampered = typeof v.addrSig === 'string' ? v.addrSig !== addressSig(r)
    : (hasUrl && canon(v.localUrl) !== canon(r.localUrl)) || (hasServices && canon(v.services) !== canon(r.services ?? []));
  return { unconfirmed, tampered };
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
// The saved passwords p without those from before at (S.passwordsGone): turning encryption off deleted every one of them,
// here and on every device that took the settings without a lock (ui/lock.js). A device that still holds them, because
// it was offline or locked all along and comes back once encryption is on again, has them kept aside until it is unlocked
// (core/sync.js takeKept): this keeps them from coming back. An item or a deletion at or before at goes (one without a
// time counts as older); without a time p is given back as it is.
export function passwordsAfter(p, at) {
  if (!Number.isFinite(at) || p === undefined || p === null) return p;
  const after = x => timeOf(x.updatedAt) > at, later = g => timeOf(g.at) > at, t = tidied(p);
  return { items: t.items.filter(after), gone: t.gone.filter(later) };
}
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

/* ---- The chats ---- */

// What the server sent is a chat only with an id and a list of messages (what could not be opened is null), each an
// object with a list of content: a message of another shape (null, a line of text, content that is a text) would break
// the chat, its search and every later start of the page here, so such a copy is not taken (import-accepts-any-messages).
const isMessage = m => !!m && typeof m === 'object' && !Array.isArray(m) && Array.isArray(m.content);
export const isChat = x => !!(x && x.id && Array.isArray(x.messages) && x.messages.every(isMessage));
// A private chat never leaves this browser. A chat that had to be shortened here (storage was full) is not sent
// either: the full one is on the server.
export const syncable = chat => !chat.private && !chat._slim;
// The chats a device had before it joined an encrypted account (carried) are put back after it is unlocked. This
// gives the ones to add to chats, the list as it is after the pull: where the server has a chat with the same id,
// the server's stays.
export function carriedBack(chats, carried) {
  const add = [];
  for (const c of carried) { const same = x => x.id === c.id; if (!chats.some(same) && !add.some(same)) add.push(c); }
  return add;
}
