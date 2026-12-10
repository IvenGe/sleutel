// The export files of other password managers, read in the browser, how their items compare with the ones Sleutel
// keeps, and the files Sleutel writes for them. Pure: it does not touch the page. A zip is opened with the JSZip it is
// given and KeePass XML with the DOMParser it is given, so that the unit tests run the same code
// (test/unit/vault-formats.test.js). The format is told by what a file holds, never by its name: names are translated,
// and two kinds of export can share one.

export const MAX_BYTES = 20 * 1024 * 1024;              // the largest file the import reads
// Where a file can come from: the 'From' of the import, and the name of the format that a file turns out to be.
export const SOURCES = [['bitwarden', 'Bitwarden'], ['1password', '1Password'], ['keepassxc', 'KeePassXC'], ['keepass', 'KeePass 2'],
  ['chrome', 'Chrome or Edge'], ['firefox', 'Firefox'], ['apple', 'Safari or Apple Passwords'], ['lastpass', 'LastPass'],
  ['proton', 'Proton Pass'], ['dashlane', 'Dashlane'], ['other', 'Another CSV']];
// What Sleutel keeps of an item. An item left out carries its reason: card, identity, bank account, ID document, SSH key,
// Wi-Fi network, alias, document, no password, deleted, empty, damaged row or other (the summary of the import counts them).
const FIELDS = ['name', 'url', 'user', 'pass', 'note', 'totp', 'env'];
// Files that are not exports, or that cannot be read without a key: what to do instead.
const NO = {
  empty: 'This file is empty.',
  bitwardenLocked: 'This is an encrypted export. Export again as unencrypted .json or .csv, then delete that file after importing.',
  kdbx: 'This is a KeePass database file. In KeePass or KeePassXC, export it as CSV or XML first.',
  kdb: 'This is a KeePass 1 database file. In KeePass 1.x choose File › Export › CSV File…, or open it in KeePassXC (Database › Import…) and export XML from there.',
  database: 'This is a database file, not an export. Export your passwords as CSV and import that file.',
  protonLocked: 'This Proton Pass export is encrypted with your passphrase. In Proton Pass, export again as ZIP or CSV, then delete that file after importing.',
  dash: "This is Dashlane's encrypted backup (.dash). In Dashlane choose Settings › Export data › Export to CSV, then import the .zip.",
  keepassHtml: "This is KeePassXC's printable HTML page. In KeePassXC choose Database › Export › XML File… (or CSV File…) and import that file instead.",
  onePasswordVault: 'This is a file from a 1Password vault, not an export. In 1Password choose File › Export (or … › Export) and pick 1PUX or CSV.',
  lastpassLocked: "This is LastPass's encrypted export. In LastPass choose Export vault items › Export data for use anywhere, then import that .csv.",
  lastpassFormFill: "This is LastPass's form fill export, which holds no passwords. In LastPass choose Export vault items › Export data for use anywhere.",
  zip: 'Sleutel does not know this .zip.',
  zipBroken: 'This .zip is damaged, so Sleutel cannot open it.',
  zipTool: 'This .zip cannot be opened here: the zip tool did not load. Check the connection and try again.',
  json: 'Sleutel does not know this JSON file.',
  jsonBroken: 'This file is damaged: it is not complete JSON.',
  xml: 'Sleutel does not know this XML file. It reads the XML that KeePass and KeePassXC export.',
  xmlBroken: 'This XML file is damaged, so Sleutel cannot read it.',
  html: 'Sleutel does not know this page. Import the export file of your password manager instead.',
};

/* ---------------- small helpers ---------------- */

