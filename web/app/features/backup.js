// Settings › Data controls › Backup: Download everything makes one .zip of the chats with their attached files, the
// projects with the text of their files, the settings, the scheduled tasks and, sealed, the keys; Restore from backup reads
// one back. What goes in it, and how it is read and restored, is core/backup-file.js; this is the rows, the dialogs, the jobs.
import { app } from '../core/app.js';
import { el, uid } from '../core/dom.js';
import { emit } from '../core/events.js';
import { S } from '../core/settings.js';
import { SYNC } from '../core/sync.js';
import { projectById } from '../core/chats.js';
import { saveChats, saveProjects, saveSettings } from '../core/save.js';
import { canKeep, listItems, putItems } from '../core/passwords.js';
import { bytesToB64, isStored, keyOf, sha256Hex, storedBlocks, withoutUploads } from '../core/stored-rules.js';
import { copyRefs, keepAll, remove, storeOf, upload, withFilesBack } from '../core/stored.js';
import { chatForFile, readChatsFile } from '../core/chat-file.js';
import { unconfirmedOf } from '../core/sync-rules.js';
import { accountOf, allBlocks, applySecrets, applySettings, backupFileOf, CAPS, doneLine, ENTRIES_MAX, fileNameOf, folderOf, fromBackupChat, holdsAsSaid, isPath, isSealed, manifestOf,
  newAddresses, openSecrets, overLine, pickFiles, planRestore, planSecrets, planSettings, planTasks, projectFolderOf, projectTextOf, README, READ_MAX, readManifest, readProjects, RESTORE_MAX,
  resultLine, saysNoMore, secretsPart, settingsPart, summaryOf, TAIL, TEXT_CAP, toBackupChat, upKeyOf, WHY, zipCount } from '../core/backup-file.js';
import { refreshModels } from '../chat/models.js';
import { pictureThumb } from '../ui/attachments.js';
import { settingRow } from '../ui/controls.js';
import { openEditor } from '../ui/editor.js';
import { afterOpenQuestion } from '../ui/syncstate.js';
import { confirmDialog, endUndo, toast } from '../ui/toast.js';
import { renderList } from '../ui/sidebar.js';
import { renderAll } from '../ui/navigation.js';
import { paintUser } from '../ui/theme.js';
import { chatToMarkdown, saveFile } from '../files/save.js';
import { kbFiles, kbRestore } from './kb.js';
import { addTasks } from './tasks.js';
import { zipTool } from './vault-import.js';
import { cleanHost, envsChanged, HOST_RULE, importEnv, PKG_KINDS, PKG_RULE, WORKDIR_RULE } from '../sandbox/envs.js';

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
  // The file picker of Restore: out of sight in the row, and named by its id, as Import chats has its own.
  const pick = el('input'); pick.type = 'file'; pick.id = 'restoreFile'; pick.accept = '.zip,application/zip'; pick.hidden = true;
  pick.addEventListener('change', () => { const f = pick.files && pick.files[0]; pick.value = ''; if (f) restoreFrom(f); });
  const { row } = settingRow({ name: 'Restore from backup', desc: RESTORE_WHAT, control: { label: 'Restore…', id: 'restoreBtn', ariaLabel: 'Restore from backup', run: askRestore } });
  row.querySelector('.set-row-ctl').appendChild(pick);
  box.appendChild(row);
  paintRestore();
}

// The chats that go in a backup: every one but a private chat, which is never kept, and without what a block keeps of a
// file still going up (its key among it), as Export leaves that out.
const saved = () => app.chats.filter(c => !c.private).map(withoutUploads);

// The keys and saved passwords go into a backup only when this is ticked, and only sealed with a passphrase typed for
// it twice, by the rule of ui/lock.js. There is no readable way: Passwords & keys › Export is the one, and it warns.
const KEYS_NOTE = 'Your API keys, the keys of connectors and your saved passwords, encrypted with a passphrase you choose. Without it nobody can open them, Sleutel neither.';
const withKeys = v => !!v.bkKeys;
// Download everything: the dialog first, which says what the zip holds and, before anything is fetched, which files stay
// out of it as the backup would be too large; it closes once the job starts.
async function askDownload() {
  if (locked()) { toast(LOCKED); return; }
  if (making) { toast(BUSY); return; }
  if (restoring()) { toast(WHY.busy); return; }
  const Zip = await zipTool();
  if (!Zip) { toast('The zip tool did not load. Check the connection and try again.'); return; }
  if (locked()) { toast(LOCKED); return; }
  const over = overLine(pickFiles(saved()));
  openEditor({ title: 'Download everything', saveLabel: 'Download',
    fields: [{ type: 'note', id: 'bkWhat', label: WHAT }, ...(over ? [{ type: 'note', id: 'bkOver', label: over }] : []),
      { type: 'note', id: 'bkSafe', label: 'The backup is readable: keep it somewhere safe.' },
      { type: 'checkbox', id: 'bkKeys', label: 'Keys and passwords', help: KEYS_NOTE },
      { id: 'bkPass', label: 'Passphrase for this backup', type: 'password', raw: true, show: withKeys },
      { id: 'bkPass2', label: 'The same passphrase again', type: 'password', raw: true, show: withKeys }],
    onSave: v => {
      if (v.bkKeys && v.bkPass.trim().length < 8) return ['bkPass', 'Use at least 8 characters.'];
      if (v.bkKeys && v.bkPass !== v.bkPass2) return ['bkPass2', 'The two passphrases differ.'];
      downloadEverything(Zip, v.bkKeys ? v.bkPass : null);
    } });
}

