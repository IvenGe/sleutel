// Turns the text of a reply into what is shown: Markdown to safe HTML, code blocks, files in a reply.
import { I } from '../core/icons.js';
import { el, esc } from '../core/dom.js';
import { app } from '../core/app.js';
import { toast } from './toast.js';
import { parseCsv } from '../files/xlsx.js';
import { copyText, KIND_OF, KINDS, saveAs, saveFile } from '../files/save.js';
import { fileOf, parseInfo } from './block-names.js';

// The special kinds of block: a picture drawn from a block, a button to open it in the canvas, a Run button for
// Python. main.js hands them over with setBlockKinds, in the order in which they get their turn. A kind is
//   { wants(b), draw(b), buttons(b), extend(b, frame) }       only wants is needed
// b is the block: { lang, raw: its text, file: its file name, named: the reply chose that name, doc: the kind of
// document it is (or nothing), final: the reply is complete, ctx: { chat, m } when it is drawn in a message }.
//   wants(b)           whether this kind has something to add to the block
//   draw(b)            the element that is shown instead of the block; the block is then not a file of the reply
//   buttons(b)         buttons for the row above the block: [{ label, icon, title, run(button) }]
//   extend(b, frame)   for a block shown as code, once it is in place: frame is { tools: the row of buttons,
//                      wrap: the box around the code }, and the kind may add to them or put the box in something else
let blockKinds = [];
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
const copyButton = raw => toolButton({ label: 'Copy', icon: I.copy, run: b => copyText(raw, b, 'Copy') });
const addButtons = (tools, kind, b) => { if (kind.buttons) kind.buttons(b).forEach(d => tools.appendChild(toolButton(d))); };
// What a block of code is: its language, its text, the file it is, and where it is drawn.
function blockOf(code, final, n, used) {
  const lang = ([...code.classList].find(c => c.startsWith('language-')) || '').slice(9).toLowerCase();
  const raw = code.textContent.replace(/\n$/, '');
  return { lang, raw, ...fileOf({ lang, hint: code.dataset.file, raw }, n, used, KIND_OF), final, ctx: app.proseCtx };
}
// A block that is a document (Word, PDF, PowerPoint, Excel): shown as the document reads, with a button to get the file.
function docCard(b, kinds) {
  const { lang, raw, file, doc: kind, final } = b;
  const card = el('div', 'code doc-card'), head = el('div', 'code-head'), tools = el('div', 'code-tools'), body = el('div', 'doc-body');
  const name = el('span', 'code-name', I.doc); const nm = el('span'); nm.textContent = file.split('/').pop(); name.appendChild(nm);
  tools.appendChild(copyButton(raw));
  if (final) tools.appendChild(toolButton({ cls: 'doc-get', label: `Download ${KINDS[kind].label} file`, icon: I.down, run: () => saveAs(kind, file.split('/').pop(), raw, '', lang) }));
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
  const { lang, raw, file, named, final } = b;
  const wrap = el('div', 'code'), head = el('div', 'code-head'), tools = el('div', 'code-tools');
  const name = el('span', 'code-name' + (named ? ' is-file' : '')); name.textContent = named ? file : (lang || 'code'); name.title = name.textContent;
  tools.appendChild(copyButton(raw));
  if (final) tools.appendChild(toolButton({ label: 'Download', icon: I.down, title: `Download ${file.split('/').pop()}`, run: () => { saveFile(file.split('/').pop(), raw + '\n'); toast(`${file.split('/').pop()} downloaded`); } }));
  head.append(name, tools); pre.replaceWith(wrap); wrap.append(head, pre);
  kinds.forEach(k => { addButtons(tools, k, b); if (k.extend) k.extend(b, { tools, wrap }); });
  if (final && window.hljs) { try { if (lang && hljs.getLanguage(lang)) code.innerHTML = hljs.highlight(raw, { language: lang }).value; else if (raw.length < 20000) code.innerHTML = hljs.highlightAuto(raw).value; } catch {} }
}
// Fills target and returns the files found in the reply: [{ name, text, kind, lang }]
export function renderProse(target, text, final) {
  target.innerHTML = mdToHtml(text);
  wrapTables(target);
  const files = [], used = new Set();
  target.querySelectorAll('pre').forEach(pre => {
    const code = pre.querySelector('code'); if (!code) return;
    const b = blockOf(code, final, files.length, used), kinds = blockKinds.filter(k => k.wants(b));
    const instead = kinds.find(k => k.draw);
    if (instead) { pre.replaceWith(instead.draw(b)); return; }
    used.add(b.file); files.push({ name: b.file, text: b.raw + '\n', kind: b.doc, lang: b.lang });
    if (b.doc) pre.replaceWith(docCard(b, kinds)); else codeFrame(pre, code, b, kinds);
  });
  return files;
}
