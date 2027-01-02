// Sync with the Sleutel server: chats, projects and settings are kept the same on every device of this person.
// This module pulls and pushes; every other job of sync has a module of its own.

// The calls to the server are in server.js, who is signed in is in account.js, the sealing of what goes over the
// line in wire.js, the copy in this browser in local.js, and the rules that say which version wins in sync-rules.js.
import { emit, on as listen } from './events.js';
import { ACCT, LS_SYNC, read } from './storage.js';
import { app, chatBusy } from './app.js';
import { S, withAgentIds } from './settings.js';
import { api } from './server.js';
import { uid } from './dom.js';
import { addressIn, forgetDevice, keptAccounts, ownMarkGone, settled, switchAccount } from './account.js';
import { open, wireChat, wireProjects, wireSettings, wrap } from './wire.js';
import { seal } from './vault.js';
import { writeChatsLocal, writeProjectsLocal, writeSettingsLocal } from './local.js';
import { addressesIn, hasAddresses, withoutSecrets } from './secrets.js';
import { PROJECTS_SCHEMA, SETTINGS_SCHEMA, UNKNOWN, addressTrust, baseOf, canon, descends, hasPasswords, keysOfBoth, listIds, lockEndProven, lockTag, merge3, mergeChat,
  mergePasswords, oldPageSeen, passwordsAfter, p1AfterPush, p1Cursor, p1Delete, p1Incoming, p1Legacy, p1Lock, p1Push, p1Start, p1Tombstone, removedIds, sealedSecrets,
  secretsOf, secretsToUse, signOutPlan, signature, switchPlan, syncedSettings, tooBigSealed, unconfirmedOf, unionAsides, wire } from './sync-rules.js';

// The page sits behind Cloudflare Access. /api/me tells which e-mail address signed in; chats, projects and
// settings are then kept on the server per address, with this browser's storage as a cache for a fast start.
// With encryption on, everything sent is sealed with the passphrase key first: the server only ever sees ciphertext.

// What this browser remembers of the last sync (the notes, SYNC-DESIGN 4.1), under today's key: the cursor of the
// server's revisions this device has seen up to (since), the signatures of every chat (sig), of the settings (set)
// and of the projects (proj) as they last went up or came down, the lock of the server's settings as this device last
// saw them come down or put them up (lockSeen: its tag, '' for none); and since Release 1 (pv: 1) the revision of each
// chat as last seen (rev, the base of its next upload), the chats the person deleted here with the revision they had
// (del: the only source of deletes), the chats that are not sent (held: too big, or held for their conflicts), and
// the server's boot at the last start check (boot), the revisions of the settings and the projects as last seen (setRev,
// projRev: the base of their next save), and the ids of the items of their lists as they last went up or came down
// (setIds, projIds: listIds, so that a merge without a base can tell a removed item from a new one). Notes without pv
// were written by the page before Release 1.
const isObj = x => !!x && typeof x === 'object' && !Array.isArray(x);
const own = (o, k) => isObj(o) && Object.prototype.hasOwnProperty.call(o, k);
const at = (o, k) => (own(o, k) ? o[k] : undefined);
// A chat id is data (it may be __proto__): the maps of the notes get it as a property of their own.
const put = (o, k, v) => Object.defineProperty(o, k, { value: v, writable: true, enumerable: true, configurable: true });
const notesOf = m => {
  const n = Object.assign({ since: 0, sig: {}, set: '', proj: '' }, isObj(m) ? m : {});
  for (const k of ['sig', 'rev', 'del', 'held', 'left', 'back']) if (!isObj(n[k])) n[k] = {};
  return n;
};
let meta = notesOf(read(LS_SYNC, {}));
// A page from before kept no lockSeen: the lock this device has stands in for it.
if (typeof meta.lockSeen !== 'string') meta.lockSeen = lockTag(S);
// The parts of the copy in this browser whose last write the storage refused (core/local.js and core/vault.js tell it as
// 'local-store'): 'chats', 'settings', 'projects', 'vault' (which holds the chats, the projects and the secrets while
// encryption is on), with when the first of them began to be refused. While any is, what this browser keeps of it is
// older than what the tab holds, and so than what the notes say went up: the notes as written say so (stale, H2), so that
// the next start checks it against the server first (p1Start: a copy that differs is fetched and merged, a chat that is
// not here comes back, nothing older goes up over the server's). The tab itself goes on syncing as ever: what it holds
// is the newest. The mark goes once every part is written again.
// The same holds while a write of the vault waits (vaultPending: core/vault.js writes it a moment after a save, the notes
// are written at once): a tab closed meanwhile leaves an older vault with newer notes, so the notes written meanwhile are
// marked too, and written again without the mark once the vault is (staleWritten). That is no full storage: the status
// line and the notices know only of behind.
const behind = new Set();
let behindSince = 0, vaultPending = false, pendingSince = 0, staleWritten = false;
function staleMark() {
  const parts = new Set(behind);
  if (vaultPending) parts.add('vault');
  return parts.size ? { at: behind.size ? behindSince : pendingSince, parts: [...parts].sort() } : undefined;
}
// The chats the copy in this browser holds (the ids the last write of the chats, or of the vault, told; at the start the
// chats it was read from), null while not known. keptAs: the notes' cursor, signatures and revisions as they were last
// written while the chats were not behind (or read at the start), which name the chats as that copy holds them. While the
// copy of the chats is behind, the notes name each chat it holds as it was then, with a cursor no later, and no
// signature of a chat it does not hold. Today's page opened on these notes (the way back of an update, SYNC-DESIGN 10.1
// step 2) takes a chat its notes name and its list lacks for deleted here, and an older copy here whose signature is not
// the noted one for a change made here, which it sends over the newer one; on these notes it does neither, and its pull
// brings the newer copies. The start check reads them the same way (p1Start: a chat that is not here comes back by the list).
let storedIds = null, keptAs = null;
const chatsBehind = () => behind.has('chats') || behind.has('vault') || vaultPending;
const keepNotes = () => { keptAs = { since: meta.since || 0, sig: { ...meta.sig }, rev: { ...meta.rev } }; };
const keptHere = () => { if (storedIds === null) { storedIds = new Set(app.chats.filter(c => !c.private).map(c => c.id)); keepNotes(); } };
function storedNotes() {
  if (storedIds === null || !keptAs) return {};
  const sig = {}, rev = { ...meta.rev };
  for (const id of storedIds) {
    if (own(keptAs.sig, id)) put(sig, id, keptAs.sig[id]);
    if (own(keptAs.rev, id)) put(rev, id, keptAs.rev[id]); else delete rev[id];
  }
  return { sig, rev, since: Math.min(meta.since || 0, keptAs.since) };
}
function saveMeta() {
  const mark = staleMark(), notes = mark ? { ...meta, stale: mark, ...(chatsBehind() ? storedNotes() : {}) } : meta;
  if (!chatsBehind()) keepNotes();
  try { localStorage.setItem(LS_SYNC, JSON.stringify(notes)); staleWritten = !!mark; return; } catch {}
  // The notes do not fit either: the mark goes at least into the notes this browser has, which are no newer than what it
  // keeps (a few bytes more).
  if (!mark) return;
  try { const kept = read(LS_SYNC, null); if (isObj(kept)) { localStorage.setItem(LS_SYNC, JSON.stringify({ ...kept, stale: mark })); staleWritten = true; } } catch {}
}
// shortened: the chats whose copy in this browser is the shortened one of the last write ('slim': a picture, a file or a
// long text left out), what they lost being only in the tab until it reaches the server. vaultWhy: why the last write of
// the vault failed when that was not a full storage (core/vault.js tells it after 'none'), '' else: the status line
// says what it is rather than that the storage is full.
let shortened = new Set(), vaultWhy = '';
listen('local-store', (part, kept, what, ids) => {
  const was = behind.size, wasWhy = vaultWhy;
  let leftGone = false;
  if ((part === 'chats' || part === 'vault') && Array.isArray(ids)) {
    storedIds = new Set(ids);
    // A write of the chats landed: the copy here no longer holds a chat deleted here while it was behind (meta.left).
    if (Object.keys(meta.left).length) { meta.left = {}; leftGone = true; }
  }
  if (part === 'chats') shortened = new Set(kept === 'slim' && Array.isArray(what) ? what : []);
  if (part === 'vault' && kept === 'pending') { if (!vaultPending) pendingSince = Date.now(); vaultPending = true; if (leftGone) saveMeta(); return; }
  if (part === 'vault') { vaultPending = false; vaultWhy = kept === 'none' && typeof what === 'string' ? what : ''; }
  if (kept === 'none') { if (!was) behindSince = Date.now(); behind.add(part); }
  else {
    behind.delete(part);
    // With encryption on the chats and the projects are kept in the vault: once it is written, they are too.
    if (part === 'vault' && kept === 'all') { behind.delete('chats'); behind.delete('projects'); shortened = new Set(); }
  }
  if (behind.size !== was) { saveMeta(); emit('sync-counts-changed'); }
  else if (leftGone) saveMeta();
  else if (vaultWhy !== wasWhy) emit('sync-counts-changed');
  else if (staleWritten && !staleMark()) saveMeta();             // the notes say stale, and are no longer
});
// What the status line says of the storage: true while a part of the copy in this browser could not be written as the
// storage is full, 'not-saved' while only the vault could not be written, for another reason (vaultWhy), else false.
const quotaNow = () => !behind.size ? false : [...behind].some(p => p !== 'vault' || !vaultWhy) ? true : 'not-saved';
// The tab warns before it is closed while closing it would lose something (5.12, p1WriteLocal): what this browser keeps
// is behind and something of what the tab holds is not on the server yet, or a chat that is shortened here is not on the
// server yet. Without sync nothing of it is anywhere else. A write of the vault that waits or is under way (vaultPending,
// with the key in hand: core/vault.js writes it a moment after a change) counts as behind: closed meanwhile, this browser
// keeps the vault of before.
function warnBeforeClose(e) {
  const sealing = vaultPending && !!app.vaultKey;
  if (!behind.size && !shortened.size && !sealing) return;
  if (on) {
    const u = unsentNow();
    if (behind.size || sealing ? !(u.chats.size + u.deletes + u.docs) : ![...shortened].some(id => u.chats.has(id))) return;
  }
  e.preventDefault(); e.returnValue = '';
}
if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') window.addEventListener('beforeunload', warnBeforeClose);
// The ids of this page load (4.1). TAB labels the engine's requests: the server sends what this tab wrote back as
// "same", without its data (no echo). A reload or a duplicated tab gets another, so two tabs never share one. API_TAB
// labels the reads and writes that go through SYNC.api, so that what a feature or a test reads is never taken for the
// engine's own. sleutel.dev is this browser's id, made once, for version 2.
const randomId = () => Array.from(crypto.getRandomValues(new Uint8Array(12)), b => b.toString(16).padStart(2, '0')).join('');
const TAB = 'p1-' + randomId(), API_TAB = 'p1-' + randomId();
const DEV = (() => { try { let d = localStorage.getItem('sleutel.dev'); if (!d) { d = randomId(); localStorage.setItem('sleutel.dev', d); } return d; } catch { return ''; } })();
// on: this account syncs. pulled: a pull has succeeded since the page loaded. limits: maxChat and maxBody of /api/me,
// in bytes. halted: why the rounds send nothing more ('sync2': this account moved on to version 2; {lock}: the server
// refused what this device sealed, under the lock it has now: the next pull asks what p1Lock says, lockGate). problem:
// why the last round stopped on a 413 or a 507 ({status, why}), or on an error of the Sleutel server itself (500 or more:
// {status}), for the status line.
let on = false, state = ACCT ? 'starting' : 'local', timer = null, lastOk = 0, pulled = false;
let limits = {}, halted = null, problem = null;
// wanted: the chats to fetch by ids= (the start check, conflicts, shortened copies changed here, a chat this tab wrote
// that is no longer here), and forced those of the start check, which are merged whatever the notes say. removed: the
// chats the person deleted in this page load. A chat whose delete here met a newer copy on the server comes back
// (p1AfterPush: changed-after-delete), and the notes keep it to come back until the server's answer for it is taken
// (meta.back): a tab closed before that fetch asks for it again at the next load, as the pull may be past it already.
const wanted = new Set(Object.keys(meta.back)), forced = new Set(), removed = new Set();
const backHere = id => { if (own(meta.back, id)) delete meta.back[id]; };
const toldTooBig = new Set();
// fetching: a fetch by ids= is under way (the status line says how many chats it brings). sealedElsewhere: the chats
// whose copy on the server is sealed with a passphrase this device does not have, so they could not be taken.
let fetching = false;
const sealedElsewhere = new Set();
// waiting: the chats whose copy from the server was passed over because they were busy, with what this device had synced
// of them then: {rev, base}. base is baseOf the chat as it was when the copy was first passed over, if it was unchanged
// here then (its signature the one the notes keep), else null. It is what both copies grew from, so once the chat is
// free, the copy that waited is merged on it (5.7: onIdle): an edit made meanwhile and another device's change of
// something else are both kept, without anything put aside.
const waiting = new Map();
// The proposals of older pages (3.5): what an older page that is still open sends is kept aside by the server, and this
// page merges it in (takeLegacy). legacy: how many wait on the server and when an older page was last seen there (oldSeen),
// both as the last pull said; the cursor of that pull; the pids of the proposals this page has seen and not yet named
// done (known: another run is needed only when more wait than that, or again, when one was passed over for a reason that
// ends: a busy chat, one to fetch first); and how many wait for a lock this device does not have (held). carried: the
// proposals whose result goes up with the next push, by pid ({pid, kind, id}); once the server has stored that result
// their pids go into meta.legacyDone, which the next batch names done. asking: the pids of the deletes of older pages
// the person is being asked about.
const legacy = { n: 0, oldSeen: null, cursor: 0, known: new Set(), again: false, held: 0 };
const carried = new Map(), asking = new Set();
// An older page that is about is told of once (SYNC-DESIGN 7.3, oldPageSeen): the notes keep the latest oldSeen heard
// (oldHeard), so that a reload does not tell it again. At the first start after the update (the notes are the page
// before's, which synced: no pv), what the server saw before this page was loaded may be this browser's own page before
// the reload, which is no older page about.
const LOADED_AT = Date.now(), FROM_BEFORE = meta.pv !== 1 && (meta.since > 0 || Object.keys(meta.sig).length > 0);
function heardOld(t) {
  const r = oldPageSeen(t, meta, { now: Date.now(), loadedAt: LOADED_AT, fromBefore: FROM_BEFORE });
  if (r.oldHeard === undefined) return;
  meta.oldHeard = r.oldHeard;
  if (r.oldOwn !== undefined) meta.oldOwn = r.oldOwn;
  if (r.tell) tell({ code: 'old-page-seen', at: r.oldHeard });          // ui/syncstate.js says it
}

