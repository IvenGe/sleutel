// Deleted chats (Settings › Data controls): the chats the Sleutel server keeps in its trash after a delete, the newest
// first, to bring back here and on every device (Restore) or to remove from the server now (Delete for good). The
// server's side is api/lib/trash.js (SYNC-DESIGN 3.4 Trash); a restore goes up through sync (core/sync.js restore).
import { el } from '../core/dom.js';
import { on } from '../core/events.js';
import { S } from '../core/settings.js';
import { SYNC } from '../core/sync.js';
import { serverWords } from '../core/server.js';
import { isChat, lockTag } from '../core/sync-rules.js';
import { storedBlocks } from '../core/stored-rules.js';
import { copyRefs } from '../core/stored.js';
import { confirmDialog, toast } from '../ui/toast.js';
import { settingList, settingRow } from '../ui/controls.js';
import { openPanel } from '../ui/panel.js';
import { dayOf } from './shares.js';
import { sizeOf } from './storage-page.js';

// What this feature has in Settings: a row, drawn every time its page is shown, whose Show opens the list.
export const trashSettings = { box: 'setTrash', fill: fillTrash };

const DAYS = 60;                          // TRASH_DAYS of the server, as it is unless its operator changed it
const TITLES_MAX = 4 * 1048576;           // what the list fetches of the newest entries to show their titles
const isObj = x => !!x && typeof x === 'object' && !Array.isArray(x);
const many = (n, one, more = one + 's') => `${n} ${n === 1 ? one : more}`;
const hhmm = ms => new Date(ms).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

function fillTrash(box) {
  box.textContent = '';
  // Without an account there is no server to keep them; with one that could not be reached when the page started, the
  // list comes once it can be.
  if (!SYNC.on()) {
    const desc = SYNC.account() ? 'The Sleutel server keeps the chats you delete, but it cannot be reached right now. Open this page again once it can.'
      : 'Restoring deleted chats needs the Sleutel server: open Sleutel through its own web address.';
    box.appendChild(settingRow({ name: 'Deleted chats', desc }).row);
    return;
  }
  box.appendChild(settingRow({ name: 'Deleted chats', desc: `Chats deleted on any of your devices stay on the Sleutel server for ${DAYS} days. Restore one, or delete it for good.`,
    control: { label: 'Show', id: 'trashShow', ariaLabel: 'Show deleted chats', run: () => openPanel('Deleted chats', body => { draw(body, 'first'); }) } }).row);
}

/* ---- what the list holds ---- */
// The entries as the server listed them last ({tid, id, rev, by, at, size, k}), and the titles this page read of them
// (tid → the title; null when the entry did not open as a chat). The titles stay only while unlocked: they go with the
// keys when Sleutel locks.
let entries = [];
const titles = new Map();
on('keys-emptied', () => { titles.clear(); entries = []; const box = document.getElementById('trashBox'); if (box) box.textContent = ''; });

const isEntry = e => isObj(e) && typeof e.tid === 'string' && typeof e.id === 'string' && Number.isFinite(e.at) && Number.isFinite(e.size) && typeof e.k === 'string';
// An entry this page can open: readable, or sealed under the lock it has. Any other k is a passphrase from before.
const readable = e => e.k === '' || e.k === lockTag(S);
const nameOf = e => { const t = titles.get(e.tid); return t ? t : !readable(e) ? 'An encrypted chat' : t === null ? 'A chat that cannot be read' : 'A deleted chat'; };
// Who deleted it, as the server names the writer: a tab of a page of Release 1 ('p1:' + its id; this browser's are
// in sync's notes), an older page ('p0:'), a scheduled task ('task:'); a device of version 2 by its id ('d:').
function whoOf(by) {
  const s = typeof by === 'string' ? by : '', mine = SYNC.tabs();
  if (s.startsWith('p1:')) return mine.has(s.slice(3)) ? 'on this device' : 'on another device';
  if (s.startsWith('d:')) { let dev = ''; try { dev = localStorage.getItem('sleutel.dev') || ''; } catch {} return dev && s.slice(2) === dev ? 'on this device' : 'on another device'; }
  if (s.startsWith('p0:')) return 'by an older version of Sleutel';
  if (s.startsWith('task:')) return 'by a scheduled task';
  return '';
}
const detailOf = e => [[`Deleted on ${dayOf(e.at)} at ${hhmm(e.at)}`, whoOf(e.by)].filter(Boolean).join(' '), sizeOf(e.size),
  !readable(e) ? 'encrypted with an earlier passphrase' : ''].filter(Boolean).join(' · ');

