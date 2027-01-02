// Projects: chats that share instructions and files.
import { I } from '../core/icons.js';
import { $, el, uid } from '../core/dom.js';
import { app, holdChat } from '../core/app.js';
import { current, projectById } from '../core/chats.js';
import { saveChats, saveProjects, saveSettings } from '../core/save.js';
import { SYNC } from '../core/sync.js';
import { afterRound, toast, undoable } from '../ui/toast.js';
import { renderAll } from '../ui/navigation.js';
import { menuOnRow, renderList } from '../ui/sidebar.js';
import { LSK } from '../core/storage.js';
import { kbForget, kbNote, kbUnnote, openKnowledge } from './kb.js';
import { forgetSeen } from './mask.js';
import { openEditor } from '../ui/editor.js';
import { subMenu } from '../ui/plusmenu.js';
import { heldPick, lastAnchor, openMenu } from '../ui/menu.js';
import { envById, envName, nextComputers, sbxEnvs } from '../sandbox/envs.js';

// A project in the list at the side. A click shows only its chats, and a second click all of them again; the project
// that is shown is the current one of the projects (aria-current). Its ⋯ works as the one of a chat (ui/sidebar.js).
// The computers switched on for the next chat go when it then follows another computer (sandbox/envs.js nextComputers),
// as they do wherever the project of the next chat changes (assign, the pill, and the list drawn: projectsPart), also
// while the computer is off.
export function projectItem(pr) {
  const shown = app.filterProject === pr.id;
  const row = el('div', 'chat-item' + (shown ? ' is-active' : ''));
  const link = el('button', 'chat-link', I.folder); link.appendChild(document.createTextNode(pr.name));
  link.title = shown ? 'Show all chats' : `Show chats in ${pr.name}`;
  link.dataset.key = 'project:' + pr.id; if (shown) link.setAttribute('aria-current', 'true');
  link.addEventListener('click', () => { app.filterProject = app.filterProject === pr.id ? null : pr.id; app.draftProject = null; if (current() && app.filterProject && current().projectId !== app.filterProject) app.currentId = null; nextComputers(); renderAll(); });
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
// whose + starts a new one. The heading is one for a screen reader too, of the second level as the date headings of the
// chats (ui/sidebar.js). Its name is a button that folds the projects away (aria-expanded, and the box of the rows it
// controls hidden), which says how many there are while they are folded; the fold is kept in this browser only (FOLD,
// never synced), and the + stays. Open, with more than SHOWN projects, the rows are those used last (shownIds), then
// All projects (n), which shows every project for this page load, and whose place then takes Fewer projects. The arrow
// keys of the list reach that button as they reach the rows (stepRow), and the button that was pressed keeps the focus
// after the list is drawn again: the one that takes its place has it.
const FOLD = LSK('projects.fold'), SHOWN = 5;
let allShown = false;
const folded = () => { try { return localStorage.getItem(FOLD) === '1'; } catch { return false; } };
function setFolded(on) { try { if (on) localStorage.setItem(FOLD, '1'); else localStorage.removeItem(FOLD); } catch { /* storage refused: for this page load */ } }
// When a project was made, read from its id (core/dom.js uid starts with the time, in base 36): 0 for an id that does
// not start with a time of these years (one made elsewhere, or by a test).
const madeAt = id => { const s = String(id), t = /^[0-9a-z]{8}/.test(s) ? parseInt(s.slice(0, 8), 36) : 0; return t > 1.5e12 && t < Date.now() + 864e5 ? t : 0; };
// The projects a list with many of them shows: the SHOWN used last, by the newest updatedAt of their chats (a project
// without chats counts as used when it was made, so that one just made is in the list; else as never used; ties keep
// the order of the list), the project of the open chat or of the next one, and the project shown.
function shownIds() {
  const last = new Map();
  for (const c of app.chats) if (c.projectId && !c.private) last.set(c.projectId, Math.max(last.get(c.projectId) || 0, +c.updatedAt || 0));
  const used = pr => last.has(pr.id) ? last.get(pr.id) : madeAt(pr.id);
  const ranked = app.projects.map((pr, i) => [pr.id, used(pr), i]).sort((a, b) => b[1] - a[1] || a[2] - b[2]);
  const ids = new Set(ranked.slice(0, SHOWN).map(([id]) => id)), c = current();
  for (const id of [c ? c.projectId : app.draftProject, app.filterProject]) if (id) ids.add(id);
  return ids;
}
// The row of All projects, or of Fewer projects: a button of the list as a chat's name is (.chat-link), so that the
// arrow keys go to it and from it.
function moreRow(n) {
  const row = el('div', 'chat-item proj-more'), b = el('button', 'chat-link proj-all'); b.type = 'button';
  b.textContent = allShown ? 'Fewer projects' : `All projects (${n})`;
  b.dataset.key = allShown ? 'projects:fewer' : 'projects:all';
  b.setAttribute('aria-expanded', String(allShown)); b.setAttribute('aria-controls', 'projectRows');
  b.addEventListener('click', () => { allShown = !allShown; redrawAt(allShown ? 'projects:fewer' : 'projects:all'); });
  row.appendChild(b);
  row.addEventListener('keydown', e => { if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && plain(e) && !e.defaultPrevented) stepRow(e); });
  return row;
}
// The arrow keys from that button to the name above or below it, as ui/sidebar.js steps from row to row.
const plain = e => !e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey;
const shownLinks = () => [...$('chatList').querySelectorAll('.chat-link')].filter(l => l.getClientRects().length);
const firstLink = () => [...$('chatList').querySelectorAll('.chat-link')].find(l => l.getClientRects().length) || null;
function stepRow(e) {
  const links = shownLinks(), at = links.indexOf(e.target), to = links[at + (e.key === 'ArrowDown' ? 1 : -1)];
  e.preventDefault();
  if (at > -1 && to) to.focus();
}
// The fold button is a stop of those keys too: ArrowDown from it goes to the first name of the list (a project, or the
// first chat while the projects are folded), and ArrowUp from that name back to it. The list hears it before the row
// (capture), so that the row's own step (ui/sidebar.js) leaves a key that was used alone; the list stays, only its
// rows are drawn anew, so this is wired once.
let upWired = false;
function wireUpToFold() {
  if (upWired) return;
  upWired = true;
  $('chatList').addEventListener('keydown', e => {
    if (e.key !== 'ArrowUp' || !plain(e) || e.defaultPrevented || !e.target.matches('.chat-link') || e.target !== firstLink()) return;
    const fold = keyed('projects:fold');
    if (fold) { e.preventDefault(); fold.focus(); }
  }, true);
}
// The list drawn again, with the focus on the control with this key, where it was on the one pressed, and that control
// in view: Fewer projects stands below the rows All projects brought in, and All projects above the rows that went.
function redrawAt(key) {
  renderList();
  const to = keyed(key);
  if (to) { to.focus({ preventScroll: true }); to.scrollIntoView({ block: 'nearest' }); }
}
export function projectsPart() {
  // The list is drawn after every change of the next chat's project or of Private (All chats, Private, a project deleted
  // on another device): the computers switched on for the next chat go when it follows another computer then.
  nextComputers();
  const n = app.projects.length, shut = folded();
  const headRow = el('div', 'list-head-row'), ph = el('div', 'list-head');
  ph.setAttribute('role', 'heading'); ph.setAttribute('aria-level', '2');
  const fold = el('button', 'list-fold'); fold.type = 'button'; fold.dataset.key = 'projects:fold';
  fold.append(shut ? `Projects (${n})` : 'Projects'); fold.insertAdjacentHTML('beforeend', I.chev);
  fold.setAttribute('aria-expanded', String(!shut)); fold.setAttribute('aria-controls', 'projectRows');
  fold.addEventListener('click', () => { setFolded(!folded()); redrawAt('projects:fold'); });
  fold.addEventListener('keydown', e => { if (e.key !== 'ArrowDown' || !plain(e)) return; const to = firstLink(); e.preventDefault(); if (to) to.focus(); });
  ph.appendChild(fold); wireUpToFold();
  const add = el('button', 'icon-btn', I.plus); add.title = 'New project'; add.setAttribute('aria-label', 'New project'); add.dataset.key = 'new-project';
  add.addEventListener('click', () => editProject(null));
  headRow.append(ph, add);
  // Folded, the box holds no rows: the arrow keys of the list (ui/sidebar.js) step over nothing hidden.
  const box = el('div', 'proj-rows'); box.id = 'projectRows'; box.hidden = shut;
  if (shut) return [headRow, box];
  // All projects (n) is offered only while a project is left out: the project of the open chat and the one shown can
  // bring the rows up to all of them.
  const ids = n > SHOWN ? shownIds() : null, few = ids ? app.projects.filter(pr => ids.has(pr.id)) : app.projects;
  box.append(...(allShown ? app.projects : few).map(pr => projectItem(pr)));
  if (few.length < n) box.appendChild(moreRow(n));
  if (!n) { const e = el('p', 'list-empty'); e.textContent = 'Group chats that share instructions.'; e.style.paddingTop = '2px'; box.appendChild(e); }
  return [headRow, box];
}
// A project as it goes along with its chats, one of your own texts (chat/system.js ownTexts). When it changes or goes,
// the names the privacy mask found in it go too (features/mask.js forgetSeen), with the settings that keep them.
const projectText = pr => [pr.name, pr.instructions].filter(Boolean).join('\n');
const forgetProject = text => { if (forgetSeen([text])) saveSettings(); };
// then: what a new project is for (a chat goes in it); it gives the words of the toast, or false when it said something
// itself (the chat was deleted meanwhile).
// With a Sleutel server the project can name the computer its chats use (its envId, which sandbox/envs.js forNew reads):
// Same as other chats (no envId), Default (''), or an environment by its name, in the order of Settings › Computer. An
// environment that is gone shows as Same as other chats, as it acts; the choice changes only when another is picked, so
// that saving the name keeps an environment that was made on another device and is not here yet. Its help says too that
// a chat that ran commands keeps the computer it ran them on (core/computers.js: the first command pins it), and keeps
// + › Computer on one line (no break spaces).
const SAME = '#same', DEFAULT = '#default';          // '#' is in no id of an environment (core/computers.js)
const computerOf = pr => !pr || typeof pr.envId !== 'string' ? SAME : pr.envId === '' ? DEFAULT : envById(pr.envId) ? pr.envId : SAME;
export function editProject(pr, then) {
  const server = SYNC.on(), was = computerOf(pr);
  const computer = server ? [{ id: 'computer', label: 'Computer for chats in this project', type: 'select',
    options: [[SAME, 'Same as other chats'], [DEFAULT, 'Default'], ...sbxEnvs().filter(e => e && e.id).map(e => [e.id, envName(e)])],
    help: 'Chats in this project run their commands on this computer, unless another is switched on for the chat in +\u00a0›\u00a0Computer. It is used while the computer is on. A chat that already ran commands keeps the computer it used.' }] : [];
  openEditor({ title: pr ? 'Edit project' : 'New project', saveLabel: pr ? 'Save project' : 'Create project',
    fields: [{ id: 'name', label: 'Project name', placeholder: 'For example: SSCP exam' },
      { id: 'instructions', label: 'Instructions for chats in this project', type: 'textarea', placeholder: 'What should the model know or do in every chat in this project?', help: 'Sent with every message in this project, on top of your general instructions.' },
      ...computer],
    values: { ...(pr || {}), computer: was }, onDelete: pr ? () => deleteProject(pr) : null,
    onSave: ({ computer: picked, ...v }) => {
      if (!v.name) return 'Give the project a name.';
      // A new project opens the Projects of the list where they were folded, so that it shows there.
      if (pr) { const before = projectText(pr); Object.assign(pr, v); if (projectText(pr) !== before) forgetProject(before); } else { pr = { id: uid(), ...v }; app.projects.push(pr); setFolded(false); }
      if (server && picked !== undefined && picked !== was) { if (picked === SAME) delete pr.envId; else pr.envId = picked === DEFAULT ? '' : picked; }
      saveProjects(); renderAll();
      const said = then ? then(pr) : 'Project saved';
      if (typeof said === 'string') toast(said);
    } });
}
// Delete project takes it out at once, with Undo in the toast (ui/toast.js undoable); the chats in it are kept and move to
// the general list, and the editor it came from closes. Until the delete is made (its Undo is over) nothing of it reaches
// the server: the projects that go up keep it in its place (SYNC.holdDoc), and its chats wait here as they are
// (holdChat 'undo': they would go up without it); and what it takes along waits as well: its files (kbForget) and the
// names the privacy mask found in it. Undo puts it back in its place, with its chats in it again (one put in another
// project meanwhile stays there). From the list at the side the focus goes to the project that took its place, or the one
// before, or New project, and after Undo back to its row. Its files are noted in this browser at the delete (kbNote,
// features/kb.js), so that a page that goes while Undo shows, or as the delete is made, still has them deleted on the
// server, and they stay noted until the server has their delete.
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
// The line of the + menu that opens the list of projects. It names the project the open chat is in. With a chat open it
// moves that chat (Move to project, as in the chat's own menu); on the start screen it picks the project of the next
// chat (Add to project).
export const projectEntry = ({ chat, project }) => ({ label: chat ? 'Move to project' : 'Add to project', icon: I.folder, right: project ? project.name : '', menu: true, run: openProjectMenu });
// The project of the open chat as a pill. Its cross takes the chat out of the project (and says so, as the menus do), and
// everything is painted again because the list at the side follows the project too. On the start screen it takes the
// project away from the next chat.
export const projectPill = ({ chat, project }) => project && { text: project.name, title: 'Project', removeLabel: `Remove from ${project.name}`, remove() {
  if (chat) leaveProject(chat.id); else { app.draftProject = null; app.filterProject = null; nextComputers(); renderAll(); }
} };
// Takes the chat with this id out of its project, and names the project it was in when this is done: another device may
// have moved it meanwhile, or taken it out already.
function leaveProject(chatId) {
  const now = app.chats.find(x => x.id === chatId), was = now && projectById(now.projectId);
  if (assign(chatId, null)) toast(was ? `Removed from ${was.name}` : 'This chat was already out of its project');
}
// What a toast says once a chat, or the next chat (the start screen), went to a project.
const wentTo = (chatId, name) => chatId ? `Moved to ${name}` : `Your next chat goes to ${name}`;
// Puts the chat with this id in a project (projectId; null takes it out of the one it is in), or, without a chat, the
// next chat (the start screen). It acts on the chat as it is kept when the line is picked: while a menu was open, a pull
// may have put a new copy of the chat in its place (one changed on another device, or the copy this device sent), or
// taken it away, deleted on another device. Says whether the chat, or the next one, went to the project.
function assign(chatId, projectId, name) {
  const chat = chatId ? app.chats.find(x => x.id === chatId) : null;
  if (chatId && !chat) { toast(`This chat was deleted on another device${name ? `, so it was not added to ${name}` : ''}`); return false; }
  if (chat) { if (projectId) chat.projectId = projectId; else delete chat.projectId; saveChats(); } else { app.draftProject = projectId; if (!projectId) app.filterProject = null; nextComputers(); }
  renderAll(); return true;
}
export function openProjectMenu() {
  const c = current(), chatId = c ? c.id : null, activeId = c ? c.projectId : app.draftProject || app.filterProject;
  subMenu([
    ...app.projects.map(pr => ({ label: pr.name, icon: I.folder, checked: pr.id === activeId, run: () => { if (assign(chatId, pr.id, pr.name)) toast(wentTo(chatId, pr.name)); } })),
    ...(activeId ? [{ label: 'Remove from project', icon: I.x, run: () => (chatId ? leaveProject(chatId) : assign(null, null)) }] : []),
    { label: 'New project…', icon: I.plus, dialog: true, run: () => editProject(null, pr => assign(chatId, pr.id, pr.name) && wentTo(chatId, pr.name)) },
  ], { note: 'Chats in a project share the project’s instructions.', pick: true });
}
// Move to project, a line of the menu of a chat (main.js puts it after Labels): the project the chat is in as its second
// line, and a menu of the projects in the place of the chat's menu, at the button it opened at (its ⋯ in the list, its
// title; from Ctrl+K at the title of the open chat, whose chat the palette's lines are for). There the chat's project has
// a check, Remove from project takes it out, and New project… makes one and puts the chat in it. Each acts on the chat by
// its id. Esc closes it and gives the focus back to where the chat's menu was opened from, as Project files of a project's
// row does. A private chat is kept nowhere, so it has no such line.
// The folder is drawn 17 px wide elsewhere; in the menu of a chat it takes the 16 px of the other lines (ui/chat-menu.js).
const MENU_FOLDER = I.folder.replace('width="17" height="17"', 'width="16" height="16"');
export function moveEntry(c) {
  if (!c || c.private) return null;
  const now = () => app.chats.find(x => x.id === c.id) || c, pr = projectById(now().projectId);
  return { label: 'Move to project', sub: pr ? pr.name : '', icon: MENU_FOLDER, menu: true, run: () => openMoveMenu(c.id) };
}
// Remove from project names the project the chat is in when the line is picked: another device may have moved it
// meanwhile, or taken it out already.
function openMoveMenu(chatId) {
  const pk = heldPick(), title = $('topTitleBtn'), at = pk && pk.anchor && pk.anchor.isConnected ? pk.anchor : title;
  const chat = app.chats.find(x => x.id === chatId), inId = chat && projectById(chat.projectId) ? chat.projectId : null;
  openMenu(at, [
    ...app.projects.map(pr => ({ label: pr.name, icon: I.folder, checked: pr.id === inId, run: () => { if (assign(chatId, pr.id, pr.name)) toast(wentTo(chatId, pr.name)); } })),
    ...(inId ? [{ label: 'Remove from project', icon: I.x, run: () => leaveProject(chatId) }] : []),
    { label: 'New project…', icon: I.plus, dialog: true, run: () => editProject(null, pr => assign(chatId, pr.id, pr.name) && wentTo(chatId, pr.name)) },
  ], { note: 'Chats in a project share the project’s instructions.', pick: true, returnTo: pk ? lastAnchor() || at : at });
}