// pass: the passphrase the keys and saved passwords are sealed with, or null to leave them out. It is held only by this
// job, until the zip is made.
async function downloadEverything(Zip, pass) {
  if (locked()) { toast(LOCKED); return; }
  if (making) { toast(BUSY); return; }
  if (restoring()) { toast(WHY.busy); return; }
  making = true;
  try { await makeBackup(Zip, pass); }
  catch (e) { console.error(e); toast('The backup could not be made. Try again.'); }
  finally { making = false; }
}

// The fields of a scheduled task as the editor sets them; what the server writes of its runs stays out.
const TASK = ['id', 'title', 'prompt', 'time', 'repeat', 'days', 'tz', 'provider', 'model', 'web', 'enabled', 'chatId'];
const taskOf = t => Object.fromEntries(TASK.filter(k => t && t[k] !== undefined).map(k => [k, t[k]]));
const json = (v, indent) => new TextEncoder().encode(JSON.stringify(v, null, indent));
const DEFLATE = { compression: 'DEFLATE', createFolders: false };

async function makeBackup(Zip, pass) {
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
  // The keys and saved passwords as they are now, sealed (core/backup-file.js secretsPart); the manifest says how many.
  const sealed = pass !== null && pass !== undefined;
  if (sealed) {
    const { part, counts: held } = await secretsPart(S, listItems(), pass);
    if (locked()) return stopped();
    parts['secrets.sealed.json'] = json(part);
    Object.assign(counts, held);
  }
  const manifest = await manifestOf({ madeAt, acct: SYNC.account(), counts, parts, missing, sealed });
  for (const [name, bytes] of Object.entries(parts)) zip.file(name, bytes, DEFLATE);
  zip.file('manifest.json', json(manifest, 2), DEFLATE);
  zip.file('README.txt', README(new Date(madeAt).toLocaleDateString(undefined, { day: 'numeric', month: 'long', year: 'numeric' })), DEFLATE);
  const blob = await zip.generateAsync({ type: 'blob' });
  if (locked()) return stopped();
  saveFile(`sleutel-backup-${new Date(madeAt).toISOString().slice(0, 10)}.zip`, blob);
  toast(doneLine([...new Set(lost)], { tasks: tasksRead }));
}

/* ================= Restore from backup ================= */

const RESTORE_WHAT = 'Adds what a backup holds and Sleutel does not have yet. It shows what it will do first.';
// One restore at a time, and none while a backup is made: reading is the backup being read (the button says so), job the
// backup read while its summary is open (let go of when the summary closes, however it closes: Cancel, Restore, or the
// lock, which closes every dialog), applying the restore under way.
let reading = false, job = null, applying = false;
const restoring = () => reading || !!job || applying;
// While a backup is read, its button says so: no message shows before the summary, as a message makes a delete that
// waits for its Undo (ui/toast.js), which would change what the summary says.
function paintRestore() {
  const b = document.getElementById('restoreBtn');
  if (!b) return;
  b.textContent = reading ? 'Reading…' : 'Restore…';
  if (reading) b.setAttribute('aria-busy', 'true'); else b.removeAttribute('aria-busy');
}
// Why a restore cannot start now, or ''. With an account it waits for the first pull of this page load: a chat only on the
// server would else come in as one this page lacks, and meet the server's copy as another version of it.
function refusal() {
  if (locked()) return WHY.locked;
  if (making) return BUSY;
  if (restoring()) return WHY.busy;
  if (SYNC.account() && !SYNC.fresh()) return WHY.notFresh;
  return '';
}
function askRestore() {
  const no = refusal();
  if (no) { toast(no); return; }
  const pick = document.getElementById('restoreFile');
  if (pick) pick.click();
}
async function restoreFrom(file) {
  const no = refusal();
  if (no) { toast(no); return; }
  reading = true; paintRestore();
  let got;
  try { got = await readBackup(file); } catch (e) { console.error(e); got = { why: WHY.notZip }; } finally { reading = false; paintRestore(); }
  if (got.why) { toast(got.why); return; }
  if (locked()) { toast(WHY.locked); return; }               // locked while it was read: the chats to compare with are put away
  openSummary(got);
}

