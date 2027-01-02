// The passphrase lock: sealing what is kept in this browser, and opening it again. Settings › Security shows it as the
// rows of Encryption and, while encryption is on, the row of Locking: locking when idle, set per device.
import { $, el } from '../core/dom.js';
import { ACCT, LS_CHATS, LS_PROJ, LSK, read } from '../core/storage.js';
import { forgetFiles } from '../core/account.js';
import { app } from '../core/app.js';
import { on } from '../core/events.js';
import { placeServices, S } from '../core/settings.js';
import { b64, deriveKey, forgetKey, isFull, lockVault, LS_VAULT, removeVault, seal, unseal, vaultOpened } from '../core/vault.js';
import { addressesIn, emptySecrets, secretsFrom } from '../core/secrets.js';
import { lockEndOf, sealedSecrets, unconfirmedOf } from '../core/sync-rules.js';
import { dropAllPasswords, itemCount } from '../core/passwords.js';
import { writeChatsLocal, writeProjectsLocal } from '../core/local.js';
import { saveSettings } from '../core/save.js';
import { SYNC } from '../core/sync.js';
import { confirmDialog, endUndo, toast } from './toast.js';
import { afterOpenQuestion } from './syncstate.js';
import { paintUser } from './theme.js';
import { ensureModel, refreshModels } from '../chat/models.js';
import { renderAll } from './navigation.js';
import { autosize, renderChips } from './composer.js';
import { flushDrafts, forgetDrafts, openDrafts } from './drafts.js';
import { forgetKept } from './attachments.js';
import { toBottom } from './thread.js';
import { openEditor } from './editor.js';
import { emptyKeyFields, paintAcctHelp } from './settings.js';
import { emptyBoxes, openSettingsAt, refreshPart } from './settings-pages.js';
import { selectEl, settingRow } from './controls.js';
import { saveSetting } from './settings-save.js';

// The lock as it is now: 'off', 'on' (and unlocked), or 'locked' (the passphrase is asked). While locked nothing of the
// lock can be changed: there is no key to seal with, and what the app holds was put away.
const lockState = () => !S.lock ? 'off' : app.vaultKey ? 'on' : 'locked';
// This browser syncs with a Sleutel server (or did, and is signed in): what is readable here is readable there too.
const synced = () => SYNC.on() || !!ACCT;
// The lock by its salt, which every passphrase set anew changes ('' without a lock). A pull brings the settings as new
// objects, also when the lock in them is the same: a wait compares this, not the object S.lock.
const lockTag = () => S.lock ? S.lock.salt : '';
// The text of the project files follows the lock changed here (features/kb.js, a layer above: main.js hands in its two
// steps). read gives every file readable with the key in hand, before anything changes; keep keeps them again once the
// lock changed, here and on the server: sealed with the new key, or readable without a lock.
let lockFiles = { read: async () => [], keep: () => {} };
export function setLockFiles(read, keep) { lockFiles = { read, keep }; }

/* ---------------- Settings › Security › Encryption ---------------- */

const ON = 'On: chats, projects, keys and passwords are encrypted with your passphrase.';
const LOCKED = 'Locked: type your passphrase to unlock Sleutel.';
const offText = () => `Off: chats, projects and keys are stored readable on this device${synced() ? ' and on your Sleutel server' : ''}.`;
// Turned off, what encryption sealed is stored readable: the connectors with their tokens and the memory too (core/secrets.js).
const turnOffText = () => 'Stores chats, projects, keys, connectors and memory readable again. '
  + `Saved passwords are deleted${synced() ? ' on all your devices' : ''}.`;
// Each button looks at the lock again when it is clicked: a row left over from before the lock changed (here or on
// another device) does nothing but show the lock as it is. Lock now without a lock would empty this device, and its next
// push would empty the server.
const when = (state, fn) => () => { if (lockState() === state) fn(); else paintLock(); };
function lockRows(state) {
  if (state === 'off') {
    const b = el('button', 'btn btn-small btn-primary'); b.type = 'button'; b.id = 'lockEncrypt'; b.textContent = 'Encrypt with a passphrase';
    b.addEventListener('click', when('off', () => setPassphrase(false)));
    return [settingRow({ name: 'Encryption', desc: offText(), control: b }).row];
  }
  if (state === 'locked') {
    return [settingRow({ name: 'Encryption', desc: LOCKED, control: { label: 'Unlock', id: 'lockUnlock', run: when('locked', showUnlock) } }).row];
  }
  const now = when('on', () => { $('settings').close(); lockNow(); });
  return [
    settingRow({ name: 'Encryption', desc: ON, control: { label: 'Change passphrase', id: 'lockChange', run: when('on', () => setPassphrase(true)) } }).row,
    settingRow({ name: 'Lock now', desc: 'Sleutel locks until your passphrase is typed again.', control: { label: 'Lock now', id: 'lockNow', run: now } }).row,
    settingRow({ name: 'Turn encryption off', desc: turnOffText(),
      control: { label: 'Turn encryption off', id: 'lockOff', danger: true, run: turnLockOff } }).row,
  ];
}
// The rows are drawn anew only when the lock changed, here or on another device (ui/settings.js paints them with the
// fields), and keep the focus when they had it, as when it was on Lock when idle, which goes with them: Locking shows
// only while encryption is on and Sleutel unlocked. What they say of the Sleutel server is written each time: signing
// in comes after the page opened. #lockRow keeps data-lock (off, on or locked) and, while off, the primary button:
// features/vault.js watches the one and presses the other.
export function paintLock() {
  const row = $('lockRow'), help = $('lockHelp'), state = lockState();
  if (row.dataset.lock !== state) {
    const a = document.activeElement, idle = $('setIdle'), had = row.contains(a) || (!!idle && idle.contains(a));
    row.textContent = ''; row.dataset.lock = state;
    row.append(...lockRows(state));
    refreshPart('setIdle');
    if (had) row.querySelector('button').focus();
  }
  const desc = $(state === 'off' ? 'lockEncrypt-d' : 'lockOff-d');
  if (desc) desc.textContent = state === 'off' ? offText() : turnOffText();
  help.textContent = S.lock
    ? 'Your chats, projects and API keys are stored encrypted (AES-256) on this device and unlocked with your passphrase. Lose the passphrase and they are gone.'
    : 'Encrypt your chats, projects and API keys on this device with a passphrase. You unlock them each time you open the app. The connection to the AI services is already encrypted (HTTPS); this protects what is stored here.';
  paintAcctHelp();
}
// The passphrase is kept as it was typed (raw): a space at its end is part of it, as the unlock tries it first.
function setPassphrase(change) {
  if (lockState() !== (change ? 'on' : 'off')) { paintLock(); return; }
  openEditor({ title: change ? 'Change passphrase' : 'Choose a passphrase', saveLabel: change ? 'Change' : 'Encrypt',
    fields: [{ id: 'p1', label: 'Passphrase', type: 'password', raw: true, help: 'Use a long one you will remember. There is no way to recover it.' },
      { id: 'p2', label: 'Repeat passphrase', type: 'password', raw: true }],
    onSave: v => {
      if (v.p1.trim().length < 8) return 'Use at least 8 characters.';
      if (v.p1 !== v.p2) return 'The two passphrases differ.';
      enableLock(v.p1);
    } });
}
// A change of the lock that could not be made says why, and that nothing changed. The reasons the server gives are
// those of core/sync.js lockRoute.
const FULL = 'this browser\'s storage is full';
const WHY = { offline: 'the Sleutel server could not be reached', expired: 'your session ended; reload the page to sign in again',
  lock: 'encryption was changed on another device meanwhile', sync2: 'this account now uses the newer sync; reload the page to go on',
  proposals: 'changes that an older version of the page left on the server could not be merged yet',
  conflict: 'the settings kept changing on another device; try again', refused: 'the Sleutel server did not take it' };
