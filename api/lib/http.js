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
function createBodyReader(maxBytes) {
  return function readBody(req) {
    return new Promise((resolve, reject) => {
      let size = 0, chunks = [];
      // A body over the limit is read to its end without being kept. Cutting the connection there would be quicker,
      // but a caller that is still sending then sees a lost connection and never the answer that says why.
      req.on('data', c => { size += c.length; if (size > maxBytes) chunks = null; else chunks.push(c); });
      req.on('end', () => {
        if (!chunks) return reject(Object.assign(new Error('too large'), { code: 413 }));
        let body = {};
        try { if (chunks.length) body = JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { return reject(Object.assign(new Error('bad json'), { code: 400 })); }
        if (!body || typeof body !== 'object' || Array.isArray(body)) return reject(Object.assign(new Error('The body has to be a JSON object.'), { code: 400 }));
        resolve(body);
      });
      req.on('error', reject);
    });
  };
}

// A table of routes: method + path -> handler. The path is the exact text or a pattern; with a pattern the handler
// gets what it matched. Parts add their own routes; a new route is a new entry, nothing else changes.
function createRouter() {
  const routes = [];
  return {
    add(method, path, handler) { routes.push({ method, path, handler }); },
    find(method, path) {
      for (const r of routes) {
        if (r.method !== method) continue;
        const match = typeof r.path === 'string' ? (r.path === path ? [path] : null) : r.path.exec(path);
        if (match) return { handler: r.handler, match };
      }
      return null;
    },
  };
}

// Is this the code of a failure that says which HTTP status to answer with? Failures of the disk and the network
// carry text in their code (ENOSPC, ECONNRESET), and Node's own carry names (ERR_INVALID_URL): none of those is a status.
const isStatus = code => Number.isInteger(code) && code >= 400 && code <= 599;

// Turns the handler of the whole API into what http.createServer takes. A handler that fails is logged, and the
// caller gets the status the failure carries in its code (see readBody), or a 500 that says nothing more.
// Whatever fails, it ends here: one request that goes wrong must never end the process for everyone else.
function listener(handle, log) {
  return (req, res) => {
    new Promise(resolve => resolve(handle(req, res))).catch(e => {
      try { log(e); } catch {}
      try {
        // An answer that has begun cannot be taken back: the connection is closed, so the caller sees that it broke off.
        if (res.headersSent) return res.destroy();
        const status = isStatus(e && e.code) ? e.code : 500;
        send(res, status, { error: status === 500 ? 'Server error' : e.message });
      } catch { try { res.destroy(); } catch {} }
    });
  };
}

module.exports = { send, createBodyReader, createRouter, listener };
