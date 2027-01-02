// The canvas: a document or code next to the chat, edited together.
import { I } from '../core/icons.js';
import { $, el, isSmall } from '../core/dom.js';
import { app } from '../core/app.js';
import { ready, S } from '../core/settings.js';
import { current } from '../core/chats.js';
import { changes, lineDiff } from '../core/line-diff.js';
import { saveChats } from '../core/save.js';
import { toast } from '../ui/toast.js';
import { openMenu } from '../ui/menu.js';
import { askStream, explain, withoutRetry } from '../chat/api.js';
import { copyText, saveAs, saveFile, slug } from '../files/save.js';
import { renderProse } from '../ui/markdown.js';
import { actButton } from '../ui/message.js';
import { markSeen, MASK_HINT, maskMessages, maskOn, maskText, noteSent, readAll, readForNames, unmaskText } from './mask.js';
import { addSpend } from './costs.js';
import { visualCard } from './visuals.js';
import { openKeyFor } from '../ui/settings.js';
import { enterSends } from '../ui/composer.js';

let canvasView = 'edit';
// Whether code that draws a picture (previewKind) shows it under the code: for this page, as canvasView is; off at first.
let previewOn = false;
// The chats whose canvas Sleutel is rewriting now, by id: each chat its own, so that another chat can be used meanwhile.
// Each with its rewrite: stop, the Stop of its request; text, what came so far, as the canvas would take it; sel and full,
// the selected part it rewrites (or null) of the text it was asked on; code, whether that is code; said, whether the line
// that says it is being rewritten was said; origin, the canvas it was asked on (originOf); gone, that this canvas was
// replaced meanwhile, which stopped it. The canvas of the chat shows it from here, also when the chat is opened again.
const busy = new Map();
// A rewrite that did not end whole, by the id of its chat: it never takes the place of the canvas, which says so and
// waits with what came until it is kept or discarded (Keep what came, Discard). kind: 'stopped', 'cut' (the length
// limit), 'refused' (the service ended it) or 'broke'; line: what the canvas says of it; text: what came; sel, at, count,
// full: the selected part, the version shown and the count of versions when it was asked, and the text it was asked on;
// why: the change asked for; title: the title of the canvas then, which was read for names with it; origin: the canvas
// it was asked on (originOf); seen: whether all that went out under the mask was read for names (markSeen). It lives in
// this page only, not saved and not synced: gone with a reload, a lock, the chat, its canvas replaced, or the next change
// asked in the chat.
const held = new Map();
// The lines the last rewrite that landed in a chat changed, by the id of the chat: marked above the text while the
// version it made is the one shown, with Keep (the marks go) and Undo. at, text: the time and the text of that version;
// before, vi: a copy of the versions and the index of the one shown just before it landed; from: the text it was asked
// on; why: its note; n: its number, for the look of the canvas (lookOf); diff: the lines from from to text, worked out
// once. It lives in this page only, as what is held does: gone with a reload, a lock, the chat, a canvas that no longer
// holds that version, the next rewrite that lands in the chat, and typing that saves a version (canvasFlush).
const marks = new Map();
let markNo = 0;
const isMarked = (v, m) => !!v && v.at === m.at && v.text === m.text;
const holdsMark = (cv, m) => !!cv && cv.versions.some(v => isMarked(v, m));
// The mark of a chat while the version it made is the one its canvas shows.
const markShown = (id, cv) => { const m = marks.get(id); return m && isMarked(cv.versions[cv.vi], m) ? m : null; };
// A chat by its id, as it is now: news from the server puts a new copy of a chat in the place of the one that was drawn.
const chatById = id => app.chats.find(c => c.id === id);
// Which canvas a chat holds: the time of its first version, which a new canvas sets (newCanvas, here or on another device)
// and which versions added, given way to or cut off keep. A rewrite lands only in the canvas it was asked on.
const originOf = cv => (cv && cv.versions && cv.versions[0] && cv.versions[0].at) || 0;
const versions = n => `${n} version${n === 1 ? '' : 's'}`;
const viewOf = cv => cv.kind === 'doc' && cv.versions[cv.vi].text ? 'view' : 'edit';