const setSig = () => signature(lockTag(S), syncedSettings(S));
// The settings and the projects as this page last synced them: the base of the merge of a copy that comes while something
// changed here, so that what only one side changed is that side's, without an aside (merge3 on a base, not 'no-base').
// Only while the notes still name that very copy (meta.set, meta.proj) and the lock is the one it was synced under (a
// change of the lock merges without a base, as a first sync does); in memory only, and forgotten when Sleutel locks (it
// holds the secrets, forgetBases). After a reload the merge goes without a base, as before.
let setBase = null, projBase = null;
const copyOf = x => JSON.parse(JSON.stringify(x));
const noteSetBase = (view, tag = lockTag(S)) => { setBase = meta.set ? { sig: meta.set, tag, view: copyOf(view) } : null; };
const noteProjBase = list => { projBase = meta.proj ? { sig: meta.proj, tag: lockTag(S), list: copyOf(list) } : null; };
const baseOfSettings = () => (!paused() && setBase && setBase.sig === meta.set && setBase.tag === lockTag(S) ? setBase.view : null);
const baseOfProjects = () => (!paused() && projBase && projBase.sig === meta.proj && projBase.tag === lockTag(S) ? projBase.list : null);
function forgetBases() { setBase = null; projBase = null; }
const projSig = () => signature(lockTag(S), app.projects);
const paused = () => !!S.lock && !app.vaultKey;                          // locked: nothing can be read or sent
const streamingHere = id => !!app.streaming && app.streaming.chatId === id;   // the chat that is being answered right now is left alone
// A busy chat takes nothing from a pull (5.7: decideIncoming row 2, pull row 6): a reply or a compared answer is on its
// way into it, a question of it or its plan is being edited, or its title is being made (core/app.js chatBusy). It is
// still sent, as it is, except while its reply streams (5.7: planPush holds a streaming chat) or while a copy from the
// server waits for it: that copy is newer than what the notes say the server has, so it would only come back as a
// conflict, and it goes up once the copy is merged in. So is a chat whose fetch the server refused in this round (refusedNow,
// below): what is here waits for the merge it was fetched for (an older copy kept by a full storage never goes up over the
// newer one on the server, p1Start), and goes up in a later round.
const busy = id => chatBusy(id);
// refusedNow: the chats whose fetch by ids= the server refused in this round (an error of its own: a record it cannot read
// fails the request). They stay on the fetch list, and are asked for again in the next round.
const refusedNow = new Set();
// So is a chat that a delete waiting for its Undo changed (core/app.js holdChat, why 'undo': the chats of a deleted
// project, features/projects.js; a chat with a message deleted, ui/message-delete.js): until the delete is made or
// undone, nothing of it goes up.
const undoHeld = id => [...app.busy].some(b => b.id === id && b.why === 'undo');
const holdsBack = id => streamingHere(id) || waiting.has(id) || refusedNow.has(id) || undoHeld(id);
// The chats on the fetch list that can be taken now: a busy one stays on it until it is free, and one whose fetch the
// server refused until the next round.
const fetchable = () => [...wanted].filter(id => !busy(id) && !refusedNow.has(id));
// What each chat here signs as, kept from round to round (full-download-every-start: every round, and every paint of the
// status line, signed every chat anew). Per chat object: its signature as the notes keep it, the signature of its
// shortened copy as it travels and its size as it goes up (p1Push's ctx.memo), each made once. A chat that another copy
// took the place of is another object, so it is signed anew; one changed in place is signed anew once saveChats says so
// (chatsChanged: the ids it was given, or every chat when it was given none). The start check signs every chat anew, and
// so does the push when the page is put away, so that a change no save told of goes up all the same.
const signed = new WeakMap(), touched = new Set();
let signedSince = 0;                         // what was kept before the last full pass is out of date
function memo(c, what, make) {
  const tag = lockTag(S);
  let e = signed.get(c);
  if (!e || e.since !== signedSince || e.tag !== tag || touched.has(c.id)) { e = { since: signedSince, tag }; signed.set(c, e); touched.delete(c.id); }
  if (!own(e, what)) e[what] = make();
  return e[what];
}
const sigNow = c => memo(c, 'sig', () => signature(lockTag(S), c));
// The chats changed here in place (core/save.js saveChats): one id, a list or a set of them; anything else (none given)
// means any chat may have changed.
function chatsChanged(ids) {
  const list = typeof ids === 'string' ? [ids] : Array.isArray(ids) || ids instanceof Set ? [...ids] : null;
  if (list && list.every(id => typeof id === 'string')) list.forEach(id => touched.add(id));
  else { signedSince++; touched.clear(); }
}
// A copy passed over for a busy chat: noted, with the base it can be merged on later (waiting, above).
function wait(id, local) {
  if (waiting.has(id)) return;
  const sig = at(meta.sig, id), unchanged = isObj(local) && !local._slim && typeof sig === 'string' && sigNow(local) === sig;
  waiting.set(id, { rev: Number.isFinite(at(meta.rev, id)) ? meta.rev[id] : 0, base: unchanged ? baseOf(local) : null });
}
// The last reason that kept a chat busy ended (core/app.js holdChat): a round takes in what waited for it, then sends it.
listen('chat-idle', id => { if (waiting.has(id) || wanted.has(id)) schedule(0); });
// A chat opened while its copy here is the shortened one (_slim: what this browser's storage could not keep was left out
// of it: pictures, attached files, files of runs, long texts) is fetched by ids= at once and merged with the copy here
// (p1Incoming row 6, unslim): what it lost comes back from the server and is shown, what was written on it here stays
// (slim-copy-overwrites-edits), and this browser keeps it whole when it fits. One changed here is fetched the same way
// before it goes up (p1Push needIds). The other shortened chats stay as they are until then: a start downloads only what
// this device lacks (full-download-every-start).
listen('chat-opened', id => {
  const c = app.chats.find(x => x.id === id);
  if (!c || !c._slim || c.private || !on || paused()) return;
  wanted.add(id); schedule(0);
});
// The same for the chats of ids, and waited for: a backup of everything (features/backup.js) needs every chat as the
// server has it, not what this browser could keep of it. A pull round fetches and merges each that is still shortened.
async function whole(ids) {
  if (!on || paused()) return;
  const list = (ids || []).filter(id => { const c = app.chats.find(x => x.id === id); return !!c && !!c._slim && !c.private; });
  if (!list.length) return;
  list.forEach(id => wanted.add(id));
  await run(false);
}
// A delete of this chat waits here: in the notes (meta.del), or taken by the server while this browser's copy still held
// the chat (meta.left, which the next load drops), made in this page load and not taken yet, or held for its Undo. A
// restore from a backup brings such a chat back as a copy: on its id it would go with that delete.
const deleting = id => own(meta.del, id) || own(meta.left, id) || removed.has(id) || delHeld.has(id);
// The chats a restore from a backup put back or brought up to date in this page load, until the server took each:
// one whose id the server keeps as deleted comes back through its tombstone ('keep', takeTomb) and its push, and the
// notice that another device deleted it would be wrong for it.
const restoredIds = new Set();
function restored(ids) { for (const id of ids || []) restoredIds.add(id); }

// Where sync stands now. The screen hears it (with the time of the last success) and shows it in its own words.
function setState(s) { state = s; emit('sync-state-changed', s, lastOk); }

// The chats the person deleted here that the copy in this browser may still hold (a write of it was refused): the deletes
// waiting to go (meta.del) and those the server took while that copy was behind (meta.left). They are never shown again,
// and so the start check never takes such a copy for one changed here (p1Tombstone keep), which would bring it back on
// every device. The page reads the chats before the engine starts (and the vault at the unlock: ui/lock.js).
function dropLeftovers() {
  const gone = c => own(meta.del, c.id) || own(meta.left, c.id);
  if (!Array.isArray(app.chats) || !app.chats.some(gone)) return;
  const ids = app.chats.filter(gone).map(c => c.id);
  app.chats = app.chats.filter(c => !gone(c));
  if (ids.includes(app.currentId)) app.currentId = null;
  emit('data-changed', ids);
}
async function init() {
  if (location.protocol === 'file:') { setState('local'); return; }
  dropLeftovers();
  let me;
  try { me = await api('GET', '/me'); }
  catch (e) { problem = serverFailed(e); setState(ACCT ? (e.auth ? 'expired' : 'offline') : 'local'); if (ACCT && !e.auth) setTimeout(init, 20000); return; }
  const email = addressIn(me);
  if (!email) { settled(); setState('local'); tellKept(); return; }
  if (email !== ACCT) { await switchTo(email); return; }
  // This page holds the data of the address that signed in: a reload it made by itself brought it here (the next one may
  // happen at once), and what this account had to send is no longer kept aside, as its page sends it now.
  settled(); ownMarkGone(); tellKept();
  if (!paused()) keptHere();             // what the page was read from is what this browser holds (with a lock: at the unlock)
  limits = { maxChat: me.maxChat, maxBody: me.maxBody };
  on = true; setState(paused() ? 'locked' : 'syncing');
  await pull();
  keepInStep();
}
// Another address signed in than the one this browser holds the data of (5.9): the page starts again as that account.
// The first sign-in in this browser moves what is here to the account (core/account.js firstSignIn). After another
// account, switchPlan decides by what that account still had to send, counted as for sign-out: nothing, and its copy goes
// as it always did; something, or a count that cannot be made (encryption on and locked: its chats cannot be read), and
// its keys stay untouched, for the new account's page to offer (tellKept). When the page cannot go on (the storage
// refused, or it reloaded by itself for this a moment ago) it stays as it is, syncing nothing, and says why
// ('sign-in-stopped', ui/syncstate.js).
async function switchTo(email) {
  const prev = ACCT ? (paused() ? null : unsentCount()) : 0;
  const r = await switchAccount(email, { keep: !!ACCT && switchPlan({ prevUnsent: prev }) === 'keep-prev', n: prev });
  if (r.stopped) { setState('local'); emit('sign-in-stopped', { why: r.stopped, email, from: ACCT }); }
}
// What this browser keeps of other addresses that is not on the server (or kept without an account and not moved at
// the first sign-in): the page offers to download or remove it (ui/syncstate.js).
function tellKept() { const list = keptAccounts(); if (list.length) emit('accounts-kept', list); }
// From here on: pull every half minute while the page is looked at, and when it is looked at again or the network is
// back. Push when the page is put away.
function keepInStep() {
  setInterval(() => { if (document.visibilityState === 'visible') pull(); }, 30000);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') pull(); else { chatsChanged(); push(); } });
  window.addEventListener('online', () => pull());
}

// S is changed, never replaced: every part of the app holds on to it, and an editor that is open holds on to the object
// it edits (an agent, a skill). So what came from the server is applied path by path (5.12): only where a value differs,
// into the object that is there; a list of items with an id keeps the items it has, each changed in place, and only
// gains, loses or reorders where the other copy does. The paths are given as merge3 names them ('keys.openai',
// 'skills#abc.name'). Not applied here: what each device keeps for itself (SETTINGS_SCHEMA's device paths), the lock
// (it moves only through its own steps), the saved passwords (merged), the asides (a union) and the removals. A setting
// the other copy does not have at all stays, as it always did (a device of an older version never had it); below the
// top what the other copy lacks goes (a key removed, a field of a skill emptied).
const APART = new Set(['lock', 'vault', 'passwords', 'asides', '_gone', 'provider', 'model']);
const pathText = parts => parts.map((p, n) => ('i' in p ? '#' + p.i : (n ? '.' : '') + p.k)).join('');
const itemId = x => (isObj(x) && (typeof x.id === 'string' || Number.isFinite(x.id)) ? String(x.id) : undefined);
const idList = x => Array.isArray(x) && x.every(y => itemId(y) !== undefined);
function become(t, n, schema, parts, out, apart) {
  for (const k of new Set([...Object.keys(t), ...Object.keys(n)])) {
    if (!parts.length && apart.has(k)) continue;
    const p = [...parts, { k }];
    if (schema('', p) === 'device') continue;
    const a = at(t, k), b = at(n, k);
    if (canon(a) === canon(b) || (b === undefined && !parts.length)) continue;
    if (isObj(a) && isObj(b)) { become(a, b, schema, p, out, apart); continue; }
    if (idList(a) && idList(b) && (a.length || b.length)) { becomeList(a, b, schema, p, out, apart); continue; }
    if (b === undefined) delete t[k]; else put(t, k, structuredClone(b));
    out.push(pathText(p));
  }
}
function becomeList(a, b, schema, parts, out, apart) {
  const had = new Map(a.map(x => [itemId(x), x]));
  const next = b.map(y => {
    const x = had.get(itemId(y));
    if (isObj(x) && isObj(y)) { become(x, y, schema, [...parts, { i: itemId(y) }], out, apart); return x; }
    return structuredClone(y);
  });
  if (next.length !== a.length || next.some((x, i) => x !== a[i])) { a.splice(0, a.length, ...next); out.push(pathText(parts)); }
}
// The settings target applied to S, path by path. The choice of service and model is compared with the stored choice
// (a model this device uses for now in its place, S._auto, is no choice: chat/models.js); where it differs, both come
// from target and the fallback is forgotten (chat/models.js chooses again on 'settings-replaced'). Gives the paths.
function applySettings(target) {
  const out = [], a = S._auto, stood = isObj(a) && isObj(a.stored) && S.provider === a.provider && S.model === a.model;
  const stored = stood ? a.stored : { provider: S.provider, model: S.model };
  if (canon(stored.provider) !== canon(target.provider) || canon(stored.model) !== canon(target.model)) {
    for (const k of ['provider', 'model']) { if (canon(at(S, k)) !== canon(target[k])) out.push(k); if (target[k] === undefined) delete S[k]; else S[k] = target[k]; }
    delete S._auto;
  }
  become(S, target, SETTINGS_SCHEMA, [], out, APART);
  return out;
}
// The server's settings as one readable whole: what anyone can read of them, with the secrets of their vault where it
// was opened here, and where it could not be (another lock, or none sent) this device's own secrets in their place, so
// that the empty values a locked copy carries are never taken for a change. The saved passwords never come from the
// readable copy (with a lock they come from the vault, merged; without one there are none), and a memory that cannot
// be used is this device's.
function serverWhole(theirs, opened, mine) {
  const { vault: _vault, passwords: _passwords, ...values } = theirs;
  const whole = theirs.lock ? { ...values, ...secretsToUse(opened, mine) } : values;
  if (!isObj(whole.memory) || !Array.isArray(whole.memory.items)) whole.memory = S.memory || { on: true, items: [] };
  // Agents that an older version kept without an id get the ids every device gives them (core/settings.js withAgentIds),
  // so that this device and the server's copy know each agent by the same id: an open editor or menu keeps its agent.
  if (unnamed(whole)) whole.council = { ...whole.council, agents: withAgentIds(whole.council.agents) };
  return whole;
}
const unnamed = x => isObj(x) && isObj(x.council) && Array.isArray(x.council.agents) && withAgentIds(x.council.agents) !== x.council.agents;
// What the settings and the server's copy are compared by: the settings as they sync, without the saved passwords (the
// merge of those says itself whether the server lacks something: sendBack).
const settingsView = x => { const v = syncedSettings(x); delete v.passwords; return v; };
// The asides of the settings (and of the projects, which have no place of their own: Settings › Data controls shows
// them together, ui/asides.js) gain those given; true when S.asides changed.
function keepAside(...lists) {
  const before = canon(S.asides), all = unionAsides(...lists, S.asides);
  if (!all.length && S.asides === undefined) return false;
  S.asides = all;
  return canon(S.asides) !== before;
}

