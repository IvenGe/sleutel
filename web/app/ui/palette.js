// The palette of Ctrl+K: one field that finds what Sleutel can go to or do (the menu of the open chat, the chats, the
// + menu, the / prompts and commands, the pages of Settings) and runs the line that is chosen. It took the place of the
// old Ctrl+K, which put the cursor in the search box of the list of chats: its last line still does that.
import { $, el } from '../core/dom.js';
import { app } from '../core/app.js';
import { current } from '../core/chats.js';
import { SYNC } from '../core/sync.js';
import { showModal } from './dialog.js';
import { closeMenu, menuEl } from './menu.js';
import { fold } from './find.js';
import { searchChats } from './search.js';
import { chatMenuOf } from './sidebar.js';
import { plusLines } from './plusmenu.js';
import { openChat } from './navigation.js';
import { openSettingsAt, openSettingsTab } from './settings-pages.js';
import { setSide } from './theme.js';
import { toast } from './toast.js';

const LABEL = 'Search chats, actions and settings', MOST = 50, NEWEST = 8;
// The / prompts and commands, as features/prompts.js gives them each time the palette draws its lines: a function that
// gives [{ name, note, run, kind: 'prompt' | 'command' }].
let commandLines = () => [];
export function setCommandLines(fn) { commandLines = fn; }

