// A reply as a Word document.
import { S } from '../core/settings.js';

/* ---- Markdown -> Word (.docx). A .docx is a zip of XML parts; JSZip packs it, marked parses the Markdown. ---- */
export const xesc = t => String(t).replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g, '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
export const unesc = t => String(t).replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&');
export const canDocx = () => !!(window.JSZip && window.marked);
export async function mdToDocx(md, title) {
  const links = [], nums = [];            // hyperlink targets, ordered-list numbering instances
  const PAGE_W = 9026;                    // A4 text width in twentieths of a point
  const run = (text, f = {}) => {
    const pr = (f.code ? '<w:rStyle w:val="CodeChar"/>' : f.link ? '<w:rStyle w:val="Hyperlink"/>' : '') + (f.b ? '<w:b/>' : '') + (f.i ? '<w:i/>' : '') + (f.s ? '<w:strike/>' : '');
    return String(text).split('\n').map((part, i) => `<w:r>${pr ? `<w:rPr>${pr}</w:rPr>` : ''}${i ? '<w:br/>' : ''}<w:t xml:space="preserve">${xesc(part)}</w:t></w:r>`).join('');
  };
  const inline = (tokens, f = {}) => (tokens || []).map(t => {
    switch (t.type) {
      case 'strong': return inline(t.tokens, { ...f, b: true });
      case 'em': return inline(t.tokens, { ...f, i: true });
      case 'del': return inline(t.tokens, { ...f, s: true });
      case 'codespan': return run(unesc(t.text), { ...f, code: true });
      case 'br': return '<w:r><w:br/></w:r>';
      case 'link': {
        if (!/^(https?:|mailto:)/i.test(t.href || '')) return inline(t.tokens, f);
        links.push(t.href); return `<w:hyperlink r:id="rLink${links.length}" w:history="1">${inline(t.tokens, { ...f, link: true })}</w:hyperlink>`;
      }
      case 'image': return run(`[Image: ${unesc(t.text || t.href || '')}]`, { ...f, i: true });
      case 'html': return run(unesc(String(t.text || t.raw).replace(/<br\s*\/?>/gi, '\n').replace(/<\/?(a|b|i|u|s|em|strong|span|sub|sup|code|p|div|font|small|mark|del|kbd)\b[^>]*>/gi, '')), f);
      case 'escape': return run(unesc(t.text), f);
      default: return t.tokens ? inline(t.tokens, f) : run(unesc(t.text != null ? t.text : t.raw || '').replace(/\n/g, ' '), f);
    }
  }).join('');
  const para = (runs, ppr = '') => `<w:p>${ppr ? `<w:pPr>${ppr}</w:pPr>` : ''}${runs}</w:p>`;
  const blocks = (tokens, ctx = {}) => (tokens || []).map(t => {
    const style = ctx.quote ? '<w:pStyle w:val="Quote"/>' : '';
    const ind = ctx.indent ? `<w:ind w:left="${ctx.indent}"/>` : '';
    switch (t.type) {
      case 'heading': return para(inline(t.tokens), `<w:pStyle w:val="Heading${Math.min(t.depth, 4)}"/>`);
      case 'paragraph': return para(inline(t.tokens), style + ind);
      case 'text': return para(t.tokens ? inline(t.tokens) : run(unesc(t.text)), style + ind);
      case 'blockquote': return blocks(t.tokens, { ...ctx, quote: true });
      case 'hr': return para('', '<w:pBdr><w:bottom w:val="single" w:sz="6" w:space="1" w:color="BFBFBF"/></w:pBdr>');
      case 'code': return t.text.split('\n').map(line => para(run(line.replace(/\t/g, '    ')), '<w:pStyle w:val="Code"/>' + ind)).join('') + para('', '<w:spacing w:after="0" w:line="120" w:lineRule="exact"/>');
      case 'html': { const txt = unesc(String(t.text || '').replace(/<[^>]+>/g, '')).trim(); return txt ? para(run(txt), style + ind) : ''; }
      case 'list': return list(t, ctx.level == null ? 0 : ctx.level + 1);
      case 'table': return table(t);
      default: return '';
    }
  }).join('');
  const list = (t, level) => {
    level = Math.min(level, 8);
    let numId = 1;
    if (t.ordered) { nums.push({ level, start: +t.start || 1 }); numId = nums.length + 1; }
    return t.items.map(item => {
      let first = true, out = '';
      const lead = item.task ? run(item.checked ? '☑ ' : '☐ ') : '';
      (item.tokens || []).forEach(tok => {
        if ((tok.type === 'text' || tok.type === 'paragraph') && first) {
          out += para(lead + (tok.tokens ? inline(tok.tokens) : run(unesc(tok.text))), '<w:pStyle w:val="ListParagraph"/>' + (item.task ? `<w:ind w:left="${720 * (level + 1)}" w:hanging="360"/>` : `<w:numPr><w:ilvl w:val="${level}"/><w:numId w:val="${numId}"/></w:numPr>`));
          first = false;
        } else if (tok.type === 'list') out += list(tok, level + 1);
        else if (tok.type !== 'space') out += blocks([tok], { level, indent: 720 * (level + 1) });
      });
      return out;
    }).join('');
  };
  const table = t => {
    const n = Math.max(1, t.header.length), w = Math.floor(PAGE_W / n);
    const cell = (c, i, head) => `<w:tc><w:tcPr><w:tcW w:w="${w}" w:type="dxa"/>${head ? '<w:shd w:val="clear" w:color="auto" w:fill="EDEDED"/>' : ''}</w:tcPr>${para(inline(c.tokens, head ? { b: true } : {}), `<w:spacing w:before="40" w:after="40"/>${t.align && t.align[i] ? `<w:jc w:val="${t.align[i] === 'center' ? 'center' : t.align[i] === 'right' ? 'right' : 'left'}"/>` : ''}`)}</w:tc>`;
    const row = (cells, head) => `<w:tr>${head ? '<w:trPr><w:tblHeader/></w:trPr>' : ''}${Array.from({ length: n }, (_, i) => cell(cells[i] || { tokens: [] }, i, head)).join('')}</w:tr>`;
    return `<w:tbl><w:tblPr><w:tblStyle w:val="TableGrid"/><w:tblW w:w="${w * n}" w:type="dxa"/><w:tblLayout w:type="fixed"/><w:tblCellMar><w:left w:w="100" w:type="dxa"/><w:right w:w="100" w:type="dxa"/></w:tblCellMar></w:tblPr><w:tblGrid>${`<w:gridCol w:w="${w}"/>`.repeat(n)}</w:tblGrid>${row(t.header, true)}${t.rows.map(r => row(r, false)).join('')}</w:tbl>${para('')}`;
  };

  const body = blocks(marked.lexer(md.replace(/\r\n/g, '\n'))) || para('');
  const NS = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"';
  const HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
  const documentXml = `${HEAD}<w:document ${NS}><w:body>${body}<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440" w:header="708" w:footer="708" w:gutter="0"/></w:sectPr></w:body></w:document>`;
  const hStyle = (n, sz, before, color) => `<w:style w:type="paragraph" w:styleId="Heading${n}"><w:name w:val="heading ${n}"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:uiPriority w:val="9"/><w:qFormat/><w:pPr><w:keepNext/><w:keepLines/><w:spacing w:before="${before}" w:after="100"/><w:outlineLvl w:val="${n - 1}"/></w:pPr><w:rPr><w:rFonts w:asciiTheme="majorHAnsi" w:hAnsiTheme="majorHAnsi" w:ascii="Calibri Light" w:hAnsi="Calibri Light"/><w:b/><w:color w:val="${color}"/><w:sz w:val="${sz}"/><w:szCs w:val="${sz}"/></w:rPr></w:style>`;
  const stylesXml = `${HEAD}<w:styles ${NS}><w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Calibri" w:hAnsi="Calibri" w:eastAsia="Calibri" w:cs="Calibri"/><w:sz w:val="22"/><w:szCs w:val="22"/></w:rPr></w:rPrDefault><w:pPrDefault><w:pPr><w:spacing w:after="160" w:line="276" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults>`
    + `<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:qFormat/></w:style>`
    + hStyle(1, 36, 360, '1F3864') + hStyle(2, 28, 300, '1F3864') + hStyle(3, 24, 240, '2F5496') + hStyle(4, 22, 200, '2F5496')
    + `<w:style w:type="paragraph" w:styleId="ListParagraph"><w:name w:val="List Paragraph"/><w:basedOn w:val="Normal"/><w:uiPriority w:val="34"/><w:qFormat/><w:pPr><w:spacing w:after="80"/><w:contextualSpacing/></w:pPr></w:style>`
    + `<w:style w:type="paragraph" w:styleId="Quote"><w:name w:val="Quote"/><w:basedOn w:val="Normal"/><w:uiPriority w:val="29"/><w:qFormat/><w:pPr><w:pBdr><w:left w:val="single" w:sz="18" w:space="10" w:color="BFBFBF"/></w:pBdr><w:ind w:left="360"/></w:pPr><w:rPr><w:i/><w:color w:val="595959"/></w:rPr></w:style>`
    + `<w:style w:type="paragraph" w:styleId="Code"><w:name w:val="Code"/><w:basedOn w:val="Normal"/><w:qFormat/><w:pPr><w:shd w:val="clear" w:color="auto" w:fill="F2F2F2"/><w:spacing w:after="0" w:line="240" w:lineRule="auto"/></w:pPr><w:rPr><w:rFonts w:ascii="Consolas" w:hAnsi="Consolas" w:cs="Consolas"/><w:sz w:val="19"/><w:szCs w:val="19"/></w:rPr></w:style>`
    + `<w:style w:type="character" w:styleId="CodeChar"><w:name w:val="Code Char"/><w:rPr><w:rFonts w:ascii="Consolas" w:hAnsi="Consolas" w:cs="Consolas"/><w:sz w:val="20"/><w:shd w:val="clear" w:color="auto" w:fill="F2F2F2"/></w:rPr></w:style>`
    + `<w:style w:type="character" w:styleId="Hyperlink"><w:name w:val="Hyperlink"/><w:uiPriority w:val="99"/><w:rPr><w:color w:val="0563C1"/><w:u w:val="single"/></w:rPr></w:style>`
    + `<w:style w:type="table" w:default="1" w:styleId="TableNormal"><w:name w:val="Normal Table"/><w:uiPriority w:val="99"/><w:semiHidden/><w:tblPr><w:tblInd w:w="0" w:type="dxa"/><w:tblCellMar><w:top w:w="0" w:type="dxa"/><w:left w:w="108" w:type="dxa"/><w:bottom w:w="0" w:type="dxa"/><w:right w:w="108" w:type="dxa"/></w:tblCellMar></w:tblPr></w:style>`
    + `<w:style w:type="table" w:styleId="TableGrid"><w:name w:val="Table Grid"/><w:basedOn w:val="TableNormal"/><w:uiPriority w:val="39"/><w:tblPr><w:tblBorders><w:top w:val="single" w:sz="4" w:space="0" w:color="BFBFBF"/><w:left w:val="single" w:sz="4" w:space="0" w:color="BFBFBF"/><w:bottom w:val="single" w:sz="4" w:space="0" w:color="BFBFBF"/><w:right w:val="single" w:sz="4" w:space="0" w:color="BFBFBF"/><w:insideH w:val="single" w:sz="4" w:space="0" w:color="BFBFBF"/><w:insideV w:val="single" w:sz="4" w:space="0" w:color="BFBFBF"/></w:tblBorders></w:tblPr></w:style></w:styles>`;
  const lvl = (i, fmt, text, font) => `<w:lvl w:ilvl="${i}"><w:start w:val="1"/><w:numFmt w:val="${fmt}"/><w:lvlText w:val="${text}"/><w:lvlJc w:val="left"/><w:pPr><w:ind w:left="${720 * (i + 1)}" w:hanging="360"/></w:pPr>${font ? `<w:rPr><w:rFonts w:ascii="${font}" w:hAnsi="${font}" w:hint="default"/></w:rPr>` : ''}</w:lvl>`;
  const bullets = Array.from({ length: 9 }, (_, i) => i % 3 === 0 ? lvl(i, 'bullet', '\uF0B7', 'Symbol') : i % 3 === 1 ? lvl(i, 'bullet', 'o', 'Courier New') : lvl(i, 'bullet', '\uF0A7', 'Wingdings')).join('');
  const decimals = Array.from({ length: 9 }, (_, i) => lvl(i, ['decimal', 'lowerLetter', 'lowerRoman'][i % 3], `%${i + 1}.`)).join('');
  const numberingXml = `${HEAD}<w:numbering ${NS}><w:abstractNum w:abstractNumId="0"><w:multiLevelType w:val="hybridMultilevel"/>${bullets}</w:abstractNum><w:abstractNum w:abstractNumId="1"><w:multiLevelType w:val="hybridMultilevel"/>${decimals}</w:abstractNum>`
    + `<w:num w:numId="1"><w:abstractNumId w:val="0"/></w:num>`
    + nums.map((n, i) => `<w:num w:numId="${i + 2}"><w:abstractNumId w:val="1"/><w:lvlOverride w:ilvl="${n.level}"><w:startOverride w:val="${n.start}"/></w:lvlOverride></w:num>`).join('') + `</w:numbering>`;
  const REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
  const z = new JSZip();
  z.file('[Content_Types].xml', `${HEAD}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/><Override PartName="/word/numbering.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.numbering+xml"/><Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/></Types>`);
  z.file('_rels/.rels', `${HEAD}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${REL}/officeDocument" Target="word/document.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/></Relationships>`);
  z.file('docProps/core.xml', `${HEAD}<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"><dc:title>${xesc(title || '')}</dc:title><dc:creator>${xesc(S.name || '')}</dc:creator><dcterms:created xsi:type="dcterms:W3CDTF">${new Date().toISOString().slice(0, 19)}Z</dcterms:created></cp:coreProperties>`);
  z.file('word/document.xml', documentXml);
  z.file('word/styles.xml', stylesXml);
  z.file('word/numbering.xml', numberingXml);
  z.file('word/_rels/document.xml.rels', `${HEAD}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${REL}/styles" Target="styles.xml"/><Relationship Id="rId2" Type="${REL}/numbering" Target="numbering.xml"/>${links.map((h, i) => `<Relationship Id="rLink${i + 1}" Type="${REL}/hyperlink" Target="${xesc(h)}" TargetMode="External"/>`).join('')}</Relationships>`);
  return z.generateAsync({ type: 'blob', mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', compression: 'DEFLATE' });
}
