'use strict';
// What every request goes through, in this order: the health check, the pages anyone may open, signing in, the
// guard against other websites, opening the caller's account, and then the route that fits (or "Not found").
// This is the only file that knows the order. It does not know what any route does.
const { send } = require('./http');

// whoIs(headers): the caller's e-mail address, or a failure that says why they are not signed in.
// openAccount(email): the caller's records. readBody(req): the JSON a request carries.
// findRoute(method, path): the handler that fits, with what its pattern matched; nothing when none fits.
// publicPages: what is answered without signing in, each { under: start of the address, serve(res, pathname) }.
// takesBytes(method, path): does the route that fits read raw bytes (router option {bytes: true})? A pure lookup, apart
// from findRoute, so that the guard keeps its place before the account is opened.
module.exports = function createApp({ whoIs, openAccount, readBody, findRoute, publicPages, takesBytes = () => false }) {
  return async function handle(req, res) {
    // Anyone can send any request line, also one that is no address at all ("GET //"): that is a bad request.
    let url; try { url = new URL(req.url, 'http://x'); } catch { return send(res, 400, { error: 'Bad request' }); }
    const p = url.pathname.replace(/^\/api/, '') || '/';
    if (p === '/health') return send(res, 200, { ok: true });
    if (req.method === 'GET') for (const page of publicPages) if (url.pathname.startsWith(page.under)) return page.serve(res, url.pathname);   // public: no sign-in

    let email;
    try { email = await whoIs(req.headers); }
    catch (e) { return send(res, 401, { error: 'Not signed in through Cloudflare Access', detail: e.message }); }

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
    // with something else the answer itself, and for those that read raw bytes the request as a stream.
    if (route) return route.handler({ email, account, query: url.searchParams, match: route.match, body: () => readBody(req), reply: (code, obj) => send(res, code, obj), res, req });
    return send(res, 404, { error: 'Not found' });
  };
};
