// Storage (Settings › Storage): how much this browser keeps for Sleutel, and what takes the space, with the largest
// chats to open, download or delete; and what the Sleutel server keeps of the attachments, by chat, to remove. The foot
// of Settings leads here when the browser's storage is full.
import { $ } from '../core/dom.js';
import { app } from '../core/app.js';
import { S } from '../core/settings.js';
import { ACCT, LS_CHATS } from '../core/storage.js';
import { SYNC } from '../core/sync.js';
import { serverWords } from '../core/server.js';
import { filesByChat } from '../core/stored-rules.js';
import { goneIds, moveState, remove as removeFile, removeChat, serverFiles, unusedOnServer } from '../core/stored.js';
import { confirmDialog, toast } from '../ui/toast.js';
import { badge, meterEl, setStatus, settingList, settingRow, settingSection } from '../ui/controls.js';
import { deleteEntry } from '../ui/chat-menu.js';
import { closeTo } from '../ui/dialog.js';
import { openChat } from '../ui/navigation.js';
import { chatToMarkdown, saveFile, slug } from '../files/save.js';
import { kbForget, kbHeld, kbListed, kbNoted } from './kb.js';
import { dayOf, drawAgain, linksNote, loadShares, placeIn } from './shares.js';

// What this feature has in Settings: a box filled every time its page is shown, which draws its own sections.
export const storageSettings = { box: 'setStorage', fill: fillStorage };

const KB = 1024, MB = 1024 * KB, GB = 1024 * MB;
// The browser keeps about 5 MB of local storage for a site; the chats and the settings are kept there.
export const LOCAL_MAX = 5 * MB;
const WARN_AT = 0.8 * LOCAL_MAX;
// A size as people read it: '24 KB', '2.1 MB', '2.1 GB'. Something under a kilobyte is not said to be nothing.
export const sizeOf = n => n >= GB ? `${(n / GB).toFixed(1)} GB` : n >= MB / 10 ? `${(n / MB).toFixed(1)} MB` : `${n > 0 ? Math.max(1, Math.round(n / KB)) : 0} KB`;
const many = (n, one, more = one + 's') => `${n} ${n === 1 ? one : more}`;
// A row acts on the chat as it is now: a sync may have put a newer copy of it in place since the page was drawn.
const byId = id => app.chats.find(c => c.id === id);

// All that local storage holds for this site, in characters: what Sleutel writes is about a byte a character. At a
// glance (features/glance.js) says the same figure.
export function localSize() {
  let n = 0;
  try { for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i); n += k.length + (localStorage.getItem(k) || '').length; } } catch {}
  return n;
}
// The browser's own count, for everything the site keeps (with the files of projects), and whether it keeps the data
// when space runs low. Each is null where the browser does not say (a page that is not on https or localhost).
const ask = async (fn, ...a) => { try { return navigator.storage && navigator.storage[fn] ? await navigator.storage[fn](...a) : null; } catch { return null; } };

// The copy of the saved chats this browser keeps, by id. When its storage is full, core/local.js keeps them without
// their pictures and PDFs (each a line of text, marked dropped), or nothing new at all. With encryption on the chats are
// sealed in one vault, and only the chats as they are here can be counted (null).
function storedChats() {
  if (S.lock) return null;
  try { const list = JSON.parse(localStorage.getItem(LS_CHATS) || '[]'); return Array.isArray(list) ? new Map(list.filter(c => c && c.id).map(c => [c.id, c])) : null; } catch { return null; }
}
// What the saved chats take in this browser: their text, and apart from it the pictures and PDFs attached to them
// (kept in the chat as text). Private chats are never kept, so they do not count. What the storage could not keep
// is counted apart: chats that are not in it at all (gone), and attached files (dropped).
function chatSizes() {
  const stored = storedChats(), per = []; let text = 0, files = 0, nFiles = 0, dropped = 0, gone = 0;
  for (const c of app.chats.filter(x => !x.private)) {
    const kept = stored ? stored.get(c.id) : c;
    if (!kept) { gone++; per.push({ c, size: 0, pictures: 0, pdfs: 0, dropped: 0, gone: true }); continue; }
    let f = 0, pictures = 0, pdfs = 0, lost = 0;
    for (const m of kept.messages || []) for (const b of Array.isArray(m.content) ? m.content : []) {
      if (b.dropped) { lost++; continue; }
      if ((b.type !== 'image' && b.type !== 'document') || !b.source || typeof b.source.data !== 'string') continue;
      f += b.source.data.length; if (b.type === 'image') pictures++; else pdfs++;
    }
    const size = JSON.stringify(kept).length;
    per.push({ c, size, pictures, pdfs, dropped: lost }); text += size - f; files += f; nFiles += pictures + pdfs; dropped += lost;
  }
  return { per, text, files, nFiles, dropped, gone };
}