// The list of the server, and the titles of the newest entries this page can open, up to TITLES_MAX of them (an entry
// larger than that keeps no title: its whole chat would come down for one line). Throws when the server cannot be asked.
async function load() {
  const r = await SYNC.api('GET', '/v2/trash'), list = (isObj(r) && Array.isArray(r.items) ? r.items : []).filter(isEntry);
  const want = [];
  let room = TITLES_MAX;
  for (const e of list) if (readable(e) && !titles.has(e.tid) && e.size <= room) { want.push(e.tid); room -= e.size; }
  if (want.length) {
    try {
      const f = await SYNC.api('POST', '/v2/trash/fetch', { tids: want, max: TITLES_MAX });
      for (const it of isObj(f) && Array.isArray(f.items) ? f.items : []) {
        const c = await openEntry(it);
        if (c !== undefined) titles.set(it.tid, c ? (typeof c.title === 'string' && c.title.trim() ? c.title : 'Chat') : null);
      }
    } catch { /* the list shows without them */ }
  }
  return list;
}
// What an entry the server sent holds: the chat (opened with the passphrase when it is sealed), null when it is no chat
// of that id, undefined when it cannot be opened here (another passphrase, or Sleutel locked meanwhile).
async function openEntry(it) {
  if (!isObj(it) || !isObj(it.data)) return null;
  const c = await SYNC.open(it.data);
  if (c === null && it.data.enc) return undefined;
  return isChat(c) && c.id === it.id ? c : null;
}

/* ---- the list, in the panel ---- */
// The list drawn in the panel: a line while the server is asked, then the list, the newest first. focus: 'first' puts
// the focus on the first Restore (the list was just opened), a number on the row that took that place (a row left),
// or else on the line that says the list is empty. 'again': Try again of a list that could not be shown, whose button
// goes while the server is asked: the focus goes to the line that says so, which then says why it failed again, and to
// the first Restore once the list came, so that a keyboard and a screen reader stay where they were, as in Shared links
// and the activity log of the sandbox.
async function draw(body, focus) {
  const box = el('div'); box.id = 'trashBox'; box.dataset.state = 'asking';
  const line = el('p', 'pn-note'); line.setAttribute('role', 'status'); line.textContent = 'Asking the Sleutel server…';
  box.appendChild(line);
  body.textContent = ''; body.appendChild(box);
  if (focus === 'again') { line.tabIndex = -1; line.focus(); }
  let list;
  try { list = await load(); }
  catch (e) {
    if (!box.isConnected) return;
    // What went wrong, in the words of the rest of Settings (core/server.js serverWords), where a sign-in to this site
    // that ran out is renewed in another tab: a reload would end a private chat that is open behind Settings, without
    // asking (features/private.js). Try again is there for every failure: once signed in there, it brings the list.
    line.textContent = 'The list could not be shown. ' + serverWords(e, { elsewhere: true });
    const again = el('button', 'btn btn-small'); again.type = 'button'; again.id = 'trashAgain'; again.textContent = 'Try again';
    again.addEventListener('click', () => draw(body, 'again'));
    box.appendChild(again); box.dataset.state = 'failed';
    return;
  }
  if (!box.isConnected) return;
  entries = list;
  // A line above the list says what it holds; an empty list has its own line instead.
  const intro = el('p', 'pn-note');
  intro.textContent = `${many(list.length, 'deleted chat')}, the newest first. Restore brings one back on every device; Delete for good removes it from the server now.`;
  const rows = list.map(e => {
    const name = nameOf(e);
    return { key: e.tid, name, detail: detailOf(e), actions: [
      { label: 'Restore', ariaLabel: `Restore ${name}`, run: () => restoreOne(e.tid, body) },
      { label: 'Delete for good', ariaLabel: `Delete ${name} for good`, danger: true, run: () => dropOne(e.tid, body) }] };
  });
  const wrap = settingList({ columns: ['Chat'], rows, search: 'Search deleted chats', empty: `No deleted chats. A chat you delete stays here for ${DAYS} days.` });
  wrap.classList.add('trash-list');
  const table = wrap.querySelector('.set-list'); if (table) table.setAttribute('aria-labelledby', 'pnTitle');
  const none = wrap.querySelector('.list-empty'); if (none) none.tabIndex = -1;
  box.textContent = '';
  box.append(...(list.length ? [intro] : []), wrap);
  box.dataset.state = 'ready';
  focusIn(box, focus);
}
function focusIn(box, focus) {
  if (focus == null) return;
  const shown = [...box.querySelectorAll('.pn-row')].filter(r => !r.hidden && r.style.display !== 'none');
  const row = focus === 'first' || focus === 'again' ? shown[0] : shown[Math.min(focus, shown.length - 1)];
  const to = row ? row.querySelector('button') : focus === 'first' ? null : box.querySelector('.list-empty');
  if (to) to.focus();
}
const placeOf = tid => [...document.querySelectorAll('#trashBox .pn-row')].filter(r => !r.hidden && r.style.display !== 'none').findIndex(r => r.dataset.key === tid);
const NOT_HERE = 'This chat is no longer among the deleted chats.';
const OLD_PASS = 'This chat was encrypted with an earlier passphrase and cannot be opened with this one.';

