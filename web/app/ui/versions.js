// The versions of a message on screen: the switch under a message, and the box in which a question is edited and
// sent again. The rules of versions themselves are in chat/versions.js.
import { I } from '../core/icons.js';
import { $, el, isSmall, uid } from '../core/dom.js';
import { app, holdChat } from '../core/app.js';
import { plainText } from '../core/chats.js';
import { pastedText } from '../core/message.js';
import { saveChats } from '../core/save.js';
import { branchAt, editedQuestion, stepVersion, versionsOf } from '../chat/versions.js';
import { mayGoOut, runAssistant } from '../chat/send.js';
import { toast } from './toast.js';
import { enterSends } from './composer.js';
import { questionKey, renderThread } from './thread.js';
import { renderAll } from './navigation.js';

function switchVersion(chat, i, dir) {
  if (app.streaming) return;
  stepVersion(chat, i, dir);
  saveChats(); renderAll();
}
// "< 2/3 >" for the row under a message that has more than one version; nothing for a message that has one.
export function versionSwitchEl(chat, m, i) {
  const v = versionsOf(m); if (!v) return null;
  const w = el('span', 'ver'), a = el('button', '', I.left), b = el('button', '', I.right), t = el('span');
  a.setAttribute('aria-label', 'Previous version'); b.setAttribute('aria-label', 'Next version');
  t.textContent = v.label; a.disabled = v.first; b.disabled = v.last;
  a.addEventListener('click', () => switchVersion(chat, i, -1)); b.addEventListener('click', () => switchVersion(chat, i, 1));
  w.append(a, t, b);
  return w;
}
// Whether a question of this chat is being edited (its box is open in the thread): the files of the chat wait to move to
// the server until it is done (core/stored.js setMoveHold).
export const editing = id => { const th = $('thread'); return !!th && th.dataset.chat === id && !!th.querySelector(':scope > .edit-box'); };
// The line of an edit box (.edit-note, above its text): what the box does with what it does not show, and why a Send or
// a Save did nothing. It describes the text field, so that a screen reader says it with the field, and it is a status,
// so that a change of it is heard.
function editNote(ta, text) {
  const n = el('p', 'edit-note'); n.id = 'edit-note-' + uid(); n.setAttribute('role', 'status');
  const say = t => { n.textContent = t; n.hidden = !t; };
  say(text); ta.setAttribute('aria-describedby', n.id);
  return { n, say };
}
const PASTED_STAYS = 'The pasted text stays as it is. Type what to add, or choose Send to send it again as it is.';
// Puts a box to edit the question in the place of message i (box is that message on screen). When that question has its
// box already (Ctrl+Shift+E again), the focus goes there, and what was typed in it stays. The box holds the typed text;
// a text pasted into the question stays with it as it is (it is an attachment of its own, as the files are), and the
// line above the box says so. Send of an empty box sends the question again with its attachments, when it has any; a
// question of typed text alone needs some text.
export function editMessage(chat, i, box) {
  if (box.classList.contains('edit-box')) { box.querySelector('textarea').focus(); return; }
  if (app.streaming) { toast('Wait until the reply is finished'); return; }
  const m = chat.messages[i], wrap = el('div', 'edit-box'), ta = el('textarea'); ta.value = plainText(m); ta.setAttribute('aria-label', 'Edit your message');
  const blocks = Array.isArray(m.content) ? m.content : [], attached = blocks.some(b => b && b.fileName);
  const note = editNote(ta, blocks.some(b => pastedText(b) !== null) ? PASTED_STAYS : '');
  const row = el('div', 'btn-row'), cancel = el('button', 'btn'), send = el('button', 'btn btn-primary');
  cancel.type = send.type = 'button'; cancel.textContent = 'Cancel'; send.textContent = 'Send';
  row.append(cancel, send); wrap.append(note.n, ta, row); box.replaceWith(wrap); ta.focus(); ta.setSelectionRange(ta.value.length, ta.value.length);
  // The thread keeps this box while it is drawn again (ui/thread.js), also when a newer copy of the chat came from the
  // server: the box is taken out when it is done, and the chat is found again by its id when the question is sent.
  // When the box goes, the keyboard goes on from where it was: Esc and Cancel give the focus back to Edit message of the
  // question, and once the question is sent it goes to the message box (on a phone nowhere, so that its keyboard stays down).
  // While the box is open the chat is busy (core/app.js holdChat): a newer copy of it from another device waits until the
  // box is done, also when it goes another way than here (ui/thread.js lets go of a box it does not put back).
  wrap.question = questionKey(chat, i);
  wrap.release = holdChat(chat.id, 'edit');
  const close = sent => {
    wrap.question = null; wrap.release(); renderThread();
    const th = $('thread'), q = th.dataset.chat === chat.id ? th.children[i] : null, back = q && q.querySelector('button[aria-label="Edit message"]');
    if (!sent && back) back.focus({ preventScroll: true }); else if (!isSmall()) $('input').focus({ preventScroll: true });
  };
  cancel.addEventListener('click', () => close(false));
  const go = async () => {
    const text = ta.value.trim();
    if (!text && !attached) { note.say('Type a message, or choose Cancel.'); return; }
    if (app.streaming) { toast('Wait until the reply is finished'); return; }
    // A saved password or a key in the edited question asks first, as in the message box (chat/send.js); Cancel keeps
    // the box as it is. A reply that started while it asked goes first.
    if (!await mayGoOut(text)) { if (ta.isConnected) ta.focus(); return; }
    if (app.streaming) { toast('Wait until the reply is finished'); return; }
    const c = app.chats.find(x => x.id === chat.id); if (!c || !c.messages[i] || questionKey(c, i) !== wrap.question) return;
    branchAt(c, i, [editedQuestion(c.messages[i], text)]); c.updatedAt = Date.now(); saveChats(); close(true);
    await runAssistant(c);
  };
  send.addEventListener('click', go);
  // Enter does what it does in the message box on this device (ui/composer.js enterSends); Ctrl+Enter always sends.
  ta.addEventListener('keydown', e => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing && (enterSends() || e.ctrlKey || e.metaKey)) { e.preventDefault(); go(); } if (e.key === 'Escape') close(false); });
}
