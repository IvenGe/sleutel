'use strict';
// Word, PowerPoint and Excel files attached to a message are read right (web/app/files/office-read.js, which
// ui/attachments.js officeText hands the parts of the file): a sheet written by openpyxl or pandas keeps its rows and its
// dates, slides come in their order with their notes, and tracked changes are marked. The files are made in the page
// with its own JSZip from XML written here, as those programs write it; the text the model gets is read from the request.
// Seen failing at the base (66a24b0): the sheet came out empty, the slides in the order of their file names and without
// their notes, and the deleted words of the document as if they were still in it.
//   SLEUTEL_RUNNER_URL=http://127.0.0.1:18790 SLEUTEL_RUNNER_TOKEN=test node --test --test-concurrency=1 test/ui/office.test.js
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { stack, open, done } = require('./lib');

const NO_CDN = process.env.SLEUTEL_NO_CDN === '1' && 'SLEUTEL_NO_CDN=1: the zip tool (JSZip) is not loaded';
let app, ui, page;
before(async () => {
  app = await stack(); ui = await open(app); page = ui.page;
  await ui.use('anthropic', 'claude-sonnet-5');
  await ui.sl(() => { const S = window.__sl.S; S.autoTitle = false; window.__sl.saveSettings(); });
});
after(async () => { if (ui) await ui.close(); if (app) await app.stop(); await done(); });

const chats = () => app.model.requests.filter(r => r.body.stream);
const lastBlocks = r => { const m = r.body.messages.filter(x => x.role === 'user').pop(); return Array.isArray(m.content) ? m.content : [{ type: 'text', text: m.content }]; };
// A zip made in the page by its JSZip from { part name: text }, as its bytes.
async function zip(files) {
  await page.waitForFunction(() => !!window.JSZip, null, { timeout: 20000 });
  const b64 = await page.evaluate(files => { const z = new window.JSZip(); for (const [n, x] of Object.entries(files)) z.file(n, x); return z.generateAsync({ type: 'base64' }); }, files);
  return Buffer.from(b64, 'base64');
}
// A new chat with the file attached and a message sent: the text block of the file, as the model got it.
async function sent(name, mimeType, buffer) {
  await page.click('#newChat');
  app.model.requests.length = 0;
  await page.setInputFiles('#file', { name, mimeType, buffer });
  await page.locator('#chips .chip', { hasText: name }).waitFor();
  await ui.say('say: Read it.'); await ui.reply(/Read it/);
  const block = lastBlocks(chats().pop()).find(b => b.type === 'text' && b.text.startsWith(`<file name="${name}"`));
  assert.ok(block, `the request holds ${name}`);
  return block.text;
}

const HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
const R = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const rels = list => `${HEAD}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${list}</Relationships>`;
const TYPES = `${HEAD}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="xml" ContentType="application/xml"/><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/></Types>`;

