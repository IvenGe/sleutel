// Projects: chats that share instructions and files.
import { I } from '../core/icons.js';
import { $, el, uid } from '../core/dom.js';
import { app, holdChat } from '../core/app.js';
import { current } from '../core/chats.js';
import { saveChats, saveProjects, saveSettings } from '../core/save.js';
import { SYNC } from '../core/sync.js';
import { on } from '../core/events.js';
import { LSK } from '../core/storage.js';
import { afterRound, toast, undoable, UNDO_MOST } from '../ui/toast.js';
import { renderAll } from '../ui/navigation.js';
import { menuOnRow } from '../ui/sidebar.js';
import { kbForget, openKnowledge } from './kb.js';
import { forgetSeen } from './mask.js';
import { openEditor } from '../ui/editor.js';
import { subMenu } from '../ui/plusmenu.js';

// A project in the list at the side. A click shows only its chats, and a second click all of them again; the project
// that is shown is the current one of the projects (aria-current). Its ⋯ works as the one of a chat (ui/sidebar.js).
export function projectItem(pr) {
  const shown = app.filterProject === pr.id;
  const row = el('div', 'chat-item' + (shown ? ' is-active' : ''));
  const link = el('button', 'chat-link', I.folder); link.appendChild(document.createTextNode(pr.name));
  link.title = shown ? 'Show all chats' : `Show chats in ${pr.name}`;
  link.dataset.key = 'project:' + pr.id; if (shown) link.setAttribute('aria-current', 'true');
  link.addEventListener('click', () => { app.filterProject = app.filterProject === pr.id ? null : pr.id; app.draftProject = null; if (current() && app.filterProject && current().projectId !== app.filterProject) app.currentId = null; renderAll(); });
  const more = el('button', 'chat-more', I.more); more.setAttribute('aria-label', `Options for ${pr.name}`); more.dataset.key = 'project-more:' + pr.id;
  row.append(link, more);
  menuOnRow(row, more, at => [
    { label: 'Edit name and instructions', icon: I.pen, run: () => editProject(pr) },
    { label: `Project files${pr.kb && pr.kb.length ? ` (${pr.kb.length})` : ''}`, icon: I.doc, run: () => openKnowledge(pr, at) },
    { label: 'Delete project', icon: I.trash, danger: true, run: () => deleteProject(pr) },
  ]);
  return row;
}
// For the list at the side (a list that main.js gives to ui/sidebar.js): the projects above the chats, under a heading
// whose + starts a new one.
export function projectsPart() {
  const headRow = el('div', 'list-head-row'), ph = el('div', 'list-head'); ph.textContent = 'Projects';
  const add = el('button', 'icon-btn', I.plus); add.title = 'New project'; add.setAttribute('aria-label', 'New project'); add.dataset.key = 'new-project';
  add.addEventListener('click', () => editProject(null));
  headRow.append(ph, add);
  const rows = app.projects.map(pr => projectItem(pr));
  if (!app.projects.length) { const e = el('p', 'list-empty'); e.textContent = 'Group chats that share instructions.'; e.style.paddingTop = '2px'; rows.push(e); }
  return [headRow, ...rows];
}
// A project as it goes along with its chats, one of your own texts (chat/system.js ownTexts). When it changes or goes,
// the names the privacy mask found in it go too (features/mask.js forgetSeen), with the settings that keep them.
const projectText = pr => [pr.name, pr.instructions].filter(Boolean).join('\n');
const forgetProject = text => { if (forgetSeen([text])) saveSettings(); };
export function editProject(pr, then) {
  openEditor({ title: pr ? 'Edit project' : 'New project', saveLabel: pr ? 'Save project' : 'Create project',
    fields: [{ id: 'name', label: 'Project name', placeholder: 'For example: SSCP exam' },
      { id: 'instructions', label: 'Instructions for chats in this project', type: 'textarea', placeholder: 'What should the model know or do in every chat in this project?', help: 'Sent with every message in this project, on top of your general instructions.' }],
    values: pr || {}, onDelete: pr ? () => deleteProject(pr) : null,
    onSave: v => { if (!v.name) return 'Give the project a name.'; if (pr) { const was = projectText(pr); Object.assign(pr, v); if (projectText(pr) !== was) forgetProject(was); } else { pr = { id: uid(), ...v }; app.projects.push(pr); } saveProjects(); renderAll(); toast(then ? `Added to ${pr.name}` : 'Project saved'); then && then(pr); } });
}
// Delete project takes it out at once, with Undo in the toast (ui/toast.js undoable); the chats in it are kept and move to
// the general list, and the editor it came from closes. Until the delete is made (its Undo is over) nothing of it reaches
// the server: the projects that go up keep it in its place (SYNC.holdDoc), and its chats wait here as they are
// (holdChat 'undo': they would go up without it); and what it takes along waits as well: its files (kbForget) and the
// names the privacy mask found in it. Undo puts it back in its place, with its chats in it again (one put in another
// project meanwhile stays there). From the list at the side the focus goes to the project that took its place, or the one
// before, or New project, and after Undo back to its row. Its files are noted in this browser at the delete (kbNote,
// below), so that a page that goes while Undo shows, or as the delete is made, still has them deleted on the server.
// What it takes along is decided after the round that the delete asks for (with an account; at once when the page goes
// or Sleutel locks): when the project is back here then (another device changed it meanwhile, and the merge of the
// projects kept that change over a delete the server never got, also when this page had not pulled that change before),
// the delete does not stand, so it takes nothing along: the files a project lists stay (as the sweep below leaves them),
// its chats go back in it as Undo puts them, and the names found in its text stay (the mask hides more, never less).
function deleteProject(pr) {
  let item = pr, at = -1, ids = [], held = () => {}, holds = [], from = null, files = [];
  const releaseDoc = () => { const r = held; held = () => {}; r(); };
  const releaseAll = () => { releaseDoc(); holds.splice(0).forEach(r => r()); };
  undoable('Project deleted', () => {
    at = app.projects.findIndex(x => x.id === pr.id);
    if (at >= 0) item = app.projects[at];         // a sync may have put a newer copy in place since the menu was made
    ids = app.chats.filter(c => c.projectId === pr.id).map(c => c.id);
    from = rowFocus(pr.id);
    if (at >= 0) held = SYNC.holdDoc('projects', { at, item });
    holds = ids.map(id => holdChat(id, 'undo'));
    files = (item.kb || []).map(d => d.id); kbNote(files, false);
    app.projects = app.projects.filter(x => x.id !== pr.id); app.chats.forEach(c => { if (c.projectId === pr.id) delete c.projectId; });
    saveProjects(); saveChats(ids); renderAll();
    if (from) { const to = keyed(from.next); (to || keyed('new-project') || $('newChat')).focus(); }
  }, () => {
    if (at >= 0 && !app.projects.some(x => x.id === pr.id)) { const list = app.projects.slice(); list.splice(Math.min(at, list.length), 0, item); app.projects = list; }
    saveProjects(); chatsBack(); releaseAll(); renderAll(); kbUnnote(files);
    const a = document.activeElement, back = from && keyed(from.key);
    if (back && (!a || a === document.body || $('chatList').contains(a) || $('toast').contains(a))) back.focus();
  }, atOnce => {
    // The projects go up without it now; the round this asks for brings what another device did meanwhile, and what the
    // delete takes along is decided after it (ui/toast.js afterRound). Its chats wait as they are until then.
    releaseDoc();
    afterRound(atOnce, how => {
      if (how !== 'locked') {
        const back = (app.projects || []).some(x => x.id === pr.id), listed = new Set((app.projects || []).flatMap(p => (p.kb || []).map(d => d.id)));
        const gone = files.filter(id => !listed.has(id));
        // After a round that stopped, the files wait in the notes: the sweep takes them once a round has ended well
        // with no project listing them (and the Undo long over).
        if (how !== 'unmerged') { gone.forEach(id => kbForget(id)); kbNote(gone, true); }
        kbUnnote(files.filter(id => listed.has(id)));
        if (back) { chatsBack(); renderAll(); } else forgetProject(projectText(item));
      }
      releaseAll(); SYNC.schedule();          // its chats go up as they are now
    });
  });
  // Its chats in it again (Undo, or the project back by the merge), saved before their hold goes; one put in another
  // project meanwhile stays there.
  function chatsBack() {
    for (const id of ids) { const c = app.chats.find(x => x.id === id); if (c && !c.projectId) c.projectId = pr.id; }
    saveChats(ids);
  }
  return true;
}
// The files of a deleted project, noted in this browser (LSK('kbGone'): [{id, at, made}]) from the delete on: the delete
// of a file on the server that kbForget asks for when the delete is made can be lost with the page (a reload often drops
// what is asked as the page goes), and a page that stopped while Undo showed (a crash) asked for none. Once a round of
// sync ended well (the projects as the server has them are here), a noted file that no project lists is deleted, here
// and on the server, when its delete was made, or when its Undo would long be over (a younger one may be the Undo of
// another tab of this browser, still showing); without an account at the start, and once unlocked. A noted file that a
// project lists again (the projects of another device brought it back) only loses its note. A file deleted twice on the
// server is no harm: the server answers the same.
const KB_GONE = LSK('kbGone'), KB_OVER = UNDO_MOST + 60000;
function kbNotes() {
  try { const v = JSON.parse(localStorage.getItem(KB_GONE) || '[]'); return Array.isArray(v) ? v.filter(n => n && typeof n.id === 'string') : []; }
  catch { return []; }
}
function kbKeepNotes(list) { try { if (list.length) localStorage.setItem(KB_GONE, JSON.stringify(list)); else localStorage.removeItem(KB_GONE); } catch {} }
function kbNote(ids, made) {
  if (!ids.length) return;
  const set = new Set(ids), now = Date.now();
  kbKeepNotes([...kbNotes().filter(n => !set.has(n.id)), ...ids.map(id => ({ id, at: now, made }))]);
}
function kbUnnote(ids) { if (ids.length) { const set = new Set(ids); kbKeepNotes(kbNotes().filter(n => !set.has(n.id))); } }
function kbSweep() {
  const notes = kbNotes();
  if (!notes.length || SYNC.paused()) return;
  const listed = new Set((app.projects || []).flatMap(p => (p.kb || []).map(d => d.id))), over = Date.now() - KB_OVER;
  const due = n => !listed.has(n.id) && (n.made || !(n.at > over));
  notes.filter(due).forEach(n => kbForget(n.id));
  // Written only when it changed: another tab of this browser may be writing its own notes meanwhile.
  const keep = notes.filter(n => !listed.has(n.id) && !due(n));
  if (keep.length !== notes.length) kbKeepNotes(keep);
}
on('sync-state-changed', s => { if (s === 'ok') kbSweep(); });
if (!SYNC.account()) { on('unlocked', kbSweep); setTimeout(kbSweep); }
// The control of a row in the list at the side, by its data-key (the list is drawn anew for every change).
const keyed = key => (key ? [...$('chatList').querySelectorAll('[data-key]')].find(n => n.dataset.key === key) || null : null);
// When the focus is on the row of this project in the list at the side (its name, or its ⋯): its key, and the key of the
// same control in the project that will take its place (the one below, or else the one above; '' when none is left).
function rowFocus(id) {
  const a = document.activeElement, key = a && $('chatList').contains(a) ? a.dataset.key : '';
  if (key !== 'project:' + id && key !== 'project-more:' + id) return null;
  const links = [...$('chatList').querySelectorAll('.chat-link[data-key^="project:"]')], i = links.findIndex(l => l.dataset.key === 'project:' + id);
  const to = links[i + 1] || links[i - 1];
  return { key, next: to ? (key.startsWith('project-more:') ? to.dataset.key.replace(/^project:/, 'project-more:') : to.dataset.key) : '' };
}
// The line of the + menu that opens the list of projects. It names the project the open chat is in.
export const projectEntry = ({ project }) => ({ label: 'Add to project', icon: I.folder, right: project ? project.name : '', menu: true, run: openProjectMenu });
// The project of the open chat as a pill. Its cross takes the chat out of the project, and everything is painted again
// because the list at the side follows the project too.
export const projectPill = ({ chat, project }) => project && { text: project.name, title: 'Project', removeLabel: `Take out of ${project.name}`, remove() { if (chat) { delete chat.projectId; saveChats(); } else { app.draftProject = null; app.filterProject = null; } renderAll(); } };
export function openProjectMenu() {
  const c = current(), activeId = c ? c.projectId : app.draftProject || app.filterProject;
  // A line acts on the chat as it is kept when the line is picked: while the menu was open, a pull may have put a new copy
  // of the chat in its place (one changed on another device, or the copy this device sent), or taken it away, deleted on
  // another device. Says whether the chat, or the next one, went to the project.
  const assign = (id, name) => {
    const chat = c && app.chats.find(x => x.id === c.id);
    if (c && !chat) { toast(`This chat was deleted on another device${name ? `, so it was not added to ${name}` : ''}`); return false; }
    if (chat) { if (id) chat.projectId = id; else delete chat.projectId; saveChats(); } else { app.draftProject = id; if (!id) app.filterProject = null; }
    renderAll(); return true;
  };
  subMenu([
    ...app.projects.map(pr => ({ label: pr.name, icon: I.folder, checked: pr.id === activeId, run: () => { if (assign(pr.id, pr.name)) toast(`${c ? 'Chat added' : 'Your next chat goes'} to ${pr.name}`); } })),
    ...(activeId ? [{ label: 'Remove from project', icon: I.x, run: () => assign(null) }] : []),
    { label: 'New project', icon: I.plus, dialog: true, run: () => editProject(null, pr => assign(pr.id, pr.name)) },
  ], { note: 'Chats in a project share the project’s instructions.', pick: true });
}
