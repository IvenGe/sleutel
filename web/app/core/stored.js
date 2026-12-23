// The attachments Sleutel keeps on its server for as long as their chat exists (SERVER-FILES), so that a large file
// is not kept in this browser: putting a file there, sealed part by part with a key of its own, getting its bytes back,
// and the queue that swaps an attached block for its reference once the server has the file. The rules are in
// stored-rules.js; the server's side is api/lib/chat-files.js.
import { app } from './app.js';
import { S } from './settings.js';
import { ACCT, LSK, read } from './storage.js';
import { apiBytes } from './server.js';
import { saveChats } from './save.js';
import { afterDelete, b64ToBytes, blockFrom, exportKey, fileBlocks, findBlock, importKey, INLINE_MAX, isChatId, isFid, isStored, keyOf, kindOf, mapStored,
  newFid, newKey, openPart, partFor, partsOf, plainRange, plainSize, referenceOf, sealPart, sha256Hex, shouldStore, sourcesOf, storedBlocks, storedRange,
  storedSize, swapIn, unusedOf } from './stored-rules.js';

// Locked: nothing can be read, so nothing is put on the server or fetched from it.
const locked = () => !!S.lock && !app.vaultKey;
// What went wrong, as a word the callers act on: 'nostore' (this server keeps no files), 'offline', 'signedout',
// 'locked', 'gone' (the file is not there), 'uploading' (not finished), 'damaged' (it does not open with its key, or
// not whole), 'full' (no room: the quota, the number of files or the disk) or 'refused' (the server said no to it).
const fail = (kind, status) => Object.assign(new Error('file store: ' + kind), { kind, ...(status ? { status } : {}) });
const aborted = () => Object.assign(new Error('The operation was aborted.'), { name: 'AbortError' });
const wait = (ms, signal) => new Promise((ok, no) => {
  if (signal && signal.aborted) { no(aborted()); return; }
  const t = setTimeout(ok, ms);
  if (signal) signal.addEventListener('abort', () => { clearTimeout(t); no(aborted()); }, { once: true });
});
const isAbort = (e, signal) => (e && e.name === 'AbortError') || !!(signal && signal.aborted);
// No API behind this page: an answer that is no JSON (core/server.js apiBytes), unless it is an error page of a server
// in between (5xx), which is an API that cannot be reached for a moment.
const noStore = e => !!e && !!e.noApi && !(e.status >= 500);
// A failure that says the server cannot be reached now: the next file need not be tried (see withBytes).
const away = e => !!e && ['offline', 'nostore', 'signedout'].includes(e.kind);

/* ---- the store ---- */
// What GET /api/files says, once per page load: the limits of the store, or null when there is none (no account, a
// page opened as a file, an older API or one with FILES_QUOTA_MB=0, which answer 404). A server that could not be
// reached, or a sign-in that ran out, is asked again the next time: so is one whose proxy answered with an error page of
// its own (nginx's 502 while the API restarts, during an update). Only the limits are wanted: the files of a chat that
// does not exist keep the answer small.
let known, asking = null;
export function storeOf() {
  if (known !== undefined) return Promise.resolve(known);
  if (!ACCT || location.protocol === 'file:') return Promise.resolve(known = null);
  if (!asking) asking = (async () => {
    try {
      const r = await apiBytes('GET', '/files?chat=limits');
      if (r.status === 200 && r.json && r.json.limits) return (known = r.json.limits);
      if (r.status === 404) known = null;
      return null;
    } catch (e) { if (noStore(e)) known = null; return null; } finally { asking = null; }
  })();
  return asking;
}

/* ---- the bytes this page holds ---- */
// The files fetched or sent while the page is open, by chat and fid: the oldest go first above 100 MB in all (as
// ui/attachments.js keeps the bytes of files the services cannot read).
const KEPT_MAX = 100e6, KEPT = new Map();
function remember(s, bytes) {
  const k = keyOf(s); KEPT.delete(k); KEPT.set(k, bytes);
  let total = 0; for (const b of KEPT.values()) total += b.length;
  for (const [x, b] of KEPT) { if (total <= KEPT_MAX || x === k) break; KEPT.delete(x); total -= b.length; }
}
function recall(s) { const k = keyOf(s), b = KEPT.get(k); if (b) { KEPT.delete(k); KEPT.set(k, b); } return b || null; }
const forgetChat = chat => { for (const k of [...KEPT.keys()]) if (k.startsWith(chat + '/')) KEPT.delete(k); };

