'use strict';
// The HTTP side of the runner: who may ask, how a request is read, and how an answer or an error travels back.
// Only the API talks to the runner, and it proves that with a shared token. What can be asked for is the table of
// routes this part is handed (routes.js); it knows nothing about sandboxes itself.
//
// Every request passes the same checks, in this order:
//   /health            answered at once, without a token: the health check of the container
//   the token          401
//   POST only          405
//   the size           413 for more than MAX_BODY; a large body waits for its turn first (503 when it waits too long)
//   the body           400 when it is not a JSON object
//   the owner          400: everything is asked for one user, and that user must be named
//   the route          404 when there is none for this path
// A route can refuse with fail(code, message) from util.js: that code and message are the answer. Anything else
// that goes wrong is written to the log and answered with a 500.
const crypto = require('crypto');
const { parseBody } = require('./body');
const { fail } = require('./util');

const OWNER = /^[a-f0-9]{8,64}$/;
// The page sends at most 20 MB of files along with one command, about 27 MB as text. A body over LARGE has files.
const MAX_BODY = 32 * 1048576, LARGE = 1048576;
const tooLarge = () => fail(413, 'The files sent along with this command are too large together. At most 20 MB can go along with one command.');

// TOKEN: the shared secret. routes: a Map of path -> route(b, answer). b: the body of the request. answer:
// json(code, obj) sends an object; download(size) starts the answer with a file of that many bytes and gives the
// stream to write them to (end it when all went, destroy it to break it off); onLeave(fn) calls fn when the one who
// asked goes away before the answer is sent; bodyDone() says that the route has done with the large parts of the
// body (the files are in the sandbox): from then on the next large body may be read into their memory, so they must
// not be used any more. log(text): a line for the log of the server. LARGE_WAIT: how long a large body may wait for
// its turn, in ms. Returns handle(req, res), for http.createServer.
module.exports = function createHttp({ TOKEN, routes, log, LARGE_WAIT = 45000 }) {
  const token = Buffer.from(TOKEN);
  // Large bodies are read one at a time, and the next one only when the route is done with the files of the one
  // before (or that request has ended). While a body is read and parsed it takes a few times its size in memory,
  // and the runner has a few hundred MB: several at once, or many waiting with their files, would end it for all.
  let line = Promise.resolve();
  function largeTurn() {
    let release; const mine = new Promise(done => { release = done; });
    const before = line; line = before.then(() => mine);
    return new Promise((resolve, reject) => {
      const late = setTimeout(() => { release(); reject(fail(503, 'The server is busy taking in files for other commands. Try again in a minute.')); }, LARGE_WAIT);
      before.then(() => { clearTimeout(late); resolve(release); });
    });
  }
  // The body as an object (see body.js). A small one goes into a buffer of the length it said. A large one goes into
  // the one buffer that every large body uses in turn, made at the first: its files are decoded there, where they are,
  // so however many come, they never take more memory than that. It is counted as it comes, also when its length was
  // not said beforehand; over the limit it is read on and nothing more is kept.
  let shared = null;
  function body(req, len, large) {
    return new Promise((resolve, reject) => {
      if (req.destroyed) return reject(fail(499, 'The request was cancelled.'));
      const all = large ? shared || (shared = Buffer.allocUnsafe(MAX_BODY)) : Buffer.allocUnsafe(len);
      let n = 0;
      req.on('data', d => { if (n + d.length <= all.length) d.copy(all, n); n += d.length; });
      req.on('end', () => {
        if (n > all.length) return reject(tooLarge());
        let b; try { b = parseBody(all.subarray(0, n)); } catch { return reject(fail(400, 'bad json')); }
        if (!b || typeof b !== 'object' || Array.isArray(b)) return reject(fail(400, 'bad json'));
        resolve(b);
      });
      req.on('close', () => reject(fail(499, 'The request was cancelled.')));                        // after the end this changes nothing
    });
  }
  // An answer that has begun (a file on its way) cannot become an error any more; it is broken off instead.
  const send = (res, code, obj) => { if (res.destroyed) return; if (res.headersSent) return res.destroy(); res.writeHead(code, { 'content-type': 'application/json' }); res.end(JSON.stringify(obj)); };
  return async function handle(req, res) {
    let release = () => {};
    try {
      if (req.url === '/health') return send(res, 200, { ok: true });
      const tok = Buffer.from(String(req.headers['x-runner-token'] || ''));
      if (tok.length !== token.length || !crypto.timingSafeEqual(tok, token)) return send(res, 401, { error: 'no' });
      if (req.method !== 'POST') return send(res, 405, { error: 'POST only' });
      const len = +req.headers['content-length'], large = !(len <= LARGE);
      if (len > MAX_BODY) throw tooLarge();
      if (large) release = await largeTurn();
      const b = await body(req, len, large);
      if (typeof b.owner !== 'string' || !OWNER.test(b.owner)) return send(res, 400, { error: 'owner' });
      const route = routes.get(req.url);
      if (!route) return send(res, 404, { error: 'not found' });
      await route(b, {
        json: (code, obj) => send(res, code, obj),
        download: size => { res.writeHead(200, { 'content-type': 'application/octet-stream', 'content-length': size }); return res; },
        onLeave: fn => res.on('close', () => { if (!res.writableEnded) fn(); }),
        bodyDone: () => release(),
      });
    } catch (e) {
      const known = Number.isInteger(e.code) && e.code >= 400 && e.code < 600;
      if (!known) log(e.message);
      // Docker did not answer in time (docker.js): said in words for people, except for a command, whose own words say
      // whether it ran (run.js).
      if (known && e.code === 504 && e.status === 504 && req.url !== '/run') return send(res, 504, { error: 'The sandbox computer did not answer in time (Docker is busy or stuck). Try again in a moment.' });
      send(res, known ? e.code : 500, { error: known ? e.message : 'The sandbox could not run this: ' + String(e.message).slice(0, 200) });
    } finally { release(); }
  };
};