const notDone = (what, why) => toast(`${what}: ${why}. Nothing was changed.${why === FULL ? ' Export and delete old chats, then try again.' : ''}`);
// The words of the changes, for what is said of them.
const CHANGE = { on: ['Encryption could not be turned on', 'Once encryption is on'], change: ['The passphrase could not be changed', 'Once the passphrase is changed'],
  off: ['Encryption could not be turned off', 'Once encryption is off'] };
const hhmm = ms => new Date(ms).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
// An older version of the page was about lately (the server says when): it can sync no more once the lock changed, so
// the person is asked first (SYNC-DESIGN 6.3 row 27). Nothing of it is lost: its next load is the newer page.
const oldPagesAsked = (word, at) => confirmDialog('An older version of Sleutel is open',
  `An older version of the page was used with this account${Number.isFinite(at) ? ' at ' + hhmm(at) : ' a moment ago'}, on another device or tab. `
  + `${CHANGE[word][1]}, that page can no longer sync: reload it there to go on. Nothing it holds is lost.`, 'Continue anyway');
// The request of a change of the lock that is under way (core/sync.js lockRoute): Lock now and the lock when idle wait
// for its answer, so that the app is never locked in the middle of it.
let routing = null;
// A change of the lock is made on the server first (core/sync.js lockRoute), and here only once the server took it:
// commit() makes it here, in the same moment. An older page that was about lately is asked about first (Continue anyway
// sends it again with force). Without an account there is no server: it is made here at once. Gives what lockRoute
// gives, or {stop: 'cancelled'} when the person did not go on, and {stop: 'moved'} when the lock here changed meanwhile.
// Why encryption cannot go on for the account while a chat here would be too large for the server once sealed under the
// lock of salt ('' when none would be): its readable copy on the server could not be replaced by an encrypted one.
function tooBigWhy(salt) {
  const big = SYNC.tooBigSealed(salt);
  if (!big.ids.length) return '';
  const c = app.chats.find(x => x.id === big.ids[0]), name = c && typeof c.title === 'string' && c.title.trim() ? `“${c.title}”` : 'a chat';
  return `${name}${big.ids.length > 1 ? ` and ${big.ids.length - 1} more` : ''} would be larger than ${big.mb} MB encrypted, which the Sleutel server does not take, `
    + 'so its readable copy would stay there; remove big attachments from it or delete it first';
}
async function throughServer(word, next, commit, still) {
  if (!synced()) { commit(); return { ok: true }; }
  const send = force => { const p = SYNC.lockRoute(word, { ...next, force }, commit); routing = p; return p.finally(() => { if (routing === p) routing = null; }); };
  let r = await send(false);
  if (r.ask !== 'old-pages') return r;
  if (!(await oldPagesAsked(word, r.oldSeen))) return { stop: 'cancelled' };
  if (!still()) return { stop: 'moved' };
  r = await send(true);
  return r.ask ? { stop: 'refused' } : r;
}
// With an account, turning encryption on removes the deleted chats the server keeps readable in its trash (they cannot
// be kept readable once the account is encrypted): the person is told how many first.
const plainTrashAsked = n => confirmDialog('Turn encryption on?', `The server keeps ${n === 1 ? '1 deleted chat that is' : n + ' deleted chats that are'} not encrypted. `
  + 'Turning encryption on removes them.', 'Turn on');
// What a vault holds, counted: what is read back has to hold as much.
const countsOf = v => JSON.stringify([Array.isArray(v.chats) ? v.chats.length : -1, Array.isArray(v.projects) ? v.projects.length : -1,
  Object.keys(v.keys || {}).length, Array.isArray(v.connectors) ? v.connectors.length : -1, v.memory && Array.isArray(v.memory.items) ? v.memory.items.length : -1]);