/* ---- one call, again when it did not reach the server ---- */
// At most two parts of this page are on their way at once (the server takes four of an account, from all its devices).
let flying = 0;
const queued = [];
async function slot(signal) {
  while (flying >= 2) {
    await new Promise(r => queued.push(r));
    // Stopped while it waited: its turn goes to the next one.
    if (signal && signal.aborted) { const next = queued.shift(); if (next) next(); throw aborted(); }
  }
  flying++;
}
function unslot() { flying--; const next = queued.shift(); if (next) next(); }
// A call that is tried again after a dropped connection or a server error, also an error page of a server in between
// (1, 2, 4, 8 and 16 s later), and after a busy answer (409 busy: a part the server has not seen end yet; 429: four
// parts of the account on their way).
async function call(method, path, opts, signal, tries = 6) {
  for (let i = 0, busy = 0; ; i++) {
    let r;
    try { r = await apiBytes(method, path, { ...opts, signal }); }
    catch (e) {
      if (isAbort(e, signal)) throw aborted();
      if (e.auth) throw fail('signedout');
      if (noStore(e)) throw fail('nostore');
      if (i >= tries - 1) throw fail('offline');
      await wait(1000 * 2 ** i, signal); continue;
    }
    const word = r.json && r.json.error;
    if ((r.status === 409 && word === 'busy') || r.status === 429) { if (++busy > 30) throw fail('refused', r.status); i--; await wait(1500, signal); continue; }
    if (r.status >= 500 && r.status !== 507 && i < tries - 1) { await wait(1000 * 2 ** i, signal); continue; }
    return r;
  }
}
const refusal = r => r.status === 507 ? fail('full', 507) : r.status === 404 ? fail('gone', 404) : r.status === 401 ? fail('signedout') : r.status >= 500 ? fail('offline', r.status) : fail('refused', r.status);

/* ---- putting a file on the server ---- */
let speed = 0;                      // bytes per second of the last part sent: a slow line gets smaller parts next time
// Puts bytes on the server as a file of chat: each part sealed with a new key of this file (AES-GCM, ivOf(n)), sent with
// the sha-256 of what goes, two at once, then finished. meta: {kind, media_type}. signal stops it, and what was sent of
// it goes from the server. onProgress({sent, parts}). resume: an object of the caller's that keeps the fid, the key and
// the part size of this file, so that a try after a dropped connection sends only the parts the server lacks (its
// create answers with those it has). Gives what the reference keeps: {v, chat, fid, kind, media_type, size, part, key,
// sha}, sha being that of the file's own bytes.
export async function upload(chat, bytes, meta, { signal, onProgress, resume = {} } = {}) {
  if (!isChatId(chat)) throw fail('refused');                   // an id that is no id would make another address
  const limits = await storeOf();
  if (!limits) throw fail('nostore');
  if (locked()) throw fail('locked');
  if (!resume.fid || resume.size !== bytes.length) Object.assign(resume, { fid: newFid(), key: await newKey(), part: partFor(limits, speed), size: bytes.length });
  const { fid, key, part, size } = resume, parts = partsOf(size, part), sha = await sha256Hex(bytes);
  const base = `/files/${chat}/${fid}`;
  try {
    const made = await call('PUT', base, { json: { size: storedSize(size, part), part } }, signal);
    // A 404 here is an address the store does not take (a chat id of another form): trying again would not help.
    if (made.status === 404) throw fail('refused', 404);
    if (made.status !== 200 && made.status !== 201) throw refusal(made);
    const have = new Set((made.json && made.json.have) || []);
    let sent = have.size;
    const one = async n => {
      const [from, to] = plainRange(n, size, part), sealed = await sealPart(key, n, bytes.subarray(from, to)), hash = await sha256Hex(sealed);
      for (let again = 0; ; again++) {
        await slot(signal);
        const t0 = Date.now();
        let r;
        try { r = await call('PUT', `${base}/${n}`, { body: sealed, headers: { 'x-sha256': hash } }, signal); } finally { unslot(); }
        if (r.status === 200 || (r.status === 409 && r.json && r.json.error === 'done')) { speed = sealed.length / Math.max(0.001, (Date.now() - t0) / 1000); break; }
        if (r.status === 400 && again < 1) continue;            // a part that came in wrong goes once more
        throw r.status === 409 ? fail('gone', 409) : refusal(r);
      }
      sent++; if (onProgress) onProgress({ sent, parts });
    };
    const todo = Array.from({ length: parts }, (_, n) => n).filter(n => !have.has(n));
    const worker = async () => { while (todo.length) await one(todo.shift()); };
    await Promise.all([worker(), worker()]);
    for (let again = 0; ; again++) {
      const r = await call('POST', base + '/done', { json: {} }, signal);
      if (r.status === 200) break;
      // Parts the server misses (it lost one in between): they go again, once.
      if (r.status === 409 && r.json && r.json.error === 'parts' && again < 1) { for (const n of r.json.missing || []) await one(n); continue; }
      throw refusal(r);
    }
    return { v: 1, chat, fid, kind: meta.kind, media_type: meta.media_type, size, part, key: await exportKey(key), sha };
  } catch (e) {
    // What was sent of a file that will not be finished is worth nothing and holds quota: it goes (best effort). What
    // a dropped connection cut short stays for the next try.
    if (isAbort(e, signal) || e.kind !== 'offline') { removeLater(chat, fid); delete resume.fid; }
    throw isAbort(e, signal) ? aborted() : e;
  }
}
function removeLater(chat, fid) { remove(chat, fid).catch(() => {}); }

