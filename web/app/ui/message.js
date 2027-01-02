// One message of the conversation on screen: a question with its files, or a reply with its steps, its text and
// what belongs under it. Which buttons and which extra parts a message has, and what marks a question as one of a
// kind, is handed over by main.js as lists, so that this module knows no feature.
import { I } from '../core/icons.js';
import { $, el, uid } from '../core/dom.js';
import { on } from '../core/events.js';
import { answerOf, current, plainText } from '../core/chats.js';
import { ownText, pastedText } from '../core/message.js';
import { saveName } from '../core/stored-rules.js';
import { stepsEl } from './steps.js';
import { linesOf } from './composer.js';
import { renderProse } from './markdown.js';
import { toast } from './toast.js';
import { saveFile } from '../files/save.js';

// What main.js hands over: the row under a message, left to right ({ user: [...], assistant: [...] }), what stands
// under the text of a finished reply, top to bottom, and what stands after its row of buttons (the answers of other
// models, which come with buttons of their own). Every entry of these lists is a function of the message,
//   ({ chat, m, i, text, files, box, isLast }) => an element, or nothing
// m is the message, i its place in the chat, text what it says (of a question, what the person wrote: the typed text and
// the texts they pasted, core/message.js ownText), files the files in a reply, box the message on screen, isLast
// whether it is the last of the chat.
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
// A long question of one's own folds behind Show more: a text of more than FOLD_LINES lines or FOLD_CHARS characters
// shows the first 18em of its bubble (index.html .bubble.is-folded), and the button after it opens it whole and folds it
// again. The whole text stays in the page (only clipped), so a screen reader reads it, and Copy, Edit, downloads and the
// share page take the message as it is. What was opened is kept in this page only (opened), so that a redraw keeps it
// open; nothing is stored or synced. One look after the first paint takes the fold and its button away from a bubble
// whose text fits in the folded height after all (a narrow script on a wide screen). A step of a work plan or the
// question of Continue (.is-step) never folds, and a reply has no bubble to fold.
const FOLD_LINES = 12, FOLD_CHARS = 1200, FOLDED_EM = 18, opened = new Set(), folds = new WeakMap();
const longText = t => t.length > FOLD_CHARS || t.split('\n').length > FOLD_LINES;
// What was opened is known by the chat, a hash of its text (never by the text itself) and how many earlier questions of
// the chat have the same text, so that a newer copy of the chat, whose messages are new objects (a pull, core/sync.js),
// keeps it open as a redraw does, a message deleted above it does not fold it again, and two questions with the same
// text fold on their own; a text that was edited folds again. A lock and a sign-out forget all of it, as they forget what was drawn.
const hashOf = text => {
  let h = 2166136261;
  for (let k = 0; k < text.length; k++) h = Math.imul(h ^ text.charCodeAt(k), 16777619);
  return (h >>> 0).toString(36);
};
const foldKey = (chat, i, text) => {
  let same = 0;
  for (let k = 0; k < i; k++) { const o = chat.messages[k]; if (o && o.role === 'user' && plainText(o) === text) same++; }
  return `${chat.id}:${same}:${hashOf(text)}`;
};
on('keys-emptied', () => opened.clear());
on('leaving', () => opened.clear());
function foldEl(b, m) {    // m: the key of the question (foldKey)
  b.id = 'bubble-' + uid();
  const more = el('button', 'btn-link bubble-more'); more.type = 'button'; more.setAttribute('aria-controls', b.id);
  const show = open => { b.classList.toggle('is-folded', !open); more.textContent = open ? 'Show less' : 'Show more'; more.setAttribute('aria-expanded', String(open)); };
  more.addEventListener('click', () => { const open = b.classList.contains('is-folded'); if (open) opened.add(m); else opened.delete(m); show(open); });
  folds.set(b, () => { opened.add(m); show(true); });
  show(opened.has(m));
  requestAnimationFrame(() => {
    if (!b.isConnected || !b.getClientRects().length || !more.isConnected) return;
    // The whole text (scrollHeight, folded or not) against the folded height: FOLDED_EM of the bubble's font, its padding
    // within (index.html .bubble.is-folded; every box is border-box). An opened bubble is not folded to measure it: the
    // page would be put back to the top of the conversation for a moment, and the browser keeps it there.
    if (b.scrollHeight > parseFloat(getComputedStyle(b).fontSize) * FOLDED_EM + 1) return;
    b.classList.remove('is-folded'); b.removeAttribute('id'); more.remove(); folds.delete(b);
  });
  return more;
}
// A text pasted into a question (core/message.js pastedText: an attachment of its own since IMPROVE3) shows under the
// bubble, in its place when nothing was typed: a fold of its own, closed, whose line names it as its chip did ('Pasted
// text · 600 lines'), with the whole text in it. What was opened is kept in this page only, by the key of the question
// and a hash of the text, as the bubble's Show more is. The fold stands for its file: no chip of it stands above the
// bubble (ui/message-parts.js questionFiles), and Download, above the text in the open fold, saves it as the chip did
// (the text of its block, under the name it was pasted as). The open text is at most as high as the part of the chat
// that shows less 3em (index.html .pasted-text reads --chat-h): #thread gets the height of #scroll when a fold opens
// and when the window changes size, so that a taller message box or a larger text leaves a strip of the chat to scroll by.
const chatHeight = () => {
  const s = $('scroll'), th = $('thread'); if (!s || !th) return;
  const h = s.clientHeight + 'px'; if (th.style.getPropertyValue('--chat-h') !== h) th.style.setProperty('--chat-h', h);
};
addEventListener('resize', chatHeight);
function pastedEl(b, text, key) {
  const d = el('details', 'pasted-fold'), s = el('summary'), pre = el('pre', 'pasted-text'), n = linesOf(text);
  s.textContent = `${b.fileName.replace(/\.txt$/, '')} · ${n.toLocaleString('en-US')} ${n === 1 ? 'line' : 'lines'}`;
  pre.textContent = text;
  const bar = el('div', 'pasted-bar'), dl = el('button', 'btn btn-small');
  dl.type = 'button'; dl.textContent = 'Download'; dl.setAttribute('aria-label', `Download ${b.fileName}`);
  dl.addEventListener('click', () => { const name = saveName(b); saveFile(name, text); toast(`${name} downloaded`); });
  bar.appendChild(dl);
  d.append(s, bar, pre);
  d.open = opened.has(key);
  d.addEventListener('toggle', () => { if (d.open) { opened.add(key); chatHeight(); } else opened.delete(key); });
  return d;
}
// Opens the fold that holds this node, when it is folded (Find in the chat shows a match in it, ui/findbar.js toView): a
// closed fold of a pasted text around it, or the bubble behind Show more; it counts as opened, as a click on it does.
// Says whether it opened one.
export function unfold(node) {
  const b = node && (node.nodeType === 1 ? node : node.parentElement);
  const pasted = b && b.closest('details.pasted-fold');
  if (pasted && !pasted.open) { pasted.open = true; return true; }
  const bubble = b && b.closest('.bubble.is-folded'), open = bubble && folds.get(bubble);
  if (!open) return false;
  open(); return true;
}
// What stands under the text of a message reads the messages around it as well (whether it is the last, what its Delete
// takes, Continue), so ui/thread.js can keep the rest of a message and have only that part made anew (refreshTail): the
// box keeps where that part starts (_tailFrom, the number of children before it) and the files of a reply (_files).
function questionEl(chat, m, i) {
  const box = el('div', ['msg msg-user', ...questionClasses.map(cls => cls(m))].filter(Boolean).join(' '));
  const sent = filesPart({ chat, m, i }); if (sent) box.appendChild(sent);
  // The key of what is folded here is made only for a question that has a fold: it reads the questions before this one.
  const text = plainText(m);
  let key = null;
  const keyOf = () => (key === null ? (key = foldKey(chat, i, text)) : key);
  if (text) {
    const b = el('div', 'bubble'); b.textContent = text; box.appendChild(b);
    if (longText(text) && !box.classList.contains('is-step')) box.appendChild(foldEl(b, keyOf()));
  }
  (Array.isArray(m.content) ? m.content : []).forEach((b, k) => { const p = pastedText(b); if (p !== null) box.appendChild(pastedEl(b, p, `${keyOf()}:p${k}:${hashOf(p)}`)); });
  box._tailFrom = box.children.length; box._files = [];
  box.appendChild(actionsEl(actions.user, { chat, m, i, text: ownText(m), files: [], box, isLast: i === chat.messages.length - 1 }));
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
  box._tailFrom = box.children.length; box._files = files;
  replyTail(box, { chat, m, i, text, files, box, isLast: i === chat.messages.length - 1 });
  return box;
}
function replyTail(box, ctx) {
  addEach(box, replyParts, ctx);
  box.appendChild(actionsEl(actions.assistant, ctx));
  addEach(box, replyAfter, ctx);
}
export function messageEl(chat, m, i) { return m.role === 'user' ? questionEl(chat, m, i) : replyEl(chat, m, i); }
// Makes anew what stands under the text of message m at place i (a question's row of buttons; a reply's notes, its row
// of buttons and what follows the row), and keeps the rest: the files, the bubble, the steps and the text with its
// previews, Python boxes and pictures. false for a box that has no such part to make anew (a reply that is still being
// written, a message shown as its plain text): that one is drawn whole instead.
export function refreshTail(box, chat, m, i) {
  if (!box || typeof box._tailFrom !== 'number') return false;
  while (box.children.length > box._tailFrom) box.lastElementChild.remove();
  const user = m.role === 'user', ctx = { chat, m, i, text: user ? ownText(m) : answerOf(m), files: user ? [] : box._files || [], box, isLast: i === chat.messages.length - 1 };
  if (user) box.appendChild(actionsEl(actions.user, ctx)); else replyTail(box, ctx);
  return true;
}
// What the row under the last reply offers waits for the replies that are being written, also in another chat (Edit reply,
// ui/message-parts.js editReplyButton): once such a reply ended elsewhere, the row of the last reply of the chat shown is
// made anew. The thread keeps that reply as it is (nothing of it changed), so it is not made anew by the drawing itself.
// A button of that row that had the focus has it again.
on('reply-done', id => {
  const c = current(), th = $('thread');
  if (!c || c.id === id || !th || th.dataset.chat !== c.id) return;
  const i = c.messages.length - 1, m = c.messages[i], box = th.children[i];
  if (!m || m.role !== 'assistant' || m.pending || !box || !box.classList.contains('msg-assistant')) return;
  const a = document.activeElement, label = a && box.contains(a) && a.closest('.msg-actions') ? a.getAttribute('aria-label') : null;
  if (!refreshTail(box, c, m, i) || !label) return;
  const again = [...box.querySelectorAll('.msg-actions button')].find(b => b.getAttribute('aria-label') === label);
  if (again) again.focus({ preventScroll: true });
});
