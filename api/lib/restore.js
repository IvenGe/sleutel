'use strict';
// Putting a nightly copy of the data folder (lib/backup.js) back, for the command api/restore.js, which the owner runs
// while sleutel_api is stopped (README, Nightly copy of the data):
//   node restore.js <day>             everyone, as on the night of <day> (as 2026-12-30)
//   node restore.js <day> <32 hex>    one person's folder: users/<32 hex>, the start of the sha256 of their address
//   node restore.js undo              what a restore that did not finish (a kill, a power cut) left, as it was before; after
//                                     one whose copy was in and only its clean-up stopped, what it left taken away
// Kept as they are now, and never taken from the copy: each person's site-ledger.json (what they spent this month on the
// site's Claude key, lib/ledger.js), paired.json (their devices, lib/paired.js) and shares.json (their list of shared
// links, lib/shares.js), and the folders paired/ (which account a device belongs to and the devices unpaired lately, and
// the count update.sh reads) and shares/ (the shared copies, their ends and the notes of when they were opened). So a
// device unpaired since that night stays unpaired, a link stopped since stays stopped, one made since still works, and
// what was spent since still counts. Everything else comes from the copy.
// How: what the data folder holds (or the person's folder) is moved aside by rename into DATA_DIR/.restore/before, the
// copy is copied in as cp -a does (modes and times kept; a link is never followed and never made, and a file that is a
// hard link between the copies becomes a file of its own, so a change of it never changes a copy), backup.json left out,
// the kept files are moved back in (a person whose folder the copy lacks gets a folder with only those), and .restore
// goes. A failure on the way puts back what was there. .restore/plan.json says how far a run came, for undo: once the copy
// is in, it says 'done' before anything is taken away, and .restore/before goes ahead of the plan, so that a kill during
// that last clean-up never leaves a part of what was there before without a plan that says the restore had finished. A
// putting back says 'moving' once the copy's part is gone, so that undo after one that stopped only moves back the rest.
// What it says is in counts: never an address, and never a path under users/.
const fs = require('fs');
const path = require('path');

const DAY = /^\d{4}-\d{2}-\d{2}$/, HEX = /^[0-9a-f]{32}$/;
const KEPT_FILES = ['site-ledger.json', 'paired.json', 'shares.json'];
const KEPT_FOLDERS = ['paired', 'shares'];
const WORK = '.restore', MiB = 1024 * 1024;
const NO_FOLDER_SYNC = new Set(['EINVAL', 'ENOTSUP', 'EISDIR', 'EPERM', 'EBADF']);     // a folder whose fsync is not offered (as files.js)
const ROOT = 'Run this as the user of the API: leave out --user 0, so that the files it puts back belong to the API.';
const KEPT_WORDS = 'what was spent on the site\'s Claude key this month, the paired devices and the shared links';
// What a failure is said by: its code, never its message (which names a path, and a path under users/ names an account).
const codeOf = e => (e && typeof e.code === 'string' && /^[A-Z][A-Z0-9_]{1,30}$/.test(e.code) ? e.code : 'error');
const refuse = said => { throw Object.assign(new Error(said), { said, refused: true }); };
const many = (n, one, more) => `${n} ${n === 1 ? one : more}`;
const mb = b => Math.ceil(b / MiB);

