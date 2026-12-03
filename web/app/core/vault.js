// Encryption at rest: with a passphrase set, the chats, the projects and the keys are kept in this browser as one
// sealed blob, the vault. The sealing itself is in seal.js.
import { emit } from './events.js';
import { LSK } from './storage.js';
import { app } from './app.js';
import { S } from './settings.js';
import { seal } from './seal.js';

// The parts of the app that lock and unlock find the sealing here, next to the vault.
export { b64, unb64, deriveKey, seal, unseal } from './seal.js';

export const LS_VAULT = LSK('vault.v1');
export let vaultTimer = 0;
// Writes the vault a moment later, so that changes in a row are sealed once. While locked there is no key, and
// nothing to write.
export function saveVault() {
  if (!app.vaultKey) return;
  clearTimeout(vaultTimer);
  vaultTimer = setTimeout(async () => { try { localStorage.setItem(LS_VAULT, JSON.stringify(await seal({ chats: app.chats.filter(c => !c.private), projects: app.projects, keys: S.keys, localKey: S.localKey, connectors: S.connectors, memory: S.memory }, app.vaultKey))); }
    catch { emit('notice', 'Browser storage is full. Export and delete old chats to keep saving.'); } }, 150);
}
