// What is typed and attached in the message box and not sent yet, kept per chat (and for the chat not started yet), so
// that a switch to another chat, a new chat, a reload or a lock loses none of it. Kept in this browser alone: never synced,
// sealed while encryption is on, and never for a private chat.
import { $ } from '../core/dom.js';
import { on } from '../core/events.js';
import { app } from '../core/app.js';
import { ACCT, LSK } from '../core/storage.js';
import { S } from '../core/settings.js';
import { seal, unseal } from '../core/seal.js';
import { letGo } from '../core/stored.js';
import { STAND_IN } from '../core/stored-rules.js';
import { toast } from './toast.js';

// One value holds every draft of this browser: { v: 1, lock: '', drafts: { <key>: { text, files: [{ name, block }], at,
// left?: [names], lost?: length } } }; with encryption on the same { v, drafts } sealed with the key of the lock, as
// { v: 1, lock: <its salt>, iv, data }. A key is the id of a chat, or 'new' for the chat that is not started yet. It is a
// small blob of its own, not part of the vault: core/vault.js seals every chat at each write, which for every word typed
// would be slow. Nothing of it reaches the server or another device, nor Export chats: each browser keeps its own.
const LS_DRAFTS = LSK('drafts.v1'), DRAFT_MS = 400, DRAFTS_MAX = 1e6, FILES_KEEP = 4e5;

// drafts: key -> { text, files, seen, at, left?, lost?, foreign? }, files being the very list app.pendingFiles was (or is)
// for that box, seen a copy of it as it was taken; foreign: another tab wrote it while the box showing that key kept words
// of its own, so none of them are in it (reread). dirty: the keys this tab changed and has not written yet, with when (a
// key without a draft was dropped then): a write puts only those in, so that two tabs never wipe each other's drafts.
const drafts = new Map(), dirty = new Map();
// shown: the key the box shows; null for a box that is not kept (a private chat, or a new chat while Private is on:
// shownPrivate is the id of that private chat, '' for the new one); undefined until it was filled or adopted once after
// a page start or an unlock; LEFT between leaveBox and fillBox. filled: what fillBox (or an adoption) put in the box, to
// tell whether anything was typed or attached since.
const LEFT = Symbol('left');
let shown, shownPrivate = '', filled = null, stale = false;
// boxList: the list of files the box held when follow() last looked. A send gives the box a new one (chat/send.js submit);
// the files still being read for the old one then come with the next message (app.reading: ui/attachments.js addFiles).
let boxList = null;
// joined: the box went to a key with a draft of its own and was joined with it (move): that draft as it was and the box's
// own part, so that a move straight back with nothing typed since (Undo of a delete) puts each back where it was written.
let joined = null;
// wrote: the box as this tab last wrote it for the key it shows, and what the storage took of it (done, once written: the
// text unless it was too long, and the blocks of the files kept). Another tab that drops that draft (it sent it, or took
// it out of its box) takes the same out of this box when nothing was typed or attached here since (reread).
let wrote = null;
// base: the key the box was last filled for with a draft, and that draft's time. What this tab writes for that key names
// it (from), so that the tab whose words those were knows that this box showed them and went on from them (reread).
let base = null;
// loaded: the stored drafts were read (at the start, or at the unlock); before that nothing is written, so that an unlock
// or a lock change never writes an empty list over them. gone: the page leaves for good and writes nothing more.
// yielded: the storage refused the chats or the vault, and the drafts gave them their room. storedLock: the lock the
// stored value names as this tab last read or wrote it ('' readable, null when there is none).
let loaded = false, gone = false, yielded = false, storedLock = null;
let timer = 0, queue = Promise.resolve(), busy = 0;
// ui/composer.js draws the chips and sizes the box when a draft from elsewhere is put in it (that module imports this one).
let repaint = () => {};
export function setRepaint(fn) { repaint = fn; }

