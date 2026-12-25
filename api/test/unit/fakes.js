'use strict';
// Stand-ins that the unit tests share: a clock that only moves when it is told to, records kept in memory
// instead of on disk, an account made of those, a change of an account (accounts.change) on those records, an
// answer that only remembers what was written to it, a way to call one route of a part and see what it answered,
// and the file store of lib/file-store.js in memory. Nothing here touches the disk, the network or the time.
const { EventEmitter } = require('events');
const crypto = require('crypto');
const { createRouter } = require('../../lib/http');
const { headOfText, headStartOfText, keysUpTo, revOfText, trashHeadOfText, trashOfText } = require('../../lib/files');
const { createChange } = require('../../lib/accounts');

// clock.now() gives the time; clock.tick(ms) moves it on; clock.set(ms) puts it somewhere else.
function fakeClock(start = Date.UTC(2026, 0, 15, 12, 0, 0)) {
  let t = start;
  return { now: () => t, tick: ms => (t += ms), set: ms => (t = ms) };
}

// Timers on such a clock (paired devices: long polls, waits, codes that expire): later(fn, ms) runs fn once the clock has
// been moved to its moment by advance(ms), never by itself; cancel(id) takes it back; pending() says how many wait.
// advance moves the clock from one due timer to the next, in order, so that a timer set by another sees the time it ran.
function fakeTimers(clock) {
  const due = new Map();
  let n = 0;
  return {
    later: (fn, ms) => { const id = ++n; due.set(id, { at: clock.now() + Math.max(0, ms || 0), fn }); return id; },
    cancel: id => { due.delete(id); },
    pending: () => due.size,
    advance(ms) {
      const end = clock.now() + ms;
      for (;;) {
        let next = null;
        for (const [id, d] of due) if (d.at <= end && (!next || d.at < next[1].at || (d.at === next[1].at && id < next[0]))) next = [id, d];
        if (!next) break;
        due.delete(next[0]);
        if (next[1].at > clock.now()) clock.set(next[1].at);
        next[1].fn();
      }
      clock.set(end);
    },
  };
}

// The functions of lib/files.js, on a Map from file name to record. What is read is a copy, as from a real disk.
// times: when a file or folder was changed last (milliseconds), for the few tests that ask; nothing set reads as 0.
// log: the durable steps in the order they were made: ['write', file], ['remove', file], ['rename', from, to].
// A record's head and its revision, and a trash entry and its head, are read by the code of lib/files.js (headOfText,
// headStartOfText, revOfText, trashHeadOfText, trashOfText), from its JSON text. The strict reads (readJsonIfThere,
// namesStrict) are the lenient ones here: a test that wants the disk to refuse one sets its own.
function fakeFiles(disk = new Map()) {
  const copy = v => (v === undefined ? undefined : JSON.parse(JSON.stringify(v))), times = new Map(), log = [];
  const text = f => (disk.has(f) && disk.get(f) !== undefined ? JSON.stringify(disk.get(f)) : null);
  return {
    disk, times, log,
    modified: f => times.get(f) || 0,
    readJson: (f, d) => (disk.has(f) ? copy(disk.get(f)) : d),
    readJsonIfThere: f => (disk.has(f) ? copy(disk.get(f)) : undefined),
    writeJson: (f, v) => { disk.set(f, copy(v)); },
    exists: f => disk.has(f),
    remove: f => { disk.delete(f); },
    names: dir => [...new Set([...disk.keys()].filter(f => f.startsWith(dir + '/')).map(f => f.slice(dir.length + 1).split('/')[0]))],
    namesStrict: dir => [...new Set([...disk.keys()].filter(f => f.startsWith(dir + '/')).map(f => f.slice(dir.length + 1).split('/')[0]))],
    writeJsonDurable: (f, v) => { log.push(['write', f]); disk.set(f, copy(v)); },
    writeTextDurable: (f, t) => { log.push(['write', f]); disk.set(f, JSON.parse(Array.isArray(t) ? t.join('') : t)); },
    readText: text,
    readHead: f => headOfText(text(f)),
    readHeadStart: f => headStartOfText(text(f)),
    readProposalHead: f => { const t = text(f); if (t === null) return null; const top = keysUpTo(t, 0, 'data'); if (top) return top.head; const v = disk.get(f); return v && typeof v === 'object' && !Array.isArray(v) ? copy(v) : null; },
    revOf: f => revOfText(text(f)),
    readTrashHead: f => trashHeadOfText(text(f)),
    readTrash: f => trashOfText(text(f)),
    // the head as stored (every key but data) goes through fn; the data stays as it was, the last key
    rewriteHead: (f, fn) => {
      const v = disk.get(f);
      if (!v || typeof v !== 'object' || Array.isArray(v) || !Object.hasOwn(v, 'data')) return false;
      const { data, ...head } = copy(v), next = { ...fn(head) };
      delete next.data;
      log.push(['write', f]); disk.set(f, { ...next, data });
      return true;
    },
    removeDurable: f => { if (disk.has(f)) log.push(['remove', f]); disk.delete(f); },
    rename: (from, to) => {
      if (!disk.has(from)) throw Object.assign(new Error(`ENOENT: no such file or directory, rename '${from}' -> '${to}'`), { code: 'ENOENT' });
      log.push(['rename', from, to]); disk.set(to, disk.get(from)); disk.delete(from);
    },
    size: f => (disk.has(f) ? Buffer.byteLength(text(f) || '') : 0),
  };
}