// Whether a revision of this tab's own write is newer than the one the notes know (none known counts as older).
const newerThan = (known, rev) => !(Number.isFinite(known) && rev <= known);
// The settings of a pull page or of an ids= answer ({rev, k, hist, data} or {rev, same}), first: this device had not
// synced yet. The lock is not theirs to change: p1Lock decided on it before anything of the answer was taken (lockGate),
// and settings under another lock than this device's are never applied (they say 'stop'). moved: the lock is the one
// here, but not the one this device last saw on the server (it came back to it): settings changed here then merge as on
// a first sync. Then, by 5.12: not changed here (the signature is meta.set) and the server's copy grew from the one this
// device last had (descends): applied path by path; otherwise this device's and the server's are merged without a base
// (merge3 by SETTINGS_SCHEMA, with the items removed since the last sync on either side as _gone), applied, and they
// stay changed here unless the result is the server's copy, to go up on its revision. same (this tab's own write): only
// the revision, unless the notes do not know it (the write's answer was lost): what was sent is then not known either, so
// the settings count as changed here and go up once more (a change undone here meanwhile would else look synced). The saved
// passwords are merged item by item where the server's vault opened here, without those this device holds from before
// encryption was last turned off (passwordsGone: they were deleted then, on every device); the vault is opened before
// anything here changes, and nothing is taken when the app was locked meanwhile, or when the lock here changed meanwhile
// (Lock now seals the secrets as they are at the click; a change of the lock made here goes through its own route).
// Says 'stop' for another lock or when the app was locked meanwhile, else whether anything here changed.
async function settingsNews(rec, first) {
  if (!isObj(rec)) return false;
  if (rec.same) { if (Number.isFinite(rec.rev)) { if (newerThan(meta.setRev, rec.rev)) meta.set = ''; meta.setRev = rec.rev; } return false; }
  if (!isObj(rec.data)) return false;
  const theirs = { ...rec.data };
  if (lockTag(theirs) !== lockTag(S) && !(routeOn && lockTag(theirs) === '' && lockTag(S) === routeOn)) return 'stop';
  const moved = lockTag(theirs) !== meta.lockSeen, was = setSig(), dirty = was !== meta.set;
  const verdict = dirty && !first && !moved ? 'keep' : dirty ? 'mix' : 'take';
  // The server holds the very copy this device last synced (its revision is the one noted; after a reload this tab's
  // own write comes with its data): what changed here since is newer, and goes up as it is, on that revision. A merge
  // without a base would set it back (a switch to the old value, a text aside: merge3 rules 11 and 12). Unless what this
  // browser kept of them is older than the notes (a start on notes marked stale: startCheck): then that copy is the
  // newer one, and is taken.
  const synced = dirty && Number.isFinite(rec.rev) && rec.rev === meta.setRev, older = synced && olderHere.settings, ours = synced && !older;
  const lock = S.lock;
  const opened = theirs.vault && app.vaultKey && lock ? await open({ enc: theirs.vault }) : null;
  if (paused()) { setState('locked'); return 'stop'; }
  meta.lockSeen = lockTag(theirs);
  if (S.lock !== lock) return false;
  // A device that never synced has no addresses of its own: those the server sent stand in, and stay when its vault holds
  // none (sealed by an older version), so that it does not send its own empty ones to every device. Those that are not the
  // built-in ones are then not confirmed (hand-off (b), addressTrust): no key goes to them until the person confirms them.
  const whole = serverWhole(theirs, opened, first ? { ...secretsOf(S), ...addressesIn(theirs) } : secretsOf(S));
  const trust = theirs.lock ? addressTrust(opened, theirs) : null;
  // The saved passwords: this device's and those of the server's vault as one, where it opened here. A vault sealed by an
  // older version, without the addresses, is sealed again with them by the push after this pull; so are readable
  // addresses changed without the passphrase (the vault vouches for others: tampered).
  let pw = null, sendBack = !!opened && (!hasAddresses(opened) || (!!trust && trust.tampered));
  if (opened && S.lock && (hasPasswords(S) || hasPasswords(opened))) {
    pw = mergePasswords(passwordsAfter(S.passwords, whole.passwordsGone), opened.passwords, Date.now()); sendBack = sendBack || pw.sendBack;
  }
  if (ours) {
    // Only the saved passwords are merged, item by item: a copy of this browser whose last write of the vault did not
    // land (the page was reloaded a moment after a pull) gets back what that pull had brought, and then sends it again.
    if (!pw || canon(pw.passwords) === canon(S.passwords)) return false;
    S.passwords = pw.passwords; writeSettingsLocal(); emit('settings-replaced', false, ['passwords']);
    return true;
  }
  const take = older || (verdict === 'take' && descends(Number.isFinite(meta.setRev) ? meta.setRev : 0, rec));
  let target = whole, made = [];
  // The first sync of this device (it never synced, or starts over): what it has are mostly the settings it began with,
  // whose lists (the prompts, the agents) it seeded with ids of its own. Merged, they would join the account's as copies;
  // so the account's settings are taken, as before Release 1, and only the keys this device alone has stay ('mix').
  if (!take && first) target = { ...whole, keys: keysOfBoth(S.keys, whole.keys) };
  else if (!take) {
    // The base is the copy last synced here, unless the lock moved meanwhile (then, as on a first sync, there is none).
    const mine = settingsView(S), b = !moved ? baseOfSettings() : null;
    const r = merge3(b ? { ...b, asides: undefined, _gone: removedIds(meta.setIds, b, SETTINGS_SCHEMA) } : UNKNOWN, { ...mine, asides: undefined, _gone: removedIds(meta.setIds, mine, SETTINGS_SCHEMA) },
      { ...whole, asides: undefined, _gone: removedIds(meta.setIds, whole, SETTINGS_SCHEMA) }, SETTINGS_SCHEMA, '', { now: Date.now(), dev: DEV });
    target = r.value; made = r.asides;
  }
  const paths = applySettings(target);
  const marked = markAddresses(opened, first && trust ? trust.unconfirmed : {});
  if (pw && canon(pw.passwords) !== canon(S.passwords)) { S.passwords = pw.passwords; paths.push('passwords'); }
  if (!S.lock && 'passwords' in S) delete S.passwords;                 // they are only kept sealed: encryption is off
  if (keepAside(whole.asides, made)) paths.push('asides');
  if (Number.isFinite(rec.rev)) meta.setRev = rec.rev;
  meta.setIds = listIds(whole, SETTINGS_SCHEMA);
  const now = setSig();
  // Not changed here any more when what is here now is the server's copy; '' is no signature, so they go up otherwise:
  // also when the server's agents got their ids here, so that the server has them too.
  meta.set = !sendBack && !unnamed(theirs) && (take || canon(settingsView(S)) === canon(settingsView(whole))) ? now : '';
  if (meta.set === now) noteSetBase(settingsView(S));
  if (!paths.length) { if (marked) { writeSettingsLocal(); emit('settings-replaced', true, ['_unconfirmed']); askAddresses(marked); } return false; }
  // Whether they came back as this device had them is told along (repaintOpenPage): that is no news, and the offer to
  // undo a change in Settings stays. The paths that changed come second.
  writeSettingsLocal(); emit('settings-replaced', now === was, marked ? [...paths, '_unconfirmed'] : paths);
  askAddresses(marked);
  return true;
}
const askAddresses = marked => { if (marked === 'new') emit('addresses-unconfirmed', unconfirmedOf(S)); };
// The addresses of this device that are not confirmed (S._unconfirmed, a device key: core/sync-rules.js unconfirmedOf):
// those of a device that never synced and took them from readable settings that no vault vouched for (fresh), and no
// longer those the vault the server sent holds (opened: vouched for by a device that has the passphrase). When there are
// new ones the person is asked (ui/lock.js); until then no key goes to them (core/settings.js). Says whether the mark
// changed: 'new' when it holds addresses it did not before, else true or false.
function markAddresses(opened, fresh) {
  const before = canon(S._unconfirmed), m = { ...unconfirmedOf(S), ...fresh };
  if (isObj(opened) && typeof opened.localUrl === 'string') delete m.localUrl;
  if (isObj(opened) && Array.isArray(opened.services)) delete m.services;
  if (Object.keys(m).length) S._unconfirmed = m; else delete S._unconfirmed;
  if (canon(S._unconfirmed) === before) return false;
  return Object.keys(fresh).length && canon(fresh) !== before ? 'new' : true;
}
// The person confirmed the addresses this device took without the passphrase vouching for them (ui/lock.js): the keys go
// to them from now on, and they are sealed with the keys, with the signature of the readable ones (addrSig), so that the
// vault on the server vouches for them on every device: the settings go up again for it.
function confirmAddresses() {
  if (!('_unconfirmed' in S)) return;
  delete S._unconfirmed; meta.set = ''; saveMeta();
  writeSettingsLocal(); emit('settings-replaced', true, ['_unconfirmed']);
  schedule(0);
}
// The projects of a pull page or of an ids= answer, by the same rule (PROJECTS_SCHEMA, the projects wrapped as
// {projects} for merge3): today's rule "changed here: only gain the projects the server has that are unknown here" is
// gone, since merge3 also keeps a change of a known one and a removal. What a merge kept aside joins the asides of the
// settings. This tab's own write (same) is noted as for the settings. Says 'stop' when the app was locked meanwhile, else
// whether the projects here changed.
async function projectsNews(rec) {
  if (!isObj(rec)) return false;
  if (rec.same) { if (Number.isFinite(rec.rev)) { if (newerThan(meta.projRev, rec.rev)) meta.proj = ''; meta.projRev = rec.rev; } return false; }
  const theirs = await open(rec.data);
  if (paused()) { setState('locked'); return 'stop'; }
  if (!Array.isArray(theirs)) return false;
  const dirty = projSig() !== meta.proj, synced = dirty && Number.isFinite(rec.rev) && rec.rev === meta.projRev, older = synced && olderHere.projects;
  const take = older || (!dirty && descends(Number.isFinite(meta.projRev) ? meta.projRev : 0, rec));
  if (synced && !older) return false;      // the copy this device last synced: as for the settings
  let target = theirs, made = [];
  if (!take) {
    const here = { projects: app.projects }, there = { projects: theirs };
    const b = baseOfProjects() ? { projects: baseOfProjects() } : null;
    const r = merge3(b ? { ...b, _gone: removedIds(meta.projIds, b, PROJECTS_SCHEMA) } : UNKNOWN, { ...here, _gone: removedIds(meta.projIds, here, PROJECTS_SCHEMA) }, { ...there, _gone: removedIds(meta.projIds, there, PROJECTS_SCHEMA) },
      PROJECTS_SCHEMA, '', { now: Date.now(), dev: DEV });
    if (Array.isArray(r.value.projects)) { target = r.value.projects; made = r.asides; }
  }
  const paths = [];
  becomeList(app.projects, target, PROJECTS_SCHEMA, [{ k: 'projects' }], paths, new Set());
  if (made.length && keepAside(made)) { writeSettingsLocal(); emit('settings-replaced', false, ['asides']); }
  if (Number.isFinite(rec.rev)) meta.projRev = rec.rev;
  meta.projIds = listIds({ projects: theirs }, PROJECTS_SCHEMA);
  meta.proj = take || canon(app.projects) === canon(theirs) ? projSig() : '';
  if (meta.proj) noteProjBase(app.projects);
  if (paths.length) writeProjectsLocal();
  return paths.length > 0;
}
// A record of a pull page or of an ids= answer ({id, rev, k, hist, data} or {id, rev, same}), through the rows of
// p1Incoming (5.12): skip (busy: the cursor stays below it, or it stays on the fetch list), own (this tab's own write:
// only its revision is noted), take or merge (the chat takes the place of the copy here, at the same index of the list,
// or comes last when it is new here), same (only the notes), and deleted or unreadable (nothing). Says 'skip', or whether
// a chat here changed: a take or a merge, the only rows that draw anything (own and same draw nothing). Opening a sealed
// copy waits, so the chat here is looked up after that, and nothing is taken when the app was locked meanwhile (its
// chats are put away). Nothing of this is inferred: a chat that is not in the answer stays as it is.
async function takeRecord(rec) {
  const id = rec.id, sealed = !!(rec.data && rec.data.enc), data = rec.same ? undefined : await open(rec.data);
  if (paused()) return false;
  const i = app.chats.findIndex(c => c.id === id), local = i >= 0 ? app.chats[i] : undefined, force = forced.has(id);
  // This tab's own write ('same') brings nothing to take, so it is noted also while the chat is busy.
  let res = p1Incoming(local, { ...rec, data }, { busy: rec.same ? false : busy, forced: force, lockTag: lockTag(S), sig: at(meta.sig, id), rev: at(meta.rev, id),
    del: at(meta.del, id), now: Date.now(), dev: DEV });
  if (res.action === 'skip') { wait(id, local); return 'skip'; }
  if (res.action === 'unreadable' && sealed && !data) sealedElsewhere.add(id); else sealedElsewhere.delete(id);
  const w = waiting.get(id);
  waiting.delete(id); forced.delete(id); wanted.delete(id); backHere(id);
  // The copy waited while the chat was busy, and grew from what this device had then: merged on that (5.7, onIdle).
  if (res.action === 'merge' && w && w.base && !force && !local._slim && descends(w.rev, rec)) res = onBase(w.base, local, data);
  if (res.action === 'own') {
    put(meta.rev, id, rec.rev);
    // The answer of that write was lost (the notes did not know its revision): what was sent is not known, so the copy
    // here counts as changed and goes up once more (a change undone here meanwhile would else look synced).
    if (res.sig === null) delete meta.sig[id];
    // This tab's write of a chat that is no longer here. Deleted by the person (before the write's answer came, or
    // after it): the delete is of that revision. Gone for another reason (the list here lost it): fetched again.
    if (res.del !== undefined) { if (own(meta.del, id) || removed.has(id)) put(meta.del, id, res.del); else if (!local) wanted.add(id); }
    return false;
  }
  if (res.action !== 'take' && res.action !== 'merge' && res.action !== 'same') return false;
  if (res.action !== 'same') { if (i >= 0) app.chats[i] = res.chat; else app.chats.push(res.chat); }
  put(meta.rev, id, rec.rev);
  // A merge that holds something the server's copy lacks stays changed here (sig null), and goes up on rec.rev. A chat
  // that comes readable while encryption is on (an older server wrote the answers of scheduled tasks that way) is not
  // marked as sent either: the next push sends it sealed, in place of the readable copy on the server.
  if (typeof res.sig !== 'string' || (S.lock && !sealed)) delete meta.sig[id]; else put(meta.sig, id, res.sig);
  if (res.action === 'merge' && res.kept) emit('notice', `Two versions of “${res.chat.title || 'a chat'}” were kept.`);
  return res.action !== 'same';
}
// The merge of p1Incoming's row 6, on the base the chat had when the copy began to wait (waiting): what only one side
// changed is that side's, without an aside.
function onBase(base, local, data) {
  const out = mergeChat(base, local, data, { now: Date.now(), dev: DEV });
  const changed = out.kind !== 'theirs' && out.kind !== 'same', kept = out.asides.length > 0 || out.notes.some(n => n.code === 'forked');
  return { action: 'merge', chat: out.chat, kind: out.kind, changed, kept, asides: out.asides, notes: out.notes, sig: changed ? null : signature(lockTag(S), out.chat) };
}
// A tombstone [id, rev] of a pull page or of an ids= answer, through p1Tombstone: deleted on both sides, or a copy here
// that nobody changed, goes ('gone'); a copy changed here stays, on the tombstone's revision, so that the push brings
// it back ('kept'). A busy chat waits ('skip'). Says what happened, or false.
function takeTomb(pair) {
  if (!Array.isArray(pair) || typeof pair[0] !== 'string') return false;
  const [id, rev] = pair, i = app.chats.findIndex(c => c.id === id), local = i >= 0 ? app.chats[i] : undefined;
  if (local && busy(id)) { wait(id, local); return 'skip'; }
  waiting.delete(id); forced.delete(id); wanted.delete(id); sealedElsewhere.delete(id); backHere(id);
  const t = p1Tombstone(local, [id, rev], meta, { lockTag: lockTag(S) });
  if (t.action === 'both' || t.action === 'remove') {
    // A tombstone taken is a delete done, here as in the notes (also one whose answer was lost): a later echo of this
    // tab's own write of the chat (a server put back from a backup) no longer sends the delete again.
    delete meta.del[id]; delete meta.sig[id]; delete meta.rev[id]; removed.delete(id);
    if (!local) return false;
    app.chats.splice(i, 1); if (app.currentId === id) app.currentId = null;
    return 'gone';
  }
  if (t.action !== 'keep') return false;
  put(meta.rev, id, rev);
  // Deleted elsewhere, but changed here: it stays, and its push brings it back. A chat a restore from a backup put back
  // on its id meets its own tombstone so: that it comes back is what the person asked for, and no other device changed it.
  if (!restoredIds.has(id)) tell(t.notice);
  if (t.chat) { app.chats[i] = t.chat; return 'kept'; }
  return false;
}
/* ---- The lock of the account (SYNC-DESIGN 6.6, p1Lock) ---- */

