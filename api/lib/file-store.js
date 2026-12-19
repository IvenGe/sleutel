'use strict';
// How the bytes of the files a person keeps on the server lie on disk (SERVER-FILES). Everything is inside the
// account folder, one folder per chat and one per file, so that a chat's files go by removing one folder and an
// account's files go with the account folder:
//   files/<chat>/<fid>.up/meta.json                 an upload under way
//   files/<chat>/<fid>.up/p<n>                      a part that arrived whole (its length and its sha checked)
//   files/<chat>/<fid>.up/p<n>.<pid>.<ms>.tmp       a part coming in (the temporary-name pattern of files.js)
//   files/<chat>/<fid>/meta.json, p0 ... p<last>    a finished file: never written again, only removed
//   files/<chat>/<name>.<pid>.<ms>.gone             a file or an upload being removed (what a stop in the middle left)
// meta.json {v: 1, chat, fid, size, part, parts, made, at, done}. The bytes are what the page sent: it encrypts every
// file with a key of its own that lives only in the chat, so no name, type or key is ever here. Parts stay files of
// their own: they are never joined (no second big write), and a read of a range goes across them. Folders are for the
// server alone (0700), files too (0600), and only makeUpload makes a folder: a part, a done or a removal never does,
// so a folder that was removed (a deleted account) never comes back in part.
// This is the only file that knows this. It does not know when a file goes or who may ask for it (chat-files.js).
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { partsOf, want: wantOf } = require('./file-rules');

// A folder whose fsync the file system does not offer (as files.js): its writes are as durable as that file system
// makes them. Any other failure of an fsync fails the write.
const NO_FOLDER_SYNC = new Set(['EINVAL', 'ENOTSUP', 'EISDIR', 'EPERM', 'EBADF']);
const LEFTOVER = /\.(\d+)\.(\d+)\.tmp$/;           // <name>.<pid>.<ms>.tmp, as files.js names its temporary files
const PART = /^p(0|[1-9][0-9]{0,3})$/;
const GONE = /\.(\d+)\.(\d+)\.gone$/;            // <name>.<pid>.<ms>.gone: a folder on its way out (remove)
const FULL = new Set(['ENOSPC', 'EDQUOT']);        // the disk (or the quota of the server's user) is full
const CHUNK = 65536;                               // what a read of a part holds at once

