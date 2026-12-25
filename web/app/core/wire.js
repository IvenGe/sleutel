// What goes over the line to the server, and what comes back. With encryption on, everything is sealed with the
// passphrase key before it leaves and opened when it returns: the server only ever sees ciphertext.
import { emit } from './events.js';
import { app } from './app.js';
import { S } from './settings.js';
import { b64, seal, unseal } from './seal.js';
import { withoutSecrets } from './secrets.js';
import { sealedSecrets, syncedSettings } from './sync-rules.js';

// Any value, as it may be sent: sealed when encryption is on.
export const wrap = async v => S.lock ? { enc: await seal(v, app.vaultKey) } : v;
// What the server sent, readable again. null when it is sealed and cannot be opened here.
export const open = async x => { if (x && x.enc) { if (!app.vaultKey) return null; try { return await unseal(x.enc, app.vaultKey); } catch { return null; } } return x; };

// The sealed secrets go up with every push of the settings, and a reply changes the settings (what it cost). Sealing
// many saved passwords anew each time takes a while, so the last sealed copy is kept with a signature of what it holds
// (SHA-256 of its JSON, so that no other secrets can pass for these), and they are sealed again only when that changes.
// The copy is kept per key, in a WeakMap: it does not hold on to the key, so locking the app lets the key go. What is
// sealed is what core/sync-rules.js sealedSecrets says: the secrets, the addresses this device confirmed, and the
// signature of the readable addresses (addrSig), so that every device can tell them from addresses changed without the
// passphrase (hand-off (b), step L3b).
const sealedWith = new WeakMap(), MANY = 2000;
let toldMany = false;
async function secretsSealed() {
  const key = app.vaultKey, text = JSON.stringify(sealedSecrets(S));
  const sig = b64(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))), last = sealedWith.get(key);
  // What is sealed is the text that was signed: the secrets may change while the signature is made.
  const blob = last && last.sig === sig ? last.blob : await seal(JSON.parse(text), key);
  sealedWith.set(key, { sig, blob });
  const n = S.passwords && Array.isArray(S.passwords.items) ? S.passwords.items.length : 0;
  if (n > MANY && !toldMany) { toldMany = true; emit('notice', 'You keep over 2,000 passwords. Syncing them takes longer; consider deleting old ones.'); }
  return blob;
}
// The settings: with encryption on, the keys, connectors, memory and saved passwords travel in a sealed vault next to
// the rest.
export const wireSettings = async () => { const d = syncedSettings(S); return S.lock ? { ...withoutSecrets(d), vault: await secretsSealed() } : d; };
// A chat: sealed, with its id (the server files it by that), the time of its last change and the lock it is sealed
// under (k: the lock's salt, which the server checks against the account's lock) left readable.
export const wireChat = async c => S.lock ? { id: c.id, updatedAt: c.updatedAt, enc: await seal(c, app.vaultKey), k: S.lock.salt } : c;
export const wireProjects = () => wrap(app.projects);
