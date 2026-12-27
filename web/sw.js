// Sleutel service worker: makes the app installable, and lets it open when the server is of no use.
//
// Every visit asks the server for the page, and the answer is shown when it comes in time. The worker also keeps a
// copy of the last page that was whole, with what that page needs to start, and shows the copy instead
//   - when the server cannot be reached,
//   - when the server answers with an error of its own (status 500 and up: nginx without the app behind it, the
//     error page of Cloudflare), and
//   - when PATIENCE has passed and the answer is not there in full. A phone on a poor connection often has a network
//     that neither answers nor fails; without this the app would show a white page for minutes.
// A redirect (the way to the sign-in) and a refusal (401, 403, 404) are passed on as they come and are never kept.
//
// Words shared to Sleutel from another app (the share target of manifest.webmanifest) open the page at an address that
// holds them: /?shared_title=…&shared_text=…&shared_url=…. Such a visit asks the server for / alone, so that the shared
// words never reach the server or its log; the page reads them from its own address (web/app/ui/install.js). The page it
// gets is told to name only this site in the Referer of what it asks for (Referrer-Policy: strict-origin): until the page
// has cleaned its address, every request it makes would carry the words in its Referer. Without this worker (the very
// first visit) the server gets the address as it is.
//
// What is kept, in one cache:
//   "/"                  the page. Only a page that loads the app, and only once every script it lists is kept too,
//                        so that the kept page can always start.
//   /app/<version>/...   the scripts of the page. install.sh names the folder after what is in it, so a script that
//                        was fetched once never changes and is answered without asking the server again.
//   other sites          the libraries and the stylesheet of the fonts that the kept page lists in its HTML. Without
//                        them a page from the copy would still wait for those sites before it starts.
//   /icons/, the manifest, and scripts of a page without a version folder (the page served straight from the repository)
// /api/, /share/ and /cdn-cgi/ (the sign-in of Cloudflare Access) never go through this worker.
const CACHE = 'sleutel-v1';
const VERSIONED = /^\/app\/([0-9a-f]{12})\//;
const PATIENCE = 4000;      // milliseconds a visit waits for the server before the kept copy is shown
const LATE = 60000;         // milliseconds an answer may take and still be kept for the next visit
const SHARED = ['shared_title', 'shared_text', 'shared_url'];      // the words of a share (manifest.webmanifest)
const wait = ms => new Promise(done => setTimeout(done, ms));
// For event.waitUntil. Work that never ends (a fetch on a network that says nothing) would make the browser stop the
// worker, together with whatever else it is answering at that moment; so the worker lets go of it after a while.
const within = (ms, work) => Promise.race([work, wait(ms)]).catch(() => {});
const whole = res => res.ok && res.type === 'basic' && !res.redirected;
const isHtml = res => /^text\/html\b/i.test(res.headers.get('content-type') || '');
const isScript = res => /javascript/i.test(res.headers.get('content-type') || '');
// The script that starts the app. A page without it is not the app: a sign-in page, a page that says the site is down.
const mainOf = html => /\bsrc="\/app\/(?:([0-9a-f]{12})\/)?main\.js"/.exec(html);
// What a page takes from other sites before it can start: the libraries at its end and the stylesheet of the fonts.
const outsideOf = html => [...html.matchAll(/<(script|link)\b[^>]*?\b(?:src|href)="(https?:\/\/[^"]+)"[^>]*>/g)]
  .filter(m => m[1] === 'script' || /\brel="stylesheet"/.test(m[0])).map(m => { try { return new URL(m[2].replace(/&amp;/g, '&')).href; } catch { return ''; } }).filter(Boolean);
const noConnection = () => new Response('<!doctype html><meta charset="utf-8"><title>Sleutel</title><p style="font-family:system-ui;padding:40px">No connection. Try again when you are back online.</p>', { headers: { 'content-type': 'text/html; charset=utf-8' } });

