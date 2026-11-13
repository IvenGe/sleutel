// Sleutel service worker: makes the app installable and lets the page open without a connection.
// The page is always fetched fresh when the network works; /api/ and other sites are never cached.
const CACHE = 'sleutel-v1';
self.addEventListener('install', e => { self.skipWaiting(); });
self.addEventListener('activate', e => { e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim())); });
self.addEventListener('fetch', e => {
  const r = e.request, u = new URL(r.url);
  if (r.method !== 'GET' || u.origin !== location.origin || u.pathname.startsWith('/api/') || u.pathname.startsWith('/share/') || u.pathname.startsWith('/cdn-cgi/')) return;
  const page = r.mode === 'navigate';
  if (!page && !/^\/(icons\/|manifest\.webmanifest$)/.test(u.pathname)) return;
  e.respondWith(fetch(r).then(res => {
    if (res.ok && res.type === 'basic') { const copy = res.clone(); caches.open(CACHE).then(c => c.put(page ? '/' : r, copy)); }
    return res;
  }).catch(() => caches.match(page ? '/' : r).then(m => m || new Response('<!doctype html><meta charset="utf-8"><title>Sleutel</title><p style="font-family:system-ui;padding:40px">No connection. Try again when you are back online.</p>', { headers: { 'content-type': 'text/html; charset=utf-8' } }))));
});
