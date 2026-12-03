'use strict';
// Sleutel sandbox runner: runs shell commands for the chat model in locked-down Docker containers.
// Only sleutel_api talks to this service (private Docker network + shared token). No dependencies.
//
// A sandbox is made from an environment: a description, sent along with each command, that says which image it
// starts from, how much memory, CPU and disk it gets, what it may reach on the network, and which scripts prepare
// it. Without one, a command runs in the default environment (one throw-away sandbox per chat, in memory).
//
//   image    one of the images installed on this server (label sleutel.sandbox.image)
//   scope    chat: every chat gets its own sandbox / shared: all chats that pick the environment use the same one
//   storage  ram: /workspace and the home folder are RAM disks, gone when the sandbox is removed
//            disk: they are Docker volumes with a size limit; a shared environment keeps them until it is reset
//   net      none: no network at all
//            limited: only the hosts on the environment's list, through the egress proxy (see egress.js)
//            open: the public internet (a separate Docker network; the host firewall keeps it away from this
//                  server and from private addresses)
//   setup    script that runs once when the workspace is made; start: script that runs every time it starts
//   apt, pip, npm   extra packages, installed once into an image of their own that the sandboxes then start from
//   workdir  the folder its commands start in
//
// Every sandbox: non-root user 1000, all capabilities dropped, no-new-privileges, read-only system, limits on
// memory, CPU, processes and file size, removed after a while without use. A workspace on disk is watched and its
// sandbox stopped when it goes over its limit; a sandbox that ran out of processes is cleaned out. The Docker
// socket is mounted into this container only; sandboxes never see it. Everything a request asks for is checked
// and capped here, and every sandbox and workspace belongs to one user: nobody else can run in it, read from it
// or remove it.

const http = require('http');
const net = require('net');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { parseRule, REGISTRIES } = require('./egress');

const envNum = (name, dflt) => { const v = process.env[name]; const n = Number(v); return v != null && v !== '' && Number.isFinite(n) ? n : dflt; };
const PORT = envNum('PORT', 8790);
const SOCK = process.env.DOCKER_SOCK || '/var/run/docker.sock';
const TOKEN = process.env.RUNNER_TOKEN || '';
const IMAGE = process.env.SANDBOX_IMAGE || 'sleutel-sandbox';          // the "base" image
const NET = process.env.SANDBOX_NETWORK || 'sleutel_sandbox';          // network for "open"
const ALLOW_OPEN = process.env.ALLOW_OPEN_NET !== '0';
const EGRESS_DIR = process.env.EGRESS_DIR || '/egress';                 // shared with the egress proxy
const EGRESS_HOST = process.env.EGRESS_HOST_DIR || '';                  // the same folder as the host sees it; empty: no "limited"
const IDLE_MIN = envNum('IDLE_MIN', 60), MAX_IDLE = Math.max(IDLE_MIN, envNum('MAX_IDLE_MIN', 720));
const MAX_PER_USER = envNum('MAX_PER_USER', 3);
const MEM = envNum('SANDBOX_MEM_MB', 1024), CPUS = envNum('SANDBOX_CPUS', 1);
const MAX_CPUS = Math.max(CPUS, envNum('MAX_CPUS', 2)), MAX_PIDS = envNum('MAX_PIDS', 1024);
const MAX_DISK = envNum('MAX_DISK_MB', 10240);                          // per sandbox; 0 turns disk storage off
const MAX_USER_DISK = envNum('MAX_USER_DISK_MB', MAX_DISK * 3);         // all workspaces of one user together
const MAX_STORED = envNum('MAX_WORKSPACES', 8);                          // workspaces on disk per user
const MIN_FREE = envNum('MIN_FREE_MB', 5120);                           // the server's disk must keep this much free
const PROBE = process.env.DISK_PROBE || '/probe';                       // any folder on the disk that holds Docker's volumes
const SETUP_MAX_MIN = envNum('SETUP_MAX_MIN', 30), JOB_MAX_MIN = envNum('JOB_MAX_MIN', 120);
// Images with the extra packages of environments: how many the server keeps (0 turns extra packages off), how long
// installing may take, and after how many days without use one is removed.
const MAX_BUILT = envNum('MAX_BUILT_IMAGES', 12), BUILD_MAX_MIN = envNum('BUILD_MAX_MIN', 20), BUILT_KEEP_DAYS = envNum('BUILT_KEEP_DAYS', 30);
const MAX_OUT = 512 * 1024, USER = '1000:1000';
if (!TOKEN && require.main === module) { console.error('RUNNER_TOKEN is required'); process.exit(1); }

const hash = s => crypto.createHash('sha256').update(s).digest('hex');
const sleep = ms => new Promise(r => setTimeout(r, ms));
const fail = (code, message) => Object.assign(new Error(message), { code });

/* ---------------- Docker Engine API over the unix socket ---------------- */
function call(method, fullPath, body, raw) {
  return new Promise((resolve, reject) => {
    const data = body === undefined ? null : Buffer.from(JSON.stringify(body));
    const req = http.request({ socketPath: SOCK, method, path: fullPath, headers: { host: 'docker', ...(data ? { 'content-type': 'application/json', 'content-length': data.length } : {}) } }, res => {
      const chunks = []; res.on('data', c => chunks.push(c));
      res.on('end', () => {
        const buf = Buffer.concat(chunks);
        if (res.statusCode >= 400) return reject(Object.assign(new Error(`docker ${method} ${fullPath.replace(/\?.*/, '')}: ${res.statusCode} ${buf.toString().slice(0, 300)}`), { status: res.statusCode }));
        if (raw) return resolve(buf);
        try { resolve(buf.length ? JSON.parse(buf) : {}); } catch { resolve({}); }
      });
    });
    req.on('error', reject); if (data) req.write(data); req.end();
  });
}
// Speak the API version of the Docker that is installed: newer ones refuse old versions.
let ver = null;
function version() {
  if (!ver) ver = call('GET', '/version').then(v => '/v' + (/^\d+\.\d+$/.test(v.ApiVersion || '') ? v.ApiVersion : '1.41'), e => { ver = null; throw e; });
  return ver;
}
const docker = async (method, p, body, raw) => call(method, (await version()) + p, body, raw);
const gone = e => { if (e.status !== 404) throw e; return null; };

// Attaches to a started exec and returns { stdout, stderr } (Buffers). stdin (Buffer) is written and closed.
function execStream(v, id, stdin, limit, timeoutMs) {
  return new Promise((resolve, reject) => {
    const s = net.connect({ path: SOCK, allowHalfOpen: true });
    const body = JSON.stringify({ Detach: false, Tty: false });
    let head = Buffer.alloc(0), headDone = false, rest = Buffer.alloc(0), done = false, poll = null, late = false;
    const out = [[], []], size = [0, 0]; let cut = false;
    const finish = () => { if (done) return; done = true; clearTimeout(timer); clearInterval(poll); s.destroy(); resolve({ stdout: Buffer.concat(out[0]), stderr: Buffer.concat(out[1]), cut, late }); };
    const timer = setTimeout(() => { late = true; finish(); }, timeoutMs);
    s.on('connect', () => {
      s.write(`POST ${v}/exec/${id}/start HTTP/1.1\r\nHost: docker\r\nContent-Type: application/json\r\nConnection: Upgrade\r\nUpgrade: tcp\r\nContent-Length: ${Buffer.byteLength(body)}\r\n\r\n${body}`);
    });
    const frames = () => {
      while (rest.length >= 8) {
        const n = rest.readUInt32BE(4); if (rest.length < 8 + n) break;
        const k = rest[0] === 2 ? 1 : 0, part = rest.subarray(8, 8 + n);
        if (size[k] < limit) { const take = part.subarray(0, limit - size[k]); out[k].push(Buffer.from(take)); size[k] += take.length; if (take.length < part.length) cut = true; } else cut = true;
        rest = rest.subarray(8 + n);
      }
    };
    s.on('data', d => {
      if (!headDone) {
        head = Buffer.concat([head, d]); const i = head.indexOf('\r\n\r\n'); if (i < 0) return;
        const status = +(/^HTTP\/1\.1 (\d+)/.exec(head.toString('latin1')) || [])[1];
        if (status >= 400) { done = true; clearTimeout(timer); s.destroy(); return reject(new Error('exec start failed ' + status + ' ' + head.toString().slice(0, 200))); }
        headDone = true; rest = head.subarray(i + 4);
        if (stdin && stdin.length) s.write(stdin); s.end();   // EOF for the command's stdin
        // A background process that keeps the output open would hold this stream open long after the command
        // itself has ended, so also watch the command.
        poll = setInterval(() => { call('GET', `${v}/exec/${id}/json`).then(i => { if (i.Running === false && i.Pid) setTimeout(finish, 300); }).catch(() => {}); }, 1000);
        frames(); return;
      }
      rest = Buffer.concat([rest, d]); frames();
    });
    s.on('end', finish); s.on('close', finish); s.on('error', e => { if (!done) { done = true; clearTimeout(timer); clearInterval(poll); reject(e); } });
  });
}
const BASE_ENV = ['HOME=/home/sandbox', 'LANG=C.UTF-8', 'PYTHONUNBUFFERED=1', 'PIP_USER=1', 'MPLBACKEND=Agg'];
// Lists of NAME=value joined into one, where a later list wins over an earlier one.
function envList(...lists) { const m = new Map(); for (const l of lists) for (const kv of l || []) { const i = kv.indexOf('='); m.set(i < 0 ? kv : kv.slice(0, i), kv); } return [...m.values()]; }
async function exec(id, cmd, { stdin, user = USER, timeoutMs = 120000, limit = MAX_OUT, env, detach } = {}) {
  const v = await version();
  const e = await docker('POST', `/containers/${id}/exec`, { AttachStdin: !!stdin && !detach, AttachStdout: !detach, AttachStderr: !detach, Tty: false, Cmd: cmd, User: user, WorkingDir: '/workspace', Env: envList(BASE_ENV, env) });
  if (detach) { await docker('POST', `/exec/${e.Id}/start`, { Detach: true, Tty: false }); return { stdout: Buffer.alloc(0), stderr: Buffer.alloc(0), exit: 0 }; }
  const r = await execStream(v, e.Id, stdin, limit, timeoutMs);
  const info = await docker('GET', `/exec/${e.Id}/json`).catch(() => ({}));
  return { ...r, exit: info.ExitCode };
}
const put = (id, file, text) => exec(id, ['sh', '-c', 'umask 022; cat > "$1"', '_', file], { stdin: Buffer.from(String(text)) });

