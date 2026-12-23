// One message of the conversation on screen: a question with its files, or a reply with its steps, its text and
// what belongs under it. Which buttons and which extra parts a message has, and what marks a question as one of a
// kind, is handed over by main.js as lists, so that this module knows no feature.
import { I } from '../core/icons.js';
import { el } from '../core/dom.js';
import { answerOf, plainText } from '../core/chats.js';
import { stepsEl } from './steps.js';
import { renderProse } from './markdown.js';

// What main.js hands over: the row under a message, left to right ({ user: [...], assistant: [...] }), what stands
// under the text of a finished reply, top to bottom, and what stands after its row of buttons (the answers of other
// models, which come with buttons of their own). Every entry of these lists is a function of the message,
//   ({ chat, m, i, text, files, box, isLast }) => an element, or nothing
// m is the message, i its place in the chat, text what it says, files the files in a reply, box the message on screen,
// isLast whether it is the last of the chat.
let actions = { user: [], assistant: [] };
export function setMessageActions(lists) { actions = lists; }
let replyParts = [], replyAfter = [];
export function setReplyParts(list) { replyParts = list; }
export function setReplyAfter(list) { replyAfter = list; }
// The classes that mark a question as one of a kind, a step of a work plan for example; also handed over by main.js.
// Each entry is a function of the question, m => a class name, or nothing.
let questionClasses = [];
export function setQuestionClasses(list) { questionClasses = list; }
const addEach = (to, list, ctx) => { for (const make of list) { const e = make(ctx); if (e) to.appendChild(e); } };

// A button for the row under a message, for the entries that add one. d is { icon, text, title, label, on, popup,
// run(button) }: icon and text are HTML, title is the tooltip, label the name for screen readers, on shows it as
// switched on, popup says what kind of thing it opens.
export function actButton(d) {
  const b = el('button', 'act' + (d.on ? ' is-on' : ''), d.icon + (d.text ? `<span>${d.text}</span>` : ''));
  if (d.title) b.title = d.title;
  if (d.label) b.setAttribute('aria-label', d.label);
  if (d.popup) b.setAttribute('aria-haspopup', d.popup);
  b.addEventListener('click', () => d.run(b));
  return b;
}
function actionsEl(list, ctx) { const acts = el('div', 'msg-actions'); addEach(acts, list, ctx); return acts; }
// The files that were sent with a question: pictures as pictures, other files as a name. main.js hands over what draws
// them with what can be done with them (ui/message-parts.js questionFiles: open a picture, download a file), a function
// of the message as the entries of the lists above.
let filesPart = ({ m }) => attachmentsEl(m);
export function setQuestionFiles(fn) { filesPart = fn; }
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
  const box = el('div', ['msg msg-user', ...questionClasses.map(cls => cls(m))].filter(Boolean).join(' '));
  const sent = filesPart({ chat, m, i }); if (sent) box.appendChild(sent);
  const text = plainText(m);
  if (text) { const b = el('div', 'bubble'); b.textContent = text; box.appendChild(b); }
  box.appendChild(actionsEl(actions.user, { chat, m, i, text, files: [], box, isLast: i === chat.messages.length - 1 }));
  return box;
}
// Fills the text of a reply and gives the files found in it. The blocks of the reply are told which chat and
// message they are in.
function fillProse(prose, chat, m, text) {
  if (m.pending && !text) { prose.innerHTML = `<div class="waiting">${I.key(22, 1.8)}<span class="sr">Waiting for a reply</span></div>`; return []; }
  return renderProse(prose, text, !m.pending, { chat, m });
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
  addEach(box, replyParts, ctx);
  box.appendChild(actionsEl(actions.assistant, ctx));
  addEach(box, replyAfter, ctx);
  return box;
}
export function messageEl(chat, m, i) { return m.role === 'user' ? questionEl(chat, m, i) : replyEl(chat, m, i); }
