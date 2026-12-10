'use strict';
// What the tests of install.sh share. The installer cannot be tried on a real server from a test, so it runs in a
// pretend one: a scratch folder that stands for the disk of the server (SLEUTEL_TEST_ROOT), with stand-ins on the
// PATH for docker (fake-docker.js, which keeps the containers in a file and writes down every call), curl
// (fake-curl.js, the nginx of that pretend server), systemctl, iptables and sleep.
//
//   const w = world();                       // an empty server with only the nginx container on it
//   const r = await w.install(['<AUD>']);    // runs install.sh there: { code, out, calls } (calls: the docker calls of this run)
//   await w.install([], { deafAt: /text/ }); // the same, and whoever reads its output goes away once that text was written
//   w.change(s => { s.faults.silent = ['sleutel_api']; });     // the pretend server, changed by hand (see fake-docker.js)
//   w.state().containers                     // what is on it now
//   w.remove();
//
// serve(folder) is a web server that answers like the vhost of install.sh, for the tests that open the installed
// page in a browser; otherSite() stands for the sites that page takes its libraries and the stylesheet of its fonts from.
const fs = require('fs'), os = require('os'), path = require('path'), http = require('http'), { spawn } = require('child_process');

const REPO = path.join(__dirname, '..', '..');
const sleep = ms => new Promise(r => setTimeout(r, ms));

function world({ repo = REPO } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sleutel-install-'));
  const root = path.join(dir, 'root'), html = path.join(dir, 'srv', 'html'), nginx = path.join(dir, 'srv', 'nginx'), bin = path.join(dir, 'bin');
  for (const d of [bin, html, path.join(nginx, 'conf.d'), path.join(root, 'etc', 'systemd', 'system'), path.join(root, 'usr', 'local', 'sbin'), path.join(root, 'var', 'run'), path.join(root, 'root')]) fs.mkdirSync(d, { recursive: true });
  fs.writeFileSync(path.join(root, 'var', 'run', 'docker.sock'), '');
  const stub = (name, lines) => fs.writeFileSync(path.join(bin, name), lines + '\n', { mode: 0o755 });
  stub('docker', `#!/bin/sh\nexec "${process.execPath}" "${path.join(__dirname, 'fake-docker.js')}" "$@"`);
  stub('curl', `#!/bin/sh\nexec "${process.execPath}" "${path.join(__dirname, 'fake-curl.js')}" "$@"`);
  for (const name of ['systemctl', 'iptables', 'sleep']) stub(name, `#!/bin/sh\necho "${name} $*" >> "${dir}/other.log"`);
  if (process.getuid() !== 0) {      // the installer is for root; someone else may still run its tests
    stub('id', '#!/bin/sh\necho 0'); stub('chown', '#!/bin/sh\n:');
    stub('install', '#!/usr/bin/env bash\nargs=(); while [ $# -gt 0 ]; do case "$1" in -o|-g) shift 2 ;; *) args+=("$1"); shift ;; esac; done\nexec /usr/bin/install "${args[@]}"');
  }
  const file = path.join(dir, 'state.json'), calls = path.join(dir, 'calls.log');
  const state = () => JSON.parse(fs.readFileSync(file, 'utf8'));
  const write = s => fs.writeFileSync(file, JSON.stringify(s, null, 1));
  write({ n: 0, images: {}, volumes: [], networks: ['schreiffaut_net'], faults: {}, runnerUrl: '',
    containers: { nginx_schreiffaut_webserver: { image: 'nginx', imageId: 'sha256:nginx', env: [], status: 'running', restarts: 0, answers: true, mounts: { '/usr/share/nginx/html': html, '/etc/nginx': nginx }, networks: { schreiffaut_net: '172.20.0.5' } } } });
  fs.writeFileSync(calls, '');

  // The runner of the pretend server, for the check of the sandbox at the end of a run. sandbox.answer may be
  // replaced by a test: (route, body) => what the runner says.
  const sandbox = { answer: null, server: null };
  const said = (route, body) => {
    if (route === '/status') return { ok: true, images: [{ key: 'base' }, { key: 'dev' }], nets: ['none', 'limited', 'open'], storage: ['ram', 'disk'], limits: { memMb: 4096 } };
    if (route === '/run') return { stdout: { 'check-none': '1000\n42\n', 'check-limited': '200 000 ', 'check-disk': 'kept\n' }[body.env.id] || '', stderr: '' };
    return { ok: true };
  };
  async function startSandbox() {
    sandbox.server = http.createServer((req, res) => { const c = []; req.on('data', d => c.push(d)); req.on('end', () => { const body = JSON.parse(Buffer.concat(c).toString() || '{}');
      res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify((sandbox.answer && sandbox.answer(req.url, body)) || said(req.url, body))); }); });
    await new Promise(r => sandbox.server.listen(0, '127.0.0.1', r));
    const s = state(); s.runnerUrl = `http://127.0.0.1:${sandbox.server.address().port}`; write(s);
  }

  return { dir, root, html, site: path.join(html, 'sleutel'), conf: path.join(nginx, 'conf.d', 'sleutel.conf'), etc: path.join(root, 'etc', 'sleutel'), backups: path.join(root, 'root', 'plugin-updates'), sandbox,
    state, change(fn) { const s = state(); fn(s); write(s); },
    names: () => Object.keys(state().containers).filter(n => n.startsWith('sleutel_')).sort(),
    // Runs the installer of repo (default: this repository) on the pretend server. deafAt: the reader of the output
    // goes away when this was written, as "bash install.sh | tee log" does when Ctrl-C stops tee. limit: after this
    // many milliseconds the installer is killed, and killed is true in what this gives. env: more variables for the
    // installer, such as SLEUTEL_UPDATE_HELD=1 (sleutel-update runs it).
    async install(args = [], { from = repo, deafAt = null, limit = 0, env = {} } = {}) {
      if (!sandbox.server) await startSandbox();
      const before = fs.readFileSync(calls, 'utf8').length;
      const child = spawn('bash', [path.join(from, 'install.sh'), ...args], { env: { ...process.env, ...env, PATH: bin + path.delimiter + process.env.PATH, SLEUTEL_TEST_ROOT: root, FAKE_WORLD: dir } });
      let out = '', killed = false;
      const hear = d => { out += d; if (deafAt && deafAt.test(out)) { child.stdout.destroy(); child.stderr.destroy(); } };
      child.stdout.on('data', hear); child.stderr.on('data', hear);
      const timer = limit && setTimeout(() => { killed = true; child.kill('SIGKILL'); }, limit);
      const code = await new Promise(r => child.on('close', r));
      clearTimeout(timer);
      return { code, out, killed, calls: fs.readFileSync(calls, 'utf8').slice(before).split('\n').filter(Boolean).map(l => JSON.parse(l)) };
    },
    remove() { if (sandbox.server) sandbox.server.close(); fs.rmSync(dir, { recursive: true, force: true }); } };
}

