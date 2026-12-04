// A reply as a PowerPoint presentation.
import { S } from '../core/settings.js';
import { loadLib } from './libs.js';
import { unesc } from './escape.js';
import { flat } from './pdf.js';

/* ---- Markdown -> PowerPoint (PptxGenJS, loaded the first time you use it) ---- */
export async function mdToPptx(md, title) {
  await loadLib('pptx');
  const pptx = new PptxGenJS(); pptx.layout = 'LAYOUT_16x9'; pptx.title = title || ''; pptx.author = S.name || '';
  const INK = '1F3864', TEXT = '262626';
  const runs = (tokens, f = {}) => (tokens || []).flatMap(t => {
    switch (t.type) {
      case 'strong': return runs(t.tokens, { ...f, bold: true });
      case 'em': return runs(t.tokens, { ...f, italic: true });
      case 'del': return runs(t.tokens, { ...f, strike: 'sngStrike' });
      case 'codespan': return [{ text: unesc(t.text), options: { ...f, fontFace: 'Consolas' } }];
      case 'br': return [{ text: ' ', options: { ...f } }];
      case 'link': return /^https?:/i.test(t.href || '') ? runs(t.tokens, { ...f, hyperlink: { url: t.href } }) : runs(t.tokens, f);
      default: return t.tokens ? runs(t.tokens, f) : [{ text: unesc(t.text != null ? t.text : t.raw || '').replace(/\n/g, ' '), options: { ...f } }];
    }
  });
  // A "line" is one paragraph of the body: its runs, paragraph options, and a rough height in text lines.
  const line = (rs, popt, chars) => { rs = rs.filter(r => r.text !== ''); if (!rs.length) return null; rs[0].options = { ...rs[0].options, ...popt }; rs[rs.length - 1].options = { ...rs[rs.length - 1].options, breakLine: true }; return { rs, h: Math.max(1, Math.ceil(chars / 78)) }; };
  const bodyOf = (tokens, level = 0) => (tokens || []).flatMap(t => {
    if (t.type === 'paragraph' || t.type === 'text') return [line(t.tokens ? runs(t.tokens) : [{ text: unesc(t.text), options: {} }], level ? { indentLevel: level } : { paraSpaceAfter: 8 }, flat(t.tokens || [t]).length)];
    if (t.type === 'heading') return [line(runs(t.tokens, { bold: true, color: INK }), { paraSpaceBefore: 6 }, flat(t.tokens).length)];
    if (t.type === 'blockquote') return [line(runs((t.tokens || []).flatMap(x => x.tokens || []), { italic: true, color: '595959' }), { indentLevel: 1 }, flat(t.tokens).length)];
    if (t.type === 'code') return t.text.split('\n').slice(0, 14).map(l => line([{ text: l || ' ', options: { fontFace: 'Consolas', fontSize: 12 } }], {}, l.length * 0.8));
    if (t.type === 'list') return t.items.flatMap((it, i) => (it.tokens || []).flatMap((x, j) => x.type === 'list' ? bodyOf([x], level + 1)
      : (x.type === 'text' || x.type === 'paragraph') ? [line(x.tokens ? runs(x.tokens) : [{ text: unesc(x.text), options: {} }], j === 0 ? { bullet: t.ordered ? { type: 'number', startAt: +t.start || 1 } : true, indentLevel: level, paraSpaceAfter: 4 } : { indentLevel: level + 1 }, flat(x.tokens || [x]).length + 4 * level)] : bodyOf([x], level + 1)));
    if (t.type === 'table') { const out = []; for (let r = 0; r < Math.max(1, t.rows.length); r += 8) { const part = { ...t, rows: t.rows.slice(r, r + 8) }; out.push({ table: part, h: (part.rows.length + 1) * 1.1 + 0.5 }); } return out; }
    return [];
  }).filter(Boolean);

  const tokens = marked.lexer(md.replace(/\r\n/g, '\n')).filter(t => t.type !== 'space');
  const groups = []; let cur = null;
  tokens.forEach((t, i) => {
    if ((t.type === 'heading' && t.depth <= 2) || t.type === 'hr') { cur = { title: t.type === 'heading' ? t : null, cover: t.type === 'heading' && t.depth === 1 && !groups.length, body: [] }; groups.push(cur); return; }
    if (!cur) { cur = { title: null, cover: false, body: [] }; groups.push(cur); }
    cur.body.push(t);
  });
  const number = sl => { sl.slideNumber = { x: 9.1, y: 5.2, w: 0.6, h: 0.3, fontSize: 10, color: '888888', align: 'right' }; };
  const MAX = 11;
  groups.forEach(g => {
    const heading = g.title ? flat(g.title.tokens) : '';
    if (g.cover) {
      const sl = pptx.addSlide(); sl.background = { color: INK };
      sl.addText(heading, { x: 0.7, y: 1.6, w: 8.6, h: 1.5, fontSize: 38, bold: true, color: 'FFFFFF', valign: 'bottom', fit: 'shrink' });
      const sub = g.body.filter(t => t.type === 'paragraph').map(t => flat(t.tokens)).join('\n');
      if (sub) sl.addText(sub, { x: 0.7, y: 3.25, w: 8.6, h: 1.2, fontSize: 18, color: 'D9E2F3', valign: 'top', fit: 'shrink' });
      g.body = g.body.filter(t => t.type !== 'paragraph'); if (!g.body.length) return;
    }
    const lines = bodyOf(g.body); if (!lines.length && !heading) return;
    const pages = [[]]; let used = 0;
    lines.forEach(l => { const last = pages[pages.length - 1]; if (last.length && (used + l.h > MAX || (l.table && last.some(x => x.table)))) { pages.push([]); used = 0; } pages[pages.length - 1].push(l); used += l.h; });
    pages.forEach((pg, n) => {
      const sl = pptx.addSlide(); number(sl);
      sl.addShape(pptx.ShapeType.rect, { x: 0, y: 0, w: 0.18, h: 5.625, fill: { color: INK }, line: { color: INK } });
      if (heading) sl.addText(heading + (n ? ` (${n + 1})` : ''), { x: 0.6, y: 0.3, w: 8.8, h: 0.85, fontSize: 26, bold: true, color: INK, valign: 'middle', fit: 'shrink' });
      const top = heading ? 1.3 : 0.5, text = pg.filter(l => !l.table), tbl = pg.find(l => l.table);
      const th = tbl ? Math.min(text.reduce((a, l) => a + l.h, 0) * 0.36 + 0.15, 2) : 5.1 - top;
      if (text.length) sl.addText(text.flatMap(l => l.rs), { x: 0.6, y: top, w: 8.8, h: th, fontSize: 17, color: TEXT, valign: 'top', fit: 'shrink', lineSpacingMultiple: 1.05 });
      if (tbl) {
        const t = tbl.table, n2 = Math.max(1, t.header.length), al = i => (t.align && t.align[i]) || 'left';
        const row = (cells, head) => Array.from({ length: n2 }, (_, i) => ({ text: flat((cells[i] || {}).tokens), options: { bold: head, align: al(i), fill: { color: head ? 'D9E2F3' : 'FFFFFF' }, color: TEXT } }));
        sl.addTable([row(t.header, true), ...t.rows.map(r => row(r, false))], { x: 0.6, y: top + (text.length ? th + 0.1 : 0), w: 8.8, colW: Array(n2).fill(8.8 / n2), fontSize: n2 > 4 ? 11 : 13, border: { type: 'solid', pt: 0.75, color: 'BFBFBF' }, margin: 0.06, valign: 'middle' });
      }
    });
  });
  if (!groups.length) pptx.addSlide();
  // The library repeats paragraph settings before every text run, which PowerPoint rejects. Keep only the first per paragraph.
  const zip = await JSZip.loadAsync(await pptx.write({ outputType: 'arraybuffer' }));
  for (const path of Object.keys(zip.files).filter(f => /^ppt\/slides\/slide\d+\.xml$/.test(f))) {
    const xml = await zip.file(path).async('string');
    zip.file(path, xml.replace(/<a:p>([\s\S]*?)<\/a:p>/g, (all, inner) => { let seen = false; return '<a:p>' + inner.replace(/<a:pPr\b[^>]*?(?:\/>|>[\s\S]*?<\/a:pPr>)/g, (m, off) => { if (!seen && off === 0) { seen = true; return m; } return ''; }) + '</a:p>'; }));
  }
  return zip.generateAsync({ type: 'blob', mimeType: 'application/vnd.openxmlformats-officedocument.presentationml.presentation', compression: 'DEFLATE' });
}