// A new passphrase is kept here until the server took it, beside the vault of now: a page closed or reloaded meanwhile
// opens with the passphrase from before.
const LS_NEXT = LSK('vault.next.v1');
const remove = k => { try { localStorage.removeItem(k); } catch {} };
// Encryption turned on, or a new passphrase (SYNC-DESIGN 6.6), in this order, a step that fails changing nothing:
//  1. the key and the lock are made from the passphrase as typed;
//  2. everything is sealed with them: the chats, the projects and the secrets (keys, local key, connectors, memory,
//     saved passwords; core/secrets.js);
//  3. the vault is written, read back and opened, and has to hold as much as was sealed (else it is removed again);
//  4. with an account, the server takes the new lock with the settings (the trash question first when turning it on,
//     the old pages' question when the server asks for it);
//  5. only then does the app take the key and the lock, save the settings (without the secrets) and remove the readable
//     copies; every chat then goes up again sealed (core/sync.js).
// A lock that changed meanwhile (another device, Lock now) is not changed here: the passphrase was for a lock that is gone.
// By its salt: a pull brings the same lock as a new object.
async function enableLock(pass) {
  const salt = b64(crypto.getRandomValues(new Uint8Array(16)));
  const was = lockState(), tag = lockTag(), change = was === 'on', word = change ? 'change' : 'on', what = CHANGE[word][0];
  if (was === 'locked') return;
  const still = () => lockTag() === tag && lockState() === was;
  const failed = (why, e) => { if (e && !isFull(e)) console.error(e); notDone(what, why); };
  if (!change && synced()) {
    let n;
    try { n = await SYNC.plainTrash(); } catch (e) { failed(WHY[e && e.auth ? 'expired' : 'offline']); return; }
    if (n && !(await plainTrashAsked(n))) { paintLock(); return; }
    if (!still()) { paintLock(); return; }
  }
  // A chat that the server keeps readable and that would be too large for it once encrypted could not be replaced there by
  // its encrypted copy: it would stay readable on the server. Nothing changes; the person is told which.
  const big = !change && synced() ? tooBigWhy(salt) : '';
  if (big) { failed(big); paintLock(); return; }
  let files, key, lock, vault, counts;
  try {
    // The project files are read first, with the key from before, while nothing has changed: a reload meanwhile changes
    // nothing, and a lock changed meanwhile (another device, Lock now) is not changed here. A pull may bring the same one.
    files = await lockFiles.read();
    if (!still()) { paintLock(); return; }
    key = await deriveKey(pass, salt);
    lock = { salt, check: await seal({ ok: true }, key) };
    const contents = { chats: app.chats.filter(c => !c.private), projects: app.projects, ...sealedSecrets(S) };
    counts = countsOf(contents);
    vault = JSON.stringify(await seal(contents, key));
  } catch (e) { failed(isFull(e) ? FULL : 'this browser could not encrypt what it keeps', e); return; }
  if (!still()) { paintLock(); return; }
  // Turning it on, the vault takes its place at once: it is read only once the settings hold the lock. A new passphrase
  // waits beside the vault of now (LS_NEXT), or, when the storage has no room for both, takes its place, and the vault
  // from before is put back if the change is not made (unless a write of it with the key in hand came meanwhile).
  const old = (() => { try { return localStorage.getItem(LS_VAULT); } catch { return null; } })();
  let slot = change ? LS_NEXT : LS_VAULT;
  const undo = () => {
    remove(LS_NEXT);
    try { if (slot === LS_VAULT && localStorage.getItem(LS_VAULT) === vault) { if (old === null) localStorage.removeItem(LS_VAULT); else localStorage.setItem(LS_VAULT, old); } } catch {}
  };
  try {
    try { localStorage.setItem(slot, vault); }
    catch (e) { if (slot !== LS_NEXT || !isFull(e)) throw e; remove(LS_NEXT); slot = LS_VAULT; localStorage.setItem(slot, vault); }
    const back = localStorage.getItem(slot);
    if (back !== vault || countsOf(await unseal(JSON.parse(back), key)) !== counts) throw new Error('The vault read back is not the one written.');
  } catch (e) { undo(); failed(isFull(e) ? FULL : 'the encrypted copy could not be read back', e); return; }
  if (!still()) { undo(); paintLock(); return; }
  // Once the server took it (or at once without an account): the new vault in its place; the old key goes, with a write
  // of the vault that was waiting (core/vault.js): nothing is sealed with it any more. The settings go without the
  // secrets, and the readable copies leave this browser. Without an account, settings that cannot be kept leave the lock
  // as it was (nothing went anywhere); with one, the server has the lock, so the readable copies, which the vault holds,
  // go first to make room.
  const oldKey = app.vaultKey, before = S.lock, server = synced();
  let kept = true;
  const commit = () => {
    try { if (localStorage.getItem(LS_VAULT) !== vault) { remove(LS_VAULT); localStorage.setItem(LS_VAULT, vault); } } catch {}
    slot = LS_VAULT; remove(LS_NEXT);
    // The proof that encryption was turned off (lockEnd) goes: settings with a lock never carry it (core/sync-rules.js).
    const ended = S.lockEnd;
    forgetKey(); app.vaultKey = key; S.lock = lock; delete S.lockEnd;
    if (!saveSettings()) {
      if (!server) { undo(); forgetKey(); app.vaultKey = oldKey; if (before) S.lock = before; else delete S.lock; if (ended) S.lockEnd = ended; saveSettings(); kept = false; return; }
      remove(LS_CHATS); remove(LS_PROJ); saveSettings();
    }
    vaultOpened(vault);
    remove(LS_CHATS); remove(LS_PROJ);
  };
  const r = await throughServer(word, { lock, key }, commit, still);
  if (!r.ok) { undo(); if (r.stop !== 'cancelled' && r.stop !== 'moved') failed(WHY[r.stop] || WHY.refused); paintLock(); return; }
  if (!kept) { failed(FULL); paintLock(); return; }
  paintLock(); toast('Encryption is on');
  armIdle(true);
  lockFiles.keep(files);
}
// Saved passwords are only kept encrypted (core/passwords.js): turning encryption off deletes them, here at once and,
// through the settings without a lock, on the other devices (a device that still holds them drops them when it takes
// those settings: core/sync.js). The question says how many go, and offers to export them first. With an account the
// server takes the settings without the lock first, their secrets readable and without the passwords (core/sync.js
// lockRoute); only then, in this order: the passwords go, the chats, the projects and the settings are written readable,
// the vault is removed once those writes were kept, and the key goes. So none is ever written readable, and a step that
// fails before the server took it changes nothing. The settings sent carry the proof that encryption was turned off
// (lockEnd: core/sync-rules.js lockEndOf, sealed with the key of the lock it ends, which names it): another device that
// still has that lock follows only with it (core/sync.js), and asks when the lock went from the readable settings without it.
async function turnLockOff() {
  if (lockState() !== 'on') { paintLock(); return; }
  const lock = S.lock, n = itemCount(), server = synced(), all = server ? ' on all your devices' : '';
  const gone = !n ? '' : n === 1 ? `Your saved password is deleted${all}, because it is only kept encrypted. Export it first if you want a copy. `
    : `Your ${n} saved passwords are deleted${all}, because they are only kept encrypted. Export them first if you want a copy. `;
  const text = gone + (server ? 'Your chats, projects, keys, connectors and memory will be stored readable again, on this device and on your Sleutel server.'
    : 'Your chats, projects, keys, connectors and memory will be stored readable again on this device.');
  const answer = await confirmDialog('Turn encryption off?', text, n ? 'Delete passwords and turn off' : 'Turn off',
    { danger: true, alt: n ? 'Export first' : undefined });
  if (answer === 'alt') { openSettingsAt('vaultExport'); return; }
  // The lock may have changed while the question was open (another device, the lock when idle). By its salt: a pull
  // meanwhile brings the same lock as a new object.
  const still = () => lockTag() === lock.salt && lockState() === 'on';
  if (answer !== true || !still()) { paintLock(); return; }
  // The project files are read with the key before it goes (a pull meanwhile may bring the same lock anew).
  const files = await lockFiles.read();
  if (!still()) { paintLock(); return; }
  // The settings keep when that was (passwordsGone): a device that still holds older ones (offline or locked all along)
  // brings none of them back once encryption is on again (core/sync.js settingsNews).
  const at = Date.now();
  let proof;
  try { proof = await seal(lockEndOf(lock.salt, at), app.vaultKey); } catch (e) { console.error(e); notDone(CHANGE.off[0], 'this browser could not encrypt what it keeps'); paintLock(); return; }
  if (!still()) { paintLock(); return; }
  const r = await throughServer('off', { set: { passwordsGone: at, lockEnd: proof } }, () => offHere(at, proof), still);
  if (!r.ok) { if (r.stop !== 'cancelled' && r.stop !== 'moved') notDone(CHANGE.off[0], WHY[r.stop] || WHY.refused); paintLock(); return; }
  paintLock(); toast('Encryption is off');
  lockFiles.keep(files);
}
// Encryption goes here (the server took it, or there is none): what was sealed is written readable before the vault
// goes. A write the storage refuses leaves the vault where it is, so that what it holds is not lost from this browser
// (the tab holds it all, and sends it up readable); it is sealed and no longer read.
function offHere(at, proof) {
  dropAllPasswords();
  S.passwordsGone = at; S.lockEnd = proof;
  delete S.lock;
  const chats = writeChatsLocal();
  writeProjectsLocal();
  const settings = saveSettings();
  if (chats !== 'none' && settings && !SYNC.storeBehind()) removeVault();
  forgetKey();
}
// The key goes at once: nothing that ends after the click (a check of a key, a pull) is saved or opened with it, and a
// write of the vault that was waiting is not done. What the app holds is sealed with the key in hand, unless another tab
// of this browser saved since (core/vault.js lockVault), then put away (showUnlock empties the fields of Settings), and
// reading aloud stops. The bytes this page kept of attached files the services cannot read go too (ui/attachments.js
// forgetKept). The lists of models stay: they are no secret (the settings that can be read hold them), and the
// models taken from the list of OpenRouter are not asked for again once the app is unlocked; neither are the others,
// while the keys and addresses the vault gives back are those of the lock (listsWith): then only a service without a
// list is asked (one whose key came from another device, say).
// A change of the lock that is on its way to the server (routing) is given a moment to end; once it ended without a lock
// there is nothing to lock. Still on its way, the app locks with the lock it holds: the answer that comes later commits
// nothing here (core/sync.js routeJob), and the next pull asks about the account's lock.
// When what the app holds cannot be stored (the storage is full, or the vault cannot be written for another reason),
// Sleutel is not locked: locked, what is only in this tab would be lost (SYNC-DESIGN 6.4, 6.6). It says why, and stays
// as it was; the lock when idle tries again later.
const notLocked = why => toast(`Sleutel was not locked, so that nothing is lost: ${why || FULL}.${why ? '' : ' Export and delete old chats, then try again.'}`);
let listsWith = null;
const askedWith = () => JSON.stringify({ keys: S.keys, localKey: S.localKey, ...addressesIn(S) });
async function lockNow() {
  // A change of the lock on its way is waited for a moment, not for ever: its request may never be answered, and an answer
  // that comes after the lock changes nothing here (core/sync.js routeJob).
  if (routing) await Promise.race([routing.catch(() => {}), new Promise(r => setTimeout(r, 3000))]);
  if (lockState() !== 'on') { paintLock(); return; }
  // A delete that waits for its Undo is made first, while unlocked, and at once: what it takes along (the names the mask
  // found in the deleted text) goes from the settings before they are sealed (ui/toast.js).
  endUndo(true);
  // The drafts of the message box (ui/drafts.js) are sealed with the key in hand, taken at once like the vault's contents.
  const drafted = flushDrafts();
  stopIdle();
  const stored = await lockVault();
  // Not stored, and the key back (core/vault.js): Sleutel stays unlocked, and a round that met the key gone goes on. A
  // lock that changed meanwhile took the key along: then it locks as ever.
  if (!stored.ok && lockState() === 'on') { notLocked(stored.why); paintLock(); armIdle(true); SYNC.schedule(); return; }
  await drafted;
  putAway(); forgetDrafts(); forgetKept();
  if (reading()) speechSynthesis.cancel();
  listsWith = askedWith();
  app.chats = []; app.projects = []; Object.assign(S, emptySecrets(S)); SYNC.forgetBases();
  app.currentId = null; renderAll(); paintUser(); showUnlock();
}
// What was open when Sleutel locked: the chat, and what was being written in the box. The words and files leave the box
// while it is locked, and come back with the chat once it is unlocked, so that they are sent where they were written. A
// private chat is not kept (core/vault.js): it ends with the lock, and what was being written in it goes with it.
let left = null;
function putAway() {
  const open = app.chats.find(c => c.id === app.currentId), box = $('input');
  left = open && open.private ? null : { id: open ? open.id : null, text: box.value, files: app.pendingFiles };
  box.value = ''; app.pendingFiles = []; renderChips(); autosize();
}
// Once unlocked: the chat is open again when the vault holds it, with what was in the box. Says whether a chat opened.
function takeBack() {
  const was = left;
  left = null;
  if (!was || (was.id && !app.chats.some(c => c.id === was.id))) return false;
  app.currentId = was.id; $('input').value = was.text; app.pendingFiles = was.files; autosize();
  return !!was.id;
}

