'use strict';
// Which font of a PDF draws which character (web/app/files/glyphs.js), checked without a browser: what a font file
// has, which fonts a character is looked for in, and the cutting of the text into runs in those fonts.
//   node --test test/unit/*.test.js
const test = require('node:test'), assert = require('node:assert');
const path = require('path'), { pathToFileURL } = require('url');

const url = pathToFileURL(path.join(__dirname, '..', '..', 'web', 'app', 'files', 'glyphs.js')).href;
const load = () => import(url);

/* ---- font files with only what is read here: the table directory and the cmap table ---- */

// A cmap subtable of format 4 (the first 65,536 characters). A segment { start, end, delta } gives each character the
// glyph of its code plus delta; { start, end, glyphs } the glyphs listed (0: none). The closing segment is added.
function format4(segments) {
  const segs = [...segments, { start: 0xFFFF, end: 0xFFFF, delta: 1 }], n = segs.length, glyphs = [];
  const offsets = segs.map((s, i) => { if (!s.glyphs) return 0; const k = glyphs.length; glyphs.push(...s.glyphs); return 2 * (n - i + k); });
  const b = Buffer.alloc(16 + 8 * n + 2 * glyphs.length);
  b.writeUInt16BE(4, 0); b.writeUInt16BE(b.length, 2); b.writeUInt16BE(2 * n, 6);
  segs.forEach((s, i) => {
    b.writeUInt16BE(s.end, 14 + 2 * i); b.writeUInt16BE(s.start, 16 + 2 * n + 2 * i);
    b.writeUInt16BE((s.delta || 0) & 0xFFFF, 16 + 4 * n + 2 * i); b.writeUInt16BE(offsets[i], 16 + 6 * n + 2 * i);
  });
  glyphs.forEach((g, i) => b.writeUInt16BE(g, 16 + 8 * n + 2 * i));
  return b;
}
// A cmap subtable of format 12 (all of Unicode): groups [first, last, glyph of first].
function format12(groups) {
  const b = Buffer.alloc(16 + 12 * groups.length);
  b.writeUInt16BE(12, 0); b.writeUInt32BE(b.length, 4); b.writeUInt32BE(groups.length, 12);
  groups.forEach(([first, last, glyph], i) => { b.writeUInt32BE(first, 16 + 12 * i); b.writeUInt32BE(last, 20 + 12 * i); b.writeUInt32BE(glyph, 24 + 12 * i); });
  return b;
}
// A font file: another table first (the cmap is found by its name), then a cmap with these [platform, encoding, subtable].
function fontFile(subtables) {
  const head = 4 + 8 * subtables.length, length = head + subtables.reduce((n, s) => n + s[2].length, 0), cmap = 12 + 32 + 4;
  const b = Buffer.alloc(cmap + length);
  b.writeUInt32BE(0x00010000, 0); b.writeUInt16BE(2, 4);
  b.write('glyf', 12, 'latin1'); b.writeUInt32BE(cmap - 4, 20); b.writeUInt32BE(4, 24);
  b.write('cmap', 28, 'latin1'); b.writeUInt32BE(cmap, 36); b.writeUInt32BE(length, 40);
  b.writeUInt16BE(subtables.length, cmap + 2);
  let at = head;
  subtables.forEach(([platform, encoding, bytes], i) => {
    b.writeUInt16BE(platform, cmap + 4 + 8 * i); b.writeUInt16BE(encoding, cmap + 6 + 8 * i); b.writeUInt32BE(at, cmap + 8 + 8 * i);
    bytes.copy(b, cmap + at); at += bytes.length;
  });
  return new Uint8Array(b);
}

test('cmapRanges: the characters of a format 4 table, without those that have no glyph', async () => {
  const { cmapRanges } = await load();
  const f = fontFile([[3, 1, format4([{ start: 0x41, end: 0x43, delta: 10 }, { start: 0x44, end: 0x44, delta: -0x44 }, { start: 0x2190, end: 0x2193, glyphs: [5, 0, 7, 8] }])]]);
  const want = [[0x41, 0x43], [0x2190, 0x2190], [0x2192, 0x2193]];
  assert.deepStrictEqual(cmapRanges(f), want);
  assert.deepStrictEqual(cmapRanges(f.buffer), want, 'the file as an ArrayBuffer');
  const larger = new Uint8Array(f.length + 7); larger.set(f, 7);
  assert.deepStrictEqual(cmapRanges(larger.subarray(7)), want, 'the file as a part of a larger buffer');
});

