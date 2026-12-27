// The attachments Sleutel keeps on its server for as long as their chat exists (SERVER-FILES), so that a large file
// is not kept in this browser: putting a file there, sealed part by part with a key of its own, getting its bytes back,
// the queue that swaps an attached block for its reference once the server has the file, and the move of what is still
// in the chats. The rules are in stored-rules.js; the server's side is api/lib/chat-files.js.
import { app } from './app.js';
import { emit } from './events.js';
import { S } from './settings.js';
import { ACCT, LSK, read } from './storage.js';
import { apiBytes } from './server.js';
import { saveChats } from './save.js';
import { SYNC } from './sync.js';
import { afterDelete, b64ToBytes, blockFrom, blocksWith, exportKey, fileBlocks, findBlock, importKey, INLINE_MAX, isChatId, isFid, isStored, isUpload, keyOf,
  kindOf, mapStored, movable, newFid, newKey, openPart, partFor, partsOf, plainRange, plainSize, referenceOf, RIVAL_MS, rivalOf, sameFile, sealPart, sha256Hex,
  shouldStore, sourcesOf, storedBlocks, storedRange, storedSize, swapIn, unusedFiles, unusedOf } from './stored-rules.js';

// Locked: nothing can be read, so nothing is put on the server or fetched from it.
const locked = () => !!S.lock && !app.vaultKey;
const DAY = 86400e3;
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
// it goes from the server. onProgress({sent, parts}). resume: an object of the caller's that keeps the fid, the key (as
// text, and as the key itself once made or read) and the part size of this file, so that a try after a dropped
// connection, or a page loaded again, sends only the parts the server lacks (its create answers with those it has); one
// of a file that went up whole sends none; resume.others: the upload was begun by another browser (its block kept it),
// so that this page never removes it (the other may have finished it and its chat refer to it). sha: the sha-256 of the
// bytes, when the caller has it already. onStart(upload) is awaited once the server holds the upload, before its first
// part, with what a later page needs to finish the file (see keepUpload); what it throws stops the upload, and what was
// made of it goes. Gives what the reference keeps: {v, chat, fid, kind, media_type, size, part, key, sha}, sha being
// that of the file's own bytes.
export async function upload(chat, bytes, meta, { signal, onProgress, resume = {}, sha: given, onStart } = {}) {
  if (!isChatId(chat)) throw fail('refused');                   // an id that is no id would make another address
  const limits = await storeOf();
  if (!limits) throw fail('nostore');
  if (locked()) throw fail('locked');
  if (!resume.fid || resume.size !== bytes.length || !(resume.key || resume.text)) {
    const key = await newKey();
    Object.assign(resume, { fid: newFid(), key, text: await exportKey(key), part: partFor(limits, speed), size: bytes.length });
  } else if (!resume.key) {
    try { resume.key = await importKey(resume.text); } catch { delete resume.fid; throw fail('damaged'); }
  }
  const { fid, key, text, part, size } = resume, parts = partsOf(size, part), sha = given || await sha256Hex(bytes);
  const base = `/files/${chat}/${fid}`;
  let ours = false;                                              // the server holds an upload of this fid, made by this call or an earlier one
  try {
    const made = await call('PUT', base, { json: { size: storedSize(size, part), part } }, signal);
    // A 404 here is an address the store does not take (a chat id of another form): trying again would not help.
    if (made.status === 404) throw fail('refused', 404);
    if (made.status !== 200 && made.status !== 201) throw refusal(made);
    ours = true; madeHere.add(chat + '/' + fid);
    if (onStart) await onStart({ v: 1, chat, fid, size, part, key: text, sha });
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
    return { v: 1, chat, fid, kind: meta.kind, media_type: meta.media_type, size, part, key: text, sha };
  } catch (e) {
    // What was sent of a file that will not be finished is worth nothing and holds quota: it goes (best effort). What
    // a dropped connection cut short stays for the next try. A create the server refused made nothing (a fid it has with
    // another size, say, is not this file's to remove), unless it was stopped on its way. One another browser began is
    // left to it, and to the server's rules.
    if (isAbort(e, signal) || e.kind !== 'offline') { if ((ours || isAbort(e, signal)) && !resume.others) removeLater(chat, fid); delete resume.fid; }
    throw isAbort(e, signal) ? aborted() : e;
  }
}
function removeLater(chat, fid) { remove(chat, fid).catch(() => {}); }
// The files this page put on the server (or went on with) while it is open, by keyOf: another device's upload of the same
// picture is told from them (rivalOf).
const madeHere = new Set();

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
// done): a server that cannot be reached is tried briefly, and for one file, not again for each of the others. made: the
// copies by keyOf of the file they copy.
export async function copyRefs(chat, { signal } = {}) {
  const need = sourcesOf(chat), made = new Map(), failed = [];
  // A chat whose id the store does not take (an import can hold any text there) gets no copies: it keeps the references
  // to the files of the other chat, as a file that could not be copied does, and the server keeps no such chat.
  if (!need.size || !ACCT || !isChatId(chat.id)) return { chat, failed, made };
  let gone = null;
  for (const [k, s] of need) {
    try { if (gone) throw gone; made.set(k, await copy(s, chat.id, { signal, tries: 2 })); }
    catch (e) {
      if (isAbort(e, signal)) throw aborted();
      if (away(e)) gone = e;
      failed.push({ name: (storedBlocks(chat).find(b => keyOf(b.stored) === k) || {}).fileName || 'file', kind: e.kind || 'offline' });
    }
  }
  return { chat: toCopies(chat, made), failed, made };
}
// The chat with its references to the files of other chats put to the copies made of them (made, see copyRefs). Each
// reference keeps what is its own (the mark of the privacy mask); only the place of the file changes.
const toCopies = (chat, made) => mapStored(chat, b => { const c = made.get(keyOf(b.stored)); return c ? { ...b, stored: { ...b.stored, chat: c.chat, fid: c.fid } } : b; });
// A chat that came in from elsewhere (an import) has its large files in it, as an export holds them. Once it is among
// the chats of this page, they go to the server as if they had been attached here: each gets an upId, as
// ui/attachments.js gives one, and the queue below swaps it for its reference once the server has the file. A file the
// services cannot read has no bytes in a chat, so it stays as it is.
export function keepAll(chat) {
  // An upload a block of the chat kept where it came from is not one of this chat (an export holds none, see withoutUploads).
  for (const b of fileBlocks(chat)) if (b && typeof b === 'object' && 'upload' in b) delete b.upload;
  const blocks = fileBlocks(chat).filter(b => { const k = kindOf(b); return k && k !== 'binary' && !b.web && !b.dropped && plainSize(b) > INLINE_MAX; });
  blocks.forEach(b => { b.upId = 'u' + newFid(); });
  keepOnServer(chat, blocks);
}
// The chats as their files were attached, for an export that stands on its own: every reference, in the messages and
// in the versions of the answers, becomes the block it was, with its bytes from the server (a file the services cannot
// read becomes the line that stands in for it, as it always was in a chat). The chats themselves keep their references.
// A file that could not be fetched stays a reference in the export, and is named in lost; once the server could not be
// reached, the others are not asked for (only those this page holds come back). Gives { chats, lost }. A backup
// (features/backup.js) fetches chat by chat and leaves some files out: skip(b) true keeps b as its reference without
// fetching it and without naming it lost, and across ({ gone }) keeps the failure that said the server cannot be
// reached from one call to the next, so that no later chat asks it again. Without them it does what Export needs.
export async function withFilesBack(chats, { signal, skip, across } = {}) {
  const lost = new Set(), out = [], held = across || { gone: null };
  for (const c of chats) {
    const back = new Map();
    for (const b of storedBlocks(c)) {
      if (back.has(b) || (skip && skip(b))) continue;
      try { if (held.gone && !inMemory(b)) throw held.gone; back.set(b, await materialize(b, { signal })); }
      catch (e) { if (isAbort(e, signal)) throw aborted(); if (away(e)) held.gone = e; back.set(b, b); lost.add(b.fileName || 'file'); }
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
    if (r.status === 200) { if (r.json && r.json.removed) fullUntil = 0; return !!(r.json && r.json.removed); }
    if (r.status === 404) return false;
    if (r.status !== 409 || i >= 5) throw refusal(r);
    await wait(2000);
  }
}
// Every file of a chat goes from the server, and its uploads here stop. Gives { removed, busy }: how many went, and how
// many were still coming in (a part of them on its way from another device) after it was asked again for 10 seconds.
// The attachments the chat still holds in this browser do not move there again while this page is open: a person who
// removed the files of a chat (Settings › Storage) did not ask for them to come back. Another chat here that refers to
// files of this one (a branch or an import that could not get copies of its own when it was made) gets them first; a
// file one of them still refers to after that stays, for the server's own rules (keepForOthers).
export async function removeChat(chat) {
  cancelUploads(chat); forgetChat(chat);
  if (!isChatId(chat)) return { removed: 0, busy: 0 };
  removedHere.add(chat);
  const keep = await keepForOthers(chat);
  if (keep.size) return removeEach(chat, null, keep);
  let removed = 0;
  for (let i = 0; ; i++) {
    const r = await call('DELETE', `/files/${chat}`, { json: {} });
    if (r.status === 404) return { removed, busy: 0 };
    if (r.status !== 200) throw refusal(r);
    removed += (r.json && r.json.removed) || 0;
    if (removed) fullUntil = 0;
    const busy = (r.json && r.json.busy) || 0;
    if (!busy || i >= 5) return { removed, busy };
    await wait(2000);
  }
}
// The files of a chat go one by one: those named (fids; when null, every file the server lists of the chat), but not
// those in keep. Gives { removed, busy } as removeChat does.
async function removeEach(chat, fids, keep = new Set()) {
  let list = fids;
  if (!list) {
    const r = await call('GET', '/files?chat=' + chat, {});
    if (r.status !== 200 || !r.json || !Array.isArray(r.json.files)) throw refusal(r);
    list = r.json.files.map(f => f.fid);
  }
  let removed = 0, busy = 0;
  for (const fid of new Set(list)) {
    if (!isFid(fid) || keep.has(fid)) continue;
    try { if (await remove(chat, fid)) removed++; } catch (e) { if (e.status === 409) busy++; else throw e; }
  }
  return { removed, busy };
}
// The chats here that refer to files of chat id (a branch or an import whose copies could not be made when it was made)
// get copies of their own now, so that their pictures stay when the files of id go: the copies of copyRefs, put in the
// chat as it is once they are made, and saved without a new updatedAt, as a swap is. Not in a chat that is being answered
// or edited, nor in one this browser had to shorten, nor in one the server no longer keeps (another device deleted it,
// and this page has not pulled since: saving it would put it back). A copy no chat took goes again. Gives the fids of id
// that a chat here still refers to afterwards (a copy failed, or was not tried): those stay, for the server's rules.
async function keepForOthers(id) {
  const users = () => (app.chats || []).filter(c => c && !c.private && c.id !== id && storedBlocks(c).some(b => b.stored.chat === id));
  for (const c of users()) {
    if (c._slim || busyChat(c.id) || !isChatId(c.id)) continue;
    let made; try { ({ made } = await copyRefs(c)); } catch { continue; }
    if (!made.size) continue;
    const state = await stateOf(c.id, made.values().next().value.fid), now = chatOf(c.id);
    if (now && keeps(state) && !now._slim && !busyChat(now.id)) {
      const out = toCopies(now, made);
      if (out !== now) { now.messages = out.messages; saveChats(); continue; }
    }
    for (const x of made.values()) removeLater(x.chat, x.fid);
  }
  return new Set(users().flatMap(c => storedBlocks(c).filter(b => b.stored.chat === id).map(b => b.stored.fid)));
}
// Blocks went out of a chat (blocks: those blocks; a message or a version deleted): every file of the chat that no block
// of it refers to any more goes from the server, while one that another message or version still refers to stays, and
// so does a file of another chat (a branch whose copy failed refers to the file of the chat it came from). The upload of
// a block that went stops: nothing would refer to its file. Gives how many files went.
export async function releaseFiles(chat, blocks) {
  if (!chat || chat.private || !ACCT) return 0;
  for (const b of blocks || []) { const job = b && b.upId && jobs.get(jobKey(chat.id, b.upId)); if (job && !findBlock(chat, b.upId)) stop(job); }
  let n = 0;
  for (const s of unusedOf(chat, (blocks || []).filter(isStored).map(b => b.stored))) { try { if (await remove(s.chat, s.fid)) n++; } catch {} }
  return n;
}

/* ---- what this browser notes of the files (LSK('files.v1')) ---- */
// An object, each key a note of its own: gone (the chats a person deleted here whose files are still to go), moved (how
// far the move of the files still in the chats is), me (the id of this browser in what it sends, see keepUpload). The
// notes of the sync keep only ids, and so do these.
const NOTES = LSK('files.v1');
const notes = () => { const n = read(NOTES, {}); return n && typeof n === 'object' && !Array.isArray(n) ? n : {}; };
function note(key, value) {
  const n = notes();
  if (value === undefined) delete n[key]; else n[key] = value;
  try { if (Object.keys(n).length) localStorage.setItem(NOTES, JSON.stringify(n)); else localStorage.removeItem(NOTES); } catch {}
}
// The id of this browser: an upload it left on a block (a page closed before the swap) is its own to finish or remove.
function me() {
  const id = notes().me;
  if (typeof id === 'string' && isFid(id)) return id;
  const made = newFid(); note('me', made); return made;
}

/* ---- the files of the chats a person deleted ---- */
// The chats a person deleted here whose files are still to go from the server, by id (gone): kept in this browser, so
// that a delete made offline, or just before the page was closed, takes its files along once the server has the
// delete, also after a reload. With each, the files its copy here used when it was deleted (goneFiles: the fids it
// referred to or was sending): only those go. A file of it that this page never knew of (another device sent it
// meanwhile, and may still put the chat back with it) is left to the server's rules. And when it was deleted (goneAt).
const goneNoted = () => { const g = notes().gone; return Array.isArray(g) ? g.filter(isChatId) : []; };
const noteMap = key => { const g = notes()[key]; return g && typeof g === 'object' && !Array.isArray(g) ? g : {}; };
function noteGone(ids, fids = {}, at = {}) {
  const all = { ...noteMap('goneFiles'), ...fids }, when = { ...noteMap('goneAt'), ...at }, files = {}, times = {};
  for (const id of ids) {
    if (Array.isArray(all[id])) files[id] = all[id].filter(isFid);
    if (Number.isSafeInteger(when[id])) times[id] = when[id];
  }
  note('gone', ids.length ? ids : undefined);
  note('goneFiles', Object.keys(files).length ? files : undefined);
  note('goneAt', Object.keys(times).length ? times : undefined);
}
// The files of a chat on the server that its copy here uses: those its references point to, and those its blocks are
// sending (also one whose upload has only just begun).
const ownFids = c => [...new Set([...storedBlocks(c).filter(b => b.stored.chat === c.id).map(b => b.stored.fid),
  ...fileBlocks(c).filter(b => isUpload(b.upload, c.id)).map(b => b.upload.fid), ...[...jobs.values()].filter(j => j.chatId === c.id && j.resume.fid).map(j => j.resume.fid)])];
// The chats deleted here whose files are still on the server (Settings › Storage calls them deleted chats).
export const goneIds = () => goneNoted();
// A person deleted these chats (ui/chat-menu.js, Delete all chats in ui/events.js): their files go from the server too,
// once it has the delete (removeGone), so that "This can't be undone" holds for them as well. Not those of a private
// chat, which never went anywhere, and nothing without an account or when the server keeps no files.
export function filesGoWith(chats) {
  const list = (chats || []).filter(c => c && !c.private && isChatId(c.id)), now = Date.now();
  if (!list.length || !ACCT || known === null) return;
  noteGone([...new Set([...goneNoted(), ...list.map(c => c.id)])], Object.fromEntries(list.map(c => [c.id, ownFids(c)])), Object.fromEntries(list.map(c => [c.id, now])));
}
// The files of the chats on that list go from the server once it has their delete: the delete goes up with a push, so
// this is asked after every sync that went well (filesAfterSync), the first one of a page load too. The server's list
// says whether it still keeps each chat (afterDelete): one it keeps waits for the next sync, also while the pushes of
// this page fail for a while (the pulls that go well meanwhile say nothing of the delete), for as long as the server
// keeps the files of a deleted chat (graceDays, at least a day). After that its delete is not coming from here (the sync
// did not send one, or another device put the chat again): it leaves the list, and its files stay with it. So does a
// chat that is back here, or one of which the server has no file. A removal that fails is tried again after the next
// sync. A note without a time (written by the page before this one) starts its wait now.
let removing = null, more = false;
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
  const files = r.json.files, { remove: now, wait: later } = afterDelete(gone, new Set((app.chats || []).map(c => c.id)), files), stay = new Set();
  const at = noteMap('goneAt'), since = {}, waits = Math.max(1, Number(limits.graceDays) || 0) * DAY;
  for (const id of later) {
    if (!Number.isSafeInteger(at[id])) since[id] = at[id] = Date.now();
    if (Date.now() - at[id] < waits) stay.add(id);
  }
  // Of the files its copy here used, those the server still has.
  const fids = noteMap('goneFiles'), listed = new Set(files.filter(f => f && isChatId(f.chat) && isFid(f.fid)).map(keyOf));
  for (const [i, id] of now.entries()) {
    const mine = Array.isArray(fids[id]) ? fids[id].filter(f => listed.has(id + '/' + f)) : null;
    try { if ((await removeGoneChat(id, mine)).busy) stay.add(id); }
    catch (e) { stay.add(id); if (away(e)) { now.slice(i + 1).forEach(x => stay.add(x)); break; } }    // the others after the next sync
  }
  // The list as it is now: what stays of it, and a chat deleted meanwhile.
  noteGone(goneNoted().filter(id => stay.has(id) || !gone.includes(id)), {}, since);
}
// The files of a chat a person deleted here go: those its copy used (fids; every file of it, for a note from before that
// names none), but not one another chat here still refers to (keepForOthers).
async function removeGoneChat(id, fids) {
  if (!fids) return removeChat(id);
  cancelUploads(id); forgetChat(id);
  return fids.length ? removeEach(id, fids, await keepForOthers(id)) : { removed: 0, busy: 0 };
}
// What sync says of itself (core/sync.js, 'sync-state-changed'): after a pull or a push that went well, the files of the
// chats deleted here may go, and the files still in the chats move to the server (once this device has pulled since it
// was loaded: a chat this browser had to shorten has come back whole by then).
export function filesAfterSync(state) { if (state === 'ok') { removeGone(); if (SYNC.fresh()) moveFiles(); } }
// A chat went (deleted here, or on another device: 'chats-deleted'): its uploads here stop, with what they sent (no block
// anywhere refers to a file before its swap), and the bytes this page fetched of its files leave its memory. Its files
// on the server stay for the server's own rules, unless a person deleted it here (removeGone).
export function chatsGone(ids) { for (const id of ids || []) { cancelUploads(id); forgetChat(id); } }

