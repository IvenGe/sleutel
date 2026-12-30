'use strict';
// The nightly copy of the data folder (BACKUP_DIR, BACKUP_KEEP, BACKUP_HOUR): once a day from the hour on (UTC) DATA_DIR is
// copied into BACKUP_DIR/<YYYY-MM-DD>, under <date>.part until every file of it is on the disk; the newest BACKUP_KEEP stay.
const fs = require('fs');
const path = require('path');

const MiB = 1024 * 1024, DAY = 86400e3;
const COPY = /^\d{4}-\d{2}-\d{2}$/;              // a whole copy, named by its day (UTC); nothing else in BACKUP_DIR is ever removed
const PART = /^\d{4}-\d{2}-\d{2}\.(part|gone)$/; // a copy being made or taken away, or what a stop in the middle left
const LEFTOVER = /\.\d+\.\d+\.tmp$/;             // a write under way: <name>.<pid>.<ms>.tmp (files.js, file-store.js)
const GONE = /\.\d+\.\d+\.gone$/;                // a file or an upload being removed: <name>.<pid>.<ms>.gone (file-store.js)
const FULL = new Set(['ENOSPC', 'EDQUOT']);      // the disk (or the quota of the server's user) is full
const NO_LINK = new Set(['EXDEV', 'EPERM', 'EMLINK']);       // a link the file system will not make: the file is copied instead
const NO_FOLDER_SYNC = new Set(['EINVAL', 'ENOTSUP', 'EISDIR', 'EPERM', 'EBADF']);     // a folder whose fsync is not offered (as files.js)
const CHECK_EVERY = 64 * MiB;                    // the free space is asked again after this much was copied
const GIVE_WAY_EVERY = 10 * 60e3;                // a copy gives way to the data at most this often
const dayOf = t => new Date(t).toISOString().slice(0, 10);
// What a failure is said by: its code, never its message (which names a path, and a path under users/ names an account,
// a chat and a file).
const codeOf = e => (e && typeof e.code === 'string' && /^[A-Z][A-Z0-9_]{1,30}$/.test(e.code) ? e.code : 'error');
const diskFull = () => Object.assign(new Error('the disk is too full for a copy'), { code: 'ENOSPC' });
// An upload under way: users/<account>/files/<chat>/<fid>.up with its meta.json and the parts that came (file-store.js);
// install.sh's copy of the data leaves it out too. The file it becomes is copied once it is whole.
const uploading = rel => rel.length === 5 && rel[0] === 'users' && rel[2] === 'files' && rel[4].endsWith('.up');

