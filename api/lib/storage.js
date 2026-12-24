'use strict';
// Keeping the devices of one user the same: every device sends what changed and asks for what changed elsewhere
// since the revision number it saw last. Here: the routes for that (/sync, /settings, /projects, /batch).
// Chats are kept one record each; the settings and the list of projects are each kept whole. Every record is a head
// (SYNC-DESIGN 3.1: who wrote it, when, the revisions before it, the shas of its versions, the data last), and every
// change of an account is one step of the account's change (accounts.js), made after the whole body was read: it reads
// the index, decides, and has the records, the moves to the trash and the index written durably, the index last.
// Revisions are the account's own (sync-rules nextRev: one more than the last, never below the clock), and the "now"
// of a pull is the revision of the account, never a reading of the clock: a write in the same millisecond as a pull
// comes in the next one. A deleted chat goes to the trash (trash/<id>@<rev>.json, {at, by, rec}), and its tombstone
// stays for good: from here on no sync route removes a record from the disk.
// Release 1, step 1 so far: today's answers, for every request. A labelled request (pv: 1, of the page of Release 1)
// is served as an unlabelled one; its label only names the writer ('p1:' + its tab). Old pages' proposals (3.5) and
// the rules of the labelled routes (3.3) come in the next parts of this step.
// Not here: where a user's records are and how a change is written (accounts.js), the rules of a record (sync-rules.js).
const { isId } = require('./ids');
const { nextRev, labelOf, writerTag, headOf, lockOf } = require('./sync-rules');

const WHOLE = ['settings', 'projects'];   // the records that are kept whole; a new one is one more name here
const TAB = /^[A-Za-z0-9_-]{1,64}$/;      // the id of a tab of the page of Release 1 (the design names no rule: decision c)
const isObject = x => !!x && typeof x === 'object' && !Array.isArray(x);
// The index and the answers are keyed by chat ids, and an id may be the name of a property of every object
// (constructor, __proto__): only own properties count, and they are made as own properties.
const own = (o, k) => isObject(o) && Object.prototype.hasOwnProperty.call(o, k);
const put = (o, k, v) => Object.defineProperty(o, k, { value: v, writable: true, enumerable: true, configurable: true });
const revOf = (o, k) => (own(o, k) ? o[k] : undefined);

