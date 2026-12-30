'use strict';
// What every request goes through (lib/app.js): the order of the checks, with stand-ins for signing in, the
// accounts and the routes. No server runs.
const test = require('node:test');
const assert = require('node:assert/strict');
const createApp = require('../../lib/app');
const { fakeRes } = require('./fakes');

// seen: what was called, in order. routes: 'METHOD /path' -> handler. bytes: the 'METHOD /path' of the routes that
// take raw bytes (router option {bytes: true}); without it createApp gets no takesBytes, as before.
// gate: give a client gate (paired devices: /api/client/*, answered before signing in); it records what it got.
function setup({ signedIn = true, routes = {}, bytes, gate } = {}) {
  const seen = [], s = { signedIn };
  const page = { under: '/share/', serve: (res, pathname) => { seen.push('public page ' + pathname); res.writeHead(200, {}); res.end('<html>'); } };
  const handle = createApp({
    whoIs: async headers => { seen.push('who'); if (!s.signedIn) throw new Error('no token'); return headers['x-test-email'] || 'ann@example.com'; },
    openAccount: email => { seen.push('account ' + email); return { dir: '/users/' + email }; },
    readBody: async req => { seen.push('body'); return req.body; },
    findRoute: (method, path) => { seen.push(`route ${method} ${path}`); const handler = routes[`${method} ${path}`]; return handler ? { handler, match: [path] } : null; },
    publicPages: [page],
    ...(bytes ? { takesBytes: (method, path) => { seen.push(`bytes? ${method} ${path}`); return bytes.includes(`${method} ${path}`); } } : {}),
    ...(gate ? { clientGate: { under: '/client/', handle: ctx => { seen.push(`client ${ctx.method} ${ctx.path} ${ctx.pathname}`); gate.got = ctx; return ctx.reply(200, { client: true }); } } } : {}),
  });
  const ask = async (method, url, { headers = {}, body } = {}) => { const res = fakeRes(); const out = await handle({ method, url, headers, body }, res); return { res, out, json: res.text && res.text[0] === '{' ? JSON.parse(res.text) : undefined }; };
  return { seen, s, ask };
}
const JSON_HEADERS = { 'x-sleutel': '1', 'content-type': 'application/json' };

test('the health check answers anyone, for any method, with and without /api in front', async () => {
  const { ask, seen } = setup({ signedIn: false });
  for (const [method, url] of [['GET', '/health'], ['GET', '/api/health'], ['POST', '/api/health'], ['DELETE', '/health?x=1']]) {
    const r = await ask(method, url);
    assert.equal(r.res.status, 200); assert.deepEqual(r.json, { ok: true });
  }
  assert.deepEqual(seen, []);                                      // nobody was asked who they are, nothing was opened
});

test('a public page is answered without signing in, for GET only', async () => {
  const { ask, seen } = setup({ signedIn: false });
  const r = await ask('GET', '/share/abc?x=1');
  assert.equal(r.res.status, 200); assert.equal(r.res.text, '<html>');
  assert.deepEqual(seen, ['public page /share/abc']);
  assert.equal((await ask('POST', '/share/abc', { headers: JSON_HEADERS })).res.status, 401);
  assert.equal((await ask('DELETE', '/share/abc', { headers: JSON_HEADERS })).res.status, 401);
});

test('a public page is public under its own address only, not behind /api', async () => {
  const { ask, seen } = setup({ signedIn: false });
  assert.equal((await ask('GET', '/api/share/abc')).res.status, 401);
  assert.equal((await ask('GET', '/share')).res.status, 401);
  assert.deepEqual(seen, ['who', 'who']);
});

test('who is not signed in gets a 401 that says why, and nothing is opened or looked up', async () => {
  const { ask, seen } = setup({ signedIn: false });
  const r = await ask('GET', '/api/sync');
  assert.equal(r.res.status, 401); assert.deepEqual(r.json, { error: 'Not signed in through Cloudflare Access', detail: 'no token' });
  assert.deepEqual(seen, ['who']);
});

