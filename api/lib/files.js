'use strict';
// How records are kept on disk: one JSON file per record, readable by the server's own user only. A record is
// written to a temporary file that then takes the place of the old one, so that stopping halfway never leaves
// half a record. This is the only file that knows this; it does not know what a record means or where it belongs.
// The synced records (SYNC-DESIGN 3.1) are written durably as well: the temporary file and the folder it is renamed
// in are fsynced, so that what a change wrote is on the disk, in the order it was written, before the next step.
// Their head is read without parsing their data (readHead), which is always their last key, and their revision from
// their first bytes and their last ones (revOf).
const fs = require('fs');
const path = require('path');
const { kOf, utf8Parts } = require('./sync-rules');

// A folder whose fsync the file system does not offer (some network and virtual file systems, Windows): its writes
// are as durable as that file system makes them. Any other failure of an fsync fails the write.
const NO_FOLDER_SYNC = new Set(['EINVAL', 'ENOTSUP', 'EISDIR', 'EPERM', 'EBADF']);

// A file that is not there, or is no file (a folder where a record would be, a path through a file): what reads it as
// one of the synced records gives "not there". Any other failure of a read (EMFILE, EIO, ENOMEM, EACCES) is the disk
// refusing for now, and throws: a record read as missing for one moment would be written over, unlisted or deleted.
const GONE = new Set(['ENOENT', 'ENOTDIR', 'EISDIR']);
const isObject = x => !!x && typeof x === 'object' && !Array.isArray(x);