/* ---- reading a backup: nothing of the page changes, nothing is saved or sent ---- */
const decode = bytes => new TextDecoder().decode(bytes);
const own = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
const entryOf = (zip, name) => { const f = zip.file(name); return f && !f.dir ? f : null; };
// The bytes of an entry of the zip, inflated piece by piece and stopped as soon as they pass cap or the budget of the
// whole restore ({ left }): null then. The zip tool's own check of an entry (checkCRC32) would inflate it whole first;
// the size and the sha-256 that the backup names are checked on what is read instead.
function readEntry(f, cap, budget) {
  return new Promise((ok, no) => {
    const parts = [];
    let n = 0, done = false, s;
    const end = (fn, v) => { if (!done) { done = true; fn(v); } };
    try { s = f.internalStream('uint8array'); } catch (e) { no(e); return; }
    s.on('data', c => {
      if (done) return;
      n += c.length; budget.left -= c.length;
      if (n > cap || budget.left < 0) { try { s.pause(); } catch { /* it stops here either way */ } end(ok, null); return; }
      parts.push(c);
    }).on('error', e => end(no, e)).on('end', () => {
      const out = new Uint8Array(n); let at = 0;
      for (const p of parts) { out.set(p, at); at += p.length; }
      end(ok, out);
    }).resume();
  });
}
// A JSON part of the backup: null when the manifest does not list it, its bytes when they are the ones the manifest names,
// else why the restore stops.
async function readPart(zip, manifest, name, budget) {
  if (!own(manifest.parts, name)) return null;
  const want = manifest.parts[name], f = entryOf(zip, name);
  if (!f) return { why: WHY.damaged(name) };
  let bytes;
  try { bytes = await readEntry(f, CAPS[name], budget); } catch { return { why: WHY.damaged(name) }; }
  if (!bytes) return { why: WHY.partTooLarge(name) };
  if (bytes.length !== want.size || (await sha256Hex(bytes)) !== want.sha) return { why: WHY.damaged(name) };
  return { bytes };
}
const parsed = bytes => { try { return JSON.parse(decode(bytes)); } catch { return undefined; } };
// A backup file as a restore takes it: { backup: { chats, skipped, projects, files, left, settings, tasks, secrets }, zip, manifest,
// mine, tasksHere }, or { why } when it is none, of a newer Sleutel, too large or damaged. Its size and the number of its
// entries are looked at before the zip tool reads it, every part is read with its cap and checked against the manifest,
// the chats as Import reads them (core/chat-file.js readChatsFile), the projects by readProjects; settings.json and
// tasks.json as they were written, which planSettings and planTasks check value by value; secrets.sealed.json as it was
// written, opened only on Restore with the passphrase typed then (openSecrets). tasksHere: the scheduled tasks
// on the server now (read, never written), when the backup holds tasks and there is a server to keep them. The files are
// read only once Restore is chosen.
async function readBackup(file) {
  if (/\.json$/i.test(String(file.name || ''))) return { why: WHY.chatsFile };
  if (file.size > RESTORE_MAX) return { why: WHY.tooLarge };
  const count = zipCount(new Uint8Array(await file.slice(Math.max(0, file.size - TAIL)).arrayBuffer()));
  if (count === null) return { why: WHY.notZip };
  if (count > ENTRIES_MAX) return { why: WHY.tooMany };
  const Zip = await zipTool();
  if (!Zip) return { why: 'The zip tool did not load. Check the connection and try again.' };
  let zip;
  try { zip = await Zip.loadAsync(file); } catch { return { why: WHY.notZip }; }
  if (Object.keys(zip.files).length > ENTRIES_MAX) return { why: WHY.tooMany };
  const budget = { left: READ_MAX }, mf = entryOf(zip, 'manifest.json');
  let mb = null;
  if (mf) { try { mb = await readEntry(mf, CAPS['manifest.json'], budget); } catch { mb = null; } }
  const m = readManifest(mb ? parsed(mb) : null);
  if (m.why) return m;
  const manifest = m.manifest, backup = { chats: [], skipped: { chats: 0, messages: 0 }, projects: [], files: [], left: { projects: 0, files: 0 }, settings: null, tasks: null, secrets: null };
  const cj = await readPart(zip, manifest, 'chats.json', budget);
  if (cj && cj.why) return cj;
  if (cj) {
    const got = readChatsFile(parsed(cj.bytes) ?? null, () => false);
    if (!got) return { why: WHY.noChats };
    backup.chats = got.chats; backup.skipped = got.skipped;
  }
  const pj = await readPart(zip, manifest, 'projects.json', budget);
  if (pj && pj.why) return pj;
  if (pj) {
    const j = parsed(pj.bytes);
    if (j === undefined) return { why: WHY.damaged('projects.json') };
    Object.assign(backup, readProjects(j));
  }
  for (const [name, key] of [['settings.json', 'settings'], ['tasks.json', 'tasks'], ['secrets.sealed.json', 'secrets']]) {
    const part = await readPart(zip, manifest, name, budget);
    if (part && part.why) return part;
    if (!part) continue;
    const j = parsed(part.bytes);
    if (j === undefined) return { why: WHY.damaged(name) };
    backup[key] = j;
  }
  // A list the server does not give leaves the summary to count against none; the restore reads the list again as the
  // tasks go up, and adds only those it lacks.
  let tasksHere = null;
  if (backup.tasks && Array.isArray(backup.tasks.tasks) && backup.tasks.tasks.length && SYNC.on() && !S.lock) {
    try { const r = await SYNC.api('GET', '/tasks'); tasksHere = r && Array.isArray(r.tasks) ? r.tasks : []; } catch { tasksHere = null; }
  }
  const here = await accountOf(SYNC.account());
  return { backup, zip, manifest, mine: !!manifest.account && manifest.account === here, tasksHere };
}

