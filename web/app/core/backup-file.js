// The rules of a backup of everything (Settings › Data controls › Backup): the names and paths in its zip, its limits,
// what of a chat, the settings, the scheduled tasks and (sealed) the keys goes in it, how a restore reads it and what it
// does, and the words it is all said in. Nothing here reads the settings or the page (what it needs is handed to it), so
// test/unit/backup-file.test.js checks it without a browser.
import { b64ToBytes, blockFrom, INLINE_MAX, isChatId, isStored, keyOf, kindOf, MAX_FILE, plainSize, referenceOf, sha256Hex, sizeTxt } from './stored-rules.js';
import { addressOf, OWN_ID, PROVIDERS } from './providers.js';
import { b64, deriveKey, seal, unb64, unseal } from './seal.js';

const KiB = 1024, MiB = 1024 * KiB, GiB = 1024 * MiB;
// At most this much of attached files in one backup: the page holds the whole zip in memory while it makes it, and a
// browser that has to keep a few GB for one download may close the tab instead.
export const FILES_MAX = 500 * MiB;
// The largest file the page reads at all, and the largest a reference can name (stored-rules.js isStored).
export const FILE_MAX = MAX_FILE;
const isObj = v => !!v && typeof v === 'object' && !Array.isArray(v);
const isText = v => typeof v === 'string';

/* ---- names and paths in the zip ---- */
// Every name in the zip is made here, of plain ASCII, so that no title or file name of a chat can make a path that
// leaves its folder (../), names a drive (C:) or a hidden file, on any system the zip is unpacked on, and so that a
// restore can tell a name it made from any other: it reads only the fixed names and the paths that pass isPath.
export const PATH = /^(files|projects)\/[a-z0-9][a-z0-9-]{0,79}\/[1-9][0-9]{0,4}-[a-z0-9][a-z0-9._-]{0,99}$/;
export const isPath = p => isText(p) && p.length <= 200 && PATH.test(p) && !p.includes('..');
// A text as letters a-z, digits and few signs: accents taken off (NFKD, then the marks removed), lower case, every run of
// anything else one dash, a run of dots one dot, no dot, dash or underscore at either end, at most 60 characters; or
// fallback when nothing is left.
const plain = s => String(s ?? '').normalize('NFKD').replace(/\p{M}+/gu, '').toLowerCase();
const ends = s => s.replace(/^[._-]+|[._-]+$/g, '');
export const asciiPart = (s, fallback) => ends(ends(plain(s).replace(/[^a-z0-9._-]+/g, '-').replace(/\.{2,}/g, '.')).slice(0, 60)) || fallback;
// The same for a folder, which PATH takes with letters, digits and dashes only.
const folderPart = (s, fallback) => plain(s).replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60).replace(/-+$/, '') || fallback;
// The folder of a chat (or a project): its title and the start of its id, so that two chats of one title get folders
// of their own, and -2, -3 while the folder is taken in this zip (taken: the folders made so far, which it adds to).
function folder(name, id, fallback, taken) {
  const base = folderPart(name, fallback) + '-' + (folderPart(id, 'x').slice(0, 8).replace(/-+$/, '') || 'x');
  let f = base;
  for (let n = 2; taken.has(f); n++) f = `${base}-${n}`;
  taken.add(f);
  return f;
}
export const folderOf = (chat, taken) => folder(chat && chat.title, chat && chat.id, 'chat', taken);
export const projectFolderOf = (project, taken) => folder(project && project.name, project && project.id, 'project', taken);
// The name of the n-th file of a folder: n, then its name without the folders it may name and without its extension,
// then the extension when it is a short one of letters and digits. The text of a project file goes in as a .txt (text),
// whatever file it was read from.
export function fileNameOf(n, name, { text = false } = {}) {
  const last = String(name ?? '').split(/[\\/]/).pop(), dot = last.lastIndexOf('.');
  const stem = dot < 0 ? last : last.slice(0, dot), ext = dot < 0 ? '' : '.' + asciiPart(last.slice(dot + 1), '');
  const out = `${n}-${asciiPart(stem, 'file')}${/^\.[a-z0-9]{1,10}$/.test(ext) ? ext : ''}`;
  return text && !out.endsWith('.txt') ? out + '.txt' : out;
}

/* ---- a chat as it goes into a backup ---- */
// Every list of blocks of a chat (its messages, and the messages in the versions of its answers) made anew by fn, which
// gives a block in the place of each: a chat of its own, so that the chat given stays as it is (stored-rules.js does
// the same for references).
// from: the first message whose blocks are made anew; those before it stay as they are.
async function mapBlocks(chat, fn, from = 0) {
  const list = async content => { let changed = false; const out = []; for (const b of content) { const x = await fn(b); if (x !== b) changed = true; out.push(x); } return changed ? out : content; };
  const msg = async m => { if (!isObj(m) || !Array.isArray(m.content)) return m; const content = await list(m.content); return content === m.content ? m : { ...m, content }; };
  let changed = false;
  const messages = [];
  for (const [i, m] of (Array.isArray(chat.messages) ? chat.messages : []).entries()) {
    if (i < from) { messages.push(m); continue; }
    let out = await msg(m);
    if (isObj(m) && Array.isArray(m.versions)) {
      const versions = [];
      for (const tail of m.versions) {
        if (!Array.isArray(tail)) { versions.push(tail); continue; }
        const t = []; for (const v of tail) t.push(await msg(v));
        versions.push(t.some((x, i) => x !== tail[i]) ? t : tail);
      }
      if (versions.some((t, i) => t !== m.versions[i])) out = { ...out, versions };
    }
    if (out !== m) changed = true;
    messages.push(out);
  }
  return changed ? { ...chat, messages } : chat;
}
// A name in the line of a file, written as the line of a reference writes it (stored-rules.js storedLine).
const attr = s => String(s).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
// The line that stands in a backup's chats.json for a file that is in the zip. It reads as the stand-in of a file the
// services cannot read (STAND_IN), so that any page, older ones too, keeps it as it is: it is never sent to the server
// as a file, and only its name, type and size go to a model. A restore puts the file back in its place (inBackup).
const backupLine = (name, type, size, path) => `<file name="${attr(name)}" type="${attr(type)}" size="${sizeTxt(size)}">[This is a binary file. It is in the Sleutel backup it came from, as ${path}.]</file>`;
// The first line of a text file as ui/attachments.js writes it, and its end: what is between them is the file.
const TEXT_FILE = /^(<file [^>\n]*>)\n([\s\S]*)\n<\/file>$/;
// The chat as it goes into chats.json (given as chatForFile gives it, its references fetched where they could be):
// every attached picture, PDF and text becomes a line that names its place in the zip (inBackup: path, kind, media_type,
// the size and sha-256 of its bytes there, and what the block kept besides: the first line of a text, the mark that the
// privacy mask read it, the text of a PDF read on this device); what else the block had stays on its line. A text goes
// in as what is between its first line and its end, so that it opens as the file it was. Not a file the services cannot
// read (its line is all a chat has of it), a reference (its file could not be fetched), a page read from the web, the
// line of a file this browser could not keep, nor a block without a file name (a picture or a chart of a reply). Gives
// { chat, files: [{ path, name, kind, media_type, bytes, size, sha }] }; the chat given is not changed. dir: the folder
// of the chat's files (folderOf). A block that stands in the chat twice (in a version of an answer too) is one file.
export async function toBackupChat(chat, dir) {
  const files = [], done = new Map();
  const out = await mapBlocks(chat, async b => {
    if (done.has(b)) return done.get(b);
    const kind = kindOf(b);
    if (!['image', 'document', 'text'].includes(kind) || b.web || b.dropped) return b;
    const path = `files/${dir}/${fileNameOf(files.length + 1, b.fileName)}`;
    if (!isPath(path)) return b;                      // a chat with more files than PATH counts keeps the rest as they are
    let bytes, media_type, head = null;
    if (kind === 'text') {
      const m = TEXT_FILE.exec(b.text);
      if (m && m[1].length <= 1000) head = m[1];
      bytes = new TextEncoder().encode(head ? m[2] : b.text); media_type = 'text/plain';
    } else { bytes = b64ToBytes(b.source.data); media_type = String(b.source.media_type || ''); }
    const sha = await sha256Hex(bytes), size = bytes.length;
    const { type: _t, source: _s, text: _x, localText, namesRead, ...rest } = b;
    const inBackup = { path, kind, media_type, size, sha, ...(head ? { head } : {}), ...(namesRead === true ? { namesRead: true } : {}),
      ...(kind === 'document' && isText(localText) ? { localText } : {}) };
    const line = { ...rest, type: 'text', fileName: b.fileName, text: backupLine(b.fileName, media_type, size, path), inBackup };
    files.push({ path, name: b.fileName, kind, media_type, bytes, size, sha });
    done.set(b, line);
    return line;
  });
  return { chat: out, files };
}

/* ---- the settings ---- */
const copy = v => JSON.parse(JSON.stringify(v));
// What of the settings S goes into settings.json: what a person set and would want back on a new device, each only when
// it is there. Never a key, the key of the local model, the token of a connector or a saved password (those go only
// sealed, with a passphrase of the backup's own), nor what each device keeps for itself or what the lock holds: the
// names the privacy mask found, what a sync kept aside, the lock, the model lists, the spend.
export function settingsPart(S) {
  const out = { version: 1 };
  for (const k of ['name', 'system', 'prices', 'localUrl', 'theme']) if (isText(S[k]) && S[k]) out[k] = S[k];
  if (isObj(S.look)) out.look = copy(S.look);
  const lists = { memory: isObj(S.memory) && S.memory.items, prompts: S.prompts, skills: S.skills,
    connectors: Array.isArray(S.connectors) && S.connectors.map(c => { if (!isObj(c)) return c; const { token: _token, ...rest } = c; return rest; }),
    agents: isObj(S.council) && S.council.agents, environments: isObj(S.sandbox) && S.sandbox.envs, services: S.services, hide: isObj(S.mask) && S.mask.words };
  for (const [k, v] of Object.entries(lists)) if (Array.isArray(v)) out[k] = copy(v);
  return out;
}

/* ---- which attached files go in ---- */
// What the attached files of the chats weigh, and which stay out of a backup: while the total is over max, the largest
// file on the server goes first. A file attached in the chat itself is in this tab already and always goes in (without
// an account every file is, and this browser keeps only a few MB of them). A file on the server counts once, however
// many blocks refer to it. Gives { total, out: [{ key, chat, file, size }], outSize, skip(b) }: skip says of a block
// whether it is one that stays out (core/stored.js withFilesBack does not fetch it).
export function pickFiles(chats, max = FILES_MAX) {
  const refs = new Map(), inline = new Set();
  for (const c of chats || []) for (const b of allBlocks(c)) {
    if (isStored(b)) { const k = keyOf(b.stored); if (!refs.has(k)) refs.set(k, { key: k, chat: String(c.title || ''), file: String(b.fileName || 'file'), size: b.stored.size }); }
    else if (['image', 'document', 'text'].includes(kindOf(b)) && !b.web && !b.dropped) inline.add(b);
  }
  const total = [...inline].reduce((n, b) => n + plainSize(b), 0) + [...refs.values()].reduce((n, r) => n + r.size, 0);
  const out = [], order = [...refs.values()].sort((a, b) => b.size - a.size);
  let outSize = 0;
  for (const r of order) { if (total - outSize <= max) break; out.push(r); outSize += r.size; }
  const keys = new Set(out.map(r => r.key));
  return { total, out, outSize, skip: b => isStored(b) && keys.has(keyOf(b.stored)) };
}
// Every block of a chat: of its messages and of the versions of its answers.
export function* allBlocks(c) {
  const of = m => isObj(m) && Array.isArray(m.content) ? m.content.filter(isObj) : [];
  for (const m of isObj(c) && Array.isArray(c.messages) ? c.messages : []) {
    yield* of(m);
    if (isObj(m) && Array.isArray(m.versions)) for (const t of m.versions) if (Array.isArray(t)) for (const v of t) yield* of(v);
  }
}

