// Export and import of all chats as one file.
import { app } from '../core/app.js';
import { projectById } from '../core/chats.js';
import { saveChats, saveProjects } from '../core/save.js';
import { storedBlocks, withoutUploads } from '../core/stored-rules.js';
import { copyRefs, keepAll, withFilesBack } from '../core/stored.js';
import { toast } from './toast.js';
import { saveFile } from '../files/save.js';
import { renderList } from './sidebar.js';
import { readAs } from './attachments.js';

const names = list => list.length > 3 ? `${list.slice(0, 3).join(', ')} and ${list.length - 3} more` : list.join(', ');
// An export stands on its own: the files kept on the Sleutel server go in it as they were attached, fetched for it
// (core/stored.js withFilesBack). One that could not be fetched stays in it as a reference, and the toast says so. What a
// block keeps of a file still going up (its key among it) stays out.
export async function exportChats() {
  const chats = app.chats.filter(c => !c.private).map(({ _slim, ...c }) => withoutUploads(c)), stored = chats.some(c => storedBlocks(c).length);
  if (stored) toast('Fetching the attached files from the Sleutel server…');
  const { chats: out, lost } = stored ? await withFilesBack(chats) : { chats, lost: [] };
  saveFile(`sleutel-chats-${new Date().toISOString().slice(0, 10)}.json`, JSON.stringify({ app: 'sleutel', version: 2, exportedAt: new Date().toISOString(), projects: app.projects, chats: out }, null, 2), 'application/json');
  toast(lost.length ? `Chats exported. ${names(lost)} could not be fetched from the Sleutel server, so the export holds ${lost.length === 1 ? 'it' : 'them'} only as a reference.`
    : 'Chats exported');
}
// An imported chat is one of this page as soon as it is among its chats. A reference in it to a file of another chat of
// this account gets a copy of its own first (core/stored.js copyRefs); a large file in it goes to the server, as if it
// had been attached here (keepAll), when there is a server that keeps files.
export async function importChats(file) {
  let j;
  try { j = JSON.parse(await readAs(file, 'readAsText')); } catch { j = null; }
  const list = j && (Array.isArray(j) ? j : j.chats);
  if (!Array.isArray(list)) { toast('That file is not a Sleutel export.'); return; }
  if (Array.isArray(j.projects)) { j.projects.forEach(pr => { if (pr && pr.id && pr.name && !projectById(pr.id)) app.projects.push(pr); }); saveProjects(); }
  const fresh = [], kept = [];
  for (const c of list) {
    if (!c || !c.id || !Array.isArray(c.messages) || app.chats.some(x => x.id === c.id) || fresh.some(x => x.id === c.id)) continue;
    const { chat, failed } = await copyRefs({ title: 'Imported chat', updatedAt: Date.now(), ...c }).catch(() => ({ chat: { title: 'Imported chat', updatedAt: Date.now(), ...c }, failed: [] }));
    fresh.push(chat); kept.push(...failed.map(f => f.name));
  }
  fresh.forEach(c => app.chats.push(c));
  saveChats(); renderList();
  fresh.forEach(keepAll);
  toast(!fresh.length ? 'Nothing new to import' : `${fresh.length} chat${fresh.length === 1 ? '' : 's'} imported`
    + (kept.length ? `. ${names([...new Set(kept)])} could not be copied on the Sleutel server, so ${new Set(kept).size === 1 ? 'it' : 'they'} may not open.` : ''));
}
