// Delete message under a question (it and its reply) and Delete reply under a reply: the message goes at once, with Undo
// in the toast (ui/toast.js undoable). A mark of what went stays in chat.cut (core/cut.js), so that a merge with a copy of
// another device that still holds it does not bring it back (core/sync-rules.js mergeChat).
import { I } from '../core/icons.js';
import { $, isSmall } from '../core/dom.js';
import { app, chatBusy, holdChat } from '../core/app.js';
import { saveChats } from '../core/save.js';
import { SYNC } from '../core/sync.js';
import { canon } from '../core/sync-rules.js';
import { cutChat, cutSpan, uncut } from '../core/cut.js';
import { releaseFiles } from '../core/stored.js';
import { isStored, keyOf, storedBlocks } from '../core/stored-rules.js';
import { actButton } from './message.js';
import { endUndo, toast, undoable } from './toast.js';
import { renderAll } from './navigation.js';

const BUSY = 'Wait until the reply is done, or stop it, then delete the message.';
const SLIM = 'This chat is still being fetched from the Sleutel server. Try again in a moment.';
const CHANGED = 'The chat changed meanwhile, so the message could not be put back.';
// The button has an id of its own, the chat and the place of the message in it (as Download reply has): after a delete
// the focus goes to the one of the message that took its place, and after Undo back to this one.
const idOf = (id, i) => `msgdel-${id}-${i}`;

// The entry of the rows under a question and under a reply (main.js setMessageActions). None for a message that is being
// written, one that has other versions (the switch under it), a question whose reply has them, or one not in the chat.
export function deleteMessage({ chat, m, i }) {
  const span = cutSpan(chat.messages, i);
  if (span.why) return null;
  const question = m.role === 'user', alone = span.to - span.from === 1;
  const b = actButton({ icon: I.trash, label: question ? 'Delete message' : 'Delete reply',
    title: question ? (alone ? 'Delete this message' : 'Delete this message and its reply') : 'Delete this reply', run: () => run(chat.id, m, i) });
  b.id = idOf(chat.id, i); b.classList.add('msg-del');
  return b;
}

// Takes the message out of the chat at once. While its Undo shows, the chat is held here (holdChat 'undo'): no copy of
// another device is taken into it, and it does not go to the server (core/sync.js holdsBack), so nothing of an undone
// delete leaves this browser. Undo puts its messages and cut back exactly as they were, while they are still what the
// delete left (only this browser can change it meanwhile: a question sent, a reply retried); else the delete stands.
// The files of what went leave the server once the delete is made, unless something here still refers to them: another
// message or version of the chat (releaseFiles), or another chat (a branch whose copy of a file failed). A branch made
// before keeps its own copy of the message. Nothing of the privacy mask changes: a name found stays hidden. A stated
// limit: when another device deletes the whole chat meanwhile, the delete made here is a change that device never saw,
// so the chat stays, without the message, as after any change the server did not have yet (core/sync-rules.js
// p1Tombstone, and the page says so); after Undo the chat is as the server last had it, and that device's delete stands.
function run(id, m, i) {
  endUndo();                // a delete that waits is made first: its hold on this chat would hold this one up
  const c = app.chats.find(x => x.id === id);
  if (!c) return;
  if (chatBusy(id)) { toast(BUSY); return; }
  if (c._slim) { toast(SLIM); return; }
  // A sync may have put a newer copy in place since the row was drawn: then it is drawn again, and nothing goes.
  const x = c.messages[i] === m || canon(c.messages[i]) === canon(m) ? cutChat(c, i) : { why: 'moved' };
  if (x.why) { renderAll(); return; }
  const label = m.role !== 'user' ? 'Reply deleted' : x.removed.length > 1 ? 'Question and its reply deleted' : 'Message deleted';
  let release = () => {};
  undoable(label, () => {
    release = holdChat(id, 'undo');
    // Lists of their own: what is added to the chat meanwhile (a question sent) must not change what Undo compares with.
    c.messages = x.messages.slice(); c.cut = x.cut.slice();
    saveChats([id]); renderAll();
    // The focus: the Delete of the message that took its place, else the message box on a computer.
    const next = $(idOf(id, x.from));
    if (next) next.focus(); else if (!isSmall()) $('input').focus();
  }, () => {
    const now = app.chats.find(y => y.id === id), back = now ? uncut(now, x) : null;
    if (!back) { release(); SYNC.schedule(); toast(CHANGED); return; }
    now.messages = back.messages;
    if (back.cut === undefined) delete now.cut; else now.cut = back.cut;
    saveChats([id]); release(); renderAll();
  }, () => {
    release(); SYNC.schedule();
    // Locked by then (from elsewhere: Lock now makes the delete first), the chats here are put away, and with them what
    // says which files another chat still uses: the files stay, among those no chat uses (Settings › Storage).
    if (SYNC.paused()) return;
    const now = app.chats.find(y => y.id === id) || c;
    const elsewhere = new Set(app.chats.filter(y => y.id !== id).flatMap(storedBlocks).map(b => keyOf(b.stored)));
    const blocks = x.removed.flatMap(r => (Array.isArray(r.content) ? r.content : [])).filter(b => !(isStored(b) && elsewhere.has(keyOf(b.stored))));
    releaseFiles(now, blocks);
  });
}