/* ---------------- what this server offers ---------------- */
// Images: the configured base image, plus every local image that carries the label sleutel.sandbox.image=<key>.
// What tells one image from another here is what is in it (its layers and its configuration), not its ID: Docker's
// containerd image store gives an image that was built again without any change a new ID.
const imagePrint = info => info && info.RootFS && Array.isArray(info.RootFS.Layers)
  ? hash(JSON.stringify([info.RootFS.Layers, info.Config || null, info.Architecture || '', info.Os || ''])).slice(0, 32) : (info && info.Id) || '';
let imageCache = { at: 0, map: null };
async function images() {
  if (imageCache.map && Date.now() - imageCache.at < 30000) return imageCache.map;
  const map = new Map(), text = (L, k) => String((L || {})[k] || '').slice(0, 2000);
  const base = await docker('GET', `/images/${IMAGE.split('/').map(encodeURIComponent).join('/')}/json`).catch(() => null);
  const bl = base && base.Config && base.Config.Labels;
  map.set('base', { key: 'base', ref: IMAGE, id: base ? base.Id : '', print: imagePrint(base), title: text(bl, 'sleutel.sandbox.title') || 'Base', about: text(bl, 'sleutel.sandbox.about'), hint: text(bl, 'sleutel.sandbox.hint'), missing: !base });
  const f = encodeURIComponent(JSON.stringify({ label: ['sleutel.sandbox.image'] }));
  const all = await docker('GET', `/images/json?filters=${f}`).catch(() => []);
  for (const im of all.sort((x, y) => x.Created - y.Created)) {            // of two images with one key, the newest wins
    const key = text(im.Labels, 'sleutel.sandbox.image'), ref = (im.RepoTags || []).find(t => t && !t.startsWith('<none>'));
    if (!/^[a-z0-9][a-z0-9_-]{0,30}$/.test(key) || key === 'base' || !ref) continue;
    const info = await docker('GET', `/images/${im.Id}/json`).catch(() => null);
    map.set(key, { key, ref, id: im.Id, print: imagePrint(info) || im.Id, title: text(im.Labels, 'sleutel.sandbox.title') || key, about: text(im.Labels, 'sleutel.sandbox.about'), hint: text(im.Labels, 'sleutel.sandbox.hint') });
  }
  imageCache = { at: Date.now(), map };
  return map;
}
// "limited" needs the egress proxy: its folder must be shared with this container and the proxy must be running.
function egressUp() {
  if (!EGRESS_HOST) return false;
  try { return Date.now() - fs.statSync(path.join(EGRESS_DIR, '.alive')).mtimeMs < 15000; } catch { return false; }
}
const nets = () => ['none', ...(egressUp() ? ['limited'] : []), ...(ALLOW_OPEN ? ['open'] : [])];
// Memory: one sandbox may get at most MAX_MEM_MB, all sandboxes together TOTAL_MEM_MB. Without those settings the
// limits follow the memory of this server.
let hostMem = null;
async function memLimits() {
  if (hostMem == null) hostMem = await docker('GET', '/info').then(i => Math.floor((i.MemTotal || 0) / 1048576), () => 0);
  const one = Math.max(MEM, envNum('MAX_MEM_MB', hostMem ? Math.min(4096, Math.floor(hostMem / 2)) : 4096));
  return { one, total: Math.max(one, envNum('TOTAL_MEM_MB', hostMem ? Math.floor(hostMem * 0.6) : Infinity)) };
}

/* ---------------- environments ---------------- */
const VAR = /^[A-Za-z_][A-Za-z0-9_]{0,63}$/, WORKDIR = /^\/(workspace|home\/sandbox)(\/[A-Za-z0-9._@+-]+)*$/;
const BUILT = 'sleutel-sandbox-built', RECIPE = 1, MAX_PKGS = 40;
const PKG = {
  apt: /^[a-z0-9][a-z0-9+.-]{1,62}$/,
  pip: /^[A-Za-z0-9](?:[A-Za-z0-9._-]{0,62}[A-Za-z0-9])?(?:\[[A-Za-z0-9._-]+(?:,[A-Za-z0-9._-]+)*\])?(?:(?:==|>=|<=|~=|!=|<|>)[A-Za-z0-9][A-Za-z0-9.*+!_-]{0,30}(?:,(?:==|>=|<=|~=|!=|<|>)[A-Za-z0-9][A-Za-z0-9.*+!_-]{0,30})*)?$/,
  npm: /^(?:@[a-z0-9][a-z0-9._~-]{0,62}\/)?[a-z0-9][a-z0-9._~-]{0,62}(?:@[A-Za-z0-9^~][A-Za-z0-9.^~*+-]{0,30})?$/,
};
const PKG_EXAMPLE = { apt: 'ffmpeg', pip: 'requests or requests==2.32.3', npm: 'typescript or typescript@5.6' };
// Turns what the request asked for into a complete description, or throws a 400 the user can read.
async function normSpec(raw, legacyInternet) {
  const e = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
  const bad = m => fail(400, m);
  const range = (v, lo, hi, dflt) => { const n = Number(v); return v != null && v !== '' && Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : dflt; };
  const id = e.id == null || e.id === '' ? 'default' : String(e.id);
  if (!/^[A-Za-z0-9_-]{1,40}$/.test(id)) throw bad('The environment has no valid id.');
  const imgs = await images(), image = imgs.get(e.image == null || e.image === '' ? 'base' : String(e.image));
  if (!image) throw bad(`The image "${String(e.image).slice(0, 40)}" of this environment is not installed on the server.`);
  if (image.missing) throw fail(503, 'The sandbox image is not installed on the server. Run install.sh again.');
  const net = e.net == null ? (legacyInternet ? 'open' : 'none') : String(e.net);
  if (!['none', 'limited', 'open'].includes(net)) throw bad('The network setting of this environment is not valid.');
  if (net === 'open' && !ALLOW_OPEN) throw bad('Open internet access for sandboxes is turned off on this server.');
  if (net === 'limited' && !egressUp()) throw bad(EGRESS_HOST ? 'Limited network access is not available right now: the network proxy on the server is not running.' : 'Limited network access is not installed on this server. Run install.sh again.');
  const rules = [];
  if (net === 'limited') {
    for (const h of [...(e.registries ? REGISTRIES : []), ...(Array.isArray(e.hosts) ? e.hosts : [])].slice(0, 300)) {
      const r = parseRule(h); if (!r) throw bad(`"${String(h).slice(0, 80)}" is not a host name the network list can use. Write it like example.com or *.example.com.`);
      if (!rules.includes(r.text)) rules.push(r.text);
    }
  }
  const scope = e.scope === 'shared' ? 'shared' : 'chat';
  const storage = scope === 'shared' || e.storage === 'disk' ? 'disk' : 'ram';
  if (storage === 'disk' && !diskOk()) throw bad(MAX_DISK > 0 ? 'Workspaces on disk are not installed on this server. Run install.sh again.' : 'Workspaces on disk are turned off on this server.');
  const lim = await memLimits();
  const setup = e.setup == null ? '' : String(e.setup).replace(/\r\n/g, '\n'), start = e.start == null ? '' : String(e.start).replace(/\r\n/g, '\n');
  if (setup.length > 20000) throw bad('The setup script is longer than 20,000 characters.');
  if (start.length > 4000) throw bad('The start script is longer than 4,000 characters.');
  const vars = [];
  for (const [k, v] of Object.entries(e.vars && typeof e.vars === 'object' && !Array.isArray(e.vars) ? e.vars : {}).slice(0, 50)) {
    if (!VAR.test(k)) throw bad(`"${String(k).slice(0, 40)}" is not a valid name for a variable.`);
    if (String(v).length > 8000 || /\0/.test(String(v))) throw bad(`The value of the variable ${k} is too long.`);
    vars.push(`${k}=${v}`);
  }
  // Extra packages: names only, so that nothing else can end up in a command that runs as root (see "extra software").
  const pk = {};
  for (const kind of ['apt', 'pip', 'npm']) {
    const names = [...new Set((Array.isArray(e[kind]) ? e[kind] : []).map(x => String(x).trim()).filter(Boolean))];
    if (names.length > MAX_PKGS) throw bad(`An environment can have at most ${MAX_PKGS} ${kind} packages.`);
    for (const x of names) if (!PKG[kind].test(x)) throw bad(`"${x.slice(0, 60)}" is not something ${kind} can install here. Give the name of a package, with a version if you like (${PKG_EXAMPLE[kind]}).`);
    pk[kind] = names.sort();
  }
  const extra = pk.apt.length + pk.pip.length + pk.npm.length > 0;
  if (extra && MAX_BUILT <= 0) throw bad('Extra packages for environments are turned off on this server.');
  const workdir = e.workdir == null || e.workdir === '' ? '/workspace' : String(e.workdir).replace(/\/+$/, '');
  if (workdir.length > 200 || !WORKDIR.test(workdir) || workdir.split('/').some(x => x === '.' || x === '..')) throw bad('The start folder must be a folder in /workspace or /home/sandbox, with only letters, digits and . _ - + @ in its name.');
  const spec = {
    id, image: image.key, ref: image.ref, net, hosts: rules, scope, storage, workdir,
    memMb: Math.round(range(e.memMb, 128, lim.one, Math.min(MEM, lim.one))), cpus: Math.round(range(e.cpus, 0.25, MAX_CPUS, CPUS) * 100) / 100,
    pids: Math.round(range(e.pids, 64, MAX_PIDS, 256)), diskMb: storage === 'disk' ? Math.round(range(e.diskMb, 256, MAX_DISK, Math.min(2048, MAX_DISK))) : 0,
    idleMin: Math.round(range(e.idleMin, 5, MAX_IDLE, IDLE_MIN)), setup, start, vars,
  };
  // With extra packages the sandbox starts from an image made for that list of packages on this base image.
  if (extra) { spec.build = { ...pk, baseId: image.id, basePrint: image.print, hash: hash(JSON.stringify([RECIPE, image.print, pk.apt, pk.pip, pk.npm])).slice(0, 24) }; spec.ref = `${BUILT}:${spec.build.hash}`; }
  // A sandbox is made again when one of these changes (or its image is built again with something else in it); its
  // workspace on disk is kept.
  spec.hash = hash(JSON.stringify([spec.ref, image.print, spec.net, spec.scope, spec.storage, spec.memMb, spec.cpus, spec.pids, spec.diskMb])).slice(0, 16);
  return spec;
}
const PROXY_ENV = ['HTTP_PROXY', 'HTTPS_PROXY', 'http_proxy', 'https_proxy'].map(k => `${k}=http://127.0.0.1:3128`).concat('NO_PROXY=localhost,127.0.0.1,::1', 'no_proxy=localhost,127.0.0.1,::1', 'NODE_USE_ENV_PROXY=1');
// What the user's commands and scripts see. The runner's own helper commands do not get the user's variables.
// The environment's own variables may replace the defaults, but not what the runner sets here.
// With a workspace on disk, temporary files go to the disk as well: /tmp is a small RAM disk. They get a volume of
// their own at /var/tmp, which lives as long as the sandbox's container and counts towards the disk limit. It is a
// real folder with a short name on purpose: a long TMPDIR breaks programs that make unix sockets in it, and one
// that is a link breaks programs that compare paths.
const DISK_TMP = '/var/tmp';
const userEnv = spec => envList(spec.vars, [...(spec.net === 'limited' ? PROXY_ENV : []), ...(spec.storage === 'disk' ? [`TMPDIR=${DISK_TMP}`] : []),
  `SLEUTEL_ENV=${spec.id}`, `JOB_MAX_SEC=${JOB_MAX_MIN * 60}`]);