/* ---- what the server keeps (Settings › Storage) ---- */
// The server's list (GET /api/files): its limits, what the account uses, and every file with the state of its chat; null
// when it keeps no files (404: switched off, or an older API) or there is no account. A server that does not answer
// within 10 seconds counts as one that cannot be reached (see fail).
export async function serverFiles() {
  if (!ACCT || location.protocol === 'file:') return null;
  let r;
  try { r = await apiBytes('GET', '/files', { signal: AbortSignal.timeout(10000) }); }
  catch (e) { if (e.auth) throw fail('signedout'); if (noStore(e)) return null; throw fail('offline'); }
  if (r.status === 404) return null;
  if (r.status === 401) throw fail('signedout');
  if (r.status !== 200 || !r.json || !Array.isArray(r.json.files) || !r.json.limits) throw fail('offline', r.status);
  return r.json;
}
// Of the server's files, those no chat uses (stored-rules.js unusedFiles), not one of an upload under way here; null when
// this page cannot tell: while it is locked, before it has pulled since it was loaded (a chat may be on its way), or
// while a chat this browser had to shorten is not back whole.
export function unusedOnServer(files) {
  if (locked() || !SYNC.fresh() || (app.chats || []).some(c => c._slim)) return null;
  const going = new Set([...jobs.values()].filter(j => j.resume.fid).map(j => j.chatId + '/' + j.resume.fid));
  return unusedFiles(files, (app.chats || []).filter(c => !c.private), Date.now()).filter(f => !going.has(keyOf(f)));
}

