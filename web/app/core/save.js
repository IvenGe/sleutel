// Saving: settings, chats and projects go to this browser first, and from there to the server.
import { emit } from './events.js';
import { writeChatsLocal, writeProjectsLocal, writeSettingsLocal } from './local.js';
import { SYNC } from './sync.js';

export const saveProjects = () => { writeProjectsLocal(); SYNC.schedule(); };
// Says whether this browser kept the settings (false: its storage is full); a sync to the server is planned either way.
export function saveSettings() { const kept = writeSettingsLocal(); SYNC.schedule(); return kept; }
export function saveChats() {
  const kept = writeChatsLocal();
  // Storage is full. With sync on there is nothing to tell: the full chat stays on the server.
  if (kept === 'text' && !SYNC.on()) emit('notice', 'Browser storage is full. Attached files were not saved with the chat.');
  if (kept === 'nothing' && !SYNC.on()) emit('notice', 'Browser storage is full. Export and delete old chats to keep saving.');
  SYNC.schedule();
}
