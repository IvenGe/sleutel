// The versions of a message on screen: the switch under a message, and the box in which a question is edited and
// sent again. The rules of versions themselves are in chat/versions.js.
import { I } from '../core/icons.js';
import { el } from '../core/dom.js';
import { app } from '../core/app.js';
import { plainText } from '../core/chats.js';
import { saveChats } from '../core/save.js';
import { branchAt, editedQuestion, stepVersion, versionsOf } from '../chat/versions.js';
import { mayGoOut, runAssistant } from '../chat/send.js';
import { toast } from './toast.js';
import { renderThread } from './thread.js';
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
// Puts a box to edit the question in the place of message i (box is that message on screen).
export function editMessage(chat, i, box) {
  if (app.streaming) { toast('Wait until the reply is finished'); return; }
  const m = chat.messages[i], wrap = el('div', 'edit-box'), ta = el('textarea'); ta.value = plainText(m); ta.setAttribute('aria-label', 'Edit your message');
  const row = el('div', 'btn-row'), cancel = el('button', 'btn'), send = el('button', 'btn btn-primary');
  cancel.type = send.type = 'button'; cancel.textContent = 'Cancel'; send.textContent = 'Send';
  row.append(cancel, send); wrap.append(ta, row); box.replaceWith(wrap); ta.focus(); ta.setSelectionRange(ta.value.length, ta.value.length);
  // The thread keeps this box while it is drawn again (ui/thread.js), also when a newer copy of the chat came from the
  // server: the box is taken out when it is done, and the chat is found again by its id when the question is sent.
  const close = () => { wrap.remove(); renderThread(); };
  cancel.addEventListener('click', close);
  const go = async () => {
    const text = ta.value.trim(); if (!text) return;
    if (app.streaming) { toast('Wait until the reply is finished'); return; }
    // A saved password or a key in the edited question asks first, as in the message box (chat/send.js); Cancel keeps
    // the box as it is. A reply that started while it asked goes first.
    if (!await mayGoOut(text)) { if (ta.isConnected) ta.focus(); return; }
    if (app.streaming) { toast('Wait until the reply is finished'); return; }
    const c = app.chats.find(x => x.id === chat.id); if (!c || !c.messages[i]) return;
    branchAt(c, i, [editedQuestion(c.messages[i], text)]); c.updatedAt = Date.now(); saveChats(); close();
    await runAssistant(c);
  };
  send.addEventListener('click', go);
  ta.addEventListener('keydown', e => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); go(); } if (e.key === 'Escape') close(); });
}
