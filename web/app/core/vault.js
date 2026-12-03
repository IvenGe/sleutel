// Encryption at rest: chats, projects and keys sealed with a passphrase (PBKDF2 + AES-GCM, WebCrypto).
import { emit } from './events.js';
import { LSK } from './storage.js';
import { app } from './app.js';
import { S } from './settings.js';

/* ---- Encryption at rest: chats, projects and keys sealed with a passphrase (PBKDF2 + AES-GCM, WebCrypto) ---- */
export const LS_VAULT = LSK('vault.v1');
app.vaultKey = null;
export const b64 = u => btoa(String.fromCharCode(...new Uint8Array(u))), unb64 = t => Uint8Array.from(atob(t), c => c.charCodeAt(0));
export async function deriveKey(pass, salt) {
  const raw = await crypto.subtle.importKey('raw', new TextEncoder().encode(pass), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey({ name: 'PBKDF2', salt: unb64(salt), iterations: 310000, hash: 'SHA-256' }, raw, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}
export async function seal(obj, key) { const iv = crypto.getRandomValues(new Uint8Array(12)); const data = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, new TextEncoder().encode(JSON.stringify(obj))); return { iv: b64(iv), data: b64(data) }; }
export async function unseal(blob, key) { const data = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(blob.iv) }, key, unb64(blob.data)); return JSON.parse(new TextDecoder().decode(data)); }
export let vaultTimer = 0;
export function saveVault() {
  if (!app.vaultKey) return;
  clearTimeout(vaultTimer);
  vaultTimer = setTimeout(async () => { try { localStorage.setItem(LS_VAULT, JSON.stringify(await seal({ chats: app.chats.filter(c => !c.private), projects: app.projects, keys: S.keys, localKey: S.localKey, connectors: S.connectors, memory: S.memory }, app.vaultKey))); }
    catch { emit('notice', 'Browser storage is full. Export and delete old chats to keep saving.'); } }, 150);
}
