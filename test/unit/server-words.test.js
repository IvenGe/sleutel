'use strict';
// What the page says when a call to the Sleutel server went wrong (web/app/core/server.js serverWords), checked without a
// browser: one sentence for every kind of failure, in the order the table of IMPROVE3 note 9 gives them, so that Settings,
// shared links, tasks, the computer and the paired devices say the same thing for the same failure.
//   node --test test/unit/server-words.test.js
const test = require('node:test'), assert = require('node:assert/strict');
const path = require('path'), fs = require('fs'), { pathToFileURL } = require('url');

const FILE = path.join(__dirname, '..', '..', 'web', 'app', 'core', 'server.js');
const load = () => import(pathToFileURL(FILE).href);
const CHAT_API = path.join(__dirname, '..', '..', 'web', 'app', 'chat', 'api.js');

// The browser says whether it is online (navigator.onLine); here it is put in place for one call and taken away after.
async function withOnline(onLine, fn) {
  const had = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  Object.defineProperty(globalThis, 'navigator', { value: { onLine }, configurable: true, writable: true });
  try { return await fn(); } finally { if (had) Object.defineProperty(globalThis, 'navigator', had); else delete globalThis.navigator; }
}
const failed = (fields, name = 'Error') => Object.assign(Object.assign(new Error('x'), { name }), fields);

const UNREACHED = 'The Sleutel server could not be reached. Try again in a moment.';
const OFFLINE = 'This device is offline. Try again once it is back online.';
const NO_ROOM = 'The Sleutel server has no room left, so this was not saved. Whoever runs the server can free some space on its disk.';

test('the module imports nothing, so every layer of the page can use it', () => {
  assert.doesNotMatch(fs.readFileSync(FILE, 'utf8'), /^\s*import\b/m);
});

test('signed out of this site: two sentences, one for a page that can reload and one for a place that cannot', async () => {
  const { SIGNED_OUT, SIGNED_OUT_ELSEWHERE, serverWords } = await load();
  assert.equal(SIGNED_OUT, 'You are signed out of this site. Reload the page to sign in again.');
  assert.equal(SIGNED_OUT_ELSEWHERE, 'You are signed out of this site. Open this site in another tab to sign in again.');
  assert.equal(serverWords(failed({ auth: true })), SIGNED_OUT);
  assert.equal(serverWords(failed({ auth: true, status: 401 })), SIGNED_OUT, 'auth comes before the status');
});

test('chat/api.js still gives SIGNED_OUT_ELSEWHERE with the same words, from core/server.js', async () => {
  const chat = await import(pathToFileURL(CHAT_API).href), { SIGNED_OUT_ELSEWHERE } = await load();
  assert.equal(chat.SIGNED_OUT_ELSEWHERE, 'You are signed out of this site. Open this site in another tab to sign in again.');
  assert.equal(chat.SIGNED_OUT_ELSEWHERE, SIGNED_OUT_ELSEWHERE);
  assert.equal(chat.signedOutWhy({ auth: true }, 'anthropic'), SIGNED_OUT_ELSEWHERE);
});

test('no answer at all: offline says so, online the server could not be reached', async () => {
  const { serverWords } = await load();
  const typeError = Object.assign(new TypeError('Failed to fetch'));
  await withOnline(true, () => {
    assert.equal(serverWords(typeError), UNREACHED, 'a TypeError of fetch');
    assert.equal(serverWords(failed({ unreached: true })), UNREACHED, 'an unreached error of the sandbox calls');
    assert.equal(serverWords(failed({ status: 0 })), UNREACHED, 'status 0');
    assert.equal(serverWords(null), UNREACHED, 'no error at all');
  });
  await withOnline(false, () => {
    assert.equal(serverWords(typeError), OFFLINE);
    assert.equal(serverWords(failed({ status: 0 })), OFFLINE);
  });
});

test('an answer that did not come in time, and one that is no answer of the API', async () => {
  const { serverWords } = await load();
  await withOnline(true, () => {
    assert.equal(serverWords(failed({ timedOut: true })), 'The Sleutel server did not answer in time. Try again in a moment.');
    assert.equal(serverWords(failed({ noApi: true })), 'The Sleutel server did not answer properly. Try again in a moment.');
  });
});

test('507: the server has no room left', async () => {
  const { serverWords } = await load();
  assert.equal(serverWords(failed({ status: 507 })), NO_ROOM);
  assert.equal(serverWords(failed({ status: 507, said: 'disk', body: { error: 'disk' } })), NO_ROOM);
});