/* ---- the summary: what a restore will do, before anything changes ---- */
// What the plan of a restore needs to know of this page (core/backup-file.js planRestore).
const hereNow = () => ({ chats: app.chats, projects: app.projects || [], kbIds: new Set((app.projects || []).flatMap(p => (p.kb || []).map(d => d.id))),
  deleting: SYNC.deleting, busy: answering, newId: uid });
// A chat being answered or worked on now (core/app.js chatBusy), but not one held only while a delete waits for its Undo
// (holdChat 'undo': the chats of a deleted project, or of a deleted message): it is not being answered, and the restore
// makes that delete first (endUndo), so it is planned as what it is once the delete is made.
const answering = id => (!!app.streaming && app.streaming.chatId === id) || [...app.busy].some(b => b.id === id && b.why !== 'undo');
const ROOM = 5 * 1024 * 1024;
// An environment of a backup as the editor of an environment would take it (sandbox/editor.js onSave), or null: read as
// an imported one is (sandbox/envs.js importEnv: when to ask comes from it only when that is stricter than what is set
// for all environments, so a backup can never make one ask less), then checked as the editor checks what is typed: the
// names of the packages, the start folder, the hosts of a limited network, the names of the variables, the length of
// the scripts. The server checks the packages and hosts once more when a command runs.
const PKGS_MAX = 40;                          // what the editor allows of a kind when the server names no limit
function envOk(e) {
  const x = importEnv(JSON.stringify(e));
  if (!x || typeof x !== 'object') return null;
  if (PKG_KINDS.some(([k]) => x[k].length > PKGS_MAX || x[k].some(n => !PKG_RULE[k].test(n)))) return null;
  const workdir = x.workdir.replace(/\/+$/, '');
  if (workdir && (workdir.length > 200 || !WORKDIR_RULE.test(workdir) || workdir.split('/').some(p => p === '.' || p === '..'))) return null;
  const hosts = [...new Set(x.hosts.map(cleanHost).filter(Boolean))];
  if (x.net === 'limited' && (hosts.some(h => !HOST_RULE.test(h) || /^[\d.]+(:\d+)?$/.test(h)) || (!hosts.length && !x.registries))) return null;
  if (Object.keys(x.vars).some(k => !/^[A-Za-z_][A-Za-z0-9_]{0,63}$/.test(k))) return null;
  if (x.setup.length > 20000 || x.start.length > 4000) return null;
  const out = { ...x, name: x.name.slice(0, 60), workdir: workdir === '/workspace' ? '' : workdir, hosts, notes: x.notes.slice(0, 4000) };
  return Object.fromEntries(Object.entries(out).filter(([, v]) => v !== undefined));
}
// What the plans of the settings and the scheduled tasks need of this page: the chats that are here once the restore of
// the chats is done (those here, and those it adds on their own ids; not a private one, which is gone with this tab, and
// never on the server a task writes to), and whether there is a server to keep the tasks.
const keptChats = () => app.chats.filter(c => !c.private).map(c => c.id);
const settingsPlan = (backup, chats) => planSettings(backup.settings, S, { envOk, newId: uid, chats });
// A backup without a task (tasks.json of an account that has none) says nothing of them.
const tasksPlan = (backup, here, chats) => (!backup.tasks || (Array.isArray(backup.tasks.tasks) && !backup.tasks.tasks.length) ? null
  : !SYNC.on() ? { why: 'server' } : S.lock ? { why: 'locked' } : planTasks(backup.tasks, here || [], { chats }));
