// The canvas: a document or code next to the chat, edited together.
import { I } from '../core/icons.js';
import { $, el } from '../core/dom.js';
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

let canvasBusy = false, canvasView = 'edit';
export function openCanvas(chat, { title, kind, lang, text, file }) {
  if (!chat) { toast('Start a chat first'); return; }
  if (chat.canvas && chat.canvas.versions.length && chat.canvas.open === false && chat.canvas.versions[chat.canvas.vi].text === text) { chat.canvas.open = true; }
  else chat.canvas = { title: title || 'Untitled', kind: kind === 'code' ? 'code' : 'doc', lang: lang || '', file: file || '', open: true, vi: 0, versions: [{ text: text || '', at: Date.now(), note: 'Start' }] };
  canvasView = chat.canvas.kind === 'doc' && text ? 'view' : 'edit';
  saveChats(); paintCanvas();
}
// The / command: the canvas of the open chat comes back, or an empty one opens when the chat has none.
export const canvasCommand = { name: 'canvas', note: 'open the canvas', run: ({ chat }) => { if (chat && chat.canvas) { chat.canvas.open = true; saveChats(); paintCanvas(); } else openCanvas(chat, { title: 'Untitled', kind: 'doc', text: '' }); } };
// For the list of block kinds that main.js gives to ui/markdown.js: a finished block in a message gets a button that
// opens it in the canvas. A document opens as text to read, code as code; a sheet has no place in the canvas.
export const canvasBlock = {
  wants: b => b.final && !!b.ctx && b.doc !== 'xlsx',
  buttons: b => [b.doc
    ? { label: 'Canvas', icon: I.canvasIco, run: () => openCanvas(b.ctx.chat, { title: b.file.split('/').pop(), kind: 'doc', text: b.raw, file: b.file }) }
    : { label: 'Canvas', icon: I.canvasIco, title: 'Open in the canvas to edit with Sleutel',
      run: () => openCanvas(b.ctx.chat, { title: b.file.split('/').pop(), kind: /^(markdown|md|text|txt|plain)$/i.test(b.lang || '') || /\.(md|txt)$/i.test(b.file) ? 'doc' : 'code', lang: b.lang, text: b.raw, file: b.file }) }],
  extend() {},
};
// For the row under a reply (a list that main.js gives to ui/message.js): the whole reply in the canvas, with the
// values that the privacy mask hid put back.
export const canvasButton = ({ chat, text }) => text && actButton({ icon: I.canvasIco, title: 'Open in canvas', label: 'Open in canvas',
  run: () => openCanvas(chat, { title: chat.title, kind: 'doc', text: unmaskText(chat, text) }) });