const locked = () => !!S.lock && !app.vaultKey;
// Another account took the place of the one this page holds the data of (core/account.js switchAccount: the first sign-in
// moved the drafts to the account, and the page reloads): the page is leaving, and writes nothing more under the old name.
const mine = () => { try { return (localStorage.getItem('sleutel.account') || '') === ACCT; } catch { return false; } };
const ready = () => loaded && !gone && !locked();
const tagNow = () => (S.lock ? S.lock.salt : '');
const isObj = v => !!v && typeof v === 'object' && !Array.isArray(v);
const box = () => $('input');
const openNow = () => (app.currentId ? (app.chats || []).find(c => c.id === app.currentId) : null) || null;
// The key of the box of what is open: the chat, unless it is private; else 'new', unless Private is on. null: not kept.
export function keyNow() {
  const chat = openNow();
  if (chat) return chat.private ? null : chat.id;
  return app.privateNext ? null : 'new';
}
const privateNow = () => { const c = openNow(); return c && c.private ? c.id : ''; };
// A file still being read for a list counts as one in it: a box with one is not empty, and keeps its draft.
const readingFor = list => app.reading.some(e => e.list === list && !e.gone);
const goneAll = list => { for (const e of app.reading) if (e.list === list) e.gone = true; };
const emptyBox = () => !box().value.trim() && !app.pendingFiles.length && !readingFor(app.pendingFiles);
const snapshot = () => ({ text: box().value, files: app.pendingFiles, n: app.pendingFiles.length });
const asFilled = () => !!filled && box().value === filled.text && app.pendingFiles === filled.files && app.pendingFiles.length === filled.n && !readingFor(app.pendingFiles);
const same = (a, b) => a.length === b.length && a.every((x, i) => x === b[i]);
const hasContent = d => !!d && (!!d.text.trim() || d.files.length > 0 || !!d.lost || !!(d.left && d.left.length));

/* ---- the drafts in this tab ---- */

function mark(key, at = Date.now()) { dirty.set(key, at); schedule(); }
// A box emptied (sent, or everything taken out of it) or gone elsewhere drops its draft only when that draft is one it
// showed: one that another tab wrote meanwhile holds that tab's words, never in this box, and stays for it.
const foreign = key => { const d = drafts.get(key); return !!d && !!d.foreign; };
function put(key, text, files) {
  if (!text.trim() && !files.length && !readingFor(files)) { if (!foreign(key)) drop(key); return; }
  const was = drafts.get(key);
  if (was && was.text === text && was.files === files && same(was.seen, files)) return;
  // Another tab went on from what this box holds as this tab wrote it (over, reread): its draft is not written over.
  if (was && was.over && key === shown && asWrote()) return;
  const at = Date.now();
  drafts.set(key, { text, files, seen: files.slice(), at });
  mark(key, at);
}
// A draft dropped because its chat went lets go of the files held for its blocks (core/stored.js), as Remove on a chip
// does; one whose box was emptied (sent, or everything taken out of it) has nothing left to let go of.
function drop(key, release = false) {
  const was = drafts.get(key);
  if (!was) return;
  drafts.delete(key);
  if (release) { for (const f of was.files) letGo(f && f.block); goneAll(was.files); }
  mark(key);
}
// What the box holds becomes the draft of the key it shows (or the draft goes, when the box is empty).
function take() { if (typeof shown === 'string') put(shown, box().value, app.pendingFiles); }
// The box is left: a box that is not kept ends with what it held, the files held for its blocks included, and the files
// still being read for it add nothing.
function leave() {
  if (shown === null) { for (const f of app.pendingFiles) letGo(f && f.block); goneAll(app.pendingFiles); }
  else take();
}
function fill(key, priv) {
  const d = typeof key === 'string' ? drafts.get(key) : null;
  if (d) { delete d.foreign; delete d.over; }   // the box shows it now
  base = d ? { key, at: d.at } : null;
  shown = key; shownPrivate = priv;
  box().value = d ? d.text : '';
  app.pendingFiles = d ? d.files : []; boxList = app.pendingFiles;
  filled = snapshot(); stale = true;
  // What this browser could not keep of it is said once, and the draft is written again without the note (its time
  // stays: another tab that still holds the whole of it keeps its own).
  if (d && (d.lost || (d.left && d.left.length))) { notKept(d); delete d.lost; delete d.left; dirty.set(key, d.at); schedule(); }
  return true;
}
function notKept(d) {
  if (d.lost) { toast('What you wrote here was too long to keep in this browser.'); return; }
  const n = d.left.length;
  toast(n === 1 ? `${d.left[0]} was not kept with what you wrote here: add it again.` : `${d.left[0]} and ${n - 1} more were not kept with what you wrote here: add them again.`);
}