function openSummary(got) {
  const { backup, zip, manifest } = got, plan = planRestore(backup, hereNow());
  // The files that are not in this backup: those it says it left out, and those of the chats it would change whose place
  // in the zip is no place a backup makes, holds no file of a kind the page attaches, or is not there.
  const missing = manifest.missing.map(x => x.file), changing = plan.chats.filter(x => ['add', 'copy', 'update'].includes(x.action));
  let inline = 0;
  for (const x of changing) {
    const c = x.action === 'update' ? { messages: x.more } : x.chat;
    for (const b of allBlocks(c)) {
      if (!('inBackup' in b)) continue;
      const f = backupFileOf(b);
      if (!f || !entryOf(zip, f.path)) missing.push(typeof b.fileName === 'string' && b.fileName ? b.fileName : 'file'); else inline += f.size;
    }
  }
  const after = new Set([...keptChats(), ...plan.chats.filter(x => x.action === 'add').map(x => x.id)]);
  const sum = summaryOf(plan, { madeAt: manifest.madeAt, mine: got.mine, skipped: backup.skipped, left: backup.left, missing, room: !SYNC.account() && inline > ROOM,
    settings: backup.settings ? settingsPlan(backup, after) : null, tasks: tasksPlan(backup, got.tasksHere, after),
    secrets: backup.secrets ? { readable: isSealed(backup.secrets), counts: manifest.counts, canKeep: canKeep() } : null });
  if (!sum.todo) { toast(sum.nothing); return; }
  // Every word of the backup goes in as text (ui/editor.js writes notes so): a name or a fact that is markup stays words.
  const note = (id, label) => ({ type: 'note', id, label });
  const fields = [note('rsMade', sum.head)];
  for (const g of sum.groups) {
    if (g.todo) fields.push({ type: 'checkbox', id: g.id, label: g.label });
    if (g.lines) fields.push(note(g.id + 'Is', g.lines.join(' ')));
    // The passphrase of the backup, asked only once its keys and passwords are ticked, kept as it was typed (raw).
    if (g.id === 'rsSecrets' && g.todo) fields.push({ id: 'rsPass', label: 'Passphrase of this backup', type: 'password', raw: true, show: v => !!v.rsSecrets });
    (g.notes || []).forEach((n, i) => fields.push(typeof n === 'string' ? note(`${g.id}Is${i}`, n)
      : { type: 'fold', id: `${g.id}Fold${i}`, label: n.fold, fields: n.lines.map((t, k) => note(`${g.id}Fold${i}-${k}`, t)) }));
  }
  sum.notes.forEach((text, i) => fields.push(note('rsNote' + i, text)));
  // The numbers of the sealed part the summary said (manifest.counts), which the part opened on Restore must keep to.
  const mine = job = { backup, zip, counts: manifest.counts };
  openEditor({ title: 'Restore from backup', saveLabel: 'Restore', size: 'm', fields, values: Object.fromEntries(sum.ticked.map(id => [id, true])),
    onSave: v => restore(mine, v) });
  // Closed, however it closes, the summary lets go of the backup and the zip it read.
  const d = document.getElementById('editor');
  const gone = () => {
    if (d.open && document.getElementById('edTitle').textContent === 'Restore from backup' && job === mine) return;
    d.removeEventListener('close', gone);
    if (job === mine) job = null;
  };
  d.addEventListener('close', gone);
}

