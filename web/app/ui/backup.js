// Export and import of all chats as one file.
import { app } from '../core/app.js';
import { projectById } from '../core/chats.js';
import { saveChats, saveProjects } from '../core/save.js';
import { toast } from './toast.js';
import { saveFile } from '../files/save.js';
import { renderList } from './sidebar.js';
import { readAs } from './attachments.js';

export function exportChats() {
  saveFile(`sleutel-chats-${new Date().toISOString().slice(0, 10)}.json`, JSON.stringify({ app: 'sleutel', version: 2, exportedAt: new Date().toISOString(), projects: app.projects, chats: app.chats.filter(c => !c.private).map(({ _slim, ...c }) => c) }, null, 2), 'application/json');
  toast('Chats exported');
}
export async function importChats(file) {
  try {
    const j = JSON.parse(await readAs(file, 'readAsText')); const list = Array.isArray(j) ? j : j.chats;
    if (!Array.isArray(list)) throw 0;
    let n = 0;
    if (Array.isArray(j.projects)) { j.projects.forEach(pr => { if (pr && pr.id && pr.name && !projectById(pr.id)) app.projects.push(pr); }); saveProjects(); }
    list.forEach(c => { if (c && c.id && Array.isArray(c.messages) && !app.chats.some(x => x.id === c.id)) { app.chats.push({ title: 'Imported chat', updatedAt: Date.now(), ...c }); n++; } });
    saveChats(); renderList(); toast(n ? `${n} chat${n === 1 ? '' : 's'} imported` : 'Nothing new to import');
  } catch { toast('That file is not a Sleutel export.'); }
}