// The box follows what is open. X is the key it shows, Y that of what is open now. When X is a chat still in the list (it
// was archived, a project picked in the list hides it, Undo of a delete put another chat in its place), or a private box
// meets a chat, the box switches as leaveBox and fillBox do: X keeps its draft, and what a box not kept held is kept
// nowhere. Otherwise the box stays as it is and its draft moves to Y: a new chat that a send made a chat of, Private
// turned on or off, the open chat deleted (here, or on another device) and put back by Undo. Gives whether the box changed.
export function follow() {
  if (!ready()) return false;
  const changed = stale; stale = false;
  // A send emptied the box into a new list while files of the old one were still being read: they come with the next
  // message, as they did before. Nothing sends so today: Send, Enter and a hands-free send wait until the files of the box
  // are read (ui/composer.js readingHere), and a run of Python sends its result as a message of its own and leaves the box
  // as it is (chat/send.js submit with { text, files }). The guard stays for submit, which empties the box only once its
  // questions (a saved password or key in the text, the monthly budget) are answered: a file that came into the box while
  // one waited, or a way to send added later that does not wait, would otherwise be lost without a word.
  if (boxList && app.pendingFiles !== boxList && shown !== undefined && shown !== LEFT) for (const e of app.reading) if (e.list === boxList && !e.gone) e.list = app.pendingFiles;
  boxList = app.pendingFiles;
  const y = keyNow(), yp = y === null ? privateNow() : '';
  // Not filled since the page started or was unlocked: an empty box gets the draft of what is open; a box that holds
  // something (ui/lock.js takeBack gave it back) is adopted as it is.
  if (shown === LEFT || (shown === undefined && emptyBox())) { fill(y, yp); stale = false; return true; }
  if (shown === undefined) { shown = y; shownPrivate = yp; filled = snapshot(); return changed; }
  const x = shown;
  if (x === y && (x !== null || shownPrivate === yp)) return changed;
  if (x === null && y === null && shownPrivate === '') { shownPrivate = yp; return changed; }   // the private new chat started
  const kept = x !== null && (app.chats || []).some(c => c.id === x && !c.private);
  if (kept || (x === null && (shownPrivate !== '' || y !== 'new'))) { leave(); fill(y, yp); stale = false; return true; }
  return move(y, yp) || changed;
}
function move(y, yp) {
  const x = shown, was = asFilled() || emptyBox(), j = joined;
  joined = null;
  // Straight back to where the box came from when it was joined, with nothing typed or attached since (Undo of a delete
  // while the new chat had a draft of its own): that draft is its own again, and the box holds only its own part.
  if (j && j.into === x && j.from === y && box().value === j.text && app.pendingFiles === j.list && same(app.pendingFiles, j.files)) {
    drafts.set(x, { text: j.own.text, files: j.own.files, seen: j.own.files.slice(), at: Date.now() }); mark(x);
    app.pendingFiles.splice(0, j.theirs); box().value = j.mine;
    shown = y; shownPrivate = yp;
    if (j.was) filled = snapshot();
    put(y, box().value, app.pendingFiles);
    return true;
  }
  // Private turned on in a new chat whose draft nothing was typed into since it was filled: the draft is put aside for
  // the next ordinary new chat, and the private chat starts with an empty box. What is typed after goes with it.
  if (x === 'new' && y === null && asFilled()) {
    shown = null; shownPrivate = yp;
    const had = !emptyBox();
    box().value = ''; app.pendingFiles = []; boxList = app.pendingFiles; filled = snapshot();
    return had;
  }
  if (typeof x === 'string' && !foreign(x)) drop(x);
  shown = y; shownPrivate = yp;
  if (y === null) return false;
  // The key the box goes to has a draft of its own: the two are joined, that draft first, a blank line, then the box.
  const there = drafts.get(y);
  let changed = false;
  if (there && (there.text.trim() || there.files.length)) {
    const mine = box().value, text = !mine.trim() ? there.text : !there.text.trim() || there.text === mine ? mine : `${there.text}\n\n${mine}`;
    const theirs = there.files.filter(f => !app.pendingFiles.includes(f));
    if (theirs.length) { app.pendingFiles.unshift(...theirs); changed = true; }
    if (text !== mine) { box().value = text; changed = true; }
    if (changed && typeof x === 'string') joined = { from: x, into: y, own: { text: there.text, files: there.files }, mine, theirs: theirs.length, was, text: box().value, list: app.pendingFiles, files: app.pendingFiles.slice() };
  }
  if (was) filled = snapshot();
  put(y, box().value, app.pendingFiles);
  return changed;
}