test('cmapRanges: the table for all of Unicode (format 12) is read before the one for its first 65,536 characters, its groups in order and joined', async () => {
  const { cmapRanges } = await load();
  const f = fontFile([[3, 1, format4([{ start: 0x41, end: 0x41, delta: 1 }])], [3, 10, format12([[0x1F680, 0x1F680, 100], [0x41, 0x5A, 1], [0x5B, 0x60, 27], [0x2192, 0x2193, 0]])]]);
  assert.deepStrictEqual(cmapRanges(f), [[0x41, 0x60], [0x2193, 0x2193], [0x1F680, 0x1F680]]);
});

test('cmapRanges: a table for another platform is passed over, one of platform Unicode is read, and a file without a cmap has no characters', async () => {
  const { cmapRanges } = await load();
  const mac = [1, 0, format4([{ start: 0x41, end: 0x5A, delta: 1 }])];
  assert.deepStrictEqual(cmapRanges(fontFile([mac, [3, 1, format4([{ start: 0x30, end: 0x39, delta: 1 }])]])), [[0x30, 0x39]]);
  assert.deepStrictEqual(cmapRanges(fontFile([[0, 3, format4([{ start: 0x30, end: 0x31, delta: 1 }])]])), [[0x30, 0x31]]);
  assert.deepStrictEqual(cmapRanges(fontFile([mac])), []);
  const none = new Uint8Array(28); new DataView(none.buffer).setUint16(4, 1); none.set([0x67, 0x6C, 0x79, 0x66], 12);
  assert.deepStrictEqual(cmapRanges(none), []);
});

test('has: whether a character is in the ranges', async () => {
  const { has } = await load();
  const r = [[0x41, 0x43], [0x2190, 0x2190], [0x2192, 0x2193]];
  for (const c of [0x41, 0x42, 0x43, 0x2190, 0x2192, 0x2193]) assert.ok(has(r, c), c.toString(16));
  for (const c of [0, 0x40, 0x44, 0x218F, 0x2191, 0x2194]) assert.ok(!has(r, c), c.toString(16));
  assert.ok(!has([], 0x41));
});

const THAI = '\u0E2A\u0E27\u0E31\u0E2A\u0E14\u0E35';                    // "hello": four characters as a reader sees them
const CODER = '\u{1F468}\u200D\u{1F4BB}', KEYCAP = '1\uFE0F\u20E3', THUMB = '\u{1F44D}\u{1F3FD}';
function clusterCases(clusters, withFlags) {
  assert.deepStrictEqual(clusters('e\u0301x'), ['e\u0301', 'x'], 'a letter with its accent');
  assert.deepStrictEqual(clusters(THUMB + '!'), [THUMB, '!'], 'an emoji with its skin tone');
  assert.deepStrictEqual(clusters(KEYCAP), [KEYCAP], 'a keycap');
  assert.deepStrictEqual(clusters(CODER), [CODER], 'an emoji sequence with its joiner');
  assert.deepStrictEqual(clusters(THAI), ['\u0E2A', '\u0E27\u0E31', '\u0E2A', '\u0E14\u0E35'], 'a letter with its vowel sign');
  if (withFlags) assert.deepStrictEqual(clusters('\u{1F1F3}\u{1F1F1}\u{1F1E9}\u{1F1EA}'), ['\u{1F1F3}\u{1F1F1}', '\u{1F1E9}\u{1F1EA}'], 'two flags');
  assert.deepStrictEqual(clusters(''), []);
}

test('clusters: the characters as a reader sees them', async () => {
  const { clusters } = await load();
  clusterCases(clusters, true);
});

test('clusters: a browser without Intl.Segmenter keeps accents, selectors and joiners with the character before them', async () => {
  const saved = Intl.Segmenter;
  delete Intl.Segmenter;
  try { const { clusters } = await import(url + '?without-segmenter'); clusterCases(clusters, false); }
  finally { Intl.Segmenter = saved; }
});

