// What goes over the line to the server, and what comes back. With encryption on, everything is sealed with the
// passphrase key before it leaves and opened when it returns: the server only ever sees ciphertext.
import { app } from './app.js';
import { S } from './settings.js';
import { seal, unseal } from './vault.js';
import { syncedSettings } from './sync-merge.js';

// Any value, as it may be sent: sealed when encryption is on.
export const wrap = async v => S.lock ? { enc: await seal(v, app.vaultKey) } : v;
// What the server sent, readable again. null when it is sealed and cannot be opened here.
export const open = async x => { if (x && x.enc) { if (!app.vaultKey) return null; try { return await unseal(x.enc, app.vaultKey); } catch { return null; } } return x; };

// The settings: with encryption on, the keys, connectors and memory travel in a sealed vault next to the rest.
export const wireSettings = async () => { const d = syncedSettings(S); return S.lock ? { ...d, keys: {}, localKey: '', connectors: [], memory: { on: S.memory.on, items: [] }, vault: await seal({ keys: S.keys, localKey: S.localKey, connectors: S.connectors, memory: S.memory }, app.vaultKey) } : d; };
// A chat: sealed, with its id (the server files it by that) and the time of its last change left readable.
export const wireChat = async c => S.lock ? { id: c.id, updatedAt: c.updatedAt, enc: await seal(c, app.vaultKey) } : c;
export const wireProjects = () => wrap(app.projects);