export function canvasNote(chat) {
  const cv = chat.canvas, t = cv.versions[cv.vi].text;
  return `The user has "${cv.title}" open in a canvas next to the chat (${cv.kind === 'code' ? 'code' + (cv.lang ? ', ' + cv.lang : '') : 'document'}). Its current text:\n<canvas>\n${t.slice(0, 60000)}\n</canvas>\nWhen the user asks to change it, the app's canvas editor applies changes; in the chat, answer questions about it or suggest changes.`;
}
// What of the canvas goes out with a message or with a change: its title and its text. Under the privacy mask the local
// model reads it for names first, once for each version (chat/send.js, canvasAsk).
export const canvasWords = chat => { const cv = chat.canvas; return [cv.title, cv.versions[cv.vi].text]; };
function canvasSave(text, note) {
  const c = current(); if (!c || !c.canvas) return; const cv = c.canvas;
  if (cv.versions[cv.vi].text === text) return;
  cv.versions = cv.versions.slice(0, cv.vi + 1); cv.versions.push({ text, at: Date.now(), note }); if (cv.versions.length > 60) cv.versions.splice(1, cv.versions.length - 60);
  cv.vi = cv.versions.length - 1; c.updatedAt = Date.now(); saveChats();
}
let canvasTyping = 0;
export function paintCanvas() {
  const box = $('canvas'), c = current(), cv = c && c.canvas;
  if (!cv || !cv.open) { box.hidden = true; return; }
  box.hidden = false; box.textContent = '';
  const v = cv.versions[cv.vi];
  const head = el('div', 'cv-head'), t = el('span', 'cv-title'); t.textContent = cv.title; t.title = cv.title;
  const btn = (label, icon, fn, title) => { const b = el('button', 'code-copy', icon + (label ? `<span>${label}</span>` : '')); b.type = 'button'; if (title) { b.title = title; b.setAttribute('aria-label', title); } b.addEventListener('click', fn); head.appendChild(b); return b; };
  head.appendChild(t);
  const ver = el('span', 'ver'), a = el('button', '', I.left), bb = el('button', '', I.right), n = el('span');
  n.textContent = `${cv.vi + 1}/${cv.versions.length}`; n.title = v.note || ''; a.disabled = cv.vi === 0; bb.disabled = cv.vi === cv.versions.length - 1;
  a.setAttribute('aria-label', 'Previous version'); bb.setAttribute('aria-label', 'Next version');
  a.addEventListener('click', () => { cv.vi--; saveChats(); paintCanvas(); }); bb.addEventListener('click', () => { cv.vi++; saveChats(); paintCanvas(); });
  ver.append(a, n, bb); head.appendChild(ver);
  if (cv.kind === 'doc') btn(canvasView === 'view' ? 'Edit' : 'Preview', canvasView === 'view' ? I.pen : I.doc, () => { canvasView = canvasView === 'view' ? 'edit' : 'view'; paintCanvas(); });
  btn('', I.copy, () => copyText(v.text, null), 'Copy');
  btn('', I.down, () => {
    if (cv.kind === 'code') { const name = cv.file || cv.title || 'code.txt'; saveFile(name.split('/').pop(), v.text); toast('Downloaded'); return; }
    openMenu(box.querySelector('.cv-head'), [
      { label: 'Word document', sub: '.docx', icon: I.doc, run: () => saveAs('docx', slug(cv.title), v.text, cv.title) },
      { label: 'PDF', sub: '.pdf', icon: I.doc, run: () => saveAs('pdf', slug(cv.title), v.text, cv.title) },
      { label: 'Markdown', sub: '.md', icon: I.down, run: () => { saveFile(slug(cv.title) + '.md', v.text, 'text/markdown;charset=utf-8'); toast('Downloaded'); } },
    ], { alignRight: true });
  }, 'Download');
  btn('', I.x, () => { cv.open = false; saveChats(); paintCanvas(); }, 'Close the canvas');
  const body = el('div', 'cv-body');
  if (cv.kind === 'doc' && canvasView === 'view') { const vw = el('div', 'cv-view prose'); renderProse(vw, v.text, true); body.appendChild(vw); }
  else {
    const ta = el('textarea', 'cv-text' + (cv.kind === 'code' ? ' is-code' : '')); ta.value = v.text; ta.spellcheck = cv.kind !== 'code'; ta.setAttribute('aria-label', 'Canvas text'); ta.id = 'cvText';
    ta.addEventListener('input', () => { clearTimeout(canvasTyping); canvasTyping = setTimeout(() => { const cc = current(); if (cc && cc.canvas) { const cvv = cc.canvas; if (cvv.versions[cvv.vi].note === 'Your edit' && cvv.vi === cvv.versions.length - 1) { cvv.versions[cvv.vi] = { text: ta.value, at: Date.now(), note: 'Your edit' }; saveChats(); } else { canvasSave(ta.value, 'Your edit'); const nn = box.querySelector('.ver span'); if (nn) nn.textContent = `${cvv.vi + 1}/${cvv.versions.length}`; } } }, 700); });
    ta.addEventListener('keydown', e => { if (e.key === 'Tab' && cv.kind === 'code') { e.preventDefault(); const s = ta.selectionStart; ta.setRangeText('  ', s, ta.selectionEnd, 'end'); ta.dispatchEvent(new Event('input')); } });
    body.appendChild(ta);
  }
  if (canvasBusy) { const bz = el('div', 'cv-busy'); bz.innerHTML = '<span class="live-dot"></span>&nbsp; Sleutel is rewriting…'; body.appendChild(bz); }
  const foot = el('div', 'cv-foot'), ask = el('textarea'), go = el('button', 'send', I.up); ask.rows = 1; ask.placeholder = 'Ask Sleutel to change this… (select text to change only that part)'; ask.setAttribute('aria-label', 'Change request'); go.setAttribute('aria-label', 'Apply change'); go.title = 'Apply change';
  const send = () => { const q = ask.value.trim(); if (q) canvasAsk(q); };
  ask.addEventListener('keydown', e => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); send(); } });
  go.addEventListener('click', send); foot.append(ask, go);
  const note = el('div', 'cv-note'); note.textContent = 'Changes are saved as versions. The chat knows what is in the canvas.';
  box.append(head, body, foot, note);
}
async function canvasAsk(q) {
  const c = current(); if (!c || !c.canvas || canvasBusy) return;
  if (!ready(S.provider)) { openKeyFor(S.provider); return; }
  const cv = c.canvas, ta = $('cvText'), full = cv.versions[cv.vi].text;
  const sel = ta && ta.selectionEnd > ta.selectionStart ? [ta.selectionStart, ta.selectionEnd] : null, part = sel ? full.slice(sel[0], sel[1]) : '';
  canvasBusy = true; paintCanvas();
  try {
    const sys = `You edit a ${cv.kind === 'code' ? `code file${cv.lang ? ` (${cv.lang})` : ''}` : 'document written in Markdown'} for the user. Apply the user's instruction exactly and keep everything else the same.\nReply with ONLY the ${sel ? 'new version of the selected part' : 'complete new version of the whole text'}: no explanation, no greeting, no code fences around it.`;
    const msg = sel ? `Instruction: ${q}\n\nThe whole text, for context:\n<<<\n${full}\n>>>\n\nThe selected part to change:\n<<<\n${part}\n>>>` : `Instruction: ${q}\n\nThe text:\n<<<\n${full}\n>>>`;
    const masked = maskOn(c, S.provider), reading = new AbortController().signal, note = masked ? await readForNames(c, reading, { texts: [q, ...canvasWords(c)] }) : '';
    let out = await askOnce(c, { messages: [{ role: 'user', content: [{ type: 'text', text: msg }] }] }, S.provider, S.model, sys, undefined, 16000);
    out = unmaskText(c, out).replace(/^```[\w.-]*\s*\n([\s\S]*?)\n```\s*$/, '$1').replace(/^<<<\n?|\n?>>>$/g, '');
    if (!out.trim()) throw new Error('The model returned nothing.');
    const next = sel ? full.slice(0, sel[0]) + out + full.slice(sel[1]) : out;
    // What the service wrote under the mask, while all that went out was read, holds no name the mask does not know: the
    // new version is not read for names again (features/mask.js markSeen). Not when no local model read at all.
    if (masked && readAll(reading)) markSeen(c, [cv.title, next]);
    canvasSave(next, q.slice(0, 80)); toast(note ? `Canvas updated. ${note[0].toUpperCase() + note.slice(1)}.` : 'Canvas updated');
  } catch (e) { toast(e.message ? explain(e, S.provider) : 'The change did not work'); }
  finally { canvasBusy = false; paintCanvas(); }
}
