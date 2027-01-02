// Turns the text of a reply into what is shown: Markdown to safe HTML, formulas, tables, code blocks, files in a reply.
import { I } from '../core/icons.js';
import { el, esc } from '../core/dom.js';
import { bounded } from '../core/bounded.js';
import { on } from '../core/events.js';
import { current } from '../core/chats.js';
import { LSK } from '../core/storage.js';
import { toast } from './toast.js';
import { parseCsv, sheetsToXlsx } from '../files/xlsx.js';
import { tsvOf } from '../files/cells.js';
import { copyText, KIND_OF, KINDS, saveAs, saveFile, slug } from '../files/save.js';
import { loadScript, loadStyle } from '../files/libs.js';
import { fileOf, parseInfo } from './block-names.js';
import { mathOut } from './math.js';

// What the features do with the blocks of a reply is handed over by main.js as two lists, one for each thing that can
// be done with a block. In both, wants(b) says whether an entry has to do with block b, and the entries get their
// turn in the order of the list. b is the block: { lang, raw: its text, file: its file name, named: the reply chose
// that name, doc: the kind of document it is (or nothing), final: the reply is complete, ctx: { chat, m } when it is
// drawn in a message }.
//   setBlockDrawers   blocks that are shown as something else, a picture for example: { wants(b), draw(b) }.
//                     draw gives the element that stands in the place of the block, which is then no file of the
//                     reply. They are asked first, and the first one that wants a block draws it.
//   setBlockKinds     what is added to a block that is shown as a file: { wants(b), buttons(b), extend(b, frame) }.
//                     buttons gives the buttons for the row above the block, [{ label, icon, title, run(button) }].
//                     extend is called for a block shown as code, once it is in place: frame is { tools: the row of
//                     buttons, wrap: the box around the code }, and the kind may add to them or put the box in
//                     something else. A kind that has nothing for one of the two gives no buttons or does nothing.
let blockDrawers = [], blockKinds = [];
export function setBlockDrawers(list) { blockDrawers = list; }
export function setBlockKinds(list) { blockKinds = list; }

// What the HTML of a reply may keep. The page finds its own parts by id (the editor's fields, the message box) and
// draws them with classes and styles: a reply that had those, or a form or a control, could stand in for them, cover
// the page or be typed into. Pictures and sound would be fetched at once, and their address can carry what the chat
// holds to another site: the pass below makes a picture wait for a click, and a video or a sound gives way to a link
// that opens it in a new tab. Classes stay only as the language of a block of code (one class: a space would add a
// second, which could be one of the page's), data-file as its file name (blockOf reads both).
export const SANITIZE = Object.freeze({
  USE_PROFILES: Object.freeze({ html: true }), ALLOW_DATA_ATTR: false, ALLOW_ARIA_ATTR: false,
  FORBID_TAGS: Object.freeze(['style', 'form', 'input', 'button', 'textarea', 'select', 'option', 'label', 'dialog', 'video', 'audio', 'picture', 'source', 'track']),
  FORBID_ATTR: Object.freeze(['style', 'id', 'name', 'for', 'srcset', 'background', 'poster', 'role', 'tabindex']),
});
let keepPictures = false;      // for the one sanitize of mdToHtml(text, { pictures: true })
if (window.DOMPurify) {
  DOMPurify.addHook('uponSanitizeAttribute', (n, d) => {
    if (d.attrName === 'class') d.keepAttr = n.tagName === 'CODE' && /^language-\S*$/.test(d.attrValue);
    else if (d.attrName === 'data-file' && n.tagName === 'CODE') d.forceKeepAttr = true;
  });
  // A video or a sound from the web: a link to it in its place, named by its site, so that the person sees it was there.
  // The link comes after the element, where the sanitizer goes on and checks it as any link of the reply.
  DOMPurify.addHook('uponSanitizeElement', (n, d) => {
    if ((d.tagName !== 'video' && d.tagName !== 'audio') || !n.parentNode) return;
    const srcs = [n.getAttribute('src'), ...[...n.querySelectorAll('source')].map(x => x.getAttribute('src'))];
    let url = null;
    for (const src of srcs) { try { const u = new URL((src || '').trim()); if (/^https?:$/.test(u.protocol)) { url = u; break; } } catch {} }
    if (!url) return;
    const a = n.ownerDocument.createElement('a');
    a.setAttribute('href', url.href); a.setAttribute('title', url.href);
    a.textContent = `Open ${d.tagName === 'video' ? 'video' : 'sound'} from ${url.host}`;
    n.after(a);
  });
  DOMPurify.addHook('afterSanitizeAttributes', n => {
    if (n.tagName === 'A') { n.setAttribute('target', '_blank'); n.setAttribute('rel', 'noopener noreferrer'); return; }
    if (n.tagName !== 'IMG' || keepPictures) return;
    const src = (n.getAttribute('src') || '').trim();
    if (/^(data|blob):/i.test(src)) return;
    n.removeAttribute('src');
    // An address of the web, or one of this site: anything else (mailto:, ftp:) shows no picture.
    if (src && (/^https?:/i.test(src) || !/^[a-z][a-z\d+.-]*:/i.test(src))) n.setAttribute('data-remote', src);
  });
}
// A DOMPurify that cannot work in this browser gives back what it was given: then the text is shown as text.
const purifies = () => !!(window.DOMPurify && DOMPurify.isSupported);
if (window.marked) marked.use({ renderer: {
  code(code, infostring) { const { lang, file } = parseInfo(infostring); return `<pre><code class="language-${esc(lang)}"${file ? ` data-file="${esc(file)}"` : ''}>${esc(code)}</code></pre>\n`; },
  // A task list is read, not filled in: its boxes are characters, so that no control of a reply stands in the thread.
  checkbox(checked) { return checked ? '☑ ' : '☐ '; },
} });
// What a redraw would otherwise make again. The thread is drawn anew for every change (a message, a sync, a switch of
// chats), and a finished text reads the same each time, so what is costly to make of it is kept by what it is made
// from: the sanitized HTML of a text, by the text and the pictures option (the hooks above give the same HTML for the
// same two), and the highlighted HTML of a block of code, by its language and its code. What the page adds after that
// (tables, buttons, pictures, previews) is made on each draw, as it depends on the session. A text that is still being
// written is never kept: it is another text with every piece. The characters, counted with the keys, bound the memory:
// about 10 MB at most (mostly strings of one byte a character), however many chats are opened. That holds a coding chat
// of some 400 replies with two blocks of 30 lines each (highlighted HTML is some 4.5 times its code), or a chat of 2,000
// short messages. The HTML KaTeX makes of a formula (some 2 to 3 KB) is kept by its TeX as well, so that a text drawn
// anew while it is written, or one whose HTML went, draws its formulas from there. That HTML is mostly characters
// outside Latin-1, which a string holds at two bytes each, and it is kept twice (in the HTML of its text and by its
// TeX): with it, about 20 MB at most (measured: 13.5 MB for the HTML of texts and formulas at their bounds, with the
// highlighted code on top). KaTeX makes a reply of formulas larger, so the HTML kept holds some 80 replies of 20
// formulas each; a larger chat finds the part that was kept, as a coding chat larger than what is kept does. A draw is
// one round of the caches (core/bounded.js): the thread is drawn in order, at once, and a chat larger than what is kept
// still finds, on each redraw, the part that was kept, and only the rest is made again.
let draws = 0, drawing = false;
// A round lasts as long as the code that draws runs (the thread is drawn in one go), and ends before anything else runs.
const draw = () => { if (!drawing) { drawing = true; draws++; queueMicrotask(() => { drawing = false; }); } return draws; };
const madeHtml = bounded(4000, 4e6, draw), litCode = bounded(8000, 6e6, draw), drawnMath = bounded(4000, 4e6, draw);
// What was kept of a text goes with its chat: a chat deleted (here or on another device) leaves nothing of its words
// in the page. Locked, every chat is put away, and so is this: the unlock dialog that then shows (ui/lock.js showUnlock:
// Lock now, the idle lock, a passphrase asked by another device's change of the lock, a page that opens locked) empties the fields of Settings and
// says so with 'keys-emptied', as features/services.js hears it too. The replies that wait for KaTeX go as well.
export function forgetDrawn() { madeHtml.clear(); litCode.clear(); drawnMath.clear(); waitingMath.clear(); }
on('chats-deleted', forgetDrawn);
on('keys-emptied', forgetDrawn);
// A private chat is not saved and is gone once it is left (features/private.js): nothing drawn of it is kept. ctx names
// the chat of a message; a text drawn without one (the answers of other models under a reply, the canvas) is of the
// chat that is open.
const keeps = ctx => { const c = ctx ? ctx.chat : current(); return !(c && c.private); };