// dataDir: DATA_DIR. dir, keep, hour: config.backup (no dir, or keep 0: no copy is made at all). reserve: the free space a
// copy never takes the disk under (FILES_MIN_FREE_MB and a gigabyte). free(dir): the free bytes of the disk of a folder
// (file-store.js free). now: the clock; log: never told a path or an address. fsp: fs.promises (a test fails or holds a
// call of it).
function createBackup({ dataDir, dir, keep, hour, reserve, now, log = () => {}, fsp = fs.promises, free }) {
  if (!dir || !(keep > 0)) return { tick: async () => {}, state: () => ({ set: false }) };
  let busy = null, first = true, inside = null, saidInside = false, last = null, lastError = null, gaveWayAt = null, saidLow = '';
  const tried = new Set();         // the days a copy was begun in this process: a copy that stopped is not tried again that day
  const room = () => { try { return free(dir); } catch { return Infinity; } };

  // Where a path really is: the real path of the nearest folder of it that is there, and the rest of the path after that.
  async function real(p) {
    const rest = [];
    for (let at = path.resolve(p); ; at = path.dirname(at)) {
      try { return path.join(await fsp.realpath(at), ...rest); }
      catch (e) { if (e.code !== 'ENOENT' && e.code !== 'ENOTDIR') throw e; }
      if (at === path.dirname(at)) return path.resolve(p);
      rest.unshift(path.basename(at));
    }
  }
  const within = (a, b) => { const r = path.relative(a, b); return r === '' || (r !== '..' && !r.startsWith('..' + path.sep) && !path.isAbsolute(r)); };
  // A copy of the data folder inside itself would copy its copies, and one around it would hold the data in a copy of
  // itself: neither is ever made. Looked at on every round, as a link can be changed while the API runs.
  async function isInside() { const [d, b] = await Promise.all([real(dataDir), real(dir)]); return within(d, b) || within(b, d); }

  async function entries() {
    try { return await fsp.readdir(dir, { withFileTypes: true }); } catch (e) { if (e.code === 'ENOENT') return []; throw e; }
  }
  const wholes = async () => (await entries()).filter(e => e.isDirectory() && COPY.test(e.name)).map(e => e.name).sort();
  // The seq of a copy: its place in the order the copies were made (backup.json), 0 for one without it.
  async function seqOf(name) {
    try { const j = JSON.parse(await fsp.readFile(path.join(dir, name, 'backup.json'), 'utf8')); return Number.isSafeInteger(j && j.seq) && j.seq > 0 ? j.seq : 0; }
    catch { return 0; }
  }
  // The whole copies as [{ name, seq }] in the order they were made, the last made last. Not by name: a clock set ahead
  // for a moment (a server that starts before its clock is put right) names a copy after a day to come, which by name
  // would stay the newest for as long, be the copy every later one is linked to, and be the one a low disk keeps.
  async function made() {
    const list = await Promise.all((await wholes()).map(async name => ({ name, seq: await seqOf(name) })));
    return list.sort((a, b) => a.seq - b.seq || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  }
  // A whole copy goes by a rename to <date>.gone first: rm takes a folder away a file at a time, so a stop in the middle
  // (the update's docker stop, a kill, a power cut) leaves a .gone, which the next start takes away, and never a folder
  // with the name of a copy that is not whole.
  async function drop(name) {
    const gone = path.join(dir, name + '.gone');
    await fsp.rename(path.join(dir, name), gone);
    await fsp.rm(gone, { recursive: true, force: true });
  }
  // What a copy stopped in the middle left (a restart, a power cut): only one API runs on the data folder (install.sh
  // stops the one before it first), so a part that is there and not of this round is a leftover.
  async function leftovers() {
    for (const e of await entries()) {
      if (!e.isDirectory() || !PART.test(e.name)) continue;
      // One that cannot be taken away is never taken for a copy: it is said, and the copy of the day is still made.
      try { await fsp.rm(path.join(dir, e.name), { recursive: true, force: true }); }
      catch (r) { log(`what a nightly copy left could not be taken away (${codeOf(r)})`); }
    }
  }
  // The whole copy made last and what its backup.json says, for the owner's check after a restart.
  async function readLast() {
    const newest = (await made()).pop();
    if (!newest) return;
    const said = { name: newest.name };
    try {
      const j = JSON.parse(await fsp.readFile(path.join(dir, newest.name, 'backup.json'), 'utf8'));
      for (const k of ['at', 'took', 'files', 'copied', 'linked', 'bytes', 'seq']) if (Number.isFinite(j && j[k])) said[k] = j[k];
    } catch { /* a copy without a readable backup.json is still a copy */ }
    if (!last) last = said;
  }

  async function syncFile(f) {
    const h = await fsp.open(f, 'r');
    try { await h.sync(); } finally { await h.close(); }
  }
  async function syncFolder(d) {
    let h;
    try { h = await fsp.open(d, 'r'); await h.sync(); }
    catch (e) { if (!NO_FOLDER_SYNC.has(e.code)) throw e; }
    finally { if (h) await h.close(); }
  }
  // Has a file of the data folder the size and the time it had in the copy before (prev)? Then that file is linked into
  // the new copy and not copied again. utimes sets a time through a number of seconds, which can come back a fraction of
  // a microsecond off, so the times are compared to within a millisecond.
  async function same(prev, st) {
    try { const o = await fsp.lstat(prev); return o.isFile() && o.size === st.size && Math.abs(o.mtimeMs - st.mtimeMs) < 1; } catch { return false; }
  }
  // One regular file: linked to the copy before when it did not change, else copied, given the time of the original
  // and put on the disk. What goes while it is copied is passed over; a link or anything else is never followed.
  async function file(src, dst, prev, n) {
    let st;
    try { st = await fsp.lstat(src); } catch (e) { if (e.code === 'ENOENT') return; throw e; }
    if (!st.isFile()) return;
    if (prev && await same(prev, st)) {
      try { await fsp.link(prev, dst); n.files++; n.linked++; n.bytes += st.size; return; }
      catch (e) { if (!NO_LINK.has(e.code) && e.code !== 'ENOENT') throw e; }
    }
    // A file that takes what was copied past the next look is looked at first, with its own size: one file larger than
    // the gigabyte of margin in the reserve never takes the disk under what the file store keeps free.
    if (st.size >= CHECK_EVERY - n.since && room() - st.size < reserve) throw diskFull();
    try { await fsp.copyFile(src, dst, fs.constants.COPYFILE_EXCL); }
    catch (e) { if (e.code !== 'ENOENT') throw e; await fsp.rm(dst, { force: true }); return; }
    await fsp.utimes(dst, st.atimeMs / 1000, st.mtimeMs / 1000);
    await syncFile(dst);
    n.files++; n.copied++; n.bytes += st.size; n.since += st.size;
    // A copy never takes the disk under what the file store keeps free: the people's uploads come first.
    if (n.since >= CHECK_EVERY) { n.since = 0; if (room() < reserve) throw diskFull(); }
  }
  // One folder of the data (rel: its path in the data folder as parts), into dst, which is made for the server alone and
  // put on the disk once its names are in. A folder that goes meanwhile is passed over.
  async function folder(src, dst, prev, rel, n) {
    let list;
    try { list = await fsp.opendir(src); }
    catch (e) { if (rel.length && (e.code === 'ENOENT' || e.code === 'ENOTDIR')) return; throw e; }
    if (rel.length) { try { await fsp.mkdir(dst, { mode: 0o700 }); } catch (e) { await list.close().catch(() => {}); throw e; } }
    for await (const d of list) {
      const name = d.name, inner = [...rel, name];
      if (LEFTOVER.test(name) || GONE.test(name)) continue;
      if (!rel.length && name === 'backup.json') continue;       // what a copy put back left: each copy says what it is itself
      const from = path.join(src, name), to = path.join(dst, name), before = prev && path.join(prev, name);
      if (d.isDirectory()) { if (!uploading(inner)) await folder(from, to, before, inner, n); }
      else if (d.isFile()) await file(from, to, before, n);
    }
    await syncFolder(dst);
  }

  // The copy of day D, begun at t. Whole only once every file and folder of it, its backup.json and its name are on the
  // disk; a copy that stops leaves nothing of it, and the copies before it stay.
  async function copy(D, t) {
    const part = path.join(dir, D + '.part'), whole = path.join(dir, D), n = { files: 0, copied: 0, linked: 0, bytes: 0, since: 0 };
    let onDisk = true;
    try {
      await fsp.mkdir(dir, { recursive: true, mode: 0o700 });
      await leftovers();
      if (room() < reserve) throw diskFull();
      // Linked to the copy made last; seq puts this one after every copy there is.
      const order = await made(), prev = order.filter(x => x.name !== D).pop();
      const seq = order.reduce((most, x) => Math.max(most, x.seq), 0) + 1;
      await fsp.mkdir(part, { mode: 0o700 });
      await folder(dataDir, part, prev ? path.join(dir, prev.name) : null, [], n);
      const said = { at: t, took: now() - t, files: n.files, copied: n.copied, linked: n.linked, bytes: n.bytes, seq };
      const h = await fsp.open(path.join(part, 'backup.json'), 'wx', 0o600);
      try { await h.writeFile(JSON.stringify(said)); await h.sync(); } finally { await h.close(); }
      await syncFolder(part);
      await syncFolder(dir);
      await fsp.rename(part, whole);
      // Renamed, the copy is whole and counts. When the folder of the copies cannot be put on the disk now, that is said,
      // and the copies before it stay this night: the new name may not be on the disk yet.
      last = { name: D, ...said };
      try { await syncFolder(dir); } catch (e) { onDisk = false; log(`the folder of the nightly copies could not be put on the disk (${codeOf(e)})`); }
      log(`the nightly copy of the data is made: ${n.files} files, ${n.linked} of them linked to the copy before, ${Math.round(n.bytes / MiB)} MB, in ${Math.round(said.took / 1000)} s`);
    } catch (e) {
      const why = FULL.has(e && e.code) ? 'disk' : codeOf(e);
      lastError = { at: now(), why };
      try { await fsp.rm(part, { recursive: true, force: true }); } catch (r) { log(`what the nightly copy left could not be taken away (${codeOf(r)})`); }
      log(`the nightly copy of the data stopped (${why}); the copies before it are kept`);
      return;
    }
    // Of the whole copies, the keep made last stay (all of them this night when the new name may not be on the disk).
    if (!onDisk) return;
    const list = await made().catch(() => []);
    for (const { name } of list.slice(0, Math.max(0, list.length - keep))) {
      try { await drop(name); } catch (e) { log(`an old nightly copy could not be taken away (${codeOf(e)})`); }
    }
  }
  // The copies hold what people deleted (a file linked into several copies is freed only when its last copy goes), so the
  // disk can fill between two nights. When it is under the reserve, the copy made first goes, at most every ten minutes,
  // and the one made last always stays.
  async function giveWay(t) {
    if (gaveWayAt !== null && t >= gaveWayAt && t - gaveWayAt < GIVE_WAY_EVERY) return;
    if (!(room() < reserve)) return;
    const list = await made();
    if (list.length < 2) return;
    gaveWayAt = t;
    try { await drop(list[0].name); }
    catch (e) { log(`an old nightly copy could not be taken away (${codeOf(e)})`); return; }
    if (saidLow !== dayOf(t)) { saidLow = dayOf(t); log('the disk is low: the oldest nightly copies give way to the data (the newest is kept)'); }
  }

  // A folder of the copies that cannot be looked at (a link that leads nowhere, a disk that refuses) is tried again at each
  // tick; the owner's check says it, and the log says it once a day.
  let saidTrouble = '';
  function trouble(e) {
    const why = codeOf(e), day = dayOf(now());
    lastError = { at: now(), why };
    if (saidTrouble !== day + why) { saidTrouble = day + why; log(`the folder of the nightly copies could not be looked at (${why}); no copy is made until it can`); }
  }
  async function round() {
    const t = now();
    try { inside = await isInside(); } catch (e) { return trouble(e); }
    if (inside) {
      if (!saidInside) { saidInside = true; log('BACKUP_DIR is the data folder, inside it or around it: no nightly copy is made'); }
      return;
    }
    if (first) {
      first = false;
      try { await leftovers(); await readLast(); } catch (e) { log(`the folder of the nightly copies could not be read (${codeOf(e)})`); }
    }
    try { await giveWay(t); } catch (e) { return trouble(e); }
    const D = dayOf(t);
    if (new Date(t).getUTCHours() < hour || tried.has(D)) return;
    tried.add(D);
    if (tried.size > 40) tried.delete(tried.values().next().value);
    // Made before a restart, or the clock was set back to a day that has one. A folder that cannot be listed here is
    // said by the copy itself.
    if ((await wholes().catch(() => [])).includes(D)) return;
    await copy(D, t);
  }
  // From the API's start and its 30-second interval. Nothing while a copy runs: a second tick gets the round that runs.
  // Never throws.
  function tick() {
    if (!busy) busy = round().catch(e => log(`the nightly copy could not look at its folder (${codeOf(e)})`)).finally(() => { busy = null; });
    return busy;
  }

  // When the next copy is due: the hour of today when it has not come, else the hour of tomorrow once today's was begun.
  function nextAt(t) {
    const d = new Date(t), slot = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), hour);
    if (t < slot) return slot;
    return tried.has(dayOf(t)) || (last && last.name === dayOf(t)) ? slot + DAY : t;
  }
  // For the owner's check (owner.js health): no path, no address, no name of a file.
  function state() {
    return { set: true, keep, hour, last: last && { ...last }, lastError: lastError && { ...lastError }, next: inside ? null : nextAt(now()), why: inside ? 'inside' : null };
  }
  return { tick, state };
}

module.exports = { createBackup };