module.exports = function createFiles({ now, pid }) {
  // d: what to give when the file is not there or cannot be read as JSON.
  const readJson = (f, d) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return d; } };
  // The JSON in file f; undefined only when it is not there. A read the disk refuses throws, and so does a text that is
  // no JSON (a SyntaxError): the index of an account is read so (accounts.js), and an empty index is never taken for
  // one that could not be read.
  function readJsonIfThere(f) {
    let text;
    try { text = fs.readFileSync(f, 'utf8'); } catch (e) { if (e.code === 'ENOENT') return undefined; throw e; }
    return JSON.parse(text);
  }
  function writeJson(f, v) {
    fs.mkdirSync(path.dirname(f), { recursive: true, mode: 0o700 });
    const tmp = `${f}.${pid}.${now()}.tmp`;
    // A write the disk refuses halfway (ENOSPC, EIO) leaves what it wrote: the temporary file goes, as in writeTextDurable.
    try { fs.writeFileSync(tmp, JSON.stringify(v), { mode: 0o600 }); fs.renameSync(tmp, f); }
    catch (e) { try { fs.unlinkSync(tmp); } catch {} throw e; }
  }
  const exists = f => fs.existsSync(f);
  const remove = f => { try { fs.unlinkSync(f); } catch {} };                         // a file that is not there is fine
  const names = dir => { try { return fs.readdirSync(dir); } catch { return []; } };  // a folder that is not there holds nothing
  // The names in a folder of an account's records (chats/, trash/, legacy/): none when it is not there, and a listing
  // the disk refuses throws, so that a folder is never taken for empty for one moment (the repair would unlist every chat).
  const namesStrict = dir => { try { return fs.readdirSync(dir); } catch (e) { if (e.code === 'ENOENT' || e.code === 'ENOTDIR') return []; throw e; } };
  const modified = f => { try { return fs.statSync(f).mtimeMs; } catch { return 0; } };   // when a file or folder last changed; 0 when it is not there

  // ---- durable: what is written is on the disk before the call returns ----

  function syncFolder(dir) {
    let fd;
    try { fd = fs.openSync(dir, 'r'); fs.fsyncSync(fd); }
    catch (e) { if (!NO_FOLDER_SYNC.has(e.code)) throw e; }
    finally { if (fd !== undefined) fs.closeSync(fd); }
  }
  // Makes the folder of f (for the server alone) when it is not there, and puts every folder it made on the disk:
  // the name of a new folder is kept in the folder above it.
  function folderFor(f) {
    const dir = path.dirname(f), made = fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    if (made) for (let d = dir; ; d = path.dirname(d)) { syncFolder(path.dirname(d)); if (d === made || d === path.dirname(d)) break; }
    return dir;
  }
  // A text as the whole of file f: written to a temporary file, fsynced, renamed into place, and the folder fsynced.
  // A failure leaves the file as it was, and no temporary file. text may be a list of texts, written one after the
  // other (a record as its head and its data, never joined); each goes out in parts of 1 MB (utf8Parts), so a chat of
  // 30 MB is not held a second time as bytes.
  function writeTextDurable(f, text) {
    const dir = folderFor(f), tmp = `${f}.${pid}.${now()}.tmp`;
    let fd;
    try {
      fd = fs.openSync(tmp, 'w', 0o600);
      for (const piece of Array.isArray(text) ? text : [text]) {
        for (const part of utf8Parts(piece)) { const buf = Buffer.from(part, 'utf8'); for (let at = 0; at < buf.length;) at += fs.writeSync(fd, buf, at, buf.length - at); }
      }
      fs.fsyncSync(fd);
      fs.closeSync(fd); fd = undefined;
      fs.renameSync(tmp, f);
    } catch (e) {
      if (fd !== undefined) try { fs.closeSync(fd); } catch {}
      try { fs.unlinkSync(tmp); } catch {}
      throw e;
    }
    syncFolder(dir);
  }
  const writeJsonDurable = (f, v) => writeTextDurable(f, JSON.stringify(v));
  // The text of a file; null when it is not there or is no file. A read the disk refuses throws.
  const readText = f => { try { return fs.readFileSync(f, 'utf8'); } catch (e) { if (GONE.has(e.code)) return null; throw e; } };
  // Takes file f away and puts that on the disk; a file that is not there is fine.
  function removeDurable(f) {
    try { fs.unlinkSync(f); } catch (e) { if (e.code === 'ENOENT') return; throw e; }
    syncFolder(path.dirname(f));
  }
  // Moves a file, also into a folder that is not there yet; both folders are put on the disk.
  function rename(from, to) {
    const dir = folderFor(to);
    fs.renameSync(from, to);
    syncFolder(dir);
    if (path.dirname(from) !== dir) syncFolder(path.dirname(from));
  }
  // The bytes of a file; 0 when it is not there.
  const size = f => { try { return fs.statSync(f).size; } catch { return 0; } };
  // The head of the record in file f, with its data as text (see headOfText); null when it is not there or is no record.
  // A read the disk refuses throws (readText).
  const readHead = f => headOfText(readText(f));
  // The first n bytes of file f as text, and whether that is all of it; null when f is not there or is no file. A read
  // the disk refuses throws.
  function readStart(f, n) {
    let fd;
    try {
      fd = fs.openSync(f, 'r');
      const st = fs.fstatSync(fd);
      if (!st.isFile()) return null;
      const buf = Buffer.alloc(Math.min(st.size, n)), got = readAt(fd, buf, 0);
      return { text: buf.subarray(0, got).toString('utf8'), whole: got >= st.size };
    } catch (e) { if (GONE.has(e.code)) return null; throw e; } finally { if (fd !== undefined) try { fs.closeSync(fd); } catch { /* it was read */ } }
  }
  // The head of a record of Release 1 in file f (one whose head holds its shas and k) from its first 64 KB, without its
  // data (headStartOfText): what a put or a delete on it needs, so a chat of 30 MB is not read whole to be written
  // again. Null when those bytes do not tell (a record of the version before, a head longer than that): then readHead.
  const readHeadStart = f => { const s = readStart(f, REV_BYTES); return s ? headStartOfText(s.text) : null; };
  // The head of a proposal in file f (legacy/<pid>.json: {pid, kind, id, by, at, k, sha, size, data}, data last) from its
  // first 16 KB, without its data: what the list of the proposals that wait keeps of it. A del, which has no data, is
  // small and read whole. Null when f is not there or holds no object.
  function readProposalHead(f) {
    const s = readStart(f, TRASH_HEAD);
    if (!s) return null;
    const top = keysUpTo(s.text, 0, 'data');
    if (top) return top.head;
    try { const v = JSON.parse(s.whole ? s.text : readText(f)); return isObject(v) ? v : null; } catch (e) { if (e instanceof SyntaxError) return null; throw e; }
  }
  // Writes the record in file f again, durably, with the head fn(head) gives for the head it holds (every key but
  // data, as stored: nothing filled in), and its data as the text it is, data last; the data is never parsed. False,
  // and nothing written, when f is not there or holds no record.
  function rewriteHead(f, fn) {
    const text = readText(f), parts = partsOfText(text);
    if (!parts) return false;
    const head = { ...fn(parts.head) };
    delete head.data;
    const keys = JSON.stringify(head);
    writeTextDurable(f, [(keys === '{}' ? '{' : keys.slice(0, -1) + ',') + '"data":', text.slice(parts.data.start, parts.data.end), '}']);
    return true;
  }

  // The revision of the record in file f, read from its first n bytes and its last 64, without reading the rest: the
  // repair at an account's first request reads every chat this way, and a chat can be hundreds of MB. Null when
  // those bytes cannot tell it (see revOfText): then the file is read whole (readHead).
  function revOf(f, n = REV_BYTES) {
    let fd;
    try {
      fd = fs.openSync(f, 'r');
      const st = fs.fstatSync(fd);
      if (!st.isFile()) return null;
      const cut = st.size > n, start = Buffer.alloc(Math.min(st.size, n));
      if (readAt(fd, start, 0) < start.length) return null;
      let end = start.subarray(Math.max(0, start.length - TAIL));
      if (cut) { end = Buffer.alloc(TAIL); if (readAt(fd, end, st.size - TAIL) < TAIL) return null; }
      return endsRecord(end.toString('latin1')) ? revOfStart(start.toString('utf8')) : null;
    } catch { return null; } finally { if (fd !== undefined) try { fs.closeSync(fd); } catch { /* it was read */ } }
  }

  // The head of the trash entry in file f (trashHeadOfText): who deleted the chat, when, and the head of its record,
  // read from its first 16 KB; whole only when those do not tell (a head longer than that, keys in another order). A
  // trash entry is the record file of a deleted chat as it was, so it can be tens of MB: the clean-up and the list of
  // the trash read every entry this way. Null when f is not there or is no trash entry.
  // A read the disk refuses throws (readStart).
  function readTrashHead(f) {
    const s = readStart(f, TRASH_HEAD);
    if (!s) return null;
    return trashHeadOfText(s.text, s.whole) || (s.whole ? null : trashHeadOfText(readText(f)));
  }
  // The trash entry in file f, read whole (trashOfText): its record's data as the text it is. Null as readTrashHead.
  const readTrash = f => trashOfText(readText(f));

  return { readJson, readJsonIfThere, writeJson, exists, remove, names, namesStrict, modified, writeJsonDurable, writeTextDurable, readText, removeDurable, rename, size, readHead, readHeadStart, readProposalHead, rewriteHead, revOf, readTrashHead, readTrash };
};