// now(): the clock. chatDeleted(account, id): told of every chat a user deleted, once its delete is written, for what
// else has to go with it (its public links, its files on the server). settingsSaved(account, data): told of every
// save of the settings, once it is written, for what follows from them elsewhere (with encryption switched on, the
// sandbox log keeps no commands).
module.exports = function createStorage({ files, now, chatDeleted = () => {}, settingsSaved = () => {} }) {
  // Who writes, as `by` in the heads and the trash (3.2 writerTag): 'p1:' + its tab for a labelled request, else the
  // old page of this browser and address. Null for a labelled request without a usable tab id: it is refused.
  function writerOf(path, query, b, { ua, addr }) {
    const label = labelOf(path, query, b);
    if (label !== 'p1') return writerTag({ label: 'p0', ua, addr });
    const tab = b.tab !== undefined ? b.tab : query.get('tab');
    return typeof tab === 'string' && TAB.test(tab) ? writerTag({ label, tab }) : null;
  }
  // The lock of the account as its settings hold it (its fingerprint, '' without one): what a sealed record without k
  // was sealed under (kOf). Read in the change, from the disk.
  const lockIn = io => { const s = io.readFile(io.blob('settings'), null); return lockOf(isObject(s) ? s.data : null).fp; };
  // A chat put as today's routes take it: written whatever it brings, under the next revision of the account. Its head
  // goes on from the version it replaces, live or deleted, as applyPut's does; a chat put twice in one request goes on
  // from the first of the two (written: what this change writes, by id).
  function putChat(idx, io, data, { t, by, fp, written }) {
    const id = data.id, live = own(idx.chats, id), cur = live ? idx.chats[id] : revOf(idx.deleted, id) || 0;
    const prev = written.get(id) || (live ? io.readHead(io.chatFile(id)) : null);
    const rev = nextRev(idx, t), head = headOf(cur ? { rev: cur, wid: prev && prev.wid, hist: prev && prev.hist, shas: prev && prev.shas } : null, data, { rev, by, wid: '', now: t, fp });
    io.write(io.chatFile(id), head); written.set(id, head);
    put(idx.chats, id, rev); delete idx.deleted[id];
    return rev;
  }
  // A delete as today's routes take it: a live chat's record goes to the trash whole, named by the version that was
  // deleted; a tombstone under the next revision of the account, also for a chat the server never had (devices that
  // hold it hear of it). The tombstone is kept for good.
  function deleteChat(idx, io, id, { t, by }) {
    if (own(idx.chats, id)) io.moveToTrash({ name: `${id}@${idx.chats[id]}`, id, at: t, by });
    const rev = nextRev(idx, t);
    delete idx.chats[id]; put(idx.deleted, id, rev);
    return rev;
  }

  const routes = [
    // What changed after since: whole records cut down to their rev and data, the ids of the chats deleted, and now:
    // the revision of the account (the highest revision it holds, when its index lost its counter), as the cursor of
    // the next pull. The account was opened for this request, so its index is as it is now.
    ['GET', '/sync', ({ account: a, query, reply }) => {
      const since = Math.max(0, parseInt(query.get('since') || '0', 10) || 0), idx = a.idx || {};
      const out = { now: 0, chats: [], deleted: [] };
      let top = Number.isFinite(idx.rev) ? idx.rev : 0;
      const seen = rev => { if (Number.isFinite(rev) && rev > top) top = rev; return rev > since; };
      for (const name of WHOLE) {
        const b = files.readJson(a.blob(name), null);
        if (isObject(b) && seen(b.rev)) out[name] = { rev: b.rev, data: b.data };
      }
      for (const [id, rev] of Object.entries(isObject(idx.chats) ? idx.chats : {})) if (seen(rev)) { const c = files.readJson(a.chatFile(id), null); if (isObject(c)) out.chats.push({ rev: c.rev, data: c.data }); }
      for (const [id, rev] of Object.entries(isObject(idx.deleted) ? idx.deleted : {})) if (seen(rev)) out.deleted.push(id);
      out.now = top;
      return reply(200, out);
    }],
    ['PUT', new RegExp('^/(' + WHOLE.join('|') + ')$'), async ({ account: a, match, query, body, reply, ua, addr }) => {
      const b = await body(), name = match[1];
      if (b.data === undefined) return reply(400, { error: 'data missing' });
      const by = writerOf('/' + name, query, b, { ua, addr });
      if (!by) return reply(400, { error: 'tab' });
      const rev = a.change((idx, io) => {
        const t = now(), file = io.blob(name), rev = nextRev(idx, t);
        io.write(file, headOf(io.readHead(file), b.data, { rev, by, wid: '', now: t, fp: name === 'settings' ? lockOf(b.data).fp : lockIn(io) }));
        return rev;
      });
      if (name === 'settings') settingsSaved(a, b.data);
      return reply(200, { rev });
    }],
    // Chats that changed (put) and chats that were thrown away (del), in one request, puts first. The change reads the
    // index once the body is in: another request of the account may have changed it while this one waited for its body.
    ['POST', '/batch', async ({ account: a, query, body, reply, ua, addr }) => {
      const b = await body();
      const by = writerOf('/batch', query, b, { ua, addr });
      if (!by) return reply(400, { error: 'tab' });
      const puts = (Array.isArray(b.put) ? b.put : []).filter(c => isObject(c) && isId(c.id)), dels = (Array.isArray(b.del) ? b.del : []).filter(isId);
      const answer = a.change((idx, io) => {
        const t = now(), revs = {}, ctx = { t, by, fp: puts.length ? lockIn(io) : '', written: new Map() };
        for (const c of puts) put(revs, c.id, putChat(idx, io, c, ctx));
        for (const id of dels) put(revs, id, deleteChat(idx, io, id, ctx));
        return { revs, now: Number.isFinite(idx.rev) ? idx.rev : 0 };
      });
      for (const id of dels) chatDeleted(a, id);
      return reply(200, answer);
    }],
  ];
  return { routes };
};