test('covers: a font needs every character of a cluster but its variation selectors and joiners', async () => {
  const { covers } = await load();
  const r = [[0x31, 0x31], [0x1F44D, 0x1F44D], [0x1F468, 0x1F468]];
  assert.ok(covers(r, KEYCAP));
  assert.ok(covers(r, THUMB));
  assert.ok(!covers(r, CODER), 'the laptop is not in it');
  assert.ok(!covers(r, 'x'));
});

test('cjkOf and chainOf: the fonts a character is looked for in, in order', async () => {
  const { cjkOf, chainOf } = await load();
  assert.strictEqual(cjkOf('한국어 中文'), 'kr');
  assert.strictEqual(cjkOf('ひらがな 中文'), 'jp');
  assert.strictEqual(cjkOf('カタカナ'), 'jp');
  assert.strictEqual(cjkOf('中文'), 'sc');
  assert.strictEqual(cjkOf('plain'), 'sc');
  assert.deepStrictEqual(chainOf('🚀', 'Roboto'), ['emoji', 'Roboto', 'symbols']);
  assert.deepStrictEqual(chainOf('⚠\uFE0F', 'Roboto'), ['emoji', 'Roboto', 'symbols'], 'a sign asked to be drawn as an emoji');
  assert.deepStrictEqual(chainOf(KEYCAP, 'mono'), ['emoji', 'mono', 'symbols'], 'a keycap: its digit is in the font of the text, the keycap is not');
  assert.deepStrictEqual(chainOf('→', 'Roboto'), ['Roboto', 'symbols', 'emoji']);
  assert.deepStrictEqual(chainOf('✓', 'mono'), ['mono', 'symbols', 'emoji']);
  assert.deepStrictEqual(chainOf('\u0E2A', 'Roboto'), ['Roboto', 'symbols'], 'a letter is not looked for among the emoji');
  assert.deepStrictEqual(chainOf('中', 'Roboto'), ['Roboto', 'sc']);
  assert.deepStrictEqual(chainOf('中', 'Roboto', 'jp'), ['Roboto', 'jp', 'sc']);
  assert.deepStrictEqual(chainOf('。', 'Roboto', 'kr'), ['Roboto', 'kr', 'sc']);
});

test('walkText: every text of the content, with the font it is set in', async () => {
  const { walkText } = await load();
  const content = [
    { text: 'Title', style: 'h1' },
    { text: ['plain ', { text: 'bold', bold: true }, { text: 'code', font: 'mono' }] },
    'a string',
    { ul: ['one', { text: 'two' }], margin: [0, 0, 0, 8] },
    { ol: [{ text: 'three' }] },
    { table: { body: [[{ text: 'cell', font: 'mono' }, { stack: [{ text: 'deep' }], font: 'mono' }]] }, layout: 'noBorders' },
    { columns: [{ text: 'col' }] },
    { canvas: [{ type: 'line', x1: 0 }] },
  ];
  const seen = [];
  walkText(content, 'Roboto', (text, font) => { seen.push([text, font]); return text; });
  assert.deepStrictEqual(seen, [['Title', 'Roboto'], ['plain ', 'Roboto'], ['bold', 'Roboto'], ['code', 'mono'], ['a string', 'Roboto'], ['one', 'Roboto'], ['two', 'Roboto'],
    ['three', 'Roboto'], ['cell', 'mono'], ['deep', 'mono'], ['col', 'Roboto']]);
});

test('walkText: what fn gives takes the place of the text, and a piece of a line that is cut keeps its look in each part', async () => {
  const { walkText } = await load();
  const cut = text => text === 'plain' ? text : [{ text: text.slice(0, 2) }, { text: text.slice(2), font: 'symbols' }];
  const content = walkText([{ text: 'plain' }, { text: 'abcd' }, 'efgh', { text: ['plain', { text: 'ijkl', bold: true, link: 'https://example.com' }] }], 'Roboto', cut);
  assert.deepStrictEqual(content, [
    { text: 'plain' },
    { text: [{ text: 'ab' }, { text: 'cd', font: 'symbols' }] },
    { text: [{ text: 'ef' }, { text: 'gh', font: 'symbols' }] },
    { text: ['plain', { text: 'ij', bold: true, link: 'https://example.com' }, { text: 'kl', font: 'symbols', bold: true, link: 'https://example.com' }] },
  ]);
});

