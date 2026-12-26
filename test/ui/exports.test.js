'use strict';
// What a chat or a reply becomes as a file: Markdown, Word, PDF and Excel, as the user downloads them from the menus.
// The files are read back here: Markdown with the page's own Markdown reader, Word and Excel by unpacking them with
// the page's JSZip, PDF with the page's PDF reader.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs'), os = require('os'), path = require('path');
const { stack, open, done } = require('./lib');

let app, ui;
// The fonts a PDF borrows characters from are fetched by the page, which needs the header that lets it read a file of
// another site. lib.js keeps the files of the CDN without it, so the fonts are served here, from the same folder.
// A font the CDN does not give is noted: a test that needs it is skipped, as other tests that need a CDN are.
const CDN = path.join(os.tmpdir(), 'sleutel-ui-cdn'), fontsDown = [];
async function fonts(route) {
  const url = route.request().url(), file = path.join(CDN, encodeURIComponent(url));
  try {
    if (!fs.existsSync(file)) { const res = await route.fetch(); if (!res.ok()) { fontsDown.push(url); return route.fulfill({ response: res }); } fs.mkdirSync(CDN, { recursive: true }); fs.writeFileSync(file, await res.body()); }
    await route.fulfill({ body: fs.readFileSync(file), contentType: 'font/ttf', headers: { 'access-control-allow-origin': '*' } });
  } catch { fontsDown.push(url); await route.abort().catch(() => {}); }
}
before(async () => {
  app = await stack(); ui = await open(app); await ui.use('anthropic', 'claude-haiku-5-5');
  await ui.ctx.route(/^https:\/\/cdn\.jsdelivr\.net\/npm\/.*\.ttf$/, fonts);
});
after(async () => { if (ui) await ui.close(); if (app) await app.stop(); await done(); });

/* ================= what the tests share ================= */

// Adds a chat with these messages ([role, text] pairs) and opens it. Replies are Claude Haiku's.
const addChat = (title, msgs) => ui.sl(([title, msgs]) => {
  const id = 'x' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6), at = Date.now();
  window.__sl.chats.push({ id, title, pinned: false, createdAt: at, updatedAt: at, titled: true,
    messages: msgs.map(([role, text]) => role === 'user' ? { role, content: [{ type: 'text', text }] } : { role, content: [{ type: 'text', text }], provider: 'anthropic', model: 'claude-haiku-5-5' }) });
  window.__sl.saveChats(); window.__sl.openChat(id); return id;
}, [title, msgs]);
// Clicks and gives the file that the click downloads: its name and its bytes.
async function download(click) {
  const [dl] = await Promise.all([ui.page.waitForEvent('download', { timeout: 60000 }), click()]);
  return { name: dl.suggestedFilename(), bytes: fs.readFileSync(await dl.path()) };
}
// Chooses an entry in the menu of a chat in the sidebar.
async function chatMenu(name, entry) {
  const row = ui.page.locator('#chatList .chat-item').filter({ has: ui.page.locator(`.chat-more[aria-label="Options for ${name}"]`) });
  await row.hover(); await row.locator('.chat-more').click(); await ui.page.waitForSelector('.menu');
  await ui.page.locator('.menu button').filter({ hasText: entry }).first().click();
}
// The blocks the page's Markdown reader makes of a text: type, and the text of headings and code.
const blocks = md => ui.sl(md => marked.lexer(md).filter(t => t.type !== 'space').map(t => t.type + (t.type === 'heading' || t.type === 'code' ? ': ' + t.text : '')), md);
// Chooses a format in the Download menu of the last reply.
async function downloadReply(format) {
  await ui.page.locator('.msg-assistant .msg-actions button', { hasText: 'Download reply' }).last().click();
  await ui.page.locator('.menu button').filter({ hasText: format }).first().click();
}
// Takes the message off the screen, so that waiting for the next one does not find the one before it.
const quiet = () => ui.sl(() => { const t = document.getElementById('toast'); t.classList.remove('is-on'); t.textContent = ''; });
const toast = re => ui.page.waitForFunction(([s, f]) => { const t = document.getElementById('toast'); return t.classList.contains('is-on') && new RegExp(s, f).test(t.textContent); }, [re.source, re.flags], { timeout: 60000 })
  .catch(async () => { throw new Error(`waited for the message ${re}, the last one was: ${await ui.sl(() => document.getElementById('toast').textContent)}`); });
