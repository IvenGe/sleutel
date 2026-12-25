// What the menu of a chat in the list offers without any feature: pin, rename, labels, archive, download, delete.
// main.js puts these in the list of ui/sidebar.js, between what the features add. Each is a function of the chat.
import { I } from '../core/icons.js';
import { app } from '../core/app.js';
import { emit } from '../core/events.js';
import { saveChats } from '../core/save.js';
import { SYNC } from '../core/sync.js';
import { filesGoWith } from '../core/stored.js';
import { confirmDialog, toast } from './toast.js';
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
// note: one sentence more for the question, from a part that knows more of the chat (its shared links, say).
export const deleteEntry = (c, note = '') => ({ label: 'Delete', icon: I.trash, danger: true, run: () => deleteChat(c, note) });
// With an account on the Sleutel server a deleted chat stays in its trash (Settings › Data controls › Deleted chats, for
// up to 60 days or until the trash is full: features/trash.js); without one, and for a private chat, it is gone for good.
const lasts = c => (SYNC.on() && !c.private ? 'It stays in Settings › Data controls › Deleted chats for up to 60 days; its attached files are removed now.' : 'This can\'t be undone.');
async function deleteChat(c, note) {
  if (!(await confirmDialog('Delete this chat?', `“${c.title}” will be removed${SYNC.on() ? ' from all your devices' : ' from this browser'}.${note ? ' ' + note : ''} ${lasts(c)}`, 'Delete chat'))) return;
  if (app.streaming && app.streaming.chatId === c.id) app.streaming.controller.abort();
  SYNC.deleted([c.id]);                     // it leaves the list, and the notes say its delete goes to the server (core/sync.js)
  if (app.currentId === c.id) app.currentId = null;
  saveChats();
  filesGoWith([c]);                         // its files on the server go too, once the server has the delete (core/stored.js)
  renderAll(); toast('Chat deleted');
  emit('chats-deleted', [c.id]);            // its shared links go with it at once, as the question said (features/shares.js)
}
