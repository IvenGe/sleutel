// Random histories of three pages of Release 1 on the page's own rules (web/app/core/sync-rules.js) and the server of
// Release 1 on its own rules (api/lib/sync-rules.js): SYNC-DESIGN 9.5 for P1 (./sim.mjs says what happens in a history
// and what is checked after it, ./device.mjs what the page does). A history that breaks a promise names its seed.
//   node --test test/unit/sync-sim/p1/sim.test.mjs        (SIM_SEEDS=4000 for more histories)
//   node test/unit/sync-sim/p1/sim.mjs 300 1                (the same histories, with their statistics)
import test from 'node:test';
import assert from 'node:assert/strict';
import { history, stats } from './sim.mjs';

const N = Number(process.env.SIM_SEEDS) || 300, FIRST = 1;
test(`P1 on the page's rules: ${N} random histories (seeds ${FIRST} to ${FIRST + N - 1}) keep every promise: nothing written is lost, nothing is deleted that nobody deleted, every device ends equal to the server`, () => {
  const broken = [];
  for (let seed = FIRST; seed < FIRST + N; seed++) {
    try { history(seed); } catch (e) { broken.push(e && /^seed /.test(e.message) ? e.message : `seed ${seed}: ${e && e.stack}`); }
  }
  assert.deepEqual(broken.slice(0, 20), [], `${broken.length} of ${N} histories broke a promise`);
  // the histories reach what they are for: merges that keep both sides, deletes, restores, full storage, tasks
  for (const k of ['kept', 'deletes', 'restores', 'restarts', 'stale', 'slim', 'tasks']) assert.ok(stats[k] > N / 10, `${k}: ${stats[k]}`);
});

// Histories that broke a promise beyond the 300 above (the 12000-history run of the data-loss lens), kept checked by seed.
// Seen failing before the repair: 4265 lost a title the same device had sent (p1Start row 1 sent an older stored copy over
// the copy a restored server went back to); 3473 left a device's view different from the server (p1Incoming row 5 merged a
// clean shortened copy without a base); 5169 lost a text written into a chat deleted here that the stored list still held
// (the start showed it again); 2861, 3718 and 4033 are Release 1's restoreDeletes limit for a delete made before a restore
// and sent after it, and 8637 a skill only a device that got an older storage back held, which the oracle now counts
// (both limits of the history itself, not of the page: ./sim.mjs).
test('P1 on the page\'s rules: the named histories 2861, 3473, 3718, 4033, 4265, 5169 and 8637 keep every promise', () => {
  const broken = [];
  for (const seed of [2861, 3473, 3718, 4033, 4265, 5169, 8637]) {
    try { history(seed); } catch (e) { broken.push(e && /^seed /.test(e.message) ? e.message : `seed ${seed}: ${e && e.stack}`); }
  }
  assert.deepEqual(broken, []);
});

// Histories that broke a promise in the recheck's run past the lens's range (sim.mjs 12000 20001), kept checked by seed.
// Seen failing before this repair (at cdfa75c, and the same at 1a058cd):
//   29908 left a device different from the server: its delete met a newer copy (changed-after-delete), and the fetch that
//     brings the chat back lived only in the tab; the tab was closed before it, and the cursor was already past the chat,
//     so this device never showed it again (a fault of the page: the notes now keep it, meta.back, until it is here).
//   24624 left a device different from the server: a write whose answer was lost came back as this tab's own ('own'),
//     which noted the server's revision beside the signature of the copy before, and the person had undone the change
//     here (a pin, then an unpin): the copy here looked synced and its change never went up (a fault of the page: 'own'
//     now drops the signature when the notes did not know that revision, so the copy goes up once more).
//   23943 lost a text: Release 1's restoreDeletes limit in a form the history did not count (a device puts the chat on the
//     revision a restored server went back to and deletes it; the tombstone carries no base, so a third device takes it
//     for a delete of its newer copy, acknowledged before the restore). The history now counts it (./sim.mjs).
//   21885 lost a text: the history's stand-in of the page wrote, with the storage full, notes newer than the chats kept,
//     which the engine does not (core/sync.js storedNotes); after a reload a delete went on the newer revision without
//     its text ever being shown. The stand-in now writes the notes as the engine does (./device.mjs).
test('P1 on the page\'s rules: the named histories 21885, 23943, 24624 and 29908 keep every promise', () => {
  const broken = [];
  for (const seed of [21885, 23943, 24624, 29908]) {
    try { history(seed); } catch (e) { broken.push(e && /^seed /.test(e.message) ? e.message : `seed ${seed}: ${e && e.stack}`); }
  }
  assert.deepEqual(broken, []);
});

