// The rules of the attachments Sleutel keeps on its server for as long as their chat exists: which blocks go there, how a
// file is cut into parts and sealed (AES-GCM, a key per file, an IV per part), and the reference that stands in the
// chat in its place. Nothing here touches the screen, the storage or the network, so Node tests it (test/unit/stored-rules.test.js).

const KiB = 1024, MiB = 1024 * KiB;
// A block keeps its bytes in the chat up to this many; a larger one goes to the server once the chat has its id.
export const INLINE_MAX = 256 * KiB;
// The largest file the page reads at all (ui/attachments.js MAX_FILE).
export const MAX_FILE = 200 * MiB;
// Every part carries the 16 bytes of its GCM tag: a part of part bytes on the server holds part - 16 bytes of the file.
export const TAG = 16;
const PART_BIG = 8 * MiB, PART_SLOW = MiB, PART_MIN = 65536, PART_SECS = 60;

export const plainPart = part => part - TAG;
export const partsOf = (size, part) => Math.max(1, Math.ceil(size / plainPart(part)));
// What the server keeps of a file of size bytes: every part sealed, so 16 bytes more per part. Cut in parts of part
// bytes it gives as many parts again (api/lib/file-rules.js partsOf), the last one the rest.
export const storedSize = (size, part) => size + TAG * partsOf(size, part);
// The bytes of the file in part n, [start, end) ...
export const plainRange = (n, size, part) => { const p = plainPart(part); return [n * p, Math.min(size, (n + 1) * p)]; };
// ... and those of the server's copy, [first, last] as a Range header asks for them.
export const storedRange = (n, size, part) => [n * part, Math.min(storedSize(size, part), (n + 1) * part) - 1];
// The size of the parts of a new file: 8 MiB (or what the server takes, when less), smaller when the last part sent
// took long (bytes per second), so that every part arrives well within the 300 s the server waits for one.
export function partFor(limits, speed) {
  const most = Math.max(PART_MIN, Math.min(PART_BIG, (limits && limits.partMax) || PART_BIG));
  if (!speed || most / speed <= PART_SECS) return most;
  return Math.min(most, PART_SLOW / speed <= PART_SECS ? PART_SLOW : PART_MIN);
}
// The IV of part n: 4 zero bytes, then n as a 64-bit big-endian number. Every file has a key of its own, so the
// numbers of its parts are enough to never use an IV twice with one key.
export function ivOf(n) { const iv = new Uint8Array(12); new DataView(iv.buffer).setBigUint64(4, BigInt(n)); return iv; }

/* ---- bytes as text ---- */
export const bytesToB64 = u => { let s = ''; for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode.apply(null, u.subarray(i, i + 0x8000)); return btoa(s); };
export const b64ToBytes = b => { const s = atob(b), u = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) u[i] = s.charCodeAt(i); return u; };
export const b64url = u => bytesToB64(u).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const unb64url = t => b64ToBytes(t.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - t.length % 4) % 4));
const hex = u => Array.from(u, x => x.toString(16).padStart(2, '0')).join('');
// The id of a new file: 16 random bytes, 22 characters (the server takes 16 to 64 of A-Z a-z 0-9 _ -).
export const newFid = () => b64url(crypto.getRandomValues(new Uint8Array(16)));

/* ---- sealing (WebCrypto: the page and Node have it alike) ---- */
export const newKey = () => crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, true, ['encrypt', 'decrypt']);
export const exportKey = async key => b64url(new Uint8Array(await crypto.subtle.exportKey('raw', key)));
export const importKey = text => crypto.subtle.importKey('raw', unb64url(text), { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']);
export const sealPart = async (key, n, plain) => new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv: ivOf(n) }, key, plain));
// GCM checks the part: a part of another number, another key or with one byte changed is refused.
export const openPart = async (key, n, sealed) => new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: ivOf(n) }, key, sealed));
export const sha256Hex = async bytes => hex(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)));