/* ---- what ui/navigation.js, ui/composer.js, ui/lock.js and ui/events.js call ---- */

// openChat and newChat: the box is left before what is open changes, and filled once it changed.
export function leaveBox() {
  if (!ready()) return;
  follow(); leave(); shown = LEFT;
}
export function fillBox() {
  // Locked: as before there were drafts, the files of the box do not go along to the chat that opens.
  if (!ready()) { app.pendingFiles = []; return; }
  if (shown !== LEFT) { follow(); leave(); }
  fill(keyNow(), privateNow());
}
// The box changed (typed into, written by a feature, a file added or removed): written DRAFT_MS after the last change.
export function boxChanged() {
  if (!ready() || shown === null) return;
  if (typeof shown === 'string') {
    const d = drafts.get(shown), t = box().value, f = app.pendingFiles;
    if (d ? d.text === t && d.files === f && same(d.seen, f) : !t.trim() && !f.length) return;
  }
  schedule();
}
// A list of files changed outside the box's own paths: a file that was still being read landed in the list it was
// attached to (ui/attachments.js), also when that box went to another chat meanwhile. The draft holding it is written.
export function filesChanged(list) {
  if (!ready() || !Array.isArray(list)) return;
  if (list === app.pendingFiles) { boxChanged(); return; }
  for (const [k, d] of drafts) if (d.files === list) { const at = Date.now(); d.seen = list.slice(); d.at = at; mark(k, at); return; }
}
// How many drafts hold something (the Sign out question names them).
export function draftCount() {
  if (!ready()) return 0;
  if (follow()) repaint();
  take();
  let n = 0;
  for (const d of drafts.values()) if (hasContent(d)) n++;
  return n;
}
// Lock now: what is written and the key in hand are taken at once, and sealed with that key, so that the lock can take
// the key at once (ui/lock.js lockNow waits for this once the vault is sealed).
export function flushDrafts() { return flush(); }
// Locked: the drafts in memory go, with the files held for them, but not those of the open box (ui/lock.js keeps that
// box while locked and gives it back at the unlock).
export function forgetDrafts() {
  clearTimeout(timer); timer = 0;
  for (const [k, d] of drafts) if (k !== shown) { for (const f of d.files) letGo(f && f.block); goneAll(d.files); }
  // A private box is not kept by the lock either: what is still being read for it adds nothing.
  if (shown === null && boxList) goneAll(boxList);
  drafts.clear(); dirty.clear(); shown = undefined; shownPrivate = ''; filled = null; joined = null; wrote = null; base = null; loaded = false;
}
// Unlocked with key (ui/lock.js openHere): the stored drafts are opened. Readable ones from before encryption was on are
// taken and written sealed; one this key cannot open counts as empty and is replaced at the next write. The box is not
// touched: what the lock kept comes back with it, an empty box is filled at the first paint (follow).
export async function openDrafts(key) {
  if (gone) return;
  const v = readStored(), tag = tagNow();
  let got = null;
  if (v && !v.lock) got = v.drafts;
  else if (v && v.lock === tag && key) { try { got = (await unseal(v, key)).drafts; } catch { got = null; } }
  if (gone) return;
  drafts.clear(); dirty.clear();
  takeIn(got);
  storedLock = v ? v.lock || '' : null;
  loaded = true; shown = undefined; shownPrivate = ''; filled = null; joined = null; wrote = null; base = null;
  if (v && !v.lock && tag) rewrite();
}

