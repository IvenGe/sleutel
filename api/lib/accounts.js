'use strict';
// Where the records of a user are: one folder per e-mail address (named after a hash of the address, so that no
// address shows in a path), with an index of the chats in it. And how an account is changed (change): one step that
// reads the index, lets a function decide, and writes what it decided durably and in the order a crash can be
// repaired from (SYNC-DESIGN 3.1, 3.2): the trash entries removed for good, the record files, the moves to the trash,
// the proposals of old pages, and the index last. The first request of each account in a process repairs what a crash
// left (repairPlan).
// Not here: what is kept in the folder and when (the routes and sync-rules.js decide that).
const path = require('path');
const crypto = require('crypto');
const { isId } = require('./ids');
const { repairPlan, renumbered } = require('./sync-rules');
// The lock of a record from its text (its head's k, or that of its data for a record of the version before).
const { kOfRecordText } = require('./files');

const isObject = x => !!x && typeof x === 'object' && !Array.isArray(x);
// The temporary file of a write, as files.js names it: <name>.<pid>.<ms>.tmp.
const LEFTOVER = /\.(\d+)\.(\d+)\.tmp$/;
// A name that stays inside its folder: no slash, no dot in front, no '..'.
const safeName = s => typeof s === 'string' && s.length <= 200 && /^[A-Za-z0-9_-][A-Za-z0-9_@.-]*$/.test(s) && !s.includes('..');
const refuse = what => { throw new TypeError(what); };

// The index of the account in folder dir: {chats: {}, deleted: {}} only when there is none. One that cannot be read
// for now (EMFILE, EIO) throws the disk's failure, and one that is no index (no JSON, or JSON of another kind) a
// SyntaxError: a change that took either for an empty index would write it back, and every tombstone, every listing
// and the account's counter would be gone for good (the repair puts a damaged one aside: repair).
function readIndex(files, dir) {
  const f = path.join(dir, 'index.json'), read = files.readJsonIfThere(f);
  if (read === undefined) return {};
  if (!isObject(read)) throw new SyntaxError(f + ' holds no index');
  return read;
}