const str = v => typeof v === 'string' ? v : typeof v === 'number' ? String(v) : '';
const trim = v => str(v).trim();
const list = v => Array.isArray(v) ? v : [];
const obj = v => v && typeof v === 'object' && !Array.isArray(v) ? v : {};
const starts = (b, bytes) => bytes.every((x, i) => b[i] === x);
// A column name as the import compares it: trimmed, in lower case, without a zero-width space or a byte order mark.
const norm = s => str(s).replace(/[​﻿]/g, '').trim().toLowerCase();
// A URL without a scheme that looks like a host (example.com) gets https://. A scheme is a word and a colon that is not
// followed by a digit (example.com:8080 is a host with a port).
const SCHEME = /^[a-z][a-z0-9+.-]*:(?!\d)/i;
function webAddress(v) {
  const u = trim(v);
  if (!u || SCHEME.test(u) || /\s/.test(u)) return u;
  return /^[a-z0-9-]+(\.[a-z0-9-]+)+(:\d+)?([/?#]|$)/i.test(u) ? 'https://' + u : u;
}
export const hostOf = url => { try { return new URL(webAddress(url)).hostname.toLowerCase(); } catch { return ''; } };
// The text of a file: UTF-16 when it starts with that byte order mark, else UTF-8 (one mark dropped). A file that is
// not UTF-8 is read as Windows text, as a spreadsheet saves "CSV" that way, and the result says so (ansi).
function decode(bytes) {
  if (starts(bytes, [0xFF, 0xFE])) return { text: new TextDecoder('utf-16le').decode(bytes.subarray(2)) };
  if (starts(bytes, [0xFE, 0xFF])) return { text: new TextDecoder('utf-16be').decode(bytes.subarray(2)) };
  const body = starts(bytes, [0xEF, 0xBB, 0xBF]) ? bytes.subarray(3) : bytes;
  try { return { text: new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(body) }; }
  catch { return { text: new TextDecoder('windows-1252').decode(body), ansi: true }; }
}
export const isZip = bytes => starts(bytes, [0x50, 0x4B, 0x03, 0x04]) || starts(bytes, [0x50, 0x4B, 0x05, 0x06]);

/* ---------------- CSV ---------------- */

// The rows of a CSV file (RFC 4180): a quoted field may hold the separator, "" for a quote, and line breaks; rows end in
// CRLF, LF, CR or CR CR LF, and a line break inside a value becomes LF. A quote inside a field that was not quoted is
// kept as it is, as broken exports have them. keepass: KeePass's escapes inside quotes instead of "" (\" \\ \r \n).
export function readCsv(text, sep = ',', keepass = false) {
  const rows = [];
  let row = [], f = '', q = false, quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (keepass && c === '\\' && i + 1 < text.length) { const n = text[++i]; f += n === 'r' ? '\r' : n === 'n' ? '\n' : n; }
      else if (c === '"' && !keepass && text[i + 1] === '"') { f += '"'; i++; }
      else if (c === '"') q = false;
      else if (c === '\r') { f += '\n'; if (text[i + 1] === '\n') i++; }
      else f += c;
      continue;
    }
    if (c === '"' && f === '' && !quoted) { q = quoted = true; continue; }
    if (c === sep) { row.push(f); f = ''; quoted = false; continue; }
    if (c === '\n' || c === '\r') {
      row.push(f); rows.push(row); row = []; f = ''; quoted = false;
      if (c === '\r' && text[i + 1] === '\r' && text[i + 2] === '\n') i += 2;
      else if (c === '\r' && text[i + 1] === '\n') i++;
      continue;
    }
    f += c;
  }
  if (f !== '' || row.length || quoted) { row.push(f); rows.push(row); }
  return rows.map(r => r.map(v => v.replace(/\r\n?/g, '\n')));
}
// The rows under the first one as objects by column name. A row with another number of fields than the header is
// damaged (null); an empty row is no item and is left out.
function records(rows) {
  const names = (rows[0] || []).map(norm), out = [];
  for (const r of rows.slice(1)) {
    if (r.every(v => !v.trim())) continue;
    if (r.length < names.length || r.slice(names.length).some(v => v.trim())) { out.push(null); continue; }
    const o = {};
    names.forEach((n, i) => { if (n && !(n in o)) o[n] = r[i]; });
    out.push(o);
  }
  return { names, rows: out };
}
// Separators of "another CSV": a comma, or what a spreadsheet writes instead (a semicolon or a tab), whichever the
// first line holds most often outside quotes.
function sepOf(text) {
  const n = { ',': 0, ';': 0, '\t': 0 };
  let q = false;
  for (const c of text) { if (c === '"') q = !q; else if (!q && (c === '\n' || c === '\r')) break; else if (!q && c in n) n[c]++; }
  return Object.keys(n).sort((a, b) => n[b] - n[a])[0];
}
const cell = (v, always = /[",\r\n]|^\s|\s$/) => always.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v;

/* ---------------- what a reading gives ---------------- */

// A reading: where the file comes from (a SOURCES id), its format, the items to import as core/passwords.js keeps
// them (kind and the text fields that have a value), what was left out as { name, reason }, and what is said once
// (said: attachments, passkeys, unreadable values, deletedUnknown, ansi, notSecret). Another CSV adds its columns, the
// mapping and whether a column holds a name, website, user name or password (mapped).
const reading = (source, format) => ({ source, format, items: [], skipped: [], said: {} });
const skip = (r, name, reason) => { r.skipped.push({ name: trim(name), reason }); };
const tell = (r, what, n = 1) => { if (n > 0) r.said[what] = (r.said[what] || 0) + n; };
const damaged = r => skip(r, '', 'damaged row');
const refuse = (text, source = '') => ({ refused: text, source });
// More readings as one: the items and the left-out ones of all, the format of the first.
export function together(readings) {
  const done = readings.filter(x => x && !x.refused);
  if (!done.length) return readings.find(x => x && x.refused) || reading('other', 'none');
  const r = reading(done[0].source, done[0].format);
  for (const x of done) { r.items.push(...x.items); r.skipped.push(...x.skipped); for (const [k, n] of Object.entries(x.said)) tell(r, k, n); }
  if (done[0].columns) Object.assign(r, { columns: done[0].columns, mapping: done[0].mapping, mapped: done[0].mapped });
  return r;
}
const joinNote = (note, lines) => [str(note).replace(/\r\n?/g, '\n').trim(), lines.filter(Boolean).join('\n')].filter(Boolean).join('\n\n');
// An item of the file, kept as Sleutel keeps one. kind 'auto' is for a format without types: a login when it has a
// user, password, website or one-time code, else a note when it has text; an item with only a name is left out as
// empty. More websites and fields of the item go into its note as 'Name: value' lines. marks: Sleutel's own fields of
// its Bitwarden export (sleutel:kind, sleutel:env and sleutel:key), which make the item a sandbox secret or a key again.
// A secret only with a name and a value that a sandbox takes (as the runner checks them): else it stays a login.
const SECRET_NAME = /^[A-Za-z_][A-Za-z0-9_]{0,63}$/, SECRET_MAX = 8000;
const fitsSandbox = v => SECRET_NAME.test(v.name) && v.pass.length <= SECRET_MAX && !v.pass.includes('\0');
function add(r, kind, f, lines = [], marks = {}) {
  const v = { name: trim(f.name), url: webAddress(f.url), user: trim(f.user), pass: str(f.pass), note: joinNote(f.note, lines), totp: trim(f.totp), env: '' };
  const login = !!(v.user || v.pass || v.url || v.totp), secret = marks.kind === 'secret' && !!v.name && !!v.pass;
  if (secret && !fitsSandbox(v)) tell(r, 'notSecret');
  if (secret && fitsSandbox(v)) { kind = 'secret'; v.env = trim(marks.env); v.url = v.user = v.totp = ''; }
  else if (kind === 'auto') kind = login ? 'login' : v.note ? 'note' : '';
  else if (kind === 'login' && !login && !v.note) kind = '';
  else if (kind === 'note' && !v.note) kind = '';
  if (!kind) { if (v.name) skip(r, v.name, 'empty'); return null; }
  const x = { kind };
  for (const k of FIELDS) if (v[k]) x[k] = v[k];
  if (!x.name && x.url) x.name = hostOf(x.url) || x.url;
  if (marks.key && kind === 'login') x.key = trim(marks.key);
  r.items.push(x);
  return x;
}
// Sleutel's own fields (12 of the export below) among the custom fields of an item: kept aside, not in the note.
const MARK = /^sleutel:(kind|env|key)$/;

/* ---------------- reading a file ---------------- */

// Reads an export: bytes is the file, JSZip and DOMParser what opens a zip and XML, as: 'other' to read a CSV as
// another CSV whatever its header says, mapping: the columns of another CSV ({ name: index, url, … }, -1 for none).
// Gives a reading, or { refused: what to do instead }.
export async function readExport(bytes, { JSZip, DOMParser, as = '', mapping = null } = {}) {
  if (!bytes || !bytes.length) return refuse(NO.empty);
  if (starts(bytes, [0x03, 0xD9, 0xA2, 0x9A])) {
    if (bytes[4] === 0x65) return refuse(NO.kdb, 'keepass');
    if (bytes[4] === 0x66 || bytes[4] === 0x67) return refuse(NO.kdbx, 'keepass');
  }
  if (starts(bytes, [...'SQLite format 3'].map(c => c.charCodeAt(0)).concat(0))) return refuse(NO.database);
  if (isZip(bytes)) return fromZip(bytes, JSZip);
  const { text, ansi } = decode(bytes), r = fromText(text, { DOMParser, as, mapping });
  if (ansi && !r.refused) tell(r, 'ansi');
  return r;
}
function fromText(text, opts) {
  const head = text.slice(0, 4096).trimStart();
  if (!head) return refuse(NO.empty);
  if (head.startsWith('-----BEGIN PGP MESSAGE-----')) return refuse(NO.protonLocked, 'proton');
  if (/^-{5,} Dashlane Secured Export/.test(head)) return refuse(NO.dash, 'dashlane');
  if (/^<\?xml|^<KeePassFile/i.test(head)) return fromXml(text, opts.DOMParser);
  if (/^<!doctype html|^<html/i.test(head)) return fromHtml(text);
  if (/^(var profile=|ld\(|loadFolders\()/.test(head)) return refuse(NO.onePasswordVault, '1password');
  if (head[0] === '{' || head[0] === '[') {
    let doc;
    try { doc = JSON.parse(text); } catch { return text.includes(PIF) ? onePif(text) : refuse(NO.jsonBroken); }
    return fromJson(doc);
  }
  if (/^![A-Za-z0-9+/=]{24}\|/.test(head) || head.startsWith('LPB64')) return refuse(NO.lastpassLocked, 'lastpass');
  return fromCsv(text, opts);
}
function fromJson(doc) {
  const d = obj(doc);
  if (d.vaults && typeof d.vaults === 'object') return proton(d);
  if (d.encrypted === true) return refuse(NO.bitwardenLocked, 'bitwarden');
  if (Array.isArray(d.items)) return bitwardenJson(d, reading('bitwarden', 'bitwarden-json'));
  if (Array.isArray(d.accounts)) return onePux(d, reading('1password', '1password-1pux'));
  if (Array.isArray(d.AUTHENTIFIANT)) return dashlaneJson(d);
  return refuse(NO.json);
}

/* ---- zip: 1Password .1pux, Proton Pass, Bitwarden with attachments, Dashlane, Safari ---- */

const DASHLANE_FILES = ['credentials.csv', 'securenotes.csv', 'payments.csv', 'ids.csv', 'personalinfo.csv'];
async function fromZip(bytes, JSZip) {
  if (!JSZip) return refuse(NO.zipTool);
  let zip;
  try { zip = await JSZip.loadAsync(bytes); } catch { return refuse(NO.zipBroken); }
  // Entries by name, never by place: folders, names that start with a dot and what a Mac adds are no files.
  const names = Object.keys(zip.files).filter(n => !zip.files[n].dir && !/(^|\/)\./.test(n) && !n.startsWith('__MACOSX/'));
  const text = async n => decode(await zip.file(n).async('uint8array')).text;
  const json = async n => { try { return JSON.parse(await text(n)); } catch { return null; } };
  const base = n => n.split('/').pop().toLowerCase(), depth = n => n.split('/').length - 1;
  if (names.includes('export.data')) {
    const doc = await json('export.data');
    if (!doc) return refuse(NO.zipBroken);
    const r = onePux(doc, reading('1password', '1password-1pux'));
    tell(r, 'attachments', names.filter(n => n.startsWith('files/') && n.includes('__')).length);
    return r;
  }
  if (names.includes('Proton Pass/data.pgp')) return refuse(NO.protonLocked, 'proton');
  if (names.includes('Proton Pass/data.json')) {
    const doc = await json('Proton Pass/data.json');
    if (!doc) return refuse(NO.zipBroken);
    const r = proton(obj(doc), 'proton-zip');
    tell(r, 'attachments', names.filter(n => n.startsWith('Proton Pass/files/')).length);
    return r;
  }
  if (names.includes('data.json')) {
    const doc = await json('data.json');
    if (!doc) return refuse(NO.zipBroken);
    const r = fromJson(doc);
    if (r.format === 'bitwarden-json') { r.format = 'bitwarden-zip'; tell(r, 'attachments', names.filter(n => n.startsWith('attachments/')).length); }
    return r;
  }
  const dash = names.filter(n => depth(n) <= 1 && DASHLANE_FILES.includes(base(n)));
  if (dash.length) {
    const r = reading('dashlane', 'dashlane-zip');
    for (const n of dash) dashlaneFile(base(n), records(readCsv(await text(n))), r);
    return r;
  }
  const csvs = names.filter(n => /\.csv$/i.test(n));
  if (!csvs.length) return refuse(NO.zip);
  const parts = [];
  for (const n of csvs) parts.push(fromCsv(await text(n), {}));
  const r = together(parts);
  // Safari's zip holds the cards in a file of their own: they are counted as left out.
  const cards = names.find(n => base(n) === 'paymentcards.json');
  if (cards && !r.refused) {
    for (const c of list(obj(await json(cards)).payment_cards)) skip(r, obj(c).card_name || obj(c).cardholder_name, 'card');
    r.format = 'safari-zip';
  }
  return r;
}

/* ---- HTML: a LastPass export saved as a page; KeePassXC's printable page is refused ---- */

const unescapeHtml = t => t.replace(/&(#x?[0-9a-f]+|amp|lt|gt|quot|apos|#39);/gi, (m, e) => {
  const k = e.toLowerCase();
  if (k[0] === '#') return String.fromCodePoint(k[1] === 'x' ? parseInt(k.slice(2), 16) : parseInt(k.slice(1), 10));
  return { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" }[k];
});
function fromHtml(text) {
  const pre = /<pre[^>]*>([\s\S]*?)<\/pre>/i.exec(text), inside = pre ? unescapeHtml(pre[1].replace(/<[^>]+>/g, '')).replace(/^\s+/, '') : '';
  if (inside && isLastPass(records(readCsv(inside.split(/\r?\n/)[0])).names)) {
    const r = lastPass(records(readCsv(inside)));
    r.format = 'lastpass-html';
    return r;
  }
  return /keepassxc/i.test(text) || /<caption/i.test(text) ? refuse(NO.keepassHtml, 'keepassxc') : refuse(NO.html);
}

/* ---- CSV, by its header ---- */

const has = (names, ...want) => want.every(w => names.includes(w));
const isLastPass = n => has(n, 'url', 'username', 'password', 'extra', 'name', 'grouping', 'fav');
const KNOWN_CSV = [
  [n => n[0] === 'folder' && has(n, 'favorite', 'type', 'name', 'notes', 'fields', 'reprompt'), (t, rec) => bitwardenCsv(rec())],
  [n => n[0] === 'collections' && has(n, 'type', 'name', 'notes', 'fields', 'reprompt'), (t, rec) => bitwardenCsv(rec())],
  [n => has(n, 'title', 'url', 'username', 'password', 'otpauth', 'favorite', 'archived'), (t, rec) => plainCsv(rec(), '1password', '1password-csv',
    o => ({ name: o.title, url: o.url, user: o.username, pass: o.password, note: o.notes, totp: o.otpauth }))],
  [n => n[0] === 'uuid' && n[1] === 'title', (t, rec) => onePassword7(rec())],
  [n => n[0] === 'group' && has(n, 'title', 'username', 'password', 'url', 'notes'), (t, rec) => keePassXcCsv(rec())],
  [(n, line) => line.trimStart()[0] === '"' && has(n, 'account', 'login name'), t => keePassCsv(records(readCsv(t, ',', true)))],
  [n => (n.length === 4 || n.length === 5) && has(n, 'name', 'url', 'username', 'password') && (n.length === 4 || n.includes('note')), (t, rec) => chrome(rec())],
  [n => has(n, 'username', 'password') && (n.includes('url') || n.includes('hostname')) && (n.includes('httprealm') || n.includes('guid')), (t, rec) => firefox(rec())],
  [n => has(n, 'title', 'username', 'password') && (n.includes('url')) && n.every(x => ['title', 'url', 'username', 'password', 'notes', 'otpauth'].includes(x)),
    (t, rec) => apple(rec())],
  [n => has(n, 'profilename', 'profilelanguage'), () => refuse(NO.lastpassFormFill, 'lastpass')],
  [isLastPass, (t, rec) => lastPass(rec())],
  [n => n[0] === 'type' && n[1] === 'name' && n[2] === 'url' && has(n, 'createtime', 'modifytime'), (t, rec) => protonCsv(rec())],
  [n => !!dashlaneKind(n), (t, rec) => { const r = reading('dashlane', 'dashlane-csv'), x = rec(); dashlaneFile(dashlaneKind(x.names), x, r); return r; }],
];
// A CSV whose columns are those of Sleutel's items, one to one: each row a login.
function plainCsv({ rows }, source, format, fields) {
  const r = reading(source, format);
  for (const o of rows) { if (o) add(r, 'login', fields(o)); else damaged(r); }
  return r;
}
function fromCsv(text, { as = '', mapping = null } = {}) {
  const line = text.replace(/^﻿/, '').split(/\r\n|\r|\n/, 1)[0], names = (readCsv(line)[0] || []).map(norm);
  const rec = () => records(readCsv(text));
  if (as !== 'other') for (const [is, read] of KNOWN_CSV) if (is(names, line)) return read(text, rec);
  return otherCsv(text, mapping);
}

/* ---- Bitwarden ---- */

const BITWARDEN_SKIP = { 3: 'card', 4: 'identity', 5: 'SSH key', 6: 'bank account', 7: 'ID document', 8: 'ID document' };
function bitwardenJson(doc, r) {
  for (const x of list(doc.items).map(obj)) {
    const type = Number(x.type);
    if (x.deletedDate) { skip(r, x.name, 'deleted'); continue; }
    if (type !== 1 && type !== 2) { skip(r, x.name, BITWARDEN_SKIP[type] || 'other'); continue; }
    const login = obj(x.login), uris = list(login.uris).map(u => trim(obj(u).uri)).filter(Boolean), marks = {}, lines = uris.slice(1).map(u => 'Website: ' + u);
    for (const f of list(x.fields).map(obj)) {
      const k = trim(f.name), v = str(f.value);
      if (MARK.test(k)) marks[k.slice(8)] = v;
      else if (Number(f.type) !== 3 && (k || v)) lines.push(`${k}: ${v}`);          // a linked field holds no value of its own
    }
    tell(r, 'passkeys', list(login.fido2Credentials).length);
    add(r, type === 2 ? 'note' : 'login', { name: x.name, url: uris[0], user: login.username, pass: login.password, note: x.notes, totp: login.totp }, lines, marks);
  }
  return r;
}
function bitwardenCsv({ rows }) {
  const r = reading('bitwarden', 'bitwarden-csv');
  for (const o of rows) {
    if (!o) { damaged(r); continue; }
    // A row that holds only a folder or a collection is no item (Bitwarden's help shows such rows).
    if (Object.entries(o).every(([k, v]) => k === 'folder' || k === 'collections' || k === 'type' || k === 'reprompt' || k === 'favorite' || !trim(v))) continue;
    const uris = (readCsv(str(o.login_uri))[0] || []).map(trim).filter(Boolean), marks = {}, lines = uris.slice(1).map(u => 'Website: ' + u);
    for (const line of str(o.fields).split('\n')) {
      if (!line.trim()) continue;
      const at = line.indexOf(': '), k = at < 0 ? line.trim() : line.slice(0, at).trim();
      if (MARK.test(k)) marks[k.slice(8)] = at < 0 ? '' : line.slice(at + 2); else lines.push(line);
    }
    add(r, norm(o.type) === 'note' ? 'note' : 'login', { name: o.name, url: uris[0], user: o.login_username ?? o.username, pass: o.login_password ?? o.password,
      note: o.notes, totp: o.login_totp ?? o.totp }, lines, marks);
  }
  return r;
}

/* ---- 1Password ---- */

const ONEPASSWORD_SKIP = { '002': 'card', '004': 'identity', '101': 'bank account', '103': 'ID document', '104': 'ID document', '106': 'ID document',
  '108': 'ID document', '109': 'Wi-Fi network', '114': 'SSH key', '006': 'document' };
// A field of a section as a line of the note, when its value is plain text or a number; a one-time code is the TOTP.
function sectionLines(sections, totp) {
  const lines = [];
  for (const s of list(sections).map(obj)) for (const f of list(s.fields).map(obj)) {
    const v = obj(f.value), [kind] = Object.keys(v), value = v[kind];
    if (kind === 'totp') { if (!totp.value && trim(value)) totp.value = trim(value); continue; }
    if ((typeof value === 'string' && value.trim()) || typeof value === 'number') lines.push(`${trim(f.title) || trim(f.id)}: ${value}`);
  }
  return lines;
}
function onePux(doc, r) {
  for (const account of list(doc.accounts).map(obj)) for (const vault of list(account.vaults).map(obj)) for (const x of list(vault.items).map(obj)) {
    const ov = obj(x.overview), d = obj(x.details), cat = str(x.categoryUuid);
    if (x.state === 'trashed' || x.trashed === true) { skip(r, ov.title, 'deleted'); continue; }
    if (!['001', '003', '005'].includes(cat)) { skip(r, ov.title, ONEPASSWORD_SKIP[cat] || 'other'); continue; }
    const fields = list(d.loginFields).map(obj), by = k => (fields.find(f => f.designation === k) || {}).value;
    const urls = [trim(ov.url), ...list(ov.urls).map(u => trim(obj(u).url))].filter((u, i, all) => u && all.indexOf(u) === i), totp = {};
    const lines = [...urls.slice(1).map(u => 'Website: ' + u), ...sectionLines(d.sections, totp)];
    add(r, cat === '003' ? 'note' : 'login', { name: ov.title, url: urls[0], user: by('username'), pass: cat === '005' ? d.password : by('password'),
      note: d.notesPlain, totp: totp.value }, lines);
  }
  return r;
}
// 1Password 7 for Windows: every field quoted, a column per field that some item has. A row with only card columns
// filled is a card.
function onePassword7({ rows }) {
  const r = reading('1password', '1password7-csv');
  for (const o of rows) {
    if (!o) { damaged(r); continue; }
    const card = Object.keys(o).some(k => /^\d+: /.test(k) && trim(o[k])), urls = str(o.urls).split(/\s+/).filter(u => u && u !== trim(o.url));
    if (card && !trim(o.username) && !trim(o.password) && !trim(o.url)) { skip(r, o.title, 'card'); continue; }
    add(r, 'auto', { name: o.title, url: o.url, user: o.username, pass: o.password, note: o.notes }, urls.map(u => 'Website: ' + u));
  }
  return r;
}
// 1Password 4 to 7 (.1pif): a JSON record per line, between lines of a fixed separator.
const PIF = '***5642bee8-a5ff-11dc-8314-0800200c9a66***';
function onePif(text) {
  const r = reading('1password', '1password-1pif');
  for (const line of text.split(/\r?\n/)) {
    if (!line.startsWith('{')) continue;
    let x;
    try { x = obj(JSON.parse(line)); } catch { damaged(r); continue; }
    const type = str(x.typeName), sc = obj(x.secureContents), ov = obj(x.overview), d = obj(x.details), name = x.title || ov.title;
    if (type.startsWith('system.folder')) continue;
    if (x.trashed === true) { skip(r, name, 'deleted'); continue; }
    const cat = str(x.category), login = /^(webforms\.WebForm|passwords\.Password)$/.test(type) || cat === '001' || cat === '005';
    const note = type === 'securenotes.SecureNote' || cat === '003';
    if (!login && !note) {
      const why = type.startsWith('wallet.financial.') ? (/Bank/.test(type) ? 'bank account' : 'card') : type.startsWith('identities.') ? 'identity'
        : type === 'wallet.computer.Router' ? 'Wi-Fi network' : type.startsWith('wallet.government.') ? 'ID document' : ONEPASSWORD_SKIP[cat] || 'other';
      skip(r, name, why); continue;
    }
    const fields = list(sc.fields || d.fields).map(obj), by = k => (fields.find(f => f.designation === k) || {}).value, lines = [];
    let totp = '';
    for (const s of list(sc.sections || d.sections).map(obj)) for (const f of list(s.fields).map(obj)) {
      if (!totp && (str(f.n).startsWith('TOTP_') || str(f.v).startsWith('otpauth://'))) totp = trim(f.v);
      else if (trim(f.v)) lines.push(`${trim(f.t) || trim(f.n)}: ${str(f.v)}`);
    }
    const url = x.location || obj(list(sc.URLs)[0]).url || ov.url || obj(list(ov.URLs)[0]).u;
    add(r, login ? 'login' : 'note', { name, url, user: by('username'), pass: by('password') || sc.password || d.password, note: sc.notesPlain || d.notesPlain, totp }, lines);
  }
  return r;
}

/* ---- KeePassXC and KeePass ---- */

// KeePassXC's CSV starts every group path with the name of the root group, which is left out where every row has it.
// Its Recycle Bin is in the file: what is in it is deleted (only the English name can be told).
function keePassXcCsv({ rows }) {
  const r = reading('keepassxc', 'keepassxc-csv'), paths = rows.filter(Boolean).map(o => str(o.group).split('/'));
  const root = paths.length && paths.every(p => p[0] === paths[0][0]) ? 1 : 0;
  for (const o of rows) {
    if (!o) { damaged(r); continue; }
    if (/^recycle bin$/i.test(trim(str(o.group).split('/')[root]))) { skip(r, o.title, 'deleted'); continue; }
    add(r, 'auto', { name: o.title, url: o.url, user: o.username, pass: o.password, note: o.notes, totp: o.totp });
  }
  return r;
}
// KeePass's "KeePass CSV (1.x)": the bin cannot be told apart in it, which the import says.
function keePassCsv({ rows }) {
  const r = reading('keepass', 'keepass-csv');
  for (const o of rows) {
    if (!o) { damaged(r); continue; }
    add(r, 'auto', { name: o.account, url: o['web site'], user: o['login name'], pass: o.password, note: o.comments });
  }
  tell(r, 'deletedUnknown');
  return r;
}
// The one-time code of a KeePass entry, as an otpauth:// address, from whichever of the ways KeePass, its plug-ins and
// KeePassXC keep it.
const BASE32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
function base32(bytes) {
  let out = '', bits = 0, v = 0;
  for (const b of bytes) { v = (v << 8) | b; bits += 8; while (bits >= 5) { out += BASE32[(v >>> (bits - 5)) & 31]; bits -= 5; } }
  return bits ? out + BASE32[(v << (5 - bits)) & 31] : out;
}
function otpUri(label, secret, { digits, period, algorithm, steam } = {}) {
  const q = [`secret=${secret.replace(/\s|=+$/g, '').toUpperCase()}`];
  if (digits) q.push('digits=' + digits); if (period) q.push('period=' + period); if (algorithm) q.push('algorithm=' + algorithm); if (steam) q.push('encoder=steam');
  return `otpauth://totp/${encodeURIComponent(label || '')}?${q.join('&')}`;
}
function keePassTotp(s, title) {
  const otp = trim(s.otp);
  if (/^otpauth:\/\//i.test(otp)) return otp;
  if (/(^|&)key=/.test(otp)) {
    const p = new URLSearchParams(otp);
    return otpUri(title, p.get('key') || '', { digits: p.get('size'), period: p.get('step'), algorithm: p.get('otpHashMode') });
  }
  if (trim(s['TOTP Seed'])) {
    const [period, digits] = trim(s['TOTP Settings']).split(';');
    return otpUri(title, trim(s['TOTP Seed']), { period, digits: digits === 'S' ? '' : digits, steam: digits === 'S' });
  }
  const hex = trim(s['TimeOtp-Secret-Hex']), b64 = trim(s['TimeOtp-Secret-Base64']), plain = str(s['TimeOtp-Secret']);
  let secret = trim(s['TimeOtp-Secret-Base32']);
  try {
    if (!secret && hex) secret = base32(hex.match(/[0-9a-f]{2}/gi).map(h => parseInt(h, 16)));
    else if (!secret && b64) secret = base32([...atob(b64)].map(c => c.charCodeAt(0)));
    else if (!secret && plain) secret = base32(new TextEncoder().encode(plain));
  } catch { secret = ''; }
  if (!secret) return '';
  const algorithm = (/SHA-?(256|512)/i.exec(str(s['TimeOtp-Algorithm'])) || [])[1];
  return otpUri(title, secret, { digits: trim(s['TimeOtp-Length']) || '6', period: trim(s['TimeOtp-Period']) || '30', algorithm: algorithm ? 'SHA' + algorithm : 'SHA1' });
}
const KEEPASS_OWN = /^(Title|UserName|Password|URL|Notes|otp|TOTP Seed|TOTP Settings|TimeOtp-.*|HmacOtp-.*|KP2A_URL.*|KPEX_PASSKEY_.*)$/;
// KeePass XML (KeePass 2 and KeePassXC): the entries of the groups, never their history; the Recycle Bin's are
// deleted, the templates' are no items. A value that the export left encrypted cannot be read, which is said.
function fromXml(text, Parser) {
  if (!Parser) return refuse(NO.xml);
  let doc;
  try { doc = new Parser().parseFromString(text, 'application/xml'); } catch { return refuse(NO.xmlBroken); }
  if (!doc || doc.getElementsByTagName('parsererror').length) return refuse(NO.xmlBroken);
  const root = doc.documentElement;
  if (!root || root.tagName !== 'KeePassFile') return refuse(NO.xml);
  const kids = (n, tag) => n ? [...n.children].filter(c => c.tagName === tag) : [], kid = (n, tag) => kids(n, tag)[0] || null;
  const txt = n => n ? n.textContent.trim() : '', meta = kid(root, 'Meta'), xc = txt(kid(meta, 'Generator')) === 'KeePassXC';
  const r = reading(xc ? 'keepassxc' : 'keepass', xc ? 'keepassxc-xml' : 'keepass-xml');
  const NONE = 'AAAAAAAAAAAAAAAAAAAAAA==', bin = txt(kid(meta, 'RecycleBinUUID')), templates = txt(kid(meta, 'EntryTemplatesGroup'));
  const entry = (e, gone) => {
    const s = {};
    for (const x of kids(e, 'String')) {
      const k = txt(kid(x, 'Key')), v = kid(x, 'Value');
      if (!k) continue;
      if (v && /^true$/i.test(v.getAttribute('Protected') || '')) { tell(r, 'unreadable'); continue; }
      s[k] = v ? v.textContent : '';
    }
    if (gone) { skip(r, s.Title, 'deleted'); return; }
    tell(r, 'attachments', kids(e, 'Binary').length);
    if (Object.keys(s).some(k => k.startsWith('KPEX_PASSKEY_'))) tell(r, 'passkeys');
    const lines = Object.keys(s).filter(k => /^KP2A_URL/.test(k) && trim(s[k])).map(k => 'Website: ' + trim(s[k]))
      .concat(Object.keys(s).filter(k => !KEEPASS_OWN.test(k) && trim(s[k])).map(k => `${k}: ${s[k]}`));
    add(r, 'auto', { name: s.Title, url: s.URL, user: s.UserName, pass: s.Password, note: s.Notes, totp: keePassTotp(s, trim(s.Title)) }, lines);
  };
  const walk = (g, gone) => {
    const id = txt(kid(g, 'UUID'));
    if (id && id !== NONE && id === templates) return;
    const deleted = gone || (!!id && id !== NONE && id === bin);
    kids(g, 'Entry').forEach(e => entry(e, deleted));
    kids(g, 'Group').forEach(sub => walk(sub, deleted));
  };
  kids(kid(root, 'Root'), 'Group').forEach(g => walk(g, false));
  return r;
}

/* ---- browsers ---- */

// Chrome and Edge: a row with no password is a passkey or a sign-in through another site, which cannot be moved.
function chrome({ rows }) {
  const r = reading('chrome', 'chrome-csv');
  for (const o of rows) {
    if (!o) { damaged(r); continue; }
    if (!str(o.password)) { skip(r, o.name || hostOf(o.url), 'no password'); continue; }
    add(r, 'login', { name: o.name || hostOf(o.url), url: o.url, user: o.username, pass: o.password, note: o.note });
  }
  return r;
}
// Firefox: no names and no notes; its own sign-in to the browser's account is in the file but no item.
function firefox({ rows }) {
  const r = reading('firefox', 'firefox-csv');
  for (const o of rows) {
    if (!o) { damaged(r); continue; }
    const url = o.url ?? o.hostname;
    if (/^chrome:\/\/FirefoxAccounts/i.test(trim(url))) continue;
    if (!str(o.password)) { skip(r, hostOf(url), 'no password'); continue; }
    add(r, 'login', { name: hostOf(url).replace(/^www\./, ''), url, user: o.username, pass: o.password,
      note: trim(o.httprealm) ? 'HTTP authentication realm: ' + trim(o.httprealm) : '' });
  }
  return r;
}
// Safari and Apple Passwords: a title made as "host (user)" stands for the website, so the host is its name.
function apple({ rows }) {
  const r = reading('apple', 'apple-csv');
  for (const o of rows) {
    if (!o) { damaged(r); continue; }
    const host = hostOf(o.url), title = trim(o.title);
    add(r, 'auto', { name: host && title === `${host} (${trim(o.username)})` ? host : title, url: o.url, user: o.username, pass: o.password, note: o.notes, totp: o.otpauth });
  }
  return r;
}

/* ---- LastPass ---- */

const LASTPASS_SKIP = { 'credit card': 'card', 'american express': 'card', mastercard: 'card', visa: 'card', address: 'identity', 'bank account': 'bank account',
  passport: 'ID document', "driver's license": 'ID document', 'social security': 'ID document', insurance: 'other', 'health insurance': 'other', membership: 'other' };
function lastPass({ rows }) {
  const r = reading('lastpass', 'lastpass-csv');
  for (const o of rows) {
    if (!o) { damaged(r); continue; }
    const url = trim(o.url);
    if (url === 'http://group') continue;                              // a folder, no item
    if (url === 'http://sn') {
      const type = (/^NoteType:(.*)$/m.exec(str(o.extra).split('\n')[0]) || [])[1];
      if (type && LASTPASS_SKIP[type.trim().toLowerCase()]) { skip(r, o.name, LASTPASS_SKIP[type.trim().toLowerCase()]); continue; }
      add(r, 'note', { name: o.name, note: o.extra });
      continue;
    }
    add(r, 'login', { name: o.name, url: url === 'http://' ? '' : url, user: o.username, pass: o.password, note: o.extra, totp: o.totp });
  }
  return r;
}

/* ---- Proton Pass ---- */

const PROTON_SKIP = { creditCard: 'card', identity: 'identity', sshKey: 'SSH key', wifi: 'Wi-Fi network', alias: 'alias', custom: 'other' };
function proton(doc, format = 'proton-json') {
  const r = reading('proton', format);
  for (const vault of Object.values(obj(doc.vaults)).map(obj)) for (const x of list(vault.items).map(obj)) {
    const data = obj(x.data), meta = obj(data.metadata), c = obj(data.content), type = str(data.type);
    if (Number(x.state) === 2) { skip(r, meta.name, 'deleted'); continue; }
    if (type !== 'login' && type !== 'note') { skip(r, meta.name, PROTON_SKIP[type] || 'other'); continue; }
    const auto = list(c.autofillUrls).map(obj), urls = [...auto.filter(u => Number(u.mode) === 0).map(u => trim(u.url)), ...list(c.urls).map(trim), ...auto.map(u => trim(u.url))]
      .filter((u, i, all) => u && all.indexOf(u) === i);
    const user = trim(c.itemUsername) || trim(c.itemEmail) || trim(c.username), lines = urls.slice(1).map(u => 'Website: ' + u);
    if (trim(c.itemUsername) && trim(c.itemEmail)) lines.push('E-mail: ' + trim(c.itemEmail));
    for (const f of list(data.extraFields).map(obj)) {
      const v = obj(f.data), value = str(v.content ?? v.totpUri ?? v.timestamp);
      if (trim(value)) lines.push(`${trim(f.fieldName)}: ${value}`);
    }
    tell(r, 'passkeys', list(c.passkeys).length);
    add(r, type, { name: meta.name, url: urls[0], user, pass: c.password, note: meta.note, totp: c.totpUri }, lines);
  }
  return r;
}
// Proton's CSV: the trash cannot be told apart in it, which the import says.
function protonCsv({ rows }) {
  const r = reading('proton', 'proton-csv');
  for (const o of rows) {
    if (!o) { damaged(r); continue; }
    const type = trim(o.type);
    if (type !== 'login' && type !== 'note') { skip(r, o.name, PROTON_SKIP[type] || 'other'); continue; }
    const urls = str(o.url).split(', ').map(trim).filter(Boolean);
    add(r, type, { name: o.name, url: urls[0], user: o.username || o.email, pass: o.password, note: o.note, totp: o.totp }, urls.slice(1).map(u => 'Website: ' + u));
  }
  tell(r, 'deletedUnknown');
  return r;
}

/* ---- Dashlane ---- */

// Which of Dashlane's files a header is: the web app, the iPhone app and the Android app each name the columns their
// own way. Wi-Fi networks come in a file of their own from the iPhone app.
function dashlaneKind(n) {
  if (has(n, 'title', 'password', 'url') && (has(n, 'username', 'username2') || has(n, 'user_name', 'user_name_2'))) return 'credentials.csv';
  if (has(n, 'title', 'note') && n.every(x => ['title', 'note', 'category'].includes(x))) return 'securenotes.csv';
  if (n[0] === 'type' && (n.includes('account_name') || n.includes('accountname') || n.includes('cc_number') || n.includes('ccnumber'))) return 'payments.csv';
  if (n[0] === 'type' && n.includes('number') && (n.includes('issue_date') || n.includes('issuedate'))) return 'ids.csv';
  if (n[0] === 'type' && (n.includes('first_name') || n.includes('firstname'))) return 'personalinfo.csv';
  if (has(n, 'ssid', 'passphrase')) return 'wifi.csv';
  return '';
}
function dashlaneFile(kind, { rows }, r) {
  const v = x => trim(x) === 'null' ? '' : str(x);                     // the Android app writes null for a missing value
  for (const o of rows) {
    if (!o) { damaged(r); continue; }
    if (kind === 'credentials.csv') {
      const users = [o.username ?? o.user_name, o.username2 ?? o.user_name_2, o.username3 ?? o.user_name_3].map(v).map(trim).filter(Boolean);
      add(r, 'login', { name: v(o.title), url: v(o.url), user: users[0], pass: v(o.password), note: v(o.note), totp: v(o.otpurl ?? o.otpsecret ?? o.otp) },
        users.slice(1).map(u => 'Other username: ' + u));
    } else if (kind === 'securenotes.csv') add(r, 'note', { name: v(o.title), note: v(o.note) });
    else if (kind === 'payments.csv') skip(r, v(o.name || o.account_name || o.accountname), /bank/i.test(o.type) ? 'bank account' : /card/i.test(o.type) ? 'card' : 'other');
    else if (kind === 'ids.csv') skip(r, v(o.name), 'ID document');
    else if (kind === 'personalinfo.csv') skip(r, v(o.item_name || o.title || o.itemname), 'identity');
    else if (kind === 'wifi.csv') skip(r, v(o.name || o.ssid), 'Wi-Fi network');
  }
}
// Dashlane's old desktop app: an object of lists by type.
function dashlaneJson(doc) {
  const r = reading('dashlane', 'dashlane-json'), why = { PAYMENTMEANS_CREDITCARD: 'card', BANKSTATEMENT: 'bank account', IDCARD: 'ID document', PASSPORT: 'ID document',
    DRIVERLICENCE: 'ID document', SOCIALSECURITYSTATEMENT: 'ID document', FISCALSTATEMENT: 'ID document', IDENTITY: 'identity', ADDRESS: 'identity', EMAIL: 'identity' };
  for (const [type, items] of Object.entries(doc)) for (const x of list(items).map(obj)) {
    if (type !== 'AUTHENTIFIANT') { skip(r, x.title || x.name || x.bank || '', why[type] || 'other'); continue; }
    add(r, 'login', { name: x.title, url: x.domain, user: trim(x.login) || x.email, pass: x.password, note: x.note },
      [trim(x.secondaryLogin) && 'Other username: ' + trim(x.secondaryLogin)]);
  }
  return r;
}

/* ---- another CSV ---- */

// The names a column of another CSV is known by, for each field Sleutel keeps (compared in lower case, with _ and -
// as spaces). A name or title column comes before account; e-mail is the user only when no column says user name.
const SAME = { name: ['name', 'title'], url: ['url', 'uri', 'website', 'web site', 'origin', 'hostname', 'login uri'],
  user: ['username', 'user', 'login', 'login name', 'login username', 'user name'], pass: ['password', 'login password', 'passwd'],
  note: ['note', 'notes', 'comment', 'comments', 'extra'], totp: ['otpauth', 'totp', 'login totp', 'otp', 'otpurl', 'otpsecret'] };
export const MAPPED = Object.keys(SAME);
const spaced = s => norm(s).replace(/[_-]+/g, ' ').replace(/\s+/g, ' ');
export function guessMapping(columns) {
  const names = columns.map(spaced), find = list => names.findIndex(n => list.includes(n)), m = {};
  for (const f of MAPPED) m[f] = find(SAME[f]);
  const account = names.indexOf('account');
  if (account >= 0 && m.name < 0 && m.user >= 0) m.name = account;                // KeePass 1.x writes the title as Account
  else if (account >= 0 && m.user < 0) m.user = account;
  if (m.user < 0) m.user = find(['email', 'e mail']);
  return m;
}
function otherCsv(text, mapping) {
  const rows = readCsv(text.replace(/^﻿/, ''), sepOf(text)), columns = (rows[0] || []).map(c => c.replace(/[​﻿]/g, '').trim());
  const r = reading('other', 'other-csv'), m = { ...guessMapping(columns), ...(mapping || {}) }, used = new Set(Object.values(m));
  for (const row of rows.slice(1)) {
    if (row.every(v => !v.trim())) continue;
    if (row.length !== columns.length && row.slice(columns.length).some(v => v.trim())) { damaged(r); continue; }
    const at = i => i >= 0 ? str(row[i]) : '';
    // The columns that are not mapped go to the note, a second note column among them.
    const lines = columns.map((c, i) => !used.has(i) && trim(row[i]) ? `${c || 'Column ' + (i + 1)}: ${str(row[i])}` : '').filter(Boolean);
    add(r, 'auto', { name: at(m.name), url: at(m.url), user: at(m.user), pass: at(m.pass), note: at(m.note), totp: at(m.totp) }, lines);
  }
  // Without a column for a name, a website, a user name or a password, the file is likely no export of passwords (a
  // bank statement): its rows are notes, which the import does not check until such a column is picked.
  r.columns = columns; r.mapping = m; r.mapped = ['name', 'url', 'user', 'pass'].some(f => m[f] >= 0 && m[f] < columns.length);
  return r;
}

/* ---------------- AI keys among the items ---------------- */

// The shapes of the keys of AI services, tried in this order (several start with sk-). how: 'admin' is a key that
// cannot be used for chatting, 'marker' an sk- key that is OpenAI's only with its marker, 'hint' a shape that is a
// service's only next to its host or its variable, 'maybe' a key whose service is likely but not sure without one, and
// 'only' a service whose keys have no shape of their own: only with a hint, and on a login only without a user name.
const SHAPES = [
  ['anthropic', /^sk-ant-(admin01|api01|oat01)-[A-Za-z0-9_-]{20,}$/, 'admin'],
  ['anthropic', /^sk-ant-api03-[A-Za-z0-9_-]{93}AA$/],
  ['openrouter', /^sk-or-v1-[0-9a-f]{64}$/],
  ['openai', /^sk-admin-[A-Za-z0-9_-]{20,}$/, 'admin'],
  ['openai', /^sk-(proj|svcacct)-[A-Za-z0-9_-]{20,}$/],
  ['openai', /^sk-[A-Za-z0-9_-]{20,}$/, 'marker'],
  ['openai', /^sk-[A-Za-z0-9_-]{20,}$/, 'hint'],
  ['deepseek', /^sk-[a-z0-9]{32}$/, 'maybe'],
  ['openai', /^sk-[A-Za-z0-9]{48}$/, 'maybe'],
  ['gemini', /^AIza[0-9A-Za-z_-]{35}$/, 'maybe'],
  ['gemini', /^AQ\.[A-Za-z0-9_.-]{20,}$/, 'maybe'],
  ['groq', /^gsk_[A-Za-z0-9]{52}$/],
  ['xai', /^xai-[A-Za-z0-9_]{80}$/],
  ['huggingface', /^(hf_|api_org_)[A-Za-z0-9]{34}$/],
  ['perplexity', /^pplx-[A-Za-z0-9]{48}$/],
  ['fireworks', /^fw_[A-Za-z0-9]{20,40}$/],
  ['cohere', /^[A-Za-z0-9]{40}$/, 'only'],
  ['mistral', /^[A-Za-z0-9_-]{24,}$/, 'only'],
  ['together', /^[A-Za-z0-9_-]{24,}$/, 'only'],
];
// The hosts and variable names that point to a service. A host of a chat site of the same company points to none.
const HOSTS = { anthropic: ['platform.claude.com', 'console.anthropic.com', 'api.anthropic.com', 'anthropic.com', 'admin.claude.com'], openrouter: ['openrouter.ai'],
  openai: ['platform.openai.com', 'api.openai.com', 'openai.com'], deepseek: ['platform.deepseek.com', 'api.deepseek.com', 'deepseek.com'],
  gemini: ['aistudio.google.com', 'makersuite.google.com', 'ai.google.dev', 'generativelanguage.googleapis.com'], groq: ['console.groq.com', 'api.groq.com', 'groq.com'],
  xai: ['console.x.ai', 'api.x.ai', 'x.ai'], huggingface: ['huggingface.co', 'hf.co'], perplexity: ['console.perplexity.ai', 'perplexity.ai', 'api.perplexity.ai'],
  fireworks: ['app.fireworks.ai', 'fireworks.ai', 'api.fireworks.ai'], mistral: ['console.mistral.ai', 'admin.mistral.ai', 'api.mistral.ai', 'mistral.ai'],
  together: ['api.together.ai', 'together.ai', 'api.together.xyz', 'together.xyz'], cohere: ['dashboard.cohere.com', 'cohere.com', 'api.cohere.ai', 'api.cohere.com'] };
const CHAT_SITES = ['chatgpt.com', 'chat.openai.com', 'chat.deepseek.com', 'chat.mistral.ai', 'claude.ai', 'grok.com'];
const VARS = { ANTHROPIC_API_KEY: 'anthropic', OPENROUTER_API_KEY: 'openrouter', OPENAI_API_KEY: 'openai', DEEPSEEK_API_KEY: 'deepseek', GEMINI_API_KEY: 'gemini',
  GOOGLE_API_KEY: 'gemini', GROQ_API_KEY: 'groq', XAI_API_KEY: 'xai', HF_TOKEN: 'huggingface', PERPLEXITY_API_KEY: 'perplexity', FIREWORKS_API_KEY: 'fireworks',
  MISTRAL_API_KEY: 'mistral', TOGETHER_API_KEY: 'together', CO_API_KEY: 'cohere', COHERE_API_KEY: 'cohere' };
function hinted(host, name) {
  const h = str(host).toLowerCase().replace(/^www\./, '');
  if (VARS[str(name).toUpperCase()]) return VARS[str(name).toUpperCase()];
  if (!h || CHAT_SITES.some(c => h === c || h.endsWith('.' + c))) return '';
  return Object.keys(HOSTS).find(s => HOSTS[s].some(x => h === x || h.endsWith('.' + x))) || '';
}
// Is this value a key of an AI service? Only the whole value is tested, trimmed, without quotes around it or Bearer
// before it: a password that merely holds sk- is no key. hints: the host of the item and the variable name of a note
// line, and whether the item has a user name (a key of a hint-only service is a password without one). Gives
// { service, admin, maybe } or null.
export function keyIn(value, { host = '', name = '', user = '' } = {}) {
  const v = str(value).trim().replace(/^(["'])(.*)\1$/, '$2').replace(/^Bearer\s+/i, '');
  if (v.length < 20 || /\s/.test(v)) return null;
  const hint = hinted(host, name);
  for (const [service, re, how] of SHAPES) {
    if (!re.test(v)) continue;
    if (how === 'marker' && !v.includes('T3BlbkFJ')) continue;
    if ((how === 'hint' || how === 'only') && hint !== service) continue;
    if (how === 'only' && !name && user) continue;
    return { service, admin: how === 'admin', maybe: how === 'maybe' && hint !== service };
  }
  return null;
}
// The keys an item holds: its password, the values of 'NAME=value', 'export NAME=value' and 'Name: value' lines of its
// note (where its custom fields are too), and a key that Sleutel's own export marked. Each once.
export function keysIn(x) {
  const host = hostOf(x.url), found = [], seen = new Set();
  const take = (key, k) => { if (k && !seen.has(key)) { seen.add(key); found.push({ ...k, key: str(key).trim().replace(/^(["'])(.*)\1$/, '$2').replace(/^Bearer\s+/i, '') }); } };
  if (x.key && x.pass) take(x.pass, { service: x.key, admin: false, maybe: false });
  take(x.pass, keyIn(x.pass, { host, user: x.user, name: x.kind === 'secret' ? x.name : '' }));
  for (const line of str(x.note).split('\n')) {
    const m = /^\s*(?:export\s+)?([^:=\s][^:=]{0,59}?)\s*[:=]\s*((?:Bearer\s+)?\S+)\s*$/.exec(line);
    if (m) take(m[2], keyIn(m[2], { host, name: m[1].trim() }));
  }
  return found;
}

/* ---------------- an item of a file next to the ones Sleutel keeps ---------------- */

// The names the export below gives an item without one (nameFor): read back, they stand for no name.
const NO_NAME = { note: 'untitled note', login: 'untitled' };
const low = v => trim(v).toLowerCase();
const nameKey = x => low(x.name) === NO_NAME[x.kind] ? '' : low(x.name);
// What makes two items the same one: for a login its website and user name (its name when it has no website), for a
// note its name, for a sandbox secret its name and environment. An item with nothing of that (a note without a name, a
// login without a website or a name) is the same as a kept one only when it holds the same.
const identity = x => x.kind === 'note' ? 'note|' + nameKey(x) : x.kind === 'secret' ? `secret|${x.name}|${x.env || ''}`
  : `login|${hostOf(x.url) || low(x.url) || 'name:' + nameKey(x)}|${low(x.user)}`;
const unmarked = x => x.kind === 'note' ? !nameKey(x) : x.kind !== 'secret' && !hostOf(x.url) && !low(x.url) && !nameKey(x);
const CONTENT = { login: ['pass', 'totp', 'note'], note: ['note'], secret: ['pass', 'note'] };
// A one-time code as what makes it, whether it is written as an otpauth:// address or as its bare secret.
function codeOf(t) {
  const s = trim(t), bare = v => v.replace(/[\s=]/g, '').toUpperCase();
  if (!/^otpauth:\/\//i.test(s)) return `totp|${bare(s)}|SHA1|6|30`;
  try {
    const u = new URL(s), q = u.searchParams;
    return `${u.host.toLowerCase()}|${bare(q.get('secret') || '')}|${(q.get('algorithm') || 'SHA1').toUpperCase()}|${q.get('digits') || 6}|${q.get('period') || 30}`;
  } catch { return s; }
}
const same = (k, a, b) => k === 'totp' ? codeOf(a) === codeOf(b) : a === (b || '');
// The values of an item of a file that differ from a kept one: only those the file has a value for, so that a
// browser's file, which has no one-time codes, leaves the code of a kept login as it is.
export const changesOf = (item, kept) => (CONTENT[item.kind] || CONTENT.login).filter(k => item[k] && !same(k, item[k], kept[k]));
// Each item of a file next to the items Sleutel keeps (each with its id), as { item, state, was, changes }: 'here' when
// a kept one (was) holds the same, 'changed' when was is the same item with another password, one-time code or text
// (changes says which), 'twice' when another entry of the file is the same item and was matched or comes first, else
// 'new'. A kept item is the match of an entry that holds the same first, else of the first other entry that is the same
// item, and of that one only: a second entry for one website and user name never takes the place of what another entry
// matched. An entry that holds the same as a kept one twice is here twice. An item without what makes it the same (a
// note without a name) is the same as a kept one only when it holds the same, and is never twice.
export function matchItems(items, kept) {
  const by = new Map(), taken = new Set();
  for (const x of kept) { const k = identity(x); by.set(k, [...(by.get(k) || []), x]); }
  const rows = items.map(item => {
    const like = (by.get(identity(item)) || []).filter(y => !changesOf(item, y).length), was = like.find(y => !taken.has(y.id)) || like[0] || null;
    if (was) taken.add(was.id);
    return { item, state: was ? 'here' : 'new', was, changes: [] };
  });
  const seen = new Set(rows.filter(r => r.was).map(r => identity(r.item)));
  for (const r of rows) {
    if (r.was || unmarked(r.item)) continue;
    const k = identity(r.item), was = (by.get(k) || []).find(y => !taken.has(y.id));
    if (was) { taken.add(was.id); Object.assign(r, { state: 'changed', was, changes: changesOf(r.item, was) }); }
    else if (seen.has(k)) r.state = 'twice';
    seen.add(k);
  }
  return rows;
}

/* ---------------- the files Sleutel writes ---------------- */

const nameFor = x => x.name || hostOf(x.url) || x.url || (x.kind === 'note' ? 'Untitled note' : 'Untitled');
const fullUrl = u => { const w = webAddress(u); try { return /^https?:\/\//i.test(w) ? new URL(w).href : w; } catch { return w; } };
// Each item of an export as Bitwarden has it: a login, a note, or a login with only a password for a sandbox secret and
// for a key. Sleutel's own fields say what a secret and a key were, so that its import makes them that again.
// keys: [{ service, name (of the service), key, url (where its keys are made, or where it is used) }]; the item is
// named '<name> API key', or title when the key has one (the key of the local model, the token of a connector).
function bitwardenItems(items, keys) {
  const mark = (k, v) => ({ name: 'sleutel:' + k, value: v, type: 0, linkedId: null });
  const one = (type, name, notes, fields, inner) => ({ type, name, notes: notes || null, favorite: false, reprompt: 0, folderId: null, organizationId: null,
    collectionIds: null, fields, ...inner });
  const login = (url, username, password, totp) => ({ login: { uris: url ? [{ uri: fullUrl(url), match: null }] : [], username: username || null, password: password || null, totp: totp || null } });
  return [
    ...items.map(x => x.kind === 'note' ? one(2, nameFor(x), x.note, [], { secureNote: { type: 0 } })
      : x.kind === 'secret' ? one(1, x.name, x.note, [mark('kind', 'secret'), ...(x.env ? [mark('env', x.env)] : [])], login('', '', x.pass, ''))
        : one(1, nameFor(x), x.note, [], login(x.url, x.user, x.pass, x.totp))),
    ...keys.map(k => one(1, k.title || `${k.name} API key`, '', [mark('key', k.service)], login(k.url, '', k.key, ''))),
  ];
}
export function toBitwardenJson(items, keys = []) {
  return JSON.stringify({ encrypted: false, folders: [], items: bitwardenItems(items, keys) }, null, 2);
}
export function toBitwardenCsv(items, keys = []) {
  const head = 'folder,favorite,type,name,notes,fields,reprompt,login_uri,login_username,login_password,login_totp';
  const rows = bitwardenItems(items, keys).map(x => {
    const l = x.login || {}, fields = x.fields.map(f => `${f.name}: ${f.value}`).join('\n');
    return ['', '', x.type === 2 ? 'note' : 'login', x.name, x.notes || '', fields, '0', (l.uris || []).map(u => u.uri).join(','), l.username || '', l.password || '',
      l.totp || ''].map(v => cell(v)).join(',');
  });
  return [head, ...rows].join('\r\n');
}
// A browser's CSV (Apple's header, which Chrome, Edge, Firefox and Safari import): only logins with a password and a
// website. Chrome skips a row whose note, user name or password is longer than 1000 bytes, and a file of more than
// 3000 rows or 1,024,000 bytes: notes are cut, such rows left out and counted, and more rows go into more files.
const bytesOf = t => new TextEncoder().encode(t).length;
// The text cut to at most max bytes of UTF-8 at once, at the start of a character: a byte 10xxxxxx is inside one.
function cutTo(t, max) {
  const b = new TextEncoder().encode(t);
  if (b.length <= max) return t;
  let end = max;
  while (end > 0 && (b[end] & 0xC0) === 0x80) end--;
  return new TextDecoder().decode(b.subarray(0, end));
}
// Does an item go into a browser's file? A login with a password and a website, whose password and user name a browser
// takes (the note is cut instead).
export const forBrowser = x => x.kind === 'login' && !!x.pass && /^https?:\/\//i.test(fullUrl(x.url)) && bytesOf(x.pass) <= 1000 && bytesOf(x.user || '') <= 1000
  && bytesOf(fullUrl(x.url)) <= 2048;
function otpForBrowser(x) {
  const t = trim(x.totp);
  if (!t || /^otpauth:\/\//i.test(t) || !/^[A-Z2-7 =]+$/i.test(t)) return t;
  const enc = s => encodeURIComponent(s).replace(/%40/g, '@').replace(/%3A/gi, ':'), issuer = nameFor(x);
  return `otpauth://totp/${enc(issuer)}:${enc(x.user || '')}?secret=${t.replace(/[\s=]/g, '').toUpperCase()}&issuer=${enc(issuer)}&algorithm=SHA1&digits=6&period=30`;
}
export function toBrowserCsv(items) {
  const head = 'Title,URL,Username,Password,Notes,OTPAuth', files = [];
  let rows = [], size = bytesOf(head) + 1, left = 0, cut = 0;
  for (const x of items) {
    if (!forBrowser(x)) { left++; continue; }
    const url = fullUrl(x.url), note = cutTo(x.note || '', 1000);
    if (note !== (x.note || '')) cut++;
    const title = x.name || `${hostOf(url)}${x.user ? ` (${x.user})` : ''}`;
    const line = [title, url, x.user || '', x.pass, note, otpForBrowser(x)].map(v => cell(v, /[",\r\n]/)).join(',') + '\n';
    if (rows.length === 3000 || size + bytesOf(line) > 1024000) { files.push(head + '\n' + rows.join('')); rows = []; size = bytesOf(head) + 1; }
    rows.push(line); size += bytesOf(line);
  }
  files.push(head + '\n' + rows.join(''));
  return { files, left, cut };
}
// The name of the file: sleutel-passwords-YYYY-MM-DD.json or .csv, the local date; part: the number of one of more files.
export function exportName(format, date = new Date(), part = 0) {
  const d = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
  return `sleutel-passwords-${d}${part ? '-' + part : ''}.${format === 'bitwarden-json' ? 'json' : 'csv'}`;
}