/* ---------------- sandboxes ---------------- */
const lastUse = new Map();                       // sandbox name -> time
const idleMin = new Map();                       // sandbox name -> minutes without use after which it is removed
const busy = new Map();                          // sandbox name -> promise (one command at a time per sandbox)
const started = new Map();                       // sandbox name -> { at: container start it was prepared for, booted, gen, up }
const usage = new Map();                         // sandbox name -> MB in its workspace on disk, as last measured
const disks = new Map();                         // sandbox name -> the watch on its workspace on disk
const making = new Set();                        // sandbox names being created right now
const BOX = /^sbx-[a-f0-9]{20}$/;
const boxName = (owner, spec, session) => 'sbx-' + hash(`${owner}:${spec.id}:${spec.scope === 'shared' ? '@shared' : session}`).slice(0, 20);
const nameOf = c => c.Names[0].slice(1);
const labelFilter = owner => encodeURIComponent(JSON.stringify({ label: ['sleutel.sandbox=1', ...(owner ? [`sleutel.owner=${owner}`] : [])] }));
const list = owner => docker('GET', `/containers/json?all=1&filters=${labelFilter(owner)}`);
const volumes = async owner => (await docker('GET', `/volumes?filters=${labelFilter(owner)}`)).Volumes || [];
const VOLS = ['ws', 'home'], volBox = v => v.Name.replace(/-(ws|home)$/, '');
function forget(name) {
  lastUse.delete(name); idleMin.delete(name); started.delete(name); disks.delete(name);
  if (BOX.test(name)) { try { fs.rmSync(path.join(EGRESS_DIR, name), { recursive: true, force: true }); } catch {} }
}
// Removes a sandbox. Its workspace on disk goes too, unless it belongs to a shared environment (then only with wipe).
async function removeBox(name, { wipe = false, scope } = {}) {
  if (scope === undefined) { const info = await docker('GET', `/containers/${name}/json`).catch(() => null); scope = info ? info.Config.Labels['sleutel.scope'] : 'shared'; }
  try { await docker('DELETE', `/containers/${name}?force=1&v=1`); } catch {}
  forget(name);
  if (wipe || scope !== 'shared') { for (const s of VOLS) await docker('DELETE', `/volumes/${name}-${s}`).catch(() => {}); usage.delete(name); }
}
function writePolicy(name, spec) {
  const dir = path.join(EGRESS_DIR, name), file = path.join(dir, 'policy.json'), text = JSON.stringify({ hosts: spec.hosts });
  fs.mkdirSync(dir, { recursive: true, mode: 0o755 });
  try { if (fs.readFileSync(file, 'utf8') === text) return; } catch {}
  fs.writeFileSync(file + '.tmp', text, { mode: 0o644 }); fs.renameSync(file + '.tmp', file);
}
// Keeps a user within the number of sandboxes and the server within its memory, by removing that user's sandboxes
// that have been unused longest. A workspace of a shared environment survives this; only its processes stop.
async function makeRoom(owner, spec) {
  const all = await list(), lim = await memLimits();
  const age = c => lastUse.get(nameOf(c)) || c.Created * 1000;
  const mine = all.filter(c => c.Labels['sleutel.owner'] === owner).sort((a, b) => age(a) - age(b));
  const drop = async c => { await removeBox(nameOf(c), { scope: c.Labels['sleutel.scope'] }); mine.splice(mine.indexOf(c), 1); all.splice(all.indexOf(c), 1); };
  while (mine.length >= MAX_PER_USER) {
    const c = mine.find(x => !busy.has(nameOf(x)));
    if (!c) throw fail(429, `All ${MAX_PER_USER} of your sandboxes are running a command. Wait for one to finish.`);
    await drop(c);
  }
  const inUse = () => all.filter(c => c.State === 'running').reduce((n, c) => n + (+c.Labels['sleutel.mem'] || MEM), 0);
  while (inUse() + spec.memMb > lim.total) {
    const c = mine.find(x => x.State === 'running' && !busy.has(nameOf(x)));
    if (!c) throw fail(503, 'The server has no memory left for another sandbox right now. Try again in a few minutes.');
    await drop(c);
  }
}
// The disk limits of a user's other workspaces: what is in force now, or else what they were made with.
async function otherQuotas(name, owner) {
  const boxes = new Map();
  for (const v of await volumes(owner)) { const b = volBox(v); if (b !== name) boxes.set(b, (disks.get(b) || {}).quota || +(v.Labels || {})['sleutel.disk'] || 0); }
  return boxes;
}
async function quotaRoom(name, owner, quota) {
  const used = [...(await otherQuotas(name, owner)).values()].reduce((n, x) => n + x, 0);
  if (used + quota > MAX_USER_DISK) throw fail(507, `Your workspaces on the server may take ${MAX_USER_DISK} MB together, and ${used} MB of that is given to your other workspaces. Remove a workspace in Settings or lower the disk limit of this environment.`);
}
// Makes the two volumes of a workspace on disk. Returns true when the workspace was already there.
async function makeVolumes(name, owner, spec) {
  const kept = (await volumes(owner)).some(v => volBox(v) === name);
  if (!kept) {
    const n = (await otherQuotas(name, owner)).size, free = freeMb();
    if (n >= MAX_STORED) throw fail(507, `You already have ${n} workspaces stored on the server, which is the most allowed. Remove one in Settings first.`);
    if (free == null || free < MIN_FREE + 256) throw fail(507, 'The disk of the server is nearly full, so no new workspace can be made right now.');
    await quotaRoom(name, owner, spec.diskMb);
  }
  for (const s of VOLS) await docker('POST', '/volumes/create', { Name: `${name}-${s}`, Labels: { 'sleutel.sandbox': '1', 'sleutel.owner': owner, 'sleutel.env': spec.id, 'sleutel.scope': spec.scope, 'sleutel.disk': String(spec.diskMb) } });
  return kept;
}
// In a sandbox with "limited" network, this turns the proxy socket into an HTTP proxy on 127.0.0.1:3128.
const FORWARD = 'while :; do socat TCP4-LISTEN:3128,bind=127.0.0.1,reuseaddr,fork,max-children=128 UNIX-CONNECT:/run/egress/proxy.sock 2>/dev/null; sleep 1; done & exec sleep infinity';
function boxConfig(name, owner, spec) {
  const mb = 1048576, disk = spec.storage === 'disk', fsize = (disk ? Math.min(spec.diskMb, 4096) : 512) * mb;
  return {
    Image: spec.ref, Cmd: spec.net === 'limited' ? ['sh', '-c', FORWARD] : ['sleep', 'infinity'], User: USER, WorkingDir: '/workspace', Hostname: 'sandbox',
    Labels: { 'sleutel.sandbox': '1', 'sleutel.owner': owner, 'sleutel.env': spec.id, 'sleutel.scope': spec.scope, 'sleutel.spec': spec.hash, 'sleutel.net': spec.net,
      'sleutel.image': spec.image, 'sleutel.mem': String(spec.memMb), 'sleutel.disk': String(spec.diskMb), 'sleutel.idle': String(spec.idleMin) },
    HostConfig: {
      NetworkMode: spec.net === 'open' ? NET : 'none', Init: true, ReadonlyRootfs: true, CapDrop: ['ALL'], SecurityOpt: ['no-new-privileges'],
      Memory: spec.memMb * mb, MemorySwap: spec.memMb * mb, NanoCpus: Math.round(spec.cpus * 1e9), PidsLimit: spec.pids, OomScoreAdj: 500,
      Ulimits: [{ Name: 'nofile', Soft: 4096, Hard: 8192 }, { Name: 'fsize', Soft: fsize, Hard: fsize }],
      Tmpfs: { '/tmp': 'rw,exec,size=512m,mode=1777', ...(disk ? {} : { '/workspace': 'rw,exec,size=1g,uid=1000,gid=1000,mode=755', '/home/sandbox': 'rw,exec,size=512m,uid=1000,gid=1000,mode=755' }) },
      ...(disk ? { Mounts: [{ Type: 'volume', Source: `${name}-ws`, Target: '/workspace' }, { Type: 'volume', Source: `${name}-home`, Target: '/home/sandbox' },
        { Type: 'volume', Target: DISK_TMP, VolumeOptions: { Labels: { 'sleutel.tmp': '1' } } }] } : {}),               // no name: removed with the container
      ...(spec.net === 'limited' ? { Binds: [`${EGRESS_HOST}/${name}:/run/egress:ro`] } : {}),
      LogConfig: { Type: 'none', Config: {} }, RestartPolicy: { Name: 'no' },
    },
  };
}
async function ensure(owner, session, spec) {
  const name = boxName(owner, spec, session);
  try { return await ensureOnce(name, owner, spec); }
  catch (e) {
    // A container can stop under our hands (it was just killed, Docker restarted). When that is what happened, start over once.
    const info = Number.isInteger(e.code) ? null : await docker('GET', `/containers/${name}/json`).catch(() => null);
    if (!info || info.State.Running) throw e;
    return ensureOnce(name, owner, spec);
  }
}
async function ensureOnce(name, owner, spec) {
  let info = await docker('GET', `/containers/${name}/json`).catch(gone);
  // Something that needs a new container changed (image, network, limits): make it again. A workspace on disk stays.
  if (info && info.Config.Labels['sleutel.spec'] !== spec.hash) { await removeBox(name, { scope: 'shared' }); info = null; }
  if (info && !info.State.Running) { try { await docker('POST', `/containers/${name}/start`); info = await docker('GET', `/containers/${name}/json`); } catch { await removeBox(name, { scope: 'shared' }); info = null; } }
  if (!info) {
    making.add(name);
    let kept = true;                                                     // never remove a workspace that was there before
    try {
      await makeRoom(owner, spec);
      if (spec.net === 'limited') writePolicy(name, spec);
      if (spec.storage === 'disk') kept = await makeVolumes(name, owner, spec);
      await docker('POST', `/containers/create?name=${name}`, boxConfig(name, owner, spec));
      await docker('POST', `/containers/${name}/start`);
      info = await docker('GET', `/containers/${name}/json`);
    } catch (e) {
      await removeBox(name, { scope: kept ? 'shared' : spec.scope }).catch(() => {});
      throw e;
    } finally { making.delete(name); }
  } else if (spec.net === 'limited') writePolicy(name, spec);          // the list of hosts may have changed
  lastUse.set(name, Date.now()); idleMin.set(name, spec.idleMin);
  if (spec.storage === 'disk') await armDisk(name, owner, spec.diskMb);
  let st = started.get(name);
  if (!st || st.at !== info.State.StartedAt) {
    await prepare(name, spec);
    // up changes when the processes in the sandbox are gone (a new start), gen when its files are gone too.
    const up = hash(info.Id + info.State.StartedAt).slice(0, 12);
    const gen = spec.storage === 'disk' ? hash(name + ((await docker('GET', `/volumes/${name}-ws`)).CreatedAt || '')).slice(0, 12) : up;
    started.set(name, st = { at: info.State.StartedAt, since: Date.parse(info.State.StartedAt) || Date.now(), booted: false, gen, up });
  }
  return { name, gen: st.gen, up: st.up };
}
// Runs once for every start of a sandbox's container (also after this runner restarted: every step can be repeated).
async function prepare(name, spec) {
  // With the limited network, also wait until the egress proxy has opened this sandbox's socket (it looks twice a second).
  const door = spec.net === 'limited' ? ' && { command -v socat >/dev/null || exit 3; } && { n=0; until [ -S /run/egress/proxy.sock ]; do n=$((n+1)); [ $n -gt 80 ] && exit 4; sleep 0.1; done; }' : '';
  const r = await exec(name, ['sh', '-c', `umask 022; mkdir -p /workspace/data /workspace/out ${KEEP} ${TMP}${door}`], { limit: 256 });
  if (r.exit !== 0) {
    await removeBox(name, { scope: 'shared' });
    throw r.exit === 3 ? fail(409, 'The image of this environment cannot use the limited network (it has no socat). Rebuild the sandbox images with install.sh.')
      : r.exit === 4 ? fail(503, 'The network proxy on the server did not open up for this sandbox. Try again; if it keeps happening, look at the sleutel_egress container.')
        : fail(500, 'The sandbox could not be prepared.');
  }
  await boot(name, spec);
}