test('500 and more: the server\'s own sentence, else no proper answer with the status', async () => {
  const { serverWords } = await load();
  assert.equal(serverWords(failed({ status: 502, said: 'The sandbox service is not reachable.' })), 'The sandbox service is not reachable.');
  assert.equal(serverWords(failed({ status: 500, said: 'Server error' })), 'The Sleutel server did not answer properly (error 500). Try again in a moment.', 'the listener\'s words for a failure it has none for');
  assert.equal(serverWords(failed({ status: 502 })), 'The Sleutel server did not answer properly (error 502). Try again in a moment.', 'a page of nginx');
  assert.equal(serverWords(failed({ status: 504, said: 'no answer' })), 'The Sleutel server did not answer properly (error 504). Try again in a moment.', 'a word that is no sentence');
});

test('404 and 410: the caller\'s words for something that is gone, else a refusal', async () => {
  const { serverWords } = await load();
  assert.equal(serverWords(failed({ status: 404 }), { gone: 'This task was deleted on another device.' }), 'This task was deleted on another device.');
  assert.equal(serverWords(failed({ status: 410 }), { gone: 'This link has ended.' }), 'This link has ended.');
  assert.equal(serverWords(failed({ status: 404 })), 'The Sleutel server refused this (error 404).');
});

test('other refusals: the server\'s own sentence, else the caller\'s words, else the status', async () => {
  const { serverWords } = await load();
  assert.equal(serverWords(failed({ status: 409, said: 'This link is of another chat.' })), 'This link is of another chat.');
  assert.equal(serverWords(failed({ status: 403, said: 'forbidden' }), { refused: 'The task did not start.' }), 'The task did not start.');
  assert.equal(serverWords(failed({ status: 403, said: 'forbidden' })), 'The Sleutel server refused this (error 403).');
  assert.equal(serverWords(failed({ status: 400 })), 'The Sleutel server refused this (error 400).');
});

// An answer that is no JSON, of any status, is a page of nginx or Cloudflare in the place of the server's answer (a 429
// of nginx's rate limit, say): the server did not answer properly, as the computer's words have said since IMPROVE2.
test('a page in the place of the server\'s answer is no proper answer, whatever its status', async () => {
  const { serverWords } = await load();
  assert.equal(serverWords(failed({ status: 429, page: true })), 'The Sleutel server did not answer properly (error 429). Try again in a moment.');
  assert.equal(serverWords(failed({ status: 404, page: true }), { gone: 'This task was deleted on another device.' }), 'The Sleutel server did not answer properly (error 404). Try again in a moment.', 'a 404 page is no word of the server that the task is gone');
});

// api() gives every failure whose answer is JSON with a string error the server's words as said, so that serverWords can
// tell a sentence of the server from a page of nginx; the body of 409, 413 and 507 stays as it was (the callers read it).
test('api() puts the server\'s words of a failure on the error as said, and keeps the body of 409, 413 and 507', async () => {
  const { api, serverWords } = await load();
  const had = globalThis.fetch, json = (status, o) => new Response(JSON.stringify(o), { status, headers: { 'content-type': 'application/json' } });
  const answers = [json(500, { error: 'Server error' }), json(502, { error: 'The sandbox service is not reachable.' }), json(409, { error: 'This link is of another chat.' }),
    new Response('<h1>502 Bad Gateway</h1>', { status: 502, headers: { 'content-type': 'text/html' } }), json(404, { ok: false })];
  globalThis.fetch = async () => answers.shift();
  const fail = () => api('GET', '/x').then(() => null, e => e);
  try {
    let e = await fail();
    assert.deepEqual([e.message, e.status, e.said, e.body], ['HTTP 500', 500, 'Server error', null]);
    assert.equal(serverWords(e), 'The Sleutel server did not answer properly (error 500). Try again in a moment.');
    e = await fail(); assert.equal(e.said, 'The sandbox service is not reachable.'); assert.equal(serverWords(e), 'The sandbox service is not reachable.');
    e = await fail(); assert.deepEqual([e.message, e.said, e.body], ['HTTP 409', 'This link is of another chat.', { error: 'This link is of another chat.' }]);
    e = await fail(); assert.deepEqual([e.message, e.status, e.said, e.page], ['HTTP 502', 502, undefined, true], 'a page of nginx says nothing of the server');
    e = await fail(); assert.deepEqual([e.status, e.said, e.page], [404, undefined, undefined], 'JSON without a string error says nothing either, and is no page');
  } finally { globalThis.fetch = had; }
});

