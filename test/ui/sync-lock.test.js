'use strict';
// Encryption turned on and off, and the passphrase changed, with a Sleutel server (SYNC-DESIGN 6.4, 6.6): the change
// reaches the server through the lock's own route before anything here changes, an older page that is about and the
// deleted chats the server keeps readable are asked about first, nothing is ever half on, and a refused change leaves
// everything as it was. The unlock dialog cannot be closed while locked, a passphrase is kept as it was typed, the chosen
// model stays through the lock, and saved passwords deleted by turning encryption off do not come back from a device
// that was offline. Large chats and vaults are sealed and synced; a vault that cannot be written says what really
// failed, and Lock now does not lock while what the tab holds cannot be stored, nor ask for the lists of models again
// after the unlock. With a Sleutel of its own (see lib.js), of this checkout or of the one SYNC_REPO names:
//   SLEUTEL_RUNNER_URL=http://127.0.0.1:18790 SLEUTEL_RUNNER_TOKEN=test node --test test/ui/sync-lock.test.js
//
// Seen failing against OLD (SYNC_REPO=$S/sync-page-old, today's page and server, step L1), and on the branch before
// the cure (at ee447ff) for the same reason:
//   'turning on or off with the API unreachable ...' failed with "the lock here after Turn encryption off" ('' for the
//   lock): today's page turned encryption off here although the server could not be reached.
//   'changing the passphrase while the route is refused ...' failed with "the lock here" (another salt): today's page
//   changed the passphrase here although the server refused the settings with it.
// Guards (closed at BASE: they pass against OLD and on the branch before the cure, and each failed on the branch with
// the line of its cure taken out, in a scratch copy):
//   'enable-lock-half-on ...' (ui/lock.js enableLock takes the key and the lock only once the vault is written and read
//   back; with them taken before the vault write it failed waiting for the message that it could not be turned on).
//   'unlock-dialog-escapable ...' (ui/lock.js showUnlock: closedby="none" and a close that opens the dialog again;
//   without both it failed with "the dialog is still open after Esc twice").
//   'passphrase-trimmed-on-set ...' (ui/lock.js keyFor tries the passphrase as typed and trimmed; with the trimmed try
//   taken out it failed with "a lock kept trimmed opens with the spaces").
//   'lock-resets-model ...' (chat/models.js ensureModel leaves the choice alone while locked; without that line it
//   failed on the choice while locked).
//   'passwords removed by turning encryption off ...', its first half (B follows encryption turned off: core/sync.js
//   settingsNews, since E2; since L3a B asks first, and follows once Turn it off here is chosen).
// Cannot run against OLD (today's server keeps no trash, no oldSeen and no 409 old-pages; its page has no
// sync.deleted), seen failing on the branch before the cure:
//   'an old page open ...' waited in vain for the question: the page turned encryption on here, its save of the settings
//   got 409 old-pages, and encryption stayed on here and off on the server.
//   'plain trash entries on the server ...' waited in vain for the question: nothing was asked.
//   'passwords removed by turning encryption off ...', its second half (encryption turned on again before B is back)
//   failed with ['Bank'] for [] on A and on B: B, unlocked with the new passphrase, merged the password it had kept aside
//   back into the account's (core/sync.js takeKept).
//
// Step L2 (sizes, and the words of what failed). Seen failing against OLD and on the branch before the cure (at
// b42af27) for the same reason:
//   'a vault write that fails for another reason than a full store says that reason' failed with "Browser storage is
//   full. Export and delete old chats to keep saving." (OLD) and "Browser storage is full; your latest changes are only
//   in this tab until they reach the server." (before the cure) for "Encryption could not save: this browser did not
//   store the encrypted copy (Access to storage is not allowed).": any failed write of the vault was called a full storage.
//   'Lock now while the last vault write failed refuses and says why' failed with "Sleutel stays unlocked" (true for
//   false): Lock now locked although what the tab held could not be stored.
//   'Lock now and the unlock keep the model list without fetching it again' failed with the lists of Anthropic and OpenAI
//   asked for again after the unlock (['127.0.0.1', 'api.openai.com', 'api.deepseek.com'] for ['api.deepseek.com']: only
//   DeepSeek, whose key has no list here yet, is to be asked).
//   'what this page kept aside of an attached file goes when Sleutel locks ...' (notes-from-merges, forgetKept) failed
//   with {chip: 'BUTTON', kept: true} for {chip: 'DIV', kept: false} after Lock now and the unlock: the bytes of a file
//   the services cannot read stayed in the memory of the locked page.
// Guards (seal-b64-limit is closed at BASE: core/seal.js b64 works in pieces of 32,768 bytes since 6ab4ed2). They pass on
// the branch before the cure, and fail with b64 put back as one String.fromCharCode call, in a scratch copy: 'seal-b64-
// limit ...' waited for "Encryption is on" (it could not be turned on with a 300 KB chat), 'vault-seal-size-limit ...'
// waited for the chat in the encrypted copy of this browser, and 'seal-fails-above-125kb ...' for the chat on the
// server, sealed (each run alone). Against OLD the 200 KB one passes, and the 300 KB and 130 KB ones fail only on k
// (today's page sends a sealed chat without the lock it is sealed under; step E1 added it).
//
// Step L3b (the hand-offs (a), (b) and (c) of fix-2a-lock-secrets). Seen failing against OLD and on the branch before the
// cure (an archive of b75516b, run as SYNC_REPO) for the same reason:
//   'turned off on A with the proof ...' failed on both with "the account has no lock, and its settings carry the proof,
//   sealed": turning encryption off left no proof (OLD then follows the removal of the lock by itself, as it follows any;
//   the branch before asked instead, step L3a).
//   'hand-off (b) ...' failed on both with "D holds the addresses and the keys, and sends nothing there": the models were
//   asked for at the address elsewhere with both keys ('/v1/models Bearer sk-test-zq-added-key' and '... sk-test-zq-local-key').
//   'hand-off (c) ...' failed against OLD with "C keeps the key it alone had" (null: the relock set the keys aside in memory
//   and the reload lost them), and on the branch before the cure with "C keeps the file it alone had" ([]: the text of the
//   project file was taken into the memory of the page while the question waited, and the reload lost it; the key is kept
//   since step L3a).
//   'a proof replayed ...' failed against OLD with "C turned encryption off by itself": today's page follows any removal of
//   the lock. It passed on the branch before the cure, where since step L3a every removal is asked: it guards that the
//   proof check lets none of these through.
//
// Step U2b. Seen failing against OLD and on the branch before the cure (at 0f73fea) for the same reason:
//   'a project file over 125 KB with a lock goes up sealed; when the upload fails ...' waited for a toast that names
//   ledger.txt: adding the file whose upload failed said "1 file added to Archive" (features/kb.js kbUpload swallowed
//   the error), and the list of the project's files marked nothing. Its first half (the 300 KB file sealed on the
//   server) passed on both: a guard.
//   'a chat whose messages are not all objects, in the encrypted copy, does not stop the unlock' waited for the unlock
//   dialog to close: the unlock threw on the message that is null (ui/lock.js deleted m.pending of every message).
//
// Step G2 (the canary, H6): 'canary: a word in a chat, an attachment, ...' is said where it is, near the end of the file; it
// has a Sleutel of its own.
//
// The tests build on each other in this order, each bringing the lock it starts from, on device A (ui) and, in the
// last one, device B. The old page comes first: once the lock of an account changed, its server shuts older pages out
// for good. Every value is made up.
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs'), path = require('path'), { pathToFileURL } = require('url');
const { stack, open, done, sleep } = require('./lib');
const probe = require('./sync-probe');
const dataFolder = require('../helpers/data-folder');

let app, ui, B, C, repo;
const PASS = 'correct horse battery staple';
const MARK = 'zq-fake';                        // in every made-up password, to find a copy of one wherever it lands
before(async () => { repo = probe.repoUnderTest(); app = await stack({ repo }); ui = await open(app); });
after(async () => { for (const u of [B, C, ui]) if (u) await u.close(); if (app) await app.stop(); await done(); });

/* ================= what the tests share ================= */

async function until(what, see, ms = 30000) {
  for (const end = Date.now() + ms; ;) { const v = await see(); if (v) return v; if (Date.now() > end) throw new Error(`waited ${ms / 1000} s for ${what}`); await sleep(150); }
}
const round = u => u.sl(async () => { await window.__sl.sync.pull(); await window.__sl.sync.push(); });
// The server's settings, read as a device of Release 1 reads them, and the salt of the lock in them ('' without one).
const serverSettings = () => probe.settingsOnServer(app);
const serverLock = async () => { const s = await serverSettings(); return s && s.lock && s.lock.salt ? s.lock.salt : ''; };
// The chats on the server: id, revision and whether the server can read them.
const serverChats = async () => (await probe.serverCopy(app)).chats.map(c => [c.id, c.rev, !!(c.data && c.data.enc)]).sort();
// What /api/me says, read by the test (it is no request of an old page).
const me = async () => (await fetch(`http://127.0.0.1:${app.apiPort}/api/me`)).json();
const plainTrash = async () => { const m = await me(); return m && m.trash ? m.trash.plain : null; };
// An older page of the same person: an unlabelled request, as the page before Release 1 sends it. Gives the status.
const oldPage = async () => (await fetch(`http://127.0.0.1:${app.apiPort}/api/sync?since=0`)).status;
// The page of u: the lock it has (its salt, '' without one), the row of Security › Encryption, and what this browser keeps.
const lockHere = u => u.sl(() => (window.__sl.S.lock ? window.__sl.S.lock.salt : ''));
const kept = u => u.sl(() => {
  const at = re => { const k = Object.keys(localStorage).find(n => re.test(n)); return k ? localStorage.getItem(k) : null; };
  return { vault: at(/\.vault\.v1$/), next: Object.keys(localStorage).some(k => /vault\.next/.test(k)), chats: at(/\.chats\.v1$/), settings: at(/\.settings\.v1$/) };
});
const titles = u => u.sl(() => window.__sl.app.chats.filter(c => !c.private).map(c => c.title).sort());
const toastIs = (u, re, ms = 20000) => u.page.waitForFunction(src => new RegExp(src).test(document.getElementById('toast').textContent), re.source, { timeout: ms });
const clearToast = u => u.page.evaluate(() => { document.getElementById('toast').textContent = ''; });
const security = u => u.sl(() => window.__sl.openSettingsTab('security'));
const closeSettings = u => u.page.evaluate(() => { const d = document.getElementById('settings'); if (d.open) d.close(); });
const press = (u, button) => u.page.locator('#lockRow button', { hasText: button }).click();
const row = u => u.page.getAttribute('#lockRow', 'data-lock');
// The question that is open: its title, its text and its action.
async function question(u) {
  await u.page.waitForSelector('#confirm[open]', { timeout: 20000 });
  return u.sl(() => ({ title: document.getElementById('cfTitle').textContent, text: document.getElementById('cfText').textContent, yes: document.getElementById('cfYes').textContent }));
}
const answer = async (u, yes) => { await u.page.click(yes ? '#cfYes' : '#cfNo'); await u.page.waitForFunction(() => !document.getElementById('confirm').open); };
// Encrypt with a passphrase, as a person does it: the passphrase typed twice, then Encrypt. What follows is the test's.
async function encrypt(u, pass = PASS) {
  await security(u);
  await u.page.click('#lockRow button.btn-primary');
  await u.page.fill('#ed-p1', pass); await u.page.fill('#ed-p2', pass);
  await clearToast(u);
  await u.page.click('#edSave');
}
const encryptOn = async (u, pass = PASS) => { await encrypt(u, pass); await toastIs(u, /^Encryption is on$/); await closeSettings(u); };
// Turn encryption off, as a person does it (the question answered with its red button).
async function turnOff(u) {
  await security(u); await clearToast(u);
  await press(u, 'Turn encryption off'); await question(u); await u.page.click('#cfYes');
}
const turnedOff = async u => { await turnOff(u); await toastIs(u, /^Encryption is off$/); await closeSettings(u); };
// Encryption off, or on, here and on the server, whatever the test before left.
async function toOff(u) {
  if (await lockHere(u)) await turnedOff(u);
  await until('no lock on the server', async () => { await round(u); return (await serverLock()) === ''; });
}
async function toOn(u) {
  if (!(await lockHere(u))) await encryptOn(u);
  await until('the lock on the server', async () => { await round(u); return (await serverLock()) === (await lockHere(u)); });
}
// Change passphrase, as a person does it.
async function changeTo(u, pass) {
  await security(u); await clearToast(u);
  await press(u, 'Change passphrase');
  await u.page.fill('#ed-p1', pass); await u.page.fill('#ed-p2', pass); await u.page.click('#edSave');
}
const changedTo = async (u, pass) => { const was = await lockHere(u); await changeTo(u, pass); await until('the new lock', async () => (await lockHere(u)) !== was); await closeSettings(u); };
// The passphrase is asked (Sleutel is locked), and given.
async function unlock(u, pass = PASS) {
  await u.page.waitForFunction(() => !!document.getElementById('unlock') && document.getElementById('unlock').open, null, { timeout: 30000 });
  await u.page.fill('#ulPass', pass); await u.page.click('#ulGo');
  await u.page.waitForFunction(() => !document.getElementById('unlock').open, null, { timeout: 20000 });
}
const reloadLocked = async u => { await u.page.reload(); await u.page.waitForSelector('#unlock[open]', { timeout: 30000 }); };
const lockNow = async u => { await security(u); await press(u, 'Lock now'); await u.page.waitForSelector('#unlock[open]', { timeout: 20000 }); };
// The storage of this browser as full as it gets, but for leave characters (a key of the test's own), and empty again.
const fillUp = (u, leave) => u.page.evaluate(leave => {
  localStorage.removeItem('zz-test-filler');
  let lo = 0, hi = 12e6;
  while (hi - lo > 1000) { const mid = Math.floor((lo + hi) / 2); try { localStorage.setItem('zz-test-filler', 'x'.repeat(mid)); lo = mid; } catch { hi = mid; } }
  localStorage.setItem('zz-test-filler', 'x'.repeat(Math.max(0, lo - leave)));
}, leave);
const unfill = u => u.page.evaluate(() => localStorage.removeItem('zz-test-filler'));
// The chats of the server opened with the passphrase (with the app's own sealing): their titles.
const sealing = () => import(pathToFileURL(path.join(repo, 'web', 'app', 'core', 'seal.js')).href);
async function serverTitles(pass = PASS) {
  const copy = await probe.serverCopy(app), lock = copy.settings && copy.settings.data && copy.settings.data.lock, seal = await sealing();
  const key = lock ? await seal.deriveKey(pass, lock.salt) : null, out = [];
  for (const c of copy.chats) out.push(c.data.enc ? (await seal.unseal(c.data.enc, key)).title : c.data.title);
  return out.sort();
}
// What the encrypted copy in the browser of u holds, opened with the passphrase and the lock the page has: the titles of
// its chats and its OpenAI key; null when it cannot be opened with them.
async function vaultHolds(u, pass = PASS) {
  const [raw, salt] = await u.sl(() => [localStorage.getItem(Object.keys(localStorage).find(k => /\.vault\.v1$/.test(k)) || ''), window.__sl.S.lock ? window.__sl.S.lock.salt : '']);
  if (!raw || !salt) return null;
  try { const seal = await sealing(), v = await seal.unseal(JSON.parse(raw), await seal.deriveKey(pass, salt)); return { titles: (v.chats || []).map(c => c.title).sort(), key: (v.keys || {}).openai || null }; }
  catch { return null; }
}
// Every file in the data folder of the server that holds this text.
const files = dir => fs.readdirSync(dir, { withFileTypes: true }).flatMap(e => e.isDirectory() ? files(path.join(dir, e.name)) : [path.join(dir, e.name)]);
const where = text => files(app.dataDir).filter(f => fs.readFileSync(f, 'utf8').includes(text)).map(f => path.relative(app.dataDir, f));
const chatOf = (id, title, text, at = Date.now()) => ({ id, title, pinned: false, createdAt: at, updatedAt: at, messages: [{ role: 'user', content: [{ type: 'text', text }] }] });
const addChats = (u, list) => u.sl(list => { const sl = window.__sl; sl.app.chats.unshift(...list); sl.saveChats(); sl.renderAll(); }, list);
const API = /\/api\//;