// The text of a PDF as the page's PDF reader finds it: pieces of text, each with the font it is drawn in (the name the
// font has in the file, without the tag of its subset). pdfmake draws word by word; neighbours in one font are one piece.
// null when the reader could not be fetched from its CDN.
async function pdfText(bytes) {
  return ui.sl(async b64 => {
    const PDFJS = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/';
    if (!window.pdfjsLib && !(await new Promise(ok => { const s = document.createElement('script'); s.src = PDFJS + 'pdf.min.js'; s.onload = () => ok(true); s.onerror = () => { s.remove(); ok(false); }; document.head.appendChild(s); }))) return null;
    window.pdfjsLib.GlobalWorkerOptions.workerSrc = PDFJS + 'pdf.worker.min.js';
    const doc = await window.pdfjsLib.getDocument({ data: Uint8Array.from(atob(b64), c => c.charCodeAt(0)), isEvalSupported: false }).promise, out = [];
    for (let n = 1; n <= doc.numPages; n++) {
      const page = await doc.getPage(n); await page.getOperatorList();
      for (const it of (await page.getTextContent()).items) {
        if (!it.str) continue;
        const font = String(page.commonObjs.get(it.fontName).name).replace(/^[A-Z]{6}\+/, ''), last = out[out.length - 1];
        if (last && last.font === font) last.text += it.str; else out.push({ text: it.str, font });
      }
    }
    return out;
  }, bytes.toString('base64'));
}
// The font a piece of text is drawn in; fails when it is not in the PDF as one piece.
const fontOf = (pieces, text) => { const p = pieces.find(x => x.text.includes(text)); assert.ok(p, `"${text}" is not in the PDF: ${JSON.stringify(pieces.map(x => x.text))}`); return p.font; };
// The parts of a Word or Excel file (a zip), as text.
const unzip = (bytes, names) => ui.sl(async ([b64, names]) => { const z = await JSZip.loadAsync(b64, { base64: true }); return Promise.all(names.map(n => z.file(n).async('string'))); }, [bytes.toString('base64'), names]);

/* ================= a chat as a file ================= */

test('a chat whose reply stopped inside a code block downloads with the messages after it outside the code', async () => {
  await addChat('Cut off chat', [['user', 'write a script'], ['assistant', 'Here it is:\n\n```python\nprint("half a scr'],
    ['user', 'Thanks. Now explain **why** it works.'], ['assistant', 'Because of *this*.\n\n## Details\n\nMore text.']]);
  const md = await download(() => chatMenu('Cut off chat', 'Download as Markdown'));
  assert.equal(md.name, 'cut-off-chat.md');
  assert.deepEqual(await blocks(md.bytes.toString('utf8')), ['heading: Cut off chat', 'heading: You', 'paragraph', 'heading: Claude Haiku 5.5', 'paragraph', 'code: print("half a scr',
    'heading: You', 'paragraph', 'heading: Claude Haiku 5.5', 'paragraph', 'heading: Details', 'paragraph']);
  // Word is made from the same Markdown: the later messages are paragraphs and headings, not lines of code.
  const word = await download(() => chatMenu('Cut off chat', 'Download as Word'));
  const [doc] = await unzip(word.bytes, ['word/document.xml']);
  const paras = [...doc.matchAll(/<w:p>(?:<w:pPr><w:pStyle w:val="(\w+)"\/>.*?<\/w:pPr>)?(.*?)<\/w:p>/g)].map(m => [m[1] || 'Normal', [...m[2].matchAll(/<w:t[^>]*>([^<]*)<\/w:t>/g)].map(t => t[1]).join('')]).filter(p => p[1]);
  assert.deepEqual(paras, [['Heading1', 'Cut off chat'], ['Heading2', 'You'], ['Normal', 'write a script'], ['Heading2', 'Claude Haiku 5.5'], ['Normal', 'Here it is:'], ['Code', 'print(&quot;half a scr'],
    ['Heading2', 'You'], ['Normal', 'Thanks. Now explain why it works.'], ['Heading2', 'Claude Haiku 5.5'], ['Normal', 'Because of this.'], ['Heading2', 'Details'], ['Normal', 'More text.']]);
});