/* ---- the manifest and the README ---- */
const enc = s => new TextEncoder().encode(s);
// The fingerprint of the account a backup was made with: the start of the sha-256 of its address, '' without one. It
// lets a restore say whether the backup is of this account; it proves nothing (anyone who knows an address can make it).
export async function accountOf(acct) {
  const a = isText(acct) ? acct.trim().toLowerCase() : '';
  return a ? (await sha256Hex(enc('sleutel-account:' + a))).slice(0, 16) : '';
}
// manifest.json: what the backup is, when it was made and with which account, how much it holds, the size and sha-256
// of the bytes of every JSON part (parts: { name: bytes }; a restore uses a part only when its bytes are these) and the
// files that are not in it, and why ('over-limit', 'not-fetched', 'shortened').
export async function manifestOf({ madeAt, acct, counts, parts = {}, missing = [], sealed = false }) {
  const sums = {};
  for (const [name, bytes] of Object.entries(parts)) sums[name] = { size: bytes.length, sha: await sha256Hex(bytes) };
  return { app: 'sleutel', kind: 'backup', version: 1, madeAt, account: await accountOf(acct), counts, sealed, parts: sums,
    missing: missing.map(x => ({ chat: String(x.chat || '').slice(0, 200), file: String(x.file || '').slice(0, 255), size: Number.isSafeInteger(x.size) ? x.size : 0, why: x.why })) };
}
// README.txt, for whoever opens the zip without Sleutel. day: the date it was made, as the page writes it.
export const README = day => [
  `A backup of Sleutel, made on ${day}.`,
  'chats.json: your chats; chats/: each chat as Markdown; files/: the files attached to them.',
  'projects.json and projects/: your projects and the text of their files.',
  'settings.json: your settings, without keys or passwords. tasks.json: your scheduled tasks.',
  'secrets.sealed.json, when it is here: your keys and passwords, encrypted with the passphrase you chose.',
  'Everything else in this file is readable: keep it somewhere safe.',
  'To restore it: Settings › Data controls › Restore from backup.',
  ''].join('\n');

/* ---- the words ---- */
// Names in a sentence: 'a', 'a and b', 'a, b and c', 'a, b, c and 2 more'.
export function namesOf(list) {
  const l = [...(list || [])];
  if (l.length > 3) return `${l.slice(0, 3).join(', ')} and ${l.length - 3} more`;
  return l.length > 1 ? `${l.slice(0, -1).join(', ')} and ${l[l.length - 1]}` : l.join('');
}
// A size as the dialogs of a backup say it.
export const sizeWords = b => b >= GiB ? `${(b / GiB).toFixed(1)} GB` : b >= MiB ? `${Math.round(b / MiB)} MB` : `${Math.max(1, Math.round(b / KiB))} kB`;
// The line of the Download dialog when files stay out (pick: pickFiles), or '' when none does.
export function overLine({ total, out, outSize }) {
  if (!out || !out.length) return '';
  const which = out.length === 1 ? `the largest (${sizeWords(outSize)}) stays out, and the backup names it` : `the ${out.length} largest (${sizeWords(outSize)}) stay out, and the backup names them`;
  return `Your attached files take ${sizeWords(total)}. A backup holds at most ${sizeWords(FILES_MAX)} of them: ${which}.`;
}
// The toast once the backup is downloaded: the files that could not be fetched, by name, and the scheduled tasks when
// the server could not give them (tasks: false).
export function doneLine(lost, { tasks = true } = {}) {
  const n = (lost || []).length, lines = ['Backup downloaded'];
  if (n) lines.push(`${n} ${n === 1 ? 'file' : 'files'} could not be fetched from the Sleutel server, so the backup names ${n === 1 ? 'it' : 'them'} as missing: ${namesOf(lost)}.`);
  if (!tasks) lines.push('Your scheduled tasks could not be read from the server, so they are not in the backup.');
  return lines.length === 1 ? lines[0] : lines[0] + '. ' + lines.slice(1).join(' ');
}

/* ================= Restore from backup ================= */

/* ---- the limits of what a restore reads ---- */
// The largest backup a restore reads, and how much it reads of it in all: the page holds the zip in memory, and a part
// that inflates far beyond its size in the zip (a planted entry) is stopped where it passes its cap, not read whole.
export const RESTORE_MAX = GiB, READ_MAX = GiB;
// At most this many entries: counted from the end record of the zip before the zip tool reads it (zipCount), which makes
// an object of each one.
export const ENTRIES_MAX = 50000;
// The end record of a zip is in its last 22 bytes, or before a comment of at most 65,535 bytes.
export const TAIL = 22 + 65535;
// The most a part of a backup may hold once it is inflated: far more than any backup of a person needs, and less than
// what would stop the tab.
export const CAPS = { 'manifest.json': MiB, 'chats.json': 300 * MiB, 'projects.json': 16 * MiB, 'settings.json': 8 * MiB, 'tasks.json': MiB, 'secrets.sealed.json': 32 * MiB };
export const TEXT_CAP = 12 * MiB;              // the text of one project file
const KB_TEXT = 3e6;                           // what features/kb.js keeps of the text of a file
// The number of entries the end record of a zip gives (tail: the last bytes of the file, at most TAIL of them), null when
// there is none, Infinity for a zip of the zip64 kind (its count is elsewhere; a backup never needs one). The last
// record in the tail counts, as the zip tool reads that one too.
export function zipCount(tail) {
  if (!(tail instanceof Uint8Array)) return null;
  const u16 = i => tail[i] | (tail[i + 1] << 8), u32 = i => (u16(i) | (u16(i + 2) << 16)) >>> 0;
  for (let i = tail.length - 22; i >= 0; i--) {
    if (tail[i] !== 0x50 || tail[i + 1] !== 0x4b || tail[i + 2] !== 0x05 || tail[i + 3] !== 0x06) continue;
    if (i >= 20 && u32(i - 20) === 0x07064b50) return Infinity;
    if ([4, 6, 8, 10].some(k => u16(i + k) === 0xffff) || u32(i + 12) === 0xffffffff || u32(i + 16) === 0xffffffff) return Infinity;
    return Math.max(u16(i + 8), u16(i + 10));
  }
  return null;
}

/* ---- the words of a restore ---- */
// Why a restore stopped or did nothing, as the page says it. Before any of these nothing has changed.
export const WHY = {
  chatsFile: 'This is a file of chats: use Import under Your chats.',
  tooLarge: 'This backup is larger than Sleutel can read (1 GB), so nothing was restored.',
  notZip: 'This file is not a Sleutel backup, or it is damaged, so nothing was restored.',
  tooMany: 'This backup holds more files than Sleutel reads, so nothing was restored.',
  notBackup: 'This zip is not a Sleutel backup, so nothing was restored.',
  newer: v => `This backup was made by a newer Sleutel (version ${v}). Update Sleutel, then restore it.`,
  damaged: name => `This backup is damaged (${name}), so nothing was restored.`,
  partTooLarge: name => `${name} in this backup is larger than Sleutel reads (${sizeWords(CAPS[name] || 0)}), so nothing was restored.`,
  noChats: 'chats.json in this backup holds no chats Sleutel can read, so nothing was restored.',
  notFresh: 'Sleutel has not got your chats from the server yet. Restore once it has.',
  locked: 'Unlock Sleutel first: a restore needs your chats open.',
  busy: 'A restore is under way already.',
  nothing: 'Everything in this backup is here already.',
  lockedApply: 'Sleutel was locked, so nothing was restored. Unlock it, then restore again.',
  lockedStop: 'Sleutel was locked, so the restore stopped. Restore again once it is unlocked to add the rest.',
  last: 'Nothing changes until you choose Restore.',
  room: 'Without an account on a Sleutel server this browser keeps the attached files itself, and a large backup may not fit.',
  tick: 'Tick what you want to restore.',
  unsure: 'Its settings and scheduled tasks are not ticked: tick them only if you trust where this file comes from.',
  tasksServer: 'Scheduled tasks need the Sleutel server: they stay out.',
  tasksLocked: 'Scheduled tasks stay out while encryption is on: the server would keep them readable.',
  tasksFailed: 'The scheduled tasks could not be added on the Sleutel server: restore again to add them.',
  secretsUnreadable: 'The keys and passwords of this backup cannot be read.',
  secretsWrong: 'This passphrase does not open the keys and passwords of this backup.',
  secretsPass: 'Type the passphrase of this backup.',
  passwordsOff: 'Saved passwords need encryption: turn it on in Settings › Security, then restore again.',
  secretsMore: 'The keys and passwords of this backup hold more than the summary says, so they cannot be restored.',
  // Under the addresses of a backup (n of them), which are never ticked at first: what ticking them lets happen.
  addresses: n => (n === 1 ? 'Once it is here, Sleutel asks it for its models and can send it your messages: tick this only if you know this address.'
    : 'Once they are here, Sleutel asks them for their models and can send them your messages: tick this only if you know these addresses.'),
};

/* ---- the manifest ---- */
const HEX64 = /^[0-9a-f]{64}$/, isSize = n => Number.isSafeInteger(n) && n >= 0;
const MISSING_WHY = new Set(['over-limit', 'not-fetched', 'shortened']);
// manifest.json as a restore takes it: { manifest } or { why }. Of another Sleutel, or of another kind: not a backup. Of
// a newer version: a backup this page cannot read yet (said before anything else of it is looked at, as a newer version
// may write its parts otherwise). parts must say the size and the sha-256 of each part, which a restore checks the bytes
// of every part against. What it lists of the files left out is read as text; an account that is no fingerprint is none.
export function readManifest(j) {
  const no = { why: WHY.notBackup };
  if (!isObj(j) || j.app !== 'sleutel' || j.kind !== 'backup' || !Number.isInteger(j.version) || j.version < 1) return no;
  if (j.version > 1) return { why: WHY.newer(j.version) };
  if (!Number.isFinite(j.madeAt) || !isObj(j.parts)) return no;
  const parts = [];
  for (const [k, v] of Object.entries(j.parts)) {
    if (!isObj(v) || !isSize(v.size) || !isText(v.sha) || !HEX64.test(v.sha)) return no;
    parts.push([k, { size: v.size, sha: v.sha }]);
  }
  const missing = (Array.isArray(j.missing) ? j.missing : []).filter(isObj).map(x => ({ chat: isText(x.chat) ? x.chat.slice(0, 200) : '',
    file: isText(x.file) ? x.file.slice(0, 255) : '', size: isSize(x.size) ? x.size : 0, why: MISSING_WHY.has(x.why) ? x.why : 'not-fetched' }));
  const counts = isObj(j.counts) ? Object.fromEntries(Object.entries(j.counts).filter(([, n]) => isSize(n))) : {};
  return { manifest: { app: 'sleutel', kind: 'backup', version: 1, madeAt: j.madeAt, account: isText(j.account) && /^[0-9a-f]{16}$/.test(j.account) ? j.account : '',
    counts, sealed: j.sealed === true, parts: Object.fromEntries(parts), missing } };       // fromEntries: a name such as __proto__ stays a name
}

/* ---- what Import would say ---- */
const count = (n, one, more = one + 's') => `${n} ${n === 1 ? one : more}`;
// What core/chat-file.js readChatsFile left out as it could not be read, in the words of Import (ui/backup.js leftOut).
export function leftOutLine(left) {
  const { chats = 0, messages = 0 } = isObj(left) ? left : {};
  const what = [messages ? count(messages, 'message') : '', chats ? count(chats, 'chat') : ''].filter(Boolean);
  return what.length ? `${what.join(' and ')} Sleutel could not read ${chats + messages === 1 ? 'was' : 'were'} left out` : '';
}