test('the 401 comes before the 403: someone who is not signed in learns nothing more', async () => {
  const { ask } = setup({ signedIn: false });
  assert.equal((await ask('POST', '/api/batch')).res.status, 401);
});

test('a change needs the X-Sleutel header and JSON; reading does not', async () => {
  const { ask, seen } = setup({ routes: { 'GET /sync': ({ reply }) => reply(200, {}), 'POST /batch': ({ reply }) => reply(200, {}) } });
  assert.equal((await ask('GET', '/api/sync')).res.status, 200);
  for (const headers of [{}, { 'x-sleutel': '1' }, { 'content-type': 'application/json' }, { 'x-sleutel': 'yes', 'content-type': 'application/json' }, { 'x-sleutel': '1', 'content-type': 'text/plain' },
    { 'x-sleutel': '1', 'content-type': 'multipart/form-data; boundary=application/json' }]) {
    for (const method of ['POST', 'PUT', 'DELETE', 'PATCH', 'HEAD', 'OPTIONS']) {
      const r = await ask(method, '/api/batch', { headers });
      assert.equal(r.res.status, 403, method + ' ' + JSON.stringify(headers)); assert.deepEqual(r.json, { error: 'Missing X-Sleutel header' });
    }
  }
  assert.equal((await ask('POST', '/api/batch', { headers: JSON_HEADERS })).res.status, 200);
  assert.equal((await ask('POST', '/api/batch', { headers: { 'x-sleutel': '1', 'content-type': 'application/json; charset=utf-8' } })).res.status, 200);
  assert.equal(seen.filter(x => x.startsWith('account')).length, 3);      // a refused request opens no account
});

test('a route that takes bytes needs X-Sleutel and application/octet-stream; JSON is refused there and octet-stream everywhere else', async () => {
  const FID = 'Fid0000000000000000001', PART = `/files/chat-1/${FID}/0`;
  const { ask, seen } = setup({ bytes: [`PUT ${PART}`], routes: { [`PUT ${PART}`]: ({ reply }) => reply(200, { part: true }), 'POST /batch': ({ reply }) => reply(200, {}), [`GET ${PART}`]: ({ reply }) => reply(200, { read: true }) } });
  const BYTES = { 'x-sleutel': '1', 'content-type': 'application/octet-stream' };
  for (const type of ['application/octet-stream', 'application/octet-stream; charset=binary', 'application/octet-stream ;x=1', 'application/octet-stream  ']) {
    const r = await ask('PUT', '/api' + PART, { headers: { 'x-sleutel': '1', 'content-type': type } });
    assert.equal(r.res.status, 200, type); assert.deepEqual(r.json, { part: true });
  }
  for (const headers of [{ 'content-type': 'application/octet-stream' }, { ...BYTES, 'x-sleutel': 'yes' }, { 'x-sleutel': '1', 'content-type': 'application/json' }, { 'x-sleutel': '1', 'content-type': 'application/json; charset=utf-8' },
    { 'x-sleutel': '1', 'content-type': 'application/octet-streams' }, { 'x-sleutel': '1', 'content-type': 'application/octet-stream-x' }, { 'x-sleutel': '1', 'content-type': 'text/plain' },
    { 'x-sleutel': '1', 'content-type': 'multipart/form-data; boundary=application/octet-stream' }, { 'x-sleutel': '1' }]) {
    const r = await ask('PUT', '/api' + PART, { headers });
    assert.equal(r.res.status, 403, JSON.stringify(headers)); assert.deepEqual(r.json, { error: 'Missing X-Sleutel header' });
  }
  for (const route of ['/api/batch', '/api/files/chat-1/' + FID]) {
    const r = await ask(route === '/api/batch' ? 'POST' : 'PUT', route, { headers: BYTES });
    assert.equal(r.res.status, 403, route + ' takes JSON only'); assert.deepEqual(r.json, { error: 'Missing X-Sleutel header' });
  }
  assert.equal((await ask('POST', '/api/batch', { headers: JSON_HEADERS })).res.status, 200);
  assert.equal((await ask('GET', '/api' + PART)).res.status, 200, 'a read needs neither');
  assert.equal(seen.filter(x => x.startsWith('account')).length, 6, 'a refused request opens no account');
  assert.equal(seen.filter(x => x === 'bytes? GET ' + PART).length, 0, 'a GET is not looked up');
  seen.length = 0;
  await ask('PUT', '/api' + PART, { headers: BYTES });
  assert.deepEqual(seen, ['who', `bytes? PUT ${PART}`, 'account ann@example.com', `route PUT ${PART}`], 'who, the guard, the account, the route');
  const { ask: out, seen: never } = setup({ signedIn: false, bytes: [`PUT ${PART}`] });
  assert.equal((await out('PUT', '/api' + PART, { headers: BYTES })).res.status, 401);
  assert.deepEqual(never, ['who'], 'the guard is not asked before sign-in');
  const { ask: plain } = setup({ routes: { [`PUT ${PART}`]: ({ reply }) => reply(200, {}) } });
  assert.equal((await plain('PUT', '/api' + PART, { headers: BYTES })).res.status, 403, 'without takesBytes no route takes bytes');
});