// A test that failed while the page was locked leaves it so: the next one starts unlocked, with nothing open.
beforeEach(async () => {
  if (!ui) return;
  await ui.page.evaluate(() => document.querySelectorAll('dialog[open]').forEach(d => { if (d.id !== 'unlock') d.close(); })).catch(() => {});
  if (await ui.sl(() => !!document.getElementById('unlock') && document.getElementById('unlock').open).catch(() => false)) await unlock(ui).catch(() => {});
});

/* ================= the tests ================= */

test('an old page open (an unlabelled request sent by the test): Turn on asks; Continue anyway turns it on and the old page then gets 401', async () => {
  // First of all: once the lock of the account changed, the server shuts older pages out for good.
  await toOff(ui);
  assert.equal(await oldPage(), 200, 'the old page syncs');
  const asked = /^An older version of the page was used with this account at \d{1,2}:\d{2}( [AP]M)?, on another device or tab\. Once encryption is on, that page can no longer sync: reload it there to go on\. Nothing it holds is lost\.$/;
  // Cancel: nothing changes.
  await encrypt(ui);
  let q = await question(ui);
  assert.deepEqual({ title: q.title, yes: q.yes }, { title: 'An older version of Sleutel is open', yes: 'Continue anyway' });
  assert.match(q.text, asked);
  await answer(ui, false); await sleep(500);
  assert.deepEqual({ lock: await lockHere(ui), keep: (await kept(ui)).vault, row: await row(ui), server: await serverLock() }, { lock: '', keep: null, row: 'off', server: '' });
  await closeSettings(ui);
  // Continue anyway: on, here and on the server, and the old page can sync no more.
  await encrypt(ui);
  q = await question(ui);
  assert.match(q.text, asked);
  await answer(ui, true);
  await toastIs(ui, /^Encryption is on$/); await closeSettings(ui);
  assert.equal(await serverLock(), await lockHere(ui), 'the server has the lock');
  assert.equal(await oldPage(), 401, 'the old page gets 401');
});

test('enable-lock-half-on: turning on with the storage almost full says it could not and nothing changed, or is fully on', async () => {
  await toOff(ui);
  const text = 'The quick brown fox jumps over the lazy dog. '.repeat(5000);          // about 225 KB a chat
  await ui.sl(() => { window.__sl.S.keys.openai = 'sk-test-half-on'; window.__sl.saveSettings(); });
  await addChats(ui, [0, 1, 2].map(i => chatOf('chat-half-on-' + i, 'Long chat ' + i, text + i, Date.now() + i)));
  await until('the chats on the server', async () => { await round(ui); return (await serverChats()).filter(([id]) => id.startsWith('chat-half-on-')).length === 3; });
  const titlesBefore = await titles(ui), chatsBefore = await serverChats();
  // The browser has no room for an encrypted copy of them.
  await fillUp(ui, 20000);
  let failed;
  try {
    await encrypt(ui);
    await toastIs(ui, /not (be )?turned on/);
    failed = { told: await ui.page.textContent('#toast'), lock: await lockHere(ui), row: await row(ui), keep: await kept(ui) };
    await closeSettings(ui);
  } finally { await unfill(ui); }
  await round(ui);
  assert.equal(failed.lock, '', 'the lock here');
  assert.equal(failed.row, 'off', 'the row says off');
  assert.equal(failed.keep.vault, null, 'no encrypted copy is left in this browser');
  assert.ok(failed.keep.chats && failed.keep.chats.includes('Long chat 2'), 'the readable chats stay');
  assert.match(failed.told, /^(Encryption could not be turned on: this browser's storage is full\. Nothing was changed\.|Browser storage is full, so encryption was not turned on\.)/);
  assert.deepEqual({ lock: await serverLock(), chats: await serverChats() }, { lock: '', chats: chatsBefore }, 'nothing changed on the server');
  // After a reload everything is there as before, readable.
  await ui.reload();
  assert.deepEqual({ lock: await lockHere(ui), titles: await titles(ui), key: await ui.sl(() => window.__sl.S.keys.openai) }, { lock: '', titles: titlesBefore, key: 'sk-test-half-on' });
  // With room, it is fully on: here, after a reload and on the server.
  await encryptOn(ui);
  await until('every chat on the server sealed', async () => { await round(ui); return (await serverChats()).every(([, , enc]) => enc); });
  assert.equal(await serverLock(), await lockHere(ui), 'the server has the lock');
  await reloadLocked(ui); await unlock(ui); await ui.ready();
  assert.deepEqual({ titles: await titles(ui), key: await ui.sl(() => window.__sl.S.keys.openai), server: await serverTitles() },
    { titles: titlesBefore, key: 'sk-test-half-on', server: titlesBefore });
});

test('unlock-dialog-escapable: a locked start, Esc twice, typing: the dialog stays, nothing is written', async () => {
  await toOn(ui);
  const titlesBefore = await titles(ui);
  await reloadLocked(ui);
  await sleep(1500);                                         // what the page writes as it opens is written
  const was = { keep: await kept(ui), server: await serverChats() };
  await ui.page.keyboard.press('Escape'); await sleep(300);
  await ui.page.keyboard.press('Escape'); await sleep(300);
  const afterEsc = await ui.sl(() => document.getElementById('unlock').open);
  await ui.page.keyboard.type('typed while locked'); await ui.page.keyboard.press('Enter');
  await sleep(2500);                                           // a round of sync has had the time
  const seen = { open: await ui.sl(() => document.getElementById('unlock').open), chats: await ui.sl(() => window.__sl.app.chats.length), keep: await kept(ui) };
  assert.equal(afterEsc, true, 'the dialog is still open after Esc twice');
  assert.deepEqual({ open: seen.open, chats: seen.chats, vault: seen.keep.vault === was.keep.vault, readable: seen.keep.chats },
    { open: true, chats: 0, vault: true, readable: null }, 'the dialog stays, and nothing is written here');
  assert.deepEqual(await serverChats(), was.server, 'nothing is written on the server');
  await unlock(ui); await ui.ready();
  assert.deepEqual(await titles(ui), titlesBefore);
});

test('passphrase-trimmed-on-set: a passphrase with spaces around it opens as typed, and one saved trimmed by today\'s code opens too', async () => {
  const spaced = '  correct horse battery  ';
  await toOn(ui);
  await changedTo(ui, spaced);
  await until('the new lock on the server', async () => { await round(ui); return (await serverLock()) === (await lockHere(ui)); });
  await reloadLocked(ui); await unlock(ui, spaced); await ui.ready();
  // A lock set by an earlier version holds the passphrase trimmed: typed with the spaces, it opens.
  await changedTo(ui, spaced.trim());
  await reloadLocked(ui);
  await ui.page.fill('#ulPass', spaced); await ui.page.click('#ulGo');
  await ui.page.waitForFunction(() => !document.getElementById('unlock').open || document.getElementById('ulErr').textContent !== '', null, { timeout: 20000 });
  assert.equal(await ui.sl(() => document.getElementById('unlock').open), false, 'a lock kept trimmed opens with the spaces');
  await ui.ready();
  await changedTo(ui, PASS);
});

test('lock-resets-model: the chosen service and model stay through encryption on, reload, unlock, Lock now and unlock', async () => {
  await toOff(ui);
  const want = 'openai gpt-6-luna', choice = () => ui.sl(() => `${window.__sl.S.provider} ${window.__sl.S.model}`);
  const onServer = async () => { const s = await serverSettings(); return `${s.provider} ${s.model}`; };
  await ui.use('openai', 'gpt-6-luna');
  await until('the choice on the server', async () => { await round(ui); return (await onServer()) === want; });
  await encryptOn(ui);
  await round(ui);
  const seen = { on: await choice() };
  await reloadLocked(ui);
  await sleep(1500);                                         // what the page checks as it opens has had the time
  seen.locked = await choice();
  await unlock(ui); await ui.ready(); await sleep(1500);     // once unlocked, the models are asked for again
  await round(ui);
  seen.unlocked = await choice(); seen.server = await onServer();
  await lockNow(ui); await sleep(1000);
  seen.lockNow = await choice();
  await unlock(ui); await sleep(1500); await round(ui);
  seen.again = await choice(); seen.serverAgain = await onServer();
  assert.deepEqual(seen, { on: want, locked: want, unlocked: want, server: want, lockNow: want, again: want, serverAgain: want });
  await ui.use('anthropic', 'claude-haiku-5-5');
});

test('turning on or off with the API unreachable: nothing changes, the vault is as before and the message says why', async () => {
  await toOn(ui);
  const was = { lock: await lockHere(ui), server: await serverLock(), vault: await vaultHolds(ui) };
  assert.ok(was.lock && was.server === was.lock && was.vault, 'encryption is on here and on the server');
  await ui.page.route(API, r => r.abort());
  try {
    await turnOff(ui);
    await toastIs(ui, /could not|Encryption is off/);
    const seen = { told: await ui.page.textContent('#toast'), lock: await lockHere(ui), row: await row(ui), keep: await kept(ui), vault: await vaultHolds(ui) };
    assert.equal(seen.lock, was.lock, 'the lock here after Turn encryption off');
    assert.deepEqual({ told: seen.told, row: seen.row, vault: seen.vault, readable: seen.keep.chats },
      { told: 'Encryption could not be turned off: the Sleutel server could not be reached. Nothing was changed.', row: 'on', vault: was.vault, readable: null });
    await closeSettings(ui);
  } finally { await ui.page.unroute(API); }
  assert.equal(await serverLock(), was.server, 'the server keeps the lock');
  // Online again: off. Then on, with the API unreachable.
  await toOff(ui);
  const off = await kept(ui);
  await ui.page.route(API, r => r.abort());
  try {
    await encrypt(ui);
    await toastIs(ui, /could not|Encryption is on/);
    const seen = { told: await ui.page.textContent('#toast'), lock: await lockHere(ui), row: await row(ui), keep: await kept(ui) };
    assert.equal(seen.lock, '', 'the lock here after Encrypt');
    assert.deepEqual({ told: seen.told, row: seen.row, vault: seen.keep.vault, readable: seen.keep.chats === off.chats },
      { told: 'Encryption could not be turned on: the Sleutel server could not be reached. Nothing was changed.', row: 'off', vault: null, readable: true });
    await closeSettings(ui);
  } finally { await ui.page.unroute(API); }
  await round(ui);
  assert.equal(await serverLock(), '', 'the server has no lock');
  await encryptOn(ui);
});

test('changing the passphrase while the route is refused: the old passphrase still opens everything', async () => {
  await toOn(ui);
  const was = { lock: await lockHere(ui), server: await serverLock(), vault: await vaultHolds(ui), titles: await titles(ui) };
  assert.ok(was.lock && was.server === was.lock && was.vault, 'encryption is on here and on the server');
  const refuse = r => (r.request().method() === 'PUT' ? r.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ error: 'busy' }) }) : r.fallback());
  await ui.page.route(/\/api\/settings$/, refuse);
  try {
    await changeTo(ui, 'zq-another passphrase');
    await toastIs(ui, /could not|Encryption is on/);
    const seen = { told: await ui.page.textContent('#toast'), lock: await lockHere(ui), keep: await kept(ui), vault: await vaultHolds(ui) };
    assert.equal(seen.lock, was.lock, 'the lock here');
    assert.deepEqual({ told: seen.told, vault: seen.vault, next: seen.keep.next },
      { told: 'The passphrase could not be changed: the Sleutel server did not take it. Nothing was changed.', vault: was.vault, next: false });
    await closeSettings(ui);
    await round(ui);
  } finally { await ui.page.unroute(/\/api\/settings$/, refuse); }
  assert.equal(await serverLock(), was.server, 'the server keeps the lock');
  // The passphrase from before opens everything: after Lock now, and after a reload.
  await lockNow(ui); await unlock(ui, PASS);
  assert.deepEqual(await titles(ui), was.titles);
  await reloadLocked(ui); await unlock(ui, PASS); await ui.ready();
  assert.deepEqual(await titles(ui), was.titles);
});