// dataDir: DATA_DIR. backupDir: BACKUP_DIR, where the copies are (lib/backup.js). fsp: fs.promises (a test makes one of its
// calls fail). files: lib/files.js, for the plan of a run. now: the clock. free(dir): the free bytes of the disk of a
// folder (file-store.js free). minFree: the bytes the server keeps free (FILES_MIN_FREE_MB). uid: the user it runs as.
function createRestore({ dataDir, backupDir, fsp = fs.promises, files, now = Date.now, free, minFree = 0, uid = -1 }) {
  const work = path.join(dataDir, WORK), before = path.join(work, 'before'), planFile = path.join(work, 'plan.json');
  const users = path.join(dataDir, 'users');
  const UNFINISHED = `A restore that did not finish left ${work}: the data folder may hold a part of a copy, and what it held before is kept there. `
    + 'Run "node restore.js undo" (in the same docker run line) to put back what was there, then the restore again.';
  const DONE = day => `The restore of the nightly copy of ${day} had finished, but what it left in ${work} is not all taken away yet. `
    + 'Run "node restore.js undo" (in the same docker run line) to take it away: the data folder stays as that restore made it.';

  // 'dir', 'file', 'other' (a link, or anything else) or null for nothing there. A look the disk refuses throws.
  async function kind(p) {
    let s;
    try { s = await fsp.lstat(p); } catch (e) { if (e.code === 'ENOENT' || e.code === 'ENOTDIR') return null; throw e; }
    return s.isDirectory() ? 'dir' : s.isFile() ? 'file' : 'other';
  }
  async function syncFolder(d) {
    let h;
    try { h = await fsp.open(d, 'r'); await h.sync(); }
    catch (e) { if (!NO_FOLDER_SYNC.has(e.code)) throw e; }
    finally { if (h) await h.close(); }
  }
  async function syncFile(f) {
    const h = await fsp.open(f, 'r');
    try { await h.sync(); } finally { await h.close(); }
  }
  const savePlan = plan => files.writeJsonDurable(planFile, plan);
  const names = async dir => (await fsp.readdir(dir)).sort();

  // What a whole copy leaves out (rel: the path in the copy, as parts): its backup.json, a .restore, the kept folders at
  // its top and the kept files of each person. For one person (rel in their folder): the kept files.
  const wholeSkip = rel => (rel.length === 1 && (rel[0] === 'backup.json' || rel[0] === WORK || KEPT_FOLDERS.includes(rel[0])))
    || (rel.length === 3 && rel[0] === 'users' && KEPT_FILES.includes(rel[2]));
  const personSkip = rel => rel.length === 1 && KEPT_FILES.includes(rel[0]);

  // The bytes of the files a copy of src would hold.
  async function sizeOf(src, skip, rel = []) {
    let sum = 0;
    for (const d of await fsp.readdir(src, { withFileTypes: true })) {
      const inner = [...rel, d.name];
      if (skip(inner)) continue;
      if (d.isDirectory()) sum += await sizeOf(path.join(src, d.name), skip, inner);
      else if (d.isFile()) sum += (await fsp.lstat(path.join(src, d.name))).size;
    }
    return sum;
  }
  async function filesIn(dir) {
    let n = 0;
    for (const d of await fsp.readdir(dir, { withFileTypes: true })) n += d.isDirectory() ? await filesIn(path.join(dir, d.name)) : d.isFile() ? 1 : 0;
    return n;
  }
  // One file, as cp -a copies it: its bytes into a file of its own, its mode and its times, put on the disk.
  async function copyFile(from, to, n) {
    const st = await fsp.lstat(from);
    await fsp.copyFile(from, to, fs.constants.COPYFILE_EXCL);
    await fsp.chmod(to, st.mode & 0o7777);
    await fsp.utimes(to, st.atimeMs / 1000, st.mtimeMs / 1000);
    await syncFile(to);
    n.files++; n.bytes += st.size;
  }
  // A folder of the copy into dst, which is made here (made: false for the data folder itself, which is there). What skip
  // names is left out; a link or anything else that is no file or folder is never followed and never made.
  async function copyTree(src, dst, skip, n, made, rel = []) {
    const st = await fsp.lstat(src);
    if (made) await fsp.mkdir(dst, { mode: 0o700 });
    for (const d of await fsp.readdir(src, { withFileTypes: true })) {
      const inner = [...rel, d.name];
      if (skip(inner)) continue;
      const from = path.join(src, d.name), to = path.join(dst, d.name);
      if (d.isDirectory()) await copyTree(from, to, skip, n, true, inner);
      else if (d.isFile()) await copyFile(from, to, n);
      else n.passed++;
    }
    await syncFolder(dst);
    if (made) { await fsp.chmod(dst, st.mode & 0o7777); await fsp.utimes(dst, st.atimeMs / 1000, st.mtimeMs / 1000); n.folders++; }
  }
  // The kept files of one person, from the folder moved aside (from) into the one put back (to), which is made with the
  // mode of the old one when the copy had no folder of that person.
  async function keepFiles(from, to, n) {
    for (const f of KEPT_FILES) {
      if (!(await kind(path.join(from, f)))) continue;
      if (!(await kind(to))) { await fsp.mkdir(to, { mode: 0o700 }); await fsp.chmod(to, (await fsp.lstat(from)).mode & 0o7777); }
      await fsp.rename(path.join(from, f), path.join(to, f));
      n.kept++;
    }
    if (await kind(to)) await syncFolder(to);
  }
  // A restore of everyone: the kept folders at the top, then each person's kept files.
  async function keepAll(n) {
    for (const name of KEPT_FOLDERS) {
      const from = path.join(before, name);
      if (!(await kind(from))) continue;
      n.kept += await filesIn(from);
      await fsp.rename(from, path.join(dataDir, name));
    }
    const old = path.join(before, 'users');
    if (await kind(old) !== 'dir') return;
    if (!(await kind(users))) { await fsp.mkdir(users, { mode: 0o700 }); await fsp.chmod(users, (await fsp.lstat(old)).mode & 0o7777); }
    for (const name of await names(old)) if (await kind(path.join(old, name)) === 'dir') await keepFiles(path.join(old, name), path.join(users, name), n);
    await syncFolder(users);
  }

  // The kept files of a person that went back in (to) move out again to the folder they came from (from): the copy never
  // writes one, so every kept file there is one of before.
  async function keptBack(to, from) {
    if (await kind(to) !== 'dir' || await kind(from) !== 'dir') return;
    for (const f of KEPT_FILES) if (await kind(path.join(to, f)) && !(await kind(path.join(from, f)))) await fsp.rename(path.join(to, f), path.join(from, f));
  }
  // Puts back what the data folder held before the run of plan, from what the run left: by the stage the plan says. Up
  // to 'moving' nothing of the copy is in yet, so nothing is removed: what was moved aside only comes back. Once the
  // copy's part is taken away, and before anything is moved back, the plan says 'moving' again: so a rollback stopped
  // after that (a kill, or a disk that refuses its fsync or its clean-up), which undo runs again, only moves back what is
  // still aside, and never takes away what it already put back.
  async function putBack(plan) {
    const copying = plan.stage === 'copying' || plan.stage === 'keeping';
    if (plan.one) {
      const mine = path.join(users, plan.person), old = path.join(before, plan.person);
      if (copying && await kind(mine)) { await keptBack(mine, old); await fsp.rm(mine, { recursive: true, force: true }); }
      if (copying) savePlan({ ...plan, stage: 'moving' });
      if (await kind(old)) { await fsp.mkdir(users, { recursive: true, mode: 0o700 }); await fsp.rename(old, mine); }
      if (await kind(users)) await syncFolder(users);
    } else if (await kind(before) === 'dir') {
      if (copying) {
        for (const name of KEPT_FOLDERS) if (await kind(path.join(dataDir, name)) && !(await kind(path.join(before, name)))) await fsp.rename(path.join(dataDir, name), path.join(before, name));
        if (await kind(users) === 'dir') for (const name of await names(users)) await keptBack(path.join(users, name), path.join(before, 'users', name));
        for (const name of await names(dataDir)) if (name !== WORK) await fsp.rm(path.join(dataDir, name), { recursive: true, force: true });
        savePlan({ ...plan, stage: 'moving' });
      }
      for (const name of await names(before)) await fsp.rename(path.join(before, name), path.join(dataDir, name));
    }
    await fsp.rm(before, { recursive: true, force: true });      // empty by now; it goes ahead of the plan all the same
    await fsp.rm(work, { recursive: true, force: true });
    await syncFolder(dataDir);
  }
  // What a run whose copy is in left (its plan says 'done'): what the data folder held before goes first, the plan last.
  async function clearDone() {
    await fsp.rm(before, { recursive: true, force: true });
    await fsp.rm(work, { recursive: true, force: true });
    await syncFolder(dataDir);
  }
  // A folder of a run that holds nothing: the run was stopped before it wrote its plan, or its clean-up was stopped after
  // the plan went. Nothing of a copy is in the data folder then, and nothing is aside.
  const holdsNothing = async () => await kind(work) === 'dir' && (await fsp.readdir(work)).length === 0;
  // The plan a run left, or null when there is none or it cannot be read.
  const planLeft = () => { const p = files.readJson(planFile, null); return p && typeof p === 'object' && (!p.one || HEX.test(p.person)) ? p : null; };

  // node restore.js undo: what a restore that did not finish left is put back as it was before it.
  async function undo() {
    if (uid === 0) refuse(ROOT);
    if (!(await kind(work))) return { said: 'There is nothing to undo: no restore was left unfinished.' };
    if (await holdsNothing()) { await fsp.rm(work, { recursive: true, force: true }); return { said: 'There is nothing to undo: no restore was left unfinished.' }; }
    const plan = planLeft();
    if (!plan) {
      // The plan is written before anything is moved: a run without one moved nothing.
      if (await kind(before) && (await kind(before) !== 'dir' || (await fsp.readdir(before)).length)) refuse(`${work} holds no plan that can be read, so what it holds is not touched. What the data folder held before the restore is in ${before}: move it back by hand.`);
      await fsp.rm(work, { recursive: true, force: true });
      return { said: 'The restore that did not finish had moved nothing yet; what it left is taken away.' };
    }
    if (plan.stage === 'done') { await clearDone(); return { said: `The restore of the nightly copy of ${plan.day} had finished; what it left is taken away.` }; }
    await putBack(plan);
    return { said: `What the data folder held before the restore of the nightly copy of ${plan.day} is back${plan.one ? ' for that person' : ''}.` };
  }

  // node restore.js <day> [<32 hex>].
  async function restore({ day, person } = {}) {
    if (uid === 0) refuse(ROOT);
    if (typeof day !== 'string' || !DAY.test(day)) refuse('Give the day of a nightly copy, as 2026-12-30.');
    const copy = path.join(backupDir, day);
    if (await kind(copy) !== 'dir' || await kind(path.join(copy, 'backup.json')) !== 'file') {
      const days = [];
      try { for (const d of await names(backupDir)) if (DAY.test(d) && await kind(path.join(backupDir, d, 'backup.json')) === 'file') days.push(d); } catch { /* no folder of copies */ }
      refuse(`There is no whole nightly copy of ${day} in ${backupDir}: a whole copy is a folder of that name with its backup.json. ${days.length ? `The copies there: ${days.join(', ')}.` : 'There is none there.'}`);
    }
    const one = person !== undefined;
    if (one && (typeof person !== 'string' || !HEX.test(person))) refuse('Name the person by the 32 hex characters of their folder (users/<32 hex>, the start of the sha256 of their address), in small letters.');
    if (one && await kind(path.join(copy, 'users', person)) !== 'dir') refuse(`The nightly copy of ${day} has no folder of that person.`);
    if (await kind(dataDir) !== 'dir') refuse(`There is no data folder at ${dataDir}.`);
    if (await holdsNothing()) await fsp.rm(work, { recursive: true, force: true });
    if (await kind(work)) { const left = planLeft(); refuse(left && left.stage === 'done' ? DONE(left.day) : UNFINISHED); }
    const src = one ? path.join(copy, 'users', person) : copy, skip = one ? personSkip : wholeSkip;
    const need = await sizeOf(src, skip) + minFree, has = free(dataDir);
    if (has < need) refuse(`The disk of the data folder has ${mb(has)} MB free, and this restore needs ${mb(need)} MB: the copy, and the ${mb(minFree)} MB the server keeps free (FILES_MIN_FREE_MB). Make room first, or give the value your server uses with -e FILES_MIN_FREE_MB=<MB> in the docker run line.`);

    const plan = { day, one, ...(one ? { person } : {}), at: now(), stage: 'moving' };
    const n = { folders: 0, files: 0, bytes: 0, kept: 0, passed: 0 };
    await fsp.mkdir(work, { mode: 0o700 });
    try {
      savePlan(plan);
      await fsp.mkdir(before, { mode: 0o700 });
      const mine = path.join(users, one ? person : '');
      if (one) { if (await kind(mine)) await fsp.rename(mine, path.join(before, person)); }
      else for (const name of await names(dataDir)) if (name !== WORK) await fsp.rename(path.join(dataDir, name), path.join(before, name));
      await syncFolder(before); await syncFolder(one && await kind(users) ? users : dataDir);
      savePlan({ ...plan, stage: 'copying' });
      if (one) { await fsp.mkdir(users, { recursive: true, mode: 0o700 }); await copyTree(src, mine, skip, n, true); }
      else await copyTree(src, dataDir, skip, n, false);
      savePlan({ ...plan, stage: 'keeping' });
      if (one) await keepFiles(path.join(before, person), mine, n);
      else await keepAll(n);
      // The copy is in: from here on only what the run left goes, and the plan says so first.
      savePlan({ ...plan, stage: 'done' });
    } catch (e) {
      // Everything goes back as it was; when even that stops, what is left says how to finish it.
      try { await putBack(files.readJson(planFile, plan)); }
      catch (r) { refuse(`Putting the copy back stopped (${codeOf(e)}), and what the data folder held could not all be put back (${codeOf(r)}). ${UNFINISHED}`); }
      refuse(`Putting the copy back stopped (${codeOf(e)}): the data folder is as it was before.`);
    }
    const passed = n.passed ? ` ${many(n.passed, 'link', 'links')} in the copy ${n.passed === 1 ? 'was' : 'were'} left out, as the nightly copy never makes one.` : '';
    const said = `Put back the nightly copy of ${day} for ${one ? 'one person' : 'everyone'}: ${many(n.folders, 'folder', 'folders')} and ${many(n.files, 'file', 'files')} (${mb(n.bytes)} MB) came from the copy, `
      + `and ${many(n.kept, 'file was', 'files were')} kept as ${n.kept === 1 ? 'it is' : 'they are'} now (${KEPT_WORDS}).${passed}`;
    // A failure of this last clean-up leaves the restore as it is: it says so, and how what is left goes. When nothing of
    // the run is left (only the last fsync of the data folder failed), there is nothing for undo to do.
    try { await clearDone(); }
    catch (e) {
      let left = true;
      try { left = await kind(work) !== null; } catch { /* a disk that refuses the look: say what holds when something is left */ }
      if (!left) refuse(`${said} But the disk did not confirm that the data folder is written (${codeOf(e)}). Nothing of the run is left to take away: check the disk of the data folder before the API starts again.`);
      refuse(`${said} But what the run left in ${work} could not all be taken away (${codeOf(e)}): run "node restore.js undo" (in the same docker run line) to take it away. The data folder stays as this restore made it.`);
    }
    return { n, said };
  }
  return { restore, undo };
}

module.exports = { createRestore, KEPT_FILES, KEPT_FOLDERS };