/* ---- the bytes back ---- */
// The bytes of a file on the server (stored: the stored object of its reference): from the memory of this page, or
// fetched part by part with Range, each part opened with the key in the reference (GCM checks it), joined and checked
// against the sha-256 of the file. Throws an error with kind (see fail); while Sleutel is locked it gives nothing, also
// not what this page holds. The bytes it gives are shared: change a copy, never them.
export async function bytesOf(s, { signal } = {}) {
  if (!isStored({ stored: s })) throw fail('damaged');
  if (locked()) throw fail('locked');
  const hit = recall(s); if (hit) return hit;
  let key; try { key = await importKey(s.key); } catch { throw fail('damaged'); }
  const parts = partsOf(s.size, s.part), out = new Uint8Array(s.size), path = `/files/${s.chat}/${s.fid}`;
  const one = async n => {
    const [first, last] = storedRange(n, s.size, s.part);
    await slot(signal);
    let r; try { r = await call('GET', path, { range: [first, last] }, signal, 3); } finally { unslot(); }
    if (r.status === 404) throw fail('gone', 404);
    if (r.status === 409) throw fail('uploading', 409);
    if (r.status === 401) throw fail('signedout');
    if (!r.bytes || (r.status !== 206 && !(r.status === 200 && first === 0))) throw r.status >= 500 ? fail('offline', r.status) : fail('damaged', r.status);
    const sealed = r.status === 200 ? r.bytes.subarray(first, last + 1) : r.bytes;
    if (sealed.length !== last - first + 1) throw fail('damaged');
    let plain; try { plain = await openPart(key, n, sealed); } catch { throw fail('damaged'); }
    out.set(plain, plainRange(n, s.size, s.part)[0]);
  };
  const todo = Array.from({ length: parts }, (_, n) => n), worker = async () => { while (todo.length) await one(todo.shift()); };
  await Promise.all([worker(), worker()]);
  if (s.sha && await sha256Hex(out) !== s.sha) throw fail('damaged');
  remember(s, out);
  return out;
}
// A block as it was before its file went to the server, for a request: a picture or a PDF with its base64, a text with
// its text, a file the services cannot read as the line that stands in for it (no bytes are fetched for that). Never
// written back into the chat. Any other block is given as it is.
export async function materialize(b, { signal } = {}) {
  if (!isStored(b)) return b;
  return b.stored.kind === 'binary' ? blockFrom(b) : blockFrom(b, await bytesOf(b.stored, { signal }));
}
// Whether the bytes of a stored block are in the memory of this page (no fetch is needed for them).
export const inMemory = b => isStored(b) && (b.stored.kind === 'binary' || !!KEPT.get(keyOf(b.stored)));

