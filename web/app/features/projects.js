// Projects: chats that share instructions and files.
import { I } from '../core/icons.js';
import { el, uid } from '../core/dom.js';
import { app } from '../core/app.js';
import { current } from '../core/chats.js';
import { saveChats, saveProjects, saveSettings } from '../core/save.js';
import { confirmDialog, toast } from '../ui/toast.js';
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
async function deleteProject(pr) {
  if (!(await confirmDialog('Delete this project?', `“${pr.name}” and its instructions will be removed. The chats in it are kept and move back to your general list.`, 'Delete project'))) return false;
  (pr.kb || []).forEach(d => kbForget(d.id));
  forgetProject(projectText(pr));
  app.projects = app.projects.filter(x => x.id !== pr.id); app.chats.forEach(c => { if (c.projectId === pr.id) delete c.projectId; });
  saveProjects(); saveChats(); renderAll(); toast('Project deleted'); return true;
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
