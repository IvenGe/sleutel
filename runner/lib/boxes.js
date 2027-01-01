'use strict';
// The life of a sandbox: making its container, using the one that is there, starting it again, and removing it,
// with or without its workspace on disk. It also keeps a user within the number of sandboxes and the server
// within its memory. Every sandbox and workspace belongs to one user; nobody else's is ever touched here.
// What the container looks like is in container.js, what the scripts do in setup.js, the disk limit in disk.js.
const { gone } = require('./docker');
const { boxName, nameOf, VOLS, volBox, TMP, KEEP } = require('./sandbox');
const { hash, fail } = require('./util');

// docker: one request to Docker. exec: runs a program in a sandbox. list, volumes: the sandboxes and volumes of
// a user (inventory.js). memLimits(): { one, total } in MB. nets, stores: the kinds of network and storage.
// boxConfig(name, owner, spec): the container for Docker (container.js). boot(name, spec): starts the scripts
// (setup.js). egress.remove(name): removes the sandbox's folder for the egress proxy. busy.has(name): the sandbox
// runs a command. lastUse, idleMin, started, disks, usage, making, replaced: what the runner remembers per sandbox.
// MAX_PER_USER, MEM: settings. clock(): the time now.
// Returns { ensure, removeBox, forget, stop }.
module.exports = function createBoxes({ docker, exec, list, volumes, memLimits, nets, stores, boxConfig, boot, egress, busy,
  lastUse, idleMin, started, disks, usage, making, replaced, MAX_PER_USER, MEM, clock }) {
  // Drops what the runner remembers about a sandbox that is gone, and its folder for the egress proxy. kept: its
  // workspace on disk waits for it to be made again (cleanup.js), so when it was used last and its idle time stay.
  function forget(name, { kept = false } = {}) {
    if (!kept) { lastUse.delete(name); idleMin.delete(name); }
    started.delete(name); disks.delete(name);
    egress.remove(name);
  }
  // Why a sandbox went or was made again, for the next answer to its chat (run.js): reason, and the jobs that stopped
  // with it. The note waits for that answer as long as the sandbox would have waited for a command (cleanup.js).
  const noteWhy = (name, reason, jobs = []) => replaced.set(name, { reason, jobs, at: clock(), idleMin: idleMin.get(name) || 0 });
  // The background jobs of the "job" helper that still run in a sandbox (it keeps them in /tmp/.jobs), at most as many
  // as the helper allows, by names it allows. They are asked for in the line that makes and starts every sandbox of
  // the server (bringUp), so for a second and a half at most. A sandbox that does not answer in time has none, as far
  // as anyone knows: what it wrote until then may end in the middle of a name.
  const jobsIn = name => exec(name, ['sh', '-c', 'for p in /tmp/.jobs/*.pid; do n=${p##*/}; n=${n%.pid}; [ ! -f "/tmp/.jobs/$n.exit" ] && kill -0 "$(cat "$p" 2>/dev/null)" 2>/dev/null && echo "$n"; done'], { limit: 4096, timeoutMs: 1500 })
    .then(r => r.late ? [] : String(r.stdout).split('\n').filter(n => /^[A-Za-z0-9][A-Za-z0-9_.-]{0,39}$/.test(n)).slice(0, 8), () => []);
  // Removes a sandbox. Its workspace on disk goes too, unless it belongs to a shared environment (then only with wipe).
  // scope 'shared' is also how a sandbox that is about to be made again keeps its workspace (bringUp, prepare).
  // why, jobs: what to tell its chat (see noteWhy). Without why, the user asked for it, or the answer to this request
  // says what went wrong. Only the removal that took the sandbox says why: the clean-up and making room work from
  // lists they took a moment before, and one of them may find it gone already. The note comes before forget, which
  // drops how long the sandbox could stay unused.
  async function removeBox(name, { wipe = false, scope, why, jobs } = {}) {
    if (scope === undefined) { const info = await docker('GET', `/containers/${name}/json`).catch(() => null); scope = info ? info.Config.Labels['sleutel.scope'] : 'shared'; }
    const stays = !wipe && scope === 'shared';
    let took = false;
    try { await docker('DELETE', `/containers/${name}?force=1&v=1`); took = true; } catch (e) { if (e && e.status === 504) throw e; }   // Docker did not answer: not removed
    if (why && took) noteWhy(name, why, jobs);
    forget(name, { kept: stays });
    if (!stays) { for (const s of VOLS) await docker('DELETE', `/volumes/${name}-${s}`).catch(e => { if (e && e.status === 504) throw e; }); usage.delete(name); }
  }
  // Keeps a user within the number of sandboxes and the server within its memory, by removing that user's sandboxes
  // that have been unused longest. A workspace of a shared environment survives this; only its processes stop.
  // name: the sandbox that needs the room; it is not counted itself (it is new, stopped, or about to be made again).
  async function makeRoom(owner, spec, name) {
    const all = (await list()).filter(c => nameOf(c) !== name), lim = await memLimits();
    const age = c => lastUse.get(nameOf(c)) || c.Created * 1000;
    const mine = all.filter(c => c.Labels['sleutel.owner'] === owner).sort((a, b) => age(a) - age(b));
    // A command for the sandbox may come while its jobs are listed, and start in it at once (its sandbox is there, so
    // it does not wait for this line): then that sandbox stays, and the loop picks again.
    const drop = async c => {
      const n = nameOf(c), jobs = c.State === 'running' ? await jobsIn(n) : [];
      if (busy.has(n)) return;
      await removeBox(n, { scope: c.Labels['sleutel.scope'], why: 'room', jobs });
      mine.splice(mine.indexOf(c), 1); all.splice(all.indexOf(c), 1);
    };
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
  // how.plain: for a command a kept prefix let through (lib/run.js), whose sandbox does not start the scripts of its
  // environment (lib/setup.js boot): they are noted as due (bootDue), for the next command that is asked about.
  async function ensure(owner, session, spec, how = {}) {
    const name = boxName(owner, spec, session);
    try { return await ensureOnce(name, owner, spec, how); }
    catch (e) {
      // A container can stop under our hands (it was just killed, Docker restarted). When that is what happened, start over once.
      const info = Number.isInteger(e.code) ? null : await docker('GET', `/containers/${name}/json`).catch(() => null);
      if (!info || info.State.Running) throw e;
      return ensureOnce(name, owner, spec, how);
    }
  }
  // Sandboxes are made, made again and started again one at a time on this server: the room for one is counted from
  // the containers Docker lists, so one that is being made must be there before the next is counted. Without that,
  // the first commands of several chats at once all found room, past MAX_PER_USER and TOTAL_MEM_MB.
  let line = Promise.resolve();
  const oneAtATime = fn => { const p = line.catch(() => {}).then(fn); line = p; return p; };
  async function ensureOnce(name, owner, spec, how = {}) {
    const net = nets.get(spec.net), store = stores.get(spec.storage);
    let info = await docker('GET', `/containers/${name}/json`).catch(gone);
    // Used now, also when it cannot be made: a workspace on disk that waits for its sandbox counts from here (cleanup.js).
    lastUse.set(name, clock()); idleMin.set(name, spec.idleMin);
    if (info && info.State.Running && info.Config.Labels['sleutel.spec'] === spec.hash) await net.use(name, spec);   // what its network needs may have changed
    else {
      making.add(name);                                                 // its workspace on disk is not left over while it waits
      try { info = await oneAtATime(() => bringUp(name, owner, spec, info)); } finally { making.delete(name); }
    }
    await store.arm(name, owner, spec);
    let st = started.get(name);
    if (!st || st.at !== info.State.StartedAt) {
      const due = await prepare(name, spec, how);
      // up changes when the processes in the sandbox are gone (a new start), gen when its files are gone too.
      const up = hash(info.Id + info.State.StartedAt).slice(0, 12);
      const gen = await store.gen(name, up);
      started.set(name, st = { at: info.State.StartedAt, since: Date.parse(info.State.StartedAt) || clock(), booted: false, gen, up, ...(due === 'due' ? { bootDue: true } : {}) });
    }
    return { name, gen: st.gen, up: st.up };
  }
  // Makes the sandbox, makes it again (something that needs a new container changed: image, network, limits) or
  // starts it again. info: what Docker said about its container. The room comes first: without it the old container
  // keeps running, with its files.
  async function bringUp(name, owner, spec, info) {
    const net = nets.get(spec.net), store = stores.get(spec.storage);
    await makeRoom(owner, spec, name);
    if (info && info.Config.Labels['sleutel.spec'] !== spec.hash) {     // a workspace on disk stays
      await removeBox(name, { scope: 'shared', why: 'settings', jobs: info.State.Running ? await jobsIn(name) : [] }); info = null;
    }
    if (info) {
      // It was found stopped, and what ran in it is gone: the watch on its workspace stopped it, or Docker or the server
      // was started again.
      noteWhy(name, (disks.get(name) || {}).killed ? 'disk' : 'gone');
      await net.use(name, spec);                                        // the list of hosts may have changed while it was stopped
      try { await docker('POST', `/containers/${name}/start`); return await docker('GET', `/containers/${name}/json`); }
      catch { await removeBox(name, { scope: 'shared' }); }
    }
    let kept = true;                                                    // never remove a workspace that was there before
    try {
      await net.use(name, spec);
      kept = await store.make(name, owner, spec);
      await docker('POST', `/containers/create?name=${name}`, boxConfig(name, owner, spec));
      await docker('POST', `/containers/${name}/start`);
      return await docker('GET', `/containers/${name}/json`);
    } catch (e) {
      await removeBox(name, { scope: kept ? 'shared' : spec.scope }).catch(() => {});
      throw e;
    }
  }
  // Runs once for every start of a sandbox's container (also after this runner restarted: every step can be repeated).
  // Only the folders of the runner must be made. data and out are the user's: a command may have put a file of that
  // name in their way, and the sandbox has to start all the same, so that the user can see to it (files.js says so).
  async function prepare(name, spec, how = {}) {
    const net = nets.get(spec.net);
    const r = await exec(name, ['sh', '-c', `umask 022; mkdir -p /workspace/data /workspace/out 2>/dev/null; mkdir -p ${KEEP} ${TMP}${net.door}`], { limit: 256 });
    if (r.exit !== 0) {
      await removeBox(name, { scope: 'shared' });
      throw net.doorError(r.exit) || fail(500, 'The sandbox could not be prepared.');
    }
    return boot(name, spec, how);
  }
  // Removes sandboxes of a user: one (box), those of one environment (env), those of one chat (session, and with env
  // only that chat's one in that environment), or all. Workspaces of shared environments are only removed with wipe,
  // and never for a chat: they belong to all chats. What the user removed herself has nothing to tell her chats: a
  // note about why one of these sandboxes was replaced before goes with it.
  async function stop({ owner, box, env, session, wipe }) {
    // No label names the chat: a sandbox or a workspace is the chat's when its name is the one the chat would give it in
    // its environment, which also holds for every one made before stopping by chat was there.
    const ofChat = (name, L) => { const id = L['sleutel.env'] || 'default'; return L['sleutel.scope'] !== 'shared' && (!env || id === env) && name === boxName(owner, { id, scope: 'chat' }, session); };
    const want = (name, labels) => box ? name === box : session ? ofChat(name, labels || {}) : env ? (labels || {})['sleutel.env'] === env : true, done = new Set();
    for (const c of await list(owner)) if (want(nameOf(c), c.Labels)) { await removeBox(nameOf(c), { scope: c.Labels['sleutel.scope'], wipe: !!wipe }); done.add(nameOf(c)); }
    for (const v of await volumes(owner)) {
      const n = volBox(v);
      if (want(n, v.Labels) && (wipe || (v.Labels || {})['sleutel.scope'] !== 'shared') && !making.has(n)) await docker('DELETE', `/volumes/${v.Name}`).then(() => { done.add(n); usage.delete(n); }, () => {});
    }
    for (const n of done) replaced.delete(n);
    return { ok: true, removed: done.size };
  }
  return { ensure, removeBox, forget, stop };
};
