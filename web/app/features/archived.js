// Archived chats (Settings › Data controls): the chats that were archived, to open, to move out of the archive or to
// delete, and a way to archive every chat at once. The sidebar keeps its own way to them (Archived chats (n)).
import { $ } from '../core/dom.js';
import { app } from '../core/app.js';
import { saveChats } from '../core/save.js';
import { confirmDialog, toast } from '../ui/toast.js';
import { sectionHead, settingList, settingRow } from '../ui/controls.js';
import { deleteEntry } from '../ui/chat-menu.js';
import { closeTo } from '../ui/dialog.js';
import { openChat, renderAll } from '../ui/navigation.js';
import { dayOf, drawAgain, linksNote, placeIn } from './shares.js';

// What this feature has in Settings: a box filled every time its page is shown.
export const archivedSettings = { box: 'setArchived', fill: fillArchived };

const saved = () => app.chats.filter(c => !c.private);           // a private chat is never kept, so never archived here
// A row acts on the chat as it is now: a sync may have put a newer copy of it in place since the list was drawn.
const byId = id => app.chats.find(c => c.id === id);
// When the chat was archived. A chat archived before that was written down says when it was last used instead.
const whenOf = c => c.archivedAt ? `archived on ${dayOf(c.archivedAt)}` : `last used on ${dayOf(c.updatedAt || Date.now())}`;
const newestFirst = (a, b) => (b.archivedAt || b.updatedAt || 0) - (a.archivedAt || a.updatedAt || 0);
const archivedNow = () => saved().filter(c => c.archived).sort(newestFirst);
// What the list shows, to tell whether it changed: its rows in their order, each with its name and its line.
const shownAs = list => list.map(c => [c.id, c.title || 'Chat', whenOf(c)].join('\t')).join('\n');
let drawn = null, behind = false;

function fillArchived(box) {
  const list = archivedNow();
  follow(box); drawn = shownAs(list); behind = false;
  box.textContent = '';
  sectionHead(box, { count: list.length || null });
  // Open says which chat it opens, as the ⋯ next to it does: after a row leaves, the focus lands on the Open of the next.
  const rows = list.map(c => ({ key: c.id, name: c.title || 'Chat', detail: whenOf(c),
    actions: [{ label: 'Open', ariaLabel: `Open ${c.title || 'Chat'}`, run: () => open(c.id, box) }],
    menu: [{ label: 'Move out of archive', run: () => moveOut(c.id, box) }, { label: 'Delete', danger: true, run: () => remove(c.id, box) }] }));
  box.appendChild(settingList({ id: 'setArchived', columns: ['Chat'], rows, search: 'Search archived chats',
    empty: 'No archived chats. Archive one from its menu in the sidebar (⋯ › Archive).' }));
  box.appendChild(settingRow({ name: 'Archive all chats', desc: 'Moves every chat into Archived chats. Nothing is deleted.',
    control: { label: 'Archive all', ariaLabel: 'Archive all chats', id: 'archiveAll', run: () => archiveAll(box) } }).row);
}

// The list follows the chats while its page is open. Whatever changes them (Delete all and Import on this page, news
// from another device) draws the chats in the sidebar anew (ui/sidebar.js), as Delete all knows (ui/events.js): then
// this list is drawn anew too, when what it shows changed (not at each piece of a reply that streams in), and what was
// typed in its search stays. Not while it is in use (the focus in it, a menu or a question open), so that no row moves
// under the hand: it catches up once the focus has left it, and meanwhile a row acts on the chat as it is now.
let following = false;
function follow(box) {
  if (following) return;
  following = true;
  new MutationObserver(() => catchUp(box)).observe($('chatList'), { childList: true });
  // A tick after the focus moved, when where it went is known (a menu of the list stands in Settings as well).
  $('settings').addEventListener('focusout', () => { if (behind) setTimeout(() => catchUp(box)); });
}
const inUse = box => box.contains(document.activeElement) || !!document.querySelector('.menu, dialog[open]:not(#settings)');
function catchUp(box) {
  // Settings closed, or another page shown: the list is filled anew when its page shows again.
  if (!$('settings').open || box.closest('[hidden]') || shownAs(archivedNow()) === drawn) { behind = false; return; }
  if (inUse(box)) { behind = true; return; }
  drawAgain(box, fillArchived, null, () => null);
}

// The chat takes the screen, and stays archived; the focus goes to its message box once Settings has closed.
function open(id, box) {
  if (!byId(id)) return gone(id, box);
  openChat(id); closeTo($('settings'), $('input'));
}
function moveOut(id, box) {
  const c = byId(id);
  if (!c) return gone(id, box);
  const at = placeIn(box, id);
  c.archived = false; delete c.archivedAt; saveChats(); renderAll(); toast('Chat back in the list');
  again(box, at);
}
// The delete is the one of the chat's own menu (ui/chat-menu.js), with Undo, and its toast says what it does to the
// chat's shared links, which leave their list once the delete is made; the list changes only when the chat is gone.
async function remove(id, box) {
  const c = byId(id);
  if (!c) return gone(id, box);
  const at = placeIn(box, id);
  await deleteEntry(c, linksNote(id)).run();
  if (!byId(id)) again(box, at);
}
// The list drawn anew without the chat: the focus goes to the row that took its place, or else to Archive all.
const again = (box, at) => drawAgain(box, fillArchived, at, () => $('archiveAll'));
// A chat that went while the list was in use (on another device, say) is not opened, moved or deleted: the list is
// drawn anew without it, and says so.
async function gone(id, box) { await again(box, placeIn(box, id)); toast('This chat was deleted.'); }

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