test('walkText: a font that keep refuses is taken off its node, and the text is in the font around it', async () => {
  const { walkText } = await load();
  const seen = [], content = [{ text: 'cell', font: 'mono' }, { text: ['a', { text: 'code', font: 'mono', background: '#eee' }] }, { text: 'kept', font: 'symbols' }];
  walkText(content, 'Roboto', (text, font) => { seen.push([text, font]); return text; }, f => f !== 'mono');
  assert.deepStrictEqual(seen, [['cell', 'Roboto'], ['a', 'Roboto'], ['code', 'Roboto'], ['kept', 'symbols']]);
  assert.deepStrictEqual(content, [{ text: 'cell' }, { text: ['a', { text: 'code', background: '#eee' }] }, { text: 'kept', font: 'symbols' }]);
});

/* ---- fitFonts, with fonts given as their ranges by a loader that notes what it is asked for ---- */

const FONTS = {
  Roboto: [[0x20, 0x7E], [0xA0, 0xFF]],
  mono: [[0x20, 0x7E], [0x2192, 0x2192]],
  symbols: [[0x20, 0x7E], [0x2190, 0x2193], [0x26A0, 0x26A0], [0x2713, 0x2713]],
  emoji: [[0x20, 0x20], [0x30, 0x39], [0x200D, 0x200D], [0x20E3, 0x20E3], [0x26A0, 0x26A0], [0x2705, 0x2705], [0x1F468, 0x1F468], [0x1F4BB, 0x1F4BB], [0x1F680, 0x1F680]],
  sc: [[0x4E2D, 0x4E2D], [0x6587, 0x6587]],
  kr: [[0x4E2D, 0x4E2D], [0xAD6D, 0xAD6D], [0xC5B4, 0xC5B4], [0xD55C, 0xD55C]],
};
// A font not in the list cannot be fetched.
const loader = (fonts = FONTS) => { const asked = []; return { asked, ranges: async f => { asked.push(f); if (!fonts[f]) throw new Error('load'); return fonts[f]; } }; };

test('fitFonts: a text the font of the document has whole stays as it is, and no other font is fetched', async () => {
  const { fitFonts } = await load();
  const l = loader(), content = [{ text: 'Plain text, café.', style: 'h1' }, { text: ['a ', { text: 'b', bold: true }] }, { ul: ['one'] }];
  const before = JSON.stringify(content);
  assert.deepStrictEqual(await fitFonts(content, 'Roboto', l.ranges), { used: [], missing: [] });
  assert.strictEqual(JSON.stringify(content), before);
  assert.deepStrictEqual(l.asked, ['Roboto']);
});

test('fitFonts: what the font of the document has not goes, in runs, to the first font of its chain that has it', async () => {
  const { fitFonts } = await load();
  const l = loader(), content = [{ text: 'Go → now ✓ 🚀 中文 done', style: 'h1' }];
  const r = await fitFonts(content, 'Roboto', l.ranges);
  assert.deepStrictEqual(content, [{ style: 'h1', text: [{ text: 'Go ' }, { text: '→', font: 'symbols' }, { text: ' now ' }, { text: '✓', font: 'symbols' }, { text: ' ' },
    { text: '🚀', font: 'emoji' }, { text: ' ' }, { text: '中文', font: 'sc' }, { text: ' done' }] }]);
  assert.deepStrictEqual(r.used.sort(), ['emoji', 'sc', 'symbols']);
  assert.deepStrictEqual(r.missing, []);
  assert.deepStrictEqual(l.asked, ['Roboto', 'symbols', 'emoji', 'sc'], 'each font is fetched once, when a text first needs it');
});

