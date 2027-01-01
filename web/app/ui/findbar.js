// Find in the open chat: a bar under the title (Ctrl+F, the chat menu's Find in chat, a result of Search chats) that
// marks every place of the words typed, goes from match to match, and finds its marks again after every draw of the
// conversation (paintFind, at the end of ui/thread.js renderThread).
import { I } from '../core/icons.js';
import { $, el, isSmall } from '../core/dom.js';
import { app } from '../core/app.js';
import { on } from '../core/events.js';
import { current } from '../core/chats.js';
import { closeMenu, menuEl } from './menu.js';
import { hitsIn, parseQuery } from './find.js';
import { SEARCH_MS } from './sidebar.js';
import { openChat } from './navigation.js';
import { setSide } from './theme.js';
import { unfold } from './message.js';

// ui/thread.js imports this module, and ui/sidebar.js and ui/navigation.js import that one: in such a ring nothing of
// the ring may be read while the modules load, so what comes from ui/ is read only inside the functions below. The
// listeners at the end are added at load, as in ui/thread.js: core/events.js is no part of the ring.

// More matches than this are not marked: the count says 1,000+, and moving goes round the thousand marked (collect).
const FIND_MAX = 1000;
// What Find leaves out of a message: buttons and the head of a code block (its file name, its tools), formulas drawn by
// KaTeX, text for screen readers only, what is hidden, and scripts and styles. What a closed details holds besides its
// summary is out of sight as well (looks).
const SKIP = 'button, .code-head, .code-tools, .katex, .sr, [hidden], [aria-hidden="true"], script, style';

let bar = null, field = null, count = null, said = null, wait = 0;
// While Find is open: the chat it was opened in, what was typed (q) and its words (terms), the matches in reading order
// (each { range, node, data, at, k, m }: the text node and the text it had, the place of its message in #thread, its
// number in that message, and the message), the current one (now, -1 for none), what had the focus when Find opened
// (back), and whether the first match is still to be gone to once the chat is drawn whole (toFirst). null while Find is
// closed.
let shown = null;
// The places of the words in each text node, kept while its text and the words stay the same: a draw that keeps a
// message keeps its text nodes, so a redraw of a long chat does not fold all of it again.
let memo = new WeakMap();
// The last words looked for in each chat, offered when Find opens there again. Only in this page, and never for a
// private chat, of which nothing is kept.
const lastWords = new Map();

// The words of what was typed, as the search box of the list takes them: folded, each once, without #labels.
const termsOf = q => [...new Set(parseQuery(q).terms.filter(Boolean))];

function button(cls, label, title, icon, run) {
  const b = el('button', 'icon-btn ' + cls, icon); b.type = 'button'; b.setAttribute('aria-label', label); b.title = title;
  // The box keeps the focus while the buttons move, as in a browser's find: a press does not take it.
  b.addEventListener('mousedown', e => e.preventDefault());
  b.addEventListener('click', run);
  return b;
}
// The bar is made once, the first time it is asked for, right after the title: above the conversation, so that it never
// scrolls away. Its count is for the eye; the status line under it says the same with the words around the match, for
// a screen reader.
function make() {
  if (bar) return bar;
  bar = el('div', 'find-bar'); bar.setAttribute('role', 'search'); bar.setAttribute('aria-label', 'Find in this chat'); bar.hidden = true;
  field = el('input', 'find-field'); field.type = 'text'; field.placeholder = 'Find in this chat'; field.autocomplete = 'off'; field.spellcheck = false;
  field.setAttribute('aria-label', 'Find in this chat'); field.setAttribute('enterkeyhint', 'next');
  count = el('span', 'find-count'); count.setAttribute('aria-hidden', 'true');
  said = el('div', 'sr'); said.setAttribute('role', 'status');
  bar.append(field, count,
    button('find-prev', 'Previous match', 'Previous match (Shift+Enter)', I.chev, () => findStep(-1)),
    button('find-next', 'Next match', 'Next match (Enter)', I.chev, () => findStep(1)),
    button('find-close', 'Close find', 'Close find (Esc)', I.x, () => closeFind()), said);
  $('main').querySelector(':scope > .topbar').after(bar);
  // Typing waits as the search box of the list does (ui/sidebar.js SEARCH_MS): each search walks the whole chat. An
  // emptied box takes the marks away at once.
  field.addEventListener('input', () => {
    clearTimeout(wait); wait = 0;
    if (!field.value.trim()) query(); else wait = setTimeout(() => { wait = 0; query(); }, SEARCH_MS);
  });
  bar.addEventListener('keydown', onKey);
  return bar;
}
// Enter goes to the next match and Shift+Enter to the one before (not while a word is being composed); Esc closes, from
// the box or from a button of the bar.
function onKey(e) {
  if (e.isComposing) return;
  if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closeFind(); return; }
  if (e.key === 'Enter' && e.target === field && !e.altKey && !e.ctrlKey && !e.metaKey) { e.preventDefault(); findStep(e.shiftKey ? -1 : 1); }
}

