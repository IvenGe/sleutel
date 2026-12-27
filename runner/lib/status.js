'use strict';
// What the status route reports: what this server offers (its images, the kinds of network and storage it can
// give right now, its features), its limits and defaults, and the sandboxes and stored workspaces of the user who
// asks. It only reads: nothing here makes, changes or removes anything.
const { nameOf, volBox } = require('./sandbox');
const { MAX_PKGS } = require('./packages');

// docker: one request to Docker. images(): the images on offer (images.js). memLimits(): { one, total } in MB.
// list, volumes: the sandboxes and volumes of a user (inventory.js). bootState(name): how the scripts of a
// sandbox stand (setup.js). nets, stores: the kinds of network and storage. busy.has(name): the sandbox runs a
// command. lastUse, idleMin, usage, disks: what the runner remembers per sandbox. The rest are settings (config.js).
// Returns status({ owner, detail, chats, plain }). chats: true from an API that passes the chat of a stop on, plain: true
// from one that passes on that a command runs as a plain run (run.js; both api/lib/sandbox.js).
module.exports = function createStatus({ docker, images, memLimits, list, volumes, bootState, nets, stores, busy, lastUse, idleMin, usage, disks, started = new Map(),
  MEM, CPUS, MAX_CPUS, MAX_PIDS, MAX_DISK, MAX_USER_DISK, MAX_STORED, IDLE_MIN, MAX_IDLE, MAX_PER_USER, JOB_MAX_MIN, SETUP_MAX_MIN, MAX_BUILT, BUILD_MAX_MIN }) {
  // Memory a sandbox holds right now, in MB, without what the kernel only keeps as a cache of files.
  const memUse = name => docker('GET', `/containers/${name}/stats?stream=false&one-shot=true`).then(x => {
    const m = x.memory_stats || {}, st = m.stats || {}, cache = st.inactive_file != null ? st.inactive_file : st.total_inactive_file || 0;
    return m.usage ? Math.max(0, Math.round((m.usage - cache) / 1048576)) : null;
  }, () => null);
  // What this server offers, its limits, and the user's sandboxes and stored workspaces.
  return async function status({ owner, detail, chats, plain }) {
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
      // Scripts a plain run left due (run.js) have not run since this start: 'due', whatever an earlier start left behind.
      const due = (started.get(o.box) || {}).bootDue;
      const [setup, used] = await Promise.all([due ? 'due' : bootState(o.box).then(x => x.state, () => 'none'), memUse(o.box)]);
      o.setup = setup; if (used != null) o.usedMemMb = used;
    }));
    // Of the kinds of network and storage, only those this server can give right now. Stop by chat only through an API
    // that says it passes the chat of a stop on: an older one drops it, and the stop that reaches this runner then names
    // nothing, which is every sandbox and workspace of the user.
    return { ok: true, images: imgs, nets: [...nets].filter(([, n]) => !n.refusal()).map(([k]) => k), storage: [...stores].filter(([, x]) => !x.refusal()).map(([k]) => k), sandboxes: [...out.values()],
      features: ['workdir', 'usage', 'stop', ...(chats === true ? ['stop-chat'] : []), ...(plain === true ? ['plain-run'] : []), ...(MAX_BUILT > 0 ? ['packages'] : [])],
      limits: { memMb: lim.one, cpus: MAX_CPUS, pids: MAX_PIDS, diskMb: MAX_DISK, userDiskMb: MAX_USER_DISK, workspaces: MAX_STORED, idleMin: MAX_IDLE, perUser: MAX_PER_USER, commandSec: 600, jobMin: JOB_MAX_MIN, setupMin: SETUP_MAX_MIN, packages: MAX_PKGS, buildMin: BUILD_MAX_MIN },
      defaults: { memMb: Math.min(MEM, lim.one), cpus: CPUS, pids: 256, diskMb: Math.min(2048, MAX_DISK), idleMin: IDLE_MIN } };
  };
};