// change(dir, fn) → what fn gives. It reads the index of the account in folder dir ({chats: {}, deleted: {}} when
// there is none; one that cannot be read fails the change before fn runs: readIndex), calls fn(idx, io), and then
// makes what fn asked for, each step written durably, in this order: the
// trash entries taken away for good (io.dropTrash: turning the lock on removes the plain ones, SYNC-DESIGN 3.3, and a
// crash after them leaves none beside a lock already written), the record files (io.write, io.renumber), the moves to
// the trash (io.moveToTrash), the proposals written (io.writeProposal) and taken away (io.removeProposal), and last the
// index, when fn changed it. fn is synchronous: Node runs one step at a
// time, so no other request of the account comes between its read and its writes; a fn that awaits would let one
// in, and is refused before anything is written (one API process per data folder: SYNC-DESIGN 3.1, 11.2). A change of
// an account inside a change of the same account is refused as well: the outer one would write back an index it read
// before the inner one wrote. When fn throws, nothing is written. io (usable only while fn runs):
//   dir, chatFile(id), blob(name)    where the records of the account are
//   readFile(file, d), readHead(file), readHeadStart(file), readTrashHead(file), readProposalHead(file), revOf(file),
//   readText(file), names(sub)       what is on disk now (files.readJson, files.readHead, the head of a record of
//                                    Release 1 from its first bytes, of a trash entry and of a proposal likewise,
//                                    files.revOf, files.readText, the names in a folder of the account). A read or a
//                                    listing the disk refuses throws, so fn never takes a record or a folder for gone
//                                    for one moment (files.namesStrict)
//   write(file, record)              a record file of the account (a chat, the settings, the projects)
//   writeText(file, text)            the same, the record given as the JSON text it is (a chat of 30 MB is not turned
//                                    into text again: storage.js)
//   renumber({id, rev})              chats/<id>.json takes revision rev and keeps its data as it is: its head as
//                                    sync-rules' renumbered makes it (the repair's renumbers have this shape)
//   moveToTrash({name, id, at, by, drop})   chats/<id>.json goes to trash/<name>.json as {at, by, k, rec}, rec the
//                                    record file text for text and k its lock (files.kOfRecordText), so that a list of
//                                    the trash and the plain entries are read from its first bytes, also for a record of
//                                    the version before; with drop the trash has that entry already, and the record
//                                    file only goes (repairPlan's moves and applyDelete's trash have this shape)
//   writeProposal(item)              legacy/<item.pid>.json (built by sync-rules' proposal())
//   removeProposal(pid)              legacy/<pid>.json goes (a proposal a newer page merged)
//   dropTrash(name)                  trash/<name>.json goes for good (a plain entry when the lock is turned on); one
//                                    that is not there is fine
// failed(dir): told when a step was written and a later one failed, so the folder may hold what only a repair puts
// right.
function createChange({ files, failed = () => {} }) {
  const busy = new Set();      // the folders of the accounts whose change is under way
  return function change(dir, fn) {
    if (typeof fn !== 'function') refuse('change takes a function (idx, io) => answer');
    if (/^Async/.test(fn.constructor && fn.constructor.name)) refuse('change takes a synchronous function: one that awaits lets other requests of the account in between its read and its writes');
    const key = path.resolve(dir);
    if (busy.has(key)) refuse('a change of this account is already under way: a change inside it would be overwritten by the index the outer one read');
    busy.add(key);
    try { return perform(dir, fn); } finally { busy.delete(key); }
  };
  function perform(dir, fn) {
    const idxFile = path.join(dir, 'index.json'), idx = readIndex(files, dir);
    if (!isObject(idx.chats)) idx.chats = {};
    if (!isObject(idx.deleted)) idx.deleted = {};
    const before = JSON.stringify(idx), drops = [], records = [], renumbers = [], moves = [], proposals = [], removals = [];
    let open = true;
    const inside = f => { if (!open) refuse('io of a change is used after its change is over'); return f; };
    const record = f => {
      const rel = typeof f === 'string' && f ? path.relative(path.resolve(dir), path.resolve(f)) : '';      // a data folder may be given relative (DATA_DIR=./data)
      if (!rel || rel.startsWith('..') || path.isAbsolute(rel) || rel === 'index.json') refuse('io.write takes a record file of the account in ' + dir + ', not ' + f);
      return f;
    };
    const pidOf = pid => (safeName(pid) ? pid : refuse('a proposal is named by its pid, which stays in legacy/: not ' + pid));
    const io = {
      dir, chatFile: id => path.join(dir, 'chats', id + '.json'), blob: name => path.join(dir, name + '.json'),
      readFile: (f, d) => files.readJson(f, d), readHead: f => files.readHead(f), readHeadStart: f => files.readHeadStart(f), readTrashHead: f => files.readTrashHead(f),
      readProposalHead: f => files.readProposalHead(f), revOf: f => files.revOf(f), readText: f => files.readText(f), names: sub => files.namesStrict(path.join(dir, sub)),
      write: (f, value) => { records.push([record(inside(f)), value, false]); },
      writeText: (f, text) => { if (!(typeof text === 'string' || (Array.isArray(text) && text.every(t => typeof t === 'string')))) refuse('io.writeText takes the text of a record, or its texts in order'); records.push([record(inside(f)), text, true]); },
      renumber: item => {
        inside(item);
        if (!isObject(item) || !isId(item.id) || !Number.isFinite(item.rev)) refuse('a renumber is {id, rev}, with an id that stays in chats/ and a revision');
        renumbers.push(item);
      },
      moveToTrash: move => {
        inside(move);
        if (!isObject(move) || !safeName(move.name) || !isId(move.id)) refuse('a move to the trash is {name, id, at, by, drop}, with a name and an id that stay in their folders');
        moves.push(move);
      },
      writeProposal: item => { inside(item); proposals.push([pidOf(isObject(item) ? item.pid : undefined), item]); },
      removeProposal: pid => { inside(pid); removals.push(pidOf(pid)); },
      dropTrash: name => { inside(name); drops.push(safeName(name) ? name : refuse('a trash entry is named <id>@<rev>, a name that stays in trash/: not ' + name)); },
    };
    let answer;
    try { answer = fn(idx, io); } finally { open = false; }
    if (answer && typeof answer.then === 'function') {
      Promise.resolve(answer).catch(() => {});      // refused: whatever it comes to is not waited for
      refuse('change takes a synchronous function, and this one gave a promise: nothing was written');
    }
    const after = JSON.stringify(idx);
    try {
      for (const name of drops) files.removeDurable(path.join(dir, 'trash', name + '.json'));
      for (const [f, value, text] of records) { if (text) files.writeTextDurable(f, value); else files.writeJsonDurable(f, value); }
      for (const { id, rev } of renumbers) files.rewriteHead(io.chatFile(id), head => renumbered(head, rev));
      for (const move of moves) {
        const from = io.chatFile(move.id);
        if (!move.drop) {
          const text = files.readText(from);
          if (text === null) continue;      // no file: nothing to move
          const k = kOfRecordText(text), lock = typeof k === 'string' ? `"k":${JSON.stringify(k)},` : '';
          files.writeTextDurable(path.join(dir, 'trash', move.name + '.json'), [`{"at":${JSON.stringify(move.at ?? null)},"by":${JSON.stringify(move.by ?? '')},${lock}"rec":`, text, '}']);
        }
        files.removeDurable(from);
      }
      for (const [pid, item] of proposals) files.writeJsonDurable(path.join(dir, 'legacy', pid + '.json'), item);
      for (const pid of removals) files.removeDurable(path.join(dir, 'legacy', pid + '.json'));
      if (after !== before) files.writeJsonDurable(idxFile, idx);
    } catch (e) { failed(dir); throw e; }
    return answer;
  }
}