/* ---- the restore itself ---- */
// The keys and passwords are opened first, before anything changes: a passphrase that does not open them says so under
// its field, and the summary stays as it was. What they hold is held only while the restore is applied.
async function restore(j, v) {
  if (!v.rsChats && !v.rsProjects && !v.rsSettings && !v.rsTasks && !v.rsSecrets) return WHY.tick;
  if (locked()) { toast(WHY.lockedApply); return; }
  let secrets = null;
  if (v.rsSecrets) {
    if (!v.rsPass) return ['rsPass', WHY.secretsPass];
    try { secrets = await openSecrets(j.backup.secrets, v.rsPass); }
    catch (e) { return e && e.why === 'wrong' ? ['rsPass', WHY.secretsWrong] : WHY.secretsUnreadable; }
    // The summary said what the sealed part holds by the manifest's numbers, which anyone can write: a part that holds
    // more is not the one the person chose to restore, and nothing of it comes in.
    if (!holdsAsSaid(secrets, j.counts)) return WHY.secretsMore;
    if (locked()) { toast(WHY.lockedApply); return; }
  }
  applying = true;
  try { await applyRestore(j, v, secrets); }
  catch (e) { console.error(e); toast('The restore could not be finished. What was restored stays: restore again to add the rest.'); }
  finally { applying = false; }
}
// With an account, the files over 256 kB of a chat that comes in go to the server straight from the zip, one at a time,
// under the chat they come back to (core/stored.js upload), and the chat comes in with their references, as an attached
// file ends up: only the file on its way is in memory. As base64 in the chats, every file of a backup was in memory at
// once, saved in this browser and sent whole with its chat until the queue had moved each (keepAll): 2 GB more for 200 MB
// of files. A picture gets its small picture, as an attached one does. Once the server could not take one (it cannot be
// reached, it is full, Sleutel locked), the rest come in attached, and keepAll moves them as after an import. told(n)
// after each file that went. Gives null without the file store, else a function of a chat id that gives { put, drop }:
// put for core/backup-file.js fromBackupChat, and drop(kept) to take the files that went for that chat off the server
// again but those kept (a chat-like { messages }) refers to, when the chat does not come in after all (locked, a sync
// brought its id meanwhile) or takes fewer of its messages: no chat would refer to them.
async function serverFiles(told) {
  const limits = SYNC.account() ? await storeOf() : null;
  if (!limits) return null;
  let no = false, n = 0;
  return chatId => {
    const made = [];
    const put = async (bytes, f) => {
      if (no || locked()) return null;
      let s;
      try { s = await upload(chatId, bytes, { kind: f.kind, media_type: f.media_type }, { sha: f.sha }); }
      catch (e) { if (['offline', 'nostore', 'signedout', 'full', 'locked'].includes(e && e.kind)) no = true; return null; }
      made.push(s); told(++n);
      if (f.kind === 'image') {
        const t = await Promise.race([pictureThumb({ source: { media_type: f.media_type, data: bytesToB64(bytes) } }).catch(() => ''), new Promise(r => setTimeout(r, 15000, ''))]);
        if (typeof t === 'string' && t && t.length <= 16384) s.thumb = t;
      }
      return s;
    };
    const drop = (kept = { messages: [] }) => {
      const used = new Set(storedBlocks(kept).map(b => keyOf(b.stored)));
      made.splice(0).filter(s => !used.has(keyOf(s))).forEach(s => remove(s.chat, s.fid).catch(() => {}));
    };
    return { put, drop };
  };
}
// The files of the chats a plan changes that go to the server (over 256 kB, each of a chat once: core/backup-file.js
// upKeyOf), for the line that says how far a restore is.
const toServer = plan => plan.chats.reduce((n, x) => {
  const c = x.action === 'add' || x.action === 'copy' ? x.chat : x.action === 'update' ? { messages: x.more } : null;
  return n + (c ? new Set([...allBlocks(c)].map(b => 'inBackup' in b && backupFileOf(b)).filter(Boolean).map(upKeyOf).filter(Boolean)).size : 0);
}, 0);
// Shortened chats here are made whole first, then a delete that waits for its Undo is made, and with no wait in between
// the plan is made again on what is here now (a sync may have brought chats meanwhile; a push in between would take that
// delete and turn a copy into an add). Then chat by chat, each looked at again right before it changes, then the
// projects and their files, then the settings, the keys (secrets: what openSecrets gave, or null) and the scheduled tasks.
// After every wait the lock is looked at: locked meanwhile, the restore stops there, and what it put in before stays (Lock
// now keeps what the app holds).
async function applyRestore(j, v, secrets) {
  const { backup, zip } = j, budget = { left: READ_MAX };
  const ids = new Set(backup.chats.map(c => c.id));
  const slim = app.chats.filter(c => c._slim && !c.private && ids.has(c.id)).map(c => c.id);
  if (slim.length) await SYNC.whole(slim);
  let total = 0;
  const filesFor = await serverFiles(n => toast(`Restoring your backup: ${Math.min(n, total)} of ${total} files put on the Sleutel server…`));
  if (locked()) { toast(WHY.lockedApply); return; }
  endUndo();
  const projects = v.rsProjects ? backup.projects : [];
  const plan = planRestore({ chats: v.rsChats ? backup.chats : [], projects, files: backup.files }, hereNow());
  if (filesFor) total = toServer(plan);
  const read = async (path, size) => { const f = entryOf(zip, path); try { return f ? await readEntry(f, size, budget) : null; } catch { return null; } };
  const done = { added: 0, updated: 0, projects: 0, projectFiles: 0, settings: false, tasks: 0, lost: [], notCopied: [], kbHere: 0, tasksFailed: false,
    keys: [], saved: 0, savedOut: 0, keysNowhere: 0 }, changed = [], fresh = [], longer = [];
  let stopped = false;
  // A chat of the backup in its own right (an add, or a copy with its id of its own): its files put back, its references
  // to the files of another chat copied for it (as Import does), and only then among the chats, unless a sync brought
  // that id meanwhile.
  const addOne = async chat => {
    const up = filesFor && filesFor(chat.id);
    const { chat: whole, lost } = await fromBackupChat(chat, read, { put: up && up.put });
    if (locked()) { if (up) up.drop(); return false; }
    const { chat: out, failed } = await copyRefs(whole).catch(() => ({ chat: whole, failed: [] }));
    if (locked()) { if (up) up.drop(); return false; }
    if (app.chats.some(c => c.id === out.id)) { if (up) up.drop(); return true; }
    SYNC.restored([out.id]); app.chats.push(out); fresh.push(out); changed.push(out.id);
    done.added++; done.lost.push(...lost); done.notCopied.push(...failed.map(f => f.name));
    return true;
  };
  for (const item of plan.chats) {
    if (item.action === 'add' || item.action === 'copy') {
      if (item.action === 'add' && app.chats.some(c => c.id === item.id)) continue;
      if (!(await addOne(item.chat))) { stopped = true; break; }
      continue;
    }
    if (item.action !== 'update') continue;
    const up = filesFor && filesFor(item.id);
    const b = backup.chats.find(c => c.id === item.id), { chat: whole, lost } = await fromBackupChat(b, read, { from: item.from, put: up && up.put });
    if (locked()) { if (up) up.drop(); stopped = true; break; }
    const now = planRestore({ chats: [b], projects, files: [] }, hereNow()).chats[0], h = app.chats.find(c => c.id === item.id);
    if (now.action === 'copy') { if (up) up.drop(); if (!(await addOne(now.chat))) { stopped = true; break; } continue; }
    if (now.action !== 'update' || !h || now.from < item.from) { if (up) up.drop(); continue; }
    const more = whole.messages.slice(now.from);
    if (up) up.drop({ messages: more });
    h.messages.push(...more); Object.assign(h, now.fields);
    SYNC.restored([h.id]); changed.push(h.id); longer.push({ id: h.id, private: h.private, messages: more });
    done.updated++; done.lost.push(...lost);
  }
  if (changed.length && !locked()) { saveChats(changed); renderList(); }
  // Their large files go to the server, as those of an import do (core/stored.js keepAll); of a chat brought up to date
  // only those of the messages it got.
  if (!locked()) { fresh.forEach(keepAll); longer.forEach(keepAll); }
  if (stopped) { toast(WHY.lockedStop); return; }

  // The projects: those not here, then the files each lacks, with their text from the backup (features/kb.js kbRestore).
  const takes = [];
  for (const item of plan.projects) {
    if (item.action === 'same') continue;
    let pr = projectById(item.id);
    if (!pr && item.action === 'add') { pr = item.project; app.projects.push(pr); done.projects++; }
    if (pr) takes.push({ pr, files: item.files, added: pr === item.project });
  }
  // A project whose delete was made just now (endUndo, above) decides what that delete takes along once the round of sync
  // it asked for ends (features/projects.js): the files the project lists then stay, the others go from the server. That
  // round is waited for here, with the project back, before its files go up, so that a DELETE of a file it lists no more
  // by then reaches the server before the PUT of the restore, never after it.
  if (takes.length) {
    saveProjects();
    await SYNC.push();
    if (locked()) { toast(WHY.lockedStop); return; }
  }
  for (const t of takes) {
    const listed = new Set((app.projects || []).flatMap(p => (p.kb || []).map(d => d.id))), docs = [];
    for (const f of t.files) {
      if (listed.has(f.id)) continue;
      const e = entryOf(zip, f.path), bytes = e ? await readEntry(e, TEXT_CAP, budget).catch(() => null) : null;
      if (locked()) { stopped = true; break; }
      const text = await projectTextOf(f, bytes);
      if (text === null) { done.lost.push(f.name); continue; }
      docs.push({ id: f.id, name: f.name, at: f.at, text });
    }
    if (stopped) break;
    const r = docs.length ? await kbRestore(t.pr, docs) : { added: 0, here: [] };
    if (!t.added) done.projectFiles += r.added;
    done.kbHere += r.here.length;
    if (locked()) { stopped = true; break; }
  }
  if (stopped) { toast(WHY.lockedStop); return; }

  // The settings, planned again on the settings as they are now (a sync may have brought some meanwhile) and on the chats
  // as the restore left them; changed here, they go to the server as any change made here, and every part of the page
  // that shows a setting is drawn anew, as after the settings of another device (main.js 'settings-replaced').
  const chatsNow = () => new Set(keptChats());
  let brought = {};
  if (v.rsSettings && backup.settings) {
    if (locked()) { toast(WHY.lockedStop); return; }
    const sp = settingsPlan(backup, chatsNow()), keys = applySettings(sp, S);
    // The addresses the backup brought (an AI by its address, the local model): nothing vouches for them, as for those a
    // device takes from settings that no passphrase sealed (core/sync.js markAddresses). Marked so before anything sees
    // them, no key, no chat and no question for models goes to them (core/settings.js ready), the page does not pick one
    // as the model by itself, and no vault seals them (core/sync-rules.js sealedSecrets), until the person says so.
    brought = newAddresses(sp);
    if (brought.localUrl || brought.services) markAddresses(brought);
    if (keys.length) {
      saveSettings(); emit('settings-replaced', false, keys);
      if (keys.includes('sandbox')) envsChanged();
      paintUser();
      done.settings = true;
    }
  }
  // The keys and saved passwords, after the settings, so that a connector they brought without its token gets it: planned
  // on the settings as they are now, a key only where there is none (core/backup-file.js planSecrets), and the saved
  // items through core/passwords.js, which keeps them only sealed, with encryption on. Changed here, they go to the
  // server as a key typed here does, and every part of the page that shows a key or a saved item is drawn anew.
  if (secrets) {
    if (locked()) { toast(WHY.lockedStop); return; }
    // from: the backup's settings, whatever was ticked, which name the address of each connector and AI the keys are for.
    const p = planSecrets(secrets, { keys: S.keys, localKey: S.localKey, connectors: S.connectors, services: S.services, items: canKeep() ? listItems() : null, from: backup.settings });
    const keys = applySecrets(p, S), kept = p.saved.length ? putItems(p.saved) || [] : [];
    if (keys.length) saveSettings();
    if (keys.length || kept.length) emit('settings-replaced', false, keys);
    Object.assign(done, { keys: p.names, saved: kept.length, savedOut: p.out, keysNowhere: p.nowhere, secretsHere: p.clash });
  }
  // The scheduled tasks, switched off, onto the list the server has at that moment (features/tasks.js addTasks).
  if (v.rsTasks && backup.tasks && SYNC.on() && !S.lock) {
    const { add } = planTasks(backup.tasks, [], { chats: chatsNow() });
    if (add.length) {
      try { done.tasks = await addTasks(add); } catch { done.tasksFailed = true; }
      if (locked()) { toast(WHY.lockedStop); return; }
    }
  }
  renderAll();
  toast(resultLine(done));
  if (brought.localUrl || brought.services) askAddresses(brought).catch(e => console.error(e));
  const back = plan.chats.filter(x => x.action === 'add' && changed.includes(x.id)).map(x => x.id);
  if (back.length) tidyTrash(back).catch(e => console.error(e));
}
// The addresses of fresh (newAddresses) marked as this device's own that are not confirmed (S._unconfirmed, a device key
// that never goes to the server: core/sync-rules.js unconfirmedOf), next to those marked before.
function markAddresses(fresh) {
  const u = unconfirmedOf(S);
  S._unconfirmed = { ...u, ...(fresh.localUrl ? { localUrl: fresh.localUrl } : {}), ...(fresh.services ? { services: { ...(u.services || {}), ...fresh.services } } : {}) };
}
// The person is asked about the addresses this device has not confirmed once a restore brought them (fresh), after the
// summary closed and any question that is open; with encryption off again at each start of the page, as nothing else
// asks then (with it on, ui/lock.js asks at each unlock). Use them confirms them (core/sync.js confirmAddresses: from
// then on they get their keys, and the vault seals them); Not now leaves them as they are. Only what was asked about is
// confirmed: when the marks changed meanwhile, nothing is.
let askingAddresses = false;
async function askAddresses(fresh = null) {
  if (askingAddresses) return;
  askingAddresses = true;
  try {
    const ed = document.getElementById('editor');
    while (ed && ed.open) await new Promise(r => ed.addEventListener('close', r, { once: true }));
    await afterOpenQuestion();
    const u = unconfirmedOf(S), same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
    if (locked() || (!u.localUrl && !u.services)) return;
    const { title, text } = (fresh && same(u, unconfirmedOf({ ...S, _unconfirmed: fresh })) ? WHY.addresses : WHY.addressesAgain)(u, S.services);
    const yes = await confirmDialog(title, text, 'Use them', { cancel: 'Not now' });
    if (yes === true && !locked() && same(unconfirmedOf(S), u)) { SYNC.confirmAddresses(); refreshModels(); }
  } finally { askingAddresses = false; }
}
// At the start of the page: the addresses that wait for a yes, asked about while encryption is off (it is never locked
// then); once the page has drawn itself (main.js goes on after this module is read).
setTimeout(() => { if (!S.lock) askAddresses().catch(e => console.error(e)); }, 0);