// The other calls of the page to the Sleutel server carry its words the same way (IMPROVE3 note 9): paired/api.js
// pairedCall, the routes of Settings › Paired devices, and the post of paired/run.js, which sends a job to a device. Both
// keep the message they had; said is the server's own text, and an answer that is no JSON (a page of nginx or
// Cloudflare) is a page, so that serverWords can tell the two apart there too.
const PAIRED_API = path.join(__dirname, '..', '..', 'web', 'app', 'paired', 'api.js');
const PAIRED_RUN = path.join(__dirname, '..', '..', 'web', 'app', 'paired', 'run.js');
test('pairedCall and the post of paired/run.js put the server\'s words of a failure on the error as said', async () => {
  const { pairedCall } = await import(pathToFileURL(PAIRED_API).href), { actOnDevice } = await import(pathToFileURL(PAIRED_RUN).href);
  const { serverWords } = await load();
  const had = globalThis.fetch, json = (status, o) => new Response(JSON.stringify(o), { status, headers: { 'content-type': 'application/json' } });
  const PAUSED = 'You paused every device. Resume them in Settings › Paired devices first.';
  const answers = [json(409, { error: PAUSED }), json(500, { error: 'Server error' }), new Response('<h1>429 Too Many Requests</h1>', { status: 429, headers: { 'content-type': 'text/html' } }),
    json(409, { error: PAUSED }), new Response('<h1>429 Too Many Requests</h1>', { status: 429, headers: { 'content-type': 'text/html' } })];
  globalThis.fetch = async () => answers.shift();
  try {
    let e = await pairedCall('rename', { device: 'pd-0000000000000000', name: 'Desk' }).then(() => null, x => x);
    assert.deepEqual([e.message, e.status, e.said, e.page], [PAUSED, 409, PAUSED, undefined], 'pairedCall: a refusal in words');
    assert.equal(serverWords(e), PAUSED);
    e = await pairedCall('rename', {}).then(() => null, x => x);
    assert.deepEqual([e.status, e.said], [500, 'Server error']);
    assert.equal(serverWords(e), 'The Sleutel server did not answer properly (error 500). Try again in a moment.');
    e = await pairedCall('rename', {}).then(() => null, x => x);
    assert.deepEqual([e.status, e.said, e.page], [429, undefined, true], 'pairedCall: a page of nginx');
    const act = () => actOnDevice({ id: 'pd-0000000000000000' }, { chat: { id: 'c1', title: 't' }, job: { do: 'run', command: 'uptime', timeout: 10 } }, new AbortController().signal).then(() => null, x => x);
    e = await act();
    assert.deepEqual([e.message, e.said], [PAUSED, PAUSED], 'the act: a refusal in words');
    e = await act();
    assert.deepEqual([e.notOurs, e.status, e.said, e.page], [true, 429, undefined, true], 'the act: a page of nginx before the API');
  } finally { globalThis.fetch = had; }
});

/* ================= IMPROVE3 part 2, fix round ================= */

// A place that has no Reload of its own (Shared links, Create link, Update link, Stop sharing) sends the person to
// another tab to sign in again, as a compared answer and an agent do: a reload would end a private chat that is open,
// and whatever else the page holds. elsewhere asks serverWords for those words; without it a page that can reload says so.
test('signed out: elsewhere gives the words of another tab, without it those of a reload', async () => {
  const { SIGNED_OUT, SIGNED_OUT_ELSEWHERE, serverWords } = await load();
  assert.equal(serverWords(failed({ auth: true }), { elsewhere: true }), SIGNED_OUT_ELSEWHERE);
  assert.equal(serverWords(failed({ auth: true }), { elsewhere: false }), SIGNED_OUT);
  assert.equal(serverWords(failed({ auth: true })), SIGNED_OUT);
  assert.equal(serverWords(failed({ status: 502 }), { elsewhere: true }), 'The Sleutel server did not answer properly (error 502). Try again in a moment.', 'elsewhere changes only the words of a sign-in that ran out');
});

