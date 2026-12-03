'use strict';
// The HTTP side of the runner: who may ask, how a request is read, and how an answer or an error travels back.
// Only the API talks to the runner, and it proves that with a shared token. What can be asked for is the table of
// routes this part is handed (routes.js); it knows nothing about sandboxes itself.
//
// Every request passes the same checks, in this order:
//   /health            answered at once, without a token: the health check of the container
//   the token          401
//   POST only          405
//   the body           400 when it is not JSON
//   the owner          400: everything is asked for one user, and that user must be named
//   the route          404 when there is none for this path
// A route can refuse with fail(code, message) from util.js: that code and message are the answer. Anything else
// that goes wrong is written to the log and answered with a 500.
const crypto = require('crypto');
const { fail } = require('./util');

const OWNER = /^[a-f0-9]{8,64}$/;

// TOKEN: the shared secret. routes: a Map of path -> route(b, answer). b: the body of the request. answer:
// json(code, obj) sends an object, bytes(buf) sends a file, onLeave(fn) calls fn when the one who asked goes away
// before the answer is sent. log(text): a line for the log of the server.
// Returns handle(req, res), for http.createServer.
module.exports = function createHttp({ TOKEN, routes, log }) {
  function body(req) {
    return new Promise((resolve, reject) => { const c = []; let n = 0; req.on('data', d => { n += d.length; if (n > 60e6) { reject(new Error('too large')); req.destroy(); } else c.push(d); }); req.on('end', () => { try { resolve(JSON.parse(Buffer.concat(c).toString() || '{}')); } catch { reject(fail(400, 'bad json')); } }); });
  }
  const send = (res, code, obj) => { if (res.destroyed) return; res.writeHead(code, { 'content-type': 'application/json' }); res.end(JSON.stringify(obj)); };
  return async function handle(req, res) {
    try {
      if (req.url === '/health') return send(res, 200, { ok: true });
      const tok = String(req.headers['x-runner-token'] || '');
      if (tok.length !== TOKEN.length || !crypto.timingSafeEqual(Buffer.from(tok), Buffer.from(TOKEN))) return send(res, 401, { error: 'no' });
      if (req.method !== 'POST') return send(res, 405, { error: 'POST only' });
      const b = await body(req);
      if (!OWNER.test(b.owner || '')) return send(res, 400, { error: 'owner' });
      const route = routes.get(req.url);
      if (!route) return send(res, 404, { error: 'not found' });
      await route(b, {
        json: (code, obj) => send(res, code, obj),
        bytes: buf => { res.writeHead(200, { 'content-type': 'application/octet-stream', 'content-length': buf.length }); res.end(buf); },
        onLeave: fn => res.on('close', () => { if (!res.writableEnded) fn(); }),
      });
    } catch (e) {
      const known = Number.isInteger(e.code) && e.code >= 400 && e.code < 600;
      if (!known) log(e.message);
      send(res, known ? e.code : 500, { error: known ? e.message : 'The sandbox could not run this: ' + String(e.message).slice(0, 200) });
    }
  };
};
