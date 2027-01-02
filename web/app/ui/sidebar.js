// The list of chats and projects at the side.
import { I } from '../core/icons.js';
import { $, el, isSmall } from '../core/dom.js';
import { app } from '../core/app.js';
import { projectById } from '../core/chats.js';
import { saveChats } from '../core/save.js';
import { SYNC } from '../core/sync.js';
import { on } from '../core/events.js';
import { closeMenu, menuEl, openMenu } from './menu.js';
import { setSide } from './theme.js';
import { filterChats, filtersOn, groupChats, labelsOf, noFilters } from './find.js';
import { decorateItem, searchChats } from './search.js';
import { paintTop } from './thread.js';
import { openChat, renderAll } from './navigation.js';

// What stands above the chats, top to bottom (the projects, for example): functions that give an element, a list of
// elements, or nothing. Handed over by main.js; asked each time the list is drawn.
let listTop = [];
export function setListTop(list) { listTop = list; }
// What the menu of a chat offers, top to bottom: functions of the chat that give one entry for ui/menu.js
// ({ label, icon, run, ... }), a list of entries, or nothing. Handed over by main.js; asked when the menu opens.
let chatMenu = [];
export function setChatMenu(list) { chatMenu = list; }
const chatLines = c => chatMenu.flatMap(make => make(c) || []);
// The same lines, for the palette of Ctrl+K (ui/palette.js): its lines of This chat.
export const chatMenuOf = c => chatLines(c);
// The menu of a chat at another button than its ⋯ in the list: the title above the conversation (ui/thread.js).
export function openChatMenu(chat, anchor) { openMenu(anchor, chatLines(chat)); }

let renamingId = null, drawing = false, reopened = null;
// Turns the name of this chat in the list into a box to type a new one in. Rename from elsewhere (the title above the
// conversation) shows the list first when it is closed, and the chat in it when the list shows other chats now (a
// search, a label, the filters under the search box or another project left it out: they are put aside, as a search
// with nothing typed would show it); once the name is done with Enter or Esc, the list closes again and the focus goes
// back to where the rename came from.
export function renameChat(c) {
  reopened = null;
  if ($('app').classList.contains('side-closed')) { reopened = { from: document.activeElement }; setSide(false); }
  renamingId = c.id; renderList();
  if (renamingId === c.id) return;
  $('search').value = ''; app.labelFilter = null; app.filters = noFilters(); app.showArchived = app.showArchived || !!c.archived;
  if (app.filterProject && app.filterProject !== c.projectId) app.filterProject = null;
  renamingId = c.id; renderAll();
}

// Typing in Search chats draws the list SEARCH_MS after the last key, not at every key: each draw searches every chat,
// and on a large account the box fell behind the fingers. An emptied box (also Esc in the field), Enter and ArrowDown
// draw at once (ui/events.js wireSidebar). While a draw waits the list says it is busy (aria-busy), so that a screen
// reader waits for the results it is about to get; every renderList ends the wait, as it draws what the box holds then.
export const SEARCH_MS = 150;
let soon = 0;
export function searchSoon(now) {
  clearTimeout(soon); soon = 0;
  if (now || !$('search').value.trim()) { renderList(); return; }
  $('chatList').setAttribute('aria-busy', 'true');
  soon = setTimeout(renderList, SEARCH_MS);
}

