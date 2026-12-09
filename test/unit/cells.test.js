'use strict';
// What the text of a table cell becomes in an Excel sheet (web/app/files/cells.js), checked without a browser.
//   node --test test/unit/*.test.js
const test = require('node:test'), assert = require('node:assert');
const path = require('path'), { pathToFileURL } = require('url');

const load = () => import(pathToFileURL(path.join(__dirname, '..', '..', 'web', 'app', 'files', 'cells.js')));

test('isFormula: a formula starts with a function, a reference, a number, a quote or a parenthesis', async () => {
  const { isFormula } = await load();
  for (const t of ['=SUM(B2:B3)', '=C2+C3', '=B2*1.21', '=-A1', '= SUM(A1:A3)', '=$B$2*2', '=SUM(A:A)', '=A:A', '=5', '=.5*A1', '=(A1+B1)/2',
    '=IF(A1>0, "yes", "no")', '="Total: " & B4', '="say ""hi"""', "='Q1 2025'!B2", '=Summary!B2', '=STDEV.S(B2:B9)', '=A1 =B1', '=TODAY() - A1', '=10%*A1', '=SUM( A1 , B1 )'])
    assert.ok(isFormula(t), t);
});

test('isFormula: text that starts with "=" but reads as prose, or cannot be worked out, is no formula', async () => {
  const { isFormula } = await load();
  for (const t of ['=> cheap', '= same as last year', '== done', '=', '= ', '=-', '=====', '=TRUE', '=Total', '=5 apples', '=1+1 is 2', '=A1 is the total',
    '=SUM(A1:A3) and more', '="a" b', '="open', '=SUM(A1', '=A1)', '=\u20AC5', '=ab1cd', '=5 \u00E4pfel', '=20 \u20AC', '=-5 \u00B0C', "='hello'", '=Wow! great',
    '=(see below)', '=A1 (note)', 'A1=B1', 'plain', ''])
    assert.ok(!isFormula(t), t);
});

test('cellXml: a formula, the numbers as before, and the text that is no formula as text', async () => {
  const { cellXml } = await load();
  const text = (ref, t, head) => `<c r="${ref}" t="inlineStr"${head ? ' s="1"' : ''}><is><t xml:space="preserve">${t}</t></is></c>`;
  assert.strictEqual(cellXml('=SUM(B2:B3)', 'B4'), '<c r="B4"><f>SUM(B2:B3)</f></c>');
  assert.strictEqual(cellXml('=IF(A1>0, "yes", "no")', 'C1'), '<c r="C1"><f>IF(A1&gt;0, &quot;yes&quot;, &quot;no&quot;)</f></c>');
  assert.strictEqual(cellXml('=> cheap', 'E2'), text('E2', '=&gt; cheap'));
  assert.strictEqual(cellXml('= same as last year', 'E3'), text('E3', '= same as last year'));
  assert.strictEqual(cellXml('== done', 'E4'), text('E4', '== done'));
  assert.strictEqual(cellXml('42', 'B2'), '<c r="B2"><v>42</v></c>');
  assert.strictEqual(cellXml('1,200', 'B2'), '<c r="B2" s="3"><v>1200</v></c>');
  assert.strictEqual(cellXml('3,50', 'B2'), '<c r="B2"><v>3.50</v></c>');
  assert.strictEqual(cellXml('12%', 'B2'), '<c r="B2" s="2"><v>0.12</v></c>');
  assert.strictEqual(cellXml('007', 'B2'), text('B2', '007'));
  assert.strictEqual(cellXml('=SUM(B2:B3)', 'A1', true), text('A1', '=SUM(B2:B3)', true), 'the header row is text');
  assert.strictEqual(cellXml('', 'A1'), '');
  assert.strictEqual(cellXml(null, 'A1'), '');
});
