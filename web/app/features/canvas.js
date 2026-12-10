// The canvas: a document or code next to the chat, edited together.
import { I } from '../core/icons.js';
import { $, el, isSmall } from '../core/dom.js';
import { app } from '../core/app.js';
import { ready, S } from '../core/settings.js';
import { current } from '../core/chats.js';
import { saveChats } from '../core/save.js';
import { toast } from '../ui/toast.js';
import { openMenu } from '../ui/menu.js';
import { explain } from '../chat/api.js';
import { copyText, saveAs, saveFile, slug } from '../files/save.js';
import { renderProse } from '../ui/markdown.js';
import { actButton } from '../ui/message.js';
import { markSeen, maskOn, readAll, readForNames, unmaskText } from './mask.js';
import { askOnce } from './council.js';
import { openKeyFor } from '../ui/settings.js';

let canvasView = 'edit';
// The chats whose canvas Sleutel is rewriting now, by id: each chat its own, so that another chat can be used meanwhile.
const busy = new Set();
// A chat by its id, as it is now: news from the server puts a new copy of a chat in the place of the one that was drawn.
const chatById = id => app.chats.find(c => c.id === id);
const versions = n => `${n} version${n === 1 ? '' : 's'}`;
const viewOf = cv => cv.kind === 'doc' && cv.versions[cv.vi].text ? 'view' : 'edit';

