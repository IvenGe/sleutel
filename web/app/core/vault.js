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
// Seals what the app holds by then into the vault. One write at a time, in the order they were asked for: an older one
// never ends last. Nothing is written once the key it was sealed with is forgotten or replaced (Lock now, a passphrase
// set here or on another device, encryption turned off): it would put back a vault that was taken away or sealed anew.
function writeVault() {
  writing = writing.then(async () => {
    const key = app.vaultKey;
    if (!key) return;
    try {
      const sealed = JSON.stringify(await seal({ chats: app.chats.filter(c => !c.private), projects: app.projects, ...secretsIn(S) }, key));
      if (app.vaultKey === key) localStorage.setItem(LS_VAULT, sealed);
    } catch { emit('notice', 'Browser storage is full. Export and delete old chats to keep saving.'); }
  });
}
// Writes the vault a moment later, so that changes in a row are sealed once. While locked there is no key, and
// nothing to write. A change of the addresses the keys are sent to is sealed at once: unlocking takes them from the
// vault (core/secrets.js), and a page reloaded or closed straight after the change would open with those from before.
export function saveVault() {
  if (!app.vaultKey) return;
  clearTimeout(vaultTimer);
  const addresses = JSON.stringify(addressesIn(S));
  if (addresses === sealedWith) { vaultTimer = setTimeout(writeVault, 150); return; }
  sealedWith = addresses; writeVault();
}
// The key is forgotten: nothing more is sealed or opened with it, and a write of the vault that was waiting is not done.
export function forgetKey() { app.vaultKey = null; clearTimeout(vaultTimer); sealedWith = null; }
// The vault this browser keeps is gone.
export function removeVault() { try { localStorage.removeItem(LS_VAULT); } catch {} }