test('an Excel file written by openpyxl is read with its rows and dates', { skip: NO_CDN }, async () => {
  const MAIN = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
  // as openpyxl writes it (pandas' to_excel too): Type and Target before Id, r:id before name, s before r, datetimes
  // with a format of their own
  const bytes = await zip({
    '[Content_Types].xml': TYPES,
    '_rels/.rels': rels(`<Relationship Type="${R}/officeDocument" Target="xl/workbook.xml" Id="rId1"/>`),
    'xl/workbook.xml': `${HEAD}<workbook xmlns="${MAIN}"><workbookPr/><sheets><sheet xmlns:r="${R}" r:id="rId1" sheetId="1" name="Orders"/></sheets></workbook>`,
    'xl/_rels/workbook.xml.rels': rels(`<Relationship Type="${R}/worksheet" Target="/xl/worksheets/sheet1.xml" Id="rId1"/><Relationship Type="${R}/styles" Target="/xl/styles.xml" Id="rId2"/>`),
    'xl/styles.xml': `${HEAD}<styleSheet xmlns="${MAIN}"><numFmts count="1"><numFmt numFmtId="164" formatCode="YYYY-MM-DD HH:MM:SS"/></numFmts>`
      + '<cellXfs count="3"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" pivotButton="0" quotePrefix="0" xfId="0"/><xf numFmtId="14" fontId="0" fillId="0" borderId="0" applyNumberFormat="1" pivotButton="0" quotePrefix="0" xfId="0"/>'
      + '<xf numFmtId="164" fontId="0" fillId="0" borderId="0" applyNumberFormat="1" pivotButton="0" quotePrefix="0" xfId="0"/></cellXfs></styleSheet>',
    'xl/worksheets/sheet1.xml': `${HEAD}<worksheet xmlns="${MAIN}"><sheetData>`
      + '<row r="1"><c s="0" r="A1" t="inlineStr"><is><t>Item</t></is></c><c s="0" r="B1" t="inlineStr"><is><t>Qty</t></is></c><c s="0" r="C1" t="inlineStr"><is><t>Delivered</t></is></c><c s="0" r="D1" t="inlineStr"><is><t>Paid</t></is></c></row>'
      + '<row r="2"><c s="0" r="A2" t="inlineStr"><is><t>Pears</t></is></c><c s="0" r="B2" t="n"><v>12</v></c><c s="1" r="C2" t="n"><v>45000</v></c><c s="2" r="D2" t="n"><v>45001.5</v></c></row>'
      + '</sheetData></worksheet>',
  });
  const text = await sent('orders.xlsx', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', bytes);
  assert.equal(text, '<file name="orders.xlsx" note="text extracted from the original file">\n## Sheet: Orders\nItem\tQty\tDelivered\tPaid\nPears\t12\t2023-03-15\t2023-03-16 12:00:00\n</file>');
});

test('a PowerPoint file is read in its slide order, with its notes', { skip: NO_CDN }, async () => {
  const P = 'xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"';
  const sp = (ph, text) => `<p:sp><p:nvSpPr><p:cNvPr id="2" name="Shape"/><p:cNvSpPr/><p:nvPr><p:ph type="${ph}"/></p:nvPr></p:nvSpPr><p:spPr/><p:txBody><a:bodyPr/><a:p><a:r><a:t>${text}</a:t></a:r></a:p></p:txBody></p:sp>`;
  const slide = (text, show = '') => `${HEAD}<p:sld ${P}${show}><p:cSld><p:spTree>${sp('title', text)}</p:spTree></p:cSld></p:sld>`;
  const bytes = await zip({
    '[Content_Types].xml': TYPES,
    '_rels/.rels': rels(`<Relationship Id="rId1" Type="${R}/officeDocument" Target="ppt/presentation.xml"/>`),
    'ppt/presentation.xml': `${HEAD}<p:presentation ${P}><p:sldIdLst><p:sldId id="256" r:id="rId1"/><p:sldId id="257" r:id="rId2"/><p:sldId id="258" r:id="rId3"/></p:sldIdLst></p:presentation>`,
    'ppt/_rels/presentation.xml.rels': rels(`<Relationship Id="rId1" Type="${R}/slide" Target="slides/slide3.xml"/><Relationship Id="rId2" Type="${R}/slide" Target="slides/slide1.xml"/><Relationship Id="rId3" Type="${R}/slide" Target="slides/slide2.xml"/>`),
    'ppt/slides/slide1.xml': slide('The plan', ' show="0"'),
    'ppt/slides/slide2.xml': slide('Questions'),
    'ppt/slides/slide3.xml': slide('Welcome'),
    'ppt/slides/_rels/slide3.xml.rels': rels(`<Relationship Id="rId1" Type="${R}/notesSlide" Target="../notesSlides/notesSlide1.xml"/>`),
    'ppt/notesSlides/notesSlide1.xml': `${HEAD}<p:notes ${P}><p:cSld><p:spTree>${sp('body', 'Say this aloud.')}${sp('sldNum', '1')}</p:spTree></p:cSld></p:notes>`,
  });
  const text = await sent('talk.pptx', 'application/vnd.openxmlformats-officedocument.presentationml.presentation', bytes);
  assert.equal(text, '<file name="talk.pptx" note="text extracted from the original file">\n## Slide 1\nWelcome\nNotes: Say this aloud.\n\n## Slide 2 (hidden)\nThe plan\n\n## Slide 3\nQuestions\n</file>');
});

test('a Word file with tracked changes marks them', { skip: NO_CDN }, async () => {
  const W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"';
  const bytes = await zip({
    '[Content_Types].xml': TYPES,
    '_rels/.rels': rels(`<Relationship Id="rId1" Type="${R}/officeDocument" Target="word/document.xml"/>`),
    'word/document.xml': `${HEAD}<w:document ${W}><w:body><w:p><w:r><w:t xml:space="preserve">The hedge costs </w:t></w:r>`
      + '<w:del w:id="1" w:author="Ann" w:date="2024-01-02T10:00:00Z"><w:r><w:delText>300</w:delText></w:r></w:del><w:ins w:id="2" w:author="Ann" w:date="2024-01-02T10:00:00Z"><w:r><w:t>400</w:t></w:r></w:ins>'
      + '<w:r><w:t xml:space="preserve"> euro.</w:t></w:r></w:p><w:tbl><w:tr><w:tc><w:p><w:r><w:t>a</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>b</w:t></w:r></w:p></w:tc></w:tr></w:tbl><w:sectPr/></w:body></w:document>',
  });
  const text = await sent('hedge.docx', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', bytes);
  assert.equal(text, '<file name="hedge.docx" note="text extracted from the original file">\nThis document has tracked changes, marked [inserted: …] and [deleted: …].\nThe hedge costs [deleted: 300][inserted: 400] euro.\na\tb\n</file>');
});

test('a zip archive is listed with the text of its text files, as before', { skip: NO_CDN }, async () => {
  const bytes = await zip({ 'notes.txt': 'Water the hedge.', 'pictures/hedge.bin': '\u0000\u0001' });
  const text = await sent('garden.zip', 'application/zip', bytes);
  assert.equal(text, '<file name="garden.zip" note="text extracted from the original file">\nArchive with 2 files:\nnotes.txt\npictures/hedge.bin\n\n<file name="notes.txt">\nWater the hedge.\n</file>\n</file>');
});

test('a file whose zip is broken is attached as a file that cannot be read, as before', async () => {
  const text = await sent('broken.docx', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', Buffer.concat([Buffer.from('PK\u0003\u0004'), Buffer.alloc(60)]));
  assert.match(text, /^<file name="broken\.docx" type="application\/vnd\.openxmlformats-officedocument\.wordprocessingml\.document" size="[^"]+">\[This is a binary file\./);
});

test('the page logged no errors', () => {
  assert.deepEqual(ui.errors, []);
});
