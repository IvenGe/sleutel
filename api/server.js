'use strict';
// Sleutel sync API: stores chats, projects and settings per Cloudflare Access user (e-mail).
// No dependencies. Every request must carry a valid Cloudflare Access JWT (Cf-Access-Jwt-Assertion).

const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const https = require('https');
const dns = require('dns');
const net = require('net');
const zlib = require('zlib');

const PORT = parseInt(process.env.PORT || '8787', 10);
const DATA = process.env.DATA_DIR || '/data';
const TEAM = (process.env.CF_TEAM_DOMAIN || '').replace(/\/+$/, '');          // https://dailysurvival.cloudflareaccess.com
const AUDS = (process.env.CF_ACCESS_AUD || '').split(',').map(s => s.trim()).filter(Boolean);
const ALLOWED = (process.env.ALLOWED_EMAILS || '').split(',').map(s => s.trim().toLowerCase()).filter(Boolean);
const DEV_EMAIL = (process.env.DEV_EMAIL || '').toLowerCase();               // local testing only
const RUNNER_URL = (process.env.RUNNER_URL || '').replace(/\/+$/, ''), RUNNER_TOKEN = process.env.RUNNER_TOKEN || '';
const MAX_BODY = parseInt(process.env.MAX_BODY_MB || '100', 10) * 1024 * 1024;

if (!DEV_EMAIL && (!TEAM || !AUDS.length)) {
  console.error('CF_TEAM_DOMAIN and CF_ACCESS_AUD are required (or DEV_EMAIL for local testing).');
  process.exit(1);
}
if (DEV_EMAIL) console.warn(`DEV MODE: every request is treated as ${DEV_EMAIL}. Never use this in production.`);

/* ---------------- Cloudflare Access JWT ---------------- */
let certs = { at: 0, keys: new Map() };
async function loadCerts(force) {
  if (!force && Date.now() - certs.at < 3600e3 && certs.keys.size) return certs.keys;
  const res = await fetch(`${TEAM}/cdn-cgi/access/certs`);
  if (!res.ok) throw new Error(`certs ${res.status}`);
  const j = await res.json(), keys = new Map();
  (j.keys || []).forEach(k => { try { keys.set(k.kid, crypto.createPublicKey({ key: k, format: 'jwk' })); } catch {} });
  certs = { at: Date.now(), keys };
  return keys;
}
const b64json = s => JSON.parse(Buffer.from(s, 'base64url').toString('utf8'));
async function verifyJwt(token) {
  const parts = (token || '').split('.');
  if (parts.length !== 3) throw new Error('no token');
  const head = b64json(parts[0]), body = b64json(parts[1]);
  if (head.alg !== 'RS256') throw new Error('alg');
  let key = (await loadCerts()).get(head.kid);
  if (!key) key = (await loadCerts(true)).get(head.kid);
  if (!key) throw new Error('unknown key');
  const ok = crypto.verify('RSA-SHA256', Buffer.from(parts[0] + '.' + parts[1]), key, Buffer.from(parts[2], 'base64url'));
  if (!ok) throw new Error('signature');
  const now = Math.floor(Date.now() / 1000);
  if (body.exp && now > body.exp + 30) throw new Error('expired');
  if (body.nbf && now + 30 < body.nbf) throw new Error('not yet valid');
  if (body.iss !== TEAM) throw new Error('issuer');
  const aud = Array.isArray(body.aud) ? body.aud : [body.aud];
  if (!aud.some(a => AUDS.includes(a))) throw new Error('audience');
  if (!body.email) throw new Error('no e-mail in token');
  return String(body.email).toLowerCase();
}
async function whoIs(req) {
  if (DEV_EMAIL) return DEV_EMAIL;
  const email = await verifyJwt(req.headers['cf-access-jwt-assertion']);
  if (ALLOWED.length && !ALLOWED.includes(email)) throw new Error('not allowed');
  return email;
}