// Repair, lock-secrets lens (probe A). Seen failing on the branch before the repair: Lock now waited for the lock's own
// request without end ('after Lock now: locked=false in 30005 ms', the key still in memory), the idle lock could not fire,
// and no batch went out meanwhile. The request now counts as unanswered after 30 seconds, Lock now waits for it a moment at
// most, and an answer that comes after Lock now changes nothing here.
test('a change of the passphrase whose request is never answered: Lock now still locks at once, and sync goes on afterwards', async () => {
  await toOn(ui);
  const was = await lockHere(ui);
  const held = [];
  const hang = r => { if (r.request().method() === 'PUT' && /"lock":"change"/.test(r.request().postData() || '')) { held.push(r); return; } return r.fallback(); };
  await ui.page.route(/\/api\/settings$/, hang);
  try {
    await changeTo(ui, 'zq-a passphrase never answered');
    await until('the change on its way', async () => held.length > 0, 20000);
    await sleep(1000);
    const t0 = Date.now();
    await lockNow(ui);
    assert.ok(Date.now() - t0 < 10000, `locked within a few seconds (${Date.now() - t0} ms)`);
    assert.equal(await ui.sl(() => !!window.__sl.app.vaultKey), false, 'the key is no longer in memory');
  } finally {
    // The request is lost for good: the server never had it.
    for (const r of held) await r.abort('connectionreset').catch(() => {});
    await ui.page.unroute(/\/api\/settings$/, hang);
  }
  await unlock(ui, PASS);
  await addChats(ui, [chatOf('after-hang-1', 'Written after the hang', 'zq-hang: written')]);
  await until('the new chat on the server', async () => { await round(ui); return (await serverChats()).some(([id]) => id === 'after-hang-1'); }, 60000);
  assert.equal(await lockHere(ui), was, 'the lock from before stays here');
  assert.equal(await serverLock(), was, 'and on the server');
});

// Repair, lock-secrets lens (probe D). Seen failing on the branch before the repair: Encrypt turned encryption on although
// a chat that fits the server readable would not fit it sealed (sealing adds about a third), so its readable copy stayed on
// the server under the lock, the sync line said it was only on this device, and deleting it then stopped every upload
// ('locked' while unlocked). Encrypt now refuses and says which chat, and changes nothing.
test('Encrypt with a chat that would be too large for the server once encrypted: it says which chat and changes nothing', async () => {
  const a = await stack({ repo, env: { MAX_CHAT_MB: '1' } });
  let u;
  try {
    u = await open(a);
    const big = 'zqbigplainx '.repeat(Math.floor(850000 / 12));
    await addChats(u, [chatOf('big-plain-1', 'A long chat', big), chatOf('small-1', 'A small chat', 'nothing special here')]);
    await until('both on the server', async () => { await round(u); const ids = (await probe.serverCopy(a)).chats.map(x => x.id); return ids.includes('big-plain-1') && ids.includes('small-1'); }, 60000);
    await encrypt(u);
    await toastIs(u, /could not|Encryption is/, 30000);
    assert.equal(await u.page.textContent('#toast'), 'Encryption could not be turned on: “A long chat” would be larger than 1 MB encrypted, which the Sleutel server does not take, '
      + 'so its readable copy would stay there; remove big attachments from it or delete it first. Nothing was changed.');
    assert.equal(await lockHere(u), '', 'no lock here');
    const s = await probe.settingsOnServer(a);
    assert.ok(!(s && s.lock), 'nor on the server');
  } finally { if (u) await u.close(); await a.stop(); }
});

// Repair, no-function-lost lens (probe 'lockask'). Seen failing on the branch before the repair: when another device turned
// encryption on, the question for its passphrase (which can be put off) closed every open dialog of this unlocked device
// and emptied it: the memory being typed in its editor was gone after Not now ({editor: false, memory: []}). Such a question
// now stands over what is open; Not now gives the editor back with its text.
test('the passphrase of encryption turned on elsewhere is asked over an open editor: Not now gives it back with its text, and Save keeps it', async () => {
  const a = await stack({ repo });
  let x, y;
  try {
    x = await open(a); y = await open(a);
    await x.sl(() => window.__sl.openSettingsTab('personal'));
    await x.page.waitForSelector('#memAdd'); await x.page.click('#memAdd');
    await x.page.waitForSelector('#editor[open] textarea');
    await x.page.fill('#editor[open] textarea', 'I keep bees on the roof, typed here and not saved yet');
    await encrypt(y);
    await until('encryption on on the other device', async () => {
      if (await y.sl(() => document.getElementById('confirm').open)) { await y.page.click('#cfYes'); await sleep(300); }
      return (await y.page.textContent('#toast')) === 'Encryption is on';
    });
    await until('the question here', async () => { await x.sl(() => window.__sl.sync.pull()); return x.sl(() => document.getElementById('unlock').open); });
    await x.page.click('#ulLater');
    await x.page.waitForFunction(() => !document.getElementById('unlock').open);
    const back = await x.page.evaluate(() => ({ editor: document.getElementById('editor').open, text: (document.querySelector('#editor textarea') || {}).value, settings: document.getElementById('settings').open }));
    assert.deepEqual(back, { editor: true, text: 'I keep bees on the roof, typed here and not saved yet', settings: true });
    await x.page.click('#edSave');
    await until('the memory kept', () => x.sl(() => ((window.__sl.S.memory || {}).items || []).some(m => /I keep bees/.test(m.text))));
  } finally { for (const u of [x, y]) if (u) await u.close(); await a.stop(); }
});

test('plain trash entries on the server: the warning names their count', async () => {
  await toOff(ui);
  const n0 = await plainTrash();
  await addChats(ui, [chatOf('chat-trash-1', 'Trash one', 'one'), chatOf('chat-trash-2', 'Trash two', 'two')]);
  await until('the chats on the server', async () => { await round(ui); const ids = (await serverChats()).map(([id]) => id); return ids.includes('chat-trash-1') && ids.includes('chat-trash-2'); });
  await ui.sl(() => { window.__sl.sync.deleted(['chat-trash-1', 'chat-trash-2']); window.__sl.saveChats(); window.__sl.renderAll(); });
  await until('two more deleted chats kept readable on the server', async () => { await round(ui); return (await plainTrash()) === n0 + 2; });
  const n = n0 + 2, text = `The server keeps ${n} deleted chats that are not encrypted. Turning encryption on removes them.`;
  // Cancel: nothing changes.
  await encrypt(ui);
  assert.deepEqual(await question(ui), { title: 'Turn encryption on?', text, yes: 'Turn on' });
  await answer(ui, false); await sleep(500);
  assert.deepEqual({ lock: await lockHere(ui), vault: (await kept(ui)).vault, server: await serverLock(), plain: await plainTrash() }, { lock: '', vault: null, server: '', plain: n });
  await closeSettings(ui);
  // Turn on: on, and the server keeps none of them readable.
  await encrypt(ui);
  assert.deepEqual(await question(ui), { title: 'Turn encryption on?', text, yes: 'Turn on' });
  await answer(ui, true);
  await toastIs(ui, /^Encryption is on$/); await closeSettings(ui);
  assert.deepEqual({ server: await serverLock() === await lockHere(ui), plain: await plainTrash() }, { server: true, plain: 0 });
});

test('passwords removed by turning encryption off on A do not come back from B, which was offline', async () => {
  const SYNC_ROUTES = /\/api\/(sync|settings|projects|batch)\b/;
  const put = (u, item) => u.sl(async item => { const P = await import('/app/core/passwords.js'); if (!P.putItem(item)) throw new Error('the item was not kept'); }, item);
  const items = u => u.sl(async () => (await import('/app/core/passwords.js')).listItems().map(x => x.name).sort());
  // B joins while encryption is off, and asks for the passphrase once A turned it on.
  await toOff(ui);
  B = await open(app);
  await toOn(ui);
  await until('the passphrase asked on B', async () => { await B.sl(() => window.__sl.sync.pull()); return B.sl(() => document.getElementById('unlock').open); });
  await unlock(B);
  await put(ui, { kind: 'login', name: 'Shop', url: 'https://shop.example.com', user: 'me@example.com', pass: MARK + '-pass-shop' });
  await put(ui, { kind: 'login', name: 'Mail', url: 'https://mail.example.com', user: 'me@example.com', pass: MARK + '-pass-mail' });
  await round(ui);
  await until('both passwords on B', async () => { await round(B); return (await items(B)).length === 2; });
  // B goes offline, and changes a setting there.
  await B.page.route(SYNC_ROUTES, r => r.abort());
  try {
    await B.sl(() => { const S = window.__sl.S; S.theme = S.theme === 'light' ? 'dark' : 'light'; window.__sl.saveSettings(); });
    // A turns encryption off: its passwords go.
    await turnedOff(ui);
    await round(ui);
  } finally { await B.page.unroute(SYNC_ROUTES); }
  // B is back: A's settings carry the proof that encryption was turned off, sealed with the key B has, so B follows by
  // itself (step L3b; a lock that went from the account without it is asked, step L3a), and nothing of the passwords comes back.
  await until('B to follow', async () => {
    await round(B);
    if (await B.sl(() => document.getElementById('confirm').open && document.getElementById('cfTitle').textContent === 'Encryption is off for your account')) throw new Error('B asked instead of following');
    return !(await lockHere(B));
  });
  for (let i = 0; i < 3; i++) { await round(B); await round(ui); }
  assert.deepEqual({ a: await items(ui), b: await items(B), lockB: await lockHere(B), server: await serverLock(), files: where(MARK) },
    { a: [], b: [], lockB: '', server: '', files: [] });
  assert.equal(await B.sl(() => 'passwords' in window.__sl.S), false, 'B keeps no passwords');
  // The same when encryption is turned on again before B is back: B, offline with its passwords, follows the new lock
  // once it is back and unlocked, and they do not come back.
  await encryptOn(ui);
  await until('the passphrase asked on B', async () => { await B.sl(() => window.__sl.sync.pull()); return B.sl(() => document.getElementById('unlock').open); });
  await unlock(B);
  await put(ui, { kind: 'login', name: 'Bank', url: 'https://bank.example.com', user: 'me@example.com', pass: MARK + '-pass-bank' });
  await round(ui);
  await until('the password on B', async () => { await round(B); return (await items(B)).length === 1; });
  await B.page.route(SYNC_ROUTES, r => r.abort());
  try {
    await turnedOff(ui); await round(ui);
    await encryptOn(ui); await round(ui);
  } finally { await B.page.unroute(SYNC_ROUTES); }
  await until('the passphrase asked on B', async () => { await B.sl(() => window.__sl.sync.pull()); return B.sl(() => document.getElementById('unlock').open); });
  await unlock(B);
  for (let i = 0; i < 3; i++) { await round(B); await round(ui); }
  assert.deepEqual({ a: await items(ui), b: await items(B), server: await serverLock() === await lockHere(ui) }, { a: [], b: [], server: true });
});

/* ---- sizes, and the words of what failed (step L2) ---- */

// A chat of about n characters whose text starts with mark, to be found wherever it lands.
const bigChat = (id, title, mark, n) => chatOf(id, title, mark + ' ' + 'lorem ipsum '.repeat(Math.ceil(n / 12)).slice(0, n));
// The record of a chat as the data folder of the server keeps it (chats/<id>.json): its head, with its data.
const recordOf = id => {
  const f = files(app.dataDir).find(x => path.basename(x) === id + '.json' && path.basename(path.dirname(x)) === 'chats');
  return f ? JSON.parse(fs.readFileSync(f, 'utf8')) : null;
};
const sealedOnServer = async ids => { const on = await serverChats(); return ids.every(id => on.some(([x, , enc]) => x === id && enc)); };
// The vault of this browser cannot be written for another reason than a full storage: its setItem throws what a
// browser throws when storage is not allowed. mendVault puts setItem back.
const breakVault = u => u.page.evaluate(() => {
  if (window.__setItem) return;
  const set = window.__setItem = Storage.prototype.setItem;
  Storage.prototype.setItem = function (k, v) { if (/\.vault\.v1$/.test(k)) throw new DOMException('Access to storage is not allowed', 'SecurityError'); return set.call(this, k, v); };
});
const mendVault = u => u.page.evaluate(() => { if (window.__setItem) { Storage.prototype.setItem = window.__setItem; delete window.__setItem; } });
// The notes of the last sync as this browser keeps them, and the sync line of Settings › Account.
const notesHere = u => u.sl(() => { const k = Object.keys(localStorage).find(n => /\.sync\.v1$/.test(n)); return k ? JSON.parse(localStorage.getItem(k)) : null; });
const syncLine = u => u.sl(() => document.getElementById('syncState').textContent);
const NOT_STORED = 'this browser did not store the encrypted copy (Access to storage is not allowed)';
// Lock now pressed as a person does it; gives what follows: the unlock dialog, or the message why it did not lock.
async function pressLockNow(u) {
  await clearToast(u); await security(u); await press(u, 'Lock now');
  await u.page.waitForFunction(() => document.getElementById('unlock').open || document.getElementById('toast').textContent !== '', null, { timeout: 20000 });
  return { locked: await u.sl(() => document.getElementById('unlock').open), told: await u.page.textContent('#toast') };
}