/* ---- the files of a request ---- */
// Under the privacy mask a stored picture goes as the mask sends one (not at all), and a stored PDF or text is not sent:
// the mask did not read it for names on this device. A file the services cannot read goes as its line (null: no bytes).
export function heldBlock(b) {
  const name = b.fileName || 'file', kind = b.stored.kind;
  if (kind === 'image') return { type: 'text', fileName: name, text: `[The image "${name}" was not sent: the privacy mask is on and images can't be masked.]` };
  if (kind !== 'binary') return { type: 'text', fileName: name, text: `[The file "${name}" was not sent: the privacy mask is on and this file was not read for names on this device.]` };
  return null;
}
const whatOf = b => ({ image: 'The picture', document: 'The PDF' }[b.stored.kind] || 'The file');
// Why a file of the message being sent could not come back, as the error under the reply says it (chat/api.js explain
// gives the message as it is), by the kind of the failure (see fail).
const WHY = {
  gone: 'is no longer on the Sleutel server. Attach it again to send it.',
  uploading: 'is still being put on the Sleutel server. Wait a moment, then choose Retry.',
  locked: 'cannot be read while Sleutel is locked. Unlock it, then choose Retry.',
  signedout: 'could not be fetched: you are signed out of the Sleutel server. Sign in again, then choose Retry.',
  damaged: 'on the Sleutel server is damaged and cannot be opened. Attach it again to send it.',
};
// The same, where a file is shown or saved (ui/message-parts.js), with no Retry to choose there.
const WHY_HERE = {
  gone: 'is no longer on the Sleutel server.',
  uploading: 'is still being put on the Sleutel server. Try again in a moment.',
  locked: 'cannot be read while Sleutel is locked.',
  signedout: 'could not be fetched: you are signed out of the Sleutel server. Sign in again, then try again.',
  damaged: 'on the Sleutel server is damaged and cannot be opened.',
};
export const whyNot = (b, e) => `${whatOf(b)} ${b.fileName || 'file'} ${WHY_HERE[e && e.kind] || 'could not be fetched from the Sleutel server. Check your connection, then try again.'}`;
// The error that stops a request because a file of the message being sent could not come back (e: the failure).
export const cannotSend = (b, e) => Object.assign(new Error(`${whatOf(b)} ${b.fileName || 'file'} ${WHY[e && e.kind] || 'could not be fetched from the Sleutel server. Check your connection, then choose Retry.'}`), { fileKind: (e && e.kind) || 'offline' });
// A stored block of the message being sent, as it was, or an error that stops the request and says why.
export async function fetchedFor(b, signal) {
  try { return await materialize(b, { signal }); }
  catch (e) { if (isAbort(e, signal)) throw e; throw cannotSend(b, e); }
}
const mb = n => n >= 1e6 ? `${(n / 1e6).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1e3))} kB`;
// The stored blocks still in a request (sendChat, after sandbox/fit.js made it fit) get their bytes back, as the blocks
// they were; the chat itself keeps its references. One of the message being sent that cannot be fetched stops the
// request (fetchedFor); one of an earlier message is left out, with a line that says so, and is named in lost. masked:
// the privacy mask is on (heldBlock). Gives { chat, lost }.
export async function withBytes(sendChat, { masked = false, signal } = {}) {
  const msgs = sendChat.messages, last = msgs.map(m => m.role).lastIndexOf('user'), lost = [];
  if (!msgs.some(m => m.role === 'user' && Array.isArray(m.content) && m.content.some(isStored))) return { chat: sendChat, lost };
  const out = msgs.map(m => m.role === 'user' && Array.isArray(m.content) ? { ...m, content: m.content.slice() } : m);
  // Once the server could not be reached for a file of an earlier message, the others are left out without asking (each
  // ask waits seconds for an answer that does not come), unless this page holds their bytes.
  let gone = null;
  for (const [mi, m] of out.entries()) {
    if (m.role !== 'user' || !Array.isArray(m.content)) continue;
    for (const [bi, b] of m.content.entries()) {
      if (!isStored(b)) continue;
      const held = masked && heldBlock(b);
      if (held) m.content[bi] = held;
      else if (mi === last) m.content[bi] = await fetchedFor(b, signal);
      else {
        try { if (gone && !inMemory(b)) throw gone; m.content[bi] = await materialize(b, { signal }); }
        catch (e) {
          if (isAbort(e, signal)) throw e;
          if (away(e)) gone = e;
          m.content[bi] = { type: 'text', fileName: b.fileName, text: `[${b.fileName} (${mb(b.stored.size)}), attached to an earlier message, is left out of this request: it could not be fetched from the Sleutel server.]` };
          lost.push(b.fileName || 'file');
        }
      }
    }
  }
  return { chat: { ...sendChat, messages: out }, lost };
}