// Every answer of a pull or a fetch says the account's lock (lock: its fp, '' without one; a server that does not say it,
// as the pretend servers of the unit tests, says it by the lock of the settings it sends). p1Lock compares it with this
// device's before anything of the answer is taken or anything is sent (lock-dropped-by-stale-device): the same lock goes
// on; any other answer is asked of the person, and until it is answered this device takes nothing and sends nothing, and
// keeps everything it holds as it is (P1 never removes local data because of a lock change). asked: that question, while
// it waits: {action (p1Lock's), fp (the account's lock), lock (the account's lock object, which a passphrase is checked
// against; null when it could not be read), later (the person chose Not now: it is not asked again by itself, and the
// sync line of Settings keeps a button for it, askAgain)}. The questions are ui/lock.js's: a passphrase ('passphrase-needed':
// ask-on, ask-changed, ask-both, ask-off) or a choice ('lock-choice': follow, ask-on-or-off). 'follow' (encryption turned
// off elsewhere) is always asked as a choice: a lock that went from the readable settings is never followed by itself.
// While a question waits, or while Sleutel is locked, the account's lock is looked up by /api/me (lockLook), not by a pull,
// which would bring what cannot be taken now.
let asked = null, lookedAt = 0;
// routeOn: the lock this device has, while it turns it on for an account that has none (the choice 'Turn it on for the
// account', through the lock's own route): the account's settings it meets meanwhile (a conflict) are merged in as the
// readable settings they are, and go up under this lock.
let routeOn = '';
const CHOICE = new Set(['follow', 'ask-on-or-off']);
const lockOfAnswer = b => {
  if (!isObj(b)) return undefined;
  if (typeof b.lock === 'string') return b.lock;
  return isObj(b.settings) && isObj(b.settings.data) ? lockTag(b.settings.data) : undefined;
};
// The answer says the lock this device has, or nothing of it: true, and a question that waited has gone. Else the
// question (ask) and false: nothing of the answer is taken.
async function lockGate(b) {
  const fp = lockOfAnswer(b);
  if (fp === undefined || (routeOn && fp === '' && lockTag(S) === routeOn)) return true;
  const action = p1Lock(fp, lockTag(S), !!app.vaultKey, meta);
  if (action === 'go') { settle(); return true; }
  // Encryption gone from the account while the lock here is the one it had ('follow'): followed only with the proof that
  // the account's settings carry (hand-off (a), step L3b), checked once per question; without it the person is asked.
  let proven = false;
  if (action === 'follow') {
    if (asked && asked.action === action && asked.fp === fp) proven = !!asked.proven;
    else {
      const tag = lockTag(S), key = app.vaultKey;
      proven = await offProven(b);
      if (lockTag(S) !== tag || app.vaultKey !== key) return false;            // the lock here changed meanwhile: the next round looks again
      // A proof holds for the lock it ends for good: whoever can write the server's data folder can put back the settings of
      // a moment when encryption was off, with that moment's proof. So it is followed by itself only when no chat written
      // here (or deleted here) waits to go up, which would then go readable, and no chat of the answer is sealed under a
      // third lock; else it is asked.
      const u = proven ? unsentNow() : null;
      if (proven && (u.chats.size + u.deletes > 0 || sealedUnderAnother(b))) proven = false;
    }
  }
  await ask(action, fp, b, proven);
  return false;
}
// Whether a chat of the answer is sealed under a lock that is neither this device's nor none (its k).
const kOfRecord = c => (!isObj(c) ? '' : typeof c.k === 'string' ? c.k : isObj(c.data) && typeof c.data.k === 'string' ? c.data.k : '');
const sealedUnderAnother = b => isObj(b) && Array.isArray(b.chats) && b.chats.some(c => { const k = kOfRecord(c); return k !== '' && k !== lockTag(S); });
// Whether the account's settings (those of the answer, or asked for with ids=settings) carry the proof that encryption
// was turned off: sealed with the key of this device's lock, naming that lock (core/sync-rules.js lockEndProven). Turning
// encryption off leaves it there (ui/lock.js turnLockOff); whoever takes the lock out of the readable settings without
// the passphrase cannot make one.
async function offProven(b) {
  const data = x => (isObj(x) && isObj(x.settings) && isObj(x.settings.data) ? x.settings.data : null);
  let d = data(b);
  if (!d) { try { d = data(await api('GET', pullPath(meta.since || 0, '&ids=settings'))); } catch { d = null; } }
  if (!d || lockTag(d) !== '' || !isObj(d.lockEnd)) return false;
  return lockEndProven(await open({ enc: d.lockEnd }), lockTag(S));
}
function settle() { if (!asked) return; asked = null; delete meta.lockWait; saveMeta(); emit('sync-counts-changed'); }
// Nothing is set aside meanwhile (hand-off (c), step L3b): what this browser keeps stays as it was, sealed with the key it
// had, until the question is answered (lockAnswered), so a reload before that loses nothing.
async function ask(action, fp, b, proven = false) {
  if (asked && asked.action === action && asked.fp === fp) { setState('locked'); return; }     // asked already (or Not now)
  const d = isObj(b) && isObj(b.settings) && isObj(b.settings.data) ? b.settings.data : null;
  const lock = !fp ? null : d && lockTag(d) === fp ? d.lock : await accountLock(fp);
  asked = { action, fp, lock: isObj(lock) ? lock : null, later: false, ...(proven ? { proven: true } : {}) };
  meta.lockWait = fp; saveMeta();
  setState('locked');
  emit('sync-counts-changed');
  tellAsk();
}
// A proven 'follow' is no question: ui/lock.js turns encryption off here, as turning it off does here ('lock-follow').
const tellAsk = () => {
  if (!asked) return;
  if (asked.proven) emit('lock-follow', { ...asked });
  else if (CHOICE.has(asked.action)) emit('lock-choice', { ...asked }); else emit('passphrase-needed', { ...asked });
};
// The account's lock object, from its settings (ids=settings: always with their data), when it is the one of fp.
async function accountLock(fp) {
  try {
    const b = await api('GET', pullPath(meta.since || 0, '&ids=settings')), d = isObj(b) && isObj(b.settings) ? b.settings.data : null;
    return isObj(d) && lockTag(d) === fp ? d.lock : null;
  } catch { return null; }
}
// The account's lock by /api/me. Says whether a round can go on: the lock is this device's (or the answer says nothing of
// it); else it is asked. Not more often than every 3 s while locked.
async function lockLook() {
  if (!on) return false;
  if (paused() && Date.now() - lookedAt < 3000) return false;
  lookedAt = Date.now();
  let me;
  try { me = await api('GET', '/me'); } catch { return false; }
  return lockGate(isObj(me) && typeof me.lock === 'string' ? { lock: me.lock } : null);
}
// What ui/lock.js tells once a question is answered: the lock here is now the account's (the passphrase given, encryption
// turned on for the account or off here). The notes say so, the chats are signed anew (the lock is in every signature),
// and a round sends what waited, sealed as the lock now is. oldKey: the key this device had, when the lock here changed;
// what this browser keeps sealed with it apart from the vault (the text of the project files, features/kb.js) is kept
// again as the lock now is: readable once encryption went here ('encryption-off-elsewhere'), sealed with the new key once
// the account's passphrase was given ('relocked'). It stayed sealed with oldKey while the question waited.
function lockAnswered(oldKey) {
  asked = null; delete meta.lockWait; meta.lockSeen = lockTag(S);
  if (halted && halted.why === 'lock') halted = null;
  chatsChanged(); saveMeta(); emit('sync-counts-changed');
  if (oldKey && !S.lock) emit('encryption-off-elsewhere', oldKey);
  else if (oldKey && S.lock) emit('relocked', oldKey);
  schedule(0);
}
// Not now: the question closes and sync stays paused; it is not asked again by itself. askAgain: asked again (the button
// of the sync line). lockAgain: asked anew from what this device is now (ui/lock.js: after "I do not know the previous
// passphrase" the store here is gone, and the question is the one of a device without a lock).
function notNow() { if (asked) { asked.later = true; emit('sync-counts-changed'); } }
function askAgain() { if (asked) { asked.later = false; tellAsk(); } }
function lockAgain() {
  if (!asked) return null;
  const action = p1Lock(asked.fp, lockTag(S), !!app.vaultKey, meta);
  if (action === 'go') { settle(); return null; }
  asked = { ...asked, action, later: false };
  emit('sync-counts-changed');
  return { ...asked };
}
// This device's encrypted copy is gone while its lock is not (a lock an earlier version left half on, its storage cleaned):
// unlocked empty, it forgets what it knew of the server (the notes: since 0, no signatures, revisions or deletes), so that
// every chat, the settings and the projects come back from it, and nothing is taken for deleted (vault-lock's missing
// vault, SYNC-DESIGN 6.6 showUnlock).
function forgetSynced() {
  Object.assign(meta, { since: 0, sig: {}, rev: {}, del: {}, held: {}, conflicts: {}, back: {}, pv: 1, set: '', proj: '', setIds: {}, projIds: {} });
  delete meta.setRev; delete meta.projRev; delete meta.stale;
  wanted.clear(); forced.clear(); waiting.clear(); removed.clear(); sealedElsewhere.clear(); refusedNow.clear();
  chatsChanged(); saveMeta();
}

/* ---- The round of Release 1 (5.12): pull every page, fetch, push ---- */

// The engine's requests carry the label of Release 1 (pv: 1) and this tab's id; since= stays first in a pull's query.
const pullPath = (since, more = '') => `/sync?since=${since}&pv=1&tab=${TAB}${more}`;
// One answer of the server as p1AfterPush reads it, {status, body}. No answer at all (the network) throws, as api() does.
async function answerOf(method, path, body, signal) {
  try { return { status: 200, body: await api(method, path, body, signal) }; }
  catch (e) { if (e.auth) return { status: 401, body: null }; if (Number.isFinite(e.status)) return { status: e.status, body: e.body }; throw e; }
}
const stopped = s => Object.assign(new Error(s), { stop: s });
// A round stopped by an answer of the server: its status goes with the error, for serverFailed.
const stoppedBy = (s, answer) => Object.assign(stopped(s), Number.isFinite(answer && answer.status) ? { status: answer.status } : {});
// problem after a failure that is no refused upload: { status } when the Sleutel server, or what stands in front of it,
// answered with an error (500 or more: the API failed, or nginx in front of it answered 502 to 504; 400 to 499: it
// refused, as a rate limit of nginx or Cloudflare with 429, or a firewall page with 403), else null (no answer at all:
// offline). A sign-in that ran out is no problem of the server (auth: the state says it); 413 and 507 of the upload keep
// their own path (pushChats), with why the server gave.
const serverFailed = e => (e && !e.auth && Number.isFinite(e.status) && e.status >= 400 ? { status: e.status } : null);

// The start check (5.12, p1Start): when the notes come from the page before Release 1 (no pv), are marked stale (H2),
// or an answer carries another boot (the API started again, as after a restore from a backup). The content-free list
// says what the server holds; a chat it went back on or lost counts as changed here and goes up, one that differs here
// is fetched and merged (forced), and one this browser lost comes back. Nothing is deleted for being absent (H1).
// Notes marked stale for the settings or the projects (their write, or the vault's, was refused): what this browser
// kept of them is older than what the notes say went up, so they are fetched too, and the server's copy this device last
// synced is taken instead of going up as a change made here (settingsNews, projectsNews: olderHere).
// Says false when the app was locked meanwhile.
const olderHere = { settings: false, projects: false };
async function startCheck() {
  const mark = isObj(meta.stale) && Array.isArray(meta.stale.parts) ? meta.stale.parts : [];
  const b = await api('GET', pullPath(meta.since || 0, '&list=1'));
  if (paused() || !(await lockGate(b))) return false;
  if (!isObj(b.list)) {                    // a server that keeps no list has nothing to check against
    meta.pv = 1; if (b.boot !== undefined) meta.boot = b.boot; delete meta.stale; saveMeta(); return true;
  }
  const r = p1Start(meta, app.chats, { ...b.list, boot: b.boot }, { lockTag: lockTag(S) });
  meta = notesOf(r.meta);
  chatsChanged();                          // p1Start signed every chat: what was kept of them is made again
  for (const id of r.fetchIds) { wanted.add(id); forced.add(id); }
  // A copy that waited for a busy chat (waiting) is gone from the server when the list has the chat at most the cursor and
  // nothing fetches it (put back from a backup taken before that copy): neither the pull nor a fetch brings it again, so
  // the chat stops waiting for it, and what is here goes up once it is free (else it was held back until a reload).
  if (waiting.size) {
    const pairs = [b.list.chats, b.list.deleted].flatMap(l => (Array.isArray(l) ? l : []).filter(p => Array.isArray(p) && Number.isFinite(p[1])));
    const above = new Set(pairs.filter(p => p[1] > (meta.since || 0)).map(p => p[0]));
    for (const id of [...waiting.keys()]) if (!wanted.has(id) && !above.has(id)) waiting.delete(id);
  }
  if (!(await earlyDeletes(b.list))) return false;
  saveMeta();
  olderHere.settings = mark.includes('settings') || mark.includes('vault');
  olderHere.projects = mark.includes('projects') || mark.includes('vault');
  try { if (meta.since && (olderHere.settings || olderHere.projects) && !(await fetchDocs())) return false; }
  finally { olderHere.settings = olderHere.projects = false; }
  return true;
}
// A delete the person made before this device had ever checked (deleted() marks it -1 and keeps the signature of the
// copy it had synced: the page before knew no revisions) goes on the revision of the server's copy when that copy is
// the one this device had synced: at most since, or signing as it did. A copy that changed elsewhere since goes on 0,
// so that the server answers with a conflict and the chat comes back, as one changed after the delete. A chat the
// server does not hold has nothing to delete. Says false when the app was locked meanwhile.
async function earlyDeletes(list) {
  const early = Object.keys(meta.del).filter(id => meta.del[id] === -1);
  if (!early.length) return true;
  const since = meta.since || 0, live = new Map((Array.isArray(list.chats) ? list.chats : []).filter(p => Array.isArray(p)).map(p => [p[0], p[1]]));
  const settle = (id, rev) => { if (rev === null) delete meta.del[id]; else put(meta.del, id, rev); delete meta.sig[id]; };
  const ask = [];
  for (const id of early) { const L = live.get(id); if (!Number.isFinite(L)) settle(id, null); else if (L <= since) settle(id, L); else ask.push(id); }
  for (let i = 0; i < ask.length; i += 100) {
    const want = ask.slice(i, i + 100), b = await api('GET', pullPath(since, '&ids=' + want.join(',')));
    for (const rec of Array.isArray(b.chats) ? b.chats : []) {
      if (!isObj(rec) || !want.includes(rec.id) || at(meta.del, rec.id) !== -1) continue;
      const data = await open(rec.data);
      if (paused()) return false;
      settle(rec.id, data && signature(lockTag(S), data) === at(meta.sig, rec.id) ? rec.rev : 0);
    }
  }
  for (const id of ask) if (at(meta.del, id) === -1) settle(id, 0);      // not shown to this device: the server decides
  return true;
}

