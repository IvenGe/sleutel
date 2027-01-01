// Export and import of all chats as one file.
import { app } from '../core/app.js';
import { S } from '../core/settings.js';
import { localDay } from '../core/dom.js';
import { projectById } from '../core/chats.js';
import { saveChats, saveProjects } from '../core/save.js';
import { SYNC } from '../core/sync.js';
import { storedBlocks, withoutUploads } from '../core/stored-rules.js';
import { copyRefs, keepAll, withFilesBack } from '../core/stored.js';
import { chatForFile, readChatsFile } from '../core/chat-file.js';
import { readOtherExport } from '../core/import-other.js';
import { confirmDialog, toast } from './toast.js';
import { saveFile } from '../files/save.js';
import { loadScript } from '../files/libs.js';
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
// What Import takes, and what it says of a file it does not take. A file larger than IMPORT_MAX is not read: the text of
// a zip is read whole into this tab, and JSON.parse holds several times that in memory.
const MB = 1024 * 1024, IMPORT_MAX = 300 * MB, SLOW = 10 * MB;
const TOO_LARGE = 'That file is too large to import here.', NEITHER = 'That file is not a Sleutel export, nor a ChatGPT or Claude.ai export.';
const BACKUP = 'This is a Sleutel backup: use Restore from backup under Backup.', NO_ZIP = 'The zip tool did not load. Check the connection and try again.';
const LOCKED = 'Sleutel was locked, so nothing was imported. Unlock it, then import again.';
// JSZip is loaded with the page (index.html); this pinned address (files/libs.js HASHES) is used only when that load
// failed, as features/vault-import.js does.
const JSZIP = 'https://cdnjs.cloudflare.com/ajax/libs/jszip/3.10.1/jszip.min.js';
async function zipTool() {
  if (!window.JSZip) { try { await loadScript(JSZIP); } catch { return null; } }
  return window.JSZip || null;
}
// The text of an entry of a zip, inflated piece by piece and stopped as soon as it passes cap: null then.
const entryText = (f, cap) => new Promise((ok, no) => {
  const dec = new TextDecoder();
  let text = '', n = 0, done = false, s;
  try { s = f.internalStream('uint8array'); } catch (e) { no(e); return; }
  s.on('data', c => {
    if (done) return;
    n += c.length;
    if (n > cap) { done = true; try { s.pause(); } catch { /* it stops here either way */ } ok(null); return; }
    text += dec.decode(c, { stream: true });
  }).on('error', e => { if (!done) { done = true; no(e); } }).on('end', () => { if (!done) { done = true; ok(text + dec.decode()); } }).resume();
});
const isZip = async file => { const b = new Uint8Array(await file.slice(0, 4).arrayBuffer()); return b[0] === 0x50 && b[1] === 0x4b && b[2] === 3 && b[3] === 4; };
// The text an import reads: a .json file as it is; of a zip (the export of ChatGPT and of Claude.ai) its
// conversations.json, the one nearest the top when there are several. { text }, or { why } when there is none to read.
async function importText(file) {
  if (file.size > IMPORT_MAX) return { why: TOO_LARGE };
  if (file.size > SLOW) toast('Reading the file…');
  if (!(await isZip(file))) return { text: await readAs(file, 'readAsText') };
  const Zip = await zipTool();
  if (!Zip) return { why: NO_ZIP };
  let zip;
  try { zip = await Zip.loadAsync(file); } catch { return { why: NEITHER }; }
  const [entry] = Object.values(zip.files).filter(f => !f.dir && /(^|\/)conversations\.json$/i.test(f.name)).sort((a, b) => a.name.length - b.name.length);
  if (!entry) return { why: zip.file('manifest.json') && zip.file('chats.json') ? BACKUP : NEITHER };
  const text = await entryText(entry, IMPORT_MAX);
  return text === null ? { why: TOO_LARGE } : { text };
}
// A list at the top of the file is how an older Sleutel wrote its export: it is one when it is empty or holds a chat,
// which has a list of messages. A list of anything else is not (the export of another tool, which readChatsFile would
// count as that many chats it could not read).
const isObj = v => !!v && typeof v === 'object' && !Array.isArray(v);
const sleutelShaped = j => !Array.isArray(j) || !j.length || j.some(c => isObj(c) && Array.isArray(c.messages));
const locked = () => !!S.lock && !app.vaultKey;

