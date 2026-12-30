'use strict';
// How the page reaches Claude (web/app/core/claude-route.js), checked without a browser.
//   node --test test/unit/claude-route.test.js
// The page used to send every call to Claude to /anthropic/v1 on its own site and to say a key was included there,
// while only a server with a hand-made nginx block has that road. Now a key of one's own goes to Anthropic itself, and
// without one the site is asked, once per page load: first the hand-made road, then the API's own. Here: that order,
// what each answer of a road means, and that the settings and the requests of the page follow what was found.
const test = require('node:test'), assert = require('node:assert/strict');
const path = require('path'), { pathToFileURL } = require('url'), { execFileSync } = require('child_process');

const APP = path.join(__dirname, '..', '..', 'web', 'app');
const load = file => import(pathToFileURL(path.join(APP, file)).href);
const HAND = '/anthropic/v1', API = '/api/anthropic/v1', ANTHROPIC = 'https://api.anthropic.com/v1';
const OWN_KEY = ['sk', 'ant', 'own'].join('-');                        // made up, and put together here: no file holds a key-shaped literal

// What a road can answer when it is asked for its list of models.
const json = (status, body) => () => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const A = {
  list: json(200, { data: [{ id: 'claude-haiku-5-5', type: 'model' }], has_more: false }),
  page: () => new Response('<!doctype html><title>Sleutel</title>', { status: 200, headers: { 'content-type': 'text/html' } }),   // nginx without the block: try_files gives the page
  notIncluded: json(404, { error: 'not included' }),                                                                                  // the API without SITE_ANTHROPIC_KEY
  notAllowed: () => new Response('<html><center><h1>405 Not Allowed</h1></center></html>', { status: 405, headers: { 'content-type': 'text/html' } }),
  badRequest: json(400, { type: 'error', error: { type: 'invalid_request_error', message: 'bad' } }),
  noList: json(200, { type: 'error', error: { type: 'api_error', message: 'odd' } }),
  listNotArray: json(200, { data: 'claude' }),
  notJson: () => new Response('<!doctype html>', { status: 200, headers: { 'content-type': 'application/json' } }),
  listAsText: () => new Response(JSON.stringify({ data: [] }), { status: 200, headers: { 'content-type': 'text/plain' } }),
  offline: () => { throw new TypeError('Failed to fetch'); },
  signIn: () => ({ type: 'opaqueredirect', status: 0, ok: false, headers: new Headers() }),     // Cloudflare Access sends a person whose sign-in ran out away
  status: n => json(n, { type: 'error', error: { type: 'api_error', message: 'status ' + n } }),
  silent: (url, opts) => new Promise((_, fail) => opts.signal.addEventListener('abort', () => fail(Object.assign(new Error('aborted'), { name: 'AbortError' })))),
};
// A site whose roads answer as answers says ({ base: answer, or a list of answers one per call }). calls: what was asked.
function site(answers) {
  const calls = [];
  const fetch = async (url, opts) => {
    calls.push({ url, opts });
    const base = url.slice(0, url.indexOf('/models')), a = answers[base];
    const one = Array.isArray(a) ? a.shift() : a;
    if (!one) throw new Error('nothing to answer for ' + url);
    return one(url, opts);
  };
  return { fetch, calls, asked: () => calls.map(c => c.url) };
}
const route = async (answers, more = {}) => {
  const { createClaudeRoute } = await load('core/claude-route.js'), s = site(answers), told = [];
  return { ...s, told, r: createClaudeRoute({ fetch: s.fetch, told: () => told.push(1), ...more }) };
};
const LIMIT = { timeout: 20000 };

test('a key of one\'s own goes to Anthropic itself, whatever the site offers, and the site is not asked for it', LIMIT, async () => {
  const own = { base: ANTHROPIC, key: OWN_KEY, headers: {}, site: false };
  for (const answers of [{ [HAND]: A.list }, { [HAND]: A.page, [API]: A.list }, { [HAND]: A.page, [API]: A.notIncluded }]) {
    const { r, calls } = await route(answers);
    assert.deepEqual(r.road(OWN_KEY), own, 'before anything is known');
    assert.equal(calls.length, 0);
    await r.find();
    assert.deepEqual(r.road(OWN_KEY), own, 'after the site said ' + r.state);
  }
});

test('the hand-made road is asked first and wins when it answers with a list: the API\'s road is then not asked', LIMIT, async () => {
  const { r, asked, told } = await route({ [HAND]: A.list, [API]: A.list });
  assert.equal(r.state, 'asking');
  assert.equal(await r.find(), 'found');
  assert.deepEqual(asked(), [HAND + '/models?limit=100']);
  assert.deepEqual(r.road(''), { base: HAND, key: 'included', headers: {}, site: true });
  assert.deepEqual(r.road(undefined), r.road('included'));
  assert.equal(told.length, 1);
});

test('where the hand-made road answers with the page itself, the API\'s road is used, with the header its guard asks for', LIMIT, async () => {
  const { r, asked } = await route({ [HAND]: A.page, [API]: A.list });
  assert.equal(await r.find(), 'found');
  assert.deepEqual(asked(), [HAND + '/models?limit=100', API + '/models?limit=100']);
  assert.deepEqual(r.road(''), { base: API, key: 'included', headers: { 'x-sleutel': '1' }, site: true });
});