/* ---- a file put back in its place ---- */
// The types a file of a backup may come back as: what ui/attachments.js takes of a picture and of a PDF, and a text.
const IMAGE_TYPES = new Set(['image/png', 'image/jpeg', 'image/gif', 'image/webp']), TEXT_TYPE = /^[a-z]+\/[a-z0-9.+-]{1,80}$/i;
const HEAD = /^<file [^\n]*>$/;
// The place in the zip that the line of a file names (inBackup, see toBackupChat), when it is one a backup makes and the
// file one the page could have attached: { path, kind, media_type, size, sha, head?, namesRead?, localText? }, else null.
export function backupFileOf(b) {
  if (!isObj(b) || b.type !== 'text' || !isText(b.fileName) || !b.fileName || !isObj(b.inBackup)) return null;
  const f = b.inBackup;
  if (!isPath(f.path) || !Number.isSafeInteger(f.size) || f.size < 0 || f.size > FILE_MAX || !isText(f.sha) || !HEX64.test(f.sha) || !isText(f.media_type)) return null;
  const typed = f.kind === 'image' ? IMAGE_TYPES.has(f.media_type) : f.kind === 'document' ? f.media_type === 'application/pdf' : f.kind === 'text' && TEXT_TYPE.test(f.media_type);
  if (!typed) return null;
  if (f.head !== undefined && (f.kind !== 'text' || !isText(f.head) || f.head.length > 1000 || !HEAD.test(f.head))) return null;
  return { path: f.path, kind: f.kind, media_type: f.media_type, size: f.size, sha: f.sha, ...(isText(f.head) ? { head: f.head } : {}),
    ...(f.namesRead === true ? { namesRead: true } : {}), ...(f.kind === 'document' && isText(f.localText) && f.localText.length <= INLINE_MAX ? { localText: f.localText } : {}) };
}
// The line of a file that is not in the backup a chat comes back from: it reads as the stand-in of a file the services
// cannot read (STAND_IN), so the chat keeps its name, type and size, and nothing is sent of it.
const LOOSE_TYPE = /^[a-z]+\/[a-z0-9.+-]{1,80}$/i;
const missingLine = (name, type, size) => `<file name="${attr(name)}" type="${attr(LOOSE_TYPE.test(type) ? type : 'application/octet-stream')}" size="${sizeTxt(isSize(size) ? size : 0)}">[This is a binary file. It was not in the backup this chat was restored from.]</file>`;
// ignoreBOM: a text that begins with U+FEFF keeps it (a plain TextDecoder takes it away), so it comes back as it was.
const decode = bytes => new TextDecoder('utf-8', { ignoreBOM: true }).decode(bytes);
// A block of a backup's chats.json as it was attached (toBackupChat made the line of it), from the bytes its place in
// the zip holds: a picture or a PDF with its base64, a text with the line that named it and its end around it again; the
// mark of the privacy mask and the text of a PDF read on that device go along, and what else the block had stays. Bytes
// that are not there, or not the ones the backup names (another length, another sha-256), give the line of a missing
// file. Not a block of a backup's file: as it is. Gives { block, back }: back says whether the file came back.
// put(bytes, file), for a file over INLINE_MAX (features/backup.js gives one with an account): the file goes to the
// server from its bytes, and the block becomes the reference put gives, as the queue of attached files makes one
// (stored-rules.js referenceOf: the attach id, the mark of the mask, the note of an office file and the text of a PDF read
// on that device kept), never the base64 of the file. A text goes as the queue sends one (core/stored.js bytesFor): the
// whole text of its block, with the line that names it and its end, as file gives its size and sha-256; a reference gives
// back the text of its bytes (blockFrom), and the zip holds only what is between them. null from put: the block comes
// back attached, as without put.
async function restoreBlock(b, bytes, put) {
  if (!isObj(b) || !('inBackup' in b)) return { block: b, back: false };
  const { type: _t, text: _x, inBackup, source: _s, stored: _r, localText: _l, namesRead: _n, ...rest } = b, f = backupFileOf(b);
  const name = isText(b.fileName) && b.fileName ? b.fileName : 'file';
  const ok = !!f && bytes instanceof Uint8Array && bytes.length === f.size && (await sha256Hex(bytes)) === f.sha;
  if (!ok) {
    const i = isObj(inBackup) ? inBackup : {};
    return { block: { ...rest, type: 'text', fileName: name, text: missingLine(name, isText(i.media_type) ? i.media_type : '', i.size) }, back: false };
  }
  const marks = { ...(f.namesRead ? { namesRead: true } : {}), ...(f.localText !== undefined ? { localText: f.localText } : {}) };
  const text = f.kind === 'text' ? (f.head ? `${f.head}\n${decode(bytes)}\n</file>` : decode(bytes)) : null;
  const up = text === null ? bytes : enc(text), sent = text === null ? f : { ...f, size: up.length, sha: await sha256Hex(up) };
  const stored = put && up.length > INLINE_MAX ? await put(up, sent) : null;
  if (stored) {
    const { upId, ...kept } = rest;
    return { block: { ...kept, ...referenceOf({ fileName: name, text: f.head || '', upId, fileRef: rest.fileRef, ...marks }, stored) }, back: true };
  }
  const out = blockFrom({ fileName: name, stored: { kind: f.kind, media_type: f.media_type, size: f.size, ...(f.namesRead ? { namesRead: true } : {}) }, ...marks }, bytes);
  if (text !== null) out.text = text;
  return { block: { ...rest, ...out }, back: true };
}
// Whether a file of a backup goes to the server at a restore with an account (restoreBlock), and under which key: the
// same key for the same bytes going up, so that how far a restore is counts each once (features/backup.js). A text weighs
// what it is attached as, its first line and end included. null: it comes back attached.
export function upKeyOf(f) {
  const size = f.kind === 'text' && f.head ? enc(f.head).length + f.size + 9 : f.size;
  return size > INLINE_MAX ? `${f.kind}:${f.sha}:${f.kind === 'text' ? f.head || '' : ''}` : null;
}
export const fromBackupBlock = async (b, bytes) => (await restoreBlock(b, bytes)).block;
// A chat of a backup with its files put back from the zip (fromBackupBlock), from message from on (a chat brought up to
// date takes only those). read(path, size) gives the bytes of a place in the zip, or null. put: see restoreBlock; the
// same bytes of one kind go to the server once for the chat (as the queue of attached files refers a block to the file of
// the chat that has its sha-256), also where the chat holds them twice, in a version of an answer say. Gives { chat, lost
// }: lost names the files that came back as the line of a missing file. A block that stands in the chat twice is read
// once.
export async function fromBackupChat(chat, read, { from = 0, put = null } = {}) {
  const lost = [], done = new Map(), sent = new Map();
  const once = put && (async (bytes, f) => { const k = f.kind + ':' + f.sha; if (!sent.has(k)) sent.set(k, await put(bytes, f)); return sent.get(k); });
  const out = await mapBlocks(chat, async b => {
    if (!isObj(b) || !('inBackup' in b)) return b;
    if (done.has(b)) return done.get(b);
    const f = backupFileOf(b), x = await restoreBlock(b, f ? await read(f.path, f.size) : null, once);
    if (!x.back) lost.push(x.block.fileName);
    done.set(b, x.block);
    return x.block;
  }, from);
  return { chat: out, lost };
}

/* ---- projects.json ---- */
const PROJECT_ID = /^[A-Za-z0-9_-]{1,64}$/, FILE_ID = /^[A-Za-z0-9_-]{4,64}$/;
const textUpTo = (v, max, min = 0) => isText(v) && v.length >= min && v.length <= max;
// The projects of a backup and the files they list, in the shapes the page keeps: { projects, files, left }. A project
// needs an id and a name; its instructions, colour, icon and environment come along when they are text of a size the
// page writes, and its list of files is made anew from the files that come in. A file needs an id the server takes
// (/api/kb/<id>), a project of the backup, a name, a place under projects/ that a backup makes, and the sha-256 of its
// text there. What else a project or a file has stays out; left counts the projects and files left out.
export function readProjects(j, now = Date.now()) {
  const left = { projects: 0, files: 0 }, projects = [], files = [];
  if (!isObj(j)) return { projects, files, left };
  const ids = new Set(), fids = new Set();
  for (const p of Array.isArray(j.projects) ? j.projects : []) {
    if (!isObj(p) || !isText(p.id) || !PROJECT_ID.test(p.id) || ids.has(p.id) || !textUpTo(p.name, 200, 1)) { left.projects++; continue; }
    ids.add(p.id);
    const out = { id: p.id, name: p.name };
    if (textUpTo(p.instructions, 100000)) out.instructions = p.instructions;
    for (const k of ['color', 'icon', 'envId']) if (textUpTo(p[k], 64)) out[k] = p[k];
    out.kb = [];
    projects.push(out);
  }
  for (const f of Array.isArray(j.files) ? j.files : []) {
    if (!isObj(f) || !isText(f.id) || !FILE_ID.test(f.id) || fids.has(f.id) || !ids.has(f.projectId) || !textUpTo(f.name, 255, 1)
      || !isPath(f.path) || !f.path.startsWith('projects/') || !isText(f.sha) || !HEX64.test(f.sha)) { left.files++; continue; }
    fids.add(f.id);
    files.push({ id: f.id, projectId: f.projectId, name: f.name, at: Number.isFinite(f.at) ? f.at : now, path: f.path, sha: f.sha });
  }
  return { projects, files, left };
}
// The text of a project file from its bytes in the zip, when they are the ones the backup names; as much of it as the
// page keeps of a file. null otherwise.
export async function projectTextOf(file, bytes) {
  if (!(bytes instanceof Uint8Array) || !isObj(file) || (await sha256Hex(bytes)) !== file.sha) return null;
  return decode(bytes).slice(0, KB_TEXT);
}