/* ---------------- the unlock dialog ---------------- */

// The key of the lock from what was typed: as typed, and else without the spaces at its ends, as a version before kept
// the passphrase (its editor trimmed what was typed). null when neither opens the lock. features/vault.js checks the
// passphrase it asks for with it too.
export async function keyFor(typed, lock) {
  for (const p of new Set([typed, typed.trim()])) {
    if (!p) continue;
    try { const key = await deriveKey(p, lock.salt); await unseal(lock.check, key); return key; } catch {}
  }
  return null;
}
// A question and the editor keep, closed, what they showed last, also after Cancel: the fact of Delete this memory?,
// the name of Remove connector, the fields of the editor (the text of a memory, the name and address of a connector).
// Both are made anew each time they open.
function emptyAsked() { $('cfTitle').textContent = ''; $('cfText').textContent = ''; $('edBody').textContent = ''; }
// The ways the dialog asks for a passphrase (SYNC-DESIGN 6.4, 6.6). 'locked': Sleutel is locked here (Lock now, a page that
// opens locked). The others are the questions of a lock that changed elsewhere (core/sync.js p1Lock, told as
// 'passphrase-needed'): 'ask-on' (encryption was turned on elsewhere, and is off here), 'ask-changed' (another passphrase,
// this device unlocked: only the new one is asked), 'ask-both' (another passphrase, this device locked: the previous one
// opens what is here, the new one the account's lock), 'ask-off' (turned off elsewhere, this device locked: the passphrase
// once, to open what is here; then the choice of 'lock-choice'). What this device holds is never removed for it. The
// questions of an unlocked device have Not now: sync stays paused, and the sync line of Settings › Account keeps a button
// to come back (core/sync.js notNow, askAgain). Locked, the dialog cannot be closed.
const ASK_MODES = {
  locked: { title: 'Unlock your chats', label: 'Passphrase',
    help: 'Your chats and API keys are encrypted on this device. Without the passphrase they cannot be read, by anyone.' },
  'ask-on': { title: 'Encryption was turned on on another device', label: 'Passphrase', later: true, state: 'off',
    help: 'Type the passphrase that was set there. What this device holds stays here and is encrypted with it. Until then nothing syncs.' },
  'ask-changed': { title: 'The passphrase was changed on another device', label: 'New passphrase', later: true, state: 'on',
    help: 'Type the new passphrase. What this device holds is encrypted with it. Until then nothing syncs.' },
  'ask-both': { title: 'The passphrase was changed on another device', label: 'Previous passphrase', second: 'New passphrase', state: 'locked',
    help: 'The previous passphrase opens what is stored on this device, the new one is the one of your account now.' },
  'ask-off': { title: 'Encryption was turned off on another device', label: 'Passphrase', state: 'locked',
    help: 'Type your passphrase once to open what is stored on this device.' },
};
const WRONG = 'That passphrase does not unlock the vault.', WRONG_NEW = 'That passphrase is not the one set on the other device.';
// The parts of the dialog that the questions add: a field for the new passphrase (ask-both), Not now, and "I do not know
// the previous passphrase" (ask-both, in the place of Forget this device). Made once, shown as the way asks.
function askParts() {
  let second = $('ulPass2');
  if (!second) {
    const field = el('div', 'field'), label = el('label');
    label.htmlFor = 'ulPass2'; label.id = 'ulLabel2';
    second = el('input', 'input'); second.id = 'ulPass2'; second.type = 'password'; second.autocomplete = 'new-password';
    field.append(label, second); field.id = 'ulField2';
    $('ulPass').closest('.field').after(field);
    const later = el('button', 'btn'); later.id = 'ulLater'; later.type = 'button'; later.textContent = 'Not now';
    $('ulGo').before(later);
    const forgot = el('button', 'btn'); forgot.id = 'ulForgot'; forgot.type = 'button'; forgot.textContent = 'I do not know the previous passphrase';
    forgot.style.marginRight = 'auto';
    $('ulWipe').after(forgot);
  }
  return { second, field: $('ulField2'), label: $('ulLabel2'), later: $('ulLater'), forgot: $('ulForgot') };
}
// Which way the dialog asks: the question given, when it fits the lock here as it is now; else the question of the lock
// that waits when it is one the unlock dialog asks; else 'locked' while locked, and nothing otherwise.
function modeOf(ask) {
  const a = ask && ASK_MODES[ask.action] && ask.action !== 'locked' ? ask : SYNC.lockAsk();
  if (a && ASK_MODES[a.action] && a.action !== 'locked' && ASK_MODES[a.action].state === lockState()) {
    if (a.action === 'ask-both' && !a.lock) return { mode: 'locked' };   // the account's lock could not be read: the previous passphrase first
    if (a.action !== 'ask-off' && !a.lock) return { mode: lockState() === 'locked' ? 'locked' : null };
    return { mode: a.action, ask: a };
  }
  return { mode: lockState() === 'locked' ? 'locked' : null };
}
// What this device keeps in the vault, opened with key into the app. A vault that is gone while the lock is not (a lock an
// earlier version left half on, its storage cleaned) gives empty lists, and the notes of the last sync are forgotten
// (core/sync.js forgetSynced): every chat comes back from the server and none is taken for deleted.
async function openHere(key) {
  const raw = localStorage.getItem(LS_VAULT), v = JSON.parse(raw || 'null');
  const data = v ? await unseal(v, key) : {};
  if (!v && synced()) SYNC.forgetSynced();
  app.vaultKey = key; vaultOpened(raw);
  app.chats = Array.isArray(data.chats) ? data.chats : []; app.projects = Array.isArray(data.projects) ? data.projects : [];
  if (synced()) SYNC.dropLeftovers();                // a chat deleted here that the vault still holds is not shown again
  Object.assign(S, secretsFrom(data));
  placeServices();                                   // the added AIs at the addresses the vault has (core/secrets.js)
  // A reply that was being written when the page was left is no longer on its way. A message that is no object (a chat of
  // another shape an earlier version took in, import-accepts-any-messages) is passed over, so that the unlock goes on.
  for (const c of app.chats) for (const m of c && Array.isArray(c.messages) ? c.messages : []) if (m && typeof m === 'object') delete m.pending;
  await openDrafts(key);                             // the drafts of the message box, sealed with the same key (ui/drafts.js)
}
// What this device holds, sealed under the account's lock (the questions of p1Lock, SYNC-DESIGN 6.6): steps 2 and 3 of
// enableLock (everything sealed with key, the vault written, read back and opened, and as much in it as was sealed), then
// step 5 (the app takes the key and the lock, the settings are saved without the secrets, the readable copies go). The
// route is not asked: the server has that lock already. A step that fails changes nothing (the vault from before is put
// back). When the storage has no room for the vault next to the readable copies of a device without a lock, those make
// room (the tab holds what they hold, and they are written again if the vault cannot be kept all the same). Gives '' or
// why it could not.
async function sealUnder(key, lock) {
  let vault, counts, madeRoom = false;
  try {
    const contents = { chats: app.chats.filter(c => !c.private), projects: app.projects, ...sealedSecrets(S) };
    counts = countsOf(contents); vault = JSON.stringify(await seal(contents, key));
  } catch (e) { return isFull(e) ? FULL : 'this browser could not encrypt what it keeps'; }
  const old = (() => { try { return localStorage.getItem(LS_VAULT); } catch { return null; } })();
  const back = () => {
    try { if (old === null) localStorage.removeItem(LS_VAULT); else localStorage.setItem(LS_VAULT, old); } catch {}
    if (madeRoom && !S.lock) { writeChatsLocal(); writeProjectsLocal(); }
  };
  try {
    try { localStorage.setItem(LS_VAULT, vault); }
    catch (e) { if (!isFull(e) || S.lock) throw e; madeRoom = true; remove(LS_CHATS); remove(LS_PROJ); localStorage.setItem(LS_VAULT, vault); }
    const read = localStorage.getItem(LS_VAULT);
    if (read !== vault || countsOf(await unseal(JSON.parse(read), key)) !== counts) throw new Error('The vault read back is not the one written.');
  } catch (e) { back(); return isFull(e) ? FULL : 'the encrypted copy could not be read back'; }
  const oldKey = app.vaultKey, before = S.lock, ended = S.lockEnd;
  forgetKey(); app.vaultKey = key; S.lock = lock; delete S.lockEnd;
  if (!saveSettings()) {
    forgetKey(); app.vaultKey = oldKey; if (before) S.lock = before; else delete S.lock; if (ended) S.lockEnd = ended;
    back(); saveSettings();
    return FULL;
  }
  vaultOpened(vault);
  remove(LS_CHATS); remove(LS_PROJ);
  return '';
}
// The passphrase is asked: after Lock now, when the page opens locked, or when the lock changed on another device (ask:
// the question core/sync.js tells). Every other dialog closes first, and takes what was typed in it along: the editor is
// emptied, and so is the question, which, when it was open, is answered with Cancel (emptyAsked). No key is left in a
// field of Settings to be read while locked (a key typed and not saved cannot be kept sealed: Key not saved says so), nor
// anything a page of Settings showed in its boxes (ui/settings-pages.js emptyBoxes): they are filled again when shown.
// Locked, the dialog cannot be closed until Sleutel is unlocked or this device forgotten: Esc does nothing, and a close
// from elsewhere opens it again. A question of an unlocked device closes with Not now (and Esc).
export function showUnlock(ask) {
  const { mode, ask: a } = modeOf(ask);
  if (!mode) return;
  const way = ASK_MODES[mode];
  // Encryption turned on elsewhere, asked of a device without a lock, has nothing to hide (what this device holds is
  // readable here anyway): the question stands over what is open, and Not now gives back the editor with what was typed in
  // it. Any other question (Sleutel locked, or a passphrase changed elsewhere, which may be meant to shut this device out)
  // closes and empties every other dialog first, so that no key stays in a field while it asks.
  if (mode !== 'ask-on') { document.querySelectorAll('dialog[open]').forEach(x => { if (x.id !== 'unlock') x.close(); }); emptyKeyFields(); emptyBoxes(); emptyAsked(); }
  stopIdle();
  const d = $('unlock'), inp = $('ulPass'), err = $('ulErr'), btn = $('ulGo'), parts = askParts(); inp.value = ''; parts.second.value = ''; err.textContent = '';
  $('ulTitle').textContent = way.title;
  d.querySelector('label[for="ulPass"]').textContent = way.label;
  inp.closest('.field').querySelector('.help').textContent = way.help;
  parts.field.hidden = !way.second; parts.label.textContent = way.second || '';
  parts.later.hidden = !way.later; parts.forgot.hidden = mode !== 'ask-both';
  d.setAttribute('closedby', way.later ? 'closerequest' : 'none');
  let busy = false;
  const later = () => { SYNC.notNow(); d.close(); armIdle(true); };
  const go = async () => {
    if (busy) return;
    busy = true; err.textContent = ''; btn.disabled = true;
    try {
      if (mode === 'ask-on' || mode === 'ask-changed') {
        const key = await keyFor(inp.value, a.lock), now = SYNC.lockAsk();
        if (!key) err.textContent = WRONG_NEW;
        else if (lockState() !== way.state || !now || now.fp !== a.fp) d.close();         // answered or moved meanwhile
        else {
          // The key from before goes along with the answer: what this browser kept sealed with it (the text of the project
          // files) stayed so while the question waited, and is now sealed with the new one (core/sync.js lockAnswered).
          const oldKey = app.vaultKey, why = await sealUnder(key, a.lock);
          if (why) err.textContent = `Encryption could not be ${mode === 'ask-on' ? 'turned on here' : 'changed here'}: ${why}. Nothing was changed.`;
          else { SYNC.lockAnswered(oldKey); opened(d, false); toast('Encryption is on'); }
        }
      } else {
        const lock = S.lock, key = lock ? await keyFor(inp.value, lock) : null, next = mode === 'ask-both' ? await keyFor(parts.second.value, a.lock) : null;
        // A lock that another device replaced while this one was tried is not opened with it.
        if (!key || S.lock !== lock) err.textContent = WRONG;
        else if (mode === 'ask-both' && !next) err.textContent = WRONG_NEW;
        else if (!app.vaultKey) {
          await openHere(key);
          const back = takeBack(), same = listsWith !== null && listsWith === askedWith();
          listsWith = null;
          // The new passphrase: what was opened is sealed with it at once, under the account's lock.
          const why = next ? await sealUnder(next, a.lock) : '';
          if (next && !why) SYNC.lockAnswered(key);
          opened(d, same, back);
          if (why) toast(`The new passphrase could not be taken here: ${why}. Sleutel is unlocked with the previous one.`);
        }
      }
    } catch { err.textContent = WRONG; }
    btn.disabled = false; busy = false;
    // A passphrase that did not unlock: the field it was typed in has the focus again, its text selected, so that the next
    // try is typed over it (Unlock, disabled meanwhile, left the focus on nothing). The error line says it, as before.
    if (d.open && (err.textContent === WRONG || err.textContent === WRONG_NEW)) {
      const wrong = err.textContent === WRONG_NEW && !parts.field.hidden ? parts.second : inp;
      wrong.focus(); wrong.select();
    }
  };
  btn.onclick = go; inp.onkeydown = parts.second.onkeydown = e => { if (e.key === 'Enter') go(); };
  parts.later.onclick = later;
  d.oncancel = e => { e.preventDefault(); if (way.later) later(); };
  // Unlocked, or the device forgotten: the passphrase does not stay in the field of the closed dialog. Closed any other
  // way while Sleutel is still locked, it opens again.
  d.onclose = () => { inp.value = ''; parts.second.value = ''; if (S.lock && !app.vaultKey) { d.showModal(); inp.focus(); } };
  // With an account it forgets this device and signs out; without one it deletes what this browser keeps encrypted.
  const wipe = $('ulWipe');
  wipe.hidden = !!way.later || mode === 'ask-both';
  wipe.textContent = synced() ? 'Forget this device' : 'Delete everything';
  wipe.onclick = synced()
    ? async () => {
      if (!(await confirmDialog('Forget this device?', 'This browser forgets its encrypted copy and signs you out. '
        + 'Your encrypted chats stay on your Sleutel server: sign in and unlock with your passphrase to get them back.', 'Forget and sign out'))) return;
      SYNC.forgetDevice();
    }
    : async () => {
      if (!(await confirmDialog('Forget everything?', 'The encrypted chats, projects and keys on this device will be deleted. '
        + 'Without the passphrase there is no other way in.', 'Delete everything'))) return;
      localStorage.removeItem(LS_VAULT); forgetFiles(); delete S.lock; saveSettings(); d.close(); paintLock(); paintUser(); renderAll();
    };
  // Without the previous passphrase what is stored here cannot be opened: it goes (after a question), and the question is
  // then the one of a device without a lock, the new passphrase alone; everything comes again from the server.
  parts.forgot.onclick = async () => {
    if (!(await confirmDialog('Remove what this device keeps encrypted?', 'Without the previous passphrase, what is stored on this device cannot be opened. '
      + 'It is removed, and once the new passphrase is typed everything comes again from your Sleutel server. Changes made on this device that never reached the server are lost.',
    'Remove and go on', { danger: true }))) return;
    if (lockState() !== 'locked') return;
    removeVault(); SYNC.forgetSynced(); delete S.lock; app.chats = []; app.projects = []; saveSettings();
    paintLock(); renderAll();
    const again = SYNC.lockAgain();
    if (again) showUnlock(again); else d.close();
  };
  if (!d.open) d.showModal();
  inp.focus();
}
// Unlocked, or the passphrase of the account taken: the dialog closes and the app shows what it holds; the chat that was
// open comes back (back). The Encryption row of an open Settings shows the lock: one that another device set comes without
// news of the settings. The services are asked for their models once the pull that this starts has taken the news: a list
// that changed would count as a change made here, and the settings here, from before another device changed one of them,
// would then be merged with the server's without a base. After Lock now in this page the lists stay as they were: while the
// keys and addresses are those of the lock, only a service without a list is asked (same, lockNow).
function opened(d, same, back) {
  d.close(); paintLock(); ensureModel(); paintUser(); renderAll(); if (back) toBottom();
  $('input').focus(); armIdle(true); SYNC.resume().finally(() => { refreshModels(same ? p => !(S.models[p] || []).length : undefined); askAddresses(); });
}

