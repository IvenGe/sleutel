'use strict';
// What the browser tests share. Every test file gets a Sleutel of its own: an API with its own data folder and
// account, and a page server with pretend models (test/mock/server.js), all on free ports.
//
//   const { stack, open, done } = require('./lib');
//   const app = await stack();              // { url, model, stop }; model.requests and model.script(fn): see the mock
//   const ui = await open(app);             // a browser tab on the page, signed in and in sync with the server
//   await ui.say('say: hello');             // types a message and sends it
//   const text = await ui.reply(/hello/);   // waits until the answer has ended; gives its text
//   await ui.use('openai', 'gpt-6-sol');    // the next messages go to another service (see the mock for the list)
//   await ui.close(); await app.stop(); await done();
//
// A second open(app) is a second device of the same person. Tests that need the sandbox computer get it when
// SLEUTEL_RUNNER_URL and SLEUTEL_RUNNER_TOKEN point at a running sandbox runner. With SLEUTEL_NO_CDN=1 the script
// libraries of the CDN are not loaded at all (a machine without a connection): the page goes on without them.
const { spawn } = require('child_process');
const fs = require('fs'), os = require('os'), path = require('path'), net = require('net'), http = require('http'), https = require('https'), tls = require('tls');
const { chromium } = require('playwright');
const mock = require('../mock/server');

const ROOT = path.join(__dirname, '..', '..');
const sleep = ms => new Promise(r => setTimeout(r, ms));
const freePort = () => new Promise((resolve, reject) => { const s = net.createServer(); s.on('error', reject); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => resolve(p)); }); });
const get = (port, route) => new Promise(resolve => { http.get({ host: '127.0.0.1', port, path: route }, r => { r.resume(); resolve(r.statusCode); }).on('error', () => resolve(0)); });
const whoAt = port => new Promise(resolve => { http.get({ host: '127.0.0.1', port, path: '/api/me' }, r => { let b = ''; r.on('data', d => { b += d; }); r.on('end', () => { try { resolve(String(JSON.parse(b).email || '').toLowerCase()); } catch { resolve(''); } }); }).on('error', () => resolve('')); });
const post = (port, route, body) => new Promise(resolve => { const r = http.request({ host: '127.0.0.1', port, path: route, method: 'POST', headers: { 'content-type': 'application/json', 'x-sleutel': '1' } }, x => { x.resume(); x.on('end', () => resolve(x.statusCode)); }); r.on('error', () => resolve(0)); r.end(JSON.stringify(body)); });

// Two free ports: the kernel can give the one just closed again, and another test file can take one in between, which
// stack() then tries again with new ones.
async function twoPorts() { const a = await freePort(); let b = await freePort(); while (b === a) b = await freePort(); return [a, b]; }

// A clock for the API that test files move forward (stack({ clock })): the real time and a shift that the file holds,
// which only grows. Unlike a clock that is set (test/helpers/api-proc.js makeClock), it keeps going, so that sync,
// nonces and long polls work as they do on a server. clock.ahead(ms) moves it.
const AHEAD = `'use strict';
const fs = require('fs'), Real = Date, file = process.env.SLEUTEL_TEST_CLOCK;
const now = () => { let s = 0; try { s = +fs.readFileSync(file, 'utf8') || 0; } catch {} return Real.now() + s; };
globalThis.Date = class extends Real { constructor(...a) { if (a.length) super(...a); else super(now()); } static now() { return now(); } };
`;
function aheadClock(dir) {
  const file = path.join(dir, 'ahead'), script = path.join(dir, 'ahead.js');
  fs.writeFileSync(script, AHEAD);
  let shift = 0;
  return { file, script, ahead(ms) { shift += ms; fs.writeFileSync(file + '.new', String(shift)); fs.renameSync(file + '.new', file); } };
}

