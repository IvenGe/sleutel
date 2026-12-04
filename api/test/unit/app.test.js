'use strict';
// What every request goes through (lib/app.js): the order of the checks, with stand-ins for signing in, the
// accounts and the routes. No server runs.
const test = require('node:test');
const assert = require('node:assert/strict');
const createApp = require('../../lib/app');
const { fakeRes } = require('./fakes');

// seen: what was called, in order. routes: 'METHOD /path' -> handler.
function setup({ signedIn = true, routes = {} } = {}) {
  const seen = [], s = { signedIn };
  const page = { under: '/share/', serve: (res, pathname) => { seen.push('public page ' + pathname); res.writeHead(200, {}); res.end('<html>'); } };
  const handle = createApp({
    whoIs: async headers => { seen.push('who'); if (!s.signedIn) throw new Error('no token'); return headers['x-test-email'] || 'ann@example.com'; },
    openAccount: email => { seen.push('account ' + email); return { dir: '/users/' + email }; },
    readBody: async req => { seen.push('body'); return req.body; },
    findRoute: (method, path) => { seen.push(`route ${method} ${path}`); const handler = routes[`${method} ${path}`]; return handler ? { handler, match: [path] } : null; },
    publicPages: [page],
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

test('the handler of a route gets who is calling, their account, the query, the match, and a way to answer', async () => {
  let got;
  const { ask, seen } = setup({ routes: { 'PUT /settings': ctx => { got = ctx; ctx.reply(201, { saved: true }); return 'done'; } } });
  const r = await ask('PUT', '/api/settings?since=5', { headers: { ...JSON_HEADERS, 'x-test-email': 'bob@example.com' }, body: { data: 1 } });
  assert.equal(r.res.status, 201); assert.deepEqual(r.json, { saved: true }); assert.equal(r.out, 'done');
  assert.deepEqual(Object.keys(got), ['email', 'account', 'query', 'match', 'body', 'reply', 'res']);
  assert.equal(got.email, 'bob@example.com'); assert.deepEqual(got.account, { dir: '/users/bob@example.com' }); assert.equal(got.query.get('since'), '5'); assert.deepEqual(got.match, ['/settings']); assert.equal(got.res, r.res);
  assert.deepEqual(seen, ['who', 'account bob@example.com', 'route PUT /settings']);      // the body was not read: the handler did not ask for it
  assert.deepEqual(await got.body(), { data: 1 }); assert.equal(seen[3], 'body');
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
