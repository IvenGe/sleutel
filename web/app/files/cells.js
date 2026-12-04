// What the text of a table cell becomes in an Excel sheet: a formula, a number, a percentage or text, as the XML of
// the cell (xlsx.js writes the sheets). Touches neither the page nor storage.
import { xesc } from './escape.js';

// After the '=', optional spaces and a sign, a formula starts with a function and its '(', a reference (B2, $B$2, B:B,
// Summary!B2), a number, a quote or '('.
const START = /^\s*[+-]?\s*(?:[A-Za-z_][\w.]*\(|\$?[A-Za-z]{1,3}\$?\d+(?![\w.(])|\$?[A-Za-z]{1,3}:\$?[A-Za-z]{1,3}(?![\w.(])|[A-Za-z_][\w.]*!\$?[A-Za-z]{1,3}[$:\d]|\.?\d|["'(])/;
// A word, number, string or closing parenthesis followed by spaces and then not by an operator, as in prose: "same as
// last year", "5 apples", a number and the sign of its unit. A formula has an operator between two of them.
const PROSE = /[\p{L}\p{N}_.$%)]\s+[^\s+\-*\/^&=<>,;:)%]/u;

// Can the text of a cell be a formula? '=SUM(B2:B3)' and '=C2+C3' can. '=> cheap', '= same as last year' and '== done'
// cannot: written as formulas they show an error where the reader should see the text.
export function isFormula(text) {
  if (!/^=./s.test(text) || !START.test(text.slice(1))) return false;
  // A string ("a ""b""") or a quoted sheet name ('Q1 2025'!) is one operand; any other quote means no formula, and
  // so do parentheses that do not pair.
  const bare = text.slice(1).replace(/"(?:[^"]|"")*"/g, 'Q').replace(/'(?:[^']|'')*'!/g, 'Q!');
  if (/["']/.test(bare) || PROSE.test(bare)) return false;
  let depth = 0;
  for (const ch of bare) { if (ch === '(') depth++; else if (ch === ')' && --depth < 0) return false; }
  return depth === 0;
}

// The XML of the cell at ref (B2) with this text. The header row is text, in bold; below it a cell is a formula, a
// number (also written 1,200 or 3,50), a percentage, or else text.
export function cellXml(v, ref, head) {
  v = v == null ? '' : String(v);
  if (v === '') return '';
  if (!head) {
    if (isFormula(v)) return `<c r="${ref}"><f>${xesc(v.slice(1))}</f></c>`;
    let m;
    if (/^-?(0|[1-9]\d{0,14})(\.\d+)?$/.test(v)) return `<c r="${ref}"><v>${v}</v></c>`;
    if (/^-?[1-9]\d{0,2}(,\d{3})+(\.\d+)?$/.test(v)) return `<c r="${ref}" s="3"><v>${v.replace(/,/g, '')}</v></c>`;
    if (/^-?(0|[1-9]\d{0,14}),\d{1,2}$/.test(v)) return `<c r="${ref}"><v>${v.replace(',', '.')}</v></c>`;
    if ((m = v.match(/^(-?\d+(?:[.,]\d+)?)\s?%$/))) return `<c r="${ref}" s="2"><v>${parseFloat(m[1].replace(',', '.')) / 100}</v></c>`;
  }
  return `<c r="${ref}" t="inlineStr"${head ? ' s="1"' : ''}><is><t xml:space="preserve">${xesc(v)}</t></is></c>`;
}
