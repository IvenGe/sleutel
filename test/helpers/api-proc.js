'use strict';
// A Sleutel API as a process of its own, for the tests of sync: started on a data folder of the test's choosing,
// signed in as one person (DEV_EMAIL), and stopped and started again on the same folder when a test wants a restart.
//
//   const api = await startApi({ dir });                 // this checkout's api/server.js
//   const api = await startApi({ server: '/tmp/x/api/server.js', dir });   // another version (old-server.js)
//   const r = await call(api, 'POST', '/api/batch', { put: [chat] });      // { status, json, text, headers }
//   await api.restart();                                 // the same folder, a new process
//   const peak = await peakDuring(api, () => call(...)); // the most memory the process held meanwhile
//
// No model service on the internet is ever asked: the addresses of the services point at a closed port unless the
// test gives its own pretend models, and no key of the site is set unless the test sets a pretend one.
const { spawn } = require('child_process');
const fs = require('fs'), path = require('path'), net = require('net'), os = require('os');

const ROOT = path.join(__dirname, '..', '..');
const SERVER = path.join(ROOT, 'api', 'server.js');
const EMAIL = 'me@example.com';
// The settings a test does not give are blank, whatever the shell that runs the tests has. Port 9 on this machine
// is closed: a request to a model service fails at once instead of going out.
const BLANK = { TZ: 'UTC', NO_SCHEDULER: '1', DEV_EMAIL: EMAIL, CF_TEAM_DOMAIN: '', CF_ACCESS_AUD: '', ALLOWED_EMAILS: '', RUNNER_URL: '', RUNNER_TOKEN: '', MAX_BODY_MB: '', SITE_ANTHROPIC_KEY: '', SITE_ANTHROPIC_PER_MINUTE: '',
  BASE_ANTHROPIC: 'http://127.0.0.1:9/anthropic/v1', BASE_OPENAI: 'http://127.0.0.1:9/openai/v1', BASE_DEEPSEEK: 'http://127.0.0.1:9/deepseek',
  SYNC_V2: '', SYNC_OLD: '', MAX_CHAT_MB: '', PAGE_MB: '', TRASH_DAYS: '', TRASH_MAX_MB: '', PROPOSALS_MAX_MB: '',
  FILES_MAX_MB: '', FILES_PART_MB: '', FILES_QUOTA_MB: '', FILES_MIN_FREE_MB: '', FILES_GRACE_DAYS: '',
  SITE_ANTHROPIC_LIMIT: '', SITE_ANTHROPIC_LIMITS_FILE: '', OWNER_EMAIL: '', BACKUP_DIR: '', BACKUP_KEEP: '', BACKUP_HOUR: '' };

// Loaded into an API before the server when the test sets its clock: that process reads the time from a file.
const CLOCK = `'use strict';
const fs = require('fs'), Real = Date, file = process.env.SLEUTEL_TEST_CLOCK;
const now = () => { try { const t = +fs.readFileSync(file, 'utf8'); if (t) return t; } catch {} return Real.now(); };
globalThis.Date = class extends Real { constructor(...a) { if (a.length) super(...a); else super(now()); } static now() { return now(); } };
`;

const sleep = ms => new Promise(r => setTimeout(r, ms));
const freePort = () => new Promise((resolve, reject) => { const s = net.createServer(); s.on('error', reject); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => resolve(p)); }); });
const ownerOf = (email = EMAIL) => require('crypto').createHash('sha256').update(email.toLowerCase()).digest('hex').slice(0, 32);

// A clock in a file: set(when) makes every API started with this clock read that moment, until it is set again.
function makeClock(dir) {
  const file = path.join(dir, 'clock-now'), script = path.join(dir, 'clock.js');
  fs.writeFileSync(script, CLOCK);
  const set = when => { const t = typeof when === 'number' ? when : Date.parse(when); fs.writeFileSync(file + '.new', String(t)); fs.renameSync(file + '.new', file); return t; };
  return { file, script, set };
}