// ---- the head of a record, read from its text ----
// A record is {rev, by, wid, k, hist, shas, at, data}, with data the last key (3.1). Its head is read without parsing
// its data, which can be tens of megabytes: the text is scanned for where each value of the record begins and ends,
// the small values are parsed, and the data is handed back as the slice of the text it is (text), as the server
// copies it into its answers. A record of today's format ({rev, data} or {rev, size, data}) reads with by 'p0:', wid
// '', hist [], shas [], and k as kOf(data, '') says: for that the keys of the data are scanned, not parsed. A record
// written by hand with data elsewhere than last reads the same way. Gives null for what is no record.

const isSpace = c => c === 32 || c === 10 || c === 13 || c === 9;
const skipSpace = (t, i) => { while (i < t.length && isSpace(t.charCodeAt(i))) i++; return i; };
// Where the string that starts at t[i] (a quote) ends: just after its closing quote; -1 when it does not end.
function stringEnd(t, i) {
  for (let j = i + 1; ;) {
    const q = t.indexOf('"', j);
    if (q < 0) return -1;
    let slashes = 0;
    for (let k = q - 1; t.charCodeAt(k) === 92; k--) slashes++;
    if (slashes % 2 === 0) return q + 1;
    j = q + 1;
  }
}
// Where the value that starts at t[i] ends; -1 when no value ends there. Inside an object or a list only the quotes
// and the brackets are looked at, so a long text is passed over with indexOf.
function valueEnd(t, i) {
  const c = t.charCodeAt(i);
  if (c === 34) return stringEnd(t, i);
  if (c === 123 || c === 91) {
    const marks = /["{}[\]]/g;
    let depth = 0;
    for (marks.lastIndex = i; ;) {
      const m = marks.exec(t);
      if (!m) return -1;
      const d = m[0];
      if (d === '"') { const e = stringEnd(t, m.index); if (e < 0) return -1; marks.lastIndex = e; }
      else if (d === '{' || d === '[') depth++;
      else if (--depth === 0) return m.index + 1;
    }
  }
  let j = i;      // a number, true, false or null: up to the next comma, bracket or space
  while (j < t.length) { const d = t.charCodeAt(j); if (d === 44 || d === 125 || d === 93 || isSpace(d)) break; j++; }
  return j > i ? j : -1;
}
// The members of the object that starts at t[i] ('{'): [{key, start, end}] of each value, and where the object ends.
function membersOf(t, i) {
  const list = [];
  let j = skipSpace(t, i + 1);
  if (t.charCodeAt(j) === 125) return { list, end: j + 1 };
  for (;;) {
    if (t.charCodeAt(j) !== 34) return null;
    const keyEnd = stringEnd(t, j);
    if (keyEnd < 0) return null;
    const key = JSON.parse(t.slice(j, keyEnd));
    j = skipSpace(t, keyEnd);
    if (t.charCodeAt(j) !== 58) return null;
    const start = skipSpace(t, j + 1), end = valueEnd(t, start);
    if (end < 0) return null;
    list.push({ key, start, end });
    j = skipSpace(t, end);
    if (t.charCodeAt(j) === 44) { j = skipSpace(t, j + 1); continue; }
    return t.charCodeAt(j) === 125 ? { list, end: j + 1 } : null;
  }
}
// Is the JSON value t.slice(start, end) truthy, read without parsing a long one?
function truthy(t, start, end) {
  const c = t[start];
  if (c === '"') return end - start > 2;
  if (c === '{' || c === '[') return true;
  return !!JSON.parse(t.slice(start, end));
}
// kOf(data, '') of the data that starts at t[start], from its keys enc and k.
function kOfText(t, start) {
  if (t[start] !== '{') return '';
  const top = membersOf(t, start);
  if (!top) return '';
  const last = key => top.list.filter(m => m.key === key).pop();
  const enc = last('enc'), k = last('k');
  const data = { enc: !!enc && truthy(t, enc.start, enc.end) };
  if (k && t[k.start] === '"') data.k = JSON.parse(t.slice(k.start, k.end));
  return kOf(data, '');
}
// The parts of a record's text: {head: every key but data, parsed, as stored; data: {start, end} of its value}; null
// for what is no record (no object, no data key, a value that does not end, text after the object).
function partsOfText(text) {
  if (typeof text !== 'string') return null;
  const i = skipSpace(text, 0);
  if (text.charCodeAt(i) !== 123) return null;
  let top;
  try { top = membersOf(text, i); } catch { return null; }
  if (!top || skipSpace(text, top.end) !== text.length) return null;
  const head = {};
  let data = null;
  try {
    for (const m of top.list) {
      if (m.key === 'data') data = m;
      else if (m.key !== '__proto__') head[m.key] = JSON.parse(text.slice(m.start, m.end));
    }
  } catch { return null; }
  return data ? { head, data } : null;
}
function headOfText(text) {
  const parts = partsOfText(text);
  if (!parts) return null;
  const { head, data } = parts;
  delete head.text;      // text is where the data goes
  let k = head.k;
  if (typeof k !== 'string') { try { k = kOfText(text, data.start); } catch { return null; } }
  return {
    ...head, by: typeof head.by === 'string' ? head.by : 'p0:', wid: typeof head.wid === 'string' ? head.wid : '', k,
    hist: Array.isArray(head.hist) ? head.hist : [], shas: Array.isArray(head.shas) ? head.shas : [],
    text: text.slice(data.start, data.end),
  };
}

// ---- the revision of a record, from its first bytes and its last ones ----
// What revOf reads of a record: its head, which comes before its data (3.1), is in the first REV_BYTES (32 entries of
// hist and the shas of a chat with many files are a few KB), and its end in the last TAIL.
const REV_BYTES = 65536, TAIL = 64;
// Reads buf.length bytes of fd from position at; how many there were.
function readAt(fd, buf, at) {
  let got = 0;
  while (got < buf.length) { const n = fs.readSync(fd, buf, got, buf.length - got, at + got); if (n <= 0) break; got += n; }
  return got;
}
// Does the text of a record end as one whose data is an object does, '}' and '}' with white space or none between?
// A file cut off where it was being written does not (nor does one whose data is no object: that one is read whole).
const endsRecord = end => /\}\s*\}\s*$/.test(end);
// The revision of the record whose text starts with t: the number its key rev holds before its key data, with every
// value before data whole in t; null when t does not show that (no object, data before rev, rev no number, a value
// before data that goes on past t: after it no comma comes). A record written by hand with rev after data reads
// null here, and whole by readHead.
function revOfStart(t) {
  try {
    let j = skipSpace(t, 0), rev = null;
    if (t.charCodeAt(j) !== 123) return null;
    j = skipSpace(t, j + 1);
    for (;;) {
      if (t.charCodeAt(j) !== 34) return null;
      const keyEnd = stringEnd(t, j);
      if (keyEnd < 0) return null;
      const key = JSON.parse(t.slice(j, keyEnd));
      j = skipSpace(t, keyEnd);
      if (t.charCodeAt(j) !== 58) return null;
      const start = skipSpace(t, j + 1);
      if (key === 'data') return Number.isFinite(rev) ? rev : null;
      const end = valueEnd(t, start);
      if (end < 0) return null;
      if (key === 'rev') rev = JSON.parse(t.slice(start, end));
      j = skipSpace(t, end);
      if (t.charCodeAt(j) !== 44) return null;      // the object ends, or something else comes, before data
      j = skipSpace(t, j + 1);
    }
  } catch { return null; }
}
// revOf on a record's whole text (the fakes of the unit tests read their records so).
const revOfText = text => (typeof text === 'string' && endsRecord(text.slice(-TAIL)) ? revOfStart(text) : null);

