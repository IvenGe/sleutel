'use strict';
// Sleutel sandbox runner: runs shell commands for the chat model in throw-away, locked-down Docker containers.
// Only sleutel_api talks to this service (private Docker network + shared token). No dependencies.
//
// Every chat gets its own container from the image SANDBOX_IMAGE:
//   - non-root user 1000, all capabilities dropped, no-new-privileges, read-only root file system
//   - /workspace, /tmp and the home folder are RAM disks with a size limit (nothing is written to the host disk)
//   - memory, CPU and process limits; no network, or (if allowed) a separate network that the host firewall
//     keeps away from the VPS itself and private addresses
//   - removed after IDLE_MIN minutes without use; at most MAX_PER_USER per user
// The Docker socket is mounted into this container only; the sandboxes never see it.

const http = require('http');
const net = require('net');
const crypto = require('crypto');

const PORT = +(process.env.PORT || 8790);
const SOCK = process.env.DOCKER_SOCK || '/var/run/docker.sock';
const TOKEN = process.env.RUNNER_TOKEN || '';
const IMAGE = process.env.SANDBOX_IMAGE || 'sleutel-sandbox';
const NET = process.env.SANDBOX_NETWORK || 'sleutel_sandbox';
const IDLE_MIN = +(process.env.IDLE_MIN || 60);
const MAX_PER_USER = +(process.env.MAX_PER_USER || 3);
const MEM = +(process.env.SANDBOX_MEM_MB || 1024);
const CPUS = +(process.env.SANDBOX_CPUS || 1);
const MAX_OUT = 512 * 1024;
if (!TOKEN) { console.error('RUNNER_TOKEN is required'); process.exit(1); }

/* ---------------- Docker Engine API over the unix socket ---------------- */
function docker(method, path, body, raw) {
  return new Promise((resolve, reject) => {
    const data = body === undefined ? null : Buffer.from(JSON.stringify(body));
    const req = http.request({ socketPath: SOCK, method, path: '/v1.41' + path, headers: { host: 'docker', ...(data ? { 'content-type': 'application/json', 'content-length': data.length } : {}) } }, res => {
      const chunks = []; res.on('data', c => chunks.push(c));
      res.on('end', () => {
        const buf = Buffer.concat(chunks);
        if (res.statusCode >= 400) return reject(Object.assign(new Error(`docker ${method} ${path}: ${res.statusCode} ${buf.toString().slice(0, 300)}`), { status: res.statusCode }));
        if (raw) return resolve(buf);
        try { resolve(buf.length ? JSON.parse(buf) : {}); } catch { resolve({}); }
      });
    });
    req.on('error', reject); if (data) req.write(data); req.end();
  });
}
// Starts an exec and returns { stdout, stderr } (Buffers). stdin (Buffer) is written and closed.
function execStream(id, stdin, limit = MAX_OUT, timeoutMs = 120000) {
  return new Promise((resolve, reject) => {
    const s = net.connect({ path: SOCK, allowHalfOpen: true });
    const body = JSON.stringify({ Detach: false, Tty: false });
    let head = Buffer.alloc(0), headDone = false, rest = Buffer.alloc(0);
    const out = [[], []], size = [0, 0]; let cut = false;
    const timer = setTimeout(() => { s.destroy(); finish(); }, timeoutMs);
    let done = false; const finish = () => { if (done) return; done = true; clearTimeout(timer); resolve({ stdout: Buffer.concat(out[0]), stderr: Buffer.concat(out[1]), cut }); };
    s.on('connect', () => {
      s.write(`POST /v1.41/exec/${id}/start HTTP/1.1\r\nHost: docker\r\nContent-Type: application/json\r\nConnection: Upgrade\r\nUpgrade: tcp\r\nContent-Length: ${Buffer.byteLength(body)}\r\n\r\n${body}`);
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
        if (status >= 400) { clearTimeout(timer); s.destroy(); return reject(new Error('exec start failed ' + status + ' ' + head.toString().slice(0, 200))); }
        headDone = true; rest = head.subarray(i + 4);
        if (stdin && stdin.length) s.write(stdin); s.end();   // EOF for the command's stdin
        frames(); return;
      }
      rest = Buffer.concat([rest, d]); frames();
    });
    s.on('end', finish); s.on('close', finish); s.on('error', e => { if (!done) { clearTimeout(timer); done = true; reject(e); } });
  });
}
async function exec(id, cmd, { stdin, user = '1000:1000', timeoutMs, limit, env } = {}) {
  const e = await docker('POST', `/containers/${id}/exec`, { AttachStdin: !!stdin, AttachStdout: true, AttachStderr: true, Tty: false, Cmd: cmd, User: user, WorkingDir: '/workspace',
    Env: ['HOME=/home/sandbox', 'LANG=C.UTF-8', 'PYTHONUNBUFFERED=1', 'PIP_USER=1', 'PATH=/home/sandbox/.local/bin:/usr/local/bin:/usr/bin:/bin', 'MPLBACKEND=Agg', ...(env || [])] });
  const r = await execStream(e.Id, stdin, limit, timeoutMs);
  const info = await docker('GET', `/exec/${e.Id}/json`);
  return { ...r, exit: info.ExitCode };
}

