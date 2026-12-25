// Turns the text of a reply into what is shown: Markdown to safe HTML, code blocks, files in a reply.
import { I } from '../core/icons.js';
import { el, esc } from '../core/dom.js';
import { bounded } from '../core/bounded.js';
import { on } from '../core/events.js';
import { current } from '../core/chats.js';
import { toast } from './toast.js';
import { parseCsv } from '../files/xlsx.js';
import { copyText, KIND_OF, KINDS, saveAs, saveFile } from '../files/save.js';
import { fileOf, parseInfo } from './block-names.js';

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
// short messages. A draw is one round of the caches (core/bounded.js): the thread is drawn in order, at once, and a
// chat larger than what is kept still finds, on each redraw, the part that was kept, and only the rest is made again.
let draws = 0, drawing = false;
// A round lasts as long as the code that draws runs (the thread is drawn in one go), and ends before anything else runs.
const draw = () => { if (!drawing) { drawing = true; draws++; queueMicrotask(() => { drawing = false; }); } return draws; };
const madeHtml = bounded(4000, 4e6, draw), litCode = bounded(8000, 6e6, draw);
// What was kept of a text goes with its chat: a chat deleted (here or on another device) leaves nothing of its words
// in the page. Locked, every chat is put away, and so is this: the unlock dialog that then shows (ui/lock.js showUnlock:
// Lock now, the idle lock, a passphrase asked by another device's change of the lock, a page that opens locked) empties the fields of Settings and
// says so with 'keys-emptied', as features/services.js hears it too.
export function forgetDrawn() { madeHtml.clear(); litCode.clear(); }
on('chats-deleted', forgetDrawn);
on('keys-emptied', forgetDrawn);
// A private chat is not saved and is gone once it is left (features/private.js): nothing drawn of it is kept. ctx names
// the chat of a message; a text drawn without one (the answers of other models under a reply, the canvas) is of the
// chat that is open.
const keeps = ctx => { const c = ctx ? ctx.chat : current(); return !(c && c.private); };
// pictures: keep the address of a picture from elsewhere, for a file of the person's own (files/save.js mdToPage);
// on the page such a picture waits for a click (renderProse). keep: the text is final, and its HTML is kept for the
// next time it is drawn.
export function mdToHtml(text, { pictures = false, keep = false } = {}) {
  if (window.marked && purifies()) {
    const key = (pictures ? 'p' : '-') + text, had = keep ? madeHtml.get(key) : undefined;
    if (had !== undefined) return had;
    keepPictures = pictures;
    try {
      const html = DOMPurify.sanitize(marked.parse(text, { gfm: true, breaks: false, mangle: false, headerIds: false }), SANITIZE);
      if (keep) madeHtml.set(key, html);
      return html;
    } catch {} finally { keepPictures = false; }
  }
  // Offline fallback: code fences, inline code, bold, paragraphs.
  return esc(text).split(/```/).map((part, i) => {
    if (i % 2) { const nl = part.indexOf('\n'); const { lang, file } = parseInfo(nl > -1 ? part.slice(0, nl).replace(/&quot;|&#39;/g, '') : ''); return `<pre><code class="language-${lang}"${file ? ` data-file="${file}"` : ''}>${nl > -1 ? part.slice(nl + 1) : part}</code></pre>`; }
    return part.split(/\n{2,}/).filter(p => p.trim()).map(p => '<p>' + p.replace(/`([^`\n]+)`/g, '<code>$1</code>').replace(/\*\*([^*\n]+)\*\*/g, '<strong>$1</strong>').replace(/\n/g, '<br>') + '</p>').join('');
  }).join('');
}
const wrapTables = root => root.querySelectorAll('table').forEach(t => { const w = el('div', 'table-wrap'); t.replaceWith(w); w.appendChild(t); });
// A button in the row above a block. d: { label, icon, title, run(button), cls }.
function toolButton(d) {
  const b = el('button', d.cls || 'code-copy', d.icon + `<span>${d.label}</span>`); b.type = 'button'; if (d.title) b.title = d.title;
  b.addEventListener('click', () => d.run(b));
  return b;
}
// title: the tip, which the button needs where a narrow conversation shows only its icon (index.html).
const copyButton = (raw, title) => toolButton({ label: 'Copy', icon: I.copy, title, run: b => copyText(raw, b, 'Copy') });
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
  } else body.innerHTML = mdToHtml(raw, { keep: final && keeps(b.ctx) });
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
// Fills target and returns the files found in the reply: [{ name, text, kind, lang }]. ctx is { chat, m } when the
// text is that of a message in a chat, for the blocks that need to know where they are; it is left out elsewhere.
export function renderProse(target, text, final, ctx = null) {
  target.innerHTML = mdToHtml(text, { keep: final && keeps(ctx) });
  wrapTables(target);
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
  return files;
}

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
        b.replaceWith(a); load.links.push(a); if (had) a.focus();
      });
    };
    pictureButtons.set(b, { url: url.href, start });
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