// The kind of file code is: the extension of its file, which is the same for the names of one language (javascript and
// js both give .js), or else the language its block named.
const extOf = file => ((file || '').match(/\.([A-Za-z0-9]+)$/) || [])[1]?.toLowerCase() || '';
const codeKind = x => extOf(x.file) || (x.lang || '').toLowerCase();
// The picture code in the canvas draws, by the rule of a block in a reply (features/visuals.js): 'mermaid', 'svg' or
// 'html' by its language or its file, an XML file that is an SVG by its text; '' for other code and for a document.
function previewKind(cv) {
  if (!cv || cv.kind !== 'code') return '';
  const lang = (cv.lang || '').toLowerCase(), ext = extOf(cv.file), text = cv.versions[cv.vi].text || '';
  if (lang === 'mermaid' || ext === 'mmd') return 'mermaid';
  if (lang === 'svg' || ext === 'svg' || (lang === 'xml' && /^\s*<svg[\s>]/i.test(text))) return 'svg';
  return lang === 'html' || ext === 'html' || ext === 'htm' ? 'html' : '';
}
// Opens a text in the canvas of this chat (what: title, kind, lang, text, file). A canvas that holds work, more than the
// version it started with, is not replaced just like that: a menu at the button that was used (at) asks what to do. Add
// the text as a new version (when both are documents, or both code of the same kind of file: the canvas keeps its name,
// its language and its file), show the canvas as it is, or replace it. The same text as the canvas shows only shows the
// canvas again.
export function openCanvas(chat, what, at) {
  if (!chat) { toast('Start a chat first'); return; }
  canvasFlush();
  const c = chatById(chat.id) || chat, cv = c.canvas, text = what.text || '';
  if (cv && cv.versions[cv.vi].text === text) { showCanvas(c); return; }
  if (!cv || cv.versions.length < 2) { newCanvas(c, what); return; }
  if (!at) { showCanvas(c); return; }
  const n = cv.versions.length, kind = what.kind === 'code' ? 'code' : 'doc', same = cv.kind === kind && (kind === 'doc' || codeKind(cv) === codeKind(what));
  // The chat as it is when a line is picked.
  const then = fn => () => { const x = chatById(c.id); if (x && x.canvas) fn(x); };
  // What the canvas holds stands above the lines as the text of the menu, which a screen reader says as the menu opens.
  openMenu(at, [
    ...same ? [{ label: 'Add as a new version', icon: I.plus, run: then(x => { addVersion(x, text, 'From the reply'); showCanvas(x); }) }] : [],
    { label: 'Show the canvas', icon: I.canvasIco, run: then(showCanvas) },
    { label: 'Replace the canvas', sub: `Its ${versions(n)} are removed`, icon: I.retry, danger: true, run: then(x => newCanvas(x, what)) },
  ], { intro: `The canvas holds “${cv.title}” (${versions(n)})` });
}
function newCanvas(chat, { title, kind, lang, text, file }) {
  marks.delete(chat.id);
  chat.canvas = { title: title || 'Untitled', kind: kind === 'code' ? 'code' : 'doc', lang: lang || '', file: file || '', open: true, vi: 0, versions: [{ text: text || '', at: Date.now(), note: 'Start' }] };
  canvasView = viewOf(chat.canvas);
  saveChats(); paintCanvas();
}
function showCanvas(chat) { chat.canvas.open = true; canvasView = viewOf(chat.canvas); saveChats(); paintCanvas(); }
// The / command: the canvas of the open chat comes back, or an empty one opens when the chat has none.
export const canvasCommand = { name: 'canvas', note: 'open the canvas', run: ({ chat }) => { if (chat && chat.canvas) { chat.canvas.open = true; saveChats(); paintCanvas(); } else openCanvas(chat, { title: 'Untitled', kind: 'doc', text: '' }); } };
// The Canvas button above the conversation does what /canvas does, while the open chat has a canvas that is out of
// view. It is wired once, when this module loads (the page is there by then); paintCanvas says what it shows and when.
// It gives the focus to the canvas, and Close the canvas gives it back to the button.
const canvasBtn = $('canvasBtn');
canvasBtn.addEventListener('click', () => {
  canvasCommand.run({ chat: current() });
  const box = $('canvas'), to = (!isSmall() && box.querySelector('#cvText')) || [...box.querySelectorAll('.cv-head button')].find(b => !b.disabled);
  if (to) to.focus();
});
function paintButton(cv) {
  canvasBtn.hidden = !cv || cv.open;
  if (canvasBtn.hidden) return;
  canvasBtn.innerHTML = I.canvasIco + '<span>Canvas</span>';
  canvasBtn.title = `Show the canvas: ${cv.title}, ${versions(cv.versions.length)}`;
}
// For the list of block kinds that main.js gives to ui/markdown.js: a finished block in a message gets a button that
// opens it in the canvas. A document opens as text to read, code as code; a sheet has no place in the canvas.
// Both have the tip that a narrow conversation needs, where it shows only their icon (index.html).
export const canvasBlock = {
  wants: b => b.final && !!b.ctx && b.doc !== 'xlsx',
  buttons: b => [b.doc
    ? { label: 'Canvas', icon: I.canvasIco, title: 'Open in the canvas to edit with Sleutel',
      run: at => openCanvas(b.ctx.chat, { title: b.file.split('/').pop(), kind: 'doc', text: b.raw, file: b.file }, at) }
    : { label: 'Canvas', icon: I.canvasIco, title: 'Open in the canvas to edit with Sleutel',
      run: at => openCanvas(b.ctx.chat, { title: b.file.split('/').pop(), kind: /^(markdown|md|text|txt|plain)$/i.test(b.lang || '') || /\.(md|txt)$/i.test(b.file) ? 'doc' : 'code', lang: b.lang, text: b.raw, file: b.file }, at) }],
  extend() {},
};
// For the row under a reply (a list that main.js gives to ui/message.js): the whole reply in the canvas, with the
// values that the privacy mask hid put back.
export const canvasButton = ({ chat, text }) => text && actButton({ icon: I.canvasIco, title: 'Open in canvas', label: 'Open in canvas',
  run: at => openCanvas(chat, { title: chat.title, kind: 'doc', text: unmaskText(chat, text) }, at) });