test('a reply that stopped inside a code block in a list item is closed inside that item', async () => {
  await addChat('Cut off list', [['user', 'how?'], ['assistant', '1. Run this:\n   ```bash\n   ls -la'], ['user', 'And then?']]);
  const md = await download(() => chatMenu('Cut off list', 'Download as Markdown'));
  assert.deepEqual(await blocks(md.bytes.toString('utf8')), ['heading: Cut off list', 'heading: You', 'paragraph', 'heading: Claude Haiku 5.5', 'list', 'heading: You', 'paragraph']);
});

/* ================= a reply as a PDF ================= */

const RICH = `# Quarterly report 中文 ✅

Entities: 5&nbsp;km &mdash; 10&euro; &copy; 2026 &lt;tag&gt; AT&T.

Emoji 🚀 and arrows → ← ✓ ✗ and a warning ⚠\uFE0F done.

Inline \`code_span()\` here.

\`\`\`python app.py
def f(x):
    return x < 3 and "a&b"   # → returns
\`\`\`

| Name | Note |
|------|------|
| Apples | ✓ cheap |
`;

test('a reply as a PDF draws arrows, check marks, emoji and Chinese in fonts that have them, code in a monospaced font, and entities as their characters', async t => {
  await addChat('Export test', [['user', 'make a report'], ['assistant', RICH]]);
  await quiet();
  const pdf = await download(() => downloadReply('PDF'));
  assert.equal(pdf.name, 'export-test.pdf');
  if (fontsDown.length) return t.skip('a font of the PDF could not be fetched from its CDN: ' + fontsDown[0]);
  await toast(/^export-test\.pdf downloaded$/);
  const pieces = await pdfText(pdf.bytes);
  if (!pieces) return t.skip('the PDF reader of this test could not be fetched from its CDN');
  const all = pieces.map(p => p.text).join(' ');
  assert.equal(fontOf(pieces, 'Quarterly report'), 'Roboto-Medium');
  assert.equal(fontOf(pieces, '中文'), 'NotoSansSC-Regular');
  assert.equal(fontOf(pieces, '✅'), 'NotoEmoji-Regular');
  assert.equal(fontOf(pieces, '🚀'), 'NotoEmoji-Regular');
  assert.equal(fontOf(pieces, '⚠'), 'NotoEmoji-Regular');
  for (const ch of ['→', '←', '✓', '✗']) assert.equal(fontOf(pieces, ch), 'DejaVuSans', ch);
  assert.equal(fontOf(pieces, 'code_span()'), 'DejaVuSansMono');
  assert.equal(fontOf(pieces, 'def f(x):'), 'DejaVuSansMono');
  assert.equal(fontOf(pieces, '# '), 'DejaVuSansMono', 'an arrow in the code stays in the font of the code, which has it');
  assert.match(all, /5\s+km — 10€ © 2026 <tag> AT&T\./);
  assert.doesNotMatch(all, /&nbsp;|&mdash;|&euro;|&copy;|&lt;/);
  // The same text as a Word document: the entities are characters there too.
  const word = await download(() => downloadReply('Word document'));
  const [doc] = await unzip(word.bytes, ['word/document.xml']);
  assert.match(doc, /Entities: 5\u00a0km — 10€ © 2026 &lt;tag&gt; AT&amp;T\./);
});

