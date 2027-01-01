'use strict';
// The files a person keeps on the server, per account and per chat (SERVER-FILES): the routes under /files, settle
// (the files of one chat that are due go), chatDeleted (settle right after the server's own delete of a chat) and the
// sweep (every account: once at the start, then every hour). The server never sees a name, a type or a key: the page
// encrypts every file with a key that lives only in the chat. Here only ids, sizes, the quota, the free disk and
// whether each part came whole are checked.
// When a file goes is decided from the state of its chat (fileFate in file-rules.js), never from what a chat refers
// to: the server cannot read a sealed chat. That state is read here, from the account folder: its record, its index,
// the trash and the proposals of old pages (chatState). Removal works by reconciliation: settle reads the state and
// removes in one synchronous step, so no request of the account comes in between, and the hourly sweep does the same
// for every chat, so every way a chat goes (a delete, the trash running out, a repair, a folder removed by hand) is
// covered; the calls into settle after a delete only make it prompt.
// Not here: how the bytes lie on disk (file-store.js), the rules (file-rules.js), how chats are kept (storage.js).
const path = require('path');
const { ID, isId } = require('./ids');
const { FID, isFid, isSha, PARALLEL, UPLOAD_MS, partsOf, want, checkCreate, checkRoom, parseRange, fileFate, limitsOf } = require('./file-rules');

