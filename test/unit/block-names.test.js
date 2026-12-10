'use strict';
// Which file a block of code in a reply is (web/app/ui/block-names.js), checked without a browser.
//   node --test test/unit/*.test.js
const test = require('node:test'), assert = require('node:assert');
const path = require('path'), { pathToFileURL } = require('url');

const load = () => import(pathToFileURL(path.join(__dirname, '..', '..', 'web', 'app', 'ui', 'block-names.js')));
// The extensions and languages that make a block a document, as files/save.js has them.
const DOCS = { docx: 'docx', doc: 'docx', word: 'docx', pdf: 'pdf', pptx: 'pptx', ppt: 'pptx', powerpoint: 'pptx', xlsx: 'xlsx', xls: 'xlsx', excel: 'xlsx' };

test('parseInfo: the language, and a file name where the opening line gives one', async () => {
  const { parseInfo } = await load();
  assert.deepStrictEqual(parseInfo(''), { lang: '', file: '' });
  assert.deepStrictEqual(parseInfo(undefined), { lang: '', file: '' });
  assert.deepStrictEqual(parseInfo(' js '), { lang: 'js', file: '' });
  assert.deepStrictEqual(parseInfo('js demo.js'), { lang: 'js', file: 'demo.js' });
  assert.deepStrictEqual(parseInfo('js:src/util.js'), { lang: 'js', file: 'src/util.js' });
  assert.deepStrictEqual(parseInfo('python title=calc.py'), { lang: 'python', file: 'calc.py' });
  assert.deepStrictEqual(parseInfo('js filename = "my app.js"'), { lang: 'js', file: 'my app.js' });
  assert.deepStrictEqual(parseInfo('text Dockerfile'), { lang: 'text', file: 'Dockerfile' });
});

test('parseInfo: a name alone is the file, and its extension the language', async () => {
  const { parseInfo } = await load();
  assert.deepStrictEqual(parseInfo('main.py'), { lang: 'py', file: 'main.py' });
  assert.deepStrictEqual(parseInfo('report.docx'), { lang: 'docx', file: 'report.docx' });
});

test('parseInfo: what does not look like a file name is not one', async () => {
  const { parseInfo } = await load();
  assert.deepStrictEqual(parseInfo('pptx deck'), { lang: 'pptx', file: '' });
  assert.deepStrictEqual(parseInfo('js title="../../etc/passwd"'), { lang: 'js', file: '' });
  assert.deepStrictEqual(parseInfo('js <script>.js'), { lang: 'js', file: '' });
  assert.deepStrictEqual(parseInfo('js toString'), { lang: 'js', file: '' });
});

test('fileOf: a block without a name gets one from its language and its place in the reply', async () => {
  const { fileOf } = await load();
  assert.deepStrictEqual(fileOf({ lang: 'js', raw: 'let a' }, 0, new Set(), DOCS), { file: 'file-1.js', named: false, doc: undefined });
  assert.deepStrictEqual(fileOf({ lang: 'python', raw: 'print(1)' }, 4, new Set(), DOCS), { file: 'file-5.py', named: false, doc: undefined });
  assert.strictEqual(fileOf({ lang: '', raw: 'x' }, 0, new Set(), DOCS).file, 'file-1.txt');
  assert.strictEqual(fileOf({ lang: 'klingon', raw: 'x' }, 0, new Set(), DOCS).file, 'file-1.txt');
  assert.strictEqual(fileOf({ lang: 'dockerfile', raw: 'FROM debian' }, 7, new Set(), DOCS).file, 'Dockerfile', 'a file that has one name everywhere keeps it');
});

test('fileOf: the name of the opening line wins, then a name in a comment on the first line', async () => {
  const { fileOf } = await load();
  assert.deepStrictEqual(fileOf({ lang: 'js', hint: 'src/app.js', raw: '// file: other.js' }, 0, new Set(), DOCS), { file: 'src/app.js', named: true, doc: undefined });
  assert.strictEqual(fileOf({ lang: 'js', raw: '// file: src/app.js\nlet x = 1;' }, 0, new Set(), DOCS).file, 'src/app.js');
  assert.strictEqual(fileOf({ lang: 'python', raw: '# tools/run.py\nprint(1)' }, 0, new Set(), DOCS).file, 'tools/run.py');
  assert.strictEqual(fileOf({ lang: 'html', raw: '<!-- index.html -->\n<p>' }, 0, new Set(), DOCS).file, 'index.html');
  assert.strictEqual(fileOf({ lang: 'css', raw: '/* filename: main.css */' }, 0, new Set(), DOCS).file, 'main.css');
  assert.deepStrictEqual(fileOf({ lang: 'js', raw: '// just a remark\nlet x' }, 0, new Set(), DOCS), { file: 'file-1.js', named: false, doc: undefined });
});