/* ---- the plan of a restore ---- */
// What a message says, for the comparison of a chat here with the one of a backup: who says it, and of each block the
// name of its file (whether the file is in the chat, on the server or in the backup), its text, or its kind. Not how it
// was made (the model, the steps), which differs between devices and copies without the chat having changed.
export function seenOf(m) {
  if (!isObj(m)) return '[]';
  const content = isText(m.content) ? [{ type: 'text', text: m.content }] : Array.isArray(m.content) ? m.content : [];
  return JSON.stringify([m.role, ...content.map(b => (!isObj(b) ? [] : isText(b.fileName) && b.fileName ? ['F', b.fileName] : b.type === 'text' ? ['T', b.text] : [b.type]))]);
}
const startsWith = (long, short) => short.length <= long.length && short.every((s, i) => s === long[i]);
// The fields of a chat here that a backup brings up to date: the later updatedAt, the hidden names of the privacy mask it
// lacks (maskWords, maskKeep) and the placeholders it lacks (maskMap). Only those that change.
function joinedFields(here, b) {
  const out = {};
  if (Number.isFinite(b.updatedAt) && !(Number.isFinite(here.updatedAt) && here.updatedAt >= b.updatedAt)) out.updatedAt = b.updatedAt;
  for (const k of ['maskWords', 'maskKeep']) {
    const mine = Array.isArray(here[k]) ? here[k] : [], more = (Array.isArray(b[k]) ? b[k] : []).filter(w => isText(w) && !mine.includes(w));
    if (more.length) out[k] = [...mine, ...new Set(more)];
  }
  if (isObj(b.maskMap)) {
    const mine = isObj(here.maskMap) ? here.maskMap : {}, more = Object.entries(b.maskMap).filter(([ph, v]) => isText(v) && !Object.prototype.hasOwnProperty.call(mine, ph));
    if (more.length) out.maskMap = Object.fromEntries([...Object.entries(mine), ...more]);
  }
  return out;
}
// What a restore does with each chat and each project of a backup ({ chats, projects, files }, as the page read it),
// given what is here: { chats, projects, kbIds (every file id of the projects here), deleting(id) (a delete of that chat
// waits here: core/sync.js), busy(id) (core/app.js chatBusy), newId() }. Nothing given is changed, and nothing here is
// removed or replaced: a chat comes in by its id, is brought up to date by the messages the backup has after those here,
// or comes back as a copy of its own. Gives { chats, projects }:
//   chats    { action: 'add', id, chat }: not here, by its id
//            { action: 'copy', id, why, chat }: a copy with an id of its own and ' (from backup)' after its title. why:
//              'deleting' (its delete waits here: on its id it would go with it), 'id' (an id the server and the file store do
//              not take), 'private' (a private chat here has its id), 'apart' (the chat here says other things, or it lost
//              messages here that the backup has: a deleted message never comes back into a chat)
//            { action: 'update', id, from, more, fields }: the chat here says what the backup says up to from; the backup's
//              further messages (more, with their versions) are appended, and fields (joinedFields) set; with projectId
//              when the chat is in no project here and the backup has it in a project this restore adds (more may be
//              empty then)
//            { action: 'same', id }: the chat here says it all (or more); or it is still shortened in this browser, and
//              what it lost is on the server; or a copy that an earlier restore of the backup made of it is here
//            { action: 'busy', id }: being answered or worked on now, it stays as it is
//   projects { action: 'add', id, project, files }, { action: 'files', id, files } (a project here gets the files it lacks),
//            { action: 'same', id, files: [] }. A file whose id is a file of a project here is left out.
export function planRestore(backup, here) {
  const chatsHere = new Map((here.chats || []).map(c => [c.id, c]));
  const projectsHere = new Set((here.projects || []).map(p => p.id));
  const copyOf = (b, why) => ({ action: 'copy', id: b.id, why, chat: { ...b, id: here.newId(), title: `${isText(b.title) && b.title ? b.title : 'Chat'} (from backup)` } });
  // A copy an earlier restore of this backup made: a chat here of another id, made at the same moment (a copy keeps the
  // createdAt of the chat it was made of, whatever it is called now), that says what the backup's chat says, or more. So
  // the same backup restored again brings that chat in no second time, neither as another copy nor on its own id once its
  // delete has reached the server. The chats here by createdAt, so that a large backup is not compared chat by chat.
  const byMade = new Map();
  for (const c of here.chats || []) {
    if (!isObj(c) || c.private || !Number.isFinite(c.createdAt)) continue;
    const list = byMade.get(c.createdAt);
    if (list) list.push(c); else byMade.set(c.createdAt, [c]);
  }
  const copied = b => {
    const like = Number.isFinite(b.createdAt) ? (byMade.get(b.createdAt) || []).filter(c => c.id !== b.id) : [];
    if (!like.length) return false;
    const theirs = (Array.isArray(b.messages) ? b.messages : []).map(seenOf);
    return like.some(c => startsWith((Array.isArray(c.messages) ? c.messages : []).map(seenOf), theirs));
  };
  // The projects this restore adds. The delete of a project took its chats out of it: a chat here in no project that the
  // backup has in one of them goes back in it. Not into a project that is here: a chat taken out of it stays out.
  const adding = new Set((backup.projects || []).map(p => p.id).filter(id => !projectsHere.has(id)));
  const chats = (backup.chats || []).map(b => {
    const h = chatsHere.get(b.id);
    if ((!h || h.private) && copied(b)) return { action: 'same', id: b.id };
    if (!h) return here.deleting(b.id) ? copyOf(b, 'deleting') : !isChatId(b.id) ? copyOf(b, 'id') : { action: 'add', id: b.id, chat: b };
    if (h.private) return copyOf(b, 'private');
    if (here.busy(b.id)) return { action: 'busy', id: b.id };
    if (h._slim) return { action: 'same', id: b.id };
    const theirs = (b.messages || []).map(seenOf), mine = (Array.isArray(h.messages) ? h.messages : []).map(seenOf);
    const into = !isText(h.projectId) && isText(b.projectId) && adding.has(b.projectId) ? { projectId: b.projectId } : null;
    if (startsWith(mine, theirs)) return into ? { action: 'update', id: b.id, from: mine.length, more: [], fields: into } : { action: 'same', id: b.id };
    if (!startsWith(theirs, mine) || (Array.isArray(h.cut) && h.cut.length)) return copied(b) ? { action: 'same', id: b.id } : copyOf(b, 'apart');
    return { action: 'update', id: b.id, from: mine.length, more: b.messages.slice(mine.length), fields: { ...joinedFields(h, b), ...into } };
  });
  const kbIds = here.kbIds instanceof Set ? here.kbIds : new Set(here.kbIds || []);
  const projects = (backup.projects || []).map(p => {
    const files = (backup.files || []).filter(f => f.projectId === p.id && !kbIds.has(f.id));
    if (!projectsHere.has(p.id)) return { action: 'add', id: p.id, project: { ...p, kb: [] }, files };
    return { action: files.length ? 'files' : 'same', id: p.id, files };
  });
  return { chats, projects };
}

// Whether a chat of the server's trash (was: the version a delete left there, opened) holds nothing that the chat here of
// its id does not: every field of it but updatedAt is the same here, and each of its messages is at its place here, whole
// (its versions, a Compare answer, the output of a run, the steps and sources included). A block of a file counts by its
// name alone, as the delete left it a reference and the restore may have made it one anew. A restore put the chat here
// back on that id; such an entry is then only a second way to a chat that is back (features/backup.js takes it from the
// trash). One that holds more (a message, a canvas typed or a title given after the backup was made) is the way back to
// what the backup lacks: false.
const asLeft = v => (Array.isArray(v) ? v.map(asLeft) : !isObj(v) ? v : isText(v.fileName) && v.fileName ? ['F', v.fileName]
  : Object.fromEntries(Object.keys(v).sort().map(k => [k, asLeft(v[k])])));
const sameLeft = (a, b) => JSON.stringify(asLeft(a)) === JSON.stringify(asLeft(b));
export function saysNoMore(was, here) {
  if (!isObj(was) || !isObj(here) || !isText(was.id) || was.id !== here.id || !Array.isArray(was.messages) || !Array.isArray(here.messages)) return false;
  return Object.keys(was).every(k => k === 'updatedAt' || k === 'messages' || sameLeft(was[k], here[k]))
    && was.messages.length <= here.messages.length && was.messages.every((m, i) => sameLeft(m, here.messages[i]));
}