// What a pull or a fetch took in is kept and told once it is done. news: the ids of the chats taken, merged or removed
// here (own and same change nothing on screen and are not among them); other: the settings or the projects were taken.
// The chats here are written to this browser, the notes after them, and the screen hears 'data-changed' with the ids
// (none when only the settings or the projects changed; nothing at all is told when nothing was taken). A chat that took
// another's place kept it in the list (takeRecord, takeTomb): the object is new, so code that waits for something finds
// the chat again by its id. The chats another device deleted are told as a delete made here is (their shared links leave
// the list: features/shares.js).
function taken(news, other, gone) {
  const changed = news.size > 0 || other;
  if (changed) writeChatsLocal();
  saveMeta();
  if (changed) emit('data-changed', [...news]);
  if (gone.length) emit('chats-deleted', gone);
}

// Every page of what changed on the server since the cursor, while more come. Says false when the round cannot go on:
// the account's lock is not this device's (lockGate: the question waits), or the app was locked meanwhile: then none of
// the page is taken and since stays, so that the pull after the answer or the unlock asks for it again.
async function pullAll() {
  const first = !meta.since;
  let cursor = meta.since || 0, skipped = [], other = false, starts = 0, last = null;
  const news = new Set(), gone = [];
  for (let pages = 0; ; pages++) {
    const b = await api('GET', pullPath(cursor));
    if (paused()) { setState('locked'); return false; }
    if (!(await lockGate(b))) return false;
    // The API started again since the last check (a restore from a backup goes with a restart): the start check first,
    // then the pull again from the cursor.
    if (b.boot !== undefined && b.boot !== meta.boot) {
      if (++starts > 2) throw new Error('the server keeps starting again');
      if (!(await startCheck())) { setState('locked'); return false; }
      cursor = meta.since || 0; skipped = []; continue;
    }
    last = b;
    for (const [rec, news] of [[b.settings, r => settingsNews(r, first)], [b.projects, projectsNews]]) {
      const r = rec ? await news(rec) : false;
      if (r === 'stop') return false;
      if (r) other = true;
    }
    for (const rec of Array.isArray(b.chats) ? b.chats : []) {
      if (!isObj(rec) || typeof rec.id !== 'string') continue;
      const r = await takeRecord(rec);
      if (r === 'skip') skipped.push(rec.rev); else if (r) news.add(rec.id);
    }
    // Locked while the answer was being opened: what came after the lock could not be opened, and the chats here are
    // put away. The deletions are not taken against them and since stays: the pull after unlocking takes it all in.
    if (paused()) { setState('locked'); return false; }
    for (const pair of Array.isArray(b.deleted) ? b.deleted : []) {
      const r = takeTomb(pair);
      if (r === 'skip') skipped.push(pair[1]); else if (r === 'gone') { gone.push(pair[0]); news.add(pair[0]); } else if (r === 'kept') news.add(pair[0]);
    }
    if (!b.more) { cursor = b.now; break; }
    if (!(b.now > cursor) || pages > 100000) throw new Error('a page of the pull did not get on');
    cursor = b.now;
  }
  // What the last page says of older pages: how many of their proposals wait, and when one was last seen.
  if (last) { legacy.n = Number.isFinite(last.legacy) ? last.legacy : 0; if (Number.isFinite(last.oldSeen)) legacy.oldSeen = last.oldSeen; legacy.cursor = cursor; heardOld(last.oldSeen); }
  // The cursor stays below a chat that was skipped (busy), so that it comes again with the next pull (p1Cursor).
  meta.since = p1Cursor({ now: cursor }, skipped);
  taken(news, other, gone);
  lastOk = Date.now(); pulled = true; setState('ok');
  return true;
}

// The chats on the fetch list, by ids= (in requests of at most 100, each paged by the server: left), whatever since is:
// they come with their data, and go through the same rows as a pull's. A busy one is not asked for: it stays on the list
// until it is free (chat-idle).
async function fetchAll() {
  if (fetchable().length) { fetching = true; emit('sync-counts-changed'); }        // the line says how many come
  try { return await fetchSome(); } finally { fetching = false; }
}
async function fetchSome() {
  const news = new Set(), gone = [];
  for (let n = 0; n < 3 && fetchable().length; n++) {
    // The chats this browser lost (meta.back: nothing here waits for them) are asked for after the others, in requests of
    // their own, so that a record the server cannot read among them keeps no chat here from being fetched and merged.
    const ids = fetchable(), here = ids.filter(id => !own(meta.back, id));
    let want = (here.length ? here : ids).slice(0, 100);
    for (let i = 0; want.length && i < 1000; i++) {
      let b;
      // A request the server refuses (a status of its own) stops neither the fetch nor the round: its chats wait for the
      // next round (refusedNow), and the rest of the round goes on, the push included; before, one record the server could
      // not read kept every change of this device from going up. No answer at all, or the session gone, still stops it.
      try { b = await api('GET', pullPath(meta.since || 0, '&ids=' + want.map(encodeURIComponent).join(','))); }
      catch (e) { if (!e || e.auth || !Number.isFinite(e.status)) throw e; want.forEach(id => refusedNow.add(id)); break; }
      if (paused()) { setState('locked'); return false; }
      if (!(await lockGate(b))) return false;
      const left = new Set(Array.isArray(b.left) ? b.left : []), seen = new Set();
      for (const rec of Array.isArray(b.chats) ? b.chats : []) {
        if (!isObj(rec) || typeof rec.id !== 'string') continue;
        seen.add(rec.id);
        if ((await takeRecord(rec)) === true) news.add(rec.id);
      }
      if (paused()) { setState('locked'); return false; }
      for (const pair of Array.isArray(b.deleted) ? b.deleted : []) {
        if (Array.isArray(pair)) seen.add(pair[0]);
        const r = takeTomb(pair);
        if (r === 'gone') { gone.push(pair[0]); news.add(pair[0]); } else if (r === 'kept') news.add(pair[0]);
      }
      // Asked for and neither sent nor left for the next page: the server holds no such chat. A copy here that this
      // device knows no revision of is one the server never had (written offline on today's page, which marks every chat
      // it keeps shortened): on revision 0 it goes up as it is, as p1Push sends a shortened copy the server holds no
      // record of. Without it the push asked for that copy again at each pass, and sent nothing else either.
      for (const id of want) if (!seen.has(id) && !left.has(id)) {
        wanted.delete(id); forced.delete(id); backHere(id);
        if (at(meta.rev, id) === undefined && app.chats.some(c => c.id === id)) { put(meta.rev, id, 0); saveMeta(); }
      }
      want = want.filter(id => left.has(id));
    }
  }
  taken(news, false, gone);
  return true;
}

// The settings and the projects, fetched by ids= whatever since is (after a conflict: another device saved in between),
// and taken through the same rows as a pull's: changed here, they are merged. Says false when the round cannot go on.
async function fetchDocs() {
  const b = await api('GET', pullPath(meta.since || 0, '&ids=settings,projects'));
  if (paused()) { setState('locked'); return false; }
  if (!(await lockGate(b))) return false;
  let other = false;
  for (const [rec, news] of [[b.settings, r => settingsNews(r, false)], [b.projects, projectsNews]]) {
    const r = rec ? await news(rec) : false;
    if (r === 'stop') return false;
    if (r) other = true;
  }
  taken(new Set(), other, []);
  return true;
}
/* ---- The proposals of older pages (3.5, 5.12 p1Legacy) ---- */

// What a proposal holds, readable here, or null when it cannot be (sealed under another lock, or not opened: it waits).
// The settings of an older page carry their secrets in a vault: opened, they stand as their own paths, as the server's
// do (serverWhole); without a lock there are no saved passwords in them. Agents it kept without an id get the ids every
// device gives them, so that the merge knows them (core/settings.js withAgentIds).
async function proposalData(it) {
  if (it.kind === 'del') return undefined;
  if (it.kind === 'settings') {
    const d = it.data;
    // Readable settings of an older page are opened too while this device turns its lock on for an account without one.
    const readableForRoute = !!routeOn && lockTag(S) === routeOn && isObj(d) && lockTag(d) === '';
    if (!isObj(d) || (lockTag(d) !== lockTag(S) && !readableForRoute)) return null;
    const opened = d.lock && d.vault ? await open({ enc: d.vault }) : null;
    if (d.lock && !isObj(opened)) return null;
    const { vault: _vault, passwords: _passwords, ...values } = d;
    const whole = d.lock ? { ...values, ...secretsToUse(opened, secretsOf(S)) } : values;
    if (!isObj(whole.memory) || !Array.isArray(whole.memory.items)) delete whole.memory;        // a memory that cannot be used is this device's
    if (unnamed(whole)) whole.council = { ...whole.council, agents: withAgentIds(whole.council.agents) };
    return whole;
  }
  if (typeof it.k === 'string' && it.k !== '' && it.k !== lockTag(S)) return null;
  return open(it.data);
}
// A notice of sync for the screen (ui/syncstate.js), with the title of the chat it is about where this device has it.
function tell(n) {
  if (!isObj(n) || typeof n.code !== 'string') return;
  const c = typeof n.id === 'string' ? app.chats.find(x => x.id === n.id) : undefined;
  emit('sync-notice', { ...n, title: c && typeof c.title === 'string' ? c.title : '' });
}
// A result of an older page's proposal goes up with the next push: what looks sent already (its signature is the one the
// notes keep) is counted as changed here, so that it does go. That is the case of a proposal that brought nothing new
// for the copy here: the copy here is the older page's own last change (the page before, in this browser, noted it as
// sent; the server had kept it aside), so the server lacks it, and the proposal is done only once the server has it.
function sendAgain(x) {
  if (x.kind === 'chat') { const c = app.chats.find(y => y.id === x.id); if (c && !c.private && sigNow(c) === at(meta.sig, x.id)) delete meta.sig[x.id]; }
  else if (x.kind === 'settings') { if (setSig() === meta.set) meta.set = ''; }
  else if (x.kind === 'projects') { if (projSig() === meta.proj) meta.proj = ''; }
}
// One page of proposals (opened) through p1Legacy, with the chats, the settings and the projects here as they are now,
// and what came out of it put in place. Gives the chats it changed (news), whether the settings or the projects did
// (other), whether a chat is to be fetched first (fetch), and whether a proposal was passed over for a reason that ends
// (again: a busy chat, one on the fetch list).
function settleProposals(items) {
  const accepted = new Set(Array.isArray(meta.legacyDone) ? meta.legacyDone : []), byPid = new Map(items.map(it => [it.pid, it]));
  const out = p1Legacy(items, { chats: app.chats, settings: syncedSettings(S), projects: app.projects }, meta,
    { lockTag: lockTag(S), now: Date.now(), dev: DEV, busy, fetchIds: [...wanted] });
  const news = new Set();
  let other = false;
  for (const e of out.changed) {
    if (e.kind === 'chat') {
      const i = app.chats.findIndex(c => c.id === e.id);
      if (i >= 0) app.chats[i] = e.chat; else app.chats.push(e.chat);
      delete meta.sig[e.id];
      if (e.undelete) { delete meta.del[e.id]; removed.delete(e.id); }       // changed on an older page after it was deleted here: it comes back
      if (Number.isFinite(e.base) && e.base > 0) put(meta.rev, e.id, e.base);
      news.add(e.id);
      if (e.kept) emit('notice', `Two versions of “${e.chat.title || 'a chat'}” were kept.`);
    } else if (e.kind === 'settings' && isObj(e.value)) {
      const paths = applySettings(e.value);
      if (S.lock && 'passwords' in e.value && canon(e.value.passwords) !== canon(S.passwords)) { S.passwords = e.value.passwords; paths.push('passwords'); }
      if (keepAside(e.asides)) paths.push('asides');
      if (paths.length) { writeSettingsLocal(); emit('settings-replaced', false, paths); }
      other = true;
    } else if (e.kind === 'projects' && Array.isArray(e.value)) {
      const paths = [];
      becomeList(app.projects, e.value, PROJECTS_SCHEMA, [{ k: 'projects' }], paths, new Set());
      if (paths.length) writeProjectsLocal();
      if (keepAside(e.asides)) { writeSettingsLocal(); emit('settings-replaced', false, ['asides']); }
      other = true;
    }
  }
  // What goes up with this round's push carries its proposals; a proposal with nothing new for the copy here goes the
  // same way (sendAgain), and only the deletes of chats that are not here and what the server stored before are done now.
  const up = [...out.carried], done = [];
  for (const pid of out.done) {
    const it = byPid.get(pid);
    if (it && it.kind !== 'del' && !accepted.has(pid)) up.push(it.kind === 'chat' ? { pid, kind: 'chat', id: it.id } : { pid, kind: it.kind });
    else done.push(pid);
  }
  for (const x of up) { carried.set(x.pid, x); sendAgain(x); }
  done.forEach(accept);
  for (const id of out.fetchIds) wanted.add(id);
  for (const n of out.notices) if (n.code === 'old-page-deleted') askDeletes(n); else tell(n);
  const settled = new Set([...out.done, ...out.carried.map(x => x.pid), ...out.waiting, ...out.notices.flatMap(n => (Array.isArray(n.pids) ? n.pids : []))]);
  return { news, other, fetch: out.fetchIds.length > 0, again: items.some(it => !settled.has(it.pid) && !accepted.has(it.pid)), held: out.waiting.length };
}
// An older page deleted chats that are here: never carried out here by itself (H1). The person is asked, once per older
// page (ui/syncstate.js shows the question): Delete them here too, or Keep them (answerOldDeletes).
function askDeletes(n) {
  const pids = (Array.isArray(n.pids) ? n.pids : []).filter(pid => !asking.has(pid));
  if (!pids.length) return;
  const ids = (Array.isArray(n.ids) ? n.ids : []).filter(id => app.chats.some(c => c.id === id));
  pids.forEach(pid => asking.add(pid));
  emit('old-page-deleted', { by: n.by, ids, titles: ids.map(id => app.chats.find(c => c.id === id).title || ''), pids });
  emit('sync-counts-changed');
}
// The person's answer to the question of an older page's deletes: 'delete' (Delete them here too: the caller deleted
// those chats here as Delete chat does, through deleted()) or 'keep' (Keep them). Either way those proposals are done,
// with the next batch. null: the question went without an answer (another question took its place), so it is asked again.
function answerOldDeletes(pids, answer) {
  const list = (Array.isArray(pids) ? pids : []).filter(pid => typeof pid === 'string');
  list.forEach(pid => asking.delete(pid));
  if (answer === 'delete' || answer === 'keep') list.forEach(accept);
  else legacy.again = true;
  saveMeta(); schedule();
}
// The proposals of older pages (5.12), once a pull said that some wait and this device is unlocked: asked for with
// legacy=1 (in pages: legacyAfter), each opened where it can be, and taken per record, oldest first (settleProposals). A
// chat, the settings or the projects merged with an older page's copy differ here now and go up with this round's push,
// each on the revision this device has; such a proposal is done only once the server has stored that result
// (meta.legacyDone, named in the batch after it). A run is made only when more proposals wait than this page knows of,
// or when one was passed over for a reason that ends. Says 'stop' when the round cannot go on (locked meanwhile),
// 'fetch' when a chat is to be fetched first (a shortened copy here), else true.
async function takeLegacy() {
  if (!(legacy.n > 0) || paused() || (!legacy.again && legacy.n <= legacy.known.size)) return true;
  const seen = new Set(), news = new Set();
  let after = '', other = false, fetch = false, again = false, held = 0;
  for (let n = 0; n < 1000; n++) {
    const b = await api('GET', pullPath(legacy.cursor || meta.since || 0, '&legacy=1' + (after ? '&legacyAfter=' + encodeURIComponent(after) : '')));
    if (paused()) { setState('locked'); return 'stop'; }
    const l = isObj(b.legacy) ? b.legacy : {}, raw = (Array.isArray(l.items) ? l.items : []).filter(x => isObj(x) && typeof x.pid === 'string' && x.pid);
    const items = [];
    for (const it of raw) items.push({ ...it, data: await proposalData(it) });
    if (paused()) { setState('locked'); return 'stop'; }
    raw.forEach(it => seen.add(it.pid));
    const r = settleProposals(items);
    r.news.forEach(id => news.add(id)); other = other || r.other; fetch = fetch || r.fetch; again = again || r.again; held += r.held;
    if (!(l.left > 0)) break;
    if (!raw.length) { again = true; break; }          // the page had no room left for them: the next round asks again
    after = raw[raw.length - 1].pid;
  }
  legacy.known = seen; legacy.again = again; legacy.held = held;
  taken(news, other, []);
  return fetch ? 'fetch' : true;
}
// The proposals of the round: taken in, and when a chat had to be fetched first, fetched and taken in once more. Says
// whether the round can go on.
async function oldPages() {
  for (let n = 0; n < 2; n++) {
    const r = await takeLegacy();
    if (r === 'stop') return false;
    if (r !== 'fetch') return true;
    if (!(await fetchAll())) return false;
  }
  return true;
}

