// The rules of sync: which version of the settings, of the projects and of a chat wins when this device and the
// server differ, what a delete on another device does here, and what is too big to send.

// Every function only looks at what it is given and answers. None changes what it is given, and nothing here touches
// the page, the storage, the network or the clock: core/sync.js asks, and does what the answer says.
import { addressesIn, secretsFrom, secretsIn } from './secrets.js';

/* ---- Has it changed here since the last sync? ---- */

// A short signature of a text (FNV-1a, and the length). Sync remembers the signature of the settings, of the
// projects and of every chat as they last went up or came down: another signature now means "changed here since".
export const hash = s => { let h = 0x811c9dc5; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193); } return (h >>> 0).toString(36) + '.' + s.length; };
// The tag goes into every signature, so a new passphrase or lock state re-sends everything.
export const lockTag = settings => settings.lock ? settings.lock.salt : '';
export const signature = (tag, value) => hash(tag + JSON.stringify(value));
// The settings that sync: all but the state of the sidebar, which stays per device. Saved passwords only sync while
// encryption is on (sealed, see core/wire.js): settings without a lock never carry them, whatever S holds.
export const syncedSettings = ({ sideClosed, ...rest }) => { if (!rest.lock) delete rest.passwords; return rest; };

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
