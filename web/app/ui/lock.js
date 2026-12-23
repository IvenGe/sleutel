// The passphrase lock: sealing what is kept in this browser, and opening it again. Settings › Security shows it as the
// rows of Encryption and, while encryption is on, the row of Locking: locking when idle, set per device.
import { $, el } from '../core/dom.js';
import { ACCT, LS_CHATS, LS_PROJ, LS_SYNC, LSK, read } from '../core/storage.js';
import { forgetFiles } from '../core/account.js';
import { app } from '../core/app.js';
import { placeServices, S } from '../core/settings.js';
import { b64, deriveKey, forgetKey, lockVault, LS_VAULT, seal, unseal, vaultOpened } from '../core/vault.js';
import { emptySecrets, secretsFrom, secretsIn } from '../core/secrets.js';
import { dropAllPasswords, itemCount } from '../core/passwords.js';
import { leaveVault } from '../core/local.js';
import { saveSettings } from '../core/save.js';
import { SYNC } from '../core/sync.js';
import { confirmDialog, toast } from './toast.js';
import { paintUser } from './theme.js';
import { ensureModel, refreshModels } from '../chat/models.js';
import { renderAll } from './navigation.js';
import { autosize, renderChips } from './composer.js';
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
const isFull = e => !!e && (e.name === 'QuotaExceededError' || e.name === 'NS_ERROR_DOM_QUOTA_REACHED' || e.code === 22);
// Encryption turned on, or a new passphrase. Everything is made with locals first: the key, the check and the vault,
// which is written and read back. Only then does the app take the key and the lock, save the settings (without the
// secrets) and remove the readable copies. A step that fails changes nothing, and the toast says why: the vault from
// before stays (a new passphrase that could not be kept leaves the old one in place), and a lock is never left on
// without the vault it opens, which would leave the next page that opens locked and empty.
async function enableLock(pass) {
  const salt = b64(crypto.getRandomValues(new Uint8Array(16)));
  const was = lockState(), tag = lockTag(), change = was === 'on';
  if (was === 'locked') return;
  const failed = e => {
    if (!isFull(e)) console.error(e);
    const what = change ? 'the passphrase was not changed' : 'encryption was not turned on';
    toast(isFull(e) ? `Browser storage is full, so ${what}. Export and delete old chats, then try again.`
      : change ? 'The passphrase could not be changed in this browser.' : 'Encryption could not be turned on in this browser.');
  };
  let files, before, key, lock, vault;
  try {
    // The project files are read first, with the key from before, while nothing has changed: a reload meanwhile changes
    // nothing, and a lock changed meanwhile (another device, Lock now) is not changed here. A pull may bring the same one.
    files = await lockFiles.read();
    if (lockTag() !== tag || lockState() !== was) { paintLock(); return; }
    before = S.lock;
    key = await deriveKey(pass, salt);
    lock = { salt, check: await seal({ ok: true }, key) };
    vault = JSON.stringify(await seal({ chats: app.chats.filter(c => !c.private), projects: app.projects, ...secretsIn(S) }, key));
  } catch (e) { failed(e); return; }
  // The lock changed while this was sealed (another device, Lock now): this passphrase was for a lock that is gone. By
  // its salt: a pull meanwhile brings the same lock as a new object.
  if (lockTag() !== tag || lockState() !== was) { paintLock(); return; }
  const old = localStorage.getItem(LS_VAULT);
  const putBack = () => { try { if (old === null) localStorage.removeItem(LS_VAULT); else localStorage.setItem(LS_VAULT, old); } catch {} };
  try {
    localStorage.setItem(LS_VAULT, vault);
    if (localStorage.getItem(LS_VAULT) !== vault) throw new Error('The vault was not kept.');
  } catch (e) { putBack(); failed(e); return; }
  // The old key goes, with a write of the vault that was waiting (core/vault.js): nothing is sealed with it any more.
  const oldKey = app.vaultKey;
  forgetKey(); app.vaultKey = key; S.lock = lock;
  if (!saveSettings()) {                                 // the settings could not be kept: the lock is not in place
    putBack(); forgetKey(); app.vaultKey = oldKey;
    if (before) S.lock = before; else delete S.lock;
    saveSettings(); failed({ name: 'QuotaExceededError' }); return;
  }
  vaultOpened(vault);
  localStorage.removeItem(LS_CHATS); localStorage.removeItem(LS_PROJ);
  paintLock(); toast('Encryption is on');
  armIdle(true);
  lockFiles.keep(files);
}
// Saved passwords are only kept encrypted (core/passwords.js): turning encryption off deletes them, here at once and,
// through the settings without a lock, on the other devices. The question says how many go, and offers to export them
// first. They are deleted before the lock goes and the settings are saved, so that none is ever written readable.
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
  if (answer !== true || lockTag() !== lock.salt || lockState() !== 'on') { paintLock(); return; }
  // The project files are read with the key before it goes (a pull meanwhile may bring the same lock anew).
  const files = await lockFiles.read();
  if (lockTag() !== lock.salt || lockState() !== 'on') { paintLock(); return; }
  dropAllPasswords();
  // As when another device turned it off (core/sync.js): the key goes, with a write of the vault that was waiting, and
  // the chats are written readable without the private ones.
  delete S.lock; leaveVault();
  saveSettings(); paintLock(); toast('Encryption is off');
  lockFiles.keep(files);
}
// The key goes at once: nothing that ends after the click (a check of a key, a pull) is saved or opened with it, and a
// write of the vault that was waiting is not done. What the app holds is sealed with the key in hand, unless another tab
// of this browser saved since (core/vault.js lockVault), then put away (showUnlock empties the fields of Settings), and
// reading aloud stops. The lists of models stay: they are no secret (the settings that can be read hold them), and the
// models taken from the list of OpenRouter are not asked for again once the app is unlocked.
async function lockNow() {
  stopIdle(); putAway();
  if (reading()) speechSynthesis.cancel();
  await lockVault();
  app.chats = []; app.projects = []; Object.assign(S, emptySecrets(S));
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
const NO_COPY = 'This device has no encrypted copy. Use Forget this device, then sign in and unlock to get your chats back.';
// The passphrase is asked: after Lock now, when the page opens locked, or when another device turned encryption on or
// changed the passphrase. Every other dialog closes first, and takes what was typed in it along: the editor is emptied,
// and so is the question, which, when it was open, is answered with Cancel (emptyAsked). No key is left in a field of
// Settings to be read while locked (a key typed and not saved cannot be kept sealed: Key not saved says so), nor anything
// a page of Settings showed in its boxes (ui/settings-pages.js emptyBoxes): they are filled again when shown. The dialog
// cannot be closed until Sleutel is unlocked or this device forgotten: Esc does nothing, and a close from elsewhere opens
// it again.
export function showUnlock() {
  document.querySelectorAll('dialog[open]').forEach(x => { if (x.id !== 'unlock') x.close(); });
  emptyKeyFields(); emptyBoxes(); emptyAsked(); stopIdle();
  const d = $('unlock'), inp = $('ulPass'), err = $('ulErr'), btn = $('ulGo'); inp.value = ''; err.textContent = '';
  d.setAttribute('closedby', 'none');
  let busy = false;
  const go = async () => {
    if (busy) return;
    busy = true; err.textContent = ''; btn.disabled = true;
    try {
      const lock = S.lock, key = lock ? await keyFor(inp.value, lock) : null;
      const raw = localStorage.getItem(LS_VAULT), v = JSON.parse(raw || 'null');
      // A lock that another device replaced while this one was tried is not opened with it.
      if (!key || S.lock !== lock) err.textContent = 'That passphrase does not unlock the vault.';
      // Synced before, and the encrypted copy gone (its storage cleaned, a lock an earlier version left half on): opened
      // empty, this device would send the deletion of every chat it synced. That holds before sync started too (the page
      // opened while the server could not be reached, and sync starts by itself once it answers): the account and the
      // notes of the last sync say so. After a passphrase set elsewhere the copy is gone too, but this device then starts
      // its sync anew (core/sync.js relock) and takes everything from the server.
      else if (!v && synced() && read(LS_SYNC, {}).since > 0) err.textContent = NO_COPY;
      else if (!app.vaultKey) {
        const data = v ? await unseal(v, key) : {};
        app.vaultKey = key; vaultOpened(raw);
        app.chats = Array.isArray(data.chats) ? data.chats : []; app.projects = Array.isArray(data.projects) ? data.projects : [];
        Object.assign(S, secretsFrom(data));
        placeServices();                                   // the added AIs at the addresses the vault has (core/secrets.js)
        app.chats.forEach(c => c.messages.forEach(m => { delete m.pending; }));
        const back = takeBack();
        // The Encryption row of an open Settings shows the lock: one that another device set comes without news of the settings.
        // The services are asked for their models once the pull that unlocking starts has taken the news: a list that
        // changed would count as a change made here, and the settings here, from before another device changed one of
        // them, would then go up whole over that change (core/sync.js settingsVerdict).
        d.close(); paintLock(); ensureModel(); paintUser(); renderAll(); if (back) toBottom();
        $('input').focus(); armIdle(true); SYNC.resume().finally(refreshModels);
      }
    } catch { err.textContent = 'That passphrase does not unlock the vault.'; }
    btn.disabled = false; busy = false;
  };
  btn.onclick = go; inp.onkeydown = e => { if (e.key === 'Enter') go(); };
  d.oncancel = e => e.preventDefault();
  // Unlocked, or the device forgotten: the passphrase does not stay in the field of the closed dialog. Closed any other
  // way while Sleutel is still locked, it opens again.
  d.onclose = () => { inp.value = ''; if (S.lock && !app.vaultKey) { d.showModal(); inp.focus(); } };
  // With an account it forgets this device and signs out; without one it deletes what this browser keeps encrypted.
  const wipe = $('ulWipe');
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
  if (!d.open) d.showModal();
  inp.focus();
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
// aloud. The timer then looks again every little while, and the time starts once the work has ended.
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
