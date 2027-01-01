// Export and import of all chats as one file.
import { app } from '../core/app.js';
import { localDay } from '../core/dom.js';
import { projectById } from '../core/chats.js';
import { saveChats, saveProjects } from '../core/save.js';
import { storedBlocks, withoutUploads } from '../core/stored-rules.js';
import { copyRefs, keepAll, withFilesBack } from '../core/stored.js';
import { chatForFile, readChatsFile } from '../core/chat-file.js';
import { toast } from './toast.js';
import { saveFile } from '../files/save.js';
import { renderList } from './sidebar.js';
import { readAs } from './attachments.js';

const names = list => list.length > 3 ? `${list.slice(0, 3).join(', ')} and ${list.length - 3} more` : list.join(', ');
// An export stands on its own: the files kept on the Sleutel server go in it as they were attached, fetched for it
// (core/stored.js withFilesBack). One that could not be fetched stays in it as a reference, and the toast says so. What a
// block keeps of a file still going up (its key among it) stays out. Each chat goes in as chatForFile gives it, with its
// files put back: the hidden names of the privacy mask are looked for in what the file holds of it.
export async function exportChats() {
  const chats = app.chats.filter(c => !c.private).map(c => withoutUploads(c)), stored = chats.some(c => storedBlocks(c).length);
  if (stored) toast('Fetching the attached files from the Sleutel server…');
  const { chats: back, lost } = stored ? await withFilesBack(chats) : { chats, lost: [] }, out = back.map(c => chatForFile(c));
  saveFile(`sleutel-chats-${localDay()}.json`, JSON.stringify({ app: 'sleutel', version: 2, exportedAt: new Date().toISOString(), projects: app.projects, chats: out }, null, 2), 'application/json');
  toast(lost.length ? `Chats exported. ${names(lost)} could not be fetched from the Sleutel server, so the export holds ${lost.length === 1 ? 'it' : 'them'} only as a reference.`
    : 'Chats exported');
}
// What an import left out as it could not be read (core/chat-file.js readChatsFile), as the toast says it.
const count = (n, one) => `${n} ${one}${n === 1 ? '' : 's'}`;
function leftOut({ chats, messages }) {
  const what = [messages ? count(messages, 'message') : '', chats ? count(chats, 'chat') : ''].filter(Boolean);
  return what.length ? `${what.join(' and ')} Sleutel could not read ${chats + messages === 1 ? 'was' : 'were'} left out` : '';
}
// An imported chat is one of this page as soon as it is among its chats. It comes in as readChatsFile reads it: only the
// messages the page can read, and the toast says what was left out. A reference in it to a file of another chat of
// this account gets a copy of its own first (core/stored.js copyRefs); a large file in it goes to the server, as if it
// had been attached here (keepAll), when there is a server that keeps files.
export async function importChats(file) {
  let j;
  try { j = JSON.parse(await readAs(file, 'readAsText')); } catch { j = null; }
  const got = readChatsFile(j, id => app.chats.some(x => x.id === id));
  if (!got) { toast('That file is not a Sleutel export.'); return; }
  const projects = got.projects.filter(pr => !projectById(pr.id));
  if (projects.length) { app.projects.push(...projects); saveProjects(); }
  const fresh = [], kept = [];
  for (const c of got.chats) {
    if (app.chats.some(x => x.id === c.id)) continue;            // a sync brought it while an earlier one was copied
    const { chat, failed } = await copyRefs(c).catch(() => ({ chat: c, failed: [] }));
    fresh.push(chat); kept.push(...failed.map(f => f.name));
  }
  fresh.forEach(c => app.chats.push(c));
  saveChats(); renderList();
  fresh.forEach(keepAll);
  const lines = [!fresh.length ? 'Nothing new to import' : `${count(fresh.length, 'chat')} imported`, leftOut(got.skipped),
    kept.length ? `${names([...new Set(kept)])} could not be copied on the Sleutel server, so ${new Set(kept).size === 1 ? 'it' : 'they'} may not open` : ''].filter(Boolean);
  toast(lines.length === 1 ? lines[0] : lines.join('. ') + '.');
}