// Starts an API. dir: its data folder (made when missing). env: more settings. clock: from makeClock().
async function startApi({ server = SERVER, dir, env = {}, clock, cwd } = {}) {
  if (!dir) dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sleutel-data-'));
  fs.mkdirSync(dir, { recursive: true });
  const app = { dir, server, env, clock, log: [], email: (env.DEV_EMAIL || EMAIL).toLowerCase(), boots: 0 };
  app.user = path.join(dir, 'users', ownerOf(app.email));
  app.start = async () => {
    for (let tries = 1; ; tries++) {
      const port = await freePort(), args = clock ? ['--require', clock.script, server] : [server];
      const child = spawn(process.execPath, args, { cwd: cwd || path.dirname(server), stdio: ['ignore', 'pipe', 'pipe'],
        env: { ...process.env, ...BLANK, ...env, ...(clock ? { SLEUTEL_TEST_CLOCK: clock.file } : {}), PORT: String(port), DATA_DIR: dir } });
      child.stdout.on('data', d => app.log.push(String(d))); child.stderr.on('data', d => app.log.push(String(d)));
      const gone = new Promise(done => child.on('exit', done));
      Object.assign(app, { port, url: 'http://127.0.0.1:' + port, child, pid: child.pid, gone });
      let state = false;
      for (const end = Date.now() + 20000; !state && Date.now() < end;) {
        if (child.exitCode !== null || child.signalCode) { state = 'gone'; break; }
        state = await fetch(app.url + '/api/health', { signal: AbortSignal.timeout(2000) }).then(r => r.ok && 'up', () => false);
        if (!state) await sleep(20);
      }
      if (state === 'up') { app.boots++; return app; }
      child.kill(); await gone;
      if (tries === 3) throw new Error('the API did not start:\n' + app.log.join(''));      // a port can be taken between finding and using it
    }
  };
  app.stop = async () => { if (app.child && app.child.exitCode === null && !app.child.signalCode) { app.child.kill(); await app.gone; } };
  app.restart = async () => { await app.stop(); return app.start(); };
  return app.start();
}

// One request, as the page sends it (the two headers of a change come with a body unless plain is set).
async function call(app, method, route, body, { headers = {}, plain = false, wait = 60000 } = {}) {
  const res = await fetch(app.url + route, { method, redirect: 'manual', signal: AbortSignal.timeout(wait), body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body),
    headers: { ...(body !== undefined && !plain ? { 'content-type': 'application/json', 'x-sleutel': '1' } : {}), ...headers } });
  const text = await res.text(); let json; try { json = JSON.parse(text); } catch {}
  return { status: res.status, headers: Object.fromEntries(res.headers), text, json };
}

// The memory of a process, from /proc (Linux): rss now and hwm, the most it held since the last reset, in bytes.
function memoryOf(pid) {
  const text = fs.readFileSync(`/proc/${pid}/status`, 'utf8'), kb = name => +((new RegExp('^' + name + ':\\s+(\\d+)', 'm').exec(text) || [0, 0])[1]) * 1024;
  return { rss: kb('VmRSS'), hwm: kb('VmHWM') };
}
const canMeasure = pid => { try { memoryOf(pid); fs.writeFileSync(`/proc/${pid}/clear_refs`, '5'); return true; } catch { return false; } };
// The most memory the API held while fn ran, over what it held just before. The peak is read from the kernel
// (VmHWM, reset by writing 5 to clear_refs), and the resident size is also sampled every 5 ms in case the reset is
// not allowed.
async function peakDuring(app, fn) {
  const pid = app.pid, before = memoryOf(pid).rss;
  let reset = true; try { fs.writeFileSync(`/proc/${pid}/clear_refs`, '5'); } catch { reset = false; }
  let top = before; const t = setInterval(() => { try { top = Math.max(top, memoryOf(pid).rss); } catch {} }, 5);
  let result;
  try { result = await fn(); } finally { clearInterval(t); }
  const m = memoryOf(pid), peak = Math.max(top, reset ? m.hwm : 0);
  return { result, before, peak, grew: peak - before };
}

module.exports = { ROOT, SERVER, EMAIL, BLANK, ownerOf, makeClock, startApi, call, memoryOf, canMeasure, peakDuring, sleep };