/* ---------------- storage ---------------- */
let lastRev = 0;
const nextRev = () => (lastRev = Math.max(lastRev + 1, Date.now()));
const userDir = email => path.join(DATA, 'users', crypto.createHash('sha256').update(email).digest('hex').slice(0, 32));
const readJson = (f, d) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return d; } };
function writeJson(f, v) {
  fs.mkdirSync(path.dirname(f), { recursive: true, mode: 0o700 });
  const tmp = `${f}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(v), { mode: 0o600 });
  fs.renameSync(tmp, f);
}
function account(email) {
  const dir = userDir(email);
  if (!fs.existsSync(path.join(dir, 'meta.json'))) writeJson(path.join(dir, 'meta.json'), { email, createdAt: new Date().toISOString() });
  const idxFile = path.join(dir, 'index.json');
  const idx = readJson(idxFile, { chats: {}, deleted: {} });
  return {
    dir, idx,
    saveIdx: () => writeJson(idxFile, idx),
    chatFile: id => path.join(dir, 'chats', id + '.json'),
    blob: name => path.join(dir, name + '.json'),
  };
}
const ID = /^[A-Za-z0-9_-]{4,64}$/;

/* ---------------- http helpers ---------------- */
function send(res, code, obj) {
  const b = JSON.stringify(obj);
  res.writeHead(code, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' });
  res.end(b);
}
function body(req) {
  return new Promise((resolve, reject) => {
    let size = 0; const chunks = [];
    req.on('data', c => { size += c.length; if (size > MAX_BODY) { reject(Object.assign(new Error('too large'), { code: 413 })); req.destroy(); } else chunks.push(c); });
    req.on('end', () => { try { resolve(chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {}); } catch { reject(Object.assign(new Error('bad json'), { code: 400 })); } });
    req.on('error', reject);
  });
}

/* ---------------- reading web pages for the user (with protection against reaching internal addresses) ---------------- */
function privateIp(ip) {
  if (net.isIPv6(ip)) {
    const v = ip.toLowerCase();
    if (v.startsWith('::ffff:')) return privateIp(v.slice(7));
    return v === '::' || v === '::1' || /^f[cd]/.test(v) || /^fe[89ab]/.test(v) || /^ff/.test(v) || v.startsWith('64:ff9b:') || v.startsWith('2001:db8') || v.startsWith('100::');
  }
  const p = ip.split('.').map(Number);
  if (p.length !== 4 || p.some(n => !(n >= 0 && n <= 255))) return true;
  const [a, b] = p;
  return a === 0 || a === 10 || a === 127 || a >= 224 || (a === 100 && b >= 64 && b <= 127) || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) || (a === 192 && b === 0) || (a === 198 && (b === 18 || b === 19)) || (a === 192 && b === 88 && p[2] === 99);
}
// The address is checked at the moment of connecting, so a name that changes its answer (DNS rebinding) cannot slip through.
function safeLookup(host, opts, cb) {
  dns.lookup(host, { all: true }, (err, addrs) => {
    if (err) return cb(err);
    const ok = (addrs || []).filter(x => !privateIp(x.address));
    if (!ok.length || ok.length !== addrs.length) return cb(Object.assign(new Error('That address is not on the public internet.'), { code: 'EPRIVATE' }));
    if (opts && opts.all) return cb(null, ok);
    cb(null, ok[0].address, ok[0].family);
  });
}
const FETCH_MAX = 8 * 1024 * 1024;
function getOnce(u) {
  return new Promise((resolve, reject) => {
    const mod = u.protocol === 'https:' ? https : http;
    if (net.isIP(u.hostname.replace(/^\[|\]$/g, '')) && privateIp(u.hostname.replace(/^\[|\]$/g, ''))) return reject(Object.assign(new Error('That address is not on the public internet.'), { code: 'EPRIVATE' }));
    const req = mod.request(u, { method: 'GET', lookup: safeLookup, timeout: 15000, headers: {
      'user-agent': 'Mozilla/5.0 (compatible; Sleutel/1.0; +https://sleutel.schreiffaut.be)', accept: 'text/html,application/xhtml+xml,application/pdf,text/plain,application/json;q=0.9,*/*;q=0.5',
      'accept-language': 'en;q=0.9,nl;q=0.8,fr;q=0.7', 'accept-encoding': 'gzip, deflate, br' } }, res => {
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) { res.resume(); return resolve({ redirect: new URL(res.headers.location, u) }); }
      const enc = (res.headers['content-encoding'] || '').toLowerCase();
      const stream = enc === 'gzip' ? res.pipe(zlib.createGunzip()) : enc === 'deflate' ? res.pipe(zlib.createInflate()) : enc === 'br' ? res.pipe(zlib.createBrotliDecompress()) : res;
      const chunks = []; let size = 0, cut = false;
      stream.on('data', c => { size += c.length; if (size > FETCH_MAX) { cut = true; chunks.push(c.slice(0, Math.max(0, c.length - (size - FETCH_MAX)))); req.destroy(); stream.destroy(); finish(); } else chunks.push(c); });
      let done = false; const finish = () => { if (done) return; done = true; resolve({ status: res.statusCode, type: String(res.headers['content-type'] || ''), body: Buffer.concat(chunks), cut }); };
      stream.on('end', finish); stream.on('error', e => { if (cut) finish(); else reject(e); });
    });
    req.on('timeout', () => req.destroy(Object.assign(new Error('The page took too long to answer.'), { code: 'ETIMEDOUT' })));
    req.on('error', reject); req.end();
  });
}
async function fetchPage(raw) {
  let u; try { u = new URL(raw); } catch { throw Object.assign(new Error('That is not a web address.'), { code: 400 }); }
  for (let hop = 0; hop < 6; hop++) {
    if (!/^https?:$/.test(u.protocol)) throw Object.assign(new Error('Only http and https pages can be read.'), { code: 400 });
    if (u.username || u.password) throw Object.assign(new Error('Addresses with a password are not read.'), { code: 400 });
    const r = await getOnce(u);
    if (r.redirect) { u = r.redirect; continue; }
    const binary = !/^(text\/|application\/(json|xml|xhtml\+xml|rss\+xml|atom\+xml|javascript|ld\+json))/i.test(r.type) || /pdf/i.test(r.type);
    return { url: u.href, status: r.status, type: r.type.split(';')[0].trim(), cut: r.cut, ...(binary ? { base64: r.body.toString('base64') } : { text: decodeBody(r.body, r.type) }) };
  }
  throw Object.assign(new Error('Too many redirects.'), { code: 400 });
}
function decodeBody(buf, type) {
  let cs = (/charset=([\w-]+)/i.exec(type) || [])[1];
  if (!cs) cs = (/<meta[^>]+charset=["']?([\w-]+)/i.exec(buf.slice(0, 4096).toString('latin1')) || [])[1] || 'utf-8';
  try { return new TextDecoder(cs.toLowerCase()).decode(buf); } catch { return buf.toString('utf8'); }
}
const fetchCount = new Map();   // per user: at most 60 pages a minute
function fetchAllowed(email) { const now = Date.now(), l = (fetchCount.get(email) || []).filter(t => now - t < 60000); if (l.length >= 60) return false; l.push(now); fetchCount.set(email, l); return true; }

/* ---------------- sandbox: limits and the log ---------------- */
// Sandbox commands: at most 120 a minute per person, and a log per person of what was run on the server.
const runCount = new Map();
function runAllowed(email) { const now = Date.now(), l = (runCount.get(email) || []).filter(t => now - t < 60000); if (l.length >= 120) return false; l.push(now); runCount.set(email, l); return true; }
const auditFile = dir => path.join(dir, 'sandbox-log.jsonl');
// With encryption on, the server keeps nothing readable of a chat, so the log leaves out the commands themselves.
const lockSeen = new Map();
function locked(dir) {
  const c = lockSeen.get(dir); if (c && Date.now() - c.at < 30000) return c.lock;
  const lock = !!((readJson(path.join(dir, 'settings.json'), null) || {}).data || {}).lock;
  lockSeen.set(dir, { at: Date.now(), lock }); return lock;
}
function audit(dir, what, fwd, status, buf) {
  try {
    const e = { t: Date.now(), what };
    if (what === 'stop') Object.assign(e, { box: fwd.box, env: fwd.env, wipe: fwd.wipe || undefined });
    else {
      let j = {}; try { j = JSON.parse(buf.toString('utf8')); } catch {}
      if (j.resend || j.setup === 'running' || j.setup === 'ready') return;          // the command did not run yet
      Object.assign(e, { chat: fwd.session, env: j.env || (fwd.env && typeof fwd.env.id === 'string' ? fwd.env.id.slice(0, 40) : 'default'), box: j.box, cmd: locked(dir) ? undefined : fwd.command.slice(0, 2000) });
      if (status !== 200) e.error = String(j.error || status).slice(0, 300);
      else if (j.setup === 'failed') e.error = 'setup failed with exit code ' + j.code;
      else Object.assign(e, { exit: j.exit, ms: j.ms, timedOut: j.timedOut || undefined, blocked: j.blocked, killed: (j.disk && j.disk.killed) || undefined });
    }
    const f = auditFile(dir);
    try { if (fs.statSync(f).size > 1024 * 1024) { const l = fs.readFileSync(f, 'utf8').split('\n'); fs.writeFileSync(f, l.slice(Math.floor(l.length / 2)).join('\n'), { mode: 0o600 }); } } catch {}
    fs.appendFileSync(f, JSON.stringify(e) + '\n', { mode: 0o600 });
  } catch (err) { console.error('sandbox log', err.message); }
}
function auditRead(dir) {
  try { return fs.readFileSync(auditFile(dir), 'utf8').split('\n').filter(Boolean).slice(-300).map(l => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean).reverse(); } catch { return []; }
}

/* ---------------- scheduled tasks: run on the server, the answer is added to a chat ---------------- */
const BASES = { anthropic: process.env.BASE_ANTHROPIC || 'https://api.anthropic.com/v1', openai: process.env.BASE_OPENAI || 'https://api.openai.com/v1', deepseek: process.env.BASE_DEEPSEEK || 'https://api.deepseek.com' };
function zoned(ms, tz) {   // the wall-clock parts of an instant in a time zone
  const f = new Intl.DateTimeFormat('en-GB', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', weekday: 'short' });
  const o = {}; for (const x of f.formatToParts(new Date(ms))) o[x.type] = x.value;
  return { y: +o.year, mo: +o.month, d: +o.day, h: +o.hour % 24, mi: +o.minute, wd: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].indexOf(o.weekday) + 1 };
}
function fromZoned(y, mo, d, h, mi, tz) {   // a wall-clock time in a time zone -> instant
  let t = Date.UTC(y, mo - 1, d, h, mi);
  for (let k = 0; k < 3; k++) { const z = zoned(t, tz); const diff = Date.UTC(z.y, z.mo - 1, z.d, z.h, z.mi) - Date.UTC(y, mo - 1, d, h, mi); if (!diff) break; t -= diff; }
  return t;
}
function nextRun(task, after) {
  const tz = task.tz || 'Europe/Brussels', [h, mi] = String(task.time || '08:00').split(':').map(Number), rep = task.repeat || 'daily';
  if (rep === 'hourly') { const t = new Date(after); t.setUTCSeconds(0, 0); t.setUTCMinutes(mi || 0); while (t.getTime() <= after) t.setTime(t.getTime() + 3600e3); return t.getTime(); }
  const days = rep === 'weekdays' ? [1, 2, 3, 4, 5] : rep === 'weekend' ? [6, 7] : Array.isArray(task.days) && task.days.length ? task.days : [1, 2, 3, 4, 5, 6, 7];
  for (let k = 0; k < 9; k++) {
    const z = zoned(after + k * 86400e3, tz), t = fromZoned(z.y, z.mo, z.d, h || 0, mi || 0, tz);
    if (t > after && days.includes(zoned(t, tz).wd)) return t;
  }
  return null;
}
async function callModel(keys, prov, model, system, prompt, web) {
  const key = (keys && keys[prov]) || (prov === 'anthropic' ? process.env.SITE_ANTHROPIC_KEY : ''); if (!key) throw new Error(`No ${prov} API key saved in Sleutel.`);
  const ctl = new AbortController(), timer = setTimeout(() => ctl.abort(), 240000);
  try {
    if (prov === 'anthropic') {
      const body = { model, max_tokens: 8000, system: system || undefined, messages: [{ role: 'user', content: prompt }] };
      if (web) body.tools = [{ type: 'web_search_20250305', name: 'web_search', max_uses: 5 }];
      const r = await fetch(BASES.anthropic + '/messages', { method: 'POST', signal: ctl.signal, headers: { 'content-type': 'application/json', 'x-api-key': key, 'anthropic-version': '2023-06-01' }, body: JSON.stringify(body) });
      const j = await r.json().catch(() => ({})); if (!r.ok) throw new Error((j.error && j.error.message) || `HTTP ${r.status}`);
      const text = (j.content || []).filter(b => b.type === 'text').map(b => b.text).join('');
      const sources = []; (j.content || []).forEach(b => (b.citations || []).forEach(c => { if (c.url && !sources.some(x => x.url === c.url)) sources.push({ url: c.url, title: c.title || c.url }); }));
      return { text, usage: { in: (j.usage && j.usage.input_tokens) || 0, out: (j.usage && j.usage.output_tokens) || 0 }, sources };
    }
    if (prov === 'openai' && web) {
      const r = await fetch(BASES.openai + '/responses', { method: 'POST', signal: ctl.signal, headers: { 'content-type': 'application/json', authorization: 'Bearer ' + key }, body: JSON.stringify({ model, instructions: system || undefined, input: prompt, tools: [{ type: 'web_search' }] }) });
      const j = await r.json().catch(() => ({})); if (!r.ok) throw new Error((j.error && j.error.message) || `HTTP ${r.status}`);
      const parts = (j.output || []).filter(o => o.type === 'message').flatMap(o => o.content || []).filter(c => c.type === 'output_text');
      const sources = []; parts.forEach(c => (c.annotations || []).forEach(a => { if (a.url && !sources.some(x => x.url === a.url)) sources.push({ url: a.url, title: a.title || a.url }); }));
      return { text: parts.map(c => c.text).join(''), usage: { in: (j.usage && j.usage.input_tokens) || 0, out: (j.usage && j.usage.output_tokens) || 0 }, sources };
    }
    const base = BASES[prov]; if (!base) throw new Error('This service cannot run scheduled tasks.');
    const r = await fetch(base + '/chat/completions', { method: 'POST', signal: ctl.signal, headers: { 'content-type': 'application/json', authorization: 'Bearer ' + key }, body: JSON.stringify({ model, messages: [...(system ? [{ role: 'system', content: system }] : []), { role: 'user', content: prompt }] }) });
    const j = await r.json().catch(() => ({})); if (!r.ok) throw new Error((j.error && j.error.message) || `HTTP ${r.status}`);
    return { text: ((j.choices && j.choices[0] && j.choices[0].message && j.choices[0].message.content) || '').replace(/<think>[\s\S]*?<\/think>\s*/g, ''), usage: { in: (j.usage && j.usage.prompt_tokens) || 0, out: (j.usage && j.usage.completion_tokens) || 0 }, sources: [] };
  } finally { clearTimeout(timer); }
}
const runningTasks = new Set();
async function runTask(dir, task) {
  const tag = dir + ':' + task.id; if (runningTasks.has(tag)) return { busy: true };
  runningTasks.add(tag);
  const a = { dir, idx: readJson(path.join(dir, 'index.json'), { chats: {}, deleted: {} }) };
  let result;
  try {
    const set = (readJson(path.join(dir, 'settings.json'), null) || {}).data || {};
    if (set.lock) throw new Error('Encryption is on, so the server cannot use your API key.');
    const facts = set.memory && set.memory.on && Array.isArray(set.memory.items) && set.memory.items.length ? `# What you remember about the user\n${set.memory.items.map(x => '- ' + x.text).join('\n')}` : '';
    const now = new Date().toLocaleString('en-GB', { timeZone: task.tz || 'Europe/Brussels', dateStyle: 'full', timeStyle: 'short' });
    const system = [String(set.system || '').trim(), facts, `This is a scheduled task ("${task.title}") that runs automatically at ${now}. Nobody is waiting in the chat to answer questions: do the work completely and write the result for the user to read later.`].filter(Boolean).join('\n\n');
    result = await callModel(set.keys || {}, task.provider, task.model, system, task.prompt, task.web !== false);
  } catch (e) { result = { error: String(e.message || e).slice(0, 400) }; }
  finally { runningTasks.delete(tag); }
  // add to the chat of this task
  const at = Date.now(), chatId = task.chatId && ID.test(task.chatId) ? task.chatId : ('task' + task.id).slice(0, 60);
  const file = path.join(dir, 'chats', chatId + '.json'), old = readJson(file, null);
  const chat = old && old.data && !old.data.enc ? old.data : { id: chatId, title: task.title, pinned: false, createdAt: at, messages: [], taskId: task.id };
  if (old && old.data && old.data.enc) return { error: 'The chat is encrypted.' };
  chat.messages.push({ role: 'user', content: [{ type: 'text', text: task.prompt }], task: task.id, at });
  chat.messages.push({ role: 'assistant', content: [{ type: 'text', text: result.text || '' }], provider: task.provider, model: task.model, task: task.id, at, ...(result.usage ? { usage: result.usage } : {}), ...(result.sources && result.sources.length ? { sources: result.sources } : {}), ...(result.error ? { error: `The scheduled task could not run: ${result.error}` } : {}) });
  if (chat.messages.length > 400) chat.messages.splice(0, chat.messages.length - 400);
  chat.updatedAt = at; chat.unread = true;
  const rev = nextRev(); writeJson(file, { rev, data: chat });
  const idx = readJson(path.join(dir, 'index.json'), { chats: {}, deleted: {} }); idx.chats[chatId] = rev; delete idx.deleted[chatId]; writeJson(path.join(dir, 'index.json'), idx);
  return { chatId, ok: !result.error, error: result.error };
}
function tasksOf(dir) { return readJson(path.join(dir, 'tasks.json'), { tasks: [] }).tasks || []; }
function saveTasks(dir, tasks) { writeJson(path.join(dir, 'tasks.json'), { tasks }); }
async function tick() {
  let users = []; try { users = fs.readdirSync(path.join(DATA, 'users')); } catch { return; }
  const now = Date.now();
  for (const u of users) {
    const dir = path.join(DATA, 'users', u), tasks = tasksOf(dir); let changed = false;
    for (const t of tasks) {
      if (!t.enabled) continue;
      if (!t.nextRun) { t.nextRun = nextRun(t, now); changed = true; continue; }
      if (t.nextRun > now) continue;
      t.lastRun = now; t.nextRun = t.repeat === 'once' ? null : nextRun(t, now + 1000); if (t.repeat === 'once') t.enabled = false; changed = true;
      saveTasks(dir, tasks); changed = false;
      runTask(dir, t).then(r => { const l = tasksOf(dir), x = l.find(y => y.id === t.id); if (x) { x.lastResult = r.error ? 'error: ' + r.error : 'ok'; x.chatId = x.chatId || r.chatId; saveTasks(dir, l); } }).catch(e => console.error('task', e));
    }
    if (changed) saveTasks(dir, tasks);
  }
}
if (!process.env.NO_SCHEDULER) setInterval(() => tick().catch(e => console.error(e)), 30000);

