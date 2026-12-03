// The list of chats and projects at the side.
import { I } from '../core/icons.js';
import { $, el, isSmall } from '../core/dom.js';
import { app } from '../core/app.js';
import { projectById } from '../core/chats.js';
import { saveChats } from '../core/save.js';
import { SYNC } from '../core/sync.js';
import { openMenu } from './menu.js';
import { setSide } from './theme.js';
import { groupChats, labelsOf } from './find.js';
import { decorateItem, searchChats } from './search.js';
import { paintTop } from './thread.js';
import { openChat } from './navigation.js';

// The projects above the chats: { row(project): the row of one project, create(): what the + next to "Projects"
// starts }. Handed over by main.js; without it the list has no part for projects.
let projectRows = null;
export function setProjectRows(rows) { projectRows = rows; }
// What the menu of a chat offers, top to bottom: functions of the chat that give one entry for ui/menu.js
// ({ label, icon, run, ... }), a list of entries, or nothing. Handed over by main.js; asked when the menu opens.
let chatMenu = [];
export function setChatMenu(list) { chatMenu = list; }

let renamingId = null;
// Turns the name of this chat in the list into a box to type a new one in.
export function renameChat(c) { renamingId = c.id; renderList(); }

export function renderList() {
  const box = $('chatList'); box.textContent = '';
  if (app.filterProject && !projectById(app.filterProject)) app.filterProject = null;
  if (projectRows) projectsPart(box);
  const inProject = projectById(app.filterProject);
  const all = app.chats.filter(c => !c.private && (!inProject || c.projectId === inProject.id));
  const labels = labelsOf(all).sort((a, b) => a.localeCompare(b));
  if (app.labelFilter && !labels.includes(app.labelFilter)) app.labelFilter = null;       // the last chat with that label is gone
  if (labels.length) box.appendChild(labelRow(labels));
  const found = searchChats(all, $('search').value), searching = !!(found.terms.length || found.tags.length);
  const { list, archived, groups } = groupChats(found.list, { searching, labelFilter: app.labelFilter, showArchived: app.showArchived, inProject });
  if (!list.length) box.appendChild(emptyNote(searching, inProject));
  groups.forEach(([name, items]) => {
    const h = el('div', 'list-head'); h.textContent = name; box.appendChild(h);
    items.forEach(c => box.appendChild(decorateItem(chatItem(c), c, found)));
  });
  if (!searching && archived.length) box.appendChild(archiveToggle(archived.length));
}
function projectsPart(box) {
  const headRow = el('div', 'list-head-row'), ph = el('div', 'list-head'); ph.textContent = 'Projects';
  const add = el('button', 'icon-btn', I.plus); add.title = 'New project'; add.setAttribute('aria-label', 'New project'); add.addEventListener('click', () => projectRows.create());
  headRow.append(ph, add); box.appendChild(headRow);
  app.projects.forEach(pr => box.appendChild(projectRows.row(pr)));
  if (!app.projects.length) { const e = el('p', 'list-empty'); e.textContent = 'Group chats that share instructions.'; e.style.paddingTop = '2px'; box.appendChild(e); }
}
// One chip per label in use; a click shows only the chats with that label, a second click all of them again.
function labelRow(labels) {
  const row = el('div', 'label-row');
  labels.forEach(l => { const b = el('button', 'label-chip' + (app.labelFilter === l ? ' is-on' : '')); b.type = 'button'; b.textContent = '#' + l; b.title = app.labelFilter === l ? 'Show all chats' : `Only chats labelled ${l}`; b.addEventListener('click', () => { app.labelFilter = app.labelFilter === l ? null : l; renderList(); }); row.appendChild(b); });
  return row;
}
function emptyNote(searching, inProject) {
  const p = el('p', 'list-empty');
  p.textContent = searching || app.labelFilter ? `No chats match “${$('search').value.trim() || '#' + app.labelFilter}”.` : inProject ? `No chats in ${inProject.name} yet. Choose New chat to start one.` : SYNC.on() ? 'No chats yet. Conversations you start are kept here and on your other devices.' : 'No chats yet. Conversations you start are kept here, in this browser.';
  return p;
}
function archiveToggle(n) {
  const b = el('button', 'archive-toggle'); b.type = 'button'; b.textContent = app.showArchived ? 'Hide archived chats' : `Archived chats (${n})`;
  b.addEventListener('click', () => { app.showArchived = !app.showArchived; renderList(); });
  return b;
}
// The box in which a chat gets a new name: Enter or a click elsewhere keeps it, Escape does not.
function renameBox(c) {
  const inp = el('input', 'chat-rename'); inp.value = c.title; inp.setAttribute('aria-label', 'Chat name');
  let finished = false;
  const finish = save => { if (finished) return; finished = true; const v = inp.value.trim(); if (save && v) { c.title = v; c.titled = true; saveChats(); } renamingId = null; renderList(); paintTop(); };
  inp.addEventListener('keydown', e => { if (e.key === 'Enter') finish(true); if (e.key === 'Escape') finish(false); });
  inp.addEventListener('blur', () => finish(true));
  setTimeout(() => { inp.focus(); inp.select(); });
  return inp;
}
function chatItem(c) {
  const row = el('div', 'chat-item' + (c.id === app.currentId ? ' is-active' : ''));
  if (renamingId === c.id) { row.appendChild(renameBox(c)); return row; }
  const link = el('button', 'chat-link' + (c.unread ? ' is-unread' : '')); link.textContent = c.title; link.title = c.title + (c.unread ? ' (new result)' : '');
  link.addEventListener('click', () => { openChat(c.id); if (isSmall()) setSide(true); });
  const more = el('button', 'chat-more', I.more); more.setAttribute('aria-label', `Options for ${c.title}`);
  const entries = () => chatMenu.flatMap(make => make(c) || []);
  more.addEventListener('click', () => openMenu(more, entries(), { onOpen: () => row.classList.add('is-menu'), onClose: () => row.classList.remove('is-menu') }));
  row.append(link, more);
  return row;
}