// The choice of a lock that went from the account while this device has one (core/sync.js p1Lock: 'follow', encryption
// turned off elsewhere; 'ask-on-or-off', this device's lock never reached the account). A lock that is gone from the
// readable settings is never followed by itself without the proof sealed with its key ('lock-follow' above): it is asked.
// Turn it on for the account sends this device's lock through the lock's own route; Turn it off here does what turning
// encryption off does here (its steps 2 and 3: the saved passwords go, as they are only kept encrypted, what was sealed is
// written readable, then the vault and the key go). Not now: sync stays paused.
on('lock-choice', a => chooseLock(a));
let choosing = false;
async function chooseLock(a) {
  if (choosing || !a || lockState() !== 'on') return;
  choosing = true;
  try {
    const tag = lockTag(), n = itemCount();
    const why = a.action === 'follow' ? 'Encryption was turned off for your account, on another device or on the server.'
      : 'Encryption is on on this device, but your account does not have it.';
    const pw = !n ? '' : n === 1 ? ' Turning it off here deletes your saved password, as it is only kept encrypted.' : ` Turning it off here deletes your ${n} saved passwords, as they are only kept encrypted.`;
    await afterOpenQuestion();                         // the question the person has open is answered first
    if (lockTag() !== tag || lockState() !== 'on') return;
    const answer = await confirmDialog('Encryption is off for your account', `${why} What this device holds stays encrypted until you choose; until then nothing syncs.${pw}`,
      'Turn it on for the account', { alt: 'Turn it off here', cancel: 'Not now', danger: false });
    const now = SYNC.lockAsk();
    if (lockTag() !== tag || lockState() !== 'on' || !now || now.fp !== a.fp) return;
    if (answer === true) await onForAccount();
    else if (answer === 'alt') offHereToo();
    else SYNC.notNow();
  } finally { choosing = false; paintLock(); }
}
async function onForAccount() {
  const what = 'Encryption could not be turned on for the account';
  let n;
  try { n = await SYNC.plainTrash(); } catch (e) { notDone(what, WHY[e && e.auth ? 'expired' : 'offline']); SYNC.notNow(); return; }
  if (n && !(await plainTrashAsked(n))) { SYNC.notNow(); return; }
  const lock = S.lock, still = () => lockState() === 'on' && S.lock === lock;
  if (!still()) return;
  const big = tooBigWhy(lock.salt);
  if (big) { notDone(what, big); SYNC.notNow(); return; }
  const r = await throughServer('on', { lock, key: app.vaultKey }, () => { delete S.lockEnd; SYNC.lockAnswered(); }, still);
  if (!r.ok) { if (r.stop !== 'cancelled' && r.stop !== 'moved') notDone(what, WHY[r.stop] || WHY.refused); SYNC.notNow(); return; }
  toast('Encryption is on for your account');
}
function offHereToo(said = 'Encryption is off') {
  const key = app.vaultKey;
  dropAllPasswords();
  delete S.lock;
  const chats = writeChatsLocal();
  writeProjectsLocal();
  const settings = saveSettings();
  if (chats !== 'none' && settings && !SYNC.storeBehind()) removeVault();
  forgetKey();
  SYNC.lockAnswered(key);
  toast(said);
}
// Encryption was turned off on another device, and the account's settings carry the proof of it, sealed with the key of
// this device's lock (core/sync.js 'lock-follow', step L3b): this device follows without a question, as turning it off
// does here (its steps 2 and 3). Every chat stays, written readable.
on('lock-follow', a => followOff(a));
function followOff(a) {
  const now = SYNC.lockAsk();
  if (!a || lockState() !== 'on' || !now || !now.proven || now.fp !== a.fp) return;
  offHereToo('Encryption was turned off on another device, so it is off here too');
  paintLock();
}

