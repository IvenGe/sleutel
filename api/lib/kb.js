'use strict';
// Knowledge files of projects: one record per file (sealed by the browser when encryption is on). Here: the
// routes to list them, and to read, save and remove one. The server keeps them and never looks inside.
const path = require('path');

// nextRev(): the next revision number.
module.exports = function createKb({ files, nextRev }) {
  const ONE = /^\/kb\/([A-Za-z0-9_-]{4,64})$/;
  const fileOf = (a, id) => path.join(a.dir, 'kb', id + '.json');
  const routes = [
    ['GET', '/kb', ({ account: a, reply }) => {
      const dir = path.join(a.dir, 'kb'), out = [];
      for (const f of files.names(dir)) if (f.endsWith('.json')) { const r = files.readJson(path.join(dir, f), null); if (r) out.push({ id: f.slice(0, -5), rev: r.rev, size: r.size || 0 }); }
      return reply(200, { docs: out });
    }],
    ['GET', ONE, ({ account: a, match, reply }) => { const r = files.readJson(fileOf(a, match[1]), null); return r ? reply(200, r) : reply(404, { error: 'Not found' }); }],
    ['PUT', ONE, async ({ account: a, match, body, reply }) => { const b = await body(); if (b.data === undefined) return reply(400, { error: 'data missing' }); const rec = { rev: nextRev(), size: JSON.stringify(b.data).length, data: b.data }; files.writeJson(fileOf(a, match[1]), rec); return reply(200, { rev: rec.rev }); }],
    ['DELETE', ONE, ({ account: a, match, reply }) => { files.remove(fileOf(a, match[1])); return reply(200, { ok: true }); }],
  ];
  return { routes };
};
