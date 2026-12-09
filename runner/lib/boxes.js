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
// runs a command. lastUse, idleMin, started, disks, usage, making: what the runner remembers per sandbox.
// MAX_PER_USER, MEM: settings. clock(): the time now.
// Returns { ensure, removeBox, forget, stop }.
module.exports = function createBoxes({ docker, exec, list, volumes, memLimits, nets, stores, boxConfig, boot, egress, busy,
  lastUse, idleMin, started, disks, usage, making, MAX_PER_USER, MEM, clock }) {
  // Drops what the runner remembers about a sandbox that is gone, and its folder for the egress proxy. kept: its
  // workspace on disk waits for it to be made again (cleanup.js), so when it was used last and its idle time stay.
  function forget(name, { kept = false } = {}) {
    if (!kept) { lastUse.delete(name); idleMin.delete(name); }
    started.delete(name); disks.delete(name);
    egress.remove(name);
  }
  // Removes a sandbox. Its workspace on disk goes too, unless it belongs to a shared environment (then only with wipe).
  // scope 'shared' is also how a sandbox that is about to be made again keeps its workspace (bringUp, prepare).
  async function removeBox(name, { wipe = false, scope } = {}) {
    if (scope === undefined) { const info = await docker('GET', `/containers/${name}/json`).catch(() => null); scope = info ? info.Config.Labels['sleutel.scope'] : 'shared'; }
    const stays = !wipe && scope === 'shared';
    try { await docker('DELETE', `/containers/${name}?force=1&v=1`); } catch {}
    forget(name, { kept: stays });
    if (!stays) { for (const s of VOLS) await docker('DELETE', `/volumes/${name}-${s}`).catch(() => {}); usage.delete(name); }
  }
  // Keeps a user within the number of sandboxes and the server within its memory, by removing that user's sandboxes
  // that have been unused longest. A workspace of a shared environment survives this; only its processes stop.
  // name: the sandbox that needs the room; it is not counted itself (it is new, stopped, or about to be made again).
  async function makeRoom(owner, spec, name) {
    const all = (await list()).filter(c => nameOf(c) !== name), lim = await memLimits();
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
  // Sandboxes are made, made again and started again one at a time on this server: the room for one is counted from
  // the containers Docker lists, so one that is being made must be there before the next is counted. Without that,
  // the first commands of several chats at once all found room, past MAX_PER_USER and TOTAL_MEM_MB.
  let line = Promise.resolve();
  const oneAtATime = fn => { const p = line.catch(() => {}).then(fn); line = p; return p; };
  async function ensureOnce(name, owner, spec) {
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
      await prepare(name, spec);
      // up changes when the processes in the sandbox are gone (a new start), gen when its files are gone too.
      const up = hash(info.Id + info.State.StartedAt).slice(0, 12);
      const gen = await store.gen(name, up);
      started.set(name, st = { at: info.State.StartedAt, since: Date.parse(info.State.StartedAt) || clock(), booted: false, gen, up });
    }
    return { name, gen: st.gen, up: st.up };
  }
  // Makes the sandbox, makes it again (something that needs a new container changed: image, network, limits) or
  // starts it again. info: what Docker said about its container. The room comes first: without it the old container
  // keeps running, with its files.
  async function bringUp(name, owner, spec, info) {
    const net = nets.get(spec.net), store = stores.get(spec.storage);
    await makeRoom(owner, spec, name);
    if (info && info.Config.Labels['sleutel.spec'] !== spec.hash) { await removeBox(name, { scope: 'shared' }); info = null; }   // a workspace on disk stays
    if (info) {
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
  async function prepare(name, spec) {
    const net = nets.get(spec.net);
    const r = await exec(name, ['sh', '-c', `umask 022; mkdir -p /workspace/data /workspace/out 2>/dev/null; mkdir -p ${KEEP} ${TMP}${net.door}`], { limit: 256 });
    if (r.exit !== 0) {
      await removeBox(name, { scope: 'shared' });
      throw net.doorError(r.exit) || fail(500, 'The sandbox could not be prepared.');
    }
    await boot(name, spec);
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
  return { ensure, removeBox, forget, stop };
};