/* ---- formulas ---- */
// Markdown takes the backslashes of TeX for escapes (\{x\} shows as {x}), so the formulas of a text are taken out
// before Markdown reads it (ui/math.js), each with a placeholder of letters and digits that Markdown and the sanitizer
// keep as text, and are put back into the sanitized HTML as elements this page makes: drawn by KaTeX, or as written in
// a code span. KaTeX's HTML is not sanitized: it is made from the TeX alone, with these options, and nothing of it can
// link, load or run (trust: false draws \href, \url, \includegraphics and \html... as red text; the sizes it takes
// are bounded, a macro that calls itself without end stops, and a formula that defines a macro is not drawn: see
// DEFINES). Each formula is drawn with options of its own and no macros, so that a \gdef of one reaches no other, and
// what is kept of one does not depend on the order.
const KATEX_JS = 'https://cdnjs.cloudflare.com/ajax/libs/KaTeX/0.19.2/katex.min.js';
const KATEX_CSS = 'https://cdnjs.cloudflare.com/ajax/libs/KaTeX/0.19.2/katex.min.css';
// A command that trust: false does not run shows as its source in the page's own colour of an error, which reads on
// both themes (KaTeX's own, #cc0000, is 2.95:1 against a reply on the dark one).
const KATEX_OPTIONS = Object.freeze({ throwOnError: true, trust: false, strict: 'ignore', maxSize: 20, maxExpand: 1000, output: 'htmlAndMathml', errorColor: 'var(--danger)' });
// A text with more formulas shows the rest as written: drawing them all would hold the page up. So does a text whose
// formulas make more than MAX_MADE characters of HTML: KaTeX makes some 100 to 150 times as much HTML as TeX (a matrix
// of 35 by 35 is 8,600 characters and 1 MB of HTML, and 30 of them in a reply were 30 MB, made again at each draw of
// the chat), while 1,000 ordinary formulas make some 2 to 3 MB. What is drawn depends on the text alone, so that its
// HTML can be kept.
const MAX_DRAWN = 1000, MAX_MADE = 3e6;
const MAY_HAVE_MATH = /\$|\\[([]/;
const NOT_DRAWN = 'Sleutel could not draw this formula; this is how it was written.';
// KaTeX is fetched the first time a text has a formula, one load at a time. A load that fails (no connection, a file
// that does not have its hash) is not tried again for a minute: until then a formula shows as it was written, and the
// next draw after that tries again. It is ready only when both files loaded and it gives a function: an element of the
// page named katex is none.
const MATH_PAUSE = 60000;
let mathLoad = null, mathIn = false, mathFailed = -Infinity;
const mathReady = () => mathIn && !!window.katex && typeof window.katex.renderToString === 'function';
function loadMath() {
  if (mathLoad || mathReady() || Date.now() - mathFailed < MATH_PAUSE) return;
  mathLoad = Promise.all([loadScript(KATEX_JS), loadStyle(KATEX_CSS)]).then(() => !!window.katex && typeof window.katex.renderToString === 'function', () => false)
    .then(ok => { mathLoad = null; if (!ok) { mathFailed = Date.now(); return; } mathIn = true; redrawWaiting(); });
}
// maxExpand counts the expansions of a macro, not what each gives: a macro that a formula defines for itself can give
// a thousand tokens each of the 1,000 times (\def\a{xx...x}\a\a...: 1,400 characters that held the page up for half a
// minute). Such a formula is shown as written. Models seldom define macros in a reply, and each formula is drawn on
// its own anyway, so a definition would reach no other formula.
const DEFINES = /\\(?:[gex]?def|let|futurelet|global|long|(?:re)?newcommand|providecommand)(?![A-Za-z@])/;
// The HTML KaTeX makes of a formula, or null when it cannot draw it. keep: it is kept for the next draw (not for a
// private chat).
function katexHtml(tex, display, keep) {
  if (DEFINES.test(tex)) return null;
  const key = (display ? 'D' : 'i') + tex;
  let html = drawnMath.get(key);
  if (html !== undefined) return html;
  try { html = window.katex.renderToString(tex, { ...KATEX_OPTIONS, displayMode: display }); } catch { html = null; }
  if (keep) drawnMath.set(key, html);
  return html;
}
// Set when a text showed a formula as written because KaTeX was not there yet (renderProse reads it).
let mathWaited = false;
// The elements that hold a placeholder are those the sanitized HTML has: each is put back. In an attribute, only what
// the person reads (title, alt) gets the formula as written; any other attribute that holds one goes: an address of a
// link or a picture would carry it, and a class of a code (a formula with a space in it) could be one of the page's.
// In code, and in a template the page never shows, the formula is text as written: Markdown showed it as it is (an
// indented block, raw code). Anywhere else it becomes an element: drawn (withKatex), or a code span as written. A text
// node whose element shows what it holds as it is (a script or a style the sanitizer kept) loses the placeholder: the
// formula could end the element there. Gives [the HTML, whether a formula waits for KaTeX].
const RAW = new Set(['SCRIPT', 'STYLE', 'XMP', 'IFRAME', 'NOEMBED', 'NOFRAMES', 'NOSCRIPT', 'PLAINTEXT']);
function putMath(html, nonce, items, withKatex, keepMath) {
  const t = document.createElement('template'), doc = t.content.ownerDocument; t.innerHTML = html;
  const mark = 'M' + nonce, TOKEN = new RegExp(`M${nonce}(\\d+)Z`, 'g'), itemOf = n => items[Number(n)];
  const written = s => s.replace(TOKEN, (_, n) => itemOf(n) ? itemOf(n).source : '');
  const ready = withKatex && mathReady();
  let tried = 0, made = 0, waited = false;
  const asWritten = (it, title) => { const c = doc.createElement('code'); c.className = 'math-src' + (it.display ? ' is-display' : ''); c.textContent = it.source; if (title) c.title = title; return c; };
  const formula = it => {
    if (!it) return '';
    if (!withKatex || it.partial || it.long || tried >= MAX_DRAWN) return asWritten(it);
    tried++;
    if (!ready) { waited = true; loadMath(); return asWritten(it); }
    const drawn = katexHtml(it.tex, it.display, keepMath);
    if (drawn === null) return asWritten(it, NOT_DRAWN);
    if ((made += drawn.length) > MAX_MADE) { tried = MAX_DRAWN; return asWritten(it); }
    const s = doc.createElement('span'); s.className = 'math' + (it.display ? ' is-display' : ''); s.dataset.math = it.source; s.innerHTML = drawn;
    return s;
  };
  const walk = (root, code) => {
    for (const node of [...root.childNodes]) {
      if (node.nodeType === Node.TEXT_NODE) {
        if (!node.data.includes(mark)) continue;
        if (RAW.has(node.parentNode.nodeName)) node.data = node.data.replace(TOKEN, '');
        else if (code) node.data = written(node.data);
        else {
          const parts = []; let last = 0;
          for (const m of node.data.matchAll(TOKEN)) { parts.push(node.data.slice(last, m.index), formula(itemOf(m[1]))); last = m.index + m[0].length; }
          parts.push(node.data.slice(last));
          node.replaceWith(...parts.filter(x => x !== ''));
        }
      } else if (node.nodeType === Node.COMMENT_NODE) { if (node.data.includes(mark)) node.remove(); }
      else if (node.nodeType === Node.ELEMENT_NODE) {
        for (const a of [...node.attributes]) if (a.value.includes(mark)) { if (a.name === 'title' || a.name === 'alt') node.setAttribute(a.name, written(a.value)); else node.removeAttribute(a.name); }
        if (node.nodeName === 'TEMPLATE') walk(node.content, true);
        walk(node, code || node.nodeName === 'CODE' || node.nodeName === 'PRE');
      }
    }
  };
  walk(t.content, false);
  return [t.innerHTML, waited];
}
// A nonce for the placeholders of one text: a reply cannot know it, so it cannot write one.
const nonceOf = () => String.fromCharCode(...crypto.getRandomValues(new Uint8Array(12)).map(b => 97 + b % 26));

// pictures: keep the address of a picture from elsewhere, for a file of the person's own (files/save.js mdToPage);
// on the page such a picture waits for a click (renderProse). keep: the text is final, and its HTML is kept for the
// next time it is drawn. keepMath: what KaTeX makes of its formulas is kept (not for a private chat), also while it is
// written. formulas: drawn by KaTeX; without, each shows as written in a code span (a file that needs nothing from
// elsewhere). An HTML whose formulas wait for KaTeX is not kept: it is another HTML once KaTeX is there. open: true
// while the text is still being written, 'cut' when it was cut off while it was: a formula that has begun but not
// ended shows as written so far (ui/math.js), rather than as what Markdown would make of the half of it that came. Only
// while more can come (true) does the pass also wait for what comes next. Such a text is never kept.
export function mdToHtml(text, { pictures = false, keep = false, keepMath = false, formulas = true, open = false } = {}) {
  if (open) keep = false;
  if (window.marked && purifies()) {
    const math = MAY_HAVE_MATH.test(text) ? (formulas ? 'k' : 'n') : '-';
    const key = (pictures ? 'p' : '-') + math + text, had = keep ? madeHtml.get(key) : undefined;
    if (had !== undefined) return had;
    keepPictures = pictures;
    try {
      const nonce = math === '-' ? '' : nonceOf(), out = nonce ? mathOut(text, i => `M${nonce}${i}Z`, { open }) : { text, items: [] };
      let html = DOMPurify.sanitize(marked.parse(out.text, { gfm: true, breaks: false, mangle: false, headerIds: false }), SANITIZE), waited = false;
      if (out.items.length) [html, waited] = putMath(html, nonce, out.items, formulas, keepMath);
      if (waited) mathWaited = true;
      else if (keep) madeHtml.set(key, html);
      return html;
    } catch {} finally { keepPictures = false; }
  }
  // Offline fallback: code fences, inline code, bold, paragraphs.
  return esc(text).split(/```/).map((part, i) => {
    if (i % 2) { const nl = part.indexOf('\n'); const { lang, file } = parseInfo(nl > -1 ? part.slice(0, nl).replace(/&quot;|&#39;/g, '') : ''); return `<pre><code class="language-${lang}"${file ? ` data-file="${file}"` : ''}>${nl > -1 ? part.slice(nl + 1) : part}</code></pre>`; }
    return part.split(/\n{2,}/).filter(p => p.trim()).map(p => '<p>' + p.replace(/`([^`\n]+)`/g, '<code>$1</code>').replace(/\*\*([^*\n]+)\*\*/g, '<strong>$1</strong>').replace(/\n/g, '<br>') + '</p>').join('');
  }).join('');
}

/* ---- tables ---- */
// Each table of a text stands in a box that scrolls sideways where it is wider than the text. In a finished reply (bar:
// { ctx }) the box holds a bar above it as well, to take the table along: a table in a cell of another is part of that
// one, and a table of a document card has the card's own Download, so neither gets one. A reply that is still being
// written gets none: its next piece draws it anew. The markup has no ids, so that a text drawn again is the same HTML.
function wrapTables(root, bar) {
  let n = 0;
  root.querySelectorAll('table').forEach(t => {
    const outer = t.parentElement.closest('table'), w = el('div', 'table-wrap');
    t.replaceWith(w); w.appendChild(t);
    if (!bar || (outer && root.contains(outer))) return;
    const box = el('div', 'table-box'); w.replaceWith(box); box.append(tableBar(t, box, ++n, bar.ctx), w);
  });
  keepShort(root);
}
// A date, a code or the number of an invoice in a cell (2026-12-31, ABC-123, INV-2026-0001, 12:30, v1.2) stands on one
// line: a run of letters and digits joined by '-', '/', '.' or ':', of at most 16 characters between spaces (what
// stands around it, such as brackets or a comma after it, left aside), goes in a span.nobr, which index.html keeps
// whole. A longer run (a path, an address) still breaks, and so does a link. The text of the cell is the same: the
// table's Copy, a copy of a selection and the downloads (made from the text of the reply) read it as before, and Find
// finds the run, a text node of its own now (as a word in bold, it is searched apart from the words beside it).
const SHORT_RUN = /^[\p{L}\p{N}]+(?:[-/.:][\p{L}\p{N}]+)+$/u, SHORT_MOST = 16;
const SHORT_SKIP = 'a, pre, button, svg, .math, .katex, .nobr';
function keepShort(root) {
  const walk = document.createTreeWalker(root, NodeFilter.SHOW_TEXT), found = [];
  for (let n = walk.nextNode(); n; n = walk.nextNode()) {
    const p = n.parentElement;
    if (p && /[-/.:]/.test(n.data) && p.closest('td, th') && !p.closest(SHORT_SKIP)) found.push(n);
  }
  for (const n of found) {
    const parts = n.data.split(/(\s+)/), out = document.createDocumentFragment();
    let any = false, text = '';
    for (const part of parts) {
      // A part longer than a short run with a few brackets and marks around it is left as it is before the pattern
      // below reads it: that pattern backtracks over a long run of marks (a cell of 60,000 dots took seconds to draw).
      if (part.length > SHORT_MOST + 8) { text += part; continue; }
      const m = /^([([{"'“‘«]*)(.*?)([)\]}"'”’»,;:.!?]*)$/su.exec(part), core = m ? m[2] : '';
      if (!core || core.length > SHORT_MOST || !SHORT_RUN.test(core)) { text += part; continue; }
      any = true;
      text += m[1]; if (text) out.append(text); text = m[3];
      out.append(el('span', 'nobr')); out.lastChild.textContent = core;
    }
    if (!any) continue;
    if (text) out.append(text);
    n.replaceWith(out);
  }
}
// The bar: Copy, as tab-separated text that a spreadsheet takes in as the table (a selection loses the columns), and
// Download as Excel, the table as a sheet of its own. n is the number of the table among the bars of the text.
function tableBar(table, box, n, ctx) {
  const bar = el('div', 'table-bar');
  bar.append(
    toolButton({ label: 'Copy', name: 'Copy table', icon: I.copy, title: 'Copy the table as tab-separated text, to paste into a spreadsheet',
      run: b => copyText(tsvOf(rowsOf(table)), b, 'Copy') }),
    toolButton({ label: 'Download as Excel', icon: I.down, title: 'Download the table as an Excel file', run: () => tableToExcel(table, box, n, ctx) }));
  return bar;
}
// The file is named by the chat and the number of the table; its sheet by the heading right above the table, read as
// Download reply > Excel workbook reads it (files/xlsx.js), or else by the number. The chat is read at the click: a
// chat that was named after its first reply has its name by then.
async function tableToExcel(table, box, n, ctx) {
  const chat = (ctx && ctx.chat) || current(), file = `${slug(chat && chat.title)}-table-${n}.xlsx`, h = box.previousElementSibling;
  const name = (h && /^H[1-6]$/.test(h.nodeName) ? textOf(h).trim().replace(/^sheet\s*[:\-]?\s*/i, '') : '') || `Table ${n}`;
  toast(`Making ${file}…`);
  try { saveFile(file, await sheetsToXlsx([{ name, rows: rowsOf(table) }])); toast(`${file} downloaded`); }
  catch (e) {
    console.error(e);
    toast(e && e.message === 'load' ? 'The Excel converter could not load. Check your internet connection and try again.' : 'The Excel file could not be made from this table.');
  }
}
// The rows of a table as the text of their cells: its own rows, not those of a table in one of its cells. A cell that
// spans columns is followed by empty ones, so that the cells after it stay in their columns; one that spans rows is
// not repeated. No row is longer than a sheet is wide (16,384 columns), so the file stays one a spreadsheet opens.
const rowsOf = table => [...table.rows].map(r => [...r.cells].flatMap(c => [textOf(c).trim(), ...Array(Math.max(0, c.colSpan - 1)).fill('')]).slice(0, 16384));
// The text of a cell (or a heading) as the person reads it: a line break as a new line, a formula as it was written
// (a drawn one holds that in data-math, which only this page sets: the sanitizer keeps no data- attribute of a reply),
// a picture as its words, a button that stands in for one (Load picture) as nothing, and each block on a line of its
// own. What the reply hid (the hidden attribute) or what the browser does not show (the parentheses of a ruby, a
// datalist, what a closed details holds besides its summary) is left out: it would go into the spreadsheet unseen,
// and could make a formula of what shows (=B1*100 hidden before a 5). The table is on the page when it is read (a
// click on its bar), so the browser says what it shows.
const BLOCKS = new Set(['P', 'DIV', 'UL', 'OL', 'LI', 'PRE', 'BLOCKQUOTE', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'HR', 'DL', 'DT', 'DD', 'TABLE', 'CAPTION',
  'THEAD', 'TBODY', 'TFOOT', 'TR', 'TD', 'TH', 'FIGURE', 'FIGCAPTION', 'DETAILS', 'SUMMARY', 'SECTION', 'ARTICLE', 'ASIDE', 'HEADER', 'FOOTER', 'NAV', 'ADDRESS']);
function textOf(node) {
  let out = '';
  const line = () => { if (out && !out.endsWith('\n')) out += '\n'; };
  for (const c of node.childNodes) {
    if (c.nodeType === Node.TEXT_NODE) { if (!out.endsWith('\n') || c.data.trim()) out += c.data; }
    else if (c.nodeType !== Node.ELEMENT_NODE || c.nodeName === 'BUTTON' || c.hidden || (c.isConnected && c.checkVisibility && !c.checkVisibility())) continue;
    else if (c.nodeName === 'BR') out += '\n';
    else if (c.nodeName === 'DETAILS' && !c.open) { const s = [...c.children].find(x => x.nodeName === 'SUMMARY'); line(); if (s) out += textOf(s); line(); }
    else if (c.hasAttribute('data-math')) out += c.getAttribute('data-math');
    else if (c.nodeName === 'IMG') out += c.getAttribute('alt') || '';
    else if (BLOCKS.has(c.nodeName)) { line(); out += textOf(c); line(); }
    else out += textOf(c);
  }
  return out;
}

// A table or a block of a reply can stand in a link of the reply (an <a href> around it, which the sanitizer keeps): a
// click on a button the page put there (the bar of a table, the tools of a block, Load picture, Run, Preview) is the
// button's, not the link's, which would open the address the reply chose (under the privacy mask, with the real names
// put back). A middle click too. The page puts no button in a link of its own.
const inReplyLink = t => { const b = t instanceof Element && t.closest('button'); return !!b && !!b.closest('.prose a[href]'); };
for (const type of ['click', 'auxclick']) document.addEventListener(type, e => { if (inReplyLink(e.target)) e.preventDefault(); }, true);
// A button in the row above a block. d: { label, icon, title, run(button), cls, name }. name: what a screen reader
// calls it, where its words alone say less (Copy, above a table, is Copy table).
function toolButton(d) {
  const b = el('button', d.cls || 'code-copy', d.icon + `<span>${d.label}</span>`); b.type = 'button'; if (d.title) b.title = d.title;
  if (d.name) b.setAttribute('aria-label', d.name);
  b.addEventListener('click', () => d.run(b));
  return b;
}
// title: the tip, which the button needs where a narrow conversation shows only its icon (index.html).
const copyButton = (raw, title) => toolButton({ label: 'Copy', icon: I.copy, title, run: b => copyText(raw, b, 'Copy') });
// Wrap lines: whether the long lines of the code blocks wrap is a choice of this device, kept in this browser only (never
// a synced setting) under LSK('codeWrap') as 'on' or 'off'; without one they do not. It stands on the html element as
// data-code-wrap="on", under which index.html wraps every block (the code itself stays as it is: Copy and Download give
// it exactly), and it is put there as this module loads, before anything is drawn. Nothing that is kept of a drawing
// holds it (the HTML of texts and code here, the keys of ui/drawn.js): a button gets its aria-pressed when it is made,
// and each button made is told when the choice changes, also one that is out of the page at that moment (the element of
// a message that the thread puts back), for as long as it is kept anywhere.
const WRAP_KEY = () => LSK('codeWrap'), root = document.documentElement;
const WRAP_ICON = '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 6h16M4 12h13a3 3 0 0 1 0 6h-4M4 18h5"/><path d="m15 16-2 2 2 2"/></svg>';
const wrapOn = () => root.dataset.codeWrap === 'on';
try { if (localStorage.getItem(WRAP_KEY()) === 'on') root.dataset.codeWrap = 'on'; } catch { /* not kept: the lines do not wrap */ }
let wraps = [], wrapsAt = 256;
function setWrap(on) {
  if (on) root.dataset.codeWrap = 'on'; else delete root.dataset.codeWrap;
  try { localStorage.setItem(WRAP_KEY(), on ? 'on' : 'off'); } catch { /* for this page only */ }
  wraps = wraps.filter(r => { const b = r.deref(); if (b) b.setAttribute('aria-pressed', String(on)); return !!b; });
}
// The button pressed stays where it was on the screen: the blocks above it get longer or shorter, and the browser keeps
// the top of the screen in place, not the button, which went out of sight with the focus on it. Each box that scrolls
// around it (an answer of another model, the conversation, the page itself) is scrolled, from the nearest out, so that
// the button stands where it stood in that box: a box takes up what the blocks inside it moved, and a box that moved
// itself, with the blocks above it, is put back by the box around it. (Scrolling the nearest box by the whole move
// kept the button's place on the screen but hid it at the edge of an answer of another model.) A box that cannot
// scroll as far leaves the rest to the one around it.
const scrolls = p => p === document.scrollingElement || /^(auto|scroll)$/.test(getComputedStyle(p).overflowY);
const topOf = x => (x === document.scrollingElement ? 0 : x.getBoundingClientRect().top);
function keepInPlace(b, change) {
  const boxes = [];
  for (let p = b.parentElement; p; p = p.parentElement) if (scrolls(p)) boxes.push(p);
  const y = topOf(b), was = boxes.map(topOf);
  change();
  boxes.forEach((p, k) => { const moved = topOf(b) - topOf(p) - (y - was[k]); if (Math.abs(moved) >= 0.5) p.scrollTop += moved; });
}
function wrapButton() {
  const b = toolButton({ cls: 'code-copy code-wrap', label: 'Wrap lines', icon: WRAP_ICON, title: 'Wrap long lines in the code blocks on this device', run: b => keepInPlace(b, () => setWrap(!wrapOn())) });
  b.setAttribute('aria-pressed', String(wrapOn()));
  wraps.push(new WeakRef(b));
  if (wraps.length > wrapsAt) { wraps = wraps.filter(r => r.deref()); wrapsAt = Math.max(256, 2 * wraps.length); }
  return b;
}
const addButtons = (tools, kind, b) => kind.buttons(b).forEach(d => tools.appendChild(toolButton(d)));
// What a block of code is: its language, its text, the file it is, and where it is drawn.
function blockOf(code, final, n, used, ctx) {
  const lang = ([...code.classList].find(c => c.startsWith('language-')) || '').slice(9).toLowerCase();
  const raw = code.textContent.replace(/\n$/, '');
  return { lang, raw, ...fileOf({ lang, hint: code.dataset.file, raw }, n, used, KIND_OF), final, ctx };
}
// A block that is a document (Word, PDF, PowerPoint, Excel): shown as the document reads, with a button to get the file.
function docCard(b, kinds) {
  const { lang, raw, doc: kind, final } = b, base = b.file.split('/').pop();
  const card = el('div', 'code doc-card'), head = el('div', 'code-head'), tools = el('div', 'code-tools'), body = el('div', 'doc-body');
  const name = el('span', 'code-name', I.doc); const nm = el('span'); nm.textContent = base; name.appendChild(nm);
  tools.appendChild(copyButton(raw, 'Copy the text'));
  if (final) tools.appendChild(toolButton({ cls: 'doc-get', label: `Download ${KINDS[kind].label} file`, icon: I.down, run: () => saveAs(kind, base, raw, '', lang) }));
  kinds.forEach(k => addButtons(tools, k, b));
  if (kind === 'xlsx' && (['csv', 'tsv'].includes(lang) || !/^\s*\|.*\|\s*$/m.test(raw))) {
    const rows = parseCsv(raw).slice(0, 200);
    body.innerHTML = '<table>' + rows.map((r, i) => '<tr>' + r.map(c => `<${i ? 'td' : 'th'}>${esc(c)}</${i ? 'td' : 'th'}>`).join('') + '</tr>').join('') + '</table>';
  } else body.innerHTML = mdToHtml(raw, { keep: final && keeps(b.ctx), keepMath: keeps(b.ctx), open: !final || (cutOff(b.ctx) && 'cut') });
  wrapTables(body);
  head.append(name, tools); card.append(head, body);
  return card;
}
// Any other block: the code in a box with its name and its buttons. The kinds that want the block then add theirs.
function codeFrame(pre, code, b, kinds) {
  const { lang, raw, file, named, final } = b, base = file.split('/').pop();
  const wrap = el('div', 'code'), head = el('div', 'code-head'), tools = el('div', 'code-tools');
  const name = el('span', 'code-name' + (named ? ' is-file' : '')); name.textContent = named ? file : (lang || 'code'); name.title = name.textContent;
  tools.appendChild(copyButton(raw, 'Copy the code'));
  if (final) tools.appendChild(toolButton({ label: 'Download', icon: I.down, title: `Download ${base}`, run: () => { saveFile(base, raw + '\n'); toast(`${base} downloaded`); } }));
  tools.appendChild(wrapButton());
  head.append(name, tools); pre.replaceWith(wrap); wrap.append(head, pre);
  kinds.forEach(k => { addButtons(tools, k, b); k.extend(b, { tools, wrap }); });
  if (final && window.hljs) { const html = highlighted(lang, raw, keeps(b.ctx)); if (html !== null) code.innerHTML = html; }
}
// A block without a language (or with one highlight.js does not know) is guessed among the languages a reply mostly
// has, as highlight.js tries each one it is given: all of them would take long. A long block is shown as it is, as a
// guess at it costs more than it gives. Only the names this build of highlight.js knows are given.
const AUTO_NAMES = ['python', 'javascript', 'typescript', 'json', 'bash', 'sql', 'xml', 'css', 'java', 'c', 'cpp', 'csharp', 'go', 'rust', 'php', 'ruby', 'yaml', 'markdown'];
const AUTO_MAX = 5000;
let AUTO = null;
// The highlighted HTML of a block, or null when it is shown as it is; keep: it is kept for the next draw.
function highlighted(lang, raw, keep) {
  const known = !!lang && !!hljs.getLanguage(lang);
  if (!known && raw.length >= AUTO_MAX) return null;
  const key = (known ? lang : '') + '\n' + raw, had = litCode.get(key);
  if (had !== undefined) return had;
  let html;
  try {
    if (known) html = hljs.highlight(raw, { language: lang }).value;
    else { if (!AUTO) AUTO = AUTO_NAMES.filter(n => hljs.getLanguage(n)); html = hljs.highlightAuto(raw, AUTO).value; }
  } catch { return null; }
  if (keep) litCode.set(key, html);
  return html;
}
// A reply that was cut off (stopped, broken off by an error, at the length limit or by a refusal, or interrupted when
// the page closed) ends where it was cut: a formula it had begun shows as written so far, as it did while it was
// written, rather than as what Markdown makes of its half (\, as , and \{ as {). It is 'cut', not still being written:
// no more of it comes, so a $ that ends it closes its formula and a lone backtick in it is text, as in a finished reply.
const cutOff = ctx => { const m = ctx && ctx.m; return !!m && !!(m.stopped || m.error || m.unfinished || m.stopReason === 'max_tokens' || m.stopReason === 'refusal'); };
// Fills target and returns the files found in the reply: [{ name, text, kind, lang }]. ctx is { chat, m } when the
// text is that of a message in a chat, for the blocks that need to know where they are; it is left out elsewhere.
export function renderProse(target, text, final, ctx = null) {
  const keep = keeps(ctx);
  mathWaited = false;
  target.innerHTML = mdToHtml(text, { keep: final && keep, keepMath: keep, open: !final || (cutOff(ctx) && 'cut') });
  wrapTables(target, final ? { ctx } : null);
  const files = [], used = new Set();
  target.querySelectorAll('pre').forEach(pre => {
    const code = pre.querySelector('code'); if (!code) return;
    const b = blockOf(code, final, files.length, used, ctx);
    const drawer = blockDrawers.find(k => k.wants(b));
    if (drawer) { pre.replaceWith(drawer.draw(b)); return; }
    const kinds = blockKinds.filter(k => k.wants(b));
    used.add(b.file); files.push({ name: b.file, text: b.raw + '\n', kind: b.doc, lang: b.lang });
    if (b.doc) pre.replaceWith(docCard(b, kinds)); else codeFrame(pre, code, b, kinds);
  });
  askForPictures(target);
  waitForMath(target, text, final && keep && mathWaited, ctx);
  mathWaited = false;
  return files;
}

// The texts on the page that show a formula as written because KaTeX was not there yet, drawn again once it is
// (without a new message, a sync or a switch of chats in between, and also where the thread keeps what it drew):
// target -> [text, ctx, the draw it was drawn in]. Only a finished text of a chat that is kept: one that is still
// being written is drawn again with its next piece, and nothing of a private chat is held (its formulas are drawn
// at its next draw). A target that is no longer on the page is forgotten at the next text drawn, so that a page that
// cannot get KaTeX holds no more than it shows (one of the draw that runs is not on the page yet), and one that waited
// for the focus to leave it and was drawn anew elsewhere goes too.
const waitingMath = new Map();
function waitForMath(target, text, waits, ctx) {
  if (!waits && !waitingMath.size) return;
  const now = draw();
  for (const [t, w] of waitingMath) if (w[2] !== now && !t.isConnected) waitingMath.delete(t);
  if (waits) waitingMath.set(target, [text, ctx, now]); else waitingMath.delete(target);
}
// KaTeX is in: each text that waits is drawn again. One that holds the focus (a link of the reply, say) is drawn once
// the focus has left it, as a redraw would take the focus away: at the first focusout after which, a task later, the
// focus is elsewhere (a window that loses the focus keeps it, and the text waits on).
const leaving = new WeakSet();
function redrawWaiting() {
  for (const [target, [text, ctx]] of [...waitingMath]) {
    if (!target.isConnected) { waitingMath.delete(target); continue; }
    if (target.contains(document.activeElement)) { drawOnLeave(target); continue; }
    waitingMath.delete(target);
    renderProse(target, text, true, ctx);
  }
}
function drawOnLeave(target) {
  if (leaving.has(target)) return;
  leaving.add(target);
  const left = () => setTimeout(() => {
    if (target.isConnected && target.contains(document.activeElement)) return;
    target.removeEventListener('focusout', left); leaving.delete(target);
    const w = waitingMath.get(target);
    if (!w || !target.isConnected) { waitingMath.delete(target); return; }
    waitingMath.delete(target);
    renderProse(target, w[0], true, w[1]);
  });
  target.addEventListener('focusout', left);
}

// A formula drawn by KaTeX holds its TeX three times over (KaTeX's HTML, its MathML and the TeX in that), which the
// browser would copy as a jumble of letters. A copy of a selection that takes in a formula, or a part of one, gives
// each formula whole and as it was written, in the text and in the HTML of the copy; what is selected on the page
// stays as it is. A selection that touches no formula, and a copy in a field (the message box, an edit box), are the
// browser's own.
const inField = n => !!n && n.nodeType === Node.ELEMENT_NODE && (n.matches('input, textarea, select') || n.isContentEditable);
const formulaOf = n => { const e = n.nodeType === Node.ELEMENT_NODE ? n : n.parentElement; return e && e.closest('span.math[data-math]'); };
// What a copy holds that is no text, and that would load or run once the copy is put in the page to be read.
const NOT_TEXT = 'iframe, frame, object, embed, script, style, link, video, audio, canvas, template';
// The selection sel as the copy reads it, in a box of its own: each formula it takes in, or a part of, whole and as it
// was written, and without the bar above a table. touched says whether a formula was in it.
function selectionBox(sel) {
  const box = document.createElement('div');
  let touched = false;
  for (let i = 0; i < sel.rangeCount; i++) {
    const r = sel.getRangeAt(i).cloneRange(), a = formulaOf(r.startContainer), b = formulaOf(r.endContainer);
    if (a) r.setStartBefore(a);
    if (b) r.setEndAfter(b);
    const root = r.commonAncestorContainer, scope = root.querySelectorAll ? root : root.parentNode;
    if (a || b || [...scope.querySelectorAll('span.math[data-math]')].some(m => r.intersectsNode(m))) touched = true;
    box.appendChild(r.cloneContents());
  }
  asCopied(box);
  return { box, touched };
}
// What a copy holds of a reply: each formula as it was written, nothing that would load or run once the copy is put in a
// page, and not the bar above a table: its words are the page's (Copy, Download as Excel), not the reply's.
function asCopied(box) {
  box.querySelectorAll('span.math[data-math]').forEach(m => m.replaceWith(m.dataset.math));
  box.querySelectorAll(NOT_TEXT).forEach(x => x.remove());
  box.querySelectorAll('.table-bar').forEach(x => x.remove());
}
// The HTML of a drawn reply as Copy reply puts it on the clipboard beside its Markdown (files/save.js copyRich), for a
// mail or a document to paste formatted: what a copy of a selection of the whole reply holds (selectionBox), and less
// of the page. Without the head of a block of code (its name and its buttons: Run, Copy, Download, Wrap lines, Canvas),
// the box of a Python run, the frame of a preview (its code stays, as a block of code), the note of a picture block and
// any button the page put there. A picture becomes its words (its alt text), also one that waits for a click: a
// program that pastes would fetch it from its address, which tells that site that the reply was read, and can carry
// what the chat holds (why a picture waits for a click here). What the reply hid stays out, as on the page. prose: the
// .prose of a reply (box._prose); '' without one.
export function proseHtml(prose) {
  if (!prose || !prose.childNodes) return '';
  const box = document.createElement('div');
  for (const n of prose.childNodes) box.appendChild(n.cloneNode(true));
  const origin = [...prose.querySelectorAll('button.pic-load, a')], copies = [...box.querySelectorAll('button.pic-load, a')];
  copies.forEach((c, i) => { if (pictureAlts.has(origin[i])) c.replaceWith(pictureAlts.get(origin[i])); });
  box.querySelectorAll('img').forEach(x => x.replaceWith(x.getAttribute('alt') || ''));
  asCopied(box);
  box.querySelectorAll('.vis > .code[hidden]').forEach(x => { x.hidden = false; });
  box.querySelectorAll('.code-head, .run-out, button, [hidden]').forEach(x => x.remove());
  return box.innerHTML;
}
// innerText reads the box as it is laid out (a paragraph on lines of its own, the cells of a table apart), so it is on
// the page for that moment, where nobody sees or reaches it.
function boxText(box) {
  box.style.cssText = 'position:fixed;left:-100000px;top:0;pointer-events:none';
  box.inert = true; box.setAttribute('aria-hidden', 'true');
  document.body.appendChild(box);
  const text = box.innerText;
  box.remove();
  return text;
}
// The text of a selection as a copy of it reads, a formula as its TeX: Quote (ui/quote.js) puts it in the message box.
// Without the head of a code block (its language and its buttons: Run, Copy, Download, Canvas), whose words are the
// page's, as the bar above a table is: the code itself is quoted. A copy is read as before (copyFormulas).
export function selectionText(sel) {
  if (!sel || !sel.rangeCount) return '';
  const { box } = selectionBox(sel);
  box.querySelectorAll('.code-head').forEach(x => x.remove());
  return boxText(box);
}
function copyFormulas(e) {
  const sel = document.getSelection();
  if (!e.clipboardData || !sel || sel.isCollapsed || inField(document.activeElement) || inField(e.target)) return;
  const { box, touched } = selectionBox(sel);
  if (!touched) return;
  const html = box.innerHTML, text = boxText(box);
  e.clipboardData.setData('text/plain', text);
  e.clipboardData.setData('text/html', html);
  e.preventDefault();
}
document.addEventListener('copy', copyFormulas);

// A picture from elsewhere is fetched only when the person asks: its address tells that site when the chat is read,
// and can carry what the chat holds (under the privacy mask the real names are put back into a stored reply, its
// addresses too). Until then a button stands in its place, made here rather than in the HTML of the reply, which stays
// the same however often it is drawn. The button names the site, shows what the address carries after it, and its tip
// holds the whole address as it would be sent. A picture that was loaded is kept for the session (the oldest goes
// after 50), so that a redraw shows it without a click.
const shownPictures = new Map();           // address -> blob: URL
const MAX_PICTURE = 10 * 1024 * 1024, PICTURE_WAIT = 30000;
// Only pictures that cannot run anything: a blob: address takes the origin of this page, and an SVG or other XML
// picture opened in a tab of its own would run its scripts as Sleutel.
const PICTURE_TYPES = /^image\/(png|jpe?g|pjpeg|gif|webp|avif|bmp|apng|x-icon|vnd\.microsoft\.icon)$/;
function keepPicture(url, src) {
  shownPictures.delete(url); shownPictures.set(url, src);
  while (shownPictures.size > 50) { const [old, blob] = shownPictures.entries().next().value; shownPictures.delete(old); URL.revokeObjectURL(blob); }
}
// Gives { src: a blob: URL of the picture }, or { why } when there is none to show: the site does not let this page read
// it (no CORS) or cannot be reached ('refused'), it answered with an error ('status', with status), what it gave is no
// picture this page shows ('not-a-picture'), is too big ('too-big'), or did not all come within PICTURE_WAIT ('slow').
// No cookie goes with the request, and no address of Sleutel.
async function fetchPicture(url) {
  const stop = new AbortController(), timer = setTimeout(() => stop.abort(), PICTURE_WAIT);
  try {
    const res = await fetch(url, { mode: 'cors', credentials: 'omit', referrerPolicy: 'no-referrer', signal: stop.signal });
    const type = (res.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
    const none = why => { if (res.body) res.body.cancel().catch(() => {}); return { why, status: res.status }; };
    if (!res.ok) return none('status');
    if (!PICTURE_TYPES.test(type) || !res.body) return none('not-a-picture');
    if (Number(res.headers.get('content-length')) > MAX_PICTURE) return none('too-big');
    const reader = res.body.getReader(), parts = [];
    for (let size = 0; ;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.length;
      if (size > MAX_PICTURE) { reader.cancel().catch(() => {}); return { why: 'too-big' }; }
      parts.push(value);
    }
    return { src: URL.createObjectURL(new Blob(parts, { type })) };
  } catch { return { why: stop.signal.aborted ? 'slow' : 'refused' }; } finally { clearTimeout(timer); }
}
const NO_PICTURE = {
  refused: () => 'That site does not let Sleutel show the picture here.',
  status: r => `That site answered with error ${r.status} instead of the picture.`,
  'not-a-picture': () => 'That address gives no picture Sleutel can show here.',
  'too-big': () => 'That picture is larger than 10 MB.',
  slow: () => 'That site took more than 30 seconds to send the picture.',
};
// One load per address at a time: the buttons of an address on the page (the same picture twice, or a button drawn
// again while its picture is on the way: a sync after saving, the next message) wait for the same answer, and what
// went wrong is said once, when a link that stands in for the picture is on the page.
const loading = new Map();             // address -> { done: a Promise of what fetchPicture gave, links: [] }
function loadPicture(url) {
  const known = shownPictures.get(url);
  if (known) return { done: Promise.resolve({ src: known }), links: [] };
  let load = loading.get(url);
  if (!load) {
    load = { links: [] };
    load.done = fetchPicture(url).then(r => { loading.delete(url); if (r.src) keepPicture(url, r.src); return r; });
    loading.set(url, load);
    // The buttons that wait have their answer before this runs (setTimeout): their links are on the page by then.
    load.done.then(r => setTimeout(() => { if (!r.src && load.links.some(a => a.isConnected)) toast(`${NO_PICTURE[r.why](r)} Open picture shows it in a new tab.`); }));
  }
  return load;
}
// What an address carries after its site, as the person reads it under the button: what is encoded in it written out
// (a name reads as one), but a character that prints nothing or turns the text around kept as its code (control and
// format characters, tag characters, variation selectors and fillers). It is shown whole: a reply can make the start
// long so that what goes along comes last, and a phone has no tip.
const UNSEEN = /[\p{C}\p{Zl}\p{Zp}\u034f\u115f\u1160\u17b4\u17b5\u180b-\u180f\u2800\u3164\ufe00-\ufe0f\uffa0\u{e0100}-\u{e01ef}]/gu;
function carried(url) {
  const rest = url.pathname + url.search;
  if (rest === '/') return '';
  let text; try { text = decodeURI(rest); } catch { text = rest; }
  return text.replace(UNSEEN, c => { try { return encodeURIComponent(c); } catch { return 'U+' + c.codePointAt(0).toString(16).toUpperCase(); } });
}
const pictureButtons = new WeakMap();  // a button of askForPictures -> { url, start }
// The words of a picture that waits for a click, or that could not be loaded (its link Open picture): what a copy of the
// reply holds in its place (proseHtml).
const pictureAlts = new WeakMap();
function askForPictures(root) {
  root.querySelectorAll('img[data-remote]').forEach(img => {
    let url;
    try { url = new URL(img.dataset.remote, location.href); } catch { url = null; }
    if (!url || !/^https?:$/.test(url.protocol)) { img.remove(); return; }
    img.removeAttribute('data-remote');
    const known = shownPictures.get(url.href);
    if (known) { keepPicture(url.href, known); img.src = known; return; }
    const b = el('button', 'pic-load', I.image), words = el('span', 'pic-words'), what = el('span', 'pic-what'), rest = carried(url); b.type = 'button';
    what.textContent = `Load picture from ${url.host}`; words.appendChild(what);
    if (rest) { const more = el('span', 'pic-addr'); more.textContent = rest; words.appendChild(more); }
    b.appendChild(words);
    b.title = (img.alt ? img.alt + '\n' : '') + url.href;
    let busy = false;
    const start = () => {
      if (busy) return;
      busy = true; b.setAttribute('aria-busy', 'true');
      const load = loadPicture(url.href);
      load.done.then(r => {
        if (!b.isConnected) return;          // drawn again meanwhile: the button in its place has the same answer
        // What takes the place of the button takes its focus too, so that a keyboard goes on from there.
        const had = document.activeElement === b;
        if (r.src) { img.src = r.src; b.replaceWith(img); if (had) { img.tabIndex = -1; img.focus(); } return; }
        const a = el('a'); a.href = url.href; a.target = '_blank'; a.rel = 'noopener noreferrer'; a.textContent = 'Open picture'; a.title = url.href;
        pictureAlts.set(a, img.alt || '');
        b.replaceWith(a); load.links.push(a); if (had) a.focus();
      });
    };
    pictureButtons.set(b, { url: url.href, start }); pictureAlts.set(b, img.alt || '');
    // A picture can stand in a link: the click is the button's, not the link's. The other buttons of the address on
    // the page load with it.
    b.addEventListener('click', e => {
      e.preventDefault();
      for (const o of document.querySelectorAll('button.pic-load')) { const p = pictureButtons.get(o); if (p && p.url === url.href) p.start(); }
      start();
    });
    img.replaceWith(b);
    if (loading.has(url.href)) start();
  });
}