/* ---- writing ---- */

function schedule() {
  if (!ready()) return;
  clearTimeout(timer);
  timer = setTimeout(() => { timer = 0; flush(); }, DRAFT_MS);
}
// Writes what changed (all: every draft of this tab, in place of what is stored). The key and the lock are taken now; with
// the lock off and no write under way it is done in this task, so that a reload or a closed tab keeps what was typed a
// moment before (pagehide). A sealed write ends once the sealing does, which a page that unloads may not wait for.
function flush(all = false) {
  clearTimeout(timer); timer = 0;
  if (!ready() || yielded) return queue;
  if (follow()) repaint();
  take();
  if (!dirty.size && !all) return queue;
  const key = app.vaultKey, tag = tagNow();
  const items = (all ? [...drafts].map(([k, d]) => [k, d.at]) : [...dirty]).map(([k, at]) => {
    const d = drafts.get(k);
    const from = k === shown && base && base.key === k ? base.at : d && d.from;
    return [k, at, d && hasContent(d) ? { text: d.text, files: d.files.slice(), at: d.at, left: d.left, lost: d.lost, from } : null];
  });
  dirty.clear();
  const w = typeof shown === 'string' && items.some(([k]) => k === shown) ? { key: shown, at: (drafts.get(shown) || {}).at, ...snapshot(), seen: app.pendingFiles.slice(), done: false } : null;
  if (w) wrote = w;
  if (!tag && !busy) { writeOpen(items, all, w); return queue; }
  busy++;
  // A sealed write that fails leaves no readable copy behind either (writeSealed).
  queue = queue.then(() => (tag ? writeSealed(items, all, key, tag, w) : writeOpen(items, all, w)))
    .catch(() => { if (tag && !gone && tagNow() === tag) dropReadable(); back(items); }).finally(() => { busy--; });
  return queue;
}
// A write that could not be done keeps its keys for the next one, which the next change of a draft starts.
function back(items) { for (const [k, at] of items) if (!dirty.has(k)) dirty.set(k, at); }
// What the storage took of the box's draft (w, from flush): its text unless it was too long, and the files kept. A newer
// draft of another tab kept in its place (merge) holds none of this box's words or files.
function took(w, what) {
  if (!w) return;
  const d = what[w.key];
  w.done = true; w.textKept = isObj(d) && !d.lost && d.text === w.text;
  w.kept = new Set(isObj(d) && Array.isArray(d.files) ? d.files.map(f => f.block) : []);
}
function readStored() {
  let raw = null;
  try { raw = localStorage.getItem(LS_DRAFTS); } catch {}
  if (!raw) return null;
  try { const v = JSON.parse(raw); return isObj(v) && v.v === 1 ? { ...v, lock: typeof v.lock === 'string' ? v.lock : '' } : { lock: '' }; } catch { return { lock: '' }; }
}
// Each key this tab changed goes in when it is not older than the stored one (a dropped draft is removed).
function merge(base, items) {
  const out = isObj(base) ? { ...base } : {};
  for (const [k, at, d] of items) {
    const s = out[k];
    if (isObj(s) && Number.isFinite(s.at) && s.at > at) continue;
    if (d) out[k] = d; else delete out[k];
  }
  return out;
}
// At most DRAFTS_MAX characters, newest first: a text is kept whole while it fits, else that draft stays in this tab
// only and is written as { at, lost }; the files while all of them stay under FILES_KEEP. A file that does not fit, one
// whose bytes are only in this page (fileRef) and a binary stand-in stay in this tab only, their names in left. A preview
// is never stored.
const sizeOf = b => 200 + (typeof b.text === 'string' ? b.text.length : 0) + (isObj(b.source) && typeof b.source.data === 'string' ? b.source.data.length : 0);
function fit(all) {
  const out = {};
  let room = DRAFTS_MAX, fileRoom = FILES_KEEP;
  const list = Object.entries(all).filter(([, d]) => isObj(d)).sort((a, b) => (b[1].at || 0) - (a[1].at || 0));
  for (const [k, d] of list) {
    const at = Number.isFinite(d.at) ? d.at : 0, text = typeof d.text === 'string' ? d.text : '', size = JSON.stringify(text).length + k.length + 60;
    if (d.lost || size > room) { out[k] = { at, lost: d.lost || text.length }; room -= k.length + 60; continue; }
    room -= size;
    const files = [], left = Array.isArray(d.left) ? d.left.map(String) : [];
    for (const f of Array.isArray(d.files) ? d.files : []) {
      const b = f && f.block;
      if (!isObj(b)) continue;
      const name = String(f.name || b.fileName || 'file'), n = sizeOf(b) + name.length;
      if (b.fileRef || (b.type === 'text' && STAND_IN.test(b.text || '')) || n > fileRoom || n > room) { left.push(name); continue; }
      fileRoom -= n; room -= n;
      files.push({ name, block: b });
    }
    out[k] = { text, files, at, ...(left.length ? { left } : {}), ...(Number.isFinite(d.from) ? { from: d.from } : {}) };
  }
  return out;
}
const bare = fitted => Object.fromEntries(Object.entries(fitted).map(([k, d]) => [k, d.files && d.files.length ? { ...d, files: [], left: [...(d.left || []), ...d.files.map(f => f.name)] } : d]));
function writeOpen(items, all, w) {
  if (!mine()) gone = true;
  if (gone || yielded) { back(items); return; }
  const v = all ? null : readStored(), fitted = fit(merge(v && !v.lock ? v.drafts : {}, items));
  // Refused by the storage: tried again without the files, then given up (in memory only) until the next change.
  for (const what of [fitted, bare(fitted)]) {
    try {
      if (!Object.keys(what).length) { localStorage.removeItem(LS_DRAFTS); storedLock = null; } else { localStorage.setItem(LS_DRAFTS, JSON.stringify({ v: 1, lock: '', drafts: what })); storedLock = ''; }
      took(w, what);
      return;
    } catch {}
  }
  back(items);
}
async function writeSealed(items, all, key, tag, w) {
  if (!mine()) gone = true;
  if (gone || yielded) { back(items); return; }
  const v = all ? null : readStored();
  let base = {};
  if (v && !v.lock) base = v.drafts;
  else if (v && v.lock === tag) { try { base = (await unseal(v, key)).drafts; } catch { base = {}; } }
  const fitted = fit(merge(base, items)), tries = [fitted, bare(fitted)], blobs = [];
  for (let round = 0; round < 2; round++) {
    for (let i = 0; i < tries.length; i++) {
      const what = tries[i], empty = !Object.keys(what).length;
      if (!empty && !blobs[i]) blobs[i] = await seal({ v: 1, drafts: what }, key);
      // The lock changed meanwhile: its own write of every draft follows (lockFollow).
      if (gone || yielded || tagNow() !== tag || !mine()) return;
      try {
        if (empty) { localStorage.removeItem(LS_DRAFTS); storedLock = null; } else { localStorage.setItem(LS_DRAFTS, JSON.stringify({ v: 1, lock: tag, iv: blobs[i].iv, data: blobs[i].data })); storedLock = tag; }
        took(w, what);
        return;
      } catch {}
    }
    // No room for them sealed while a readable copy from before the lock is still there (encryption was just turned on):
    // that copy goes, for no word is left readable while encryption is on, and the sealed ones are tried once more in its
    // room. They are in what was sealed (this tab took them in), and stay in this tab when they do not fit even then.
    if (round || !dropReadable()) break;
  }
  back(items);
}
function dropReadable() {
  const v = readStored();
  if (!v || v.lock) return false;
  try { localStorage.removeItem(LS_DRAFTS); } catch {}
  storedLock = null;
  return true;
}
// Every draft of this tab, written anew in place of what is stored (under another lock, or after the chats had the room).
function rewrite() { for (const [k, d] of drafts) dirty.set(k, d.at); flush(true); }