/* ---------------- setup and start scripts ---------------- */
// The scripts run in the background, as one "boot job" per start of the container, because setting up can take
// much longer than one request may. Its state lives in the sandbox: TMP is emptied at every start, KEEP is part of
// the home folder and so stays with a workspace on disk.
const TMP = '/tmp/.sleutel', KEEP = '/home/sandbox/.sleutel';
const BOOT_SH = `# Written by the Sleutel runner: the setup script (once per workspace), then the start script (every start).
# Both run in a login shell and stop at the first command that fails.
cd /workspace || exit 1
K=${KEEP}; T=${TMP}
if [ -f $T/setup.todo ]; then
  echo "== Setting up this environment"
  bash -lc 'set -e; . "$0"' $K/setup.sh; rc=$?
  if [ $rc -ne 0 ]; then echo "== The setup script stopped with exit code $rc"; cp $T/boot.log $K/setup.log 2>/dev/null; exit $rc; fi
  cp $T/setup.todo $K/setup.sha; rm -f $T/setup.todo
  echo "== Setup finished"
  cp $T/boot.log $K/setup.log 2>/dev/null
fi
if [ -s $T/start.sh ]; then
  echo "== Running the start script"
  bash -lc 'set -e; . "$0"' $T/start.sh; rc=$?
  if [ $rc -ne 0 ]; then echo "== The start script stopped with exit code $rc"; exit $rc; fi
fi
exit 0
`;
async function boot(name, spec) {
  const r = await exec(name, ['sh', '-c', `[ -f ${TMP}/boot.pid ] && echo started; cat ${KEEP}/setup.sha 2>/dev/null`], { limit: 4096 });
  const lines = r.stdout.toString().split('\n').map(x => x.trim()).filter(Boolean);
  if (lines[0] === 'started') return;                       // this start of the container already has its boot job
  const todo = !!spec.setup.trim() && !lines.length;        // set up once; a changed script runs again after a rebuild
  if (!todo && !spec.start.trim()) return;
  if (todo) { await put(name, `${KEEP}/setup.sh`, spec.setup); await put(name, `${TMP}/setup.todo`, hash(spec.setup).slice(0, 16) + '\n'); }
  await put(name, `${TMP}/start.sh`, spec.start.trim() ? spec.start : '');
  await put(name, `${TMP}/boot.sh`, BOOT_SH);
  await exec(name, ['bash', '-c', `echo $$ > ${TMP}/boot.pid; timeout -k 10 ${SETUP_MAX_MIN * 60} bash ${TMP}/boot.sh > ${TMP}/boot.log 2>&1; echo $? > ${TMP}/boot.exit`], { detach: true, env: userEnv(spec) });
}
// none: nothing to run / running / ok / failed (with the exit code). told: the failure was already reported once.
async function bootState(name) {
  const r = await exec(name, ['sh', '-c', `cd ${TMP} 2>/dev/null || { echo none; exit 0; }
if [ ! -f boot.exit ] && [ -f boot.pid ] && ! kill -0 "$(cat boot.pid)" 2>/dev/null; then sleep 1; [ -f boot.exit ] || echo 137 > boot.exit; fi
if [ -f boot.exit ]; then echo "done $(cat boot.exit)"; elif [ -f boot.pid ]; then echo running; else echo none; fi
[ -f boot.told ] && echo told || echo untold
tail -c 3000 boot.log 2>/dev/null`], { limit: 8192 });
  const text = r.stdout.toString('utf8'), nl1 = text.indexOf('\n'), nl2 = text.indexOf('\n', nl1 + 1);
  const first = (nl1 < 0 ? text : text.slice(0, nl1)).trim(), m = /^done (-?\d+)/.exec(first), log = nl2 < 0 ? '' : text.slice(nl2 + 1);
  if (m) return +m[1] === 0 ? { state: 'ok', log } : { state: 'failed', code: +m[1], log, told: text.slice(nl1 + 1, nl2).trim() === 'told' };
  return { state: first === 'running' ? 'running' : 'none', log };
}
async function waitBoot(name, ms) {
  const until = Date.now() + ms;
  for (;;) { const s = await bootState(name); if (s.state !== 'running' || Date.now() >= until) return s; await sleep(1500); }
}