test('a PDF with characters that no font of it has says so when it is saved', async t => {
  await addChat('Thai notes', [['user', 'hello in Thai?'], ['assistant', 'In Thai: สวัสดี, said with a smile.']]);
  await quiet();
  const pdf = await download(() => downloadReply('PDF'));
  await toast(/^thai-notes\.pdf downloaded\. The PDF shows ส วั ดี as empty boxes; a Word document shows them\.$/);      // each letter as it is read, with its vowel
  const pieces = await pdfText(pdf.bytes);
  if (!pieces) return t.skip('the PDF reader of this test could not be fetched from its CDN');
  assert.equal(fontOf(pieces, 'said with a smile'), 'Roboto-Regular');
});

/* ================= tables as an Excel workbook ================= */

const TABLE = `| Item | Q1 | Q2 | Total | Note |
|------|----|----|-------|------|
| Apples | 10 | 12 | =B2+C2 | => cheap |
| Pears | 7 | 9 | =B3+C3 | = same as last year |
| Sum | =SUM(B2:B3) | =SUM(C2:C3) | =D2+D3 | == done |
| Extra | 1,200 | 12% | =5 apples | 007 |
`;

test('a table as an Excel workbook has formulas only where a cell can be one: a note such as "=> cheap" stays text', async () => {
  await addChat('Fruit sheet', [['user', 'a table'], ['assistant', TABLE]]);
  await quiet();
  const xlsx = await download(() => downloadReply('Excel workbook'));
  assert.equal(xlsx.name, 'fruit-sheet.xlsx');
  await toast(/^fruit-sheet\.xlsx downloaded$/);
  const [sheet] = await unzip(xlsx.bytes, ['xl/worksheets/sheet1.xml']), cells = {};
  for (const [, ref, body] of sheet.matchAll(/<c r="(\w+)"[^>]*>(.*?)<\/c>/g)) {
    const f = body.match(/^<f>(.*)<\/f>$/), t = body.match(/<t[^>]*>(.*)<\/t>/), v = body.match(/^<v>(.*)<\/v>$/);
    cells[ref] = f ? { formula: f[1] } : t ? { text: t[1] } : { number: v && v[1] };
  }
  assert.deepEqual(Object.keys(cells).filter(ref => cells[ref].formula).map(ref => `${ref} ${cells[ref].formula}`), ['D2 B2+C2', 'D3 B3+C3', 'B4 SUM(B2:B3)', 'C4 SUM(C2:C3)', 'D4 D2+D3']);
  assert.deepEqual([cells.E2, cells.E3, cells.E4, cells.D5], [{ text: '=&gt; cheap' }, { text: '= same as last year' }, { text: '== done' }, { text: '=5 apples' }]);
  assert.deepEqual([cells.B5, cells.C5, cells.E5], [{ number: '1200' }, { number: '0.12' }, { text: '007' }], 'numbers as before');
});

/* ================= formulas and line breaks in the files of a reply ================= */

// Found by a checker (math-tables): Download reply > Excel workbook, Word, PowerPoint and PDF read the reply with the
// Markdown reader alone, which takes the backslashes of TeX for escapes: $\{x\}$ became ${x}$, $\|v\|$ became $|v|$
// and \, became a comma. They take the formulas out first now, as the page does (ui/math.js), and write each one as it
// was written. And a <br> in a cell of the workbook (or of a table of slides) was written as the letters <br>: it is a
// line break of the cell now, as in the file of the table bar. Other HTML of a cell stays its text.
// A formula with characters that XML and HTML write as entities.
const MATRIX = '\\[ \\begin{pmatrix} a & b \\\\ c < d \\end{pmatrix} \\]';
const FORMULAS = 'The set $\\{x\\}$ has the norm $\\|v\\|$.\n\n$$\\int_0^1 x\\,dx$$\n\n' + MATRIX + '\n\n'
  + '| What | Formula | Note |\n|---|---|---|\n| Set | $\\{x\\}$ | one<br>two |\n| Norm | $\\|v\\|$ | <b>bold</b> stays |\n';