// Addresses of the local model or of added AIs that this device took from the account's settings, which no passphrase
// vouched for (core/sync.js: a device that joined an account whose vault an older version sealed, without them; hand-off
// (b), step L3b). Nothing goes to them, no key and no chat (core/settings.js), until the person says so here. Asked when
// they are taken, and again at each unlock while they wait.
on('addresses-unconfirmed', () => askAddresses());
let askingAddresses = false;
async function askAddresses() {
  const u = unconfirmedOf(S), list = [];
  if (askingAddresses || lockState() !== 'on' || (!u.localUrl && !u.services)) return;
  if (u.localUrl) list.push(`${u.localUrl} as the address of your local model`);
  for (const s of (S.services || []).filter(x => u.services && Object.prototype.hasOwnProperty.call(u.services, x.id))) list.push(`${s.base} as the address of “${s.name || s.base}”`);
  const named = list.length > 1 ? `${list.slice(0, -1).join(', ')} and ${list[list.length - 1]}` : list[0];
  askingAddresses = true;
  try {
    await afterOpenQuestion();
    const yes = await confirmDialog('Send to the addresses your account names?', `Your account's settings name ${named}. These addresses were not saved with `
      + 'your passphrase, so whoever can change your settings on the server could have put them there. Until you say so, this device sends them no key and nothing of your chats.',
    'Use them', { cancel: 'Not now' });
    if (yes === true && JSON.stringify(unconfirmedOf(S)) === JSON.stringify(u)) { SYNC.confirmAddresses(); refreshModels(); }
  } finally { askingAddresses = false; }
}

