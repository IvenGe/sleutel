'use strict';
// Knowledge files of projects: one record per file (sealed by the browser when encryption is on). Here: the
// routes to list them, and to read, save and remove one. The server keeps them and never looks inside.
const path = require('path');

// The most project files one account keeps on the server.
const MAX_DOCS = 1000;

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
  // or more than MAX_DOCS files ('quota'). A record that replaces one counts with its new size only.
  function noRoom(a, id, bytes) {
    if (free && free(a.dir) - bytes < minFree) return 'disk';
    const dir = path.join(a.dir, 'kb'), others = files.names(dir).filter(f => f.endsWith('.json') && f !== id + '.json');
    if (others.length + 1 > MAX_DOCS) return 'quota';
    let used = bytes;
    for (const f of others) { used += files.size(path.join(dir, f)); if (used > quota) return 'quota'; }
    return null;
  }
  const routes = [
    ['GET', '/kb', ({ account: a, reply }) => {
      const dir = path.join(a.dir, 'kb'), out = [];
      for (const f of files.names(dir)) if (f.endsWith('.json')) { const r = files.readJson(path.join(dir, f), null); if (r) out.push({ id: f.slice(0, -5), rev: r.rev, size: r.size || 0 }); }
      return reply(200, { docs: out });
    }],
    ['GET', ONE, ({ account: a, match, reply }) => { const r = files.readJson(fileOf(a, match[1]), null); return r ? reply(200, r) : reply(404, { error: 'Not found' }); }],
    // After the body is read and before anything is written, the room: 507 { error: 'disk' } or { error: 'quota' }.
    ['PUT', ONE, async ({ account: a, match, body, reply }) => {
      const b = await body(); if (b.data === undefined) return reply(400, { error: 'data missing' });
      const rec = { rev: nextRev(), size: JSON.stringify(b.data).length, data: b.data };
      const full = noRoom(a, match[1], Buffer.byteLength(JSON.stringify(rec)));
      if (full) return reply(507, { error: full });
      files.writeJson(fileOf(a, match[1]), rec); return reply(200, { rev: rec.rev });
    }],
    ['DELETE', ONE, ({ account: a, match, reply }) => { files.remove(fileOf(a, match[1])); return reply(200, { ok: true }); }],
  ];
  return { routes };
};