// The API's bare words are no sentence written for people, though they start with a capital and hold a space: 'Not
// found' (app.js, kb.js, tasks.js, shares.js), 'Bad request', 'POST only', 'Missing X-Sleutel header', and 'Server error'
// or 'HTTP 502' as the error of an answer of any status. They read as a refusal, or as no proper answer, with the status.
// The runner's 'Docker did not answer within 60 seconds' has no full stop and stays as it is.
test('the API\'s bare words are not given as they are', async () => {
  const { serverWords } = await load();
  const REFUSED = n => `The Sleutel server refused this (error ${n}).`, IMPROPER = n => `The Sleutel server did not answer properly (error ${n}). Try again in a moment.`;
  assert.equal(serverWords(failed({ status: 404, said: 'Not found' })), REFUSED(404));
  assert.equal(serverWords(failed({ status: 404, said: 'Not found' }), { gone: 'This link was stopped on another device.' }), 'This link was stopped on another device.');
  assert.equal(serverWords(failed({ status: 400, said: 'Bad request' })), REFUSED(400));
  assert.equal(serverWords(failed({ status: 405, said: 'POST only' })), REFUSED(405));
  assert.equal(serverWords(failed({ status: 403, said: 'Missing X-Sleutel header' })), REFUSED(403));
  assert.equal(serverWords(failed({ status: 403, said: 'Missing X-Sleutel header' }), { refused: 'The task did not start.' }), 'The task did not start.');
  assert.equal(serverWords(failed({ status: 400, said: 'Server error' })), REFUSED(400));
  assert.equal(serverWords(failed({ status: 422, said: 'HTTP 422' })), REFUSED(422));
  assert.equal(serverWords(failed({ status: 502, said: 'HTTP 502' })), IMPROPER(502));
  assert.equal(serverWords(failed({ status: 503, said: 'Server error' })), IMPROPER(503));
  assert.equal(serverWords(failed({ status: 500, said: 'Server error' })), IMPROPER(500));
  assert.equal(serverWords(failed({ status: 500, said: 'The sandbox could not run this: Docker did not answer within 60 seconds' })), 'The sandbox could not run this: Docker did not answer within 60 seconds');
  assert.equal(serverWords(failed({ status: 409, said: 'Not found anywhere on this server.' })), 'Not found anywhere on this server.', 'only the bare words, not a sentence that starts like them');
});

// api() reads the body of a failed answer only when it says it is JSON, and waits for it at most a few seconds: a page of
// nginx or Cloudflare whose body stalls after its headers (a 502 that never ends) fails at once, as it did before
// IMPROVE3, so that a round of sync or a list that passes no signal does not wait until the connection dies.
const stalled = (status, type) => new Response(new ReadableStream({ start() {} }), { status, headers: { 'content-type': type } });
const within = (p, ms) => Promise.race([p.then(() => 'answered', e => e), new Promise(ok => setTimeout(() => ok('still waiting'), ms))]);
test('api() does not wait for the body of a failed answer that is no JSON', async () => {
  const { api, serverWords } = await load();
  const had = globalThis.fetch;
  try {
    globalThis.fetch = async () => stalled(502, 'text/html');
    const e = await within(api('GET', '/sync'), 1500);
    assert.ok(e instanceof Error, 'threw at once, not: ' + e);
    assert.deepEqual([e.message, e.status, e.page, e.said], ['HTTP 502', 502, true, undefined]);
    assert.equal(serverWords(e), 'The Sleutel server did not answer properly (error 502). Try again in a moment.');
    globalThis.fetch = async () => new Response('<h1>429 Too Many Requests</h1>', { status: 429, headers: { 'content-type': 'text/html' } });
    const p = await api('GET', '/sync').then(() => null, x => x);
    assert.deepEqual([p.status, p.page, p.body], [429, true, null]);
  } finally { globalThis.fetch = had; }
});
test('api() waits a few seconds at most for the JSON of a failed answer, and then fails as for a page', async () => {
  const { api } = await load();
  const had = globalThis.fetch;
  try {
    globalThis.fetch = async () => stalled(507, 'application/json; charset=utf-8');
    const at = Date.now(), e = await within(api('PUT', '/tasks', { tasks: [] }), 15000);
    assert.ok(e instanceof Error, 'threw, not: ' + e);
    assert.deepEqual([e.message, e.status, e.body, e.said], ['HTTP 507', 507, null, undefined]);
    assert.ok(Date.now() - at >= 3000, 'it waited for the body a moment first');
  } finally { globalThis.fetch = had; }
});