/* ---------------- Settings › Security › Locking: Lock when idle ---------------- */

// Kept per device (a phone can lock sooner than a computer at home), in minutes; 0 or nothing is Never.
const LS_IDLE = LSK('idle.v1');
const IDLE = [[0, 'Never'], [5, 'After 5 minutes'], [15, 'After 15 minutes'], [60, 'After 1 hour']];
const idleMinutes = () => { const m = Number(read(LS_IDLE, 0)); return IDLE.some(([v]) => v === m) ? m : 0; };
const IDLE_SETTING = { label: 'Lock when idle', el: { id: 'idleLock' }, get: idleMinutes,
  set: m => { try { if (m) localStorage.setItem(LS_IDLE, JSON.stringify(m)); else localStorage.removeItem(LS_IDLE); } catch {} armIdle(true); } };
// Its row shows only while encryption is on and Sleutel unlocked; without it the section is left out.
function fillIdle(box) {
  box.textContent = '';
  if (lockState() !== 'on') return;
  const sel = selectEl({ id: 'idleLock', value: idleMinutes(), options: IDLE, onChange: v => saveSetting(IDLE_SETTING, v) });
  const desc = 'Locks after this long without use, never while a reply is written or read aloud or a command waits for your OK. '
    + 'A private chat that is open ends.';
  box.appendChild(settingRow({ name: 'Lock when idle', desc, control: sel }).row);
}
export const idleSettings = { box: 'setIdle', holds: ['idleLock'], fill: fillIdle };