// The word a save of the settings carries when the lock here is not the one the server had when this device last saw it
// (3.3: the server takes a change of the lock only with the word that names it). A change of the lock made here with an
// account goes through its own route first (lockRoute), which notes the lock it set, so that the word is left only for
// a lock here that the notes do not know as the server's.
const lockWord = (seen, tag) => (seen === tag ? '' : !seen ? 'on' : !tag ? 'off' : 'change');
// The proposals whose result goes up with a request of this kind ('chat', 'settings', 'projects'), for p1AfterPush; once
// one is in meta.legacyDone (the server stored its result), it is no longer carried.
const carriedOf = kind => [...carried.values()].filter(x => x.kind === kind);
const forgetCarried = () => { for (const pid of Array.isArray(meta.legacyDone) ? meta.legacyDone : []) carried.delete(pid); };
const accept = pid => { meta.legacyDone = [...new Set([...(Array.isArray(meta.legacyDone) ? meta.legacyDone : []), pid])]; };
// A delete of an item of the settings or the projects that waits for its Undo (ui/toast.js undoable: a skill, a prompt, a
// connector, a remembered fact, a project): nothing of it reaches the server until it is made, and an Undo sends nothing,
// as the settings sign again as the server has them. It holds nothing else back: a push meanwhile sends what else
// changed, with the item still in its place. where: where the item was, { path, at, item }: path the keys of its list in
// the settings ('skills', or 'memory' then 'items'; for the projects none, the list itself), at its index there. Gives
// the release, which works once; when the last hold of a kind goes (the Undo, or the delete made) a round is asked for.
// Without where nothing of that kind goes until the release.
const docsHeld = new Map();          // 'settings' | 'projects' -> [{ where }]
function holdDoc(kind, where = null) {
  if (kind !== 'settings' && kind !== 'projects') return () => {};
  const h = { where: isObj(where) && (kind === 'projects' || (Array.isArray(where.path) && where.path.length)) ? where : null };
  docsHeld.set(kind, [...(docsHeld.get(kind) || []), h]);
  let done = false;
  return () => {
    if (done) return;
    done = true;
    const left = (docsHeld.get(kind) || []).filter(x => x !== h);
    if (left.length) docsHeld.set(kind, left);
    else { docsHeld.delete(kind); schedule(); }
  };
}
// While a delete waits for its Undo (holdDoc), the settings or projects that go up are made with the item still in its
// place: the holder's fields (S for the settings, app for the projects) are put as they were before the delete for the
// moment the doc is signed and read for the wire (wire.js reads them before it waits for anything), and given back
// before any other code runs. A field is put back as a new object, so that what was read keeps the item.
function asHeld(kind, read) {
  const holds = docsHeld.get(kind);
  if (!holds) return read();
  const holder = kind === 'settings' ? S : app, was = {};
  try {
    for (const h of holds) {
      const [top, ...path] = kind === 'settings' ? h.where.path : ['projects', ...(h.where.path || [])];
      if (!own(was, top)) put(was, top, holder[top]);
      holder[top] = backAt(holder[top], path, h.where);
    }
    return read();
  } finally { for (const k of Object.keys(was)) holder[k] = was[k]; }
}
// The list at path in v, with item back at its index (or at the end of a list that got shorter), unless an item with its
// id is there already (another device's copy brought it back, or it never went).
function backAt(v, path, { at: i, item }) {
  if (path.length) return { ...(isObj(v) ? v : {}), [path[0]]: backAt(isObj(v) ? v[path[0]] : undefined, path.slice(1), { at: i, item }) };
  const list = Array.isArray(v) ? v : [];
  if (list.some(x => isObj(x) && isObj(item) && x.id === item.id)) return list;
  const n = Math.max(0, Math.min(Number.isInteger(i) ? i : list.length, list.length));
  return [...list.slice(0, n), item, ...list.slice(n)];
}
// The steps of push for the settings and the projects (3.3, 5.12): each goes up labelled when its signature is not the
// one the notes keep, on the revision this device last had of it (setRev, projRev; 0 for the first save), and through
// p1AfterPush with the answer. A conflict (another device saved in between) is fetched, merged and sent again on the
// revision that came. 409 proposals (a change of the lock while an older page's work waits) leaves them changed here: the
// next round sends them again (E4 merges the proposals first). Says false when the round stops: locked meanwhile, or the
// server refused them for their lock (halted, state 'locked').
async function sendDoc(kind) {
  const settings = kind === 'settings';
  for (let pass = 0; pass < 4; pass++) {
    // A hold that cannot say where its item was keeps the whole doc here until its release.
    if ((docsHeld.get(kind) || []).some(h => !h.where)) return true;
    let tag, view, sig, ids, sent, wired;
    asHeld(kind, () => {
      tag = lockTag(S); view = settings ? syncedSettings(S) : app.projects; sig = signature(tag, view);
      if (sig === (settings ? meta.set : meta.proj)) return;
      ids = settings ? listIds(view, SETTINGS_SCHEMA) : listIds({ projects: view }, PROJECTS_SCHEMA);
      sent = settings ? (({ passwords: _p, ...v }) => copyOf(v))(view) : copyOf(view);      // what goes up, as it was signed
      wired = settings ? wireSettings() : wireProjects();       // made from the settings as they were signed above
    });
    if (sig === (settings ? meta.set : meta.proj)) return true;
    const base = Number.isFinite(meta[settings ? 'setRev' : 'projRev']) ? meta[settings ? 'setRev' : 'projRev'] : 0, word = settings ? lockWord(meta.lockSeen, tag) : '';
    const data = await wired;
    if (paused() || lockTag(S) !== tag) return false;                        // locked, or the lock changed, while sealing: nothing goes
    const answer = await answerOf('PUT', '/' + kind, { pv: 1, tab: TAB, base, data, ...(word ? { lock: word } : {}) });
    const a = p1AfterPush(meta, { kind, base, sig, ...(settings ? { fp: tag } : {}), carried: carriedOf(kind) }, answer, Date.now());
    meta = notesOf(a.meta);
    if (answer.status === 200) meta[settings ? 'setIds' : 'projIds'] = ids;
    if (answer.status === 200 && (settings ? meta.set : meta.proj) === sig) { if (settings) setBase = { sig, tag, view: sent }; else projBase = { sig, tag, list: sent }; }
    forgetCarried();
    // 409 proposals: a change of the lock waits while an older page's work waits on the server (3.3). What this round
    // merged of it goes up with its push, and the settings go again in a later round. A proposal of the settings among
    // them can only be done before that: its result is in these very settings. So it is done now; the settings with it
    // stay here, changed, until the server takes them.
    if (a.legacy && settings && word) { for (const x of carriedOf('settings')) accept(x.pid); forgetCarried(); }
    saveMeta();
    if (a.state === 'expired') throw Object.assign(new Error('signed out'), { auth: true });
    if (a.state === 'sync2') { halted = { why: 'sync2' }; setState('sync2'); return false; }
    if (a.state) throw stoppedBy(a.state, answer);
    if (a.lock) { halted = { why: 'lock', tag, fp: a.lock.fp }; setState('locked'); return false; }
    if (a.legacy) return true;
    if (!a.fetchIds.length) return true;
    if (!(await fetchDocs())) return false;
  }
  return true;
}
// Once per device: the chats of scheduled tasks that this device took in readable before it knew better (takeRecord)
// are sent again, sealed. An older server wrote them that way while encryption was on.
function resendTaskChatsSealed() {
  if (!S.lock || meta.sealedTasks) return;
  app.chats.forEach(c => { if (c.taskId || (c.messages || []).some(m => m && m.task)) delete meta.sig[c.id]; });
  meta.sealedTasks = 1; saveMeta();
}
// The chats changed here go up in batches under maxBody, each on its base (the revision this device last had of it),
// and the deletes the person made here in the last one (p1Push); each answer through p1AfterPush. A conflict is
// fetched and merged, and goes up again on the next pass. Says false when the round stops: locked meanwhile, or the
// server refused what this device sealed (halted, state 'locked'). A 413 or a 507 stops the round as offline, with
// nothing counted as sent (problem keeps why); a 401 as signed out.
async function pushChats() {
  // The notices of the answers (a delete met a newer copy: the chat comes back) are told once the chat is here again.
  const later = [], tellLater = () => later.splice(0).forEach(tell);
  // A shortened copy is asked for once in a push: one that the fetch could not give back (its record on the server cannot
  // be read here) stays out of the puts (p1Push), and the other chats and the deletes still go.
  const askedFor = new Set();
  for (let pass = 0; pass < 4; pass++) {
    const tag = lockTag(S), p = p1Push(app.chats, notesToPush(), limits, holdsBack, { lockTag: tag, now: Date.now(), memo });
    if (p.start) { if (!(await startCheck()) || !(await fetchAll())) return false; continue; }
    const need = p.needIds.filter(id => !askedFor.has(id));
    if (need.length) { for (const id of need) { wanted.add(id); askedFor.add(id); } if (!(await fetchAll())) return false; continue; }
    for (const [id, why] of Object.entries(p.held)) if (why === 'too-big' && !uploading.has(id)) tellTooBig(id);
    for (const id of toldTooBig) if (p.held[id] !== 'too-big' && !busy(id)) toldTooBig.delete(id);
    if (!p.steps.length) return true;
    for (const step of p.steps) {
      if (step.kind !== 'batch') continue;
      const sent = [], data = [];
      for (const id of step.put) {
        const c = app.chats.find(x => x.id === id);
        if (!c) continue;                                   // deleted meanwhile: its delete goes with a later batch
        data.push(await wireChat(wire(c))); sent.push(id);
      }
      if (paused() || lockTag(S) !== tag) return false;     // locked, or the lock changed, while sealing: nothing goes
      if (step.del.length) noteTab();
      const answer = await answerOf('POST', '/batch', { pv: 1, tab: TAB, put: data, base: step.base, del: step.del, done: step.done });
      // The proposals of older pages whose merge this batch carries go into meta.legacyDone once their chat has its
      // revision (p1AfterPush): the next batch names them done, never this one.
      const a = p1AfterPush(meta, { ...step, put: sent, carried: carriedOf('chat') }, answer, Date.now());
      meta = notesOf(a.meta);
      forgetCarried();
      if (answer.status === 200) for (const pid of step.done) legacy.known.delete(pid);
      later.push(...a.notices);
      // A chat the person deleted while it was on its way: its delete is of the revision it just got.
      for (const id of sent) if (removed.has(id) && !app.chats.some(c => c.id === id) && Number.isFinite(at(meta.rev, id))) put(meta.del, id, meta.rev[id]);
      // A delete the server took while the copy in this browser still holds the chat: it stays a leftover there (meta.left).
      const took = answer.status === 200 && isObj(answer.body) && isObj(answer.body.revs) ? answer.body.revs : {};
      for (const id of sent) if (own(took, id)) restoredIds.delete(id);       // a restored chat the server took is one like any other from here on
      for (const id of step.del) if (own(took, id) && !own(meta.del, id) && (storedIds !== null ? storedIds.has(id) : !!staleMark())) put(meta.left, id, 1);
      // A delete the server took is done: an echo of this tab's own write of that chat can then only come from a server put
      // back from a backup, and it is fetched (takeRecord), not deleted again over what another device wrote into it since.
      for (const id of step.del) if (own(took, id)) removed.delete(id);
      for (const id of a.fetchIds) if (id !== 'settings' && id !== 'projects') wanted.add(id);
      saveMeta();
      if (answer.status === 413 || answer.status === 507) { problem = { status: answer.status, why: isObj(answer.body) ? answer.body.error : undefined }; throw Object.assign(stopped('offline'), { refused: true }); }
      if (a.state === 'expired') throw Object.assign(new Error('signed out'), { auth: true });
      if (a.state === 'sync2') { halted = { why: 'sync2' }; setState('sync2'); return false; }
      if (a.state) throw stoppedBy(a.state, answer);
      if (a.lock) { halted = { why: 'lock', tag, fp: a.lock.fp }; setState('locked'); return false; }
    }
    // Another pass when a chat is to be fetched and merged (a conflict), or when proposals whose result the server now
    // has are to be named done.
    const fetch = fetchable().length > 0;
    if (!fetch && !(Array.isArray(meta.legacyDone) && meta.legacyDone.length)) { tellLater(); return true; }
    if (fetch && !(await fetchAll())) return false;
    tellLater();
  }
  tellLater();
  return true;
}

