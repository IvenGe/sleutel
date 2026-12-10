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

if (window.DOMPurify) DOMPurify.addHook('afterSanitizeAttributes', n => { if (n.tagName === 'A') { n.setAttribute('target', '_blank'); n.setAttribute('rel', 'noopener noreferrer'); } });
if (window.marked) marked.use({ renderer: { code(code, infostring) { const { lang, file } = parseInfo(infostring); return `<pre><code class="language-${esc(lang)}"${file ? ` data-file="${esc(file)}"` : ''}>${esc(code)}</code></pre>\n`; } } });
export function mdToHtml(text) {
  if (window.marked && window.DOMPurify) {
    try { return DOMPurify.sanitize(marked.parse(text, { gfm: true, breaks: false, mangle: false, headerIds: false })); } catch {}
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
  return files;
}