/* ---- copies and removals ---- */
// A copy of a finished file under another chat (a branch, a duplicate, an import: PUT /api/files/<chat>/<fid> with
// from), with a new fid and the same key: gives the stored object of the copy. Throws 'gone' when the file is not
// there (keep the old reference or upload again) and 'full' when it does not fit. tries: how often a call that does not
// reach the server is made (see call).
export async function copy(s, toChat, { signal, tries = 6 } = {}) {
  if (!isStored({ stored: s })) throw fail('damaged');
  if (!isChatId(toChat)) throw fail('refused');                 // an id that is no id (an import) would make another address
  const fid = newFid(), r = await call('PUT', `/files/${toChat}/${fid}`, { json: { from: { chat: s.chat, fid: s.fid } } }, signal, tries);
  if (r.status !== 200 && r.status !== 201) throw refusal(r);
  const out = { ...s, chat: toChat, fid }, hit = recall(s);
  if (hit) remember(out, hit);
  return out;
}
// A chat this page is about to add that was made from another one (a branch, an import) starts with references to the
// files of that chat. Each chat owns its files on the server, so that one can go without taking those of the other
// along: every such file gets a copy under this chat, once, before the chat goes to the server. A file that could not be
// copied keeps its reference to the file of the other chat, which still reads as long as that chat keeps it; failed
// names those, with why: { name, kind } ('gone': the file is not there, 'full': no room for it, see fail). Gives
// { chat, failed }: the chat with the references to its own copies. The person waits for this (a branch opens once it is
// done): a server that cannot be reached is tried briefly, and for one file, not again for each of the others.
export async function copyRefs(chat, { signal } = {}) {
  const need = sourcesOf(chat), made = new Map(), failed = [];
  // A chat whose id the store does not take (an import can hold any text there) gets no copies: it keeps the references
  // to the files of the other chat, as a file that could not be copied does, and the server keeps no such chat.
  if (!need.size || !ACCT || !isChatId(chat.id)) return { chat, failed };
  let gone = null;
  for (const [k, s] of need) {
    try { if (gone) throw gone; made.set(k, await copy(s, chat.id, { signal, tries: 2 })); }
    catch (e) {
      if (isAbort(e, signal)) throw aborted();
      if (away(e)) gone = e;
      failed.push({ name: (storedBlocks(chat).find(b => keyOf(b.stored) === k) || {}).fileName || 'file', kind: e.kind || 'offline' });
    }
  }
  // Each reference keeps what is its own (the mark of the privacy mask); only the place of the file changes.
  const out = mapStored(chat, b => { const c = made.get(keyOf(b.stored)); return c ? { ...b, stored: { ...b.stored, chat: c.chat, fid: c.fid } } : b; });
  return { chat: out, failed };
}
// A chat that came in from elsewhere (an import) has its large files in it, as an export holds them. Once it is among
// the chats of this page, they go to the server as if they had been attached here: each gets an upId, as
// ui/attachments.js gives one, and the queue below swaps it for its reference once the server has the file. A file the
// services cannot read has no bytes in a chat, so it stays as it is.
export function keepAll(chat) {
  const blocks = fileBlocks(chat).filter(b => { const k = kindOf(b); return k && k !== 'binary' && !b.web && !b.dropped && plainSize(b) > INLINE_MAX; });
  blocks.forEach(b => { b.upId = 'u' + newFid(); });
  keepOnServer(chat, blocks);
}
// The chats as their files were attached, for an export that stands on its own: every reference, in the messages and
// in the versions of the answers, becomes the block it was, with its bytes from the server (a file the services cannot
// read becomes the line that stands in for it, as it always was in a chat). The chats themselves keep their references.
// A file that could not be fetched stays a reference in the export, and is named in lost; once the server could not be
// reached, the others are not asked for (only those this page holds come back). Gives { chats, lost }.
export async function withFilesBack(chats, { signal } = {}) {
  const lost = new Set(), out = [];
  let gone = null;
  for (const c of chats) {
    const back = new Map();
    for (const b of storedBlocks(c)) {
      if (back.has(b)) continue;
      try { if (gone && !inMemory(b)) throw gone; back.set(b, await materialize(b, { signal })); }
      catch (e) { if (isAbort(e, signal)) throw aborted(); if (away(e)) gone = e; back.set(b, b); lost.add(b.fileName || 'file'); }
    }
    out.push(back.size ? mapStored(c, b => back.get(b) || b) : c);
  }
  return { chats: out, lost: [...lost] };
}
// One file of a chat goes from the server (it is tried again while a part of it is on its way); true when it was there.
export async function remove(chat, fid) {
  if (!isChatId(chat) || !isFid(fid)) return false;          // no such file on the server, and no address to ask
  KEPT.delete(chat + '/' + fid);
  for (let i = 0; ; i++) {
    const r = await call('DELETE', `/files/${chat}/${fid}`, { json: {} });
    if (r.status === 200) return !!(r.json && r.json.removed);
    if (r.status === 404) return false;
    if (r.status !== 409 || i >= 5) throw refusal(r);
    await wait(2000);
  }
}
// Every file of a chat goes from the server, and its uploads here stop. Gives { removed, busy }: how many went, and how
// many were still coming in (a part of them on its way from another device) after it was asked again for 10 seconds.
export async function removeChat(chat) {
  cancelUploads(chat); forgetChat(chat);
  if (!isChatId(chat)) return { removed: 0, busy: 0 };
  let removed = 0;
  for (let i = 0; ; i++) {
    const r = await call('DELETE', `/files/${chat}`, { json: {} });
    if (r.status === 404) return { removed, busy: 0 };
    if (r.status !== 200) throw refusal(r);
    removed += (r.json && r.json.removed) || 0;
    const busy = (r.json && r.json.busy) || 0;
    if (!busy || i >= 5) return { removed, busy };
    await wait(2000);
  }
}
// Blocks went out of a chat (blocks: those blocks; a message or a version deleted): every file of the chat that no block
// of it refers to any more goes from the server, while one that another message or version still refers to stays, and
// so does a file of another chat (a branch whose copy failed refers to the file of the chat it came from). The upload of
// a block that went stops: nothing would refer to its file. Gives how many files went.
export async function releaseFiles(chat, blocks) {
  if (!chat || chat.private || !ACCT) return 0;
  for (const b of blocks || []) { const job = b && b.upId && jobs.get(b.upId); if (job && job.chatId === chat.id && !findBlock(chat, b.upId)) stop(job); }
  let n = 0;
  for (const s of unusedOf(chat, (blocks || []).filter(isStored).map(b => b.stored))) { try { if (await remove(s.chat, s.fid)) n++; } catch {} }
  return n;
}

