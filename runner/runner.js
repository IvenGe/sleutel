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
const crypto = require('crypto');

const readConfig = require('./lib/config');
const createDocker = require('./lib/docker');
const createExec = require('./lib/exec');
const createInventory = require('./lib/inventory');
const createQueue = require('./lib/queue');
const createEgressDir = require('./lib/egressdir');
const createFreeSpace = require('./lib/freespace');
const createImages = require('./lib/images');
const createMemory = require('./lib/memory');
const createNets = require('./lib/nets');
const createStorage = require('./lib/storage');
const createSpec = require('./lib/spec');
const createContainer = require('./lib/container');
const createSetup = require('./lib/setup');
const createDisk = require('./lib/disk');
const createBoxes = require('./lib/boxes');
const createSoftware = require('./lib/software');
const createSweep = require('./lib/sweep');
const createFiles = require('./lib/files');
const createRun = require('./lib/run');
const { MAX_PKGS } = require('./lib/packages');
const { fail } = require('./lib/util');
const { BOX, boxName, nameOf, volBox, TMP } = require('./lib/sandbox');

const cfg = readConfig(process.env);
const { PORT, SOCK, TOKEN, IMAGE, NET, ALLOW_OPEN, EGRESS_DIR, EGRESS_HOST, IDLE_MIN, MAX_IDLE, MAX_PER_USER, MEM, CPUS, MAX_CPUS, MAX_PIDS, MAX_MEM, TOTAL_MEM,
  MAX_DISK, MAX_USER_DISK, MAX_STORED, MIN_FREE, PROBE, SETUP_MAX_MIN, JOB_MAX_MIN, MAX_BUILT, BUILD_MAX_MIN, BUILT_KEEP_DAYS } = cfg;
if (!TOKEN && require.main === module) { console.error('RUNNER_TOKEN is required'); process.exit(1); }

const sleep = ms => new Promise(r => setTimeout(r, ms));
const lastUse = new Map();                       // sandbox name -> time
const idleMin = new Map();                       // sandbox name -> minutes without use after which it is removed
const started = new Map();                       // sandbox name -> { at: container start it was prepared for, booted, gen, up }
const usage = new Map();                         // sandbox name -> MB in its workspace on disk, as last measured
const disks = new Map();                         // sandbox name -> the watch on its workspace on disk
const making = new Set();                        // sandbox names being created right now
const { docker, exec: dockerExec } = createDocker({ SOCK });
const { exec, put } = createExec({ dockerExec });
const clock = () => Date.now();
const { list, volumes, owned } = createInventory({ docker });
const { queued, busy } = createQueue();
const egress = createEgressDir({ EGRESS_DIR, EGRESS_HOST, clock });
const freeMb = createFreeSpace({ PROBE });
let images = createImages({ docker, IMAGE, clock });
let memLimits = createMemory({ docker, MEM, MAX_MEM, TOTAL_MEM });
const nets = createNets({ ALLOW_OPEN, NET, egress });
const log = (...a) => console.error(...a);
const { makeVolumes, armDisk, watchDisks, diskReport, diskWhy } = createDisk({ docker, exec, volumes, freeMb, busy, disks, usage, started, MAX_USER_DISK, MAX_STORED, MIN_FREE, clock, sleep, log });
const stores = createStorage({ docker, freeMb, makeVolumes, armDisk, MAX_DISK });
const { normSpec, userEnv } = createSpec({ images: () => images(), memLimits: () => memLimits(), nets, stores, MEM, CPUS, MAX_CPUS, MAX_PIDS, IDLE_MIN, MAX_IDLE, MAX_BUILT, JOB_MAX_MIN });
const boxConfig = createContainer({ nets, stores });
const { boot, bootState, waitBoot, bootLog } = createSetup({ exec, put, userEnv, owned, SETUP_MAX_MIN, clock, sleep });
const { ensure, removeBox, forget, stop } = createBoxes({ docker, exec, list, volumes, memLimits: () => memLimits(), nets, stores, boxConfig, boot, egress, busy,
  lastUse, idleMin, started, disks, usage, making, MAX_PER_USER, MEM, clock });
const randomHex = n => crypto.randomBytes(n).toString('hex');
const { builtReady, tidy: tidySoftware } = createSoftware({ docker, images: () => images(), memLimits: () => memLimits(), freeMb, NET, MAX_CPUS, MAX_BUILT, BUILD_MAX_MIN, BUILT_KEEP_DAYS, MIN_FREE, clock, sleep, log, randomHex });
const { crowded, sweep } = createSweep({ docker, exec, boot, started, log });
const { putFiles, outFiles, readFile } = createFiles({ exec, owned, lastUse, clock });
const run = createRun({ exec, ensure, builtReady, bootState, waitBoot, putFiles, outFiles, diskReport, diskWhy, crowded, sweep, nets, userEnv,
  disks, started, lastUse, clock, randomHex });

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
  return { ok: true, images: imgs, nets: [...nets].filter(([, n]) => !n.refusal()).map(([k]) => k), storage: [...stores].filter(([, x]) => !x.refusal()).map(([k]) => k), sandboxes: [...out.values()],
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
  await tidySoftware(now);
  for (const d of egress.names()) if (BOX.test(d) && !names.has(d) && !making.has(d)) forget(d);
  for (const k of [...lastUse.keys()]) if (!names.has(k) && !making.has(k)) forget(k);
}

/* ---------------- HTTP ---------------- */
const OWNER = /^[a-f0-9]{8,64}$/, SESSION = /^[A-Za-z0-9_-]{4,64}$/, ENV_ID = /^[A-Za-z0-9_-]{1,40}$/;
function body(req) {
  return new Promise((resolve, reject) => { const c = []; let n = 0; req.on('data', d => { n += d.length; if (n > 60e6) { reject(new Error('too large')); req.destroy(); } else c.push(d); }); req.on('end', () => { try { resolve(JSON.parse(Buffer.concat(c).toString() || '{}')); } catch { reject(fail(400, 'bad json')); } }); });
}
const send = (res, code, obj) => { if (res.destroyed) return; res.writeHead(code, { 'content-type': 'application/json' }); res.end(JSON.stringify(obj)); };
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
  server.listen(PORT, () => console.log(`sleutel-runner on ${PORT}, image ${IMAGE}, open network: ${ALLOW_OPEN ? 'yes' : 'off'}, limited network: ${EGRESS_HOST ? 'when the egress proxy runs' : 'not installed'}, workspaces on disk: ${stores.get('disk').refusal() ? 'no' : 'yes'}`));
}
// For the tests: the checks on an environment, with the images and memory of a pretend server.
module.exports = { normSpec, boxName, userEnv, boxConfig, pretend: o => { images = async () => new Map(o.images.map(i => [i.key, i])); memLimits = createMemory({ docker: async () => ({ MemTotal: o.memMb * 1048576 }), MEM, MAX_MEM, TOTAL_MEM }); } };