test('the account is opened before the route is looked up, also when there is no such route', async () => {
  const { ask, seen } = setup();
  const r = await ask('GET', '/api/nothing-here');
  assert.equal(r.res.status, 404); assert.deepEqual(r.json, { error: 'Not found' });
  assert.deepEqual(seen, ['who', 'account ann@example.com', 'route GET /nothing-here']);
});

test('routes are looked up without the /api in front, and without what comes after the question mark', async () => {
  const { ask, seen } = setup();
  for (const url of ['/api/me', '/me', '/api/me?x=1&y=2', '/api', '/api/', '/', '/api/api/me', '/apix']) await ask('GET', url);
  assert.deepEqual(seen.filter(x => x.startsWith('route')), ['route GET /me', 'route GET /me', 'route GET /me', 'route GET /', 'route GET /', 'route GET /', 'route GET /api/me', 'route GET x']);
});

test('the handler of a route gets who is calling, their account, the query, the match, a way to answer, the answer and the request', async () => {
  let got;
  const { ask, seen } = setup({ routes: { 'PUT /settings': ctx => { got = ctx; ctx.reply(201, { saved: true }); return 'done'; } } });
  const r = await ask('PUT', '/api/settings?since=5', { headers: { ...JSON_HEADERS, 'x-test-email': 'bob@example.com' }, body: { data: 1 } });
  assert.equal(r.res.status, 201); assert.deepEqual(r.json, { saved: true }); assert.equal(r.out, 'done');
  // req is new (SERVER-FILES): a route that takes bytes reads the request as a stream. ua and addr are new (SYNC step 1):
  // who wrote a version of an old page is its browser and address (sync-rules writerTag). Changed on purpose.
  assert.deepEqual(Object.keys(got), ['email', 'account', 'query', 'match', 'body', 'reply', 'res', 'req', 'ua', 'addr']);
  assert.equal(got.ua, ''); assert.equal(got.addr, '');
  assert.deepEqual(got.req.headers, { ...JSON_HEADERS, 'x-test-email': 'bob@example.com' }); assert.deepEqual(got.req.body, { data: 1 });
  assert.equal(got.email, 'bob@example.com'); assert.deepEqual(got.account, { dir: '/users/bob@example.com' }); assert.equal(got.query.get('since'), '5'); assert.deepEqual(got.match, ['/settings']); assert.equal(got.res, r.res);
  assert.deepEqual(seen, ['who', 'account bob@example.com', 'route PUT /settings']);      // the body was not read: the handler did not ask for it
  assert.deepEqual(await got.body(), { data: 1 }); assert.equal(seen[3], 'body');
});

