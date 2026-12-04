// Which font draws which character of a PDF. pdfmake draws a piece of text in one font and puts an empty box where
// that font has no character, and the font it brings (Roboto) has no arrows, check marks, emoji or Chinese. So the
// text is cut into runs, each in a font that has its characters, and those fonts are fetched only when a text needs
// them. Here: what a font file has, which font a character goes to, and the cutting; pdf.js fetches and makes.

const CDN = 'https://cdn.jsdelivr.net/npm/';
// The fonts besides Roboto, by the name the document gives them.
export const FONT_FILES = {
  mono: CDN + 'dejavu-fonts-ttf@2.37.3/ttf/DejaVuSansMono.ttf',      // code
  symbols: CDN + 'dejavu-fonts-ttf@2.37.3/ttf/DejaVuSans.ttf',       // arrows, check marks, boxes, lines, maths; Hebrew, Arabic, Armenian, Georgian
  emoji: CDN + '@expo-google-fonts/noto-emoji@0.4.8/400Regular/NotoEmoji_400Regular.ttf',
  sc: CDN + '@expo-google-fonts/noto-sans-sc@0.4.4/400Regular/NotoSansSC_400Regular.ttf',      // Chinese
  jp: CDN + '@expo-google-fonts/noto-sans-jp@0.4.4/400Regular/NotoSansJP_400Regular.ttf',      // Japanese
  kr: CDN + '@expo-google-fonts/noto-sans-kr@0.4.4/400Regular/NotoSansKR_400Regular.ttf',      // Korean
};

// The characters a TrueType or OpenType font file has (its cmap), as sorted ranges [first, last] of code points.
export function cmapRanges(bytes) {
  const u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes), dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
  const u16 = o => dv.getUint16(o), u32 = o => dv.getUint32(o);
  let cmap = -1;
  for (let i = 0, n = u16(4); i < n; i++) { const r = 12 + i * 16; if (String.fromCharCode(...u8.subarray(r, r + 4)) === 'cmap') cmap = u32(r + 8); }
  if (cmap < 0) return [];
  // The subtable for all of Unicode where there is one, else the one for its first 65,536 characters.
  const subs = Array.from({ length: u16(cmap + 2) }, (_, i) => { const r = cmap + 4 + i * 8, at = cmap + u32(r + 4); return { platform: u16(r), encoding: u16(r + 2), at, format: u16(at) }; });
  const rank = s => (s.format === 12 ? 2 : s.format === 4 ? 1 : 0) * ((s.platform === 3 && (s.encoding === 1 || s.encoding === 10)) || s.platform === 0 ? 1 : 0);
  const best = subs.sort((a, b) => rank(b) - rank(a))[0];
  if (!best || !rank(best)) return [];
  const out = [], add = (a, b) => { const last = out[out.length - 1]; if (last && a <= last[1] + 1) last[1] = Math.max(last[1], b); else out.push([a, b]); };
  if (best.format === 12) {
    const groups = [];
    for (let i = 0, n = u32(best.at + 12); i < n; i++) { const g = best.at + 16 + i * 12; groups.push([u32(g), u32(g + 4), u32(g + 8)]); }
    groups.sort((a, b) => a[0] - b[0]).forEach(([a, b, glyph]) => { if (glyph === 0) a++; if (a <= b) add(a, b); });      // glyph 0 is the empty box
    return out;
  }
  const at = best.at, seg = u16(at + 6) / 2, ends = at + 14, starts = ends + seg * 2 + 2, deltas = starts + seg * 2, offs = deltas + seg * 2;
  for (let i = 0; i < seg; i++) {
    const end = u16(ends + i * 2), start = u16(starts + i * 2), delta = u16(deltas + i * 2), off = u16(offs + i * 2);
    if (start > end || start === 0xFFFF) continue;
    for (let c = start; c <= end; c++) {
      const glyph = off === 0 ? (c + delta) & 0xFFFF : (() => { const g = u16(offs + i * 2 + off + (c - start) * 2); return g ? (g + delta) & 0xFFFF : 0; })();
      if (glyph) add(c, c);
    }
  }
  return out;
}

