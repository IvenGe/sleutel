'use strict';
// Claude for everyone who can sign in, with the key of the site (SITE_ANTHROPIC_KEY). The page sends what it would
// send to api.anthropic.com to /api/anthropic/v1/ instead, and this part passes it on with the key of the site.
// It holds a secret on behalf of others, so it passes on as little as it can: the three calls the page makes (the
// list of models, a message, and the count of the tokens of a message that Anthropic refused, to see whether it was
// longer than the model takes), three headers of the caller, a body no larger than the API takes, and of the answer
// its status, three headers and the body as it comes. Without a key, everything here is "not included".
// Not here: who may sign in (auth.js) and the guard against other websites (app.js); a call gets here after both.

const UPSTREAM = 'https://api.anthropic.com/v1';
// The caller's headers that go on. Its cookies, the token of Cloudflare Access and a key of its own stay here.
const ASKED = ['content-type', 'anthropic-version', 'anthropic-beta'];
// Anthropic's headers that come back: what a caller needs to read the answer and to know when to try again.
const ANSWERED = ['content-type', 'retry-after', 'request-id'];
// What the list of models may be asked with; anything else in its address is left out.
const LISTING = ['limit', 'after_id', 'before_id'];

// A failure of this part, written the way Anthropic writes its own, so that a caller reads both alike.
function failed(res, status, type, message, headers = {}) {
  if (res.headersSent) { res.destroy(); return; }       // half an answer is cut off, so that it is not taken for a whole one
  res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', ...headers });
  res.end(JSON.stringify({ type: 'error', error: { type, message } }));
}

// http, https: what makes the call to Anthropic (node's modules). key: the key of the site (none: Claude is not
// included). upstream: where Anthropic's API is. maxBody: the most a body may hold. allowed(email): may this person
// send one more message now? A count of tokens goes by the same checks and counts as a message. listings(email): may
// they ask for the list of models once more now? The page asks for that list when it loads, so it is counted apart: it
// must not use up the messages. log: where failures are told; it never gets a body or the key. connectMs: how long
// making the connection may take; silentMs: how long the connection may then be silent (a long answer that is not
// streamed is silent until it is whole).
function createClaudeRoute({ http, https, key, upstream = UPSTREAM, maxBody, allowed, listings, log = () => {}, connectMs = 15000, silentMs = 300000 }) {
  if (!key) return { routes: ['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE'].map(method => [method, /^\/anthropic(?:\/.*)?$/, ({ reply }) => reply(404, { error: 'not included' })]) };
  const cap = Number.isFinite(maxBody) && maxBody > 0 ? maxBody : 100 * 1024 * 1024, base = String(upstream).replace(/\/+$/, '');

  // Passes one call on, and its answer back as it comes, when may(email) lets it through. Resolves when the call is
  // over, however it ended.
  function pass({ email, res }, method, path, may) {
    const req = res.req;                 // the request itself: its body is passed on as it comes, not read as JSON
    const length = req.headers['content-length'];
    if (method === 'POST' && length !== undefined && !(+length <= cap)) return failed(res, 413, 'request_too_large', 'This request is larger than this site lets through.');
    if (!may(email)) return failed(res, 429, 'rate_limit_error', 'Too many requests to Claude through this site in a minute. Wait a moment, then try again.', { 'retry-after': '60' });
    const headers = { 'x-api-key': key, 'accept-encoding': 'identity' };
    for (const h of ASKED) if (req.headers[h] !== undefined) headers[h] = req.headers[h];
    if (method === 'POST') { if (length !== undefined) headers['content-length'] = length; else headers['transfer-encoding'] = 'chunked'; }
    const to = new URL(base + path);

    return new Promise(done => {
      // A connection of its own for every call: nothing of one call is left on a connection that the next one uses.
      const up = (to.protocol === 'https:' ? https : http).request(to, { method, headers, agent: false });
      let over = false;                  // the call ended before the caller's body did: the rest of it is read and dropped
      const stop = reason => { over = true; up.destroy(Object.assign(new Error(reason), { reason })); };
      const connecting = setTimeout(() => stop('connect'), connectMs);
      up.on('socket', socket => { if (socket.connecting) socket.once(socket.encrypted ? 'secureConnect' : 'connect', () => clearTimeout(connecting)); else clearTimeout(connecting); });
      up.setTimeout(silentMs, () => stop('silent'));
      res.on('close', () => { if (!res.writableEnded) stop('left'); });      // the caller went away: so does the call to Anthropic
      req.on('error', () => {});                                            // a caller that breaks off is seen above

      up.on('response', answer => {
        clearTimeout(connecting);
        const out = { 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', 'x-accel-buffering': 'no' };      // nginx must not hold a stream back
        for (const h of ANSWERED) if (answer.headers[h] !== undefined) out[h] = answer.headers[h];
        res.writeHead(answer.statusCode, out);
        // Each piece goes on as it comes. An answer that breaks off half-way is cut off for the caller too.
        answer.on('data', piece => { if (!res.write(piece)) { answer.pause(); res.once('drain', () => answer.resume()); } });
        answer.on('end', () => { res.end(); done(); });
        answer.on('close', () => { if (!answer.complete) { res.destroy(); done(); } });
        answer.on('error', () => {});
      });
      up.on('error', e => {
        clearTimeout(connecting); over = true; req.resume();
        if (e.reason === 'left') return done();
        if (e.reason === 'too large') failed(res, 413, 'request_too_large', 'This request is larger than this site lets through.');
        else if (e.reason === 'connect' || e.reason === 'silent') { log(`Claude through this site: Anthropic did not ${e.reason === 'connect' ? 'take the connection' : 'answer'} in time`); failed(res, 504, 'api_error', 'Anthropic did not answer in time. Try again.'); }
        else { log('Claude through this site: Anthropic could not be reached: ' + (e.code || e.message)); failed(res, 502, 'api_error', 'Anthropic could not be reached from this site. Try again.'); }
        done();
      });

      if (method !== 'POST') { up.end(); return; }
      // The body goes on piece by piece as it comes in, and is never kept or written anywhere.
      let size = 0;
      req.on('data', piece => {
        if (over) return;
        size += piece.length;
        if (size > cap) { stop('too large'); return; }
        if (!up.write(piece)) { req.pause(); up.once('drain', () => req.resume()); }
      });
      req.on('end', () => { if (!over) up.end(); });
    });
  }

  const listing = query => { const q = new URLSearchParams(); for (const k of LISTING) if (query.has(k)) q.set(k, query.get(k)); const s = q.toString(); return s ? '?' + s : ''; };
  return { routes: [
    ['POST', '/anthropic/v1/messages', ctx => pass(ctx, 'POST', '/messages', allowed)],
    ['POST', '/anthropic/v1/messages/count_tokens', ctx => pass(ctx, 'POST', '/messages/count_tokens', allowed)],
    ['GET', '/anthropic/v1/models', ctx => pass(ctx, 'GET', '/models' + listing(ctx.query), listings)],
  ] };
}

module.exports = createClaudeRoute;
module.exports.UPSTREAM = UPSTREAM;
