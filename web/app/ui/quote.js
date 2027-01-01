// Quote a part of a reply in the message box (IMPROVE2 note 19). A selection whose two ends lie in the text (.prose) of
// the same reply shows one button, Quote, by its end. Quote, or Ctrl+Shift+Q while such a selection is there (Control on
// a Mac too, where Command+Shift+Q signs out of the system), puts the selected words in the message box with '> '
// before every line and an empty line after them, and sends nothing: the box keeps them as any typing (ui/drafts.js,
// never for a private chat), and the privacy mask reads the message at Send as any message. The words are read as a
// copy reads them (ui/markdown.js selectionText: a formula as its TeX). One's own messages, a step of a plan, a field
// and the head of a code block (its name and its buttons) show no button: there is nothing of a reply to quote there.
import { $, el } from '../core/dom.js';
import { on } from '../core/events.js';
import { autosize } from './composer.js';
import { selectionText } from './markdown.js';

// A quote holds 4,000 characters at most; on a touch screen the button waits until the selection stopped changing for
// 400 ms (the handles of the selection are still being dragged before that); it stays 8 px inside the screen. After a
// scroll of the conversation it comes back once the conversation was still for STILL ms.
const MAX = 4000, TOUCH_WAIT = 400, EDGE = 8, GAP = 6, STILL = 300;
// still: the wait after a scroll; dismissed: Esc or a click elsewhere put the button away for this selection, so that a
// scroll after it does not bring it back (a new selection does).
let btn = null, held = null, wait = 0, still = 0, dismissed = false, lastField = null;

const elOf = n => (n && n.nodeType === Node.ELEMENT_NODE ? n : n && n.parentElement) || null;
const isField = e => !!e && !!e.closest('input, textarea, select, [contenteditable]:not([contenteditable="false"])');
const coarse = () => matchMedia('(pointer: coarse)').matches;
// The text of a reply that node n is in: the .prose of an assistant message of the conversation, not a step bubble,
// and not a field or the head of a code block in it. null for anything else.
function proseOf(n) {
  const e = elOf(n), p = e && e.closest('.prose'), m = p && p.closest('.msg');
  if (!m || !m.classList.contains('msg-assistant') || m.classList.contains('is-step') || m.parentElement !== $('thread')) return null;
  return isField(e) || e.closest('.code-head') ? null : p;
}
// The part of range r that lies in the text of one reply, or null. An end just past the text counts as its end when
// nothing but space lies between the two: a triple click on the last paragraph of a reply takes the selection into the
// row of buttons under it, and a drag may start beside the text. An end in the head of a code block or a field of that
// text, or past other words, does not count.
function inReply(r) {
  const a = proseOf(r.startContainer), b = proseOf(r.endContainer), p = a || b;
  if (!p || (a && b && a !== b)) return null;
  if (a && b) return r;
  if (p.contains(a ? r.endContainer : r.startContainer)) return null;
  const gap = document.createRange(), c = r.cloneRange();
  if (a) { gap.setStart(p, p.childNodes.length); gap.setEnd(r.endContainer, r.endOffset); c.setEnd(p, p.childNodes.length); }
  else { gap.setStart(r.startContainer, r.startOffset); gap.setEnd(p, 0); c.setStart(p, 0); }
  return wordsIn(gap) ? null : c;
}
// Whether range r holds words of its own: the labels of buttons do not count (the row under a reply: Download reply,
// Retry), so that a drag which ends a little below the last line of a reply still quotes it. Past the labels of a row of
// buttons there is no need to look closer.
function wordsIn(r) {
  const text = r.toString();
  if (!text.trim()) return false;
  if (text.length > 2000) return true;
  const bits = r.cloneContents();
  bits.querySelectorAll('button, .msg-actions').forEach(x => x.remove());
  return !!bits.textContent.trim();
}
// The selection as a range that can be quoted (not collapsed, in the text of one reply), or null.
function quotable() {
  const sel = document.getSelection();
  if (!sel || sel.isCollapsed || !sel.rangeCount) return null;
  const first = sel.getRangeAt(0), last = sel.getRangeAt(sel.rangeCount - 1), r = document.createRange();
  r.setStart(first.startContainer, first.startOffset); r.setEnd(last.endContainer, last.endOffset);
  const c = inReply(r);
  return c && !c.collapsed ? c : null;
}