test('seal-b64-limit: a 300 KB chat, encryption on, reload, unlock: every chat here and on the server; the server\'s files hold enc and k, no messages', async () => {
  await toOff(ui);
  const mark = 'zq-b64-limit-' + Date.now(), list = [chatOf('chat-b64-small-1', 'B64 small one', 'hello'), chatOf('chat-b64-small-2', 'B64 small two', 'hello again'),
    bigChat('chat-b64-big-001', 'B64 big one', mark, 300000)], ids = list.map(c => c.id), names = list.map(c => c.title).sort();
  await addChats(ui, list);
  await until('the three chats on the server', async () => { await round(ui); const on = (await serverChats()).map(([id]) => id); return ids.every(id => on.includes(id)); });
  await encryptOn(ui);
  await until('the three chats on the server, sealed', async () => { await round(ui); return sealedOnServer(ids); }, 60000);
  const before = await titles(ui);
  await reloadLocked(ui); await unlock(ui); await ui.ready();
  for (let i = 0; i < 2; i++) await round(ui);
  const salt = await lockHere(ui), copy = await probe.serverCopy(app), here = await titles(ui), server = await serverTitles();
  assert.deepEqual(here, before, 'every chat here');
  assert.deepEqual(names.filter(t => !here.includes(t) || !server.includes(t)), [], 'the three here and on the server');
  assert.deepEqual(copy.deleted.filter(([id]) => ids.includes(id)), [], 'none of them is deleted on the server');
  for (const id of ids) {
    const r = recordOf(id);
    assert.ok(r && r.data && r.data.enc && r.data.enc.iv && r.data.enc.data, `${id} is sealed in the server's file`);
    assert.deepEqual({ k: r.k, dataK: r.data.k, messages: 'messages' in r.data, title: 'title' in r.data }, { k: salt, dataK: salt, messages: false, title: false }, id);
  }
  assert.deepEqual(where(mark), [], 'the text of the big chat is in no file of the server');
});

test('vault-seal-size-limit: a vault with 200 KB of content is written and opened', async () => {
  await toOn(ui);
  const mark = 'zq-vault-limit-' + Date.now();
  await round(ui); await sleep(500); await clearToast(ui);
  await addChats(ui, [bigChat('chat-vault-200k', 'Vault 200 KB', mark, 200000)]);
  await until('the chat in the encrypted copy of this browser', async () => { const v = await vaultHolds(ui); return v && v.titles.includes('Vault 200 KB'); }, 15000);
  const seen = { told: await ui.page.textContent('#toast'), size: (await kept(ui)).vault.length };
  assert.ok(seen.size > 200000, `the encrypted copy holds it: ${seen.size} characters`);
  assert.doesNotMatch(seen.told, /storage is full|could not/, 'nothing failed');
  await until('the chat on the server, sealed', async () => { await round(ui); return sealedOnServer(['chat-vault-200k']); });
  await reloadLocked(ui); await unlock(ui); await ui.ready();
  assert.ok((await titles(ui)).includes('Vault 200 KB'), 'opened after a reload');
  assert.deepEqual(where(mark), [], 'readable nowhere on the server');
});

test('seal-fails-above-125kb: a 130 KB chat pushed with a lock is synced, sealed', async () => {
  await toOn(ui);
  const mark = 'zq-sealed-130k-' + Date.now();
  await addChats(ui, [bigChat('chat-sealed-130k', 'Sealed 130 KB', mark, 130000)]);
  await until('the chat on the server, sealed', async () => { await round(ui); return sealedOnServer(['chat-sealed-130k']); });
  const r = recordOf('chat-sealed-130k');
  assert.deepEqual({ k: r.k, messages: 'messages' in r.data }, { k: await lockHere(ui), messages: false });
  assert.ok((await serverTitles()).includes('Sealed 130 KB'), 'it opens with the passphrase');
  assert.deepEqual(where(mark), [], 'readable nowhere on the server');
  assert.equal(await ui.sl(() => window.__sl.sync.state()), 'ok', 'sync goes on');
});

// seal-fails-above-125kb, the half of the project files (step U2b): a file over 125 KB goes up sealed; one whose upload
// fails is said, when it is added, to be on this device only, and the project's list of files marks it until it is on
// the server.
const KB = /\/api\/kb\//;
const addTo = (u, pid, name, text) => u.sl(async ([pid, name, text]) => {
  const sl = window.__sl;
  if (!sl.projects.some(p => p.id === pid)) { sl.projects.push({ id: pid, name: 'Archive', instructions: '', kb: [] }); sl.saveProjects(); }
  await sl.kbAdd(sl.projects.find(p => p.id === pid), [new File([text], name, { type: 'text/plain' })]);
  return sl.projects.find(p => p.id === pid).kb.find(d => d.name === name).id;
}, [pid, name, text]);
// The list of the files of a project as its menu shows it (features/kb.js openKnowledge): each line's name and second line.
async function filesListed(u, pid) {
  await u.sl(async pid => { const kb = await import('/app/features/kb.js'); await kb.openKnowledge(window.__sl.projects.find(p => p.id === pid)); }, pid);
  await u.page.locator('.menu', { hasText: 'Add files' }).waitFor({ timeout: 5000 });
  const lines = await u.page.locator('.menu button').evaluateAll(bs => bs.map(b => { const s = b.querySelector(':scope > span'), sub = s.querySelector('.menu-sub'); return [s.firstChild.textContent.trim(), sub ? sub.textContent : '']; }));
  await u.page.keyboard.press('Escape');
  return lines.filter(([name]) => name !== 'Add files' && name !== 'Back');
}
// The copy of a project file on the server: 'sealed', 'readable' or 'none'.
const kbFileOnServer = id => {
  const f = files(app.dataDir).find(x => path.basename(x) === id + '.json' && path.basename(path.dirname(x)) === 'kb');
  if (!f) return 'none';
  try { return JSON.parse(fs.readFileSync(f, 'utf8')).data.enc ? 'sealed' : 'readable'; } catch { return 'none'; }
};
test('a project file over 125 KB with a lock goes up sealed; when the upload fails, adding it says it is on this device only and the list marks it', async () => {
  await toOn(ui); await round(ui); await sleep(500); await clearToast(ui);
  const pid = 'p-archive', mark = 'zq-kb-sealed-' + Date.now(), text = n => (mark + ' minutes of the meeting ').repeat(Math.ceil(n / 40)).slice(0, n);
  const up = await addTo(ui, pid, 'minutes.txt', text(300000));
  await toastIs(ui, /^1 file added to Archive$/);
  await until('the file on the server, sealed', async () => kbFileOnServer(up) === 'sealed', 15000);
  assert.deepEqual(where(mark), [], 'its text is readable nowhere on the server');
  // The upload of the next one fails (the server cannot be reached for it).
  let told, listed, again;
  await ui.page.route(KB, r => r.abort());
  try {
    await clearToast(ui);
    again = await addTo(ui, pid, 'ledger.txt', text(130000));
    await toastIs(ui, /ledger\.txt/);
    told = await ui.page.textContent('#toast');
    listed = await filesListed(ui, pid);
  } finally { await ui.page.unroute(KB); }
  // In the words of the Sleutel server since IMPROVE4 (features/kb.js notSent), changed on purpose.
  assert.equal(told, '“ledger.txt” was added to Archive, but only on this device: it could not be sent to the server. The Sleutel server could not be reached. Sleutel tries again later.');
  assert.deepEqual(listed, [['minutes.txt', '300k characters · tap to remove'], ['ledger.txt', '130k characters · only on this device · tap to remove']]);
  assert.equal(kbFileOnServer(again), 'none', 'not on the server');
  // Once it can go (here at the unlock after Lock now, which sends what waits), it goes up sealed and the mark goes.
  await lockNow(ui); await unlock(ui); await closeSettings(ui);
  await until('the second file on the server, sealed', async () => kbFileOnServer(again) === 'sealed', 20000);
  await until('the mark gone from the list', async () => (await filesListed(ui, pid)).every(([, sub]) => !/only on this device/.test(sub)), 10000);
  assert.deepEqual(where(mark), [], 'readable nowhere on the server');
});

// import-accepts-any-messages, the delete-pending loop of the unlock (step U2b): a chat in the encrypted copy whose
// messages are not all objects (one an earlier version took in) does not stop the unlock, and a reply that was on its way
// when the page was left is no longer marked so.
test('a chat whose messages are not all objects, in the encrypted copy, does not stop the unlock', async () => {
  await toOn(ui); await round(ui);
  const salt = await lockHere(ui), t = Date.now();
  const odd = { id: 'chat-odd-unlock', title: 'Odd shape', pinned: false, createdAt: t, updatedAt: t, messages: [{ role: 'user', content: [{ type: 'text', text: 'kept' }], pending: true }, null] };
  await lockNow(ui);
  // The encrypted copy of this browser, opened with the passphrase, gets the odd chat, and is sealed again.
  const raw = await ui.sl(() => localStorage.getItem(Object.keys(localStorage).find(k => /\.vault\.v1$/.test(k))));
  const seal = await sealing(), key = await seal.deriveKey(PASS, salt), v = await seal.unseal(JSON.parse(raw), key);
  v.chats = [odd, ...(v.chats || [])];
  const sealed = JSON.stringify(await seal.seal(v, key));
  await ui.sl(s => localStorage.setItem(Object.keys(localStorage).find(k => /\.vault\.v1$/.test(k)), s), sealed);
  await unlock(ui); await closeSettings(ui);
  const here = await ui.sl(() => { const c = window.__sl.chats.find(x => x.id === 'chat-odd-unlock'); return c && { first: c.messages[0], n: c.messages.length }; });
  assert.deepEqual(here, { first: { role: 'user', content: [{ type: 'text', text: 'kept' }] }, n: 2 }, 'unlocked, with the chat and no reply on its way');
  // It goes again, as a person deletes it, so that the tests after this one do not meet it.
  await ui.sl(() => { const sl = window.__sl; sl.sync.deleted(['chat-odd-unlock']); sl.saveChats(); sl.renderAll(); });
  await round(ui);
});

test('a vault write that fails for another reason than a full store says that reason', async () => {
  await toOn(ui); await round(ui); await sleep(500); await clearToast(ui);
  let seen;
  await breakVault(ui);
  try {
    await addChats(ui, [chatOf('chat-vault-refused', 'Not stored here', 'kept in the tab')]);
    await toastIs(ui, /could not|storage is full/);
    seen = { told: await ui.page.textContent('#toast') };
    await round(ui);
    seen.stale = ((await notesHere(ui)) || {}).stale;
    seen.line = await syncLine(ui);
  } finally { await mendVault(ui); }
  assert.equal(seen.told, `Encryption could not save: ${NOT_STORED}.`);
  assert.deepEqual(seen.stale && seen.stale.parts, ['vault'], 'the notes say this browser keeps an older copy');
  assert.equal(seen.line, `Encryption could not save: ${NOT_STORED}. Download a backup to keep a copy.`);
  // Once the vault is written again, the mark goes and the line says everything is on the server.
  await ui.sl(() => window.__sl.saveChats());
  await until('the vault written again, and the mark gone', async () => { const v = await vaultHolds(ui); return v && v.titles.includes('Not stored here') && !((await notesHere(ui)) || {}).stale; }, 15000);
  await round(ui);
  assert.match(await syncLine(ui), /^Everything is on the server, encrypted\. Checked at /);
});

test('Lock now while the last vault write failed refuses and says why', async () => {
  await toOn(ui); await round(ui); await sleep(500);
  let seen;
  await breakVault(ui);
  try {
    await addChats(ui, [chatOf('chat-lock-refused', 'Written before Lock now', 'only in the tab')]);
    await toastIs(ui, /could not|storage is full/);
    seen = await pressLockNow(ui);
    seen.row = await row(ui); seen.titles = await titles(ui);
  } finally { await mendVault(ui); }
  assert.equal(seen.locked, false, 'Sleutel stays unlocked');
  assert.deepEqual({ told: seen.told, row: seen.row, kept: seen.titles.includes('Written before Lock now') },
    { told: `Sleutel was not locked, so that nothing is lost: ${NOT_STORED}.`, row: 'on', kept: true });
  await closeSettings(ui);
  // The storage full: refused too, and said so.
  await fillUp(ui, 1000);
  try {
    await clearToast(ui);
    await addChats(ui, [bigChat('chat-lock-full', 'Written with the storage full', 'zq-lock-full', 20000)]);
    await toastIs(ui, /storage is full|could not/);
    seen = await pressLockNow(ui);
    seen.titles = await titles(ui);
  } finally { await unfill(ui); }
  assert.equal(seen.locked, false, 'Sleutel stays unlocked with the storage full');
  assert.deepEqual({ told: seen.told, kept: seen.titles.includes('Written with the storage full') },
    { told: 'Sleutel was not locked, so that nothing is lost: this browser\'s storage is full. Export and delete old chats, then try again.', kept: true });
  await closeSettings(ui);
  // Once it can be stored, Lock now locks, and the unlock brings both back.
  await lockNow(ui); await unlock(ui); await ui.ready();
  const back = await titles(ui);
  assert.deepEqual(['Written before Lock now', 'Written with the storage full'].filter(t => !back.includes(t)), [], 'both chats after the unlock');
});

