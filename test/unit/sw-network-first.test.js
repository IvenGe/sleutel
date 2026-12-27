'use strict';
// A page load goes to the network first (serverFirst in web/sw.js), checked without a browser: the worker runs in a
// context of its own, with the network, the cache and the clock stood in for. Sync counts on this (SYNC-DESIGN.md
// 10.1 step 0): a page that a new version of the server needs is the one the server sends, and the copy the worker
// keeps is shown only when the server is of no use:
//   - the network is asked at once, whatever is kept;
//   - the kept copy answers only when the network fails, answers with 500 or more, or has not answered in full
//     within PATIENCE (4000 ms);
//   - with no kept copy the answer of the network is used, however long it takes;
//   - requests to /api/, /share/ and /cdn-cgi/ are left to the browser: the worker does not answer them.
//   node --test test/unit/sw-network-first.test.js
const test = require('node:test'), assert = require('node:assert');
const fs = require('fs'), path = require('path'), vm = require('vm');

const SRC = fs.readFileSync(path.join(__dirname, '..', '..', 'web', 'sw.js'), 'utf8');
const SITE = 'https://sleutel.example';
const PATIENCE = 4000;

const settle = () => new Promise(done => setImmediate(done));
// An answer, as fetch and the cache give it. done: when all of the body is there (at once unless given).
function answer(name, { status = 200, done = Promise.resolve(), type = 'basic', redirected = false } = {}) {
  const html = `<!doctype html><title>Sleutel</title><p>${name}`;
  const make = () => ({ name, status, ok: status >= 200 && status < 300, type, redirected, headers: { get: h => /^content-type$/i.test(h) ? 'text/html; charset=utf-8' : null },
    clone: make, arrayBuffer: () => done.then(() => new TextEncoder().encode(html).buffer), text: () => done.then(() => html) });
  return make();
}
// A promise and the hands that settle it.
const deferred = () => { let resolve, reject; const promise = new Promise((y, n) => { resolve = y; reject = n; }); return { promise, resolve, reject }; };

// The worker, with a copy of the page kept or not. load(path) sends a page load (or another request) through it and
// gives what the worker did: whether it answers (answer, a promise; got, once it is there) and what it asked the network.
function worker({ kept = true } = {}) {
  const handlers = {}, timers = [], asked = [], opened = [], store = new Map();
  let now = 0;
  const urlOf = r => new URL(typeof r === 'string' ? r : r.url, SITE).href;
  if (kept) store.set(SITE + '/', answer('the kept copy'));
  const cache = { match: async r => store.get(urlOf(r)), put: async (r, res) => { store.set(urlOf(r), res); }, keys: async () => [...store.keys()].map(url => ({ url })), delete: async r => store.delete(urlOf(r)) };
  const context = {
    self: { addEventListener: (type, fn) => { handlers[type] = fn; }, skipWaiting() {}, clients: { claim: async () => {} } },
    caches: { open: async name => { opened.push(name); return cache; }, keys: async () => [], delete: async () => true },
    fetch: (request, init) => { const d = deferred(); asked.push({ request, init, ...d }); return d.promise; },
    setTimeout: (fn, ms) => { const t = { at: now + ms, ms, fn }; timers.push(t); return t; },
    clearTimeout: t => { const i = timers.indexOf(t); if (i >= 0) timers.splice(i, 1); },
    location: new URL(SITE + '/sw.js'), URL, Response, Promise, console,
  };
  vm.runInNewContext(SRC, context);
  // The clock moves on by ms: the timers that are due go off, in their order.
  const later = async ms => {
    const end = now + ms;
    for (;;) {
      await settle();
      const due = timers.filter(t => t.at <= end).sort((a, b) => a.at - b.at)[0];
      if (!due) break;
      timers.splice(timers.indexOf(due), 1); now = due.at; due.fn();
    }
    now = end; await settle();
  };
  const load = (pathname = '/', more = {}) => {
    const e = { request: { url: SITE + pathname, method: 'GET', mode: 'navigate', destination: 'document', ...more }, answer: null, got: undefined,
      respondWith(p) { this.answer = Promise.resolve(p); this.answer.then(r => { this.got = r; }, () => { this.got = 'refused'; }); }, waitUntil() {} };
    handlers.fetch(e);
    return e;
  };
  return { load, asked, opened, later, timers };
}