// A Sleutel for one test file. repo: where the page and the API come from (default: this repository). env: more
// settings for the API. Scheduled tasks, which the API runs itself, go to the pretend models too. clientVersion: the
// release of the Sleutel client the server and its page name (test/mock/server.js; app.model.clientVersion(v) changes
// it later, for the page from its next load), none when it is not given, as the repository says. clock: a clock of
// test/helpers/api-proc.js makeClock, which the API then reads its time from (a test moves it with clock.set). owner:
// true makes the file's own account the owner of the site (OWNER_EMAIL, api/lib/owner.js); without it there is none,
// whatever OWNER_EMAIL the shell that runs the tests has.
async function stack(opts = {}) {
  for (let tries = 1; ; tries++) {
    try { return await stackOnce(opts); }
    catch (e) { if (e.code !== 'EADDRINUSE' || tries === 3) throw e; }
  }
}
async function stackOnce({ repo = ROOT, env = {}, clientVersion = null, clock = null, owner = false } = {}) {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sleutel-ui-')), [apiPort, webPort] = await twoPorts();
  const email = `test-${path.basename(dataDir).slice(-6).toLowerCase()}@example.com`, web = `http://127.0.0.1:${webPort}`;
  const log = [];
  const api = spawn(process.execPath, [...(clock ? ['--require', clock.script] : []), path.join(repo, 'api', 'server.js')], { stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, PORT: String(apiPort), DATA_DIR: dataDir, DEV_EMAIL: email, RUNNER_URL: process.env.SLEUTEL_RUNNER_URL || '', RUNNER_TOKEN: process.env.SLEUTEL_RUNNER_TOKEN || '',
      BASE_ANTHROPIC: web + '/anthropic/v1', BASE_OPENAI: web + '/openai/v1', BASE_DEEPSEEK: web + '/deepseek', SITE_ANTHROPIC_KEY: 'site-key-for-tests',
      OWNER_EMAIL: owner ? email : '', ...(clock ? { SLEUTEL_TEST_CLOCK: clock.file } : {}), ...env } });
  api.stdout.on('data', d => log.push(String(d))); api.stderr.on('data', d => log.push(String(d)));
  for (let i = 0; i < 100 && await get(apiPort, '/api/health') !== 200; i++) await sleep(100);
  if (await get(apiPort, '/api/health') !== 200) { api.kill(); throw new Error('the Sleutel API did not start:\n' + log.join('')); }
  // Another test file can have taken the same port a moment before: its API answers then, and this one cannot listen
  // and stops. Only the API that knows the account of this file is its own; otherwise stack() tries again with new ports.
  if (await whoAt(apiPort) !== email) { api.kill(); await sleep(50); fs.rmSync(dataDir, { recursive: true, force: true }); throw Object.assign(new Error(`port ${apiPort} has the API of another test file`), { code: 'EADDRINUSE' }); }
  let model;
  try { model = await mock.start({ repo, apiPort, port: webPort, clientVersion }); }
  catch (e) { api.kill(); await sleep(50); fs.rmSync(dataDir, { recursive: true, force: true }); throw e; }   // no API left running to hold the test file open
  return { url: model.url, model, apiPort, dataDir, email, apiLog: log, sandbox: !!process.env.SLEUTEL_RUNNER_URL,
    async stop() {
      if (process.env.SLEUTEL_RUNNER_URL) await post(apiPort, '/api/sandbox/stop', { wipe: true });      // the sandboxes this account made, and their files
      await model.close(); api.kill(); await sleep(50); fs.rmSync(dataDir, { recursive: true, force: true });
    } };
}

