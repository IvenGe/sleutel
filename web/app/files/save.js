// Saving what a reply holds as a file: which kinds there are, and the download itself.
import { I } from '../core/icons.js';
import { el, esc } from '../core/dom.js';
import { S } from '../core/settings.js';
import { answerOf, plainText } from '../core/chats.js';
import { pastedText } from '../core/message.js';
import { toast } from '../ui/toast.js';
import { modelName } from '../chat/models.js';
import { canDocx, mdToDocx } from './docx.js';
import { mdToPdf } from './pdf.js';
import { mdToPptx } from './pptx.js';
import { toXlsx } from './xlsx.js';
import { closeFence } from './fences.js';
import { mdToHtml } from '../ui/markdown.js';
import { linesOf } from '../ui/composer.js';

/* ---- Markdown -> standalone web page ---- */
// The page is the person's own file: its pictures keep their addresses (in Sleutel they wait for a click, ui/markdown.js),
// and its formulas show as written, in code spans, so that it needs nothing from elsewhere to be read.
export const mdToPage = (md, title) => `<!DOCTYPE html>\n<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${esc(title || 'Document')}</title><style>body{font:16px/1.6 Georgia,serif;max-width:46rem;margin:3rem auto;padding:0 1.25rem;color:#222}h1,h2,h3,h4{font-family:system-ui,sans-serif;line-height:1.25;color:#1f3864}pre{background:#f2f2f2;padding:.8rem 1rem;border-radius:8px;overflow-x:auto}code{font:.85em ui-monospace,Consolas,monospace;background:#f2f2f2;padding:.1em .3em;border-radius:4px}pre code{padding:0}table{border-collapse:collapse}th,td{border:1px solid #bfbfbf;padding:.35rem .7rem;text-align:left}th{background:#ededed}blockquote{border-left:3px solid #bfbfbf;margin-left:0;padding-left:1rem;color:#595959}a{color:#0563c1}</style></head><body>\n${mdToHtml(md, { pictures: true, formulas: false })}\n</body></html>\n`;
// Both are looked up with words from a reply (the language of a block of code): without a prototype, a word such as
// constructor or toString finds nothing in them.
export const KINDS = Object.assign(Object.create(null), {
  docx: { label: 'Word', make: mdToDocx }, pdf: { label: 'PDF', make: mdToPdf },
  pptx: { label: 'PowerPoint', make: mdToPptx }, xlsx: { label: 'Excel', make: toXlsx },
});
export const KIND_OF = Object.assign(Object.create(null),
  { docx: 'docx', doc: 'docx', word: 'docx', pdf: 'pdf', pptx: 'pptx', ppt: 'pptx', powerpoint: 'pptx', xlsx: 'xlsx', xls: 'xlsx', excel: 'xlsx' });