/* ---- Restore and Delete for good ---- */
// Why a restore did not go, by the result of core/sync.js restore: no answer of the server ('offline'), an answer of the
// server that was an error ('server', with its status: a 502 page of nginx, a 403 of a firewall) and a sign-in to this
// site that ran out ('expired') in the words of the rest of Settings (core/server.js serverWords), where a sign-in is
// renewed in another tab, as the list says it; the others in words of their own. A 429 (a rate limit in front of the
// server) is a refusal for a moment, as the sync line says it (core/sync-status.js), with what to do.
const NOT_RESTORED = 'The chat could not be restored. ';
const WHY = {
  off: 'Restoring needs the Sleutel server.',
  locked: 'The chat could not be restored while Sleutel is locked or a question about encryption waits for an answer.',
  offline: () => NOT_RESTORED + serverWords({}),
  server: r => NOT_RESTORED + (r.status === 429 ? 'The Sleutel server is refusing requests for a moment (error 429). Try again in a moment.' : serverWords({ status: r.status })),
  expired: () => NOT_RESTORED + serverWords({ auth: true }, { elsewhere: true }),
  'too-big': 'The chat could not be restored: it is larger than the Sleutel server takes.',
  lock: 'The chat could not be restored: the Sleutel server refused it for its encryption.',
  sync2: 'The chat could not be restored: this account now syncs with a newer version of Sleutel.',
  refused: 'The chat could not be restored: the Sleutel server refused it.',
};
const whyNot = r => { const w = WHY[r.why] || WHY.refused; return typeof w === 'function' ? w(r) : w; };
// One Restore or Delete for good at a time; the list says it is busy meanwhile.
let working = false;
const busy = yes => { working = yes; const box = document.getElementById('trashBox'); if (box) box.setAttribute('aria-busy', yes ? 'true' : 'false'); };
// The entry is fetched and opened, and goes up through sync: on its id when that is free, else as a new chat, whose files
// on the server get copies of their own (as a branch's do). Once the server has it, its entry leaves the trash, and the
// list is drawn again without it.
async function restoreOne(tid, body) {
  if (working) return;
  const e = entries.find(x => x.tid === tid);
  if (!e) return;
  if (!readable(e)) { toast(OLD_PASS); return; }
  busy(true);
  try {
    let item;
    try { const r = await SYNC.api('POST', '/v2/trash/fetch', { tids: [tid] }); item = (isObj(r) && Array.isArray(r.items) ? r.items : []).find(x => isObj(x) && x.tid === tid); }
    catch (err) { toast(NOT_RESTORED + serverWords(err, { elsewhere: true })); return; }
    if (!item) { toast(NOT_HERE); await again(body, tid); return; }
    const c = await openEntry(item);
    if (c === undefined) { toast(OLD_PASS); return; }
    if (!c) { toast('This deleted chat could not be read.'); return; }
    let copyFailed = 0;
    const prepare = async x => {
      if (x.id === c.id) return x;
      const r = await copyRefs(x).catch(() => ({ chat: x, failed: [] }));
      copyFailed = r.failed.length;
      return r.chat;
    };
    const r = await SYNC.restore(c, { prepare });
    if (r.why) { toast(whyNot(r)); return; }
    titles.delete(tid);
    try { await SYNC.api('POST', '/v2/trash/drop', { tids: [tid] }); } catch { /* it stays in the list: Delete for good still removes it */ }
    const lost = r.asNew ? copyFailed : await filesGone(r.chat), name = typeof c.title === 'string' && c.title.trim() ? c.title : 'Chat';
    toast(`“${name}” is back in your chats${r.asNew ? ', as a new chat' : ''}.${lost ? ` ${lost === 1 ? '1 attached file was' : `${lost} attached files were`} removed from the server with the delete and did not come back.` : ''}`);
    await again(body, tid);
  } finally { busy(false); }
}
// The files of a restored chat on the Sleutel server that went with its delete (core/stored.js removes them once the
// server has the delete): its own references whose file the server no longer lists. 0 when that cannot be told.
async function filesGone(c) {
  const mine = [...new Set(storedBlocks(c).filter(b => b.stored.chat === c.id).map(b => b.stored.fid))];
  if (!mine.length) return 0;
  try {
    const r = await SYNC.api('GET', '/files?chat=' + encodeURIComponent(c.id)), there = new Set((isObj(r) && Array.isArray(r.files) ? r.files : []).map(f => f && f.fid));
    return mine.filter(f => !there.has(f)).length;
  } catch { return 0; }
}
// After a red question: the entry goes from the server's trash, and with it what the server keeps of its files.
async function dropOne(tid, body) {
  if (working) return;
  const e = entries.find(x => x.tid === tid);
  if (!e) return;
  const t = titles.get(e.tid), what = t ? `“${t}”` : 'This chat';
  if (!(await confirmDialog('Delete this chat for good?', `${what} goes from the Sleutel server now. It can't be restored afterwards.`, 'Delete for good', { danger: true }))) return;
  busy(true);
  try {
    try { await SYNC.api('POST', '/v2/trash/drop', { tids: [tid] }); }
    catch (err) { toast('The chat could not be deleted for good. ' + serverWords(err, { elsewhere: true })); return; }
    titles.delete(tid);
    toast('Chat deleted for good');
    await again(body, tid);
  } finally { busy(false); }
}
// The list drawn anew without the row of tid; the focus goes to the row that took its place.
async function again(body, tid) {
  if (!body.isConnected || !document.getElementById('trashBox')) return;
  const at = placeOf(tid);
  await draw(body, at < 0 ? 0 : at);
}