/* ================= IMPROVE3 part 4 (devices and tasks) ================= */

// Settings › Paired devices (paired/api.js pairedCall; pairedList the same, test/ui/paired.test.js) say what went wrong in the words of the table: the
// message of every failure is serverWords of it, a refusal keeps the server's own sentence, and the sign-in page in the
// place of the answer (a redirect the browser gives unfollowed, or the API's 401 with no type of error) is a sign-in
// that ran out, never 'The server could not be reached.', in the words for a place a reload would not keep: Settings can
// be open over a private chat, which a reload ends, so it says to sign in again in another tab, as Settings › Computer
// and Shared links do (changed on purpose in the IMPROVE3 part 4 fix round: it said to reload the page). A request the
// server takes and never answers ends after the time limit (20 seconds, ms for a test) with the words of a server that
// did not answer in time.
test('pairedCall: the words of the table, signed out, and an end for a request that is never answered', async () => {
  const { pairedCall } = await import(pathToFileURL(PAIRED_API).href);
  const { SIGNED_OUT_ELSEWHERE } = await load();
  const had = globalThis.fetch, json = (status, o) => new Response(JSON.stringify(o), { status, headers: { 'content-type': 'application/json' } });
  // The browser's own answer to a redirect it did not follow: no status, no body.
  const redirect = () => ({ type: 'opaqueredirect', status: 0, ok: false, headers: new Headers(), json: async () => { throw new SyntaxError('Unexpected end of JSON input'); } });
  const page = status => new Response('<html><body><h1>502 Bad Gateway</h1>nginx</body></html>', { status, headers: { 'content-type': 'text/html' } });
  const never = (u, o) => new Promise((_, no) => { o.signal.addEventListener('abort', () => no(o.signal.reason)); });
  const answers = [];
  globalThis.fetch = (u, o) => { const a = answers.shift(); return typeof a === 'function' ? a(u, o) : a instanceof Error ? Promise.reject(a) : Promise.resolve(a); };
  const call = (answer, ms) => { answers.push(answer); return pairedCall('pause', { on: true }, ms).then(() => null, e => e); };
  try {
    let e = await call(json(500, { error: 'Server error' }));
    assert.deepEqual([e.message, e.status], ['The Sleutel server did not answer properly (error 500). Try again in a moment.', 500]);
    e = await call(page(502));
    assert.deepEqual([e.message, e.status, e.page], ['The Sleutel server did not answer properly (error 502). Try again in a moment.', 502, true]);
    e = await call(json(429, { error: 'You made 10 pairing codes in the last hour. Use one of those, or wait a while.' }));
    assert.equal(e.message, 'You made 10 pairing codes in the last hour. Use one of those, or wait a while.', 'the server\'s own sentence');
    e = await call(json(507, { error: 'disk' }));
    assert.equal(e.message, NO_ROOM);
    e = await call(redirect());
    assert.deepEqual([e.message, e.auth, e.status], [SIGNED_OUT_ELSEWHERE, true, undefined], 'the sign-in page in its place');
    e = await call(json(401, { error: 'Not signed in through Cloudflare Access', detail: 'no token' }));
    assert.deepEqual([e.message, e.auth], [SIGNED_OUT_ELSEWHERE, true], 'the API\'s own 401');
    e = await withOnline(true, () => call(new TypeError('Failed to fetch')));
    assert.equal(e.message, UNREACHED);
    e = await withOnline(false, () => call(new TypeError('Failed to fetch')));
    assert.equal(e.message, OFFLINE);
    // (Node does not wait for the timer of AbortSignal.timeout, as a page does: this one keeps the test going meanwhile.)
    const at = Date.now(), alive = setInterval(() => {}, 100);
    try { e = await call(never, 300); } finally { clearInterval(alive); }
    assert.deepEqual([e.message, e.timedOut], ['The Sleutel server did not answer in time. Try again in a moment.', true], 'a request that is never answered ends');
    assert.ok(Date.now() - at < 5000, 'at its time limit');
    e = await call(new Response('<!doctype html><title>Sleutel</title>', { status: 200, headers: { 'content-type': 'text/html' } }));
    assert.equal(e.message, 'The Sleutel server did not answer properly. Try again in a moment.', 'a page in the place of the API');
    assert.deepEqual(await call(json(200, { ok: true })), null, 'an answer goes through');
  } finally { globalThis.fetch = had; }
});
