// Encryption at rest: with a passphrase set, the chats, the projects and the keys are kept in this browser as one
// sealed blob, the vault. The sealing itself is in seal.js.
import { emit } from './events.js';
import { LSK } from './storage.js';
import { app } from './app.js';
import { S } from './settings.js';
import { seal } from './seal.js';
import { addressesIn, secretsIn } from './secrets.js';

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
// done), or 'none' (the storage refused it). The vault holds the chats, the projects and the secrets, so while a write
// waits or after one was refused this browser keeps older ones than the tab: core/sync.js marks its notes stale for as
// long, and core/save.js says when the storage is full.
const told = how => emit('local-store', 'vault', how);
// What the vault holds: the chats (never a private one), the projects and the secrets of the settings.
const contents = () => ({ chats: app.chats.filter(c => !c.private), projects: app.projects, ...secretsIn(S) });
// Seals what the app holds by then into the vault. One write at a time, in the order they were asked for: an older one
// never ends last. Nothing is written once the key it was sealed with is forgotten or replaced (Lock now, a passphrase
// set here or on another device, encryption turned off): it would put back a vault that was taken away or sealed anew.
function writeVault() {
  writing = writing.then(async () => {
    const key = app.vaultKey, upTo = asked;
    if (!key) return;
    try {
      const sealed = JSON.stringify(await seal(contents(), key));
      if (app.vaultKey === key) { localStorage.setItem(LS_VAULT, sealed); mine = ivIn(sealed); written = Math.max(written, upTo); told(written >= asked ? 'all' : 'pending'); }
    } catch { told('none'); }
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
  if (addresses === sealedWith) { vaultTimer = setTimeout(writeVault, 150); return; }
  sealedWith = addresses; writeVault();
}
// The copy in the browser is this tab's own: written here as encryption was turned on, or opened to unlock (ui/lock.js).
export function vaultOpened(raw) { mine = ivIn(raw); }
// Lock now and Lock when idle (ui/lock.js): the key is forgotten at once, and what this tab holds is sealed with it into
// the vault when that is the newest there is: a write of this tab waits or is under way, or the copy in the browser is
// the one this tab wrote or opened last. Else another tab of this browser saved since, and this one, idle meanwhile,
// would write its older chats over that (after a reload they would be gone, and sync would delete them on the server).
export async function lockVault() {
  const key = app.vaultKey, newest = asked > written || (!!mine && ivIn(stored()) === mine), what = key && newest ? contents() : null;
  forgetKey();
  if (!what) return;
  try { const sealed = JSON.stringify(await seal(what, key)); localStorage.setItem(LS_VAULT, sealed); mine = ivIn(sealed); told('all'); }
  catch { told('none'); }
}
// The key is forgotten: nothing more is sealed or opened with it, and a write of the vault that was waiting is not done.
export function forgetKey() { app.vaultKey = null; clearTimeout(vaultTimer); sealedWith = null; written = asked; }
// The vault this browser keeps is gone: nothing of it is older than the tab's any more.
export function removeVault() { try { localStorage.removeItem(LS_VAULT); } catch {} mine = ''; emit('local-store', 'vault', 'gone'); }
