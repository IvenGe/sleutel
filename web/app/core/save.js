// Saving: settings, chats and projects go to this browser first, and from there to the server.
import { emit, on } from './events.js';
import { writeChatsLocal, writeProjectsLocal, writeSettingsLocal } from './local.js';
import { SYNC } from './sync.js';

const FULL = 'Browser storage is full. Export and delete old chats to keep saving.';
// With sync on, what the storage refused is still in the tab and goes to the server (SYNC-DESIGN 5.12, p1WriteLocal).
const ONLY_HERE = 'Browser storage is full; your latest changes are only in this tab until they reach the server.';

export const saveProjects = () => { writeProjectsLocal(); SYNC.schedule(); };
// Says whether this browser kept the settings (false: its storage is full); a sync to the server is planned either way.
export function saveSettings() { const kept = writeSettingsLocal(); SYNC.schedule(); return kept; }
// ids: the chats that changed (one id or a list), when the caller knows them; sync then signs only those anew before it
// sends what changed (core/sync.js). Without them any chat may have changed.
export function saveChats(ids) {
  SYNC.changed(ids);
  const kept = writeChatsLocal();
  // Storage is full and nothing syncs: what is not kept here is kept nowhere.
  if (kept === 'slim' && !SYNC.on()) emit('notice', 'Browser storage is full. Attached files were not saved with the chat.');
  if (kept === 'none' && !SYNC.on()) emit('notice', FULL);
  SYNC.schedule();
}
// What the storage refused, whoever wrote (a save, a pull, a reply that is being written, the vault a moment later). With
// sync on that is said once each time the storage fills up: the status line says it for as long as it lasts
// (core/sync.js storeBehind). Without sync a vault that cannot be written is said each time, as before.
let said = false;
on('local-store', (part, kept) => {
  if (kept !== 'none') { if (!SYNC.storeBehind()) said = false; return; }
  if (SYNC.on()) { if (!said) { said = true; emit('notice', ONLY_HERE); } return; }
  if (part === 'vault') emit('notice', FULL);
});