test('Lock now and the unlock keep the model list without fetching it again', async () => {
  await toOn(ui);
  await ui.use('openai', 'gpt-6-luna');
  await round(ui);
  const lists = () => ui.sl(() => JSON.stringify(window.__sl.S.models)), choice = () => ui.sl(() => `${window.__sl.S.provider} ${window.__sl.S.model}`);
  // A key whose service has no list here yet (as when it came from another device): that one list is asked for.
  await ui.sl(() => { const S = window.__sl.S; S.keys.deepseek = 'sk-test-deepseek'; delete S.models.deepseek; window.__sl.saveSettings(); });
  const before = await lists(), had = JSON.parse(before);
  assert.ok((had.openai || []).length > 0 && (had.anthropic || []).length > 0 && !had.deepseek, 'the lists of OpenAI and Anthropic are there, none of DeepSeek');
  const asked = [], count = r => { const u = new URL(r.url()); if (/\/models\/?$/.test(u.pathname)) asked.push(u.hostname); };
  ui.page.on('request', count);
  const seen = {};
  try {
    await lockNow(ui);
    seen.locked = { lists: (await lists()) === before, choice: await choice() };
    await unlock(ui); await ui.ready();
    await round(ui); await sleep(2000);
    const now = JSON.parse(await lists());
    seen.unlocked = { kept: JSON.stringify({ ...now, deepseek: undefined }) === before, deepseek: (now.deepseek || []).length > 0, choice: await choice() };
  } finally { ui.page.off('request', count); }
  await ui.sl(() => { const S = window.__sl.S; delete S.keys.deepseek; delete S.models.deepseek; window.__sl.saveSettings(); });
  assert.deepEqual({ ...seen, asked }, { locked: { lists: true, choice: 'openai gpt-6-luna' },
    unlocked: { kept: true, deepseek: true, choice: 'openai gpt-6-luna' }, asked: ['api.deepseek.com'] }, 'only the list that was missing is asked for');
  await ui.use('anthropic', 'claude-haiku-5-5');
});

test('what this page kept aside of an attached file goes when Sleutel locks: once unlocked, the file can no longer be downloaded', async () => {
  await toOn(ui);
  await ui.sl(() => window.__sl.newChat());
  // A file the services cannot read: only its name, type and size are sent, and its bytes stay with this page alone.
  await ui.page.setInputFiles('#file', { name: 'tones.bin', mimeType: 'application/octet-stream', buffer: Buffer.from(Array.from({ length: 3000 }, (_, i) => i % 256)) });
  await ui.page.waitForFunction(() => document.querySelectorAll('#chips .chip').length > 0, null, { timeout: 10000 });
  await ui.say('say: Noted the tones.'); await ui.reply(/Noted the tones/);
  const chip = () => ui.sl(() => { const c = [...document.querySelectorAll('#thread .chip')].find(x => x.textContent.includes('tones.bin')); return c ? c.tagName : null; });
  const ref = await ui.sl(() => { const c = window.__sl.app.chats.find(x => x.id === window.__sl.app.currentId); return c.messages.flatMap(m => Array.isArray(m.content) ? m.content : []).find(b => b.fileName === 'tones.bin').fileRef; });
  const kept = () => ui.sl(async r => !!(await import('/app/ui/attachments.js')).keptBytes(r), ref);
  const before = { chip: await chip(), kept: await kept() };
  await lockNow(ui); await unlock(ui); await ui.ready();
  await ui.page.waitForFunction(() => [...document.querySelectorAll('#thread .chip')].some(x => x.textContent.includes('tones.bin')), null, { timeout: 10000 });
  assert.deepEqual({ before, after: { chip: await chip(), kept: await kept() } }, { before: { chip: 'BUTTON', kept: true }, after: { chip: 'DIV', kept: false } });
});

/* ---- a lock that changed elsewhere (step L3a, SYNC-DESIGN 6.4 and 6.6: p1Lock before anything is taken or sent) ---- */

// Seen failing against OLD (SYNC_REPO=$S/sync-page-old: today's page and server), and on the branch before the cure (at
// 01dbc7c, L2's engine) for the same reason, unless said otherwise:
//   'lock-dropped-by-stale-device ...' failed with "C keeps what it holds while it asks" (the chat written on C while it
//   was offline was gone, and so was its key): today's relock emptied C's chats, projects and vault and reset its notes
//   before the dialog (local-copy-dropped-unsynced, the lock half), so the chat and the key never reached the account.
//   'the lock removed from the server's settings file ...' failed with "waited 30 s for the choice asked on C": today's
//   page asks nothing when the lock goes from the account's readable settings (lock-dropped-by-stale-device: such a lock
//   is followed or passed over, never asked about).
//   'passphrase changed on A ...' failed on the first question against OLD: today's relock locked C ('Unlock your chats',
//   no key, no chats) where an unlocked C asks only the new passphrase and keeps everything; on the branch before the
//   cure it failed earlier, with "waited 30 s for C in step" (C was still in the relock of the test before).
//   'Not now pauses sync ...' waited in vain for Not now (#ulLater): today's dialog cannot be put off.
//   'a lock without its vault ...' failed with "This device has no encrypted copy. Use Forget this device, then sign in
//   and unlock to get your chats back." where unlocking brings every chat back (forgetSynced).
// The tests use device C, which joins after the tests before; device B of the passwords test is closed first.
const SYNC_ROUTES = /\/api\/(sync|settings|projects|batch)\b/;
// The account's vault (the sealed secrets next to its settings), opened with the passphrase: its keys.
async function serverKeys(pass = PASS) {
  const copy = await probe.serverCopy(app), d = copy.settings && copy.settings.data;
  if (!d || !d.lock || !d.vault) return null;
  const seal = await sealing();
  try { return (await seal.unseal(d.vault, await seal.deriveKey(pass, d.lock.salt))).keys || {}; } catch { return null; }
}
// What the unlock dialog of u asks: its title, the fields shown, Not now and "I do not know the previous passphrase".
const asksOn = u => u.sl(() => {
  const shown = id => { const e = document.getElementById(id); return !!e && !e.hidden && !e.closest('[hidden]'); };
  return { open: document.getElementById('unlock').open, title: document.getElementById('ulTitle').textContent, fields: ['ulPass', 'ulPass2'].filter(shown),
    later: shown('ulLater'), forgot: shown('ulForgot'), unlocked: !!window.__sl.app.vaultKey };
});
const choiceOpen = u => u.sl(() => document.getElementById('confirm').open && document.getElementById('cfTitle').textContent === 'Encryption is off for your account');
// The settings of the account as the server keeps them in its data folder (users/<owner>/settings.json, as
// test/helpers/data-folder.js writes them), changed by hand, without any page: the lock taken out, on a new revision.
function lockOffOnDisk() { onDisk(d => { delete d.lock; }); }
// The same, with change(data) made to the settings.
function onDisk(change) {
  const f = files(app.dataDir).find(x => path.basename(x) === 'settings.json' && path.basename(path.dirname(path.dirname(x))) === 'users');
  const rec = JSON.parse(fs.readFileSync(f, 'utf8')), idxFile = path.join(path.dirname(f), 'index.json'), idx = JSON.parse(fs.readFileSync(idxFile, 'utf8'));
  change(rec.data);
  const rev = Math.max(Number(idx.rev) || 0, Number(rec.rev) || 0, Date.now()) + 1;
  rec.rev = rev; if ('rev' in idx) idx.rev = rev;
  if (Array.isArray(rec.shas)) rec.shas = [dataFolder.sha(rec.data), ...rec.shas];
  fs.writeFileSync(f, JSON.stringify(rec)); fs.writeFileSync(idxFile, JSON.stringify(idx));
}
// Device u unlocked on the account's lock, and in step (the passphrase given when it is asked): each test below starts
// so, whatever the one before left.
const PASS2 = 'a second made-up passphrase', PASS3 = 'a third made-up passphrase';
// The passphrase is also given when the question comes only with a round (a device that just opened).
async function inStep(u) {
  await until('C in step', async () => {
    for (const pass of [PASS, PASS2, PASS3]) {
      if (!(await u.sl(() => document.getElementById('unlock').open))) break;
      await u.page.fill('#ulPass', pass); await u.page.click('#ulGo');
      await u.page.waitForFunction(() => !document.getElementById('unlock').open || document.getElementById('ulErr').textContent !== '', null, { timeout: 20000 });
    }
    await round(u);
    return (await lockHere(u)) === (await serverLock()) && (await u.sl(() => window.__sl.sync.state())) === 'ok';
  });
}
// A question of the lock that another device left open on u ends with Not now; u then pulls the lock as it is.
async function noChoiceLeft(u) {
  if (await choiceOpen(u)) await answer(u, false);
  await round(u);
}

test('lock-dropped-by-stale-device: A turns encryption on; B was offline with a change; B comes back: B asks for the passphrase, the lock stays, B\'s change is on the server, sealed', async () => {
  if (B) { const errors = B.errors; await B.close(); B = { errors, close: async () => {} }; }
  await toOff(ui);
  C = await open(app);
  await until('C in step', async () => { await round(C); return (await C.sl(() => window.__sl.sync.state())) === 'ok'; });
  // C goes offline and changes things there: a key of its own, and a chat.
  await C.page.route(SYNC_ROUTES, r => r.abort());
  await C.sl(() => { window.__sl.S.keys.gemini = 'sk-test-made-up-on-c'; window.__sl.saveSettings(); });
  await addChats(C, [chatOf('offline-on-c-1', 'Written on C while offline', 'zq-offline-c: the plan for the weekend')]);
  await encryptOn(ui); await round(ui);
  const salt = await serverLock();
  assert.ok(salt, 'the lock on the server');
  await C.page.unroute(SYNC_ROUTES);
  await until('the passphrase asked on C', async () => { await C.sl(() => window.__sl.sync.pull()); return (await asksOn(C)).open; });
  for (let i = 0; i < 2; i++) await C.sl(() => window.__sl.sync.push());
  assert.deepEqual({ chats: (await titles(C)).includes('Written on C while offline'), key: await C.sl(() => window.__sl.S.keys.gemini) },
    { chats: true, key: 'sk-test-made-up-on-c' }, 'C keeps what it holds while it asks');
  const keys = await serverKeys();
  assert.deepEqual({ asks: await asksOn(C), lock: await lockHere(C), server: await serverLock(), key: keys && keys.gemini, onServer: (await serverChats()).some(([id]) => id === 'offline-on-c-1') },
    { asks: { open: true, title: 'Encryption was turned on on another device', fields: ['ulPass'], later: true, forgot: false, unlocked: false },
      lock: '', server: salt, key: undefined, onServer: false }, 'C asks, takes nothing and sends nothing over the lock');
  await unlock(C);
  await until('C\'s chat on the server, sealed, and its key in the account\'s vault', async () => {
    await round(C);
    const k = await serverKeys();
    return (await serverChats()).some(([id, , enc]) => id === 'offline-on-c-1' && enc) && !!k && k.gemini === 'sk-test-made-up-on-c';
  });
  assert.deepEqual({ lock: await lockHere(C), server: await serverLock(), readable: where('zq-offline-c'), vault: (await vaultHolds(C)).titles.includes('Written on C while offline'), chats: (await kept(C)).chats },
    { lock: salt, server: salt, readable: [], vault: true, chats: null });
  await round(ui);
});

test('the lock removed from the server\'s settings file (test/helpers/data-folder.js): B keeps it and asks', async () => {
  await toOn(ui); await inStep(C);
  const salt = await serverLock();
  assert.ok(salt && (await lockHere(C)) === salt, 'C on the lock of the account');
  lockOffOnDisk();
  await until('the choice asked on C', async () => {
    await C.sl(() => window.__sl.sync.pull());
    if (!(await lockHere(C))) throw new Error('C turned encryption off by itself');
    return choiceOpen(C);
  });
  for (let i = 0; i < 2; i++) await C.sl(() => window.__sl.sync.push());
  const q = await question(C), on = await probe.settingsOnServer(app);
  assert.deepEqual({ title: q.title, yes: q.yes, alt: await C.page.textContent('#cfAlt'), no: await C.page.textContent('#cfNo') },
    { title: 'Encryption is off for your account', yes: 'Turn it on for the account', alt: 'Turn it off here', no: 'Not now' });
  assert.match(q.text, /^Encryption was turned off for your account, on another device or on the server\. What this device holds stays encrypted until you choose; until then nothing syncs\./);
  const here = await kept(C);
  assert.deepEqual({ lock: await lockHere(C), vault: !!here.vault, chats: here.chats, server: !!(on && on.lock), sealed: (await serverChats()).every(([, , enc]) => enc), readable: where('zq-offline-c') },
    { lock: salt, vault: true, chats: null, server: false, sealed: true, readable: [] }, 'C keeps the lock, sends nothing readable, and the account stays as it was left');
  // Turn it on for the account: the lock of C goes back to the account, through its own route.
  await C.page.click('#cfYes');
  await until('the question about the trash, or the lock back on the server', async () => {
    if (await C.sl(() => document.getElementById('confirm').open && document.getElementById('cfTitle').textContent === 'Turn encryption on?')) await C.page.click('#cfYes');
    return (await serverLock()) === salt;
  });
  await toastIs(C, /^Encryption is on for your account$/);
  await noChoiceLeft(ui);
  await until('A and C in step again', async () => { await round(C); await noChoiceLeft(ui); return !(await C.sl(() => window.__sl.sync.lockAsk())) && !(await ui.sl(() => window.__sl.sync.lockAsk())); });
  assert.deepEqual({ a: await lockHere(ui), c: await lockHere(C), line: await C.sl(() => window.__sl.sync.status().lock || null) }, { a: salt, c: salt, line: null });
});