export function renderList() {
  // The list is drawn anew for every change, also while someone works in it with the keyboard: the control that had the
  // focus gets it back afterwards (refocus). The browser says blur when it takes out a rename box that has the focus;
  // that is no click elsewhere, so the box is drawn again with what was typed in it.
  const box = $('chatList'), had = box.contains(document.activeElement) ? document.activeElement : null;
  clearTimeout(soon); soon = 0; box.setAttribute('aria-busy', 'false');
  drawnSynced = SYNC.on();
  const typed = had && had.matches('.chat-rename') ? { value: had.value, start: had.selectionStart, end: had.selectionEnd } : null;
  drawing = true; box.textContent = ''; drawing = false;
  if (app.filterProject && !projectById(app.filterProject)) app.filterProject = null;
  for (const part of listTop) for (const e of [].concat(part() || [])) box.appendChild(e);
  const inProject = projectById(app.filterProject);
  const all = app.chats.filter(c => !c.private && (!inProject || c.projectId === inProject.id));
  const labels = labelsOf(all).sort((a, b) => a.localeCompare(b));
  if (app.labelFilter && !labels.includes(app.labelFilter)) app.labelFilter = null;       // the last chat with that label is gone
  if (labels.length) box.appendChild(labelRow(labels));
  // The filters under the labels: offered while something is typed, and kept in sight while one is on, so that a filter
  // that leaves out every chat can be seen and turned off. A filter on makes the list a search: one group, its count in
  // the heading, the archived chats among the others (unless Archived keeps only those).
  const filtered = filtersOn(app.filters);
  if ($('search').value.trim() || filtered) box.appendChild(filterRow(filtered));
  if (inProject || app.labelFilter) box.appendChild(allChats(inProject));
  // Without a search, a filter, a label or a project, the chats stand under the day they were last used on (Today,
  // Yesterday, Previous 7 days, ..., a month): ui/find.js groupChats.
  const found = searchChats(all, $('search').value), searching = !!(found.terms.length || found.tags.length || filtered), now = Date.now();
  const { list, archived, groups } = groupChats(filterChats(found.list, app.filters, now), { searching, labelFilter: app.labelFilter, showArchived: app.showArchived, inProject, onlyArchived: !!app.filters.archived, now });
  if (!list.length) box.appendChild(emptyNote(searching, inProject, filtered));
  // Each heading is a heading for a screen reader too (the page's first level is its greeting): the date of a chat is
  // said by the heading it stands under alone, and a reader goes from group to group by them.
  groups.forEach(([name, items]) => {
    const h = el('div', 'list-head'); h.textContent = name; h.setAttribute('role', 'heading'); h.setAttribute('aria-level', '2'); box.appendChild(h);
    items.forEach(c => box.appendChild(markWaiting(decorateItem(chatItem(c, typed), c, found), c)));
  });
  if (!searching && archived.length) box.appendChild(archiveToggle(archived.length));
  if (renamingId && !box.querySelector('.chat-rename')) renamingId = null;                // that chat left the list
  if (had) refocus(box, had.dataset.key, typed);
  drawnDay = dayOf(now); followDay();
}
// The date groups follow the clock: the list drawn on one day is drawn again once that day has gone, just after midnight
// when the page is open then, and within a minute after a computer that slept wakes (a timer can come late after a
// sleep, so it looks each minute at most), or at once when the page comes back into sight on another day.
const dayOf = t => new Date(t).toDateString(), MINUTE = 60e3;
let drawnDay = '', night = 0;
function followDay() {
  clearTimeout(night);
  const now = Date.now(), d = new Date(now), next = new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1).getTime();
  const id = setTimeout(() => {
    if (night !== id) return;                                  // a later draw took over (only one look waits at a time)
    night = 0;
    if (dayOf(Date.now()) !== drawnDay) renderList(); else followDay();
  }, Math.min(MINUTE, next - now + 1000));
  night = id;
}
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && drawnDay && dayOf(Date.now()) !== drawnDay) renderList(); });
// The control with this data-key in the list as it is drawn now.
const keyed = key => key ? [...$('chatList').querySelectorAll('[data-key]')].find(n => n.dataset.key === key) : null;
// The name of the row whose ⋯ has this key (the rename box, while the name is being changed, has the same key).
const nameOf = key => key && key.replace(/^(chat|project)-more:/, '$1:');
// Gives the focus back to the control that had it before the list was drawn again. When that one is gone, it goes to
// the same row: Rename picked in the menu of the ⋯ puts a box in place of the whole row, and the focus goes straight
// into it, past no other chat. When the row is gone too (All chats, after it was used), it goes to the first chat, so
// that a keyboard user goes on from the list instead of the top of the page. A rename box that takes the place of the
// name gets it with the name selected, or with what was typed and the cursor.
function refocus(box, key, typed) {
  const to = keyed(key) || keyed(nameOf(key)) || box.querySelector('.chat-link[data-key^="chat:"]');
  if (!to) return;
  to.focus({ preventScroll: true });
  if (!to.matches('.chat-rename')) return;
  if (typed) to.setSelectionRange(typed.start, typed.end); else to.select();
}
// One chip per label in use; a click shows only the chats with that label, a second click all of them again.
function labelRow(labels) {
  const row = el('div', 'label-row');
  labels.forEach(l => { const b = el('button', 'label-chip' + (app.labelFilter === l ? ' is-on' : '')); b.type = 'button'; b.dataset.key = 'label:' + l; b.textContent = '#' + l; b.title = app.labelFilter === l ? 'Show all chats' : `Only chats labelled ${l}`; b.addEventListener('click', () => { app.labelFilter = app.labelFilter === l ? null : l; renderList(); }); row.appendChild(b); });
  return row;
}
// The row of filters under the search box: Files and Archived switch (aria-pressed), the date chip opens a pick-one menu
// of times (Any time, Past week, Past month, Past year), and Clear filters, while one is on, turns them all off. Each
// draws the list anew, and refocus gives the focus back to the chip by its data-key. The labels and the project are no
// part of it: they keep their own chips and row in the list. The chips have a class of their own, in the look of the
// label chips, so that what looks for a label chip finds only labels.
const SINCE = [['', 'Any time'], ['week', 'Past week'], ['month', 'Past month'], ['year', 'Past year']];
function filterRow(on) {
  const f = app.filters, row = el('div', 'filter-row');
  row.setAttribute('role', 'group'); row.setAttribute('aria-label', 'Filter the results');
  const chip = (key, text, isOn, title) => {
    const b = el('button', 'filter-chip' + (isOn ? ' is-on' : '')); b.type = 'button'; b.dataset.key = 'filter:' + key; b.textContent = text; b.title = title;
    row.appendChild(b); return b;
  };
  const toggle = (key, text, title) => {
    const b = chip(key, text, !!f[key], title); b.setAttribute('aria-pressed', String(!!f[key]));
    b.addEventListener('click', () => { app.filters[key] = !app.filters[key]; renderList(); });
  };
  toggle('files', 'Files', 'Only chats with attached files');
  toggle('archived', 'Archived', 'Only archived chats');
  // The date chip says the time chosen. Its menu is drawn by ui/menu.js and stays open when the list is drawn anew
  // meanwhile (news from the server, a search that waited): it finds the chip drawn in its place by its id, and this
  // one says so (aria-expanded) until the menu closes, also when it closes before it met the new chip. A pick reads
  // app.filters as it is then, not as it was when the menu opened.
  const pick = SINCE.find(([k]) => k === f.since) || SINCE[0], date = chip('since', pick[1], !!pick[0], 'When the chat was last used');
  date.id = 'filterSince'; date.insertAdjacentHTML('beforeend', I.chev);
  date.setAttribute('aria-haspopup', 'menu'); date.setAttribute('aria-expanded', String(!!(menuEl && menuEl._anchor && menuEl._anchor.id === date.id)));
  const shut = () => { const now = document.getElementById(date.id); if (now) now.setAttribute('aria-expanded', 'false'); };
  date.addEventListener('click', () => openMenu(date, SINCE.map(([k, label]) => ({ label, checked: (app.filters.since || '') === k, run: () => { app.filters.since = k; renderList(); } })), { pick: true, returnTo: date, onClose: shut }));
  // Clear filters goes with what it cleared: the focus goes to Files, the first chip, where the row starts. With nothing
  // typed the row goes too, and refocus gives the focus to the first chat, as it does when All chats has been used.
  if (on) chip('clear', 'Clear filters', false, 'Turn every filter off').addEventListener('click', () => {
    app.filters = noFilters(); renderList();
    const to = keyed('filter:files'); if (to) to.focus({ preventScroll: true });
  });
  return row;
}
// A list that shows part of the chats (those of a project, or with a label) has a visible way back to all of them, right
// above the chats. The project row and the label chip still toggle as well. Leaving a project also leaves it for the
// next chat, as a second click on the project does, so the pill of the message box goes with it.
function allChats(inProject) {
  const b = el('button', 'list-exit', I.back); b.type = 'button'; b.dataset.key = 'all-chats'; b.append('All chats');
  b.addEventListener('click', () => {
    app.labelFilter = null;
    if (!inProject) { renderList(); return; }
    app.filterProject = null; app.draftProject = null; renderAll();
  });
  return b;
}
// The empty list says whether chats are kept on the other devices as well, which the page knows once it knows who is
// signed in: after the list is drawn for the first time. So the list is drawn again when that changes.
let drawnSynced = null;
on('sync-state-changed', () => { if (drawnSynced !== null && SYNC.on() !== drawnSynced) renderList(); });
// With a filter on, the note says that the filters left nothing: what was typed (or the label clicked) may well match.
function emptyNote(searching, inProject, filtered) {
  const p = el('p', 'list-empty'), what = $('search').value.trim() || (app.labelFilter ? '#' + app.labelFilter : '');
  p.textContent = filtered ? (what ? `No chats match “${what}” with these filters.` : 'No chats match these filters.')
    : searching || app.labelFilter ? `No chats match “${what}”.` : inProject ? `No chats in ${inProject.name} yet. Choose New chat to start one.` : SYNC.on() ? 'No chats yet. Conversations you start are kept here and on your other devices.' : 'No chats yet. Conversations you start are kept here, in this browser.';
  return p;
}
function archiveToggle(n) {
  const b = el('button', 'archive-toggle'); b.type = 'button'; b.dataset.key = 'archived';
  b.textContent = app.showArchived ? 'Hide archived chats' : `Archived chats (${n})`;
  b.addEventListener('click', () => { app.showArchived = !app.showArchived; renderList(); });
  return b;
}
// The box in which a chat gets a new name: Enter or a click elsewhere keeps it, Escape does not. Drawn again while it
// is in use (typed), it keeps what was typed, and refocus puts the cursor back where it was.
function renameBox(c, typed) {
  const inp = el('input', 'chat-rename'); inp.value = typed ? typed.value : c.title; inp.setAttribute('aria-label', 'Chat name');
  inp.dataset.key = 'chat:' + c.id;
  let finished = false;
  const finish = (save, byKey) => {
    if (finished) return; finished = true; const v = inp.value.trim(); if (save && v) { c.title = v; c.titled = true; saveChats(); }
    renamingId = null; renderList(); paintTop();
    const back = reopened; reopened = null;
    if (back && byKey) { setSide(true); if (back.from && back.from.isConnected && back.from !== document.body) back.from.focus(); }
  };
  // The key is used up here: the focus goes back to the name of the chat at once, and Enter must not press that too.
  inp.addEventListener('keydown', e => { if (e.key !== 'Enter' && e.key !== 'Escape') return; e.preventDefault(); finish(e.key === 'Enter', true); });
  inp.addEventListener('blur', () => { if (!drawing) finish(true); });
  // Opened with the mouse, the focus is not in the list yet: the box takes it once it is drawn. When refocus gave it the
  // focus already, what may have been typed since stays as it is.
  if (!typed) setTimeout(() => { if (document.activeElement !== inp) { inp.focus(); inp.select(); } });
  return inp;
}
function chatItem(c, typed) {
  const row = el('div', 'chat-item' + (c.id === app.currentId ? ' is-active' : ''));
  if (renamingId === c.id) { row.appendChild(renameBox(c, typed)); return row; }
  const link = el('button', 'chat-link' + (c.unread ? ' is-unread' : '')); link.textContent = c.title; link.title = c.title + (c.unread ? ' (new result)' : '');
  link.dataset.key = 'chat:' + c.id;
  if (c.id === app.currentId) link.setAttribute('aria-current', 'page');
  link.addEventListener('click', () => { openChat(c.id); if (isSmall()) setSide(true); });
  const more = el('button', 'chat-more', I.more); more.setAttribute('aria-label', `Options for ${c.title}`); more.dataset.key = 'chat-more:' + c.id;
  row.append(link, more);
  menuOnRow(row, more, () => chatLines(c));
  row.addEventListener('keydown', e => { if (e.key === 'F2' && !e.defaultPrevented && !mods(e)) { e.preventDefault(); renameChat(c); } });
  return row;
}
// A chat whose command waits for Run or Skip says so under its name, wherever it is in the list (app.waiting, kept by
// sandbox/tool.js). The line is added after the search has marked the name, which writes the name anew. A chat whose
// reply (or work plan) is being written says 'Writing…' there in the same way, unless it waits for an OK, which says
// more: a reply goes on in its own chat while another one is open (app.streaming), and the list is drawn again when it
// starts and when it ends (chat/send.js, features/plan.js renderAll). Its line is no mark of a wait (.chat-wait).
function markWaiting(row, c) {
  const link = row.querySelector('.chat-link');
  if (!link) return row;
  if (app.waiting.has(c.id)) {
    const w = el('span', 'chat-wait'); w.textContent = 'Waits for your OK';
    row.classList.add('is-waiting'); link.appendChild(w);
  } else if (app.streaming && app.streaming.chatId === c.id) {
    const w = el('span', 'chat-writing'); w.textContent = 'Writing…';
    row.classList.add('is-writing'); link.appendChild(w);
  }
  return row;
}