export function canvasNote(chat) {
  canvasFlush();
  const cv = chat.canvas, t = cv.versions[cv.vi].text;
  return `The user has "${cv.title}" open in a canvas next to the chat (${cv.kind === 'code' ? 'code' + (cv.lang ? ', ' + cv.lang : '') : 'document'}). Its current text:\n<canvas>\n${t.slice(0, 60000)}\n</canvas>\nWhen the user asks to change it, the app's canvas editor applies changes; in the chat, answer questions about it or suggest changes.`;
}
// What of the canvas goes out with a message or with a change: its title and its text. Under the privacy mask the local
// model reads it for names first, once for each version (chat/send.js, canvasAsk).
export const canvasWords = chat => { canvasFlush(); const cv = chat.canvas; return [cv.title, cv.versions[cv.vi].text]; };
// A new version at the end, which is shown; the first version and the last 59 are kept.
function addVersion(chat, text, note) {
  const cv = chat.canvas;
  cv.versions.push({ text, at: Date.now(), note }); if (cv.versions.length > 60) cv.versions.splice(1, cv.versions.length - 60);
  cv.vi = cv.versions.length - 1; chat.updatedAt = Date.now(); saveChats();
}
// A change of the version that is shown: the versions after it give way to the new one.
function canvasSave(chat, text, note) {
  const cv = chat && chat.canvas; if (!cv || cv.versions[cv.vi].text === text) return;
  cv.versions = cv.versions.slice(0, cv.vi + 1); addVersion(chat, text, note);
}
// Typing in the canvas is saved when it pauses (0.7 s): as a version of its own ('Your edit'), or into the last version
// while that is the edit still being typed in this box. typing: the box typed in and not saved yet, the id of its chat
// (another chat may be open by the time it is saved, and the chat may have come anew from the server), and the timer that
// saves it. The box knows the version it edits by its time (ta._at), which a copy of the chat from the server keeps.
let typing = null;
// Saves now what was typed and not saved yet: before the canvas is drawn again, and before anything uses its text. The
// canvas on screen then shows the new count of versions, and its box stays as it is, with the cursor in it. A last version
// that is another edit (typed on another device, and come with the news of the server meanwhile) is kept: what was typed
// here comes after it. Typing that saved a version keeps the change of the last rewrite: its marks go, and their panel
// leaves the page here, as typing draws no canvas.
function canvasFlush() {
  if (!typing) return;
  const { chatId, ta, timer } = typing, c = chatById(chatId); typing = null; clearTimeout(timer);
  if (!c || !c.canvas) return;
  const cv = c.canvas, cur = cv.versions[cv.vi], same = cv.vi === cv.versions.length - 1 && cur.note === 'Your edit' && cur.at === ta._at;
  if (!same) canvasSave(c, ta.value, 'Your edit');
  else if (cur.text !== ta.value) { cv.versions[cv.vi] = { text: ta.value, at: Date.now(), note: 'Your edit' }; saveChats(); }
  if (cv.versions[cv.vi] !== cur && marks.delete(chatId)) {
    const body = ta.closest('.cv-body'), pane = body && body.querySelector(':scope > .cv-review');
    if (pane) {
      if (pane.contains(document.activeElement)) ta.focus({ preventScroll: true });
      pane.remove(); body.classList.remove('has-review');
    }
  }
  ta._at = cv.versions[cv.vi].at;
  if (ta.isConnected && ta._shown) ta._shown();
}
// What the canvas shows, as text: when it is the same, the canvas is not drawn again, so what is in its boxes, the
// cursor, the focus and the scroll stay as they are (a reply in another chat, news from the server). Its look is all of
// that but the version shown; whether the lines a rewrite changed are marked, and which rewrite, is part of it, and so
// is the picture its code draws and whether it is shown.
let shown = '';
const lookOf = (id, cv) => { const pk = previewKind(cv); return [id, cv.kind, cv.title, canvasView, busy.has(id), held.has(id), (markShown(id, cv) || {}).n || 0, pk && previewOn ? pk + '+' : pk].join('\u0001'); };
const sigOf = (id, cv) => { const v = cv.versions[cv.vi]; return [lookOf(id, cv), cv.vi, cv.versions.length, v.note, v.text].join('\u0001'); };
// When the canvas is drawn again, what its boxes hold must not be lost: the cursor and the scroll in its text, the
// change request being typed (for the same chat), and the control that had the focus.
function keepOf(box, id) {
  const f = document.activeElement, t = box.querySelector('#cvText'), q = box.querySelector('.cv-foot textarea');
  const mine = n => !!n && n.dataset.chat === id, at = n => [n.selectionStart, n.selectionEnd, n.selectionDirection];
  const text = mine(t) ? { focus: f === t, sel: at(t), top: t.scrollTop } : null;
  const ask = mine(q) ? { focus: f === q, value: q.value, sel: at(q) } : null;
  const ours = box.contains(f) && mine(box.querySelector('.cv-head'));
  const key = ours && f.dataset.key ? f.dataset.key : '', kept = ours && f.dataset.held ? f.dataset.held : '';
  const rev = ours && f.dataset.review ? f.dataset.review : '', go = ours && f === box.querySelector('.cv-foot button');
  // The marked lines of the same rewrite keep where they were scrolled to.
  const lines = mine(box.querySelector('.cv-head')) && box.querySelector('.cv-review .cv-lines'), seen = lines ? [lines.dataset.n, lines.scrollTop] : null;
  const card = cardState(box), same = mine(box.querySelector('.cv-head'));
  return () => {
    const t2 = box.querySelector('#cvText'), q2 = box.querySelector('.cv-foot textarea');
    if (text && t2) { t2.scrollTop = text.top; if (text.focus) { t2.focus({ preventScroll: true }); t2.setSelectionRange(...text.sel); } }
    if (ask && q2) { q2.value = ask.value; if (ask.focus) { q2.focus({ preventScroll: true }); q2.setSelectionRange(...ask.sel); } }
    const l2 = seen && box.querySelector('.cv-review .cv-lines'); if (l2 && l2.dataset.n === seen[0]) l2.scrollTop = seen[1];
    // A version button at the end of the versions is off: the focus goes to the other one.
    const k = key && box.querySelector(`.cv-head [data-key="${key}"]`), other = { prev: 'next', next: 'prev' }[key];
    const to = k && !k.disabled ? k : other ? box.querySelector(`.cv-head [data-key="${other}"]:not(:disabled)`) : null;
    if (to) to.focus({ preventScroll: true });
    // Keep what came or Discard, Keep or Undo of the marked lines, and the button of the change request (Apply change,
    // or Stop while it is rewritten).
    const h = kept && box.querySelector(`.cv-held [data-held="${kept}"]`), r = rev && box.querySelector(`.cv-review [data-review="${rev}"]`);
    const g = go && box.querySelector('.cv-foot button');
    if (h || r || g) (h || r || g).focus({ preventScroll: true });
    // The preview of the same canvas keeps its Full screen and the focus on its buttons; another lets go of the page.
    cardBack(box, card, same);
  };
}
// What the preview of a canvas on screen has: whether it is at Full screen, and the name of its button that has the
// focus. A card drawn in its place (the canvas drawn again, the box typed in paused) takes both over (cardBack, with
// carry); without one, or for another canvas, Full screen lets go of the page.
const cardIn = n => n && n.querySelector('.cv-preview .vis');
function cardState(n) {
  const c = cardIn(n), f = document.activeElement, b = c && c.contains(f) && f.closest('button');
  return c ? { max: c.classList.contains('is-max'), tool: b ? b.textContent : '' } : null;
}
function cardBack(n, was, carry) {
  if (!was) return;
  const c = cardIn(n), named = t => c && [...c.querySelectorAll('.code-tools button')].find(b => b.textContent === t);
  if (!c || !carry) { if (was.max) document.body.style.overflow = ''; return; }
  if (was.max && !c.classList.contains('is-max') && named('Full screen')) named('Full screen').click();
  const to = was.tool && (named(was.tool) || c.querySelector('.code-tools button'));
  if (to) to.focus({ preventScroll: true });
}
export function paintCanvas() {
  canvasFlush();
  // What was held for a chat, or its canvas, that is gone goes too: a lock empties the chats without a word; a canvas
  // replaced (here, or on another device) is not the one it was asked on. A rewrite of a canvas that was replaced has no
  // place to land: it stops, quietly, and its pane goes. A chat that is gone keeps its rewrite (a lock gives it back).
  for (const [k, h] of [...held]) { const x = chatById(k); if (!x || originOf(x.canvas) !== h.origin) held.delete(k); }
  for (const [k, j] of [...busy]) { const x = chatById(k); if (x && originOf(x.canvas) !== j.origin) { j.gone = true; busy.delete(k); j.stop.abort(); } }
  // The marks of a rewrite go with its chat, and when its canvas no longer holds the version it made (another canvas,
  // or a copy from another device without it).
  for (const [k, m] of [...marks]) { const x = chatById(k); if (!x || !holdsMark(x.canvas, m)) marks.delete(k); }
  const box = $('canvas'), c = current(), cv = c && c.canvas;
  paintButton(cv);
  if (!cv || !cv.open) { cardBack(box, cardState(box), false); box.hidden = true; box.textContent = ''; shown = ''; return; }
  const id = c.id, sig = sigOf(id, cv), look = lookOf(id, cv);
  if (!box.hidden && sig === shown) return;
  const keep = keepOf(box, id), now = () => { const x = chatById(id); return x && x.canvas ? x : null; };
  // What a button does is done to the canvas of this chat as it is when the button is used, after the typing is saved.
  const live = () => { canvasFlush(); const x = now(); return x && { chat: x, cv: x.canvas, text: x.canvas.versions[x.canvas.vi].text }; };
  box.hidden = false; box.textContent = ''; shown = sig;
  const v = cv.versions[cv.vi];
  const head = el('div', 'cv-head'), t = el('span', 'cv-title'); t.textContent = cv.title; t.title = cv.title; head.dataset.chat = id;
  const btn = (key, label, icon, fn, title) => {
    const b = el('button', 'code-copy', icon + (label ? `<span>${label}</span>` : '')); b.type = 'button'; b.dataset.key = key;
    if (title) { b.title = title; b.setAttribute('aria-label', title); }
    b.addEventListener('click', () => fn(b)); head.appendChild(b); return b;
  };
  head.appendChild(t);
  const ver = el('span', 'ver'), a = el('button', '', I.left), bb = el('button', '', I.right), n = el('span');
  a.type = bb.type = 'button'; a.dataset.key = 'prev'; bb.dataset.key = 'next';
  a.setAttribute('aria-label', 'Previous version'); bb.setAttribute('aria-label', 'Next version'); a.title = 'Previous version'; bb.title = 'Next version';
  // The count of versions, also after typing was saved, which does not draw the canvas again. Only the count: when the
  // look changed meanwhile (Sleutel is no longer rewriting it, a copy from the server has another title), the canvas is
  // drawn again the next time, with the cursor where it is.
  const count = () => {
    const x = now(); if (!x) return; const xv = x.canvas;
    n.textContent = `${xv.vi + 1}/${xv.versions.length}`; n.title = xv.versions[xv.vi].note || '';
    a.disabled = xv.vi === 0; bb.disabled = xv.vi === xv.versions.length - 1;
    shown = lookOf(id, xv) === look ? sigOf(id, xv) : '';
  };
  const step = d => { const l = live(); if (!l) return; l.cv.vi = Math.max(0, Math.min(l.cv.versions.length - 1, l.cv.vi + d)); saveChats(); paintCanvas(); };
  a.addEventListener('click', () => step(-1)); bb.addEventListener('click', () => step(1));
  ver.append(a, n, bb); head.appendChild(ver); count();
  if (cv.kind === 'doc') {
    const label = canvasView === 'view' ? 'Edit' : 'Preview';
    const flip = () => { canvasFlush(); canvasView = canvasView === 'view' ? 'edit' : 'view'; paintCanvas(); };
    btn('view', label, canvasView === 'view' ? I.pen : I.doc, flip, label);
  }
  // Code that draws a picture shows it under the code with Preview, a switch that keeps its name.
  const pk = previewKind(cv), split = !!pk && previewOn;
  if (pk) btn('preview', 'Preview', I.image, () => { canvasFlush(); previewOn = !previewOn; paintCanvas(); }, 'Preview').setAttribute('aria-pressed', String(split));
  btn('copy', '', I.copy, b => { const l = live(); if (l) copyText(l.text, b); }, 'Copy');
  btn('download', '', I.down, () => {
    const l = live(); if (!l) return; const { cv: lv, text } = l;
    if (lv.kind === 'code') { const name = lv.file || lv.title || 'code.txt'; saveFile(name.split('/').pop(), text); toast('Downloaded'); return; }
    openMenu(box.querySelector('.cv-head'), [
      { label: 'Word document', sub: '.docx', icon: I.doc, run: () => saveAs('docx', slug(lv.title), text, lv.title) },
      { label: 'PDF', sub: '.pdf', icon: I.doc, run: () => saveAs('pdf', slug(lv.title), text, lv.title) },
      { label: 'Markdown', sub: '.md', icon: I.down, run: () => {
        saveFile(slug(lv.title) + '.md', text, 'text/markdown;charset=utf-8'); toast('Downloaded');
      } },
    ], { alignRight: true });
  }, 'Download');
  btn('close', '', I.x, () => {
    const l = live(), back = box.contains(document.activeElement);
    if (l) { l.cv.open = false; saveChats(); }
    paintCanvas();
    if (back && !canvasBtn.hidden) canvasBtn.focus();
  }, 'Close the canvas');
  const body = el('div', 'cv-body' + (split ? ' cv-split' : ''));
  // With the preview the box of the code is in a box of its own, above the preview: a rewrite on its way lies over that
  // one only, and the Code button of the preview folds it away.
  let code = null;
  if (cv.kind === 'doc' && canvasView === 'view') { const vw = el('div', 'cv-view prose'); renderProse(vw, v.text, true); body.appendChild(vw); }
  else {
    const ta = el('textarea', 'cv-text' + (cv.kind === 'code' ? ' is-code' : '')); ta.value = v.text; ta.spellcheck = cv.kind !== 'code'; ta.setAttribute('aria-label', 'Canvas text'); ta.id = 'cvText';
    ta.dataset.chat = id; ta._shown = count; ta._at = v.at;
    ta.addEventListener('input', () => {
      if (typing && typing.ta !== ta) canvasFlush();
      if (typing) clearTimeout(typing.timer);
      typing = { chatId: id, ta, timer: setTimeout(canvasFlush, 700) };
    });
    // In code Tab indents. The keyboard can leave the box all the same: Esc lets go of it, so that the next Tab moves on
    // as everywhere else (a key in between, other than Shift, Ctrl, Alt or Meta alone, or a click or a tap in the box takes
    // that back), and Shift+Tab never types. The note under the canvas says so, and a screen reader says it as the focus
    // enters the box.
    if (cv.kind === 'code') {
      let letGo = false;
      for (const back of ['focus', 'pointerdown']) ta.addEventListener(back, () => { letGo = false; });
      ta.addEventListener('keydown', e => {
        if (e.isComposing || ['Shift', 'Control', 'Alt', 'Meta'].includes(e.key)) return;
        if (e.key === 'Escape') { letGo = true; return; }
        if (e.key !== 'Tab') { letGo = false; return; }
        if (letGo || e.shiftKey || e.altKey || e.ctrlKey || e.metaKey) return;
        e.preventDefault(); ta.setRangeText('  ', ta.selectionStart, ta.selectionEnd, 'end'); ta.dispatchEvent(new Event('input'));
      });
      ta.setAttribute('aria-describedby', 'cvNote');
    }
    if (split) { code = el('div', 'cv-code'); code.appendChild(ta); body.append(code, previewPane(id, cv, pk, code, ta)); }
    else body.appendChild(ta);
  }
  // A rewrite that did not end whole stands above the text, and above the lines the last rewrite changed while its
  // version is shown; one on its way lies over them, as it is written.
  const job = busy.get(id), kept = held.get(id), mark = markShown(id, cv);
  if (mark) { body.classList.add('has-review'); body.prepend(reviewPane(id, mark, cv.kind === 'code')); }
  if (kept) { body.classList.add('has-held'); body.prepend(heldPane(id, kept, cv.kind === 'code')); }
  if (job) (code || body).appendChild(livePane(job));
  // While Sleutel rewrites the canvas the button of the change request is its Stop, and Enter starts nothing.
  const stopping = !!job, name = stopping ? 'Stop the change' : 'Apply change';
  const foot = el('div', 'cv-foot'), ask = el('textarea'), go = el('button', 'send', stopping ? I.stop : I.up); ask.rows = 1; ask.placeholder = 'Ask Sleutel to change this…'; ask.setAttribute('aria-label', 'Change request'); go.setAttribute('aria-label', name); go.title = name;
  ask.dataset.chat = id;
  const send = () => { const q = ask.value.trim(); if (q) canvasAsk(q, ask); };
  // Enter does what it does in the message box on this device (ui/composer.js enterSends); Ctrl+Enter always asks.
  ask.addEventListener('keydown', e => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing && (enterSends() || e.ctrlKey || e.metaKey)) { e.preventDefault(); if (!busy.has(id)) send(); } });
  go.addEventListener('click', () => { const j = busy.get(id); if (j) j.stop.abort(); else send(); }); foot.append(ask, go);
  const note = el('div', 'cv-note'); note.id = 'cvNote';
  note.textContent = 'Changes are saved as versions. Select text to change only that part. The chat knows what is in the canvas.' + (cv.kind === 'code' ? ' Tab indents; press Esc, then Tab, to move on.' : '');
  box.append(head, body, foot, note);
  const pre = job && body.querySelector('.cv-live pre'); if (pre) fillLive(pre, job);
  keep();
}
// The picture the code draws, under it, as a block of a reply draws it (features/visuals.js visualCard, which loads only
// what a preview in a reply may): wrap is the box of the code, which its Code button folds away and back. It follows the
// box 0.8 s after the typing pauses, without saving anything; the canvas draws it anew when the version shown changes;
// while Sleutel rewrites the canvas it stays as it was. Its key says which text of which chat it shows: Run scripts holds
// for that very text in this chat for the session, and any other text starts still again, as a new block of a reply
// does. A key that starts with 'canvas' is never that of a block in a reply, which starts with the id of its chat.
const PREVIEW_NAME = { html: 'page.html', svg: 'drawing.svg', mermaid: 'diagram.mmd' };
function previewPane(id, cv, kind, wrap, ta) {
  const pane = el('div', 'cv-preview'), name = (cv.file || '').split('/').pop() || PREVIEW_NAME[kind];
  let text = null, timer = 0;
  const draw = () => {
    const was = cardState(pane);
    text = ta.value;
    pane.replaceChildren(visualCard(text, kind, name, wrap, { key: 'canvas\n' + id + '\n' + kind + '\n' + text }));
    cardBack(pane, was, true);
  };
  draw();
  ta.addEventListener('input', () => {
    clearTimeout(timer);
    timer = setTimeout(() => { if (pane.isConnected && !busy.has(id) && ta.value !== text) draw(); }, 800);
  });
  return pane;
}
// The pane of a rewrite on its way, over the text box (which stays usable under it: the keyboard goes back into the box
// from the change request): a line that says so, and the text as it comes. A live region is read when its text changes,
// so its words go in a frame after it is in the page, once for each rewrite. The pane takes no focus of its own.
const WRITING = 'Sleutel is rewriting…';
function livePane(job) {
  const pane = el('div', 'cv-busy cv-live'), line = el('div', 'cv-live-head'), state = el('span'), pre = el('pre', job.code ? 'is-code' : '');
  line.innerHTML = '<span class="live-dot"></span>'; state.setAttribute('role', 'status'); line.appendChild(state);
  // The text is busy while it comes in; the line that says so is not, so that it is read.
  pre.setAttribute('aria-busy', 'true');
  pane.append(line, pre);
  if (job.said) state.textContent = WRITING;
  else requestAnimationFrame(() => { if (state.isConnected) { state.textContent = WRITING; job.said = true; } });
  return pane;
}
// The text of a rewrite in its pane: for a selected part the text around it, with the new part marked. It follows the end
// of what is new while the person has not scrolled it up (to within 40 px of where it was put).
function fillLive(pre, job) {
  const follow = pre._to == null || pre.scrollTop >= pre._to - 40;
  if (job.sel) { const mark = el('mark', 'cv-new'); mark.textContent = job.text; pre.replaceChildren(job.full.slice(0, job.sel[0]), mark, job.full.slice(job.sel[1])); }
  else pre.textContent = job.text;
  if (!follow || !pre.isConnected) return;
  const mark = pre.querySelector('mark');
  pre.scrollTop = mark ? mark.offsetTop + mark.offsetHeight - pre.clientHeight + 8 : pre.scrollHeight;
  pre._to = pre.scrollTop;
}
// The pane on screen follows its rewrite at most once a frame, and only while the canvas on screen is that of its chat.
let framed = 0;
function drawLive() {
  if (framed) return;
  framed = requestAnimationFrame(() => {
    framed = 0;
    const box = $('canvas'), head = box.querySelector('.cv-head'), job = head && busy.get(head.dataset.chat), pre = box.querySelector('.cv-live pre');
    if (job && pre) fillLive(pre, job);
  });
}
// The pane of a rewrite that did not end whole, at the top of the canvas, above the text: what the canvas says of it (read
// once, as the line of a rewrite on its way is), what came, and Keep what came (described by that line) and Discard.
function heldPane(id, h, code) {
  const pane = el('div', 'cv-held'), line = el('p', 'cv-held-line'), came = el('pre', code ? 'is-code' : ''), row = el('div', 'cv-held-do');
  line.id = 'cvHeld'; line.setAttribute('role', 'status'); came.textContent = h.text;
  const button = (cls, label, what, run) => { const b = el('button', cls); b.type = 'button'; b.textContent = label; b.dataset.held = what; b.addEventListener('click', run); row.appendChild(b); return b; };
  button('btn btn-small btn-primary', 'Keep what came', 'keep', () => keepHeld(id)).setAttribute('aria-describedby', 'cvHeld');
  button('btn btn-small', 'Discard', 'discard', () => dropHeld(id));
  pane.append(line, came, row);
  if (h.said) line.textContent = h.line;
  else requestAnimationFrame(() => { if (line.isConnected) { line.textContent = h.line; h.said = true; } });
  return pane;
}
// Keep what came: it becomes a version, as a whole rewrite does, noted as stopped or cut off. Discard lets go of it. Both
// draw the canvas again, with the focus in its change request.
function keepHeld(id) {
  canvasFlush();
  const h = held.get(id), to = chatById(id); held.delete(id);
  if (h && to && to.canvas && originOf(to.canvas) === h.origin) {
    const m = land(to, h, h.sel ? h.full.slice(0, h.sel[0]) + h.text + h.full.slice(h.sel[1]) : h.text, `${h.why} (${h.kind === 'stopped' ? 'stopped' : 'cut off'})`);
    toast(landed(id, m, ''));
  }
  paintCanvas(); focusIn(id, false);
}
function dropHeld(id) { held.delete(id); paintCanvas(); focusIn(id, false); }
// What the marks of a rewrite say: how many lines it added and removed.
const diffOf = m => m.diff || (m.diff = lineDiff(m.from, m.text));
const summaryOf = m => {
  const { added, removed } = changes(diffOf(m));
  return added || removed ? `${added} line${added === 1 ? '' : 's'} added, ${removed} removed` : 'No line changed';
};
// The lines a rewrite changed, at the top of the canvas, above the text, which stays usable under it: how many, Keep
// and Undo (described by that line), and the lines themselves with one line around each run of changes and, between two
// runs, how many lines did not change. A screen reader hears what each line is; on screen a bar and a sign say it.
function reviewPane(id, m, code) {
  const pane = el('section', 'cv-review'), head = el('div', 'cv-review-head'), line = el('p', 'cv-review-line'), row = el('div', 'cv-review-do');
  const lines = el('div', 'cv-lines' + (code ? ' is-code' : ''));
  pane.setAttribute('aria-label', 'Changes Sleutel made');
  line.id = 'cvReviewLine'; line.textContent = summaryOf(m); lines.dataset.n = String(m.n);
  const button = (cls, label, what, run) => {
    const b = el('button', cls); b.type = 'button'; b.textContent = label; b.dataset.review = what;
    b.setAttribute('aria-describedby', 'cvReviewLine'); b.addEventListener('click', run); row.appendChild(b);
  };
  button('btn btn-small btn-primary', 'Keep', 'keep', () => keepMark(id));
  button('btn btn-small', 'Undo', 'undo', () => undoMark(id));
  head.append(line, row);
  const hidden = t => { const s = el('span', 'cv-sr'); s.textContent = t; return s; };
  const d = diffOf(m), near = i => (d[i - 1] && d[i - 1].kind !== 'same') || (d[i + 1] && d[i + 1].kind !== 'same');
  let skipped = 0, any = false;
  d.forEach((x, i) => {
    if (x.kind === 'same' && !near(i)) { skipped++; return; }
    if (skipped && any) {
      const gap = el('div', 'cv-gap', '<span aria-hidden="true">⋯ </span>');
      gap.append(`${skipped} unchanged line${skipped === 1 ? '' : 's'}`); lines.appendChild(gap);
    }
    skipped = 0; any = true;
    const n = el(x.kind === 'added' ? 'ins' : x.kind === 'removed' ? 'del' : 'div', 'cv-line');
    if (x.kind !== 'same') n.appendChild(hidden(x.kind === 'added' ? 'Added: ' : 'Removed: '));
    if (x.text) n.append(x.text); else { n.classList.add('is-blank'); n.appendChild(hidden('empty line')); }
    lines.appendChild(n);
  });
  pane.append(head, lines);
  return pane;
}
// Keep: the change stays and its marks go. Undo, on the chat as it is now: while the version the rewrite made is still
// the last and the one shown, the versions it took the place of come back, with the one shown then; the chat is newer
// so that the other devices take that. Else (typing or another device added or changed versions since) nothing is
// removed: the text it was asked on comes back as a new last version. Both draw the canvas again, with the focus in
// its change request.
function keepMark(id) { marks.delete(id); paintCanvas(); focusIn(id, false); }
function undoMark(id) {
  const m = marks.get(id); canvasFlush(); marks.delete(id);
  const x = chatById(id), cv = x && x.canvas;
  if (m && holdsMark(cv, m)) {
    const last = cv.versions.length - 1;
    if (cv.vi === last && isMarked(cv.versions[last], m)) {
      cv.versions = m.before.map(v => ({ ...v })); cv.vi = Math.max(0, Math.min(m.vi, cv.versions.length - 1));
      x.updatedAt = Date.now(); saveChats();
      toast('Undone: the canvas is as it was before the change.');
    } else {
      addVersion(x, m.from, `Undo: ${m.why}`);
      toast('The canvas changed since: the text from before the change is now its last version.');
    }
  }
  paintCanvas(); focusIn(id, false);
}
// The focus in the canvas of this chat, while it is the one on screen: on Keep what came when something is held and
// keep says so, else in the change request. Not when the focus went elsewhere meanwhile.
function focusIn(id, keep) {
  const box = $('canvas'), head = box.querySelector('.cv-head'), f = document.activeElement;
  if (!head || head.dataset.chat !== id || (f && f !== document.body && !box.contains(f))) return;
  const to = (keep && box.querySelector('.cv-held [data-held="keep"]')) || box.querySelector('.cv-foot textarea');
  if (to) to.focus({ preventScroll: true });
}
// What came of a rewrite, as the canvas takes it, so far or whole: the values the privacy mask hid put back, and the
// start of a placeholder that is not whole yet left out (as chat/send.js keptAs does); a code fence around all of it
// taken off, or, while no fence closed it yet, the line that opens one; and the <<< >>> that the request put around it.
// how: asked, the text it was asked on (the selected part, or the whole text); doc, whether the canvas is a document;
// part, whether the text is not whole (so far, or stopped, cut off or broken off): then what came of a marker in half
// goes as well, a fence that only began to open or to close, and half of the closing >>> after an opening <<<.
function cleaned(chat, raw, { asked = '', doc = false, part = false } = {}) {
  let t = unmaskText(chat, raw || '').replace(/⟦[A-Z]*-?\d*$/, '');
  // A fence is the text's own, not one put around it, in a document when it names a language that is not that of a
  // document (a block of code the document starts with), and when the text it was asked on starts with a fence as well,
  // unless what it holds starts with that very first line under another fence line (a wrapper around the whole text).
  const first = asked.split('\n')[0], own = /^```/.test(asked);
  const around = (open, inner = '') => (!own || (open.trim() !== first.trim() && inner.startsWith(first + '\n')))
    && (!doc || /^```(md|markdown|te?xt|plain)?$/i.test(open.trim()));
  const whole = t.match(/^(```[\w.-]*)\s*\n([\s\S]*?)\n```\s*$/), open = t.match(/^(```[\w.-]*)[ \t]*\n/);
  if (whole && around(whole[1], whole[2])) t = whole[2];
  else if (open && (!/\n```/.test(t) || own) && around(open[1], t.slice(open[0].length))) { t = t.slice(open[0].length); if (part) t = t.replace(/\n`{1,2}$/, ''); }
  else if (part && /^```[\w.-]*[ \t]*$/.test(t) && !own && around(t)) t = '';
  const echoed = /^<<</.test(t);
  t = t.replace(/^<<<\n?|\n?>>>$/g, '');
  return part && echoed ? t.replace(/\n>{1,2}$/, '') : t;
}
// The question of a rewrite, streamed (chat/api.js askStream). Under the privacy mask it is masked as an agent's question
// is (features/council.js askModel): what it holds is counted, the instructions are masked with the hint of the mask,
// and they are noted with the very request that goes (features/mask.js noteSent). What it took is counted
// (features/costs.js addSpend), also of a rewrite that was stopped or broke off once it took tokens. While it is on its
// way app.asking counts it: Lock when idle (ui/lock.js) waits for it, as a lock would drop an answer that is paid for.
async function rewriteAsk(chat, text, system, signal, onText) {
  const prov = S.provider, model = S.model, masked = maskOn(chat, prov);
  if (masked) maskText(chat, text);
  const sys = masked ? [maskText(chat, system), MASK_HINT].join('\n\n') : system;
  const spend = u => { if (u && (u.in || u.out)) { try { addSpend(prov, model, u); } catch {} } };
  app.asking++;
  try {
    const got = await askStream(prov, { model, system: sys, messages: [{ role: 'user', content: [{ type: 'text', text }] }],
      mask: part => { if (masked) noteSent(chat, sys); return maskMessages(chat, prov, part); }, room: 16000, signal }, onText);
    spend(got.usage);
    return got;
  } catch (e) { spend(e.usage); throw e; }
  finally { app.asking--; }
}
// A version that a rewrite makes lands in the canvas of its chat as it is now. The versions after the one it was asked on
// give way to it, as they do for typing, while that version is still the one shown and no version came meanwhile. When
// another version was looked at, or the canvas came anew from the server with other versions, none is removed: the new
// one goes after the last one. What the service wrote under the mask, while all that went out was read, holds no name
// the mask does not know: it is not read for names again (features/mask.js markSeen); not when no local model read. The
// title marked so is the one that was read with the request: one that came from another device meanwhile is read with
// the next message. A version it made is marked (marks), in the place of the marks of the rewrite before; it gives the
// mark, or null when it made no version (the text was already there).
function land(to, { at, count, full, seen, title }, next, why) {
  if (seen) markSeen(to, [title, next]);
  const now = to.canvas, before = now.versions.map(v => ({ ...v })), vi = now.vi, last = now.versions[now.versions.length - 1];
  if (now.vi === at && now.versions.length === count && now.versions[at].text === full) canvasSave(to, next, why);
  else if (now.versions[now.versions.length - 1].text !== next) addVersion(to, next, why);
  const made = now.versions[now.versions.length - 1];
  if (made === last) return null;
  const m = { at: made.at, text: made.text, before, vi, from: full, why, n: ++markNo };
  marks.set(to.id, m);
  return m;
}
// The toast of a rewrite that landed: what its marks say while they are there (typing that was waiting to be saved is
// saved after it, which keeps the change and lets them go), and the note of the privacy mask about the request.
function landed(id, m, note) {
  const said = note ? ` ${note[0].toUpperCase() + note.slice(1)}.` : '';
  return m && marks.get(id) === m ? `Canvas updated: ${summaryOf(m)}.${said} Keep or Undo it above the text.` : `Canvas updated${said ? '.' + said : ''}`;
}
// What the canvas says of a rewrite that did not end whole. A break in the words of explain() when the service said why
// (an HTTP status, an error event of the stream); a connection that dropped, a stream that ended early and one that went
// silent are a TypeError, with no answer of the service, of which explain() would say it could not be reached.
const ENDS = {
  stopped: 'Stopped. The canvas is as it was.',
  cut: 'The rewrite reached the length limit and was cut off. The canvas is as it was.',
  refused: 'The service ended the rewrite before it was done. The canvas is as it was.',
};
const brokeLine = e => {
  if (e.name === 'TypeError') return 'The rewrite broke off: the connection dropped or the service went silent. The canvas is as it was.';
  const said = explain(e, S.provider, 'canvas');
  return `The rewrite broke off. ${said}${/[.!?]$/.test(said) ? '' : '.'} The canvas is as it was.`;
};
// Sleutel rewrites the canvas of the open chat, or the selected part of it, in view: the text comes in over the canvas as
// it is written, and the canvas keeps its own text until the rewrite is whole; only then is it a new version. Stop (the
// button of the change request) ends it. A rewrite that was stopped, cut off at the length limit, refused or broke off
// never takes the place of the canvas: what came is held (held) until the person keeps or discards it; when nothing came
// a toast says what happened. The rewrite and what it held belong to the chat it was asked in, also when another chat is
// open by the time it ends or the chat came anew from the server meanwhile: every write looks the chat up again, and does
// nothing when it is gone or holds another canvas than the one it was asked on (paintCanvas stops it then). ask: the box
// of the request, emptied once the request is on its way. A change that ends with nothing put in the canvas and nothing
// held (an error before any text came, offline, a stop before any text, an answer cut off or refused with none) gives
// the request back to its box (askAgain), and its toast leaves out the Retry of a reply: the canvas has none.
async function canvasAsk(q, ask) {
  canvasFlush();
  const c = current(); if (!c || !c.canvas || busy.has(c.id)) return;
  if (!ready(S.provider)) { openKeyFor(S.provider); return; }
  const id = c.id, cv = c.canvas, at = cv.vi, count = cv.versions.length, ta = $('cvText'), full = cv.versions[at].text;
  const sel = ta && ta.dataset.chat === id && ta.selectionEnd > ta.selectionStart ? [ta.selectionStart, ta.selectionEnd] : null;
  const part = sel ? full.slice(sel[0], sel[1]) : '';
  if (ask) ask.value = '';
  held.delete(id);
  const origin = originOf(cv), title = cv.title, how = { asked: sel ? part : full, doc: cv.kind !== 'code' };
  const job = { stop: new AbortController(), text: '', sel, full, code: cv.kind === 'code', said: false, origin, gone: false };
  const signal = job.stop.signal, why = q.slice(0, 80), now = () => chatById(id) || c;
  // The chat as it is now, while it still holds the canvas this rewrite was asked on.
  const ours = () => { const x = chatById(id); return x && originOf(x.canvas) === origin ? x : null; };
  busy.set(id, job); paintCanvas();
  let masked = false, stopped = false, failed = '';
  const hold = (kind, line, text) => held.set(id, { kind, line, text, sel, at, count, full, why, title, origin, seen: masked && readAll(signal), said: false });
  try {
    const sys = `You edit a ${cv.kind === 'code' ? `code file${cv.lang ? ` (${cv.lang})` : ''}` : 'document written in Markdown'} for the user. Apply the user's instruction exactly and keep everything else the same.\nReply with ONLY the ${sel ? 'new version of the selected part' : 'complete new version of the whole text'}: no explanation, no greeting, no code fences around it.`;
    const msg = sel ? `Instruction: ${q}\n\nThe whole text, for context:\n<<<\n${full}\n>>>\n\nThe selected part to change:\n<<<\n${part}\n>>>` : `Instruction: ${q}\n\nThe text:\n<<<\n${full}\n>>>`;
    // Stop ends the reading for names too: it reads under the signal of this rewrite.
    masked = maskOn(c, S.provider);
    const note = masked ? await readForNames(c, signal, { texts: [q, ...canvasWords(c)] }) : '';
    const got = await rewriteAsk(c, msg, sys, signal, t => { job.text = cleaned(now(), t, { ...how, part: true }); drawLive(); });
    const out = cleaned(now(), got.text, { ...how, part: !!got.stop }), to = ours(); if (!to) return;
    // Cut off at the length limit, or refused: the canvas stays as it was.
    if (got.stop) { const kind = got.stop === 'max_tokens' ? 'cut' : 'refused'; if (out.trim()) hold(kind, ENDS[kind], out); else failed = ENDS[kind]; return; }
    if (!out.trim()) throw new Error('The model returned nothing.');
    const m = land(to, { at, count, full, title, seen: masked && readAll(signal) }, sel ? full.slice(0, sel[0]) + out + full.slice(sel[1]) : out, why);
    // Typing that waits to be saved comes after the rewrite, as paintCanvas below would save it, before the toast says
    // what is marked.
    canvasFlush();
    toast(landed(id, m, note));
  } catch (e) {
    stopped = signal.aborted;
    const to = ours(); if (!to) return;
    const text = cleaned(to, e.text || '', { ...how, part: true });
    if (text.trim()) hold(stopped ? 'stopped' : 'broke', stopped ? ENDS.stopped : brokeLine(e), text);
    else if (stopped) failed = 'The change was stopped. The canvas is as it was.';
    // A connection that broke off once the service had answered (chat/api.js askStream e.came) was not a service that
    // could not be reached, which is what explain() says of a TypeError. A sign-in to this site that ran out (e.auth): a
    // reload would close the canvas and lose the request given back to its box, so another tab signs in.
    else failed = e.auth ? 'You are signed out of this site. Open this site in another tab to sign in again, then send your request again.'
      : e.name === 'TypeError' && e.came ? brokeLine(e) : e.message ? explain(e, S.provider, 'canvas') : 'The change did not work';
  } finally {
    // A rewrite stopped because its canvas was replaced is already out of busy, where the next one may stand by now.
    if (busy.get(id) === job) busy.delete(id);
    paintCanvas();
    // After Stop the button is drawn anew: the focus goes to Keep what came (its line is heard with it), or to the
    // change request. A rewrite that ended by itself, or stopped because its canvas was replaced, moves no focus.
    if (stopped && !job.gone) focusIn(id, true);
    if (failed) toast(withoutRetry(failed) + (askAgain(id, q) ? ' Your request is back in the box below the canvas.' : ''));
  }
}
// The request of a change that put nothing in the canvas goes back into the change request box of that chat's canvas,
// as it is drawn now, while that box is empty: a request typed meanwhile stays as it was typed. The box takes the focus,
// with the cursor at the end, when the focus was in the canvas or nowhere. Says whether the request went back.
function askAgain(id, q) {
  const box = $('canvas'), ask = box.querySelector('.cv-foot textarea');
  if (!ask || ask.dataset.chat !== id || ask.value.trim()) return false;
  ask.value = q;
  const f = document.activeElement;
  if (!f || f === document.body || box.contains(f)) { ask.focus({ preventScroll: true }); ask.setSelectionRange(q.length, q.length); }
  return true;
}