/* ---------------- disk limit ---------------- */
// Docker volumes have no size limit of their own, so the runner watches workspaces on disk itself. It reads the free
// space of the server's disk every second or so (which costs nothing, through PROBE); when that drops, the sandboxes
// that may have caused it are measured with du. A sandbox that takes its workspace over the limit, or keeps writing
// when the server's disk has less than MIN_FREE_MB left, is stopped with everything that runs in it. So the limit
// is soft: what can be written in a few seconds may still get through. A workspace that is already over its limit
// can run commands, so that it can be cleaned up, as long as it does not grow further.
const SLACK_MB = 64;
function freeMb() { try { const s = fs.statfsSync(PROBE); return Math.floor(Number(s.bavail) * Number(s.bsize) / 1048576); } catch { return null; } }
const diskOk = () => MAX_DISK > 0 && freeMb() != null;
// One measurement at a time per sandbox. The free space is read before du starts, so that what is written while du
// runs counts as growth afterwards.
function measure(w) {
  if (w.du) return w.du;
  const t0 = Date.now(), free = freeMb();
  return w.du = exec(w.name, ['sh', '-c', `du -sxm /workspace /home/sandbox ${DISK_TMP} 2>/dev/null | awk '{s+=$1} END {print s+0}'`], { limit: 256, timeoutMs: 120000 }).then(r => {
    const text = r.stdout.toString().trim(), used = Number(text);
    if (!text || !Number.isFinite(used) || free == null) throw new Error('The size of the workspace could not be measured.');
    Object.assign(w, { used, free, at: Date.now(), duMs: Date.now() - t0, fails: 0 }); usage.set(w.name, used);
    return used;
  }).finally(() => { w.du = null; });
}
const overDisk = (w, used, free) => used > w.cap ? 'quota' : free != null && free < MIN_FREE && used > w.base + SLACK_MB ? 'server' : '';
const diskWhy = w => w.killed === 'server' ? 'the disk of the server is nearly full' : `its workspace went over the disk limit of ${w.quota} MB`;
async function stopDisk(w, why, used) {
  if (w.off) return;
  Object.assign(w, { killed: why, off: true, used }); usage.set(w.name, used); started.delete(w.name);
  console.error(`disk: stopped ${w.name}, ${why === 'quota' ? `workspace of ${used} MB over its limit of ${w.quota} MB` : `server disk nearly full (${freeMb()} MB free)`}`);
  await docker('POST', `/containers/${w.name}/kill`).catch(() => {});
  await Promise.race([docker('POST', `/containers/${w.name}/wait?condition=not-running`).catch(() => {}), sleep(10000)]);   // until it has really stopped
}
// Called before a sandbox with a workspace on disk gets work to do.
async function armDisk(name, owner, quota) {
  let w = disks.get(name);
  if (!w) w = { name, quota: 0, used: null, free: null, at: 0, duMs: 0, fails: 0, base: 0, cap: Infinity, killed: '', off: false, du: null };
  if (owner && w.quota !== quota) await quotaRoom(name, owner, quota);
  const free = freeMb(), guess = w.used == null || free == null ? null : w.used + Math.max(0, w.free - free);
  // The last measurement plus what the disk lost since then is the most it can hold now. Measure when that is not good enough.
  const used = guess == null || guess > quota - 4 * SLACK_MB || free < MIN_FREE + 1024 || Date.now() - w.at > 600000 ? await measure(w) : guess;
  // Over the limit is allowed (see above), far over it is not: that takes more than one command that got stopped.
  if (used > quota * 2 + 1024) throw fail(507, `This workspace holds ${used} MB, far more than its limit of ${quota} MB. Raise the disk limit of the environment, or reset its workspace in Settings.`);
  Object.assign(w, { quota, base: used, cap: Math.max(quota, used) + SLACK_MB, killed: '', off: false });
  disks.set(name, w);
  return w;
}
function watchDisks() {
  const free = freeMb(), now = Date.now(); if (free == null) return;
  for (const w of disks.values()) {
    if (w.off || w.du || w.used == null) continue;
    const grown = Math.max(0, w.free - free), guess = w.used + grown, over = overDisk(w, guess, free);
    // Measure at once when it may be over; while a command runs, as long as the disk changes; else after it clearly grew.
    const wait = over ? Math.max(500, 2 * w.duMs) : busy.has(w.name) && free !== w.free ? Math.max(10000, 6 * w.duMs) : grown >= 16 ? 30000 : Infinity;
    if (now - w.at < wait) continue;
    measure(w).then(used => { const why = overDisk(w, used, freeMb()); if (why) return stopDisk(w, why, used); }, e => {
      w.at = Date.now();
      if (e.status === 409 || e.status === 404) w.off = true;                   // not running any more
      else if (++w.fails >= 2 && over) return stopDisk(w, over, guess);          // cannot be measured and looks over: stop it
    }).catch(() => {});
  }
}
// For the answer to a command: where the workspace stands now.
async function diskReport(w) {
  if (!w.off && (freeMb() !== w.free || Date.now() - w.at > 60000)) {
    await Promise.race([measure(w).then(used => { const why = overDisk(w, used, freeMb()); if (why) return stopDisk(w, why, used); }).catch(() => {}), sleep(1500)]);
  }
  return { usedMb: w.used, quotaMb: w.quota, ...(w.killed ? { killed: w.killed } : {}) };
}

