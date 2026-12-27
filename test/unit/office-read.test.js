'use strict';
// Word, PowerPoint and Excel files read as text (web/app/files/office-read.js), checked without a browser: the XML parts
// of the file in, as the programs that make such files write them, and the text that goes to the model out. Before,
// a sheet written by openpyxl or pandas came out empty, dates came out as numbers, slides in the order of their file
// names without their notes, and a document with tracked changes as if the deleted words were still in it.
//   node --test test/unit/office-read.test.js
const test = require('node:test'), assert = require('node:assert');
const fs = require('fs'), path = require('path'), { pathToFileURL } = require('url');

const FILE = path.join(__dirname, '..', '..', 'web', 'app', 'files', 'office-read.js');
const load = () => import(pathToFileURL(FILE));
const parts = o => new Map(Object.entries(o));

/* ================= the parts, as they are written ================= */

const HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
const MAIN = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main', R = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const rels = list => `${HEAD}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${list}</Relationships>`;
const rel = (id, type, target) => `<Relationship Id="${id}" Type="${R}/${type}" Target="${target}"/>`;
// openpyxl writes the attributes in another order than Excel: Type and Target before Id, r:id before name, s before r.
const relOpenpyxl = (id, type, target) => `<Relationship Type="${R}/${type}" Target="${target}" Id="${id}"/>`;
const book = (sheets, pr = '') => `${HEAD}<workbook xmlns="${MAIN}" xmlns:r="${R}">${pr}<bookViews><workbookView/></bookViews><sheets>${sheets}</sheets></workbook>`;
const sheet = rows => `${HEAD}<worksheet xmlns="${MAIN}"><dimension ref="A1"/><sheetViews><sheetView workbookViewId="0"/></sheetViews><sheetData>${rows}</sheetData><pageMargins left="0.75" right="0.75" top="1" bottom="1" header="0.5" footer="0.5"/></worksheet>`;
const strings = list => `${HEAD}<sst xmlns="${MAIN}" uniqueCount="${list.length}">${list.map(s => s.startsWith('<') ? s : `<si><t>${s}</t></si>`).join('')}</sst>`;
// A style sheet with the number formats given (id → code) and the cell styles (each a numFmtId). The style of the cell
// styles (cellStyleXfs) names a date format, which is not what the cells use.
const styles = (fmts, xfs) => `${HEAD}<styleSheet xmlns="${MAIN}"><numFmts count="${Object.keys(fmts).length}">`
  + Object.entries(fmts).map(([id, code]) => `<numFmt numFmtId="${id}" formatCode="${code}"/>`).join('') + '</numFmts>'
  + '<fonts count="1"><font><sz val="11"/></font></fonts><cellStyleXfs count="1"><xf numFmtId="14" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>'
  + `<cellXfs count="${xfs.length}">${xfs.map(id => `<xf numFmtId="${id}" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>`).join('')}</cellXfs>`
  + '<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles><dxfs count="1"><dxf><numFmt numFmtId="170" formatCode="yyyy"/></dxf></dxfs></styleSheet>';

/* ================= the module ================= */