// The page, whole: once the server's part is in it too. A fill that a newer one took over from (the newer one emptied the
// box while this one waited for the server) ends with that one, so that whoever waits for the page gets it whole.
// drawn: called once what this browser keeps is on the page.
const fills = new WeakMap();
async function fillStorage(box, drawn) {
  let run = fillOnce(box, drawn);
  fills.set(box, run);
  await run;
  while (fills.get(box) !== run) { run = fills.get(box); await run; }
}
// What this browser keeps needs no server: it shows at once, and a line in the place of the server's part says that the
// server is asked. The server's part takes that place once it has answered (up to 10 seconds), unless the page was drawn
// again meanwhile.
async function fillOnce(box, drawn) {
  loadShares();                     // Delete below names the chat's shared links, also those made on another device
  const [estimate, kept, held] = await Promise.all([ask('estimate'), ask('persisted'), kbHeld()]);
  const chats = chatSizes(), docs = app.projects.flatMap(p => p.kb || []);
  // With sync on, a project file comes to this browser when a chat in its project needs it (features/kb.js): the
  // others are only with the account. Without sync every file is here.
  const here = held && SYNC.on() ? docs.filter(d => held.includes(d.id)) : docs;
  box.textContent = '';
  box.append(browserPart(estimate, kept), spacePart(chats, here, docs.length));
  if (chats.per.length) box.appendChild(largestPart(chats.per, box));
  // A page without an account keeps everything in this browser: there is no server part to show.
  const asking = ACCT && settingSection({ id: 'storServer', title: 'On the server' });
  if (asking) { asking.appendChild(settingRow({ name: 'Attachments', desc: 'Asking the Sleutel server what it keeps…' }).row); box.appendChild(asking); }
  if (drawn) drawn();
  if (!asking) return;
  const { sec: server, settled } = await serverPart(box);
  if (asking.isConnected) asking.replaceWith(server);
  await settled;
}

// This browser: the local storage against its limit, all the browser counts for the site, and keeping the data.
function browserPart(estimate, kept) {
  const sec = settingSection({ id: 'storBrowser', title: 'This browser' }), used = localSize();
  const local = settingRow({ name: 'Chats and settings', desc: `${sizeOf(used)} of about 5 MB`, stacked: true, status: true,
    control: meterEl({ label: 'Chats and settings', value: used, max: LOCAL_MAX, warnAt: WARN_AT }) });
  if (used >= WARN_AT) setStatus(local.status, 'warn', 'Almost full. Delete the chats you no longer need; the largest are below.');
  sec.appendChild(local.row);
  // The browser's own count. Some browsers leave local storage out of it and others count it in, so the line says what
  // is in it: else a count under the size of the chats above would look wrong.
  if (estimate && estimate.quota) {
    const desc = `${sizeOf(estimate.usage || 0)} of ${sizeOf(estimate.quota)} in use: project files, the copy of Sleutel for offline use and, in some browsers, the chats.`;
    sec.appendChild(settingRow({ name: 'Space the browser allows', desc }).row);
  }
  if (kept !== null) sec.appendChild(keepRow(kept));
  return sec;
}
// Keep Sleutel's data: the browser is asked not to clear it. It answers by itself, often after a look at how much the
// site is used, so a no is said, and the button stays for another time.
function keepRow(kept) {
  const mark = () => { const b = badge('Kept', 'ok'); b.id = 'storKept'; b.tabIndex = -1; return b; };
  const ctl = kept ? mark() : { label: 'Ask the browser', id: 'storKeep', run: b => keep(b) };
  const r = settingRow({ name: 'Keep Sleutel\'s data', desc: 'The browser may clear it when space runs low, unless it is kept.', control: ctl, status: true });
  async function keep(b) {
    b.disabled = true;
    if (await ask('persist')) {
      const m = mark(); b.replaceWith(m); m.focus();
      setStatus(r.status, 'ok', 'The browser keeps Sleutel\'s data, also when space runs low.');
    } else {
      b.disabled = false;
      setStatus(r.status, 'warn', 'The browser said no. Browsers often agree for a site that is installed as an app or used often.');
    }
  }
  return r.row;
}