// A web server on a port of its own, for a browser of a test. It keeps a log of the paths that were asked. fault
// makes it misbehave from the next request on: 'down' (the connection breaks), 'silent' (no answer ever comes), or a
// function (req, res) that answers itself and says true. hangUp() breaks what was left without an answer.
async function listen(answer) {
  const web = { log: [], fault: null, sockets: new Set() };
  const server = http.createServer(async (req, res) => {
    web.log.push(decodeURIComponent(new URL(req.url, 'http://x').pathname));
    if (web.fault === 'down') return req.socket.destroy();
    if (web.fault === 'silent') return;
    if (typeof web.fault === 'function' && web.fault(req, res)) return;
    await answer(req, res, web);
  });
  server.on('connection', s => { web.sockets.add(s); s.on('close', () => web.sockets.delete(s)); });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  web.url = `http://127.0.0.1:${server.address().port}`;
  web.hangUp = () => { for (const s of web.sockets) s.destroy(); };
  web.close = () => new Promise(r => { web.hangUp(); server.close(() => r()); });
  return web;
}

// The installed page, served the way the vhost of install.sh does: files as they are, scripts under /app/ for a
// year, the page for every other address, and 401 for /api/ (nobody is signed in here).
// On top of the faults of listen(): a number as fault gives that status for every page and script, and slow holds
// every answer with the page back for that many milliseconds.
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'application/javascript', '.json': 'application/json', '.png': 'image/png', '.webmanifest': 'application/manifest+json' };
async function serve(site) {
  const web = await listen(async (req, res) => {
    const p = decodeURIComponent(new URL(req.url, 'http://x').pathname);
    if (typeof web.fault === 'number' && p !== '/sw.js') { res.writeHead(web.fault, { 'content-type': 'text/html' }); return res.end(`<title>${web.fault}</title><h1>${web.fault} from the server</h1>`); }
    if (p.startsWith('/api/')) { res.writeHead(401, { 'content-type': 'application/json' }); return res.end('{"error":"not signed in"}'); }
    let f = path.join(site, p);
    const versioned = p.startsWith('/app/'), exact = versioned || p === '/sw.js' || p === '/manifest.webmanifest' || p.startsWith('/icons/');
    if (!f.startsWith(site) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { if (exact) { res.writeHead(404); return res.end('not found'); } f = path.join(site, 'index.html'); }
    if (web.slow && f.endsWith('index.html')) await sleep(web.slow);
    res.writeHead(200, { 'content-type': TYPES[path.extname(f)] || 'application/octet-stream', 'cache-control': versioned ? 'public, max-age=31536000, immutable' : 'no-cache' });
    fs.createReadStream(f).pipe(res);
  });
  web.slow = 0;
  return web;
}

// Another site, like the ones the page takes its libraries and the stylesheet of its fonts from. Every address that
// ends in .js is a script that writes its own path down in window.__outside (so that a test sees which ones the
// page got), everything else is a stylesheet; like those sites, it lets every page read its answers.
function otherSite() {
  return listen((req, res) => {
    const p = new URL(req.url, 'http://x').pathname, js = p.endsWith('.js');
    res.writeHead(200, { 'content-type': js ? 'application/javascript' : 'text/css', 'access-control-allow-origin': '*', 'cache-control': 'public, max-age=3600' });
    res.end(js ? `(window.__outside = window.__outside || []).push(${JSON.stringify(p)});` : ':root { --from-the-other-site: 1 }');
  });
}

module.exports = { world, serve, otherSite, sleep, REPO };