/* ---- the files of the chats a person deleted ---- */
// The chats a person deleted here whose files are still to go from the server, by id (LSK('files.v1').gone): kept in
// this browser, so that a delete made offline, or just before the page was closed, takes its files along once the server
// has the delete, also after a reload. Only the ids, as the notes of the sync keep them; other keys of the notes stay.
const NOTES = LSK('files.v1');
const notes = () => { const n = read(NOTES, {}); return n && typeof n === 'object' && !Array.isArray(n) ? n : {}; };
const goneNoted = () => { const g = notes().gone; return Array.isArray(g) ? g.filter(isChatId) : []; };
function noteGone(ids) {
  const n = notes();
  if (ids.length) n.gone = ids; else delete n.gone;
  try { if (Object.keys(n).length) localStorage.setItem(NOTES, JSON.stringify(n)); else localStorage.removeItem(NOTES); } catch {}
}
// A person deleted these chats (ui/chat-menu.js, Delete all chats in ui/events.js): their files go from the server too,
// once it has the delete (removeGone), so that "This can't be undone" holds for them as well. Not those of a private
// chat, which never went anywhere, and nothing without an account or when the server keeps no files.
export function filesGoWith(chats) {
  const ids = (chats || []).filter(c => c && !c.private && isChatId(c.id)).map(c => c.id);
  if (!ids.length || !ACCT || known === null) return;
  noteGone([...new Set([...goneNoted(), ...ids])]);
}
// The files of the chats on that list go from the server once it has their delete: the delete goes up with a push, so
// this is asked after every sync that went well (filesAfterSync), the first one of a page load too. The server's list
// says whether it still keeps each chat (afterDelete): one it keeps waits for the next sync. A chat the server goes on
// keeping through four lists in a row does not get its delete from here (the sync did not send one, or another device
// put the chat again): it leaves the list, and its files stay with it. So does a chat that is back here, or one of which
// the server has no file. A removal that fails is tried again after the next sync.
let removing = null, more = false;
const kept = new Map();               // chat id -> how many lists in a row showed it kept by the server
export function removeGone() {
  if (removing) { more = true; return removing; }
  removing = (async () => { try { do { more = false; await removeGoneOnce(); } while (more); } catch {} finally { removing = null; } })();
  return removing;
}
async function removeGoneOnce() {
  const limits = await storeOf(), gone = goneNoted();         // asked once per page load: a delete without a store notes nothing
  if (!gone.length) return;
  if (!limits) { if (known === null) noteGone([]); return; }  // this server keeps no files: there is nothing to remove
  let r; try { r = await apiBytes('GET', '/files'); } catch { return; }
  if (r.status !== 200 || !r.json || !Array.isArray(r.json.files)) return;
  const { remove: now, wait: later } = afterDelete(gone, new Set((app.chats || []).map(c => c.id)), r.json.files), stay = new Set();
  for (const id of later) { const n = (kept.get(id) || 0) + 1; if (n < 4) { kept.set(id, n); stay.add(id); } else kept.delete(id); }
  for (const [i, id] of now.entries()) {
    kept.delete(id);
    try { if ((await removeChat(id)).busy) stay.add(id); }
    catch (e) { stay.add(id); if (away(e)) { now.slice(i + 1).forEach(x => stay.add(x)); break; } }    // the others after the next sync
  }
  // The list as it is now: what stays of it, and a chat deleted meanwhile.
  noteGone(goneNoted().filter(id => stay.has(id) || !gone.includes(id)));
}
// What sync says of itself (core/sync.js, 'sync-state-changed'): after a pull or a push that went well, the files of the
// chats deleted here may go.
export function filesAfterSync(state) { if (state === 'ok') removeGone(); }
// A chat went (deleted here, or on another device: 'chats-deleted'): its uploads here stop, with what they sent (no block
// anywhere refers to a file before its swap), and the bytes this page fetched of its files leave its memory. Its files
// on the server stay for the server's own rules, unless a person deleted it here (removeGone).
export function chatsGone(ids) { for (const id of ids || []) { cancelUploads(id); forgetChat(id); } }