/* ---- the queue: attached blocks that go to the server once their chat has its id ---- */
// The bytes of a file the services cannot read are not in its block: ui/attachments.js hands the file over by the upId
// of its block, until it went up (or the page is closed).
const files = new Map();
export function holdFile(upId, file) { files.set(upId, file); }
// An attachment taken off the message before it was sent (ui/composer.js): nothing of it is on the server (it goes there
// once the message is sent), and the file held for it is let go.
export function letGo(block) { if (block && block.upId && !jobFor(block.upId)) files.delete(block.upId); }
// The small picture a reference to a picture carries for the thread (ui/attachments.js makes it; main.js hands it in).
let makeThumb = null;
export function setThumbMaker(fn) { makeThumb = fn; }
// By chat and upId (a branch copies the blocks of its chat with their upIds): { chatId, upId, tries, controller, timer,
// resume, move }. move: one of the move (moveFiles), which is not tried again by itself: the next move takes it.
const jobs = new Map();
const jobKey = (chatId, upId) => chatId + ' ' + upId;
const jobFor = upId => [...jobs.values()].find(j => j.upId === upId);
// The chats whose files are on their way to the server now: core/sync.js does not call such a chat too big for the server
// while the bytes of those files are still in it (they leave it once the server has them), and says it once they went
// without that making it small enough.
const tellUploads = () => emit('uploads-changed', [...new Set([...jobs.values()].map(j => j.chatId))]);
let line = Promise.resolve();         // one file at a time
// A failed upload is tried again while the page is open, three times (a test makes the first wait shorter).
export const AGAIN = [30e3, 120e3, 600e3];
// The blocks of a message just sent in chat: every one the rules let go to the server is queued. Each stays in the chat
// as it is (its bytes inline) until the server has its file; then, when the chat and the block are still there, the
// block is replaced by its reference and the chat saved, without a new updatedAt. A file that could not go stays as it
// was, as before, and moves later (moveFiles). A large picture, PDF or text put in the message elsewhere than
// ui/attachments.js (a screenshot, a chart of Python) gets the id by which it is found again here.
export function keepOnServer(chat, blocks) {
  if (!chat || chat.private || !ACCT) { blocks.forEach(b => b && b.upId && files.delete(b.upId)); return; }
  const had = jobs.size;
  for (const b of blocks) {
    if (b && !b.upId && !b.web && !b.dropped && ['image', 'document', 'text'].includes(kindOf(b)) && plainSize(b) > INLINE_MAX) b.upId = 'u' + newFid();
    if (!b || !b.upId || jobs.has(jobKey(chat.id, b.upId)) || !kindOf(b)) continue;
    const job = { chatId: chat.id, upId: b.upId, tries: 0, controller: new AbortController(), timer: 0, resume: {} };
    jobs.set(jobKey(chat.id, b.upId), job); later(job, 0);
  }
  if (jobs.size !== had) tellUploads();
}
// The uploads of a chat stop (it was deleted, or left): what they sent goes from the server, also what a dropped
// connection cut short of one that waits to be tried again (its parts wait on the server for a try that now never comes).
export function cancelUploads(chatId) { for (const job of [...jobs.values()]) if (job.chatId === chatId) stop(job); }
function stop(job) {
  job.controller.abort();
  if (job.resume.fid) { dropFile(job.chatId, job.resume.fid); delete job.resume.fid; }
  end(job);
}
// A file this page put up for a block that will not refer to it goes from the server, unless a block of its chat refers to
// it after all (another device finished the same upload, and its copy of the chat came here meanwhile).
function dropFile(chatId, fid) {
  const c = chatOf(chatId), k = chatId + '/' + fid;
  if (c && (storedBlocks(c).some(b => keyOf(b.stored) === k) || fileBlocks(c).some(b => b.upload && b.upload.chat === chatId && b.upload.fid === fid))) return;
  removeLater(chatId, fid);
}
function later(job, ms) { clearTimeout(job.timer); job.timer = setTimeout(() => { line = line.then(() => run(job)).catch(() => {}); }, ms); }
function end(job) {
  clearTimeout(job.timer);
  if (jobs.get(jobKey(job.chatId, job.upId)) === job) { jobs.delete(jobKey(job.chatId, job.upId)); tellUploads(); }
  if (!jobFor(job.upId)) files.delete(job.upId);
}
function again(job) { if (job.move || job.tries >= AGAIN.length) { end(job); return; } later(job, AGAIN[job.tries++]); }
const chatOf = id => (app.chats || []).find(c => c.id === id) || null;
// The type a file the services cannot read was attached as, from the line that stands in for it.
const typeIn = text => (/^<file [^>]*\btype="([^"]*)"/.exec(text) || [])[1] || 'application/octet-stream';
const mediaOf = (b, kind) => kind === 'image' || kind === 'document' ? b.source.media_type : kind === 'text' ? 'text/plain' : typeIn(b.text);
// A text too long for the page to read whole (ui/attachments.js textEnds) holds only its start and its end; its file was
// handed over, and goes up whole, with the line that names it, as the text of a block that held all of it would.
async function bytesFor(b, kind, upId) {
  if (kind === 'image' || kind === 'document') return b64ToBytes(b.source.data);
  const f = files.get(upId);
  if (kind === 'text') return f ? new Uint8Array(await new Blob([`<file name="${b.fileName}">\n`, f, '\n</file>']).arrayBuffer()) : new TextEncoder().encode(b.text);
  return f ? new Uint8Array(await f.arrayBuffer()) : null;
}
// Waits until the chat is not being answered and Sleutel is unlocked: the reply in the making keeps the blocks it
// was sent with, and a locked app has no chats to change. A file of the move waits for an open editor of the chat as
// well. Gives up after an hour.
async function settled(id, signal, move) {
  for (const until = Date.now() + 3600e3; Date.now() < until;) {
    if (!locked() && !(app.streaming && app.streaming.chatId === id) && !(move && hold(id))) return true;
    await wait(1000, signal);
  }
  return false;
}
// Once the server holds the upload, before its first part goes, every block of it keeps the upload (stored-rules.js
// isUpload), saved with the chat: a page loaded again before the swap finishes it (see moveFiles and settleUploads). A
// file of the move goes into a chat that did not change here, which this page may not have heard of for a while (a tab
// in the background does not pull): the server's list of the chat's files, with the new upload in it, says first whether
// it still keeps the chat. One another device deleted is not saved here again, which would put it back on the server
// ('deleted'; the next pull takes it away here too), and one that cannot be asked waits ('later'). The same list says
// whether another device is moving the same chat right now ('rival', see stored-rules.js rivalOf): this one gives way.
// Either way the chat stays as it came, and what the server holds of this upload goes (see upload).
async function keepUpload(job, u) {
  if (job.move) {
    const list = await listOf(job.chatId), f = list.find(x => x.fid === u.fid), now = chatOf(job.chatId);
    if (!f) throw fail('later');
    if (!keeps(f.state)) throw fail('deleted');
    if (now && rivalOf(list, u.fid, now, madeHere)) throw fail('rival');
  }
  const c = chatOf(job.chatId); if (!c || c.private) return;
  marked(c, job);
  let changed = false;
  for (const b of blocksWith(c, job.upId)) if (!b.upload || b.upload.fid !== u.fid) { b.upload = { ...u, by: me() }; changed = true; }
  if (changed) saveChats();
}
// The server's list of the files of a chat (GET /api/files?chat=), each with the state of the chat as the server sees it
// ('live', 'waiting': a chat it does not know yet, 'deleted', 'trash', 'proposal'). Throws 'later' when it cannot be had.
async function listOf(chat) {
  let r; try { r = await apiBytes('GET', '/files?chat=' + chat); } catch { throw fail('later'); }
  if (r.status !== 200 || !r.json || !Array.isArray(r.json.files)) throw fail('later', r.status);
  return r.json.files;
}
// The state of the chat of a file the server holds ('gone' when it does not list that file), or null when it cannot be
// asked; and whether that is a chat the server keeps, so that a chat saved here does not undo a delete made elsewhere.
async function stateOf(chat, fid) { try { const f = (await listOf(chat)).find(x => x.fid === fid); return f ? f.state : 'gone'; } catch { return null; } }
const keeps = state => state === 'live' || state === 'waiting';
// The upload of a block that will not be finished: its blocks no longer keep it.
function forgetUpload(chatId, upId) {
  const c = chatOf(chatId); if (!c) return;
  let changed = false;
  for (const b of blocksWith(c, upId)) if ('upload' in b) { delete b.upload; changed = true; }
  if (changed) saveChats();
}
// One file: its block goes to the server and becomes its reference (swapLater). Says how it went: 'done' (on its way to
// the swap), 'gone' (the chat or the block is gone, or does not go to the server), 'later' (locked, or the server could
// not be asked), 'stopped', or the kind of the failure (see fail).
async function run(job) {
  const { signal } = job.controller;
  if (signal.aborted) { end(job); return 'stopped'; }
  const limits = await storeOf(), chat = chatOf(job.chatId), b = chat && blockOf(chat, job);
  if (!chat || !b || chat.private || !isChatId(chat.id)) { end(job); return 'gone'; }
  if (locked() || (!limits && known === undefined)) { again(job); return 'later'; }     // locked, or the server could not be asked: later
  const f = files.get(job.upId);
  if (!shouldStore(b, { account: !!ACCT, private: !!chat.private, locked: false, limits, size: f ? f.size : undefined })) { end(job); return 'gone'; }
  try {
    const kind = kindOf(b), bytes = await bytesFor(b, kind, job.upId);
    if (!bytes) { end(job); return 'gone'; }
    const media_type = mediaOf(b, kind), sha = await sha256Hex(bytes), now = chatOf(job.chatId), cur = now && blockOf(now, job);
    if (!cur) { end(job); return 'gone'; }
    // The chat has a file of these bytes on the server already: the block refers to that one, while the server has it
    // (a reference can be left of files a person removed).
    const same = kind !== 'binary' && sameFile(now, sha, kind);
    if (same && await whole(now.id, same.fid)) { const { how: _how, namesRead: _read, up: _up, ...file } = same; swapLater(job, file, false); return 'done'; }
    // An upload the block kept from a page before (or another device) goes on with the same fid. One another browser
    // began is left to it for ten minutes: it is moving this chat too, and will swap the file in, which the sync brings
    // here. Two devices that change the chat at the same time would undo one another (the later push wins), and the file
    // whose swap was undone would be moved once more. After that this page goes on with it (that browser was closed, say).
    const u = cur.upload;
    if (!job.resume.fid && isUpload(u, now.id) && u.size === bytes.length && u.sha === sha) {
      if (u.by !== me()) {
        if (!seenAt.has(u.fid)) seenAt.set(u.fid, Date.now());
        if (Date.now() - seenAt.get(u.fid) < RIVAL_MS) { end(job); return 'rival'; }
      }
      Object.assign(job.resume, { fid: u.fid, text: u.key, part: u.part, size: u.size, others: u.by !== me() });
    }
    const stored = await upload(now.id, bytes, { kind, media_type }, { signal, resume: job.resume, sha, onStart: x => keepUpload(job, x) });
    if (kind !== 'binary') remember(stored, bytes);
    if (kind === 'image' && makeThumb) {
      try { const t = await Promise.race([makeThumb(b), wait(15000).then(() => '')]); if (typeof t === 'string' && t && t.length <= 16384) stored.thumb = t; } catch {}
    }
    swapLater(job, stored, true);                       // the next file need not wait for this chat's reply to end
    return 'done';
  } catch (e) {
    if (isAbort(e, signal)) { end(job); return 'stopped'; }
    // The server no longer keeps the chat, or another device is moving the same file: the chat is not touched.
    if (e.kind === 'deleted' || e.kind === 'rival') { end(job); return e.kind; }
    // No room, no store, or a server that will not take it: the block stays in the chat, as before.
    if (['full', 'nostore', 'refused', 'signedout', 'damaged'].includes(e.kind)) { forgetUpload(job.chatId, job.upId); end(job); return e.kind; }
    again(job);
    return e.kind || 'offline';
  }
}
// Whether the server has this file of the chat, finished.
async function whole(chat, fid) {
  try { const r = await apiBytes('GET', '/files?chat=' + chat); return r.status === 200 && !!r.json && Array.isArray(r.json.files) && r.json.files.some(f => f.fid === fid && f.done > 0); }
  catch { return false; }
}
// Once the chat is settled, the block becomes its reference, wherever the chat holds it, and the chat is saved (in this
// browser, and by the sync on the server) with only the reference in it. ours: the file was put up for this block, and
// goes when the block is no longer there to refer to it.
// A file of the move swaps in only while the server keeps the chat (see keepUpload): the server is asked once the chat is
// settled, and the chat must still be settled after the answer. One whose chat it no longer keeps goes; one that cannot
// be asked stays, with the upload its block keeps, for the next move to swap in.
async function swapLater(job, stored, ours) {
  const drop = () => { if (ours) dropFile(job.chatId, stored.fid); };
  try {
    for (;;) {
      if (!await settled(job.chatId, job.controller.signal, job.move)) { drop(); return; }
      if (!job.move) break;
      const state = await stateOf(job.chatId, stored.fid);
      if (state === null) return;
      if (!keeps(state)) { if (ours && !job.resume.others) removeLater(job.chatId, stored.fid); return; }
      if (!locked() && !busyChat(job.chatId)) break;
    }
    const now = chatOf(job.chatId); if (now) marked(now, job);
    const cur = now && !now.private && findBlock(now, job.upId);
    if (cur && swapIn(now, job.upId, referenceOf(cur, stored))) { saveChats(); if (job.move) moved(); }
    else drop();                                        // the chat or the block went meanwhile: nothing refers to the file
  } catch { drop(); } finally { end(job); }
}

