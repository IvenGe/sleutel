'use strict';
// Workspaces on disk: making their volumes, how much one user may store, and the watch on their size.
//
// Docker volumes have no size limit of their own, so the runner watches workspaces on disk itself. It reads the free
// space of the server's disk every second or so (which costs nothing, through PROBE); when that drops, the sandboxes
// that may have caused it are measured with du. A sandbox that takes its workspace over the limit, or keeps writing
// when the server's disk has less than MIN_FREE_MB left, is stopped with everything that runs in it. So the limit
// is soft: what can be written in a few seconds may still get through. A workspace that is already over its limit
// can run commands, so that it can be cleaned up, as long as it does not grow further.
const { VOLS, volBox, DISK_TMP } = require('./sandbox');
const { fail } = require('./util');

// docker: one request to Docker. exec: runs a program in a sandbox. volumes(owner): the volumes of a user
// (inventory.js). freeMb(): room on the server's disk. busy.has(name): the sandbox runs a command.
// disks, usage, started: what the runner remembers per sandbox (the watch on its workspace, its size as last
// measured, the start of its container it was prepared for). MAX_USER_DISK, MAX_STORED, MIN_FREE: settings.
// clock(): the time now. sleep(ms): waits. log(text): a line for the log of the server.
// Returns { makeVolumes, armDisk, watchDisks, diskReport, diskWhy }.
module.exports = function createDisk({ docker, exec, volumes, freeMb, busy, disks, usage, started, MAX_USER_DISK, MAX_STORED, MIN_FREE, clock, sleep, log }) {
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
  const SLACK_MB = 64;
  // One measurement at a time per sandbox. The free space is read before du starts, so that what is written while du
  // runs counts as growth afterwards.
  function measure(w) {
    if (w.du) return w.du;
    const t0 = clock(), free = freeMb();
    return w.du = exec(w.name, ['sh', '-c', `du -sxm /workspace /home/sandbox ${DISK_TMP} 2>/dev/null | awk '{s+=$1} END {print s+0}'`], { limit: 256, timeoutMs: 120000 }).then(r => {
      const text = r.stdout.toString().trim(), used = Number(text);
      if (!text || !Number.isFinite(used) || free == null) throw new Error('The size of the workspace could not be measured.');
      Object.assign(w, { used, free, at: clock(), duMs: clock() - t0, fails: 0 }); usage.set(w.name, used);
      return used;
    }).finally(() => { w.du = null; });
  }
  const overDisk = (w, used, free) => used > w.cap ? 'quota' : free != null && free < MIN_FREE && used > w.base + SLACK_MB ? 'server' : '';
  const diskWhy = w => w.killed === 'server' ? 'the disk of the server is nearly full' : `its workspace went over the disk limit of ${w.quota} MB`;
  async function stopDisk(w, why, used) {
    if (w.off) return;
    Object.assign(w, { killed: why, off: true, used }); usage.set(w.name, used); started.delete(w.name);
    log(`disk: stopped ${w.name}, ${why === 'quota' ? `workspace of ${used} MB over its limit of ${w.quota} MB` : `server disk nearly full (${freeMb()} MB free)`}`);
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
    const used = guess == null || guess > quota - 4 * SLACK_MB || free < MIN_FREE + 1024 || clock() - w.at > 600000 ? await measure(w) : guess;
    // Over the limit is allowed (see above), far over it is not: that takes more than one command that got stopped.
    if (used > quota * 2 + 1024) throw fail(507, `This workspace holds ${used} MB, far more than its limit of ${quota} MB. Raise the disk limit of the environment, or reset its workspace in Settings.`);
    Object.assign(w, { quota, base: used, cap: Math.max(quota, used) + SLACK_MB, killed: '', off: false });
    disks.set(name, w);
    return w;
  }
  function watchDisks() {
    const free = freeMb(), now = clock(); if (free == null) return;
    for (const w of disks.values()) {
      if (w.off || w.du || w.used == null) continue;
      const grown = Math.max(0, w.free - free), guess = w.used + grown, over = overDisk(w, guess, free);
      // Measure at once when it may be over; while a command runs, as long as the disk changes; else after it clearly grew.
      const wait = over ? Math.max(500, 2 * w.duMs) : busy.has(w.name) && free !== w.free ? Math.max(10000, 6 * w.duMs) : grown >= 16 ? 30000 : Infinity;
      if (now - w.at < wait) continue;
      measure(w).then(used => { const why = overDisk(w, used, freeMb()); if (why) return stopDisk(w, why, used); }, e => {
        w.at = clock();
        if (e.status === 409 || e.status === 404) w.off = true;                   // not running any more
        else if (++w.fails >= 2 && over) return stopDisk(w, over, guess);          // cannot be measured and looks over: stop it
      }).catch(() => {});
    }
  }
  // For the answer to a command: where the workspace stands now.
  async function diskReport(w) {
    if (!w.off && (freeMb() !== w.free || clock() - w.at > 60000)) {
      await Promise.race([measure(w).then(used => { const why = overDisk(w, used, freeMb()); if (why) return stopDisk(w, why, used); }).catch(() => {}), sleep(1500)]);
    }
    return { usedMb: w.used, quotaMb: w.quota, ...(w.killed ? { killed: w.killed } : {}) };
  }
  return { makeVolumes, armDisk, watchDisks, diskReport, diskWhy };
};
