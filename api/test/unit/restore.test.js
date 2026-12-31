'use strict';
// Putting a nightly copy back (api/lib/restore.js, and the command api/restore.js that README's Nightly copy of the data
// gives), on a data folder in a temporary place: the real files.js, ledger.js, backup.js and shares.js write it and read
// it, as the API does, and backup.js makes the copy, as it does each night. A restore keeps as they are now what was
// spent on the site's Claude key this month, the paired devices and the shared links; everything else comes from the copy.
// No server runs and nothing goes to the network.
//   node --test api/test/unit/restore.test.js
// Seen failing (IMPROVE1 note 13, recent-3 and recent-2 of the review of 05d7843): the module is new, so on da91658 every
// test failed with MODULE_NOT_FOUND. The same tests, run with the restore done by README's commands of da91658 in its place
// (rm -rf and cp -a, scratchpad ux/build/improve1-4/sync-restore-keys/readme-restore.js), failed for the finding's reason:
// 'a restore of one person ...' with "the month's spending went back from $15 to $5" (the copy's site-ledger.json came
// back), and 'a restore of everyone ...' with "paired/index.json as it is now": the copy's index came back, without the
// unpair of the afternoon (and with it the copy's paired.json, shares.json and site-ledger.json of that night).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs'), os = require('os'), path = require('path'), crypto = require('crypto');
const { spawnSync } = require('child_process');
const createFiles = require('../../lib/files');
const { createLedger, createLimits, createMeter } = require('../../lib/ledger');
const { createBackup } = require('../../lib/backup');
const createShares = require('../../lib/shares');
const { createRestore } = require('../../lib/restore');
const { fakeRes, call } = require('./fakes');

const COMMAND = path.join(__dirname, '..', '..', 'restore.js');
// The night of 30 December 2026: what was there at 01:00, the copy at 02:30, what changed by 15:00.
const DAY = '2026-12-30', BEFORE = Date.UTC(2026, 11, 30, 1, 0), NIGHT = Date.UTC(2026, 11, 30, 2, 30), LATER = Date.UTC(2026, 11, 30, 15, 0);
const ANN = 'ann@example.test', BOB = 'bob@example.test';
const folderOf = email => crypto.createHash('sha256').update(email).digest('hex').slice(0, 32);
const ROOT = 'Run this as the user of the API: leave out --user 0, so that the files it puts back belong to the API.';

// A data folder and a folder of copies in a temporary place, a clock, and the parts of the API that write in them.
function world(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sleutel-restore-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const data = path.join(root, 'data'), backups = path.join(root, 'backups');
  fs.mkdirSync(data);
  const w = { root, data, backups, t: BEFORE };
  w.now = () => w.t;
  w.files = createFiles({ now: w.now, pid: process.pid });
  w.dir = email => path.join(data, 'users', folderOf(email));
  w.chat = (email, id, text) => w.files.writeJson(path.join(w.dir(email), 'chats', id + '.json'), { id, text });
  w.chatText = (email, id) => (w.files.readJson(path.join(w.dir(email), 'chats', id + '.json'), null) || {}).text;
  w.person = email => { fs.mkdirSync(path.join(w.dir(email), 'chats'), { recursive: true, mode: 0o700 }); w.files.writeJson(path.join(w.dir(email), 'meta.json'), { email }); };
  // The ledger of the site's key as the API makes it at its start; a dollar is 50,000 tokens out of Opus 5.5.
  w.ledger = () => createLedger({ files: w.files, now: w.now, later: () => 0, cancel: () => {} });
  w.spend = (ledger, email, dollars) => { ledger.add(w.dir(email), { model: 'claude-opus-5-5', usage: { in: 0, out: dollars * 50000 } }); ledger.flush(); };
  // The nightly copy (lib/backup.js), made at 02:30; the clock then goes on to the afternoon.
  w.nightly = async (at = NIGHT) => {
    w.t = at;
    await createBackup({ dataDir: data, dir: backups, keep: 5, hour: 2, reserve: 0, now: w.now, free: () => 1e15 }).tick();
    assert.ok(fs.existsSync(path.join(backups, new Date(at).toISOString().slice(0, 10), 'backup.json')), 'the copy is made');
    w.t = LATER;
  };
  w.restore = (o = {}) => createRestore({ dataDir: data, backupDir: backups, files: w.files, now: w.now, free: () => 1e15, minFree: 0, uid: 1000, ...o });
  w.shares = () => createShares({ dir: path.join(data, 'shares'), files: w.files, now: w.now });
  w.account = email => ({ dir: w.dir(email), idx: { chats: {}, deleted: {} }, chatFile: id => path.join(w.dir(email), 'chats', id + '.json'), blob: name => path.join(w.dir(email), name + '.json') });
  return w;
}
// Every file and folder under dir with its mode, and the text of each file: what "as it was" means.
function tree(dir) {
  const out = {};
  const walk = (d, rel) => {
    for (const name of fs.readdirSync(d).sort()) {
      const p = path.join(d, name), r = rel ? rel + '/' + name : name, st = fs.lstatSync(p);
      if (st.isDirectory()) { out[r + '/'] = st.mode & 0o7777; walk(p, r); }
      else out[r] = [st.mode & 0o7777, fs.readFileSync(p, 'utf8')];
    }
  };
  walk(dir, '');
  return out;
}
const refusal = async (promise, said) => { await assert.rejects(promise, e => { assert.equal(e.said, said); assert.equal(e.refused, true); return true; }); };
const share = async (w, email, chatId) => (await call(w.shares(), 'POST', '/share', { account: w.account(email), body: { chat: { id: chatId, title: 'About ' + chatId, messages: [{ role: 'user', text: 'Hello' }] } } })).body.id;
const visit = async (w, id) => { const res = fakeRes(); await w.shares().publicPage.serve(res, '/share/' + id); return res.status; };
const linksOf = async (w, email) => (await call(w.shares(), 'GET', '/shares', { account: w.account(email) })).body.shares.map(x => x.id);