test('fitFonts: code stays in the monospaced font where it has the character, and what it has not goes to the fonts after it', async () => {
  const { fitFonts } = await load();
  const content = [{ table: { body: [[{ text: 'x → y ✓', font: 'mono', fontSize: 9 }]] } }, { text: ['see ', { text: 'a→b', font: 'mono', background: '#f0f0f0' }] }];
  const r = await fitFonts(content, 'Roboto', loader().ranges);
  assert.deepStrictEqual(content[0].table.body[0][0], { text: [{ text: 'x → y ' }, { text: '✓', font: 'symbols' }], font: 'mono', fontSize: 9 });
  assert.deepStrictEqual(content[1].text, ['see ', { text: 'a→b', font: 'mono', background: '#f0f0f0' }]);
  assert.deepStrictEqual(r.used.sort(), ['mono', 'symbols']);
});

test('fitFonts: a font that cannot be fetched, or has no characters, is not used: code is set in the font around it, and what only it has is named as not shown', async () => {
  const { fitFonts } = await load();
  const l = loader({ ...FONTS, mono: undefined, emoji: undefined });
  const content = [{ text: 'let x = 1;', font: 'mono' }, { text: ['run ', { text: 'go()', font: 'mono' }] }, { text: 'Launch 🚀 ✅' }];
  const r = await fitFonts(content, 'Roboto', l.ranges);
  assert.deepStrictEqual(content, [{ text: 'let x = 1;' }, { text: ['run ', { text: 'go()' }] }, { text: [{ text: 'Launch 🚀 ✅' }] }]);
  assert.deepStrictEqual(r, { used: [], missing: ['🚀', '✅'] });
  assert.deepStrictEqual(l.asked.filter(f => f === 'emoji' || f === 'mono'), ['mono', 'emoji'], 'a font that failed is not asked for again for the same PDF');
  const empty = [{ text: 'code', font: 'mono' }];
  assert.deepStrictEqual(await fitFonts(empty, 'Roboto', loader({ ...FONTS, mono: [] }).ranges), { used: [], missing: [] });
  assert.deepStrictEqual(empty, [{ text: 'code' }]);
});

test('fitFonts: the joiner of an emoji sequence stays where the emoji font has it, and is left out where it has not (it would be a box)', async () => {
  const { fitFonts } = await load();
  let content = [{ text: `Dev ${CODER} ${KEYCAP}` }];
  await fitFonts(content, 'Roboto', loader().ranges);
  assert.deepStrictEqual(content[0].text, [{ text: 'Dev ' }, { text: CODER, font: 'emoji' }, { text: ' ' }, { text: KEYCAP, font: 'emoji' }]);
  content = [{ text: `Dev ${CODER}` }];
  await fitFonts(content, 'Roboto', loader({ ...FONTS, emoji: FONTS.emoji.filter(([a]) => a !== 0x200D) }).ranges);
  assert.deepStrictEqual(content[0].text, [{ text: 'Dev ' }, { text: '\u{1F468}\u{1F4BB}', font: 'emoji' }]);
});

test('fitFonts: a character no font has stays in the font of its text as it was, and is named once', async () => {
  const { fitFonts } = await load();
  const l = loader(), content = [{ text: `In Thai: ${THAI}, with a smile.` }, { text: `${THAI} again` }];
  const r = await fitFonts(content, 'Roboto', l.ranges);
  assert.deepStrictEqual(r, { used: [], missing: ['\u0E2A', '\u0E27\u0E31', '\u0E14\u0E35'] });
  assert.deepStrictEqual(content[0].text, [{ text: `In Thai: ${THAI}, with a smile.` }]);
  assert.deepStrictEqual(l.asked, ['Roboto', 'symbols'], 'a letter is not looked for among the emoji');
});

test('fitFonts: Chinese characters in a text with Korean are set in the Korean font, and in the Chinese one where that has not the character', async () => {
  const { fitFonts } = await load();
  const content = [{ text: '한국어 中文' }];
  const r = await fitFonts(content, 'Roboto', loader().ranges);
  assert.deepStrictEqual(content[0].text, [{ text: '한국어', font: 'kr' }, { text: ' ' }, { text: '中', font: 'kr' }, { text: '文', font: 'sc' }]);
  assert.deepStrictEqual(r.used.sort(), ['kr', 'sc']);
});
