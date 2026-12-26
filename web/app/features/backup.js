// Settings › Data controls › Backup: Download everything makes one .zip of the chats with their attached files, the
// projects with the text of their files, the settings and the scheduled tasks. What goes in it, and where, is
// core/backup-file.js; this is the row, the dialog, and the job that fetches and writes it all.
import { app } from '../core/app.js';
import { S } from '../core/settings.js';
import { SYNC } from '../core/sync.js';
import { isStored, keyOf, sha256Hex, storedBlocks, withoutUploads } from '../core/stored-rules.js';
import { withFilesBack } from '../core/stored.js';
import { chatForFile } from '../core/chat-file.js';
import { allBlocks, doneLine, fileNameOf, folderOf, isPath, manifestOf, overLine, pickFiles, projectFolderOf, README, settingsPart, toBackupChat } from '../core/backup-file.js';
import { settingRow } from '../ui/controls.js';
import { openEditor } from '../ui/editor.js';
import { toast } from '../ui/toast.js';
import { chatToMarkdown, saveFile } from '../files/save.js';
import { kbFiles } from './kb.js';
import { zipTool } from './vault-import.js';

// What this feature has in Settings: a box, drawn each time its page is shown.
export const backupSettings = { box: 'setBackup', fill: fillBackup };

const WHAT = 'One .zip with your chats, their attached files, your projects and their files, your settings and your scheduled tasks. Private chats are left out.';
const LOCKED = 'Unlock Sleutel first: a backup needs your chats open.';
const BUSY = 'A backup is being made already.';
// Locked, the chats cannot be read: a backup of them would hold nothing, or what this page held before the lock.
const locked = () => !!S.lock && !app.vaultKey;
// One backup at a time: two jobs would each hold every file in memory, and fetch them twice.
let making = false;

function fillBackup(box) {
  box.textContent = '';
  box.appendChild(settingRow({ name: 'Download everything', desc: WHAT, control: { label: 'Download', id: 'backupBtn', ariaLabel: 'Download everything', run: askDownload } }).row);
}

// The chats that go in a backup: every one but a private chat, which is never kept, and without what a block keeps of a
// file still going up (its key among it), as Export leaves that out.
const saved = () => app.chats.filter(c => !c.private).map(withoutUploads);

// Download everything: the dialog first, which says what the zip holds and, before anything is fetched, which files stay
// out of it as the backup would be too large; it closes once the job starts.
async function askDownload() {
  if (locked()) { toast(LOCKED); return; }
  if (making) { toast(BUSY); return; }
  const Zip = await zipTool();
  if (!Zip) { toast('The zip tool did not load. Check the connection and try again.'); return; }
  if (locked()) { toast(LOCKED); return; }
  const over = overLine(pickFiles(saved()));
  openEditor({ title: 'Download everything', saveLabel: 'Download',
    fields: [{ type: 'note', id: 'bkWhat', label: WHAT }, ...(over ? [{ type: 'note', id: 'bkOver', label: over }] : []),
      { type: 'note', id: 'bkSafe', label: 'The backup is readable: keep it somewhere safe.' }],
    onSave: () => { downloadEverything(Zip); } });
}

async function downloadEverything(Zip) {
  if (locked()) { toast(LOCKED); return; }
  if (making) { toast(BUSY); return; }
  making = true;
  try { await makeBackup(Zip); }
  catch (e) { console.error(e); toast('The backup could not be made. Try again.'); }
  finally { making = false; }
}

// The fields of a scheduled task as the editor sets them; what the server writes of its runs stays out.
const TASK = ['id', 'title', 'prompt', 'time', 'repeat', 'days', 'tz', 'provider', 'model', 'web', 'enabled', 'chatId'];
const taskOf = t => Object.fromEntries(TASK.filter(k => t && t[k] !== undefined).map(k => [k, t[k]]));
const json = (v, indent) => new TextEncoder().encode(JSON.stringify(v, null, indent));
const DEFLATE = { compression: 'DEFLATE', createFolders: false };