// The time of the last use (a pointer, a key, the page shown or hidden), and the timer that looks at it once the time
// chosen could be up. Work that a lock would cut off counts as use for as long as it lasts: a reply being written, an
// answer asked for outside a reply (app.asking: Compare, a canvas edit), a command that waits for its OK, and reading
// aloud, and a change of the lock on its way to the server. The timer then looks again every little while, and the time
// starts once the work has ended.
let idleTimer = 0, lastUse = Date.now();
const BUSY_LOOK = 15000;
const reading = () => 'speechSynthesis' in window && speechSynthesis.speaking;
const busy = () => !!app.streaming || app.asking > 0 || app.waiting.size > 0 || reading();
const idleUp = () => { const m = idleMinutes(); return !!m && lockState() === 'on' && !busy() && Date.now() - lastUse >= m * 60000; };
function stopIdle() { clearTimeout(idleTimer); idleTimer = 0; }
// fresh: this is use too (the app was just unlocked, encryption turned on, the time chosen).
function armIdle(fresh) {
  if (fresh) lastUse = Date.now();
  stopIdle();
  const m = idleMinutes();
  if (!m || lockState() !== 'on') return;
  idleTimer = setTimeout(idleLook, Math.max(1000, lastUse + m * 60000 - Date.now()));
}
function idleLook() {
  idleTimer = 0;
  if (!idleMinutes() || lockState() !== 'on') return;
  if (busy()) { lastUse = Date.now(); idleTimer = setTimeout(idleLook, BUSY_LOOK); return; }
  if (idleUp()) lockNow(); else armIdle();
}
// A use after the time was up (a page that comes back after its timer was held up in the background) locks first. The
// moves of a pointer come many a second: one a second is enough to note.
function used() {
  if (Date.now() - lastUse < 1000) return;
  if (idleUp()) { stopIdle(); lockNow(); } else lastUse = Date.now();
}
// Locks Sleutel after the time without use that this device chose (Settings › Security › Locking).
export function wireIdleLock() {
  for (const t of ['pointerdown', 'pointermove', 'keydown', 'wheel', 'touchstart']) addEventListener(t, used, { capture: true, passive: true });
  document.addEventListener('visibilitychange', used);
  // The time is kept for this browser, and its other tabs choose it too: a choice made there counts here at once (from
  // the last use here), and the Settings open here shows it.
  addEventListener('storage', e => {
    if (e.key !== LS_IDLE && e.key !== null) return;
    armIdle();
    const pick = $('idleLock');
    if (pick) pick.value = String(idleMinutes());
  });
}
