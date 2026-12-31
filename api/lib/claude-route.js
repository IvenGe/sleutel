'use strict';
// Claude for everyone who can sign in, with the key of the site (SITE_ANTHROPIC_KEY). The page sends what it would
// send to api.anthropic.com to /api/anthropic/v1/ instead, and this part passes it on with the key of the site.
// It holds a secret on behalf of others, so it passes on as little as it can: the three calls the page makes (the
// list of models, a message, and the count of the tokens of a message that Anthropic refused, to see whether it was
// longer than the model takes), three headers of the caller (of its betas only the one the page uses), a body no larger
// than the API takes, and of the answer its status, three headers and the body as it comes. Without a key, everything
// here is "not included".
// Each message is told to a meter (ledger.js) as it goes, so that what the site's key paid for it is counted per person;
// the meter sees the answer's pieces after the caller got them and keeps no copy, and nothing it does reaches the call
// but what it says: a message over the person's monthly limit is refused before it reaches Anthropic, and a stream
// that runs past it while others of the person run too is cut off.
// What Anthropic answered (a 2xx, its errors of key, limit and load, no connection) is told to seen, for the owner.
// Not here: who may sign in (auth.js) and the guard against other websites (app.js); a call gets here after both.

const UPSTREAM = 'https://api.anthropic.com/v1';
// The caller's headers that go on. Its cookies, the token of Cloudflare Access and a key of its own stay here.
const ASKED = ['content-type', 'anthropic-version', 'anthropic-beta'];
// The betas that go on: the ones the page uses (chat/formats/anthropic.js: connectors, and the clearing of old tool
// results in a reply that uses the screen of a paired device, which only makes the input smaller and is billed as the
// usage says). Others make attempts that the usage of the answer leaves out or bills at another model's price
// (compaction, server-side fallbacks, the advisor tool), so that what the meter counts would be a part of what the
// site's key paid.
const BETAS = new Set(['mcp-client-2025-11-20', 'context-management-2025-06-27']);
const betasOf = v => String(v).split(',').map(b => b.trim()).filter(b => BETAS.has(b)).join(',');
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
// streamed is silent until it is whole). meter: what counts each message (ledger.js createMeter; none: nothing is
// counted, and the road is as it was; it may refuse a message, m.refused, or stop a stream, 'stop' from m.piece).
// seen(event): told { ok: true } after a 2xx, { status } after Anthropic's 401,
// 403, 429 and 5xx, and { reason: 'connect' | 'silent' | 'unreachable' } when it could not be reached; never a body, a
// header or the key, and not of 400, 404 or 413, which are about the caller's request. The one told adds the moment.
function createClaudeRoute({ http, https, key, upstream = UPSTREAM, maxBody, allowed, listings, log = () => {}, connectMs = 15000, silentMs = 300000, meter = null, seen = () => {} }) {
  if (!key) return { routes: ['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE'].map(method => [method, /^\/anthropic(?:\/.*)?$/, ({ reply }) => reply(404, { error: 'not included' })]) };
  const cap = Number.isFinite(maxBody) && maxBody > 0 ? maxBody : 100 * 1024 * 1024, base = String(upstream).replace(/\/+$/, '');

  // The meter and seen are told through these alone: whatever they do, a fault of theirs never touches the call.
  const tell = (m, what, ...args) => { if (m) try { return m[what](...args); } catch {} return undefined; };
  const hear = event => { try { seen(event); } catch {} };
  const metering = (ctx, length) => { try { return meter.begin(ctx, { length: length !== undefined ? +length : undefined }) || null; } catch { return null; } };

  // Passes one call on, and its answer back as it comes, when may(email) lets it through. metered: what it costs is
  // counted (the messages; a count of tokens and the list of models cost nothing at Anthropic). Resolves when the call
  // is over, however it ended.
  function pass(ctx, method, path, may, metered) {
    const { email, res } = ctx, req = res.req;      // the request itself: its body is passed on as it comes, not read as JSON
    const length = req.headers['content-length'];
    if (method === 'POST' && length !== undefined && !(+length <= cap)) return failed(res, 413, 'request_too_large', 'This request is larger than this site lets through.');
    if (!may(email)) return failed(res, 429, 'rate_limit_error', 'Too many requests to Claude through this site in a minute. Wait a moment, then try again.', { 'retry-after': '60' });
    const m = metered && meter ? metering(ctx, length) : null;
    // Over the person's limit this month (or eight of their messages in flight, or a ledger that cannot be read, or a
    // file of limits that could not be read since the start: 503 with retry-after 30): the meter's words, and nothing
    // reaches Anthropic.
    const no = m && m.refused;
    if (no && typeof no === 'object') return failed(res, no.status, no.type, no.message, no.headers);
    const headers = { 'x-api-key': key, 'accept-encoding': 'identity' };
    for (const h of ASKED) if (req.headers[h] !== undefined) headers[h] = req.headers[h];
    if (headers['anthropic-beta'] !== undefined) { const b = betasOf(headers['anthropic-beta']); if (b) headers['anthropic-beta'] = b; else delete headers['anthropic-beta']; }
    if (method === 'POST') { if (length !== undefined) headers['content-length'] = length; else headers['transfer-encoding'] = 'chunked'; }
    const to = new URL(base + path);

    return new Promise(done => {
      // A connection of its own for every call: nothing of one call is left on a connection that the next one uses.
      const up = (to.protocol === 'https:' ? https : http).request(to, { method, headers, agent: false });
      let over = false;                  // the call ended before the caller's body did: the rest of it is read and dropped
      let sent = false, answered = false;      // all of the caller's message went to Anthropic; Anthropic's answer began
      let gone = false;                  // the caller left after its whole message went and before the answer began
      const stop = reason => { over = true; up.destroy(Object.assign(new Error(reason), { reason })); };
      const connecting = setTimeout(() => stop('connect'), connectMs);
      up.on('socket', socket => { if (socket.connecting) socket.once(socket.encrypted ? 'secureConnect' : 'connect', () => clearTimeout(connecting)); else clearTimeout(connecting); });
      up.setTimeout(silentMs, () => stop('silent'));
      // The caller went away: so does the call to Anthropic. But a metered message that went whole is followed until its
      // answer begins, as Anthropic may make and bill a whole answer the caller hung up on: then a stream is stopped (Stop
      // saves what is not made yet) and any other answer is read to its end for the meter alone.
      res.on('close', () => { if (res.writableEnded) return; if (m && sent && !answered) gone = true; else stop('left'); });
      req.on('error', () => {});                                            // a caller that breaks off is seen above

      up.on('response', answer => {
        clearTimeout(connecting); answered = true;
        const code = answer.statusCode, type = answer.headers['content-type'];
        tell(m, 'answer', code, type);
        if (code >= 200 && code <= 299) hear({ ok: true });
        else if (code === 401 || code === 403 || code === 429 || code >= 500) hear({ status: code });
        if (!gone) {
          const out = { 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', 'x-accel-buffering': 'no' };      // nginx must not hold a stream back
          for (const h of ANSWERED) if (answer.headers[h] !== undefined) out[h] = answer.headers[h];
          res.writeHead(code, out);
        }
        // Each piece goes on as it comes, and only then to the meter. An answer that breaks off half-way is cut off for the caller too.
        // A stream the meter says stop to (it took the month past the person's limit while others of theirs run) ends as
        // for a caller who left, and the caller's connection is cut, so that half an answer is not taken for a whole one:
        // in the next turn, once the piece just written is on its way (node sends what a write framed at the end of this one).
        answer.on('data', piece => {
          if (!gone && !res.write(piece)) { answer.pause(); res.once('drain', () => answer.resume()); }
          if (tell(m, 'piece', piece) === 'stop' && !over) { stop('limit'); setImmediate(() => res.destroy()); }
        });
        // Only an answer that came to its end is whole: the meter reads an answer that is not streamed by its usage then
        // alone, as in one cut off part way what reads as the last usage may be one in its content.
        answer.on('end', () => { if (!gone) res.end(); tell(m, 'end', true); done(); });
        answer.on('close', () => { if (!answer.complete) { tell(m, 'end'); if (!gone) res.destroy(); done(); } });
        answer.on('error', () => {});
        if (gone && /^\s*text\/event-stream/i.test(type || '')) stop('left');
      });
      up.on('error', e => {
        clearTimeout(connecting); over = true; req.resume();
        tell(m, 'end');                  // first: no message in flight is ever left without its count
        if (e.reason === 'left' || e.reason === 'limit') return done();      // the caller is gone, or was cut off: nothing to say to it
        if (e.reason === 'too large') failed(res, 413, 'request_too_large', 'This request is larger than this site lets through.');
        else if (e.reason === 'connect' || e.reason === 'silent') {
          log(`Claude through this site: Anthropic did not ${e.reason === 'connect' ? 'take the connection' : 'answer'} in time`); hear({ reason: e.reason });
          if (!gone) failed(res, 504, 'api_error', 'Anthropic did not answer in time. Try again.');
        } else {
          log('Claude through this site: Anthropic could not be reached: ' + (e.code || e.message)); hear({ reason: 'unreachable' });
          if (!gone) failed(res, 502, 'api_error', 'Anthropic could not be reached from this site. Try again.');
        }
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
      req.on('end', () => { if (over) return; up.end(); sent = true; tell(m, 'sent', size); });
    });
  }

  const listing = query => { const q = new URLSearchParams(); for (const k of LISTING) if (query.has(k)) q.set(k, query.get(k)); const s = q.toString(); return s ? '?' + s : ''; };
  return { routes: [
    ['POST', '/anthropic/v1/messages', ctx => pass(ctx, 'POST', '/messages', allowed, true)],
    ['POST', '/anthropic/v1/messages/count_tokens', ctx => pass(ctx, 'POST', '/messages/count_tokens', allowed)],
    ['GET', '/anthropic/v1/models', ctx => pass(ctx, 'GET', '/models' + listing(ctx.query), listings)],
  ] };
}

module.exports = createClaudeRoute;
module.exports.UPSTREAM = UPSTREAM;
