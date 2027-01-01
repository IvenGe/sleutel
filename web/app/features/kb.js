// Project files: the knowledge base of a project, searched for what fits the question.
import { I } from '../core/icons.js';
import { $, el, uid } from '../core/dom.js';
import { ACCT, kbBase, LSK } from '../core/storage.js';
import { app } from '../core/app.js';
import { S } from '../core/settings.js';
import { emit, on } from '../core/events.js';
import { unseal } from '../core/seal.js';
import { forgetFiles } from '../core/account.js';
import { plainText, projectById } from '../core/chats.js';
import { saveProjects } from '../core/save.js';
import { SYNC } from '../core/sync.js';
import { serverWords, SIGNED_OUT } from '../core/server.js';
import { confirmDialog, toast, UNDO_MOST } from '../ui/toast.js';
import { heldPick, openMenu } from '../ui/menu.js';
import { renderAll } from '../ui/navigation.js';
import { extOf, officeText, readAs } from '../ui/attachments.js';
import { heldStep, maskOn, pdfText, readForNames } from './mask.js';
import { htmlToText } from './links.js';
import { indexDoc, kbSearch } from './kb-index.js';
import { openPlusMenu } from '../ui/plusmenu.js';

// The text of each file is kept in this browser (IndexedDB) and on the server; the project only lists the files. Both
// follow encryption: while it is on, the text is kept sealed with the passphrase key, here as well, and while Sleutel is
// locked a file can only be held in memory. For every question the best matching passages are found here and sent along.
// A file whose copy on the server is not as this browser keeps it is marked unsynced. On a sealed copy that mark stands
// next to the seal, so that it can be seen, and taken off, without the key.
// The files marked unsynced that this page knows of: their number is told (core/sync.js counts them among the changes
// not on the server yet: the sync line and Sign out), whenever it changes.
const marked = new Set();
// A file that could not go up is tried again after a round of sync that ended well, but not after every one (an idle page
// pulls every half minute, and a file the server kept refusing went up each time): 30 s after it failed, then after twice
// as long each time, up to 30 minutes. The wait starts again when the page opens, at the unlock, and once sync works again
// after the server could not be reached or the session had ended, for a file whose own last try got no answer (or ended
// with the session, or waited for the question of the lock). A file the server refused (413, 507, an error of its own)
// keeps its wait then: sync also counts a round whose chats the server refused as not reached, and a full disk refuses
// both, so every round would else start the wait again. So does a file whose upload got no answer when it was tried right
// after a round that reached the server (againUp): that no answer was about the file (a big upload that dies on a slow
// connection while the small requests of sync get through). A file that is used or kept anew is tried at once.
const RETRY_FIRST = 30e3, RETRY_MAX = 30 * 60e3;
const retry = new Map();             // id -> {wait, at, refused}: the last wait, when the file may be tried again, and whether its failure was its own (above)
const failedUp = (id, refused) => { const r = retry.get(id), wait = r ? Math.min(2 * r.wait, RETRY_MAX) : RETRY_FIRST; retry.set(id, { wait, at: Date.now() + wait, refused: !!refused }); };
const dueUp = id => { const r = retry.get(id); return !r || r.at <= Date.now(); };
const mark = (id, on) => { const was = marked.size; if (on) marked.add(id); else { marked.delete(id); retry.delete(id); } if (marked.size !== was) emit('kb-unsent', marked.size); };
const KBDB = (() => {
  const mem = new Map(); let dbp = null, left = false;
  // The account is being forgotten here (core/account.js): the page is about to be left, and no file is written again.
  on('leaving', () => { left = true; });
  const openDb = name => new Promise((res, rej) => { try { const r = indexedDB.open(name, 1); r.onupgradeneeded = () => r.result.createObjectStore('docs'); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); } catch (e) { rej(e); } });
  const named = async name => { try { return (await indexedDB.databases()).some(x => x.name === name); } catch { return false; } };
  // Files added in this browser before its first sign-in (kept without an account) become the account's, as its chats did
  // (core/account.js): they join its files marked to go up, unless it has a file of that id, and the database kept without
  // an account is deleted. When that cannot be done it stays, to be tried again the next time the page opens.
  async function adopt() {
    if (!ACCT || !(await named(kbBase('')))) return;
    let from, to;
    try {
      from = await openDb(kbBase('')); to = await openDb(kbBase());
      const all = await new Promise((res, rej) => {
        const t = from.transaction('docs'), out = [];
        t.objectStore('docs').openCursor().onsuccess = e => { const c = e.target.result; if (c) { out.push([c.key, c.value]); c.continue(); } };
        t.oncomplete = () => res(out); t.onerror = () => rej(t.error);
      });
      await new Promise((res, rej) => {
        const t = to.transaction('docs', 'readwrite'), s = t.objectStore('docs');
        for (const [id, v] of all) s.add({ ...v, unsynced: true }, id).onerror = e => { e.preventDefault(); e.stopPropagation(); };   // the account's own stays
        t.oncomplete = res; t.onerror = () => rej(t.error);
      });
    } catch { return; } finally { if (from) from.close(); if (to) to.close(); }   // open, they would hold up a delete
    await forgetFiles('');
  }
  // The database of this account. It is let go of at once when it is to be deleted (core/account.js).
  const db = () => left ? Promise.reject(new Error('This account is being forgotten in this browser.'))
    : dbp || (dbp = adopt().then(() => openDb(kbBase())).then(d => { d.onversionchange = () => { d.close(); dbp = null; }; return d; }, e => { dbp = null; throw e; }));
  const tx = async (mode, fn) => { const d = await db(); return new Promise((res, rej) => { const t = d.transaction('docs', mode), r = fn(t.objectStore('docs')); t.oncomplete = () => res(r && r.result); t.onerror = () => rej(t.error); }); };
  const put = async (id, v) => {
    mark(id, !!(v && v.unsynced));
    try {
      const { unsynced, ...doc } = v, sealed = S.lock ? await SYNC.wrap(doc) : null;
      await tx('readwrite', s => s.put(!sealed ? v : unsynced ? { ...sealed, unsynced } : sealed, id)); mem.delete(id);
    } catch { mem.set(id, v); }
  };
  // Whether the database is there, asked without making it (opening it would); taken to be there when the browser cannot
  // say. The files kept here before the first sign-in count as this account's.
  const there = async () => { if (left) return false; if (dbp) return true; try { return (await indexedDB.databases()).some(x => x.name === kbBase() || (!!ACCT && x.name === kbBase(''))); } catch { return true; } };
  return {
    mem: id => mem.get(id),                                                                     // held in memory only
    inMemory: () => [...mem.keys()],
    kept: async id => { try { return await tx('readonly', s => s.get(id)); } catch { return undefined; } },   // sealed or not
    put,                                                                                         // sealed while encryption is on
    // The mark of a file that went up comes off, also off a sealed copy while the key is not at hand.
    unmark: async id => {
      mark(id, false);
      const m = mem.get(id); if (m) delete m.unsynced;
      const off = s => { const r = s.get(id); r.onsuccess = () => { const v = r.result; if (v && v.unsynced) { delete v.unsynced; s.put(v, id); } }; return r; };
      try { await tx('readwrite', off); } catch {}
    },
    drop: async id => { try { await tx('readwrite', s => s.delete(id)); } catch {} },            // from the database only
    del: async id => { mark(id, false); mem.delete(id); try { await tx('readwrite', s => s.delete(id)); } catch {} },
    ids: async () => { try { return await there() ? await tx('readonly', s => s.getAllKeys()) : []; } catch { return null; } },
  };
})();
// The work on the copy of one file (reading it, sealing it, opening it again) is done one at a time, and each looks at
// the file as it is when its turn comes.
const turns = new Map();
function inTurn(id, fn) {
  const done = (turns.get(id) || Promise.resolve()).then(fn), last = done.catch(() => {});
  turns.set(id, last); last.then(() => { if (turns.get(id) === last) turns.delete(id); });
  return done;
}
// A file as it is kept or sent, readable with key: as it is when it is not sealed, null when key does not open it. The
// mark next to a sealed copy goes along into what is opened.
const openWith = async (x, key) => {
  if (!x || !x.enc) return x;
  const d = key ? await unseal(x.enc, key).catch(() => null) : null;
  return d && x.unsynced ? { ...d, unsynced: true } : d;
};
// What this browser holds of a file, readable with key (the key in hand); undefined when it holds nothing it can read.
const held = async (id, key = app.vaultKey) => KBDB.mem(id) || await openWith(await KBDB.kept(id), key) || undefined;
// Whether this browser keeps a file readable as it is: while encryption is on, that is one left so from before.
const loose = async id => { const k = !KBDB.mem(id) && await KBDB.kept(id); return !!k && !k.enc; };
const listedIds = () => new Set((app.projects || []).flatMap(p => (p.kb || []).map(d => d.id)));
// The ids of the files whose text this browser keeps, for Settings › Storage; null when they cannot be read.
export const kbHeld = () => KBDB.ids();
// The ids of the files the projects here list, and of those whose delete a note of this browser waits to send (below), for
// the files no project lists in Settings › Storage.
export const kbListed = () => listedIds();
export const kbNoted = () => new Set(kbNotes().map(n => n.id));
// A file sent up, as the lock is now (sealed while encryption is on). Gives null once the server has it, else {why, later,
// refused, unanswered}: why it could not be sent, in sentences that follow "it could not be sent to the server."
// (seal-fails-above-125kb: a seal or an upload that failed was taken for one that went), later when trying again later can
// help (Sleutel does: the file keeps its mark), refused when the server answered with an error of its own (a status),
// which a round of sync that ends well does not undo, and unanswered when no answer came at all (not the session, nor the
// question of the lock).
async function kbUpload(doc) {
  if (!SYNC.on()) return { why: 'Sync is off.', later: true };
  if (SYNC.paused()) return { why: 'Sleutel is locked.', later: true };
  let data;
  try { data = await SYNC.wrap({ ...doc, unsynced: undefined }); } catch { return { why: 'This browser could not encrypt it.', later: true }; }
  try { await SYNC.api('PUT', '/kb/' + doc.id, { data }); return null; }
  catch (e) { return { ...notSent(e), refused: !!e && !e.paused && !e.auth && Number.isFinite(e.status), unanswered: !e || (!e.paused && !e.auth && !Number.isFinite(e.status)) }; }
}
// Why a file did not go up, in the words of the Sleutel server (core/server.js serverWords), and whether trying again
// later can help: not for a file too large for the server, nor past what it keeps for one person (a 507 says which, as
// core/server.js hands on its body), where the person has to act. Of the server's words the last sentence goes when it says
// to try again: Sleutel tries again itself, and says so.
const QUOTA = 'Your project files have reached what the server keeps for one person. Settings › Storage shows what they take; remove files you no longer need from your projects.';
const AGAIN = / Try again (?:in a moment|once it is back online)\.$/;
function notSent(e) {
  if (e && e.paused) return { why: 'A question about encryption waits for an answer.', later: true };
  if (e && e.auth) return { why: SIGNED_OUT, later: true };
  if (e && e.status === 413) return { why: 'It is too large for the server. Split the file, or take a smaller one.', later: false };
  if (e && e.status === 507) return e.body && e.body.error === 'quota' ? { why: QUOTA, later: false }
    : { why: 'The Sleutel server has no room left. Whoever runs the server can free some space on its disk.', later: true };
  return { why: serverWords(e).replace(AGAIN, ''), later: true };
}
// A file whose copy on the server is not as this browser keeps it (unsynced) is sent up, as the lock is now. reached: it is
// tried right after a round that reached the server (againUp), so an upload that gets no answer failed for its own sake and
// keeps its wait, as a refused one does.
async function goUp(d, reached = false) { const no = await kbUpload(d); if (!no) { delete d.unsynced; await KBDB.unmark(d.id); } else failedUp(d.id, no.refused || (reached && no.unanswered)); }
// Whether this browser keeps a file that is not on the server yet as it keeps it (the mark unsynced, which stands next to
// a sealed copy too, so that it can be read without the key).
const notUp = async id => { const m = KBDB.mem(id); if (m) return !!m.unsynced; const k = await KBDB.kept(id); return !!(k && k.unsynced); };
// A file kept here anew and sent up, as the lock is now. It is marked unsynced first: what cannot go up now goes later.
async function keepUp(d) { if (SYNC.on()) d.unsynced = true; await KBDB.put(d.id, d); if (d.unsynced) await goUp(d); }
// Whether a copy on the server is as the lock is now: sealed with the key in hand, or readable while encryption is off.
const fits = async x => S.lock ? !!x.enc && !!(await openWith(x, app.vaultKey)) : !x.enc;
// A file kept here as the lock is now, after it was kept otherwise (readable, sealed with a key that went, or in memory
// only). The copy on the server goes up again unless it is as the lock is now (one sealed with a key that is gone, or
// readable while encryption is on, is not), also when it cannot be looked at now; a file gone from the server stays gone.
async function keepAsLock(d) {
  const known = SYNC.on() && !d.unsynced;      // the copy on the server was as this browser kept it
  if (known) d.unsynced = true;
  await KBDB.put(d.id, d);
  if (known) {
    let other = true;
    try { const x = (await SYNC.api('GET', '/kb/' + d.id)).data; other = !!x && !(await fits(x)); }
    catch (e) { if (e.message === 'HTTP 404') other = false; }
    if (!other) { delete d.unsynced; await KBDB.unmark(d.id); return; }
  }
  if (d.unsynced) await goUp(d);
}
const kbGet = id => inTurn(id, async () => {
  let d = await held(id);
  if (d) {
    if (S.lock && app.vaultKey && await loose(id)) await keepAsLock(d);    // left readable from before: sealed now
    else if (d.unsynced) await goUp(d);
    return d;
  }
  if (!SYNC.on() || SYNC.paused()) return null;
  let sent; try { sent = (await SYNC.api('GET', '/kb/' + id)).data; d = await SYNC.open(sent); } catch { return null; }
  if (!d || d.text == null) return null;
  if (S.lock && !sent.enc) await keepUp(d);                                 // readable on the server from before: sealed there too
  else await KBDB.put(id, d);
  return d;
});
// The lock changes here (ui/lock.js; main.js hands it these two). Before anything changes, kbFiles reads the text of
// every file this browser keeps or the projects list, with the key in hand then: it takes that key and the list at once,
// and marks a listed file to go up. Once the lock changed, kbKeep keeps them again as it is now, here and on the server,
// so that every device reads them with the lock it gets: sealed with the new key, or readable once encryption is off.
// What cannot go up at once (Sleutel locked again, the server out of reach) keeps its mark and goes up later.
export function kbFiles() {
  const key = app.vaultKey, listed = listedIds(), synced = SYNC.on();
  return (async () => {
    const out = [];
    for (const id of new Set([...KBDB.inMemory(), ...(await KBDB.ids() || []), ...listed])) {
      let d = await held(id, key);
      if (!d && listed.has(id) && synced) { try { d = await openWith((await SYNC.api('GET', '/kb/' + id)).data, key); } catch {} }
      if (d && d.text != null) out.push(synced && listed.has(id) ? { ...d, unsynced: true } : d);
    }
    return out;
  })();
}
export async function kbKeep(files) {
  const docs = await files;
  for (const d of docs) await inTurn(d.id, () => KBDB.put(d.id, d));
  for (const d of docs) if (d.unsynced) await inTurn(d.id, () => goUp(d));
}
// The size of the copy on the server of a file sent up readable.
const readableSize = d => JSON.stringify({ ...d, unsynced: undefined }).length;
// With encryption off: the copies on the server, by id, that may be sealed. A sealed copy is at least a third larger than
// the text of the file the projects list (see core/seal.js), so the others are known to be readable without reading
// anything here. null when the server cannot say.
async function maybeSealed() {
  let docs; try { docs = (await SYNC.api('GET', '/kb')).docs || []; } catch { return null; }
  const listed = new Map((app.projects || []).flatMap(p => (p.kb || []).map(d => [d.id, d.size || 0])));
  return new Map(docs.filter(x => listed.has(x.id) && x.size >= 4 / 3 * (listed.get(x.id) + 76)).map(x => [x.id, x.size]));
}
// What this browser keeps follows the lock, here and on the server: once Sleutel is unlocked (core/sync.js tells it when
// the pull that unlocking starts has ended), and once a page that opened with encryption off has pulled. A file held in
// memory while Sleutel was locked is kept, and its copy on the server is looked at; a file kept readable from before while
// encryption is on is sealed, here and on the server; a file marked to go up goes up; and with encryption off, a copy on
// the server that an older Sleutel left sealed with a key that is gone is sent up readable from the one kept here.
async function kbSettle() {
  if (SYNC.paused()) return;
  await relocking;                                     // what a relock holds in memory is all there first
  const sizes = !S.lock && SYNC.on() ? await maybeSealed() : null;
  for (const id of new Set([...KBDB.inMemory(), ...(await KBDB.ids() || [])])) {
    if (SYNC.paused()) return;
    await inTurn(id, async () => {
      if (SYNC.paused()) return;
      const m = KBDB.mem(id), k = !m && await KBDB.kept(id);
      if (m) await keepAsLock(m);
      else if (!k) return;
      else if (S.lock && !k.enc) await keepAsLock(k);
      else if (k.unsynced) { mark(id, true); const d = await openWith(k, app.vaultKey); if (d) await goUp(d); }
      else if (sizes && !k.enc && sizes.has(id) && readableSize(k) !== sizes.get(id)) await keepAsLock(k);
    });
  }
}
// The lock here changed to the account's (core/sync.js tells it, with the key this browser had): encryption went here as it
// went on another device ('encryption-off-elsewhere'), or the passphrase of the account's lock was given after another
// device turned encryption on or changed the passphrase ('relocked'). What this browser kept sealed with the key from
// before is kept again as the lock now is: readable, or sealed with the new key, and so is the copy on the server where it
// is still sealed with the old one, as the copy of a file added here with the lock this browser still had. Until the
// answer it stayed as it was, sealed with the key from before (nothing is held in memory only: a reload loses nothing).
async function kbOpenAgain(key) {
  for (const id of new Set([...KBDB.inMemory(), ...(await KBDB.ids() || [])])) {
    await inTurn(id, async () => {
      const m = KBDB.mem(id), k = !m && await KBDB.kept(id), d = m || (k && k.enc ? await openWith(k, key) : null);
      if (d) await keepAsLock(d);
    });
  }
}
let settled = false;           // the page has pulled with encryption off, and kbSettle ran
let relocking = Promise.resolve();
let lastState = '';            // where sync stood before: a round that ends well after it could not reach the server starts the waits again
on('unlocked', () => { retry.clear(); return kbSettle(); });
on('sync-state-changed', s => {
  if (s === 'ok' && (lastState === 'offline' || lastState === 'expired')) for (const [id, r] of retry) if (!r.refused) retry.delete(id);
  lastState = s;
  if (s === 'ok' && !settled && !S.lock && SYNC.fresh()) { settled = true; kbSettle(); }
  else if (s === 'ok' && marked.size) againUp();
});
// After a round that ended well, the files marked unsynced that this page knows of go up again, one try at a time, each
// once its wait is over.
let trying = false;
async function againUp() {
  if (trying || SYNC.paused()) return;
  trying = true;
  try {
    for (const id of [...marked]) {
      if (!dueUp(id)) continue;
      await inTurn(id, async () => { const d = dueUp(id) && await held(id); if (d && d.unsynced && !SYNC.paused()) await goUp(d, true); });
    }
  } finally { trying = false; }
}
on('relocked', key => { relocking = kbOpenAgain(key).catch(() => {}); });
on('encryption-off-elsewhere', kbOpenAgain);
// A file that goes (removed from its project, or with a deleted project): here at once, and on the server. While sync is
// on, it is noted in this browser (below) before its delete is sent: an answer 2xx or 404 takes the note off, and so does
// any other refusal of the server (4xx: sending it again would not help); no answer, a session that ended, a lock that
// holds the request and an error of the server (5xx) keep it, so that the sweep sends it again after the next round of
// sync that ended well, also after a reload. Gives true when the server answered 2xx or 404, or sync is off; else false.
// The delete is sent in the file's turn: an upload of it under way (sent again by againUp, or kept anew by kbKeep) lands
// first, so that the delete is the last the server hears of the file. One delete of a file is asked for at a time: while
// one is under way (a sweep after a round that ended before the server answered it), that one is given. An upload of the
// file under its id waits in the same turns (kbRestore too), so it lands after that delete, never before it; and a delete
// whose turn comes once a project lists the file again (a restore brought it back under its id meanwhile) is not sent:
// the file stays, here and on the server, as the sweep leaves a listed file. Seen failing before: each such round queued
// the delete once more, and one that came after a restore of the file under the same id took the restored file from the
// server.
// told (optional) gets the error of a delete the server did not take (told.error), for the words of the caller.
const forgetting = new Map();
export async function kbForget(id, told = null) {
  KBDB.del(id); kbIndex.delete(id);
  if (!SYNC.on()) { kbUnnote([id]); return true; }
  kbNote([id], true);
  if (forgetting.has(id)) return forgetting.get(id);
  const asked = inTurn(id, async () => {
    if (listedIds().has(id)) { kbUnnote([id]); return true; }
    try { await SYNC.api('DELETE', '/kb/' + id, {}); kbUnnote([id]); return true; }
    catch (e) {
      if (told) told.error = e;
      const status = e && !e.paused && !e.auth && Number.isFinite(e.status) ? e.status : null;
      if (status === 404) { kbUnnote([id]); return true; }
      if (status >= 400 && status < 500) kbUnnote([id]);
      return false;
    }
  }).finally(() => { if (forgetting.get(id) === asked) forgetting.delete(id); });
  forgetting.set(id, asked);
  return asked;
}
// The files that went, noted in this browser (LSK('kbGone'): [{id, at, made}]) until the server has their delete: one
// removed from its project (made), and the files of a deleted project from the delete on (features/projects.js: made
// once the delete is made). The delete kbForget asks for can be lost with the page (a reload often drops what is asked as
// the page goes), the server may not be reachable then, and a page that stopped while Undo showed (a crash) asked for
// none. Once a round of sync ended well (the projects as the server has them are here), a noted file that no project
// lists is deleted, here and on the server, when its delete was made, or when its Undo would long be over (a younger one
// may be the Undo of another tab of this browser, still showing); without an account at the start, and once unlocked. A
// noted file that a project lists again (the projects of another device brought it back) only loses its note, and only in
// the page that wrote the note (tab: each load of the page has its own): another tab of this browser may list the file
// because it pulled the projects before the tab that removed it could send its own, and its note has to stay for that
// tab (a note of before, without a tab, goes as it did). A file deleted twice on the server is no harm: the server
// answers the same. When the page leaves as the account is forgotten here (Sign out, core/account.js forget), the deletes
// of the noted files that were made and that no project lists are sent once more, on requests that outlive the page: the
// notes go with the account. A file a project lists keeps its text on the server, as in the sweep: nothing would send it
// up again.
const KB_GONE = LSK('kbGone'), KB_OVER = UNDO_MOST + 60000, TAB = uid();
function kbNotes() {
  try { const v = JSON.parse(localStorage.getItem(KB_GONE) || '[]'); return Array.isArray(v) ? v.filter(n => n && typeof n.id === 'string') : []; }
  catch { return []; }
}
function kbKeepNotes(list) { try { if (list.length) localStorage.setItem(KB_GONE, JSON.stringify(list)); else localStorage.removeItem(KB_GONE); } catch {} }
export function kbNote(ids, made) {
  if (!ids.length) return;
  const set = new Set(ids), now = Date.now();
  kbKeepNotes([...kbNotes().filter(n => !set.has(n.id)), ...ids.map(id => ({ id, at: now, made, tab: TAB }))]);
}
// Written only when it changes: another tab of this browser may be writing its own notes meanwhile.
export function kbUnnote(ids) {
  if (!ids.length) return;
  const set = new Set(ids), notes = kbNotes(), keep = notes.filter(n => !set.has(n.id));
  if (keep.length !== notes.length) kbKeepNotes(keep);
}
function kbSweep() {
  const notes = kbNotes();
  if (!notes.length || SYNC.paused()) return;
  const listed = listedIds(), over = Date.now() - KB_OVER;
  kbUnnote(notes.filter(n => listed.has(n.id) && (!n.tab || n.tab === TAB)).map(n => n.id));
  // kbForget keeps the note of each until the server has its delete.
  notes.filter(n => !listed.has(n.id) && (n.made || !(n.at > over))).forEach(n => kbForget(n.id));
}
on('sync-state-changed', s => { if (s === 'ok') kbSweep(); });
// A DELETE as SYNC.api sends it (core/server.js), kept alive past the page. It carries a file id only; after another
// address signed in here (core/account.js switchAccount) it reaches that account, where no file has that id.
on('leaving', () => {
  if (SYNC.paused()) return;           // locked: the projects are not readable here, so what they list is not known
  const listed = listedIds();
  for (const n of kbNotes()) if (n.made && !listed.has(n.id)) {
    try { fetch('/api/kb/' + encodeURIComponent(n.id), { method: 'DELETE', keepalive: true, credentials: 'same-origin', redirect: 'manual', headers: { 'content-type': 'application/json', 'x-sleutel': '1' }, body: '{}' }).catch(() => {}); } catch {}
  }
});
if (!SYNC.account()) { on('unlocked', kbSweep); setTimeout(kbSweep); }
const isPdf = f => extOf(f.name || '') === 'pdf' || f.type === 'application/pdf';
async function fileText(f) {
  const ext = extOf(f.name || '');
  if (isPdf(f)) { const url = await readAs(f, 'readAsDataURL'); return pdfText({ type: 'document', fileName: f.name, source: { type: 'base64', media_type: 'application/pdf', data: url.split(',')[1] } }); }
  if (/^(docx|docm|dotx|pptx|pptm|xlsx|xlsm|odt|ods|odp|epub)$/.test(ext)) return officeText(f, ext === 'epub' ? 'zip' : ext);
  if (/^(html?|xhtml)$/.test(ext)) return htmlToText(await readAs(f, 'readAsText')).text;
  const t = await readAs(f, 'readAsText'); return /\u0000/.test(t.slice(0, 8000)) ? '' : t;
}
// The most of a file that is searched and kept, here and on the server: a longer text is cut there. The entry of the file in
// its project keeps the length that can be searched (size), as before.
const MOST_CHARS = 3e6;
// What adding a file that is not added says, after its name (or in its own words): the tool that reads it did not load
// ('load', which says nothing of its text), its reading took longer than this device allows (features/mask.js gives up
// on a PDF after 120 s: ' took too long'), any other failure is of the file (not whole: a cut download, a zip that is not
// one; or a password keeps it), and a file read without text (a PDF is read page by page, each under a line of its own,
// '--- page 1 ---', features/mask.js pdfText: one whose pages hold no text is a scan).
function notReadWords(f, e) {
  if (e && e.message === 'load') return `The tool that reads ${f.name} did not load, so it could not be added. Check the connection and try again.`;
  if (e && / took too long$/.test(e.message || '')) return `${f.name} took too long to read on this device, so it was not added. Split the file, or add it on a faster device.`;
  return `${f.name} could not be read: the file is damaged or protected with a password.`;
}
const noText = (text, pdf) => !text || !(pdf ? text.replace(/--- page \d+ ---/g, '') : text).trim();
export async function kbAdd(pr, files) {
  if (!pr.kb) pr.kb = [];
  let added = 0, lost = null;
  const here = [];                  // the files added that could not be sent to the server: {name, why, later}
  const cut = [];                   // the files added that were cut at MOST_CHARS: {name, length}
  // The files not added, each in its own words: said together in the last toast, after the words of those added. Each
  // 'Reading …' takes the place of the toast before it, so words said in between would not be seen, nor heard.
  const left = [];
  for (const [i, f] of [...files].entries()) {
    toast(`Reading ${f.name}…`);
    let text = '';
    try { text = await fileText(f); } catch (e) { left.push(notReadWords(f, e)); continue; }
    const pdf = isPdf(f);
    if (noText(text, pdf)) { left.push(pdf ? `${f.name}: no text found in it (a scan without text cannot be searched).` : `${f.name}: no text found in it.`); continue; }
    // The project may have gone meanwhile: deleted (here, or on another device: a pull took it away), or put away with
    // the rest by a lock (Lock now, the lock when idle: ui/lock.js empties the projects until the unlock). Nothing is sent
    // for it then, and the toast says which of the two it was, as it is when the project is found gone. The files after it
    // are not read: the toast counts them with it (more).
    if (!projectById(pr.id)) { lost = { name: f.name, more: files.length - 1 - i, locked: SYNC.paused() }; break; }
    const doc = { id: uid(), projectId: pr.id, name: f.name, size: text.length, at: Date.now(), text: text.slice(0, MOST_CHARS) };
    const no = await kbUpload(doc);
    if (no && SYNC.on()) { doc.unsynced = true; failedUp(doc.id, no.refused); }
    await KBDB.put(doc.id, doc);
    // Each file is listed by its project as soon as it is kept, and the project saved at once: a page that goes while a
    // later file is on its way (a reload, the tab closed) leaves no file on the server that no project lists. The project is
    // found again by its id: one deleted while the file was read and sent, or put away by a lock, does not list it, so the
    // file goes again, here and from the server, and is not added.
    const now = projectById(pr.id);
    if (!now) { kbForget(doc.id); lost = { name: f.name, more: files.length - 1 - i, locked: SYNC.paused() }; break; }
    if (doc.unsynced) here.push({ name: f.name, why: no.why, later: no.later });
    (now.kb || (now.kb = [])).push({ id: doc.id, name: doc.name, size: doc.text.length, at: doc.at }); saveProjects(); added++;
    if (text.length > MOST_CHARS) cut.push({ name: f.name, length: text.length });
  }
  renderAll();
  const said = added ? cutWords((projectById(pr.id) || pr).name, added, here, cut) : '', rest = leftWords(left);
  if (lost) toast(lostWords(pr.name, lost, said, rest));
  else if (added || left.length) toast(said && rest ? `${/\.$/.test(said) ? said : said + '.'} ${rest}` : said || rest);
}
// What adding files says when it stopped at a file whose project was gone (lost: that file, how many came after it, and
// whether a lock put the project away): that file and the ones after it were not added, and why. A lock gives the project
// back at the unlock, with the files added before it: their words come first, and the words of the files left out before
// it (said: cutWords, rest: leftWords) after, so that the person knows which to add again. A deleted project lists none.
function lostWords(project, lost, said, rest) {
  const several = lost.more > 0;
  const who = several ? `${lost.name} and ${lost.more === 1 ? '1 more file' : `${lost.more} more files`} were` : `${lost.name} was`;
  if (!lost.locked) return `${who} not added: the project ${project} was deleted.`;
  const words = `${who} not added: Sleutel was locked while ${several ? 'they were' : 'it was'} being added. Unlock Sleutel and add ${several ? 'them' : 'it'} again.`;
  return [said && (/\.$/.test(said) ? said : said + '.'), words, rest].filter(Boolean).join(' ');
}
// The words of the files not added: of the first two in full, then how many more there were.
const LEFT_SAID = 2;
function leftWords(left) {
  if (!left.length) return '';
  const more = left.length - LEFT_SAID;
  return [...left.slice(0, LEFT_SAID), more > 0 ? `${more === 1 ? '1 more file was' : `${more} more files were`} not added.` : ''].filter(Boolean).join(' ');
}
// What adding files says when some were cut at MOST_CHARS: how much of the one file can be searched, or how many of them
// were cut, after the words of adding them (addedWords); one file that was cut, and that is on the server, says it at once.
const MOST_WORDS = '3,000,000';
const shareOf = length => Math.min(99, Math.round(MOST_CHARS / length * 100));
function cutWords(project, added, here, cut) {
  if (added === 1 && cut.length === 1 && !here.length) return `“${cut[0].name}” was added to ${project}, but only its first ${MOST_WORDS} characters (${shareOf(cut[0].length)}%) can be searched. Split the file to use the rest.`;
  const words = addedWords(project, added, here);
  if (!cut.length) return words;
  const more = cut.length === 1 ? `Only the first ${MOST_WORDS} characters of “${cut[0].name}” (${shareOf(cut[0].length)}%) can be searched; split the file to use the rest.`
    : `Only the first ${MOST_WORDS} characters of ${cut.length} of them can be searched; split those files to use the rest.`;
  return `${/\.$/.test(words) ? words : words + '.'} ${more}`;
}
// The files of a project put back by a restore from a backup (features/backup.js): as kbAdd adds them, but with the text
// the backup holds (docs: { id, name, at, text }) and under the ids they had, so that a chat in the project finds them as
// before and another device knows them; nothing is read from a file and nothing is said here (the restore says what came
// in). A file the project lists already is passed over. One that could not go to the server stays on this device, marked
// to go up later, as kbAdd keeps it. Locked meanwhile: what is not in yet stays out (the restore says so). Gives { added,
// here }: how many came in, and those that are only on this device for now ({ name, why }).
export async function kbRestore(pr, docs) {
  if (!pr.kb) pr.kb = [];
  let added = 0;
  const here = [];
  for (const d of docs) {
    if (SYNC.paused()) break;
    if (pr.kb.some(x => x.id === d.id)) continue;
    const doc = { id: d.id, projectId: pr.id, name: d.name, size: d.text.length, at: d.at, text: d.text };
    // The file comes back on purpose: its note goes (no sweep deletes it while it is on its way), and it goes up, is kept
    // and listed in its turn: after a delete of it that was asked for before, and before one asked for meanwhile, which
    // then finds it listed and is not sent (kbForget).
    kbUnnote([d.id]);
    const no = await inTurn(d.id, async () => {
      const no = await kbUpload(doc);
      if (SYNC.paused()) return null;
      if (no && SYNC.on()) { doc.unsynced = true; failedUp(doc.id, no.refused); }
      // Listed and saved at once, as kbAdd does: a reload that cuts the restore short leaves each file it sent listed.
      await KBDB.put(doc.id, doc); pr.kb.push({ id: doc.id, name: doc.name, size: doc.size, at: doc.at });
      if (!SYNC.paused()) saveProjects();
      return { no };
    });
    if (!no) break;
    if (no.no && SYNC.on()) here.push({ name: d.name, why: no.no.why });
    added++;
  }
  return { added, here };
}
// What adding files says: how many were added, and which of them are on this device only, and why. Such a file keeps its
// mark and goes up later (when it is next used, or once Sleutel is opened or unlocked again).
function addedWords(project, added, here) {
  const files = n => `${n} file${n > 1 ? 's' : ''}`;
  if (!here.length) return `${files(added)} added to ${project}`;
  const one = here.length === 1, why = `${one ? 'it' : 'they'} could not be sent to the server. ${here[0].why}${here[0].later ? ' Sleutel tries again later.' : ''}`;
  if (here.length === added) return `${one ? `“${here[0].name}” was` : `${files(added)} were`} added to ${project}, but only on this device: ${why}`;
  return `${files(added)} added to ${project}. ${one ? `“${here[0].name}” is` : `${here.length} of them are`} only on this device: ${why}`;
}
function kbPick(pr) {
  const inp = el('input'); inp.type = 'file'; inp.multiple = true; inp.hidden = true; document.body.appendChild(inp);
  inp.addEventListener('change', () => { const l = [...inp.files]; inp.remove(); if (l.length) kbAdd(pr, l); });
  inp.click();
}
// The files of a project: each line says how long its text is (and that it is at the most Sleutel searches in one file,
// MOST_CHARS, when it is), and marks a file that is on this device only (not on the
// server yet, as features/kb.js keeps it to send); a tap removes it.
// Opened from the + menu (no anchor) it has a Back line, and Esc goes back there as Back does (ui/menu.js), also after the
// wait for which files are only on this device.
// How long Remove waits for the answer of the server before it says what it knows (the delete goes on meanwhile).
const REMOVE_WAIT = 4000;
export async function openKnowledge(pr, anchor) {
  const from = heldPick();
  const list = pr.kb || [], marks = SYNC.on() && list.length ? await Promise.all(list.map(d => notUp(d.id))) : [];
  openMenu(anchor || $('attach'), [
    ...(anchor ? [] : [{ label: 'Back', icon: I.back, run: openPlusMenu, back: true }]),
    { heading: list.length ? `Files in ${pr.name}` : `No files in ${pr.name} yet` },
    ...list.map((d, i) => ({ label: d.name, sub: `${d.size >= 1e6 ? (d.size / 1e6).toFixed(1) + 'M' : Math.max(1, Math.round(d.size / 1000)) + 'k'} characters${d.size >= MOST_CHARS ? ', the most Sleutel searches in one file' : ''} · ${marks[i] ? 'only on this device · ' : ''}tap to remove`, icon: I.doc,
      run: async () => {
        if (!(await confirmDialog('Remove this file?', `“${d.name}” is no longer searched in ${pr.name}.`, 'Remove'))) return;
        pr.kb = pr.kb.filter(x => x.id !== d.id); const gone = kbForget(d.id); saveProjects(); renderAll();
        // A delete the server did not get yet is sent again once it can be (kbForget): the page says so, also when the
        // server holds the answer for more than a few seconds (the delete goes on meanwhile, and its note stays until then).
        const ok = await Promise.race([gone, new Promise(r => setTimeout(() => r(null), REMOVE_WAIT))]);
        toast(ok ? 'File removed' : `“${d.name}” was removed here. Sleutel removes it from the server too once it can reach it.`);
      } })),
    { label: 'Add files', sub: 'PDF, Word, Excel, PowerPoint, text, web pages', icon: I.plus, run: () => kbPick(pr) },
  ], { note: `For every question in this project, Sleutel searches these files and sends the matching passages along, so even large documents can be used, up to ${MOST_WORDS} characters each.`, from, ...(anchor ? {} : { back: openPlusMenu }) });
}
// The line of the + menu that opens the files of the project the open chat is in. Without a project there is no such line.
export const projectFilesEntry = ({ project }) => project && { label: 'Project files', sub: `Files Sleutel searches in ${project.name}`, icon: I.doc, right: project.kb && project.kb.length ? String(project.kb.length) : '', menu: true, run: () => openKnowledge(project) };
// The / command that opens the same files.
export const filesCommand = { name: 'files', note: 'files of this project', run: ({ project }) => { if (project) openKnowledge(project); else toast('Open a chat in a project first'); } };
// The index of each file (features/kb-index.js indexDoc), by file id: made once, and anew when the file under that id
// has another text (a copy from a restore or from another device). It holds the text of the files, so it is forgotten
// at a lock and at a sign-out.
const kbIndex = new Map();
function kbIndexed(doc) {
  const had = kbIndex.get(doc.id);
  if (had && had.of === doc.text) return had;
  const idx = indexDoc(doc); kbIndex.set(doc.id, idx); return idx;
}
on('keys-emptied', () => kbIndex.clear());
on('leaving', () => kbIndex.clear());
export async function knowledgeNote(chat, history, step, queue, prov, signal) {
  const pr = projectById(chat.projectId); if (!pr || !pr.kb || !pr.kb.length) return '';
  const st = step({ t: 'route', label: 'Searching the project files', reason: '' });
  const docs = []; for (const d of pr.kb) { const x = await kbGet(d.id); if (x) docs.push(x); }
  let picked = [];
  if (!docs.length) { st.label = 'The project files could not be read'; st.reason = 'not in this browser and the server cannot be reached'; }
  else {
    const total = docs.reduce((n, d) => n + d.text.length, 0);
    if (total <= 14000) picked = docs.map(d => ({ name: d.name, text: d.text, part: 0 }));
    else { const users = history.filter(m => m.role === 'user'), q = users.slice(-2).map(plainText).join('\n'); picked = kbSearch(docs.map(kbIndexed), q); }
    st.label = picked.length ? `Used ${picked.length} passage${picked.length > 1 ? 's' : ''} from the project files` : 'Nothing in the project files matched';
    st.reason = [...new Set(picked.map(p => p.name))].join(', ').slice(0, 180);
  }
  queue();
  if (!picked.length) { st.done = true; return ''; }
  const body = picked.map(p => `<file name="${p.name}"${p.part ? ` part="${p.part}"` : ''}>\n${p.text}\n</file>`).join('\n\n');
  if (maskOn(chat, prov)) {           // names in the passages are masked too: the local model reads each passage whole, once
    const names = st.reason;
    let note;
    try { note = await readForNames(chat, signal, { texts: picked.map(p => `${p.name}\n${p.text}`), say: t => { st.reason = t; queue(); }, reading: 'your local model looks for names in the passages' }); }
    catch (e) { heldStep(st, e); queue(); throw e; }
    st.reason = [names, note].filter(Boolean).join(', ');
  }
  // The mark of the passages that go along (not of those the privacy mask held back), which a job for a paired device
  // reads (paired/run.js tainted): the words of the step may change.
  st.kb = true;
  st.done = true; queue();
  return `# Project files\nPassages from the files of the project "${pr.name}" that match the question. Use them when they help and say which file you used. If they don't contain the answer, say so instead of guessing.\n\n${body}`;
}