/* ---- the move: the large files still in the chats go to the server ---- */
// The pictures, PDFs and texts a page from before kept in the chats, or whose upload failed (stored-rules.js movable),
// go to the server as an attached one does, one file at a time, each block becoming its reference and the chat saved
// after each (updatedAt stays): this browser, its vault and the chats on the server then keep the references only. In
// every chat this page holds but a private one; a chat this browser had to shorten once it is back whole. Only with the
// store, online and unlocked; a chat that is being answered or edited waits. It starts after the first pull of a page
// load and goes on after every sync that went well (filesAfterSync); a reload in the middle goes on with the same file,
// which its block keeps (keepUpload). How far it is: n files moved of m, kept in LSK('files.v1').moved over a reload, and
// why it waits ('offline', 'busy': a chat is being answered or edited, 'slim': a chat this browser had to shorten is not
// back yet, 'full': no room on the server, 'signedout', 'locked'), or '' while it goes on. Settings › Storage shows it
// ('files-moving').
const MOVE = { n: 0, m: 0, why: '' };
{ const m = notes().moved; if (m && Number.isSafeInteger(m.n) && Number.isSafeInteger(m.m) && m.n >= 0 && m.m >= m.n) Object.assign(MOVE, { n: m.n, m: m.m }); }
export const moveState = () => ({ ...MOVE });
// What else keeps the blocks of a chat as they are for now: an open editor of one of its questions (main.js hands it in).
let hold = () => false;
export function setMoveHold(fn) { hold = typeof fn === 'function' ? fn : () => false; }
const busyChat = id => (app.streaming && app.streaming.chatId === id) || !!hold(id);
function tell(why, left) {
  if (left !== undefined) {
    if (!left && !why) { MOVE.n = 0; MOVE.m = 0; } else MOVE.m = Math.max(MOVE.m, MOVE.n + left);
  }
  MOVE.why = why;
  note('moved', MOVE.m ? { n: MOVE.n, m: MOVE.m } : undefined);
  emit('files-moving', moveState());
}
// One more moved; once all that were found have, the move is done, and nothing more is said of it.
function moved() {
  MOVE.n++;
  if (MOVE.n >= MOVE.m) { MOVE.n = 0; MOVE.m = 0; }
  note('moved', MOVE.m ? { n: MOVE.n, m: MOVE.m } : undefined);
  emit('files-moving', moveState());
}
// Blocks the server would not take this page load (refused, or damaged: by chat and upId, or the block itself when it has
// no upId), chats whose files a person removed, and chats the server no longer keeps (another device deleted them, and
// this page has not heard it yet): the next move leaves them. A chat another device is moving (rivalOf) waits two minutes,
// by chat id (a pull replaces the chat object), by when that device's references have usually come here. After the server said it has no room, the move waits
// a quarter of an hour (or until files went), so that it does not ask again and again for an upload that cannot begin.
const skipped = new Set(), removedHere = new Set(), elsewhere = new Set(), refusedBlocks = new WeakSet(), giveWay = new Map();
const seenAt = new Map();             // fid -> when this page first saw another browser's upload of it on a block (see run)
let fullUntil = 0;
let moving = null, moveMore = false;
export function moveFiles() {
  if (moving) { moveMore = true; return moving; }
  moving = (async () => { try { do { moveMore = false; await moveOnce(); } while (moveMore); } catch {} finally { moving = null; } })();
  return moving;
}
async function moveOnce() {
  if (!ACCT || location.protocol === 'file:') return;
  if (locked()) { tell('locked'); return; }
  const limits = await storeOf();
  if (!limits) { if (known !== null && MOVE.m) tell('offline'); return; }   // no store: nothing moves, and there is nothing to say
  await settleUploads(limits);
  for (;;) {
    if (locked()) { tell('locked'); return; }
    if (!navigator.onLine) { tell('offline', toMove(limits).left); return; }
    const { next, busy, slim, left } = toMove(limits);
    if (next && Date.now() < fullUntil) { tell('full', left); return; }
    if (!next) { tell(busy ? 'busy' : slim ? 'slim' : '', left); return; }
    tell('', left);
    const r = await moveOne(next);
    if (r === 'full') fullUntil = Date.now() + 15 * 60e3;
    if (['offline', 'full', 'signedout', 'nostore', 'locked', 'later'].includes(r)) { tell(r === 'later' || r === 'nostore' ? 'offline' : r, toMove(limits).left); return; }
  }
}
// What is left to move: the next block that can go now, whether a chat waits because it is being answered or edited
// (busy) or because this browser had to shorten it (slim), and how many blocks are left (those on their way included).
function toMove(limits) {
  let next = null, busy = false, slim = false, left = 0;
  for (const c of app.chats || []) {
    if (c.private || !isChatId(c.id) || removedHere.has(c.id) || elsewhere.has(c.id)) continue;
    if (c._slim) { slim = true; continue; }
    for (const b of movable(c)) {
      if (!shouldStore(b, { account: true, limits }) || skipped.has(jobKey(c.id, b.upId || '')) || refusedBlocks.has(b)) continue;
      const job = (b.upId && jobs.get(jobKey(c.id, b.upId))) || moveJobOf(b);
      if (job && !job.move) continue;                    // the queue of a sent message has it
      left++;
      if (job || giveWay.get(c.id) > Date.now()) continue;  // moved, its swap waits; or another device moves the chat
      if (busyChat(c.id)) busy = true; else if (!next) next = { chat: c, block: b };
    }
  }
  return { next, busy, slim, left };
}
// One block of the move goes up as one of a sent message does (run). It gets the id by which it is found again, as an
// attached one has (its chat may be replaced by a sync meanwhile), only with the first save that changes the chat for the
// move (keepUpload, or the swap): until then the chat is as it came, so that a push meanwhile does not send it again for
// nothing, and a delete pulled from another device still applies to it here (core/sync-rules.js p1Tombstone). Until
// then the job knows the block by itself.
async function moveOne({ chat, block }) {
  const job = { chatId: chat.id, upId: block.upId || 'u' + newFid(), tries: 0, controller: new AbortController(), timer: 0, resume: {}, move: true, block: block.upId ? null : block };
  jobs.set(jobKey(chat.id, job.upId), job); tellUploads();
  const r = await (line = line.then(() => run(job)).catch(() => 'offline'));
  if (r === 'refused' || r === 'damaged') { skipped.add(jobKey(chat.id, job.upId)); refusedBlocks.add(block); }
  if (r === 'deleted') elsewhere.add(chat.id);
  if (r === 'rival') giveWay.set(chat.id, Date.now() + 120e3);
  return r;
}
// The block of a job in a chat: by its upId, or (a block of the move that has none yet) the block itself while the chat
// holds it; that block gets the upId of its job; and the job of the move of a block without one.
const blockOf = (chat, job) => findBlock(chat, job.upId) || (job.block && fileBlocks(chat).includes(job.block) ? job.block : null);
function marked(chat, job) { const b = job.block && blockOf(chat, job); if (b && !b.upId) b.upId = job.upId; }
const moveJobOf = b => [...jobs.values()].find(j => j.move && j.block === b) || null;
// The uploads a page closed or loaded again before their swap left on their blocks (keepUpload), with no job of this page
// for them. A picture, PDF or text goes on with the move, with the same fid. A file the services cannot read has no bytes
// here to send again: when the server has it whole its reference takes the block's place; what went of it goes when this
// browser sent it (another device may still be sending), and the block forgets it. An upload that does not belong to its
// block's chat (a branch copied the block while its file was going up) is forgotten, and so is one the move will not take
// on: what went of it goes. Not in a chat the server no longer keeps (finishBinary).
async function settleUploads(limits) {
  for (const c of app.chats || []) {
    if (c.private || c._slim || !isChatId(c.id)) continue;
    for (const b of new Set(fileBlocks(c))) {
      if (!b.upload || (b.upId && jobs.has(jobKey(c.id, b.upId)))) continue;
      const u = b.upload;
      if (!b.upId || !isUpload(u, c.id)) { delete b.upload; saveChats(); continue; }
      if (kindOf(b) === 'binary') { if (!files.has(b.upId)) await finishBinary(c.id, b.upId, u); continue; }
      if (!movable(c).includes(b) || !shouldStore(b, { account: true, limits })) { if (u.by === me()) removeLater(c.id, u.fid); forgetUpload(c.id, b.upId); }
    }
  }
}
async function finishBinary(chatId, upId, u) {
  let r; try { r = await apiBytes('GET', '/files?chat=' + chatId); } catch { return; }
  if (r.status !== 200 || !r.json || !Array.isArray(r.json.files)) return;
  const f = r.json.files.find(x => x.fid === u.fid), now = chatOf(chatId), cur = now && findBlock(now, upId);
  if (!cur || !cur.upload || cur.upload.fid !== u.fid) return;                     // changed meanwhile
  if (f && !keeps(f.state)) { elsewhere.add(chatId); return; }                     // deleted elsewhere: saving it here would put it back
  if (f && f.done > 0 && f.size === storedSize(u.size, u.part)) {
    if (swapIn(now, upId, referenceOf(cur, { v: 1, chat: chatId, fid: u.fid, kind: 'binary', media_type: typeIn(cur.text), size: u.size, part: u.part, key: u.key, sha: u.sha }))) saveChats();
    return;
  }
  if (f && u.by !== me()) return;                       // another device may still be sending it
  if (f) { try { await remove(chatId, u.fid); } catch { return; } }
  forgetUpload(chatId, upId);
}
