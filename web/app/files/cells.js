// What the text of a table cell becomes in an Excel sheet: a formula, a number, a percentage or text, as the XML of
// the cell (xlsx.js writes the sheets). Touches neither the page nor storage.
import { xesc } from './escape.js';

// After the '=', optional spaces and a sign, a formula starts with a function and its '(', a reference (B2, $B$2, B:B,
// Summary!B2), a number, a quote or '('.
const START = /^\s*[+-]?\s*(?:[A-Za-z_][\w.]*\(|\$?[A-Za-z]{1,3}\$?\d+(?![\w.(])|\$?[A-Za-z]{1,3}:\$?[A-Za-z]{1,3}(?![\w.(])|[A-Za-z_][\w.]*!\$?[A-Za-z]{1,3}[$:\d]|\.?\d|["'(])/;
// A word, number, string or closing parenthesis followed by spaces and then not by an operator, as in prose: "same as
// last year", "5 apples", a number and the sign of its unit. A formula has an operator between two of them.
const PROSE = /[\p{L}\p{N}_.$%)]\s+[^\s+\-*\/^&=<>,;:)%]/u;
// A string ("a ""b""") or a quoted sheet name ('Q1 2025'!), read in one pass from the left as the spreadsheet reads
// them: a double quote inside a sheet name opens no string, so no call can hide between two of them.
const QUOTED = /"(?:[^"]|"")*"|'(?:[^']|'')*'!/g;
// Functions that reach outside the workbook, which is calculated as soon as it opens: they fetch an address
// (WEBSERVICE, IMAGE, IMPORT...), open one (HYPERLINK), talk to a program (RTD, CALL, REGISTER, DDE) or send a cell to
// a service of the spreadsheet's maker (COPILOT, TRANSLATE, ...), or query a data source of the computer (SQL.REQUEST).
// A table a model wrote could otherwise send a cell of the chat away. Called or passed as a value
// (MAP(A2:A3,WEBSERVICE)), in any case; a prefix such as _xlfn. before the dot is the same function. AI and PY, which
// send cells to the maker's AI or Python service, count only when called: alone they are columns (AI:AI). A function of
// an add-in (_xll.) does whatever the add-in does, so it counts too.
const OUTSIDE = /(?<!\w)(?:(?:WEBSERVICE|IMAGE|HYPERLINK|IMPORT(?:XML|HTML|DATA|FEED|RANGE)|RTD|CALL|REGISTER(?:\.ID)?|DDE|COPILOT|TRANSLATE|DETECTLANGUAGE|STOCKHISTORY|GOOGLEFINANCE|GOOGLETRANSLATE|SQL\.REQUEST)(?![\w.])|_XLL\.|(?:AI|PY)(?=\s*\())/i;
// A name before ! that ends as a file does names another workbook (book.xlsx!A1, 'prices.ods'!B2).
const BOOK = /\.(?:xls[xmb]?|csv|ods)(?:!|$)/i;

// Does a formula reach outside the workbook? Only what lies outside its strings and quoted sheet names is code. A
// bracket or a backslash there names another workbook ([1]Sheet1!A1) and a | is a DDE link to a program
// (cmd|' /C calc'!A0); a quoted sheet name names another workbook when it holds a character no sheet name can
// ('C:\x\[b.xlsx]S'!A1, 'https://...'!A1) or ends as a file does. A character outside ASCII in the code counts too: a
// spreadsheet that upper-cases names by the rules of Unicode could read WEB\u017fERVICE (a long s), HYPERL\u0131NK (a
// dotless i), a ligature or full-width letters as the function, which OUTSIDE does not see. No function and no
// reference to a cell needs such a character; a formula with a name of its own in one is written as text.
function reachesOut(body) {
  const sheets = [], code = body.replace(QUOTED, q => q[0] === '"' ? ' ' : (sheets.push(q.slice(1, -2).replace(/''/g, "'")), ' !'));
  return OUTSIDE.test(code) || /[[\]|\\\u0080-\uffff]/.test(code) || BOOK.test(code)
    || sheets.some(s => /[[\]\/\\?*]/.test(s) || BOOK.test(s));
}

// Can the text of a cell be a formula? '=SUM(B2:B3)' and '=C2+C3' can. '=> cheap', '= same as last year' and '== done'
// cannot: written as formulas they show an error where the reader should see the text. A formula that reaches outside
// the workbook cannot either: it is written as text, as the model wrote it, and nothing runs.
export function isFormula(text) {
  if (!/^=./s.test(text) || !START.test(text.slice(1))) return false;
  // A string or a quoted sheet name is one operand; any other quote means no formula, and so do parentheses that do
  // not pair.
  const bare = text.slice(1).replace(QUOTED, q => q[0] === '"' ? 'Q' : 'Q!');
  if (/["']/.test(bare) || PROSE.test(bare) || reachesOut(text.slice(1))) return false;
  let depth = 0;
  for (const ch of bare) { if (ch === '(') depth++; else if (ch === ')' && --depth < 0) return false; }
  return depth === 0;
}

// The XML of the cell at ref with this text when it is a number (also written 1,200 or 3,50) or a percentage, else null.
function numberXml(v, ref) {
  let m;
  if (/^-?(0|[1-9]\d{0,14})(\.\d+)?$/.test(v)) return `<c r="${ref}"><v>${v}</v></c>`;
  if (/^-?[1-9]\d{0,2}(,\d{3})+(\.\d+)?$/.test(v)) return `<c r="${ref}" s="3"><v>${v.replace(/,/g, '')}</v></c>`;
  if (/^-?(0|[1-9]\d{0,14}),\d{1,2}$/.test(v)) return `<c r="${ref}"><v>${v.replace(',', '.')}</v></c>`;
  if ((m = v.match(/^(-?\d+(?:[.,]\d+)?)\s?%$/))) return `<c r="${ref}" s="2"><v>${parseFloat(m[1].replace(',', '.')) / 100}</v></c>`;
  return null;
}
// The XML of the cell at ref (B2) with this text. The header row is text, in bold; below it a cell is a formula, a
// number, a percentage, or else text.
export function cellXml(v, ref, head) {
  v = v == null ? '' : String(v);
  if (v === '') return '';
  if (!head) {
    if (isFormula(v)) return `<c r="${ref}"><f>${xesc(v.slice(1))}</f></c>`;
    const n = numberXml(v, ref);
    if (n !== null) return n;
  }
  return `<c r="${ref}" t="inlineStr"${head ? ' s="1"' : ''}><is><t xml:space="preserve">${xesc(v)}</t></is></c>`;
}

// A paste is read in the language of the spreadsheet it goes into, where the outside has names of its own (a German
// Excel takes WEBDIENST for WEBSERVICE, a Dutch one AFBEELDING for IMAGE) that OUTSIDE cannot list. So a formula goes
// into a paste as one only when each function it calls is one of these common ones, which reach nothing outside, and
// each other word is a cell (B2, $B$2, B:B) or a truth value. The Excel file keeps the English names, where the others
// show #NAME?.
const PASTES = new Set(('SUM AVERAGE MIN MAX COUNT COUNTA COUNTBLANK COUNTIF COUNTIFS SUMIF SUMIFS SUMPRODUCT AVERAGEIF AVERAGEIFS PRODUCT '
  + 'ROUND ROUNDUP ROUNDDOWN INT ABS SQRT POWER MOD EXP LN LOG LOG10 PI MEDIAN MODE STDEV STDEV.S STDEV.P VAR VAR.S VAR.P IF IFS IFERROR '
  + 'AND OR NOT XOR TRUE FALSE LEFT RIGHT MID LEN UPPER LOWER PROPER TRIM CONCAT CONCATENATE TEXTJOIN TEXT VALUE DATE TODAY NOW YEAR MONTH '
  + 'DAY VLOOKUP HLOOKUP XLOOKUP INDEX MATCH RANK LARGE SMALL CEILING FLOOR SIGN').split(' '));
function pastes(v) {
  if (!isFormula(v)) return false;
  for (const m of v.slice(1).replace(QUOTED, ' ').matchAll(/[A-Za-z_][\w.]*(\s*\()?/g)) {
    const w = m[0].replace(/\s*\($/, '').toUpperCase();
    if (m[1] ? !PASTES.has(w) : !/^[A-Z]{1,3}\d*$/.test(w) && w !== 'TRUE' && w !== 'FALSE') return false;
  }
  return true;
}
// What a spreadsheet reads as something other than the text when it is typed or pasted: a formula (=, +, - or @ first,
// or their full-width forms, which Excel in some languages takes for them), an apostrophe of its own (taken for the
// mark of a text, and not shown), and a number, a date, a time, a truth value or an error in the ways it reads them
// (007, .5, 1e5, $5, €5, (5), 1/2, 3-4, 2024-01-05, 10:30, Jan 5, TRUE, #N/A). Any cell that starts with a digit counts:
// what is read as a number or a date differs from one language to another (5. Januar, 1,5), and an apostrophe that
// was not needed does not show either.
const PASTED_AS_OTHER = /^\s*(?:[=+\-@\uff1d\uff0b\uff0d\uff20'.\d]|[$\u20ac\u00a3\u00a5]\s*[.\d]|\(\s*[$\u20ac\u00a3\u00a5]?\s*[.\d]|(?:true|false)\s*$|#(?:n\/a|null!|div\/0!|value!|ref!|name\?|num!|spill!|calc!|getting_data|field!|blocked!|connect!|busy!|unknown!|python!)\s*$|(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?\s+\d)/i;
// The rows of a table as tab-separated text, as a spreadsheet takes it in from the clipboard (the table bar of a reply,
// ui/markdown.js). A cell with a tab, a line break or a double quote goes in double quotes, each " doubled, so that it
// stays one cell. A paste is read as if each cell were typed, so a cell that the Excel file of the same table writes as
// text (in the header row, or as no number and no formula that pastes as one) but that a spreadsheet would read as
// something else starts with an apostrophe, which keeps it text there too and is not shown: =WEBSERVICE(...) is not
// run on a paste any more than when the file is opened, and 007 keeps its zeros. The apostrophe comes first, then the
// quotes.
export function tsvOf(rows) {
  return rows.map((r, ri) => r.map(v => {
    v = v == null ? '' : String(v);
    const head = ri === 0 && rows.length > 1;
    if (PASTED_AS_OTHER.test(v) && (head || (!pastes(v) && numberXml(v, 'A1') === null))) v = "'" + v;
    return /[\t\n\r"]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v;
  }).join('\t')).join('\n');
}
