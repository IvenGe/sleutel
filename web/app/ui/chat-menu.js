// What the menu of a chat in the list offers without any feature: pin, rename, labels, archive, download, delete.
// main.js puts these in the list of ui/sidebar.js, between what the features add. Each is a function of the chat.
import { I } from '../core/icons.js';
import { $ } from '../core/dom.js';
import { app } from '../core/app.js';
import { emit } from '../core/events.js';
import { saveChats } from '../core/save.js';
import { SYNC } from '../core/sync.js';
import { filesGoWith } from '../core/stored.js';
import { toast, undoable } from './toast.js';
import { chatToMarkdown, saveAs, saveFile, slug } from '../files/save.js';
import { editLabels } from './search.js';
import { renameChat, renderList } from './sidebar.js';
import { renderAll } from './navigation.js';

export const pinEntry = c => ({ label: c.pinned ? 'Unpin' : 'Pin', icon: I.pin, run: () => { c.pinned = !c.pinned; saveChats(); renderList(); } });
export const renameEntry = c => ({ label: 'Rename', icon: I.pen, run: () => renameChat(c) });
// Labels opens a dialog, so it has no arrow; the chat's labels, when it has some, are its second line.
export const labelsEntry = c => ({ label: 'Labels', icon: I.tag, sub: (c.labels || []).join(', '), dialog: true, run: () => editLabels(c) });
export const archiveEntry = c => ({ label: c.archived ? 'Move out of archive' : 'Archive', icon: I.archive, run: () => toggleArchive(c) });
// An archived chat is not pinned and not open: it is only found under Archived chats or by searching.
function toggleArchive(c) {
  c.archived = !c.archived;
  if (c.archived) { c.pinned = false; c.archivedAt = Date.now(); if (app.currentId === c.id) app.currentId = null; } else delete c.archivedAt;
  saveChats(); renderAll(); toast(c.archived ? 'Chat archived. Find it under Archived chats or by searching.' : 'Chat back in the list');
}
// The download icon is drawn 15 px wide elsewhere; in this menu it takes the 16 px of the other lines, so that its icon
// and its words stand where theirs do.
const DOWN = I.down.replace('width="15" height="15"', 'width="16" height="16"');
export const downloadEntries = c => [
  { label: 'Download as Word', icon: I.doc, run: () => saveAs('docx', slug(c.title), chatToMarkdown(c), c.title) },
  { label: 'Download as PDF', icon: I.doc, run: () => saveAs('pdf', slug(c.title), chatToMarkdown(c), c.title) },
  { label: 'Download as Markdown', icon: DOWN, run: () => { saveFile(`${slug(c.title)}.md`, chatToMarkdown(c), 'text/markdown;charset=utf-8'); toast('Chat downloaded'); } },
];
// note: one sentence more for the toast of its delete, from a part that knows more of the chat (its shared links, say).
export const deleteEntry = (c, note = '') => ({ label: 'Delete', icon: I.trash, danger: true, run: () => deleteChat(c, note) });
const ELSEWHERE = 'It was deleted on another device as well. It is in Settings › Data controls › Deleted chats.';
// Delete takes the chat out at once, with Undo in the toast (ui/toast.js undoable), as a skill or a prompt goes: a reply
// that is being written in it stops (as it always did), the start screen comes when it was open. Until the delete is made
// (its Undo is over) the server hears nothing of it (SYNC.holdDelete; the notes have it at once, so that a page closed
// meanwhile makes it at the next load), and what it takes along waits as well: its files on the server and its shared
// links (features/shares.js hears 'chats-deleted'), which the toast names. Undo puts it back at its place in the list, open
// again when it was, with the reply as far as it came; what another device wrote into it meanwhile is fetched
// (SYNC.undelete). A chat that another device deleted as well meanwhile stays deleted, and the toast says so; with an
// account it is in the server's trash. From the list at the side the focus goes to the row that took its place, or the one
// before, or New chat, and after Undo back to the row; from the title above the conversation to the message box.
function deleteChat(c, note) {
  let chat = c, at = -1, open = false, from = null, release = () => {};
  undoable('Chat deleted' + (note ? '. ' + note : ''), () => {
    if (app.streaming && app.streaming.chatId === c.id) app.streaming.controller.abort();
    at = app.chats.findIndex(x => x.id === c.id);
    if (at >= 0) chat = app.chats[at];                   // a sync may have put a newer copy in place since the menu was made
    open = app.currentId === c.id;
    from = rowFocus(c.id);
    SYNC.deleted([c.id]);                     // it leaves the list, and the notes say its delete goes to the server (core/sync.js)
    release = SYNC.holdDelete(c.id);          // but not before its Undo is over
    if (open) app.currentId = null;
    saveChats(); renderAll();
    if (from) { const to = keyed(from.next); if (to) to.focus(); else $('newChat').focus(); }
  }, () => {
    if (!SYNC.undelete(c.id)) { release(); emit('chats-deleted', [c.id]); toast(ELSEWHERE); return; }
    if (at >= 0 && !app.chats.some(x => x.id === c.id)) app.chats.splice(Math.min(at, app.chats.length), 0, chat);
    if (open && app.chats.includes(chat)) { app.currentId = c.id; app.draftProject = null; }
    saveChats([c.id]); renderAll(); release();
    const a = document.activeElement, back = from && keyed(from.key);
    if (back && (!a || a === document.body || $('chatList').contains(a) || $('toast').contains(a))) back.focus();
  }, () => {
    release();
    filesGoWith([chat]);                      // its files on the server go too, once the server has the delete (core/stored.js)
    emit('chats-deleted', [c.id]);            // its shared links go with it (features/shares.js), and what was drawn of it
  });
}
// The control of a row in the list at the side, by its data-key (the list is drawn anew for every change).
const keyed = key => (key ? [...$('chatList').querySelectorAll('[data-key]')].find(n => n.dataset.key === key) || null : null);
// When the focus is on the row of this chat in the list at the side (its name, or its ⋯): its key, and the key of the
// same control in the row that will take its place (the row below, or else the one above; '' when none is left).
function rowFocus(id) {
  const a = document.activeElement, key = a && $('chatList').contains(a) ? a.dataset.key : '';
  if (key !== 'chat:' + id && key !== 'chat-more:' + id) return null;
  const links = [...$('chatList').querySelectorAll('.chat-link[data-key^="chat:"]')], i = links.findIndex(l => l.dataset.key === 'chat:' + id);
  const to = links[i + 1] || links[i - 1];
  return { key, next: to ? (key.startsWith('chat-more:') ? to.dataset.key.replace(/^chat:/, 'chat-more:') : to.dataset.key) : '' };
}
