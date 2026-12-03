// The list of chats and projects at the side.
import { I } from '../core/icons.js';
import { $, el, isSmall } from '../core/dom.js';
import { app } from '../core/app.js';
import { projectById } from '../core/chats.js';
import { saveChats } from '../core/save.js';
import { SYNC } from '../core/sync.js';
import { confirmDialog, toast } from './toast.js';
import { openMenu } from './menu.js';
import { setSide } from './theme.js';
import { chatToMarkdown, saveAs, saveFile, slug } from '../files/save.js';
import { decorateItem, editLabels, searchChats } from './search.js';
import { paintTop } from './thread.js';
import { openChat, renderAll } from './navigation.js';
import { editProject, projectItem } from '../features/projects.js';
import { shareChat, sharesOf, unshare } from '../features/shares.js';

let renamingId = null;
export function renderList() {
  const box = $('chatList'); box.textContent = '';
  const q = $('search').value.trim().toLowerCase();
  if (app.filterProject && !projectById(app.filterProject)) app.filterProject = null;
  const headRow = el('div', 'list-head-row'), ph = el('div', 'list-head'); ph.textContent = 'Projects';
  const add = el('button', 'icon-btn', I.plus); add.title = 'New project'; add.setAttribute('aria-label', 'New project'); add.addEventListener('click', () => editProject(null));
  headRow.append(ph, add); box.appendChild(headRow);
  app.projects.forEach(pr => box.appendChild(projectItem(pr)));
  if (!app.projects.length) { const e = el('p', 'list-empty'); e.textContent = 'Group chats that share instructions.'; e.style.paddingTop = '2px'; box.appendChild(e); }
  const inProject = projectById(app.filterProject);
  const all = app.chats.filter(c => !c.private && (!inProject || c.projectId === inProject.id));
  const labels = [...new Set(all.flatMap(c => c.labels || []))].sort((a, b) => a.localeCompare(b));
  if (app.labelFilter && !labels.includes(app.labelFilter)) app.labelFilter = null;
  if (labels.length) {
    const row = el('div', 'label-row');
    labels.forEach(l => { const b = el('button', 'label-chip' + (app.labelFilter === l ? ' is-on' : '')); b.type = 'button'; b.textContent = '#' + l; b.title = app.labelFilter === l ? 'Show all chats' : `Only chats labelled ${l}`; b.addEventListener('click', () => { app.labelFilter = app.labelFilter === l ? null : l; renderList(); }); row.appendChild(b); });
    box.appendChild(row);
  }
  const found = searchChats(all, $('search').value), searching = !!(found.terms.length || found.tags.length);
  let pool = found.list; if (app.labelFilter) pool = pool.filter(c => (c.labels || []).includes(app.labelFilter));
  const archived = pool.filter(c => c.archived), list = searching ? pool : pool.filter(c => !c.archived);
  if (!list.length) {
    const p = el('p', 'list-empty');
    p.textContent = searching || app.labelFilter ? `No chats match “${$('search').value.trim() || '#' + app.labelFilter}”.` : inProject ? `No chats in ${inProject.name} yet. Choose New chat to start one.` : SYNC.on() ? 'No chats yet. Conversations you start are kept here and on your other devices.' : 'No chats yet. Conversations you start are kept here, in this browser.';
    box.appendChild(p);
  }
  const groups = searching ? [[`${list.length} result${list.length === 1 ? '' : 's'}`, list]] : [['Pinned', list.filter(c => c.pinned)], [inProject ? `Chats in ${inProject.name}` : app.labelFilter ? `#${app.labelFilter}` : 'Chats', list.filter(c => !c.pinned)]];
  if (!searching && app.showArchived) groups.push(['Archived', archived]);
  groups.forEach(([name, items]) => {
    if (!items.length) return;
    const h = el('div', 'list-head'); h.textContent = name; box.appendChild(h);
    items.forEach(c => box.appendChild(decorateItem(chatItem(c), c, found)));
  });
  if (!searching && archived.length) { const b = el('button', 'archive-toggle'); b.type = 'button'; b.textContent = app.showArchived ? 'Hide archived chats' : `Archived chats (${archived.length})`; b.addEventListener('click', () => { app.showArchived = !app.showArchived; renderList(); }); box.appendChild(b); }
}
function chatItem(c) {
  const row = el('div', 'chat-item' + (c.id === app.currentId ? ' is-active' : ''));
  if (renamingId === c.id) {
    const inp = el('input', 'chat-rename'); inp.value = c.title; inp.setAttribute('aria-label', 'Chat name');
    let finished = false;
    const finish = save => { if (finished) return; finished = true; const v = inp.value.trim(); if (save && v) { c.title = v; c.titled = true; saveChats(); } renamingId = null; renderList(); paintTop(); };
    inp.addEventListener('keydown', e => { if (e.key === 'Enter') finish(true); if (e.key === 'Escape') finish(false); });
    inp.addEventListener('blur', () => finish(true));
    row.appendChild(inp); setTimeout(() => { inp.focus(); inp.select(); });
    return row;
  }
  const link = el('button', 'chat-link' + (c.unread ? ' is-unread' : '')); link.textContent = c.title; link.title = c.title + (c.unread ? ' (new result)' : '');
  link.addEventListener('click', () => { openChat(c.id); if (isSmall()) setSide(true); });
  const more = el('button', 'chat-more', I.more); more.setAttribute('aria-label', `Options for ${c.title}`);
  more.addEventListener('click', () => openMenu(more, [
    { label: c.pinned ? 'Unpin' : 'Pin', icon: I.pin, run: () => { c.pinned = !c.pinned; saveChats(); renderList(); } },
    { label: 'Rename', icon: I.pen, run: () => { renamingId = c.id; renderList(); } },
    { label: 'Labels', icon: I.tag, right: (c.labels || []).join(', ') || ' ', run: () => editLabels(c) },
    { label: c.archived ? 'Move out of archive' : 'Archive', icon: I.archive, run: () => { c.archived = !c.archived; if (c.archived) { c.pinned = false; if (app.currentId === c.id) app.currentId = null; } saveChats(); renderAll(); toast(c.archived ? 'Chat archived. Find it under Archived chats or by searching.' : 'Chat back in the list'); } },
    ...(c.private ? [] : [{ label: 'Share link', icon: I.share, run: () => shareChat(c) }]),
    ...(!c.private && sharesOf(c.id).length ? [{ label: 'Stop sharing', icon: I.x, run: () => unshare(sharesOf(c.id)) }] : []),
    { label: 'Download as Word', icon: I.doc, run: () => saveAs('docx', slug(c.title), chatToMarkdown(c), c.title) },
    { label: 'Download as PDF', icon: I.doc, run: () => saveAs('pdf', slug(c.title), chatToMarkdown(c), c.title) },
    { label: 'Download as Markdown', icon: I.down, run: () => { saveFile(`${slug(c.title)}.md`, chatToMarkdown(c), 'text/markdown;charset=utf-8'); toast('Chat downloaded'); } },
    { label: 'Delete', icon: I.trash, danger: true, run: () => deleteChat(c) },
  ], { onOpen: () => row.classList.add('is-menu'), onClose: () => row.classList.remove('is-menu') }));
  row.append(link, more);
  return row;
}
async function deleteChat(c) {
  if (!(await confirmDialog('Delete this chat?', `“${c.title}” will be removed${SYNC.on() ? ' from all your devices' : ' from this browser'}. This can't be undone.`, 'Delete chat'))) return;
  if (app.streaming && app.streaming.chatId === c.id) app.streaming.controller.abort();
  app.chats = app.chats.filter(x => x.id !== c.id);
  if (app.currentId === c.id) app.currentId = null;
  saveChats(); renderAll(); toast('Chat deleted');
}