test('the handler gets the caller\'s browser and address: the address Cloudflare names, else the first one a proxy names, else the connection\'s', async () => {
  let got;
  const handle = createApp({ whoIs: async () => 'ann@example.com', openAccount: () => ({}), readBody: async () => ({}), publicPages: [],
    findRoute: (method, path) => (path === '/batch' ? { handler: ctx => { got = ctx; ctx.reply(200, {}); }, match: [path] } : null) });
  const at = async (headers, socket) => {
    const res = fakeRes();
    await handle({ method: 'POST', url: '/api/batch', headers: { ...JSON_HEADERS, ...headers }, ...(socket ? { socket } : {}) }, res);
    assert.equal(res.status, 200); return [got.ua, got.addr];
  };
  assert.deepEqual(await at({ 'user-agent': 'Firefox/140', 'cf-connecting-ip': '203.0.113.5', 'x-forwarded-for': '198.51.100.1, 10.0.0.2' }, { remoteAddress: '172.18.0.3' }), ['Firefox/140', '203.0.113.5']);
  assert.deepEqual(await at({ 'x-forwarded-for': ' 198.51.100.1 , 10.0.0.2' }, { remoteAddress: '172.18.0.3' }), ['', '198.51.100.1']);
  assert.deepEqual(await at({}, { remoteAddress: '::ffff:172.18.0.3' }), ['', '::ffff:172.18.0.3']);
  assert.deepEqual(await at({ 'user-agent': 'x'.repeat(2000), 'cf-connecting-ip': 'y'.repeat(300) }), ['x'.repeat(512), 'y'.repeat(100)], 'no socket: what the headers say; long values are cut');
  assert.deepEqual(await at({ 'user-agent': ['a', 'b'] }), ['', ''], 'what is no text counts as nothing');
});

test('a handler that fails makes the whole request fail, for the server to deal with', async () => {
  const { ask } = setup({ routes: { 'GET /boom': () => { throw new Error('boom'); }, 'GET /later': async () => { throw Object.assign(new Error('bad json'), { code: 400 }); } } });
  await assert.rejects(ask('GET', '/boom'), { message: 'boom' });
  await assert.rejects(ask('GET', '/later'), { message: 'bad json', code: 400 });
});

test('a request line that is no address at all is a bad request, for anyone, and nothing else is looked at', async () => {
  const { ask, seen } = setup({ signedIn: false });
  for (const url of ['//', '//[/../share/x', '//[', 'http://', '/\\[', '//x:99999/share/abc']) {
    const r = await ask('GET', url);
    assert.equal(r.res.status, 400, url); assert.deepEqual(r.json, { error: 'Bad request' });
  }
  assert.equal((await ask('POST', '//', { headers: JSON_HEADERS })).res.status, 400);
  assert.deepEqual(seen, []);
});

/* ---------------- paired devices: the client gate (DESIGN device-control 3.5, 3.9) ---------------- */

test('/api/client/* is handled before sign-in, and every other route still needs Cloudflare Access', async () => {
  const gate = {}, { ask, seen } = setup({ signedIn: false, gate, routes: { 'GET /paired': ({ reply }) => reply(200, {}) } });
  for (const [method, url] of [['POST', '/api/client/poll'], ['POST', '/api/client/pair'], ['GET', '/api/client/version'], ['POST', '/api/client/result?x=1']]) {
    const r = await ask(method, url, { headers: JSON_HEADERS });
    assert.equal(r.res.status, 200, url); assert.deepEqual(r.json, { client: true });
  }
  assert.deepEqual(seen, ['client POST /client/poll /api/client/poll', 'client POST /client/pair /api/client/pair', 'client GET /client/version /api/client/version', 'client POST /client/result /api/client/result'],
    'nobody was asked who they are, no account was opened, no route looked up');
  seen.length = 0;
  for (const url of ['/api/paired', '/api/paired/act', '/api/clientx/poll', '/api/client', '/api/sync', '/client']) {
    const r = await ask('GET', url);
    assert.equal(r.res.status, 401, url); assert.equal(r.json.error, 'Not signed in through Cloudflare Access');
  }
  assert.deepEqual(seen, Array(6).fill('who'), 'everything else asks who is calling first');
  // What the gate gets: the request, the answer, the path without and with /api, a way to read the body (with its
  // bytes for a signature) and to answer, and the caller's browser and address.
  const { ask: again } = setup({ signedIn: false, gate });
  await again('POST', '/api/client/poll', { headers: { ...JSON_HEADERS, 'cf-connecting-ip': '203.0.113.9', 'user-agent': 'sleutel-client/0.1.0 (linux)' }, body: { a: 1 } });
  assert.deepEqual(Object.keys(gate.got), ['req', 'res', 'method', 'path', 'pathname', 'body', 'reply', 'ua', 'addr']);
  assert.equal(gate.got.addr, '203.0.113.9'); assert.equal(gate.got.ua, 'sleutel-client/0.1.0 (linux)');
  assert.deepEqual(await gate.got.body(), { a: 1 });
  // Without a gate the API is as it was: /api/client/* needs signing in like everything else.
  const { ask: none, seen: whom } = setup({ signedIn: false });
  assert.equal((await none('POST', '/api/client/poll', { headers: JSON_HEADERS })).res.status, 401);
  assert.deepEqual(whom, ['who']);
});