// Does a font with these ranges have code point c?
export function has(ranges, c) {
  let lo = 0, hi = ranges.length - 1;
  while (lo <= hi) { const mid = (lo + hi) >> 1, [a, b] = ranges[mid]; if (c < a) hi = mid - 1; else if (c > b) lo = mid + 1; else return true; }
  return false;
}

// Characters that need no glyph: pdfmake breaks the line at a line feed, and passes over variation selectors. The joiner
// of emoji sequences, the keycap, skin tones and the tags of flags are part of an emoji: drawn by a font that has them,
// and left out of one that has not (a box else).
const SELECTOR = /^[\p{Cc}\uFE00-\uFE0F\u{E0100}-\u{E01EF}]$/u;
const JOINER = /^[\u200D\u20E3\u{1F3FB}-\u{1F3FF}\u{E0020}-\u{E007F}]$/u;
// The characters as a reader sees them: a letter with its accents, an emoji with its skin tone or its whole sequence.
let segmenter;
export function clusters(text) {
  if (segmenter === undefined) segmenter = typeof Intl !== 'undefined' && Intl.Segmenter ? new Intl.Segmenter('en', { granularity: 'grapheme' }) : null;
  if (segmenter) return Array.from(segmenter.segment(text), s => s.segment);
  const out = [];
  for (const ch of text) { const last = out.length - 1; if (last >= 0 && (/^\p{M}$/u.test(ch) || SELECTOR.test(ch) || JOINER.test(ch) || out[last].endsWith('\u200D'))) out[last] += ch; else out.push(ch); }
  return out;
}
const codes = (cl, keep) => [...cl].filter(keep).map(ch => ch.codePointAt(0));
// Can a font with these ranges draw the cluster? It needs everything but the selectors and the joiners.
export const covers = (ranges, cl) => codes(cl, ch => !SELECTOR.test(ch) && !JOINER.test(ch)).every(c => has(ranges, c));

// Which Chinese, Japanese or Korean font suits a text: Korean when it has Hangul, Japanese when it has kana, else Chinese.
export const cjkOf = text => /\p{Script=Hangul}/u.test(text) ? 'kr' : /[\p{Script=Hiragana}\p{Script=Katakana}]/u.test(text) ? 'jp' : 'sc';
const EMOJI = /\uFE0F|\p{Emoji_Presentation}|\p{Regional_Indicator}/u;
const CJK = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\p{Script=Bopomofo}\u3000-\u303F\uFF00-\uFFEF]/u;
const SYMBOL = /\p{S}|\p{Extended_Pictographic}/u;
// The fonts a cluster is looked for in, in this order, when the font of its text (base) cannot draw it whole. An emoji
// goes to the emoji font first, also when base has a plain form of it: the digit of a keycap emoji is in Roboto, the keycap is not.
export function chainOf(cl, base, cjk = 'sc') {
  if (EMOJI.test(cl)) return ['emoji', base, 'symbols'];
  if (CJK.test(cl)) return [base, cjk, ...(cjk === 'sc' ? [] : ['sc'])];
  return [base, 'symbols', ...(SYMBOL.test(cl) ? ['emoji'] : [])];
}

