'use strict';
// Keeping the devices of one user the same: every device sends what changed and asks for what changed elsewhere
// since the revision number it saw last. Here: the routes for that (/sync, /settings, /projects, /batch).
// Chats are kept one record each; the settings and the list of projects are each kept whole.
// Not here: where a user's records are (accounts.js) and how revision numbers are given out (revisions.js).
const { isId } = require('./ids');

// nextRev(): the next revision number. lastRev(): the last one that was given out.
// chatDeleted(account, id): told of every chat a user deletes, for what else has to go with it (its public links).
// settingsSaved(account, data): told of every save of the settings, for what follows from them elsewhere (with
// encryption switched on, the sandbox log keeps no commands).
module.exports = function createStorage({ files, nextRev, lastRev, now, chatDeleted = () => {}, settingsSaved = () => {} }) {
  const WHOLE = ['settings', 'projects'];   // the records that are kept whole; a new one is one more name here
  const routes = [
    ['GET', '/sync', ({ account: a, query, reply }) => {
      const since = Math.max(0, parseInt(query.get('since') || '0', 10) || 0);
      const out = { now: Math.max(lastRev(), now()), chats: [], deleted: [] };
      for (const name of WHOLE) {
        const b = files.readJson(a.blob(name), null);
        if (b && b.rev > since) out[name] = b;
      }
      for (const [id, rev] of Object.entries(a.idx.chats)) if (rev > since) { const c = files.readJson(a.chatFile(id), null); if (c) out.chats.push(c); }
      for (const [id, rev] of Object.entries(a.idx.deleted)) if (rev > since) out.deleted.push(id);
      return reply(200, out);
    }],
    ['PUT', new RegExp('^/(' + WHOLE.join('|') + ')$'), async ({ account: a, match, body, reply }) => {
      const b = await body();
      if (b.data === undefined) return reply(400, { error: 'data missing' });
      const rec = { rev: nextRev(), data: b.data };
      files.writeJson(a.blob(match[1]), rec);
      if (match[1] === 'settings') settingsSaved(a, b.data);
      return reply(200, { rev: rec.rev });
    }],
    // Chats that changed (put) and chats that were thrown away (del), in one request. The index is read again once the
    // body is in: another request of the account may have changed it while this one waited for its body, and from
    // here on to saveIdx nothing waits.
    ['POST', '/batch', async ({ account: a, body, reply }) => {
      const b = await body(), revs = {};
      a.reload();
      for (const c of Array.isArray(b.put) ? b.put : []) {
        if (!c || !isId(c.id)) continue;
        const rev = nextRev();
        files.writeJson(a.chatFile(c.id), { rev, data: c });
        a.idx.chats[c.id] = rev; delete a.idx.deleted[c.id]; revs[c.id] = rev;
      }
      for (const id of Array.isArray(b.del) ? b.del : []) {
        if (!isId(id)) continue;
        files.remove(a.chatFile(id)); chatDeleted(a, id);
        const rev = nextRev();
        delete a.idx.chats[id]; a.idx.deleted[id] = rev; revs[id] = rev;
      }
      a.saveIdx();
      return reply(200, { revs, now: lastRev() });
    }],
  ];
  return { routes };
};
