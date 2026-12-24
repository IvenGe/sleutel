// The copy in this browser: settings, chats and projects are written here, in the open or, with encryption on,
// sealed in the vault. Nothing here reaches the server: core/save.js and core/sync.js see to that.
import { LS_CHATS, LS_PROJ, LS_SET } from './storage.js';
import { app } from './app.js';
import { S } from './settings.js';
import { withoutSecrets } from './secrets.js';
import { forgetKey, removeVault, saveVault } from './vault.js';
import { isStored } from './stored-rules.js';

// Says whether the browser kept them: false when it refused the write (its storage is full). Without encryption the
// passwords of the vault are never written in the open, whoever put them in the settings. With encryption on, what a
// merge kept aside (S.asides: a key, an instruction) is not written in the open either (SYNC-DESIGN 4.1).
export function writeSettingsLocal() {
  let open = S;
  if (!S.lock && 'passwords' in S) { open = { ...S }; delete open.passwords; }
  try { localStorage.setItem(LS_SET, JSON.stringify(S.lock ? { ...withoutSecrets(S), asides: undefined } : open)); } catch { return false; }
  if (S.lock) saveVault();
  return true;
}
export function writeProjectsLocal() { if (S.lock) saveVault(); else { try { localStorage.setItem(LS_PROJ, JSON.stringify(app.projects)); } catch {} } }
// The Python runs of a message (features/python.js) without the charts and files they keep, each saying so.
const runsWithout = runs => runs && Object.fromEntries(Object.entries(runs).map(([k, r]) =>
  [k, r && ((r.imgs || []).length || (r.files || []).some(f => f.b64)) ? { ...r, imgs: [], files: (r.files || []).map(({ b64, ...f }) => f), slim: true } : r]));
// A chat with a line of text in place of each attached image or document, marked as shortened (_slim), and its runs
// without their charts and files. A file kept on the Sleutel server stays as it is: its reference is small, and it is
// the only way back to the file.
const withoutFiles = c => ({ ...c, _slim: true, messages: c.messages.map(m => ({ ...m, ...(m.runs ? { runs: runsWithout(m.runs) } : {}), content: m.content.map(b =>
  (b.type === 'image' || b.type === 'document') && !isStored(b) ? { type: 'text', text: `[Attachment "${b.fileName || 'file'}" was not kept in storage]`, fileName: b.fileName, dropped: true } : b) })) });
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
export function leaveVault() { forgetKey(); removeVault(); writeChatsLocal(); writeProjectsLocal(); }
// Another passphrase was set on another device. What this browser keeps was not sealed with it: the chats, the
// projects and the vault leave its storage.
export function dropLocalCopy() { try { localStorage.removeItem(LS_CHATS); localStorage.removeItem(LS_PROJ); } catch {} removeVault(); }
