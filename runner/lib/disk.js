'use strict';
// Workspaces on disk: making their volumes, how much one user may store, and the watch on their size.
//
// Docker volumes have no size limit of their own, so the runner watches workspaces on disk itself. It reads the free
// space of the server's disk every second or so (which costs nothing, through PROBE); when that drops, the sandboxes
// that may have caused it are measured with du. A sandbox that takes its workspace over the limit is stopped with
// everything that runs in it. So the limit is soft: what can be written in a few seconds may still get through. A
// workspace that is already over its limit can run commands, so that it can be cleaned up, as long as it does not grow
// further.
// du runs inside the sandbox, where the user can hide things from it. A folder du may not read makes its number
// doubtful: then Docker is asked as well, and the number never drops below what the disk lost since the last one.
// Files that were deleted while a program keeps them open are seen by nothing but the free space of the disk. So when
// the server's disk has less than MIN_FREE_MB left, the free space decides, not du: every sandbox with a workspace on
// disk is stopped once the disk lost more than a little below that mark while it was at work.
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
  // du as the sandbox user, one line per folder and without a pipe that would hide how it ended (exec.js makes sure it
  // is the image's own du). Complaints about files that vanished while du ran (a build cleaning up after itself) are
  // no reason for doubt: those take no room. Any other complaint (a folder du may not read) is.
  const DU = ['du', '-sxm', '/workspace', '/home/sandbox', DISK_TMP];
  function duSum(r) {
    const sizes = r.stdout.toString().split('\n').map(l => /^(\d+)\t/.exec(l)).filter(Boolean).map(m => +m[1]);
    const doubt = r.exit !== 0 && (r.cut || r.stderr.toString().split('\n').some(l => l && !/: No such file or directory$/.test(l)));
    return { sizes, used: sizes.reduce((n, x) => n + x, 0), doubt };
  }
  // Folders of the user that the user may not read are made readable to the user again before a command, so that
  // they can be measured. They belong to the sandbox user (nobody else can make a file there); nothing else changes.
  const READABLE = ['find', '/workspace', '/home/sandbox', DISK_TMP, '-xdev', '-type', 'd', '!', '-perm', '-u=rx', '-exec', 'chmod', 'u+rx', '{}', ';'];
  // What Docker says the volumes of a sandbox hold, in MB. Docker reads them as root, so nothing in them is hidden from
  // it, but it adds up the sizes of the files rather than the room they take, and it reads every volume of the server
  // to say it: so it is only asked when du is in doubt, and one question serves every sandbox that asks meanwhile.
  let df = null;
  const volumeSizes = () => df || (df = docker('GET', '/system/df?type=volume', undefined, false, { ms: 300000 }).finally(() => { df = null; }));   // it can take minutes
  async function dockerMb(name) {
    const unknown = e => Object.assign(new Error('The size of the workspace could not be measured.'), { status: e && e.status });
    const mine = ((await docker('GET', `/containers/${name}/json`).catch(e => { throw unknown(e); })).Mounts || []).filter(m => m.Type === 'volume').map(m => m.Name);
    const all = (await volumeSizes().catch(e => { throw unknown(e); })).Volumes || [], sizes = mine.map(n => ((all.find(v => v.Name === n) || {}).UsageData || {}).Size);
    if (!mine.length || sizes.some(b => !(b >= 0))) throw unknown();
    return Math.ceil(sizes.reduce((n, b) => n + b, 0) / 1048576);
  }
  // The last measurement plus what the disk lost since then: the most the workspace can hold now, as far as anything
  // that can be seen goes. null when there is nothing to start from.
  const estimate = (w, free) => w.used == null || w.free == null || free == null ? null : w.used + Math.max(0, w.free - free);
  // One measurement at a time per sandbox. The free space is read before du starts, so that what is written while du
  // runs counts as growth afterwards.
  function measure(w) {
    if (w.du) return w.du;
    const t0 = clock(), free = freeMb(), guess = estimate(w, free);
    return w.du = exec(w.name, DU, { limit: 4096, timeoutMs: 120000 }).then(async r => {
      const du = duSum(r);
      if (!du.sizes.length || r.exit == null || r.late || free == null) throw new Error('The size of the workspace could not be measured.');
      w.doubt = du.doubt;
      const used = du.doubt ? Math.max(du.used, await dockerMb(w.name), guess || 0) : du.used;
      Object.assign(w, { used, free, at: clock(), duMs: clock() - t0, fails: 0 }); usage.set(w.name, used);
      return used;
    }).finally(() => { w.du = null; });
  }
  // What the server's disk lost below MIN_FREE since the sandbox last got work (its watch was armed).
  const sunk = (w, free) => w.armFree == null || free == null ? 0 : Math.min(w.armFree, MIN_FREE) - free;
  const overDisk = (w, used, free) => used > w.cap ? 'quota' : free != null && free < MIN_FREE && (used > w.base + SLACK_MB || sunk(w, free) > SLACK_MB) ? 'server' : '';
  const diskWhy = w => w.killed === 'server' ? 'the disk of the server is nearly full' : `its workspace went over the disk limit of ${w.quota} MB`;
  // w.stopping: until the container has really stopped (see diskReport).
  function stopDisk(w, why, used) {
    if (w.off) return w.stopping;
    Object.assign(w, { killed: why, off: true, used }); usage.set(w.name, used); started.delete(w.name);
    log(`disk: stopped ${w.name}, ${why === 'quota' ? `workspace of ${used} MB over its limit of ${w.quota} MB` : `server disk nearly full (${freeMb()} MB free)`}`);
    return w.stopping = (async () => {
      await docker('POST', `/containers/${w.name}/kill`).catch(() => {});
      await Promise.race([docker('POST', `/containers/${w.name}/wait?condition=not-running`).catch(() => {}), sleep(10000)]);
    })();
  }
  // Called before a sandbox with a workspace on disk gets work to do.
  async function armDisk(name, owner, quota) {
    let w = disks.get(name);
    if (!w) w = { name, quota: 0, used: null, free: null, at: 0, duMs: 0, fails: 0, base: 0, cap: Infinity, killed: '', off: false, stopping: null, du: null, doubt: false, armFree: null };
    if (owner && w.quota !== quota) await quotaRoom(name, owner, quota);
    const free = freeMb(), guess = estimate(w, free);
    // The estimate is good enough unless it comes near the limit, the server's disk is low, or it is old. When du is in
    // doubt, the folders it could not read are made readable and it measures once more.
    const fresh = guess == null || guess > quota - 4 * SLACK_MB || free < MIN_FREE + 1024 || clock() - w.at > 600000 || w.doubt;
    let used = fresh ? await measure(w).catch(e => { if (!w.doubt) throw e; }) : guess;
    if (fresh && w.doubt) { await exec(name, READABLE, { limit: 4096, timeoutMs: 120000 }).catch(() => {}); used = await measure(w); }
    // Over the limit is allowed (see above), far over it is not: that takes more than one command that got stopped.
    if (used > quota * 2 + 1024) throw fail(507, `This workspace holds ${used} MB, far more than its limit of ${quota} MB. Raise the disk limit of the environment, or reset its workspace in Settings.`);
    Object.assign(w, { quota, base: used, cap: Math.max(quota, used) + SLACK_MB, killed: '', off: false, stopping: null, armFree: free });
    disks.set(name, w);
    return w;
  }
  function watchDisks() {
    const free = freeMb(), now = clock(); if (free == null) return;
    for (const w of disks.values()) {
      if (w.off) continue;
      // Below MIN_FREE the free space decides, at once: du cannot see everything that takes room.
      if (free < MIN_FREE && sunk(w, free) > SLACK_MB) { stopDisk(w, 'server', w.used).catch(() => {}); continue; }
      if (w.du || w.used == null) continue;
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
  // For the answer to a command: where the workspace stands now. The answer of a command whose sandbox was stopped
  // comes when the container has really stopped: the next command then finds it stopped and starts it again, instead
  // of finding it still going down.
  async function diskReport(w) {
    if (!w.off && (freeMb() !== w.free || clock() - w.at > 60000)) {
      await Promise.race([measure(w).then(used => { const why = overDisk(w, used, freeMb()); if (why) return stopDisk(w, why, used); }).catch(() => {}), sleep(1500)]);
    }
    if (w.stopping) await w.stopping;
    return { usedMb: w.used, quotaMb: w.quota, ...(w.killed ? { killed: w.killed } : {}) };
  }
  return { makeVolumes, armDisk, watchDisks, diskReport, diskWhy };
};