// ---- a trash entry, read from its text ----
// A trash entry (3.1: trash/<id>@<rev>.json) is {at, by, rec}: when a chat was deleted, who deleted it, and its record
// file as it was, text for text, as the last key (accounts.js writes it so). Its head, {at, by, rec: the head of the
// record}, comes before the record's data, so it is read from the first bytes of the file; the data is never parsed.
// at: a moment, null when it is no number; by: a text, '' when it is none. The record's head is filled in as headOfText
// fills it for a record of the version before, but for k: the k its head holds, or null when it holds none (a record of
// the version before, whose k is kOf of its data: trashOfText reads that from the data's keys).
const TRASH_HEAD = 16384;
const momentOf = v => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const textOrNone = v => (typeof v === 'string' ? v : '');
const filledHead = (head, k) => ({ ...head, by: typeof head.by === 'string' ? head.by : 'p0:', wid: typeof head.wid === 'string' ? head.wid : '', k,
  hist: Array.isArray(head.hist) ? head.hist : [], shas: Array.isArray(head.shas) ? head.shas : [] });
// The keys of the object that starts at t[i], each parsed, up to the key stop: {head, at: where the value of stop begins};
// null when t does not show that much (no object, it ends before stop, a value goes on past the end of t). A value
// must be followed by a comma, so a number cut off where t ends is never taken for the whole number.
function keysUpTo(t, i, stop) {
  try {
    let j = skipSpace(t, i);
    if (t.charCodeAt(j) !== 123) return null;
    j = skipSpace(t, j + 1);
    const head = {};
    for (;;) {
      if (t.charCodeAt(j) !== 34) return null;
      const keyEnd = stringEnd(t, j);
      if (keyEnd < 0) return null;
      const key = JSON.parse(t.slice(j, keyEnd));
      j = skipSpace(t, keyEnd);
      if (t.charCodeAt(j) !== 58) return null;
      const start = skipSpace(t, j + 1);
      if (key === stop) return { head, at: start };
      const end = valueEnd(t, start);
      if (end < 0) return null;
      if (key !== '__proto__') head[key] = JSON.parse(t.slice(start, end));
      j = skipSpace(t, end);
      if (t.charCodeAt(j) !== 44) return null;
      j = skipSpace(t, j + 1);
    }
  } catch { return null; }
}
// The head of a trash entry from the text its file starts with: its first bytes, or (whole) all of it, which is then
// read whole when its first keys do not tell (at after rec, a head longer than the bytes read). Null for what is no
// trash entry, or when the bytes do not tell and are not the whole file. The k of the record is the k its head holds,
// else the k the entry holds beside at and by (accounts.js writes it when it moves a record to the trash, so a record
// of the version before needs no whole read either), else null.
function trashHeadOfText(t, whole = true) {
  if (typeof t !== 'string') return null;
  const top = keysUpTo(t, 0, 'rec'), rec = top && Object.prototype.hasOwnProperty.call(top.head, 'at') ? keysUpTo(t, top.at, 'data') : null;
  if (rec) {
    delete rec.head.text;
    const k = typeof rec.head.k === 'string' ? rec.head.k : typeof top.head.k === 'string' ? top.head.k : null;
    return { at: momentOf(top.head.at), by: textOrNone(top.head.by), rec: filledHead(rec.head, k) };
  }
  const entry = whole ? trashOfText(t) : null;
  if (!entry) return null;
  const head = { ...entry.rec };
  delete head.text;
  return { at: entry.at, by: entry.by, rec: head };
}
// A trash entry from its whole text: {at, by, rec}, rec the head of its record as headOfText reads it (its data as the
// text it is, k as 3.1 says); null for what is no trash entry (no object, no record in it, text after it, cut off).
function trashOfText(t) {
  if (typeof t !== 'string') return null;
  const i = skipSpace(t, 0);
  if (t.charCodeAt(i) !== 123) return null;
  let top;
  try { top = membersOf(t, i); } catch { return null; }
  if (!top || skipSpace(t, top.end) !== t.length) return null;
  const last = key => top.list.filter(m => m.key === key).pop(), at = last('at'), by = last('by'), rec = last('rec');
  const head = rec ? headOfText(t.slice(rec.start, rec.end)) : null;
  if (!head) return null;
  try { return { at: at ? momentOf(JSON.parse(t.slice(at.start, at.end))) : null, by: by ? textOrNone(JSON.parse(t.slice(by.start, by.end))) : '', rec: head }; }
  catch { return null; }
}