export const findOpen = () => !!shown;

// Where Find looks in a message: the bubble of a question and the texts pasted into it (ui/message.js: each in a fold of
// its own, closed or open, which toView opens to show a match), and the text of a reply; not an edit box and not the
// reply that is being written (chat/send.js paints that one as it comes). One element, or a list of them in their order.
function rootOf(box, m) {
  if (!box.classList.contains('msg') || (m && m.pending)) return null;
  if (!box.classList.contains('msg-user')) return box._prose || box.querySelector(':scope > .prose');
  const roots = [...box.querySelectorAll(':scope > .bubble, :scope > .pasted-fold > .pasted-text')];
  return roots.length ? roots : null;
}
function looks(n) {
  const p = n.parentElement;
  if (p && p.tagName === 'DETAILS' && !p.open && !(n.nodeType === 1 && n.tagName === 'SUMMARY')) return NodeFilter.FILTER_REJECT;
  if (n.nodeType === 1 && n.matches(SKIP)) return NodeFilter.FILTER_REJECT;
  return NodeFilter.FILTER_ACCEPT;
}
function hitsOf(n, key) {
  const had = memo.get(n);
  if (had && had.data === n.data && had.key === key) return had.hits;
  const hits = hitsIn(n.data, shown.terms, FIND_MAX);
  memo.set(n, { data: n.data, key, hits });
  return hits;
}
// The elements and text nodes of a message in reading order, without what Find leaves out (looks); of a list of roots,
// those of each in turn.
const walkOne = root => document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT, { acceptNode: looks });
function walkIn(root) {
  if (!Array.isArray(root)) return walkOne(root);
  let i = 0, walk = walkOne(root[0]);
  return { nextNode() { for (;;) { const n = walk.nextNode(); if (n || ++i >= root.length) return n; walk = walkOne(root[i]); } } };
}
// The matches as the page shows them now, in reading order. A word cut by an element (bold in its middle) is not found:
// each text node is searched on its own. Past FIND_MAX places the thousand marked are those around where one reads
// (from): up to half of them above that message, the rest from there on to the end and then from the top. A chat opens
// at its end, where the first thousand from the top would leave the places in sight out of reach of Enter; and the
// replies just above the one read are in sight too, where a window that started at it would leave them unmarked and
// out of reach of Shift+Enter, also after every redraw, which takes the window to the current match again. fromTop:
// the first thousand all the same, for a result of the list, which opens at the first match from the top.
function collect(fromTop = false) {
  const out = [], c = current(), th = $('thread');
  if (!shown.terms.length || !c) return out;
  const key = shown.terms.join('\u0000'), kids = th.children;
  // skip: the first places of the message at start that are left out (they are still counted in k).
  const pass = (start, end, skip = 0) => {
    for (let at = start; at < end && out.length < FIND_MAX; at++) {
      const root = rootOf(kids[at], c.messages[at]);
      if (!root) continue;
      const walk = walkIn(root);
      let k = 0;
      for (let n = walk.nextNode(); n && out.length < FIND_MAX; n = walk.nextNode()) {
        if (n.nodeType !== Node.TEXT_NODE) continue;
        for (const [s, e] of hitsOf(n, key)) {
          if (out.length >= FIND_MAX) break;
          if (at === start && k < skip) { k++; continue; }
          const range = new Range(); range.setStart(n, s); range.setEnd(n, e);
          out.push({ range, node: n, data: n.data, at, k: k++, m: c.messages[at] });
        }
      }
    }
  };
  pass(0, kids.length);
  if (out.length < FIND_MAX || fromTop) return out;
  const [from, kAt] = readFrom(c, kids, key), half = FIND_MAX / 2, first = out.findIndex(x => x.at > from || (x.at === from && x.k >= kAt));
  // The thousand from the top hold all above the message one reads and half of them or more from it on: they are the
  // ones marked.
  if (first >= 0 && out.length - first >= half) return out;
  // Else the thousand start as far up as at most half of them lie above the message one reads; the rest lie from that
  // message on (to the end, then from the top). The places counted are kept (hitsOf): the passes after it do not search
  // those messages again.
  const placesIn = at => {
    const root = rootOf(kids[at], c.messages[at]);
    if (!root) return 0;
    const walk = walkIn(root);
    let n = 0;
    for (let t = walk.nextNode(); t; t = walk.nextNode()) if (t.nodeType === Node.TEXT_NODE) n += hitsOf(t, key).length;
    return n;
  };
  // The places of the message one reads before where one reads count as above too: a long reply holds many.
  const skip = Math.max(0, kAt - half);
  let s = from;
  if (!skip) for (let above = kAt; s > 0; s--) { const n = placesIn(s - 1); if (above + n > half) break; above += n; }
  out.length = 0; pass(s, kids.length, s === from ? skip : 0); pass(0, s);
  return out.sort((a, b) => a.at - b.at || a.k - b.k);
}
// Where one reads: the message of the current match (found by itself, as messages before it may have gone or come back),
// else the first message in sight in the conversation.
function readFrom(c, kids, key) {
  const was = shown.matches[shown.now];
  if (was) { const i = c.messages.indexOf(was.m); return [i >= 0 ? i : Math.min(was.at, kids.length - 1), was.k]; }
  const top = $('scroll').getBoundingClientRect().top;
  let i = 0;
  while (i < kids.length - 1 && kids[i].getBoundingClientRect().bottom <= top) i++;
  // In that message, the first place in sight (a long reply begins above the view).
  const root = rootOf(kids[i], c.messages[i]);
  let k = 0;
  if (root) {
    const walk = walkIn(root);
    for (let n = walk.nextNode(); n; n = walk.nextNode()) {
      if (n.nodeType !== Node.TEXT_NODE) continue;
      for (const [s, e] of hitsOf(n, key)) {
        const r = new Range(); r.setStart(n, s); r.setEnd(n, e);
        if (r.getBoundingClientRect().bottom > top) return [i, k];
        k++;
      }
    }
  }
  return [i, 0];
}
// A change in the page without a draw (formulas drawn once KaTeX came, a Python result painted into its box) can leave
// a mark without its word: such a mark is out of the page, empty, or in a text that changed.
const stale = () => shown.matches.some(x => !x.node.isConnected || x.node.data !== x.data || x.range.collapsed);
// The current match found again in matches made anew: by its message and its number in it, else the next one after it,
// else the last. The message is found by itself, where a draw kept it (also when a Delete message before it, or its
// Undo, moved it), else by its place: a newer copy of the chat from another device brings new messages. went: 0 when it
// was found again, 1 when the one after it took its place, -1 when the last one did.
function placeAgain(was, list) {
  if (!list.length) return { i: -1, went: 0 };
  if (!was) return { i: 0, went: 0 };
  const c = current(), mine = c ? c.messages.indexOf(was.m) : -1, at = mine >= 0 ? mine : was.at;
  let i = list.findIndex(x => x.at === at && x.k === was.k);
  if (i >= 0) return { i, went: 0 };
  i = list.findIndex(x => x.at > at || (x.at === at && x.k > was.k));
  return i < 0 ? { i: list.length - 1, went: -1 } : { i, went: 1 };
}
function refresh(fromTop = false) {
  const was = shown.matches[shown.now];
  shown.matches = collect(fromTop);
  const { i, went } = placeAgain(was, shown.matches);
  shown.now = i;
  return went;
}
// The first match for words looked for anew: from where the current match was (words typed on), else from the top of
// what the conversation shows, as a browser's find goes from where one reads.
function firstFrom(at) {
  const list = shown.matches;
  if (!list.length) return -1;
  if (at && at.startContainer.isConnected) {
    try { const i = list.findIndex(x => x.range.compareBoundaryPoints(Range.START_TO_START, at) >= 0); return i < 0 ? 0 : i; } catch { /* another root */ }
  }
  const top = $('scroll').getBoundingClientRect().top, i = list.findIndex(x => x.range.getBoundingClientRect().bottom > top);
  return i < 0 ? 0 : i;
}
// What the field holds now, looked for: the same words keep the current match.
function query() {
  const terms = termsOf(field.value);
  if (terms.join('\u0000') === shown.terms.join('\u0000')) { shown.q = field.value; keepWords(); if (stale()) refresh(); paint(); tell(); return; }
  const was = shown.matches[shown.now], at = was && !was.range.collapsed ? was.range.cloneRange() : null;
  shown.q = field.value; shown.terms = terms; keepWords();
  shown.matches = collect(); shown.now = firstFrom(at);
  paint(); toView(); tell();
}
function keepWords() {
  const c = app.chats.find(x => x.id === shown.chat);
  if (!c || c.private) return;
  if (shown.q.trim()) lastWords.set(c.id, shown.q); else lastWords.delete(c.id);
}

