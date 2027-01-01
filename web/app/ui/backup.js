// Export and import of all chats as one file.
import { app } from '../core/app.js';
import { S } from '../core/settings.js';
import { localDay } from '../core/dom.js';
import { projectById } from '../core/chats.js';
import { saveChats, saveProjects } from '../core/save.js';
import { LS_CHATS } from '../core/storage.js';
import { SYNC } from '../core/sync.js';
import { LS_VAULT } from '../core/vault.js';
import { sealedSecrets } from '../core/sync-rules.js';
import { storedBlocks, withoutUploads } from '../core/stored-rules.js';
import { copyRefs, keepAll, withFilesBack } from '../core/stored.js';
import { chatForFile, readChatsFile } from '../core/chat-file.js';
import { againstHere, readOtherExport } from '../core/import-other.js';
import { confirmDialog, toast } from './toast.js';
import { saveFile } from '../files/save.js';
import { loadScript } from '../files/libs.js';
import { renderList } from './sidebar.js';
import { renderAll } from './navigation.js';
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
// What an import left out as it could not be read (core/chat-file.js readChatsFile), as the toast says it. Numbers are
// written as the page writes them elsewhere ('2,000 chats').
const num = n => n.toLocaleString('en'), count = (n, one) => `${num(n)} ${one}${n === 1 ? '' : 's'}`;
function leftOut({ chats, messages }) {
  const what = [messages ? count(messages, 'message') : '', chats ? count(chats, 'chat') : ''].filter(Boolean);
  return what.length ? `${what.join(' and ')} Sleutel could not read ${chats + messages === 1 ? 'was' : 'were'} left out` : '';
}
// What Import takes, and what it says of a file it does not take. A file larger than IMPORT_MAX is not read: the text of
// a zip is read whole into this tab, and JSON.parse holds several times that in memory.
const MB = 1024 * 1024, IMPORT_MAX = 300 * MB, SLOW = 10 * MB;
const TOO_LARGE = 'That file is too large to import here.', NEITHER = 'That file is not a Sleutel export, nor a ChatGPT or Claude.ai export.';
// The zip of ChatGPT or Claude.ai holds the pictures and recordings of the conversations as well, and passes 300 MB long
// before the conversations.json inside it does: that one file is what an import reads.
const ZIP_TOO_LARGE = 'That zip is too large to open here. Unzip it and import the conversations.json inside it.';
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
  const zipped = await isZip(file);
  if (file.size > IMPORT_MAX) return { why: zipped ? ZIP_TOO_LARGE : TOO_LARGE };
  if (file.size > SLOW) toast('Reading the file…');
  if (!zipped) return { text: await readAs(file, 'readAsText') };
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
// A chat an import brings in on an id whose delete has not gone to the server yet (the server could not be reached, or
// the delete waits for its Undo): that delete is not made (SYNC.undelete), so that sync does not send it along with the
// chat and this browser does not drop the chat at the next load while the server keeps it.
const notDeleted = chats => { for (const c of chats) if (SYNC.deleting(c.id)) SYNC.undelete(c.id); };
// What the toast after an import adds when this browser's storage could not keep what came in (core/sync.js
// storeBehind; the notice core/save.js gives in the same moment would be replaced by the toast before it is seen).
const fullWords = n => SYNC.on()
  ? `Browser storage is full, so ${n === 1 ? 'it is' : 'they are'} kept on your Sleutel server and not in this browser; until some chats are deleted, what changes here reaches only the server`
  : `Browser storage is full, so ${n === 1 ? 'it' : 'they'} could not be saved on this device and ${n === 1 ? 'is' : 'are'} only in this tab; export and delete old chats to keep saving`;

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
  notDeleted(fresh);
  SYNC.restored(fresh.map(c => c.id)); fresh.forEach(c => app.chats.push(c));
  saveChats(); renderList();
  const full = fresh.length && SYNC.storeBehind();
  fresh.forEach(keepAll);
  const lines = [!fresh.length ? 'Nothing new to import' : `${count(fresh.length, 'chat')} imported`, full ? fullWords(fresh.length) : '', leftOut(got.skipped),
    kept.length ? `${names([...new Set(kept)])} could not be copied on the Sleutel server, so ${new Set(kept).size === 1 ? 'it' : 'they'} may not open` : ''].filter(Boolean);
  toast(lines.length === 1 ? lines[0] : lines.join('. ') + '.');
}
// The conversations of ChatGPT or Claude.ai (core/import-other.js readOtherExport), after a question that says how many
// and what of them comes in. They come in as ordinary chats: saved here, sent by sync and sealed under encryption as
// any chat is; nothing of them goes to a model. A conversation here already (by its id, from an import before) gets the
// messages a newer file has after it (core/import-other.js againstHere), unless it was changed here since; else it is left.
const SERVICE = { chatgpt: 'ChatGPT', claude: 'Claude.ai' }, LABEL = { chatgpt: 'chatgpt', claude: 'claude-ai' };
// What the model wrote beside its answers there, which comes in with the text (core/import-other.js), and what stays out.
const MADE = { chatgpt: 'canvas documents', claude: 'artifacts' };
const NOT_IMPORTED = 'pictures, the contents of attached files and the work of tools (searches, code that ran) are not imported';
// What this browser keeps for a site: about 5 MB, in characters of what Sleutel writes (features/storage-page.js
// LOCAL_MAX). With encryption on (the chats sealed into one vault) or without an account (this browser is the only place
// that keeps them), what an import adds has to fit in it: a vault that cannot be written keeps Sleutel from locking
// (ui/lock.js: nothing may be lost), and a chat kept nowhere goes with the tab. KEEP_FREE is left for what grows beside
// the chats (the notes of the sync, drafts, settings), PER_CHAT for what a chat adds to them.
const LOCAL_MAX = 5 * MB, KEEP_FREE = 256 * 1024, PER_CHAT = 200;
const mustFit = () => !!S.lock || !SYNC.account();
// What a text (JSON) takes of this browser's storage: as it is, in characters, or sealed into the vault (core/seal.js:
// base64 of its UTF-8 bytes, 4 characters for every 3 bytes). A letter of Latin script is one byte, one of Cyrillic,
// Greek or Arabic two, one of Chinese three and an emoji four, so the same text takes 1.3 to 4 times as much sealed.
const utf8 = new TextEncoder();
const sizeHere = json => (S.lock ? Math.ceil(utf8.encode(json).length / 3) * 4 : json.length);
function roomHere() {
  let rest = 0;
  try { for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i); if (k !== LS_CHATS && k !== LS_VAULT) rest += k.length + (localStorage.getItem(k) || '').length; } } catch { /* counted as none */ }
  const chats = JSON.stringify(app.chats.filter(c => !c.private));
  // Sealed, the vault holds the secrets of the settings too (core/vault.js contents: keys, saved passwords, memory, the
  // names the mask found): they take of the same room.
  const kept = S.lock ? sizeHere(chats) + sizeHere(JSON.stringify(app.projects || [])) + sizeHere(JSON.stringify(sealedSecrets(S))) : chats.length;
  return LOCAL_MAX - KEEP_FREE - rest - kept;
}
// Of what an import would do, what fits in room: the newest conversations first (by the time of the file), each one
// that fits in what is left, in the order of the file.
function fitting(todo, room) {
  let left = room;
  const keep = new Set();
  for (const p of [...todo].sort((a, b) => b.c.updatedAt - a.c.updatedAt)) if (p.size <= left) { keep.add(p); left -= p.size; }
  return todo.filter(p => keep.has(p));
}
const sizeOf = n => n >= MB ? `about ${Math.round(n / MB)} MB` : `about ${Math.max(1, Math.round(n / 1024))} KB`;
// The words of the question and the toasts, by how many: 'it' for one, 'they' for more.
const one = (n, a, b) => (n === 1 ? a : b);
const nothingNew = (n, changed) => {
  const these = n === 1 ? 'this conversation is' : `these ${num(n)} conversations are`;
  if (!changed) return `Nothing new to import: ${these} here already`;
  const which = n === 1 ? 'it was' : `${num(changed)} of them ${one(changed, 'was', 'were')}`;
  return `Nothing was imported: ${these} here already, and ${which} changed here since ${one(changed, 'it was', 'they were')} imported, so ${one(changed, 'it stays as it is', 'they stay as they are')}`;
};
async function importOther(got) {
  const name = SERVICE[got.from], label = LABEL[got.from], made = MADE[got.from], left = leftOut(got.skipped);
  const after = line => toast(left ? `${line}. ${left}.` : line + '.');
  const n = got.chats.length;
  if (!n) { after(`Nothing to import from ${name}`); return; }
  // Each conversation of the file: new here, here with newer messages in the file (more), changed here, or the same.
  const plan = got.chats.map(c => {
    const h = app.chats.find(x => x.id === c.id);
    if (!h) return { c, kind: 'new', size: sizeHere(JSON.stringify(c)) + PER_CHAT };
    const s = againstHere(h, c);
    return { c, kind: s.kind, more: s.more, size: sizeHere(JSON.stringify(s.more)) };
  });
  const todo = plan.filter(p => p.kind === 'new' || p.kind === 'more'), changed = plan.filter(p => p.kind === 'changed').length;
  const here = n - plan.filter(p => p.kind === 'new').length;
  if (!todo.length) { after(nothingNew(n, changed)); return; }
  const room = roomHere(), fit = mustFit() ? fitting(todo, room) : todo, out = todo.length - fit.length;
  const why = S.lock ? 'with encryption on, every chat is kept in it' : 'without an account, it is the only place your chats are kept';
  if (!fit.length) {
    toast(`${one(todo.length, `This ${name} conversation does`, `These ${name} conversations do`)} not fit in this browser's storage (${why}), so nothing was imported. Delete some chats here, then import again.`);
    return;
  }
  const fresh = fit.filter(p => p.kind === 'new').length, more = fit.filter(p => p.kind === 'more').length, size = fit.reduce((a, p) => a + p.size, 0);
  const lines = [
    `Found ${count(n, name + ' conversation')}${!here ? '' : here < n ? `, ${num(here)} of them already here` : n === 1 ? ', already here' : ', all of them already here'}.`,
    out ? `Only ${num(fit.length)} of the ${num(todo.length)} to bring in ${one(fit.length, 'fits', 'fit')} in this browser's storage (${why}): the newest that fit come in, the other ${num(out)} ${one(out, 'is', 'are')} left out until there is room.` : '',
    fresh ? `${one(fresh, 'It comes in as a chat', 'They come in as chats')} labelled #${label}, with the text of ${one(fresh, 'its', 'their')} messages and ${one(fresh, 'its', 'their')} ${made}; ${NOT_IMPORTED}.` : '',
    more ? `${n === 1 ? 'It has' : one(more, '1 conversation here has', `${num(more)} conversations here have`)} newer messages in this file, which are added to ${one(more, 'it', 'them')}${fresh ? '' : ` as text, with their ${made}; ${NOT_IMPORTED}`}.` : '',
    changed ? `${one(changed, '1 conversation here was', `${num(changed)} conversations here were`)} changed since ${one(changed, 'it was', 'they were')} imported, so ${one(changed, 'it stays as it is', 'they stay as they are')}.` : '',
    !mustFit() && size > room ? `${one(fit.length, 'It holds', 'They hold')} ${sizeOf(size)} of text, more than this browser has room for: ${one(fit.length, 'it is', 'they are')} kept on your Sleutel server and not in this browser, and until some chats are deleted, what changes here reaches only the server.` : '',
  ].filter(Boolean);
  const button = fresh && more ? `Import ${count(fresh, 'chat')} and update ${num(more)}` : fresh ? `Import ${count(fresh, 'chat')}` : `Update ${count(more, 'chat')}`;
  if (await confirmDialog(`Import from ${name}?`, lines.join(' '), button) !== true) return;
  if (locked()) { toast(LOCKED); return; }                          // locked while it was asked: the chats are put away
  // As things stand now: a sync may have brought a conversation, or changed one, while it was asked.
  const add = [], grew = [];
  for (const p of fit) {
    const h = app.chats.find(x => x.id === p.c.id);
    if (p.kind === 'new') { if (!h) add.push(p.c); continue; }
    const now = h ? againstHere(h, p.c) : null;
    if (!now || now.kind !== 'more') continue;
    h.messages.push(...now.more);
    if (p.c.updatedAt > (h.updatedAt || 0)) h.updatedAt = p.c.updatedAt;
    grew.push(h);
  }
  notDeleted(add);
  SYNC.restored(add.map(c => c.id)); add.forEach(c => app.chats.push(c));
  saveChats([...add, ...grew].map(c => c.id));
  if (grew.some(c => c.id === app.currentId)) renderAll(); else renderList();
  const full = add.length + grew.length && SYNC.storeBehind();
  const did = add.length && grew.length ? `${count(add.length, 'chat')} imported from ${name} and ${num(grew.length)} updated`
    : add.length ? `${count(add.length, 'chat')} imported from ${name}` : grew.length ? `${count(grew.length, 'chat')} updated from ${name}` : 'Nothing new to import';
  after(full ? `${did}. ${fullWords(add.length + grew.length)}` : did);
}