// What every round does first: the start check when it is due, every page of the pull, the fetches. Says whether the
// round can go on. Nothing is taken and nothing is sent while the app is locked without its key.
async function pullPart() {
  if (!on) return false;
  refusedNow.clear();                                          // a new round asks again for what the server refused before
  if (paused()) { setState('locked'); return false; }
  if (halted && halted.why === 'sync2') { setState('sync2'); return false; }
  if (asked && !(await lockLook())) return false;              // the question of the lock waits: nothing is pulled
  if (!meta.pv || meta.stale) { if (!(await startCheck())) { setState('locked'); return false; } }
  return await pullAll() && await fetchAll();
}
// A whole round (5.12): the pull part, then the push. The page never uploads before it has seen the server's newer copies;
// pulledNow: the pull part ran a moment ago (the push a pull asked for), so it is not asked again.
async function wholeRound(pulledNow = false) {
  if (!pulledNow && !(await pullPart())) return;
  if (!(await oldPages())) return;
  // Refused for its lock: nothing more goes up while the lock here is the one the server refused.
  if (halted && halted.why === 'lock') { if (halted.tag === lockTag(S)) { setState('locked'); return; } halted = null; }
  if (!(await sendDoc('settings')) || !(await sendDoc('projects'))) return;
  resendTaskChatsSealed();
  if (!(await pushChats())) return;
  problem = null; lastOk = Date.now(); setState('ok');
}
// A pull on its own (every half minute, Sync now, a page looked at again): the pull part, and then a whole round, which
// sends what is new here, as today's page pushed after each pull.
let pulledAt = 0;
async function pullRound() { if (await pullPart()) { pulledAt = Date.now(); schedule(0); } }
// One at a time. Asked for while one runs, it runs once after it (a whole round when a push was asked for meanwhile), and
// whoever asked waits for that one: a pull or a push asked for after a change always sees the change.
let running = null, queued = null, queuedWhole = false;
function run(whole) {
  if (!running) {
    if (whole) clearTimeout(timer);
    // A round that stopped for another reason than the server refusing the upload (413, 507) forgets that refusal: the
    // status line says what stopped the last round, and a Sleutel server that answered with an error (500 or more), or
    // refused the round (400 to 499), is named there (serverFailed), not the connection of this device.
    // The push a pull asked for a moment ago (pullRound) does not pull again: that pull is what it would see. Every pull
    // asked the server twice before (the half-minute timer too), double the load of today's page.
    const pulledNow = whole && Date.now() - pulledAt < 2000;
    if (whole) pulledAt = 0;
    running = (whole ? wholeRound(pulledNow) : pullRound()).catch(e => { if (!e.refused) problem = serverFailed(e); setState(e.auth ? 'expired' : e.stop || 'offline'); if (!e.auth) timer = setTimeout(push, 20000); })
      .finally(() => { running = null; });
    return running;
  }
  queuedWhole = queuedWhole || whole;
  if (!queued) queued = running.then(() => { const w = queuedWhole; queued = null; queuedWhole = false; return run(w); });
  return queued;
}
// A job in the place of a round (the lock's own route): it starts once the round under way and the one asked for after
// it have ended, and rounds asked for meanwhile run after it. So no pull or push comes between what it sends and what it
// changes here.
async function exclusive(job) {
  for (let r = running || queued; r; r = running || queued) { try { await r; } catch {} }
  let end;
  running = new Promise(r => { end = r; });
  try { return await job(); } finally { running = null; end(); }
}
// Locked, nothing is pulled: only the account's lock is looked up, so that a lock changed elsewhere is asked about on the
// unlock dialog (ask-both, ask-off).
function pull() { if (!on) return Promise.resolve(); if (paused()) { setState('locked'); return lockLook().then(() => {}); } return run(false); }
function push() { if (!on || paused()) return Promise.resolve(); return run(true); }
// A chat over the largest the server takes stays in this browser. That is said once per chat, by its name, while the page
// is open and the chat is too big (made smaller and grown again, it is said again); the status line names it meanwhile.
// Not while its files are on their way to the Sleutel server (core/stored.js): a PDF over 21 MB makes a chat too big
// only until it is there. Once they went, the next round says it if the chat is still too big.
let uploading = new Set();
listen('uploads-changed', ids => { const was = uploading; uploading = new Set(ids); if ([...was].some(id => !uploading.has(id))) schedule(); });
const maxChatMB = () => (Number.isFinite(limits.maxChat) && limits.maxChat > 0 ? Math.floor(limits.maxChat / 1048576) : 95);
function tellTooBig(id) {
  if (toldTooBig.has(id)) return;
  toldTooBig.add(id);
  const c = app.chats.find(x => x.id === id), name = c && typeof c.title === 'string' && c.title.trim() ? `“${c.title}”` : 'One chat';
  emit('notice', `${name} is larger than ${maxChatMB()} MB with its files and stays only in this browser. Remove big attachments to sync it.`);
}
// A round in ms (one that waits is replaced by it). It is asked for after every change here, so the status line counts
// again too (ui/syncstate.js).
function schedule(ms = 1500) { emit('sync-counts-changed'); if (!on || paused()) return; clearTimeout(timer); timer = setTimeout(push, ms); }
// Sleutel was unlocked (ui/lock.js): sync goes on. What else this browser keeps sealed hears it once the pull that this
// starts has ended (features/kb.js): it then follows the lock as the server has it, not one changed elsewhere meanwhile.
async function resume() { keptHere(); if (on) await pull(); emit('unlocked'); }
// Sign out (5.9, 5.12): a round first, which sends what it can, waited for 20 seconds at most; then signOutPlan with what
// is still not on the server, counted as the status line counts it (unsentNow). Nothing: this device forgets the account
// and the session ends. Something: nothing is removed, and it gives {count, reason} for the person to be asked
// (ui/events.js): count is null when it cannot be made (locked: the chats cannot be read). remove: the person chose to
// sign out all the same, which forgets what was not sent with the rest (local-copy-dropped-unsynced).
async function signOut({ remove = false } = {}) {
  // A delete that waits for its Undo is made by now (the question before Sign out ended it): none holds the push back.
  docsHeld.clear(); delHeld.clear();
  if (!remove && ACCT) {
    if (on && !paused()) await Promise.race([push().catch(() => {}), new Promise(r => setTimeout(r, 20000))]);
    const ask = unsentHere();
    if (ask) return ask;
  }
  await forgetDevice();
  return null;
}
// What is not on the server yet, as sign-out asks about it: null when nothing, else {count, reason}.
function unsentHere() {
  const plan = signOutPlan({ unsent: paused() ? undefined : unsentCount(), reason: whyUnsent() });
  return plan === 'go' ? null : plan.ask;
}
// Why what is not on the server is not there, in words for the question (from what the status line is made of): a
// round that got no answer cannot reach the server; one the server answered with an error names it as the sync line
// does (core/sync-status.js: an upload it did not take, 500 or more, 400 to 499).
function whyUnsent() {
  const s = status(), big = s.held.tooBig, n = s.refused;
  if (s.net === 'offline') return n === 413 ? 'the last upload was too large for the server' : n === 507 ? 'the server has no room left'
    : Number.isFinite(n) && n >= 500 ? 'the Sleutel server is not answering' : Number.isFinite(n) ? 'the Sleutel server refuses to sync for now' : 'the server cannot be reached';
  if (s.net === 'auth') return 'your session has ended';
  if (s.net === 'sync2') return 'this account now syncs with a newer version of Sleutel';
  if (s.lock === 'LOCKED') return 'Sleutel is locked';
  if (s.lock) return 'a question about encryption waits for an answer';
  if (state === 'old-pages') return 'an older version of Sleutel is open with this account';
  if (big) return big === 1 ? 'one chat is too large for the server' : `${big} chats are too large for the server`;
  if (s.held.conflict) return 'they keep changing on another device';
  return 'they have not been sent yet';
}

// The person deleted these chats here (Delete chat, Delete all chats in Settings): they leave the list, and in the same
// moment the notes say which go from the server, each on the revision it had (p1Delete); the push sends those deletes
// and none it works out itself (H1). A chat that never reached the server is only removed. Before this device has ever
// checked with the server (notes of the page before Release 1, which knew no revisions), a chat it had synced is
// marked -1, with the signature it had synced: the start check finds its revision (earlyDeletes).
function deleted(ids) {
  const gone = new Set(ids || []);
  if (ACCT && gone.size) {
    const early = meta.pv ? [] : [...gone].filter(id => own(meta.sig, id) && !(at(meta.rev, id) > 0)).map(id => [id, meta.sig[id]]);
    meta = notesOf(p1Delete(meta, [...gone], { chats: app.chats, lockTag: lockTag(S) }));
    for (const [id, sig] of early) { put(meta.del, id, -1); put(meta.sig, id, sig); }
    for (const id of gone) { removed.add(id); wanted.delete(id); forced.delete(id); waiting.delete(id); }
    // An older page's change merged into one of them, not yet on the server: the person deleted the chat with it, so
    // that proposal is done (it would otherwise bring the chat back as changed after the delete).
    for (const x of carriedOf('chat')) if (gone.has(x.id)) { carried.delete(x.pid); accept(x.pid); }
    saveMeta();
  }
  app.chats = app.chats.filter(c => !gone.has(c.id));
  emit('sync-counts-changed');
}
// A chat delete that waits for its Undo (ui/chat-menu.js, ui/toast.js undoable): deleted() made it here at once, and its
// note in meta.del is written, so that a page closed or killed meanwhile makes it at the next load; but the push leaves it
// out (notesToPush) until the release that holdDelete gives (once; it asks for a round). noted: the notes hold a delete
// for it to send (a chat the server has); a chat without an account, a private one or one that never reached the server
// has none.
const delHeld = new Map();           // id -> { noted }
function holdDelete(id) {
  const h = { noted: own(meta.del, id) };
  delHeld.set(id, h);
  let done = false;
  return () => {
    if (done) return;
    done = true;
    if (delHeld.get(id) === h) delHeld.delete(id);
    schedule();
  };
}
// The notes as the push reads them: the deletes that wait for their Undo are not among them. The ids are data (put).
function notesToPush() {
  if (!delHeld.size) return meta;
  const del = {};
  for (const id of Object.keys(meta.del)) if (!delHeld.has(id)) put(del, id, meta.del[id]);
  return { ...meta, del };
}
// The Undo of a chat delete that waited (holdDelete): the delete is not made. False when it was made elsewhere meanwhile:
// a tombstone of another device's delete was taken (takeTomb), which took the note out of meta.del; the chat then stays
// deleted. Otherwise the note goes and the chat is fetched again (wanted), so that what another device wrote into it
// meanwhile, which the pulls passed over while it was deleted here, is merged in; gives true. That fetch is kept in the
// notes as well (meta.back, until the server's answer for it is taken), as for a chat that comes back changed after its
// delete: an Undo made offline, or a page closed before the fetch was answered, asks for it again at the next load, as
// the pulls are past that copy by then.
function undelete(id) {
  const h = delHeld.get(id);
  if (h && h.noted && !own(meta.del, id)) return false;
  removed.delete(id);
  if (!own(meta.del, id)) return true;
  delete meta.del[id];
  if (on) { wanted.add(id); put(meta.back, id, Number.isFinite(at(meta.rev, id)) ? meta.rev[id] : 0); }
  saveMeta(); emit('sync-counts-changed'); schedule();
  return true;
}

// What the status line is made of (5.11 with P1's counts, 5.12; core/sync-status.js statusOf makes the line of it). What is
// not on the server yet is counted as for sign-out: the chats whose signature differs from what the notes say went up,
// the deletes in meta.del, the settings and the projects changed here. p1Push decides which of those chats go and which
// are held (too big, held for their conflicts), exactly as the next push will, but with no chat left out for being busy:
// a chat being answered is not on the server yet either. Where sync stands comes from the state and from why the rounds
// send nothing (halted). The titles of the chats behind the numbers are in names, for the detail.
// The questions of the lock (asked, or what p1Lock says of a lock the server refused) as the status line names them; locked,
// the line says so unless the question is one the unlock dialog asks (ask-both, ask-off).
const LOCK_ASKS = { 'ask-on': 'ASK-ON', 'ask-changed': 'ASK-CHANGED', 'ask-both': 'ASK-CHANGED', 'ask-off': 'ASK-OFF', follow: 'ASK-ON-OR-OFF', 'ask-on-or-off': 'ASK-ON-OR-OFF' };
const ON_UNLOCK = new Set(['ask-both', 'ask-off']);
// What is not on the server yet, as the next push would see it with no chat left out for being busy: the chats (sent,
// fetched first, or held), the deletes and the settings and projects changed here (not while locked: they hold no
// secrets and no projects then). With p1Push's answer, for the status line. Locked, no chat is counted, nor named: a locked
// page holds none (ui/lock.js lockNow empties the list once the key is gone), and whatever the list still holds in the
// moment between is not for a locked page to show; the deletes the notes keep are still counted.
// The project files features/kb.js keeps marked unsynced (it tells how many as 'kb-unsent'): changes not on the server yet,
// as the chats are, for the sync line and Sign out.
let kbUnsent = 0;
listen('kb-unsent', n => { kbUnsent = Number.isFinite(n) && n > 0 ? n : 0; emit('sync-counts-changed'); });
function unsentNow() {
  const p = p1Push(paused() ? [] : app.chats, { ...meta, stale: undefined }, limits, () => false, { lockTag: lockTag(S), now: Date.now(), memo });
  const docs = paused() ? [] : [...(setSig() !== meta.set ? ['settings'] : []), ...(projSig() !== meta.proj ? ['projects'] : []), ...(kbUnsent ? ['project files'] : [])];
  return { p, chats: new Set([...Object.keys(p.sigs), ...p.needIds, ...Object.keys(p.held)]), deletes: p.del.length, docs: docs.length, docNames: docs };
}
// How many changes are not on the server yet, as sign-out and another account count them (5.9).
const unsentCount = () => { const u = unsentNow(); return u.chats.size + u.deletes + u.docs; };
function status() {
  const tag = lockTag(S), names = { unsent: [], docs: [], tooBig: [], conflict: [], otherKey: [] };
  const title = id => { const c = app.chats.find(x => x.id === id); return c && typeof c.title === 'string' ? c.title : ''; };
  const now = unsentNow(), p = now.p;
  const held = { tooBig: 0, otherKey: 0, conflict: 0 };
  for (const [id, why] of Object.entries(p.held)) { const k = why === 'too-big' ? 'tooBig' : 'conflict'; held[k]++; names[k].push(title(id)); }
  for (const id of [...Object.keys(p.sigs), ...p.needIds]) names.unsent.push(title(id));
  names.docs.push(...now.docNames);
  const unsent = { chats: names.unsent.length + held.tooBig + held.conflict, deletes: p.del.length, docs: names.docs.length };
  const N = unsent.chats + unsent.deletes + unsent.docs;
  const lock = asked && (!paused() || ON_UNLOCK.has(asked.action)) ? LOCK_ASKS[asked.action] : paused() ? 'LOCKED'
    : halted && halted.why === 'lock' ? LOCK_ASKS[p1Lock(halted.fp, tag, !!app.vaultKey, meta)] : undefined;
  const net = state === 'sync2' || (halted && halted.why === 'sync2') ? 'sync2' : state === 'expired' ? 'auth' : state === 'offline' ? 'offline' : undefined;
  const seen = Number.isFinite(legacy.oldSeen) && legacy.oldSeen > 0 && Date.now() - legacy.oldSeen < 864e5 ? legacy.oldSeen : undefined;
  for (const id of sealedElsewhere) names.otherKey.push(title(id));
  return { phase: !ACCT || state === 'local' ? 'local' : 'signed-in', net, refused: net === 'offline' && problem ? problem.status : undefined, lock,
    busy: state === 'starting' || state === 'syncing', toFetch: fetching ? fetchable().length : 0, converting: 0,
    // Browser storage that is full has its rows (4, 5): the storage refused the last write of a part of the copy in this
    // browser (behind: what it keeps is older than the tab's, so what is unsent is only in this tab); and the notes marked
    // stale say the chats here may be newer than what this browser could keep, until the start check has run.
    quota: quotaNow(), saveWhy: vaultWhy, tabNewer: meta.stale && N ? Math.max(1, unsent.chats) : 0, room: 0, lostOnServer: 0,
    unsent, held, undecodable: sealedElsewhere.size, proposals: asking.size + legacy.held, asked: asked ? asked.action : undefined,
    lastOk, encrypted: !!S.lock, maxChatMB: maxChatMB(), oldSeen: seen, names };
}

/* ---- The lock's own route (6.6) ---- */

