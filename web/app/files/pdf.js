// A reply as a PDF.
import { S } from '../core/settings.js';
import { loadLib } from './libs.js';
import { unesc } from './docx.js';

export const flat = tokens => (tokens || []).map(t => t.type === 'br' ? '\n' : t.type === 'image' ? unesc(t.text || '') : t.tokens ? flat(t.tokens) : unesc(t.text != null ? t.text : t.raw || '')).join('');
/* ---- Markdown -> PDF (pdfmake, loaded the first time you use it) ---- */
export async function mdToPdf(md, title) {
  await loadLib('pdf');
  const inl = (tokens, f = {}) => (tokens || []).flatMap(t => {
    switch (t.type) {
      case 'strong': return inl(t.tokens, { ...f, bold: true });
      case 'em': return inl(t.tokens, { ...f, italics: true });
      case 'del': return inl(t.tokens, { ...f, decoration: 'lineThrough' });
      case 'codespan': return [{ ...f, text: unesc(t.text), background: '#f0f0f0', fontSize: 9.5 }];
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
      case 'code': return [{ table: { widths: ['*'], body: [[{ text: t.text.replace(/\t/g, '    '), fontSize: 9, preserveLeadingSpaces: true, fillColor: '#f2f2f2', margin: [4, 3, 4, 3] }]] }, layout: 'noBorders', margin: [0, 2, 0, 10] }];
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
  const dd = { pageSize: 'A4', pageMargins: [72, 72, 72, 72], info: { title: title || '', author: S.name || '' }, content: blk(marked.lexer(md.replace(/\r\n/g, '\n'))),
    defaultStyle: { fontSize: 11, lineHeight: 1.25 },
    styles: { h1: { fontSize: 20, bold: true, color: '#1F3864', margin: [0, 10, 0, 8] }, h2: { fontSize: 15, bold: true, color: '#1F3864', margin: [0, 12, 0, 6] }, h3: { fontSize: 12.5, bold: true, color: '#2F5496', margin: [0, 10, 0, 5] }, h4: { fontSize: 11, bold: true, color: '#2F5496', margin: [0, 8, 0, 4] } },
    footer: (page, pages) => pages > 1 ? { text: `${page} / ${pages}`, alignment: 'center', fontSize: 9, color: '#888888', margin: [0, 24, 0, 0] } : '' };
  return new Promise(ok => pdfMake.createPdf(dd).getBlob(ok));
}
