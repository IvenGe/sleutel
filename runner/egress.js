'use strict';
// Sleutel egress proxy: the only way out for sandboxes whose environment has "limited" network access.
// No dependencies.
//
// Such a sandbox has no network interface at all (Docker network "none"). It gets its own folder under EGRESS_DIR,
// mounted read-only inside the sandbox, with a unix socket that this service listens on. A small forwarder in the
// sandbox turns that socket into an ordinary HTTP proxy on 127.0.0.1:3128 there.
//   EGRESS_DIR/<sandbox>/policy.json   written by the runner: { "hosts": ["github.com", "*.example.org", ...] }
//   EGRESS_DIR/<sandbox>/proxy.sock    made here: HTTP proxy (CONNECT for https, absolute addresses for http)
//   EGRESS_DIR/<sandbox>/blocked.log   written here: one line per refused destination
// Every sandbox has its own socket, so this service knows which allowlist applies without trusting anything the
// sandbox sends. It has no Docker socket and cannot reach the runner; it only needs to reach the internet.
// The runner loads this file too, for the host rules.

const http = require('http');
const net = require('net');
const dns = require('dns');
const fs = require('fs');
const path = require('path');

/* ---------------- host rules ---------------- */
// Hosts that package managers and git need. Added to an environment's own list when it allows "package registries".
const REGISTRIES = [
  'github.com', 'api.github.com', 'codeload.github.com', 'raw.githubusercontent.com', 'objects.githubusercontent.com',
  'release-assets.githubusercontent.com', 'media.githubusercontent.com',
  'pypi.org', 'files.pythonhosted.org',
  'registry.npmjs.org', 'registry.yarnpkg.com', 'nodejs.org',
  'proxy.golang.org', 'sum.golang.org', 'go.dev', 'golang.org', 'dl.google.com',
  'storage.googleapis.com',                                  // where the Go module proxy sends downloads of larger modules
  'crates.io', 'static.crates.io', 'index.crates.io', 'static.rust-lang.org',
];
// "github.com", "*.github.com" (subdomains only) or "example.com:8443". Without a port, 443 and 80 are allowed.
function parseRule(raw) {
  let s = String(raw == null ? '' : raw).trim().toLowerCase().replace(/^https?:\/\//, '').replace(/\/.*$/, '');
  let port = 0;
  const pm = /:(\d{1,5})$/.exec(s);
  if (pm) { port = +pm[1]; s = s.slice(0, pm.index); if (port < 1 || port > 65535) return null; }
  s = s.replace(/\.$/, '');
  let sub = false;
  if (s.startsWith('*.')) { sub = true; s = s.slice(2); }
  if (s.length > 253 || /^[\d.]+$/.test(s) || !/^([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z0-9-]{2,63}$/.test(s)) return null;
  return { host: s, sub, port, text: (sub ? '*.' : '') + s + (port ? ':' + port : '') };
}
function matcher(rules) {
  const list = (rules || []).map(r => typeof r === 'string' ? parseRule(r) : r).filter(Boolean);
  return (host, port) => {
    const h = String(host || '').toLowerCase().replace(/\.$/, '');
    if (!h || net.isIP(h)) return false;                     // addresses are never allowed, only names
    return list.some(r => (r.port ? r.port === port : port === 443 || port === 80) && (r.sub ? h.endsWith('.' + r.host) : h === r.host));
  };
}

/* ---------------- only public addresses ---------------- */
// The same check as in api/lib/addresses.js: nothing on this server, in Docker or on a private network.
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
function publicLookup(host, opts, cb) {
  if (typeof opts === 'function') { cb = opts; opts = {}; }
  dns.lookup(host, { all: true }, (err, addrs) => {
    if (err) return cb(err);
    const ok = (addrs || []).filter(x => !privateIp(x.address));
    if (!ok.length || ok.length !== addrs.length) return cb(Object.assign(new Error('not a public address'), { code: 'EPRIVATE' }));
    ok.sort((x, y) => x.family - y.family);                  // IPv4 first: Docker networks often have no IPv6 route
    if (opts && opts.all) return cb(null, ok);
    cb(null, ok[0].address, ok[0].family);
  });
}

/* ---------------- the proxy for one sandbox ---------------- */
const CONNECT_MS = 15000, IDLE_MS = 10 * 60000;
const HOP = ['connection', 'proxy-connection', 'proxy-authorization', 'proxy-authenticate', 'keep-alive', 'te', 'trailer', 'upgrade'];
function target(hostport) {
  const m = /^(\[[0-9a-fA-F:.]+\]|[^:\s\/]+):(\d{1,5})$/.exec(String(hostport || ''));
  if (!m) return null;
  const port = +m[2];
  if (port < 1 || port > 65535) return null;
  return { host: m[1].replace(/^\[|\]$/g, '').toLowerCase().replace(/\.$/, ''), port };
}
// allow(host, port) decides; lookup turns a name into addresses (tests pass their own).
function createProxy({ allow, lookup = publicLookup, onBlocked = () => {} }) {
  const server = http.createServer();
  const blockedText = t => `Blocked by the network allowlist of this Sleutel environment: ${t.host}${t.port === 443 || t.port === 80 ? '' : ':' + t.port}\n`;
  const refuse = (sock, code, text) => {
    try { sock.end(`HTTP/1.1 ${code} ${http.STATUS_CODES[code] || 'Error'}\r\ncontent-type: text/plain; charset=utf-8\r\nx-sleutel-egress: ${code === 403 ? 'blocked' : 'error'}\r\nconnection: close\r\ncontent-length: ${Buffer.byteLength(text)}\r\n\r\n${text}`); } catch {}
  };
  const reason = e => e && e.code === 'EPRIVATE' ? [403, 'That name points to an address that is not on the public internet.\n'] : e && e.code === 'ENOTFOUND' ? [502, 'That host does not exist.\n'] : [502, 'The host could not be reached.\n'];

  // https and other tunnels: CONNECT host:port
  server.on('connect', (req, sock, head) => {
    sock.on('error', () => {});
    const t = target(req.url);
    if (!t) return refuse(sock, 400, 'Bad CONNECT target.\n');
    if (!allow(t.host, t.port)) { onBlocked(t.host, t.port); return refuse(sock, 403, blockedText(t)); }
    const up = net.connect({ host: t.host, port: t.port, lookup });
    let open = false, told = false;
    // Before the tunnel is open the sandbox gets an answer it can read; after that the line can only be cut.
    const fail = (code, text) => { up.destroy(); if (open) sock.destroy(); else if (!told) { told = true; refuse(sock, code, text); } };
    up.setTimeout(CONNECT_MS, () => fail(504, 'The host took too long to answer.\n'));
    up.on('error', e => fail(...reason(e)));
    up.once('connect', () => {
      open = true;
      up.setTimeout(IDLE_MS, () => { up.destroy(); sock.destroy(); });
      sock.setTimeout(IDLE_MS, () => { up.destroy(); sock.destroy(); });
      sock.write('HTTP/1.1 200 Connection Established\r\n\r\n');
      if (head && head.length) up.write(head);
      up.pipe(sock); sock.pipe(up);
    });
    sock.on('close', () => up.destroy()); up.on('close', () => { if (open) sock.destroy(); });
  });

  // plain http: GET http://host/path
  server.on('request', (req, res) => {
    const say = (code, text) => { if (res.headersSent) return res.destroy(); res.writeHead(code, { 'content-type': 'text/plain; charset=utf-8', 'x-sleutel-egress': code === 403 ? 'blocked' : 'error', connection: 'close' }); res.end(text); };
    let u; try { u = new URL(req.url); } catch { return say(400, 'This is a proxy: ask for a full http:// address.\n'); }
    if (u.protocol !== 'http:' || u.username || u.password) return say(400, 'Only plain http:// addresses can be fetched this way.\n');
    const t = { host: u.hostname.replace(/^\[|\]$/g, '').toLowerCase().replace(/\.$/, ''), port: +(u.port || 80) };
    if (!allow(t.host, t.port)) { onBlocked(t.host, t.port); req.resume(); return say(403, blockedText(t)); }
    const headers = { ...req.headers }; HOP.forEach(h => delete headers[h]); headers.host = u.host;
    const up = http.request({ host: t.host, port: t.port, method: req.method, path: u.pathname + u.search, headers, lookup, agent: false, timeout: IDLE_MS });
    up.on('timeout', () => up.destroy(Object.assign(new Error('timeout'), { code: 'ETIMEDOUT' })));
    up.on('error', e => say(...reason(e)));
    up.on('response', r => {
      const h = { ...r.headers }; HOP.forEach(x => delete h[x]);
      res.writeHead(r.statusCode, h); r.pipe(res);
      r.on('error', () => res.destroy());
    });
    req.on('error', () => up.destroy()); res.on('close', () => up.destroy());
    req.pipe(up);
  });
  server.on('clientError', (e, sock) => { try { sock.destroy(); } catch {} });
  server.maxConnections = 256;
  return server;
}

/* ---------------- one socket per sandbox folder ---------------- */
function main() {
  const DIR = process.env.EGRESS_DIR || '/egress';
  const NAME = /^sbx-[a-f0-9]{8,40}$/;
  // Everything below is addressed from inside DIR: the path of a unix socket may only be about 100 characters long.
  try { process.chdir(DIR); } catch (err) { console.error(`cannot use ${DIR}: ${err.message}`); process.exit(1); }
  const open = new Map();                                    // sandbox -> { server, rules, mtime, sock, log }
  const readRules = file => {
    const j = JSON.parse(fs.readFileSync(file, 'utf8'));
    return (Array.isArray(j.hosts) ? j.hosts : []).slice(0, 500).map(parseRule).filter(Boolean);
  };
  function note(e, host, port) {
    const key = `${host}:${port}`, now = Date.now();
    if (now - (e.seen.get(key) || 0) < 2000) return;         // a retry loop in the sandbox must not fill the log
    if (e.seen.size > 500) e.seen.clear();
    e.seen.set(key, now);
    try {
      if (e.logSize > 64 * 1024) { fs.writeFileSync(e.log, fs.readFileSync(e.log, 'utf8').split('\n').slice(-200).join('\n')); e.logSize = fs.statSync(e.log).size; }
      const line = `${now} ${key}\n`;
      fs.appendFileSync(e.log, line, { mode: 0o644 }); e.logSize += line.length;
    } catch {}
  }
  function listen(name, file, st) {
    let rules; try { rules = readRules(file); } catch (err) { console.error(`${name}: unreadable policy (${err.message})`); return; }
    const e = { rules, mtime: st.mtimeMs, sock: path.join(name, 'proxy.sock'), log: path.join(name, 'blocked.log'), logSize: 0, seen: new Map(), at: Date.now() };
    try { e.logSize = fs.statSync(e.log).size; } catch {}
    try { fs.unlinkSync(e.sock); } catch {}
    let allow = matcher(e.rules);
    e.reload = r => { e.rules = r; allow = matcher(r); };
    e.server = createProxy({ allow: (h, p) => allow(h, p), onBlocked: (h, p) => note(e, h, p) });
    e.server.on('error', err => { console.error(`${name}: ${err.message}`); if (open.get(name) === e) open.delete(name); });
    e.server.listen(e.sock, () => { try { fs.chmodSync(e.sock, 0o666); } catch {} });
    open.set(name, e);
    console.log(`${name}: open, ${e.rules.length} allowed host${e.rules.length === 1 ? '' : 's'}`);
  }
  function close(name) {
    const e = open.get(name); if (!e) return;
    open.delete(name);
    try { e.server.close(); e.server.closeAllConnections && e.server.closeAllConnections(); } catch {}
    try { fs.unlinkSync(e.sock); } catch {}
    console.log(`${name}: closed`);
  }
  function scan() {
    let names = [];
    try { names = fs.readdirSync('.', { withFileTypes: true }).filter(d => d.isDirectory() && NAME.test(d.name)).map(d => d.name); }
    catch (err) { console.error(`cannot read ${DIR}: ${err.message}`); return; }
    for (const name of names) {
      const file = path.join(name, 'policy.json');
      let st; try { st = fs.statSync(file); } catch { continue; }
      const e = open.get(name);
      if (!e) listen(name, file, st);
      else if (e.mtime !== st.mtimeMs) { try { e.reload(readRules(file)); e.mtime = st.mtimeMs; console.log(`${name}: ${e.rules.length} allowed hosts now`); } catch {} }
      else if (Date.now() - e.at > 5000 && !fs.existsSync(e.sock)) { close(name); listen(name, file, st); }   // its socket was removed: open it again
    }
    for (const name of [...open.keys()]) if (!names.includes(name) || !fs.existsSync(path.join(name, 'policy.json'))) close(name);
    // The runner looks at the age of this file to know that the proxy runs.
    const now = new Date();
    try { fs.utimesSync('.alive', now, now); } catch { try { fs.writeFileSync('.alive', ''); } catch {} }
  }
  scan(); setInterval(scan, 500);
  const stop = () => { [...open.keys()].forEach(close); try { fs.unlinkSync('.alive'); } catch {} process.exit(0); };
  process.on('SIGTERM', stop); process.on('SIGINT', stop);
  console.log(`sleutel-egress watching ${DIR}`);
}

module.exports = { REGISTRIES, parseRule, matcher, privateIp, publicLookup, createProxy, target };
if (require.main === module) main();
