// The rules of a backup of everything (Settings › Data controls › Backup): the names and paths in its zip, its limits,
// what of a chat, of the settings and of the scheduled tasks goes in it, and the words it is said in. Nothing here reads
// the settings or the page (what it needs is handed to it), so test/unit/backup-file.test.js checks it without a browser.
import { b64ToBytes, isStored, keyOf, kindOf, MAX_FILE, plainSize, sha256Hex, sizeTxt } from './stored-rules.js';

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
async function mapBlocks(chat, fn) {
  const list = async content => { let changed = false; const out = []; for (const b of content) { const x = await fn(b); if (x !== b) changed = true; out.push(x); } return changed ? out : content; };
  const msg = async m => { if (!isObj(m) || !Array.isArray(m.content)) return m; const content = await list(m.content); return content === m.content ? m : { ...m, content }; };
  let changed = false;
  const messages = [];
  for (const m of Array.isArray(chat.messages) ? chat.messages : []) {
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