// The head of a record from the text its file starts with (its first bytes), without its data: the keys before data,
// filled in as headOfText fills them. Only for a record whose head holds its shas and its k (one Release 1 wrote): a
// record of the version before has its k in its data, and a put compares with its data, so it is read whole. Null
// when the text does not show that much.
function headStartOfText(t) {
  const top = typeof t === 'string' ? keysUpTo(t, 0, 'data') : null;
  if (!top || !Array.isArray(top.head.shas) || typeof top.head.k !== 'string') return null;
  delete top.head.text;      // text is where the data goes
  return filledHead(top.head, top.head.k);
}
// The k of the record whose whole text this is (3.1): the k its head holds, read from its first keys, else kOf(data, '')
// from the keys of its data (headOfText). Null for what is no record.
function kOfRecordText(t) {
  const top = typeof t === 'string' ? keysUpTo(t, 0, 'data') : null;
  if (top && typeof top.head.k === 'string') return top.head.k;
  const head = headOfText(t);
  return head ? head.k : null;
}

module.exports.headOfText = headOfText;
module.exports.headStartOfText = headStartOfText;
module.exports.kOfRecordText = kOfRecordText;
module.exports.keysUpTo = keysUpTo;
module.exports.trashHeadOfText = trashHeadOfText;
module.exports.trashOfText = trashOfText;
module.exports.revOfText = revOfText;
