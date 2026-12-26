// Going from one chat to another, and painting the whole screen again after a change.
import { $, isSmall } from '../core/dom.js';
import { emit } from '../core/events.js';
import { app } from '../core/app.js';
import { current, projectById } from '../core/chats.js';
import { saveChats } from '../core/save.js';
import { setSide } from './theme.js';
import { paintTop, renderThread, toBottom } from './thread.js';
import { closeMenu } from './menu.js';
import { fillBox, leaveBox } from './drafts.js';

// What is open right now: the chat, and the project it is in. Without a chat that is the project the next chat goes to.
// The + menu, the pills and the / commands hand this to the features, so that those need not work it out themselves.
export function nowOpen() { const chat = current(); return { chat, project: projectById(chat ? chat.projectId : app.draftProject || app.filterProject) }; }

// A menu that is open acts on the chat that was open (the + menu, a pill's menu): it closes when another one is opened.
// The message box keeps a draft per chat (ui/drafts.js): what it holds stays with the chat it was written in, and the box
// gets what was written in the chat that opens (or in the new chat), once the chat, its project and Private are set.
export function openChat(id) {
  closeMenu(); const oc = app.chats.find(x => x.id === id); if (oc && oc.unread) { delete oc.unread; saveChats(); }
  leaveBox();
  app.currentId = id; app.draftProject = null; fillBox(); renderAll(); toBottom(); $('input').focus();
  emit('chat-opened', id);                  // a chat this browser kept shortened comes whole from the server (core/sync.js)
}
export function newChat() {
  closeMenu(); leaveBox(); app.currentId = null; app.draftProject = null; app.privateNext = false; fillBox();
  renderAll(); $('input').focus(); if (isSmall()) setSide(true);
}
export const newCommand = { name: 'new', note: 'start a new chat', run: () => newChat() };

// Every part of the screen that shows the open chat has a painter. main.js hands them over, in the order they run.
let painters = [];
export function setPainters(list) { painters = list; }
export function renderAll() { for (const paint of painters) paint(); }
// News from the server (core/sync.js 'data-changed', with the ids of the chats it brought; [] when only the settings or the
// projects came): when the open chat is not among them, everything but the conversation is painted again, and the title
// above it, so that a selection and the focus in the conversation stay (drawing it anew takes both). Any other change, or
// news without ids, paints everything.
export function renderNews(ids) {
  const shown = $('thread').dataset.chat || '';
  if (!Array.isArray(ids) || ids.includes(app.currentId) || shown !== (app.currentId || '')) { renderAll(); return; }
  for (const paint of painters) if (paint !== renderThread) paint();
  paintTop();
}
