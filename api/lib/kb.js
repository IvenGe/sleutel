'use strict';
// Knowledge files of projects: one record per file (sealed by the browser when encryption is on). Here: the
// routes to list them, and to read, save and remove one. The server keeps them and never looks inside.
const fs = require('fs');
const path = require('path');

// The most project files one account keeps on the server.
const MAX_DOCS = 1000;
// What sync leaves free on the disk at the least (storage.js FLOOR): a file kept again as the lock now is goes up to it.
const SYNC_FLOOR = 64 * 1024 * 1024;
// How much of the start of a record the list reads to see that it is whole (files.revOf), as readProposalHead reads its head.
const HEAD_BYTES = 16384;

// nextRev(): the next revision number. The room on the disk, all three optional (a part built without them refuses
// nothing): free(dir): the free space of the data disk in bytes (file-store.js free); minFree: what a save must leave
// free, as the server files keep it (FILES_MIN_FREE_MB); quota: the bytes of project files one account keeps
// (FILES_QUOTA_MB, or 2,048 MB when the file store is off). Server files and project files are counted apart: neither
// takes room from the other's quota.
module.exports = function createKb({ files, nextRev, free = null, minFree = 0, quota = Infinity }) {
  const ONE = /^\/kb\/([A-Za-z0-9_-]{4,64})$/;
  const fileOf = (a, id) => path.join(a.dir, 'kb', id + '.json');
  // Why a record of bytes cannot be written as file id now, or null: the disk would be left under its minimum ('disk'),
  // or the account's other project files (their sizes on the disk, never read) and this one would be more than the quota
  // or more than MAX_DOCS files ('quota'), also when it is the account's only one. A record that replaces one counts with
  // its new size only. One kept again as the lock now is has an allowance: sealed as encryption is turned on it goes up
  // again about a third larger (core/seal.js), and refused, its readable copy would stay on the server after the person
  // was told that encryption is on. Such a record is held to the floor of sync on what it adds (storage.js: the last
  // SYNC_FLOOR bytes, or minFree if that is lower), and may take the account to half again its quota; the disk is still
  // never written full. The allowance is measured on from, the size the file had when it was last checked as a new one
  // (or, in a record that holds none, the size it has): kept again, a record is sealed (data.enc, as core/wire.js wrap
  // sends it) at most half again that size, and readable no larger than that, past the few bytes of its revision
  // (readable again as encryption is turned off, sealed again with a new passphrase). Any other save is checked as a new
  // one is. A record kept again larger than from keeps from in its head, so that saves in turn readable and sealed, or a
  // few bytes larger each time, cannot take the allowance again and grow it by steps past the quota or under the
  // minimum of the disk. Of the old record only its head is read (files.js readProposalHead: the keys before data, from
  // its first bytes; its data never), and only when the save may keep it again.
  // Gives { full, from }: full, why it cannot be written, or null; from, the from the record written keeps (undefined: none).
  const headOf = f => { try { return files.readProposalHead(f); } catch { return null; } };   // a read the disk refuses: no allowance
  const MARK = n => Buffer.byteLength(`"from":${n},`);       // what from adds to a record
  // The bytes of file f on the disk, as the quota counts them: 0 when it is not there. files.size gives 0 also for a stat
  // the disk refuses (EIO), which let a save pass the quota on sizes taken for nothing; so a 0 is asked of the disk once
  // more, and a refusal throws: the save fails (500) and writes nothing, as for a listing the disk refuses.
  function bytesOf(f) {
    const n = files.size(f);
    if (n > 0) return n;
    try { return fs.statSync(f).size; } catch (e) { if (e.code === 'ENOENT' || e.code === 'ENOTDIR') return 0; throw e; }
  }
  function noRoom(a, id, bytes, sealed) {
    const f = fileOf(a, id), old = bytesOf(f);
    let again = false, from;
    const h = old > 0 && bytes <= old * 1.5 + 4096 ? headOf(f) : null;
    if (h) {
      const base = Number.isSafeInteger(h.from) && h.from > 0 ? h.from : old;
      if (bytes <= base) again = true;                       // no larger than it was checked at: it is its own measure from now on
      else if (bytes + MARK(base) <= (sealed ? base * 1.5 + 4096 : base + 64)) { again = true; from = base; bytes += MARK(base); }
    }
    const full = why => ({ full: why, from });
    if (free && free(a.dir) - (again ? Math.max(0, bytes - old) : bytes) < (again ? Math.min(SYNC_FLOOR, minFree) : minFree)) return full('disk');
    // A listing the disk refuses throws (files.namesStrict): the save fails (500) and writes nothing, never passing the
    // quota on a list taken for empty. A folder that is not there is empty.
    const dir = path.join(a.dir, 'kb'), others = files.namesStrict(dir).filter(f => f.endsWith('.json') && f !== id + '.json');
    if (others.length + 1 > MAX_DOCS) return full('quota');
    const most = again ? quota * 1.5 : quota;
    let used = bytes;
    if (used > most) return full('quota');
    for (const f of others) { used += bytesOf(path.join(dir, f)); if (used > most) return full('quota'); }
    return full(null);
  }
  // What the list says of one record: its revision and size (the length of its data) from its head (PUT writes { rev,
  // size, from?, data }, data last: readProposalHead reads the keys before data from the first bytes of the file, never
  // the data), and, from the disk, its size there (bytes, what the quota counts) and when it was last written (at, ms).
  // The head is taken only from a record that is whole (files.revOf: its first bytes give the same rev, and its last
  // bytes end it as a record does); any other (cut off where it was being written, keys in another order, a head that
  // could not be read, data that is no object) is read whole, as before heads were read, and one that cannot be read at
  // all is left out, as GET /kb/<id> answers 404 for it. When the stat of the record fails, its entry says neither bytes
  // nor at: never at 0, which would read as a file sent in 1970.
  function entryOf(dir, f) {
    const file = path.join(dir, f);
    let r = headOf(file);
    if (!r || r.rev === undefined || files.revOf(file, HEAD_BYTES) !== r.rev) r = files.readJson(file, null);
    if (!r || typeof r !== 'object') return null;
    const at = files.modified(file), e = { id: f.slice(0, -5), rev: r.rev, size: r.size || 0 };
    return at > 0 ? { ...e, bytes: files.size(file), at: Math.floor(at) } : e;
  }
  const routes = [
    // { docs: [{ id, rev, size, bytes, at }], quota, most }: quota the bytes of project files the account may keep (null
    // when there is none), most MAX_DOCS; bytes and at are left out of an entry whose stat failed (entryOf). A listing
    // the disk refuses throws (500), never an empty list.
    ['GET', '/kb', ({ account: a, reply }) => {
      const dir = path.join(a.dir, 'kb'), out = [];
      for (const f of files.namesStrict(dir)) if (f.endsWith('.json')) { const e = entryOf(dir, f); if (e) out.push(e); }
      return reply(200, { docs: out, quota: Number.isFinite(quota) ? quota : null, most: MAX_DOCS });
    }],
    // A record that is not there, or cannot be read as one (cut off where it was written: a SyntaxError), is 'Not found'.
    // A read the disk refuses for a moment (EMFILE, EIO) throws (500): the page keeps the file's mark and asks again,
    // never taking the file for gone from the server.
    ['GET', ONE, ({ account: a, match, reply }) => {
      let r;
      try { r = files.readJsonIfThere(fileOf(a, match[1])); } catch (e) { if (!(e instanceof SyntaxError)) throw e; }
      return r ? reply(200, r) : reply(404, { error: 'Not found' });
    }],
    // After the body is read and before anything is written, the room: 507 { error: 'disk' } or { error: 'quota' }. The
    // record is { rev, size, data }, or { rev, size, from, data } when it keeps from (see noRoom), data always last.
    ['PUT', ONE, async ({ account: a, match, body, reply }) => {
      const b = await body(); if (b.data === undefined) return reply(400, { error: 'data missing' });
      const rev = nextRev(), size = JSON.stringify(b.data).length;
      const room = noRoom(a, match[1], Buffer.byteLength(JSON.stringify({ rev, size, data: b.data })), !!(b.data && typeof b.data === 'object' && b.data.enc));
      if (room.full) return reply(507, { error: room.full });
      files.writeJson(fileOf(a, match[1]), room.from === undefined ? { rev, size, data: b.data } : { rev, size, from: room.from, data: b.data });
      return reply(200, { rev });
    }],
    ['DELETE', ONE, ({ account: a, match, reply }) => { files.remove(fileOf(a, match[1])); return reply(200, { ok: true }); }],
  ];
  return { routes };
};
