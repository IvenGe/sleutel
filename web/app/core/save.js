// Saving: settings, chats and projects go to this browser first, and from there to the server.
import { emit } from './events.js';
import { LS_CHATS, LS_PROJ, LS_SET } from './storage.js';
import { app } from './app.js';
import { S } from './settings.js';
import { saveVault } from './vault.js';
import { SYNC } from './sync.js';

export const saveProjects = () => { if (S.lock) saveVault(); else { try { localStorage.setItem(LS_PROJ, JSON.stringify(app.projects)); } catch {} } SYNC.schedule(); };
export function saveSettings() { saveSettingsLocal(); SYNC.schedule(); }
export function saveSettingsLocal() { try { const out = S.lock ? { ...S, keys: {}, localKey: '', connectors: [], memory: { on: S.memory.on, items: [] } } : S; localStorage.setItem(LS_SET, JSON.stringify(out)); if (S.lock) saveVault(); } catch {} }
export function saveChats() { writeChatsLocal(); SYNC.schedule(); }
export function writeChatsLocal() {
  if (S.lock) { saveVault(); return; }
  const keep = app.chats.filter(c => !c.private);           // private chats are never written anywhere
  try { localStorage.setItem(LS_CHATS, JSON.stringify(keep)); return; } catch {}
  // Storage is full: keep the text, drop the attached file data. With sync on, the full chat stays on the server.
  const slim = keep.map(c => ({ ...c, _slim: true, messages: c.messages.map(m => ({ ...m, content: m.content.map(b =>
    (b.type === 'image' || b.type === 'document') ? { type: 'text', text: `[Attachment "${b.fileName || 'file'}" was not kept in storage]`, fileName: b.fileName, dropped: true } : b) })) }));
  try { localStorage.setItem(LS_CHATS, JSON.stringify(slim)); if (!SYNC.on()) emit('notice', 'Browser storage is full. Attached files were not saved with the chat.'); }
  catch { if (!SYNC.on()) emit('notice', 'Browser storage is full. Export and delete old chats to keep saving.'); }
}
