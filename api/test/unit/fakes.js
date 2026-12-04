'use strict';
// Stand-ins that the unit tests share: a clock that only moves when it is told to, records kept in memory
// instead of on disk, an account made of those, an answer that only remembers what was written to it, and a way
// to call one route of a part and see what it answered. Nothing here touches the disk, the network or the time.
const { EventEmitter } = require('events');
const { createRouter } = require('../../lib/http');

// clock.now() gives the time; clock.tick(ms) moves it on; clock.set(ms) puts it somewhere else.
function fakeClock(start = Date.UTC(2026, 0, 15, 12, 0, 0)) {
  let t = start;
  return { now: () => t, tick: ms => (t += ms), set: ms => (t = ms) };
}

// The functions of lib/files.js, on a Map from file name to record. What is read is a copy, as from a real disk.
// times: when a file or folder was changed last (milliseconds), for the few tests that ask; nothing set reads as 0.
function fakeFiles(disk = new Map()) {
  const copy = v => (v === undefined ? undefined : JSON.parse(JSON.stringify(v))), times = new Map();
  return {
    disk, times,
    modified: f => times.get(f) || 0,
    readJson: (f, d) => (disk.has(f) ? copy(disk.get(f)) : d),
    writeJson: (f, v) => { disk.set(f, copy(v)); },
    exists: f => disk.has(f),
    remove: f => { disk.delete(f); },
    names: dir => [...new Set([...disk.keys()].filter(f => f.startsWith(dir + '/')).map(f => f.slice(dir.length + 1).split('/')[0]))],
  };
}

// What lib/accounts.js gives for one user, on fake files.
function fakeAccount(files, dir = '/users/ann') {
  const idxFile = dir + '/index.json', idx = files.readJson(idxFile, { chats: {}, deleted: {} });
  return { dir, idx, saveIdx: () => files.writeJson(idxFile, idx), chatFile: id => `${dir}/chats/${id}.json`, blob: name => `${dir}/${name}.json` };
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
// Options: email, account, body (what the request carries; an Error to make reading it fail), query, res.
async function call(part, method, path, { email = 'ann@example.com', account, body, query = '', res = fakeRes() } = {}) {
  const router = createRouter();
  for (const route of part.routes) router.add(...route);
  const route = router.find(method, path);
  if (!route) return { found: false };
  const out = { found: true, bodyReads: 0, res };
  await route.handler({ email, account, query: new URLSearchParams(query), match: route.match, res,
    body: async () => { out.bodyReads++; if (body instanceof Error) throw body; return body === undefined ? {} : body; },
    reply: (status, b) => { out.status = status; out.body = b; } });
  return out;
}

module.exports = { fakeClock, fakeFiles, fakeAccount, fakeRes, call };
