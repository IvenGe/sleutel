'use strict';
// The trash of an account (SYNC-DESIGN 3.1, 3.4 Trash and Clean-up): the chats deleted on the server, each kept as
// trash/<id>@<rev>.json, {at, by, rec}: when it was deleted, who deleted it, and its record file as it was, rec the last
// key and its data rec's last key. Its name without .json is its tid: the chat's id and the revision of the version
// that was deleted. Here: the routes a page of Release 1 uses for its Trash, and the clean-up.
//   GET /v2/trash                     → {items: [{tid, id, rev, by, at, size, k}]}, newest first: from the names, the
//                                       sizes and the heads of the entries (files.readTrashHead: no data is parsed)
//   POST /v2/trash/fetch {tids, max}  → {items: [{tid, id, rev, k, data}], left}: in the order asked, up to max bytes of
//                                       entries (by their files' sizes; at most PAGE_MB, which it is when max is not
//                                       given), always at least one; left names those that did not fit. The data of
//                                       each is copied out of its file as the text it is, never parsed. An entry no
//                                       longer in the trash is in neither list.
//   POST /v2/trash/drop {tids}        → {ok: true}: those entries go for good, in one change of the account
//                                       (accounts.change, io.dropTrash); a tid not in the trash is done all the same.
// A tid is <id>@<rev>, the id under the rules of a chat id (ids.js) and rev a decimal number (as a revision is named in
// the trash); a request that names anything else, or more than MAX_TIDS (100,000) tids, gets 400 {error: 'tid'} and
// reads nothing: no name that leaves the account's trash folder is ever made. A restore needs no route: the page fetches the entry and sends a labelled batch
// that puts it on the chat's id with base the chat's tombstone (applyPut takes it, the tombstone goes and the history goes
// on from the version in the trash: storage.js), or puts it as a new chat.
// These routes are of version 2 (labelOf: /v2/), but serve the page of Release 1: by the plan's decision (design gap a)
// they are served to every signed-in account, outside SYNC_V2 too, and never set idx.v2 (3.4's 404 and idx.v2 do not
// hold for them; step 3 keeps it so). They write no index and note no old page.
// The clean-up (cleanUp, at the start; tick, from the API's 30-second interval, at most once an hour, also with
// NO_SCHEDULER): in every account folder, what sync-rules trashDue names goes (deleted TRASH_DAYS ago or more, then the
// oldest while the trash holds more than TRASH_MAX_MB), in one change of that account; an account with nothing due is
// not changed. Each chat whose entry went is told to trashGone once that is written (the files the server kept for it
// are settled as after its delete: chat-files.js).
// The head of each entry is read once in a process (an entry is never written again; one whose size changed is read
// again), so a listing or a clean-up after the first reads only the names and the sizes.
// Not here: how a chat comes into the trash (storage.js, accounts.js), and which plain entries turning the lock on
// removes (storage.js).
const path = require('path');
const { ID } = require('./ids');
const { trashDue } = require('./sync-rules');