// An imported chat is one of this page as soon as it is among its chats. It comes in as readChatsFile reads it: only the
// messages the page can read, and the toast says what was left out. A reference in it to a file of another chat of
// this account gets a copy of its own first (core/stored.js copyRefs); a large file in it goes to the server, as if it
// had been attached here (keepAll), when there is a server that keeps files. A chat deleted here before comes back on
// its id and meets its own delete on the server: it is marked as brought back (SYNC.restored, as a restore from a backup
// marks its chats), so that nothing says another device deleted it. The export of ChatGPT or Claude.ai goes by
// importOther.
export async function importChats(file) {
  let read;
  try { read = await importText(file); } catch { read = { why: NEITHER }; }
  if (read.why) { toast(read.why); return; }
  let j;
  try { j = JSON.parse(read.text); } catch { j = null; }
  const other = readOtherExport(j);
  if (other) { await importOther(other); return; }
  const got = sleutelShaped(j) ? readChatsFile(j, id => app.chats.some(x => x.id === id)) : null;
  if (!got) { toast(NEITHER); return; }
  const projects = got.projects.filter(pr => !projectById(pr.id));
  if (projects.length) { app.projects.push(...projects); saveProjects(); }
  const fresh = [], kept = [];
  for (const c of got.chats) {
    if (app.chats.some(x => x.id === c.id)) continue;            // a sync brought it while an earlier one was copied
    const { chat, failed } = await copyRefs(c).catch(() => ({ chat: c, failed: [] }));
    fresh.push(chat); kept.push(...failed.map(f => f.name));
  }
  SYNC.restored(fresh.map(c => c.id)); fresh.forEach(c => app.chats.push(c));
  saveChats(); renderList();
  fresh.forEach(keepAll);
  const lines = [!fresh.length ? 'Nothing new to import' : `${count(fresh.length, 'chat')} imported`, leftOut(got.skipped),
    kept.length ? `${names([...new Set(kept)])} could not be copied on the Sleutel server, so ${new Set(kept).size === 1 ? 'it' : 'they'} may not open` : ''].filter(Boolean);
  toast(lines.length === 1 ? lines[0] : lines.join('. ') + '.');
}
// The conversations of ChatGPT or Claude.ai (core/import-other.js readOtherExport), after a question that says how many
// and what of them comes in. They come in as ordinary chats: saved here, sent by sync and sealed under encryption as
// any chat is; nothing of them goes to a model. A conversation here already (by its id, from an import before) is left.
const SERVICE = { chatgpt: 'ChatGPT', claude: 'Claude.ai' }, LABEL = { chatgpt: 'chatgpt', claude: 'claude-ai' };
async function importOther(got) {
  const name = SERVICE[got.from], have = id => app.chats.some(x => x.id === id), left = leftOut(got.skipped);
  const after = line => toast(left ? `${line}. ${left}.` : line + '.');
  const n = got.chats.length, here = got.chats.filter(c => have(c.id)).length, fresh = n - here;
  if (!n) { after(`Nothing to import from ${name}`); return; }
  if (!fresh) { after(`Nothing new to import: ${n === 1 ? 'this conversation is' : `these ${n} conversations are`} here already`); return; }
  const text = `Found ${count(n, name + ' conversation')}${here ? `, ${here} of them already here` : ''}. ${fresh === 1 ? 'It comes in as a chat' : 'They come in as chats'} labelled #${LABEL[got.from]}, ` +
    `with the text of ${fresh === 1 ? 'its' : 'their'} messages; pictures and the contents of attached files are not imported.`;
  if (await confirmDialog(`Import from ${name}?`, text, `Import ${count(fresh, 'chat')}`) !== true) return;
  if (locked()) { toast(LOCKED); return; }                          // locked while it was asked: the chats are put away
  const add = got.chats.filter(c => !have(c.id));                  // a sync may have brought one while it was asked
  SYNC.restored(add.map(c => c.id)); add.forEach(c => app.chats.push(c));
  saveChats(add.map(c => c.id)); renderList();
  after(add.length ? `${count(add.length, 'chat')} imported from ${name}` : 'Nothing new to import');
}
