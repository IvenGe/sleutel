// The copy in this browser: settings, chats and projects are written here, in the open or, with encryption on,
// sealed in the vault. Nothing here reaches the server: core/save.js and core/sync.js see to that.
import { emit } from './events.js';
import { LS_CHATS, LS_PROJ, LS_SET } from './storage.js';
import { app } from './app.js';
import { S } from './settings.js';
import { withoutSecrets } from './secrets.js';
import { forgetKey, removeVault, saveVault } from './vault.js';
import { lockTag, slimChat } from './sync-rules.js';

// Every write of the copy in this browser is told as 'local-store' with the part ('settings', 'projects', 'chats'; the
// vault in core/vault.js) and what the storage kept of it: 'all', 'slim' (the chats, shortened) or 'none' (it refused the
// write: its storage is full, and what it keeps of that part is older than what the tab holds). core/sync.js marks its
// notes stale while a part is behind (SYNC-DESIGN 5.12), and core/save.js says so.
const told = (part, kept) => { emit('local-store', part, kept); return kept; };

// Says whether the browser kept them: false when it refused the write (its storage is full). Without encryption the
// passwords of the vault are never written in the open, whoever put them in the settings. With encryption on, what a
// merge kept aside (S.asides: a key, an instruction) is not written in the open either (SYNC-DESIGN 4.1).
export function writeSettingsLocal() {
  let open = S;
  if (!S.lock && 'passwords' in S) { open = { ...S }; delete open.passwords; }
  try { localStorage.setItem(LS_SET, JSON.stringify(S.lock ? { ...withoutSecrets(S), asides: undefined } : open)); } catch { told('settings', 'none'); return false; }
  told('settings', 'all');
  if (S.lock) saveVault();
  return true;
}
export function writeProjectsLocal() {
  if (S.lock) { saveVault(); return; }
  try { localStorage.setItem(LS_PROJ, JSON.stringify(app.projects)); told('projects', 'all'); } catch { told('projects', 'none'); }
}
// A chat as it is written: a reply that is still being written is kept as its toJSON says (chat/send.js keptAs: under
// the privacy mask the real values in the places of the placeholders, still marked unfinished), also in the shortened
// copy, whose messages are copies that would lose it.
const asWritten = c => (Array.isArray(c.messages) && c.messages.some(m => m && typeof m.toJSON === 'function')
  ? { ...c, messages: c.messages.map(m => (m && typeof m.toJSON === 'function' ? m.toJSON() : m)) } : c);
// What this browser keeps of the chats (p1WriteLocal, SYNC-DESIGN 5.12): everything when it fits ('all'); else the
// shortened copy ('slim', core/sync-rules.js slimChat: the pictures, attached files, files in other versions, run
// outputs and texts over 256 KB give way to a line that says so; only a chat that lost something is marked _slim, with
// the chat it was made from, and the rest comes back from the server); else nothing ('none': the storage keeps the copy
// it had, older than the tab's). A private chat is never written anywhere. The chats in the tab keep everything.
export const p1WriteLocal = chats => writeChats(chats).kept;
// The same, with the ids of the chats whose copy here is the shortened one (they lost something in it).
function writeChats(chats) {
  const keep = (Array.isArray(chats) ? chats : []).filter(c => c && !c.private);
  try { localStorage.setItem(LS_CHATS, JSON.stringify(keep)); return { kept: 'all', shortened: [] }; } catch {}
  const tag = lockTag(S), slim = keep.map(c => slimChat(asWritten(c), { lockTag: tag }));
  const shortened = slim.filter((c, i) => c && c._slim && c !== keep[i]).map(c => c.id);
  if (!shortened.length) return { kept: 'none', shortened: [] };                   // nothing could be shortened
  try { localStorage.setItem(LS_CHATS, JSON.stringify(slim)); return { kept: 'slim', shortened }; } catch { return { kept: 'none', shortened: [] }; }
}
// Says how much of the chats could be kept: 'all', 'slim' or 'none' (p1WriteLocal). It is told with the chats that are
// shortened in the copy here, whose dropped parts are only in the tab until they reach the server. With encryption on
// they go into the vault, which is written a moment later and tells itself how that went (core/vault.js).
export function writeChatsLocal() {
  if (S.lock) { saveVault(); return 'all'; }
  const { kept, shortened } = writeChats(app.chats);
  emit('local-store', 'chats', kept, shortened);
  return kept;
}

// Encryption was turned off on another device: the key and the vault go, and chats and projects are written in the
// open again.
export function leaveVault() { forgetKey(); removeVault(); writeChatsLocal(); writeProjectsLocal(); }
// Another passphrase was set on another device. What this browser keeps was not sealed with it: the chats, the
// projects and the vault leave its storage.
export function dropLocalCopy() { try { localStorage.removeItem(LS_CHATS); localStorage.removeItem(LS_PROJ); } catch {} removeVault(); }