// Calls fn(text, font) for every piece of text in pdfmake content (blocks with text, stack, ul, ol, columns and
// table.body), with the font it is set in (base where no node above it names one), and puts back what fn gives: the
// same text, or a list of inline pieces ({ text, font }). A node that names a font that keep(font) refuses loses that name.
export function walkText(node, base, fn, keep = () => true) {
  if (Array.isArray(node)) return node.map(n => walkText(n, base, fn, keep));
  if (typeof node === 'string') { const r = fn(node, base); return typeof r === 'string' ? r : { text: r }; }
  if (!node || typeof node !== 'object') return node;
  if (node.font && !keep(node.font)) delete node.font;
  const font = node.font || base;
  if (typeof node.text === 'string') node.text = fn(node.text, font);
  else if (Array.isArray(node.text)) node.text = node.text.flatMap(p => {
    if (typeof p === 'string') { const r = fn(p, font); return typeof r === 'string' ? [r] : r; }
    if (!p || typeof p !== 'object' || typeof p.text !== 'string') return [walkText(p, font, fn, keep)];
    // A piece of a line that is cut becomes pieces side by side, each with the look of the piece (bold, a link): pdfmake
    // does not hand the look of a piece down to pieces inside it.
    if (p.font && !keep(p.font)) delete p.font;
    const r = fn(p.text, p.font || font); return typeof r === 'string' ? [{ ...p, text: r }] : r.map(x => ({ ...p, ...x }));
  });
  else if (node.text && typeof node.text === 'object') node.text = walkText(node.text, font, fn, keep);
  for (const k of ['stack', 'ul', 'ol', 'columns']) if (Array.isArray(node[k])) node[k] = node[k].map(n => walkText(n, font, fn, keep));
  if (node.table && Array.isArray(node.table.body)) node.table.body = node.table.body.map(row => row.map(c => walkText(c, font, fn, keep)));
  return node;
}

// Sets every character of pdfmake content in a font that has it. base: the font of the document (Roboto); nodes may
// name another one (mono, for code). ranges(font) gives the ranges of a font, fetching it the first time; a font that
// cannot be had is not used, and its text keeps the font around it. Gives the fonts the content uses now besides base,
// and the clusters that no font could draw: they stay in the font of their text, as the empty boxes they were.
export async function fitFonts(content, base, ranges) {
  const known = {};
  const load = async f => (f in known ? known[f] : (known[f] = await Promise.resolve().then(() => ranges(f)).catch(() => null)));
  const texts = [];
  walkText(content, base, (text, font) => { texts.push([text, font]); return text; });
  for (const f of new Set([base, ...texts.map(t => t[1])])) await load(f);
  const usable = f => !!(known[f] && known[f].length), fontOf = f => (usable(f) ? f : base);
  // Can the font draw all of it, joiners too?
  const whole = (font, text) => codes(text, ch => !SELECTOR.test(ch)).every(c => has(known[font] || [], c));
  const cjk = cjkOf(texts.map(t => t[0]).join('\n'));
  // Where each cluster that the font of its text cannot draw goes, and as what: without the joiners that font lacks.
  const placed = new Map(), missing = new Set();
  for (const [text, f] of texts) {
    const font = fontOf(f); if (whole(font, text)) continue;
    for (const cl of clusters(text)) {
      const key = font + '\u0000' + cl; if (placed.has(key) || whole(font, cl)) continue;
      let to = null;
      for (const g of chainOf(cl, font, cjk)) if (await load(g) && usable(g) && covers(known[g], cl)) { to = g; break; }
      if (!to) missing.add(cl);
      placed.set(key, to ? { font: to, text: [...cl].filter(ch => !JOINER.test(ch) || has(known[to], ch.codePointAt(0))).join('') } : { font, text: cl });
    }
  }
  const used = new Set();
  const cut = (text, font) => {
    if (font !== base) used.add(font);
    if (whole(font, text)) return text;
    const runs = [];
    for (const cl of clusters(text)) {
      const p = placed.get(font + '\u0000' + cl) || { font, text: cl }, last = runs[runs.length - 1];
      if (p.font !== base) used.add(p.font);
      if (last && last.font === p.font) last.text += p.text; else runs.push({ ...p });
    }
    return runs.map(r => (r.font === font ? { text: r.text } : r));
  };
  walkText(content, base, (text, f) => cut(text, fontOf(f)), usable);
  return { used: [...used], missing: [...missing] };
}