test('a page load asks the network at once, also with a copy kept, and shows its answer when it comes in time', async () => {
  const w = worker(), e = w.load('/');
  assert.strictEqual(w.asked.length, 1, 'the network is asked in the same turn as the page load, before the kept copy is looked up');
  assert.strictEqual(w.asked[0].request.url, SITE + '/');
  assert.ok(e.answer, 'the worker answers the page load');
  await w.later(1000);
  assert.strictEqual(e.got, undefined, 'it waits for the network');
  w.asked[0].resolve(answer('the page of the server'));
  await w.later(0);
  assert.strictEqual(e.got.name, 'the page of the server');
  const again = w.load('/?chat=c1');
  assert.strictEqual(w.asked.length, 2, 'every page load asks again');
  w.asked[1].resolve(answer('the page of the server, again')); await w.later(0);
  assert.strictEqual(again.got.name, 'the page of the server, again');
});

test('the kept copy answers when the network fails', async () => {
  const w = worker(), e = w.load('/');
  w.asked[0].reject(new TypeError('Failed to fetch'));
  await w.later(0);
  assert.strictEqual(e.got.name, 'the kept copy');
});

test('the kept copy answers when the server answers with 500 or more; a refusal under 500 is passed on', async () => {
  for (const status of [500, 502, 503, 504]) {
    const w = worker(), e = w.load('/');
    w.asked[0].resolve(answer('an error page of the server', { status })); await w.later(0);
    assert.strictEqual(e.got.name, 'the kept copy', String(status));
  }
  for (const status of [401, 403, 404]) {
    const w = worker(), e = w.load('/');
    w.asked[0].resolve(answer('a refusal of the server', { status })); await w.later(0);
    assert.strictEqual(e.got.name, 'a refusal of the server', String(status));
    assert.strictEqual(e.got.status, status);
  }
});

test('the kept copy answers when the network has not answered in full within PATIENCE (4000 ms), and not before', async () => {
  // A network that says nothing.
  const quiet = worker(), e = quiet.load('/');
  await quiet.later(PATIENCE - 1);
  assert.strictEqual(e.got, undefined, 'it still waits for the network 1 ms before PATIENCE');
  await quiet.later(1);
  assert.strictEqual(e.got.name, 'the kept copy');
  // A network that sent the head of the page and not the rest.
  const slow = worker(), f = slow.load('/'), rest = deferred();
  slow.asked[0].resolve(answer('the page of the server, half', { done: rest.promise }));
  await slow.later(PATIENCE - 1);
  assert.strictEqual(f.got, undefined, 'half a page is no answer yet');
  await slow.later(1);
  assert.strictEqual(f.got.name, 'the kept copy', 'half a page at PATIENCE is no answer');
  // A page that is whole a little before PATIENCE.
  const intime = worker(), g = intime.load('/'), body = deferred();
  intime.asked[0].resolve(answer('the page of the server, whole in time', { done: body.promise }));
  await intime.later(PATIENCE - 10);
  body.resolve(); await intime.later(0);
  assert.strictEqual(g.got.name, 'the page of the server, whole in time');
});

test('with no kept copy the answer of the network is used, however long it takes and whatever its status', async () => {
  const w = worker({ kept: false }), e = w.load('/');
  assert.strictEqual(w.asked.length, 1);
  await w.later(PATIENCE * 5);
  assert.strictEqual(e.got, undefined, 'nothing else to show: it waits for the network');
  w.asked[0].resolve(answer('the page of the server, late')); await w.later(0);
  assert.strictEqual(e.got.name, 'the page of the server, late');
  const error = worker({ kept: false }), f = error.load('/');
  error.asked[0].resolve(answer('an error page of the server', { status: 502 })); await error.later(0);
  assert.strictEqual(f.got.name, 'an error page of the server');
  // A network that fails, with nothing kept: the worker's own page that says so.
  const gone = worker({ kept: false }), g = gone.load('/');
  gone.asked[0].reject(new TypeError('Failed to fetch')); await gone.later(0);
  assert.match(await g.got.text(), /No connection/);
});

test('requests to /api/, /share/ and /cdn-cgi/ are left to the browser: the worker neither answers them nor asks the network or the cache', async () => {
  for (const pathname of ['/api/sync?since=0', '/api/me', '/share/abc123', '/cdn-cgi/access/login/sleutel.example']) {
    for (const more of [{}, { mode: 'cors', destination: '' }]) {
      const w = worker(), e = w.load(pathname, more);
      await w.later(PATIENCE * 2);
      assert.strictEqual(e.answer, null, pathname + ' is not answered by the worker');
      assert.deepStrictEqual([w.asked.length, w.opened.length], [0, 0], pathname + ': neither the network nor the cache is asked');
    }
  }
});

