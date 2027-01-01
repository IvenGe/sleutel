'use strict';
// The clean-up that runs every minute: it removes what is not used any more. Sandboxes that nobody used for
// longer than their environment allows, workspaces on disk and proxy folders whose sandbox is gone, volumes for
// temporary files that stayed behind, and what the runner still remembers about sandboxes that are gone or about
// replaced sandboxes whose chat did not come back.
// It is also where the runner, after it was started again, picks up the watch on workspaces on disk.
// One pass is a list of steps that run in a fixed order. The step for images with extra software belongs to
// software.js and is handed in. This part decides what goes; boxes.js does the removing.
const { BOX, nameOf, volBox, TMP } = require('./sandbox');

// docker: one request to Docker. exec: runs a program in a sandbox. list, volumes: the sandboxes and volumes of
// everybody (inventory.js). removeBox, forget: remove a sandbox, drop what is remembered about one (boxes.js).
// armDisk: starts the watch on a workspace on disk (disk.js). tidySoftware(now): the step of software.js.
// egress.names(): what is in the folder shared with the egress proxy. busy.has(name): the sandbox runs a command.
// lastUse, idleMin, disks, usage, making, replaced: what the runner remembers per sandbox. IDLE_MIN, JOB_MAX_MIN:
// settings. clock(): the time now. Returns reap(): one pass, or the pass that is under way.
module.exports = function createCleanup({ docker, exec, list, volumes, removeBox, forget, armDisk, tidySoftware, egress, busy,
  lastUse, idleMin, disks, usage, making, replaced, IDLE_MIN, JOB_MAX_MIN, clock }) {
  // Something in the sandbox is still working: its scripts, or a background job started with the "job" helper.
  const active = name => exec(name, ['sh', '-c', `for p in ${TMP}/boot.pid /tmp/.jobs/*.pid; do [ -f "$p" ] && kill -0 "$(cat "$p")" 2>/dev/null && [ ! -f "\${p%.pid}.exit" ] && exit 0; done; exit 1`], { limit: 1024, timeoutMs: 20000 }).then(r => r.exit === 0, () => false);

  // Every step gets the same pass: { now: when it began, cs: the sandboxes Docker listed then, names: their names,
  // ended: the sandboxes this pass removed for not being used, waiting: the workspaces that stay without a sandbox }.
  // A step that removes a sandbox takes its name out of names, for the steps after it.

  // Sandboxes that were not used for longer than their environment allows. One that still works on something
  // (see active) stays for as long as a background job may run, so no job of the "job" helper stops with it: the
  // next answer to its chat only says why it went. Asking that can take twenty seconds, and its chat may come back
  // meanwhile: so after the answer it is looked at again. A command that waits or runs, one that ran (it was used
  // since), or its being made again keeps it.
  async function idleSandboxes({ now, cs, names, ended }) {
    for (const c of cs) {
      const n = nameOf(c), L = c.Labels || {}, idle = (idleMin.get(n) || +L['sleutel.idle'] || IDLE_MIN) * 60000, free = () => !busy.has(n) && !making.has(n);
      if (!lastUse.has(n)) lastUse.set(n, now);                  // this runner restarted: give it a full idle period
      const used = lastUse.get(n), since = now - used;
      if (since > idle && free() && !(c.State === 'running' && since <= idle + JOB_MAX_MIN * 60000 && await active(n)) && free() && lastUse.get(n) === used) {
        await removeBox(n, { scope: L['sleutel.scope'], why: 'idle' }); names.delete(n); ended.add(n); continue;
      }
      // After a restart of this runner: pick up the watch on workspaces that something may still be writing to.
      if (c.State === 'running' && +L['sleutel.disk'] && !disks.has(n) && free()) await armDisk(n, null, +L['sleutel.disk']).catch(() => {});
    }
  }
  // Workspaces of per-chat sandboxes whose container is gone. Such a sandbox is made again by the next command of its
  // chat (making it anew after a change of its settings failed, Docker lost its container), so its workspace waits as
  // long as the sandbox would have stayed: until it was not used for longer than its environment allows. After a
  // restart of this runner that counts from the first pass that sees it. One whose sandbox this pass removed for not
  // being used goes at once; one that Docker will not remove now is tried again in the next pass.
  async function leftWorkspaces({ now, names, ended, waiting }) {
    for (const v of await volumes()) {
      const n = volBox(v);
      if ((v.Labels || {})['sleutel.scope'] === 'shared' || names.has(n) || making.has(n)) continue;
      if (!ended.has(n) && !unused(n, now)) { waiting.add(n); continue; }
      await docker('DELETE', `/volumes/${v.Name}`).then(() => usage.delete(n), () => waiting.add(n));
    }
  }
  function unused(n, now) {
    if (!lastUse.has(n)) lastUse.set(n, now);
    return now - lastUse.get(n) > (idleMin.get(n) || IDLE_MIN) * 60000;
  }
  // A volume for temporary files goes with its container. One that stayed behind (a container removed by hand) goes here.
  async function strayTmpVolumes({ now }) {
    const stray = await docker('GET', `/volumes?filters=${encodeURIComponent(JSON.stringify({ label: ['sleutel.tmp=1'], dangling: ['true'] }))}`).catch(() => ({}));
    for (const v of stray.Volumes || []) if (now - (Date.parse(v.CreatedAt) || 0) > 600000) await docker('DELETE', `/volumes/${v.Name}`).catch(() => {});
  }
  // Proxy folders without a sandbox, and what is still remembered about sandboxes that are gone. Of a sandbox whose
  // workspace waits for it, when it was used last and how long it may stay unused are kept. Which sandboxes are there
  // is asked again here: one that was made while the pass ran is not in the list it began with, and forgetting it
  // would take its proxy folder away (its network would be dead). When Docker does not answer, nothing is forgotten.
  async function forgetGone({ waiting }) {
    const cs = await list().catch(() => null);
    if (!cs) return;
    const there = new Set(cs.map(nameOf)), isGone = n => !there.has(n) && !making.has(n);
    const gone = new Set([...egress.names().filter(d => BOX.test(d)), ...lastUse.keys()].filter(isGone));
    for (const n of gone) forget(n, { kept: waiting.has(n) });
  }
  // Why a sandbox was replaced waits for the next answer to its chat (run.js) as long as that sandbox would have
  // waited for a command; a chat that did not come back by then has left, and the notes cannot pile up.
  function oldNotes({ now }) {
    for (const [n, x] of replaced) if (now - x.at > (x.idleMin || IDLE_MIN) * 60000) replaced.delete(n);
  }
  const steps = [idleSandboxes, leftWorkspaces, strayTmpVolumes, ({ now }) => tidySoftware(now), forgetGone, oldNotes];

  async function pass() {
    const now = clock(), cs = await list(), p = { now, cs, names: new Set(cs.map(nameOf)), ended: new Set(), waiting: new Set() };
    for (const step of steps) await step(p);
  }
  // One pass at a time: a call while a pass is under way (the timer of runner.js comes every minute, and asking slow
  // sandboxes can take longer) gets that pass, so no two passes decide about the same sandboxes and remove them twice.
  let running = null;
  return function reap() {
    return running || (running = pass().finally(() => { running = null; }));
  };
};