const inner = re => re.source.slice(1, -1);      // the pattern of an id without ^ and $, for the routes below
const CHAT = `(${inner(ID)})`, FILE = `(${inner(FID)})`, PART = '(0|[1-9][0-9]{0,3})';
const at = s => new RegExp(`^\\/files\\/${s}$`);
const own = (o, k) => !!o && typeof o === 'object' && Object.prototype.hasOwnProperty.call(o, k);
const JSON_HEAD = { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' };

// store: file-store.js. files: files.js (the records of an account: chats/, trash/, legacy/). accountAt(dir): the
// account in a folder (accounts.at: its index). dirs(): the folders of all accounts. limits: config.files {maxFile,
// part, quota, minFree, graceMs}; with quota 0 the store is off and there are no routes. defer(fn): runs fn after the
// request that deleted a chat (its index is written at the end of that request).
module.exports = function createChatFiles({ store, files, accountAt, dirs, limits, now, log = () => {}, defer = setImmediate }) {
  // ---- what is under way: one API process per data folder (README), so memory is enough ----
  // account/chat/fid → {parts: the numbers coming in now, dones: dones under way}; account → parts coming in now.
  const busy = new Map(), inFlight = new Map();
  const keyOf = (dir, chat, fid) => `${path.resolve(dir)}\n${chat}\n${fid}`;
  const entryOf = k => { if (!busy.has(k)) busy.set(k, { parts: new Set(), dones: 0 }); return busy.get(k); };
  const forget = k => { const e = busy.get(k); if (e && !e.parts.size && !e.dones) busy.delete(k); };
  const isBusy = k => { const e = busy.get(k); return !!e && (e.parts.size > 0 || e.dones > 0); };
  const partsIn = k => (busy.has(k) ? busy.get(k).parts : new Set());

  // ---- the files of an account ----
  const hash = dir => path.basename(dir);      // what the log names an account by: the hash its folder is named after
  const told = new Set();                      // what the log was told once already
  const tellOnce = (dir, what, line) => { const k = path.resolve(dir) + '\n' + what; if (!told.has(k)) { told.add(k); log('files of', hash(dir) + ':', line); } };
  // The files and uploads in a chat folder ({fid, up, folder}), what removals cut short left in it (gone), and the
  // names in it that are none of these.
  function entriesOf(dir, chat) {
    const w = store.where(dir, chat), items = [], gone = [], other = [];
    for (const name of store.list(w.chat)) {
      if (store.isGone(name)) { gone.push(name); continue; }
      const up = name.endsWith('.up'), fid = up ? name.slice(0, -3) : name;
      if (isFid(fid)) items.push({ fid, up, folder: up ? store.where(dir, chat, fid).up : store.where(dir, chat, fid).file });
      else other.push(name);
    }
    return { folder: w.chat, items, gone, other };
  }
  // Every file and upload of an account whose meta can be read: what the quota counts. In one synchronous step.
  function filesOf(dir) {
    const out = [];
    for (const chat of store.chats(dir)) {
      if (!isId(chat)) continue;
      for (const e of entriesOf(dir, chat).items) { const meta = store.readMeta(e.folder); if (meta) out.push({ chat, ...e, meta }); }
    }
    return out;
  }
  // The same for GET /files, with what each upload has (the parts there), letting other requests in after every 500
  // files it read: an account of 10000 files would otherwise hold every other account up for a quarter of a second.
  async function filesOfSlowly(dir) {
    const out = [];
    let read = 0;
    for (const chat of store.chats(dir)) {
      if (!isId(chat)) continue;
      for (const e of entriesOf(dir, chat).items) {
        const meta = store.readMeta(e.folder);
        if (meta) out.push({ chat, ...e, meta, have: meta.done ? undefined : store.present(e.folder).length });
        if (++read % 500 === 0) await new Promise(r => setImmediate(r));
      }
    }
    return out;
  }
  // What each account keeps, {used, count} (the declared sizes of its files and uploads, and how many there are: what
  // the quota and the count of a create look at), read from the disk once, at the account's first create, and from
  // then on kept by every create and every removal (dropAll), so that a create costs the same with 10000 files as with
  // one, refused or not. The sweep, which reads every meta of the account anyway, has it read afresh.
  const usage = new Map();
  function usageOf(dir) {
    const k = path.resolve(dir);
    if (!usage.has(k)) { const all = filesOf(dir); usage.set(k, { used: all.reduce((sum, f) => sum + f.meta.size, 0), count: all.length }); }
    return usage.get(k);
  }
  // Takes folders of files and uploads of one account away in one removal (store.removeAll: one fsync per chat folder,
  // not one per file), and what they kept off the account's usage. Gives, per folder, whether it was there. A removal
  // that fails part way forgets the usage, so that the next create counts what is on the disk.
  function dropAll(dir, folders) {
    if (!folders.length) return [];
    const k = path.resolve(dir), metas = folders.map(f => store.readMeta(f));
    let gone;
    try { gone = store.removeAll(folders); } catch (e) { usage.delete(k); throw e; }
    const u = usage.get(k);
    if (u) gone.forEach((g, i) => { if (g && metas[i]) { u.used -= metas[i].size; u.count--; } });
    return gone;
  }

  // ---- the state of a chat, as the server sees it ----
  // A reader of the states of the chats of one account, read when asked and kept while it is used (one request, one
  // settle, one account of the sweep, all synchronous): live (its record, or the index lists it), trash (trash/ holds
  // <chat>@<rev>.json: it can still come back), proposal (an old page's upload of the chat waits in legacy/, read only
  // when the chat is neither live nor in the trash), deleted at d (the index's tombstone), else waiting (a chat still
  // being made, or one the server lost). trash/ and legacy/ are listed strictly (files.namesStrict): a folder that is not
  // there holds nothing, and a listing the disk refuses (EIO, EACCES, EMFILE) throws, so that a chat in the trash is never
  // taken for deleted for one moment and its files removed. The sweep, settle after a delete and GET /files fail then,
  // say so, and leave the files for a sweep that can list.
  function stateReader(dir) {
    const a = accountAt(dir), idx = (a && a.idx && typeof a.idx === 'object') ? a.idx : {};
    let trash = null, proposals = null;
    return chat => {
      if (files.exists(path.join(dir, 'chats', chat + '.json')) || own(idx.chats, chat)) return { state: 'live' };
      if (!trash) trash = new Set(files.namesStrict(path.join(dir, 'trash')).filter(n => n.endsWith('.json') && n.indexOf('@') > 0).map(n => n.slice(0, n.indexOf('@'))));
      if (trash.has(chat)) return { state: 'trash' };
      if (!proposals) {
        const ids = new Set();      // kept only once the whole folder was listed
        for (const n of files.namesStrict(path.join(dir, 'legacy'))) {
          if (!n.endsWith('.json')) continue;
          const head = files.readHead(path.join(dir, 'legacy', n));
          if (head && head.kind === 'chat' && typeof head.id === 'string') ids.add(head.id);
        }
        proposals = ids;
      }
      if (proposals.has(chat)) return { state: 'proposal' };
      if (own(idx.deleted, chat) && Number.isFinite(idx.deleted[chat])) return { state: 'deleted', deletedAt: idx.deleted[chat] };
      return { state: 'waiting' };
    };
  }
  const fateOf = (st, meta) => fileFate({ ...st, at: meta.at, done: meta.done }, now(), limits.graceMs);

  // ---- settle: the files of one chat that are due go ----
  // One synchronous step: the state of the chat is read, and every file and upload of it that is due and not busy is
  // removed. Gives how many went. stateOf: a reader of the account's states (the sweep shares one).
  function settle(dir, chat, stateOf) {
    if (!isId(chat)) return 0;
    const { items } = entriesOf(dir, chat);
    if (!items.length) return 0;
    const st = (stateOf || stateReader(dir))(chat);
    const due = [];
    for (const e of items) {
      const meta = store.readMeta(e.folder);
      if (!meta || isBusy(keyOf(dir, chat, e.fid))) continue;
      const fate = fateOf(st, meta);
      if (fate.go) due.push({ e, meta, fate });
    }
    const gone = dropAll(dir, due.map(d => d.e.folder));
    let removed = 0;
    due.forEach(({ e, meta, fate }, i) => {
      if (!gone[i]) return;
      removed++;
      log('files of', hash(dir) + ':', 'removed', meta.done ? 'the file' : 'the upload', e.fid, 'of chat', chat, `(the chat is ${st.state}, due ${new Date(fate.due).toISOString()})`);
    });
    return removed;
  }
  // The server deleted a chat (storage.js tells of every delete): its files are settled once that request is over,
  // when the index says so. Never throws: a delete must not fail for its files, and the sweep comes by in the hour.
  function chatDeleted(a, id) {
    const fail = e => { try { log('files of', hash(a.dir) + ':', 'the files of chat', id, 'could not be settled after its delete:', e && e.message); } catch { /* the log */ } };
    try { defer(() => { try { settle(a.dir, id); } catch (e) { fail(e); } }); } catch (e) { fail(e); }
  }

  // ---- the sweep ----
  // Every account, one per turn (other requests come in between accounts); per chat in one synchronous step: what
  // removals cut short left (a stop in the middle of one), leftover temporary files of parts that are not under way,
  // uploads whose meta says done (a crash before the rename: they are finished), upload folders without meta that were
  // not changed for 24 h, then what is due (settle), then a chat folder that is empty. Names in files/ that are no ids
  // are left alone and logged once. Gives how many files went.
  async function sweep() {
    let removed = 0;
    for (const dir of dirs()) {
      try { removed += sweepAccount(dir); } catch (e) { log('files of', hash(dir) + ':', 'the sweep failed:', e.message); }
      await new Promise(r => setImmediate(r));
    }
    return removed;
  }
  // One account. A chat that fails (a full disk, a folder that cannot be read) is logged and left for the next sweep;
  // the chats after it are swept all the same, so one chat never keeps the files of the others on the disk.
  function sweepAccount(dir) {
    const chats = store.chats(dir);
    usage.delete(path.resolve(dir));      // read afresh at the next create
    if (!chats.length) return 0;
    const stateOf = stateReader(dir);
    let removed = 0;
    for (const chat of chats) {
      try { removed += sweepChat(dir, chat, stateOf); }
      catch (e) { log('files of', hash(dir) + ':', 'the sweep of chat', chat, 'failed:', e.message); }
    }
    return removed;
  }
  // One chat of an account, in one synchronous step. An upload whose meta says done that cannot be finished now (a
  // full disk: finishing writes its meta) is logged, and the chat is settled all the same.
  function sweepChat(dir, chat, stateOf) {
    if (!isId(chat)) { tellOnce(dir, chat, `files/${chat} is no chat id: left alone`); return 0; }
    const { folder, items, gone, other } = entriesOf(dir, chat);
    for (const name of gone) { store.removeGone(folder, name); log('files of', hash(dir) + ':', 'removed', name, 'of chat', chat, '(a removal that a stop cut short)'); }
    for (const name of other) tellOnce(dir, chat + '/' + name, `files/${chat}/${name} is no file id: left alone`);
    let removed = 0;
    for (const e of items) {
      if (isBusy(keyOf(dir, chat, e.fid))) continue;
      for (const name of store.leftovers(e.folder)) { store.removeName(e.folder, name); log('files of', hash(dir) + ':', 'removed a leftover', name, 'of chat', chat); }
      const meta = store.readMeta(e.folder);
      if (!meta) {
        if (e.up && now() - store.changed(e.folder) >= UPLOAD_MS) { store.remove(e.folder); removed++; log('files of', hash(dir) + ':', 'removed an upload without meta', e.fid, 'of chat', chat); }
        else if (!e.up) tellOnce(dir, chat + '/' + e.fid, `files/${chat}/${e.fid} has no meta: left alone`);
        continue;
      }
      if (e.up && meta.done) {
        const file = store.where(dir, chat, e.fid).file;
        if (store.exists(file)) tellOnce(dir, chat + '/' + e.fid + '.up', `files/${chat}/${e.fid}.up is done, and ${e.fid} is there already: left alone`);
        else {
          try { store.finish(e.folder, file, meta); log('files of', hash(dir) + ':', 'finished the upload', e.fid, 'of chat', chat); }
          catch (err) { log('files of', hash(dir) + ':', 'the upload', e.fid, 'of chat', chat, 'could not be finished:', err.message); }
        }
      }
    }
    removed += settle(dir, chat, stateOf);
    store.tidy(folder);
    return removed;
  }

  // ---- the routes ----
  const shape = (chat, fid, m, have) => ({ chat, fid, size: m.size, part: m.part, parts: m.parts, have, done: m.done });
  const finished = (chat, fid, m) => ({ chat, fid, size: m.size, part: m.part, parts: m.parts, done: m.done });
  const allParts = parts => Array.from({ length: parts }, (_, n) => n);
  // An upload whose meta says done, finished now (a crash came between its meta and its rename).
  const finishLeft = (w, m) => { if (m && m.done && !store.exists(w.file)) { store.finish(w.up, w.file, m); return true; } return false; };
  // The body of a request that is refused is read to its end without being kept, and only then answered (as
  // createBodyReader does): a caller that is still sending would otherwise see a lost connection, never the answer.
  const drain = req => new Promise(resolve => {
    if (!req || typeof req.on !== 'function' || req.readableEnded || req.destroyed) return resolve();
    req.on('end', resolve); req.on('close', resolve); req.on('error', resolve);
    req.resume();
  });

  // 1. GET /files[?chat=<chat>]: the limits, what the account uses, and its files with the state of their chat.
  async function list({ account: a, query, reply }) {
    const only = query.get('chat');
    if (only !== null && !isId(only)) return reply(400, { error: 'chat' });
    const all = await filesOfSlowly(a.dir), stateOf = stateReader(a.dir), out = [];
    let used = 0;
    for (const f of all) {
      used += f.meta.size;
      if (only !== null && f.chat !== only) continue;
      const st = stateOf(f.chat), m = f.meta;
      out.push({ chat: f.chat, fid: f.fid, size: m.size, part: m.part, parts: m.parts, made: m.made, at: m.at, done: m.done,
        ...(m.done ? {} : { have: f.have }), state: st.state, due: fateOf(st, m).due });
    }
    out.sort((x, y) => (x.chat < y.chat ? -1 : x.chat > y.chat ? 1 : x.made - y.made || (x.fid < y.fid ? -1 : x.fid > y.fid ? 1 : 0)));
    return reply(200, { limits: limitsOf(limits), used, count: all.length, files: out });
  }

  // 2. PUT /files/<chat>/<fid> {size, part}: a new upload, or the one there (resume) when size and part are the same.
  // Once the body is in, the checks, the count of what the account uses and the write of meta.json are one
  // synchronous step: two creates never pass the quota together.
  async function create({ account: a, match, body, reply }) {
    const [, chat, fid] = match, b = await body();
    if (own(b, 'from')) return copy(a, chat, fid, b.from, reply);
    const bad = checkCreate(b, limits);
    if (bad) return reply(...bad);
    const { size, part } = b, w = store.where(a.dir, chat, fid), same = m => m.size === size && m.part === part;
    const file = store.readMeta(w.file);
    if (file) return same(file) ? reply(200, shape(chat, fid, file, allParts(file.parts))) : reply(409, { error: 'exists', size: file.size, part: file.part, done: file.done });
    if (store.exists(w.file)) return reply(409, { error: 'exists' });      // a finished file whose meta cannot be read: never written onto
    const up = store.readMeta(w.up);
    if (up) {
      if (!same(up)) return reply(409, { error: 'exists', size: up.size, part: up.part, done: up.done });
      if (up.done) { finishLeft(w, up); return reply(200, shape(chat, fid, up, allParts(up.parts))); }
      const fresh = { ...up, at: now() };
      store.writeMeta(w.up, fresh);
      return reply(200, shape(chat, fid, fresh, store.present(w.up)));
    }
    const k = keyOf(a.dir, chat, fid);
    if (store.exists(w.up)) { if (isBusy(k)) return reply(409, { error: 'busy' }); store.remove(w.up); }      // a folder without meta: a create that stopped
    const u = usageOf(a.dir), full = checkRoom(size, limits, { used: u.used, count: u.count, free: store.free(a.dir) });
    if (full) return reply(...full);
    const t = now(), meta = { v: 1, chat, fid, size, part, parts: partsOf(size, part), made: t, at: t, done: 0 };
    store.makeUpload(w.up, meta);
    u.used += size; u.count++;
    return reply(201, shape(chat, fid, meta, []));
  }

  // 2b. PUT /files/<chat>/<fid> {from: {chat, fid}}: a copy of a finished file of the same account under this chat and
  // fid. A branch, a duplicate or an import of a chat keeps the references of the chat it came from under a new chat
  // id; without copies of its own it would lose its files once that chat is deleted (the server cannot read chats to
  // know). The parts are linked, not written again (file-store.js copy), so a copy takes no time and no room on the
  // disk; the quota and the count take it as a file of its own. In one synchronous step, as a create.
  //   201 {chat, fid, size, part, parts, have: every part, done}: the copy, finished
  //   200 the same when this fid of this chat is a finished file of that size and part already (a lost answer)
  //   400 {error: 'from'}: from is no {chat, fid}; 404 {error: 'from'}: it is no finished file of this account
  //   409 exists, 507 quota, count or disk: as for a create (a copy takes no room, but the disk keeps its minimum)
  function copy(a, chat, fid, from, reply) {
    if (!from || typeof from !== 'object' || !isId(from.chat) || !isFid(from.fid)) return reply(400, { error: 'from' });
    const sw = store.where(a.dir, from.chat, from.fid);
    let m = store.readMeta(sw.file);
    if (!m) { const up = store.readMeta(sw.up); if (up && up.done && !isBusy(keyOf(a.dir, from.chat, from.fid)) && finishLeft(sw, up)) m = up; }
    if (!m || !m.done) return reply(404, { error: 'from' });
    const w = store.where(a.dir, chat, fid), file = store.readMeta(w.file);
    if (file) return file.size === m.size && file.part === m.part ? reply(200, shape(chat, fid, file, allParts(file.parts))) : reply(409, { error: 'exists', size: file.size, part: file.part, done: file.done });
    if (store.exists(w.file)) return reply(409, { error: 'exists' });
    const up = store.readMeta(w.up);
    if (up) return reply(409, { error: 'exists', size: up.size, part: up.part, done: up.done });
    if (store.exists(w.up)) { if (isBusy(keyOf(a.dir, chat, fid))) return reply(409, { error: 'busy' }); store.remove(w.up); }      // a create that stopped
    const u = usageOf(a.dir), full = checkRoom(m.size, limits, { used: u.used, count: u.count, free: store.free(a.dir), takes: 0 });
    if (full) return reply(...full);
    const t = now(), meta = { v: 1, chat, fid, size: m.size, part: m.part, parts: m.parts, made: t, at: t, done: 0 }, made = { ...meta, done: t };
    const result = store.copy(sw.file, w.up, w.file, meta, made);
    if (result === 'gone') return reply(404, { error: 'from' });
    if (result === 'disk') return reply(507, { error: 'disk' });
    u.used += m.size; u.count++;
    return reply(201, shape(chat, fid, made, allParts(m.parts)));
  }

  // 3. PUT /files/<chat>/<fid>/<n>, raw bytes (application/octet-stream, x-sha256): one part. Every check is made
  // before a byte is taken; the part is then streamed to disk (file-store.js writePart).
  async function putPart({ account: a, match, req, reply }) {
    const [, chat, fid, nText] = match, n = Number(nText), h = (req && req.headers) || {};
    const refuse = async (status, b) => { await drain(req); return reply(status, b); };
    const w = store.where(a.dir, chat, fid), m = store.readMeta(w.up);
    if (!m) return refuse(...(store.readMeta(w.file) ? [409, { error: 'done' }] : [404, { error: 'Not found' }]));
    if (m.done) return refuse(409, { error: 'done' });
    if (n >= m.parts) return refuse(400, { error: 'part' });
    const sha = h['x-sha256'];
    if (!isSha(sha)) return refuse(400, { error: 'sha' });
    const bytes = want(m.size, m.part, n), length = h['content-length'];
    if (length !== undefined && !(/^\d+$/.test(length) && Number(length) === bytes)) return refuse(400, { error: 'length', want: bytes });
    const k = keyOf(a.dir, chat, fid), acct = path.resolve(a.dir);
    if (partsIn(k).has(n)) return refuse(409, { error: 'busy' });
    if ((inFlight.get(acct) || 0) >= PARALLEL) return refuse(429, { error: 'many', parallel: PARALLEL });
    if (store.free(a.dir) - bytes < limits.minFree) return refuse(507, { error: 'disk' });
    entryOf(k).parts.add(n); inFlight.set(acct, (inFlight.get(acct) || 0) + 1);
    let result;
    try { result = await store.writePart(w.up, n, req, { want: bytes, sha }); }
    finally {
      partsIn(k).delete(n); forget(k);
      const left = (inFlight.get(acct) || 1) - 1;
      if (left) inFlight.set(acct, left); else inFlight.delete(acct);
    }
    if (result === 'ok') return reply(200, { n, left: m.parts - store.present(w.up).length });
    if (result === 'aborted') return undefined;      // the caller left: there is nobody to answer
    return reply(...{ length: [400, { error: 'length', want: bytes }], sha: [400, { error: 'sha' }], gone: [409, { error: 'gone' }], disk: [507, { error: 'disk' }] }[result]);
  }

  // 4. POST /files/<chat>/<fid>/done {}: every part there with exactly its bytes, then the upload becomes the file.
  async function done({ account: a, match, body, reply }) {
    const [, chat, fid] = match, k = keyOf(a.dir, chat, fid);
    entryOf(k).dones++;
    try {
      await body();
      const w = store.where(a.dir, chat, fid), file = store.readMeta(w.file);
      if (file) return reply(200, finished(chat, fid, file));
      if (store.exists(w.file)) return reply(409, { error: 'exists' });      // a finished file whose meta cannot be read: never renamed onto
      let m = store.readMeta(w.up);
      if (!m) return reply(404, { error: 'Not found' });
      if (!m.done) {
        if (partsIn(k).size) return reply(409, { error: 'busy' });
        const missing = store.missing(w.up, m);
        if (missing.length) return reply(409, { error: 'parts', missing: missing.slice(0, 100), left: missing.length });
        const t = now();
        m = { ...m, at: t, done: t };
      }
      store.finish(w.up, w.file, m);
      return reply(200, finished(chat, fid, m));
    } finally { busy.get(k).dones--; forget(k); }
  }

  // 5. GET /files/<chat>/<fid>: the bytes of a finished file, whole or one range, as a download that nothing caches,
  // sniffs or runs; streamed part by part.
  function download({ account: a, match, req, res, reply }) {
    const [, chat, fid] = match, w = store.where(a.dir, chat, fid);
    let m = store.readMeta(w.file);
    if (!m) {
      const up = store.readMeta(w.up);
      if (!up) return reply(404, { error: 'Not found' });
      if (!(up.done && !isBusy(keyOf(a.dir, chat, fid)) && finishLeft(w, up))) return reply(409, { error: 'uploading', left: up.parts - store.present(w.up).length });
      m = up;
    }
    const range = parseRange(req && req.headers ? req.headers.range : undefined, m.size);
    if (range === 'unsatisfiable') { res.writeHead(416, { ...JSON_HEAD, 'content-range': `bytes */${m.size}` }); return res.end(JSON.stringify({ error: 'range', size: m.size })); }
    const start = range ? range.start : 0, end = range ? range.end : m.size - 1;
    res.writeHead(range ? 206 : 200, { 'content-type': 'application/octet-stream', 'content-length': String(end - start + 1), 'accept-ranges': 'bytes', 'cache-control': 'no-store',
      'x-content-type-options': 'nosniff', 'content-disposition': 'attachment', 'content-security-policy': "default-src 'none'; sandbox",
      ...(range ? { 'content-range': `bytes ${start}-${end}/${m.size}` } : {}) });
    return store.stream(w.file, m, start, end, res).then(r => {
      if (r === 'broken') log('files of', hash(a.dir) + ':', 'the file', fid, 'of chat', chat, 'could not be read whole: its download was broken off');
      return r;
    });
  }

  // 6. DELETE /files/<chat>/<fid> {}: the file and its upload go, unless a part or a done of it is under way.
  async function removeOne({ account: a, match, body, reply }) {
    const [, chat, fid] = match;
    await body();
    if (isBusy(keyOf(a.dir, chat, fid))) return reply(409, { error: 'busy' });
    const w = store.where(a.dir, chat, fid), gone = dropAll(a.dir, [w.file, w.up]);
    return reply(200, { removed: gone.includes(true) });
  }

  // 7. DELETE /files/<chat> {}: every file and upload of the chat goes, whatever the chat's state, except those with
  // a part or a done under way.
  async function removeChat({ account: a, match, body, reply }) {
    const [, chat] = match;
    await body();
    let held = 0;
    const free = [];
    for (const e of entriesOf(a.dir, chat).items) {
      if (isBusy(keyOf(a.dir, chat, e.fid))) held++;
      else free.push(e.folder);
    }
    const removed = dropAll(a.dir, free).filter(Boolean).length;
    return reply(200, { removed, busy: held });
  }

  const routes = limits.quota > 0 ? [
    ['GET', '/files', list],
    ['PUT', at(`${CHAT}\\/${FILE}`), create],
    ['PUT', at(`${CHAT}\\/${FILE}\\/${PART}`), putPart, { bytes: true }],
    ['POST', at(`${CHAT}\\/${FILE}\\/done`), done],
    ['GET', at(`${CHAT}\\/${FILE}`), download],
    ['DELETE', at(`${CHAT}\\/${FILE}`), removeOne],
    ['DELETE', at(CHAT), removeChat],
  ] : [];

  return { routes, chatDeleted, settle: (dir, chat) => settle(dir, chat), sweep };
};
