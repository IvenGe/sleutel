// Encryption at rest: with a passphrase set, the chats, the projects and the keys are kept in this browser as one
// sealed blob, the vault. The sealing itself is in seal.js.
import { emit } from './events.js';
import { LSK } from './storage.js';
import { app } from './app.js';
import { S } from './settings.js';
import { seal } from './seal.js';
import { secretsIn } from './secrets.js';

// The parts of the app that lock and unlock find the sealing here, next to the vault.
export { b64, unb64, deriveKey, seal, unseal } from './seal.js';

export const LS_VAULT = LSK('vault.v1');
export let vaultTimer = 0;
// Writes the vault a moment later, so that changes in a row are sealed once. While locked there is no key, and
// nothing to write.
export function saveVault() {
  if (!app.vaultKey) return;
  clearTimeout(vaultTimer);
  vaultTimer = setTimeout(async () => {
    try { localStorage.setItem(LS_VAULT, JSON.stringify(await seal({ chats: app.chats.filter(c => !c.private), projects: app.projects, ...secretsIn(S) }, app.vaultKey))); }
    catch { emit('notice', 'Browser storage is full. Export and delete old chats to keep saving.'); }
  }, 150);
}
// The key is forgotten: nothing more is sealed or opened with it, and a write of the vault that was waiting is not done.
export function forgetKey() { app.vaultKey = null; clearTimeout(vaultTimer); }
// The vault this browser keeps is gone.
export function removeVault() { try { localStorage.removeItem(LS_VAULT); } catch {} }
