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
export function canon(v) {
  if (v === null || typeof v !== 'object') return JSON.stringify(v);
  if (typeof v.toJSON === 'function') return canon(v.toJSON());
  if (Array.isArray(v)) return '[' + v.map(x => canon(x) ?? 'null').join(',') + ']';
  const parts = [];
  for (const k of Object.keys(v).sort()) { const t = canon(v[k]); if (t !== undefined) parts.push(JSON.stringify(k) + ':' + t); }
  return '{' + parts.join(',') + '}';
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
