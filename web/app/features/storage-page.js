// Storage (Settings › Storage): how much this browser keeps for Sleutel, and what takes the space, with the largest
// chats to open, download or delete. The foot of Settings leads here when the browser's storage is full.
import { $ } from '../core/dom.js';
import { app } from '../core/app.js';
import { S } from '../core/settings.js';
import { toast } from '../ui/toast.js';
import { badge, meterEl, setStatus, settingList, settingRow, settingSection } from '../ui/controls.js';
import { deleteEntry } from '../ui/chat-menu.js';
import { openChat } from '../ui/navigation.js';
import { refreshPart } from '../ui/settings-pages.js';
import { chatToMarkdown, saveFile, slug } from '../files/save.js';

// What this feature has in Settings: a box filled every time its page is shown, which draws its own sections.
export const storageSettings = { box: 'setStorage', fill: fillStorage };

const KB = 1024, MB = 1024 * KB, GB = 1024 * MB;
// The browser keeps about 5 MB of local storage for a site; the chats and the settings are kept there.
const LOCAL_MAX = 5 * MB, WARN_AT = 0.8 * LOCAL_MAX;
// A size as people read it: '24 KB', '2.1 MB', '2.1 GB'. Something under a kilobyte is not said to be nothing.
const sizeOf = n => n >= GB ? `${(n / GB).toFixed(1)} GB` : n >= MB / 10 ? `${(n / MB).toFixed(1)} MB` : `${n > 0 ? Math.max(1, Math.round(n / KB)) : 0} KB`;
const many = (n, one, more = one + 's') => `${n} ${n === 1 ? one : more}`;
// A row acts on the chat as it is now: a sync may have put a newer copy of it in place since the page was drawn.
const byId = id => app.chats.find(c => c.id === id);

// All that local storage holds for this site, in characters: what Sleutel writes is about a byte a character.
function localSize() {
  let n = 0;
  try { for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i); n += k.length + (localStorage.getItem(k) || '').length; } } catch {}
  return n;
}
// The browser's own count, for everything the site keeps (with the files of projects), and whether it keeps the data
// when space runs low. Each is null where the browser does not say (a page that is not on https or localhost).
const ask = async (fn, ...a) => { try { return navigator.storage && navigator.storage[fn] ? await navigator.storage[fn](...a) : null; } catch { return null; } };

// What the saved chats hold: their text, and apart from it the pictures and PDFs attached to them (kept in the chat as
// text). Private chats are never kept, so they do not count.
function chatSizes() {
  const per = []; let text = 0, files = 0, nFiles = 0;
  for (const c of app.chats.filter(x => !x.private)) {
    let f = 0, pictures = 0, pdfs = 0;
    for (const m of c.messages || []) for (const b of Array.isArray(m.content) ? m.content : []) {
      if ((b.type !== 'image' && b.type !== 'document') || !b.source || typeof b.source.data !== 'string') continue;
      f += b.source.data.length; if (b.type === 'image') pictures++; else pdfs++;
    }
    const size = JSON.stringify(c).length;
    per.push({ c, size, pictures, pdfs }); text += size - f; files += f; nFiles += pictures + pdfs;
  }
  return { per, text, files, nFiles };
}

async function fillStorage(box) {
  const [estimate, kept] = await Promise.all([ask('estimate'), ask('persisted')]);
  const chats = chatSizes(), docs = app.projects.flatMap(p => p.kb || []);
  box.textContent = '';
  box.append(browserPart(estimate, kept), spacePart(chats, docs));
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

// What takes the space: the chats, their pictures and PDFs, the files of projects, and the settings.
function spacePart(chats, docs) {
  const sec = settingSection({ id: 'storParts', title: 'What takes the space' });
  const docSize = docs.reduce((n, d) => n + (Number(d.size) || 0), 0);
  const line = (size, count) => count ? `${sizeOf(size)} · ${count}` : 'None yet';
  for (const [name, desc] of [
    ['Chats', line(chats.text, chats.per.length && many(chats.per.length, 'chat'))],
    ['Pictures and PDFs in chats', line(chats.files, chats.nFiles && many(chats.nFiles, 'file'))],
    ['Project files', line(docSize, docs.length && many(docs.length, 'file'))],
    ['Settings, memory and keys', sizeOf(JSON.stringify(S).length)],
  ]) sec.appendChild(settingRow({ name, desc }).row);
  return sec;
}

// The five largest chats, to open, to download as Markdown or to delete after a question.
function largestPart(per, box) {
  const sec = settingSection({ id: 'storLargest', title: 'Largest chats' });
  const files = x => [x.pictures && many(x.pictures, 'picture'), x.pdfs && many(x.pdfs, 'PDF')].filter(Boolean).join(' and ');
  const rows = per.slice().sort((a, b) => b.size - a.size).slice(0, 5).map(x => ({ key: x.c.id, name: x.c.title || 'Chat',
    detail: [sizeOf(x.size), files(x), x.c.archived ? 'archived' : ''].filter(Boolean).join(' · '),
    actions: [{ label: 'Open', run: () => { $('settings').close(); openChat(x.c.id); } }],
    menu: [{ label: 'Download as Markdown', run: () => download(x.c.id) }, { label: 'Delete', danger: true, run: () => remove(x.c.id, box) }] }));
  sec.appendChild(settingList({ id: 'storLargest', columns: ['Chat'], rows, search: false }));
  return sec;
}
function download(id) { const c = byId(id); if (!c) return; saveFile(`${slug(c.title)}.md`, chatToMarkdown(c), 'text/markdown;charset=utf-8'); toast('Chat downloaded'); }
// The question is the one of the chat's own menu (ui/chat-menu.js). Once the chat is gone the page is counted again,
// and the focus goes to the row that took its place, or else to the heading of the list.
async function remove(id, box) {
  const c = byId(id);
  if (c) await deleteEntry(c).run();
  if (byId(id)) return;
  await refreshPart(storageSettings.box);
  const list = $('ss-storLargest') && $('ss-storLargest').closest('.set-section'), to = (list && list.querySelector('.pn-row .btn')) || $('ss-storParts');
  if (!to) return;
  if (!to.matches('button')) to.tabIndex = -1;
  to.focus();
}
