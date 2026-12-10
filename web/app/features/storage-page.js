// Storage (Settings › Storage): how much this browser keeps for Sleutel, and what takes the space, with the largest
// chats to open, download or delete. The foot of Settings leads here when the browser's storage is full.
import { $ } from '../core/dom.js';
import { app } from '../core/app.js';
import { S } from '../core/settings.js';
import { LS_CHATS } from '../core/storage.js';
import { SYNC } from '../core/sync.js';
import { toast } from '../ui/toast.js';
import { badge, meterEl, setStatus, settingList, settingRow, settingSection } from '../ui/controls.js';
import { deleteEntry } from '../ui/chat-menu.js';
import { closeTo } from '../ui/dialog.js';
import { openChat } from '../ui/navigation.js';
import { chatToMarkdown, saveFile, slug } from '../files/save.js';
import { kbHeld } from './kb.js';
import { chatsDeleted, drawAgain, linksNote, loadShares, placeIn } from './shares.js';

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

async function fillStorage(box) {
  loadShares();                     // Delete below names the chat's shared links, also those made on another device
  const [estimate, kept, held] = await Promise.all([ask('estimate'), ask('persisted'), kbHeld()]);
  const chats = chatSizes(), docs = app.projects.flatMap(p => p.kb || []);
  // With sync on, a project file comes to this browser when a chat in its project needs it (features/kb.js): the
  // others are only with the account. Without sync every file is here.
  const here = held && SYNC.on() ? docs.filter(d => held.includes(d.id)) : docs;
  box.textContent = '';
  box.append(browserPart(estimate, kept), spacePart(chats, here, docs.length));
  if (chats.per.length) box.appendChild(largestPart(chats.per, box));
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
// the heading of what takes the space.
const again = (box, at) => drawAgain(box, fillStorage, at, () => $('ss-storParts'));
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
  chatsDeleted([id]);
  await again(box, at);
}