// What takes the space: the chats, their pictures and PDFs, the files of projects, and the settings. What the storage
// could not keep is said under its row: with sync on, the server has it all the same.
function spacePart(chats, here, all) {
  const sec = settingSection({ id: 'storParts', title: 'What takes the space' });
  const line = (size, count) => count ? `${sizeOf(size)} · ${count}` : 'None yet';
  const notKept = (n, one) => `${n === 1 ? `1 ${one} is` : `${n} ${one}s are`} not kept in this browser: its storage was full.${SYNC.on() ? ` Your Sleutel server keeps ${n === 1 ? 'it' : 'them'}.` : ''}`;
  const keptChats = chats.per.length - chats.gone;
  for (const [name, desc, warn] of [
    ['Chats', line(chats.text, keptChats && many(keptChats, 'chat')), chats.gone && notKept(chats.gone, 'chat')],
    ['Pictures and PDFs in chats', line(chats.files, chats.nFiles && many(chats.nFiles, 'file')), chats.dropped && notKept(chats.dropped, 'file')],
    ['Project files', projectLine(here, all)],
    ['Settings, memory and keys', sizeOf(JSON.stringify(S).length)],
  ]) {
    const r = settingRow({ name, desc, status: !!warn });
    if (warn) setStatus(r.status, 'warn', warn);
    sec.appendChild(r.row);
  }
  return sec;
}
// The project files this browser holds, and how many more the account has.
function projectLine(here, all) {
  const size = here.reduce((n, d) => n + (Number(d.size) || 0), 0), away = all - here.length;
  if (!all) return 'None yet';
  const kept = here.length ? `${sizeOf(size)} · ${many(here.length, 'file')}` : 'None here yet';
  if (!away) return kept;
  const which = here.length ? (away === 1 ? 'One more is' : `${away} more are`) : (away === 1 ? 'The one file is' : `The ${away} files are`);
  return `${kept}. ${which} with your account and ${away === 1 ? 'comes' : 'come'} here when a chat needs ${away === 1 ? 'it' : 'them'}.`;
}

// The five largest chats, to open, to download as Markdown or to delete after a question. Their size is what this
// browser keeps of them.
function largestPart(per, box) {
  const sec = settingSection({ id: 'storLargest', title: 'Largest chats' });
  const files = x => [x.pictures && many(x.pictures, 'picture'), x.pdfs && many(x.pdfs, 'PDF')].filter(Boolean).join(' and ');
  const what = x => x.gone ? ['not kept in this browser'] : [sizeOf(x.size), files(x), x.dropped && `${many(x.dropped, 'file')} not kept`];
  const rows = per.slice().sort((a, b) => b.size - a.size).slice(0, 5).map(x => ({ key: x.c.id, name: x.c.title || 'Chat',
    detail: [...what(x), x.c.archived ? 'archived' : ''].filter(Boolean).join(' · '),
    // Open says which chat it opens, as the ⋯ next to it does.
    actions: [{ label: 'Open', ariaLabel: `Open ${x.c.title || 'Chat'}`, run: () => open(x.c.id, box) }],
    menu: [{ label: 'Download as Markdown', run: () => download(x.c.id, box) }, { label: 'Delete', danger: true, run: () => remove(x.c.id, box) }] }));
  sec.appendChild(settingList({ id: 'storLargest', columns: ['Chat'], rows, search: false }));
  return sec;
}
// The page is counted again without a chat that left it, and the focus goes to the row that took its place, or else to
// the heading of what takes the space: once what this browser keeps is drawn, without waiting for the server's part.
const again = (box, at) => drawAgain(box, b => new Promise(ok => { fillStorage(b, ok).catch(e => console.error(e)).finally(ok); }), at, () => $('ss-storParts'));
// The page does not follow the chats while it is open, so a chat can have gone (on another device, say) while its row is
// still here. Nothing is then done with it: the page says so, and is counted again without it.
async function gone(id, box) { await again(box, placeIn(box, id)); toast('This chat was deleted.'); }
// The chat takes the screen; the focus goes to its message box once Settings has closed.
function open(id, box) { if (!byId(id)) return gone(id, box); openChat(id); closeTo($('settings'), $('input')); }
function download(id, box) { const c = byId(id); if (!c) return gone(id, box); saveFile(`${slug(c.title)}.md`, chatToMarkdown(c), 'text/markdown;charset=utf-8'); toast('Chat downloaded'); }
// The question is the one of the chat's own menu (ui/chat-menu.js), with what the delete does to the chat's shared
// links. Once the chat is gone the page is counted again.
async function remove(id, box) {
  const c = byId(id);
  if (!c) return gone(id, box);
  const at = placeIn(box, id);
  await deleteEntry(c, linksNote(id)).run();
  if (byId(id)) return;
  await again(box, at);
}