const marks = () => !!(window.CSS && CSS.highlights && typeof Highlight === 'function');
// The marks: every match in one highlight and the current one in another above it (index.html: ::highlight), so that the
// thread itself does not change. It is a live region, where elements put around the words would be read out, and its
// messages are kept from one draw to the next. Without the Custom Highlight API the message of the current match is
// marked instead; the count and the moves work the same.
function paint() {
  const all = shown ? shown.matches : [], now = shown ? all[shown.now] : null;
  if (marks()) {
    if (!all.length) { CSS.highlights.delete('sl-find'); CSS.highlights.delete('sl-find-now'); }
    else {
      CSS.highlights.set('sl-find', new Highlight(...all.map(x => x.range)));
      const h = now ? new Highlight(now.range) : new Highlight(); h.priority = 1; CSS.highlights.set('sl-find-now', h);
    }
  } else {
    const box = now ? $('thread').children[now.at] : null;
    for (const n of $('thread').querySelectorAll(':scope > .is-find-now')) if (n !== box) n.classList.remove('is-find-now');
    if (box) box.classList.add('is-find-now');
  }
  if (!count) return;
  const n = all.length, of = n >= FIND_MAX ? FIND_MAX.toLocaleString('en-US') + '+' : String(n);
  count.textContent = !shown || !shown.terms.length ? '' : !n ? 'No matches' : `${shown.now + 1} of ${of}`;
}
// What a screen reader hears: the count and the words around the current match, on one line. Written only when it says
// something else: a draw that changes nothing says nothing.
function tell() {
  const x = shown && shown.matches[shown.now];
  const text = !shown || !shown.terms.length ? '' : !shown.matches.length ? 'No matches' : `${count.textContent}: ${x ? around(x) : ''}`;
  if (said.textContent !== text) said.textContent = text;
}
// Up to 40 characters on either side of the match, in its paragraph (or line of a list, cell, block of code), without
// half a word at a cut end.
function around(x) {
  const block = x.node.parentElement.closest('p, li, td, th, pre, h1, h2, h3, h4, h5, h6, blockquote, .bubble, .prose') || x.node.parentElement;
  const r = document.createRange();
  r.setStart(block, 0); r.setEnd(x.range.startContainer, x.range.startOffset);
  const before = r.toString().replace(/\s+/g, ' ');
  r.setStart(x.range.endContainer, x.range.endOffset); r.setEnd(block, block.childNodes.length);
  const after = r.toString().replace(/\s+/g, ' ');
  let a = after, b = before;
  if (a.length > 40) { a = a.slice(0, 40); if (!/\s/.test(after[40])) a = a.replace(/\s+\S*$/, ''); a = a.trimEnd() + '…'; }
  if (b.length > 40) { b = b.slice(-40); if (!/\s/.test(before[before.length - 41])) b = b.replace(/^\S*\s+/, ''); b = '…' + b.trimStart(); }
  return (b + x.range.toString() + a).trim();
}
// The current match in the middle of the conversation (at once when motion is reduced, as ui/events.js wireThread does),
// and in sight in a block that scrolls sideways, such as a long line of code. A match in a long message of one's own
// that is folded behind Show more opens that fold first (ui/message.js unfold), so that the mark is in sight.
function toView() {
  const x = shown && shown.matches[shown.now];
  if (!x || !x.node.isConnected) return;
  unfold(x.node);
  const s = $('scroll');
  let r = x.range.getBoundingClientRect();
  if (!r.width && !r.height) return;
  // A block that scrolls within itself (a long line of code sideways, a pasted text of a question downwards) brings the
  // match into its own view first.
  for (let p = x.node.parentElement; p && p !== s; p = p.parentElement) {
    const pr = p.getBoundingClientRect(), cs = getComputedStyle(p);
    if (p.scrollWidth > p.clientWidth && /(auto|scroll)/.test(cs.overflowX) && (r.left < pr.left || r.right > pr.right)) p.scrollLeft += r.left - pr.left - pr.width / 3;
    if (p.scrollHeight > p.clientHeight && /(auto|scroll)/.test(cs.overflowY) && (r.top < pr.top || r.bottom > pr.bottom)) p.scrollTop += r.top - pr.top - pr.height / 3;
  }
  r = x.range.getBoundingClientRect();
  const sr = s.getBoundingClientRect(), still = document.documentElement.dataset.motion === 'reduce' || matchMedia('(prefers-reduced-motion: reduce)').matches;
  s.scrollTo({ top: s.scrollTop + (r.top - sr.top) - (sr.height - r.height) / 2, behavior: still ? 'instant' : 'smooth' });
}