const isMenuKey = e => (e.key === 'F10' && e.shiftKey) || e.key === 'ContextMenu';
const mods = e => e.altKey || e.ctrlKey || e.metaKey || e.shiftKey;
// The arrow keys go from a row of the list to the one above or below it (the name of a chat or a project).
function stepRow(e) {
  const links = [...$('chatList').querySelectorAll('.chat-link')], row = e.target.closest('.chat-item');
  const at = links.findIndex(l => row && row.contains(l)), to = links[at + (e.key === 'ArrowDown' ? 1 : -1)];
  e.preventDefault();                                             // and so no scrolling of the list
  if (at > -1 && to) to.focus();
}
// The ⋯ of a row in the list (a chat, a project) opens the menu of that row and says so (aria-haspopup, and
// aria-expanded while it is open); Shift+F10, the Menu key or a right click on the row opens the same menu, the arrow
// keys go to the row above or below, and Delete (or Backspace) is Delete of the menu (F2, Rename, is in chatItem). Esc gives the focus back to
// where the menu was opened from, the name of the row or its ⋯, and so does a picked line, before it runs: what the
// line does next (a dialog, the rename box) then comes back there too. Both are found again by their data-key, because
// the list may have been drawn anew while the menu was open. items: a function that makes the lines when it opens, given
// the ⋯ (a line that opens a menu of its own opens it there). A list drawn anew while the menu of a row is open (a
// command that starts to wait, news from the server) leaves that menu open: the new row takes over the ⋯ the menu
// belongs to, and shows that its menu is open, and a click on that ⋯ still closes it. The ⋯ knows the row it stands in
// now (_row), and marks that one.
export function menuOnRow(row, more, items) {
  const held = menuEl && menuEl._anchor;
  const keep = !!held && held !== more && !!held._row && !held.isConnected && held.dataset.key === more.dataset.key;
  const btn = keep ? held : more;
  if (keep) {
    // Only the row menu marks its row: a menu of another kind on the same ⋯ (Project files) has no onClose that unmarks it.
    const own = held._row.row.classList.contains('is-menu');
    held.setAttribute('aria-label', more.getAttribute('aria-label')); more.replaceWith(held); if (own) row.classList.add('is-menu');
  }
  else {
    btn.setAttribute('aria-haspopup', 'menu'); btn.setAttribute('aria-expanded', 'false');
    btn.addEventListener('click', () => openRowMenu(btn, btn));
  }
  btn._row = { row, items };
  const open = e => { e.preventDefault(); if (!(menuEl && menuEl._anchor === btn)) openRowMenu(btn, e.target.closest('[data-key]') || btn); };
  row.addEventListener('keydown', e => {
    if (e.defaultPrevented) return;
    if (isMenuKey(e)) { open(e); return; }                          // preventDefault: and so no menu of the browser
    if (mods(e)) return;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') stepRow(e);
    // Delete does what Delete in the menu does, with Undo. So does Backspace: the key of a Mac laptop that is called
    // delete is that one. The box for a new name is no row of this kind: there both keys take away a letter.
    else if (e.key === 'Delete' || e.key === 'Backspace') { const del = btn._row.items(btn).find(l => l.danger); if (del) { e.preventDefault(); del.run(); } }
  });
  // A right click (or a long press) on the row opens its menu, at its ⋯, instead of the menu of the browser.
  row.addEventListener('contextmenu', open);
}
function openRowMenu(more, from) {
  const back = from.dataset.key, home = () => { const to = keyed(back); if (to) to.focus(); };
  openMenu(more, more._row.items(more), {
    returnTo: from,                                                 // a picked line and Esc give the focus back to the name or the ⋯
    onOpen: () => { more._row.row.classList.add('is-menu'); more.setAttribute('aria-expanded', 'true'); },
    onClose: () => {
      more._row.row.classList.remove('is-menu'); more.setAttribute('aria-expanded', 'false');
      if (!document.activeElement || document.activeElement === document.body) home();
    },
  });
  // ui/menu.js gives the focus to the ⋯ on Esc: a menu opened from the name of its row gives it back to that name.
  if (from !== more && menuEl && menuEl._anchor === more) {
    menuEl.addEventListener('keydown', e => { if (e.key !== 'Escape') return; e.stopPropagation(); closeMenu(); home(); });
  }
}

// On a phone the open list lies over the chat. Esc puts it away and gives the focus to the button that brings it back,
// unless something on top of it takes Esc first: a menu, a dialog, or a field with text in it (the rename box cancels
// with Esc). It listens before everything else, so that one Esc does one thing. main.js wires no keys of the list, so
// the list listens from the moment it is loaded.
function phoneEsc(e) {
  if (e.key !== 'Escape' || e.defaultPrevented || e.isComposing || !isSmall() || $('app').classList.contains('side-closed')) return;
  if (menuEl || document.querySelector('dialog[open]')) return;
  const t = e.target;
  if (t instanceof Element && (t.matches('.chat-rename') || (/^(INPUT|TEXTAREA)$/.test(t.tagName) && t.value))) return;
  e.preventDefault(); e.stopPropagation();
  setSide(true); $('openSide').focus();
}
document.addEventListener('keydown', phoneEsc, true);