export async function saveAs(kind, name, text, title, lang) {
  if (!canDocx()) { toast('The file converter could not load. Connect to the internet, reload this page and try again.'); return; }
  name = name.replace(/\.[A-Za-z0-9]{1,8}$/, '') + '.' + kind;
  toast(`Making ${name}…`);
  try {
    const data = await KINDS[kind].make(text, title || name.replace(/\.\w+$/, ''), lang); saveFile(name, data);
    // A PDF says which characters no font of it could draw (pdf.js).
    const boxes = data.notShown, more = boxes && boxes.length > 5 ? ` and ${boxes.length - 5} more` : '';
    toast(boxes ? `${name} downloaded. The PDF shows ${boxes.slice(0, 5).join(' ')}${more} as empty boxes; a Word document shows them.` : `${name} downloaded`);
  }
  catch (e) { console.error(e); toast(e && e.message === 'load' ? `The ${KINDS[kind].label} converter could not load. Check your internet connection and try again.` : `The ${KINDS[kind].label} file could not be made from this text.`); }
}
const fileData = f => f.kind ? KINDS[f.kind].make(f.text, f.name.replace(/\.\w+$/, ''), f.lang) : f.text;
export function saveFile(name, data, type = 'text/plain;charset=utf-8') {
  const blob = data instanceof Blob ? data : new Blob([data], { type });
  const a = el('a'); a.href = URL.createObjectURL(blob); a.download = name;
  document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 4000);
}
export async function saveAll(files, zipName) {
  if (window.JSZip) { const z = new JSZip(); for (const f of files) z.file(f.name, await fileData(f)); saveFile(zipName, await z.generateAsync({ type: 'blob' })); toast(`${files.length} files downloaded as ${zipName}`); return; }
  for (const f of files) { saveFile(f.name.split('/').pop(), await fileData(f)); await new Promise(r => setTimeout(r, 250)); }
  toast(`${files.length} files downloaded`);
}
export const slug = t => (t || 'chat').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, '').slice(0, 50) || 'chat';
// A chat as Markdown: the downloads as Markdown, Word and PDF, and the chats of a backup, are made of it. A question has
// the names of its files, what was typed, and each text pasted into it (core/message.js pastedText) under a line that
// names it as its chip did ('_Pasted text · 600 lines:_'), in a code block whose fence is longer than any run of
// backticks in it, so that nothing in the text ends the block or is read as Markdown.
const fenced = t => { const f = '`'.repeat((t.match(/`+/g) || []).reduce((n, r) => Math.max(n, r.length + 1), 3)); return `${f}\n${t}\n${f}`; };
const linesWord = n => `${n.toLocaleString('en-US')} ${n === 1 ? 'line' : 'lines'}`;
export function chatToMarkdown(c) {
  const out = [`# ${c.title}`, ''];
  c.messages.forEach(m => {
    // A reply the person edited (chat/versions.js editedReply) says so in its heading, as 'Edited by you' does under it.
    const user = m.role === 'user', who = user ? (S.name.trim() || 'You') : (modelName(m.provider || 'anthropic', m.model) || 'Assistant') + (Number.isFinite(m.edited) ? ' (edited by you)' : '');
    const pasted = user ? m.content.map(b => [b, pastedText(b)]).filter(([, t]) => t !== null) : [];
    const names = m.content.filter(b => b.fileName && !pasted.some(([p]) => p === b)).map(b => b.fileName);
    const text = user ? plainText(m) : answerOf(m);
    out.push(`## ${who}`, '');
    if (names.length) out.push(names.map(n => `_Attached: ${n}_`).join('\n'), '');
    if (text) out.push(closeFence(text), '');      // a reply that stopped inside a code block would make code of the rest
    for (const [b, t] of pasted) out.push(`_${b.fileName.replace(/\.txt$/, '')} · ${linesWord(linesOf(t))}:_`, '', fenced(t), '');
  });
  return out.join('\n');
}
// The name a Copy button had before it said Copied, for a button that is named by aria-label (an icon without words).
const named = new WeakMap();
export async function copyText(text, btn, label) {
  try { await navigator.clipboard.writeText(text); }
  catch { const ta = el('textarea'); ta.value = text; document.body.appendChild(ta); ta.select(); try { document.execCommand('copy'); } catch {} ta.remove(); }
  copied(btn, label);
}
// A copy in two forms (Copy reply, ui/message-parts.js, and Ctrl+Shift+;): text/plain, the text exactly (the Markdown of
// a reply), and text/html, the reply as it is drawn (ui/markdown.js proseHtml), which a mail or a document pastes
// formatted. A browser without ClipboardItem, or one that refuses the copy (a policy that allows text only), gets the
// plain copy of copyText. The button shows Copied either way.
export async function copyRich(text, html, btn, label) {
  if (html && typeof ClipboardItem === 'function' && navigator.clipboard && typeof navigator.clipboard.write === 'function') {
    try {
      await navigator.clipboard.write([new ClipboardItem({ 'text/plain': new Blob([text], { type: 'text/plain' }), 'text/html': new Blob([html], { type: 'text/html' }) })]);
      copied(btn, label); return;
    } catch { /* the plain copy below */ }
  }
  return copyText(text, btn, label);
}
function copied(btn, label) {
  if (!btn) return;
  // The check mark is said too: a button named by aria-label is called Copied for as long as it shows the check mark.
  const span = btn.querySelector('span'), svgEl = btn.querySelector('svg'), aria = btn.getAttribute('aria-label');
  svgEl.outerHTML = I.check; if (span) span.textContent = 'Copied';
  if (aria) { if (!named.has(btn)) named.set(btn, aria); btn.setAttribute('aria-label', 'Copied'); }
  setTimeout(() => {
    btn.querySelector('svg').outerHTML = I.copy; if (span) span.textContent = label;
    if (named.has(btn)) { btn.setAttribute('aria-label', named.get(btn)); named.delete(btn); }
  }, 1500);
}