/* ---------------- sandboxes ---------------- */
const lastUse = new Map();                       // container name -> time
const nameOf = (owner, session) => 'sbx-' + crypto.createHash('sha256').update(owner + ':' + session).digest('hex').slice(0, 20);
const busy = new Map();                          // container name -> promise (one command at a time per chat)
async function list(owner) {
  const f = encodeURIComponent(JSON.stringify({ label: ['sleutel.sandbox=1', ...(owner ? [`sleutel.owner=${owner}`] : [])] }));
  return docker('GET', `/containers/json?all=1&filters=${f}`);
}
async function remove(id) { try { await docker('DELETE', `/containers/${id}?force=1&v=1`); } catch {} }
async function ensure(owner, session, internet) {
  const name = nameOf(owner, session);
  let info = null; try { info = await docker('GET', `/containers/${name}/json`); } catch (e) { if (e.status !== 404) throw e; }
  const wantNet = internet ? NET : 'none';
  if (info && info.HostConfig && info.HostConfig.NetworkMode !== wantNet) { await remove(name); info = null; }   // internet setting changed: fresh sandbox
  if (info && !info.State.Running) { try { await docker('POST', `/containers/${name}/start`); } catch { await remove(name); info = null; } }
  let fresh = false;
  if (!info) {
    const mine = (await list(owner)).sort((a, b) => (lastUse.get(a.Names[0].slice(1)) || a.Created * 1000) - (lastUse.get(b.Names[0].slice(1)) || b.Created * 1000));
    while (mine.length >= MAX_PER_USER) await remove(mine.shift().Id);
    await docker('POST', `/containers/create?name=${name}`, {
      Image: IMAGE, Cmd: ['sleep', 'infinity'], User: '1000:1000', WorkingDir: '/workspace', Hostname: 'sandbox',
      Labels: { 'sleutel.sandbox': '1', 'sleutel.owner': owner },
      HostConfig: {
        NetworkMode: wantNet, Init: true, ReadonlyRootfs: true, CapDrop: ['ALL'], SecurityOpt: ['no-new-privileges'],
        Memory: MEM * 1048576, MemorySwap: MEM * 1048576, NanoCpus: Math.round(CPUS * 1e9), PidsLimit: 256,
        Ulimits: [{ Name: 'nofile', Soft: 1024, Hard: 2048 }, { Name: 'fsize', Soft: 536870912, Hard: 536870912 }],
        Tmpfs: { '/workspace': 'rw,exec,size=1g,uid=1000,gid=1000,mode=755', '/tmp': 'rw,exec,size=512m,mode=1777', '/home/sandbox': 'rw,exec,size=512m,uid=1000,gid=1000,mode=755' },
        LogConfig: { Type: 'none', Config: {} }, RestartPolicy: { Name: 'no' },
      },
    });
    await docker('POST', `/containers/${name}/start`);
    await exec(name, ['mkdir', '-p', '/workspace/data', '/workspace/out']);
    fresh = true;
  }
  lastUse.set(name, Date.now());
  return { name, fresh };
}
const safeName = n => String(n || 'file').split(/[\\/]/).pop().replace(/[^\w.\- ()]+/g, '_').slice(0, 120) || 'file';
async function putFiles(name, files) {
  for (const f of (files || []).slice(0, 30)) {
    const bytes = Buffer.from(String(f.b64 || ''), 'base64'); if (!bytes.length || bytes.length > 25e6) continue;
    await exec(name, ['sh', '-c', 'cat > "/workspace/data/$1"', '_', safeName(f.name)], { stdin: bytes });
  }
}
async function outFiles(name) {
  const r = await exec(name, ['sh', '-c', 'cd /workspace/out 2>/dev/null && find . -maxdepth 3 -type f -size -50M -printf "%s\\t%P\\n" | head -50'], { limit: 64 * 1024 });
  return r.stdout.toString().split('\n').filter(Boolean).map(l => { const [s, ...p] = l.split('\t'); return { path: p.join('\t'), size: +s }; });
}
async function run({ owner, session, command, timeout, internet, files }) {
  const { name, fresh } = await ensure(owner, session, internet);
  if (files && files.length) await putFiles(name, files);
  const t = Math.max(1, Math.min(+timeout || 60, 600)), t0 = Date.now();
  const r = await exec(name, ['timeout', '-k', '3', String(t), 'bash', '-lc', String(command)], { timeoutMs: (t + 15) * 1000 });
  lastUse.set(name, Date.now());
  return { stdout: r.stdout.toString('utf8'), stderr: r.stderr.toString('utf8'), exit: r.exit, timedOut: r.exit === 124, cut: r.cut, ms: Date.now() - t0, fresh, files: await outFiles(name).catch(() => []) };
}
async function readFile({ owner, session, path }) {
  const name = nameOf(owner, session);
  const p = String(path || '').replace(/^\/+/, '');
  if (!p || p.split('/').some(x => x === '..' || x === '')) throw Object.assign(new Error('bad path'), { code: 400 });
  const r = await exec(name, ['cat', '--', '/workspace/out/' + p], { limit: 50 * 1024 * 1024 });
  if (r.exit !== 0) throw Object.assign(new Error('not found'), { code: 404 });
  lastUse.set(name, Date.now());
  return r.stdout;
}
async function reap() {
  const now = Date.now();
  for (const c of await list()) {
    const n = c.Names[0].slice(1);
    if (!lastUse.has(n)) lastUse.set(n, now);           // runner restarted: give it a full idle period
    if (now - lastUse.get(n) > IDLE_MIN * 60000) { await remove(c.Id); lastUse.delete(n); }
  }
}
setInterval(() => reap().catch(e => console.error('reap', e.message)), 60000);