test('fileOf: a path stays inside the folder of the reply', async () => {
  const { fileOf } = await load();
  assert.strictEqual(fileOf({ lang: 'txt', hint: '../../etc/passwd.txt', raw: '' }, 0, new Set(), DOCS).file, 'etc/passwd.txt');
  assert.strictEqual(fileOf({ lang: 'js', hint: 'a\\b\\.\\c.js', raw: '' }, 0, new Set(), DOCS).file, 'a/b/c.js');
  assert.strictEqual(fileOf({ lang: 'js', hint: '/abs//x.js', raw: '' }, 0, new Set(), DOCS).file, 'abs/x.js');
});

test('fileOf: a name that the reply already used gets the number of the block', async () => {
  const { fileOf } = await load();
  assert.strictEqual(fileOf({ lang: 'js', hint: 'src/app.js', raw: '' }, 3, new Set(['src/app.js']), DOCS).file, 'src/app-4.js');
  assert.strictEqual(fileOf({ lang: 'dockerfile', raw: '' }, 2, new Set(['Dockerfile']), DOCS).file, 'Dockerfile-3');
  assert.strictEqual(fileOf({ lang: 'docx', raw: '' }, 1, new Set(['document.docx']), DOCS).file, 'document-2.docx');
});

test('fileOf: a document is known by its extension or its language, and always has a name', async () => {
  const { fileOf } = await load();
  const of = (lang, hint) => fileOf({ lang, hint, raw: '# Title' }, 0, new Set(), DOCS);
  assert.deepStrictEqual(of('docx'), { file: 'document.docx', named: true, doc: 'docx' });
  assert.deepStrictEqual(of('word'), { file: 'document.docx', named: true, doc: 'docx' });
  assert.deepStrictEqual(of('pdf'), { file: 'document.pdf', named: true, doc: 'pdf' });
  assert.deepStrictEqual(of('powerpoint'), { file: 'presentation.pptx', named: true, doc: 'pptx' });
  assert.deepStrictEqual(of('excel'), { file: 'workbook.xlsx', named: true, doc: 'xlsx' });
  assert.deepStrictEqual(of('csv', 'data.xlsx'), { file: 'data.xlsx', named: true, doc: 'xlsx' });
  assert.deepStrictEqual(of('markdown', 'notes.doc'), { file: 'notes.docx', named: true, doc: 'docx' }, 'an old extension becomes the one that is made');
  assert.deepStrictEqual(of('docx', 'Report.DOCX'), { file: 'Report.docx', named: true, doc: 'docx' });
  assert.deepStrictEqual(of('python', 'chart.svg'), { file: 'chart.svg', named: true, doc: undefined });
});

test('fileOf does not write down the name: that is for the caller', async () => {
  const { fileOf } = await load();
  const used = new Set();
  fileOf({ lang: 'js', hint: 'a.js', raw: '' }, 0, used, DOCS);
  assert.strictEqual(used.size, 0);
});

// The language after the three backticks is the reply's own word: a word that every object knows (constructor,
// __proto__, toString, hasOwnProperty) is a language like any other unknown one, and never makes the block a document.
test('fileOf: a language named like a member of every object is an unknown language', async () => {
  const { fileOf } = await load();
  for (const lang of ['constructor', '__proto__', 'toString', 'tostring', 'hasOwnProperty', 'valueOf', 'prototype']) {
    assert.deepStrictEqual(fileOf({ lang, raw: 'x' }, 0, new Set(), DOCS), { file: 'file-1.txt', named: false, doc: undefined }, lang);
  }
  // A file name whose extension is such a word is kept as it is.
  assert.deepStrictEqual(fileOf({ lang: 'js', hint: 'app.constructor', raw: 'x' }, 0, new Set(), DOCS), { file: 'app.constructor', named: true, doc: undefined });
  assert.deepStrictEqual(fileOf({ lang: '__proto__', hint: 'notes.toString', raw: 'x' }, 2, new Set(['notes.toString']), DOCS),
    { file: 'notes-3.toString', named: true, doc: undefined });
});
