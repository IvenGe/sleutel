'use strict';
// The page as install.sh puts it on a server (bash install.sh --page, on the pretend server of lib.js), opened in a
// real browser: the scripts in their versioned folder, what the service worker keeps, and what the installed app
// shows when the server is down, answers with an error, or does not answer at all.
//   node --test test/install/page.test.js
// It needs no Docker and no internet: the libraries and the stylesheet of the fonts that the page takes from other
// sites come from a second server of this test (otherSite in lib.js), which can go down or silent like the first.
// The tests build on each other (one browser, one web root), so they run in the order written.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs'), os = require('os'), path = require('path');
const { chromium } = require('playwright');
const { world, serve, otherSite, sleep, REPO } = require('./lib');

const CACHE = 'sleutel-v1';
const LIBRARIES = 4, OUTSIDE = LIBRARIES + 1;      // what index.html takes from other sites: four libraries and the stylesheet of the fonts
let w, web, outside, browser, ctx, page, copy, nMods, v1, v2, current;
const errors = [];

// Nothing of this test may reach a real site (a CDN, a model provider), whatever the page asks for: only the two
// servers of this test, on 127.0.0.1, answer.
const shield = c => c.route(/^https?:\/\/(?!127\.0\.0\.1[:/])/, route => route.abort()).then(() => c);
// A browser of its own: no worker and nothing kept yet.
async function newContext() {
  const c = await browser.newContext();
  await c.addInitScript(() => { try { localStorage.setItem('sleutel.test', '1'); } catch {} });
  return shield(c);
}
// Installs the page of a repository (the copy of this one, when none is given); gives the version (the name of the
// folder its scripts went to).
async function install(repo = copy) {
  const r = await w.install(['--page'], { from: repo });
  assert.equal(r.code, 0, r.out);
  return /^page: version ([0-9a-f]{12}) /m.exec(r.out)[1];
}
// A new version of the page: one script of the copy of this repository changes.
async function nextVersion(note) { fs.appendFileSync(path.join(copy, 'web', 'app', 'core', 'icons.js'), `\n// ${note}\n`); await sleep(1100); current = await install(copy); return current; }
const watch = p => { p.on('pageerror', e => errors.push(String(e))); p.on('console', m => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) errors.push(m.text()); }); return p; };
const started = (p, ms = 30000) => p.waitForFunction(() => !!window.__sl && !!document.querySelector('#input'), null, { timeout: ms });
const versionOf = p => p.evaluate(() => (/\/app\/([0-9a-f]{12})\//.exec(document.querySelector('script[type=module]').src) || [])[1]);
// Opens an address of the app in a new tab; says what the tab shows: { title, text, app (the app started), libs (how
// many libraries of the other site it got), version, ms }. notApp: the test expects another page, so it does not wait long for the app.
async function visit(address = '/', { ms = 30000, wait = 'load', notApp = false } = {}) {
  const p = watch(await ctx.newPage()), t0 = Date.now(); let failed = '';
  try { await p.goto(web.url + address, { timeout: ms, waitUntil: wait }); } catch (e) { failed = e.message.split('\n')[0]; }
  let app = false; if (!failed) try { await started(p, notApp ? 2500 : 15000); app = true; } catch {}
  const took = Date.now() - t0;
  const shown = failed ? { title: '', text: '', libs: 0 } : await p.evaluate(() => ({ title: document.title, text: document.body ? document.body.innerText.slice(0, 200) : '', libs: (window.__outside || []).length }));
  const out = { ...shown, app, failed, version: app ? await versionOf(p) : '', ms: took };
  await p.close();
  return out;
}
// What the service worker keeps (asked from the tab that stays open): the page it would show, and the rest by kind.
const kept = () => page.evaluate(async name => {
  const c = await caches.open(name), keys = (await c.keys()).map(k => new URL(k.url)), r = await c.match('/'), versions = {};
  for (const u of keys) { const m = /^\/app\/([0-9a-f]{12})\//.exec(u.pathname); if (m && u.origin === location.origin) versions[m[1]] = (versions[m[1]] || 0) + 1; }
  return { type: r ? r.headers.get('content-type') : null, page: r ? (/\/app\/([0-9a-f]{12})\/main\.js/.exec(await r.text()) || [])[1] || 'not the app' : null, versions,
    other: keys.filter(u => u.origin === location.origin && !u.pathname.startsWith('/app/')).map(u => u.pathname).sort(), outside: keys.filter(u => u.origin !== location.origin).map(u => u.href).sort() };
}, CACHE);
// Waits until what the worker keeps passes the check (it keeps after answering), and gives it. what: what is waited for.
async function waitForKept(check, what) {
  for (const end = Date.now() + 30000; ;) {
    const k = await kept();
    if (check(k)) return k;
    if (Date.now() > end) assert.fail(`the worker does not keep ${what}: ${JSON.stringify(k)}`);
    await sleep(200);
  }
}
// Waits until the worker keeps the page of this version with every one of its scripts and nothing of another
// version; fromOutside: and also this many libraries and stylesheets of the other site.
const keeps = (version, fromOutside = null) => waitForKept(k => k.page === version && k.versions[version] === nMods && Object.keys(k.versions).length === 1
  && (fromOutside === null || k.outside.length === fromOutside), `version ${version} and only that`);
// Waits until the page the worker would show is the app of this version, whatever else it keeps.
const keepsPage = version => waitForKept(k => k.page === version, `the page of version ${version}`);
const hits = v => web.log.filter(p => p.startsWith(`/app/${v}/`)).length;
const online = () => { for (const site of [web, outside]) { site.fault = null; site.hangUp(); } web.slow = 0; };
// The server answers a request for the page itself; for everything else it works as always.
const forThePage = answer => (req, res) => new URL(req.url, 'http://x').pathname === '/' && (answer(req, res), true);

before(async () => {
  w = world(); fs.writeFileSync(w.conf, 'server { location /api/ { } location /app/ { } }\n');      // --page wants a server that has Sleutel
  // The page that is installed here is the one of this repository, with one change: what it takes from other sites
  // (the libraries of cdnjs, the stylesheet of Google Fonts) it takes from the other site of this test. The libraries
  // of that site are one line each, which cannot have the hash of the real file, so the copy goes without the integrity
  // of its tags (crossorigin stays: the other site allows CORS, as cdnjs does).
  outside = await otherSite();
  copy = fs.mkdtempSync(path.join(os.tmpdir(), 'sleutel-repo-'));
  fs.cpSync(REPO, copy, { recursive: true, filter: s => !/\/(\.git|node_modules|test)(\/|$)/.test(s.slice(REPO.length)) });
  const index = path.join(copy, 'index.html'), html = fs.readFileSync(index, 'utf8');
  fs.writeFileSync(index, html.replace(/https:\/\/(cdnjs\.cloudflare\.com|fonts\.googleapis\.com|fonts\.gstatic\.com)/g, outside.url).replace(/ integrity="[^"]*"/g, ''));
  assert.equal((html.match(/<script src="https:\/\/cdnjs\.cloudflare\.com\//g) || []).length, LIBRARIES, 'the libraries index.html takes from cdnjs');
  assert.equal((html.match(/<link href="https:\/\/fonts\.googleapis\.com\/[^"]+" rel="stylesheet">/g) || []).length, OUTSIDE - LIBRARIES, 'the stylesheet of the fonts');
  nMods = fs.readdirSync(path.join(REPO, 'web', 'app'), { recursive: true }).filter(f => f.endsWith('.js')).length;
  v1 = current = await install();
  web = await serve(w.site);
  browser = await chromium.launch(); ctx = await newContext();
  page = watch(await ctx.newPage());
});
after(async () => { if (browser) await browser.close(); for (const site of [web, outside]) if (site) await site.close(); if (w) w.remove(); if (copy) fs.rmSync(copy, { recursive: true, force: true }); });

/* ---------------- the scripts in their versioned folder ---------------- */

test('the installed page points at the version folder for every script, and the folder holds them all', async () => {
  const html = fs.readFileSync(path.join(w.site, 'index.html'), 'utf8');
  assert.equal((html.match(new RegExp(`/app/${v1}/`, 'g')) || []).length, nMods + 1, 'every module is preloaded, and main.js is started');
  assert.doesNotMatch(html, new RegExp(`"/app/(?!${v1}/)`), 'no address without the version is left');      // (the version is hex: it can start with a letter)
  assert.equal(fs.readdirSync(path.join(w.site, 'app', v1), { recursive: true }).filter(f => f.endsWith('.js')).length, nMods);
  for (const f of ['sw.js', 'manifest.webmanifest', 'icons/icon-192.png']) assert.ok(fs.existsSync(path.join(w.site, f)), f);
});

test('installing the same scripts again keeps one folder', async () => {
  assert.equal(await install(), v1);
  assert.deepEqual(fs.readdirSync(path.join(w.site, 'app')), [v1]);
});

test('the page starts: its modules load from the version folder', async () => {
  await page.goto(web.url + '/'); await started(page);
  assert.equal(hits(v1), nMods);
});

test('the service worker takes the page over and keeps every script of this version', async () => {
  await page.evaluate(() => navigator.serviceWorker.register('/sw.js').then(() => navigator.serviceWorker.ready));
  await page.reload(); await started(page);
  assert.ok(await page.evaluate(() => !!navigator.serviceWorker.controller));
  const k = await keeps(v1);
  assert.equal(k.type, 'text/html; charset=utf-8');
  assert.deepEqual(k.versions, { [v1]: nMods });
});

test('a later visit asks the server for the page but for none of its scripts', async () => {
  web.log.length = 0;
  await page.reload(); await started(page);
  assert.ok(web.log.includes('/'));
  assert.equal(hits(v1), 0);
});

test('with the server gone the app still opens, at every address of the app', async () => {
  web.fault = 'down';
  for (const address of ['/', '/some/other/path', '/?new=1']) {
    const tab = await visit(address);
    assert.ok(tab.app, `${address}: ${JSON.stringify(tab)}`);
    assert.equal(tab.title, 'Sleutel'); assert.equal(tab.version, v1);
  }
  online();
});

test('a changed script gives a new version folder, and a tab of the old version keeps finding its scripts', async () => {
  v2 = await nextVersion('changed for the test');
  assert.notEqual(v2, v1);
  assert.deepEqual(fs.readdirSync(path.join(w.site, 'app')).sort(), [v1, v2].sort());
  assert.equal(await page.evaluate(async v => (await fetch(`/app/${v}/core/icons.js`)).status, v1), 200);
});

test('the next visit gets the new page and its scripts, and the worker then keeps only that version', async () => {
  web.log.length = 0;
  const tab = await visit('/');
  assert.ok(tab.app); assert.equal(tab.version, v2);
  assert.equal(hits(v2), nMods, 'every script of the new version was fetched once');
  const k = await keeps(v2);
  assert.deepEqual(k.versions, { [v2]: nMods }, 'the scripts of the version before are gone from the cache');
  assert.ok(k.other.every(p => p === '/' || p.startsWith('/icons/') || p === '/manifest.webmanifest'), k.other.join(' '));
});

test('after five versions the folders of the newest three are left, and no half-copied one', async () => {
  const versions = [v1, v2];
  for (let i = 3; i <= 5; i++) versions.push(await nextVersion(`change ${i}`));
  const left = fs.readdirSync(path.join(w.site, 'app')).sort();
  assert.deepEqual(left, versions.slice(-3).sort());
  assert.ok(!fs.existsSync(path.join(w.site, 'index.html.new')));
});

test('a page that does not load the scripts is refused, and the installed page stays', async () => {
  const old = fs.mkdtempSync(path.join(os.tmpdir(), 'sleutel-oldpage-'));
  try {
    fs.cpSync(copy, old, { recursive: true });
    fs.writeFileSync(path.join(old, 'index.html'), '<!doctype html><title>old page</title><script>/* one big script */</script>');
    const before = fs.readFileSync(path.join(w.site, 'index.html'), 'utf8');
    const r = await w.install(['--page'], { from: old });
    assert.equal(r.code, 1, r.out);
    assert.match(r.out, /The page does not load \/app\/main\.js: is .*index\.html the page of this version\? The old page was left in place\./);
    assert.equal(fs.readFileSync(path.join(w.site, 'index.html'), 'utf8'), before);
  } finally { fs.rmSync(old, { recursive: true, force: true }); }
});

/* ---------------- sw-offline-copy: the kept copy is used whenever the server is of no use ---------------- */

test('the worker keeps the newest page with all its scripts, and what the page takes from other sites', async () => {
  const tab = await visit('/');
  assert.equal(tab.version, current); assert.equal(tab.libs, LIBRARIES);
  const k = await keeps(current, OUTSIDE);
  assert.ok(k.outside.every(u => u.startsWith(outside.url + '/')), k.outside.join(' '));
});

test('a server that answers with an error (503, or the error page of what stands in front of it) shows the app', async () => {
  for (const status of [503, 502, 521]) {
    web.fault = status;
    const tab = await visit('/');
    assert.ok(tab.app, `${status}: ${JSON.stringify(tab)}`);
    assert.equal(tab.title, 'Sleutel'); assert.equal(tab.version, current);
  }
  online();
  assert.equal((await kept()).page, current, 'the error page did not take the place of the kept copy');
});

test('a network that does not answer at all shows the app after about four seconds, with its libraries', async () => {
  web.fault = 'silent'; outside.fault = 'silent';      // neither the server nor the other sites say a word
  const tab = await visit('/', { ms: 25000 });
  online();
  assert.ok(tab.app, JSON.stringify(tab));
  assert.equal(tab.version, current);
  assert.ok(tab.ms >= 3500 && tab.ms < 15000, `it took ${tab.ms} ms`);
  assert.equal(tab.libs, LIBRARIES, 'the libraries came from the kept copies');
});

test('an answer that stops half-way is no answer: the app is shown from the kept copy', async () => {
  const half = fs.readFileSync(path.join(w.site, 'index.html'), 'utf8').slice(0, 3000);
  web.fault = forThePage((req, res) => { res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }); res.write(half); });      // and then nothing more
  const tab = await visit('/', { ms: 25000 });
  online();
  assert.ok(tab.app, JSON.stringify(tab));
  assert.equal(tab.version, current);
  assert.ok(tab.ms >= 3500 && tab.ms < 15000, `it took ${tab.ms} ms`);
});

test('a slow answer still wins when it comes within those seconds', async () => {
  const next = await nextVersion('for the slow answer');
  web.slow = 1500;
  const tab = await visit('/');
  online();
  assert.equal(tab.version, next, 'the new page from the server, not the kept one');
  await keeps(next);
});

test('an answer that comes too late is kept with its scripts, and shown the next time', async () => {
  const before = current, next = await nextVersion('for the late answer');
  web.slow = 7000;
  const tab = await visit('/', { ms: 25000 });
  assert.ok(tab.app, JSON.stringify(tab));
  assert.equal(tab.version, before, 'the kept copy was shown instead of waiting');
  const k = await keeps(next);
  assert.deepEqual(k.versions, { [next]: nMods });
  web.fault = 'down';
  const offline = await visit('/');
  online();
  assert.ok(offline.app, JSON.stringify(offline)); assert.equal(offline.version, next);
});

test('a new page whose scripts cannot all be fetched does not take the place of the copy that works', async () => {
  const good = current, broken = await nextVersion('for the broken deploy');
  web.fault = (req, res) => { if (req.url !== `/app/${broken}/ui/toast.js`) return false; res.writeHead(503); res.end('no'); return true; };
  const tab = await visit('/', { wait: 'commit', notApp: true });      // the server gives the new page, and that page cannot start
  assert.ok(!tab.app, JSON.stringify(tab));
  await sleep(1500);
  assert.equal((await kept()).page, good, 'the worker still keeps the last page that was whole');
  web.fault = 'down';
  const offline = await visit('/');
  online();
  assert.ok(offline.app, JSON.stringify(offline)); assert.equal(offline.version, good);
  const mended = await visit('/');      // the server is whole again
  assert.equal(mended.version, broken);
  await keeps(broken);
});

test('an icon that was opened in a tab does not become the page that is kept', async () => {
  const tab = await visit('/icons/icon-192.png', { notApp: true });
  assert.ok(!tab.app);
  await sleep(500);
  const k = await kept();
  assert.equal(k.type, 'text/html; charset=utf-8'); assert.equal(k.page, current);
  web.fault = 'down';
  const offline = await visit('/');
  online();
  assert.ok(offline.app, JSON.stringify(offline));
});

test('the way to the sign-in passes: a redirect and a refusal are shown as they come, and are not kept', async () => {
  // A guard of the cure: the worker of before passed these answers on as well, and this one must go on doing that
  // now that it shows the kept copy when the server fails. It starts from a server that works and a kept app of its
  // own, so that what an earlier test left behind (an icon kept as the page, a fault of the server) plays no part.
  online();
  const start = await visit('/');
  assert.equal(start.version, current, JSON.stringify(start));
  await keepsPage(current);
  web.fault = (req, res) => {
    if (req.url === '/') { res.writeHead(302, { location: '/cdn-cgi/access/login' }); res.end(); return true; }
    if (req.url === '/cdn-cgi/access/login') { res.writeHead(200, { 'content-type': 'text/html' }); res.end('<title>Sign in</title><p>Sign in to go on.</p>'); return true; }
    return false;
  };
  const redirected = await visit('/', { notApp: true });
  assert.equal(redirected.title, 'Sign in'); assert.ok(!redirected.app);
  for (const status of [403, 404]) { web.fault = status; const tab = await visit('/', { notApp: true }); assert.equal(tab.title, String(status)); assert.ok(!tab.app); }
  online();
  assert.equal((await kept()).page, current);
});

test('a page of the site that is not the app is shown, and is not kept as the app', async () => {
  web.fault = (req, res) => { if (req.url !== '/maintenance') return false; res.writeHead(200, { 'content-type': 'text/html' }); res.end('<title>Maintenance</title><p>Back soon.</p>'); return true; };
  const tab = await visit('/maintenance', { notApp: true });
  assert.equal(tab.title, 'Maintenance');
  await sleep(500); online();
  assert.equal((await kept()).page, current);
});

test('a script address that answers with a page is not kept as a script', async () => {
  // What a vhost without the /app/ route says for a script it does not have: the page, with status 200.
  web.fault = (req, res) => { if (!req.url.endsWith('/lost.js')) return false; res.writeHead(200, { 'content-type': 'text/html' }); res.end('<title>the page, not a script</title>'); return true; };
  const before = (await kept()).versions[current];
  assert.equal(await page.evaluate(v => fetch(`/app/${v}/lost.js`).then(r => r.status), current), 200);
  await sleep(500); online();
  assert.equal(await page.evaluate(async ([name, v]) => !!(await (await caches.open(name)).match(`/app/${v}/lost.js`)), [CACHE, current]), false, 'the page was kept as that script');
  assert.equal((await kept()).versions[current], before);
});

test('the libraries of other sites are kept with the page: they are there when those sites are not', async () => {
  outside.fault = 'down';      // the server works, the other sites do not
  const half = await visit('/');
  assert.ok(half.app, JSON.stringify(half)); assert.equal(half.libs, LIBRARIES);
  web.fault = 'down';
  const offline = await visit('/');
  online();
  assert.ok(offline.app, JSON.stringify(offline)); assert.equal(offline.libs, LIBRARIES);
});

test('one visit is enough: the page is kept when the worker is installed, and the app then opens without the server', async () => {
  const fresh = await newContext(), tab = watch(await fresh.newPage());
  try {
    await tab.goto(web.url + '/'); await started(tab);      // the first visit of this browser: there is no worker yet
    await tab.evaluate(() => navigator.serviceWorker.register('/sw.js').then(() => navigator.serviceWorker.ready));
    web.fault = 'down'; outside.fault = 'down';
    await tab.reload();
    const app = await started(tab, 8000).then(() => true, () => false);
    assert.ok(app, await tab.evaluate(() => document.body.innerText.slice(0, 100)));
    assert.equal(await versionOf(tab), current);
    assert.equal(await tab.evaluate(() => (window.__outside || []).length), LIBRARIES);
  } finally { online(); await fresh.close(); }
});

test('a library the page no longer lists is no longer kept', async () => {
  const index = path.join(copy, 'index.html'), html = fs.readFileSync(index, 'utf8'), without = html.replace(/<script src="[^"]+\/jszip\.min\.js"[^>]*><\/script>\n?/, '');
  assert.notEqual(without, html);
  fs.writeFileSync(index, without);
  const next = await nextVersion('for the page with one library less');
  const tab = await visit('/');
  assert.equal(tab.version, next); assert.equal(tab.libs, LIBRARIES - 1);
  const k = await keeps(next, OUTSIDE - 1);
  assert.ok(!k.outside.some(u => /jszip/.test(u)), k.outside.join(' '));
});

test('without a kept copy there is nothing to fall back on: the error is shown, or that there is no connection', async () => {
  const fresh = await shield(await browser.newContext()), first = await fresh.newPage();
  try {
    // The worker is installed while the server cannot give the page, so it has nothing to keep.
    web.fault = (req, res) => { if (req.url === '/sw.js') return false; const blank = req.url === '/blank'; res.writeHead(blank ? 200 : 503, { 'content-type': 'text/html' }); res.end(blank ? '<title>blank</title>' : '<title>503</title>'); return true; };
    await first.goto(web.url + '/blank');
    await first.evaluate(() => navigator.serviceWorker.register('/sw.js').then(() => navigator.serviceWorker.ready));
    await first.waitForFunction(() => !!navigator.serviceWorker.controller, null, { timeout: 15000 });
    web.fault = 503;
    await first.goto(web.url + '/');
    assert.equal(await first.title(), '503');
    web.fault = 'down';
    await first.goto(web.url + '/');
    assert.match(await first.evaluate(() => document.body.innerText), /No connection\. Try again when you are back online\./);
  } finally { online(); await fresh.close(); }
});

test('what a worker of before kept as the page (an icon, a sign-in page) goes when this worker takes over', async () => {
  const fresh = await shield(await browser.newContext()), tab = await fresh.newPage(), file = path.join(w.site, 'sw.js'), text = fs.readFileSync(file, 'utf8');
  try {
    await tab.goto(web.url + '/');
    await tab.evaluate(() => navigator.serviceWorker.register('/sw.js').then(() => navigator.serviceWorker.ready));
    await tab.waitForFunction(() => !!navigator.serviceWorker.controller, null, { timeout: 15000 });
    for (const [type, body] of [['image/png', 'an icon'], ['text/html', '<title>Sign in</title>']]) {
      await tab.evaluate(async ([name, type, body]) => { await (await caches.open(name)).put('/', new Response(body, { headers: { 'content-type': type } })); }, [CACHE, type, body]);
      fs.writeFileSync(file, `${text}\n// a newer worker, after ${type}\n`);
      web.fault = 503;      // the newer worker cannot fetch the page itself now (sw.js still comes), so what is kept is what was there
      // The browser finds the newer worker; the test goes on when that one has finished taking over.
      await tab.evaluate(async () => { const reg = await navigator.serviceWorker.getRegistration(), before = reg.active; await reg.update(); while (reg.active === before || reg.active.state !== 'activated') await new Promise(r => setTimeout(r, 50)); });
      assert.equal(await tab.evaluate(async name => !!(await (await caches.open(name)).match('/')), CACHE), false, `${type} was kept as the page`);
    }
  } finally { online(); fs.writeFileSync(file, text); await fresh.close(); }
});

/* ---------------- a click on a notification (web/sw.js) ---------------- */

// A notification of Sleutel (web/app/features/notify.js) names its chat. A click on it brings the window of Sleutel
// that is open to the front and has it open that chat; with no window of Sleutel open, a new one opens at
// /?chat=<id>, and the app opens that chat when it starts (web/app/ui/install.js). The click is played inside the
// worker, as the browser hands it over. Without a real click the browser lets a worker neither bring a window to the
// front nor open one, so the test notes what the worker asked for.
test('a notification click focuses Sleutel and opens the chat', async () => {
  const fresh = await newContext(), tab = watch(await fresh.newPage()), id = 'from-a-notification';
  try {
    await tab.goto(web.url + '/'); await started(tab);
    await tab.evaluate(() => navigator.serviceWorker.register('/sw.js').then(() => navigator.serviceWorker.ready));
    await tab.waitForFunction(() => !!navigator.serviceWorker.controller, null, { timeout: 15000 });
    await tab.evaluate(id => {                // two chats, of which the other one is open
      const sl = window.__sl, at = Date.now();
      for (const [c, title] of [[id, 'The chat of the notification'], ['open-now', 'Another chat']]) sl.chats.push({ id: c, title, pinned: false, createdAt: at, updatedAt: at, titled: true, messages: [] });
      sl.saveChats(); sl.renderAll(); sl.openChat('open-now');
    }, id);
    const worker = fresh.serviceWorkers().find(x => x.url().endsWith('/sw.js')) || await fresh.waitForEvent('serviceworker', { timeout: 15000 });
    // A click on the notification of chat id; alone: as if no window of Sleutel were open. Gives what the worker asked for.
    const click = alone => worker.evaluate(async ([id, alone]) => {
      const asked = [], focus = WindowClient.prototype.focus, { matchAll, openWindow } = Clients.prototype;
      WindowClient.prototype.focus = function () { asked.push('focus'); return focus.call(this).catch(() => this); };
      Clients.prototype.openWindow = async url => { asked.push('open ' + url); return null; };
      if (alone) Clients.prototype.matchAll = async () => [];
      let work = null;
      try {
        self.dispatchEvent(Object.assign(new Event('notificationclick'), { notification: { data: { chat: id }, close() {} }, waitUntil: p => { work = p; } }));
        await work;
      } finally { Object.assign(Clients.prototype, { matchAll, openWindow }); WindowClient.prototype.focus = focus; }
      return asked;
    }, [id, alone]);
    assert.deepEqual(await click(false), ['focus']);
    await tab.waitForFunction(id => !!window.__sl.current() && window.__sl.current().id === id, id, { timeout: 5000 });
    assert.equal(fresh.pages().length, 1, 'no other window was opened');
    assert.deepEqual(await click(true), ['open /?chat=' + id]);
    await tab.evaluate(() => window.__sl.openChat('open-now'));
    await tab.goto(web.url + '/?chat=' + id); await started(tab);
    await tab.waitForFunction(id => !!window.__sl.current() && window.__sl.current().id === id && location.search === '', id, { timeout: 5000 });
  } finally { await fresh.close(); }
});

test('the page logged no errors during all of this', () => { assert.deepEqual(errors.filter(e => !/toast\.js|Failed to fetch dynamically imported module|503/.test(e)), []); });