/* ---- what comes from elsewhere ---- */

function takeIn(got) {
  if (!isObj(got)) return;
  for (const [k, d] of Object.entries(got)) { const e = fromStored(d); if (e) drafts.set(k, e); }
}
const previewOf = b => (b.type === 'image' && isObj(b.source) && b.source.type === 'base64' && typeof b.source.data === 'string' && /^image\/[\w.+-]+$/.test(b.source.media_type || '')
  ? { preview: `data:${b.source.media_type};base64,${b.source.data}` } : {});
function fromStored(d) {
  if (!isObj(d)) return null;
  const files = (Array.isArray(d.files) ? d.files : []).filter(f => isObj(f) && isObj(f.block)).map(f => ({ name: String(f.name || f.block.fileName || 'file'), ...previewOf(f.block), block: f.block }));
  const e = { text: typeof d.text === 'string' ? d.text : '', files, seen: files.slice(), at: Number.isFinite(d.at) ? d.at : 0 };
  if (Number.isFinite(d.lost) && d.lost > 0) e.lost = d.lost;
  if (Array.isArray(d.left) && d.left.length) e.left = d.left.map(String);
  if (Number.isFinite(d.from)) e.from = d.from;
  return hasContent(e) ? e : null;
}
// Another tab of this browser wrote its drafts: they are read again. The draft the box shows is put in the box only when
// the box is as it was filled or adopted, or empty: what is being written in a box is never changed from elsewhere. A
// value this tab cannot open changes nothing here. While the drafts gave their room to the chats (yielded) the stored
// value holds only what other tabs wrote since: this tab keeps its own, and merges them in once there is room again.
async function reread() {
  if (!ready() || yielded) return;
  const v = readStored(), tag = tagNow();
  let got = {};
  if (v && !v.lock) { if (!isObj(v.drafts)) return; got = v.drafts; }
  else if (v && v.lock === tag && app.vaultKey) { try { got = (await unseal(v, app.vaultKey)).drafts; } catch { return; } }
  else if (v) return;
  if (!ready() || yielded) return;
  storedLock = v ? v.lock || '' : null;
  const before = typeof shown === 'string' ? drafts.get(shown) : undefined, list = isObj(got) ? got : {};
  // A draft with a file still being read for its list keeps that list: the file lands there (ui/attachments.js).
  const busyAt = k => dirty.has(k) || (drafts.has(k) && readingFor(drafts.get(k).files));
  for (const [k, d] of Object.entries(list)) {
    if (busyAt(k)) continue;
    const e = fromStored(d), m = drafts.get(k);
    if (e && (!m || e.at > m.at)) drafts.set(k, e);
  }
  for (const k of [...drafts.keys()]) if (!(k in list) && !busyAt(k)) drafts.delete(k);
  if (typeof shown !== 'string' || dirty.has(shown) || drafts.get(shown) === before) return;
  const d = drafts.get(shown);
  if (!d && asWrote()) { followDrop(); return; }
  // The box keeps words of its own: the draft taken in is not one it showed (foreign), and what this tab wrote is no
  // longer the stored copy, so a later drop of that draft elsewhere takes nothing out of this box either.
  // A draft that went on from what this tab wrote (its box showed those words: from) keeps wrote: a send there takes them
  // out of this box as well.
  if (!asFilled() && !emptyBox()) { if (d) { d.foreign = true; if (wrote && wrote.key === shown && Number.isFinite(wrote.at) && d.from === wrote.at) d.over = true; else wrote = null; } return; }
  box().value = d ? d.text : ''; app.pendingFiles = d ? d.files : []; boxList = app.pendingFiles; filled = snapshot(); base = d ? { key: shown, at: d.at } : null;
  repaint();
}
const asWrote = () => !!wrote && wrote.done && wrote.key === shown && box().value === wrote.text && app.pendingFiles === wrote.files && same(app.pendingFiles, wrote.seen) && !readingFor(app.pendingFiles);
// Another tab dropped the draft this box shows, as this tab wrote it with nothing typed or attached since: it was sent
// there (or taken out of the box there). What the storage held of it goes from this box too, so that a message is never in
// the chat and in a box at once, to be written back and sent twice; what this browser could not keep (a text too long,
// files kept in this tab only), which the other tab never had, stays, and is written again as this box's draft.
function followDrop() {
  const w = wrote, sent = app.pendingFiles.filter(f => w.kept.has(f && f.block));
  wrote = null;
  if (w.textKept) box().value = '';
  for (const f of sent) { app.pendingFiles.splice(app.pendingFiles.indexOf(f), 1); letGo(f.block); }
  if (emptyBox()) filled = snapshot();
  take();
  repaint();
}
addEventListener('storage', e => { if (e.key === LS_DRAFTS || e.key === null) reread(); });
// A chat deleted for good takes its draft along. For the chat the box shows only the stored copy goes: the box keeps its
// words, and follow() takes them along to what is open next.
on('chats-deleted', ids => {
  if (!ready() || !Array.isArray(ids)) return;
  for (const id of ids) {
    if (id !== shown) drop(id, true);
    else if (drafts.has(id)) { drafts.delete(id); mark(id); }
  }
});
// The storage refused the chats or the vault: the drafts give them their room at once, and stay in memory until a write
// of the chats or the vault is kept whole again. A change of the lock is followed once the settings with it were kept
// (encryption turned on or off, a new passphrase, Delete everything, Remove and go on of a forgotten passphrase).
on('local-store', (part, kept) => {
  if (gone) return;
  if (part === 'chats' || part === 'vault') {
    if ((kept === 'none' || kept === 'slim') && !yielded) { yielded = true; clearTimeout(timer); timer = 0; try { localStorage.removeItem(LS_DRAFTS); } catch {} storedLock = null; }
    // Room again: every draft of this tab is merged with what other tabs wrote meanwhile, which this tab then reads.
    else if (kept === 'all' && yielded) { yielded = false; for (const [k, d] of drafts) if (!dirty.has(k)) dirty.set(k, d.at); flush().then(() => reread()); }
  }
  if (part === 'settings' && kept === 'all') lockFollow();
});
function lockFollow() {
  if (gone || locked()) return;              // one sealed under another lock while this device is locked waits for the unlock
  const tag = tagNow();
  // Never read (the page started locked, and the lock went without an unlock): what it cannot open goes, as the vault did.
  if (!loaded) {
    const v = readStored();
    if (v && v.lock && !tag) { try { localStorage.removeItem(LS_DRAFTS); } catch {} }
    else if (v && !v.lock) takeIn(v.drafts);
    storedLock = v && !v.lock ? '' : null;
    loaded = true; shown = undefined; filled = null;
    return;
  }
  if (storedLock !== null && storedLock !== tag) rewrite();
}
// The page leaves for good (Sign out, Forget this device, another account: core/account.js forget): nothing is written
// after its keys went.
on('leaving', () => { gone = true; clearTimeout(timer); timer = 0; drafts.clear(); dirty.clear(); for (const e of app.reading) e.gone = true; });
addEventListener('pagehide', () => { flush(); });
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') flush(); });

// The drafts kept readable are read as the page starts; sealed ones once it is unlocked (openDrafts).
if (!locked()) { const v = readStored(); if (v && !v.lock) takeIn(v.drafts); storedLock = v ? v.lock || '' : null; loaded = true; }
