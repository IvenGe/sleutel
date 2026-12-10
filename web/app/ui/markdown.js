// Turns the text of a reply into what is shown: Markdown to safe HTML, code blocks, files in a reply.
import { I } from '../core/icons.js';
import { el, esc } from '../core/dom.js';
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
// holds to another site: the pass below makes a picture wait for a click, the rest goes. Classes stay only as the
// language of a block of code, data-file as its file name (blockOf reads both).
export const SANITIZE = Object.freeze({
  USE_PROFILES: Object.freeze({ html: true }), ALLOW_DATA_ATTR: false, ALLOW_ARIA_ATTR: false,
  FORBID_TAGS: Object.freeze(['style', 'form', 'input', 'button', 'textarea', 'select', 'option', 'label', 'dialog', 'video', 'audio', 'picture', 'source', 'track']),
  FORBID_ATTR: Object.freeze(['style', 'id', 'name', 'for', 'srcset', 'background', 'poster', 'role', 'tabindex']),
});
let keepPictures = false;      // for the one sanitize of mdToHtml(text, { pictures: true })
if (window.DOMPurify) {
  DOMPurify.addHook('uponSanitizeAttribute', (n, d) => {
    if (d.attrName === 'class') d.keepAttr = n.tagName === 'CODE' && /^language-[\w+#.-]*$/.test(d.attrValue);
    else if (d.attrName === 'data-file' && n.tagName === 'CODE') d.forceKeepAttr = true;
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
// pictures: keep the address of a picture from elsewhere, for a file of the person's own (files/save.js mdToPage);
// on the page such a picture waits for a click (renderProse).
export function mdToHtml(text, { pictures = false } = {}) {
  if (window.marked && purifies()) {
    keepPictures = pictures;
    try { return DOMPurify.sanitize(marked.parse(text, { gfm: true, breaks: false, mangle: false, headerIds: false }), SANITIZE); } catch {} finally { keepPictures = false; }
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
  } else body.innerHTML = mdToHtml(raw);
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
  if (final && window.hljs) { try { if (lang && hljs.getLanguage(lang)) code.innerHTML = hljs.highlight(raw, { language: lang }).value; else if (raw.length < 20000) code.innerHTML = hljs.highlightAuto(raw).value; } catch {} }
}
// Fills target and returns the files found in the reply: [{ name, text, kind, lang }]. ctx is { chat, m } when the
// text is that of a message in a chat, for the blocks that need to know where they are; it is left out elsewhere.
export function renderProse(target, text, final, ctx = null) {
  target.innerHTML = mdToHtml(text);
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
// and can carry what the chat holds. Until then a button stands in its place, made here rather than in the HTML of the
// reply, which stays the same however often it is drawn. A picture that was loaded is kept for the session (the oldest
// goes after 50), so that a redraw shows it without a click.
const shownPictures = new Map();           // address -> blob: URL
const MAX_PICTURE = 10 * 1024 * 1024;
// Only pictures that cannot run anything: a blob: address takes the origin of this page, and an SVG or other XML
// picture opened in a tab of its own would run its scripts as Sleutel.
const PICTURE_TYPES = /^image\/(png|jpe?g|pjpeg|gif|webp|avif|bmp|apng|x-icon|vnd\.microsoft\.icon)$/;
function keepPicture(url, src) {
  shownPictures.delete(url); shownPictures.set(url, src);
  while (shownPictures.size > 50) { const [old, blob] = shownPictures.entries().next().value; shownPictures.delete(old); URL.revokeObjectURL(blob); }
}
// Gives a blob: URL of the picture, or null when the site does not let this page read it (no CORS), or what it gives is
// no picture or is too big. No cookie goes with the request, and no address of Sleutel.
async function fetchPicture(url) {
  try {
    const res = await fetch(url, { mode: 'cors', credentials: 'omit', referrerPolicy: 'no-referrer' });
    const type = (res.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
    if (!res.ok || !PICTURE_TYPES.test(type) || !res.body) return null;
    const reader = res.body.getReader(), parts = [];
    for (let size = 0; ;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.length;
      if (size > MAX_PICTURE) { reader.cancel().catch(() => {}); return null; }
      parts.push(value);
    }
    return URL.createObjectURL(new Blob(parts, { type }));
  } catch { return null; }
}
function askForPictures(root) {
  root.querySelectorAll('img[data-remote]').forEach(img => {
    let url;
    try { url = new URL(img.dataset.remote, location.href); } catch { url = null; }
    if (!url || !/^https?:$/.test(url.protocol)) { img.remove(); return; }
    img.removeAttribute('data-remote');
    const known = shownPictures.get(url.href);
    if (known) { keepPicture(url.href, known); img.src = known; return; }
    const b = el('button', 'pic-load', I.image), words = el('span'); b.type = 'button';
    words.textContent = `Load picture from ${url.host}`; b.appendChild(words);
    if (img.alt) b.title = img.alt;
    let busy = false;
    // A picture can stand in a link: the click is the button's, not the link's.
    b.addEventListener('click', async e => {
      e.preventDefault();
      if (busy) return;
      busy = true; b.setAttribute('aria-busy', 'true');
      const src = shownPictures.get(url.href) || await fetchPicture(url.href);
      // What takes the place of the button takes its focus too, so that a keyboard goes on from there.
      const had = document.activeElement === b;
      if (src) { keepPicture(url.href, src); img.src = src; b.replaceWith(img); if (had) { img.tabIndex = -1; img.focus(); } return; }
      const a = el('a'); a.href = url.href; a.target = '_blank'; a.rel = 'noopener noreferrer'; a.textContent = 'Open picture';
      b.replaceWith(a); if (had) a.focus();
      toast('That site does not let Sleutel show the picture here. Open picture shows it in a new tab.');
    });
    img.replaceWith(b);
  });
}