/* ---- the blocks ---- */
// How a size is written in the line of a file (as ui/attachments.js always wrote it).
export const sizeTxt = b => b >= MiB ? `${(b / MiB).toFixed(1)} MB` : `${Math.max(1, Math.round(b / KiB))} kB`;
// The line that stands in for a file the services cannot read, as it goes to the model: the name, type and size only.
export const binaryLine = (name, type, size) => `<file name="${name}" type="${type}" size="${sizeTxt(size)}">[This is a binary file. Its contents cannot be shown to you; only its name, type and size are known.]</file>`;
// The line features/python.js knows as the stand-in of a file whose bytes this page does not have (its STAND_IN).
export const STAND_IN = /^<file [^>]*>\[This is a binary file\. /;
const attr = s => String(s).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
// The text of a reference: an older page (a cached one, another device, a way back) takes it for a file it does not
// have, lists it as missing for the computer and keeps it in the chat untouched, so that a newer page uses it again.
const storedLine = (name, type, size) => `<file name="${attr(name)}" type="${attr(type)}" size="${sizeTxt(size)}">[This is a binary file. It is kept on the Sleutel server; reload the page to use it.]</file>`;

// The ids the store takes: a chat's own id (api/lib/ids.js isId) and a file's (api/lib/file-rules.js FID). The chat and
// the fid of a reference go into the address of a call, and a chat can come from an import that holds any text there
// (the browser resolves '..' in an address): a reference whose ids are not such ids is no reference.
export const CHAT_ID = /^[A-Za-z0-9_-]{4,64}$/, FID = /^[A-Za-z0-9_-]{16,64}$/;
export const isChatId = v => typeof v === 'string' && CHAT_ID.test(v), isFid = v => typeof v === 'string' && FID.test(v);
// Its size and part are numbers the page makes itself (partFor, shouldStore): any other part, such as one of 17 bytes
// in an imported chat, would make bytesOf count parts without end.
const isSize = n => Number.isSafeInteger(n) && n > 0 && n <= MAX_FILE, isPart = n => Number.isSafeInteger(n) && n >= PART_MIN && n <= PART_BIG;
export const isStored = b => !!b && typeof b === 'object' && !!b.stored && b.stored.v === 1 && isFid(b.stored.fid) && isChatId(b.stored.chat)
  && typeof b.stored.key === 'string' && isSize(b.stored.size) && isPart(b.stored.part);
// The small picture of a reference as the page makes it (a JPEG data URL of at most 16 KB), or '': anything else in its
// place, such as an address in an imported chat, is never drawn, so that showing a chat fetches nothing from elsewhere.
export const thumbOf = s => s && typeof s.thumb === 'string' && s.thumb.length <= 16384 && /^data:image\/jpeg;base64,[A-Za-z0-9+/]+={0,2}$/.test(s.thumb) ? s.thumb : '';
// What an attachment is, as it was attached: 'image', 'document' (a PDF), 'text' (a text file or the text taken from
// an office file), 'binary' (a file the services cannot read: its line stands in for it), or '' for anything else.
export function kindOf(b) {
  if (!b || typeof b !== 'object' || !b.fileName || isStored(b)) return '';
  if ((b.type === 'image' || b.type === 'document') && b.source && typeof b.source.data === 'string') return b.type;
  if (b.type === 'text' && typeof b.text === 'string') return STAND_IN.test(b.text) ? 'binary' : 'text';
  return '';
}
// The kind of a block also when it is on the server: what the send loop asks about a message (a picture, a PDF).
export const blockKind = b => isStored(b) ? b.stored.kind : kindOf(b) || (b && b.type) || '';
const b64Size = d => Math.floor(d.length * 3 / 4) - (d.endsWith('==') ? 2 : d.endsWith('=') ? 1 : 0);
// The bytes of a text in UTF-8, counted without making them: a pair of surrogates is one character of four bytes.
function utf8Size(t) {
  let n = 0;
  for (let i = 0; i < t.length; i++) {
    const c = t.charCodeAt(i);
    if (c < 0x80) n += 1; else if (c < 0x800) n += 2; else if (c >= 0xd800 && c < 0xdc00 && i + 1 < t.length) { n += 4; i++; } else n += 3;
  }
  return n;
}
// The number of bytes a block's file has: from its base64 or its text; a binary file's, and that of a text the page holds
// only the start and the end of (ui/attachments.js), from size (the file handed over).
export function plainSize(b, size) {
  const k = kindOf(b);
  if (k === 'image' || k === 'document') return b64Size(b.source.data);
  if (k === 'text') return Number.isSafeInteger(size) ? size : b.text.length * 3 <= INLINE_MAX ? b.text.length : utf8Size(b.text);
  if (k === 'binary') return Number.isSafeInteger(size) ? size : 0;
  return 0;
}
// Does this block go to the server? Only with an account, outside a private chat, while not locked and when the server
// keeps files (limits: its answer to GET /api/files); only an attachment of its own over INLINE_MAX that the page and
// the server both take. size: the bytes of a binary file, which its block does not carry. A text pasted into the message
// box (pasted: true, ui/attachments.js) stays in its question as the person's own words, as it did before a long paste
// became an attachment (core/message.js pastedText); a paste is at most what a draft keeps (ui/events.js DRAFT_FILES).
export function shouldStore(b, { account, private: priv, locked, limits, size } = {}) {
  if (!account || priv || locked || !limits || !b || b.web || b.dropped || b.pasted === true) return false;
  const k = kindOf(b); if (!k) return false;
  const n = plainSize(b, size);
  return n > INLINE_MAX && n <= MAX_FILE && storedSize(n, PART_MIN) <= limits.maxFile;
}
// The block that stands in the chat for a file on the server. stored: {v: 1, chat, fid, kind, media_type, size, part,
// key, sha, thumb?, how?, namesRead?, up?}. The key is in it, so the chat that holds it is sealed with the lock like any
// other. how: the note of a text taken from an office file. namesRead: the privacy mask had read the whole file for
// names; it is kept in stored, not on the block, where the mask of today marks what it read of the line of text. up:
// the id the block was attached with, by which the computer knows a file that went there before the swap
// (features/python.js). The bytes this page still holds for the computer stay reachable by fileRef. The text of a PDF
// read on this device (features/mask.js) stays on the block, as it did inline, unless it is large itself.
export function referenceOf(b, stored) {
  const how = stored.kind === 'text' ? ((/^<file [^>]*\bnote="(text extracted[^"]*)"/.exec(b.text || '') || [])[1] || '') : '';
  const read = stored.kind === 'document' && typeof b.localText === 'string' && b.localText.length <= INLINE_MAX ? { localText: b.localText } : {};
  return { type: 'text', fileName: b.fileName, text: storedLine(b.fileName, stored.media_type, stored.size),
    stored: { ...stored, ...(how ? { how } : {}), ...(b.namesRead === true ? { namesRead: true } : {}), ...(typeof b.upId === 'string' && b.upId ? { up: b.upId } : {}) },
    ...(b.fileRef ? { fileRef: b.fileRef } : {}), ...read };
}
// What a stored block weighs in a request once its bytes are back, in characters of its JSON, without fetching it: a
// picture or a PDF as base64, a text about as long as its bytes, a binary file as its line.
export function sizeOfStored(b) {
  const s = b.stored;
  if (s.kind === 'image' || s.kind === 'document') return Math.ceil(s.size / 3) * 4 + 120;
  if (s.kind === 'text') return Math.ceil(s.size * 1.03) + 60;
  return binaryLine(b.fileName, s.media_type, s.size).length + 60;
}

// A file as the block it was attached as, from its bytes (core/stored.js materialize fetches them): a picture or a PDF
// with its base64, a text with its whole text (the bytes are the text of the block as it was, with the line that names
// the file), a file the services cannot read as the line that stands in for it (no bytes needed). The mark that the
// privacy mask read the whole file goes along, and so does the text of a PDF read on this device (sandbox/fit.js need
// not read it again).
export function blockFrom(b, bytes) {
  const s = b.stored, read = s.namesRead === true ? { namesRead: true } : {};
  if (s.kind === 'binary') return { type: 'text', fileName: b.fileName, text: binaryLine(b.fileName, s.media_type, s.size), ...(b.fileRef ? { fileRef: b.fileRef } : {}) };
  if (s.kind === 'text') return { type: 'text', fileName: b.fileName, text: new TextDecoder().decode(bytes), ...read };
  const text = s.kind === 'document' && typeof b.localText === 'string' ? { localText: b.localText } : {};
  return { type: s.kind, fileName: b.fileName, source: { type: 'base64', media_type: s.media_type, data: bytesToB64(bytes) }, ...read, ...text };
}
// What a text file holds: the text of its block without the line that names it and the end of it.
export const fileBody = t => String(t || '').replace(/^<file [^>]*>\n/, '').replace(/\n<\/file>\s*$/, '');
// The name a file is saved under: the last part of the name it was attached with, and "<name>.txt" for the text taken
// from a Word, Excel or PowerPoint file, which is what the chat holds of it.
export function saveName(b) {
  const name = String((b && b.fileName) || '').split('/').pop() || 'file';
  const office = isStored(b) ? b.stored.kind === 'text' && !!b.stored.how : !!b && b.type === 'text' && /^<file [^>]*note="text extracted/.test(b.text || '');
  return office ? name + '.txt' : name;
}
// How the computer knows a stored file (sandbox/tool.js, features/python.js fileSig): by the id its block was attached
// with, as it knew the block before the swap, or else by its name, size and the start of the sha-256 of its bytes, so
// that the same file is not sent there twice.
export const storedSig = (name, s) => typeof s.up === 'string' && s.up ? `${name}:up:${s.up}` : `${name}:${s.size}:${String(s.sha || s.fid).slice(0, 16)}`;

/* ---- where a block is in a chat ---- */
// Every list of blocks a chat holds: those of its messages and of the other versions of its answers.
function* contents(chat) {
  for (const m of chat.messages || []) {
    if (!m || typeof m !== 'object') continue;
    if (Array.isArray(m.content)) yield m;
    for (const tail of m.versions || []) for (const v of tail || []) if (v && Array.isArray(v.content)) yield v;
  }
}
// Every attachment a chat holds, and every reference to a file on the server, in its messages and in the versions of its
// answers.
export const fileBlocks = chat => [...contents(chat)].flatMap(m => m.content.filter(b => b && typeof b === 'object' && b.fileName));
export const storedBlocks = chat => [...contents(chat)].flatMap(m => m.content.filter(isStored));
// The chat with every block b in it put as fn(b): a chat of its own, made new only where something changed, so that the
// chat it came from stays as it is (an export). The same chat when nothing changed.
function mapBlocks(chat, fn) {
  const list = c => { let changed = false; const out = c.map(b => { const x = fn(b); if (x !== b) changed = true; return x; }); return changed ? out : c; };
  const msg = m => { if (!m || !Array.isArray(m.content)) return m; const content = list(m.content); return content === m.content ? m : { ...m, content }; };
  let changed = false;
  const messages = (chat.messages || []).map(m => {
    let out = msg(m);
    if (m && Array.isArray(m.versions)) {
      const versions = m.versions.map(tail => { if (!Array.isArray(tail)) return tail; const t = tail.map(msg); return t.some((x, i) => x !== tail[i]) ? t : tail; });
      if (versions.some((t, i) => t !== m.versions[i])) out = { ...out, versions };
    }
    if (out !== m) changed = true;
    return out;
  });
  return changed ? { ...chat, messages } : chat;
}
// The same, for every reference b in the chat.
export const mapStored = (chat, fn) => mapBlocks(chat, b => isStored(b) ? fn(b) : b);
// The key of a file on the server: its chat and fid.
export const keyOf = s => s.chat + '/' + s.fid;
// The files of other chats that a chat refers to (a branch of a chat, or an imported one, starts with the references of
// the chat it came from): each needs a copy of its own under this chat, once, before the chat goes to the server. By
// keyOf, in the order they are found.
export function sourcesOf(chat) {
  const out = new Map();
  for (const b of storedBlocks(chat)) if (b.stored.chat !== chat.id && !out.has(keyOf(b.stored))) out.set(keyOf(b.stored), b.stored);
  return out;
}
/* ---- what goes from the server when a chat or a block goes ---- */
// The chats a person deleted whose files are still on the server (gone: their ids, as core/stored.js notes them), what
// to do now. live: the ids of the chats this page holds; files: the server's list (GET /api/files), each with the state
// of its chat as the server sees it. A chat the server still keeps ('live') has not had its delete yet (it goes up with
// the next push): it waits, so that the files of a chat never go while the server, and so another device, still has it.
// Any other state means the server has the delete (or never had the chat): its files go ('trash' and 'proposal' too:
// DELETE /api/files/<chat> takes them whatever the state). A chat that is back here (another device put it again) leaves
// the list and keeps its files, and so does one of which the server has no file. Gives { remove, wait }: the ids whose
// files go now, and those that stay on the list.
export function afterDelete(gone, live, files) {
  const byChat = new Map();
  for (const f of files || []) if (f && isChatId(f.chat)) { if (!byChat.has(f.chat)) byChat.set(f.chat, []); byChat.get(f.chat).push(f.state); }
  const remove = [], wait = [];
  for (const id of new Set((Array.isArray(gone) ? gone : []).filter(isChatId))) {
    const states = byChat.get(id);
    if (live.has(id) || !states) continue;
    (states.every(s => ['deleted', 'waiting', 'trash', 'proposal'].includes(s)) ? remove : wait).push(id);
  }
  return { remove, wait };
}
// Of the files refs (the stored objects of blocks that went out of the chat), those no block of the chat refers to any
// more, in its messages and in the versions of its answers: they can go from the server. Only files of the chat itself:
// a reference to a file of another chat (a branch whose copy failed) belongs to that chat. Each file once.
export function unusedOf(chat, refs) {
  const used = new Set(storedBlocks(chat).map(b => keyOf(b.stored))), out = new Map();
  for (const s of refs || []) if (isStored({ stored: s }) && s.chat === chat.id && !used.has(keyOf(s))) out.set(keyOf(s), s);
  return [...out.values()];
}
// Every block of the chat that was attached with this upId: one, or its copies in the versions of an answer.
export const blocksWith = (chat, upId) => [...contents(chat)].flatMap(m => m.content.filter(x => x && x.upId === upId));
// The block that was attached with this upId (ui/attachments.js sets it), or null when the chat no longer has it.
export function findBlock(chat, upId) { for (const m of contents(chat)) { const b = m.content.find(x => x && x.upId === upId); if (b) return b; } return null; }
// Puts ref in the place of the block with this upId wherever the chat holds it; says how often.
export function swapIn(chat, upId, ref) {
  let n = 0;
  for (const m of contents(chat)) if (m.content.some(x => x && x.upId === upId)) { m.content = m.content.map(x => x && x.upId === upId ? (n++, ref) : x); }
  return n;
}

/* ---- what moves to the server, and an upload kept on its block ---- */
// The pictures, PDFs and texts over INLINE_MAX that are still in a chat (a page from before kept them there, or their
// upload failed): they move to the server (core/stored.js moveFiles). Each block once, in the messages and in the
// versions of the answers. Not a file the services cannot read (its bytes are not in the chat), nor a page read from the
// web, nor a file the storage of this browser could not keep.
export function movable(chat) {
  const out = [];
  for (const b of new Set(fileBlocks(chat))) { const k = kindOf(b); if (k && k !== 'binary' && !b.web && !b.dropped && plainSize(b) > INLINE_MAX) out.push(b); }
  return out;
}
// Before the first part of a file goes, its block keeps what a later page needs to finish it (upload: {v, chat, fid,
// size, part, key, sha, by}): a page loaded again before the swap swaps in a file that went up whole, sends what is
// missing of it, or removes what can no longer be finished, so that no file is left on the server that no chat refers
// to. The key is in the chat, which is sealed with the lock like any chat. by: the browser that sends it. Only one of
// this chat counts (a branch copies its blocks with what was going up for the chat it came from), and only one whose
// every part the page makes itself.
const KEY = /^[A-Za-z0-9_-]{43}$/, SHA = /^[0-9a-f]{64}$/;
export const isUpload = (u, chatId) => !!u && typeof u === 'object' && u.chat === chatId && isChatId(u.chat) && isFid(u.fid) && isSize(u.size) && isPart(u.part)
  && typeof u.key === 'string' && KEY.test(u.key) && typeof u.sha === 'string' && SHA.test(u.sha);
// The file of this chat on the server with these bytes (the sha-256 of the file) and of this kind, or null: a block
// with the same bytes refers to it, and they do not go up a second time (the same picture attached twice, or a sync that
// brought back a block as it was before it moved).
export function sameFile(chat, sha, kind) {
  const b = storedBlocks(chat).find(x => x.stored.chat === chat.id && x.stored.sha === sha && x.stored.kind === kind);
  return b ? b.stored : null;
}
// Two devices (or two tabs) that move the same old chat at the same time would each put a copy of the same picture on the
// server, of which the chat keeps one; and two that each moved other pictures of it would undo one another's swaps (the
// later push of the chat wins, and the file whose swap it undid stays with nothing to refer to it). So one device moves
// the whole chat. Once the upload of a page is there (its create was answered), the server's list of the chat's files
// (files, GET /api/files?chat=) says whether another device is at it: an upload in the chat of any size or part (each
// page cuts by the speed it measured), sent at most ten minutes before this one, referred to by no block of the chat here
// (chat: as this page holds it), and not made by this page (mine: the keys of the files it made). The device that began
// first goes on: the first of those, by made and then by fid as every device sees it, against the first upload this page
// sent in the chat in those ten minutes (this one, or one it swapped in since). Gives that other one when it came first,
// or null. The others give way; the sync then brings the first device's references to them, or its upload to go on with.
export const RIVAL_MS = 10 * 60e3;
export function rivalOf(files, fid, chat, mine) {
  const list = (files || []).filter(f => f && f.chat === chat.id && isFid(f.fid)), me = list.find(f => f.fid === fid);
  if (!me) return null;
  const used = new Set([...storedBlocks(chat).map(b => keyOf(b.stored)), ...fileBlocks(chat).filter(b => b.upload && isFid(b.upload.fid)).map(b => chat.id + '/' + b.upload.fid)]);
  const before = (a, b) => a.made - b.made || (a.fid < b.fid ? -1 : a.fid > b.fid ? 1 : 0);
  const ours = f => f.fid === fid || !!(mine && mine.has(keyOf(f))), recent = f => me.at - f.at <= RIVAL_MS;
  const began = list.filter(f => ours(f) && recent(f)).sort(before)[0];
  const first = list.filter(f => !ours(f) && recent(f) && !used.has(keyOf(f))).sort(before)[0];
  return first && before(first, began) < 0 ? first : null;
}
// The chat without the uploads its blocks keep: an export stands on its own, and the key of a file that may never be
// finished has nothing to do in it. The chat itself keeps them.
export const withoutUploads = chat => mapBlocks(chat, b => { if (!b || typeof b !== 'object' || !('upload' in b)) return b; const { upload: _upload, ...rest } = b; return rest; });

/* ---- what the server keeps (Settings › Storage) ---- */
const DAY = 86400e3, HOUR = 3600e3;
// The server's list of files (GET /api/files) by chat, the largest first: the bytes it keeps of the chat, how many
// files, how many are still going up, the first time one of its finished files goes (due: an upload under way always
// has one, a day after it was last sent, which says nothing about the chat), the state of the chat as the server sees
// it, and the fids.
export function filesByChat(files) {
  const by = new Map();
  for (const f of files || []) {
    if (!f || !isChatId(f.chat) || !isFid(f.fid)) continue;
    let x = by.get(f.chat);
    if (!x) by.set(f.chat, x = { chat: f.chat, size: 0, count: 0, uploading: 0, due: null, state: f.state, fids: [] });
    x.size += Number(f.size) || 0; x.count++; x.fids.push(f.fid);
    if (!f.done) x.uploading++;
    if (f.done && typeof f.due === 'number' && (x.due === null || f.due < x.due)) x.due = f.due;
  }
  return [...by.values()].sort((a, b) => b.size - a.size || (a.chat < b.chat ? -1 : 1));
}
// The files on the server no chat uses, as far as this page can tell (chats: every chat of the account, readable):
// finished, made more than a day ago (a younger one may belong to a chat still being made on another device), and
// referred to nowhere (a reference or an upload under way, in any chat: a branch whose copy failed uses the file of the
// chat it came from), and of a chat this page holds that changed here more than an hour after the file was last sent
// (an hour for the clocks). A copy of a chat that changed here before that may not be the newest: another device can
// hold one that refers to the file and not have sent it yet (a phone put away right after its reply), and its next push
// would bring back a reference to a file that went. Not of a chat this page has not: not of one the server deleted
// (another device may have sent a picture in it before it heard of the delete, and bring the chat back with it: it
// changed there, so the delete does not apply), one the server has, one it does not know (still being made elsewhere),
// nor one in the trash or held as a proposal. The server's own rules decide on those (it removes the files of a deleted
// chat once its grace is over, and those of a chat it does not know a week after they were last sent).
export function unusedFiles(files, chats, now) {
  const here = new Map(), used = new Set();
  for (const c of chats || []) {
    if (!c) continue;
    here.set(c.id, Number(c.updatedAt) || 0);
    for (const b of storedBlocks(c)) used.add(keyOf(b.stored));
    for (const b of fileBlocks(c)) if (b.upload && isChatId(b.upload.chat) && isFid(b.upload.fid)) used.add(keyOf(b.upload));
  }
  return (files || []).filter(f => f && isChatId(f.chat) && isFid(f.fid) && f.done > 0 && now - f.made >= DAY && !used.has(keyOf(f))
    && here.has(f.chat) && (Number(f.at) || now) + HOUR < here.get(f.chat));
}