// The script libraries the page loads from its CDN are kept in a folder of the temp directory after the first
// time, so that a slow or missing connection does not fail a test. A kept file is answered as the CDN answers it: with
// CORS for every site (a library with a hash is asked for with CORS, and so is a file that the page or a worker
// fetches) and the type of its file name (a worker and WebAssembly take only their own).
const CDN = path.join(os.tmpdir(), 'sleutel-ui-cdn');
const TYPES = { '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.wasm': 'application/wasm', '.json': 'application/json', '.ttf': 'font/ttf', '.woff2': 'font/woff2', '.woff': 'font/woff', '.zip': 'application/zip' };
const typeOf = url => TYPES[path.posix.extname(new URL(url).pathname).toLowerCase()] || 'application/octet-stream';
// A machine that reaches the internet only through a proxy names it in HTTPS_PROXY, and the browser's route.fetch()
// would go around it: there a file of the CDN is fetched by this process, through a tunnel of that proxy, with the
// certificate checked as always. Gives { status, body } once the whole file is in, or throws after ms.
const PROXY = process.env.HTTPS_PROXY || process.env.https_proxy || '';
class Tunnel extends https.Agent {
  createConnection(opts, done) {
    const p = new URL(PROXY), to = `${opts.host}:${opts.port || 443}`;
    http.request({ host: p.hostname, port: p.port || 80, method: 'CONNECT', path: to, headers: { host: to } })
      .once('connect', (res, socket) => { if (res.statusCode !== 200) { socket.destroy(); done(new Error(`the proxy answered ${res.statusCode} for ${to}`)); } else done(null, tls.connect({ socket, servername: opts.servername || opts.host })); })
      .once('error', done).end();
  }
}
function viaProxy(url, ms = 60000) {
  return new Promise((resolve, reject) => {
    const req = https.get(url, { agent: new Tunnel() }, res => {
      const parts = []; res.on('data', d => parts.push(d)); res.on('error', reject);
      res.on('end', () => { clearTimeout(timer); resolve({ status: res.statusCode, body: Buffer.concat(parts) }); });
    }).on('error', e => { clearTimeout(timer); reject(e); });
    const timer = setTimeout(() => req.destroy(new Error(`no answer from ${new URL(url).host} within ${ms / 1000} s`)), ms);
  });
}
async function cdn(route) {
  if (process.env.SLEUTEL_NO_CDN === '1') return route.abort().catch(() => {});
  const url = route.request().url(), file = path.join(CDN, encodeURIComponent(url));
  const keep = body => { fs.mkdirSync(CDN, { recursive: true }); const part = `${file}.${process.pid}.part`; fs.writeFileSync(part, body); fs.renameSync(part, file); };
  try {
    if (!fs.existsSync(file) && !PROXY) {
      const res = await route.fetch();
      if (res.ok()) keep(await res.body());
      return await route.fulfill({ response: res });
    }
    if (!fs.existsSync(file)) {
      const res = await viaProxy(url);
      if (res.status !== 200) return await route.fulfill({ status: res.status, body: '', headers: { 'access-control-allow-origin': '*' } });
      keep(res.body);
    }
    await route.fulfill({ body: fs.readFileSync(file), contentType: typeOf(url), headers: { 'access-control-allow-origin': '*' } });
  } catch { await route.abort().catch(() => {}); }
}