/* ---- On the server: the attachments the Sleutel server keeps for the chats (core/stored.js) ---- */
// What the server keeps against the quota of the account, how far the move of the attachments still in the chats is,
// the files no chat uses, and the chats with files, the largest first, to open or to take the files of. Drawn from the
// server's list (GET /api/files) each time the page is shown; a server that keeps no files, or cannot be reached, says
// so in its place. Under the attachments (or the line in their place), what the project files take on the server and the
// project files no project lists (kbRows): once GET /api/kb answers, in the place of a line that says they are being
// counted, so that the attachments do not wait for them. Gives { sec, settled }: the part, and when the project files
// are in it too (what whoever waits for the page waits for).
const NO_STORE = 'This server keeps no attachments: they stay in this browser.';
// The words of the Sleutel server (core/server.js serverWords) for a failure of core/stored.js, whose errors say by a word
// of their own (kind) what went wrong: a sign-in that ran out is said as serverWords says one.
const words = e => serverWords(e && e.kind === 'signedout' ? { auth: true } : e);
const AGAIN = / Try again (?:in a moment|once it is back online)\.$/;
const them = n => (n === 1 ? 'it' : 'them');
// What a removal of n files from the server did, in sentences: how many went; of those the server refused, why (err:
// a refusal, or the server could not be asked again first, when none was tried); and of those whose delete Sleutel sends
// again by itself (the project files noted in this browser, features/kb.js kbForget: no answer, an error of the server, a
// sign-in that ran out), why (later), without the advice to try again, as no Remove is offered for them meanwhile.
// nothing: what is said when none of them was left to remove (they changed since the question).
function removedWords(n, { removed = 0, refused = 0, waiting = 0, err = null, later = null, nothing = '' }) {
  const out = [];
  if (removed) out.push(`${many(removed, 'file')} removed`);
  if (refused) {
    const who = !removed && !waiting ? (n === 1 ? 'The file' : 'The files') : removed && !waiting ? (refused === 1 ? 'The other' : 'The others') : many(refused, 'file');
    out.push(`${who} could not be removed. ${words(err)}`);
  }
  if (waiting) out.push(`${waiting === 1 ? '1 file was' : `${waiting} files were`} not removed yet. ${words(later).replace(AGAIN, '')} Sleutel removes ${them(waiting)} from the server once it can.`);
  if (!out.length) return nothing;
  return out.length === 1 ? out[0] : out.map(x => (/\.$/.test(x) ? x : x + '.')).join(' ');
}
async function serverPart(box) {
  const sec = settingSection({ id: 'storServer', title: 'On the server' });
  let list = null, failed = null;
  const kbAsked = kbList();
  try { list = await serverFiles(); } catch (e) { failed = e; }
  const slot = settingRow({ name: 'Project files', desc: 'Counting the project files…' }).row;
  let away = null;                  // the line of the attachments when the server's list could not be had
  const settled = kbAsked.then(kb => {
    // core/stored.js says of a server that did not answer properly, or in time, only that it could not be reached
    // (offline, without a status): when the project files, asked of the same server at the same time, failed as well,
    // their words say it for both rows, so that one failure is given one reason.
    if (away && failed.kind === 'offline' && !Number.isFinite(failed.status) && kb.error) away.textContent = `The attachments could not be counted. ${serverWords(kb.error)}`;
    if (slot.parentNode) slot.replaceWith(...kbRows(kb, sec, box));
  }).catch(e => console.error(e));
  if (!list) {
    const row = settingRow({ name: 'Attachments', desc: failed ? `The attachments could not be counted. ${words(failed)}` : NO_STORE }).row;
    if (failed) away = row.querySelector('.set-row-desc');
    sec.append(row, slot);
    return { sec, settled };
  }
  const { used = 0, limits } = list, quota = limits.quota || 0;
  const top = settingRow({ name: 'Attachments', desc: `${sizeOf(used)} of ${sizeOf(quota)}`, stacked: true, status: 'storMoving',
    control: meterEl({ label: 'Attachments on the server', value: used, max: quota, warnAt: 0.8 * quota }) });
  top.status.dataset.full = used >= 0.8 * quota ? '1' : '';
  paintMoving(moveState(), top.status);
  sec.append(top.row, slot);
  const unused = unusedOnServer(list.files);
  if (unused && unused.length) {
    const total = unused.reduce((n, f) => n + (Number(f.size) || 0), 0);
    sec.appendChild(settingRow({ name: 'Files no chat uses', desc: `${sizeOf(total)} · ${many(unused.length, 'file')} made more than a day ago`, danger: true,
      control: { label: 'Remove', id: 'storUnused', ariaLabel: 'Remove files no chat uses', run: b => removeUnused(unused, sec, box, b) } }).row);
  }
  const gone = new Set(goneIds());
  const rows = filesByChat(list.files).map(x => {
    const c = byId(x.chat), deleted = !c && (x.state === 'deleted' || x.state === 'trash' || gone.has(x.chat));
    const name = c ? c.title || 'Chat' : deleted ? 'A deleted chat' : 'A chat this device does not have';
    // A deleted chat the server keeps in its trash can still be restored (Data controls › Deleted chats): its files stay
    // with it until it leaves the trash, and the line says where it is instead of a day.
    const trash = deleted && x.state === 'trash';
    const detail = [sizeOf(x.size), many(x.count, 'file'), x.uploading && 'Uploading', x.due != null && `Removed on ${dayOf(x.due)}`, trash && 'in Deleted chats'].filter(Boolean).join(' · ');
    return { key: 'srv-' + x.chat, name, detail, actions: c ? [{ label: 'Open', ariaLabel: `Open ${name}`, run: () => open(x.chat, box) }] : [],
      menu: [{ label: 'Remove files', danger: true, run: () => removeFiles(x, { name, here: !!c, deleted, trash }, sec, box) }] };
  });
  sec.appendChild(settingList({ id: 'storServer', columns: ['Chat'], rows, search: 'Search chats with files' }));
  return { sec, settled };
}
// How far the move of the attachments still in the chats is (core/stored.js moveFiles), in the status line of the row of
// the server's space: also while the page is open ('files-moving', main.js). Nothing while there is nothing to move;
// then, when the server is almost full, that.
export function paintMoving(state, line = $('storMoving')) {
  if (!line) return;
  const { n, m, why } = state || {}, done = `Moving attachments to the server: ${n} of ${m}`;
  const words = !m ? '' : why === 'full' ? `Moving attachments to the server stopped at ${n} of ${m}: there is no room for more there.`
    : `${done}${{ offline: '. It goes on once the server can be reached.', busy: '. It waits while a chat is being answered or edited.',
      slim: '. It waits until the chats this browser had to shorten are back from the server.', signedout: '. It goes on once you are signed in again.' }[why] || ''}`;
  if (words) setStatus(line, why === 'full' ? 'warn' : '', words);
  else if (line.dataset.full === '1') setStatus(line, 'warn', 'Almost full. Remove the files of chats you no longer need; the largest are below.');
  else setStatus(line, '', '');
}
// The part is drawn again on its own after a removal, and the focus goes to the row that took the place at of the row
// that left, or else to its heading.
async function serverAgain(sec, box, at) {
  const { sec: fresh, settled } = await serverPart(box);
  if (!sec.isConnected) return;
  sec.replaceWith(fresh);
  const rows = [...fresh.querySelectorAll('.pn-row')].filter(r => !r.closest('[hidden]'));
  const to = at != null && rows.length ? rows[Math.min(Math.max(at, 0), rows.length - 1)].querySelector('button') : $('ss-storServer');
  if (to) {
    if (!to.matches('button')) to.tabIndex = -1;
    to.focus();
  }
  await settled;
}
// The files of one chat go from the server, after a question that says what that means for the chat: one of this device
// keeps its messages, but its attachments can no longer be opened or sent; those of a deleted chat go now instead of on
// their date.
async function removeFiles(x, { name, here, deleted, trash }, sec, box) {
  const what = here ? `“${name}” keeps its messages, but its attachments go from the Sleutel server: they can no longer be opened or sent.`
    : deleted ? `The attachments of this deleted chat go from the Sleutel server now${x.due != null ? `, not on ${dayOf(x.due)}` : ''}.${trash ? ' Restored from Deleted chats, it comes back without them.' : ''}`
      : 'Its attachments go from the Sleutel server: where the chat is on another device, they can no longer be opened there.';
  if (!await confirmDialog('Remove the files of this chat?', `${what} This can't be undone.`, 'Remove files', { danger: true })) return;
  const at = [...sec.querySelectorAll('.pn-row')].filter(r => !r.closest('[hidden]')).findIndex(r => r.dataset.key === 'srv-' + x.chat);
  let r;
  try { r = await removeChat(x.chat); } catch (e) { toast(`The files could not be removed. ${words(e)}`); return; }
  toast(r.busy ? `${many(r.removed, 'file')} removed. ${many(r.busy, 'file')} still being sent from another device ${r.busy === 1 ? 'stays' : 'stay'}.` : 'Files removed');
  await serverAgain(sec, box, at);
}
// The files no chat uses go, after a question. The server is asked again first: a file that a chat took meanwhile (a
// move, another device) stays.
async function removeUnused(list, sec, box, b) {
  const n = list.length;
  if (!await confirmDialog('Remove files no chat uses?', `No message of your chats refers to ${n === 1 ? 'this file' : `these ${n} files`} on the Sleutel server. Files made in the last day stay: they may belong to a chat still being made on another device. This can't be undone.`,
    `Remove ${many(n, 'file')}`, { danger: true })) return;
  b.disabled = true;
  let now = null, err = null;
  try { const fresh = await serverFiles(); now = fresh && unusedOnServer(fresh.files); } catch (e) { err = e; }
  const still = new Set((now || []).map(f => f.chat + '/' + f.fid)), go = list.filter(f => still.has(f.chat + '/' + f.fid));
  let removed = 0, failed = 0;
  for (const f of go) { try { if (await removeFile(f.chat, f.fid)) removed++; } catch (e) { failed++; err = e; } }
  toast(removedWords(n, { removed, refused: now ? failed : n, err,
    nothing: `Nothing was removed: meanwhile ${n === 1 ? 'this file' : 'these files'} came into use in a chat, or went from the Sleutel server.` }));
  await serverAgain(sec, box, null);
}

