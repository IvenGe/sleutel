// The formulas of a reply ($...$, $$...$$, \(...\), \[...\]) taken out of its text before Markdown reads it, which
// would take their backslashes for escapes, so that ui/markdown.js can put each back, drawn, once the HTML is safe.
// Text in, text out: nothing here touches the page, so test/unit/math.test.js checks it as it is.

// A formula longer than this is shown as it was written: drawing it would hold the page up.
const MAX_TEX = 10000;
const PUNCT = /[!-/:-@[-`{-~]/;               // ASCII punctuation: a backslash before one is an escape, as in Markdown
const WORD = /[\p{L}\p{N}]/u, SPACE = /\s/, DIGIT = /[0-9]/;
// What may stand on a line before the backticks or tildes of a fence: indentation, quote markers and list markers.
const LEAD = /(?:[ \t]*(?:>[ \t]?|[-*+][ \t]+|\d{1,9}[.)][ \t]+))*[ \t]*/y;
const ADDRESS = /(?:https?:\/\/|www\.)/y, AUTOLINK = /<[A-Za-z][A-Za-z0-9+.-]{1,31}:/y;
// A reference definition, after what LEAD takes: its [label]: and the spaces before its address; and what may follow
// its address on its line: a title, and spaces.
const DEFINITION = /\[(?:\\[^\n]|[^\\[\]\n])+\]:[ \t]*/y;
const DEFINITION_END = /[ \t]*(?:(?:"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'|\((?:\\.|[^()\\\n])*\))[ \t]*)?\r?(?:\n|$)/y;

// mathOut(text, token, { open }) gives { text, items }: the text with token(i) in the place of the i-th formula, and
// items[i] = { tex, display, source }: the TeX between the delimiters (trimmed), whether it is drawn on a line of its
// own, and the formula as written, delimiters and all; with partial: true for one that is not finished yet, and
// long: true for one that is too long to draw. open: true while the text is still being written, 'cut' when it was cut
// off while it was (ui/markdown.js shows it as it was then). With either, a formula opened with $$, \[ or \( whose end
// has not come (and that no blank line has ended) runs to the end of the text, so that Markdown does not take it
// apart. A single $ never does: it is more often money. While more can still come (true), a $ that ends the text so
// far closes nothing, as a digit may come next, and a code span whose end has not come yet is code being written:
// nothing after its backticks is a formula until it ends (`echo $$` would show a formula of nothing for a moment, and
// `\(\d+\)` a formula). A cut text gets no more: there, as in a finished text, such a $ closes and such a backtick is
// text, or the formulas after them would go through Markdown, which eats their backslashes; but no formula after such
// a backtick runs to the end, as none did while the text was written.
// What Markdown shows as written is left as it is: fenced blocks, code spans, and the addresses of links (with the
// parentheses they hold), of reference definitions and of autolinks of any scheme, bare addresses and email
// addresses: a formula found in an address would take it away (ui/markdown.js drops an address that holds one).
// Money is no formula: a $ opens only before something that is no space and after something that is no letter or
// digit, and the first $ after it closes only after something that is no space and before something that is no digit;
// when it does not, the first $ is text ("$5 and $10", as pandoc reads it). A formula does not run across a blank
// line, and one of nothing ($$ $$) is none.
export function mathOut(text, token, { open = false } = {}) {
  const n = text.length, items = [], out = [];
  let i = 0, last = 0, codeOpen = false;
  const take = (at, end, content, display, partial) => {
    const tex = content.trim(), item = { tex, display, source: text.slice(at, end) };
    if (partial) item.partial = true;
    if (tex.length > MAX_TEX) item.long = true;
    out.push(text.slice(last, at), token(items.length)); items.push(item);
    last = i = end;
  };
  // A blank line starts at the newline at q: what follows it up to the next newline is spaces only.
  const blankAt = q => { let p = q + 1; while (p < n && (text[p] === ' ' || text[p] === '\t' || text[p] === '\r')) p++; return text[p] === '\n'; };
  // Where the first end of a kind (one of ENDS) comes at or after from, within the paragraph: its place, or -1 when a
  // blank line comes first, -2 when the text ends first. A backslash takes the character after it along, as in
  // Markdown, so that \$ ends nothing. Each kind is looked for from places that only grow, and the answer for a place
  // holds for every place up to where that search stopped: a text is read once for each kind, however many openers
  // have no end.
  const seen = {};
  const endOf = (kind, from) => {
    const s = seen[kind];
    if (s && from <= s.stop) return s.at;
    let q = from, at = -2;
    for (; q < n; q++) {
      const c = text[q];
      if (c === '\n') { if (blankAt(q)) { at = -1; break; } continue; }
      if (c === '\\') {
        if (kind[0] === '\\' && text[q + 1] === kind[1]) { at = q; break; }
        if (text[q + 1] !== '\n') q++;
        continue;
      }
      if (c === '$' && kind[0] === '$' && (kind.length === 1 || text[q + 1] === '$')) { at = q; break; }
    }
    seen[kind] = { stop: q, at };
    return at;
  };
  // The next run of exactly k backticks at or after from, within the paragraph (backslashes count for nothing in
  // code), as endOf: its place, -1 or -2.
  const runOf = (k, from) => {
    const s = seen['`' + k];
    if (s && from <= s.stop) return s.at;
    let q = from, at = -2;
    while (q < n) {
      if (text[q] === '\n' && blankAt(q)) { at = -1; break; }
      if (text[q] !== '`') { q++; continue; }
      let r = q; while (text[r] === '`') r++;
      if (r - q === k) { at = q; break; }
      q = r;
    }
    seen['`' + k] = { stop: q, at };
    return at;
  };
  // The end of a fence that opens at the line start p (the newline after its closing line, or n when it is not closed),
  // or -1 when the line opens none.
  const fenceAt = p => {
    LEAD.lastIndex = p; LEAD.exec(text);
    const s = LEAD.lastIndex, ch = text[s];
    if ((ch !== '`' && ch !== '~') || text[s + 1] !== ch || text[s + 2] !== ch) return -1;
    let k = s + 3; while (text[k] === ch) k++;
    const eol = text.indexOf('\n', s);
    if (ch === '`' && text.slice(k, eol < 0 ? n : eol).includes('`')) return -1;
    const close = new RegExp(`^\\${ch}{${k - s},}[ \\t\\r]*$`);
    for (let q = eol; q >= 0;) {
      const next = text.indexOf('\n', q + 1), end = next < 0 ? n : next;
      LEAD.lastIndex = q + 1; LEAD.exec(text);
      if (close.test(text.slice(LEAD.lastIndex, end))) return end;
      q = next;
    }
    return n;
  };
  // The ) that ends the address of a link whose ( is at p, on the same line: its place, or -1. The parentheses of an
  // address pair up, as in Markdown (https://en.wikipedia.org/wiki/A_(b) is one address), and a backslash takes the
  // punctuation after it along. The scan that pairs the ( at p pairs every ( after it on its line as well, so that a
  // line is read once, as endOf reads a paragraph.
  let pairs = new Map(), pairsEnd = -1;
  const parenAt = p => {
    if (p > pairsEnd) {
      const opened = []; let q = p;
      pairs = new Map();
      for (; q < n && text[q] !== '\n'; q++) {
        if (text[q] === '\\' && PUNCT.test(text[q + 1] || '')) q++;
        else if (text[q] === '(') opened.push(q);
        else if (text[q] === ')' && opened.length) pairs.set(opened.pop(), q);
      }
      pairsEnd = q;
    }
    const e = pairs.get(p);
    return e === undefined ? -1 : e;
  };
  // A reference definition ([label]: address "title") that takes the line at p, which Markdown does not show: the
  // end of its line, or -1 when the line is none.
  const definitionAt = p => {
    LEAD.lastIndex = p; LEAD.exec(text);
    DEFINITION.lastIndex = LEAD.lastIndex;
    if (!DEFINITION.test(text)) return -1;
    let q = DEFINITION.lastIndex;
    if (q >= n || SPACE.test(text[q])) return -1;
    while (q < n && !SPACE.test(text[q])) q++;
    DEFINITION_END.lastIndex = q;
    if (!DEFINITION_END.test(text)) return -1;
    const eol = text.indexOf('\n', q);
    return eol < 0 ? n : eol;
  };
  while (i < n) {
    const c = text[i];
    if (i === 0 || text[i - 1] === '\n') {
      const end = fenceAt(i);
      if (end >= 0) { i = end; continue; }
      const def = definitionAt(i);
      if (def >= 0) { i = def; continue; }
    }
    if (c === '`') {
      let k = 1; while (text[i + k] === '`') k++;
      const e = runOf(k, i + k);
      if (open === true && e === -2) break;
      // A cut text that ends in a code span was cut in it: what follows its backticks is shown as it was while it was
      // written, and no formula it holds runs to the end of the text.
      if (e === -2) codeOpen = true;
      i = e >= 0 ? e + k : i + k;
      continue;
    }
    // The address of a link, to the ) that pairs with its (, on the same line.
    if (c === ']' && text[i + 1] === '(') {
      const e = parenAt(i + 1);
      if (e >= 0) { i = e + 1; continue; }
    }
    if (c === '<') {
      AUTOLINK.lastIndex = i;
      if (AUTOLINK.test(text)) {
        let q = i + 1; while (q < n && text[q] !== '>' && text[q] !== '<' && !SPACE.test(text[q])) q++;
        if (text[q] === '>') { i = q + 1; continue; }
      }
    }
    if ((c === 'h' || c === 'w') && (i === 0 || !WORD.test(text[i - 1]))) {
      ADDRESS.lastIndex = i;
      if (ADDRESS.test(text)) { while (i < n && text[i] !== '<' && !SPACE.test(text[i])) i++; continue; }
    }
    // An email address, from its @ to a space or a '<' (Markdown makes a link of a@b.example).
    if (c === '@' && i > 0 && WORD.test(text[i - 1])) { while (i < n && text[i] !== '<' && !SPACE.test(text[i])) i++; continue; }
    if (c === '\\') {
      const d = text[i + 1];
      if (d === '(' || d === '[') {
        const e = endOf(d === '(' ? '\\)' : '\\]', i + 2);
        if (e >= 0 && text.slice(i + 2, e).trim()) { take(i, e + 2, text.slice(i + 2, e), d === '['); continue; }
        if (open && !codeOpen && e === -2) { take(i, n, text.slice(i + 2), d === '[', true); continue; }
        i += 2; continue;
      }
      i += d !== undefined && PUNCT.test(d) ? 2 : 1;
      continue;
    }
    if (c === '$' && text[i + 1] === '$') {
      const e = endOf('$$', i + 2);
      if (e >= 0 && text.slice(i + 2, e).trim()) { take(i, e + 2, text.slice(i + 2, e), true); continue; }
      if (open && !codeOpen && e === -2) { take(i, n, text.slice(i + 2), true, true); continue; }
      i += 2; continue;
    }
    if (c === '$') {
      const next = text[i + 1];
      if (next !== undefined && !SPACE.test(next) && !(i > 0 && WORD.test(text[i - 1]))) {
        const e = endOf('$', i + 1);
        // While the text is written, a $ that ends it closes nothing yet: a digit may come next ($5/$10).
        if (e >= 0 && !SPACE.test(text[e - 1]) && !(open === true && e + 1 >= n) && !DIGIT.test(text[e + 1] || '')) { take(i, e + 1, text.slice(i + 1, e), false); continue; }
      }
      i++; continue;
    }
    i++;
  }
  out.push(text.slice(last));
  return { text: out.join(''), items };
}