/* ---------------- HTTP ---------------- */
const OWNER = /^[a-f0-9]{8,64}$/, SESSION = /^[A-Za-z0-9_-]{4,64}$/;
function body(req) {
  return new Promise((resolve, reject) => { const c = []; let n = 0; req.on('data', d => { n += d.length; if (n > 60e6) { reject(new Error('too large')); req.destroy(); } else c.push(d); }); req.on('end', () => { try { resolve(JSON.parse(Buffer.concat(c).toString() || '{}')); } catch { reject(new Error('bad json')); } }); });
}
const send = (res, code, obj) => { res.writeHead(code, { 'content-type': 'application/json' }); res.end(JSON.stringify(obj)); };
http.createServer(async (req, res) => {
  try {
    if (req.url === '/health') return send(res, 200, { ok: true });
    const tok = String(req.headers['x-runner-token'] || '');
    if (tok.length !== TOKEN.length || !crypto.timingSafeEqual(Buffer.from(tok), Buffer.from(TOKEN))) return send(res, 401, { error: 'no' });
    if (req.method !== 'POST') return send(res, 405, { error: 'POST only' });
    const b = await body(req);
    if (!OWNER.test(b.owner || '')) return send(res, 400, { error: 'owner' });
    if (req.url === '/stop') { for (const c of await list(b.owner)) if (!b.session || c.Names[0].slice(1) === nameOf(b.owner, b.session)) await remove(c.Id); return send(res, 200, { ok: true }); }
    if (req.url === '/status') { const l = await list(b.owner); return send(res, 200, { sandboxes: l.length, image: IMAGE }); }
    if (!SESSION.test(b.session || '')) return send(res, 400, { error: 'session' });
    if (req.url === '/run') {
      if (typeof b.command !== 'string' || !b.command.trim() || b.command.length > 100000) return send(res, 400, { error: 'command' });
      const key = nameOf(b.owner, b.session), prev = busy.get(key) || Promise.resolve();
      const p = prev.catch(() => {}).then(() => run(b)); busy.set(key, p);
      try { return send(res, 200, await p); } finally { if (busy.get(key) === p) busy.delete(key); }
    }
    if (req.url === '/file') { const buf = await readFile(b); res.writeHead(200, { 'content-type': 'application/octet-stream', 'content-length': buf.length }); return res.end(buf); }
    send(res, 404, { error: 'not found' });
  } catch (e) { console.error(e.message); send(res, e.code === 400 ? 400 : e.code === 404 ? 404 : 500, { error: e.code ? e.message : 'The sandbox could not run this: ' + String(e.message).slice(0, 200) }); }
}).listen(PORT, () => console.log(`sleutel-runner on ${PORT}, image ${IMAGE}`));