/* ---- On the server: the project files (features/kb.js; GET /api/kb) ---- */
// What the server says of the project files: { docs: [{ id, rev, size, bytes, at }], quota, most }, or { error } when it
// could not be had. Asked each time the page is shown, and for at most 10 seconds, as the list of the attachments is. A
// server from before IMPROVE4 gives docs only ({ id, rev, size }): neither bytes nor at, quota nor most.
async function kbList() {
  try {
    const r = await SYNC.api('GET', '/kb', undefined, AbortSignal.timeout(10000));
    const n = v => (Number.isFinite(v) && v > 0 ? v : null);
    return { docs: Array.isArray(r && r.docs) ? r.docs.filter(d => d && typeof d.id === 'string') : [], quota: n(r && r.quota), most: n(r && r.most) };
  } catch (e) { return { error: e && (e.name === 'TimeoutError' || e.name === 'AbortError') ? { timedOut: true } : e }; }
}
// The size of a project file on the server: on its disk (bytes, what the quota counts), or else the length of its record.
const kbBytes = d => (Number.isFinite(d.bytes) ? d.bytes : Number(d.size) || 0);
const DAY = 86400e3, count = n => n.toLocaleString('en');
// How long a project file no project lists stays before it is offered for removal: a week, as the files of a deleted
// chat stay on the server (FILES_GRACE_DAYS). A younger one may belong to a project still being saved on another device,
// one that went offline right after the file was sent; that device never sends the file up again once the server had it
// (features/kb.js), so one removed too soon would be a file its project lists and no other device can read.
const LEFT_DAYS = 7;
// The files of docs (GET /api/kb) that no project here lists, whose delete no note of this browser waits to send, and
// that were sent more than LEFT_DAYS ago (a server that gives no time for its files offers none): asked of the list that is
// drawn, and asked again of the server's answer at Remove.
function unlisted(docs) {
  const listed = kbListed(), noted = kbNoted(), old = Date.now() - LEFT_DAYS * DAY;
  return docs.filter(d => !listed.has(d.id) && !noted.has(d.id) && Number.isFinite(d.at) && d.at < old);
}
// The row of the project files on the server: what they take of what the server keeps for one person, and how many of the
// most files it keeps, with a meter, and a warning from 80% of either. Under it, the files no project lists, which adding
// files that did not finish left on the server (a page closed while one was on its way): offered only when the projects
// here are known to be the server's (the last round of sync ended well, the test features/kb.js kbSweep uses) and can be
// read (not while Sleutel is locked), and only those of unlisted(). Nothing goes from the server by itself.
function kbRows(kb, sec, box) {
  if (kb.error) return [settingRow({ name: 'Project files', desc: `The project files could not be counted. ${serverWords(kb.error)}` }).row];
  const { docs, quota, most } = kb, total = docs.reduce((t, d) => t + kbBytes(d), 0), n = docs.length;
  const full = (!!quota && total >= 0.8 * quota) || (!!most && n >= 0.8 * most);
  const desc = `${sizeOf(total)}${quota ? ` of ${sizeOf(quota)}` : ''} · ${most ? `${count(n)} of ${count(most)} files` : `${count(n)} file${n === 1 ? '' : 's'}`}`;
  const top = settingRow({ name: 'Project files', desc, stacked: !!quota, status: full,
    control: quota ? meterEl({ label: 'Project files on the server', value: total, max: quota, warnAt: 0.8 * quota }) : undefined });
  if (full) setStatus(top.status, 'warn', 'Almost full. Remove files you no longer need from your projects.');
  const rows = [top.row];
  if (SYNC.state() !== 'ok' || SYNC.paused()) return rows;
  const left = unlisted(docs);
  if (left.length) {
    rows.push(settingRow({ name: 'Project files no project lists', desc: `${sizeOf(left.reduce((t, d) => t + kbBytes(d), 0))} · ${many(left.length, 'file')} sent more than ${LEFT_DAYS} days ago`, danger: true,
      control: { label: 'Remove', id: 'storKbLeft', ariaLabel: 'Remove project files no project lists', run: b => removeLeftovers(left, sec, box, b) } }).row);
  }
  return rows;
}
// The project files no project lists go, after a question. The server is asked again first, and each file that is still
// one of unlisted() there goes as a removed project file goes (features/kb.js kbForget, which looks at the projects once
// more in its turn): one sent again meanwhile stays. A delete the server does not take now keeps its note in this browser
// and goes again after the next round of sync that ends well; one it refuses (4xx) does not, and the row offers the file
// again.
async function removeLeftovers(left, sec, box, b) {
  const n = left.length, one = n === 1;
  if (!await confirmDialog('Remove project files no project lists?', `No project lists ${one ? 'this file' : `these ${n} files`}: ${one ? 'it was' : 'they were'} left on the Sleutel server by adding files that did not finish. Files sent in the last ${LEFT_DAYS} days stay: they may belong to a project still being saved on another device. If a device has been offline since ${one ? 'it was' : 'they were'} sent, a project there may still list ${them(n)}. This can't be undone.`,
    `Remove ${many(n, 'file')}`, { danger: true })) return;
  b.disabled = true;
  const fresh = await kbList();
  let removed = 0, refused = 0, waiting = 0, err = null, later = null;
  if (fresh.error) { refused = n; err = fresh.error; }
  else {
    const still = new Set(unlisted(fresh.docs).map(d => d.id));
    for (const d of left.filter(x => still.has(x.id))) {
      const told = {};
      if (await kbForget(d.id, told)) removed++;
      else if (kbNoted().has(d.id)) { waiting++; later = told.error || later; }
      else { refused++; err = told.error || err; }
    }
  }
  toast(removedWords(n, { removed, refused, waiting, err, later,
    nothing: `Nothing was removed: meanwhile ${one ? 'this file was' : 'these files were'} put in a project, sent to the Sleutel server again, or taken from it.` }));
  await serverAgain(sec, box, null);
}