// Run F (the second item run E left open): a history that broke a promise in the recheck's run sim.mjs 12000 68001, kept
// checked by seed. Seen failing on a730b65 (and the same at cdfa75c): 75406 lost a text. Device C deleted a chat, the
// server took the delete, and was then put back from a backup that holds the chat as C's still open tab wrote it. C's next
// pull brought it as that tab's own write ('same'), and as the chat was deleted in that tab, the delete went again and was
// taken; device A, whose rename of the chat had won over the first delete, then took the new tombstone for a later delete
// and removed its copy (a fault of the page: a delete the server took is done, and such an echo is now fetched instead).
test('P1 on the page\'s rules: the named history 75406 keeps every promise', () => {
  const broken = [];
  for (const seed of [75406]) {
    try { history(seed); } catch (e) { broken.push(e && /^seed /.test(e.message) ? e.message : `seed ${seed}: ${e && e.stack}`); }
  }
  assert.deepEqual(broken, []);
});

// Run F's closing check: a history that broke a promise in the run sim.mjs 12000 92001, kept checked by seed. Seen failing
// on 615d08a (and the same on a730b65): 'seed 97466: device B differs from the server in c97466-4'. B had an edit box open
// in a chat while another writer wrote it twice (revisions 180 and 196); B passed over both, its cursor going to 195. The
// server was then put back from a backup taken between the two writes, so it held 180 again, and B's start check noted
// 180 for its unchanged copy, which was still the one of revision 149, and fetched nothing: B kept the older copy for good
// (a fault of the page's rules: a revision on the list newer than the one this device last took is now fetched and merged).
test('P1 on the page\'s rules: the named history 97466 keeps every promise', () => {
  const broken = [];
  for (const seed of [97466]) {
    try { history(seed); } catch (e) { broken.push(e && /^seed /.test(e.message) ? e.message : `seed ${seed}: ${e && e.stack}`); }
  }
  assert.deepEqual(broken, []);
});

// Found by the run of run F's repair over fresh histories (sim.mjs 24000 104001), kept checked by seed. Seen failing on
// a730b65 and 615d08a: 'seed 107580: the settings of B differ from the server's'. B changed a setting; the server wrote it
// and stopped before it answered; B set the setting back before its next round, and that round's pull brought the
// server's copy as B's own write, whose revision the notes took beside the signature of the copy before that write. B's
// settings looked synced and stayed different from every other device's (a fault of the page: core/sync.js settingsNews,
// which the stand-in follows; the settings now count as changed here then, as a chat does since seed 24624).
test('P1 on the page\'s rules: the named history 107580 keeps every promise', () => {
  const broken = [];
  for (const seed of [107580]) {
    try { history(seed); } catch (e) { broken.push(e && /^seed /.test(e.message) ? e.message : `seed ${seed}: ${e && e.stack}`); }
  }
  assert.deepEqual(broken, []);
});

// Found by the same repair's run over fresh histories (sim.mjs 24000 128001), kept checked by seed. Seen failing on
// a730b65 and on this branch before the history counted it: 'seed 136915: lost: <136915.31>'. Not a fault of the page's
// rules: the known limit of a server put back from a backup (a tombstone carries no base), reached through a delete that
// device A made in its tab before its own write's answer came. The backup held that write; after the restore, A's pull
// brought it as A's own, which gave the delete the backup's revision, and the server took it over B's rename that B had
// acknowledged before the restore and not sent again yet. The history now counts that form of the limit too (sim.mjs, the
// restore), as it counts the others (restoreDeletes).
test('P1 on the page\'s rules: the named history 136915 keeps every promise', () => {
  const broken = [];
  for (const seed of [136915]) {
    try { history(seed); } catch (e) { broken.push(e && /^seed /.test(e.message) ? e.message : `seed ${seed}: ${e && e.stack}`); }
  }
  assert.deepEqual(broken, []);
});