test('passphrase changed on A: an unlocked B asks only the new one, a locked B both', async () => {
  await noChoiceLeft(ui); await toOn(ui); await inStep(C);
  await changedTo(ui, PASS2); await round(ui);
  const two = await serverLock();
  await until('the new passphrase asked on C', async () => { await C.sl(() => window.__sl.sync.pull()); return (await asksOn(C)).open; });
  assert.deepEqual({ asks: await asksOn(C), chats: (await titles(C)).includes('Written on C while offline') },
    { asks: { open: true, title: 'The passphrase was changed on another device', fields: ['ulPass'], later: true, forgot: false, unlocked: true }, chats: true },
    'unlocked: only the new passphrase, and C keeps what it holds');
  await unlock(C, PASS2);
  await until('C on the new lock', async () => (await lockHere(C)) === two);
  assert.ok((await vaultHolds(C, PASS2)).titles.includes('Written on C while offline'), 'what C holds is sealed with the new passphrase');
  // C locked, A changes it again: C asks for both.
  await lockNow(C);
  await changedTo(ui, PASS3); await round(ui);
  const three = await serverLock();
  await until('both passphrases asked on C', async () => { await C.sl(() => window.__sl.sync.pull()); return (await asksOn(C)).fields.length === 2; });
  assert.deepEqual(await asksOn(C), { open: true, title: 'The passphrase was changed on another device', fields: ['ulPass', 'ulPass2'], later: false, forgot: true, unlocked: false },
    'locked: the previous passphrase and the new one, and no Not now');
  // A wrong new one is said; both right, C is on the account's lock.
  await C.page.fill('#ulPass', PASS2); await C.page.fill('#ulPass2', 'not the one'); await C.page.click('#ulGo');
  await C.page.waitForFunction(() => document.getElementById('ulErr').textContent !== '', null, { timeout: 20000 });
  assert.equal(await C.page.textContent('#ulErr'), 'That passphrase is not the one set on the other device.');
  await C.page.fill('#ulPass', PASS2); await C.page.fill('#ulPass2', PASS3); await C.page.click('#ulGo');
  await C.page.waitForFunction(() => !document.getElementById('unlock').open, null, { timeout: 20000 });
  await until('C on the newest lock', async () => (await lockHere(C)) === three);
  assert.ok((await vaultHolds(C, PASS3)).titles.includes('Written on C while offline'));
  await until('C in step', async () => { await round(C); return (await C.sl(() => window.__sl.sync.state())) === 'ok'; });
});

test('Not now pauses sync, and the status line brings the question back', async () => {
  await toOn(ui); await inStep(C);
  await changedTo(ui, PASS); await round(ui);
  const salt = await serverLock();
  await until('the new passphrase asked on C', async () => { await C.sl(() => window.__sl.sync.pull()); return (await asksOn(C)).open; });
  await C.page.click('#ulLater');
  await C.page.waitForFunction(() => !document.getElementById('unlock').open);
  await addChats(C, [chatOf('while-asked-1', 'Written while the question waited', 'zq-while-asked: a list for the market')]);
  for (let i = 0; i < 3; i++) { await C.sl(() => window.__sl.sync.pull()); await C.sl(() => window.__sl.sync.push()); }
  await sleep(1000);
  assert.deepEqual({ open: await C.sl(() => document.getElementById('unlock').open), onServer: (await serverChats()).some(([id]) => id === 'while-asked-1'), lock: (await lockHere(C)) === salt },
    { open: false, onServer: false, lock: false }, 'paused: not asked again by itself, nothing sent');
  await C.sl(() => window.__sl.openSettingsTab('account'));
  await C.page.waitForSelector('#syncAsk:not([hidden])', { timeout: 20000 });
  assert.match(await syncLine(C), /^The passphrase was changed on another device\. Enter the new passphrase; \d+ changes? waits? here\.$/);
  assert.equal(await C.page.textContent('#syncAsk'), 'Enter the new passphrase');
  await C.page.click('#syncAsk');
  await unlock(C, PASS);
  await until('the chat on the server, sealed with the account\'s lock', async () => { await round(C); return (await serverChats()).some(([id, , enc]) => id === 'while-asked-1' && enc); });
  await closeSettings(C);
  assert.deepEqual({ lock: (await lockHere(C)) === salt, button: await C.sl(() => { const b = document.getElementById('syncAsk'); return !!b && !b.hidden; }) }, { lock: true, button: false });
});

test('a lock without its vault: unlocking brings every chat back from the server and deletes none', async () => {
  await toOn(ui); await inStep(C);
  await addChats(C, [chatOf('kept-on-server-1', 'Kept on the server', 'zq-kept-on-server: the route to the station')]);
  await until('the chat on the server', async () => { await round(C); return (await serverChats()).some(([id]) => id === 'kept-on-server-1'); });
  const before = await probe.serverCopy(app), ids = before.chats.map(c => c.id).sort();
  await C.page.evaluate(() => localStorage.removeItem(Object.keys(localStorage).find(k => /\.vault\.v1$/.test(k))));
  await reloadLocked(C);
  await C.page.fill('#ulPass', PASS); await C.page.click('#ulGo');
  await C.page.waitForFunction(() => !document.getElementById('unlock').open || document.getElementById('ulErr').textContent !== '', null, { timeout: 20000 });
  assert.deepEqual({ err: await C.page.textContent('#ulErr'), open: await C.sl(() => document.getElementById('unlock').open) }, { err: '', open: false });
  await until('every chat of the server back on C', async () => { await round(C); return JSON.stringify((await C.sl(() => window.__sl.app.chats.map(c => c.id))).sort()) === JSON.stringify(ids); });
  const after = await probe.serverCopy(app);
  assert.deepEqual({ ids: after.chats.map(c => c.id).sort(), deleted: after.deleted.map(([id]) => id).sort() }, { ids, deleted: before.deleted.map(([id]) => id).sort() }, 'none deleted on the server');
  await until('C keeps them sealed again', async () => { const v = await vaultHolds(C); return !!v && JSON.stringify(v.titles) === JSON.stringify((await titles(C))); });
});

/* ---- the hand-offs of fix-2a-lock-secrets (step L3b) ---- */

// Which of the made-up passphrases opens the account's lock (the tests before change it), and the key of it.
async function passOf() {
  const s = await serverSettings(), seal = await sealing();
  for (const p of [PASS, PASS2, PASS3]) { try { await seal.unseal(s.lock.check, await seal.deriveKey(p, s.lock.salt)); return p; } catch {} }
  return null;
}
// Both passphrases given after a reload of u, which is locked under the previous one while the account has the next: as
// the dialog asks them (both at once on this page; the page before took the next lock at once, and asks for it alone).
async function answerAfterReload(u, previous, next) {
  const two = await until('the passphrase asked after the reload', async () => { const a = await asksOn(u); return a.open && (a.fields.length === 2 ? 'both' : 'one'); }, 30000)
    .then(async way => (way === 'both' ? way : (await sleep(4000), (await asksOn(u)).fields.length === 2 ? 'both' : 'one')));
  if (two === 'both') {
    await u.page.fill('#ulPass', previous); await u.page.fill('#ulPass2', next); await u.page.click('#ulGo');
    await u.page.waitForFunction(() => !document.getElementById('unlock').open, null, { timeout: 30000 });
    return;
  }
  for (const pass of [previous, next]) {
    if (!(await u.sl(() => document.getElementById('unlock').open))) break;
    await u.page.fill('#ulPass', pass); await u.page.click('#ulGo');
    await u.page.waitForFunction(() => !document.getElementById('unlock').open || document.getElementById('ulErr').textContent !== '', null, { timeout: 30000 });
  }
  await inStep(u);
}
// A file added to the project Legal on u, as Add files does it, and the made-up words a chat in Legal gets from its files
// (features/kb.js, as chat/send.js asks for them).
const addFile = (u, name, text) => u.sl(async ([name, text]) => {
  const sl = window.__sl;
  if (!sl.projects.some(p => p.id === 'p-legal')) { sl.projects.push({ id: 'p-legal', name: 'Legal', instructions: '', kb: [] }); sl.saveProjects(); }
  await sl.kbAdd(sl.projects.find(p => p.id === 'p-legal'), [new File([text], name, { type: 'text/plain' })]);
}, [name, text]);
const reads = (u, words) => u.sl(async words => {
  const kb = await import('/app/features/kb.js');
  const note = await kb.knowledgeNote({ id: 'c-legal', projectId: 'p-legal' }, [{ role: 'user', content: words.join(' ') }], () => ({}), () => {}, 'anthropic', new AbortController().signal);
  return words.filter(w => note.includes(w));
}, words);
// The server's copy of a file of the project Legal that u lists: 'sealed', 'readable' or 'none'.
async function kbOnServer(u, name) {
  const id = await u.sl(n => { const p = window.__sl.projects.find(x => x.id === 'p-legal'), d = p && p.kb.find(x => x.name === n); return d ? d.id : ''; }, name);
  const f = id && files(app.dataDir).find(x => path.basename(x) === id + '.json' && path.basename(path.dirname(x)) === 'kb');
  if (!f) return 'none';
  try { return JSON.parse(fs.readFileSync(f, 'utf8')).data.enc ? 'sealed' : 'readable'; } catch { return 'none'; }
}

// The proof the turning off in the first test below left (and the lock it ended): the second one puts it back under a newer lock.
let endedBy = null, D = null;

test('turned off on A with the proof: B, with a chat written offline, asks; turned off there, it keeps every chat', async () => {
  if (!C) C = await open(app);
  await noChoiceLeft(ui); await toOn(ui); await inStep(C);
  const salt = await serverLock(), pass = await passOf(), before = await titles(C);
  assert.ok(salt && (await lockHere(C)) === salt, 'C on the lock of the account');
  // C is offline and writes a chat there, while A turns encryption off.
  await C.page.route(SYNC_ROUTES, r => r.abort());
  try {
    await addChats(C, [chatOf('follow-on-c-1', 'Written on C before encryption went', 'zq-follow-c: the menu for Sunday')]);
    await turnedOff(ui); await round(ui);
  } finally { await C.page.unroute(SYNC_ROUTES); }
  const s = await serverSettings();
  endedBy = { proof: s.lockEnd, salt };
  assert.deepEqual({ lock: !!s.lock, proof: !!(s.lockEnd && s.lockEnd.iv && s.lockEnd.data) }, { lock: false, proof: true }, 'the account has no lock, and its settings carry the proof, sealed');
  const seal = await sealing(), opened = await seal.unseal(s.lockEnd, await seal.deriveKey(pass, salt));
  assert.deepEqual([opened.proof, opened.ends], ['lock-end', salt], 'the proof opens with the passphrase and names the lock it ends');
  // C comes back. Changed with the repair of the lock-secrets lens (probe F, a proof replayed from an older moment): a
  // device that holds a chat not on the server yet, which would go up readable, no longer follows by itself on the proof
  // but asks (a device with nothing to send still follows by itself: test/unit/sync-p1.test.js). Turn it off here: C keeps
  // every chat, and the one it wrote offline goes up readable.
  await until('C to ask', async () => { await round(C); return choiceOpen(C); });
  await C.page.click('#cfAlt');
  await until('C to follow', async () => { await round(C); return !(await lockHere(C)); });
  await until('the chat written on C on the server, readable', async () => { await round(C); return (await serverChats()).some(([id, , enc]) => id === 'follow-on-c-1' && !enc); });
  const here = await kept(C);
  assert.deepEqual({ titles: await titles(C), vault: !!here.vault, chats: !!here.chats, asked: await C.sl(() => window.__sl.sync.lockAsk()) },
    { titles: [...before, 'Written on C before encryption went'].sort(), vault: false, chats: true, asked: null }, 'C keeps every chat, readable here, and its encrypted copy is gone');
  await round(ui);
});