// dir: the folder that holds the folders of all users. mayEnter(email): could this address still sign in, as far
// as the server can tell? awayDays: after so many days without a visit, the server does no more work for someone.
// log(...): where a failure is written down that does not stop the request. retryMs: how long a repair the disk
// refused waits before a read of that account tries it again. pid, started: the process and the moment it started,
// as the temporary files of its writes are named (files.js), so the repair can tell those another one left.
module.exports = function createAccounts({ dir: usersDir, files, now, mayEnter = () => true, awayDays = 30, log = () => {}, retryMs = 60000, pid = process.pid, started = now() }) {
  const userDir = email => path.join(usersDir, crypto.createHash('sha256').update(email).digest('hex').slice(0, 32));
  const metaFile = dir => path.join(dir, 'meta.json');
  const day = ms => new Date(ms).toISOString().slice(0, 10);      // the day of a moment, in UTC: 2026-03-27
  // The folders whose visit was written down today, or tried: once a day is enough, also when the write fails.
  let noted = { day: '', dirs: new Set() };

  // The folders whose first request in this process has been repaired (met). A change that failed halfway takes its
  // folder out again, so the next request repairs it.
  const met = new Set();
  const step = createChange({ files, failed: dir => met.delete(dir) });
  // When a read last tried the repair of a folder and the disk refused it (folder → moment).
  const tried = new Map();

  // The account in a folder: the index of its chats (as it is now), where its records are, and its change.
  // idx is read when it is first asked for ({chats: {}, deleted: {}} when there is none); one that cannot be read
  // throws there (readIndex), so a pull answers 500 instead of an empty account, and a task or the clean-up that only
  // wants the account's change comes to its repair, which puts a damaged index aside.
  // reload() reads the index again, into idx: a route that waited (for its body) takes the index as it is then, not
  // as it was when the request came in, or saveIdx would write back over what another request of the account
  // changed in between. saveIdx writes idx as it is.
  function at(dir) {
    const idxFile = path.join(dir, 'index.json'), read = () => { const idx = readIndex(files, dir); if (!isObject(idx.chats)) idx.chats = {}; if (!isObject(idx.deleted)) idx.deleted = {}; return idx; };
    let idx;
    const a = {
      dir,
      get idx() { if (idx === undefined) idx = read(); return idx; },
      set idx(v) { idx = v; },
      reload: () => (a.idx = read()),
      saveIdx: () => files.writeJson(idxFile, a.idx),
      chatFile: id => path.join(dir, 'chats', id + '.json'),
      blob: name => path.join(dir, name + '.json'),
      change: fn => change(dir, fn),
    };
    return a;
  }
  // The account of someone who is signed in. It is made the first time they are seen, and it keeps the day they
  // were seen last (written once a day at most), so the server knows for whom it still has to do work. Every route
  // comes through here, so the first request of an account in this process, a read as well, repairs it first.
  function open(email) {
    const dir = userDir(email), today = day(now());
    if (noted.day !== today) noted = { day: today, dirs: new Set() };
    if (!noted.dirs.has(dir)) { noted.dirs.add(dir); noteVisit(dir, email, today); }
    meet(dir);
    return at(dir);
  }
  // A repair the disk refuses keeps nobody from their chats: it is logged, the request goes on with the folder as it
  // is, and a request a minute later (retryMs) tries again: not every one, as the repair reads the whole folder and a
  // full disk would hold up every read and fill the log. (A change does not go on: see change.)
  function meet(dir) {
    if (met.has(dir)) return;
    const last = tried.get(dir), t = now();
    if (last !== undefined && t >= last && t - last < retryMs) return;
    try { repair(dir); tried.delete(dir); } catch (e) { tried.set(dir, t); log('the repair of', path.basename(dir), 'at its first request failed:', e.message, '(tried again in', Math.round(retryMs / 1000), 's)'); }
  }
  // What a crash left in the folder: first the temporary files of the writes it stopped (sweep); then what repairPlan
  // puts right, in one change: the chats it lists again take a revision above the floor, in the index and in their
  // record; the moves to the trash; then the index with its revision lifted by the floor (above every revision on
  // disk, and at least the clock of this request), so that no revision given out later falls below a cursor a page
  // holds. Today's pages hold clock readings.
  // A chat the index lists at the revision its file starts with, and has no delete of, is left as it is: of that file
  // only the first bytes and the last ones are read (revOf; a folder can hold GBs of chats). Every other one is read
  // whole (readHead), as what the plan does with it depends on all of it: one cut off is unreadable, and stays.
  // An index that is no index (its JSON damaged: readIndex's SyntaxError) is put aside as index.json.broken-<ms>, and
  // logged; the repair then builds the index again from the files, and the tombstones from the trash (repairPlan's
  // lost: a chat the trash holds that has no file and is not listed stays deleted), as for a folder without an index.
  // A read or a listing the disk refuses fails the repair (meet logs it and tries again after retryMs; a change does
  // not go on): nothing is written from a folder read as empty for one moment.
  function repair(dir) {
    sweep(dir);
    const idxFile = path.join(dir, 'index.json');
    let read;
    try { read = files.readJsonIfThere(idxFile); if (read !== undefined && !isObject(read)) throw new SyntaxError(idxFile + ' holds no index'); }
    catch (e) {
      if (!(e instanceof SyntaxError)) throw e;
      const aside = `${idxFile}.broken-${now()}`;
      files.rename(idxFile, aside);
      log('repair of', path.basename(dir) + ':', 'its index could not be read (' + e.message + '): put aside as', path.basename(aside) + ', built again from the files and the trash');
      read = undefined;
    }
    const lost = read === undefined;
    const lines = step(dir, (idx, io) => {
      const disk = { chats: Object.create(null) }, own = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
      for (const name of io.names('chats')) {
        const id = name.endsWith('.json') ? name.slice(0, -5) : '';
        if (!isId(id)) continue;      // a temporary file left by a write that stopped, or what no route writes
        const f = io.chatFile(id), quick = io.revOf(f);
        if (quick !== null && own(idx.chats, id) && idx.chats[id] === quick && !own(idx.deleted, id)) { disk.chats[id] = quick; continue; }
        const head = io.readHead(f);
        disk.chats[id] = head && Number.isFinite(head.rev) ? head.rev : null;
      }
      for (const kind of ['settings', 'projects']) {
        const quick = io.revOf(io.blob(kind)), head = quick === null ? io.readHead(io.blob(kind)) : { rev: quick };
        if (head) disk[kind] = head.rev;
      }
      const plan = repairPlan(idx, disk, io.names('trash'), now(), { lost });
      for (const key of Object.keys(idx)) delete idx[key];
      Object.assign(idx, { rev: plan.idx.rev }, plan.idx);
      for (const item of plan.renumbers) io.renumber(item);
      for (const move of plan.moves) io.moveToTrash(move);
      return plan.log;
    });
    met.add(dir);
    for (const line of lines) log('repair of', path.basename(dir) + ':', line);
  }
  // The temporary file of a write (files.js names it <name>.<pid>.<ms>.tmp) that a process was stopped in (kill -9, a
  // power cut) stays where it was, beside the record it did not replace. The writes of this process are synchronous,
  // so at a repair none of them is under way: a temporary file of another process, or of this pid from before this
  // process started (in a container every start is pid 1), is a leftover, and goes. Where the records are: the
  // folder itself, chats/, trash/ and legacy/. A leftover that cannot be removed is logged and stays.
  function sweep(dir) {
    for (const sub of ['', 'chats', 'trash', 'legacy']) {
      for (const name of files.namesStrict(path.join(dir, sub))) {
        const m = LEFTOVER.exec(name);
        if (!m || (Number(m[1]) === pid && Number(m[2]) >= started)) continue;
        const rel = sub ? sub + '/' + name : name;
        try { files.removeDurable(path.join(dir, sub, name)); log('repair of', path.basename(dir) + ':', 'removed a leftover', rel); }
        catch (e) { log('repair of', path.basename(dir) + ':', 'a leftover', rel, 'could not be removed:', e.message); }
      }
    }
  }
  // change(dir, fn) of createChange, on an account that is repaired first when this is its first request in this
  // process (a scheduled task comes in through at() and change). A repair that fails fails the change: fn does not run.
  // A change tries the repair whenever the folder needs it, also within the minute a read waits.
  function change(dir, fn) {
    if (!met.has(dir)) repair(dir);
    return step(dir, fn);
  }
  // That note is bookkeeping for the scheduler. A disk that refuses it (full, or broken) must not keep anyone from
  // their chats: the failure is logged, and the request goes on. It is tried again the next day. A note that is not
  // there is made, and one that is damaged (no JSON) is made again; a read the disk refuses is such a failure, and
  // writes nothing: a note made again would say the account was made today.
  function noteVisit(dir, email, today) {
    try {
      let meta = null;
      try { meta = files.readJsonIfThere(metaFile(dir)); } catch (e) { if (!(e instanceof SyntaxError)) throw e; }
      if (!meta) files.writeJson(metaFile(dir), { email, createdAt: new Date(now()).toISOString(), seenAt: today });
      else if (meta.seenAt !== today) files.writeJson(metaFile(dir), { ...meta, seenAt: today });
    } catch (e) { log('the day of a visit could not be written down in', metaFile(dir) + ':', e.message); }
  }
  // The folders of all users.
  const dirs = () => files.names(usersDir).map(u => path.join(usersDir, u));
  // What a visit leaves in a folder and the server never writes by itself: the settings, the projects, the knowledge
  // files and the sandbox log. (Chats, their index, the list of tasks and the list of links are written by tasks or
  // by the server as well.)
  const TRACES = ['settings.json', 'projects.json', 'kb', 'sandbox-log.jsonl'];
  // The day someone was seen last, as a moment (midnight UTC); not a number when the note makes no sense. A folder
  // from before the day was kept has no such note: there the newest trace of a visit stands in for it, or the day
  // the folder was made. That day can be too early, never too late: someone who left long ago gets no more runs,
  // and someone who came by without changing anything is counted again from their next visit.
  function lastSeen(dir, meta) {
    if (meta.seenAt !== undefined) return Date.parse(meta.seenAt);
    return Date.parse(day(Math.max(Date.parse(meta.createdAt) || 0, ...TRACES.map(f => files.modified(path.join(dir, f))))));
  }
  // The folders of the users the server still works for while they are not there (the scheduler): people who
  // could still sign in and who came by in the last awayDays days. Without this, the tasks of someone who left
  // would run for good, on the key of the site, with nobody who can see or stop them. Nothing is written here.
  function activeDirs() {
    return dirs().filter(dir => {
      const meta = files.readJson(metaFile(dir), null);
      if (!meta || typeof meta.email !== 'string' || !mayEnter(meta.email)) return false;
      return now() - lastSeen(dir, meta) < (awayDays + 1) * 86400e3;      // the day is kept, not the hour: the day itself still counts
    });
  }
  // The settings the user saved in the app; nothing when there are none, or when the file holds no settings (cut off,
  // damaged: as storage.js reads the lock of an account). A read the disk refuses for one moment throws (files.readHead),
  // so encryption that is on is never taken for off: a scheduled task would write its question and answer readable,
  // and the sandbox log the commands (tasks.js, audit.js).
  const settingsOf = dir => {
    const head = files.readHead(path.join(dir, 'settings.json'));
    let data = null;
    if (head) try { data = JSON.parse(head.text); } catch { data = null; }
    return isObject(data) ? data : {};
  };

  // What a folder was made for: its meta.json as it is (null without one, or when it holds no note), and the address in
  // it ('' without one). The limit of a scheduled task on the site's key is that of this address (server.js mayUse).
  const metaOf = dir => { const meta = files.readJson(metaFile(dir), null); return isObject(meta) ? meta : null; };
  const emailOf = dir => { const meta = metaOf(dir); return meta && typeof meta.email === 'string' ? meta.email : ''; };

  return { open, at, dirs, activeDirs, settingsOf, change, metaOf, emailOf };
};
module.exports.createChange = createChange;