/* ---- the queue: attached blocks that go to the server once their chat has its id ---- */
// The bytes of a file the services cannot read are not in its block: ui/attachments.js hands the file over by the upId
// of its block, until it went up (or the page is closed).
const files = new Map();
export function holdFile(upId, file) { files.set(upId, file); }
// An attachment taken off the message before it was sent (ui/composer.js): nothing of it is on the server (it goes there
// once the message is sent), and the file held for it is let go.
export function letGo(block) { if (block && block.upId && !jobs.has(block.upId)) files.delete(block.upId); }
// The small picture a reference to a picture carries for the thread (ui/attachments.js makes it; main.js hands it in).
let makeThumb = null;
export function setThumbMaker(fn) { makeThumb = fn; }
const jobs = new Map();               // upId -> { chatId, upId, tries, controller, timer, resume }
let line = Promise.resolve();         // one file at a time
// A failed upload is tried again while the page is open, three times (a test makes the first wait shorter).
export const AGAIN = [30e3, 120e3, 600e3];
// The blocks of a message just sent in chat: every one the rules let go to the server is queued. Each stays in the chat
// as it is (its bytes inline) until the server has its file; then, when the chat and the block are still there, the
// block is replaced by its reference and the chat saved, without a new updatedAt. A file that could not go stays as it
// was, as before. A large picture, PDF or text put in the message elsewhere than ui/attachments.js (a screenshot, a
// chart of Python) gets the id by which it is found again here.
export function keepOnServer(chat, blocks) {
  if (!chat || chat.private || !ACCT) { blocks.forEach(b => b && b.upId && files.delete(b.upId)); return; }
  for (const b of blocks) {
    if (b && !b.upId && !b.web && !b.dropped && ['image', 'document', 'text'].includes(kindOf(b)) && plainSize(b) > INLINE_MAX) b.upId = 'u' + newFid();
    if (!b || !b.upId || jobs.has(b.upId) || !kindOf(b)) continue;
    const job = { chatId: chat.id, upId: b.upId, tries: 0, controller: new AbortController(), timer: 0, resume: {} };
    jobs.set(b.upId, job); later(job, 0);
  }
}
// The uploads of a chat stop (it was deleted, or left): what they sent goes from the server, also what a dropped
// connection cut short of one that waits to be tried again (its parts wait on the server for a try that now never comes).
export function cancelUploads(chatId) { for (const job of [...jobs.values()]) if (job.chatId === chatId) stop(job); }
function stop(job) {
  job.controller.abort();
  if (job.resume.fid) { removeLater(job.chatId, job.resume.fid); delete job.resume.fid; }
  end(job);
}
function later(job, ms) { clearTimeout(job.timer); job.timer = setTimeout(() => { line = line.then(() => run(job)).catch(() => {}); }, ms); }
function end(job) { clearTimeout(job.timer); if (jobs.get(job.upId) === job) jobs.delete(job.upId); files.delete(job.upId); }
function again(job) { if (job.tries >= AGAIN.length) { end(job); return; } later(job, AGAIN[job.tries++]); }
const chatOf = id => (app.chats || []).find(c => c.id === id) || null;
// The type a file the services cannot read was attached as, from the line that stands in for it.
const typeIn = text => (/^<file [^>]*\btype="([^"]*)"/.exec(text) || [])[1] || 'application/octet-stream';
async function bytesFor(b, kind, upId) {
  if (kind === 'image' || kind === 'document') return b64ToBytes(b.source.data);
  if (kind === 'text') return new TextEncoder().encode(b.text);
  const f = files.get(upId);
  return f ? new Uint8Array(await f.arrayBuffer()) : null;
}
// Waits until the chat is not being answered and Sleutel is unlocked: the reply in the making keeps the blocks it
// was sent with, and a locked app has no chats to change. Gives up after an hour.
async function settled(id, signal) {
  for (const until = Date.now() + 3600e3; Date.now() < until;) {
    if (!locked() && !(app.streaming && app.streaming.chatId === id)) return true;
    await wait(1000, signal);
  }
  return false;
}
async function run(job) {
  const { signal } = job.controller;
  if (signal.aborted) { end(job); return; }
  const limits = await storeOf(), chat = chatOf(job.chatId), b = chat && findBlock(chat, job.upId);
  if (!chat || !b || chat.private || !isChatId(chat.id)) { end(job); return; }
  if (locked() || (!limits && known === undefined)) { again(job); return; }     // locked, or the server could not be asked: later
  const f = files.get(job.upId);
  if (!shouldStore(b, { account: !!ACCT, private: !!chat.private, locked: false, limits, size: f ? f.size : undefined })) { end(job); return; }
  try {
    const kind = kindOf(b), bytes = await bytesFor(b, kind, job.upId);
    if (!bytes) { end(job); return; }
    const media_type = kind === 'image' || kind === 'document' ? b.source.media_type : kind === 'text' ? 'text/plain' : typeIn(b.text);
    const stored = await upload(chat.id, bytes, { kind, media_type }, { signal, resume: job.resume });
    if (kind !== 'binary') remember(stored, bytes);
    if (kind === 'image' && makeThumb) {
      try { const t = await Promise.race([makeThumb(b), wait(15000).then(() => '')]); if (typeof t === 'string' && t && t.length <= 16384) stored.thumb = t; } catch {}
    }
    swapLater(job, stored);                              // the next file need not wait for this chat's reply to end
  } catch (e) {
    if (isAbort(e, signal)) { end(job); return; }
    // No room, no store, or a server that will not take it: the block stays in the chat, as before.
    if (['full', 'nostore', 'refused', 'signedout', 'damaged'].includes(e.kind)) { end(job); return; }
    again(job);
  }
}
// Once the chat is settled, the block becomes its reference, wherever the chat holds it, and the chat is saved (in this
// browser, and by the sync on the server) with only the reference in it.
async function swapLater(job, stored) {
  try {
    if (!await settled(job.chatId, job.controller.signal)) { removeLater(job.chatId, stored.fid); return; }
    const now = chatOf(job.chatId), cur = now && !now.private && findBlock(now, job.upId);
    if (cur && swapIn(now, job.upId, referenceOf(cur, stored))) saveChats();
    else removeLater(job.chatId, stored.fid);           // the chat or the block went meanwhile: nothing refers to the file
  } catch { removeLater(job.chatId, stored.fid); } finally { end(job); }
}
