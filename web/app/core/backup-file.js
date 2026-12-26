// The rules of a backup of everything (Settings › Data controls › Backup): the names and paths in its zip, its limits,
// what of a chat, of the settings and of the scheduled tasks goes in it, how a restore reads it and what it does, and the
// words it is all said in. Nothing here reads the settings or the page (what it needs is handed to it), so
// test/unit/backup-file.test.js checks it without a browser.
import { b64ToBytes, blockFrom, INLINE_MAX, isChatId, isStored, keyOf, kindOf, MAX_FILE, plainSize, referenceOf, sha256Hex, sizeTxt } from './stored-rules.js';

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
  later: 'This version restores chats and projects; the settings and scheduled tasks of this backup stay out.',
  last: 'Nothing changes until you choose Restore.',
  room: 'Without an account on a Sleutel server this browser keeps the attached files itself, and a large backup may not fit.',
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
// The summary of a restore before anything changes (plan: planRestore's), as data the page draws: head, one group per
// kind of thing the backup holds ({ id, label, todo, lines }: a group with nothing to do has no checkbox, and its lines
// say so), notes, and whether there is anything to do at all. madeAt, mine: when the backup was made and whether with
// this account; skipped: what readChatsFile left out; left: the projects and files readProjects left out; missing: the
// names of the attached files the backup does not hold; room: a large backup without an account; later: the backup
// holds settings or scheduled tasks, which this version leaves out.
export function summaryOf(plan, { madeAt, mine, skipped, left, missing = [], room = false, later = false } = {}) {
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
  const names = [...new Set(missing.filter(n => isText(n) && n))];
  const notes = [...(later ? [WHY.later] : []),
    ...(names.length ? [`${count(names.length, 'attached file')} ${names.length === 1 ? 'is' : 'are'} not in this backup: ${namesOf(names)}. ${names.length === 1 ? 'Its chat keeps its name.' : 'Their chats keep their names.'}`] : []),
    ...(room ? [WHY.room] : []), WHY.last];
  return { head: `Backup made on ${madeWords(madeAt)} ${mine ? 'with this account' : 'with another account, or without one'}.`, groups, notes, todo: groups.some(g => g.todo) };
}
// The toast once a restore is done: what came in, the files that were not in the backup, those the server could not
// copy (a chat of another account refers to them, or the server has them no more), and the project files that wait to
// go to the server.
export function resultLine({ added = 0, updated = 0, projects = 0, projectFiles = 0, lost = [], notCopied = [], kbHere = 0 } = {}) {
  const parts = [added ? `${count(added, 'chat')} added` : '', updated ? `${updated} brought up to date` : '', projects ? count(projects, 'project') : '', projectFiles ? count(projectFiles, 'project file') : ''].filter(Boolean);
  const gone = [...new Set(lost)], kept = [...new Set(notCopied)];
  const lines = [parts.length ? `Restored: ${parts.join(', ')}.` : WHY.nothing,
    gone.length ? `${count(gone.length, 'file')} ${gone.length === 1 ? 'was' : 'were'} not in the backup: ${namesOf(gone)}.` : '',
    kept.length ? `${namesOf(kept)} could not be copied on the Sleutel server, so ${kept.length === 1 ? 'it' : 'they'} may not open.` : '',
    kbHere ? `${count(kbHere, 'project file')} ${kbHere === 1 ? 'is' : 'are'} only on this device for now: Sleutel sends ${kbHere === 1 ? 'it' : 'them'} to the server later.` : ''];
  return lines.filter(Boolean).join(' ');
}