test('a site with neither road: Claude has no road without a key of one\'s own', LIMIT, async () => {
  const { r, told } = await route({ [HAND]: A.page, [API]: A.notIncluded });
  assert.equal(await r.find(), 'none');
  assert.equal(r.state, 'none');
  assert.equal(r.road(''), null);
  assert.equal(r.road(undefined), null);
  assert.equal(told.length, 1);
});

test('what the site is asked: the list of models of the road, with the headers of Anthropic and those of the road, never followed elsewhere', LIMIT, async () => {
  const { r, calls } = await route({ [HAND]: A.page, [API]: A.list });
  await r.find();
  for (const [i, extra] of [[0, {}], [1, { 'x-sleutel': '1' }]]) {
    const { opts } = calls[i];
    assert.deepEqual(opts.headers, { 'content-type': 'application/json', 'x-api-key': 'included', 'anthropic-version': '2023-06-01', 'anthropic-dangerous-direct-browser-access': 'true', ...extra });
    assert.equal(opts.redirect, 'manual'); assert.equal(opts.cache, 'no-store'); assert.ok(opts.signal);
  }
});

test('each answer that means there is no Claude behind a road', LIMIT, async () => {
  const { askRoad } = await load('core/claude-route.js');
  for (const name of ['page', 'notIncluded', 'notAllowed', 'badRequest', 'noList', 'listNotArray', 'notJson', 'listAsText']) {
    const s = site({ [HAND]: A[name] });
    assert.equal(await askRoad(s.fetch, { base: HAND, headers: {} }, 1000), 'no', name);
  }
  for (const n of [400, 404, 405, 410]) assert.equal(await askRoad(site({ [HAND]: A.status(n) }).fetch, { base: HAND, headers: {} }, 1000), 'no', String(n));
  assert.equal(await askRoad(site({ [HAND]: A.list }).fetch, { base: HAND, headers: {} }, 1000), 'yes');
});

test('each answer that may pass leaves it open: no connection, no answer in time, a sign-in that ran out, a refusal of the moment, a failure of the server', LIMIT, async () => {
  const { askRoad } = await load('core/claude-route.js');
  for (const name of ['offline', 'signIn', 'silent']) assert.equal(await askRoad(site({ [HAND]: A[name] }).fetch, { base: HAND, headers: {} }, 50), 'unsure', name);
  for (const n of [401, 403, 408, 429, 500, 502, 503, 504, 529]) assert.equal(await askRoad(site({ [HAND]: A.status(n) }).fetch, { base: HAND, headers: {} }, 1000), 'unsure', String(n));
});

test('while it is open, the page keeps the road it used before and claims nothing; it asks again on the next find, and only the roads that did not say no', LIMIT, async () => {
  const { r, asked, told } = await route({ [HAND]: [A.offline, A.list], [API]: A.notIncluded });
  assert.equal(await r.find(), 'asking');
  assert.equal(told.length, 0, 'nothing is known, so nothing is told');
  assert.deepEqual(r.road(''), { base: HAND, key: 'included', headers: {}, site: true }, 'the road every earlier version of the page used');
  assert.equal(await r.find(), 'found');
  assert.deepEqual(asked(), [HAND, API, HAND].map(b => b + '/models?limit=100'));
  assert.equal(told.length, 1);
});

test('the hand-made road says no and the API\'s road cannot be reached: meanwhile the API\'s road is the one a call takes', LIMIT, async () => {
  const { r, asked } = await route({ [HAND]: A.page, [API]: [A.status(502), A.notIncluded] });
  assert.equal(await r.find(), 'asking');
  assert.equal(r.road('').base, API);
  assert.equal(await r.find(), 'none');
  assert.equal(r.road(''), null);
  assert.deepEqual(asked(), [HAND, API, API].map(b => b + '/models?limit=100'), 'a road that said no is not asked again');
});

test('a road that says nothing within its time is left open, and the next road is still asked', LIMIT, async () => {
  const { r, asked } = await route({ [HAND]: A.silent, [API]: A.list }, { ms: 50 });
  assert.equal(await r.find(), 'found');
  assert.equal(r.road('').base, API);
  assert.equal(asked().length, 2);
});

test('once it is known, a page load does not ask again; two that ask at the same moment share one asking', LIMIT, async () => {
  for (const answers of [{ [HAND]: A.list }, { [HAND]: A.page, [API]: A.notIncluded }]) {
    const { r, calls } = await route(answers);
    const [a, b] = await Promise.all([r.find(), r.find()]);
    assert.equal(a, b);
    const n = calls.length;
    await r.find(); await r.find();
    assert.equal(calls.length, n, r.state);
  }
});