// The title of a section of Settings is the text of its heading itself: a count or a badge can stand in the heading
// after it (as ui/settings-pages.js reads it for its index).
const titleOf = h => [...h.childNodes].filter(n => n.nodeType === 3).map(n => n.textContent).join('').trim();
// The heading of a section gets the focus once its page shows it, as after a link of the page's index: a screen reader
// says where it went, and Tab goes on in that section.
function headingFocus(id) {
  const h = $(id);
  if (!h || !h.getClientRects().length) return;
  h.tabIndex = -1; h.focus({ preventScroll: true });
}
// The pages in the rail of Settings now, and on each the sections that show. The rail leaves a page out by hiding its
// button only once Settings shows a page, so Account (there only with the server) is asked for itself.
function settingsLines(typed) {
  const out = [];
  for (const b of document.querySelectorAll('#setTabs .set-tab')) {
    if (b.id === 'tab-account' ? !SYNC.on() : b.hidden) continue;
    const id = b.id.slice(4), page = b.getAttribute('aria-label') || '';
    out.push({ label: page, where: 'Settings', run: () => openSettingsTab(id) });
    if (!typed) continue;
    const sec = $('sec-' + id);
    for (const h of sec ? sec.querySelectorAll('h4.set-section-title[id]') : []) {
      const part = h.closest('.set-section'), title = titleOf(h), to = h.id;
      if (title && !(part && part.hidden)) out.push({ label: title, where: 'Settings › ' + page, run: () => openSettingsAt(to).then(() => headingFocus(to)) });
    }
  }
  return out;
}
// Every line that can be found, in the order of their sources, each { label, sub, where, run } (on for a switch of the
// + menu; chat for a chat, which its source has found already). With nothing typed the chats are the newest that are
// not archived.
function allLines(raw, typed) {
  const out = [], c = current();
  if (c && !c.private) for (const it of chatMenuOf(c)) if (it && !it.heading && it.run) out.push({ label: it.label, sub: it.sub || '', where: 'This chat', danger: !!it.danger, run: it.run });
  const pool = app.chats.filter(x => !x.private), found = searchChats(pool, typed ? raw : '').list;
  for (const x of typed ? found : found.filter(y => !y.archived).slice(0, NEWEST)) {
    // A pull can take the chat away while the palette is open (deleted on another device).
    out.push({ label: x.title || 'New chat', sub: x.archived ? 'Archived' : '', where: 'Chat', chat: true,
      run: () => { if (app.chats.some(y => y.id === x.id)) openChat(x.id); else toast('This chat was deleted meanwhile'); } });
  }
  for (const it of plusLines()) {
    if (!it || it.heading || !it.run) continue;
    const group = String(it.group || '').trim();
    out.push({ label: it.label, sub: it.sub || '', where: group ? '+ menu › ' + group : '+ menu', run: it.run, ...('on' in it ? { on: !!it.on } : {}) });
  }
  for (const x of commandLines()) out.push({ label: '/' + x.name, sub: x.note || '', where: x.kind === 'prompt' ? 'Prompt' : 'Command', run: x.run });
  out.push(...settingsLines(typed));
  return out;
}
// How well a line fits what was typed, best first: 0 its label starts with the text, 1 a word of its label does, 2 every
// typed word is in its label, 3 in its label or where it is; -1 it does not fit. A / before a prompt or a command, and
// before what was typed, does not count.
const wordStart = (l, q) => { for (let i = l.indexOf(q); i >= 0; i = l.indexOf(q, i + 1)) if (i === 0 || !/[\p{L}\p{N}]/u.test(l[i - 1])) return true; return false; };
function rankOf(label, where, q, words) {
  const l = fold(label).replace(/^\//, ''), w = fold(where);
  if (l.startsWith(q)) return 0;
  if (wordStart(l, q)) return 1;
  if (words.every(t => l.includes(t))) return 2;
  return words.every(t => l.includes(t) || w.includes(t)) ? 3 : -1;
}
// The lines for what was typed: those that fit, best first, and in a tie in the order of their sources and their own
// order (a stable sort); a chat that its source found only in its messages comes last of all. At most MOST.
function linesFor(raw) {
  const q = fold(raw).trim().replace(/\s+/g, ' ').replace(/^\//, ''), words = q.split(' ').map(t => t.replace(/^\//, '')).filter(Boolean);
  const all = allLines(raw.trim(), !!q);
  if (!q) return all.slice(0, MOST);
  const ranked = [];
  for (const x of all) {
    const r = rankOf(x.label, x.chat ? '' : x.where, q, words);
    if (r >= 0 || x.chat) ranked.push({ x, r: r >= 0 ? r : 4 });
  }
  return ranked.sort((a, b) => a.r - b.r).slice(0, MOST).map(y => y.x);
}

let d = null, field = null, list = null, status = null, items = [], sel = 0, chosen = null;
// The palette is made once: a dialog with the field (a combobox that names the chosen line), the list of lines and a
// status that says how many were found, read out by a screen reader.
function make() {
  if (d) return d;
  d = el('dialog', 'palette'); d.id = 'palette'; d.setAttribute('aria-label', 'Go to or run');
  field = el('input', 'palette-field'); field.type = 'text'; field.id = 'paletteField'; field.autocomplete = 'off'; field.spellcheck = false; field.placeholder = LABEL;
  field.setAttribute('enterkeyhint', 'go');
  for (const [k, v] of [['role', 'combobox'], ['aria-label', LABEL], ['aria-expanded', 'true'], ['aria-controls', 'paletteList'], ['aria-autocomplete', 'list']]) field.setAttribute(k, v);
  // The list is no stop for Tab of its own (a box that scrolls would be one): the field names its chosen line.
  list = el('div', 'palette-list'); list.id = 'paletteList'; list.setAttribute('role', 'listbox'); list.setAttribute('aria-label', 'Results'); list.tabIndex = -1;
  status = el('div', 'sr'); status.setAttribute('role', 'status');
  d.append(field, list, status);
  document.body.appendChild(d);
  field.addEventListener('input', draw);
  d.addEventListener('keydown', onKey);
  // A click beside the palette (on its backdrop) closes it.
  d.addEventListener('click', e => {
    if (e.target !== d) return;
    const r = d.getBoundingClientRect();
    if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) d.close();
  });
  return d;
}
// A line of the list: what it is, a few words more, and where it is, all set as text (chat titles come from the models
// and from other devices). An option of the field, which names it; a click or a tap runs it, and the field keeps the focus.
function lineEl(x, i) {
  const o = el('div', 'pal-line' + (x.note ? ' pal-note' : '') + (x.last ? ' pal-last' : '') + (x.danger ? ' is-danger' : '')); o.id = 'palette-' + i; o.setAttribute('role', 'option');
  const text = el('span', 'pal-text'), l = el('span', 'pal-label'); l.textContent = x.label; text.appendChild(l);
  if (x.sub) { const s = el('span', 'pal-sub'); s.textContent = x.sub; text.appendChild(s); }
  o.appendChild(text);
  if ('on' in x) { const s = el('span', 'pal-state'); s.textContent = x.on ? 'On' : 'Off'; o.appendChild(s); }
  if (x.where) { const w = el('span', 'pal-where'); w.textContent = x.where; o.appendChild(w); }
  if (x.note) o.setAttribute('aria-disabled', 'true');
  else o.setAttribute('aria-label', [x.label, x.sub, 'on' in x ? (x.on ? 'on' : 'off') : '', x.where].filter(Boolean).join(', '));
  o.addEventListener('mousedown', e => e.preventDefault());
  o.addEventListener('click', () => choose(i));
  return o;
}
// Draws the lines for what the field holds, the first one chosen. Nothing found: one note that says so, which cannot be
// run, and the last line, which is always there.
function draw() {
  const raw = field.value, found = linesFor(raw);
  const last = { label: 'Search in the list of chats', last: true, run: () => searchList(raw.trim()) };
  items = [...(found.length ? found : [{ label: `Nothing found for “${raw.trim()}”.`, note: true }]), last];
  sel = 0; list.textContent = ''; list.scrollTop = 0;
  items.forEach((x, i) => list.appendChild(lineEl(x, i)));
  status.textContent = `${found.length} result${found.length === 1 ? '' : 's'}`;
  mark();
}
function mark() {
  [...list.children].forEach((o, i) => { o.setAttribute('aria-selected', String(i === sel)); o.classList.toggle('is-sel', i === sel); });
  field.setAttribute('aria-activedescendant', 'palette-' + sel);
  const o = list.children[sel];
  if (!o) return;
  if (o.offsetTop < list.scrollTop) list.scrollTop = o.offsetTop;
  else if (o.offsetTop + o.offsetHeight > list.scrollTop + list.clientHeight) list.scrollTop = o.offsetTop + o.offsetHeight - list.clientHeight;
}
// The arrows go round the lines; Enter runs the chosen one; Ctrl+K closes the palette (and goes no further, where it
// would open it again); Esc closes it as it closes any dialog. Tab goes round what can have the focus in the palette: the
// field, and the Undo and Close of a toast that stands in it (ui/toast.js), never out of it. The arrows and Enter are
// the field's: a key on a button of that toast does what the button does.
function onKey(e) {
  const mod = e.ctrlKey || e.metaKey;
  if (mod && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'k') { e.preventDefault(); e.stopPropagation(); d.close(); return; }
  if (e.key === 'Tab' && !mod && !e.altKey) {
    e.preventDefault();
    const stops = [field, ...d.querySelectorAll('#toast.is-on button')].filter(n => n.getClientRects().length), at = stops.indexOf(document.activeElement);
    stops[at < 0 ? 0 : (at + (e.shiftKey ? -1 : 1) + stops.length) % stops.length].focus();
    return;
  }
  if (e.target !== field) return;
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
    e.preventDefault(); sel = (sel + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length; mark(); return;
  }
  if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); choose(sel); }
}
// The chosen line runs once the palette has closed: ui/dialog.js gives the focus back to what had it first, and the line
// moves it from there (a chat to its message box, Settings to its page).
function choose(i) {
  const x = items[i];
  if (!x || x.note) return;
  chosen = x; d.close();
}
function run(x) {
  const was = document.activeElement;
  x.run();
  if (!('on' in x)) return;
  // A switch of the + menu opens that menu again to show itself switched. Run from here, the palette says it instead,
  // and the focus stays where it was.
  if (menuEl) { closeMenu(); if (was && was.isConnected) was.focus({ preventScroll: true }); }
  const now = plusLines().find(y => y && y.label === x.label && 'on' in y);
  if (now) toast(`${x.label} is ${now.on ? 'on' : 'off'}`);
}
// The last line: the list of chats, shown when it is hidden, with the cursor in its search box. What was typed goes
// there, and the list follows it; with nothing typed the box keeps what it holds, as Ctrl+K did before the palette.
function searchList(text) {
  if ($('app').classList.contains('side-closed')) setSide(false);
  const s = $('search');
  if (text) { s.value = text; s.dispatchEvent(new Event('input', { bubbles: true })); }
  s.focus(); s.select();
}
// Opens the palette, empty, on its first line; what had the focus gets it back when it closes (ui/dialog.js).
let wired = false;
export function openPalette() {
  make();
  if (d.open) return;
  field.value = ''; draw();
  showModal(d);
  // After the listener of ui/dialog.js, which the first showModal adds: the focus is back before the line runs.
  if (!wired) { wired = true; d.addEventListener('close', () => { const x = chosen; chosen = null; if (x) run(x); }); }
  field.focus();
}
