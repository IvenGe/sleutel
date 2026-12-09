// Archived chats (Settings › Data controls): the chats that were archived, to open, to move out of the archive or to
// delete, and a way to archive every chat at once. The sidebar keeps its own way to them (Archived chats (n)).
import { $ } from '../core/dom.js';
import { app } from '../core/app.js';
import { saveChats } from '../core/save.js';
import { confirmDialog, toast } from '../ui/toast.js';
import { sectionHead, settingList, settingRow } from '../ui/controls.js';
import { deleteEntry } from '../ui/chat-menu.js';
import { openChat, renderAll } from '../ui/navigation.js';
import { chatsDeleted, dayOf, drawAgain, linksNote, placeIn } from './shares.js';

// What this feature has in Settings: a box filled every time its page is shown.
export const archivedSettings = { box: 'setArchived', fill: fillArchived };

const saved = () => app.chats.filter(c => !c.private);           // a private chat is never kept, so never archived here
// A row acts on the chat as it is now: a sync may have put a newer copy of it in place since the list was drawn.
const byId = id => app.chats.find(c => c.id === id);
// When the chat was archived. A chat archived before that was written down says when it was last used instead.
const whenOf = c => c.archivedAt ? `archived on ${dayOf(c.archivedAt)}` : `last used on ${dayOf(c.updatedAt || Date.now())}`;
const newestFirst = (a, b) => (b.archivedAt || b.updatedAt || 0) - (a.archivedAt || a.updatedAt || 0);

function fillArchived(box) {
  const list = saved().filter(c => c.archived).sort(newestFirst);
  box.textContent = '';
  sectionHead(box, { count: list.length || null });
  const rows = list.map(c => ({ key: c.id, name: c.title || 'Chat', detail: whenOf(c),
    actions: [{ label: 'Open', run: () => open(c.id) }],
    menu: [{ label: 'Move out of archive', run: () => moveOut(c.id, box) }, { label: 'Delete', danger: true, run: () => remove(c.id, box) }] }));
  box.appendChild(settingList({ id: 'setArchived', columns: ['Chat'], rows, search: 'Search archived chats',
    empty: 'No archived chats. Archive one from its menu in the sidebar (⋯ › Archive).' }));
  box.appendChild(settingRow({ name: 'Archive all chats', desc: 'Moves every chat into Archived chats. Nothing is deleted.',
    control: { label: 'Archive all', ariaLabel: 'Archive all chats', id: 'archiveAll', run: () => archiveAll(box) } }).row);
}

// The chat takes the screen, and stays archived.
function open(id) { $('settings').close(); openChat(id); }
function moveOut(id, box) {
  const at = placeIn(box, id), c = byId(id);
  if (c) { c.archived = false; delete c.archivedAt; saveChats(); renderAll(); toast('Chat back in the list'); }
  again(box, at);
}
// The question is the one of the chat's own menu (ui/chat-menu.js), with what the delete does to the chat's shared
// links; the list changes only when the chat is gone.
async function remove(id, box) {
  const at = placeIn(box, id), c = byId(id);
  if (c) await deleteEntry(c, linksNote(id)).run();
  if (!byId(id)) { chatsDeleted([id]); again(box, at); }
}
// The list drawn anew without the chat: the focus goes to the row that took its place, or else to Archive all.
const again = (box, at) => drawAgain(box, fillArchived, at, () => $('archiveAll'));

// Every chat out of the list at once, after a question that says how many. Like one chat archived from its menu, a
// chat that is pinned is no longer, and the open chat closes.
async function archiveAll(box) {
  const left = () => saved().filter(c => !c.archived), n = left().length;
  if (!n) { toast('There are no chats to archive'); return; }
  if (!(await confirmDialog('Archive all chats?', n === 1 ? 'Your one chat moves out of the list into Archived chats.'
    : `All ${n} chats move out of the list into Archived chats.`, 'Archive all'))) return;
  // The chats as they are after the question: a sync may have put newer copies in place while it was asked.
  const list = left(), at = Date.now();
  if (!list.length) { toast('There are no chats to archive'); return; }
  for (const c of list) { c.archived = true; c.archivedAt = at; c.pinned = false; if (app.currentId === c.id) app.currentId = null; }
  saveChats(); renderAll(); toast(list.length === 1 ? 'Chat archived' : `All ${list.length} chats archived`);
  if (box.isConnected) await again(box, null);         // the focus stays on Archive all, drawn anew with the list
}