const HOUR = 3600e3, DAY = 86400e3, MB = 1048576, SHOWN = 20, MAX_TIDS = 100000;
const TID = new RegExp(`^(${ID.source.slice(1, -1)})@(0|[1-9][0-9]{0,15})$`);
const NAME = new RegExp(`${TID.source.slice(0, -1)}\\.json$`);
// The answer of a fetch, as the pieces of its text, written one after the other into the one buffer that is sent (as
// storage.js answers a labelled pull): the data of each entry stays the text its file holds.
const JSON_HEADERS = { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' };
function bufferOf(pieces) {
  let size = 0;
  for (const p of pieces) size += Buffer.byteLength(p);
  const buf = Buffer.allocUnsafe(size);
  let at = 0;
  for (const p of pieces) at += buf.write(p, at);
  return buf;
}
const mbText = bytes => String(Math.round(bytes / MB * 1000) / 1000);

// files: files.js (namesStrict, size, readTrashHead, readTrash). accountAt(dir): the account in a folder (accounts.at), for its
// change. dirs(): the folders of all accounts. now(): the clock. days, maxBytes: TRASH_DAYS and TRASH_MAX_MB in bytes
// (config.trash). page: PAGE_MB in bytes (config.sync.page), the most a fetch answers. log(...): where the clean-up is
// written down (by the folder, never an address). trashGone(account, id): told of every chat whose trash entry went for
// good, once that is written.
module.exports = function createTrash({ files, accountAt, dirs = () => [], now, days = Infinity, maxBytes = Infinity, page = Infinity, log = () => {}, trashGone = () => {} }) {
  const heads = new Map();      // folder → (name → {size, ok, at, by, k}): what is known of each entry
  const trashOf = dir => path.join(dir, 'trash');

  // The entries of the account's trash as they are now: [{tid, id, rev, size, ok, at, by, k}], ok: it is a trash entry.
  // withK: also the k of an entry whose record's head holds none (a record of the version before), read whole once.
  function entriesOf(dir, withK) {
    const known = heads.get(dir) || new Map(), there = new Map(), out = [];
    for (const name of files.namesStrict(trashOf(dir))) {      // a listing the disk refuses throws: no trash is shown empty for one moment
      const m = NAME.exec(name);
      if (!m) continue;      // not an entry of the trash: a temporary file, or what no route writes
      const f = path.join(trashOf(dir), name), size = files.size(f);
      if (!size) continue;   // gone meanwhile
      let e = known.get(name);
      if (!e || e.size !== size) {
        const h = files.readTrashHead(f);
        e = h ? { size, ok: true, at: h.at, by: h.by, k: h.rec.k } : { size, ok: false, at: null, by: '', k: null };
      }
      if (withK && e.ok && e.k === null) {
        const whole = files.readTrash(f);
        e = whole ? { ...e, k: whole.rec.k } : { ...e, ok: false };
      }
      there.set(name, e);
      out.push({ tid: name.slice(0, -5), id: m[1], rev: Number(m[2]), ...e });
    }
    heads.set(dir, there);
    return out;
  }
  // The tids a request names, each once, in its order; null when it names anything that is no tid, or more than MAX_TIDS
  // of them (refused before any is tested: the page asks at most what fits in 4 MB of titles, far fewer).
  function tidsOf(b) {
    const list = b && b.tids;
    if (!Array.isArray(list) || list.length > MAX_TIDS || !list.every(t => typeof t === 'string' && TID.test(t))) return null;
    return [...new Set(list)];
  }
  // Tells trashGone of each chat whose entries went, once per chat.
  function tell(a, tids) {
    for (const id of new Set(tids.map(tid => TID.exec(tid)[1]))) {
      try { trashGone(a, id); } catch (e) { log(`trash of ${path.basename(a.dir)}: the files of chat ${id} could not be settled:`, e && e.message); }
    }
  }
  const forget = (dir, tids) => { const known = heads.get(dir); if (known) for (const tid of tids) known.delete(tid + '.json'); };

  // The deleted chats, newest first (at the same moment the higher revision first). An entry whose moment cannot be
  // read is not shown: nobody can tell when it went, and the next clean-up removes it.
  function list(dir) {
    return entriesOf(dir, true).filter(e => e.ok && e.at !== null)
      .sort((x, y) => (y.at - x.at) || (y.rev - x.rev) || (x.tid < y.tid ? 1 : -1))
      .map(({ tid, id, rev, by, at, size, k }) => ({ tid, id, rev, by, at, size, k }));
  }
  // The entries named, as the pieces of the text of the answer (see the top). The trash is listed once, and a tid whose
  // entry is not in it is passed over before its file is looked at, as drop does: a request that names many chats that
  // are not there (made up) costs a look in a list each, not a call to the disk each, and holds no other request up. A
  // listing the disk refuses throws (the request fails); a trash folder that is not there holds nothing.
  function fetchPieces(dir, tids, max) {
    const items = [], left = [], there = new Set(files.namesStrict(trashOf(dir)));
    let used = 0;
    for (let i = 0; i < tids.length; i++) {
      const tid = tids[i];
      if (!there.has(tid + '.json')) continue;
      const f = path.join(trashOf(dir), tid + '.json'), size = files.size(f);
      if (!size) continue;
      if (items.length && used + size > max) { left.push(...tids.slice(i)); break; }
      const e = files.readTrash(f);
      if (!e) continue;      // no trash entry: nothing to restore
      const m = TID.exec(tid), fields = JSON.stringify({ tid, id: m[1], rev: Number(m[2]), k: e.rec.k });
      items.push([fields.slice(0, -1) + ',"data":', e.rec.text, '}']);
      used += size;
    }
    const pieces = ['{"items":['];
    items.forEach((item, i) => { if (i) pieces.push(','); pieces.push(...item); });
    pieces.push('],"left":' + JSON.stringify(left) + '}');
    return pieces;
  }
  // Delete for good: the entries named that are in the trash go, in one change of the account.
  function drop(a, tids) {
    if (!tids.length) return [];
    const gone = a.change((idx, io) => {
      const there = new Set(io.names('trash')), out = [];
      for (const tid of tids) if (there.has(tid + '.json')) { io.dropTrash(tid); out.push(tid); }
      return out;
    });
    forget(a.dir, gone);
    tell(a, gone);
    return gone;
  }

  /* ---- the clean-up ---- */
  let last = null;      // when the clean-up last ran, by the clock handed in
  // One account: what trashDue names goes, in one change, when anything is due; else the account is not changed. Gives
  // how many entries went.
  function cleanAccount(dir) {
    const t = now(), weigh = () => entriesOf(dir, false).filter(e => e.ok);
    if (!trashDue(weigh(), t, days, maxBytes).length) return 0;
    const a = accountAt(dir);
    const { due, entries } = a.change((idx, io) => {
      const entries = weigh(), due = trashDue(entries, t, days, maxBytes);      // as the folder is after the repair a first change makes
      for (const tid of due) io.dropTrash(tid);
      return { due, entries };
    });
    forget(dir, due);
    if (due.length) {
      const at = new Map(entries.map(e => [e.tid, e.at])), aged = due.filter(tid => at.get(tid) === null || t - at.get(tid) >= days * DAY).length;
      const why = [aged && `${aged} kept ${days} days`, due.length - aged && `${due.length - aged} the oldest past the ${mbText(maxBytes)} MB it keeps`].filter(Boolean).join(', ');
      log(`trash of ${path.basename(dir)}: removed for good ${due.length} deleted chat${due.length === 1 ? '' : 's'} (${why}): ${due.slice(0, SHOWN).join(' ')}${due.length > SHOWN ? ` and ${due.length - SHOWN} more` : ''}`);
      tell(a, due);
    }
    return due.length;
  }
  // Every account. One whose clean-up fails (a disk that refuses) is logged, and the next one goes on: this never throws.
  // Gives how many entries went.
  function cleanUp() {
    last = now();
    let all, n = 0;
    try { all = dirs(); } catch (e) { log('trash: the folders of the accounts could not be read for the clean-up:', e && e.message); return 0; }
    for (const dir of all) {
      try { n += cleanAccount(dir); } catch (e) { log(`trash of ${path.basename(dir)}: the clean-up failed:`, e && e.message); }
    }
    return n;
  }
  // From the API's 30-second interval: the clean-up when an hour has passed since the last one (or none ran yet, or the
  // clock went back).
  function tick() {
    const t = now();
    if (last === null || t < last || t - last >= HOUR) cleanUp();
  }

  const routes = [
    ['GET', '/v2/trash', ({ account: a, reply }) => reply(200, { items: list(a.dir) })],
    ['POST', '/v2/trash/fetch', async ({ account: a, body, reply, res }) => {
      const b = await body(), tids = tidsOf(b);
      if (!tids) return reply(400, { error: 'tid' });
      const max = Math.min(typeof b.max === 'number' && b.max > 0 ? b.max : Infinity, page);
      const answer = bufferOf(fetchPieces(a.dir, tids, max));      // built first: a failure is answered as one, before anything is sent
      res.writeHead(200, JSON_HEADERS);
      return res.end(answer);
    }],
    ['POST', '/v2/trash/drop', async ({ account: a, body, reply }) => {
      const b = await body(), tids = tidsOf(b);
      if (!tids) return reply(400, { error: 'tid' });
      drop(a, tids);
      return reply(200, { ok: true });
    }],
  ];
  return { routes, cleanUp, tick };
};