// The words of an XML part: the text of each element of this name, entities read.
const xmlText = (xml, tag) => [...xml.matchAll(new RegExp(`<${tag}(?: [^>]*)?>([^<]*)</${tag}>`, 'g'))].map(m => m[1]
  .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&'));

test('Download reply > Excel workbook writes each formula of a cell as it was written, and a <br> as a line break of the cell', async () => {
  await addChat('Formula sheet', [['user', 'a table'], ['assistant', FORMULAS]]);
  await quiet();
  const xlsx = await download(() => downloadReply('Excel workbook'));
  await toast(/^formula-sheet\.xlsx downloaded$/);
  const [sheet] = await unzip(xlsx.bytes, ['xl/worksheets/sheet1.xml']), cells = {};
  for (const [, ref, attrs, body] of sheet.matchAll(/<c r="(\w+)"([^>]*)>(.*?)<\/c>/gs)) {
    const s = attrs.match(/ s="(\d+)"/);
    cells[ref] = { text: xmlText(body, 't').join(''), ...(s ? { s: s[1] } : {}) };
  }
  assert.deepEqual(cells, {
    A1: { text: 'What', s: '1' }, B1: { text: 'Formula', s: '1' }, C1: { text: 'Note', s: '1' },
    A2: { text: 'Set' }, B2: { text: '$\\{x\\}$' }, C2: { text: 'one\ntwo' },
    A3: { text: 'Norm' }, B3: { text: '$\\|v\\|$' }, C3: { text: '<b>bold</b> stays' },
  });
});

// Found by a checker (steady): a <br> with spaces around it gave a cell of Download reply > Excel workbook other than the
// cell of the table's own Download as Excel, which reads the cell as the page has it (ui/markdown.js textOf): spaces
// alone between a line break and a formula, a bold word or the end were kept in the reply's file. One table gives the
// same cells in both files now.
test('Download reply > Excel workbook gives the cells that the table bar gives, also at a <br> with spaces around it', async () => {
  const rows = [['Formulas', '\\(\\alpha\\) <br> $$\\beta$$'], ['Words', 'one <br> two'], ['Bold', '**one** <br> **two**'],
    ['Formula, words', '$x$ <br> words'], ['Words, formula', 'words <br> $y$'], ['Break last', 'last <br>'], ['Code', '`c` <br> d']];
  await addChat('Break sheet', [['user', 'a table'], ['assistant', '| Case | Cell |\n|---|---|\n' + rows.map(r => `| ${r.join(' | ')} |`).join('\n') + '\n']]);
  const cellsOf = async file => Object.fromEntries([...(await unzip(file.bytes, ['xl/worksheets/sheet1.xml']))[0].matchAll(/<c r="(\w+)"[^>]*>(.*?)<\/c>/gs)]
    .map(([, ref, body]) => [ref, xmlText(body, 't').join('')]));
  await quiet();
  const reply = await cellsOf(await download(() => downloadReply('Excel workbook')));
  await toast(/^break-sheet\.xlsx downloaded$/);
  await quiet();
  const bar = await cellsOf(await download(() => ui.page.locator('.msg-assistant').last().getByRole('button', { name: 'Download as Excel', exact: true }).click()));
  assert.deepEqual(reply, bar, 'the same cells in both files');
  assert.deepEqual(rows.map((_, i) => reply['B' + (i + 2)]),
    ['\\(\\alpha\\) \n$$\\beta$$', 'one \n two', 'one \ntwo', '$x$ \n words', 'words \n$y$', 'last', 'c \n d']);
});

// Found by a checker (steady): while it reads a cell, the workbook puts a mark of a NUL, a number and a NUL in the place
// of each formula. A cell whose own text held NUL, digits, NUL looked like such a mark, and the whole download failed
// with "The Excel file could not be made from this text." A NUL is no character of a cell (the file cannot hold one):
// it is dropped, and the cell keeps the rest of its text and its formula as written.
test('Download reply > Excel workbook of a cell with NUL characters around digits downloads, without the NULs', async () => {
  await addChat('Nul sheet', [['user', 'a table'], ['assistant', '| A | B |\n|---|---|\n| x\u00000\u0000y | $z$ \u00001\u0000 |\n']]);
  await quiet();
  const errs = ui.errors.length, got = ui.page.waitForEvent('download', { timeout: 60000 }).catch(() => null);
  await downloadReply('Excel workbook');
  await toast(/^nul-sheet\.xlsx downloaded$|could not/);
  assert.equal(await ui.sl(() => document.getElementById('toast').textContent), 'nul-sheet.xlsx downloaded');
  assert.deepEqual(ui.errors.slice(errs), []);
  const dl = await got;
  const [sheet] = await unzip(fs.readFileSync(await dl.path()), ['xl/worksheets/sheet1.xml']);
  const cells = Object.fromEntries([...sheet.matchAll(/<c r="(\w+)"[^>]*>(.*?)<\/c>/gs)].map(([, ref, body]) => [ref, xmlText(body, 't').join('')]));
  assert.deepEqual([cells.A2, cells.B2], ['x0y', '$z$ 1']);
});

test('Download reply > Word document writes each formula as it was written, also in a table', async () => {
  await addChat('Formula notes', [['user', 'formulas'], ['assistant', FORMULAS]]);
  await quiet();
  const word = await download(() => downloadReply('Word document'));
  await toast(/^formula-notes\.docx downloaded$/);
  const [doc] = await unzip(word.bytes, ['word/document.xml']);
  const paras = [...doc.matchAll(/<w:p>(.*?)<\/w:p>/gs)].map(m => xmlText(m[1].replace(/<w:br\/>/g, '<w:t>\n</w:t>'), 'w:t').join('')).filter(Boolean);
  assert.deepEqual(paras, ['The set $\\{x\\}$ has the norm $\\|v\\|$.', '$$\\int_0^1 x\\,dx$$', MATRIX, 'What', 'Formula', 'Note', 'Set', '$\\{x\\}$', 'one\ntwo', 'Norm', '$\\|v\\|$', 'bold stays']);
});

test('Download reply > PowerPoint writes each formula as it was written, and a <br> in a cell as a line break', async () => {
  await addChat('Formula slides', [['user', 'formulas'], ['assistant', FORMULAS]]);
  await quiet();
  const pptx = await download(() => downloadReply('PowerPoint'));
  await toast(/^formula-slides\.pptx downloaded$/);
  // The number of the slide is a field of its own, left out here.
  const [slide] = (await unzip(pptx.bytes, ['ppt/slides/slide1.xml'])).map(x => x.replace(/<a:fld\b.*?<\/a:fld>/gs, ''));
  const paras = [...slide.matchAll(/<a:p>(.*?)<\/a:p>/gs)].map(m => xmlText(m[1], 'a:t').join('')).filter(Boolean);
  assert.deepEqual(paras, ['The set $\\{x\\}$ has the norm $\\|v\\|$.', '$$\\int_0^1 x\\,dx$$', MATRIX, 'What', 'Formula', 'Note', 'Set', '$\\{x\\}$', 'one', 'two', 'Norm', '$\\|v\\|$', '<b>bold</b> stays']);
});

test('Download reply > PDF writes each formula as it was written', async t => {
  await addChat('Formula paper', [['user', 'formulas'], ['assistant', FORMULAS]]);
  await quiet();
  const pdf = await download(() => downloadReply('PDF'));
  if (fontsDown.length) return t.skip('a font of the PDF could not be fetched from its CDN: ' + fontsDown[0]);
  await toast(/^formula-paper\.pdf downloaded$/);
  const pieces = await pdfText(pdf.bytes);
  if (!pieces) return t.skip('the PDF reader of this test could not be fetched from its CDN');
  const all = pieces.map(p => p.text).join('');
  for (const f of ['$\\{x\\}$', '$\\|v\\|$', '$$\\int_0^1 x\\,dx$$', MATRIX]) assert.ok(all.includes(f), `${f} is not in the PDF: ${all}`);
  assert.doesNotMatch(all, /\$\{x\}\$|\$\|v\|\$|x,dx/, 'nothing of a formula was read as Markdown');
});