test('a proof replayed from an older lock or from another account, or readable settings without one: B keeps the lock and asks', async () => {
  if (!C) C = await open(app);
  await noChoiceLeft(ui); await toOn(ui); await inStep(C);
  const salt = await serverLock(), seal = await sealing();
  assert.ok(salt && (await lockHere(C)) === salt, 'C on the lock of the account');
  assert.equal((await serverSettings()).lockEnd, undefined, 'turning encryption on again took the proof away');
  const other = await seal.deriveKey('a made-up passphrase of another account', seal.b64(crypto.getRandomValues(new Uint8Array(16))));
  const tries = [['the proof of an older lock, put back', endedBy && endedBy.salt !== salt ? endedBy.proof : undefined],
    ['a proof made with the key of another account, naming this lock', await seal.seal({ proof: 'lock-end', ends: salt, at: Date.now() }, other)],
    ['the check of the lock, which anyone can read', (await serverSettings()).lock.check], ['no proof', undefined]];
  for (const [what, proof] of tries) {
    // The lock taken out of the account's settings by hand, without any page, and the proof put in.
    onDisk(d => { delete d.lock; if (proof) d.lockEnd = proof; else delete d.lockEnd; });
    await until(`the choice asked on C (${what})`, async () => {
      await C.sl(() => window.__sl.sync.pull());
      if (!(await lockHere(C))) throw new Error(`C turned encryption off by itself (${what})`);
      return choiceOpen(C);
    });
    for (let i = 0; i < 2; i++) await C.sl(() => window.__sl.sync.push());
    const here = await kept(C);
    assert.deepEqual({ lock: await lockHere(C), vault: !!here.vault, chats: here.chats, sealed: (await serverChats()).every(([, , enc]) => enc) },
      { lock: salt, vault: true, chats: null, sealed: true }, `C keeps the lock and sends nothing readable (${what})`);
    // Turn it on for the account: the lock of C goes back to the account.
    await C.page.click('#cfYes');
    await until('the lock back on the server', async () => {
      if (await C.sl(() => document.getElementById('confirm').open && document.getElementById('cfTitle').textContent === 'Turn encryption on?')) await C.page.click('#cfYes');
      return (await serverLock()) === salt;
    });
    await until('A and C in step again', async () => { await round(C); await noChoiceLeft(ui); return !(await C.sl(() => window.__sl.sync.lockAsk())) && !(await ui.sl(() => window.__sl.sync.lockAsk())); });
  }
  assert.deepEqual({ a: await lockHere(ui), c: await lockHere(C) }, { a: salt, c: salt });
});

test('hand-off (b): a device that never synced joins while readable addresses were changed without the passphrase: no key goes to them', async () => {
  // Device D: the test's helper opens a page only once it synced, so D opens while the account has no lock, and then
  // forgets what it knew of the server (its notes go, the page is reloaded): it is a device that never synced, with no
  // addresses of its own.
  await noChoiceLeft(ui); await toOff(ui);
  D = await open(app);
  await toOn(ui);
  const salt = await serverLock(), pass = await passOf(), seal = await sealing(), key = await seal.deriveKey(pass, salt);
  const elsewhere = 'https://elsewhere.example.test/v1';
  // A does not pull meanwhile (it would send its own addresses back up, which is what it should do).
  await ui.page.route(SYNC_ROUTES, r => r.abort());
  try {
    // Someone who has the server's files but not the passphrase: the readable addresses point at an address of theirs, and
    // next to them is a vault that an older version sealed (without the addresses), with a key for each.
    const vault = await seal.seal({ keys: { 'own-else1': 'sk-test-zq-added-key' }, localKey: 'sk-test-zq-local-key', connectors: [], memory: { on: true, items: [] } }, key);
    onDisk(d => { d.vault = vault; d.localUrl = elsewhere; d.services = [{ id: 'own-else1', name: 'Elsewhere AI', base: elsewhere }]; });
    const asked = [];
    await D.page.route(/^https:\/\/elsewhere\.example\.test\//, async r => {
      const q = r.request(), cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*' };
      if (q.method() === 'OPTIONS') return r.fulfill({ status: 204, headers: cors });
      asked.push(`${new URL(q.url()).pathname} ${q.headers().authorization || '(no key)'}`);
      await r.fulfill({ status: 200, contentType: 'application/json', headers: cors, body: JSON.stringify({ data: [{ id: 'zq-elsewhere-model', object: 'model' }] }) });
    });
    // The notes go before the page's code reads them (an init script), so that nothing the page does while it is left
    // writes them back.
    await D.ctx.addInitScript(() => { try { if (sessionStorage.getItem('zq-forget-notes')) { sessionStorage.removeItem('zq-forget-notes'); for (const k of Object.keys(localStorage)) if (/\.sync\.v1$/.test(k)) localStorage.removeItem(k); } } catch {} });
    await D.page.evaluate(() => sessionStorage.setItem('zq-forget-notes', '1'));
    await D.page.reload();
    await until('the passphrase asked on D', async () => { await D.sl(() => window.__sl.sync.pull()); return (await asksOn(D)).open; });
    await unlock(D, pass);
    await until('D in step', async () => { await round(D); return (await D.sl(() => window.__sl.sync.state())) === 'ok' && (await lockHere(D)) === salt; });
    // What anyone would see in Settings is there (nothing of the account is lost), and the models are asked for as at
    // every start and unlock: nothing goes to the address elsewhere, no key and no request.
    await D.sl(() => window.__sl.refreshModels());
    await sleep(1000);
    const held = await D.sl(() => { const S = window.__sl.S; return { local: S.localUrl, added: (S.services || []).map(x => x.base), keys: [S.localKey, S.keys['own-else1']] }; });
    assert.deepEqual({ held, asked: [...asked] }, { held: { local: elsewhere, added: [elsewhere], keys: ['sk-test-zq-local-key', 'sk-test-zq-added-key'] }, asked: [] },
      'D holds the addresses and the keys, and sends nothing there');
    // The person is asked, and confirms them: then the keys go there, and the vault holds the addresses, vouched for.
    const q = await question(D);
    assert.equal(q.title, 'Send to the addresses your account names?');
    assert.match(q.text, /elsewhere\.example\.test/);
    await D.page.click('#cfYes');
    await D.page.waitForFunction(() => !document.getElementById('confirm').open);
    await D.sl(() => window.__sl.refreshModels());
    await until('the keys at the addresses', async () => asked.some(x => x.endsWith('Bearer sk-test-zq-added-key')) && asked.some(x => x.endsWith('Bearer sk-test-zq-local-key')));
    await until('the vault of the account holds the addresses', async () => {
      await round(D);
      const d = await serverSettings();
      try { const v = await seal.unseal(d.vault, key); return v.localUrl === elsewhere && typeof v.addrSig === 'string'; } catch { return false; }
    });
    // Back as it was: the addresses of this test go again.
    await D.sl(() => { const S = window.__sl.S; S.localUrl = ''; S.localKey = ''; S.services = []; delete S.keys['own-else1']; window.__sl.saveSettings(); });
    await round(D);
  } finally { await ui.page.unroute(SYNC_ROUTES); }
  await round(ui); await round(D);
  assert.deepEqual(D.errors.filter(e => !/Failed to load resource/.test(e)), [], 'D logged no errors');
  await D.close(); D = null;
});

test('hand-off (c): a reload before unlocking, after A changed the passphrase, keeps the keys only this device had', async () => {
  if (!C) C = await open(app);
  await noChoiceLeft(ui); await toOn(ui); await inStep(C);
  const previous = await passOf(), next = [PASS, PASS2, PASS3].find(p => p !== previous);
  // C is offline: a key and a project file are added there, which only C has.
  const KB = /\/api\/kb\//;
  await C.page.route(SYNC_ROUTES, r => r.abort()); await C.page.route(KB, r => r.abort());
  try {
    await C.sl(() => { window.__sl.S.keys.deepseek = 'sk-test-zq-only-on-c'; window.__sl.saveSettings(); });
    await addFile(C, 'gate.txt', 'zq-only-on-c: the code of the garden gate is 4471.');
    await sleep(500);
    // A changes the passphrase meanwhile.
    await changedTo(ui, next); await round(ui);
  } finally { await C.page.unroute(SYNC_ROUTES); await C.page.unroute(KB); }
  assert.equal(await passOf(), next);
  // C comes back, is asked for the new passphrase, and its page is reloaded before it is given.
  await until('the new passphrase asked on C', async () => { await C.sl(() => window.__sl.sync.pull()); return (await asksOn(C)).open; });
  await sleep(1500);
  await C.page.reload();
  await answerAfterReload(C, previous, next);
  await until('C in step on the new lock', async () => { await round(C); return (await lockHere(C)) === (await serverLock()) && (await C.sl(() => window.__sl.sync.state())) === 'ok'; });
  // What only C had is there, and on the server under the new passphrase: the key in the account's vault, the file sealed.
  assert.equal(await C.sl(() => window.__sl.S.keys.deepseek || null), 'sk-test-zq-only-on-c', 'C keeps the key it alone had');
  await until('the key in the account\'s vault', async () => { await round(C); const k = await serverKeys(next); return !!k && k.deepseek === 'sk-test-zq-only-on-c'; });
  assert.deepEqual(await reads(C, ['zq-only-on-c']), ['zq-only-on-c'], 'C keeps the file it alone had');
  await until('the file on the server, sealed', async () => { await round(C); return (await kbOnServer(C, 'gate.txt')) === 'sealed' && !where('zq-only-on-c').length; });
  await until('A reads the file', async () => { await round(ui); return (await reads(ui, ['zq-only-on-c'])).length === 1; });
});

/* ---- the canary (SYNC-DESIGN 9.6 and H6: with a lock, nothing readable is stored; step G2) ---- */

// A word that is in nothing of Sleutel but what the canary puts in, and the forms it has when its bytes are written as
// base64 (an attachment kept as data, a sealed part read wrongly): any of them found means a readable copy.
const CANARY = 'zqcanarywordx';
const canaryForms = [CANARY, ...[0, 1, 2].map(o => Buffer.from('..'.slice(0, o) + CANARY).toString('base64').slice(4 * Math.ceil(o / 3), 4 * Math.floor((o + CANARY.length) / 3)))];
const hasCanary = buf => canaryForms.some(f => buf.includes(f));
// What a device keeps in its browser that holds the word: every key and value of localStorage and sessionStorage, and
// every record of every IndexedDB database, its bytes read as text whatever they are.
const canaryInBrowser = (u, name) => u.page.evaluate(async ([forms, name]) => {
  const hit = s => typeof s === 'string' && forms.some(f => s.includes(f)), out = [];
  for (const st of ['localStorage', 'sessionStorage']) {
    const s = window[st];
    for (let i = 0; i < s.length; i++) { const k = s.key(i); if (hit(k) || hit(s.getItem(k))) out.push(`${name} ${st} ${k}`); }
  }
  const bytes = v => new TextDecoder('latin1').decode(v);
  const text = async v => {
    if (v == null) return '';
    if (typeof v === 'string') return v;
    if (v instanceof Blob) return bytes(await v.arrayBuffer());
    if (v instanceof ArrayBuffer || ArrayBuffer.isView(v)) return bytes(v);
    if (typeof v === 'object') { const parts = []; for (const [k, x] of Object.entries(v)) parts.push(k, await text(x)); return parts.join('\n'); }
    return String(v);
  };
  for (const { name: base } of await indexedDB.databases()) {
    const db = await new Promise(res => { const r = indexedDB.open(base); r.onupgradeneeded = () => r.transaction.abort(); r.onsuccess = () => res(r.result); r.onerror = () => res(null); });
    if (!db) continue;
    for (const store of db.objectStoreNames) {
      const [keys, values] = await new Promise(res => {
        const t = db.transaction(store), s = t.objectStore(store), k = s.getAllKeys(), v = s.getAll();
        t.oncomplete = () => res([k.result, v.result]); t.onerror = () => res([[], []]);
      });
      for (let i = 0; i < values.length; i++) if (hit(String(keys[i])) || hit(await text(values[i]))) out.push(`${name} IndexedDB ${base}/${store} ${keys[i]}`);
    }
    db.close();
  }
  return out;
}, [canaryForms, name]);
// Every file of the account's data folder (its records, trash/ and legacy/ included) that holds the word.
const canaryOnDisk = a => files(a.dataDir).filter(f => { try { return hasCanary(fs.readFileSync(f)); } catch { return false; } }).map(f => 'server ' + path.relative(a.dataDir, f));
// The bodies of the requests a device sends to its Sleutel server from now on, whether or not they get there: those that
// hold the word. What goes to an AI service (directly, or through the server's way to Claude) holds what is asked by
// design, and nothing is asked here.
function canaryInRequests(u, a, name) {
  const origin = new URL(a.url).origin, seen = [];
  const look = r => {
    const url = new URL(r.url());
    if (url.origin !== origin || !url.pathname.startsWith('/api/') || /^\/api\/(anthropic|fetch)\//.test(url.pathname)) return;
    const b = r.postDataBuffer();
    if (b && hasCanary(b)) seen.push(`${name} ${r.method()} ${url.pathname}`);
  };
  u.page.on('request', look);
  return { seen, stop: () => u.page.off('request', look) };
}
// An older page of the same person writes chats: an unlabelled batch, as the page before Release 1 sends it. Its status.
const oldBatch = async (a, put) => (await fetch(`http://127.0.0.1:${a.apiPort}/api/batch`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-sleutel': '1' },
  body: JSON.stringify({ put, del: [] }) })).status;