// accounts.change on fake files: the same steps in the same order (lib/accounts.js createChange), without the repair
// at an account's first request, so a test sets up the folder it needs and sees only what its own change wrote.
// change(dir, fn) → what fn gave; files.log shows what was written. One change per fake files, as one per process:
// a change inside a change of the same account is refused, also through two fake accounts of that folder.
const changes = new WeakMap();
const fakeChange = files => { if (!changes.has(files)) changes.set(files, createChange({ files })); return changes.get(files); };

// What lib/accounts.js gives for one user, on fake files. change(fn) is fakeChange's, on this folder.
function fakeAccount(files, dir = '/users/ann') {
  const idxFile = dir + '/index.json', read = () => files.readJson(idxFile, { chats: {}, deleted: {} });
  const a = { dir, idx: read(), reload: () => (a.idx = read()), saveIdx: () => files.writeJson(idxFile, a.idx), chatFile: id => `${dir}/chats/${id}.json`, blob: name => `${dir}/${name}.json`, change: fn => fakeChange(files)(dir, fn) };
  return a;
}

// An answer to a request that only remembers what was written to it. res.emit('close') plays a caller who left.
// Like the real one it refuses a status that is no status, and knows whether the answer has begun or was cut off.
function fakeRes() {
  const res = new EventEmitter();
  return Object.assign(res, {
    status: null, headers: null, text: null, writableEnded: false, headersSent: false, destroyed: false,
    writeHead(status, headers) {
      if (!Number.isInteger(status) || status < 100 || status > 999) throw Object.assign(new RangeError('Invalid status code: ' + status), { code: 'ERR_HTTP_INVALID_STATUS_CODE' });
      res.status = status; res.headers = headers; res.headersSent = true;
    },
    end(b) { res.text = b === undefined ? '' : String(b); res.writableEnded = true; },
    destroy() { res.destroyed = true; },
  });
}

// Calls one route of a part the way lib/app.js does. Gives { status, body } of the JSON answer (both undefined
// when the route answered in another way), bodyReads (how often the route asked for the body) and res.
// Options: email, account, body (what the request carries; an Error to make reading it fail), query, res, req (the
// request as a stream, for the routes that read their bytes themselves), ua and addr (the caller's browser and
// address, as lib/app.js tells them).
async function call(part, method, path, { email = 'ann@example.com', account, body, query = '', res = fakeRes(), req, ua = '', addr = '' } = {}) {
  const router = createRouter();
  for (const route of part.routes) router.add(...route);
  const route = router.find(method, path);
  if (!route) return { found: false };
  const out = { found: true, bodyReads: 0, res };
  await route.handler({ email, account, query: new URLSearchParams(query), match: route.match,
    body: async () => { out.bodyReads++; if (body instanceof Error) throw body; return body === undefined ? {} : body; },
    reply: (status, b) => { out.status = status; out.body = b; }, res, req, ua, addr });
  return out;
}

