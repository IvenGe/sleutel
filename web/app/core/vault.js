// Encryption at rest: with a passphrase set, the chats, the projects and the keys are kept in this browser as one
// sealed blob, the vault. The sealing itself is in seal.js.
import { emit } from './events.js';
import { LSK } from './storage.js';
import { app } from './app.js';
import { S } from './settings.js';
import { seal } from './seal.js';
import { addressesIn } from './secrets.js';
import { sealedSecrets } from './sync-rules.js';

// The parts of the app that lock and unlock find the sealing here, next to the vault.
export { b64, unb64, deriveKey, seal, unseal } from './seal.js';

export const LS_VAULT = LSK('vault.v1');
export let vaultTimer = 0;
// writing: the write of the vault under way, which the next one waits for. sealedWith: the addresses of the last write
// asked for with the key in hand.
let writing = Promise.resolve(), sealedWith = null;
// The tabs of a browser share its vault. mine: the iv of the copy this tab wrote or opened last (every sealing gets a
// new one); asked and written: the writes this tab asked for, and how many of those are done. lockVault needs them.
let asked = 0, written = 0, mine = '';
const ivIn = raw => { try { return String((raw && JSON.parse(raw).iv) || ''); } catch { return ''; } };
const stored = () => { try { return localStorage.getItem(LS_VAULT); } catch { return null; } };
// How the writes of the vault go is told as the other parts of the copy in this browser tell it (core/local.js):
// 'local-store' with 'vault' and 'pending' (a write is asked for and not done yet), 'all' (every write asked for is
// done), or 'none' (it could not be written), then why: '' when the storage is full, else what went wrong in words. The
// vault holds the chats, the projects and the secrets, so while a write waits or after one failed this browser keeps
// older ones than the tab: core/sync.js marks its notes stale for as long, and core/save.js says what failed. A write that
// landed tells the ids of the chats it holds too (core/sync.js: the notes written while the copy here is behind name only
// those).
const told = (how, why, ids) => emit('local-store', 'vault', how, why, ids);
const idsOf = what => what.chats.map(c => c.id);
// A storage that is full, as browsers say it (ui/lock.js asks the same).
export const isFull = e => !!e && (e.name === 'QuotaExceededError' || e.name === 'NS_ERROR_DOM_QUOTA_REACHED' || e.code === 22);
// Why the vault could not be written, in words: '' for a full storage, which is said as such; anything else (the sealing,
// a storage this page may not use) is said as what it is, with the browser's own words for it, so that nothing says the
// storage is full when it is not.
const whyNot = (e, sealing) => isFull(e) ? ''
  : `${sealing ? 'this browser could not encrypt what it keeps' : 'this browser did not store the encrypted copy'}${e && e.message ? ` (${e.message})` : ''}`;
// What the vault holds: the chats (never a private one), the projects and the secrets of the settings, with the addresses
// this device confirmed and the signature of the readable ones (core/sync-rules.js sealedSecrets, step L3b).
const contents = () => ({ chats: app.chats.filter(c => !c.private), projects: app.projects, ...sealedSecrets(S) });
// Seals what the app holds by then into the vault. One write at a time, in the order they were asked for: an older one
// never ends last. Nothing is written once the key it was sealed with is forgotten or replaced (Lock now, a passphrase
// set here or on another device, encryption turned off): it would put back a vault that was taken away or sealed anew.
function writeVault() {
  writing = writing.then(async () => {
    const key = app.vaultKey, upTo = asked;
    if (!key) return;
    let sealing = true;
    try {
      const what = contents(), sealed = JSON.stringify(await seal(what, key));
      sealing = false;
      if (app.vaultKey === key) { localStorage.setItem(LS_VAULT, sealed); mine = ivIn(sealed); written = Math.max(written, upTo); told(written >= asked ? 'all' : 'pending', '', idsOf(what)); }
    } catch (e) { told('none', whyNot(e, sealing)); }
  });
}
// Writes the vault a moment later, so that changes in a row are sealed once. While locked there is no key, and
// nothing to write. A change of the addresses the keys are sent to is sealed at once: unlocking takes them from the
// vault (core/secrets.js), and a page reloaded or closed straight after the change would open with those from before.
export function saveVault() {
  if (!app.vaultKey) return;
  asked++; told('pending');
  clearTimeout(vaultTimer);
  const addresses = JSON.stringify(addressesIn(S));
  if (addresses === sealedWith) { vaultTimer = setTimeout(() => { vaultTimer = 0; writeVault(); }, 150); return; }
  vaultTimer = 0; sealedWith = addresses; writeVault();
}
// A write that waits for its moment (the 150 ms of saveVault) starts at once: the tab is going away, or to the
// background, where a phone may close it without a word and a browser runs its timers late, if at all. core/sync.js
// asks before the tab closes while a write waits or is under way and the change is nowhere else.
export function flushVault() {
  if (!vaultTimer) return;
  clearTimeout(vaultTimer); vaultTimer = 0;
  writeVault();
}
if (typeof window !== 'undefined' && typeof window.addEventListener === 'function' && typeof document !== 'undefined') {
  window.addEventListener('pagehide', flushVault);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') flushVault(); });
}
// The copy in the browser is this tab's own: written here as encryption was turned on, or opened to unlock (ui/lock.js).
export function vaultOpened(raw) { mine = ivIn(raw); }
// Lock now and Lock when idle (ui/lock.js): the key is forgotten at once, and what this tab holds is sealed with it into
// the vault when that is the newest there is: a write of this tab waits, is under way or failed, or the copy in the
// browser is the one this tab wrote or opened last. Else another tab of this browser saved since, and this one, idle
// meanwhile, would write its older chats over that (after a reload they would be gone, and sync would delete them on the
// server). So what waits is written first, here. Gives {ok: true}, or, when it could not be written, {ok: false, why}
// (why as told: '' for a full storage): locked then, what the tab holds and this browser does not would be lost, so the
// key comes back (unless the lock changed meanwhile) and Lock now does not lock (SYNC-DESIGN 6.4, 6.6).
export async function lockVault() {
  const key = app.vaultKey, salt = S.lock && S.lock.salt, newest = asked > written || (!!mine && ivIn(stored()) === mine), what = key && newest ? contents() : null;
  forgetKey();
  if (!what) return { ok: true };
  let sealing = true;
  try { const sealed = JSON.stringify(await seal(what, key)); sealing = false; localStorage.setItem(LS_VAULT, sealed); mine = ivIn(sealed); told('all', '', idsOf(what)); return { ok: true }; }
  catch (e) {
    const why = whyNot(e, sealing);
    if (!app.vaultKey && S.lock && S.lock.salt === salt) { app.vaultKey = key; asked++; }
    told('none', why);
    return { ok: false, why };
  }
}
// The key is forgotten: nothing more is sealed or opened with it, and a write of the vault that was waiting is not done.
export function forgetKey() { app.vaultKey = null; clearTimeout(vaultTimer); vaultTimer = 0; sealedWith = null; written = asked; }
// The vault this browser keeps is gone: nothing of it is older than the tab's any more.
export function removeVault() { try { localStorage.removeItem(LS_VAULT); } catch {} mine = ''; emit('local-store', 'vault', 'gone'); }