// files: lib/files.js (meta.json is written with it). now(): the clock. pid: the process, as temporary names carry it.
module.exports = function createFileStore({ files, now, pid }) {
  let stamp = 0;      // the ms in the last temporary name given out: never the same twice in this process
  const tmpOf = f => `${f}.${pid}.${(stamp = Math.max(stamp + 1, now()))}.tmp`;
  const enoent = f => Object.assign(new Error(`ENOENT: no such file or directory, '${f}'`), { code: 'ENOENT' });
  const names = f => { try { return fs.readdirSync(f); } catch { return []; } };
  const metaFile = f => path.join(f, 'meta.json');
  function syncFolder(dir) {
    let fd;
    try { fd = fs.openSync(dir, 'r'); fs.fsyncSync(fd); }
    catch (e) { if (!NO_FOLDER_SYNC.has(e.code)) throw e; }
    finally { if (fd !== undefined) fs.closeSync(fd); }
  }

  // ---- where things are ----
  // The folders of a chat (dir: the account folder) and, with a fid, of that file's upload and of the file itself.
  function where(dir, chat, fid) {
    const c = path.join(dir, 'files', chat);
    return { chat: c, up: fid === undefined ? undefined : path.join(c, fid + '.up'), file: fid === undefined ? undefined : path.join(c, fid) };
  }
  const chats = dir => names(path.join(dir, 'files'));          // the names in files/ (chat-files.js tells ids from others)
  const list = chatFolder => names(chatFolder);                 // the names in a chat folder
  const exists = f => fs.existsSync(f);
  const changed = f => files.modified(f);                       // when a folder was changed last; 0 when it is not there

  // ---- meta.json ----
  // The meta of an upload or a file; null when there is none or it is not one of ours.
  function readMeta(folder) {
    const m = files.readJson(metaFile(folder), null), int = Number.isSafeInteger;
    if (!m || typeof m !== 'object' || m.v !== 1 || !int(m.size) || m.size < 1 || !int(m.part) || m.part < 1 || m.parts !== partsOf(m.size, m.part)
      || !Number.isFinite(m.made) || !Number.isFinite(m.at) || !Number.isFinite(m.done) || m.done < 0) return null;
    return m;
  }
  // Writes meta into a folder that is there (durable: fsynced, for a create and a done; else as files.writeJson, for
  // the time of the last part or resume). A folder that is not there is not made: ENOENT.
  function writeMeta(folder, meta, durable = false) {
    if (!fs.existsSync(folder)) throw enoent(folder);
    (durable ? files.writeJsonDurable : files.writeJson)(metaFile(folder), meta);
  }
  // A new upload: the one place that makes folders (files/, files/<chat>, <fid>.up, for the server alone), each put on
  // the disk in the folder above it, then its meta.json, durably.
  function makeUpload(folder, meta) {
    const made = fs.mkdirSync(folder, { recursive: true, mode: 0o700 });
    if (made) for (let d = folder; ; d = path.dirname(d)) { syncFolder(path.dirname(d)); if (d === made || d === path.dirname(d)) break; }
    files.writeJsonDurable(metaFile(folder), meta);
  }

  // ---- parts ----
  // The numbers of the parts that are there, ascending.
  const present = folder => names(folder).filter(n => PART.test(n)).map(n => Number(n.slice(1))).sort((a, b) => a - b);
  // The numbers of the parts that are not there with exactly the bytes they must hold.
  function missing(folder, meta) {
    const out = [];
    for (let n = 0; n < meta.parts; n++) {
      let size = -1;
      try { const st = fs.statSync(path.join(folder, 'p' + n)); if (st.isFile()) size = st.size; } catch { /* not there */ }
      if (size !== wantOf(meta.size, meta.part, n)) out.push(n);
    }
    return out;
  }
  // Part n of the upload in folder, read from req (the request, as a stream) chunk by chunk, so that memory holds one
  // chunk: into a temporary file opened with 'wx', hashed while it is written; then, when exactly want bytes came and
  // their sha256 is sha, fsynced, renamed to p<n> (a part sent again replaces the one there), the folder fsynced, and
  // the time of the upload moved on in its meta.json. What it came to:
  //   'ok'       the part is stored
  //   'length'   the body ended short or ran over (it is read to its end all the same, not kept, so the caller hears why)
  //   'sha'      the bytes are not the ones the sha says
  //   'gone'     the upload's folder is not there (any more): it is not made again
  //   'disk'     the disk is full
  //   'aborted'  the caller left before the end: there is nobody to answer
  // Whatever it comes to but 'ok', no temporary file stays and nothing of the part counts. Another failure of the disk
  // is thrown, once the body is read, with the temporary file gone.
  async function writePart(folder, n, req, { want, sha }) {
    const final = path.join(folder, 'p' + n), tmp = tmpOf(final), hash = crypto.createHash('sha256');
    let fd, failure = null, wrote = 0, over = false;
    const drop = () => {
      if (fd !== undefined) { try { fs.closeSync(fd); } catch { /* closed */ } fd = undefined; }
      try { fs.unlinkSync(tmp); } catch { /* not there */ }
    };
    try { fd = fs.openSync(tmp, 'wx', 0o600); } catch (e) { failure = e; }
    try {
      for await (const chunk of req) {
        if (failure || over) continue;                           // read to its end, not kept
        if (wrote + chunk.length > want) { over = true; drop(); continue; }
        try { for (let at = 0; at < chunk.length;) at += fs.writeSync(fd, chunk, at, chunk.length - at); }
        catch (e) { failure = e; drop(); continue; }
        hash.update(chunk); wrote += chunk.length;
      }
    } catch { drop(); return 'aborted'; }
    const fail = e => { drop(); if (e.code === 'ENOENT') return 'gone'; if (FULL.has(e.code)) return 'disk'; throw e; };
    if (failure) return fail(failure);
    if (over || wrote !== want) { drop(); return 'length'; }
    if (hash.digest('hex') !== sha) { drop(); return 'sha'; }
    try { fs.fsyncSync(fd); fs.closeSync(fd); fd = undefined; fs.renameSync(tmp, final); }
    catch (e) { return fail(e); }
    syncFolder(folder);
    // The part is stored; the time of the upload only moves on. A disk with room for the part but not for that (or
    // any failure of it) leaves no temporary meta behind; only a full disk is no failure of the part.
    const meta = readMeta(folder);
    if (meta) {
      try { files.writeJson(metaFile(folder), { ...meta, at: now() }); }
      catch (e) { for (const n of leftovers(folder)) if (n.startsWith('meta.json.')) removeName(folder, n); if (!FULL.has(e.code)) throw e; }
    }
    return 'ok';
  }
  // A finished upload: its meta (with done) written durably, the folder renamed from <fid>.up to <fid>, and the chat
  // folder fsynced. A crash between the two leaves an upload whose meta says done: the next done or sweep finishes it.
  function finish(from, to, meta) {
    writeMeta(from, meta, true);
    fs.renameSync(from, to);
    syncFolder(path.dirname(to));
  }

  // A copy of a finished file (from) as another file (to: of another chat, or under another fid), for a chat that keeps
  // the references of another one under a new id (a branch, a duplicate, an import): made as an upload (up, with meta)
  // whose parts are hard links to the parts of from, then finished as finish does (with done). A finished file is never
  // written again, only removed, so the two can share their parts: the copy takes no room on the disk, and removing
  // one leaves the other whole. A stop before the end leaves an upload (meta done 0), which goes after 24 hours like
  // any unfinished one. What it came to: 'ok'; 'gone' when a part of from is not there; 'disk' when the disk is full
  // (a folder of many links can need a block). Then, and when anything else fails (thrown), nothing of it stays.
  function copy(from, up, to, meta, done) {
    try {
      makeUpload(up, meta);
      for (let n = 0; n < meta.parts; n++) fs.linkSync(path.join(from, 'p' + n), path.join(up, 'p' + n));
      syncFolder(up);
      finish(up, to, done);
      return 'ok';
    } catch (e) {
      try { remove(up); } catch { /* the sweep takes it after 24 hours */ }
      if (e.code === 'ENOENT') return 'gone';
      if (FULL.has(e.code)) return 'disk';
      throw e;
    }
  }

  // ---- reading ----
  // Bytes start to end (included) of a finished file onto res, part by part and chunk by chunk, as fast as res takes
  // them (backpressure: never more than a chunk in memory). The head of the answer is written by the caller. What it
  // came to: 'done' (res is ended), 'left' (the caller went away), 'broken' (a part is not there or is short: the
  // connection is broken off, so the caller sees an answer that stopped, never a short one taken for whole).
  async function stream(folder, meta, start, end, res) {
    let left = false;
    const onClose = () => { left = true; };
    res.on('close', onClose);
    const away = () => left || res.destroyed;
    try {
      if (away()) return 'left';
      for (let n = Math.floor(start / meta.part); n <= Math.floor(end / meta.part); n++) {
        const base = n * meta.part, from = Math.max(start, base) - base, to = Math.min(end, base + meta.part - 1) - base, file = path.join(folder, 'p' + n);
        let fd, got = 0;
        try { fd = fs.openSync(file, 'r'); } catch { res.destroy(); return 'broken'; }
        const rs = fs.createReadStream(file, { fd, start: from, end: to, highWaterMark: CHUNK });
        try {
          for await (const chunk of rs) {
            if (away()) return 'left';                           // leaving the loop closes the part
            got += chunk.length;
            if (!res.write(chunk)) await new Promise(go => { const on = () => { res.off('drain', on); res.off('close', on); go(); }; res.on('drain', on); res.on('close', on); });
          }
        } catch { res.destroy(); return 'broken'; }
        if (got !== to - from + 1) { res.destroy(); return 'broken'; }
      }
      if (away()) return 'left';
      res.end();
      return 'done';
    } finally { res.off('close', onClose); }
  }

  // ---- removing ----
  // Takes files' and uploads' folders away with all they hold, then each chat folder that is empty now. Gives, per
  // folder, whether it was there. Every folder is first renamed out of the way in one step (<name>.<pid>.<ms>.gone),
  // the renames are put on the disk with one fsync per chat folder (not one per file: removing the files of a chat is
  // one synchronous step, and each fsync can wait for the disk), and only then are the folders taken apart: a stop in
  // the middle (kill -9, a power cut, a docker stop) leaves .gone folders that the next sweep removes (removeGone),
  // never a file whose meta.json went before its parts, which nothing would list, count or remove. A rename that fails
  // stops the renaming: what was renamed before it is still put on the disk and taken apart, then the failure is thrown.
  function removeAll(folders) {
    const moved = [];
    let failed = null;
    for (const folder of folders) {
      const gone = `${folder}.${pid}.${(stamp = Math.max(stamp + 1, now()))}.gone`;
      try { fs.renameSync(folder, gone); moved.push(gone); }
      catch (e) { if (e.code !== 'ENOENT') { failed = e; break; } moved.push(null); }
    }
    const taken = moved.filter(Boolean), chatFolders = [...new Set(taken.map(g => path.dirname(g)))];
    for (const c of chatFolders) syncFolder(c);
    for (const g of taken) fs.rmSync(g, { recursive: true, force: true });
    for (const c of chatFolders) tidy(c);
    if (failed) throw failed;
    return moved.map(Boolean);
  }
  // One folder: false when it was not there.
  const remove = folder => removeAll([folder])[0];
  // Is a name in a chat folder what a removal cut short left? Takes it away (a name in chatFolder, nothing else).
  const isGone = name => GONE.test(name);
  function removeGone(chatFolder, name) { fs.rmSync(path.join(chatFolder, path.basename(name)), { recursive: true, force: true }); }
  // A chat folder that holds nothing goes; files/ itself stays.
  function tidy(chatFolder) { try { fs.rmdirSync(chatFolder); } catch { /* not empty, or not there */ } }
  // The temporary files in a folder (of parts or of meta.json) that a write left when it stopped, or that is under way.
  const leftovers = folder => names(folder).filter(n => LEFTOVER.test(n));
  function removeName(folder, name) { try { fs.unlinkSync(path.join(folder, path.basename(name))); } catch (e) { if (e.code !== 'ENOENT') throw e; } }

  // The free space of the data disk, in bytes, as the server's user may use it: read on the account folder, or the
  // nearest folder above it that is there. Infinity when the system cannot tell (the disk then answers with ENOSPC).
  function free(dir) {
    for (let d = path.resolve(dir); ; d = path.dirname(d)) {
      try { const s = fs.statfsSync(d); return s.bavail * s.bsize; }
      catch (e) { if (e.code !== 'ENOENT' && e.code !== 'ENOTDIR') return Infinity; }
      if (d === path.dirname(d)) return Infinity;
    }
  }

  return { where, chats, list, exists, changed, readMeta, writeMeta, makeUpload, present, missing, writePart, finish, copy, stream, remove, removeAll, isGone, removeGone, tidy, leftovers, removeName, free };
};