async function makeBackup(Zip) {
  const madeAt = Date.now(), stopped = () => { toast('Sleutel was locked, so the backup was not made.'); };
  toast('Making your backup…');
  // A chat this browser keeps shortened lacks what its storage could not keep; the server has it whole, and a pull
  // round merges that in first, as opening the chat does.
  const slim = app.chats.filter(c => c._slim && !c.private).map(c => c.id);
  if (slim.length) await SYNC.whole(slim);
  if (locked()) return stopped();
  const chats = saved(), pick = pickFiles(chats), across = { gone: null };
  const zip = new Zip(), dirs = new Set(), out = [], missing = [], lost = [];
  const want = new Set(chats.flatMap(c => storedBlocks(c).filter(b => !pick.skip(b)).map(b => keyOf(b.stored))));
  let fetched = 0, attachments = 0;
  // Chat by chat, so that only one chat's files are fetched at a time; once the server could not be reached for one,
  // the next chats do not ask it again (across).
  for (const c of chats) {
    if (locked()) return stopped();
    let one = c;
    const keys = new Set(storedBlocks(c).filter(b => !pick.skip(b)).map(b => keyOf(b.stored)));
    if (storedBlocks(c).length) one = (await withFilesBack([c], { skip: pick.skip, across })).chats[0];
    if (locked()) return stopped();
    if (keys.size) { fetched += keys.size; toast(`Making your backup: ${Math.min(fetched, want.size)} of ${want.size} files fetched…`); }
    const file = chatForFile(one), dir = folderOf(file, dirs);
    const { chat: inZip, files } = await toBackupChat(file, dir);
    for (const f of files) zip.file(f.path, f.bytes, { binary: true, compression: 'STORE', createFolders: false });
    attachments += files.length;
    try { zip.file(`chats/${dir}.md`, chatToMarkdown(file), DEFLATE); } catch { /* a chat Markdown cannot be made of is in chats.json all the same */ }
    out.push(inZip);
    // What of it is not in the zip: a file that stayed out or could not be fetched (it stays a reference), and what this
    // browser could not keep of a chat it still holds shortened.
    const title = String(file.title || ''), named = new Set();
    let dropped = false;
    for (const b of allBlocks(inZip)) {
      if (isStored(b)) {
        if (named.has(keyOf(b.stored))) continue;
        named.add(keyOf(b.stored));
        const why = pick.skip(b) ? 'over-limit' : 'not-fetched';
        missing.push({ chat: title, file: b.fileName || 'file', size: b.stored.size, why });
        if (why === 'not-fetched') lost.push(b.fileName || 'file');
      } else if (c._slim && b.dropped) { dropped = true; missing.push({ chat: title, file: b.fileName || '', size: 0, why: 'shortened' }); if (b.fileName) lost.push(b.fileName); }
    }
    if (c._slim && !dropped) missing.push({ chat: title, file: '', size: 0, why: 'shortened' });
  }

  // The projects, and the text of each file they list, from this browser or the server (kbFiles).
  const projects = Array.isArray(app.projects) ? app.projects : [], pfiles = [], pdirs = new Set();
  const docs = projects.some(p => Array.isArray(p.kb) && p.kb.length) ? await kbFiles() : [];
  if (locked()) return stopped();
  const textOf = new Map(docs.map(d => [d.id, d]));
  for (const p of projects) {
    const list = (Array.isArray(p.kb) ? p.kb : []).filter(d => d && typeof d.id === 'string');
    if (!list.length) continue;
    const dir = projectFolderOf(p, pdirs);
    for (const d of list) {
      const doc = textOf.get(d.id), name = String(d.name || (doc && doc.name) || 'file'), path = `projects/${dir}/${fileNameOf(pfiles.length + 1, name, { text: true })}`;
      if (!doc || typeof doc.text !== 'string' || !isPath(path)) { missing.push({ chat: String(p.name || ''), file: name, size: Number.isSafeInteger(d.size) ? d.size : 0, why: 'not-fetched' }); lost.push(name); continue; }
      const bytes = new TextEncoder().encode(doc.text);
      zip.file(path, bytes, DEFLATE);
      pfiles.push({ id: d.id, projectId: p.id, name, size: doc.text.length, at: Number.isFinite(d.at) ? d.at : doc.at, path, sha: await sha256Hex(bytes) });
    }
  }

  // The scheduled tasks are the server's: without an account there are none; a server that does not give them leaves
  // them out, and the toast says so.
  let tasks = null, tasksRead = true;
  if (SYNC.on()) {
    try { const r = await SYNC.api('GET', '/tasks'); tasks = (r && Array.isArray(r.tasks) ? r.tasks : []).map(taskOf); } catch { tasksRead = false; }
    if (locked()) return stopped();
  }

  const parts = { 'chats.json': json({ app: 'sleutel', kind: 'backup-chats', version: 2, exportedAt: new Date(madeAt).toISOString(), projects: [], chats: out }),
    'projects.json': json({ projects, files: pfiles }, 2), 'settings.json': json(settingsPart(S), 2), ...(tasks ? { 'tasks.json': json({ tasks }, 2) } : {}) };
  const counts = { chats: out.length, attachments, projects: projects.length, projectFiles: pfiles.length, tasks: tasks ? tasks.length : 0 };
  const manifest = await manifestOf({ madeAt, acct: SYNC.account(), counts, parts, missing });
  for (const [name, bytes] of Object.entries(parts)) zip.file(name, bytes, DEFLATE);
  zip.file('manifest.json', json(manifest, 2), DEFLATE);
  zip.file('README.txt', README(new Date(madeAt).toLocaleDateString(undefined, { day: 'numeric', month: 'long', year: 'numeric' })), DEFLATE);
  const blob = await zip.generateAsync({ type: 'blob' });
  if (locked()) return stopped();
  saveFile(`sleutel-backup-${new Date(madeAt).toISOString().slice(0, 10)}.zip`, blob);
  toast(doneLine([...new Set(lost)], { tasks: tasksRead }));
}
