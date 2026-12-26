// A reply as a PDF.
import { S } from '../core/settings.js';
import { loadBytes, loadLib } from './libs.js';
import { unesc } from './escape.js';
import { cmapRanges, fitFonts, FONT_FILES } from './glyphs.js';
import { mathOut } from '../ui/math.js';

// The text of tokens, as a cell or a heading of a file reads it: a line break, also one written <br>, as a new line.
const BR = /^<br\s*\/?>$/i;
export const isBreak = t => t.type === 'br' || (t.type === 'html' && BR.test(String(t.text || t.raw).trim()));
export const flat = tokens => (tokens || []).map(t => isBreak(t) ? '\n' : t.type === 'image' ? unesc(t.text || '') : t.tokens ? flat(t.tokens) : unesc(t.text != null ? t.text : t.raw || '')).join('');
// The tokens the Markdown reader makes of a reply, for the files made from it (Word, PDF, PowerPoint, Excel). Markdown
// takes the backslashes of TeX for escapes ($\{x\}$ would be ${x}$, \, a comma), so the formulas are taken out first,
// as the page does (ui/math.js), each in the place of a token of letters that Markdown leaves as it is, and each is
// put back as it was written in every piece of text the reader made. The readers read entities in that text as their
// characters, so the formula goes in with its & < > " ' written as entities, and as it is in a block of code, which
// they take as it is.
const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
export function lexed(md) {
  const nonce = String.fromCharCode(...crypto.getRandomValues(new Uint8Array(12)).map(b => 97 + b % 26));
  const { text, items } = mathOut(md.replace(/\r\n/g, '\n'), i => `M${nonce}${i}Z`), tokens = marked.lexer(text);
  if (!items.length) return tokens;
  const mark = 'M' + nonce, re = new RegExp(`M${nonce}(\\d+)Z`, 'g');
  const put = o => {
    for (const k of Object.keys(o)) {
      const v = o[k];
      if (typeof v === 'string') {
        if (v.includes(mark)) o[k] = v.replace(re, (all, i) => !items[i] ? all : o.type === 'code' && k === 'text' ? items[i].source : items[i].source.replace(/[&<>"']/g, c => ESC[c]));
      } else if (v && typeof v === 'object') put(v);
    }
  };
  put(tokens);
  return tokens;
}
/* ---- Markdown -> PDF (pdfmake, loaded the first time you use it) ---- */
// pdfmake's own font. The others (glyphs.js) are fetched when a text first needs them and kept for the next PDF.
const ROBOTO = { normal: 'Roboto-Regular.ttf', bold: 'Roboto-Medium.ttf', italics: 'Roboto-Italic.ttf', bolditalics: 'Roboto-MediumItalic.ttf' };
const fontBytes = {}, fontRanges = {};
async function rangesOf(name) {
  if (!fontRanges[name]) fontRanges[name] = name === 'Roboto' ? cmapRanges(Uint8Array.from(atob(pdfMake.vfs[ROBOTO.normal]), ch => ch.charCodeAt(0)))
    : cmapRanges(fontBytes[name] = await loadBytes(FONT_FILES[name]));
  return fontRanges[name];
}
export async function mdToPdf(md, title) {
  await loadLib('pdf');
  const inl = (tokens, f = {}) => (tokens || []).flatMap(t => {
    switch (t.type) {
      case 'strong': return inl(t.tokens, { ...f, bold: true });
      case 'em': return inl(t.tokens, { ...f, italics: true });
      case 'del': return inl(t.tokens, { ...f, decoration: 'lineThrough' });
      case 'codespan': return [{ ...f, text: unesc(t.text), font: 'mono', background: '#f0f0f0', fontSize: 9.5 }];
      case 'br': return [{ text: '\n' }];
      case 'link': return /^(https?:|mailto:)/i.test(t.href || '') ? inl(t.tokens, { ...f, link: t.href, color: '#0563C1', decoration: 'underline' }) : inl(t.tokens, f);
      case 'image': return [{ ...f, text: `[Image: ${unesc(t.text || '')}]`, italics: true }];
      case 'html': return [{ ...f, text: unesc(String(t.text || t.raw).replace(/<br\s*\/?>/gi, '\n').replace(/<\/?(a|b|i|u|s|em|strong|span|sub|sup|code|p|div|font|small|mark|del|kbd)\b[^>]*>/gi, '')) }];
      default: return t.tokens ? inl(t.tokens, f) : [{ ...f, text: unesc(t.text != null ? t.text : t.raw || '').replace(/\n/g, ' ') }];
    }
  });
  const GREY = '#bfbfbf';
  const blk = (tokens, nested) => (tokens || []).flatMap(t => {
    switch (t.type) {
      case 'heading': return [{ text: inl(t.tokens), style: 'h' + Math.min(t.depth, 4), headlineLevel: t.depth }];
      case 'paragraph': return [{ text: inl(t.tokens), margin: [0, 0, 0, 8] }];
      case 'text': return [{ text: t.tokens ? inl(t.tokens) : unesc(t.text), margin: [0, 0, 0, 4] }];
      case 'hr': return [{ canvas: [{ type: 'line', x1: 0, y1: 0, x2: 451, y2: 0, lineWidth: 0.6, lineColor: GREY }], margin: [0, 8, 0, 14] }];
      case 'code': return [{ table: { widths: ['*'], body: [[{ text: t.text.replace(/\t/g, '    '), font: 'mono', fontSize: 9, preserveLeadingSpaces: true, fillColor: '#f2f2f2', margin: [4, 3, 4, 3] }]] }, layout: 'noBorders', margin: [0, 2, 0, 10] }];
      case 'blockquote': return [{ table: { widths: ['*'], body: [[{ stack: blk(t.tokens), color: '#595959', italics: true }]] }, layout: { hLineWidth: () => 0, vLineWidth: i => i === 0 ? 2 : 0, vLineColor: () => GREY, paddingLeft: () => 10, paddingTop: () => 2, paddingBottom: () => 0 }, margin: [0, 0, 0, 8] }];
      case 'list': {
        const items = t.items.map(it => { const parts = blk((it.tokens || []).filter(x => x.type !== 'space'), true); if (it.task && parts[0] && parts[0].text) parts[0].text = [{ text: it.checked ? '[x] ' : '[ ] ' }].concat(parts[0].text); return parts.length === 1 ? parts[0] : { stack: parts }; });
        const mg = nested ? [0, 1, 0, 1] : [0, 0, 0, 8]; return [t.ordered ? { ol: items, start: +t.start || 1, margin: mg } : { ul: items, margin: mg }];
      }
      case 'table': {
        const n = Math.max(1, t.header.length), al = i => (t.align && t.align[i]) || 'left';
        const row = (cells, head) => Array.from({ length: n }, (_, i) => ({ text: inl((cells[i] || {}).tokens, head ? { bold: true } : {}), alignment: al(i), ...(head ? { fillColor: '#ededed' } : {}), margin: [2, 3, 2, 3] }));
        return [{ table: { headerRows: 1, widths: Array(n).fill('*'), body: [row(t.header, true), ...t.rows.map(r => row(r, false))] }, layout: { hLineWidth: () => 0.5, vLineWidth: () => 0.5, hLineColor: () => GREY, vLineColor: () => GREY }, margin: [0, 2, 0, 12] }];
      }
      case 'html': { const txt = unesc(String(t.text || '').replace(/<[^>]+>/g, '')).trim(); return txt ? [{ text: txt, margin: [0, 0, 0, 8] }] : []; }
      default: return [];
    }
  });
  // Every character in a font that has it: code in a monospaced font, arrows, emoji and other scripts in the fonts that
  // have them. What no font has stays an empty box, and the file says which those are (notShown).
  const content = blk(lexed(md)), { used, missing } = await fitFonts(content, 'Roboto', rangesOf);
  const fonts = { Roboto: ROBOTO }, vfs = { ...pdfMake.vfs };
  for (const name of used) { const file = name + '.ttf'; vfs[file] = fontBytes[name]; fonts[name] = { normal: file, bold: file, italics: file, bolditalics: file }; }
  const dd = { pageSize: 'A4', pageMargins: [72, 72, 72, 72], info: { title: title || '', author: S.name || '' }, content,
    defaultStyle: { fontSize: 11, lineHeight: 1.25 },
    styles: { h1: { fontSize: 20, bold: true, color: '#1F3864', margin: [0, 10, 0, 8] }, h2: { fontSize: 15, bold: true, color: '#1F3864', margin: [0, 12, 0, 6] }, h3: { fontSize: 12.5, bold: true, color: '#2F5496', margin: [0, 10, 0, 5] }, h4: { fontSize: 11, bold: true, color: '#2F5496', margin: [0, 8, 0, 4] } },
    footer: (page, pages) => pages > 1 ? { text: `${page} / ${pages}`, alignment: 'center', fontSize: 9, color: '#888888', margin: [0, 24, 0, 0] } : '' };
  const blob = await new Promise(ok => pdfMake.createPdf(dd, null, fonts, vfs).getBlob(ok));
  if (missing.length) blob.notShown = missing;
  return blob;
}