// The file store of lib/file-store.js in memory, with the same members. A folder is a path that holds {meta, parts:
// Map(n -> Buffer), names: Set of other names in it (leftovers), changed: when it was changed}; a chat folder is there
// while a folder is in it. A part is read from its request chunk by chunk, to its end, as the real one reads it, and
// counts only when it came whole with its sha; folders are made by makeUpload only. A name that ends in
// .<pid>.<ms>.gone is what a removal cut short left (isGone); a copy shares the parts of its source. Set store.full
// to make a part or a copy meet a full disk. store.streams: what was read out ({folder, start, end}); the bytes go to res.end as latin1.
// store.removals: the folders of every removeAll, one list per call.
function fakeStore({ now = () => 0, free = () => Infinity } = {}) {
  const folders = new Map(), streams = [];
  const kids = dir => [...new Set([...folders.keys()].filter(f => f.startsWith(dir + '/')).map(f => f.slice(dir.length + 1).split('/')[0]))].sort();
  const enoent = f => Object.assign(new Error('ENOENT: no such file or directory, ' + f), { code: 'ENOENT' });
  const wantOf = (m, n) => (n < m.parts - 1 ? m.part : m.size - m.part * (m.parts - 1));
  const store = {
    folders, streams, full: false, removals: [],
    where: (dir, chat, fid) => ({ chat: `${dir}/files/${chat}`, up: fid === undefined ? undefined : `${dir}/files/${chat}/${fid}.up`, file: fid === undefined ? undefined : `${dir}/files/${chat}/${fid}` }),
    chats: dir => kids(dir + '/files'),
    list: chat => kids(chat),
    exists: f => folders.has(f),
    readMeta: f => (folders.has(f) && folders.get(f).meta ? { ...folders.get(f).meta } : null),
    writeMeta: (f, meta) => { if (!folders.has(f)) throw enoent(f); Object.assign(folders.get(f), { meta: { ...meta }, changed: now() }); },
    makeUpload: (f, meta) => { if (!folders.has(f)) folders.set(f, { meta: null, parts: new Map(), names: new Set(), changed: now() }); store.writeMeta(f, meta); },
    present: f => (folders.has(f) ? [...folders.get(f).parts.keys()].sort((a, b) => a - b) : []),
    missing: (f, m) => { const out = []; for (let n = 0; n < m.parts; n++) { const p = folders.has(f) && folders.get(f).parts.get(n); if (!p || p.length !== wantOf(m, n)) out.push(n); } return out; },
    async writePart(f, n, req, { want, sha }) {
      const hash = crypto.createHash('sha256'), got = [];
      let size = 0;
      try { for await (const c of req) { size += c.length; if (size <= want) { hash.update(c); got.push(c); } } } catch { return 'aborted'; }
      if (size !== want) return 'length';
      if (hash.digest('hex') !== sha) return 'sha';
      if (store.full) return 'disk';
      if (!folders.has(f)) return 'gone';
      const node = folders.get(f);
      node.parts.set(n, Buffer.concat(got)); node.changed = now();
      if (node.meta) node.meta = { ...node.meta, at: now() };
      return 'ok';
    },
    copy: (from, up, to, meta, done) => {
      if (!folders.has(from)) return 'gone';
      if (store.full) return 'disk';
      folders.set(to, { meta: { ...done }, parts: new Map(folders.get(from).parts), names: new Set(), changed: now() });
      return 'ok';
    },
    finish: (from, to, meta) => { const node = folders.get(from); if (!node) throw enoent(from); folders.delete(from); folders.set(to, { ...node, meta: { ...meta } }); },
    async stream(f, meta, start, end, res) {
      streams.push({ folder: f, start, end });
      res.end(Buffer.concat(store.present(f).map(n => folders.get(f).parts.get(n))).subarray(start, end + 1).toString('latin1'));
      return 'done';
    },
    remove: f => folders.delete(f),
    removeAll: fs => { store.removals.push([...fs]); return fs.map(f => folders.delete(f)); },
    isGone: name => /\.\d+\.\d+\.gone$/.test(name),
    removeGone: (chat, name) => { folders.delete(`${chat}/${name}`); },
    tidy: () => {},
    leftovers: f => (folders.has(f) ? [...folders.get(f).names].filter(name => /\.\d+\.\d+\.tmp$/.test(name)) : []),
    removeName: (f, name) => { if (folders.has(f)) folders.get(f).names.delete(name); },
    changed: f => (folders.has(f) ? folders.get(f).changed : 0),
    free: dir => free(dir),
  };
  return store;
}

module.exports = { fakeClock, fakeTimers, fakeFiles, fakeChange, fakeAccount, fakeRes, call, fakeStore };