/* ---- the settings of a backup, key by key ---- */
// Of each list at most this many items from one backup: settings.json may hold 8 MB, far more than a person sets. The
// facts of the memory stop at 300 in all, as features/memory.js keeps no more; the agents at 5, as features/council.js
// lets no more take part.
const LIST_MAX = 500, FACTS_MAX = 300, AGENTS_MAX = 5;
const listId = v => isText(v) && v.length >= 1 && v.length <= 64;
const ENV_ID = /^[A-Za-z0-9_-]{1,64}$/, LOOK_KEY = /^[A-Za-z][A-Za-z0-9]{0,31}$/, THEMES = new Set(['dark', 'light', 'system']);
const TEXTS = { name: 200, system: 100000, prices: 20000 };
// A fact as features/memory.js tells two apart: lower case, without accents, anything but letters and digits one space.
// So a fact the backup says in other words of case and space is the one here, as the memory itself would take it.
const factOf = t => String(t || '').toLowerCase().normalize('NFD').replace(/\p{M}/gu, '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
// The command word of a prompt as its editor makes it (features/prompts.js editPrompt), and the name of a connector as
// its editor does (features/connectors.js): a backup's names are written as those made here, and compared so.
const promptWord = n => n.replace(/^\//, '').trim().toLowerCase().replace(/\s+/g, '-');
const connectorName = n => n.toLowerCase().replace(/[^a-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '');
// A name that no environment has (taken: their names in lower case, which it adds to), as sandbox/envs.js freeEnvName
// makes one: 'Name', 'Name 2', 'Name 3'. Two environments of one name could not be told apart in a menu.
function freeName(name, taken) {
  let out = name.slice(0, 60);
  for (let n = 2; taken.has(out.toLowerCase()); n++) out = `${name.slice(0, 56)} ${n}`;
  taken.add(out.toLowerCase());
  return out;
}
const OVER = Symbol('over'), KEPT = Symbol('kept');
// A mark that turns the direction of the text after it (U+200E, U+200F, U+202A to U+202E, U+2066 to U+2069): in a name
// or an address of a backup it makes the summary show other words than those used, so such a one is not read. A word of
// a language written from right to left needs none of them.
const TURNS = /[\u200e\u200f\u202a-\u202e\u2066-\u2069]/;
const nameOk = (v, max) => textUpTo(v, max, 1) && !TURNS.test(v);
// What a restore adds to the settings S of a backup's settings.json (j, as it was parsed), key by key and never over what
// is set here: of each list the items whose id is not here (an item here stays as it is, in its place), of the name, the
// instructions for every chat, the prices and the address of the local model only what is empty here, the theme only
// while this device has the default (dark), of the look only what this device does not set, and the words to always hide
// that are not hidden yet. Every value is checked first: one of a wrong type is left out and counted (unread), and so is
// what did not fit (over). What could act by itself comes in so that it does not: a skill switched off, a connector off
// and without its token, an environment that asks before a command at least as often as is set for all environments
// (envOk, which features/backup.js makes of sandbox/envs.js importEnv and of what the editor of an environment checks:
// the environment to add, or null), an AI at an address that is here already not a second time, prices not while a
// monthly budget here is counted with them (a price of 0 would make it say nothing: pricesHeld). What settings.json may
// not hold is not read: no key, token or password, no lock, no switch of the privacy mask, of a mode or of the sandbox,
// no choice of model. newId: an id of its own for an environment whose id is none; chats: the ids of the chats here once
// the restore is done (a fact keeps the chat it came from only when that chat is one of them); now: the time of a fact
// that has none. S is not changed (applySettings changes it). Gives the plan: the items of each list, texts, theme, look,
// hide, kept (the names of the prompts, skills and agents here that the backup has otherwise: they stay as they are, and
// the summary says so, as every device makes the default ones itself and a backup's edited one would else seem here),
// agentsOut (the names of the agents that did not fit), agentsOn (Multi-agent is on here: an agent added takes part at
// once), pricesHeld, unread, over and todo (whether there is anything to add).
export function planSettings(j, S, { envOk = () => null, newId = () => String(Date.now()), chats = null, now = Date.now() } = {}) {
  const out = { memory: [], prompts: [], skills: [], connectors: [], agents: [], environments: [], services: [], texts: {}, theme: null, look: {}, hide: [], kept: [],
    agentsOut: [], agentsOn: false, pricesHeld: false, unread: 0, over: 0, todo: false };
  if (j === null || j === undefined) return out;
  if (!isObj(j)) { out.unread++; return out; }
  const objs = v => (Array.isArray(v) ? v.filter(isObj) : []);
  const keep = label => { if (!out.kept.includes(label)) out.kept.push(label); };
  // The items of the list k of the backup whose id is not in mine, each as read gives it: the item to add, null (it
  // cannot be read), false (what it is, is here already in another item), { [KEPT]: name } (one here is that item, and
  // the backup has it otherwise), or OVER (no room is left). otherwise(here, item): the name to say of an item here whose
  // id the backup's has, when the backup has it otherwise.
  const each = (k, mine, read, otherwise = () => '') => {
    const v = j[k];
    if (v === undefined) return;
    if (!Array.isArray(v)) { out.unread++; return; }
    const byId = new Map(mine.filter(x => isText(x.id)).map(x => [x.id, x])), ids = new Set(byId.keys());
    out.over += Math.max(0, v.length - LIST_MAX);
    for (const item of v.slice(0, LIST_MAX)) {
      if (!isObj(item) || !listId(item.id)) { out.unread++; continue; }
      if (ids.has(item.id)) { const label = byId.has(item.id) && otherwise(byId.get(item.id), item); if (label) keep(label); continue; }
      const x = read(item);
      if (x === null) out.unread++;
      else if (x === OVER) out.over++;
      else if (isObj(x) && KEPT in x) keep(x[KEPT]);
      else if (x !== false) { ids.add(item.id); out[k].push(x); }
    }
  };
  const facts = objs(isObj(S.memory) ? S.memory.items : []), said = new Set(facts.map(x => factOf(x.text)));
  each('memory', facts, x => {
    if (!textUpTo(x.text, 2000, 1) || !factOf(x.text)) return null;
    if (said.has(factOf(x.text))) return false;
    if (facts.length + out.memory.length >= FACTS_MAX) return OVER;
    said.add(factOf(x.text));
    return { id: x.id, text: x.text, at: Number.isFinite(x.at) ? x.at : now, ...(isChatId(x.chat) && chats instanceof Set && chats.has(x.chat) ? { chat: x.chat } : {}) };
  });
  // A prompt whose command word is taken here is that prompt: with another text the one here stays, and is named.
  const prompts = objs(S.prompts), words = new Set(prompts.map(p => p.name)), promptHere = new Map(prompts.map(p => [p.name, p]));
  const promptOf = x => {
    const name = isText(x.name) && !TURNS.test(x.name) ? promptWord(x.name) : '';
    return name && name.length <= 200 && textUpTo(x.text, 100000, 1) ? name : '';
  };
  each('prompts', prompts, x => {
    const name = promptOf(x);
    if (!name) return null;
    if (words.has(name)) return promptHere.has(name) && promptHere.get(name).text !== x.text ? { [KEPT]: '/' + name } : false;
    words.add(name);
    return { id: x.id, name, text: x.text };
  }, (h, x) => { const name = promptOf(x); return name && (name !== h.name || x.text !== h.text) ? '/' + h.name : ''; });
  const skillOf = x => (nameOk(x.name, 200) && x.name.trim() && textUpTo(x.instructions, 100000, 1) && x.instructions.trim()
    ? { id: x.id, name: x.name, instructions: x.instructions, on: false } : null);
  each('skills', objs(S.skills), skillOf,
    (h, x) => { const k = skillOf(x); return k && (k.name !== h.name || k.instructions !== h.instructions) ? quoted(String(h.name || '')) : ''; });
  const connectors = objs(S.connectors), names = new Set(connectors.map(c => c.name));
  each('connectors', connectors, x => {
    const name = isText(x.name) && !TURNS.test(x.name) ? connectorName(x.name) : '';
    if (!name || name.length > 100 || !textUpTo(x.url, 2000) || !/^https:\/\/\S+$/i.test(x.url) || TURNS.test(x.url)) return null;
    if (names.has(name)) return false;
    names.add(name);
    return { id: x.id, name, url: x.url, on: false };
  });
  // Every device makes the default agents with ids of its own: one of the backup with the name of an agent here is that
  // agent. With another role the one here stays, and is named, so that no second agent of that name takes part.
  const agents = objs(isObj(S.council) ? S.council.agents : []), roles = new Set(agents.map(a => `${a.name}\n${a.role}`)), agentHere = new Map(agents.map(a => [a.name, a]));
  out.agentsOn = isObj(S.council) && S.council.on === true;
  const agentOk = x => nameOk(x.name, 200) && textUpTo(x.role, 100000, 1) && (x.model === undefined || textUpTo(x.model, 200));
  each('agents', agents, x => {
    if (!agentOk(x)) return null;
    if (agentHere.has(x.name)) return agentHere.get(x.name).role !== x.role ? { [KEPT]: quoted(x.name) } : false;
    if (roles.has(`${x.name}\n${x.role}`)) return false;
    // Named (agentsOut), not only counted: the person can tell which of their agents stayed out, and make room for one.
    if (agents.length + out.agents.length >= AGENTS_MAX) { if (!out.agentsOut.includes(quoted(x.name))) out.agentsOut.push(quoted(x.name)); return false; }
    roles.add(`${x.name}\n${x.role}`);
    return { id: x.id, name: x.name, role: x.role, model: x.model || '' };
  }, (h, x) => (agentOk(x) && (x.name !== h.name || x.role !== h.role) ? quoted(String(h.name || '')) : ''));
  // An environment keeps its id, which the computers of the chats of the backup name; one that is none, or taken by one
  // added in this restore, gets one of its own, as the editor's Duplicate makes one. So does one called 'default': under
  // that id the sandbox secrets given to the default environment go to a command, here and on the server
  // (sandbox/envs.js DEFAULT_ENV), and no environment of one's own is ever made with it.
  const envs = objs(isObj(S.sandbox) ? S.sandbox.envs : []), envIds = new Set(['default', ...envs.map(e => e.id)]), envNames = new Set(envs.map(e => String(e.name || 'Environment').toLowerCase()));
  each('environments', envs, x => {
    if (isText(x.name) && TURNS.test(x.name)) return null;
    const e = envOk(x);
    if (!isObj(e) || (isText(e.name) && TURNS.test(e.name))) return null;
    let id = ENV_ID.test(x.id) ? x.id : '';
    while (!id || envIds.has(id)) id = 'e' + newId();
    envIds.add(id);
    return { ...e, id, name: freeName(isText(e.name) && e.name.trim() ? e.name.trim() : 'Environment', envNames) };
  });
  const services = objs(S.services), bases = new Set(services.map(s => s.base));
  each('services', services, x => {
    if (!OWN_ID.test(x.id) || !isText(x.base) || addressOf(x.base) !== x.base || (x.name !== undefined && (!isText(x.name) || TURNS.test(x.name)))) return null;
    if (bases.has(x.base)) return false;
    bases.add(x.base);
    return { id: x.id, name: (x.name || '').trim().slice(0, 60), base: x.base };
  });
  if (j.hide !== undefined) {
    if (!Array.isArray(j.hide)) out.unread++;
    else {
      const hidden = new Set((isObj(S.mask) && Array.isArray(S.mask.words) ? S.mask.words : []).filter(isText).map(w => w.toLowerCase()));
      out.over += Math.max(0, j.hide.length - LIST_MAX);
      for (const w of j.hide.slice(0, LIST_MAX)) {
        if (!isText(w) || w.trim().length < 2 || w.length > 200) { out.unread++; continue; }
        if (hidden.has(w.toLowerCase())) continue;
        hidden.add(w.toLowerCase()); out.hide.push(w);
      }
    }
  }
  // A monthly budget here is counted with the prices (features/costs.js overBudget): prices from a backup would change
  // when Send asks, so they come only where no budget is set.
  const budget = isObj(S.spend) && Number(S.spend.budget) > 0;
  for (const [k, max] of Object.entries(TEXTS)) {
    if (j[k] === undefined) continue;
    if (!isText(j[k]) || j[k].length > max) { out.unread++; continue; }
    if (!j[k].trim() || (isText(S[k]) && S[k].trim())) continue;
    if (k === 'prices' && budget) out.pricesHeld = true; else out.texts[k] = j[k];
  }
  // The local model only at an address as Sleutel writes one (core/providers.js addressOf: no name or password in it).
  if (j.localUrl !== undefined) {
    if (!textUpTo(j.localUrl, 2000) || !/^https?:\/\//i.test(j.localUrl) || addressOf(j.localUrl) !== j.localUrl) out.unread++;
    else if (!(isText(S.localUrl) && S.localUrl.trim())) out.texts.localUrl = j.localUrl;
  }
  if (j.theme !== undefined) {
    if (!THEMES.has(j.theme)) out.unread++;
    else if ((S.theme || 'dark') === 'dark' && j.theme !== 'dark') out.theme = j.theme;
  }
  if (j.look !== undefined) {
    if (!isObj(j.look)) out.unread++;
    else {
      const mine = isObj(S.look) ? S.look : {};
      for (const [k, v] of Object.entries(j.look).slice(0, LIST_MAX)) {
        if (!LOOK_KEY.test(k) || !((isText(v) && v.length <= 20) || Number.isFinite(v) || typeof v === 'boolean')) { out.unread++; continue; }
        if (!Object.prototype.hasOwnProperty.call(mine, k)) out.look[k] = v;
      }
    }
  }
  out.todo = todoOf(out);
  return out;
}
// Whether a plan of planSettings has anything to add.
const todoOf = p => ['memory', 'prompts', 'skills', 'connectors', 'agents', 'environments', 'services', 'hide'].some(k => p[k].length)
  || Object.keys(p.texts).length > 0 || !!p.theme || Object.keys(p.look).length > 0;
// A plan of planSettings (p) in two plans of its shape: addresses, the addresses it brings (the AIs added by their
// address, the model on your own computer), and settings, all the rest. Once here, an address is asked for its models
// and gets messages and keys, on this device and, through the server, on every other device of the account; nothing
// vouches for one from a file, whatever account it says it is of. So the addresses come in only when they are ticked on
// their own (summaryOf, never at first), and then as an address typed here: no device holds one the person did not
// choose. p is not changed.
export function splitAddresses(p) {
  const { localUrl, ...texts } = p.texts;
  const settings = { ...p, services: [], texts };
  const addresses = { ...planSettings(null, {}), services: p.services, texts: localUrl ? { localUrl } : {} };
  return { settings: { ...settings, todo: todoOf(settings) }, addresses: { ...addresses, todo: todoOf(addresses) } };
}
// The plan of planSettings put into the settings S: each item added after those of its list, each text and the theme set,
// the look joined. Gives the keys of S that changed (for core/events.js 'settings-replaced').
export function applySettings(p, S) {
  const keys = new Set();
  const add = (owner, k, items, key) => {
    if (!items.length) return;
    if (!Array.isArray(owner[k])) owner[k] = [];
    owner[k].push(...items.map(copy));
    keys.add(key);
  };
  if (p.memory.length && !isObj(S.memory)) S.memory = { on: true, items: [] };
  if (p.agents.length && !isObj(S.council)) S.council = { on: false, rounds: 2 };
  if (p.environments.length && !isObj(S.sandbox)) S.sandbox = { on: false, internet: true };
  if (p.hide.length && !isObj(S.mask)) S.mask = { on: false, words: [], detect: true };
  add(S.memory, 'items', p.memory, 'memory');
  add(S, 'prompts', p.prompts, 'prompts');
  add(S, 'skills', p.skills, 'skills');
  add(S, 'connectors', p.connectors, 'connectors');
  add(S.council, 'agents', p.agents, 'council');
  add(S.sandbox, 'envs', p.environments, 'sandbox');
  add(S, 'services', p.services, 'services');
  add(S.mask, 'words', p.hide, 'mask');
  for (const [k, v] of Object.entries(p.texts)) { S[k] = v; keys.add(k); }
  if (p.theme) { S.theme = p.theme; keys.add('theme'); }
  if (Object.keys(p.look).length) { if (isObj(S.look)) Object.assign(S.look, p.look); else S.look = { ...p.look }; keys.add('look'); }
  return [...keys];
}

/* ---- the scheduled tasks of a backup ---- */
// The server keeps at most this many tasks of an account (api/lib/tasks.js PUT /tasks).
export const TASKS_MAX = 30;
const TASK_ID = /^[A-Za-z0-9_-]{4,64}$/;
// A task of a backup's tasks.json as the server takes it (api/lib/tasks.js PUT /tasks), switched off: what it ran and
// when it runs next are the server's and stay out. It keeps its chat only when that chat is here once the restore is done
// (chats): else its first run makes a chat of its own, as a new task's does. null when it cannot be read.
function taskOf(t, chats) {
  if (!isObj(t) || !isText(t.id) || !TASK_ID.test(t.id) || !isText(t.title) || !t.title.trim() || !isText(t.prompt) || !t.prompt.trim()) return null;
  if (['time', 'repeat', 'tz', 'provider', 'model'].some(k => t[k] !== undefined && !isText(t[k]))) return null;
  if (t.days !== undefined && !(Array.isArray(t.days) && t.days.every(d => Number.isInteger(d) && d >= 1 && d <= 7))) return null;
  if (t.web !== undefined && typeof t.web !== 'boolean') return null;
  const x = { id: t.id, title: t.title.slice(0, 80), prompt: t.prompt.slice(0, 20000), time: t.time, repeat: t.repeat, days: [...new Set(t.days || [])], tz: t.tz, provider: t.provider,
    model: isText(t.model) ? t.model.slice(0, 120) : undefined, web: t.web !== false, enabled: false, ...(isChatId(t.chatId) && chats instanceof Set && chats.has(t.chatId) ? { chatId: t.chatId } : {}) };
  return Object.fromEntries(Object.entries(x).filter(([, v]) => v !== undefined));
}
// Which tasks of a backup's tasks.json (j) a restore adds to those on the server (here): those whose id is not there,
// switched off (a task runs on its own, on the server: it is switched on by the person, in Settings › Scheduled tasks), as
// many as the server keeps. chats: see taskOf. Gives { add, same, over, unread }.
export function planTasks(j, here, { chats = null } = {}) {
  const out = { add: [], same: 0, over: 0, unread: 0 };
  if (j === null || j === undefined) return out;
  if (!isObj(j) || !Array.isArray(j.tasks)) { out.unread++; return out; }
  const ids = new Set((Array.isArray(here) ? here : []).filter(isObj).map(t => t.id)), room = Math.max(0, TASKS_MAX - ids.size), seen = new Set();
  for (const t of j.tasks) {
    const x = taskOf(t, chats);
    if (!x) { out.unread++; continue; }
    if (seen.has(x.id)) continue;
    seen.add(x.id);
    if (ids.has(x.id)) out.same++;
    else if (out.add.length >= room) out.over++;
    else out.add.push(x);
  }
  return out;
}

/* ---- keys and passwords, sealed with a passphrase of the backup's own ---- */
// The keys and the saved passwords never go into a backup readable, only sealed (core/seal.js: a key made of the
// passphrase by PBKDF2, AES-GCM) with a passphrase typed for that backup: not the one of encryption, which may change
// after the backup was made, and which a backup opened where this account is not would not have. seal.js makes its key
// with 310,000 rounds of SHA-256, so a part that names another way or other numbers was not made by Sleutel: it is not
// opened, and no key is made of the passphrase for it.
const KDF = 'PBKDF2-SHA256', ROUNDS = 310000;
const B64 = /^[A-Za-z0-9+/]+={0,2}$/;
const bytesOk = (t, n) => { if (!isText(t) || t.length !== 4 * Math.ceil(n / 3) || !B64.test(t)) return false; try { return unb64(t).length === n; } catch { return false; } };
export const isSealed = j => isObj(j) && j.v === 1 && j.kdf === KDF && j.iterations === ROUNDS && bytesOk(j.salt, 16) && bytesOk(j.iv, 12)
  && isText(j.data) && j.data.length > 0 && j.data.length % 4 === 0 && B64.test(j.data);
// A key or a token as a header can carry it: text without a line break or another control character.
const secretText = v => isText(v) && v.trim() !== '' && v.length <= 8000 && !/[\u0000-\u001f\u007f]/.test(v);
// A saved item as core/passwords.js keeps one (id, kind, the text fields it has, updatedAt), else null.
const ITEM_KINDS = new Set(['login', 'note', 'secret']), ITEM_FIELDS = ['name', 'url', 'user', 'pass', 'note', 'totp', 'env'], ITEMS_MAX = 20000;
function itemOf(x) {
  if (!isObj(x) || !isText(x.id) || !x.id || x.id.length > 200 || !ITEM_KINDS.has(x.kind)) return null;
  const out = { id: x.id, kind: x.kind };
  for (const f of ITEM_FIELDS) {
    if (x[f] === undefined) continue;
    if (!isText(x[f]) || x[f].length > 100000) return null;
    if (x[f]) out[f] = x[f];
  }
  if (Number.isFinite(x.updatedAt)) out.updatedAt = x.updatedAt;
  return out;
}
// What a sealed part held once it is opened, in the shapes Sleutel keeps: { keys, localKey, tokens, saved (the saved items),
// unread }.
// fromEntries: a name such as __proto__ stays a name. unread counts what is none of them.
function secretsOf(v) {
  const out = { keys: {}, localKey: '', tokens: {}, saved: [], unread: 0 };
  const pairs = o => {
    if (o === undefined) return {};
    if (!isObj(o)) { out.unread++; return {}; }
    const ok = Object.entries(o).filter(([k, x]) => k.length <= 64 && secretText(x));
    out.unread += Object.keys(o).length - ok.length;
    return Object.fromEntries(ok);
  };
  out.keys = pairs(v.keys); out.tokens = pairs(v.tokens);
  if (v.localKey !== undefined && v.localKey !== '') { if (secretText(v.localKey)) out.localKey = v.localKey; else out.unread++; }
  if (v.saved !== undefined) {
    if (!Array.isArray(v.saved)) out.unread++;
    else {
      out.unread += Math.max(0, v.saved.length - ITEMS_MAX);
      for (const x of v.saved.slice(0, ITEMS_MAX)) { const item = itemOf(x); if (item) out.saved.push(item); else out.unread++; }
    }
  }
  return out;
}
// secrets.sealed.json of Download everything: the keys of the AI services, the key of the local model, the token of each
// connector (by its id) and the saved items (items: core/passwords.js listItems, which has none without encryption),
// sealed with a key made of pass and a salt of its own. Gives { part, counts: { keys, saved } }: the manifest says how
// many, never what. S is not changed. (Named saved, not passwords: only core/passwords.js and the modules it names call
// the store of the saved passwords so, test/unit/vault-safety.test.js.)
export async function secretsPart(S, items, pass) {
  const keys = Object.fromEntries(Object.entries(isObj(S.keys) ? S.keys : {}).filter(([, v]) => isText(v) && v));
  const localKey = isText(S.localKey) ? S.localKey : '';
  const tokens = Object.fromEntries((Array.isArray(S.connectors) ? S.connectors : []).filter(c => isObj(c) && isText(c.id) && isText(c.token) && c.token).map(c => [c.id, c.token]));
  const saved = (Array.isArray(items) ? items : []).filter(isObj).map(copy);
  const salt = b64(crypto.getRandomValues(new Uint8Array(16)));
  const { iv, data } = await seal({ keys, localKey, tokens, saved }, await deriveKey(pass, salt));
  return { part: { v: 1, kdf: KDF, iterations: ROUNDS, salt, iv, data },
    counts: { keys: Object.keys(keys).length + (localKey ? 1 : 0) + Object.keys(tokens).length, saved: saved.length } };
}
// The sealed part of a backup (j, as it was parsed) opened with the passphrase as it was typed: what it holds, as
// secretsOf gives it. Throws an error with why 'unreadable' (not a part Sleutel makes: checked before any key is made)
// or 'wrong' (the passphrase does not open it), its message in the words of the summary.
const refusal = (why, message) => Object.assign(new Error(message), { why });
export async function openSecrets(j, pass) {
  if (!isSealed(j)) throw refusal('unreadable', WHY.secretsUnreadable);
  let v;
  try { v = await unseal({ iv: j.iv, data: j.data }, await deriveKey(String(pass), j.salt)); } catch { throw refusal('wrong', WHY.secretsWrong); }
  if (!isObj(v)) throw refusal('unreadable', WHY.secretsUnreadable);
  return secretsOf(v);
}
// What a restore puts in of the opened part (o: openSecrets'), given what is here: { keys, localKey, connectors (those
// here once the settings of the backup came), services (the AIs added by their address), items (the saved items here,
// or null when none can be kept: without encryption), from (the backup's settings.json, which names the address of each
// of its connectors and AIs) }. Never over what is here: a key only for a service that has none here (built in, or an AI
// added by its address that is here), the key of the local model only where it is empty and the local address here is
// the one the backup names (localUrl here; both empty counts as the same), a token only for a connector
// here that has none, a saved item only when its id is not here and it is not the same as one here (every field but the
// id and the time; it gets an id of its own from core/passwords.js), and a sandbox secret not where one of its name here
// goes to the same environment (sandbox/envs.js runEnv gives a command the later one of a name: the backup's would take
// the place of the one here). Nothing given is changed. Gives { keys, localKey, tokens, saved, names (of what gets a
// key, for the result), same, clash (sandbox secrets left out so), out (saved items that cannot be kept here), nowhere
// (keys and tokens of what is not here), unread, todo }.
const SAME_AS = ['kind', 'name', 'url', 'user', 'pass', 'note', 'totp', 'env'];
const sameKey = x => JSON.stringify(SAME_AS.map(f => String(x[f] ?? '')));
const ALL_ENVS = '*';                                  // a sandbox secret given to every environment (core/passwords.js)
export function planSecrets(o, here) {
  const out = { keys: {}, localKey: '', tokens: {}, saved: [], names: [], same: 0, clash: 0, out: 0, nowhere: 0, unread: 0, todo: false };
  if (!isObj(o)) return out;
  out.unread = Number.isSafeInteger(o.unread) ? o.unread : 0;
  const own = (obj, k) => Object.prototype.hasOwnProperty.call(obj, k), set = v => isText(v) && v !== '', objs = v => (Array.isArray(v) ? v.filter(isObj) : []);
  const keysHere = isObj(here.keys) ? here.keys : {}, services = objs(here.services), connectors = objs(here.connectors), keys = new Map(), tokens = new Map();
  // Where the key of an AI of the backup goes: to the AI here at the address the backup names for it, of its id or added
  // here again under an id of its own; a token: to the connector here of the name and the address the backup names for
  // it. Never to one of the same id at another address, which would send it to another server. A backup without its
  // settings names no address: the ids decide.
  const from = isObj(here.from) ? here.from : null;
  const bases = new Map(objs(from && from.services).filter(x => isText(x.id) && isText(x.base)).map(x => [x.id, x.base]));
  const links = new Map(objs(from && from.connectors).filter(x => isText(x.id) && isText(x.name) && isText(x.url)).map(x => [x.id, { name: connectorName(x.name), url: x.url }]));
  const serviceOf = p => {
    if (!from) return services.find(x => x.id === p) || null;
    const base = bases.get(p);
    return base === undefined ? null : services.find(x => x.id === p && x.base === base) || services.find(x => x.base === base) || null;
  };
  const connectorOf = id => {
    if (!from) return connectors.find(x => x.id === id) || null;
    const c = links.get(id);
    return !c ? null : connectors.find(x => x.id === id && x.url === c.url) || connectors.find(x => x.name === c.name && x.url === c.url) || null;
  };
  for (const [p, key] of Object.entries(isObj(o.keys) ? o.keys : {})) {
    const builtIn = own(PROVIDERS, p) && !PROVIDERS[p].own && !PROVIDERS[p].onDevice, added = !builtIn && OWN_ID.test(p) ? serviceOf(p) : null;
    if (!secretText(key) || (!builtIn && !OWN_ID.test(p))) { out.unread++; continue; }
    if (!builtIn && !added) { out.nowhere++; continue; }
    const to = builtIn ? p : added.id;
    if ((own(keysHere, to) && set(keysHere[to])) || keys.has(to)) continue;
    keys.set(to, key);
    out.names.push(builtIn ? PROVIDERS[p].name : String(added.name || '').trim().slice(0, 60) || hostOf(added.base));
  }
  // The key of the local model goes, as a key of an AI does, only to the address it was saved for: one whose address
  // did not come (AI addresses not ticked) or differs here counts as for a service that is not here.
  const localFor = from && isText(from.localUrl) ? from.localUrl : '', localHere = isText(here.localUrl) ? here.localUrl : '';
  if (o.localKey !== undefined && o.localKey !== '') {
    if (!secretText(o.localKey)) out.unread++;
    else if (from && localFor !== localHere) out.nowhere++;
    else if (!set(here.localKey)) { out.localKey = o.localKey; out.names.push('the model on your own computer'); }
  }
  for (const [id, token] of Object.entries(isObj(o.tokens) ? o.tokens : {})) {
    const c = secretText(token) ? connectorOf(id) : null;
    if (!secretText(token)) out.unread++;
    else if (!c) out.nowhere++;
    else if (!set(c.token) && !tokens.has(c.id)) { tokens.set(c.id, token); out.names.push(`the connector ${quoted(String(c.name || c.id))}`); }
  }
  out.keys = Object.fromEntries(keys); out.tokens = Object.fromEntries(tokens);
  const itemsHere = Array.isArray(here.items) ? here.items.filter(isObj) : null;
  const ids = new Set((itemsHere || []).map(x => x.id)), said = new Set((itemsHere || []).map(sameKey));
  // Only the secrets here count: two of one name in the backup were so on the device it was made on.
  const given = (itemsHere || []).filter(x => x.kind === 'secret' && isText(x.name) && x.name);
  const clashes = x => given.some(h => h.name === x.name && (h.env === x.env || h.env === ALL_ENVS || x.env === ALL_ENVS));
  for (const x of Array.isArray(o.saved) ? o.saved : []) {
    const item = itemOf(x);
    if (!item) { out.unread++; continue; }
    if (!itemsHere) { out.out++; continue; }
    if (ids.has(item.id) || said.has(sameKey(item))) { out.same++; continue; }
    if (item.kind === 'secret' && item.name && clashes(item)) { out.clash++; continue; }
    said.add(sameKey(item));
    const { id: _id, updatedAt: _at, ...kept } = item;
    out.saved.push(kept);
  }
  out.todo = keys.size > 0 || !!out.localKey || tokens.size > 0 || out.saved.length > 0;
  return out;
}
// Whether the opened part (o: openSecrets') holds no more than the manifest's counts say, which the summary showed
// before the passphrase was typed (secretsGroup): anyone can write those numbers, and a part that holds more keys or
// saved items than they say is not the one the person chose to restore. Fewer is what could not be read. Without either
// number the summary named keys and passwords as such; with one, the other is none.
export function holdsAsSaid(o, counts) {
  const c = isObj(counts) ? counts : {}, k = isSize(c.keys) ? c.keys : null, s = isSize(c.saved) ? c.saved : null;
  if (k === null && s === null) return true;
  const keys = Object.keys(isObj(o.keys) ? o.keys : {}).length + (o.localKey ? 1 : 0) + Object.keys(isObj(o.tokens) ? o.tokens : {}).length;
  return keys <= (k || 0) && (Array.isArray(o.saved) ? o.saved.length : 0) <= (s || 0);
}
// The keys, the key of the local model and the tokens of the plan (planSecrets') put into the settings S, each again only
// where S has none. The saved items are core/passwords.js's to keep (putItems). Gives the keys of S that changed.
export function applySecrets(p, S) {
  const changed = new Set(), set = v => isText(v) && v !== '';
  for (const [k, v] of Object.entries(p.keys || {})) {
    if (isObj(S.keys) && Object.prototype.hasOwnProperty.call(S.keys, k) && set(S.keys[k])) continue;
    if (!isObj(S.keys)) S.keys = {};
    S.keys[k] = v; changed.add('keys');
  }
  if (set(p.localKey) && !set(S.localKey)) { S.localKey = p.localKey; changed.add('localKey'); }
  for (const [id, t] of Object.entries(p.tokens || {})) {
    const c = (Array.isArray(S.connectors) ? S.connectors : []).find(x => isObj(x) && x.id === id);
    if (c && !set(c.token)) { c.token = t; changed.add('connectors'); }
  }
  return [...changed];
}

/* ---- what the summary and the result say ---- */
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const two = n => String(n).padStart(2, '0');
// When a backup was made, in the words of the summary: '26 December 2026 at 14:05', in the time of this device.
export function madeWords(ms) { const d = new Date(ms); return `${d.getDate()} ${MONTHS[d.getMonth()]} ${d.getFullYear()} at ${two(d.getHours())}:${two(d.getMinutes())}`; }
const copies = (n, why) => {
  const one = n === 1;
  if (why === 'deleting') return `${n} ${one ? 'comes back as a copy, as its delete has' : 'come back as copies, as their delete has'} not reached the server yet.`;
  if (why === 'apart') return `${n} ${one ? 'comes back as a copy, as it went apart from the chat here' : 'come back as copies, as they went apart from the chats here'}.`;
  return `${n} ${one ? 'comes back as a copy under an id of its own' : 'come back as copies under ids of their own'}.`;
};
// Names in a sentence, every one of them: 'a', 'a and b', 'a, b and c'. What a backup adds that could act by itself is
// named in full, so that a planted one cannot hide behind 'and 2 more'.
const every = list => (list.length > 1 ? `${list.slice(0, -1).join(', ')} and ${list[list.length - 1]}` : list.join(''));
const quoted = s => `“${s}”`;
const hostOf = base => { try { return new URL(base).host; } catch { return base; } };
const ASKS = { '': 'before commands as you set for all environments', risky: 'before risky commands', always: 'before every command' };
const THEME_WORDS = { light: 'light theme', system: 'the theme of your device' };
const NETS = { none: 'no network', limited: 'a limited network', open: 'the open internet' };
// What an environment of a backup reaches and runs, said with its name: its network (the hosts of a limited one), and
// whether it has a setup script, a start script or variables. A setup script runs with the sandbox secrets given to
// every environment, and a chat of the backup can name the environment as its computer: the summary says so, and shows
// the scripts and the variables in full in a fold (scriptsOf).
function reachOf(e) {
  const vars = isObj(e.vars) ? Object.keys(e.vars).length : 0, hosts = [...(e.registries ? ['the package registries'] : []), ...(Array.isArray(e.hosts) ? e.hosts.filter(isText) : [])];
  const net = e.net === 'limited' && hosts.length ? `${NETS.limited} (${every(hosts)})` : NETS[e.net] || NETS.none;
  return every([net, e.setup ? 'a setup script' : '', e.start ? 'a start script' : '', vars ? count(vars, 'variable') : ''].filter(Boolean));
}
function scriptsOf(e) {
  const lines = [...(e.setup ? ['Setup script:', e.setup] : []), ...(e.start ? ['Start script:', e.start] : []),
    ...(isObj(e.vars) ? Object.entries(e.vars).map(([k, v]) => `Variable ${k}: ${String(v)}`) : [])];
  return lines.length ? [{ fold: `What ${quoted(e.name)} runs and sets`, lines }] : [];
}
// What of the settings of a backup stays out, and why, said also when nothing else comes (summaryOf's nothing).
const asideOf = p => [...(p.pricesHeld ? ['Your prices: not from the backup, as your monthly budget here is counted with them.'] : []),
  ...(p.kept && p.kept.length ? [`Kept as they are here, though the backup has them otherwise: ${namesOf(p.kept)}.`] : []),
  ...(p.agentsOut && p.agentsOut.length ? [`Agents: ${p.agentsOut.length} did not fit, as at most ${AGENTS_MAX} take part: ${every(p.agentsOut)}.`] : [])];
// The group of the settings (p: the settings of splitAddresses): a note of its own for each kind of setting, and what
// acts by itself in full: every fact of the memory (more than five in a fold), the role of every agent, the instructions
// for every chat, the prices, the address of every connector, what an environment reaches and runs, every name. more:
// the backup's addresses are to add, in a group of their own; then this group does not say the settings are here.
function settingsGroup(p, more = false) {
  const notes = [], n = list => list.length;
  if (n(p.memory)) {
    const facts = p.memory.map(x => quoted(x.text));
    notes.push(`Memory: ${count(n(facts), 'fact')} to add:`, ...(n(facts) > 5 ? [{ fold: `The ${n(facts)} facts to add`, lines: facts }] : facts));
  }
  if (n(p.prompts)) notes.push(`Prompts: ${n(p.prompts)} to add: ${every(p.prompts.map(x => '/' + x.name))}.`);
  if (n(p.skills)) notes.push(`Skills: ${n(p.skills)} to add, switched off: ${every(p.skills.map(x => quoted(x.name)))}.`);
  if (n(p.connectors)) notes.push(`Connectors: ${n(p.connectors)} to add, switched off until you give ${n(p.connectors) === 1 ? 'its access token' : 'their access tokens'}: ${every(p.connectors.map(x => `${quoted(x.name)} (${x.url})`))}.`);
  // An agent's role is what it is told in every reply while Multi-agent is on; when it is on here, from the next message.
  if (n(p.agents)) {
    const one = n(p.agents) === 1, who = p.agentsOn ? `${one ? 'takes' : 'take'} part from your next message, as Multi-agent is on here` : `${one ? 'takes' : 'take'} part only when Multi-agent is on`;
    notes.push(`Agents: ${n(p.agents)} to add, who ${who}: ${every(p.agents.map(x => quoted(x.name)))}.`, ...p.agents.map(x => `${quoted(x.name)}: ${x.role}`));
  }
  if (n(p.environments)) {
    notes.push(`Environments: ${n(p.environments)} to add: ${p.environments.map(e => `${quoted(e.name)} with ${reachOf(e)}, which asks ${ASKS[e.approve] || ASKS['']}`).join('; ')}.`);
    notes.push(...p.environments.flatMap(scriptsOf));
  }
  if (p.texts.system) notes.push('Your instructions for every chat, from the backup as yours are empty here:', p.texts.system);
  if (p.texts.name) notes.push('Your name: from the backup, as it is empty here.');
  if (p.texts.prices) notes.push('Your prices: from the backup, as they are empty here:', p.texts.prices);
  if (p.theme || Object.keys(p.look).length) notes.push(`Appearance: from the backup${p.theme ? ` (${THEME_WORDS[p.theme]})` : ''}.`);
  if (n(p.hide)) notes.push(`Words to always hide: ${n(p.hide)} to add.`);
  const aside = asideOf(p);
  notes.push(...aside);
  // Nothing to add: 'here already' only when nothing of the backup stays out for another reason, or comes in its group.
  if (!p.todo && !more) notes.unshift(aside.length ? 'Settings: nothing of this backup to add.' : 'Settings: those of this backup are here already.');
  if (p.unread) notes.push(`${count(p.unread, 'setting')} Sleutel could not read ${p.unread === 1 ? 'is' : 'are'} left out.`);
  if (p.over) notes.push(`${count(p.over, 'setting')} did not fit and ${p.over === 1 ? 'is' : 'are'} left out.`);
  return { id: 'rsSettings', label: 'Settings', todo: p.todo, notes };
}
// The group of the addresses (p: the addresses of splitAddresses, when there are any to add): each in full, and what
// ticking them lets happen. Never ticked at first (NEVER).
function addressesGroup(p) {
  const n = p.services.length + (p.texts.localUrl ? 1 : 0), notes = [];
  if (p.services.length) notes.push(`AIs added by address: ${p.services.length} to add: ${every(p.services.map(s => `${quoted(s.name || hostOf(s.base))} at ${s.base}`))}.`);
  if (p.texts.localUrl) notes.push(`The model on your own computer: ${p.texts.localUrl}, from the backup as none is set here.`);
  notes.push(WHY.addresses(n));
  return { id: 'rsAddresses', label: 'AI addresses', todo: true, notes };
}
// The group of the scheduled tasks (t: planTasks', or { why: 'server' } without an account, { why: 'locked' } with
// encryption on), or null when the backup holds none.
function tasksGroup(t) {
  const group = (todo, lines) => ({ id: 'rsTasks', label: 'Scheduled tasks', todo, lines });
  if (t.why === 'server') return group(false, [WHY.tasksServer]);
  if (t.why === 'locked') return group(false, [WHY.tasksLocked]);
  const n = t.add.length, lines = [], same = `${t.same} ${t.same === 1 ? 'is' : 'are'} here already.`;
  if (!n && t.same) lines.push('Scheduled tasks: ' + same);
  if (n) lines.push(`${n} to add, switched off: switch ${n === 1 ? 'it' : 'them'} on in Settings › Scheduled tasks.`);
  if (t.over) lines.push(`${t.over} did not fit: the server keeps at most ${TASKS_MAX} scheduled tasks.`);
  if (n && t.same) lines.push(same);
  if (t.unread) lines.push(`${t.unread} Sleutel could not read ${t.unread === 1 ? 'is' : 'are'} left out.`);
  return lines.length ? group(n > 0, lines) : null;
}
// The group of the keys and passwords (s: { readable (isSealed), counts (the manifest's), canKeep (saved passwords can be
// kept here: encryption is on) }): what the sealed part holds, by number only, as nothing of it can be read before the
// passphrase opens it.
const HOLDS_NONE = 'Keys and passwords: this backup holds none.';
// addressesToo: the backup has AI addresses to add (their own group): their keys come only with them (planSecrets).
function secretsGroup({ readable, counts, canKeep }, addressesToo = false) {
  const group = (todo, lines) => ({ id: 'rsSecrets', label: 'Keys and passwords', todo, lines });
  if (!readable) return group(false, [WHY.secretsUnreadable]);
  const c = isObj(counts) ? counts : {}, keys = isSize(c.keys) ? c.keys : null, pw = isSize(c.saved) ? c.saved : null;
  if (keys === 0 && pw === 0) return group(false, [HOLDS_NONE]);
  const what = keys === null && pw === null ? 'keys and passwords' : [keys ? count(keys, 'key') : '', pw ? count(pw, 'saved password') : ''].filter(Boolean).join(' and ');
  const lines = [`The backup holds ${what}, encrypted.${keys !== 0 ? ' Keys go only where this device has none.' : ''}`];
  if (addressesToo && keys !== 0) lines.push('The key of an AI added by its address, or of the model on your own computer, comes only with its address, under AI addresses.');
  if (!canKeep && pw !== 0) {
    if (keys === 0) return group(false, [...lines, WHY.passwordsOff]);
    lines.push('Saved passwords need encryption, which is off here: only the keys come back.');
  }
  return group(true, lines);
}
// The groups a backup of another account (or one made without an account) starts with unticked: what they bring acts on
// every chat, or on its own on the server, and the fingerprint of an account proves nothing.
const UNSURE = ['rsSettings', 'rsTasks'];
// The groups that start unticked whatever the account: the keys and passwords need the passphrase of the backup, typed
// once they are ticked; the addresses get messages and keys once here, and nothing in a file vouches for them.
const NEVER = ['rsSecrets', 'rsAddresses'];
// The summary of a restore before anything changes (plan: planRestore's), as data the page draws: head, one group per
// kind of thing the backup holds ({ id, label, todo, lines } whose lines are one note, or for the settings { id, label,
// todo, notes }, each a note of its own or { fold, lines }; a group with nothing to do has no checkbox, and its lines say
// so), notes, whether there is anything to do at all, and the groups ticked at first (ticked). madeAt, mine: when the
// backup was made and whether with this account; skipped: what readChatsFile left out; left: the projects and files
// readProjects left out; missing: the names of the attached files the backup does not hold; room: a large backup without
// an account; settings: planSettings' plan, when the backup holds settings (its addresses are a group of their own,
// splitAddresses, and the group of the rest is left out when it has nothing to say); tasks: see tasksGroup, when it
// holds tasks; secrets: see secretsGroup, when it holds keys and passwords. nothing: what the page says when there is
// nothing to do.
export function summaryOf(plan, { madeAt, mine, skipped, left, missing = [], room = false, settings = null, tasks = null, secrets = null } = {}) {
  const by = (list, a, why) => list.filter(x => x.action === a && (why === undefined || x.why === why)).length;
  const groups = [], chats = plan.chats || [], projects = plan.projects || [];
  const leftChats = leftOutLine(skipped);
  if (chats.length || leftChats) {
    const add = by(chats, 'add') + by(chats, 'copy'), update = by(chats, 'update'), same = by(chats, 'same'), busy = by(chats, 'busy');
    const busyLine = busy ? [`${busy} ${busy === 1 ? 'is being answered now and stays as it is' : 'are being answered now and stay as they are'}.`] : [];
    const tail = [...busyLine, ...(leftChats ? [leftChats + '.'] : [])];
    if (add + update) {
      const why = ['deleting', 'apart'].map(w => [w, by(chats, 'copy', w)]).concat([['other', by(chats, 'copy') - by(chats, 'copy', 'deleting') - by(chats, 'copy', 'apart')]]);
      groups.push({ id: 'rsChats', label: 'Chats', todo: true, lines: [[add ? `${add} to add` : '', update ? `${update} to bring up to date` : '', same ? `${same} already here` : ''].filter(Boolean).join(', ') + '.',
        ...why.filter(([, n]) => n).map(([w, n]) => copies(n, w)), ...tail] });
    } else groups.push({ id: 'rsChats', label: 'Chats', todo: false, lines: [...(same ? [`Chats: ${same === 1 ? '1 is' : `${same} are`} here already.`] : []), ...tail] });
  }
  const leftProjects = isObj(left) && (left.projects || left.files)
    ? `${[left.projects ? count(left.projects, 'project') : '', left.files ? count(left.files, 'project file') : ''].filter(Boolean).join(' and ')} Sleutel could not read ${left.projects + left.files === 1 ? 'was' : 'were'} left out.` : '';
  if (projects.length || leftProjects) {
    const added = projects.filter(p => p.action === 'add'), more = projects.filter(p => p.action === 'files'), same = by(projects, 'same');
    const files = list => list.reduce((n, p) => n + p.files.length, 0);
    if (added.length + more.length) {
      const words = [added.length ? `${added.length} to add${files(added) ? `, with ${count(files(added), 'file')}` : ''}.` : '',
        more.length ? `${count(more.length, 'project')} here ${more.length === 1 ? 'gets' : 'get'} ${count(files(more), 'file')}.` : '', same ? `${same} already here.` : ''].filter(Boolean).join(' ');
      groups.push({ id: 'rsProjects', label: 'Projects', todo: true, lines: [words, ...(leftProjects ? [leftProjects] : [])] });
    } else groups.push({ id: 'rsProjects', label: 'Projects', todo: false, lines: [...(same ? [`Projects: ${same === 1 ? '1 is' : `${same} are`} here already.`] : []), ...(leftProjects ? [leftProjects] : [])] });
  }
  const split = settings && splitAddresses(settings), rest = split && split.settings, addressesToo = !!split && split.addresses.todo;
  if (split) {
    const mainGroup = settingsGroup(rest, addressesToo);
    if (mainGroup.todo || mainGroup.notes.length) groups.push(mainGroup);
    if (addressesToo) groups.push(addressesGroup(split.addresses));
  }
  const tg = tasks && tasksGroup(tasks);
  if (tg) groups.push(tg);
  const sg = secrets && secretsGroup(secrets, addressesToo);
  if (sg) groups.push(sg);
  const names = [...new Set(missing.filter(n => isText(n) && n))];
  const notes = [...(names.length ? [`${count(names.length, 'attached file')} ${names.length === 1 ? 'is' : 'are'} not in this backup: ${namesOf(names)}. ${names.length === 1 ? 'Its chat keeps its name.' : 'Their chats keep their names.'}`] : []),
    ...(room ? [WHY.room] : []), WHY.last];
  const unsure = !mine && groups.some(g => g.todo && UNSURE.includes(g.id));
  // With nothing to do, what the page says: what of the settings stays out and why, and why the keys and passwords do.
  const told = [...(rest && !rest.todo && !addressesToo ? asideOf(rest) : []), ...(sg && !sg.todo && sg.lines[0] !== HOLDS_NONE ? [sg.lines.join(' ')] : [])];
  return { head: `Backup made on ${madeWords(madeAt)} ${mine ? 'with this account' : 'with another account, or without one'}.${unsure ? ' ' + WHY.unsure : ''}`, groups, notes,
    todo: groups.some(g => g.todo), ticked: groups.filter(g => g.todo && !NEVER.includes(g.id) && (mine || !UNSURE.includes(g.id))).map(g => g.id),
    nothing: told.length ? `${told.join(' ')} Everything else in this backup is here already.` : WHY.nothing };
}
// The toast once a restore is done: what came in, the files that were not in the backup, those the server could not
// copy (a chat of another account refers to them, or the server has them no more), the project files that wait to go to
// the server, the scheduled tasks the server did not take, and of the keys and passwords: whose keys came (keys: their
// names, so that a key that came from a backup is seen), the saved passwords that came (saved), those that need
// encryption here (savedOut), the keys of services that are not here (keysNowhere), and the sandbox secrets left out as
// secrets of their names are here (secretsHere). addresses: how many addresses of AIs came. Never a value.
export function resultLine({ added = 0, updated = 0, projects = 0, projectFiles = 0, settings = false, addresses = 0, tasks = 0, lost = [], notCopied = [], kbHere = 0, tasksFailed = false,
  keys = [], saved = 0, savedOut = 0, keysNowhere = 0, secretsHere = 0 } = {}) {
  const parts = [added ? `${count(added, 'chat')} added` : '', updated ? `${updated} brought up to date` : '', projects ? count(projects, 'project') : '', projectFiles ? count(projectFiles, 'project file') : '',
    settings ? 'settings' : '', addresses ? count(addresses, 'AI address', 'AI addresses') : '', tasks ? `${count(tasks, 'scheduled task')} (switched off)` : '',
    keys.length ? `keys for ${every(keys)}` : '', saved ? count(saved, 'saved password') : ''].filter(Boolean);
  const gone = [...new Set(lost)], kept = [...new Set(notCopied)];
  // Nothing came in: 'everything is here' only when nothing was left out for another reason, said after it.
  const lines = [parts.length ? `Restored: ${parts.join(', ')}.` : tasksFailed || savedOut || keysNowhere || secretsHere ? '' : WHY.nothing,
    gone.length ? `${count(gone.length, 'file')} ${gone.length === 1 ? 'was' : 'were'} not in the backup: ${namesOf(gone)}.` : '',
    kept.length ? `${namesOf(kept)} could not be copied on the Sleutel server, so ${kept.length === 1 ? 'it' : 'they'} may not open.` : '',
    kbHere ? `${count(kbHere, 'project file')} ${kbHere === 1 ? 'is' : 'are'} only on this device for now: Sleutel sends ${kbHere === 1 ? 'it' : 'them'} to the server later.` : '',
    tasksFailed ? WHY.tasksFailed : '',
    savedOut ? `${WHY.passwordsOff}${keys.length ? ' The keys were restored.' : ''}` : '',
    keysNowhere ? (keysNowhere === 1 ? '1 key for a service that is not here was left out.' : `${keysNowhere} keys for services that are not here were left out.`) : '',
    secretsHere ? (secretsHere === 1 ? '1 sandbox secret of the backup was left out: one of its name is here already.'
      : `${secretsHere} sandbox secrets of the backup were left out: secrets of their names are here already.`) : ''];
  return lines.filter(Boolean).join(' ');
}
