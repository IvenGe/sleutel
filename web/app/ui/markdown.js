// Turns the text of a reply into what is shown: Markdown to safe HTML, code blocks, files in a reply.
import { I } from '../core/icons.js';
import { el, esc } from '../core/dom.js';
import { app } from '../core/app.js';
import { toast } from './toast.js';
import { parseCsv } from '../files/xlsx.js';
import { copyText, KIND_OF, KINDS, saveAs, saveFile } from '../files/save.js';
import { imageCard, visualCard } from '../features/visuals.js';
import { openCanvas } from '../features/canvas.js';
import { runUi } from '../features/python.js';

if (window.DOMPurify) DOMPurify.addHook('afterSanitizeAttributes', n => { if (n.tagName === 'A') { n.setAttribute('target', '_blank'); n.setAttribute('rel', 'noopener noreferrer'); } });
const EXT = { python: 'py', py: 'py', javascript: 'js', js: 'js', jsx: 'jsx', typescript: 'ts', ts: 'ts', tsx: 'tsx', html: 'html', css: 'css', scss: 'scss', json: 'json', bash: 'sh', sh: 'sh', shell: 'sh', zsh: 'sh', powershell: 'ps1', bat: 'bat', sql: 'sql', yaml: 'yml', yml: 'yml', toml: 'toml', ini: 'ini', markdown: 'md', md: 'md', java: 'java', c: 'c', cpp: 'cpp', 'c++': 'cpp', csharp: 'cs', cs: 'cs', go: 'go', rust: 'rs', php: 'php', ruby: 'rb', swift: 'swift', kotlin: 'kt', xml: 'xml', svg: 'svg', csv: 'csv', tex: 'tex', latex: 'tex', r: 'r', lua: 'lua', text: 'txt', txt: 'txt', plaintext: 'txt', dockerfile: 'Dockerfile', makefile: 'Makefile' };
const FILE_RE = /^[\w.\-\/ ()\[\]@+]*[\w\-]\.[A-Za-z0-9]{1,8}$|^(Dockerfile|Makefile)$/;
function parseInfo(info) {
  info = (info || '').trim(); let lang = info, file = '';
  const m = info.match(/^([^\s:]*)[\s:]+(.+)$/);
  if (m) { lang = m[1]; file = m[2].replace(/^(title|filename|file|name|path)\s*=\s*/i, '').replace(/^["'`{]+|["'`}]+$/g, '').trim(); }
  if (!FILE_RE.test(file)) file = '';
  if (!file && /^[\w\-]+\.[A-Za-z0-9]{1,8}$/.test(lang)) { file = lang; lang = file.split('.').pop(); }
  return { lang, file };
}
const firstLineName = code => { const m = code.split('\n', 1)[0].match(/^\s*(?:#|\/\/|--|;|\/\*|<!--)\s*(?:file(?:name)?\s*:\s*)?([\w.\-\/]+\.[A-Za-z0-9]{1,8})\s*(?:\*\/|-->)?\s*$/); return m ? m[1] : ''; };
const safePath = f => f.replace(/\\/g, '/').split('/').filter(x => x && x !== '.' && x !== '..').join('/');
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
// Fills target and returns the files found in the reply: [{ name, text }]
export function renderProse(target, text, final) {
  target.innerHTML = mdToHtml(text);
  target.querySelectorAll('table').forEach(t => { const w = el('div', 'table-wrap'); t.replaceWith(w); w.appendChild(t); });
  const files = [], used = new Set();
  target.querySelectorAll('pre').forEach(pre => {
    const code = pre.querySelector('code'); if (!code) return;
    const lang = ([...code.classList].find(c => c.startsWith('language-')) || '').slice(9).toLowerCase();
    const raw = code.textContent.replace(/\n$/, '');
    if (lang === 'image' || lang === 'imagine' || lang === 'picture') { pre.replaceWith(imageCard(raw, final)); return; }
    let file = safePath(code.dataset.file || firstLineName(raw)), named = !!file;
    if (!file) { const ext = EXT[lang] || 'txt'; file = /^[A-Z]/.test(ext) ? ext : `file-${files.length + 1}.${ext}`; }
    const kind = KIND_OF[(file.match(/\.([A-Za-z0-9]+)$/) || [])[1]?.toLowerCase()] || KIND_OF[lang], isDoc = !!kind;
    if (isDoc) { file = (named ? file.replace(/\.[A-Za-z0-9]+$/, '') : { docx: 'document', pdf: 'document', pptx: 'presentation', xlsx: 'workbook' }[kind]) + '.' + kind; named = true; }
    if (used.has(file)) { const dot = file.lastIndexOf('.'); file = dot > 0 ? `${file.slice(0, dot)}-${files.length + 1}${file.slice(dot)}` : `${file}-${files.length + 1}`; }
    used.add(file); files.push({ name: file, text: raw + '\n', kind, lang });
    if (isDoc) {
      const card = el('div', 'code doc-card'), head = el('div', 'code-head'), tools = el('div', 'code-tools'), body = el('div', 'doc-body');
      const name = el('span', 'code-name', I.doc); const nm = el('span'); nm.textContent = file.split('/').pop(); name.appendChild(nm);
      const copy = el('button', 'code-copy', I.copy + '<span>Copy</span>'); copy.type = 'button'; copy.addEventListener('click', () => copyText(raw, copy, 'Copy'));
      tools.appendChild(copy);
      if (final) { const dl = el('button', 'doc-get', I.down + `<span>Download ${KINDS[kind].label} file</span>`); dl.type = 'button'; dl.addEventListener('click', () => saveAs(kind, file.split('/').pop(), raw, '', lang)); tools.appendChild(dl); }
      if (final && app.proseCtx && kind !== 'xlsx') { const ctxc = app.proseCtx, cvb = el('button', 'code-copy', I.canvasIco + '<span>Canvas</span>'); cvb.type = 'button'; cvb.addEventListener('click', () => openCanvas(ctxc.chat, { title: file.split('/').pop(), kind: 'doc', text: raw, file })); tools.appendChild(cvb); }
      if (kind === 'xlsx' && (['csv', 'tsv'].includes(lang) || !/^\s*\|.*\|\s*$/m.test(raw))) {
        const rows = parseCsv(raw).slice(0, 200);
        body.innerHTML = '<table>' + rows.map((r, i) => '<tr>' + r.map(c => `<${i ? 'td' : 'th'}>${esc(c)}</${i ? 'td' : 'th'}>`).join('') + '</tr>').join('') + '</table>';
      } else body.innerHTML = mdToHtml(raw);
      body.querySelectorAll('table').forEach(t => { const w = el('div', 'table-wrap'); t.replaceWith(w); w.appendChild(t); });
      head.append(name, tools); card.append(head, body); pre.replaceWith(card);
      return;
    }
    const wrap = el('div', 'code'), head = el('div', 'code-head'), tools = el('div', 'code-tools');
    const name = el('span', 'code-name' + (named ? ' is-file' : '')); name.textContent = named ? file : (lang || 'code'); name.title = name.textContent;
    const copy = el('button', 'code-copy', I.copy + '<span>Copy</span>'); copy.type = 'button';
    copy.addEventListener('click', () => copyText(raw, copy, 'Copy'));
    tools.appendChild(copy);
    if (final) {
      const dl = el('button', 'code-copy', I.down + '<span>Download</span>'); dl.type = 'button'; dl.title = `Download ${file.split('/').pop()}`;
      dl.addEventListener('click', () => { saveFile(file.split('/').pop(), raw + '\n'); toast(`${file.split('/').pop()} downloaded`); });
      tools.appendChild(dl);
    }
    if (final && app.proseCtx) { const ctxc = app.proseCtx, cvb = el('button', 'code-copy', I.canvasIco + '<span>Canvas</span>'); cvb.type = 'button'; cvb.title = 'Open in the canvas to edit with Sleutel'; cvb.addEventListener('click', () => openCanvas(ctxc.chat, { title: file.split('/').pop(), kind: /^(markdown|md|text|txt|plain)$/i.test(lang || '') || /\.(md|txt)$/i.test(file) ? 'doc' : 'code', lang, text: raw, file })); tools.appendChild(cvb); }
    head.append(name, tools); pre.replaceWith(wrap); wrap.append(head, pre);
    if (final && app.proseCtx && /^(python|py|python3)$/i.test(lang || '')) runUi(app.proseCtx.chat, app.proseCtx.m, raw, tools, wrap);
    const vkind = lang === 'mermaid' || /\.mmd$/i.test(file) ? 'mermaid' : lang === 'svg' || /\.svg$/i.test(file) || (lang === 'xml' && /^\s*<svg[\s>]/i.test(raw)) ? 'svg'
      : (lang === 'html' || /\.html?$/i.test(file)) && /<(svg|div|section|body|table|canvas|style|main|header)[\s>]/i.test(raw) ? 'html' : '';
    if (vkind && final) { const card = visualCard(raw, vkind, named ? file.split('/').pop() : { mermaid: 'diagram.mmd', svg: 'drawing.svg', html: 'page.html' }[vkind], wrap); wrap.replaceWith(card); card.appendChild(wrap); wrap.hidden = true; }
    if (final && window.hljs) { try { if (lang && hljs.getLanguage(lang)) code.innerHTML = hljs.highlight(raw, { language: lang }).value; else if (raw.length < 20000) code.innerHTML = hljs.highlightAuto(raw).value; } catch {} }
  });
  return files;
}
