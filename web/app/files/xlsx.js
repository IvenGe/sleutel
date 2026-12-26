// Tables and CSV as an Excel workbook.
import { cellXml } from './cells.js';
import { unesc, xesc } from './escape.js';
import { flat, isBreak, lexed } from './pdf.js';
import { mathOut } from '../ui/math.js';

/* ---- CSV or Markdown tables -> Excel (.xlsx), written directly as a zip of XML ---- */
export function parseCsv(text) {
  text = text.replace(/\r\n?/g, '\n').replace(/\n+$/, '');
  const first = text.split('\n', 1)[0], sep = (first.match(/;/g) || []).length > (first.match(/,/g) || []).length ? ';' : (first.match(/\t/g) || []).length > (first.match(/,/g) || []).length ? '\t' : ',';
  const rows = [[]]; let cell = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) { if (c === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else q = false; } else cell += c; }
    else if (c === '"' && cell === '') q = true;
    else if (c === sep) { rows[rows.length - 1].push(cell); cell = ''; }
    else if (c === '\n') { rows[rows.length - 1].push(cell); cell = ''; rows.push([]); }
    else cell += c;
  }
  rows[rows.length - 1].push(cell);
  return rows.map(r => r.map(x => x.trim()));
}
// The text of a cell of a table as the table bar reads it on the page (ui/markdown.js textOf), so that one table gives
// the same cells in Download reply > Excel workbook as in its own Download as Excel: a line break, also <br>, is a new
// line, and a formula is written as it was. The page has the cell in pieces of text: each formula is one, and so is
// each word in bold, in a code span or in a link; text next to text is one. A piece of spaces alone right after a
// line break (before a formula, a bold word, another line break or the end) is not read, as the page does not show it,
// and the cell is trimmed.
function cellText(tokens) {
  let out = '', run = '';
  const piece = s => { if (s && (!out.endsWith('\n') || s.trim())) out += s; };
  const flush = () => {
    if (!run) return;
    const { text, items } = mathOut(run.replace(/\u0000/g, ''), i => `\u0000${i}\u0000`);      // a NUL is no character of a cell (xesc drops it): only the marks have one
    text.split(/\u0000(\d+)\u0000/).forEach((p, k) => { if (k % 2) out += items[p].source; else piece(p); });
    run = '';
  };
  const walk = ts => (ts || []).forEach(t => {
    if ((t.type === 'text' && !t.tokens) || t.type === 'escape') { run += unesc(t.text != null ? t.text : t.raw || ''); return; }
    flush();
    if (isBreak(t)) out += '\n';
    else if (t.type === 'image') out += unesc(t.text || '');
    else if (t.tokens) { walk(t.tokens); flush(); }
    else piece(unesc(t.text != null ? t.text : t.raw || ''));
  });
  walk(tokens); flush();
  return out.trim();
}
function sheetsFrom(text, lang, title) {
  const isCsv = ['csv', 'tsv'].includes(lang) || !/^\s*\|.*\|\s*$/m.test(text);
  if (isCsv || !window.marked) return [{ name: title || 'Sheet1', rows: parseCsv(text) }];
  const sheets = []; let heading = '';
  lexed(text).forEach(t => {
    if (t.type === 'heading') heading = flat(t.tokens).replace(/^sheet\s*[:\-]?\s*/i, '');
    if (t.type === 'table') { sheets.push({ name: heading || `Sheet${sheets.length + 1}`, rows: [t.header.map(c => cellText(c.tokens)), ...t.rows.map(r => r.map(c => cellText(c.tokens)))] }); heading = ''; }
  });
  return sheets.length ? sheets : [{ name: title || 'Sheet1', rows: parseCsv(text) }];
}
export async function toXlsx(text, title, lang) { return sheetsToXlsx(sheetsFrom(text, lang, title)); }
// Sheets ([{ name, rows: [[the text of each cell]] }]) as an Excel workbook: also the one table of a reply's table bar
// (ui/markdown.js). Each name is made one a sheet can have, and one of its own.
export async function sheetsToXlsx(sheets) {
  if (!window.JSZip) throw new Error('load');
  const names = new Set();
  sheets.forEach((sh, i) => { let n = (sh.name || '').replace(/[\[\]:*?\/\\]/g, ' ').replace(/\s+/g, ' ').replace(/^'+|'+$/g, '').trim().slice(0, 31) || `Sheet${i + 1}`; while (names.has(n.toLowerCase())) n = n.slice(0, 27) + ` ${i + 1}`; names.add(n.toLowerCase()); sh.name = n; });
  const col = i => { let n = ''; for (i++; i > 0; i = Math.floor((i - 1) / 26)) n = String.fromCharCode(65 + (i - 1) % 26) + n; return n; };
  const HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n', MAIN = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main', REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
  const z = new JSZip();
  sheets.forEach((sh, si) => {
    const width = Math.max(1, ...sh.rows.map(r => r.length));
    const cols = Array.from({ length: width }, (_, c) => Math.min(60, Math.max(8, ...sh.rows.map(r => String(r[c] || '').length + 2))));
    const data = sh.rows.map((r, ri) => `<row r="${ri + 1}">${r.map((v, ci) => cellXml(v, col(ci) + (ri + 1), ri === 0 && sh.rows.length > 1)).join('')}</row>`).join('');
    z.file(`xl/worksheets/sheet${si + 1}.xml`, `${HEAD}<worksheet xmlns="${MAIN}"><sheetViews><sheetView workbookViewId="0"${si === 0 ? ' tabSelected="1"' : ''}>${sh.rows.length > 1 ? '<pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/>' : ''}</sheetView></sheetViews><sheetFormatPr defaultRowHeight="15"/><cols>${cols.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`).join('')}</cols><sheetData>${data}</sheetData></worksheet>`);
  });
  z.file('[Content_Types].xml', `${HEAD}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>${sheets.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('')}</Types>`);
  z.file('_rels/.rels', `${HEAD}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${REL}/officeDocument" Target="xl/workbook.xml"/></Relationships>`);
  z.file('xl/workbook.xml', `${HEAD}<workbook xmlns="${MAIN}" xmlns:r="${REL}"><bookViews><workbookView/></bookViews><sheets>${sheets.map((sh, i) => `<sheet name="${xesc(sh.name)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('')}</sheets><calcPr fullCalcOnLoad="1"/></workbook>`);
  z.file('xl/_rels/workbook.xml.rels', `${HEAD}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${sheets.map((_, i) => `<Relationship Id="rId${i + 1}" Type="${REL}/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('')}<Relationship Id="rId${sheets.length + 1}" Type="${REL}/styles" Target="styles.xml"/></Relationships>`);
  z.file('xl/styles.xml', `${HEAD}<styleSheet xmlns="${MAIN}"><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts><fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FFD9E2F3"/><bgColor indexed="64"/></patternFill></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="4"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1"/><xf numFmtId="10" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/><xf numFmtId="4" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`);
  return z.generateAsync({ type: 'blob', mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', compression: 'DEFLATE' });
}
