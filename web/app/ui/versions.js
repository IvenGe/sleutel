// The versions of a message on screen: the switch under a message, the box in which a question is edited and sent
// again, and the box in which the last reply is edited. The rules of versions themselves are in chat/versions.js.
import { I } from '../core/icons.js';
import { $, el, isSmall, uid } from '../core/dom.js';
import { app, holdChat } from '../core/app.js';
import { answerOf, plainText } from '../core/chats.js';
import { pastedText } from '../core/message.js';
import { saveChats } from '../core/save.js';
import { goesTo } from '../core/providers.js';
import { S } from '../core/settings.js';
import { SYNC } from '../core/sync.js';
import { branchAt, editedQuestion, editedReply, stepVersion, versionsOf } from '../chat/versions.js';
import { mayGoOut, runAssistant } from '../chat/send.js';
import { toast, undoable } from './toast.js';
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

// Edit reply (ideas-5), under the last reply of a chat (ui/message-parts.js editReplyButton): a box with the reply as it
// was written, its Markdown, in the place of the reply, with Cancel and Save. Enter makes a new line, Ctrl+Enter (⌘+Enter
// on a Mac) saves and Esc cancels. Saved, the person's text becomes a new version of the reply (chat/versions.js
// editedReply) and the original stays one click away, as version 1 of the switch under it; the next message sends the
// edited one as the history, and the row under it says 'Edited by you'. The toast has Undo, which puts the reply back as
// it was while nothing was added to the chat. A text that holds a saved password or a key asks first, as the box of a
// question does, in words of its own (KEEP): Save sends nothing, the text goes to the service with the next message.
// The same text closes the box and changes nothing; an empty one says why nothing was saved.
// The box is kept by the thread as the box of a question is (ui/thread.js editOpen, marked as a reply's), while the
// reply stands in its place with the same text, also once the chat went on after it (Save then says it is no longer the
// last one, and Cancel keeps it as it was); while it is open the chat is busy (core/app.js holdChat), and during Undo
// too, so that a newer copy from another device waits and is then merged with what was saved.
// The focus goes back to Edit reply of the reply shown after Save, Cancel, Esc and Undo.
const REPLY_EMPTY = 'A reply needs some text. Cancel keeps it as it was.';
const REPLY_MOVED = 'The chat went on since, so this reply is no longer the last one. Cancel keeps it as it was.';
const REPLY_CHANGED = 'The chat changed meanwhile, so the reply could not be put back as it was.';
const REPLY_GONE = 'The reply changed meanwhile, so your version was not saved.';
// The question before a reply that holds a saved password or a key is saved: Save sends nothing, the text goes to the
// service with the next message (chat/send.js mayGoOut asks it in these words).
const KEEP = what => ({ title: what === 'key' ? 'Keep a key in this reply?' : 'Keep a saved password in this reply?',
  text: `This reply holds ${what === 'key' ? 'one of the keys Sleutel uses' : 'one of your saved passwords'}. It goes to ${goesTo(S.provider)}, with your next message.`,
  yes: 'Save anyway' });
// The text of the box as it is saved: without empty lines above it and without spaces at its end. An indented first
// line (a code block) keeps its indent.
const replyText = t => String(t).replace(/^(?:[ \t]*\n)+/, '').trimEnd();
function focusEditReply(id, i) {
  const th = $('thread'), r = th.dataset.chat === id ? th.children[i] : null, b = r && r.querySelector('button[aria-label="Edit reply"]');
  if (b) b.focus({ preventScroll: true }); else if (!isSmall()) $('input').focus({ preventScroll: true });
}
export function editReply(chat, i, box) {
  if (box.classList.contains('edit-box')) { box.querySelector('textarea').focus(); return; }
  if (app.streaming) { toast('Wait until the reply is finished'); return; }
  const id = chat.id, m = chat.messages[i], before = replyText(answerOf(m));
  const wrap = el('div', 'edit-box is-reply'), ta = el('textarea'); ta.value = answerOf(m); ta.setAttribute('aria-label', 'Edit the reply');
  const note = editNote(ta, '');
  const row = el('div', 'btn-row'), cancel = el('button', 'btn'), save = el('button', 'btn btn-primary');
  cancel.type = save.type = 'button'; cancel.textContent = 'Cancel'; save.textContent = 'Save';
  row.append(cancel, save); wrap.append(note.n, ta, row); wrap.dataset.edits = 'reply';
  box.replaceWith(wrap); ta.focus(); ta.setSelectionRange(ta.value.length, ta.value.length);
  // The whole box in sight, Cancel and Save with it: on a phone with the keyboard up the focus brings only the text
  // field into view, and there is no Ctrl+Enter there.
  wrap.scrollIntoView({ block: 'nearest' });
  wrap.question = questionKey(chat, i);
  wrap.release = holdChat(id, 'edit');
  const close = () => { wrap.question = null; wrap.release(); renderAll(); focusEditReply(id, i); };
  cancel.addEventListener('click', close);
  const go = async () => {
    const text = replyText(ta.value);
    if (!text.trim()) { note.say(REPLY_EMPTY); return; }
    if (text === before) { close(); return; }
    if (!await mayGoOut(text, KEEP)) { if (ta.isConnected) ta.focus(); return; }
    if (wrap.question === null) return;                       // closed meanwhile (Esc while it asked)
    if (app.streaming) { toast('Wait until the reply is finished'); return; }
    const c = app.chats.find(x => x.id === id);
    if (!c || !c.messages[i] || questionKey(c, i) !== wrap.question) { close(); toast(REPLY_GONE); return; }
    if (i !== c.messages.length - 1) { if (wrap.isConnected) note.say(REPLY_MOVED); else toast(REPLY_MOVED); return; }
    const was = c.messages, edited = editedReply(c.messages[i], text), n = (c.messages[i].versions || [0]).length + 1;
    let release = () => {};
    undoable('Reply edited', () => {
      release = holdChat(id, 'undo');
      branchAt(c, i, [edited]); c.updatedAt = Date.now(); saveChats([id]);
      wrap.question = null; wrap.release(); renderAll(); focusEditReply(id, i);
    }, () => {
      // Back only while the chat is as the edit left it: the same last message, with the versions the edit made.
      const now = app.chats.find(y => y.id === id), last = now && now.messages[i], vs = last && last.versions;
      const mine = !!vs && vs.length === n && now.messages.length === i + 1 && ((last.vi === n - 1 ? last : vs[n - 1][0]) || {}).edited === edited.edited;
      if (!mine) { release(); SYNC.schedule(); toast(REPLY_CHANGED); return; }
      now.messages = was; now.updatedAt = Date.now(); saveChats([id]); release(); renderAll(); focusEditReply(id, i);
    }, () => { release(); SYNC.schedule(); });
  };
  save.addEventListener('click', go);
  ta.addEventListener('keydown', e => {
    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey) && !e.isComposing) { e.preventDefault(); go(); }
    if (e.key === 'Escape') { e.preventDefault(); close(); }
  });
}