// The kind of file code is: the extension of its file, which is the same for the names of one language (javascript and
// js both give .js), or else the language its block named.
const extOf = file => ((file || '').match(/\.([A-Za-z0-9]+)$/) || [])[1]?.toLowerCase() || '';
const codeKind = x => extOf(x.file) || (x.lang || '').toLowerCase();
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
// here comes after it.
function canvasFlush() {
  if (!typing) return;
  const { chatId, ta, timer } = typing, c = chatById(chatId); typing = null; clearTimeout(timer);
  if (!c || !c.canvas) return;
  const cv = c.canvas, cur = cv.versions[cv.vi], same = cv.vi === cv.versions.length - 1 && cur.note === 'Your edit' && cur.at === ta._at;
  if (!same) canvasSave(c, ta.value, 'Your edit');
  else if (cur.text !== ta.value) { cv.versions[cv.vi] = { text: ta.value, at: Date.now(), note: 'Your edit' }; saveChats(); }
  ta._at = cv.versions[cv.vi].at;
  if (ta.isConnected && ta._shown) ta._shown();
}
// What the canvas shows, as text: when it is the same, the canvas is not drawn again, so what is in its boxes, the
// cursor, the focus and the scroll stay as they are (a reply in another chat, news from the server). Its look is all of
// that but the version shown.
let shown = '';
const lookOf = (id, cv) => [id, cv.kind, cv.title, canvasView, busy.has(id)].join('\u0001');
const sigOf = (id, cv) => { const v = cv.versions[cv.vi]; return [lookOf(id, cv), cv.vi, cv.versions.length, v.note, v.text].join('\u0001'); };
// When the canvas is drawn again, what its boxes hold must not be lost: the cursor and the scroll in its text, the
// change request being typed (for the same chat), and the control that had the focus.
function keepOf(box, id) {
  const f = document.activeElement, t = box.querySelector('#cvText'), q = box.querySelector('.cv-foot textarea');
  const mine = n => !!n && n.dataset.chat === id, at = n => [n.selectionStart, n.selectionEnd, n.selectionDirection];
  const text = mine(t) ? { focus: f === t, sel: at(t), top: t.scrollTop } : null;
  const ask = mine(q) ? { focus: f === q, value: q.value, sel: at(q) } : null;
  const key = box.contains(f) && f.dataset.key && mine(box.querySelector('.cv-head')) ? f.dataset.key : '';
  return () => {
    const t2 = box.querySelector('#cvText'), q2 = box.querySelector('.cv-foot textarea');
    if (text && t2) { t2.scrollTop = text.top; if (text.focus) { t2.focus({ preventScroll: true }); t2.setSelectionRange(...text.sel); } }
    if (ask && q2) { q2.value = ask.value; if (ask.focus) { q2.focus({ preventScroll: true }); q2.setSelectionRange(...ask.sel); } }
    // A version button at the end of the versions is off: the focus goes to the other one.
    const k = key && box.querySelector(`.cv-head [data-key="${key}"]`), other = { prev: 'next', next: 'prev' }[key];
    const to = k && !k.disabled ? k : other ? box.querySelector(`.cv-head [data-key="${other}"]:not(:disabled)`) : null;
    if (to) to.focus({ preventScroll: true });
  };
}
export function paintCanvas() {
  canvasFlush();
  const box = $('canvas'), c = current(), cv = c && c.canvas;
  paintButton(cv);
  if (!cv || !cv.open) { box.hidden = true; box.textContent = ''; shown = ''; return; }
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
  const body = el('div', 'cv-body');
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
    body.appendChild(ta);
  }
  if (busy.has(id)) { const bz = el('div', 'cv-busy'); bz.innerHTML = '<span class="live-dot"></span>&nbsp; Sleutel is rewriting…'; body.appendChild(bz); }
  const foot = el('div', 'cv-foot'), ask = el('textarea'), go = el('button', 'send', I.up); ask.rows = 1; ask.placeholder = 'Ask Sleutel to change this… (select text to change only that part)'; ask.setAttribute('aria-label', 'Change request'); go.setAttribute('aria-label', 'Apply change'); go.title = 'Apply change';
  ask.dataset.chat = id;
  const send = () => { const q = ask.value.trim(); if (q) canvasAsk(q, ask); };
  ask.addEventListener('keydown', e => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); send(); } });
  go.addEventListener('click', send); foot.append(ask, go);
  const note = el('div', 'cv-note'); note.id = 'cvNote';
  note.textContent = 'Changes are saved as versions. The chat knows what is in the canvas.' + (cv.kind === 'code' ? ' Tab indents; press Esc, then Tab, to move on.' : '');
  box.append(head, body, foot, note);
  keep();
}
// Sleutel rewrites the canvas of the open chat, or the selected part of it. The new version goes into the canvas of the
// chat it was asked in, also when another chat is open by the time the answer comes, or the chat came anew from the
// server meanwhile. ask: the box of the request, emptied once the request is on its way.
async function canvasAsk(q, ask) {
  canvasFlush();
  const c = current(); if (!c || !c.canvas || busy.has(c.id)) return;
  if (!ready(S.provider)) { openKeyFor(S.provider); return; }
  const id = c.id, cv = c.canvas, at = cv.vi, count = cv.versions.length, ta = $('cvText'), full = cv.versions[at].text;
  const sel = ta && ta.dataset.chat === id && ta.selectionEnd > ta.selectionStart ? [ta.selectionStart, ta.selectionEnd] : null;
  const part = sel ? full.slice(sel[0], sel[1]) : '';
  if (ask) ask.value = '';
  busy.add(id); paintCanvas();
  try {
    const sys = `You edit a ${cv.kind === 'code' ? `code file${cv.lang ? ` (${cv.lang})` : ''}` : 'document written in Markdown'} for the user. Apply the user's instruction exactly and keep everything else the same.\nReply with ONLY the ${sel ? 'new version of the selected part' : 'complete new version of the whole text'}: no explanation, no greeting, no code fences around it.`;
    const msg = sel ? `Instruction: ${q}\n\nThe whole text, for context:\n<<<\n${full}\n>>>\n\nThe selected part to change:\n<<<\n${part}\n>>>` : `Instruction: ${q}\n\nThe text:\n<<<\n${full}\n>>>`;
    const masked = maskOn(c, S.provider), reading = new AbortController().signal, note = masked ? await readForNames(c, reading, { texts: [q, ...canvasWords(c)] }) : '';
    let out = await askOnce(c, { messages: [{ role: 'user', content: [{ type: 'text', text: msg }] }] }, S.provider, S.model, sys, undefined, 16000);
    out = unmaskText(c, out).replace(/^```[\w.-]*\s*\n([\s\S]*?)\n```\s*$/, '$1').replace(/^<<<\n?|\n?>>>$/g, '');
    if (!out.trim()) throw new Error('The model returned nothing.');
    const to = chatById(id); if (!to || !to.canvas) return;
    const next = sel ? full.slice(0, sel[0]) + out + full.slice(sel[1]) : out;
    // What the service wrote under the mask, while all that went out was read, holds no name the mask does not know: the
    // new version is not read for names again (features/mask.js markSeen). Not when no local model read at all.
    if (masked && readAll(reading)) markSeen(to, [to.canvas.title, next]);
    // The versions after the one the change was asked on give way to the new one, as they do for typing, while that version
    // is still the one shown and no version came meanwhile. When another version was looked at, or the canvas came anew
    // from the server with other versions, none is removed: the new version goes after the last one.
    const now = to.canvas, why = q.slice(0, 80);
    if (now.vi === at && now.versions.length === count && now.versions[at].text === full) canvasSave(to, next, why);
    else if (now.versions[now.versions.length - 1].text !== next) addVersion(to, next, why);
    toast(note ? `Canvas updated. ${note[0].toUpperCase() + note.slice(1)}.` : 'Canvas updated');
  } catch (e) { toast(e.message ? explain(e, S.provider) : 'The change did not work'); }
  finally { busy.delete(id); paintCanvas(); }
}
