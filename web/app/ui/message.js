// One message of the conversation on screen: a question with its files, or a reply with its steps, its text and
// what belongs under it. Which buttons and which extra parts a message has is handed over by main.js as lists,
// so that this module knows no feature.
import { I } from '../core/icons.js';
import { el } from '../core/dom.js';
import { app } from '../core/app.js';
import { answerOf, plainText } from '../core/chats.js';
import { stepsEl } from './steps.js';
import { renderProse } from './markdown.js';

// The row under a message, left to right: { user: [...], assistant: [...] }. Every entry is a function of the message,
//   ({ chat, m, i, text, files, box, isLast }) => nothing | an element | { icon, text, title, label, on, popup, run(button) }
// m is the message, i its place in the chat, text what it says, files the files in a reply, box the message on screen,
// isLast whether it is the last of the chat. A description becomes a button: icon and text are HTML, title is the
// tooltip, label the name for screen readers, on shows it as switched on, popup says what kind of thing it opens.
let actions = { user: [], assistant: [] };
export function setMessageActions(lists) { actions = lists; }
// What stands under the text of a finished reply, top to bottom: functions of the same message that give an element or nothing.
let replyParts = [];
export function setReplyParts(list) { replyParts = list; }

function actButton(d) {
  const b = el('button', 'act' + (d.on ? ' is-on' : ''), d.icon + (d.text ? `<span>${d.text}</span>` : ''));
  if (d.title) b.title = d.title;
  if (d.label) b.setAttribute('aria-label', d.label);
  if (d.popup) b.setAttribute('aria-haspopup', d.popup);
  b.addEventListener('click', () => d.run(b));
  return b;
}
function actionsEl(list, ctx) {
  const acts = el('div', 'msg-actions');
  for (const make of list) { const a = make(ctx); if (a) acts.appendChild(a instanceof Node ? a : actButton(a)); }
  return acts;
}
// The files that were sent with a question: pictures as pictures, other files as a name.
function attachmentsEl(m) {
  const files = m.content.filter(b => b.fileName); if (!files.length) return null;
  const fw = el('div', 'msg-files');
  files.forEach(b => {
    if (b.type === 'image') { const img = el('img'); img.src = `data:${b.source.media_type};base64,${b.source.data}`; img.alt = b.fileName; fw.appendChild(img); }
    else { const ch = el('div', 'chip', `<span class="chip-ico">${I.doc}</span>`); const s = el('span'); s.textContent = b.fileName + (b.dropped ? ' (not saved)' : ''); ch.appendChild(s); ch.style.paddingRight = '12px'; fw.appendChild(ch); }
  });
  return fw;
}
function questionEl(chat, m, i) {
  const box = el('div', 'msg msg-user' + (m.planStep ? ' is-step' : ''));
  const sent = attachmentsEl(m); if (sent) box.appendChild(sent);
  const text = plainText(m);
  if (text) { const b = el('div', 'bubble'); b.textContent = text; box.appendChild(b); }
  box.appendChild(actionsEl(actions.user, { chat, m, i, text, files: [], box, isLast: i === chat.messages.length - 1 }));
  return box;
}
// Fills the text of a reply and gives the files found in it. While it is drawn, app.proseCtx tells the blocks of
// the reply which chat and message they are in.
function fillProse(prose, chat, m, text) {
  if (m.pending && !text) { prose.innerHTML = `<div class="waiting">${I.key(22, 1.8)}<span class="sr">Waiting for a reply</span></div>`; return []; }
  app.proseCtx = { chat, m }; try { return renderProse(prose, text, !m.pending); } finally { app.proseCtx = null; }
}
// A reply that is still being written has its steps and its text only; chat/send.js repaints those two as it arrives.
function replyEl(chat, m, i) {
  const box = el('div', 'msg msg-assistant');
  const text = answerOf(m);
  const stp = stepsEl(m, !!m.pending); box.appendChild(stp); box._steps = stp;
  const prose = el('div', 'prose'); box.appendChild(prose);
  const files = fillProse(prose, chat, m, text);
  box._prose = prose;
  if (m.pending) return box;
  const ctx = { chat, m, i, text, files, box, isLast: i === chat.messages.length - 1 };
  for (const part of replyParts) { const e = part(ctx); if (e) box.appendChild(e); }
  box.appendChild(actionsEl(actions.assistant, ctx));
  return box;
}
export function messageEl(chat, m, i) { return m.role === 'user' ? questionEl(chat, m, i) : replyEl(chat, m, i); }