test('the page\'s own road: it asks nothing by itself, and the settings and requests of the page follow what the site said', LIMIT, async () => {
  const calls = [];
  globalThis.fetch = async url => { calls.push(url); return (url.startsWith(HAND) ? A.page : A.list)(); };
  const { claude } = await load('core/claude-route.js');
  const { S, ready, keyOf, baseOf } = await load('core/settings.js');
  const { headers, settle } = await load('chat/api.js');
  const { on } = await load('core/events.js');
  const heard = []; on('claude-route-known', () => heard.push(claude.state));
  assert.equal(claude.state, 'asking'); assert.deepEqual(calls, [], 'loading the page asks nothing yet');
  // Before the site answered: Claude counts as there, at the road every earlier version used.
  assert.deepEqual([ready('anthropic'), keyOf('anthropic'), baseOf('anthropic')], [true, 'included', HAND]);
  await settle('anthropic');                                              // a call to Claude waits for the answer
  assert.deepEqual(heard, ['found']);
  assert.deepEqual([ready('anthropic'), keyOf('anthropic'), baseOf('anthropic')], [true, 'included', API]);
  assert.equal(headers('anthropic', keyOf('anthropic'))['x-sleutel'], '1');
  // A key of one's own: Anthropic itself, without the header of the site's road.
  S.keys.anthropic = OWN_KEY;
  assert.deepEqual([ready('anthropic'), keyOf('anthropic'), baseOf('anthropic')], [true, OWN_KEY, ANTHROPIC]);
  assert.equal(headers('anthropic', keyOf('anthropic'))['x-sleutel'], undefined);
  assert.equal(headers('anthropic', keyOf('anthropic'))['x-api-key'], OWN_KEY);
  delete S.keys.anthropic;
  assert.equal(headers('openai', 'sk-o')['x-sleutel'], undefined);
});

test('on a site without a road, Claude is not ready without a key of one\'s own, and a call to it says what to do', LIMIT, () => {
  // A page load of its own: the road of the page is decided once per load, and the test above decided it already.
  const url = f => pathToFileURL(path.join(APP, f)).href;
  const script = `
    globalThis.fetch = async u => u.startsWith('${HAND}') ? new Response('<!doctype html>', { headers: { 'content-type': 'text/html' } })
      : new Response(JSON.stringify({ error: 'not included' }), { status: 404, headers: { 'content-type': 'application/json' } });
    const { S, ready, keyOf, baseOf, hasAnyKey } = await import('${url('core/settings.js')}');
    const { settle, headers } = await import('${url('chat/api.js')}');
    const { claude } = await import('${url('core/claude-route.js')}');
    const out = { asking: [ready('anthropic'), baseOf('anthropic')] };
    out.said = await settle('anthropic').then(() => 'went on', e => e.message);
    out.state = claude.state;
    out.none = [ready('anthropic'), keyOf('anthropic'), baseOf('anthropic'), hasAnyKey()];
    S.keys.anthropic = '${OWN_KEY}';
    out.own = [ready('anthropic'), keyOf('anthropic'), baseOf('anthropic'), hasAnyKey(), headers('anthropic', keyOf('anthropic'))['x-sleutel'] || ''];
    out.ownSaid = await settle('anthropic').then(() => 'went on', e => e.message);
    console.log(JSON.stringify(out));`;
  const out = JSON.parse(execFileSync(process.execPath, ['--input-type=module', '-e', script], { encoding: 'utf8' }));
  assert.deepEqual(out.asking, [true, HAND]);
  assert.equal(out.said, 'Claude needs an Anthropic key on this site. Add one in Settings, or pick a model of another service below the message box.');
  assert.equal(out.state, 'none');
  assert.deepEqual(out.none, [false, '', ANTHROPIC, false]);
  assert.deepEqual(out.own, [true, OWN_KEY, ANTHROPIC, true, '']);
  assert.equal(out.ownSaid, 'went on');
});

// The site's own 503 on its road to Claude (api/lib/ledger.js): it could not read, just now, the file of limits or what was
// used this month. That is no busy Anthropic, which was never asked: siteSays tells it apart, so that explain() gives the
// server's sentence under the reply and the wait before the next try names the site (chat/send.js); Anthropic's own 503
// and every other service keep the words of a busy service.
test('a 503 with the site\'s own words on the road to Claude is the site\'s, not a busy Anthropic', async () => {
  const { siteSays, explain } = await load('chat/api.js');
  const LIMITS = 'The server could not read the spending limits of Claude on this site just now. Try again in a moment.';
  const MONTH = 'The server could not read what you used of Claude this month just now. Try again in a moment.';
  const e = (status, message, provider = 'anthropic') => Object.assign(new Error(message), { status, provider });
  for (const m of [LIMITS, MONTH]) {
    assert.deepEqual([siteSays(e(503, m)), siteSays(e(503, m, undefined), 'anthropic')], [true, true], m);
    assert.equal(explain(e(503, m)), m);
  }
  assert.deepEqual([siteSays(e(503, 'Service Unavailable')), siteSays(e(503, LIMITS, 'openai')), siteSays(e(429, LIMITS)), siteSays(e(529, LIMITS)), siteSays(null)],
    [false, false, false, false, false]);
  assert.equal(explain(e(503, 'Service Unavailable')), "Anthropic's servers are busy right now. Wait a moment, then choose Retry.");
});