/* ---------------- extra software ---------------- */
// An environment can list extra packages (apt, pip, npm). They are installed once, in a container of their own that
// is then kept as an image; the sandboxes of the environment start from that image and are as locked down as any
// other, also when they have no network. The same list on the same base image gives the same image, whoever asks.
// That container works as root, but without anybody's files, on the firewalled sandbox network, and with only the
// rights a package manager needs. Of the request, only package names that were checked reach it.
const BUILD_SH = `set -e
export DEBIAN_FRONTEND=noninteractive PIP_ROOT_USER_ACTION=ignore PIP_PROGRESS_BAR=off PIP_NO_CACHE_DIR=1 PIP_DISABLE_PIP_VERSION_CHECK=1
export NPM_CONFIG_PROGRESS=false NPM_CONFIG_UPDATE_NOTIFIER=false NPM_CONFIG_FUND=false NPM_CONFIG_AUDIT=false NO_COLOR=1
show() { printf '%s' "$1" | tr '\\n' ' '; }
if [ -n "$APT_PKGS" ]; then
  echo "== System packages: $(show "$APT_PKGS")"
  apt-get update -q
  printf '%s\\n' "$APT_PKGS" | xargs -d '\\n' apt-get install -y -q --no-install-recommends
  rm -rf /var/lib/apt/lists/*
fi
if [ -n "$PIP_PKGS" ]; then
  echo "== Python packages: $(show "$PIP_PKGS")"
  printf '%s\\n' "$PIP_PKGS" | xargs -d '\\n' pip install --no-input
fi
if [ -n "$NPM_PKGS" ]; then
  echo "== npm packages: $(show "$NPM_PKGS")"
  printf '%s\\n' "$NPM_PKGS" | xargs -d '\\n' npm install -g --prefix /usr/local
fi
rm -rf /root/.cache /root/.npm /tmp/* /var/tmp/* 2>/dev/null || true
# Nothing in a sandbox may raise its rights: no file keeps a setuid or setgid bit.
find / -xdev -type f -perm /6000 -exec chmod a-s {} +
echo "== The software is installed"
`;
const BORN = Date.now(), INSTANCE = crypto.randomBytes(6).toString('hex');   // this start of the runner
const builds = new Map();                        // hash of a package list -> { state: running | failed, at, code, log }
const builtUse = new Map();                      // the same hash -> when an environment last asked for its image
let buildChain = Promise.resolve();              // one at a time
// Docker's log stream without a terminal: frames of [stream, 0, 0, 0, length in 4 bytes] and then the text.
function unframe(buf) {
  const out = [];
  for (let i = 0; i + 8 <= buf.length;) { const n = buf.readUInt32BE(i + 4); out.push(buf.subarray(i + 8, i + 8 + n)); i += 8 + n; }
  return Buffer.concat(out).toString('utf8');
}
const buildLog = name => docker('GET', `/containers/${name}/logs?stdout=1&stderr=1&tail=40`, undefined, true).then(b => unframe(b).slice(-3000), () => '');
// Removes images with extra software that no sandbox uses: those made on a sandbox image that is gone or has
// changed since (no environment can ask for them again), those nobody asked for in BUILT_KEEP_DAYS, and, when room
// is needed, the ones unused longest. Returns how many are left.
async function cleanBuilt(need = 0) {
  const all = await docker('GET', `/images/json?filters=${encodeURIComponent(JSON.stringify({ label: ['sleutel.built=1'] }))}`);
  const used = new Set((await docker('GET', '/containers/json?all=1')).map(c => c.ImageID));
  const bases = new Set([...(await images()).values()].map(x => x.print).filter(Boolean));
  const orphan = im => { const base = (im.Labels || {})['sleutel.base']; return !!base && bases.size > 0 && !bases.has(base); };
  const tagOf = im => ((im.RepoTags || []).find(t => t.startsWith(BUILT + ':')) || '').slice(BUILT.length + 1);
  const last = im => builtUse.get(tagOf(im)) || Math.max(BORN, im.Created * 1000);   // unknown after a restart: counted from then
  let left = all.length;
  for (const im of all.filter(im => !used.has(im.Id)).sort((a, b) => orphan(b) - orphan(a) || last(a) - last(b))) {
    if (!orphan(im) && Date.now() - last(im) <= BUILT_KEEP_DAYS * 86400000 && left + need <= MAX_BUILT) continue;
    await docker('DELETE', `/images/${im.Id}`).then(() => { left--; }, () => {});
  }
  return left;
}
async function build(spec, st) {
  const b = spec.build, name = `sbx-build-${b.hash}`, mb = 1048576;
  try {
    if (await cleanBuilt(1) >= MAX_BUILT) throw fail(507, `The server keeps at most ${MAX_BUILT} images with extra software, and all of them are in use by sandboxes. Remove sandboxes that are not needed any more.`);
    const free = freeMb(); if (free != null && free < MIN_FREE + 1024) throw fail(507, 'The disk of the server is nearly full, so the extra software cannot be installed right now.');
    await docker('DELETE', `/containers/${name}?force=1&v=1`).catch(() => {});             // left by a runner that was stopped halfway
    const mem = Math.min((await memLimits()).one, 2048);
    await docker('POST', `/containers/create?name=${name}`, {
      Image: b.baseId, User: '0:0', WorkingDir: '/', Cmd: ['sh', '-c', BUILD_SH],
      Env: [`APT_PKGS=${b.apt.join('\n')}`, `PIP_PKGS=${b.pip.join('\n')}`, `NPM_PKGS=${b.npm.join('\n')}`],
      Labels: { 'sleutel.sandbox.image': '', 'sleutel.runner': INSTANCE },   // the image made from this is not one to pick from the list
      HostConfig: {
        NetworkMode: NET, Init: true, CapDrop: ['ALL'], CapAdd: ['CHOWN', 'DAC_OVERRIDE', 'FOWNER', 'FSETID', 'SETGID', 'SETUID', 'KILL', 'SYS_CHROOT', 'SETFCAP'], SecurityOpt: ['no-new-privileges'],
        Memory: mem * mb, MemorySwap: mem * mb, NanoCpus: Math.round(MAX_CPUS * 1e9), PidsLimit: 512,
        LogConfig: { Type: 'json-file', Config: { 'max-size': '2m', 'max-file': '1' } }, RestartPolicy: { Name: 'no' },
      },
    });
    await docker('POST', `/containers/${name}/start`);
    const until = Date.now() + BUILD_MAX_MIN * 60000;
    let info, why = '';
    for (;;) {
      await sleep(1000);
      info = await docker('GET', `/containers/${name}/json`);
      st.log = await buildLog(name);
      if (!info.State.Running) break;
      const f = freeMb();
      why = Date.now() > until ? `installing took longer than ${BUILD_MAX_MIN} minutes` : f != null && f < MIN_FREE ? 'the disk of the server is nearly full' : '';
      if (why) { await docker('POST', `/containers/${name}/kill`).catch(() => {}); throw fail(500, `Stopped, because ${why}.`); }
    }
    if (info.State.ExitCode !== 0) { Object.assign(st, { state: 'failed', code: info.State.ExitCode, at: Date.now() }); return; }
    const changes = [`USER ${USER}`, 'WORKDIR /workspace', 'CMD ["sleep","infinity"]', 'LABEL sleutel.built=1', `LABEL sleutel.base=${b.basePrint}`].map(c => 'changes=' + encodeURIComponent(c)).join('&');
    await docker('POST', `/commit?container=${name}&repo=${BUILT}&tag=${b.hash}&${changes}`, {});
    builds.delete(b.hash);
  } catch (e) {
    if (!Number.isInteger(e.code)) console.error('build', e.message);
    Object.assign(st, { state: 'failed', code: 1, at: Date.now(), log: (st.started && st.log ? st.log.trimEnd() + '\n' : '') + '== ' + (Number.isInteger(e.code) ? e.message : 'The software could not be installed: ' + String(e.message).slice(0, 200)) });
  } finally { await docker('DELETE', `/containers/${name}?force=1&v=1`).catch(() => {}); }
}
// null when the image of this environment is there, else how installing its software stands.
async function builtReady(spec) {
  const b = spec.build; builtUse.set(b.hash, Date.now());
  if (await docker('GET', `/images/${spec.ref}/json`).catch(gone)) return null;
  let st = builds.get(b.hash);
  if (!st || (st.state === 'failed' && Date.now() - st.at > 120000)) {                    // what failed is tried again after two minutes
    st = { state: 'running', at: Date.now(), code: 0, started: false, log: 'Waiting until the software of another environment is installed.' };
    builds.set(b.hash, st);
    buildChain = buildChain.then(() => { st.started = true; st.log = ''; return build(spec, st); }).catch(() => {});
  }
  return st;
}