test('a restore of one person keeps what they spent this month on the site\'s key: a message over the limit is still refused', async t => {
  const w = world(t);
  w.person(ANN);
  w.chat(ANN, 'chat-roses', 'Roses as they were that night');
  let ledger = w.ledger();
  w.spend(ledger, ANN, 5);
  await w.nightly();
  // During the day: $10 more on the site's key, and the chat changes; the person asks for their chats of that night back.
  w.spend(ledger, ANN, 10);
  w.chat(ANN, 'chat-roses', 'Roses changed in the afternoon');
  assert.equal(ledger.spent(w.dir(ANN)), 15e6);
  const done = await w.restore().restore({ day: DAY, person: folderOf(ANN) });
  assert.match(done.said, /^Put back the nightly copy of 2026-12-30 for one person: 2 folders and 2 files \(\d+ MB\) came from the copy, and 1 file was kept as it is now \(what was spent on the site's Claude key this month, the paired devices and the shared links\)\.$/);
  // The API starts again on the folder.
  ledger = w.ledger();
  assert.equal(w.chatText(ANN, 'chat-roses'), 'Roses as they were that night', 'the chats are as on that night');
  assert.equal(ledger.spent(w.dir(ANN)) / 1e6, 15, `the month's spending went back from $15 to $${ledger.spent(w.dir(ANN)) / 1e6}`);
  // At a limit of $15 a month the next message is refused, as it was before the restore.
  const meter = createMeter({ ledger, limitOf: createLimits({ siteLimit: 15e6, now: w.now }).limitOf, now: w.now });
  const m = meter.begin({ email: ANN, account: { dir: w.dir(ANN) } }, { length: 300 });
  assert.equal(m.refused && m.refused.type, 'monthly_limit_error', 'a message over the limit is refused');
  assert.equal(fs.existsSync(path.join(w.data, '.restore')), false, 'nothing of the run is left');
});

test('a restore of everyone keeps the paired devices and the shared links as they are now; a person whose folder the copy lacks keeps theirs', async t => {
  const w = world(t);
  w.person(ANN);
  w.chat(ANN, 'chat-roses', 'Roses that night');
  let ledger = w.ledger();
  w.spend(ledger, ANN, 4);
  const stopped = await share(w, ANN, 'chat-roses');
  // A device paired that night: its line in the index of paired/ and in the person's paired.json.
  w.files.writeJsonDurable(path.join(w.data, 'paired', 'index.json'), { 'pd-laptop': { dir: folderOf(ANN) } });
  w.files.writeTextDurable(path.join(w.data, 'paired', 'count'), '1\n');
  w.files.writeJsonDurable(path.join(w.dir(ANN), 'paired.json'), { devices: [{ id: 'pd-laptop', name: 'Laptop', state: 'paired' }] });
  await w.nightly();
  // Since that night: the link is stopped and another made, the device unpaired, $6 more spent, and bob, who was not
  // there that night, came, spent $3 and shared a chat.
  assert.equal((await call(w.shares(), 'DELETE', '/share/' + stopped, { account: w.account(ANN) })).status, 200);
  w.chat(ANN, 'chat-tulips', 'Tulips of the afternoon');
  const made = await share(w, ANN, 'chat-tulips');
  w.files.writeJsonDurable(path.join(w.data, 'paired', 'index.json'), { 'pd-laptop': { dir: folderOf(ANN), revoked: LATER } });
  w.files.writeTextDurable(path.join(w.data, 'paired', 'count'), '0\n');
  w.files.writeJsonDurable(path.join(w.dir(ANN), 'paired.json'), { devices: [{ id: 'pd-laptop', name: 'Laptop', state: 'revoked', revokedAt: LATER }] });
  w.spend(ledger, ANN, 6);
  w.person(BOB);
  w.spend(ledger, BOB, 3);
  w.chat(BOB, 'chat-bob', 'Bob\'s chat');
  const bobs = await share(w, BOB, 'chat-bob');
  const kept = ['paired/index.json', 'paired/count', `users/${folderOf(ANN)}/paired.json`, `users/${folderOf(ANN)}/shares.json`, `users/${folderOf(ANN)}/site-ledger.json`,
    `users/${folderOf(BOB)}/site-ledger.json`, `users/${folderOf(BOB)}/shares.json`];
  const now = Object.fromEntries(kept.map(f => [f, fs.readFileSync(path.join(w.data, f), 'utf8')]));
  const sharesNow = tree(path.join(w.data, 'shares'));
  const done = await w.restore().restore({ day: DAY });
  assert.match(done.said, /^Put back the nightly copy of 2026-12-30 for everyone: \d+ folders and \d+ files \(\d+ MB\) came from the copy, and \d+ files were kept as they are now \(what was spent on the site's Claude key this month, the paired devices and the shared links\)\.$/);
  ledger = w.ledger();
  assert.equal(w.chatText(ANN, 'chat-roses'), 'Roses that night');
  assert.equal(w.chatText(ANN, 'chat-tulips'), undefined, 'a chat made since is not in the copy');
  for (const f of kept) assert.equal(fs.readFileSync(path.join(w.data, f), 'utf8'), now[f], `${f} as it is now`);
  assert.deepEqual(tree(path.join(w.data, 'shares')), sharesNow, 'the shared copies, their ends and opened notes as they are now');
  assert.equal(await visit(w, stopped), 404, 'a link stopped since that night stays stopped');
  assert.equal(await visit(w, made), 200, 'a link made since still works');
  assert.deepEqual(await linksOf(w, ANN), [made], 'the list of links is today\'s');
  assert.equal(ledger.spent(w.dir(ANN)) / 1e6, 10, 'what ann spent since still counts');
  // Bob's folder was not in the copy: it holds his kept files and nothing else.
  assert.deepEqual(fs.readdirSync(w.dir(BOB)).sort(), ['shares.json', 'site-ledger.json']);
  assert.equal(ledger.spent(w.dir(BOB)) / 1e6, 3, 'bob keeps what he spent');
  assert.equal(await visit(w, bobs), 200, 'bob\'s link works');
  assert.equal(fs.existsSync(path.join(w.data, 'backup.json')), false, 'the backup.json of the copy is left out');
  assert.equal(fs.existsSync(path.join(w.data, '.restore')), false);
});

test('what comes from the copy is copied as cp -a does: modes and times kept, and a file of its own, never a link to the copies', async t => {
  const w = world(t);
  w.person(ANN);
  w.chat(ANN, 'chat-roses', 'Roses');
  const file = path.join(w.dir(ANN), 'chats', 'chat-roses.json');
  fs.chmodSync(file, 0o640);
  fs.utimesSync(file, BEFORE / 1000, BEFORE / 1000);
  await w.nightly();
  // A second copy the night after: the file did not change, so it is a hard link between the two copies.
  await w.nightly(NIGHT + 864e5);
  const inCopy = path.join(w.backups, DAY, 'users', folderOf(ANN), 'chats', 'chat-roses.json');
  assert.equal(fs.statSync(inCopy).nlink, 2, 'the copies share the file');
  await w.restore().restore({ day: DAY, person: folderOf(ANN) });
  const st = fs.statSync(file), was = fs.statSync(inCopy);
  assert.equal(st.mode & 0o7777, 0o640, 'the mode');
  assert.equal(Math.round(st.mtimeMs), BEFORE, 'the time');
  assert.equal(st.nlink, 1, 'a file of its own');
  assert.notEqual(st.ino, was.ino);
  assert.equal(fs.statSync(path.join(w.dir(ANN), 'chats')).mode & 0o7777, 0o700, 'the folders keep their mode');
  fs.writeFileSync(file, '{"changed":true}');
  assert.equal(fs.readFileSync(inCopy, 'utf8'), JSON.stringify({ id: 'chat-roses', text: 'Roses' }), 'a change of the file put back changes no copy');
});

test('a failure while copying leaves the data folder as it was, for everyone and for one person, and says so', async t => {
  for (const person of [undefined, folderOf(ANN)]) {
    const w = world(t);
    w.person(ANN); w.person(BOB);
    for (let i = 0; i < 5; i++) { w.chat(ANN, 'chat-' + i, 'Night ' + i); w.chat(BOB, 'chat-' + i, 'Night ' + i); }
    w.spend(w.ledger(), ANN, 2);
    await w.nightly();
    for (let i = 0; i < 5; i++) { w.chat(ANN, 'chat-' + i, 'Afternoon ' + i); w.chat(BOB, 'chat-' + i, 'Afternoon ' + i); }
    fs.mkdirSync(path.join(w.data, 'shares'), { recursive: true });
    w.files.writeJson(path.join(w.data, 'shares', 'link-of-the-afternoon.json'), { at: LATER });
    const was = tree(w.data);
    // The disk refuses the fourth file the copy puts back.
    let copies = 0;
    const fsp = { ...fs.promises, copyFile: async (...a) => { if (++copies === 4) throw Object.assign(new Error('i/o error on ' + a[1]), { code: 'EIO' }); return fs.promises.copyFile(...a); } };
    await refusal(w.restore({ fsp }).restore({ day: DAY, person }), 'Putting the copy back stopped (EIO): the data folder is as it was before.');
    assert.equal(copies, 4, 'it stopped where the disk refused');
    assert.deepEqual(tree(w.data), was, `${person ? 'one person' : 'everyone'}: the data folder as it was`);
  }
});

// The run killed (Ctrl-C, a power cut, docker kill) while it takes away what it left at its very end, once the copy is
// in: a recursive rm takes a folder's files away one by one, so a part of what the data folder held before is still in
// .restore/before. Then undo only takes away what is left, and the data folder stays as the restore made it. A new
// restore tried before that says so. The same when the disk refuses that last clean-up (EIO): the copy is in, and undo
// takes away what is left.
// Seen failing before the cure (review of part 4, server-and-privacy: restore-kill.js on 18,027 files, rm-order.js): the
// rm of .restore took plan.json first, so undo refused with "holds no plan that can be read, ... move it back by hand",
// which would put a part of the old data over the finished restore, and a new restore refused with the words of a run
// that did not finish. An EIO there threw the bare error ("The restore stopped (EIO)." from the command).
test('a kill or a failure while it takes away what it left at its end keeps the restore, and undo takes away the rest', async t => {
  for (const how of ['kill', 'EIO']) for (const person of [undefined, folderOf(ANN)]) {
    const w = world(t), what = `${how}, ${person ? 'one person' : 'everyone'}`;
    w.person(ANN); w.person(BOB);
    for (let i = 0; i < 20; i++) { w.chat(ANN, 'chat-' + i, 'Night ' + i); w.chat(BOB, 'chat-' + i, 'Night ' + i); }
    const ledger = w.ledger();
    w.spend(ledger, ANN, 2);
    await w.nightly();
    for (let i = 0; i < 20; i++) { w.chat(ANN, 'chat-' + i, 'Afternoon ' + i); w.chat(BOB, 'chat-' + i, 'Afternoon ' + i); }
    w.spend(ledger, ANN, 3);
    const work = path.join(w.data, '.restore');
    // The first rm of anything in .restore does what Node's recursive rm does when it is stopped half way: plan.json
    // goes at once when the whole folder of the run is taken away, and half of the files of before go. Then the run is
    // killed there (that rm never comes back) or the disk refuses (EIO).
    let cut = false;
    const fsp = { ...fs.promises, rm: async (p, o) => {
      if (cut || !(p === work || p.startsWith(work + path.sep))) return fs.promises.rm(p, o);
      cut = true;
      if (p === work) fs.rmSync(path.join(work, 'plan.json'), { force: true });
      const files = [], walk = d => { for (const e of fs.readdirSync(d, { withFileTypes: true })) if (e.isDirectory()) walk(path.join(d, e.name)); else files.push(path.join(d, e.name)); };
      if (fs.existsSync(path.join(work, 'before'))) walk(path.join(work, 'before'));
      assert.ok(files.length > 10, `${what}: what the data folder held before is still there when the clean-up starts`);
      for (const f of files.slice(0, Math.ceil(files.length / 2))) fs.rmSync(f);
      if (how === 'kill') return new Promise(() => {});
      throw Object.assign(new Error('i/o error on ' + p), { code: 'EIO' });
    } };
    const run = w.restore({ fsp }).restore({ day: DAY, person });
    if (how === 'kill') { void run.catch(() => {}); for (let i = 0; i < 400 && !cut; i++) await new Promise(res => setTimeout(res, 5)); }
    else {
      await assert.rejects(run, e => {
        assert.equal(e.refused, true, `${what}: refused with words, not a bare ${e.code}`);
        assert.match(e.said, new RegExp(`^Put back the nightly copy of 2026-12-30 for ${person ? 'one person' : 'everyone'}: .* But what the run left in ${work.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')} could not all be taken away \\(EIO\\): run "node restore\\.js undo" \\(in the same docker run line\\) to take it away\\. The data folder stays as this restore made it\\.$`));
        return true;
      });
    }
    assert.equal(cut, true, `${what}: it came to the clean-up at its end`);
    const r = w.restore();
    await refusal(r.restore({ day: DAY, person }), `The restore of the nightly copy of 2026-12-30 had finished, but what it left in ${work} is not all taken away yet. `
      + 'Run "node restore.js undo" (in the same docker run line) to take it away: the data folder stays as that restore made it.');
    assert.deepEqual(await r.undo(), { said: 'The restore of the nightly copy of 2026-12-30 had finished; what it left is taken away.' }, what);
    assert.equal(fs.existsSync(work), false, `${what}: nothing of the run is left`);
    assert.equal(w.chatText(ANN, 'chat-7'), 'Night 7', `${what}: the restore stays`);
    assert.equal(w.chatText(BOB, 'chat-7'), person ? 'Afternoon 7' : 'Night 7', `${what}: bob's chats`);
    assert.equal(w.ledger().spent(w.dir(ANN)) / 1e6, 5, `${what}: what was spent since still counts`);
    assert.match((await r.restore({ day: DAY, person })).said, /^Put back the nightly copy of 2026-12-30 /, `${what}: a restore runs again`);
  }
});

// Two ends of a run whose data folder is as it should be, but whose words did not say so (recheck-1 of part 4, nit):
// (1) only the last fsync of the data folder fails, when nothing of the run is left: undo has nothing to do, so the
// words do not send the owner to it; (2) a kill in the clean-up after plan.json went and before .restore did, or one
// before the plan was written, leaves an empty .restore: that holds nothing of a copy, so a new restore runs and undo
// says there is nothing to undo.
test('a restore whose last fsync fails, or that left an empty .restore, says what is true and does not send the owner to undo', async t => {
  for (const person of [undefined, folderOf(ANN)]) {
    const w = world(t), what = person ? 'one person' : 'everyone', work = path.join(w.data, '.restore');
    w.person(ANN); w.person(BOB);
    w.chat(ANN, 'c', 'Night');
    await w.nightly();
    w.chat(ANN, 'c', 'Afternoon');
    let armed = true;
    const fsp = { ...fs.promises, open: async (p, f) => {
      const h = await fs.promises.open(p, f);
      if (!(armed && p === w.data && !fs.existsSync(work))) return h;
      armed = false;
      return { sync: async () => { throw Object.assign(new Error('i/o error on ' + p), { code: 'EIO' }); }, close: () => h.close() };
    } };
    await assert.rejects(w.restore({ fsp }).restore({ day: DAY, person }), e => {
      assert.equal(e.refused, true, `${what}: refused with words`);
      assert.match(e.said, new RegExp(`^Put back the nightly copy of 2026-12-30 for ${person ? 'one person' : 'everyone'}: .* But the disk did not confirm that the data folder is written \\(EIO\\)\\. Nothing of the run is left to take away: check the disk of the data folder before the API starts again\\.$`), what);
      assert.doesNotMatch(e.said, /undo/, `${what}: undo has nothing to do`);
      return true;
    });
    assert.equal(armed, false, `${what}: the last fsync was the one refused`);
    assert.equal(fs.existsSync(work), false, `${what}: nothing of the run is left`);
    assert.equal(w.chatText(ANN, 'c'), 'Night', `${what}: the copy is in`);
    const r = w.restore();
    assert.deepEqual(await r.undo(), { said: 'There is nothing to undo: no restore was left unfinished.' }, what);
    // (2) An empty .restore, as a kill leaves it after plan.json went, or before it was written.
    fs.mkdirSync(work, { mode: 0o700 });
    assert.deepEqual(await r.undo(), { said: 'There is nothing to undo: no restore was left unfinished.' }, `${what}: an empty .restore`);
    assert.equal(fs.existsSync(work), false, `${what}: undo takes the empty .restore away`);
    w.chat(ANN, 'c', 'Evening');
    fs.mkdirSync(work, { mode: 0o700 });
    assert.match((await r.restore({ day: DAY, person })).said, /^Put back the nightly copy of 2026-12-30 /, `${what}: a restore runs over an empty .restore`);
    assert.equal(w.chatText(ANN, 'c'), 'Night', `${what}: and puts the copy back`);
    assert.equal(fs.existsSync(work), false, `${what}: nothing of the run is left`);
  }
});

// A failure while copying is rolled back, and that rollback is stopped in its turn once it has put back what the data
// folder held (or a part of it): the disk refuses (EIO) or the run is killed at the fsync of users/, at the rename of the
// last entry moved back, or at the rm of .restore/before or of .restore. Then undo, which runs the rollback again, only
// moves back what is still aside: what was put back stays as it was, and a restore runs again after it.
// Seen failing before the cure (recheck-1 of part 4, rollback-twice.js): the plan still said 'copying', so undo took what
// had just been put back for a part of the copy and removed it, saying it was back: one person lost their whole folder,
// and for everyone a stopped rm of .restore/before lost users/, and a stopped rename the entries moved back before it.
test('a rollback stopped after it put back what was there leaves it as it was when undo runs it again', async t => {
  for (const how of ['EIO', 'kill']) for (const person of [undefined, folderOf(ANN)]) {
    const points = person ? [['open', 'users'], ['rm', '.restore/before'], ['rm', '.restore']]
      : [['rename', '.restore/before/users'], ['rm', '.restore/before'], ['rm', '.restore']];
    for (const [fn, at] of points) await t.test(`${how} at ${fn} ${at}, ${person ? 'one person' : 'everyone'}`, async st => {
      const w = world(st), what = st.name;
      w.person(ANN); w.person(BOB);
      for (let i = 0; i < 5; i++) { w.chat(ANN, 'chat-' + i, 'Night ' + i); w.chat(BOB, 'chat-' + i, 'Night ' + i); }
      w.spend(w.ledger(), ANN, 2);
      w.files.writeJsonDurable(path.join(w.data, 'paired', 'index.json'), { 'pd-laptop': { dir: folderOf(ANN) } });
      await w.nightly();
      for (let i = 0; i < 5; i++) { w.chat(ANN, 'chat-' + i, 'Afternoon ' + i); w.chat(BOB, 'chat-' + i, 'Afternoon ' + i); }
      w.files.writeJson(path.join(w.data, 'shares', 'link-of-the-afternoon.json'), { at: LATER });
      // An entry at the top of the data folder that is none of the kept folders, and is moved back ahead of users/.
      w.files.writeJson(path.join(w.data, 'notes.json'), { at: LATER });
      const was = tree(w.data);
      // The disk refuses the fourth file the copy puts back; then the first call of fn on at in the rollback fails as
      // well, or never comes back.
      let copies = 0, failed = false, hit = false;
      const target = path.join(w.data, at);
      const fsp = { ...fs.promises,
        copyFile: async (...a) => { if (++copies === 4) { failed = true; throw Object.assign(new Error('i/o error on ' + a[1]), { code: 'EIO' }); } return fs.promises.copyFile(...a); },
        [fn]: async (p, ...a) => {
          if (!failed || hit || p !== target) return fs.promises[fn](p, ...a);
          hit = true;
          if (how === 'kill') return new Promise(() => {});
          throw Object.assign(new Error('i/o error on ' + p), { code: 'EIO' });
        } };
      const run = w.restore({ fsp }).restore({ day: DAY, person });
      if (how === 'kill') { void run.catch(() => {}); for (let i = 0; i < 400 && !hit; i++) await new Promise(res => setTimeout(res, 5)); }
      else {
        await assert.rejects(run, e => {
          assert.match(e.said, /^Putting the copy back stopped \(EIO\), and what the data folder held could not all be put back \(EIO\)\. A restore that did not finish left /, what);
          return true;
        });
      }
      assert.equal(hit, true, `${what}: the rollback came there`);
      const r = w.restore();
      assert.deepEqual(await r.undo(), { said: `What the data folder held before the restore of the nightly copy of 2026-12-30 is back${person ? ' for that person' : ''}.` }, what);
      assert.deepEqual(tree(w.data), was, `${what}: the data folder as it was`);
      assert.match((await r.restore({ day: DAY, person })).said, /^Put back the nightly copy of 2026-12-30 /, `${what}: a restore runs again`);
      assert.equal(w.chatText(ANN, 'chat-3'), 'Night 3', what);
    });
  }
});

test('it refuses root, a day that is no whole copy, a person who is not in the copy, a hex that is a path, too little room and an unfinished run, each with its words', async t => {
  const w = world(t);
  w.person(ANN);
  w.chat(ANN, 'chat-roses', 'Roses');
  await w.nightly();
  fs.mkdirSync(path.join(w.backups, '2026-12-31.part', 'users'), { recursive: true });       // a copy being made
  fs.mkdirSync(path.join(w.backups, '2026-12-29', 'users'), { recursive: true });            // no backup.json: not whole
  const was = tree(w.data);
  const r = w.restore();
  await refusal(w.restore({ uid: 0 }).restore({ day: DAY }), ROOT);
  await refusal(w.restore({ uid: 0 }).undo(), ROOT);
  for (const day of ['2026-12-31', '2026-12-29', '2026-12-28'])
    await refusal(r.restore({ day }), `There is no whole nightly copy of ${day} in ${w.backups}: a whole copy is a folder of that name with its backup.json. The copies there: 2026-12-30.`);
  for (const day of ['30-12-2026', '../2026-12-30', '', undefined]) await refusal(r.restore({ day }), 'Give the day of a nightly copy, as 2026-12-30.');
  await refusal(r.restore({ day: DAY, person: folderOf(BOB) }), 'The nightly copy of 2026-12-30 has no folder of that person.');
  const hexWords = 'Name the person by the 32 hex characters of their folder (users/<32 hex>, the start of the sha256 of their address), in small letters.';
  for (const person of ['../x', '../../' + folderOf(ANN), folderOf(ANN).toUpperCase(), folderOf(ANN) + '0', '', 'users/' + folderOf(ANN)]) await refusal(r.restore({ day: DAY, person }), hexWords);
  await refusal(w.restore({ free: () => 300 * 1024 * 1024, minFree: 2048 * 1024 * 1024 }).restore({ day: DAY }),
    'The disk of the data folder has 300 MB free, and this restore needs 2049 MB: the copy, and the 2048 MB the server keeps free (FILES_MIN_FREE_MB). '
    + 'Make room first, or give the value your server uses with -e FILES_MIN_FREE_MB=<MB> in the docker run line.');
  assert.deepEqual(tree(w.data), was, 'nothing was touched');
  // A run that did not finish (stopped while it copied: its copyFile never comes back, as a kill or a power cut).
  let copies = 0;
  const hang = { ...fs.promises, copyFile: async (...a) => { if (++copies === 2) return new Promise(() => {}); return fs.promises.copyFile(...a); } };
  w.chat(ANN, 'chat-roses', 'Roses of the afternoon');
  const now = tree(w.data);
  void w.restore({ fsp: hang }).restore({ day: DAY });
  for (let i = 0; i < 200 && copies < 2; i++) await new Promise(res => setTimeout(res, 5));
  assert.equal(copies, 2, 'the run stopped in the middle');
  const left = `A restore that did not finish left ${path.join(w.data, '.restore')}: the data folder may hold a part of a copy, and what it held before is kept there. `
    + 'Run "node restore.js undo" (in the same docker run line) to put back what was there, then the restore again.';
  await refusal(r.restore({ day: DAY }), left);
  await refusal(r.restore({ day: DAY, person: folderOf(ANN) }), left);
  // undo puts back what was there; the restore can then run again.
  assert.deepEqual(await r.undo(), { said: 'What the data folder held before the restore of the nightly copy of 2026-12-30 is back.' });
  assert.deepEqual(tree(w.data), now, 'as it was before the run that stopped');
  assert.deepEqual(await r.undo(), { said: 'There is nothing to undo: no restore was left unfinished.' });
  await r.restore({ day: DAY });
  assert.equal(w.chatText(ANN, 'chat-roses'), 'Roses');
});

test('what it says names no address and no path under users/', async t => {
  const w = world(t);
  w.person(ANN); w.person(BOB);
  w.chat(ANN, 'chat-roses', 'Roses');
  w.spend(w.ledger(), ANN, 1);
  await w.nightly();
  const said = [(await w.restore().restore({ day: DAY })).said, (await w.restore().restore({ day: DAY, person: folderOf(ANN) })).said];
  for (const bad of [{ day: DAY, person: folderOf(BOB) + 'x' }, { day: DAY, person: crypto.createHash('sha256').update('nobody@example.test').digest('hex').slice(0, 32) }]) {
    try { await w.restore().restore(bad); } catch (e) { said.push(e.said); }
  }
  const fsp = { ...fs.promises, copyFile: async () => { throw Object.assign(new Error('refused: ' + w.dir(ANN)), { code: 'EACCES' }); } };
  try { await w.restore({ fsp }).restore({ day: DAY, person: folderOf(ANN) }); } catch (e) { said.push(e.said); }
  assert.equal(said.length, 5);
  for (const s of said) {
    assert.equal(typeof s, 'string');
    for (const secret of ['@', folderOf(ANN), folderOf(BOB), 'example.test']) assert.ok(!s.includes(secret), `"${s}" names ${secret}`);
    assert.doesNotMatch(s, /users\/[0-9a-f]/, 'no path under users/');
  }
});

// The command of README, as a process of its own on the same kind of folders: as the user of the API (when the tests
// run as root, as another user that owns the folders, as the API's user owns its volume), and refused as root.
test('node restore.js does what the module does, and refuses root and words it does not know', async t => {
  const w = world(t);
  w.person(ANN);
  w.chat(ANN, 'chat-roses', 'Roses that night');
  let ledger = w.ledger();
  w.spend(ledger, ANN, 5);
  await w.nightly();
  w.spend(ledger, ANN, 10);
  w.chat(ANN, 'chat-roses', 'Roses of the afternoon');
  // The command and lib/ as the image has them (api/Dockerfile: COPY restore.js and lib to its WORKDIR), in a folder the
  // user it runs as can read.
  const app = path.join(w.root, 'app');
  fs.mkdirSync(app);
  fs.copyFileSync(COMMAND, path.join(app, 'restore.js'));
  fs.cpSync(path.join(__dirname, '..', '..', 'lib'), path.join(app, 'lib'), { recursive: true });
  const root = typeof process.getuid === 'function' && process.getuid() === 0;
  const as = root ? { uid: 65534, gid: 65534 } : {};
  if (root) {
    const own = p => { fs.lchownSync(p, 65534, 65534); if (fs.lstatSync(p).isDirectory()) for (const n of fs.readdirSync(p)) own(path.join(p, n)); };
    own(w.root);
  }
  const run = (args, o = as) => spawnSync(process.execPath, ['restore.js', ...args], { ...o, cwd: app, encoding: 'utf8', timeout: 30000,
    env: { PATH: process.env.PATH, DATA_DIR: w.data, BACKUP_DIR: w.backups, FILES_MIN_FREE_MB: '0' } });
  if (root) {
    const r = run([DAY], {});
    assert.deepEqual([r.status, r.stdout, r.stderr.trim()], [1, '', ROOT], 'refused as root');
  }
  const usage = run([]);
  assert.equal(usage.status, 1);
  assert.match(usage.stderr, /^Use: node restore\.js <day>/);
  assert.equal(run(['undo', 'more']).status, 1);
  const bad = run([DAY, '../x']);
  assert.deepEqual([bad.status, bad.stderr.trim()], [1, 'Name the person by the 32 hex characters of their folder (users/<32 hex>, the start of the sha256 of their address), in small letters.']);
  const r = run([DAY, folderOf(ANN)]);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout.trim(), /^Put back the nightly copy of 2026-12-30 for one person: 2 folders and 2 files \(\d+ MB\) came from the copy, and 1 file was kept as it is now/);
  ledger = w.ledger();
  assert.equal(w.chatText(ANN, 'chat-roses'), 'Roses that night');
  assert.equal(ledger.spent(w.dir(ANN)) / 1e6, 15, 'what was spent since still counts');
  if (root) assert.equal(fs.statSync(path.join(w.dir(ANN), 'chats', 'chat-roses.json')).uid, 65534, 'what it put back belongs to the user it ran as');
  const all = run([DAY]);
  assert.equal(all.status, 0, all.stderr);
  assert.match(all.stdout.trim(), /^Put back the nightly copy of 2026-12-30 for everyone: /);
  assert.deepEqual([run(['undo']).status, run(['undo']).stdout.trim()], [0, 'There is nothing to undo: no restore was left unfinished.']);
  const none = run(['2026-11-30']);
  assert.deepEqual([none.status, none.stderr.trim()], [1, `There is no whole nightly copy of 2026-11-30 in ${w.backups}: a whole copy is a folder of that name with its backup.json. The copies there: 2026-12-30.`]);
});
