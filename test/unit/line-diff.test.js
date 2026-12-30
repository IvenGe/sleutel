'use strict';
// Which lines a text added and removed (web/app/core/line-diff.js: lineDiff, changes), checked without a browser.
//   node --test test/unit/line-diff.test.js
// After a rewrite the canvas marks the lines that changed (features/canvas.js): the lines the two texts share at their
// start and end are the same, the middle is compared line by line, and a middle too large to compare in good time is
// all removed and then all added.
const test = require('node:test'), assert = require('node:assert');
const path = require('path'), fs = require('fs'), { pathToFileURL } = require('url');

const FILE = path.join(__dirname, '..', '..', 'web', 'app', 'core', 'line-diff.js');
const load = () => import(pathToFileURL(FILE).href);
const same = assert.deepStrictEqual;
// A diff in short: '=' same, '+' added, '-' removed, then the line.
const short = d => d.map(x => ({ same: '=', added: '+', removed: '-' })[x.kind] + x.text);

test('the module needs no page and imports nothing', async () => {
  const src = fs.readFileSync(FILE, 'utf8');
  assert.doesNotMatch(src, /\b(document|window|localStorage)\b/);
  assert.doesNotMatch(src, /^\s*import\b/m);
  same(Object.keys(await load()).sort(), ['changes', 'lineDiff']);
});

test('the same text gives only lines that are the same', async () => {
  const { lineDiff, changes } = await load();
  same(short(lineDiff('one\ntwo\nthree', 'one\ntwo\nthree')), ['=one', '=two', '=three']);
  same(changes(lineDiff('one\ntwo', 'one\ntwo')), { added: 0, removed: 0 });
  same(lineDiff('', ''), []);
});

test('a line changed in the middle is removed, and the new one added in its place', async () => {
  const { lineDiff, changes } = await load();
  const d = lineDiff('one\ntwo\nthree', 'one\nTWO\nthree');
  same(short(d), ['=one', '-two', '+TWO', '=three']);
  same(changes(d), { added: 1, removed: 1 });
  // Two runs apart, each in its place, with what they share between them.
  same(short(lineDiff('a\nb\nc\nd\ne', 'a\nB\nc\nd\nE')), ['=a', '-b', '+B', '=c', '=d', '-e', '+E']);
  // A line taken out, and lines moved: the longest run of lines both share stays.
  same(short(lineDiff('a\nb\nc\nd', 'a\nc\nd')), ['=a', '-b', '=c', '=d']);
  same(short(lineDiff('a\nb\nc\nd\ne', 'a\nd\nb\nc\ne')), ['=a', '+d', '=b', '=c', '-d', '=e']);
});

test('a line added at the start, and one at the end', async () => {
  const { lineDiff, changes } = await load();
  same(short(lineDiff('two\nthree', 'one\ntwo\nthree')), ['+one', '=two', '=three']);
  same(short(lineDiff('one\ntwo', 'one\ntwo\nthree')), ['=one', '=two', '+three']);
  same(changes(lineDiff('one\ntwo', 'zero\none\ntwo\nthree')), { added: 2, removed: 0 });
  // The same line twice: the one added is the first or the last, the other stays the same.
  same(changes(lineDiff('x\nx', 'x\nx\nx')), { added: 1, removed: 0 });
});

test('from an empty text every line is added, and to an empty one every line is removed', async () => {
  const { lineDiff, changes } = await load();
  same(short(lineDiff('', 'one\ntwo')), ['+one', '+two']);
  same(short(lineDiff('one\ntwo', '')), ['-one', '-two']);
  same(changes(lineDiff('', 'one\n\ntwo')), { added: 3, removed: 0 });
  // An empty line in a text is a line of its own.
  same(short(lineDiff('one\ntwo', 'one\n\ntwo')), ['=one', '+', '=two']);
});

test('a line ends with \\n or with \\r\\n, and a last line end starts no line', async () => {
  const { lineDiff, changes } = await load();
  same(short(lineDiff('one\r\ntwo\r\nthree', 'one\ntwo\nthree')), ['=one', '=two', '=three']);
  same(short(lineDiff('one\r\ntwo', 'one\r\nTWO')), ['=one', '-two', '+TWO']);
  same(short(lineDiff('one\ntwo\n', 'one\ntwo')), ['=one', '=two']);
  same(short(lineDiff('one\ntwo', 'one\ntwo\n\n')), ['=one', '=two', '+']);
  same(short(lineDiff('\n', '')), ['-']);
  same(changes(lineDiff('one\n', 'one\r\n')), { added: 0, removed: 0 });
});

test('a middle too large to compare in good time is removed as a whole, then added as a whole', async () => {
  const { lineDiff, changes } = await load();
  // 2,000 lines on each side: 4,000,000 pairs, past the 2,000,000 the comparison may take. They share a line in the
  // middle, which a comparison would keep; the start and the end they share still stay the same.
  const a = ['first', ...Array.from({ length: 2000 }, (_, k) => k === 1000 ? 'shared' : `a${k}`), 'last'];
  const b = ['first', ...Array.from({ length: 2000 }, (_, k) => k === 1000 ? 'shared' : `b${k}`), 'last'];
  const t = Date.now(), d = lineDiff(a.join('\n'), b.join('\n'));
  assert.ok(Date.now() - t < 2000, 'in good time');
  same(d.map(x => x.kind), ['same', ...Array(2000).fill('removed'), ...Array(2000).fill('added'), 'same']);
  same(d.slice(1, 2001).map(x => x.text), a.slice(1, 2001));
  same(d.slice(2001, 4001).map(x => x.text), b.slice(1, 2001));
  same(changes(d), { added: 2000, removed: 2000 });
  // Within the bound it is compared: 1,000 lines on each side, and the line they share in the middle stays.
  const c = Array.from({ length: 1000 }, (_, k) => k === 500 ? 'shared' : `c${k}`), e = Array.from({ length: 1000 }, (_, k) => k === 500 ? 'shared' : `e${k}`);
  const near = lineDiff(c.join('\n'), e.join('\n'));
  same(near.filter(x => x.kind === 'same').map(x => x.text), ['shared']);
  same(changes(near), { added: 999, removed: 999 });
});

test('changes() counts the lines added and removed', async () => {
  const { lineDiff, changes } = await load();
  same(changes(lineDiff('one\ntwo\nthree', 'one\nTWO\nthree\nfour')), { added: 2, removed: 1 });
  same(changes([{ kind: 'same', text: 'a' }, { kind: 'removed', text: 'b' }, { kind: 'removed', text: 'c' }, { kind: 'added', text: 'd' }]), { added: 1, removed: 2 });
  same(changes([]), { added: 0, removed: 0 });
});