/* ---------------- running things ---------------- */
const safeName = n => String(n || 'file').split(/[\\/]/).pop().replace(/[^\w.\- ()]+/g, '_').slice(0, 120) || 'file';
async function putFiles(name, files) {
  for (const f of (files || []).slice(0, 30)) {
    const bytes = Buffer.from(String(f.b64 || ''), 'base64'); if (!bytes.length || bytes.length > 25e6) continue;
    await exec(name, ['sh', '-c', 'umask 022; cat > "/workspace/data/$1"', '_', safeName(f.name)], { stdin: bytes });
  }
}
async function outFiles(name) {
  const r = await exec(name, ['sh', '-c', 'cd /workspace/out 2>/dev/null && find . -maxdepth 3 -type f -size -50M -printf "%s\\t%P\\n" | head -50'], { limit: 64 * 1024 });
  return r.stdout.toString().split('\n').filter(Boolean).map(l => { const [s, ...p] = l.split('\t'); return { path: p.join('\t'), size: +s }; });
}
// Destinations the egress proxy refused since a moment in time, for the answer to the model.
function blockedSince(name, t0) {
  try {
    const seen = [];
    for (const l of fs.readFileSync(path.join(EGRESS_DIR, name, 'blocked.log'), 'utf8').split('\n')) { const [ts, host] = l.split(' '); if (+ts >= t0 && host && !seen.includes(host)) seen.push(host); }
    return seen.slice(0, 20);
  } catch { return []; }
}
// A sandbox that has used up its processes (a runaway command) cannot even be asked to clean up. This one process
// stops everything in it except what the runner started with the container, which is all that is in session 1.
const SWEEP = `import os, signal, time
me = os.getpid()
for _ in range(60):
    left = 0
    for p in os.listdir('/proc'):
        if not p.isdigit() or int(p) in (1, me): continue
        try:
            if int(open('/proc/' + p + '/stat').read().rsplit(')', 1)[1].split()[3]) == 1: continue
            os.kill(int(p), signal.SIGKILL); left += 1
        except Exception: pass
    if not left: break
    time.sleep(0.05)
`;
const crowded = name => docker('GET', `/containers/${name}/stats?stream=false&one-shot=true`).then(x => { const p = x.pids_stats || {}; return p.limit > 0 && p.current >= p.limit - 2; }, () => false);
async function sweep(name, spec) {
  console.error(`sweep: ${name} was out of processes`);
  const r = await exec(name, ['python3', '-c', SWEEP], { limit: 256, timeoutMs: 20000 }).catch(() => null);
  if (!r || r.exit !== 0) {                                   // an image without Python: start the container again instead
    started.delete(name); await docker('POST', `/containers/${name}/restart?t=1`).catch(() => {});
    throw fail(503, 'The sandbox had run out of processes and was restarted. Run the command again.');
  }
  // What the start script had started is gone too: run it again.
  await exec(name, ['rm', '-f', `${TMP}/boot.pid`, `${TMP}/boot.exit`, `${TMP}/boot.told`]);
  const st = started.get(name); if (st) st.booted = false;
  await boot(name, spec);
}
// The one who asked can leave while a command waits or runs (the user pressed Stop, the page was closed). ctl says
// so: { gone, stop }. A command that has not started is then not started, and one that runs is stopped.
const cancelled = ctl => { if (ctl && ctl.gone) throw fail(499, 'The request was cancelled.'); };
async function run(b, spec, ctl) {
  const name = boxName(b.owner, spec, b.session);
  cancelled(ctl);
  if (spec.build) {                                           // its image first; the command waits, like during a setup script
    const st = await builtReady(spec);
    if (st) return { env: spec.id, step: 'image', setup: st.state === 'failed' ? 'failed' : 'running', ...(st.state === 'failed' ? { code: st.code } : {}), log: st.log };
  }
  try { return await runOnce(b, spec, false, ctl); }
  catch (e) {
    const w = disks.get(name);
    if (w && w.killed) throw fail(507, `The sandbox was stopped because ${diskWhy(w)}. The files in it are kept.`);
    if (Number.isInteger(e.code) || !(await crowded(name))) throw e;
    await sweep(name, spec);                                  // the command had not started yet
    return runOnce(b, spec, true, ctl);
  }
}
// Stops a command that is running: its shell wrote "<mark> <pid>" before it became "timeout", which leads a process
// group of its own. The whole group gets the signal, so what the command started in the foreground goes with it;
// jobs of the "job" helper have a group of their own and stay.
const STOP_SH = `i=0; p=
while [ $i -lt 30 ]; do { read -r m p < "$1"; } 2>/dev/null; [ "$m" = "$2" ] && break; p=; sleep 0.1; i=$((i+1)); done
case "$p" in ''|*[!0-9]*) exit 0;; esac
kill -TERM "-$p" 2>/dev/null || kill -TERM "$p" 2>/dev/null
exit 0`;
async function runOnce(b, spec, swept, ctl) {
  const began = Date.now(), { name, gen, up } = await ensure(b.owner, b.session, spec);
  const about = { box: name, env: spec.id, gen, up }, w = disks.get(name);
  // The client left files out because it sent them before, but to a workspace that is gone by now: ask for them.
  if (+b.has > 0 && b.gen !== gen) return { ...about, resend: true };
  if (b.files && b.files.length) await putFiles(name, b.files);
  const t = Math.max(1, Math.min(+b.timeout || 60, 600));
  // Scripts first. Waiting for them and running the command must fit in one request together; if not, the
  // command is left for the next request, so that every request ends in time.
  const st = started.get(name);
  if (st && !st.booted) {
    // What the scripts could not reach is the first thing to know when they fail.
    const refused = () => { const hosts = spec.net === 'limited' ? blockedSince(name, st.since) : []; return hosts.length ? { blocked: hosts } : {}; };
    let bs = await bootState(name);
    if (bs.state === 'running') {
      bs = await waitBoot(name, 20000); lastUse.set(name, Date.now());
      if (bs.state === 'running' || (bs.state !== 'failed' && Date.now() - began + t * 1000 > 85000)) return { ...about, setup: bs.state === 'running' ? 'running' : 'ready', log: bs.log, ...refused() };
    }
    if (bs.state === 'failed' && !bs.told) { await exec(name, ['touch', `${TMP}/boot.told`]); return { ...about, setup: 'failed', code: bs.code, log: bs.log, ...refused() }; }
    st.booted = true;
  }
  // The command starts in the start folder of the environment, or in /workspace when that folder is not there (yet).
  const script = (spec.workdir !== '/workspace' ? `cd '${spec.workdir}' 2>/dev/null\n` : '') + String(b.command);
  // The shell only notes who it is (without starting anything, which a sandbox that is out of processes could not) and then becomes "timeout".
  const mark = crypto.randomBytes(8).toString('hex'), pidFile = `${TMP}/cmd.pid`;
  const t0 = Date.now(), go = () => exec(name, ['sh', '-c', `{ echo "${mark} $$" > ${pidFile}; } 2>/dev/null; exec timeout -k 3 "$0" bash -lc "$1"`, String(t), script], { timeoutMs: (t + 15) * 1000, env: userEnv(spec) });
  cancelled(ctl);
  if (ctl) ctl.stop = () => { ctl.stop = null; exec(name, ['sh', '-c', STOP_SH, '_', pidFile, mark], { limit: 256, timeoutMs: 15000 }).catch(() => {}); };
  let r;
  try { r = await go(); } finally { if (ctl) ctl.stop = null; }
  if (!swept && r.exit && /fork/.test(r.stderr) && /Resource temporarily unavailable|Cannot allocate memory/.test(r.stderr) && await crowded(name)) {
    const untouched = r.exit === 125 && !r.stdout.length;     // "timeout" itself could not start the command
    await sweep(name, spec); swept = true;
    if (untouched && !(ctl && ctl.gone)) r = await go();
  }
  lastUse.set(name, Date.now());
  const disk = w ? await diskReport(w) : null, killed = !!(w && w.killed);
  const blocked = spec.net === 'limited' ? blockedSince(name, t0) : [];
  return { ...about, stdout: r.stdout.toString('utf8'), stderr: r.stderr.toString('utf8'), exit: r.exit == null ? (killed ? 137 : 124) : r.exit, timedOut: !killed && (r.exit === 124 || r.late), cut: r.cut, ms: Date.now() - t0,
    files: killed ? [] : await outFiles(name).catch(() => []), ...(disk ? { disk } : {}), ...(blocked.length ? { blocked } : {}), ...(swept ? { swept: true } : {}) };
}
// A sandbox or stored workspace of this user, or a 404.
async function owned(owner, box) {
  if (!BOX.test(box || '')) throw fail(400, 'box');
  const info = await docker('GET', `/containers/${box}/json`).catch(gone);
  if (info && info.Config.Labels['sleutel.owner'] === owner) return info;
  throw fail(404, 'not found');
}
async function readFile({ owner, box, path: p0 }) {
  await owned(owner, box);
  const p = String(p0 || '').replace(/^\/+/, '');
  if (!p || p.split('/').some(x => x === '..' || x === '')) throw fail(400, 'bad path');
  const r = await exec(box, ['cat', '--', '/workspace/out/' + p], { limit: 50 * 1024 * 1024 });
  if (r.exit !== 0) throw fail(404, 'not found');
  lastUse.set(box, Date.now());
  return r.stdout;
}
async function bootLog({ owner, box }) {
  const info = await owned(owner, box);
  if (!info.State.Running) return { state: 'stopped', log: '' };
  const bs = await bootState(box);
  if (bs.log) return { state: bs.state, code: bs.code, log: bs.log };
  const kept = await exec(box, ['sh', '-c', `tail -c 3000 ${KEEP}/setup.log 2>/dev/null`], { limit: 8192 });
  return { state: bs.state, log: kept.stdout.toString('utf8') };
}
// Removes sandboxes of a user: one (box), those of one environment (env), or all. Workspaces of shared
// environments are only removed with wipe.
async function stop({ owner, box, env, wipe }) {
  const want = (name, labels) => box ? name === box : env ? (labels || {})['sleutel.env'] === env : true, done = new Set();
  for (const c of await list(owner)) if (want(nameOf(c), c.Labels)) { await removeBox(nameOf(c), { scope: c.Labels['sleutel.scope'], wipe: !!wipe }); done.add(nameOf(c)); }
  for (const v of await volumes(owner)) {
    const n = volBox(v);
    if (want(n, v.Labels) && (wipe || (v.Labels || {})['sleutel.scope'] !== 'shared') && !making.has(n)) await docker('DELETE', `/volumes/${v.Name}`).then(() => { done.add(n); usage.delete(n); }, () => {});
  }
  return { ok: true, removed: done.size };
}
// Memory a sandbox holds right now, in MB, without what the kernel only keeps as a cache of files.
const memUse = name => docker('GET', `/containers/${name}/stats?stream=false&one-shot=true`).then(x => {
  const m = x.memory_stats || {}, st = m.stats || {}, cache = st.inactive_file != null ? st.inactive_file : st.total_inactive_file || 0;
  return m.usage ? Math.max(0, Math.round((m.usage - cache) / 1048576)) : null;
}, () => null);
// What this server offers, its limits, and the user's sandboxes and stored workspaces.
async function status({ owner, detail }) {
  const imgs = [...(await images()).values()].filter(x => !x.missing).map(({ ref, id, missing, ...x }) => x), lim = await memLimits();
  const cs = await list(owner), vs = await volumes(owner), out = new Map();
  for (const c of cs) {
    const n = nameOf(c), L = c.Labels || {}, w = disks.get(n);
    out.set(n, { box: n, env: L['sleutel.env'] || 'default', scope: L['sleutel.scope'] || 'chat', state: c.State === 'running' ? 'running' : 'stopped', net: L['sleutel.net'] || '', image: L['sleutel.image'] || 'base',
      memMb: +L['sleutel.mem'] || MEM, idleMin: idleMin.get(n) || +L['sleutel.idle'] || IDLE_MIN, created: c.Created * 1000, lastUse: lastUse.get(n) || null, busy: busy.has(n), ...(+L['sleutel.disk'] ? { diskMb: (w && w.quota) || +L['sleutel.disk'] } : {}) });
  }
  for (const v of vs) {
    const n = volBox(v), L = v.Labels || {};
    if (!out.has(n)) out.set(n, { box: n, env: L['sleutel.env'] || 'default', scope: L['sleutel.scope'] || 'chat', state: 'stored', diskMb: +L['sleutel.disk'] || 0 });
    if (usage.has(n)) out.get(n).usedMb = usage.get(n);         // as last measured; unknown after a restart of this runner
  }
  if (detail) await Promise.all([...out.values()].filter(o => o.state === 'running').map(async o => {
    const [setup, used] = await Promise.all([bootState(o.box).then(x => x.state, () => 'none'), memUse(o.box)]);
    o.setup = setup; if (used != null) o.usedMemMb = used;
  }));
  return { ok: true, images: imgs, nets: nets(), storage: ['ram', ...(diskOk() ? ['disk'] : [])], sandboxes: [...out.values()],
    features: ['workdir', 'usage', 'stop', ...(MAX_BUILT > 0 ? ['packages'] : [])],
    limits: { memMb: lim.one, cpus: MAX_CPUS, pids: MAX_PIDS, diskMb: MAX_DISK, userDiskMb: MAX_USER_DISK, workspaces: MAX_STORED, idleMin: MAX_IDLE, perUser: MAX_PER_USER, commandSec: 600, jobMin: JOB_MAX_MIN, setupMin: SETUP_MAX_MIN, packages: MAX_PKGS, buildMin: BUILD_MAX_MIN },
    defaults: { memMb: Math.min(MEM, lim.one), cpus: CPUS, pids: 256, diskMb: Math.min(2048, MAX_DISK), idleMin: IDLE_MIN } };
}