test('only /api/client/* is answered without a sign-in: /client/* without /api needs one, as before paired devices', async () => {
  const { ask, seen } = setup({ signedIn: false, gate: {} });
  for (const [method, url] of [['GET', '/client/version'], ['POST', '/client/poll'], ['POST', '/client/pair'], ['GET', '/apiclient/version']]) {
    assert.equal((await ask(method, url, { headers: JSON_HEADERS, body: {} })).res.status, 401, method + ' ' + url);
  }
  assert.deepEqual(seen.filter(x => x.startsWith('client ')), [], 'the gate saw none of them');
});

test('a GET to /api/client/version needs no x-sleutel header; a POST does', async () => {
  const gate = {}, { ask, seen } = setup({ signedIn: false, gate });
  assert.equal((await ask('GET', '/api/client/version')).res.status, 200);
  for (const headers of [{}, { 'x-sleutel': '1' }, { 'content-type': 'application/json' }, { 'x-sleutel': '1', 'content-type': 'text/plain' }, { 'x-sleutel': '1', 'content-type': 'application/octet-stream' }]) {
    for (const method of ['POST', 'PUT', 'DELETE', 'OPTIONS']) {
      const r = await ask(method, '/api/client/poll', { headers });
      assert.equal(r.res.status, 403, method + ' ' + JSON.stringify(headers)); assert.deepEqual(r.json, { error: 'Missing X-Sleutel header' });
    }
  }
  assert.deepEqual(seen, ['client GET /client/version /api/client/version'], 'a refused request reaches nothing');
  assert.equal((await ask('POST', '/api/client/poll', { headers: JSON_HEADERS })).res.status, 200);
});

test('the health check and the public pages still come first, also with a client gate', async () => {
  const gate = {}, { ask, seen } = setup({ signedIn: false, gate });
  assert.equal((await ask('GET', '/api/health')).res.status, 200);
  assert.equal((await ask('GET', '/share/abc')).res.status, 200);
  assert.deepEqual(seen, ['public page /share/abc']);
});

// A sign-in the server refuses (lib/auth.js: an address that looks like others) is no sign-in that went wrong: 403 with
// its own words, so that the page does not offer to sign in again; nothing is opened or looked up.
test('a sign-in the server refuses gets 403 with its words, and nothing is opened or looked up', async () => {
  const words = 'This address holds characters that look like others. Sign in with the address as it is written in plain letters.', seen = [];
  const handle = createApp({ whoIs: async () => { seen.push('who'); throw Object.assign(new Error(words), { status: 403 }); }, openAccount: () => seen.push('account'),
    readBody: async () => seen.push('body'), findRoute: () => seen.push('route'), publicPages: [] });
  for (const method of ['GET', 'POST']) {
    const res = fakeRes();
    await handle({ method, url: '/api/sync', headers: JSON_HEADERS }, res);
    assert.equal(res.status, 403, method); assert.deepEqual(JSON.parse(res.text), { error: words });
  }
  assert.deepEqual(seen, ['who', 'who']);
});