self.addEventListener('install', e => {
  self.skipWaiting();
  // The page is kept as soon as the worker is there, so that one visit is enough to open the app without the server.
  // (That visit itself did not go through this worker.) When it cannot be had now, the next visit keeps it.
  e.waitUntil(within(LATE, caches.open(CACHE).then(async cache => { const res = await fetch('/'); if (whole(res) && isHtml(res)) await keepPage(cache, res); })));
});
self.addEventListener('activate', e => { e.waitUntil((async () => {
  try {
    for (const name of await caches.keys()) if (name !== CACHE) await caches.delete(name);
    // An earlier version of this worker kept whatever a tab had opened last as the page: an icon, a sign-in page.
    const cache = await caches.open(CACHE), kept = await cache.match('/');
    if (kept && !(isHtml(kept) && mainOf(await kept.text()))) await cache.delete('/');
  } catch {}
  await self.clients.claim();
})()); });

// A script of a version folder is fetched once, however many ask for it at the same moment: the page that loads it
// and the keeping of that page. answer: what the server said; kept: whether it is in the cache now.
const pending = new Map();
function download(cache, url) {
  let d = pending.get(url);
  if (d) return d;
  const answer = fetch(url);
  // Only what is a script is kept as one. A server that answers with the page for a script it does not have (a vhost
  // without the /app/ route does) must not get that page kept in the place of the script for good.
  const stored = answer.then(res => whole(res) && isScript(res) ? cache.put(url, res.clone()).then(() => true) : false);
  d = { answer, kept: Promise.race([stored, wait(LATE).then(() => false)]).catch(() => false).then(ok => { pending.delete(url); return ok; }) };
  pending.set(url, d);
  return d;
}
function script(e) {
  const url = e.request.url;
  const got = caches.open(CACHE).then(async cache => { const hit = await cache.match(url, { ignoreVary: true }); return hit ? { hit } : download(cache, url); });
  e.respondWith(got.then(async g => g.hit || (await g.answer).clone()));
  e.waitUntil(got.then(g => g.kept).catch(() => {}));
}