/* ---------------- shared chats: a read-only copy anyone with the link can open ---------------- */
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
function inline(t) {
  return esc(t).replace(/`([^`]+)`/g, '<code>$1</code>').replace(/\*\*([^*]+)\*\*/g, '<b>$1</b>').replace(/(^|[^*])\*([^*\s][^*]*)\*/g, '$1<i>$2</i>')
    .replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, '<a href="$2" rel="noopener noreferrer nofollow" target="_blank">$1</a>');
}
function mdHtml(md) {
  const out = [], lines = String(md || '').replace(/\r/g, '').split('\n'); let i = 0;
  while (i < lines.length) {
    const l = lines[i];
    const f = /^```(\S*)\s*(.*)$/.exec(l);
    if (f) { const buf = []; i++; while (i < lines.length && !/^```\s*$/.test(lines[i])) buf.push(lines[i++]); i++; out.push(`<div class="code">${f[2] || f[1] ? `<div class="code-h">${esc(f[2] || f[1])}</div>` : ''}<pre>${esc(buf.join('\n'))}</pre></div>`); continue; }
    const h = /^(#{1,4})\s+(.*)$/.exec(l); if (h) { out.push(`<h${h[1].length + 1}>${inline(h[2])}</h${h[1].length + 1}>`); i++; continue; }
    if (/^\s*\|.*\|\s*$/.test(l)) { const rows = []; while (i < lines.length && /^\s*\|.*\|\s*$/.test(lines[i])) rows.push(lines[i++]); const cells = r => r.trim().replace(/^\||\|$/g, '').split('|').map(c => c.trim());
      const body = rows.filter(r => !/^\s*\|[\s:|-]+\|\s*$/.test(r)); out.push('<div class="tw"><table>' + body.map((r, k) => '<tr>' + cells(r).map(c => k ? `<td>${inline(c)}</td>` : `<th>${inline(c)}</th>`).join('') + '</tr>').join('') + '</table></div>'); continue; }
    if (/^\s*([-*•]|\d+[.)])\s+/.test(l)) { const ord = /^\s*\d/.test(l), items = []; while (i < lines.length && /^\s*([-*•]|\d+[.)])\s+/.test(lines[i])) items.push(lines[i++].replace(/^\s*([-*•]|\d+[.)])\s+/, '')); out.push(`<${ord ? 'ol' : 'ul'}>${items.map(x => `<li>${inline(x)}</li>`).join('')}</${ord ? 'ol' : 'ul'}>`); continue; }
    if (/^>\s?/.test(l)) { const q = []; while (i < lines.length && /^>\s?/.test(lines[i])) q.push(lines[i++].replace(/^>\s?/, '')); out.push(`<blockquote>${inline(q.join(' '))}</blockquote>`); continue; }
    if (!l.trim()) { i++; continue; }
    const p = []; while (i < lines.length && lines[i].trim() && !/^(```|#{1,4}\s|\s*\||\s*([-*•]|\d+[.)])\s|>)/.test(lines[i])) p.push(lines[i++]); out.push(`<p>${inline(p.join('\n')).replace(/\n/g, '<br>')}</p>`);
  }
  return out.join('\n');
}
function sharePage(sh) {
  const msgs = (sh.chat.messages || []).map(m => m.role === 'user'
    ? `<div class="u">${(m.files || []).map(f => `<span class="file">${esc(f)}</span>`).join('')}<div class="bubble">${esc(m.text).replace(/\n/g, '<br>')}</div></div>`
    : `<div class="a">${mdHtml(m.text)}${m.model ? `<div class="meta">${esc(m.model)}</div>` : ''}</div>`).join('\n');
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex">
<title>${esc(sh.chat.title || 'Shared chat')} · Sleutel</title><style>
:root{color-scheme:light dark;--bg:#faf9f5;--tx:#1f1e1d;--mu:#6b6a66;--ln:#e5e3dc;--sf:#f0eee6;--ac:#c96442}
@media (prefers-color-scheme:dark){:root{--bg:#262624;--tx:#ece9e1;--mu:#a3a097;--ln:#3b3a37;--sf:#30302e;--ac:#d97757}}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--tx);font:16px/1.65 ui-serif,Georgia,serif}
header{border-bottom:1px solid var(--ln);padding:14px 18px;font:600 15px system-ui,sans-serif;display:flex;gap:10px;align-items:center}header span{color:var(--mu);font-weight:400;font-size:13px;margin-left:auto}
main{max-width:46rem;margin:0 auto;padding:24px 16px 80px}.u{display:flex;flex-direction:column;align-items:flex-end;gap:6px;margin:26px 0}
.bubble{background:var(--sf);border-radius:16px;padding:10px 15px;max-width:85%;font:15.5px/1.55 system-ui,sans-serif;white-space:normal;overflow-wrap:anywhere}
.file{font:12.5px system-ui,sans-serif;color:var(--mu);border:1px solid var(--ln);border-radius:8px;padding:3px 8px}
.a{margin:18px 0;overflow-wrap:anywhere}.meta{font:12px system-ui,sans-serif;color:var(--mu);margin-top:6px}
.code{border:1px solid var(--ln);border-radius:10px;overflow:hidden;margin:12px 0}.code-h{font:12px ui-monospace,monospace;color:var(--mu);padding:6px 12px;border-bottom:1px solid var(--ln)}
pre{margin:0;padding:12px;overflow:auto;font:13px/1.5 ui-monospace,Menlo,monospace}code{font:.88em ui-monospace,monospace;background:var(--sf);padding:1px 4px;border-radius:4px}
.tw{overflow:auto}table{border-collapse:collapse;font:14px system-ui,sans-serif;margin:10px 0}td,th{border:1px solid var(--ln);padding:6px 10px;text-align:left}
a{color:var(--ac)}blockquote{border-left:3px solid var(--ln);margin:10px 0;padding-left:12px;color:var(--mu)}footer{color:var(--mu);font:13px system-ui,sans-serif;text-align:center;padding:20px}
</style></head><body><header>${esc(sh.chat.title || 'Shared chat')}<span>Shared with Sleutel · ${esc(new Date(sh.at).toLocaleDateString('en-GB', { dateStyle: 'long' }))}</span></header>
<main>${msgs}</main><footer>A read-only copy of a chat with AI. Answers can contain mistakes.</footer></body></html>`;
}
const SHARE_ID = /^[A-Za-z0-9_-]{16,32}$/;
function servePublic(req, res, url) {
  const m = /^\/share\/([A-Za-z0-9_-]+)\/?$/.exec(url.pathname);
  const sh = m && SHARE_ID.test(m[1]) ? readJson(path.join(DATA, 'shares', m[1] + '.json'), null) : null;
  const head = { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer', 'x-frame-options': 'DENY',
    'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'; img-src data:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'" };
  if (!sh) { res.writeHead(404, head); return res.end('<!doctype html><meta charset="utf-8"><title>Not found</title><p style="font-family:system-ui;padding:40px">This shared chat does not exist (anymore).</p>'); }
  res.writeHead(200, head); res.end(sharePage(sh));
}

/* ---------------- routes ---------------- */
async function handle(req, res) {
  const url = new URL(req.url, 'http://x');
  const p = url.pathname.replace(/^\/api/, '') || '/';
  if (p === '/health') return send(res, 200, { ok: true });
  if (req.method === 'GET' && url.pathname.startsWith('/share/')) return servePublic(req, res, url);   // public: no sign-in

  let email;
  try { email = await whoIs(req); }
  catch (e) { return send(res, 401, { error: 'Not signed in through Cloudflare Access', detail: e.message }); }

  // Changes need a custom header and JSON, so other websites can't trigger them from a visitor's browser.
  if (req.method !== 'GET' && (req.headers['x-sleutel'] !== '1' || !/^application\/json/.test(req.headers['content-type'] || '')))
    return send(res, 403, { error: 'Missing X-Sleutel header' });

  const a = account(email);

  if (req.method === 'GET' && p === '/me') return send(res, 200, { email });

  if (req.method === 'GET' && p === '/sync') {
    const since = Math.max(0, parseInt(url.searchParams.get('since') || '0', 10) || 0);
    const out = { now: Math.max(lastRev, Date.now()), chats: [], deleted: [] };
    for (const name of ['settings', 'projects']) {
      const b = readJson(a.blob(name), null);
      if (b && b.rev > since) out[name] = b;
    }
    for (const [id, rev] of Object.entries(a.idx.chats)) if (rev > since) { const c = readJson(a.chatFile(id), null); if (c) out.chats.push(c); }
    for (const [id, rev] of Object.entries(a.idx.deleted)) if (rev > since) out.deleted.push(id);
    return send(res, 200, out);
  }

  if (req.method === 'PUT' && (p === '/settings' || p === '/projects')) {
    const b = await body(req);
    if (b.data === undefined) return send(res, 400, { error: 'data missing' });
    const rec = { rev: nextRev(), data: b.data };
    writeJson(a.blob(p.slice(1)), rec);
    return send(res, 200, { rev: rec.rev });
  }

  if (req.method === 'POST' && p === '/batch') {
    const b = await body(req), revs = {};
    for (const c of Array.isArray(b.put) ? b.put : []) {
      if (!c || !ID.test(c.id || '')) continue;
      const rev = nextRev();
      writeJson(a.chatFile(c.id), { rev, data: c });
      a.idx.chats[c.id] = rev; delete a.idx.deleted[c.id]; revs[c.id] = rev;
    }
    for (const id of Array.isArray(b.del) ? b.del : []) {
      if (!ID.test(id || '')) continue;
      try { fs.unlinkSync(a.chatFile(id)); } catch {}
      const rev = nextRev();
      delete a.idx.chats[id]; a.idx.deleted[id] = rev; revs[id] = rev;
    }
    a.saveIdx();
    return send(res, 200, { revs, now: lastRev });
  }

  // Knowledge files of projects: one record per file (sealed by the browser when encryption is on).
  if (p === '/kb' && req.method === 'GET') {
    const dir = path.join(a.dir, 'kb'), out = [];
    try { for (const f of fs.readdirSync(dir)) if (f.endsWith('.json')) { const r = readJson(path.join(dir, f), null); if (r) out.push({ id: f.slice(0, -5), rev: r.rev, size: r.size || 0 }); } } catch {}
    return send(res, 200, { docs: out });
  }
  const kb = /^\/kb\/([A-Za-z0-9_-]{4,64})$/.exec(p);
  if (kb) {
    const f = path.join(a.dir, 'kb', kb[1] + '.json');
    if (req.method === 'GET') { const r = readJson(f, null); return r ? send(res, 200, r) : send(res, 404, { error: 'Not found' }); }
    if (req.method === 'PUT') { const b = await body(req); if (b.data === undefined) return send(res, 400, { error: 'data missing' }); const rec = { rev: nextRev(), size: JSON.stringify(b.data).length, data: b.data }; writeJson(f, rec); return send(res, 200, { rev: rec.rev }); }
    if (req.method === 'DELETE') { try { fs.unlinkSync(f); } catch {} return send(res, 200, { ok: true }); }
  }

  if (req.method === 'POST' && p === '/fetch') {
    const b = await body(req);
    if (!fetchAllowed(email)) return send(res, 429, { error: 'Too many pages read in a minute. Wait a moment.' });
    try { return send(res, 200, await fetchPage(String(b.url || ''))); }
    catch (e) { return send(res, e.code === 400 ? 400 : 502, { error: e.code === 'EPRIVATE' ? 'That address is not on the public internet.' : e.code === 'ENOTFOUND' ? 'That website does not exist.' : e.message || 'The page could not be read.' }); }
  }

  if (p === '/tasks' && req.method === 'GET') return send(res, 200, { tasks: tasksOf(a.dir), now: Date.now() });
  if (p === '/tasks' && req.method === 'PUT') {
    const b = await body(req), old = tasksOf(a.dir);
    const list = (Array.isArray(b.tasks) ? b.tasks : []).slice(0, 30).filter(t => t && ID.test(t.id || '')).map(t => {
      const o = old.find(x => x.id === t.id) || {};
      const x = { id: t.id, title: String(t.title || 'Taak').slice(0, 80), prompt: String(t.prompt || '').slice(0, 20000), time: /^\d{1,2}:\d{2}$/.test(t.time || '') ? t.time : '08:00',
        repeat: ['daily', 'weekdays', 'weekend', 'weekly', 'hourly', 'once'].includes(t.repeat) ? t.repeat : 'daily', days: Array.isArray(t.days) ? t.days.filter(d => d >= 1 && d <= 7).slice(0, 7) : [],
        tz: typeof t.tz === 'string' && t.tz.length < 60 ? t.tz : 'Europe/Brussels', provider: ['anthropic', 'openai', 'deepseek'].includes(t.provider) ? t.provider : 'anthropic', model: String(t.model || '').slice(0, 120),
        web: t.web !== false, enabled: t.enabled !== false, chatId: ID.test(t.chatId || '') ? t.chatId : o.chatId, lastRun: o.lastRun, lastResult: o.lastResult };
      try { Intl.DateTimeFormat('en', { timeZone: x.tz }); } catch { x.tz = 'Europe/Brussels'; }
      const same = o.time === x.time && o.repeat === x.repeat && String(o.days) === String(x.days) && o.tz === x.tz && o.enabled === x.enabled;
      x.nextRun = x.enabled ? (same && o.nextRun ? o.nextRun : nextRun(x, Date.now())) : null;
      return x;
    });
    saveTasks(a.dir, list); return send(res, 200, { tasks: list });
  }
  const tr = /^\/tasks\/([A-Za-z0-9_-]{4,64})\/run$/.exec(p);
  if (tr && req.method === 'POST') {
    const t = tasksOf(a.dir).find(x => x.id === tr[1]); if (!t) return send(res, 404, { error: 'Not found' });
    // runs in the background: Cloudflare cuts requests after 100 s, a task with web search can take longer
    const started = Date.now();
    { const l = tasksOf(a.dir), x = l.find(y => y.id === t.id); if (x) { x.lastResult = 'running'; saveTasks(a.dir, l); } }
    runTask(a.dir, t).then(r => { const l = tasksOf(a.dir), x = l.find(y => y.id === t.id); if (x) { x.lastRun = started; x.lastResult = r.busy ? x.lastResult : r.error ? 'error: ' + r.error : 'ok'; x.chatId = x.chatId || r.chatId; saveTasks(a.dir, l); } }).catch(e => console.error('task', e));
    return send(res, 200, { started: true });
  }

  if (p === '/shares' && req.method === 'GET') return send(res, 200, { shares: readJson(a.blob('shares'), { list: [] }).list });
  if (p === '/share' && req.method === 'POST') {
    const b = await body(req), c = b.chat || {};
    if (!Array.isArray(c.messages) || !c.messages.length) return send(res, 400, { error: 'Nothing to share' });
    const clean = { title: String(c.title || '').slice(0, 120), messages: c.messages.slice(0, 500).map(m => ({ role: m.role === 'user' ? 'user' : 'assistant', text: String(m.text || '').slice(0, 200000), files: Array.isArray(m.files) ? m.files.slice(0, 20).map(f => String(f).slice(0, 200)) : [], model: m.model ? String(m.model).slice(0, 80) : '' })) };
    const id = crypto.randomBytes(15).toString('base64url'), at = Date.now();
    writeJson(path.join(DATA, 'shares', id + '.json'), { at, owner: path.basename(a.dir), chat: clean });
    const idx = readJson(a.blob('shares'), { list: [] }); idx.list.push({ id, title: clean.title, chatId: ID.test(c.id || '') ? c.id : '', at }); writeJson(a.blob('shares'), idx);
    return send(res, 200, { id, url: '/share/' + id });
  }
  const sd = /^\/share\/([A-Za-z0-9_-]{16,32})$/.exec(p);
  if (sd && req.method === 'DELETE') {
    const idx = readJson(a.blob('shares'), { list: [] }); if (!idx.list.some(x => x.id === sd[1])) return send(res, 404, { error: 'Not found' });
    try { fs.unlinkSync(path.join(DATA, 'shares', sd[1] + '.json')); } catch {}
    idx.list = idx.list.filter(x => x.id !== sd[1]); writeJson(a.blob('shares'), idx); return send(res, 200, { ok: true });
  }

  // Sandbox computer: commands from the chat model run in a locked-down container (see runner/runner.js).
  // The browser says which environment a command runs in; the runner checks and caps everything in it.
  if (p === '/sandbox/audit' && req.method === 'GET') return send(res, 200, { entries: auditRead(a.dir), text: !locked(a.dir) });
  if (p === '/sandbox/audit' && req.method === 'DELETE') { try { fs.unlinkSync(auditFile(a.dir)); } catch {} return send(res, 200, { ok: true }); }
  const sb = /^\/sandbox\/(run|file|log|stop|status)$/.exec(p);
  if (sb && req.method === 'POST') {
    if (!RUNNER_URL || !RUNNER_TOKEN) return send(res, 503, { error: 'The sandbox is not installed on the server. Run install.sh again.' });
    const b = await body(req), owner = path.basename(a.dir), what = sb[1];
    const box = typeof b.box === 'string' ? b.box.slice(0, 64) : undefined, session = ID.test(b.session || '') ? b.session : undefined;
    let fwd;
    if (what === 'run') {
      if (!session) return send(res, 400, { error: 'session' });
      if (!runAllowed(email)) return send(res, 429, { error: 'Too many commands in a minute. Wait a moment.' });
      const env = b.env && typeof b.env === 'object' && !Array.isArray(b.env) ? b.env : undefined;
      if (env && JSON.stringify(env).length > 65536) return send(res, 400, { error: 'The description of this environment is too large.' });
      fwd = { owner, session, command: String(b.command || ''), timeout: Math.min(90, Math.max(1, +b.timeout || 60)), internet: !!b.internet, files: Array.isArray(b.files) ? b.files.slice(0, 30) : [],
        env, gen: typeof b.gen === 'string' ? b.gen.slice(0, 40) : undefined, has: Math.max(0, Math.min(1000, +b.has || 0)) };
    } else if (what === 'file') fwd = { owner, box, session, path: String(b.path || '') };
    else if (what === 'log') fwd = { owner, box };
    else if (what === 'stop') fwd = { owner, box, env: typeof b.env === 'string' ? b.env.slice(0, 64) : undefined, wipe: !!b.wipe };
    else fwd = { owner, detail: !!b.detail };
    // When the browser gives up on a command (the user pressed Stop), the runner is told by closing its request too:
    // it then stops the command instead of letting it run on in the sandbox.
    const left = new AbortController();
    res.on('close', () => { if (!res.writableEnded) left.abort(); });
    let r, buf;
    try {
      r = await fetch(RUNNER_URL + '/' + what, { method: 'POST', headers: { 'content-type': 'application/json', 'x-runner-token': RUNNER_TOKEN }, body: JSON.stringify(fwd), signal: AbortSignal.any([AbortSignal.timeout(110000), left.signal]) });
      buf = Buffer.from(await r.arrayBuffer());
    } catch {
      if (!left.signal.aborted) return send(res, 502, { error: 'The sandbox service is not reachable.' });
      if (what === 'run') audit(a.dir, what, fwd, 499, Buffer.from(JSON.stringify({ error: 'cancelled before it ended' })));
      return;
    }
    if (what === 'run' || what === 'stop') audit(a.dir, what, fwd, r.status, buf);
    res.writeHead(r.status, { 'content-type': r.headers.get('content-type') || 'application/json', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', ...(what === 'file' ? { 'content-disposition': 'attachment' } : {}) });
    return res.end(buf);
  }

  return send(res, 404, { error: 'Not found' });
}

http.createServer((req, res) => {
  handle(req, res).catch(e => { console.error(e); send(res, e.code || 500, { error: e.code ? e.message : 'Server error' }); });
}).listen(PORT, () => console.log(`sleutel-api listening on ${PORT}, data in ${DATA}`));
