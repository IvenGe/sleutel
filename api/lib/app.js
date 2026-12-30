'use strict';
// What every request goes through, in this order: the health check, the pages anyone may open, the requests of paired
// devices (/api/client/*: the guard against other websites, then the client gate, which checks the device's own
// signature instead of a sign-in), signing in, the guard against other websites, opening the caller's account, and
// then the route that fits (or "Not found"). This is the only file that knows the order. It does not know what any
// route does.
const { send } = require('./http');

// The caller as far as the server can tell, for naming the version an old page wrote (sync-rules writerTag): its browser
// (the user agent) and its address. Behind Cloudflare the address is the one Cloudflare names (CF-Connecting-IP), else
// the first one a proxy in front names (X-Forwarded-For), else the connection's. Only shown to the person: no rule
// depends on it, so a header a caller made up harms nobody. What is no text counts as nothing; long values are cut.
const text = (v, max) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
function callerOf(req) {
  const h = req.headers || {}, forwarded = text(h['x-forwarded-for'], 1000).split(',')[0];
  return { ua: text(h['user-agent'], 512), addr: text(h['cf-connecting-ip'], 100) || text(forwarded, 100) || text(req.socket && req.socket.remoteAddress, 100) };
}

// whoIs(headers): the caller's e-mail address, or a failure that says why they are not signed in.
// openAccount(email): the caller's records. readBody(req, res): the JSON a request carries (its bytes count against the
// budget of all bodies until res is finished: http.js createBodyReader).
// findRoute(method, path): the handler that fits, with what its pattern matched; nothing when none fits.
// publicPages: what is answered without signing in, each { under: start of the address, serve(res, pathname) }.
// takesBytes(method, path): does the route that fits read raw bytes (router option {bytes: true})? A pure lookup, apart
// from findRoute, so that the guard keeps its place before the account is opened.
// clientGate: what answers paired devices without a sign-in, { under: '/client/', handle(ctx) } (paired.js). Cloudflare
// Access lets /api/client/ through (a Bypass, README: Paired devices), so every request there proves itself with the
// device's key instead; nothing else is answered without signing in. ctx: req, res, method, path (without /api),
// pathname (as requested: what the device signed), body(opts) (readBody; {raw: true} gives the bytes too), reply, ua, addr.
module.exports = function createApp({ whoIs, openAccount, readBody, findRoute, publicPages, takesBytes = () => false, clientGate = null }) {
  return async function handle(req, res) {
    // Anyone can send any request line, also one that is no address at all ("GET //"): that is a bad request.
    let url; try { url = new URL(req.url, 'http://x'); } catch { return send(res, 400, { error: 'Bad request' }); }
    const p = url.pathname.replace(/^\/api/, '') || '/';
    if (p === '/health') return send(res, 200, { ok: true });
    if (req.method === 'GET') for (const page of publicPages) if (url.pathname.startsWith(page.under)) return page.serve(res, url.pathname);   // public: no sign-in
    // Paired devices: no sign-in, but the same guard against other websites for everything but a GET (the version).
    // Only at /api/client/: the API is reached under /api (nginx), and nothing else is answered without a sign-in.
    if (clientGate && url.pathname.startsWith('/api' + clientGate.under)) {
      if (req.method !== 'GET' && (req.headers['x-sleutel'] !== '1' || !/^application\/json/.test(req.headers['content-type'] || ''))) return send(res, 403, { error: 'Missing X-Sleutel header' });
      return clientGate.handle({ req, res, method: req.method, path: p, pathname: url.pathname, body: opts => readBody(req, res, opts), reply: (code, obj) => send(res, code, obj), ...callerOf(req) });
    }

    let email;
    try { email = await whoIs(req.headers); }
    // A sign-in the server refuses (auth.js: an address that looks like others) did not go wrong: 403 with its own words.
    catch (e) { return e && e.status === 403 ? send(res, 403, { error: e.message }) : send(res, 401, { error: 'Not signed in through Cloudflare Access', detail: e.message }); }

    // Changes need a custom header and JSON, so other websites can't trigger them from a visitor's browser. A route
    // that takes raw bytes (the parts of a stored file) needs application/octet-stream instead, and refuses JSON; both
    // need a CORS preflight, which the API never grants, so other websites still cannot send them.
    if (req.method !== 'GET') {
      const type = req.headers['content-type'] || '';
      const fits = takesBytes(req.method, p) ? /^application\/octet-stream\s*(;|$)/.test(type) : /^application\/json/.test(type);
      if (req.headers['x-sleutel'] !== '1' || !fits) return send(res, 403, { error: 'Missing X-Sleutel header' });
    }

    const account = openAccount(email);
    const route = findRoute(req.method, p);
    // What a handler gets. It takes what it needs: who is calling, their records, the ?query, what the route's
    // pattern matched, the body (read only when asked for), a way to answer in JSON, for the few routes that answer
    // with something else the answer itself, for those that read raw bytes the request as a stream, and the caller's
    // browser and address (ua, addr: who wrote a version of an old page).
    if (route) return route.handler({ email, account, query: url.searchParams, match: route.match, body: () => readBody(req, res), reply: (code, obj) => send(res, code, obj), res, req, ...callerOf(req) });
    return send(res, 404, { error: 'Not found' });
  };
};