function make() {
  if (btn) return btn;
  btn = el('button', 'quote-btn'); btn.type = 'button'; btn.textContent = 'Quote'; btn.hidden = true;
  btn.setAttribute('aria-label', 'Quote the selected text in your message'); btn.title = 'Quote in your message (Ctrl+Shift+Q)';
  // A press on it keeps the selection and the focus where they are: the quote is made of that selection.
  btn.addEventListener('mousedown', e => e.preventDefault());
  btn.addEventListener('click', quote);
  document.body.appendChild(btn);
  return btn;
}
function hideQuote() { clearTimeout(wait); clearTimeout(still); wait = still = 0; held = null; if (btn) btn.hidden = true; }
// The button under the last line of the selection, by its end, kept inside the screen; above that line when there is no
// room under it. On a touch screen under it too: the menu of the system (Copy, Select all) stands above a selection.
function show(r) {
  const b = make(), rects = [...r.getClientRects()].filter(x => x.width || x.height), last = rects.pop() || r.getBoundingClientRect();
  held = r.cloneRange();
  b.hidden = false;
  const w = b.offsetWidth, h = b.offsetHeight;
  let x = last.right - w / 2, y = last.bottom + GAP;
  if (y + h > innerHeight - EDGE) y = last.top - h - GAP;
  x = Math.min(Math.max(EDGE, x), innerWidth - w - EDGE);
  y = Math.min(Math.max(EDGE, y), innerHeight - h - EDGE);
  b.style.left = Math.round(x) + 'px'; b.style.top = Math.round(y) + 'px';
}
function changed() {
  clearTimeout(wait); wait = 0;
  const r = quotable();
  if (!r) { hideQuote(); return; }
  if (!coarse()) { show(r); return; }
  if (btn) btn.hidden = true;
  wait = setTimeout(() => { wait = 0; const now = quotable(); if (now) show(now); else hideQuote(); }, TOUCH_WAIT);
}

// The selected words as a quote: trimmed, 4,000 characters at most (the last one …), '> ' before every line and '>' for
// an empty one, then an empty line.
function quoteOf(text) {
  let t = text.trim();
  if (t.length > MAX) { let end = MAX - 1; if (/[\uD800-\uDBFF]/.test(t[end - 1])) end--; t = t.slice(0, end) + '…'; }
  return t.split(/\r?\n/).map(l => l.replace(/\s+$/, '')).map(l => l ? '> ' + l : '>').join('\n') + '\n\n';
}
// Quote: what is selected goes into the message box, at the cursor when the box had the focus last (a textarea keeps its
// cursor when it loses the focus), else at the end; after a blank line when the box holds text before that place. The
// focus goes into the box after the quote, the page selects nothing any more and the button goes. A touch screen may
// take the selection away at the tap on the button: the one the button was shown for is used then.
function quote() {
  const sel = document.getSelection(), r = quotable() || (held && held.startContainer.isConnected && inReply(held));
  hideQuote();
  if (!r || r.collapsed) return;
  sel.removeAllRanges(); sel.addRange(r);                       // what is quoted is the part in the text of the reply
  const words = selectionText(sel);
  sel.removeAllRanges();
  if (!words.trim()) return;
  const inp = $('input'), v = inp.value, at = lastField === inp && Number.isInteger(inp.selectionEnd) ? inp.selectionEnd : v.length;
  // The space before the place and the empty lines after it give way to the quote, after a blank line when text
  // comes before it. It goes in as typing does (insertText), so that the browser's Undo of the box takes it out again
  // and keeps what was typed before; setRangeText where a browser has no such command.
  const from = v.slice(0, at).replace(/\s+$/, '').length, to = at + (/^\s*\n/.exec(v.slice(at)) || [''])[0].length;
  const text = (from ? '\n\n' : '') + quoteOf(words);
  inp.focus(); inp.setSelectionRange(from, to);
  let typed = false;
  try { typed = document.execCommand('insertText', false, text); } catch {}
  if (!typed) inp.setRangeText(text, from, to, 'end');
  autosize();
}

// Whether the end of range r is in sight in the conversation.
function inSight(r) {
  const z = [...r.getClientRects()].filter(x => x.width || x.height).pop(), box = $('scroll').getBoundingClientRect();
  return !!z && z.bottom > box.top && z.top < box.bottom;
}
// The conversation scrolled: the button goes, as it would stand beside the words it was shown for, and it comes back by
// them once the conversation is still again and they are still selected and in sight (on a phone there is no key to
// quote with). Not after Esc or a click elsewhere, which put it away on purpose.
function scrolled() {
  hideQuote();
  if (dismissed) return;
  still = setTimeout(() => { still = 0; const r = !dismissed && quotable(); if (r && inSight(r)) changed(); }, STILL);
}

// The selection is followed as it changes; Esc, a click elsewhere, a scroll of the conversation and another chat that
// opens put the button away. The last field that had the focus is kept, to know whether the cursor of the box counts.
// A press with a finger or on the scroll bar is no click elsewhere: the conversation is being scrolled.
export function wireQuote() {
  document.addEventListener('selectionchange', () => { dismissed = false; changed(); });
  document.addEventListener('focusin', e => { if (isField(e.target)) lastField = e.target; });
  document.addEventListener('keydown', e => {
    if (e.key === 'Escape') { if ((btn && !btn.hidden) || wait || still) { hideQuote(); dismissed = true; } return; }
    if (!(e.ctrlKey && e.shiftKey && !e.altKey && !e.metaKey && (e.code === 'KeyQ' || String(e.key).toLowerCase() === 'q'))) return;
    if (!quotable() || document.querySelector('dialog[open]')) return;
    e.preventDefault(); quote();
  });
  document.addEventListener('pointerdown', e => {
    if (btn && btn.contains(e.target)) return;
    hideQuote();
    if (e.pointerType === 'mouse' && e.target !== $('scroll')) dismissed = true;
  }, true);
  $('scroll').addEventListener('scroll', scrolled, { passive: true });
  on('chat-opened', hideQuote);
}