// Opens Find in the open chat, or takes it there anew, with text to look for (none: the words looked for there last).
// from 'list': opened by a result of Search chats, at the first match from the top, with the focus in the box on a
// computer and nowhere on a phone (its keyboard stays down); when no message holds the words (the chat was found by its
// title or a label) Find stays closed, unless the chat is still being fetched whole (core/sync.js), where it goes to the
// first match once that is drawn. A chat without messages shows the start screen, where there is nothing to find. Gives
// whether Find is open.
export function openFind(text, { from = '' } = {}) {
  const c = current(), list = from === 'list';
  if (!c || !c.messages.length || $('thread').dataset.chat !== c.id) return false;
  make();
  const a = document.activeElement, back = a && a !== document.body && !bar.contains(a) ? a : null;
  if (shown && shown.chat !== c.id) closeFind(false);
  const q = text != null ? String(text) : shown ? shown.q : (!c.private && lastWords.get(c.id)) || '';
  // The same words again (Ctrl+F while Find is open) keep the current match; a result of the list starts at the top.
  const again = !list && !!shown && termsOf(q).join('\u0000') === shown.terms.join('\u0000');
  if (!shown) shown = { chat: c.id, q: '', terms: [], matches: [], now: -1, back: null, toFirst: false };
  // A result of the list on a phone gives the focus to nothing, and Close to nothing either: the message box, where
  // opening the chat put the focus, would bring the keyboard up.
  if (list && isSmall()) shown.back = null; else if (back) shown.back = back;
  clearTimeout(wait); wait = 0;
  field.value = q;
  if (again) { shown.q = q; keepWords(); if (stale()) refresh(); }
  else {
    const was = shown.matches[shown.now], at = !list && was && !was.range.collapsed ? was.range.cloneRange() : null;
    shown.q = q; shown.terms = termsOf(q); keepWords();
    shown.matches = collect(list);
    shown.now = list ? (shown.matches.length ? 0 : -1) : firstFrom(at);
  }
  if (list && !shown.matches.length && !c._slim) { closeFind(false); return false; }
  shown.toFirst = list && !shown.matches.length;
  bar.hidden = false;
  paint(); if (!again) toView(); tell();
  if (!list || !isSmall()) { field.focus({ preventScroll: true }); field.select(); }
  else if (document.activeElement && /^(INPUT|TEXTAREA)$/.test(document.activeElement.tagName)) document.activeElement.blur();
  return true;
}
// Ctrl+F (ui/shortcuts.js): Find opens, or takes the focus back to its box, in a chat with messages. A selection in the
// conversation of one line and at most 100 characters is what it looks for. A second Ctrl+F in the box is the browser's
// own find, as is Ctrl+F where there is no chat to look in, and in the canvas, a text of its own beside the chat that
// Find does not look in: false, and the key goes on to the browser. In a narrow window the list of chats lies over the
// chat: it goes first, as when a chat is picked in it, so that the box of Find is seen.
export function findHere() {
  const c = current(), a = document.activeElement;
  if (!c || !c.messages.length || $('thread').dataset.chat !== c.id) return false;
  if (field && a === field && findOpen()) return false;
  if (a && a.closest && a.closest('#canvas')) return false;
  if (menuEl) closeMenu();
  if (isSmall() && !$('app').classList.contains('side-closed')) setSide(true);
  return openFind(picked(), { from: 'keys' });
}
function picked() {
  const s = getSelection(), th = $('thread');
  if (!s || s.isCollapsed || !s.rangeCount || !th.contains(s.anchorNode) || !th.contains(s.focusNode)) return undefined;
  const t = String(s).trim();
  return t && t.length <= 100 && !/[\r\n]/.test(t) ? t : undefined;
}
// The next match (dir 1) or the one before (-1), round from the end to the start. What was typed and not yet looked for
// is looked for first, as a browser's find has it at once; matches whose words went from the page are made anew first.
export function findStep(dir) {
  if (!shown) return;
  let went = 0;
  if (wait) { clearTimeout(wait); wait = 0; query(); }
  else if (stale()) went = refresh();
  const n = shown.matches.length;
  // The current match went from the page (Edit message put its box there): the match that took its place is already
  // the next one that way, which the person has not seen yet.
  if (n && went !== dir) shown.now = shown.now < 0 ? (dir > 0 ? 0 : n - 1) : (shown.now + (dir < 0 ? -1 : 1) + n) % n;
  paint(); toView(); tell();
}
// Closes Find and takes its marks away. back: Esc or Close give the focus to what had it when Find opened, when that is
// still in the page and shown, else to the message box on a computer and nowhere on a phone. Without back (another chat
// is shown, or none) the focus stays where it is; only when it was in the bar does it go to the message box (on a
// computer), as when the title goes from under it (ui/thread.js paintTop).
export function closeFind(back = true) {
  if (!shown) return;
  const was = standIn(shown.back), had = !!bar && bar.contains(document.activeElement);
  clearTimeout(wait); wait = 0;
  shown = null; memo = new WeakMap();
  paint(); bar.hidden = true; count.textContent = ''; said.textContent = '';
  if (!back && !had) return;
  const to = back && was && seen(was) ? was : !isSmall() ? $('input') : null;
  if (to) to.focus({ preventScroll: true });
}
const seen = n => n.getClientRects().length > 0 && !n.closest('[inert]');
// What had the focus may have been drawn anew while Find was open (a row of the list after news of a sync or the end of
// a reply, a button of a message drawn whole): the one with its data-key, or its id, stands in for it, as in ui/menu.js
// and ui/sidebar.js.
function standIn(n) {
  if (!n || n.isConnected) return n;
  const key = n.dataset && n.dataset.key;
  if (key) return [...document.querySelectorAll('[data-key]')].find(x => x.dataset.key === key && seen(x)) || null;
  return n.id ? document.getElementById(n.id) : null;
}
// After every draw of the conversation (ui/thread.js renderThread): while Find is open in the chat shown, its matches
// are made again from the page, the current one found again, and the count follows. A chat that is no longer shown
// (another chat, New chat, a lock, a delete) closes it, and so does a chat left without messages, which shows the start
// screen, where the bar is not.
export function paintFind() {
  if (!shown) return;
  const c = current();
  if ($('thread').dataset.chat !== shown.chat || !c || !c.messages.length) { closeFind(false); return; }
  const first = shown.toFirst && !c._slim;
  refresh(first);
  if (first && shown.matches.length) { shown.toFirst = false; shown.now = 0; paint(); toView(); tell(); return; }
  paint(); tell();
}
// The line of the menu of a chat (main.js, right after Archive), which the title's menu and the palette's This chat
// show too: it opens that chat first when another one is open. The icon is drawn 16 px, as the other lines of the menu.
export const findEntry = c => ({ label: 'Find in chat', icon: I.search.replace('width="18" height="18"', 'width="16" height="16"'),
  run: () => { if (app.currentId !== c.id) openChat(c.id); openFind(undefined, { from: 'menu' }); } });

// The words looked for are what was said in the chats: forgotten at a lock and at a sign-out, and with a chat deleted.
// Find closes then as well, so that it holds nothing of a chat it was opened in.
const forget = () => { lastWords.clear(); closeFind(false); memo = new WeakMap(); };
on('keys-emptied', forget);
on('leaving', forget);
on('chats-deleted', ids => {
  if (!Array.isArray(ids)) { forget(); return; }
  for (const id of ids) lastWords.delete(id);
  if (shown && ids.includes(shown.chat)) closeFind(false);
});