// A share from the phone (the share target of web/manifest.webmanifest) opens /?shared_title=…&shared_text=…&shared_url=…:
// the page reads the words from its own address (web/app/ui/install.js), so the worker asks the server for / alone, and
// the words never reach the server or its log. The page that comes back is kept as any page load's is.
// A page of the app: its HTML loads /app/main.js, so that keepPage keeps it (the page of answer() is not the app).
function appPage(name) {
  const res = answer(name), html = `<!doctype html><title>Sleutel</title><p>${name}</p><script type="module" src="/app/main.js"></script>`;
  const make = () => ({ ...res, body: html, clone: make, arrayBuffer: async () => new TextEncoder().encode(html).buffer, text: async () => html });
  return make();
}
const urlOfAsk = a => typeof a.request === 'string' ? a.request : a.request.url;
test('a page load that carries shared words asks the server for / only', async () => {
  const w = worker({ kept: false });
  const e = w.load('/?shared_title=T&shared_text=Hello&shared_url=https%3A%2F%2Fexample.com%2F');
  assert.strictEqual(w.asked.length, 1, 'the network is asked once');
  assert.strictEqual(urlOfAsk(w.asked[0]), SITE + '/', 'for / alone: the shared words stay in the page');
  assert.strictEqual((w.asked[0].init || {}).redirect, 'manual', 'a redirect of the server (the sign-in) is passed on as it comes');
  w.asked[0].resolve(appPage('the page of the server'));
  await w.later(0); await w.later(0);
  // (the page is given anew, with a header of its own: see the last test)
  assert.match(await e.got.text(), /the page of the server/, 'its answer is shown');
  // it was kept as the page: the next load whose network fails gets it
  const again = w.load('/?shared_text=' + encodeURIComponent('More words'));
  assert.strictEqual(urlOfAsk(w.asked[1]), SITE + '/');
  w.asked[1].reject(new TypeError('Failed to fetch'));
  await w.later(0);
  assert.match(await again.got.text(), /the page of the server/, 'the kept copy answers when the network fails');
  // any other page load asks for its own address, as before
  for (const pathname of ['/?new=1', '/?chat=c1', '/?private=1']) {
    const n = w.asked.length;
    w.load(pathname);
    assert.strictEqual(w.asked.length, n + 1);
    assert.strictEqual(urlOfAsk(w.asked[n]), SITE + pathname, pathname + ' asks for its own address');
  }
});

// Until the page of a share has read the words and cleaned its address (web/app/ui/install.js), its address holds them, and
// a page names its address in the Referer of all it asks for: the scripts, the icons, the API. The worker gives that
// page with Referrer-Policy: strict-origin, so that it names only the site there. Other page loads, and a redirect to the
// sign-in, are given as they come.
test('the page of a share names only the site in the Referer of what it asks for', async () => {
  const w = worker({ kept: false });
  const e = w.load('/?shared_text=' + encodeURIComponent('Private words'));
  w.asked[0].resolve(appPage('the page of the server'));
  await w.later(0); await w.later(0);
  assert.strictEqual(e.got.headers.get('referrer-policy'), 'strict-origin', 'the answer of the server');
  assert.strictEqual(e.got.status, 200);
  const again = w.load('/?shared_url=' + encodeURIComponent('https://example.com/private'));
  w.asked[1].reject(new TypeError('Failed to fetch'));
  await w.later(0);
  assert.strictEqual(again.got.headers.get('referrer-policy'), 'strict-origin', 'the kept copy');
  assert.match(await again.got.text(), /the page of the server/);
  // a redirect to the sign-in is passed on as it is
  const out = w.load('/?shared_title=T'), redirect = answer('to the sign-in', { status: 0, type: 'opaqueredirect' });
  w.asked[2].resolve(redirect); await w.later(0); await w.later(0);
  assert.strictEqual(out.got, redirect);
  // a page load without shared words is given as it comes
  const plain = w.load('/?chat=c1'), page = appPage('a plain page');
  w.asked[3].resolve(page); await w.later(0); await w.later(0);
  assert.strictEqual(plain.got, page);
});
