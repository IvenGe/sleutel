// Sleutel service worker: makes the app installable and lets the page open without a connection.
// The page is always fetched fresh when the network works; /api/ and other sites are never cached.
// The scripts of the page live under /app/<version>/ (install.sh names the folder after what is in it), so a script
// that was fetched once never changes and is answered from the cache without asking the server again.
const CACHE = 'sleutel-v1';
const VERSIONED = /^\/app\/([0-9a-f]{12})\//;
self.addEventListener('install', e => { self.skipWaiting(); });
self.addEventListener('activate', e => { e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim())); });
// Scripts of an older version are of no use once a newer one is being kept.
async function dropOtherVersions(cache, version) {
  for (const k of await cache.keys()) { const m = VERSIONED.exec(new URL(k.url).pathname); if (m && m[1] !== version) cache.delete(k); }
}
self.addEventListener('fetch', e => {
  const r = e.request, u = new URL(r.url);
  if (r.method !== 'GET' || u.origin !== location.origin || u.pathname.startsWith('/api/') || u.pathname.startsWith('/share/') || u.pathname.startsWith('/cdn-cgi/')) return;
  const page = r.mode === 'navigate', version = VERSIONED.exec(u.pathname);
  if (version) {
    e.respondWith(caches.open(CACHE).then(async c => {
      const hit = await c.match(r, { ignoreVary: true });
      if (hit) return hit;
      const res = await fetch(r);
      if (res.ok && res.type === 'basic') { c.put(r, res.clone()); dropOtherVersions(c, version[1]); }
      return res;
    }));
    return;
  }
  if (!page && !/^\/(icons\/|app\/|manifest\.webmanifest$)/.test(u.pathname)) return;
  e.respondWith(fetch(r).then(res => {
    if (res.ok && res.type === 'basic') { const copy = res.clone(); caches.open(CACHE).then(c => c.put(page ? '/' : r, copy)); }
    return res;
  }).catch(() => caches.match(page ? '/' : r).then(m => m || (page ? new Response('<!doctype html><meta charset="utf-8"><title>Sleutel</title><p style="font-family:system-ui;padding:40px">No connection. Try again when you are back online.</p>', { headers: { 'content-type': 'text/html; charset=utf-8' } }) : Response.error()))));
});