/* ---------------- cleaning up ---------------- */
// Something in the sandbox is still working: its scripts, or a background job started with the "job" helper.
const active = name => exec(name, ['sh', '-c', `for p in ${TMP}/boot.pid /tmp/.jobs/*.pid; do [ -f "$p" ] && kill -0 "$(cat "$p")" 2>/dev/null && [ ! -f "\${p%.pid}.exit" ] && exit 0; done; exit 1`], { limit: 1024, timeoutMs: 20000 }).then(r => r.exit === 0, () => false);
async function reap() {
  const now = Date.now(), cs = await list(), names = new Set(cs.map(nameOf));
  for (const c of cs) {
    const n = nameOf(c), L = c.Labels || {}, idle = (idleMin.get(n) || +L['sleutel.idle'] || IDLE_MIN) * 60000, free = !busy.has(n) && !making.has(n);
    if (!lastUse.has(n)) lastUse.set(n, now);                  // this runner restarted: give it a full idle period
    const since = now - lastUse.get(n);
    if (since > idle && free && !(c.State === 'running' && since <= idle + JOB_MAX_MIN * 60000 && await active(n))) { await removeBox(n, { scope: L['sleutel.scope'] }); names.delete(n); continue; }
    // After a restart of this runner: pick up the watch on workspaces that something may still be writing to.
    if (c.State === 'running' && +L['sleutel.disk'] && !disks.has(n) && free) await armDisk(n, null, +L['sleutel.disk']).catch(() => {});
  }
  // Left-overs: workspaces of per-chat sandboxes that are gone, and proxy folders without a sandbox.
  for (const v of await volumes()) {
    const n = volBox(v);
    if ((v.Labels || {})['sleutel.scope'] !== 'shared' && !names.has(n) && !making.has(n)) await docker('DELETE', `/volumes/${v.Name}`).then(() => usage.delete(n), () => {});
  }
  // A volume for temporary files goes with its container. One that stayed behind (a container removed by hand) goes here.
  const stray = await docker('GET', `/volumes?filters=${encodeURIComponent(JSON.stringify({ label: ['sleutel.tmp=1'], dangling: ['true'] }))}`).catch(() => ({}));
  for (const v of stray.Volumes || []) if (now - (Date.parse(v.CreatedAt) || 0) > 600000) await docker('DELETE', `/volumes/${v.Name}`).catch(() => {});
  // Containers that were installing software for a runner that is gone, and images with software nobody uses.
  const left = await docker('GET', `/containers/json?all=1&filters=${encodeURIComponent(JSON.stringify({ name: ['sbx-build-'] }))}`).catch(() => []);
  for (const c of left) {
    if (!nameOf(c).startsWith('sbx-build-')) continue;
    const st = builds.get(nameOf(c).slice('sbx-build-'.length)), mine = (c.Labels || {})['sleutel.runner'] === INSTANCE;
    // One of this start that is not known as running is a left-over. One of another start may belong to a second
    // runner on the same Docker (a test machine): that one only goes when it is older than installing may take.
    if (mine ? !(st && st.state === 'running') : now - c.Created * 1000 > (BUILD_MAX_MIN + 5) * 60000) await docker('DELETE', `/containers/${c.Id}?force=1&v=1`).catch(() => {});
  }
  if (MAX_BUILT > 0) await cleanBuilt().catch(() => {});
  let dirs = []; try { dirs = fs.readdirSync(EGRESS_DIR); } catch {}
  for (const d of dirs) if (BOX.test(d) && !names.has(d) && !making.has(d)) forget(d);
  for (const k of [...lastUse.keys()]) if (!names.has(k) && !making.has(k)) forget(k);
}

/* ---------------- HTTP ---------------- */
const OWNER = /^[a-f0-9]{8,64}$/, SESSION = /^[A-Za-z0-9_-]{4,64}$/, ENV_ID = /^[A-Za-z0-9_-]{1,40}$/;
function body(req) {
  return new Promise((resolve, reject) => { const c = []; let n = 0; req.on('data', d => { n += d.length; if (n > 60e6) { reject(new Error('too large')); req.destroy(); } else c.push(d); }); req.on('end', () => { try { resolve(JSON.parse(Buffer.concat(c).toString() || '{}')); } catch { reject(fail(400, 'bad json')); } }); });
}
const send = (res, code, obj) => { if (res.destroyed) return; res.writeHead(code, { 'content-type': 'application/json' }); res.end(JSON.stringify(obj)); };
// One command at a time per sandbox: a second request for the same sandbox waits for the first.
function queued(key, fn) {
  const prev = busy.get(key) || Promise.resolve(), p = prev.catch(() => {}).then(fn);
  busy.set(key, p);
  return p.finally(() => { if (busy.get(key) === p) busy.delete(key); });
}
const server = http.createServer(async (req, res) => {
  try {
    if (req.url === '/health') return send(res, 200, { ok: true });
    const tok = String(req.headers['x-runner-token'] || '');
    if (tok.length !== TOKEN.length || !crypto.timingSafeEqual(Buffer.from(tok), Buffer.from(TOKEN))) return send(res, 401, { error: 'no' });
    if (req.method !== 'POST') return send(res, 405, { error: 'POST only' });
    const b = await body(req);
    if (!OWNER.test(b.owner || '')) return send(res, 400, { error: 'owner' });
    if (req.url === '/status') return send(res, 200, await status(b));
    if (req.url === '/stop') {
      if (b.box != null && !BOX.test(b.box)) return send(res, 400, { error: 'box' });
      if (b.env != null && !ENV_ID.test(b.env)) return send(res, 400, { error: 'env' });
      return send(res, 200, await stop(b));
    }
    // An older page names the chat instead of the sandbox; that means the chat's sandbox of the default environment.
    if (req.url === '/file' && b.box == null && SESSION.test(b.session || '')) b.box = boxName(b.owner, { id: 'default', scope: 'chat' }, b.session);
    if (req.url === '/file') { const buf = await readFile(b); res.writeHead(200, { 'content-type': 'application/octet-stream', 'content-length': buf.length }); return res.end(buf); }
    if (req.url === '/log') return send(res, 200, await bootLog(b));
    if (req.url === '/run') {
      if (!SESSION.test(b.session || '')) return send(res, 400, { error: 'session' });
      if (typeof b.command !== 'string' || !b.command.trim() || b.command.length > 100000) return send(res, 400, { error: 'command' });
      const spec = await normSpec(b.env, !!b.internet);
      const ctl = { gone: false, stop: null };
      res.on('close', () => { if (!res.writableEnded) { ctl.gone = true; if (ctl.stop) ctl.stop(); } });
      return send(res, 200, await queued(boxName(b.owner, spec, b.session), () => run(b, spec, ctl)));
    }
    send(res, 404, { error: 'not found' });
  } catch (e) {
    const known = Number.isInteger(e.code) && e.code >= 400 && e.code < 600;
    if (!known) console.error(e.message);
    send(res, known ? e.code : 500, { error: known ? e.message : 'The sandbox could not run this: ' + String(e.message).slice(0, 200) });
  }
});
if (require.main === module) {
  setInterval(() => reap().catch(e => console.error('reap', e.message)), 60000);
  setInterval(watchDisks, 750);
  server.listen(PORT, () => console.log(`sleutel-runner on ${PORT}, image ${IMAGE}, open network: ${ALLOW_OPEN ? 'yes' : 'off'}, limited network: ${EGRESS_HOST ? 'when the egress proxy runs' : 'not installed'}, workspaces on disk: ${diskOk() ? 'yes' : 'no'}`));
}
// For the tests: the checks on an environment, with the images and memory of a pretend server.
module.exports = { normSpec, boxName, userEnv, boxConfig, pretend: o => { imageCache = { at: Infinity, map: new Map(o.images.map(i => [i.key, i])) }; hostMem = o.memMb; } };
