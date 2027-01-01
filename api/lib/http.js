'use strict';
// The few things needed to speak HTTP: an answer in JSON, reading a JSON body with a size limit, a table of
// routes, and what happens when a handler fails. Nothing here knows what the routes do.

function send(res, code, obj) {
  const b = JSON.stringify(obj);
  res.writeHead(code, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' });
  res.end(b);
}

// Gives the function that reads the JSON body of a request: an object, and no body at all counts as {}. Its
// failures carry the HTTP status to answer with in their code: 413 for a body over the limit, 400 for one that is
// not JSON or is JSON of another kind (null, a list, a text, a number), so that no route has to check that itself.
// The bodies of all requests share one budget (budget bytes, default maxBytes): the bytes a body has brought in count
// from its first piece until it is read and handled (the turn after its end, by when a route that does not wait for
// anything else has parsed it, decided and answered), or until its answer is finished or its caller left. A request
// whose piece takes them past the budget while another one goes on is paused, and goes on, oldest first, once there is
// room: a body near the limit takes several times its size while it is parsed and handled, so two or three of them at
// once would take more memory than the API has. A request alone, or the only one that is not paused, never waits.
// collect(): collects the garbage of the process, called when a body of at least collectFrom bytes is let go (a quarter
// of the limit), before a paused one goes on: what that body left (its bytes, its text, what was parsed and written of
// it) is then gone before the next one comes in, whatever the collector of garbage would have waited for by itself.
// readBody(req, res, {raw: true}) gives {body, bytes}: the body and the bytes it came as, for a route that checks a
// signature over them (paired devices, paired.js). Those bytes are kept until the route lets go of them.
function createBodyReader(maxBytes, { budget = maxBytes, later = setImmediate, collect = null, collectFrom = Math.ceil(maxBytes / 4) } = {}) {
  let held = 0;
  const reading = new Set(), waiting = [];      // the bodies under way, and those paused, oldest first
  const goes = e => !e.paused && e.mine > 0;
  const room = () => {
    while (waiting.length) {
      if (held >= budget && [...reading].some(goes)) return;
      const e = waiting.shift();
      if (e.done) continue;
      e.paused = false; e.req.resume();
      return;
    }
  };
  // max: a route may take less than the limit of every body (one anyone may send, not signed in: a pairing of a device).
  const reader = function readBody(req, res, { raw = false, max = maxBytes } = {}) {
    const limit = Math.min(max, maxBytes);
    const e = { req, mine: 0, paused: false, done: false };
    reading.add(e);
    const free = () => {
      if (e.done) return;
      e.done = true; reading.delete(e); held -= e.mine;
      const large = e.mine >= collectFrom;
      e.mine = 0;
      if (large && collect) try { collect(); } catch { /* nothing collected by hand: the collector does it in its own time */ }
      room();
    };
    if (res && typeof res.once === 'function') { res.once('finish', free); res.once('close', free); }
    const hold = n => {
      if (e.done) return;
      e.mine += n; held += n;
      if (!e.paused && held > budget && typeof req.pause === 'function' && [...reading].some(o => o !== e && goes(o))) { e.paused = true; req.pause(); waiting.push(e); }
    };
    return new Promise((resolve, reject) => {
      let size = 0, chunks = [];
      // A body whose length the request names (Content-Length, within the limit) is gathered into one buffer of that
      // length as it comes: its pieces go as they are copied, so a body of 40 MB is not held as pieces and as their
      // concatenation at once. A piece past that length (a caller that named too little) goes on in pieces.
      const named = Number(req.headers && req.headers['content-length']);
      let whole = Number.isSafeInteger(named) && named > 0 && named <= limit ? Buffer.allocUnsafe(named) : null, filled = 0;
      // A body over the limit is read to its end without being kept. Cutting the connection there would be quicker,
      // but a caller that is still sending then sees a lost connection and never the answer that says why.
      req.on('data', c => {
        if (size < limit) hold(Math.min(c.length, limit - size));      // what is kept, or what came before the limit
        size += c.length;
        if (size > limit) { chunks = null; whole = null; return; }
        if (whole && filled + c.length <= whole.length) { c.copy(whole, filled); filled += c.length; return; }
        if (whole) { chunks.push(whole.subarray(0, filled)); whole = null; }
        chunks.push(c);
      });
      req.on('end', () => {
        later(free);
        if (!chunks) return reject(Object.assign(new Error('too large'), { code: 413 }));
        let body = {}, kept = null;
        // the bytes go before the text is parsed: a body of 40 MB is not held three times while it is
        const text = () => {      // the text of the body; its bytes are let go before it is parsed (unless raw asks for them)
          const bytes = whole ? whole.subarray(0, filled) : chunks.length ? Buffer.concat(chunks) : null;
          whole = null; chunks = [];
          if (raw) kept = bytes || Buffer.alloc(0);
          return bytes && bytes.length ? bytes.toString('utf8') : '';
        };
        try { const t = text(); if (t) body = JSON.parse(t); } catch { return reject(Object.assign(new Error('bad json'), { code: 400 })); }
        if (!body || typeof body !== 'object' || Array.isArray(body)) return reject(Object.assign(new Error('The body has to be a JSON object.'), { code: 400 }));
        resolve(raw ? { body, bytes: kept } : body);
      });
      req.on('error', err => { free(); reject(err); });
    });
  };
  reader.held = () => held;      // what the bodies under way hold now, in bytes (for the tests)
  return reader;
}

// A table of routes: method + path -> handler. The path is the exact text or a pattern; with a pattern the handler
// gets what it matched. Parts add their own routes; a new route is a new entry, nothing else changes. opts.bytes: the
// route reads its body itself, as raw bytes (application/octet-stream), and never through readBody; takesBytes tells
// lib/app.js so, which lets such a request through its guard and no other one.
function createRouter() {
  const routes = [];
  // The route that fits, the first one added, with what its path matched; null when none fits.
  function fit(method, path) {
    for (const r of routes) {
      if (r.method !== method) continue;
      const match = typeof r.path === 'string' ? (r.path === path ? [path] : null) : r.path.exec(path);
      if (match) return { r, match };
    }
    return null;
  }
  return {
    add(method, path, handler, opts = {}) { routes.push({ method, path, handler, bytes: !!(opts && opts.bytes) }); },
    find(method, path) { const f = fit(method, path); return f ? { handler: f.r.handler, match: f.match } : null; },
    takesBytes(method, path) { const f = fit(method, path); return !!f && f.r.bytes; },
  };
}

// Is this the code of a failure that says which HTTP status to answer with? Failures of the disk and the network
// carry text in their code (ENOSPC, ECONNRESET), and Node's own carry names (ERR_INVALID_URL): none of those is a status.
const isStatus = code => Number.isInteger(code) && code >= 400 && code <= 599;

// A write the disk refused for want of room: the file system is full (ENOSPC), or the quota of the server's user on it
// is used up (EDQUOT).
const FULL = new Set(['ENOSPC', 'EDQUOT']);

// Turns the handler of the whole API into what http.createServer takes. A handler that fails is logged, and the
// caller gets the status the failure carries in its code (see readBody), 507 { error: 'disk' } for a full disk (the
// answer of a write the server refuses itself for room, so the page says the server has no room left), or a 500 that
// says nothing more.
// Whatever fails, it ends here: one request that goes wrong must never end the process for everyone else.
function listener(handle, log) {
  return (req, res) => {
    new Promise(resolve => resolve(handle(req, res))).catch(e => {
      try { log(e); } catch {}
      try {
        // An answer that has begun cannot be taken back: the connection is closed, so the caller sees that it broke off.
        if (res.headersSent) return res.destroy();
        if (e && FULL.has(e.code)) return send(res, 507, { error: 'disk' });
        const status = isStatus(e && e.code) ? e.code : 500;
        send(res, status, { error: status === 500 ? 'Server error' : e.message });
      } catch { try { res.destroy(); } catch {} }
    });
  };
}

module.exports = { send, createBodyReader, createRouter, listener };