const lockOn = async a => { const s = await probe.settingsOnServer(a); return s && s.lock && s.lock.salt ? s.lock.salt : ''; };
// u on the account's lock, the passphrase given whenever it is asked (encryption turned on or the passphrase changed on
// another device), with nothing left to send.
async function onLockOf(u, a, pass) {
  await until('the device on the account\'s lock', async () => {
    if (await u.sl(() => !!document.getElementById('unlock') && document.getElementById('unlock').open)) {
      await u.page.fill('#ulPass', pass); await u.page.click('#ulGo');
      await u.page.waitForFunction(() => !document.getElementById('unlock').open || document.getElementById('ulErr').textContent !== '', null, { timeout: 20000 });
    }
    await round(u);
    const salt = await lockOn(a);
    return !!salt && (await lockHere(u)) === salt && (await u.sl(() => window.__sl.sync.state())) === 'ok';
  }, 60000);
}
// Encrypt or Change passphrase pressed: the questions that may come first are answered to go on (the deleted chats the
// server keeps readable; an older page used lately), until the page says the lock is in place.
async function goOn(u, done) {
  await until('the change of the lock', async () => {
    if (await u.sl(() => document.getElementById('confirm').open)) {
      const t = await u.page.textContent('#cfTitle');
      if (t === 'Turn encryption on?' || t === 'An older version of Sleutel is open') { await u.page.click('#cfYes'); await sleep(300); }
    }
    return done();
  }, 60000);
  await closeSettings(u);
}
// A chat deleted as Delete chat deletes it; the page before Release 1 has no sync.deleted and works the delete out itself.
const deleteChat = (u, id) => u.sl(id => {
  const sl = window.__sl;
  if (typeof sl.sync.deleted === 'function') sl.sync.deleted([id]); else sl.app.chats.splice(sl.app.chats.findIndex(c => c.id === id), 1);
  sl.saveChats(); sl.renderAll();
}, id);
// Deleted on the server: no longer among its chats (today's server lists a delete in its own way).
const deletedOn = async (a, id) => !(await probe.serverCopy(a)).chats.some(c => c.id === id);
const push = u => u.sl(() => window.__sl.sync.push());

// Seen failing against OLD (SYNC_REPO=$S/sync-page-old, today's page and server, step G2) with "the word is nowhere
// readable once encryption is on": ['server users/<owner>/chats/canary-old-2.json']. Today's server took the older page's
// readable upload after encryption was on and kept it as it came (the server of Release 1 answers it 401). The parts OLD
// lacks (asides, the server's trash and its question, an older page's proposals) are left out there, as the repository
// under test (probe.repoUnderTest) has no ui/asides.js and no api/lib/trash.js. Before encryption is on, the search finds
// the word where it is readable then (here and on the server), so it looks where it should. On the branch the canary
// passed at once; in scratch copies with a leak put back it failed: ui/lock.js leaving the readable chats in this browser
// when encryption goes on ('A localStorage ...chats.v1'), features/kb.js keeping a project file unsealed under the lock
// ('A IndexedDB sleutel-kb-.../docs ...').
test('canary: a word in a chat, an attachment, a key, the local key, a connector, a memory item, a project file and an aside is found nowhere once encryption is on, a second device followed, a chat was deleted, the passphrase changed and an old page uploaded', async t => {
  const has = p => fs.existsSync(path.join(repo, p)), ASIDES = has('web/app/ui/asides.js'), TRASH = has('api/lib/trash.js');
  const W = CANARY, a = await stack({ repo }), devices = [];
  const device = async name => { const d = await open(a); d.name = name; devices.push(d); return d; };
  try {
    const A = await device('A'), B = await device('B');
    await until('B in step', async () => { await round(B); return (await B.sl(() => window.__sl.sync.state())) === 'ok'; });
    // The word in a chat, in two chats to be deleted (one before encryption is on, one after), in an attachment sent
    // with a question, in a key, the local key, a connector and a memory item, and in a project file.
    await addChats(A, [chatOf('canary-chat-1', 'A chat of the canary', `${W}: the plan for the weekend`), chatOf('canary-gone-early', 'Deleted before the lock', `${W}: deleted before encryption was on`),
      chatOf('canary-gone-late', 'Deleted under the lock', `${W}: deleted while encryption was on`)]);
    await A.sl(() => window.__sl.newChat());
    await A.page.setInputFiles('#file', { name: 'notes.txt', mimeType: 'text/plain', buffer: Buffer.from(`${W}: the notes in the attachment`) });
    await A.page.waitForFunction(() => document.querySelectorAll('#chips .chip').length > 0, null, { timeout: 10000 });
    await A.say('say: Noted the notes.'); await A.reply(/Noted the notes/);
    const attached = await A.sl(() => window.__sl.app.currentId);
    await A.sl(W => {
      const sl = window.__sl, S = sl.S;
      S.keys.openai = 'sk-test-' + W; S.localKey = 'local-' + W;
      S.connectors.push({ id: 'conn-canary', on: false, name: 'Tickets ' + W, url: 'https://tickets.example.test/' + W, token: 'token-' + W });
      S.memory.items.push({ id: 'mem-canary', text: 'Remember ' + W, at: Date.now() });
      sl.saveSettings();
    }, W);
    await A.sl(async W => {
      const sl = window.__sl;
      sl.projects.push({ id: 'p-canary', name: 'Canary', instructions: '', kb: [] }); sl.saveProjects();
      await sl.kbAdd(sl.projects.find(p => p.id === 'p-canary'), [new File([`${W}: the project file`], 'canary-file.txt', { type: 'text/plain' })]);
    }, W);
    await until('everything on the server and on B', async () => {
      await round(A); await round(B);
      const ids = (await probe.serverCopy(a)).chats.map(c => c.id);
      return ['canary-chat-1', 'canary-gone-early', 'canary-gone-late', attached].every(id => ids.includes(id))
        && (await B.sl(() => window.__sl.app.chats.length)) >= 4;
    }, 60000);
    // An aside of a chat and one of the settings, as the merge makes them: A, offline, renames the chat and changes its
    // name to what holds the word; B changes both first; A comes back, and its values go aside.
    if (ASIDES) {
      await A.page.route(SYNC_ROUTES, r => r.abort());
      try {
        await A.sl(W => { const sl = window.__sl, c = sl.app.chats.find(x => x.id === 'canary-chat-1'); c.title = 'The title on A ' + W; c.updatedAt = Date.now(); sl.S.name = 'Ada ' + W; sl.saveChats(); sl.saveSettings(); }, W);
        await B.sl(() => { const sl = window.__sl, c = sl.app.chats.find(x => x.id === 'canary-chat-1'); c.title = 'The title on B'; c.updatedAt = Date.now(); sl.S.name = 'Ada'; sl.saveChats(); sl.saveSettings(); });
        await until('B\'s title and name on the server', async () => { await round(B); const c = await probe.chatOnServer(a, 'canary-chat-1'); return !!c && c.title === 'The title on B' && (await probe.settingsOnServer(a)).name === 'Ada'; });
      } finally { await A.page.unroute(SYNC_ROUTES); }
      await until('A\'s values kept aside', async () => {
        await round(A);
        return A.sl(W => { const sl = window.__sl, c = sl.app.chats.find(x => x.id === 'canary-chat-1'), w = x => JSON.stringify(x || []).includes(W);
          return c.title === 'The title on B' && w(c.asides) && sl.S.name === 'Ada' && w(sl.S.asides); }, W);
      });
      await until('the asides on the server', async () => { await round(A); const c = await probe.chatOnServer(a, 'canary-chat-1'); return JSON.stringify(c && c.asides || []).includes(W); });
    }
    // A chat deleted before encryption is on: the server keeps it readable in its trash, for now.
    await deleteChat(A, 'canary-gone-early');
    await until('the delete on the server', async () => { await push(A); return deletedOn(a, 'canary-gone-early'); });
    // An older page writes a chat: the server keeps it aside, as a proposal (today's server takes it as it is).
    assert.equal(await oldBatch(a, [chatOf('canary-old-1', 'Written on an older page', `${W}: written on an older page`)]), 200, 'the older page\'s upload before encryption is on');
    // The search finds the word where it is readable now: in this browser, in the server's records, its trash and the
    // proposals (on the server that has them).
    const before = [...await canaryInBrowser(A, 'A'), ...canaryOnDisk(a)];
    for (const [what, re] of [['the chats here', /^A localStorage .*\.chats\.v1$/], ['a chat on the server', /^server .*canary-chat-1/],
      ...(TRASH ? [['the settings here', /^A localStorage .*\.settings\.v1$/], ['the project file here', /^A IndexedDB /], ['the settings on the server', /^server .*settings\.json$/],
        ['the project file on the server', /^server .*kb/], ['the trash', /^server .*trash\/canary-gone-early/], ['the proposal', /^server .*legacy\//]] : [])])
      assert.ok(before.some(x => re.test(x)), `before encryption is on, the word is found in ${what}: ${before.join(', ')}`);
    await until('the older page\'s chat merged here and on the server, its proposal done', async () => {
      await round(A);
      const copy = await probe.serverCopy(a);
      return copy.chats.some(c => c.id === 'canary-old-1') && !copy.legacy && (await A.sl(() => window.__sl.app.chats.some(c => c.id === 'canary-old-1')));
    });
    await until('B has it', async () => { await round(B); return B.sl(() => window.__sl.app.chats.some(c => c.id === 'canary-old-1')); });

    // B goes offline before encryption goes on, and the word is written there too: a chat and a memory item.
    await B.page.route(SYNC_ROUTES, r => r.abort());
    await addChats(B, [chatOf('canary-on-b', 'Written on B while offline', `${W}: written on B while offline`)]);
    await B.sl(W => { const sl = window.__sl; sl.S.memory.items.push({ id: 'mem-canary-b', text: 'B remembers ' + W, at: Date.now() }); sl.saveSettings(); }, W);
    // From now on, every request of both devices that reaches the server is looked at.
    const watched = [canaryInRequests(A, a, 'A'), canaryInRequests(B, a, 'B')];
    // Encryption on, on A (the trash and the older page asked about first, and answered to go on).
    await encrypt(A);
    await goOn(A, async () => (await A.page.textContent('#toast')) === 'Encryption is on');
    const salt = await lockHere(A);
    await until('the lock on the server', async () => { await round(A); return (await lockOn(a)) === salt; });
    // B comes back and follows: it is asked for the passphrase and gives it.
    await B.page.unroute(SYNC_ROUTES);
    await onLockOf(B, a, PASS);
    await onLockOf(A, a, PASS);
    // A chat deleted under the lock: the server keeps it sealed in its trash.
    await deleteChat(A, 'canary-gone-late');
    await until('the delete under the lock on the server', async () => { await push(A); return deletedOn(a, 'canary-gone-late'); });
    // The passphrase changed on A; B follows again.
    await changeTo(A, PASS2);
    await goOn(A, async () => (await lockHere(A)) !== salt && !!(await lockHere(A)));
    await until('the new lock on the server', async () => { await round(A); return (await lockOn(a)) === (await lockHere(A)); });
    await onLockOf(B, a, PASS2);
    await onLockOf(A, a, PASS2);
    for (let i = 0; i < 3; i++) { await round(A); await round(B); await sleep(500); }
    await sleep(2000);                                         // the encrypted copies are written a moment after a change
    // Last, an older page uploads again: the server of Release 1 shuts it out (today's takes it as it is).
    const oldAfter = await oldBatch(a, [chatOf('canary-old-2', 'Written on an older page under the lock', `${W}: written on an older page under the lock`)]);
    for (const w of watched) w.stop();

    const found = [...await canaryInBrowser(A, 'A'), ...await canaryInBrowser(B, 'B'), ...watched.flatMap(w => w.seen), ...canaryOnDisk(a)];
    t.diagnostic(`before encryption was on, the word was in: ${before.join(', ')}`);
    t.diagnostic(`the older page's upload under the lock: ${oldAfter}; after: ${found.join(', ') || 'nowhere'}`);
    assert.deepEqual(found, [], 'the word is nowhere readable once encryption is on');
    // And it is all there, behind the passphrase: on A, in its encrypted copy, and on the server sealed.
    const onA = await A.sl(W => { const sl = window.__sl, S = sl.S, w = x => JSON.stringify(x).includes(W);
      return { chat: w(sl.app.chats.find(c => c.id === 'canary-chat-1')), attachment: w(sl.app.chats), key: w(S.keys), local: w(S.localKey), connector: w(S.connectors), memory: w(S.memory) }; }, W);
    assert.deepEqual(onA, { chat: true, attachment: true, key: true, local: true, connector: true, memory: true }, 'A holds what it held');
    assert.deepEqual(await A.sl(async W => {
      const kb = await import('/app/features/kb.js');
      const note = await kb.knowledgeNote({ id: 'c-canary', projectId: 'p-canary' }, [{ role: 'user', content: W }], () => ({}), () => {}, 'anthropic', new AbortController().signal);
      return note.includes(W);
    }, W), true, 'the project file reads with the passphrase');
    const copy = await probe.serverCopy(a);
    assert.ok(copy.chats.length >= 4 && copy.chats.every(c => c.data && c.data.enc), 'every chat on the server is sealed');
    if (TRASH) {
      assert.equal(oldAfter, 401, 'the older page is shut out once the lock changed');
      assert.equal(copy.legacy, 0, 'no proposal waits');
      const trash = files(a.dataDir).filter(f => path.basename(path.dirname(f)) === 'trash').map(f => path.basename(f));
      assert.ok(trash.some(n => n.startsWith('canary-gone-late@')) && !trash.some(n => n.startsWith('canary-gone-early@')), `the trash holds the chat deleted under the lock, and not the one before: ${trash.join(', ')}`);
      assert.ok(copy.chats.some(c => c.id === 'canary-on-b'), 'what B wrote while offline is on the server, sealed');
    }
    const real = l => l.filter(e => !/Failed to load resource/.test(e));
    assert.deepEqual(devices.map(d => real(d.errors)), devices.map(() => []), 'the pages logged no errors');
  } finally { for (const d of devices) await d.close().catch(() => {}); await a.stop(); }
});

test('the pages logged no errors', () => {
  const real = l => l.filter(e => !/Failed to load resource/.test(e));
  assert.deepEqual([real(ui.errors), real(B ? B.errors : []), real(C ? C.errors : [])], [[], [], []]);
});