// A change of the lock made here (ui/lock.js: encryption turned on or off, a new passphrase) reaches the server before
// anything here changes: the settings as they will be (with next.set, which commit() puts in S too), their secrets
// sealed under the new key (next: {lock, key}) or readable (turning it off: no lock), labelled with the word that names the change ('on', 'off' or 'change', 3.3) and,
// once the person chose to go on although an older page was about, force. It takes the place of a round, so that no pull
// or push comes between the server's answer and what changes here: commit() makes the change here, at once, once the
// server took it, and every chat then goes up again sealed (or readable) on its base, its signature being another. A
// conflict (another device saved the settings meanwhile) is merged as a round merges it, and the change goes again on
// the revision that came; 409 proposals (an older page's work waits on the server) runs a whole round, which merges it,
// and the change goes again. What it gives:
//   {ok: true}                     the server took it, and commit() ran
//   {ask: 'old-pages', oldSeen}    an older page was about lately (409 old-pages): the person is asked, and it is sent
//                                  again with force, or not at all
//   {stop: why, ...}               nothing was taken and nothing here changed. why: 'offline' (no answer), 'expired' (the
//                                  session ended), 'lock' (the account's lock is another one now: fp), 'sync2',
//                                  'proposals' (older pages' work waits that this device cannot merge: n), 'conflict'
//                                  (the settings kept changing elsewhere), 'moved' (the lock here changed meanwhile, or
//                                  the app was locked), 'refused' (any other answer: status)
const ROUTE_WORDS = ['on', 'off', 'change'];
// A change of the lock whose request gets no answer in this time counts as unanswered: nothing here changes. The route holds
// the round slot meanwhile, so no pull or push runs until it ends.
const ROUTE_MS = 30000;
function lockRoute(word, next = {}, commit = () => {}) {
  if (!ROUTE_WORDS.includes(word)) return Promise.reject(new TypeError('not a word of the lock: ' + word));
  return exclusive(async () => {
    const from = lockTag(S), key = app.vaultKey, moved = () => paused() || lockTag(S) !== from || app.vaultKey !== key;
    routeOn = word === 'on' && isObj(next.lock) && next.lock.salt === from ? from : '';
    try { return await routeJob(word, next, commit, moved); } finally { routeOn = ''; }
  });
}
async function routeJob(word, next, commit, moved) {
  let n;
  for (let pass = 0; pass < 4; pass++) {
    // The settings as they will be once the change is made here: those of now, with the new lock or without one.
    const s = { ...S, ...(isObj(next.set) ? next.set : {}) };
    if (next.lock) s.lock = next.lock; else delete s.lock;
    const tag = lockTag(s), view = syncedSettings(s), sig = signature(tag, view);
    const data = next.lock ? { ...withoutSecrets(view), vault: await seal(sealedSecrets(s), next.key) } : view;
    if (moved()) return { stop: 'moved' };
    const base = Number.isFinite(meta.setRev) ? meta.setRev : 0;
    let answer;
    try { answer = await answerOf('PUT', '/settings', { pv: 1, tab: TAB, base, data, lock: word, ...(next.force ? { force: true } : {}) }, AbortSignal.timeout(ROUTE_MS)); }
    catch { return { stop: 'offline' }; }
    const b = isObj(answer.body) ? answer.body : {};
    // Locked (Lock now) or the lock changed while the answer was on its way: nothing is made here; the next pull finds the
    // account's lock and asks, as after a tab closed between the server's answer and the change here (SYNC-DESIGN 6.6).
    if (moved()) return { stop: 'moved' };
    if (answer.status === 200 && Number.isFinite(b.rev)) {
      Object.assign(meta, { setRev: b.rev, set: sig, lockSeen: tag, setIds: listIds(view, SETTINGS_SCHEMA) });
      noteSetBase((({ passwords: _p, ...v }) => v)(view), tag);
      if (halted && halted.why === 'lock') halted = null;
      saveMeta();
      commit();
      schedule(0);
      return { ok: true };
    }
    if (answer.status === 401) return { stop: 'expired' };
    if (answer.status !== 409) return { stop: 'refused', status: answer.status };
    if (b.error === 'old-pages') return { ask: 'old-pages', oldSeen: Number.isFinite(b.oldSeen) ? b.oldSeen : null };
    if (b.error === 'lock') return { stop: 'lock', fp: typeof b.lock === 'string' ? b.lock : '' };
    if (b.error === 'sync2') return { stop: 'sync2' };
    if (b.error === 'conflict') { if (!(await fetchDocs()) || moved()) return { stop: 'moved' }; continue; }
    if (b.error !== 'proposals') return { stop: 'refused', status: 409 };
    n = b.n;
    // Turning on, for an account without a lock, the lock this device has already (7.1): nothing of what is here can go
    // up before the account has it (sealed, it is refused; the settings with it are the change itself), so the proposals
    // that keep the change waiting are merged here and named done; what came of them stays changed here and goes up
    // sealed once the change is made.
    if (routeOn) { if (!(await mergeForRoute())) return { stop: moved() ? 'moved' : 'offline' }; continue; }
    try { await wholeRound(); } catch (e) { return { stop: e.auth ? 'expired' : !e.stop || e.stop === 'offline' ? 'offline' : 'refused', ...(e.stop && e.stop !== 'offline' ? { status: 409 } : {}) }; }
    if (moved()) return { stop: 'moved' };
  }
  return n === undefined ? { stop: 'conflict' } : { stop: 'proposals', n };
}
// The proposals of older pages merged in (the pull part, then the older pages' turn), and named done in a batch of
// their own, which puts nothing. Says whether that went.
async function mergeForRoute() {
  try {
    if (!(await pullAll()) || !(await fetchAll()) || !(await oldPages())) return false;
    const pids = [...new Set([...carried.keys(), ...(Array.isArray(meta.legacyDone) ? meta.legacyDone : [])])];
    if (!pids.length) return true;
    const answer = await answerOf('POST', '/batch', { pv: 1, tab: TAB, put: [], base: {}, del: [], done: pids });
    if (answer.status !== 200) return false;
    for (const pid of pids) { carried.delete(pid); legacy.known.delete(pid); }
    meta.legacyDone = []; saveMeta();
    return true;
  } catch { return false; }
}
// How many deleted chats the server keeps readable in the trash of this account (/api/me trash.plain), which turning
// encryption on removes. Throws when the server cannot be reached.
async function plainTrash() {
  const me = await api('GET', '/me'), n = isObj(me) && isObj(me.trash) ? me.trash.plain : 0;
  return Number.isFinite(n) && n > 0 ? n : 0;
}

/* ---- A chat back from the server's trash (SYNC-DESIGN 3.4 Trash; features/trash.js) ---- */

// The server's trash names a delete by the tab that sent it ('p1:' + its id). The notes keep the last 50 tabs of this
// browser that sent deletes (tabs), so that Settings › Data controls › Deleted chats can say which were made on this
// device, also after a reload; the tabs of this page load are among them.
function noteTab() { const t = Array.isArray(meta.tabs) ? meta.tabs.filter(x => typeof x === 'string' && x !== TAB) : []; meta.tabs = [...t, TAB].slice(-50); }
const tabsHere = () => new Set([...(Array.isArray(meta.tabs) ? meta.tabs : []), TAB, API_TAB]);
// A chat as it was deleted (opened from the trash), back here and on every device: a put on its id with base the
// revision of its tombstone, which the server takes as the chat's next version (a restore is a fetch followed by a normal
// push; the server never merges). When that id is in use again (the chat came back meanwhile or was made anew, a chat of
// that id is here, or a delete of it waits here) it comes back as a new chat, with an id of its own. It goes up as a job
// in the place of a round (exclusive), so that no pull takes its tombstone against it in between, and it is put here only
// once the server has it: a restore that did not reach the server changes nothing. prepare(chat): what the caller makes
// of the chat once its new id is known (its files on the server copied to that id: core/stored.js copyRefs); it gives
// the chat to send. Gives {id, asNew, chat} once the server has it, or {why}: 'off' (no sync), 'locked' (locked, the lock
// asked about or refused, or the account's lock is not this device's), 'offline' (no answer at all), 'server' with the
// status of an answer of the Sleutel server, or of what stands in front of it, that was an error of its own ({why,
// status}: a 502 page of nginx, a 500, a 403 of a firewall), 'expired', 'too-big', 'lock' (refused for its lock), 'sync2'
// or 'refused'.
function restore(chat, { prepare = c => c } = {}) { return exclusive(() => restoreJob(chat, prepare)); }
async function restoreJob(chat, prepare) {
  if (!on) return { why: 'off' };
  if (paused() || asked || (halted && (halted.why === 'lock' || halted.why === 'sync2'))) return { why: 'locked' };
  // A request that got an answer of the server says its status; one that got none is offline (a 409 or 413 of the read
  // of its place, which the batch below says in words of its own, stays as it was).
  const failed = e => (e && e.auth ? { why: 'expired' } : e && Number.isFinite(e.status) && e.status !== 409 && e.status !== 413 ? { why: 'server', status: e.status } : { why: 'offline' });
  let id = chat.id, base = 0, asNew = false, made = null;
  try {
    const b = await api('GET', pullPath(meta.since || 0, '&ids=' + encodeURIComponent(id)));
    if (paused() || (typeof b.lock === 'string' && b.lock !== lockTag(S))) return { why: 'locked' };
    const live = (Array.isArray(b.chats) ? b.chats : []).some(r => isObj(r) && r.id === id);
    const tomb = (Array.isArray(b.deleted) ? b.deleted : []).find(p => Array.isArray(p) && p[0] === id);
    asNew = live || app.chats.some(c => c.id === id) || own(meta.del, id);
    base = !asNew && tomb && Number.isFinite(tomb[1]) ? tomb[1] : 0;
  } catch (e) { return failed(e); }
  for (let tries = 0; tries < 4; tries++) {
    if (asNew && id === chat.id) id = uid();
    if (!made || made.id !== id) made = await prepare({ ...wire(chat), id });
    const tag = lockTag(S), data = await wireChat(made);
    if (paused() || lockTag(S) !== tag) return { why: 'locked' };
    let answer;
    try { answer = await answerOf('POST', '/batch', { pv: 1, tab: TAB, put: [data], base: { [id]: base }, del: [], done: [] }); } catch (e) { return failed(e); }
    const body = isObj(answer.body) ? answer.body : {};
    if (answer.status === 401) return { why: 'expired' };
    if (answer.status === 413) return { why: 'too-big' };
    if (answer.status === 409) return { why: body.error === 'lock' ? 'lock' : body.error === 'sync2' ? 'sync2' : 'refused' };
    if (answer.status !== 200) return { why: 'server', status: answer.status };
    const refused = (Array.isArray(body.refused) ? body.refused : []).find(x => isObj(x) && x.id === id);
    if (refused) return { why: refused.why === 'too-big' || refused.why === 'lock' ? refused.why : 'refused' };
    // Another revision than the one asked about: deleted again (its tombstone moved on), or live again (it came back
    // meanwhile): then on the new tombstone, or as a new chat.
    const conflict = (Array.isArray(body.conflicts) ? body.conflicts : []).find(x => isObj(x) && x.id === id);
    if (conflict) { if (conflict.gone && Number.isFinite(conflict.rev)) base = conflict.rev; else { asNew = true; base = 0; } continue; }
    const rev = isObj(body.revs) ? body.revs[id] : undefined;
    if (!Number.isFinite(rev)) return { why: 'refused' };
    // Locked while the answer came: the server has it, and the pull after the unlock brings it here (this tab's own write).
    if (paused()) return { id, asNew, chat: made };
    put(meta.rev, id, rev); put(meta.sig, id, signature(tag, made));
    delete meta.held[id]; delete meta.del[id]; if (isObj(meta.conflicts)) delete meta.conflicts[id]; removed.delete(id);
    app.chats.push(made);
    writeChatsLocal(); saveMeta();
    emit('data-changed', [id]); emit('sync-counts-changed');
    return { id, asNew, chat: made };
  }
  return { why: 'refused' };
}

// SYNC.api: a call to the server for the parts of the app. Reads of /sync and writes to /batch made through it carry
// the label of Release 1 with an id of their own (API_TAB), so that what they read is never the engine's own "same" and
// the server never keeps them aside as an old page's proposals; every other route goes as it is.
function labelled(method, path, body, signal) {
  const route = String(path);
  // While the question of the lock waits, the text of a project file does not go up: it would go as this device has it,
  // readable or sealed with a key the account no longer has (features/kb.js keeps it to send once it is answered).
  if (asked && method === 'PUT' && /^\/kb\//.test(route)) return Promise.reject(Object.assign(new Error('the lock of the account is asked'), { paused: true }));
  if (/^\/sync(\?|$)/.test(route) && !/[?&]pv=/.test(route)) return api(method, route + (route.includes('?') ? '&' : '?') + 'pv=1&tab=' + API_TAB, body, signal);
  if (route === '/batch' && isObj(body) && body.pv === undefined) return api(method, route, { pv: 1, tab: API_TAB, ...body }, signal);
  return api(method, path, body, signal);
}

// What the rest of the app uses of sync. fresh: this account's settings have arrived from the server. deleted: the
// person deleted chats here. problem: why the last round stopped on a 413 or a 507 ({status, why}) or on an error of the
// Sleutel server itself (500 or more: {status}), or null.
// answerOldDeletes: the person's answer to the question of an older page's deletes. proposals: what the last pull said of
// older pages (waiting: how many proposals wait on the server, oldSeen: when an older page was last seen there) and how
// many of them wait for a lock this device does not have (held). status: what the status line is made of (statusOf).
// storeBehind: the storage of this browser refused the last write of a part of its copy (core/save.js says so).
// changed: chats were changed here in place (core/save.js saveChats: the ids, or none for any chat), so that only those
// are signed anew. lockRoute: a change of the lock made here goes to the server first (ui/lock.js); plainTrash: how many
// deleted chats the server keeps readable, which turning encryption on removes.
// restore: a chat from the server's trash goes back on its id, or as a new chat (features/trash.js); tabs: the tabs of
// this browser that sent deletes (the trash names a delete by its tab).
// lockAsk: the question of the lock that waits ({action, fp, lock, later}), or null; lockAnswered, notNow, askAgain and
// lockAgain: what ui/lock.js tells of it; forgetSynced: the notes are forgotten (an encrypted copy that is gone);
// confirmAddresses: the person confirmed the addresses this device took without the passphrase vouching for them.
// signOut: a round, then this device forgets the account, or says what is not on the server yet ({count, reason});
// unsent: that, without the round (null when nothing); signIn: the start once more, after a sign-in that could not finish.
// holdDoc: a delete of an item of the settings or the projects waits for its Undo: what goes up keeps the item in its
// place until the release it gives (ui/toast.js undoable). holdDelete and undelete: the same for a chat that deleted()
// took out, whose delete goes up only once its release comes, and undelete is its Undo (false: deleted elsewhere too).
// whole: the chats of these ids that this browser keeps shortened are fetched whole from the server, and waited for.
// deleting: a delete of this chat waits here; restored: a restore from a backup put these chats back (features/backup.js).
export const SYNC = { init, pull, push, schedule, resume, signOut, unsent: unsentHere, signIn: init, forgetDevice, changed: chatsChanged, on: () => on, holdDoc, holdDelete, undelete, whole,
  deleting, restored,
  state: () => state, account: () => ACCT,
  api: labelled, open, wrap, paused, fresh: () => pulled, deleted, problem: () => problem, answerOldDeletes, storeBehind: () => behind.size > 0,
  // The chats here that would be too large for the server sealed under the lock tag tag, and the server's limit in MB.
  tooBigSealed: tag => ({ ids: tooBigSealed(app.chats, limits, tag), mb: maxChatMB() }),
  proposals: () => ({ waiting: legacy.n, held: legacy.held, oldSeen: legacy.oldSeen }), status, lockRoute, plainTrash, restore, tabs: tabsHere,
  lockAsk: () => (asked ? { ...asked } : null), lockAnswered, notNow, askAgain, lockAgain, forgetSynced, confirmAddresses, dropLeftovers, forgetBases };
