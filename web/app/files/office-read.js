// Word, PowerPoint, Excel and OpenDocument files read as text: the XML parts of the file in, the text for the model out.
// Pure (no page, no zip tool): ui/attachments.js officeText unpacks the file and hands the parts in as a Map from part
// name to its text, so that test/unit/office-read.test.js can check the reading without a browser.

// The entities of XML and the numbered ones, each decoded once, so that "&#38;amp;" is read as "&amp;", as it was
// written (files/escape.js unesc reads HTML in the same one pass). What names no character stays as written.
const ENT = { lt: '<', gt: '>', quot: '"', apos: "'", amp: '&' };
export const xmlDecode = s => {
  const t = String(s);
  return t.indexOf('&') < 0 ? t : t.replace(/&(lt|gt|quot|apos|amp|#[0-9]{1,7}|#[xX][0-9a-fA-F]{1,6});/g, (all, e) => {
    if (e[0] !== '#') return ENT[e];
    const c = /^#[xX]/.test(e) ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
    return c > 0 && c <= 0x10FFFF && !(c >= 0xD800 && c <= 0xDFFF) ? String.fromCodePoint(c) : all;
  });
};

// The attributes of one start tag, by name and decoded, in whatever order they are written (openpyxl writes Id after
// Target, r:id before name, s before r). A prefixed name is also there without its prefix (r:id as id), unless the tag
// has an attribute of that name of its own (p:sldId has both id and r:id).
export function attrs(tag) {
  const out = {}, own = k => Object.prototype.hasOwnProperty.call(out, k);
  for (const m of String(tag).replace(/^<\/?[^\s/>]*/, '').matchAll(/([^\s=/>"']+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) {
    const name = m[1], local = name.slice(name.lastIndexOf(':') + 1), value = xmlDecode(m[2] ?? m[3] ?? '');
    if (name === '__proto__' || local === '__proto__') continue;
    out[name] = value;
    if (local !== name && !own(local)) out[local] = value;
  }
  return out;
}

// Tags are matched by their name without its prefix: x:sheet and sheet are the same element (some programs write the
// main namespace with a prefix). A quoted value may hold a '>'.
// Each pattern is made once per name, as a sheet runs one per cell; matchAll works on a copy, so the one kept here never
// moves on.
const ATTRS = `((?:[^>"']|"[^"]*"|'[^']*')*?)`;
const pattern = new Map();
const re = (name, whole) => {
  const key = name + (whole ? '+' : '');
  if (!pattern.has(key)) pattern.set(key, new RegExp(whole
    ? `<((?:[\\w.-]+:)?)${name}(?=[\\s/>])${ATTRS}(?:\\/>|>([\\s\\S]*?)<\\/\\1${name}\\s*>)`
    : `<(?:[\\w.-]+:)?${name}(?=[\\s/>])${ATTRS}\\/?>`, 'g'));
  return pattern.get(key);
};
// The start tags of the elements called name, as their attributes.
const tags = (xml, name) => [...String(xml).matchAll(re(name, false))].map(m => attrs('<x ' + m[1] + '>'));
// The elements called name that do not hold one of their own name: { attrs, body } ('' for an empty one); bodies when
// their attributes say nothing, and the body of the first of them.
const els = (xml, name) => [...String(xml).matchAll(re(name, true))].map(m => ({ attrs: attrs('<x ' + m[2] + '>'), body: m[3] || '' }));
const bodies = (xml, name) => [...String(xml).matchAll(re(name, true))].map(m => m[3] || '');
const body = (xml, name) => { const m = String(xml).matchAll(re(name, true)).next().value; return m ? m[3] || '' : ''; };

// The parts by name. A part that is not there is ''. Names are compared without regard to case, as the packages of
// Office files do (a list may name worksheets/Sheet1.xml for the part xl/worksheets/sheet1.xml).
function reader(parts) {
  const map = parts instanceof Map ? parts : new Map(Object.entries(parts || {}));
  let lower = null;
  const key = name => {
    if (map.has(name)) return name;
    if (!lower) { lower = new Map(); for (const k of map.keys()) if (!lower.has(k.toLowerCase())) lower.set(k.toLowerCase(), k); }
    return lower.get(String(name).toLowerCase()) ?? null;
  };
  return { key, get: name => { const k = key(name); return k === null ? '' : String(map.get(k) ?? ''); }, names: () => [...map.keys()] };
}
// Where a relationship points, from the folder of the part it belongs to: '/xl/…' from the top of the package,
// anything else from that folder ('../notesSlides/…' too).
function resolve(dir, target) {
  const out = [];
  for (const s of (target.startsWith('/') ? target.slice(1) : dir + target).split('/')) { if (s === '..') out.pop(); else if (s && s !== '.') out.push(s); }
  return out.join('/');
}
// The relationships of a part (_rels/<name>.rels next to it): Id → { type, target }. One that leaves the package
// (a link) is left out.
function relsOf(pk, part) {
  const at = part.lastIndexOf('/'), dir = part.slice(0, at + 1), out = new Map();
  for (const a of tags(pk.get(`${dir}_rels/${part.slice(at + 1)}.rels`), 'Relationship')) {
    if (!a.Id || !a.Target || /^external$/i.test(a.TargetMode || '')) continue;
    out.set(a.Id, { type: a.Type || '', target: resolve(dir, a.Target) });
  }
  return out;
}
// The id a tag points at a relationship by (r:id, whatever the prefix).
const rid = a => { const k = Object.keys(a).find(n => /:id$/i.test(n)); return k ? a[k] : ''; };
// The main part of the package, as its own list (_rels/.rels) names it, else where Office puts it: Word on the web
// writes word/document2.xml.
function mainPart(pk, usual) {
  const a = tags(pk.get('_rels/.rels'), 'Relationship').find(r => /\/officeDocument$/.test(r.Type || '') && r.Target);
  const k = a && pk.key(resolve('', a.Target));
  return k || usual;
}
const typed = (rels, type) => [...rels.values()].find(r => r.type.endsWith('/' + type));

/* ================= Excel ================= */

// The number formats Excel has built in, by their id: 14-17, 22, 27-36 and 50-58 are dates (22 with its time), 18-21 and
// 45-47 times (46 counts its hours past a day: [h]:mm:ss).
function builtIn(id) {
  if ((id >= 14 && id <= 17) || (id >= 27 && id <= 36) || (id >= 50 && id <= 58)) return { kind: 'date', elapsed: false, seconds: false };
  if (id === 22) return { kind: 'datetime', elapsed: false, seconds: false };
  if ((id >= 18 && id <= 21) || (id >= 45 && id <= 47)) return { kind: 'time', elapsed: id === 46 ? 'h' : false, seconds: [19, 21, 45, 46, 47].includes(id) };
  return null;
}
// What a number format shows: { kind: 'date' | 'datetime' | 'time', elapsed: false | 'h' | 'm' | 's', seconds }, or null
// for a number. Quoted text, a character after a backslash (or after _ and *, which only space and fill) and bracketed
// parts ([Red], [$-409], [$€-2]) say nothing of it; [h], [m] and [s] count the hours, minutes or seconds past a day. A
// month alone (mmmm, which Excel shows as March) is a date.
export function formatKind(code) {
  const c = String(code ?? '');
  let plain = '', counted = '';
  for (let i = 0; i < c.length; i++) {
    const ch = c[i];
    if (ch === '"') { const j = c.indexOf('"', i + 1); i = j < 0 ? c.length : j; }
    else if (ch === '\\' || ch === '_' || ch === '*') i++;
    else if (ch === '[') {
      const j = c.indexOf(']', i + 1), inner = c.slice(i + 1, j < 0 ? c.length : j).toLowerCase();
      if (/^(h+|m+|s+)$/.test(inner)) counted += inner[0];
      i = j < 0 ? c.length : j;
    } else plain += ch.toLowerCase();
  }
  // AM/PM says nothing of a day; m alone (mmmm, the name of the month) is a month, m next to h or s a minute.
  plain = plain.replace(/am\/pm|a\/p/g, '');
  const seconds = /s/.test(plain + counted);
  if (/[dy]/.test(plain) || (/m/.test(plain) && !/[hs]/.test(plain) && !counted)) return { kind: /[hs]/.test(plain) ? 'datetime' : 'date', elapsed: false, seconds };
  if (/[hs]/.test(plain) || counted) return { kind: 'time', elapsed: counted ? counted[0] : false, seconds };
  return null;
}
const DAY = 86400000, LAST = 2958465;          // the last day Excel shows: 9999-12-31
const two = x => String(x).padStart(2, '0');
const ymd = ms => { const d = new Date(ms); return `${String(d.getUTCFullYear()).padStart(4, '0')}-${two(d.getUTCMonth() + 1)}-${two(d.getUTCDate())}`; };
// The text of a cell's number n as its format shows it, or null where it stays as written (a negative number, one below
// 1 with a date only, anything not a finite number, a day past 9999). In the 1900 system (the default) 1 is 1900-01-01
// and 60 the 1900-02-29 that Excel shows although there was none; in the 1904 one 0 is 1904-01-01. The time is rounded to
// the second; a round up to 24:00 is the next day. Day 0 of the 1900 system is no day (Excel shows 1900-01-00): a time
// typed in a cell with a date and a time is written as the time alone, as openpyxl reads it.
export function serialDate(n, { date1904 = false, kind = 'date', elapsed = false, seconds = false } = {}) {
  if (typeof n !== 'number' || !Number.isFinite(n) || n < 0 || (kind === 'date' && n < 1)) return null;
  const all = Math.round(n * 86400), day = Math.floor(all / 86400), sec = all - day * 86400;
  const clock = (h, m, s) => `${two(h)}:${two(m)}${seconds ? ':' + two(s) : ''}`;
  if (kind === 'time') {
    if (elapsed === 'm') return `${two(Math.floor(all / 60))}${seconds ? ':' + two(all % 60) : ''}`;
    if (elapsed === 's') return two(all);
    if (elapsed) return clock(Math.floor(all / 3600), Math.floor(all % 3600 / 60), all % 60);
    return clock(Math.floor(sec / 3600), Math.floor(sec % 3600 / 60), sec % 60);
  }
  if (kind === 'datetime' && day === 0 && !date1904) return clock(Math.floor(sec / 3600), Math.floor(sec % 3600 / 60), sec % 60);
  if (day > LAST) return null;
  const date = date1904 ? ymd(Date.UTC(1904, 0, 1) + day * DAY) : day === 60 ? '1900-02-29' : ymd(Date.UTC(1899, 11, day > 60 ? 30 : 31) + day * DAY);
  return kind === 'datetime' ? `${date} ${clock(Math.floor(sec / 3600), Math.floor(sec % 3600 / 60), sec % 60)}` : date;
}
// The text of a string item (<si>, <is>): every <t> of it, not those of its phonetic reading (<rPh>, Japanese). Excel
// writes a character XML cannot hold (a carriage return, a control character) as _xHHHH_, and a typed "_x" as _x005F_x:
// each is read back once.
const RPH = new RegExp(`<((?:[\\w.-]+:)?)rPh(?=[\\s/>])${ATTRS}(?:\\/>|>[\\s\\S]*?<\\/\\1rPh\\s*>)`, 'g');
const unx = t => t.replace(/_x([0-9A-Fa-f]{4})_/g, (_, h) => String.fromCharCode(parseInt(h, 16)));
const runs = xml => unx(bodies(String(xml).replace(RPH, ''), 't').map(xmlDecode).join(''));
// What the style of each cell (its s, an index into cellXfs) shows: a date or time kind, or null for a number. A format
// of numFmts wins over the built-in one of the same id; a numFmt of a conditional format (dxfs) is not one of them.
function styleKinds(xml) {
  const fmts = new Map(tags(body(xml, 'numFmts'), 'numFmt').map(a => [Number(a.numFmtId), a.formatCode ?? '']));
  return tags(body(xml, 'cellXfs'), 'xf').map(a => { const id = Number(a.numFmtId || 0); return fmts.has(id) ? formatKind(fmts.get(id)) : builtIn(id); });
}
const colOf = r => { const m = /^[A-Za-z]+/.exec(r || ''); return m ? [...m[0].toUpperCase()].reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0) - 1 : -1; };

// The sheets in the order of the workbook, found through its relationships: '## Sheet: <name>', ' (hidden)' when it is
// hidden, then its rows, the cells of each separated by tabs. A cell stands where its r puts it (one without r after the
// one before), a gap stays an empty column, empty cells at the end of a row are dropped, and an empty row too.
export function xlsxText(parts) {
  const pk = reader(parts), bookName = mainPart(pk, 'xl/workbook.xml'), book = pk.get(bookName), rels = relsOf(pk, bookName);
  const pr = tags(book, 'workbookPr')[0] || {}, date1904 = /^(1|true)$/i.test(pr.date1904 || '');
  const dir = bookName.slice(0, bookName.lastIndexOf('/') + 1);
  const partOf = (type, usual) => { const r = typed(rels, type); return r && pk.key(r.target) ? r.target : dir + usual; };
  const shared = bodies(pk.get(partOf('sharedStrings', 'sharedStrings.xml')), 'si').map(runs);
  const kinds = styleKinds(pk.get(partOf('styles', 'styles.xml')));
  const value = c => {
    const t = c.attrs.t || 'n', v = xmlDecode(body(c.body, 'v'));
    if (t === 's') return /^\d+$/.test(v) ? shared[+v] ?? '' : '';
    if (t === 'inlineStr') return runs(body(c.body, 'is'));
    if (t === 'b') return v === '' ? '' : /^(1|true)$/i.test(v) ? 'TRUE' : 'FALSE';
    // openpyxl and pandas write a formula without the value it gives (Excel works that out when it saves the file): it
    // reads as its formula, so that a total is not an empty cell.
    if (v === '') { const f = xmlDecode(body(c.body, 'f')); return f ? '=' + f : ''; }
    if (t === 'str' || t === 'e' || t === 'd') return v;
    const kind = kinds[Number(c.attrs.s || 0)];
    return (kind && serialDate(Number(v), { date1904, ...kind })) ?? v;
  };
  const out = [];
  for (const sh of tags(book, 'sheet')) {
    const rel = rels.get(rid(sh));
    if (!rel) continue;                       // a sheet the workbook's relationships do not name is not in the file
    const rows = [];
    for (const row of bodies(pk.get(rel.target), 'row')) {
      const cells = [];
      let at = -1;
      for (const c of els(row, 'c')) { const col = colOf(c.attrs.r); at = col >= 0 ? col : at + 1; cells[at] = value(c); }
      while (cells.length && !cells[cells.length - 1]) cells.pop();
      if (cells.length) rows.push(Array.from(cells, x => x || '').join('\t'));
    }
    out.push(`## Sheet: ${sh.name || ''}${/^(hidden|veryHidden)$/i.test(sh.state || '') ? ' (hidden)' : ''}\n${rows.join('\n')}`);
  }
  return out.join('\n\n');
}

/* ================= PowerPoint and OpenDocument ================= */

// The text of slide shapes and of OpenDocument: a paragraph a line, a tab, a line break (PowerPoint writes
// <a:br><a:rPr/></a:br>), and every other tag left out.
const xmlText = s => xmlDecode(String(s).replace(/<a:tab\/>|<text:tab\/>/g, '\t').replace(/<a:br\b[^>]*>|<text:line-break\/>/g, '\n')
  .replace(/<\/a:p>|<\/text:p>|<\/text:h>|<text:p[^>]*\/>/g, '\n').replace(/<[^>]+>/g, '')).replace(/\n{3,}/g, '\n\n').trim();
const num = n => +(n.match(/(\d+)\.xml$/i) || [0, 0])[1];
// The slides in the order of the presentation (its p:sldIdLst, through its relationships), then any slide file it does
// not name, by its number: '## Slide <i>', ' (hidden)' for one that is not shown, its text, and its notes (the body
// placeholder of its notes slide; the slide image and slide number placeholders say nothing).
export function pptxText(parts) {
  const pk = reader(parts), deck = mainPart(pk, 'ppt/presentation.xml'), rels = relsOf(pk, deck);
  const order = [], seen = new Set();
  const take = name => { const k = pk.key(name); if (k && !seen.has(k)) { seen.add(k); order.push(k); } };
  for (const a of tags(pk.get(deck), 'sldId')) { const r = rels.get(rid(a)); if (r) take(r.target); }
  pk.names().filter(n => /^ppt\/slides\/slide\d+\.xml$/i.test(n)).sort((a, b) => num(a) - num(b)).forEach(take);
  return order.map((name, i) => {
    const xml = pk.get(name), root = tags(xml, 'sld')[0] || {}, hidden = /^(0|false)$/i.test(root.show || '');
    const notesRel = typed(relsOf(pk, name), 'notesSlide');
    const notes = notesRel ? bodies(pk.get(notesRel.target), 'sp').filter(sp => tags(sp, 'ph').some(a => a.type === 'body')).map(xmlText).filter(Boolean).join('\n') : '';
    return `## Slide ${i + 1}${hidden ? ' (hidden)' : ''}\n${xmlText(xml)}${notes ? `\nNotes: ${notes}` : ''}`;
  }).join('\n\n');
}

/* ================= Word ================= */

const CHANGES = 'This document has tracked changes, marked [inserted: …] and [deleted: …].';
const TOKEN = /<(\/?)(?:[\w.-]+:)?([\w.-]+)((?:[^>"']|"[^"]*"|'[^']*')*?)(\/?)>|<!--[\s\S]*?-->|<\?[\s\S]*?\?>|<!\[CDATA\[[\s\S]*?\]\]>|([^<]+)/g;
// A part of a Word file (the document, a footnote) in its order: the end of a paragraph a line end, a tab a tab, a line
// break a line end. In a table the paragraphs of a cell are joined by a space, the cells by a tab and the rows by a line
// end. Field codes (instrText) are left out, but not what the field shows; the second copy Word writes of a text box for
// older programs (mc:Fallback) too. Tracked changes are marked: what was inserted '[inserted: …]', what was deleted
// '[deleted: …]' (moved text as deleted where it was and inserted where it went). A reference to a footnote or an
// endnote leaves the mark note(kind, id) gives where it stands. Gives { text, marked }: marked, a change was marked.
function wordText(xml, note = () => '') {
  const root = { k: 'root', text: '' }, stack = [root];
  let mode = null, skip = 0, tabs = 0, marked = false;
  const top = () => stack[stack.length - 1];
  const put = (f, s) => { if ('text' in f) f.text += s; };
  const para = (f, s) => { if (f.k === 'tc') f.paras.push(s); else put(f, s + '\n'); };
  const closeTop = () => {
    const f = stack.pop(), to = top();
    if (f.k === 'p') para(to, f.text);
    else if (f.k === 'ins' || f.k === 'del') { const t = f.text.replace(/\n+$/, ''); if (t) { marked = true; put(to, `[${f.k === 'ins' ? 'inserted' : 'deleted'}: ${t}]`); } }
    else if (f.k === 'tc') { if (to.k === 'tr') to.cells.push(f.paras.filter(Boolean).join(' ').replace(/[\t\n]+/g, ' ')); }
    else if (f.k === 'tr') { if (to.k === 'tbl') to.rows.push(f.cells); }
    else if (f.k === 'tbl') { if (to.k === 'tc') to.paras.push(f.rows.map(r => r.join(' ')).join(' ')); else put(to, f.rows.map(r => r.join('\t')).join('\n') + '\n'); }
  };
  // An end tag closes what is still open inside its element too; one with nothing to close is left alone.
  const closeTo = k => { if (stack.some((f, i) => i > 0 && f.k === k)) { while (top().k !== k) closeTop(); closeTop(); } };
  const KIND = new Map([['p', 'p'], ['tbl', 'tbl'], ['tr', 'tr'], ['tc', 'tc'], ['ins', 'ins'], ['moveTo', 'ins'], ['del', 'del'], ['moveFrom', 'del']]);
  for (const m of String(xml).matchAll(TOKEN)) {
    const [, end, name, at, shut, chars] = m;
    if (chars !== undefined) { if (mode === 'keep' && !skip) put(top(), xmlDecode(chars)); continue; }
    if (name === undefined) continue;                     // a comment, the XML declaration, CDATA
    if (name === 'Fallback') { if (!shut) skip += end ? -1 : 1; if (skip < 0) skip = 0; continue; }
    if (skip) continue;
    if (name === 't' || name === 'delText') { mode = end || shut ? null : 'keep'; continue; }
    if (name === 'instrText' || name === 'delInstrText') { mode = end || shut ? null : 'drop'; continue; }
    if (name === 'tabs') { if (!shut) tabs += end ? -1 : 1; continue; }
    if (end) { if (KIND.has(name)) closeTo(KIND.get(name)); continue; }
    if ((name === 'tab' || name === 'ptab') && !tabs) put(top(), '\t');
    else if (name === 'br' || name === 'cr') put(top(), '\n');
    else if (name === 'footnoteReference' || name === 'endnoteReference') put(top(), note(name.slice(0, -9), attrs('<x ' + at + '>').id || ''));
    else if (KIND.has(name)) {
      const k = KIND.get(name), f = k === 'tbl' ? { k, rows: [] } : k === 'tr' ? { k, cells: [] } : k === 'tc' ? { k, paras: [] } : { k, text: '' };
      stack.push(f);
      if (shut) closeTop();                               // <w:p/> is an empty paragraph; <w:ins/> in a w:rPr marks nothing
    }
  }
  while (stack.length > 1) closeTop();
  return { text: root.text.replace(/\n{3,}/g, '\n\n').trim(), marked };
}
// The text of the document, then its footnotes and its endnotes ('## Footnotes', a line '1. …' each), numbered in the
// order the text names them, the number in the text where each stands ('[footnote 1]'); one the text does not name
// follows the others. The separators Word writes among them say nothing. A document with tracked changes, in its text or
// in its notes, starts with a line that says so.
export function docxText(parts) {
  const pk = reader(parts), name = mainPart(pk, 'word/document.xml'), rels = relsOf(pk, name), dir = name.slice(0, name.lastIndexOf('/') + 1);
  const named = { footnote: new Map(), endnote: new Map() };
  const number = (kind, id) => { const m = named[kind]; if (!m.has(id)) m.set(id, m.size + 1); return m.get(id); };
  const main = wordText(pk.get(name), (kind, id) => `[${kind} ${number(kind, id)}]`);
  let marked = main.marked;
  const out = [main.text];
  for (const kind of ['footnote', 'endnote']) {
    const r = typed(rels, kind + 's'), part = r && pk.key(r.target) ? r.target : dir + kind + 's.xml', lines = [];
    for (const n of els(pk.get(part), kind)) {
      if (/separator|continuationNotice/i.test(n.attrs.type || '')) continue;
      const t = wordText(n.body), text = t.text.split('\n').map(l => l.trim()).filter(Boolean).join(' ');
      if (!text) continue;
      marked = marked || t.marked;
      lines.push([number(kind, n.attrs.id || ''), text]);
    }
    if (!lines.length) continue;
    lines.sort((a, b) => a[0] - b[0]);
    out.push(`## ${kind === 'footnote' ? 'Footnotes' : 'Endnotes'}\n${lines.map(([i, t]) => `${i}. ${t}`).join('\n')}`);
  }
  const text = out.filter(Boolean).join('\n\n');
  return marked ? `${CHANGES}\n${text}` : text;
}

/* ================= all of them ================= */

// The text of an Office file of the kind ext names, from its parts (a Map from part name to its text); null for a kind
// that is not read here (ui/attachments.js lists any other zip with the text files in it).
export function readOffice(ext, parts) {
  if (/^(docx|docm|dotx)$/.test(ext)) return docxText(parts);
  if (/^(pptx|pptm)$/.test(ext)) return pptxText(parts);
  if (/^(xlsx|xlsm)$/.test(ext)) return xlsxText(parts);
  if (/^od[tsp]$/.test(ext)) return xmlText(reader(parts).get('content.xml'));
  return null;
}