const keptPage = async cache => { const kept = await cache.match('/'); return kept && isHtml(kept) ? kept : undefined; };
// Keeps a page for when the server is of no use. It takes the place of the kept one only when all its scripts are
// in the cache: a page that came in while its scripts could not be fetched (the connection broke, the server was
// half-way an update) would otherwise replace a copy that works by one that cannot start.
let keeping = Promise.resolve();
async function keepPage(cache, res) {
  const html = await res.clone().text(), main = mainOf(html);
  if (!main) return;
  const outside = new Set(outsideOf(html));
  // One page at a time: two at once (an answer that came late, and the visit after it) could each throw away the
  // scripts the other one counts on.
  const turn = keeping.then(async () => {
    const have = new Set((await cache.keys()).map(k => k.url));
    const scripts = new Set([...html.matchAll(/\b(?:href|src)="(\/app\/[0-9a-f]{12}\/[^"]+)"/g)].map(m => new URL(m[1], location.origin).href));
    const got = await Promise.all([...scripts].filter(url => !have.has(url)).map(url => download(cache, url).kept));
    if (got.includes(false)) return false;
    await cache.put('/', res);
    // Only now the scripts of other versions are of no use, and what an earlier page took from other sites.
    for (const k of await cache.keys()) {
      const u = new URL(k.url), version = u.origin === location.origin && VERSIONED.exec(u.pathname);
      if (version ? version[1] !== main[1] : u.origin !== location.origin && !outside.has(k.url)) await cache.delete(k);
    }
    return true;
  });
  keeping = turn.catch(() => {});
  if (!await turn) return;
  // What the page takes from other sites is asked in a way that shows whether the answer is good (a plain <script>
  // of another site does not show it); the browser's own cache makes asking again cheap. When one cannot be had,
  // the page still asks for it itself.
  await Promise.all([...outside].map(url => fetch(url, { mode: 'cors', credentials: 'omit' }).then(r => r.ok && cache.put(url, r)).catch(() => {})));
}

// Answers from the server when the server is of use, and with the kept copy when it is not (see the top of this
// file). An answer that is worth keeping is kept, also when it came too late to be shown. ask: what the server is
// asked, the request itself unless a page load of shared words asks for / alone. dress: what the page is given, made of
// the answer chosen (the page of shared words names only this site in its Referer).
function serverFirst(e, lookUp, worth, keep, nothing, ask = () => fetch(e.request), dress = res => res) {
  const store = caches.open(CACHE);
  // The server is asked at once, whatever is kept. An answer that is worth keeping counts when all of it has
  // arrived: one that stops half-way is no answer.
  const asked = ask().then(async res => { if (!worth(res)) return { res }; const copy = res.clone(); await res.clone().arrayBuffer(); return { res, copy }; }).catch(() => null);
  e.respondWith(store.then(async cache => {
    const kept = await lookUp(cache);
    if (!kept) { const got = await asked; return got ? got.res : nothing(); }      // nothing to fall back on
    const got = await Promise.race([asked, wait(PATIENCE)]);
    return got && got.res.status < 500 ? got.res : kept;
  }).then(dress));
  e.waitUntil(within(LATE, Promise.all([store, asked]).then(([cache, got]) => got && got.copy && keep(cache, got.copy))));
}

// The page as it is, with the header that makes it name only this site (its origin) in the Referer of all it asks for.
// A redirect (the way to the sign-in) is passed on as it comes; an answer that cannot be made anew too.
function namesSiteOnly(res) {
  if (!res || res.type === 'opaqueredirect' || !(res.status >= 200 && res.status <= 599)) return res;
  const headers = [];
  if (res.headers && typeof res.headers.forEach === 'function') res.headers.forEach((v, k) => { if (k.toLowerCase() !== 'referrer-policy') headers.push([k, v]); });
  headers.push(['Referrer-Policy', 'strict-origin']);
  try { return new Response([204, 205, 304].includes(res.status) ? null : res.body ?? null, { status: res.status, statusText: res.statusText, headers }); } catch { return res; }
}

self.addEventListener('fetch', e => {
  const r = e.request, u = new URL(r.url);
  if (r.method !== 'GET') return;
  if (u.origin !== location.origin) {
    // A script or stylesheet of another site: the kept copy when there is one (the kept page lists it), and
    // otherwise the network, as the page asked.
    if (r.destination === 'script' || r.destination === 'style') e.respondWith(caches.open(CACHE).then(async cache => (await cache.match(r.url, { ignoreVary: true })) || fetch(r)));
    return;
  }
  if (/^\/(api|share|cdn-cgi)\//.test(u.pathname)) return;
  if (VERSIONED.test(u.pathname)) return script(e);
  // These are files, also when one is opened in a tab by itself: it is then not taken for the page.
  if (/^\/(icons\/|app\/|manifest\.webmanifest$)/.test(u.pathname)) return serverFirst(e, cache => cache.match(r, { ignoreVary: true }), whole, (cache, res) => cache.put(r, res), () => Response.error());
  if (r.mode !== 'navigate') return;
  // A page load with shared words: the server is asked for / (its redirect to the sign-in is passed on as it comes, as
  // a page load's is); the words stay in the address of the page, which names only this site in its Referer.
  const shared = SHARED.some(n => u.searchParams.has(n));
  serverFirst(e, keptPage, res => whole(res) && isHtml(res), keepPage, noConnection, shared ? () => fetch(new URL('/', location).href, { redirect: 'manual' }) : undefined, shared ? namesSiteOnly : undefined);
});

// A click on a notification of Sleutel (web/app/features/notify.js) opens the chat it is about: in a window of Sleutel
// that is open, which comes to the front and is told which chat ({ type: 'open-chat', id }), or else in a new window
// whose address names the chat (web/app/ui/install.js opens it). Another page of this site in a window (a shared chat
// under /share/, a file opened in a tab) is not Sleutel: nothing there would open the chat.
const isApp = c => { try { const u = new URL(c.url); return u.origin === location.origin && (u.pathname === '/' || u.pathname === '/index.html'); } catch { return false; } };
self.addEventListener('notificationclick', e => {
  e.notification.close();
  const id = String((e.notification.data || {}).chat || '');
  e.waitUntil((async () => {
    const open = (await self.clients.matchAll({ type: 'window', includeUncontrolled: true })).filter(isApp);
    const win = open.find(c => c.focused) || open[0];
    if (!win) { await self.clients.openWindow(id ? '/?chat=' + encodeURIComponent(id) : '/'); return; }
    try { await win.focus(); } catch { /* the browser may refuse; the chat opens all the same */ }
    if (id) win.postMessage({ type: 'open-chat', id });
  })());
});