// A chat a restore put back on its own id may still be in the server's trash (Deleted chats), from the delete it came
// back from: Deleted chats would list it next to the chat itself, and its Restore there would make a second chat, whose
// files went with that delete. So, once the server has every chat of this page (rounds of sync, a minute at most: Deleted
// chats' own Restore takes the entry away once the server has the chat too), each entry of those ids is opened, and one
// that says nothing the chat here does not (core/backup-file.js saysNoMore) goes from the trash, as after a Restore
// there. One that says more (a version deleted after the backup was made) stays: it is the way back to what the backup
// lacks. Nothing here changes; locked meanwhile, or a request that fails, and the trash stays as it is.
async function tidyTrash(ids) {
  for (let i = 0; ; i++) {
    if (!SYNC.on() || locked()) return;
    await SYNC.push().catch(() => {});
    if (locked()) return;
    if (SYNC.status().unsent.chats === 0) break;
    if (i >= 5) return;
    await new Promise(r => setTimeout(r, 10000));
  }
  let list;
  try { const r = await SYNC.api('GET', '/v2/trash'); list = r && Array.isArray(r.items) ? r.items : []; } catch { return; }
  const gone = [];
  for (const e of list.filter(x => x && typeof x.tid === 'string' && ids.includes(x.id))) {
    let item = null;
    try { const r = await SYNC.api('POST', '/v2/trash/fetch', { tids: [e.tid] }); item = (r && Array.isArray(r.items) ? r.items : []).find(x => x && x.tid === e.tid) || null; } catch { /* it stays */ }
    const was = item && item.data && typeof item.data === 'object' ? await SYNC.open(item.data) : null;
    if (locked()) return;
    const here = app.chats.find(c => c.id === e.id);
    if (here && !here._slim && !here.private && saysNoMore(was, here)) gone.push(e.tid);
  }
  if (gone.length) await SYNC.api('POST', '/v2/trash/drop', { tids: gone }).catch(() => {});
}