let browser = null;
// A tab on the page of app. Options: viewport ({ width, height }), and context: more options for the browser
// context (permissions, for example). The page speaks American English, as dates and numbers do on the machine of
// whoever runs the tests otherwise; a test that wants another language asks for it with context.locale. welcome: true
// lets the page show its welcome of an account without chats (ui/welcome.js); without it the welcome is put away in
// this browser before every load, for the account the browser holds then (a test may sign in as another), so that the
// tests meet the start screen as it was before the welcome.
async function open(app, { viewport = { width: 1280, height: 900 }, context = {}, welcome = false } = {}) {
  if (!browser) browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport, deviceScaleFactor: 1, locale: 'en-US', ...context });
  await ctx.route(/^https:\/\/(cdnjs\.cloudflare\.com|cdn\.jsdelivr\.net)\//, cdn);
  // OpenAI, DeepSeek, Gemini and OpenRouter are called at their own address; here those calls go to the pretend models.
  const AWAY = { 'api.openai.com': 'openai', 'api.deepseek.com': 'deepseek', 'generativelanguage.googleapis.com': 'gemini', 'openrouter.ai': 'openrouter' };
  await ctx.route(/^https:\/\/(api\.openai\.com|api\.deepseek\.com|generativelanguage\.googleapis\.com|openrouter\.ai)\//, async route => {
    const req = route.request(), u = new URL(req.url()), to = app.url + AWAY[u.hostname] + u.pathname + u.search;
    try { const res = await ctx.request.fetch(to, { method: req.method(), headers: req.headers(), data: req.postDataBuffer() || undefined }); await route.fulfill({ response: res, headers: { ...res.headers(), 'access-control-allow-origin': '*' } }); }
    catch { await route.abort().catch(() => {}); }
  });
  // Anthropic at its own address, where a key of one's own goes: those calls go to the pretend models as well, so that
  // no test ever reaches the real service. A test that wants to look at such a call catches it first with page.route.
  await ctx.route(/^https:\/\/api\.anthropic\.com\//, async route => {
    const req = route.request(), u = new URL(req.url());
    try { const res = await ctx.request.fetch(app.url + 'api.anthropic.com' + u.pathname + u.search, { method: req.method(), headers: req.headers(), data: req.postDataBuffer() || undefined }); await route.fulfill({ response: res, headers: { ...res.headers(), 'access-control-allow-origin': '*' } }); }
    catch { await route.abort().catch(() => {}); }
  });
  await ctx.addInitScript(() => { try { localStorage.setItem('sleutel.test', '1'); } catch {} });
  if (!welcome) await ctx.addInitScript(() => {
    try { localStorage.setItem('sleutel.welcome', 'hidden'); const a = localStorage.getItem('sleutel.account'); if (a) localStorage.setItem('sleutel.u.' + a + '.welcome', 'hidden'); } catch {}
  });
  const page = await ctx.newPage(), errors = [];
  page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
  page.on('pageerror', e => errors.push('PAGE ERROR ' + e.message));
  const ready = async () => {      // signed in and in sync; the first visit of a device reloads the page once
    const end = Date.now() + 30000;
    for (;;) {
      try { await page.waitForFunction(() => window.__sl && window.__sl.sync && window.__sl.sync.fresh(), null, { timeout: 3000 }); return; }
      catch (e) { if (Date.now() > end) throw new Error('the page did not get in sync with the server: ' + e.message.split('\n')[0]); }
    }
  };
  await page.goto(app.url); await ready();
  const last = () => page.evaluate(() => { const m = [...document.querySelectorAll('.msg-assistant')].pop(); return m ? m.innerText : ''; });
  const ui = {
    page, ctx, errors, ready,
    // Types a message and sends it.
    async say(text) { await page.fill('#input', text); await page.click('#send'); },
    // Waits until the last answer has ended (and matches re, when given); gives its text. The Send button is the
    // Stop button for as long as the page is busy with a reply: right after a click on Send the bubble of the new
    // reply is there without its dot, so the dot alone would let this return with the reply before it.
    async reply(re, ms = 60000) {
      await page.waitForFunction(src => { const m = [...document.querySelectorAll('.msg-assistant')].pop(), send = document.querySelector('#send');
        return !!m && !document.querySelector('#thread .live-dot') && !(send && send.getAttribute('aria-label') === 'Stop reply') && (!src || new RegExp(src[0], src[1]).test(m.innerText)); },
        re ? [re.source, re.flags] : null, { timeout: ms, polling: 100 });
      return last();
    },
    last,
    // The service and model the next messages go to: 'anthropic', 'openai', 'deepseek' or 'local' (a model server
    // on this machine). OpenAI and DeepSeek get a key, the local model its address.
    async use(provider, model) {
      await page.evaluate(async ([p, m, local]) => {
        const sl = window.__sl, S = sl.S;
        if (p === 'local') S.localUrl = local; else if (p !== 'anthropic' && !S.keys[p]) S.keys[p] = 'sk-test-' + p;
        S.provider = p; S.model = m; S.modelPicked = true; sl.saveSettings(); await sl.refreshModels();
        if (S.provider !== p || S.model !== m) throw new Error(`the page chose ${S.provider} ${S.model} instead of ${p} ${m}`);
      }, [provider, model, app.url + 'local/v1']);
    },
    // Runs fn in the page; window.__sl holds the settings (S) and a number of the page's own functions.
    sl: (fn, arg) => page.evaluate(fn, arg),
    async reload() { await page.reload(); await ready(); },
    async close() { await ctx.close(); },
  };
  return ui;
}
// Closes the browser; call it once, when a test file is done.
async function done() { if (browser) { await browser.close(); browser = null; } }

// A file of the CDN as cdn() gets it when it is not kept yet: { status, body }, or it throws after ms. For a test that
// first asks whether the CDN can be reached at all.
const fromCdn = (url, ms) => PROXY ? viaProxy(url, ms) : fetch(url, { signal: AbortSignal.timeout(ms) }).then(async r => ({ status: r.status, body: Buffer.from(await r.arrayBuffer()) }));

module.exports = { stack, open, done, sleep, post, freePort, ROOT, fromCdn, CDN, aheadClock };
