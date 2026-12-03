// The copy in this browser: settings, chats and projects are written here, in the open or, with encryption on,
// sealed in the vault. Nothing here reaches the server: core/save.js and core/sync.js see to that.
import { LS_CHATS, LS_PROJ, LS_SET } from './storage.js';
import { app } from './app.js';
import { S } from './settings.js';
import { LS_VAULT, saveVault, vaultTimer } from './vault.js';

export function writeSettingsLocal() { try { const out = S.lock ? { ...S, keys: {}, localKey: '', connectors: [], memory: { on: S.memory.on, items: [] } } : S; localStorage.setItem(LS_SET, JSON.stringify(out)); if (S.lock) saveVault(); } catch {} }
export function writeProjectsLocal() { if (S.lock) saveVault(); else { try { localStorage.setItem(LS_PROJ, JSON.stringify(app.projects)); } catch {} } }
// A chat with a line of text in place of each attached image or document, marked as shortened (_slim).
const withoutFiles = c => ({ ...c, _slim: true, messages: c.messages.map(m => ({ ...m, content: m.content.map(b =>
  (b.type === 'image' || b.type === 'document') ? { type: 'text', text: `[Attachment "${b.fileName || 'file'}" was not kept in storage]`, fileName: b.fileName, dropped: true } : b) })) });
// Says how much of the chats could be kept: 'all', 'text' (the attached files were left out) or 'nothing'.
export function writeChatsLocal() {
  if (S.lock) { saveVault(); return 'all'; }
  const keep = app.chats.filter(c => !c.private);           // private chats are never written anywhere
  try { localStorage.setItem(LS_CHATS, JSON.stringify(keep)); return 'all'; } catch {}
  // Storage is full: keep the text, drop the attached file data. With sync on, the full chat stays on the server.
  const slim = keep.map(withoutFiles);
  try { localStorage.setItem(LS_CHATS, JSON.stringify(slim)); return 'text'; } catch { return 'nothing'; }
}

// Encryption was turned off on another device: the key and the vault go, and chats and projects are written in the
// open again.
export function leaveVault() { app.vaultKey = null; clearTimeout(vaultTimer); try { localStorage.removeItem(LS_VAULT); } catch {} writeChatsLocal(); writeProjectsLocal(); }
// Another passphrase was set on another device. What this browser holds was not sealed with it, so the key, the
// chats and the projects go, from memory and from storage: they come back from the server once it is unlocked.
export function dropLocalCopy() {
  app.vaultKey = null; clearTimeout(vaultTimer); app.chats = []; app.projects = []; app.currentId = null;
  try { localStorage.removeItem(LS_CHATS); localStorage.removeItem(LS_PROJ); localStorage.removeItem(LS_VAULT); } catch {}
}
