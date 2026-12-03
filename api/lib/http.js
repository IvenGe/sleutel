'use strict';
// The few things needed to speak HTTP: an answer in JSON, reading a JSON body with a size limit, a table of
// routes, and what happens when a handler fails. Nothing here knows what the routes do.

function send(res, code, obj) {
  const b = JSON.stringify(obj);
  res.writeHead(code, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' });
  res.end(b);
}

// Gives the function that reads the JSON body of a request; no body at all counts as {}. Its failures carry the
// HTTP status to answer with in their code: 413 for a body over the limit, 400 for one that is not JSON.
function createBodyReader(maxBytes) {
  return function readBody(req) {
    return new Promise((resolve, reject) => {
      let size = 0; const chunks = [];
      req.on('data', c => { size += c.length; if (size > maxBytes) { reject(Object.assign(new Error('too large'), { code: 413 })); req.destroy(); } else chunks.push(c); });
      req.on('end', () => { try { resolve(chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {}); } catch { reject(Object.assign(new Error('bad json'), { code: 400 })); } });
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

// Turns the handler of the whole API into what http.createServer takes. A handler that fails is logged, and the
// caller gets the status the failure carries in its code (see readBody), or a 500 that says nothing more.
// Known problem, kept as it was: a failure whose code is not a number (ECONNRESET when an upload is cut off,
// ENOSPC when the disk is full) makes send fail in turn, and that ends the whole process.
function listener(handle, log) {
  return (req, res) => {
    handle(req, res).catch(e => { log(e); send(res, e.code || 500, { error: e.code ? e.message : 'Server error' }); });
  };
}

module.exports = { send, createBodyReader, createRouter, listener };