test('the reader is pure: it imports nothing and names no window, document or JSZip', () => {
  // the code without its comments and the text of its strings ('word/document.xml' names a part, not the page)
  const code = fs.readFileSync(FILE, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/'(?:[^'\\\n]|\\.)*'|`(?:[^`\\]|\\.)*`/g, "''").replace(/\/\/.*$/gm, '');
  assert.doesNotMatch(code, /^\s*(import|export\s[^'"]*\sfrom)\b|\bimport\(/m);
  assert.doesNotMatch(code, /\b(window|document|JSZip|globalThis|self)\b/);
});

test('attrs reads the attributes of a tag in any order, decoded once', async () => {
  const { attrs } = await load();
  const a = attrs('<sheet r:id="rId1" sheetId="1" name="Q&amp;A &#233;t&#xE9;" state=\'hidden\'/>');
  assert.equal(a.name, 'Q&A été');
  assert.equal(a['r:id'], 'rId1');
  assert.equal(a.sheetId, '1');
  assert.equal(a.state, 'hidden');
  assert.equal(attrs('<c\n  s="2"\tr="B7" t="s">').r, 'B7');
  // an attribute of its own wins over one of the same name with a prefix, whatever their order
  assert.equal(attrs('<p:sldId r:id="rId2" id="256"/>').id, '256');
  assert.equal(attrs('<p:sldId id="256" r:id="rId2"/>').id, '256');
  assert.equal(attrs('<x a="1 > 0"/>').a, '1 > 0');
  assert.equal(attrs('<x a="&#38;amp;"/>').a, '&amp;');
});

test('xmlDecode decodes each entity once', async () => {
  const { xmlDecode } = await load();
  assert.equal(xmlDecode('Fish &amp; chips &lt;b&gt; &quot;q&quot; &apos;a&apos; &#233;t&#xE9; &#x1F600;'), 'Fish & chips <b> "q" \'a\' été 😀');
  assert.equal(xmlDecode('&#38;amp;'), '&amp;');
  assert.equal(xmlDecode('&amp;lt;'), '&lt;');
  assert.equal(xmlDecode('&#1114112; &#xD800; &nbsp; &'), '&#1114112; &#xD800; &nbsp; &', 'what is no character of XML stays as written');
});

/* ================= Excel ================= */

test('a sheet written by openpyxl is read: its rows, tab-separated, with its date', async () => {
  const { readOffice } = await load();
  const text = readOffice('xlsx', parts({
    '[Content_Types].xml': `${HEAD}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"/>`,
    '_rels/.rels': rels(relOpenpyxl('rId1', 'officeDocument', 'xl/workbook.xml')),
    'xl/workbook.xml': book('<sheet xmlns:r="' + R + '" r:id="rId1" sheetId="1" name="Orders"/>', '<workbookPr/>'),
    'xl/_rels/workbook.xml.rels': rels(relOpenpyxl('rId1', 'worksheet', '/xl/worksheets/sheet1.xml') + relOpenpyxl('rId2', 'styles', '/xl/styles.xml') + relOpenpyxl('rId3', 'sharedStrings', '/xl/sharedStrings.xml')),
    'xl/sharedStrings.xml': strings(['Item', 'Qty', 'Delivered', 'Pears']),
    'xl/styles.xml': styles({}, [0, 14]),
    'xl/worksheets/sheet1.xml': sheet('<row r="1"><c s="0" r="A1" t="s"><v>0</v></c><c s="0" r="B1" t="s"><v>1</v></c><c s="0" r="C1" t="s"><v>2</v></c></row>'
      + '<row r="2"><c s="0" r="A2" t="s"><v>3</v></c><c s="0" r="B2" t="n"><v>12</v></c><c s="1" r="C2" t="n"><v>45000</v></c></row>'),
  }));
  assert.equal(text, '## Sheet: Orders\nItem\tQty\tDelivered\nPears\t12\t2023-03-15');
});

test('a sheet written by Excel is read as before', async () => {
  const { readOffice } = await load();
  const text = readOffice('xlsm', parts({
    'xl/workbook.xml': book('<sheet name="Sheet1" sheetId="1" r:id="rId1"/>'),
    'xl/_rels/workbook.xml.rels': rels(rel('rId1', 'worksheet', 'worksheets/sheet1.xml')),
    'xl/sharedStrings.xml': strings(['Name', 'Ann']),
    'xl/worksheets/sheet1.xml': sheet('<row r="1" spans="1:2"><c r="A1" t="s"><v>0</v></c><c r="B1"><v>3.5</v></c></row><row r="2" spans="1:2"><c r="A2" t="s"><v>1</v></c><c r="B2"><v>7</v></c></row>'),
  }));
  assert.equal(text, '## Sheet: Sheet1\nName\t3.5\nAnn\t7');
});

// The number of a cell with a date format is a day (and its fraction the time) since the start of the system of the book.
test('dates and times are written as dates and times, numbers as numbers', async () => {
  const { readOffice } = await load();
  const FMTS = { 164: 'yyyy-mm-dd h:mm:ss', 165: 'dd/mm/yyyy', 166: '&quot;day &quot;0', 167: 'mm:ss', 168: '[h]:mm', 169: '0.00%', 171: 'h:mm', 172: 'YYYY-MM-DD HH:MM:SS', 173: '[$-409]mmmm d\\, yyyy;@', 174: '[Red]#,##0.00' };
  // styles: 0 General, 1 built-in 14, 2 built-in 22, 3 164, 4 165, 5 166, 6 167, 7 168, 8 169, 9 171, 10 172, 11 173, 12 174,
  // 13 170 (a number format only a conditional format names: General for the cell)
  const xfs = [0, 14, 22, 164, 165, 166, 167, 168, 169, 171, 172, 173, 174, 170];
  const cells = [[1, 45000, '2023-03-15'], [3, 45000.5, '2023-03-15 12:00:00'], [2, 45000.5, '2023-03-15 12:00'], [4, 45000, '2023-03-15'],
    [5, 5, '5'], [6, 0.0125, '00:18:00'], [7, 1.5, '36:00'], [8, 0.25, '0.25'], [0, 45000, '45000'], [0, 0.1, '0.1'],
    [1, 61, '1900-03-01'], [1, 60, '1900-02-29'], [1, 59, '1900-02-28'], [1, 1, '1900-01-01'], [9, 0.75, '18:00'], [9, 1.75, '18:00'],
    [3, 45000.9999999, '2023-03-16 00:00:00'], [1, -1, '-1'], [1, 0, '0'], [3, -0.5, '-0.5'], [10, 45000.25, '2023-03-15 06:00:00'],
    [11, 45000, '2023-03-15'], [12, 45000, '45000'], [13, 45000, '45000']];
  const xml = sheet(cells.map(([s, v], i) => `<row r="${i + 1}"><c r="A${i + 1}" s="${s}"><v>${v}</v></c></row>`).join(''));
  const text = readOffice('xlsx', parts({
    'xl/workbook.xml': book('<sheet name="Times" sheetId="1" r:id="rId1"/>'),
    'xl/_rels/workbook.xml.rels': rels(rel('rId1', 'worksheet', 'worksheets/sheet1.xml')),
    'xl/styles.xml': styles(FMTS, xfs),
    'xl/worksheets/sheet1.xml': xml,
  }));
  assert.deepStrictEqual(text.split('\n').slice(1), cells.map(c => c[2]));
  // a book of the 1904 system (Excel on old Macs)
  for (const pr of ['<workbookPr date1904="1"/>', '<workbookPr date1904="true" defaultThemeVersion="124226"/>']) {
    const old = readOffice('xlsx', parts({
      'xl/workbook.xml': book('<sheet name="Old" sheetId="1" r:id="rId1"/>', pr),
      'xl/_rels/workbook.xml.rels': rels(rel('rId1', 'worksheet', 'worksheets/sheet1.xml')),
      'xl/styles.xml': styles({}, [0, 14]),
      'xl/worksheets/sheet1.xml': sheet('<row r="1"><c r="A1" s="1"><v>43538</v></c><c r="B1"><v>43538</v></c></row>'),
    }));
    assert.equal(old, '## Sheet: Old\n2023-03-15\t43538', pr);
  }
});

test('formatKind tells a date, a time and a number apart', async () => {
  const { formatKind } = await load();
  const kind = c => { const k = formatKind(c); return k && `${k.kind}${k.elapsed ? ' elapsed ' + k.elapsed : ''}${k.seconds ? ' s' : ''}`; };
  assert.equal(kind('yyyy-mm-dd h:mm:ss'), 'datetime s');
  assert.equal(kind('dd/mm/yyyy'), 'date');
  assert.equal(kind('m/d/yy h:mm'), 'datetime');
  assert.equal(kind('"day "0'), null);
  assert.equal(kind('0" days"'), null);
  assert.equal(kind('mm:ss'), 'time s');
  assert.equal(kind('[h]:mm'), 'time elapsed h');
  assert.equal(kind('[mm]:ss'), 'time elapsed m s');
  assert.equal(kind('h:mm AM/PM'), 'time');
  assert.equal(kind('[$-F400]h:mm:ss\\ AM/PM'), 'time s');
  assert.equal(kind('[$-409]dddd, mmmm d, yyyy'), 'date');
  assert.equal(kind('\\d0'), null, 'a character after a backslash is written as it is');
  assert.equal(kind('_-* #,##0.00 [$€-2]_-;\\-* #,##0.00 [$€-2]_-'), null);
  for (const c of ['General', '0.00', '0%', '0.00%', '#,##0', '[Red]0.00', '0.00E+00', '@', '# ?/?', '']) assert.equal(kind(c), null, c);
});

test('serialDate gives the day the number names, in either system', async () => {
  const { serialDate } = await load();
  assert.equal(serialDate(45000), '2023-03-15');
  assert.equal(serialDate(45000, { kind: 'datetime', seconds: true }), '2023-03-15 00:00:00');
  assert.equal(serialDate(45000.5, { kind: 'datetime' }), '2023-03-15 12:00');
  assert.equal(serialDate(43538, { date1904: true }), '2023-03-15');
  assert.equal(serialDate(0, { date1904: true, kind: 'datetime' }), '1904-01-01 00:00');
  assert.equal(serialDate(0.5, { kind: 'time', seconds: true }), '12:00:00');
  assert.equal(serialDate(0.999999999, { kind: 'time' }), '00:00', 'a round up to 24:00 is the next day');
  assert.equal(serialDate(2.25, { kind: 'time', elapsed: 'h', seconds: true }), '54:00:00');
  assert.equal(serialDate(1 / 24 / 60 * 90.5, { kind: 'time', elapsed: 'm', seconds: true }), '90:30');
  assert.equal(serialDate(2958465), '9999-12-31');
  for (const n of [-1, 0, 0.5, NaN, Infinity, 2958466]) assert.equal(serialDate(n), null, String(n));
  assert.equal(serialDate('45000'), null, 'not a number');
});

test('every kind of cell value', async () => {
  const { readOffice } = await load();
  const text = readOffice('xlsx', parts({
    'xl/workbook.xml': book('<sheet name="Values" sheetId="1" r:id="rId1"/>'),
    'xl/_rels/workbook.xml.rels': rels(rel('rId1', 'worksheet', 'worksheets/sheet1.xml')),
    'xl/sharedStrings.xml': strings([
      '<si><r><rPr><b/><sz val="11"/></rPr><t>Bold</t></r><r><rPr><sz val="11"/></rPr><t xml:space="preserve"> and plain</t></r><rPh sb="0" eb="4"><t>ボールド</t></rPh><phoneticPr fontId="1"/></si>',
      'Fish &amp; chips, &#233;t&#xE9;', '&#38;amp;', '<si/>', 'after the empty one']),
    'xl/worksheets/sheet1.xml': sheet(
      '<row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="inlineStr"><is><r><t>in</t></r><r><rPr><i/></rPr><t>line</t></r></is></c><c r="C1" t="inlineStr"><is><t>plain inline</t></is></c></row>'
      + '<row r="2"><c r="A2" t="str"><f>A1&amp;"x"</f><v>Boldx</v></c><c r="B2" t="b"><v>1</v></c><c r="C2" t="b"><v>0</v></c><c r="D2" t="e"><f>1/0</f><v>#DIV/0!</v></c><c r="E2" t="d"><v>2023-03-15T10:00:00</v></c><c r="F2"><f>1+2</f><v>3</v></c></row>'
      + '<row r="3"><c r="A3" t="s"><v>1</v></c><c r="B3" t="s"><v>2</v></c><c r="C3" t="s"><v>3</v></c><c r="D3" t="s"><v>4</v></c></row>'),
  }));
  assert.equal(text, '## Sheet: Values\nBold and plain\tinline\tplain inline\nBoldx\tTRUE\tFALSE\t#DIV/0!\t2023-03-15T10:00:00\t3\nFish & chips, été\t&amp;\t\tafter the empty one');
});

test('the shape of a book: prefixes, cells without r, gaps, trailing cells, order, hidden and unnamed sheets', async () => {
  const { readOffice } = await load();
  const X = `xmlns:x="${MAIN}"`;
  const text = readOffice('xlsx', parts({
    'xl/workbook.xml': `${HEAD}<x:workbook ${X} xmlns:r="${R}"><x:sheets><x:sheet name="Second" sheetId="2" r:id="rId2"/><x:sheet name="First" sheetId="1" r:id="rId1"/>`
      + '<x:sheet name="Kept away" sheetId="3" state="hidden" r:id="rId3"/><x:sheet name="Nowhere" sheetId="4" r:id="rId9"/><x:sheet name="Very" sheetId="5" state="veryHidden" r:id="rId4"/></x:sheets></x:workbook>',
    'xl/_rels/workbook.xml.rels': rels(rel('rId1', 'worksheet', 'worksheets/sheet1.xml') + rel('rId2', 'worksheet', 'worksheets/sheet2.xml') + rel('rId3', 'worksheet', 'worksheets/sheet3.xml') + rel('rId4', 'worksheet', 'worksheets/sheet4.xml')),
    'xl/sharedStrings.xml': `${HEAD}<x:sst ${X}><x:si><x:t>prefixed</x:t></x:si></x:sst>`,
    'xl/worksheets/sheet1.xml': `${HEAD}<x:worksheet ${X}><x:sheetData><x:row r="1"><x:c r="A1" t="s"><x:v>0</x:v></x:c><x:c r="B1"><x:v>2</x:v></x:c></x:row></x:sheetData></x:worksheet>`,
    'xl/worksheets/sheet2.xml': sheet('<row><c t="inlineStr"><is><t>one</t></is></c><c><v>2</v></c><c><v>3</v></c></row>'
      + '<row r="2"><c r="A2"><v>a</v></c><c r="C2"><v>c</v></c></row>'
      + '<row r="3"><c r="A3"><v>x</v></c><c r="B3" s="1"/><c r="C3" t="inlineStr"><is><t></t></is></c></row>'
      + '<row r="4"><c r="A4" s="1"/></row><row r="5" spans="1:3"/>'
      + '<row r="6"><c r="B6"><v>b</v></c><c><v>after b</v></c></row>'),
    'xl/worksheets/sheet3.xml': sheet('<row r="1"><c r="A1"><v>secret</v></c></row>'),
    'xl/worksheets/sheet4.xml': sheet(''),
  }));
  assert.equal(text, '## Sheet: Second\none\t2\t3\na\t\tc\nx\n\tb\tafter b\n\n## Sheet: First\nprefixed\t2\n\n## Sheet: Kept away (hidden)\nsecret\n\n## Sheet: Very (hidden)\n');
});

/* ================= PowerPoint ================= */

const P = 'xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"';
const shape = (id, ph, paras) => `<p:sp><p:nvSpPr><p:cNvPr id="${id}" name="Shape ${id}"/><p:cNvSpPr/><p:nvPr>${ph ? `<p:ph type="${ph}"${ph === 'body' ? ' idx="1"' : ''}/>` : ''}</p:nvPr></p:nvSpPr><p:spPr/>`
  + (paras ? `<p:txBody><a:bodyPr/><a:lstStyle/>${paras}</p:txBody>` : '') + '</p:sp>';
const para = (...runs) => `<a:p>${runs.map(r => r === '<br>' ? '<a:br><a:rPr lang="en-US" dirty="0"/></a:br>' : `<a:r><a:rPr lang="en-US" dirty="0"/><a:t>${r}</a:t></a:r>`).join('')}<a:endParaRPr lang="en-US"/></a:p>`;
const slide = (shapes, show = '') => `${HEAD}<p:sld ${P}${show}><p:cSld><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/>${shapes}</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sld>`;

test('slides come in the order of the presentation, with their notes', async () => {
  const { readOffice } = await load();
  const T = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
  const text = readOffice('pptx', parts({
    '_rels/.rels': rels(rel('rId1', 'officeDocument', 'ppt/presentation.xml')),
    'ppt/presentation.xml': `${HEAD}<p:presentation ${P}><p:sldMasterIdLst><p:sldMasterId id="2147483648" r:id="rId4"/></p:sldMasterIdLst><p:notesMasterIdLst><p:notesMasterId r:id="rId5"/></p:notesMasterIdLst>`
      + '<p:sldIdLst><p:sldId id="256" r:id="rId1"/><p:sldId id="257" r:id="rId2"/><p:sldId id="258" r:id="rId3"/></p:sldIdLst><p:sldSz cx="12192000" cy="6858000"/></p:presentation>',
    'ppt/_rels/presentation.xml.rels': rels(rel('rId1', 'slide', 'slides/slide3.xml') + rel('rId2', 'slide', 'slides/slide1.xml') + rel('rId3', 'slide', '/ppt/slides/slide2.xml')
      + rel('rId4', 'slideMaster', 'slideMasters/slideMaster1.xml') + rel('rId5', 'notesMaster', 'notesMasters/notesMaster1.xml')),
    'ppt/slides/slide1.xml': slide(shape(2, 'title', para('Second')), ' show="0"'),
    'ppt/slides/slide2.xml': slide(shape(2, 'title', para('Third')) + shape(3, 'sldNum', '<a:p><a:fld id="{B6F15528}" type="slidenum"><a:t>3</a:t></a:fld></a:p>')),
    'ppt/slides/slide3.xml': slide(shape(2, 'title', para('First in the list')) + shape(3, 'body', para('Point one', '<br>', 'Point two') + para('Tab', '\t', 'bed'))),
    'ppt/slides/slide4.xml': slide(shape(2, null, para('Left over'))),
    'ppt/slides/_rels/slide3.xml.rels': rels(`<Relationship Id="rId1" Type="${T}/slideLayout" Target="../slideLayouts/slideLayout2.xml"/><Relationship Id="rId2" Type="${T}/notesSlide" Target="../notesSlides/notesSlide1.xml"/>`),
    'ppt/slides/_rels/slide1.xml.rels': rels(rel('rId1', 'slideLayout', '../slideLayouts/slideLayout1.xml')),
    'ppt/notesSlides/notesSlide1.xml': `${HEAD}<p:notes ${P}><p:cSld><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/>`
      + shape(2, 'sldImg', '') + shape(3, 'body', para('Say this aloud.')) + shape(4, 'sldNum', '<a:p><a:fld id="{1}" type="slidenum"><a:t>1</a:t></a:fld></a:p>') + '</p:spTree></p:cSld></p:notes>',
    'ppt/notesSlides/_rels/notesSlide1.xml.rels': rels(rel('rId1', 'slide', '../slides/slide3.xml')),
  }));
  assert.equal(text, '## Slide 1\nFirst in the list\nPoint one\nPoint two\nTab\tbed\nNotes: Say this aloud.\n\n## Slide 2 (hidden)\nSecond\n\n## Slide 3\nThird\n3\n\n## Slide 4\nLeft over');
});

test('a presentation without its list of slides reads them by their number, as before', async () => {
  const { readOffice } = await load();
  const text = readOffice('pptm', parts({ 'ppt/slides/slide10.xml': slide(shape(2, 'title', para('Ten'))), 'ppt/slides/slide2.xml': slide(shape(2, 'title', para('Two'))) }));
  assert.equal(text, '## Slide 1\nTwo\n\n## Slide 2\nTen');
});

/* ================= Word ================= */

const W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006"';
const doc = body => `${HEAD}<w:document ${W}><w:body>${body}<w:sectPr><w:pgSz w:w="12240" w:h="15840"/></w:sectPr></w:body></w:document>`;
const wp = (...runs) => `<w:p><w:pPr><w:pStyle w:val="Normal"/><w:tabs><w:tab w:val="left" w:pos="720"/></w:tabs></w:pPr>${runs.join('')}</w:p>`;
const wr = t => `<w:r><w:rPr><w:b/></w:rPr><w:t xml:space="preserve">${t}</w:t></w:r>`;
const cell = t => `<w:tc><w:tcPr><w:tcW w:w="4675" w:type="dxa"/></w:tcPr>${wp(wr(t))}</w:tc>`;

test('a Word file marks its tracked changes, and leaves out field codes', async () => {
  const { readOffice } = await load();
  const text = readOffice('docx', parts({
    'word/document.xml': doc(
      wp(wr('Intro'), '<w:r><w:tab/><w:t>tabbed</w:t></w:r>', '<w:r><w:br/><w:t>next line</w:t></w:r>')
      + wp(wr('Keep '), '<w:del w:id="1" w:author="Ann" w:date="2024-01-02T10:00:00Z"><w:r><w:rPr><w:i/></w:rPr><w:delText>old words</w:delText></w:r></w:del>',
        '<w:ins w:id="2" w:author="Ann" w:date="2024-01-02T10:00:00Z"><w:r><w:t>new words</w:t></w:r></w:ins>', wr(' and the rest.'))
      + '<w:p><w:pPr><w:rPr><w:ins w:id="3" w:author="Ann"/></w:rPr></w:pPr><w:r><w:t xml:space="preserve">Page </w:t></w:r><w:r><w:fldChar w:fldCharType="begin"/></w:r>'
      + '<w:r><w:instrText xml:space="preserve"> PAGE \\* MERGEFORMAT </w:instrText></w:r><w:r><w:fldChar w:fldCharType="separate"/></w:r><w:r><w:t>7</w:t></w:r><w:r><w:fldChar w:fldCharType="end"/></w:r></w:p>'
      + `<w:tbl><w:tblPr><w:tblW w:w="0" w:type="auto"/></w:tblPr><w:tblGrid><w:gridCol w:w="4675"/><w:gridCol w:w="4675"/></w:tblGrid><w:tr><w:trPr><w:ins w:id="4" w:author="Ann"/></w:trPr>${cell('a')}${cell('b')}</w:tr><w:tr>${cell('c')}${cell('d')}</w:tr></w:tbl>`
      + wp(wr('Fish &amp; chips &#38;amp;'))),
  }));
  assert.equal(text, 'This document has tracked changes, marked [inserted: …] and [deleted: …].\n'
    + 'Intro\ttabbed\nnext line\nKeep [deleted: old words][inserted: new words] and the rest.\nPage 7\na\tb\nc\td\nFish & chips &amp;');
});

test('a Word file without tracked changes reads as before, its tables a row per line', async () => {
  const { readOffice } = await load();
  const twoParas = `<w:tc>${wp(wr('first'))}${wp(wr('second'))}</w:tc>`;
  const text = readOffice('dotx', parts({
    'word/document.xml': doc(wp(wr('Title')) + '<w:p/>' + wp() + wp() + wp(wr('After three empty ones'))
      + `<w:tbl><w:tr>${twoParas}<w:tc>${wp()}</w:tc>${cell('three')}</w:tr></w:tbl>`
      // a text box: Word writes it twice, the second time for programs that do not know the first way
      + wp(wr('Before '), '<w:r><mc:AlternateContent><mc:Choice Requires="wps"><w:drawing><wps:txbx><w:txbxContent>' + wp(wr('in the box')) + '</w:txbxContent></wps:txbx></w:drawing></mc:Choice>'
        + '<mc:Fallback><w:pict><v:textbox><w:txbxContent>' + wp(wr('in the box')) + '</w:txbxContent></v:textbox></w:pict></mc:Fallback></mc:AlternateContent></w:r>', wr('after'))),
  }));
  assert.equal(text, 'Title\n\nAfter three empty ones\nfirst second\t\tthree\nBefore in the box\nafter');
});

test('the main part of a document is found through the package\'s own list, also under another name', async () => {
  const { readOffice } = await load();
  const text = readOffice('docx', parts({ '_rels/.rels': rels(rel('rId1', 'officeDocument', '/word/document2.xml')), 'word/document2.xml': doc(wp(wr('Written by Word on the web'))) }));
  assert.equal(text, 'Written by Word on the web');
});

/* ================= the rest, as before ================= */

test('an OpenDocument file reads as before', async () => {
  const { readOffice } = await load();
  const content = `${HEAD}<office:document-content xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0">`
    + '<office:body><office:text><text:h text:outline-level="1">Title</text:h><text:p text:style-name="P1">One<text:tab/>two<text:line-break/>three</text:p><text:p/>'
    + '<text:p>Fish &amp; chips</text:p></office:text></office:body></office:document-content>';
  for (const ext of ['odt', 'ods', 'odp']) assert.equal(readOffice(ext, parts({ 'content.xml': content, 'styles.xml': '<office:document-styles/>' })), 'Title\nOne\ttwo\nthree\n\nFish & chips', ext);
});

test('a file that is no Office file is left to the archive listing', async () => {
  const { readOffice } = await load();
  assert.equal(readOffice('zip', parts({ 'a.xml': '<a>x</a>' })), null);
  assert.equal(readOffice('docx', parts({})), '', 'a Word file without its text');
});

/* ================= what the first reading missed (checked on COMPOSER part B) ================= */

// openpyxl and pandas write a formula without the value it gives (only Excel works it out, when it saves the file): the
// cell was empty, so a total read as nothing. It now reads as its formula, which says what the cell holds.
test('a formula written without its value reads as the formula', async () => {
  const { readOffice } = await load();
  const text = readOffice('xlsx', parts({
    'xl/workbook.xml': book('<sheet name="Report" sheetId="1" r:id="rId1"/>'),
    'xl/_rels/workbook.xml.rels': rels(rel('rId1', 'worksheet', 'worksheets/sheet1.xml')),
    'xl/worksheets/sheet1.xml': sheet('<row r="7"><c r="A7" t="inlineStr"><is><t>formula</t></is></c><c r="B7"><v>2</v></c><c r="C7"><f>B7*3</f><v></v></c>'
      + '<c r="D7"><f>SUM(B1:B6)</f></c><c r="E7" t="str"><f>A7&amp;"!"</f><v/></c><c r="F7"><f>B7+1</f><v>3</v></c><c r="G7"><f t="shared" si="0"/></c><c r="H7"><v>9</v></c></row>'),
  }));
  assert.equal(text, '## Sheet: Report\nformula\t2\t=B7*3\t=SUM(B1:B6)\t=A7&"!"\t3\t\t9');
});

test('a month name is a date, and a time in a cell with a date and a time is a time', async () => {
  const { formatKind, serialDate, readOffice } = await load();
  for (const c of ['mmmm', 'mmm', 'mm', '[$-409]mmmm', 'mmmm;@']) assert.equal(formatKind(c) && formatKind(c).kind, 'date', c);
  for (const c of ['h:mm AM/PM', 'h:mm a/p', 'mm:ss', '[mm]:ss']) assert.equal(formatKind(c) && formatKind(c).kind, 'time', c);
  for (const c of ['0" m"', '0\\m', 'General', '0.00']) assert.equal(formatKind(c), null, c);
  const text = readOffice('xlsx', parts({
    'xl/workbook.xml': book('<sheet name="M" sheetId="1" r:id="rId1"/>'),
    'xl/_rels/workbook.xml.rels': rels(rel('rId1', 'worksheet', 'worksheets/sheet1.xml')),
    'xl/styles.xml': styles({ 164: 'mmmm' }, [0, 164]),
    'xl/worksheets/sheet1.xml': sheet('<row r="1"><c r="A1" s="1"><v>45000</v></c></row>'),
  }));
  assert.equal(text, '## Sheet: M\n2023-03-15');
  assert.equal(serialDate(0.5, { kind: 'datetime' }), '12:00', 'day 0 of 1900 is no day Excel shows: the time alone');
  assert.equal(serialDate(0.75, { kind: 'datetime', seconds: true }), '18:00:00');
  assert.equal(serialDate(0.5, { kind: 'datetime', date1904: true }), '1904-01-01 12:00', 'day 0 of 1904 is a day');
  assert.equal(serialDate(1.5, { kind: 'datetime' }), '1900-01-01 12:00');
  assert.equal(serialDate(0.5, { kind: 'date' }), null, 'a date alone below 1 stays as written');
});

// Excel writes a character that XML cannot hold in a string (a carriage return, some control characters) as _xHHHH_, and
// a "_x" that was typed as _x005F_x.
test('the escapes of Excel in a string are read back', async () => {
  const { readOffice } = await load();
  const text = readOffice('xlsx', parts({
    'xl/workbook.xml': book('<sheet name="E" sheetId="1" r:id="rId1"/>'),
    'xl/_rels/workbook.xml.rels': rels(rel('rId1', 'worksheet', 'worksheets/sheet1.xml')),
    'xl/sharedStrings.xml': strings(['a_x0009_b', 'typed _x005F_x000D_ as it is', 'no _x00 escape']),
    'xl/worksheets/sheet1.xml': sheet('<row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c><c r="C1" t="s"><v>2</v></c><c r="D1" t="inlineStr"><is><t>line_x000D_</t></is></c></row>'),
  }));
  assert.equal(text, '## Sheet: E\na\tb\ttyped _x000D_ as it is\tno _x00 escape\tline\r');
});

const FOOT = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const notes = (kind, list) => `${HEAD}<w:${kind}s ${W}>`
  + `<w:${kind} w:type="separator" w:id="-1"><w:p><w:r><w:separator/></w:r></w:p></w:${kind}><w:${kind} w:type="continuationSeparator" w:id="0"><w:p><w:r><w:continuationSeparator/></w:r></w:p></w:${kind}>`
  + list.map(([id, ...paras]) => `<w:${kind} w:id="${id}">${paras.map((t, i) => wp(i ? '' : `<w:r><w:rPr><w:rStyle w:val="FootnoteReference"/></w:rPr><w:${kind}Ref/></w:r>`, wr(t))).join('')}</w:${kind}>`).join('') + `</w:${kind}s>`;
test('the footnotes and endnotes of a Word file come after its text, each marked where it stands', async () => {
  const { readOffice } = await load();
  const ref = (kind, id) => `<w:r><w:rPr><w:rStyle w:val="FootnoteReference"/></w:rPr><w:${kind}Reference w:id="${id}"/></w:r>`;
  const text = readOffice('docx', parts({
    'word/document.xml': doc(wp(wr('Revenue grew by 4%.'), ref('footnote', 2)) + wp(wr('Costs fell.'), ref('footnote', 1), wr(' See the annex.'), ref('endnote', 1))),
    'word/_rels/document.xml.rels': rels(`<Relationship Id="rId4" Type="${FOOT}/footnotes" Target="footnotes.xml"/><Relationship Id="rId5" Type="${FOOT}/endnotes" Target="/word/endnotes.xml"/>`),
    'word/footnotes.xml': notes('footnote', [[1, ' Only the costs of the shop.'], [2, ' The source of the figure.', 'A second paragraph.']]),
    'word/endnotes.xml': notes('endnote', [[1, ' The annex is on page 9.']]),
  }));
  assert.equal(text, 'Revenue grew by 4%.[footnote 1]\nCosts fell.[footnote 2] See the annex.[endnote 1]\n\n'
    + '## Footnotes\n1. The source of the figure. A second paragraph.\n2. Only the costs of the shop.\n\n## Endnotes\n1. The annex is on page 9.');
  // a document without notes reads as before, also with the empty footnotes part Word always writes
  const plain = readOffice('docx', parts({ 'word/document.xml': doc(wp(wr('Plain'))), 'word/_rels/document.xml.rels': rels(`<Relationship Id="rId4" Type="${FOOT}/footnotes" Target="footnotes.xml"/>`), 'word/footnotes.xml': notes('footnote', []) }));
  assert.equal(plain, 'Plain');
});
