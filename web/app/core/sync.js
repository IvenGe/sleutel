// Sync with the Sleutel server: chats, projects and settings are kept the same on every device of this person.
// This module pulls and pushes; every other job of sync has a module of its own.

// The calls to the server are in server.js, who is signed in is in account.js, the sealing of what goes over the
// line in wire.js, the copy in this browser in local.js, and the rules that say which version wins in sync-merge.js.
import { emit } from './events.js';
import { ACCT, LS_SYNC, read } from './storage.js';
import { app } from './app.js';
import { S } from './settings.js';
import { api } from './server.js';
import { addressIn, forgetDevice, switchAccount } from './account.js';
import { open, wireChat, wireProjects, wireSettings, wrap } from './wire.js';
import { forgetKey } from './vault.js';
import { dropLocalCopy, leaveVault, writeChatsLocal, writeProjectsLocal, writeSettingsLocal } from './local.js';
import { addressesIn, emptySecrets, hasAddresses } from './secrets.js';
import { carriedBack, deleteApplies, deletedHere, hasPasswords, isChat, keysOfBoth, localChatWins, lockTag, mergePasswords, mergesOnKeep, projectsAfterPull,
  secretsOf, secretsToUse, settingsToTake, settingsVerdict, signature, syncable, syncedSettings, uploadBatches } from './sync-merge.js';

// The page sits behind Cloudflare Access. /api/me tells which e-mail address signed in; chats, projects and
// settings are then kept on the server per address, with this browser's storage as a cache for a fast start.
// With encryption on, everything sent is sealed with the passphrase key first: the server only ever sees ciphertext.

// What this browser remembers of the last sync: the server's clock at the last pull (since), the signatures of
// every chat (sig), of the settings (set) and of the projects (proj) as they last went up or came down, and the lock
// of the server's settings as this device last saw them come down or put them up (lockSeen: its tag, '' for none).
const meta = Object.assign({ since: 0, sig: {}, set: '', proj: '' }, read(LS_SYNC, {}));
// A page from before kept no lockSeen: the lock this device has stands in for it.
if (typeof meta.lockSeen !== 'string') meta.lockSeen = lockTag(S);
const saveMeta = () => { try { localStorage.setItem(LS_SYNC, JSON.stringify(meta)); } catch {} };
// on: this account syncs. busy: a pull or a push is under way, and again: another one was asked for meanwhile.
// pulled: a pull has succeeded since the page loaded. carry: the chats this device had before it joined an
// encrypted account, kept until it is unlocked. kept: the secrets it held when another device changed the lock, kept
// aside (out of the settings) until it is unlocked.
let on = false, state = ACCT ? 'starting' : 'local', timer = null, busy = false, again = false, lastOk = 0, pulled = false, carry = [], kept = null;
const toldTooBig = new Set();

const sigOf = c => signature(lockTag(S), c);
const setSig = () => signature(lockTag(S), syncedSettings(S));
const projSig = () => signature(lockTag(S), app.projects);
const paused = () => !!S.lock && !app.vaultKey;                          // locked: nothing can be read or sent
const streamingHere = id => app.streaming && app.streaming.chatId === id;   // the chat that is being answered right now is left alone

// Where sync stands now. The screen hears it (with the time of the last success) and shows it in its own words.
function setState(s) { state = s; emit('sync-state-changed', s, lastOk); }

async function init() {
  if (location.protocol === 'file:') { setState('local'); return; }
  let me;
  try { me = await api('GET', '/me'); }
  catch (e) { setState(ACCT ? (e.auth ? 'expired' : 'offline') : 'local'); if (ACCT && !e.auth) setTimeout(init, 20000); return; }
  const email = addressIn(me);
  if (!email) { setState('local'); return; }
  if (email !== ACCT) { switchAccount(email); return; }
  on = true; setState(paused() ? 'locked' : 'syncing');
  if (app.chats.some(c => c._slim)) meta.since = 0;          // fetch the full copies of chats this browser had to shorten
  await pull();
  keepInStep();
}
// From here on: pull every half minute while the page is looked at, and when it is looked at again or the network is
// back. Push when the page is put away.
function keepInStep() {
  setInterval(() => { if (document.visibilityState === 'visible') pull(); }, 30000);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') pull(); else push(); });
  window.addEventListener('online', () => pull());
}

// The saved passwords of this device (those S holds at this moment) and of the server's vault (opened) become one, in
// S, when either has any (sync-merge.js says how). Says whether the server's copy lacks something of the result
// (sendBack) and whether this device gained something (gained).
function mergeSaved(opened) {
  if (!hasPasswords(S) && !hasPasswords(opened)) return { sendBack: false, gained: false };
  const { passwords, sendBack, gained } = mergePasswords(S.passwords, opened.passwords, Date.now());
  S.passwords = passwords;
  return { sendBack, gained };
}
// The secrets but the saved passwords: those are merged (mergeSaved), never taken or put back whole, so that one that
// was put or deleted here while the server's vault was being opened is not undone.
const allButPasswords = ({ passwords, ...rest }) => rest;
// Takes the server's settings in place of this device's. S is changed, never replaced: every part of the app holds
// on to it. mix: the keys only this device has are kept. The saved passwords are merged, not taken, when the server's
// vault opened here. Says whether the server's copy lacks something of that merge, so that it has to go up again.
// The vault is opened before anything here changes, and nothing is taken (null) when the app was locked meanwhile, or
// when encryption was turned off or the passphrase changed here: Lock now seals the secrets as they are at the click, so
// they may not have been emptied by the readable settings yet, what the vault holds may not land in the locked app, and
// the server's lock may not undo the one set here. Only the key of the lock this device has can open the vault
// (mergesOnKeep says when): a relock has nothing to wait for.
async function takeSettings(theirs, mix) {
  const lock = S.lock, opened = theirs.vault && app.vaultKey && mergesOnKeep(theirs.lock, lock) ? await open({ enc: theirs.vault }) : null;
  if (paused() || S.lock !== lock) return null;
  const mine = secretsOf(S), { values, lockOff } = settingsToTake(S, theirs);
  let sendBack = false;
  if (lockOff) delete S.lock;
  Object.assign(S, values);
  if (S.lock) {
    Object.assign(S, allButPasswords(secretsToUse(opened, mine)));
    // A vault sealed by an older version, without the addresses, is sealed again with them by the push after this pull.
    if (opened) sendBack = mergeSaved(opened).sendBack || !hasAddresses(opened);
  }
  if (mix) S.keys = keysOfBoth(mine.keys, S.keys);
  if (!S.lock) delete S.passwords;                                     // they are only kept sealed: encryption is off
  // Encryption turned off elsewhere. The key goes, and is told along to what this browser keeps sealed with it apart from
  // the vault: the text of the project files (features/kb.js), which is kept readable again.
  if (!S.lock && app.vaultKey) { const key = app.vaultKey; leaveVault(); schedule(); emit('encryption-off-elsewhere', key); }
  writeSettingsLocal();
  return sendBack;
}
// The settings here were changed since the last sync: they stay, and go up over the server's with the push that
// follows. Before that, the saved passwords of the server's vault are merged into them when this device can open it,
// so that the push does not drop what another device added or deleted meanwhile. Says whether this device gained some.
// The lock is looked at again once the vault is open: encryption may have been turned off, or the app locked, meanwhile.
async function keepSettings(theirs) {
  const canMerge = () => !!theirs.vault && !!app.vaultKey && mergesOnKeep(theirs.lock, S.lock);
  if (!canMerge()) return false;
  const opened = await open({ enc: theirs.vault });
  return !!opened && canMerge() && mergeSaved(opened).gained;
}
function takeProjects(theirs) {
  const changedHere = projSig() !== meta.proj;
  app.projects = projectsAfterPull(app.projects, theirs, changedHere);
  if (!changedHere) meta.proj = projSig();
  writeProjectsLocal();
}
// The three below say whether anything changed here.
// sealed: the chat came sealed from the server.
function takeChat(theirs, sealed) {
  if (streamingHere(theirs.id)) return false;
  const i = app.chats.findIndex(c => c.id === theirs.id), mine = app.chats[i];
  if (localChatWins(mine, theirs, meta.sig[theirs.id], sigOf)) return false;   // newer edits here win
  theirs.messages.forEach(m => { delete m.pending; });
  if (mine) app.chats[i] = theirs; else app.chats.push(theirs);
  // A chat that comes readable while encryption is on (an older server wrote the answers of scheduled tasks that
  // way) is not marked as sent: the next push sends it sealed, in place of the readable copy on the server.
  if (S.lock && !sealed) delete meta.sig[theirs.id]; else meta.sig[theirs.id] = sigOf(theirs);
  return true;
}
function takeDelete(id) {
  const i = app.chats.findIndex(c => c.id === id);
  let gone = false;
  if (i >= 0 && deleteApplies(app.chats[i], meta.sig[id], sigOf)) {
    if (streamingHere(id)) app.streaming.controller.abort();
    app.chats.splice(i, 1); if (app.currentId === id) app.currentId = null; gone = true;
  }
  delete meta.sig[id];
  return gone;
}
function takeCarried() {
  if (!carry.length) return false;
  carriedBack(app.chats, carry).forEach(c => app.chats.push(c)); carry = [];
  return true;
}
// Encryption was turned on, or the passphrase changed, on another device. This device takes the new lock and forgets
// what it holds, which was not sealed with that passphrase: the key, and the chats and projects in memory and in this
// browser. They come back from the server once it is unlocked. first: this device had not synced yet; the chats it
// had are kept aside and merged after unlocking. Its secrets are kept aside too, so that the settings anyone at the
// locked device can read hold none, and come back once it is unlocked (takeKept); a second relock before that keeps
// what the first kept. What else this browser keeps hears it last, with the key it had ('relocked': features/kb.js).
async function relock(theirs, first) {
  if (first) carry = app.chats.filter(syncable);
  const key = app.vaultKey;
  await takeSettings(theirs, false);
  // A device that never synced has no addresses of its own: those the server sent stand in until the vault is opened,
  // and stay when it holds none (sealed by an older version), so that it does not send its own empty ones to every device.
  if (first) Object.assign(S, addressesIn(theirs));
  forgetKey(); app.chats = []; app.projects = []; app.currentId = null;
  const empty = emptySecrets(S);
  if (!kept) kept = Object.fromEntries(Object.keys(empty).map(k => [k, S[k]]));
  Object.assign(S, empty);
  dropLocalCopy();
  Object.assign(meta, { since: 0, sig: {}, set: '', proj: '', lockSeen: lockTag(theirs) }); saveMeta();
  emit('relocked', key);
}

// Unlocked after a relock: the secrets this device kept aside come back, under what was put here since. The settings
// of the server are then taken as on a first sync ('mix'): the keys only this device has stay, and the saved passwords
// of both are merged. They are written to this browser at once (sealed with the new key), also when that pull fails.
function takeKept() {
  if (!kept) return;
  const { keys, passwords, ...rest } = kept;
  kept = null;
  Object.assign(S, rest, { keys: keysOfBoth(keys, S.keys) });
  if (passwords) S.passwords = mergePasswords(passwords, S.passwords, Date.now()).passwords;
  writeSettingsLocal();
}

// The work of a pull: what changed on the server since the last one is fetched and taken in. Says whether sync can go
// on: not after a relock, when this device has to be unlocked with the new passphrase first, nor when the app was
// locked while the pull was under way.
async function takeNews() {
  takeKept();
  const r = await api('GET', '/sync?since=' + meta.since), first = !meta.since;
  // Locked while the answer was on its way: nothing sealed in it can be opened now. None of it is taken and since stays,
  // so that the pull that unlocking starts asks for all of it again.
  if (paused()) { setState('locked'); return false; }
  // changed: what this device holds (its settings, projects or chats) is no longer what it was. That is told
  // ('data-changed') once the pull is done; a relock, which empties the chats and projects here, tells it too.
  let changed = false;
  if (r.settings && r.settings.data) {
    const theirs = { ...r.settings.data }, moved = lockTag(theirs) !== meta.lockSeen, was = setSig();
    const verdict = settingsVerdict(theirs.lock, S.lock, was !== meta.set, first, moved);
    if (verdict === 'relock') {
      await relock(theirs, first);
      emit('data-changed'); setState('locked'); emit('passphrase-needed'); return false;
    }
    if (verdict === 'keep') {
      if (await keepSettings(theirs)) { writeSettingsLocal(); emit('settings-replaced'); }
    } else {
      // When the merged saved passwords hold something the server lacks, the settings are not marked as synced (as
      // for 'mix'), so that the push that ends this pull sends them. '' is no signature, so they go in every case,
      // also when they are the very settings this device sent last (its edit of an item is newer than the one another
      // device sent since): leaving the old signature would then mark them as sent, and the newer edit would stay here.
      const sendBack = await takeSettings(theirs, verdict === 'mix');
      // Locked while the vault was being opened: nothing was taken, and nothing is marked as taken.
      if (paused()) { setState('locked'); return false; }
      // null: the lock here changed meanwhile, and the settings here stay, to go up with the next push. Otherwise they
      // were taken, and the screen is drawn again in every case: the settings hold new objects now. Whether they came
      // back as this device had them (as its own do on the pull after its push) is told along: that is no news, and the
      // offer to undo a change in Settings stays.
      if (sendBack !== null) {
        const now = setSig();
        if (sendBack) meta.set = ''; else if (verdict !== 'mix') meta.set = now;
        emit('settings-replaced', now === was); changed = true;
      }
    }
    meta.lockSeen = lockTag(theirs);
  }
  if (r.projects && r.projects.data !== undefined) {
    const theirs = await open(r.projects.data);
    if (Array.isArray(theirs)) { takeProjects(theirs); changed = true; }
  }
  for (const rec of r.chats || []) { const theirs = await open(rec.data); if (isChat(theirs) && takeChat(theirs, !!(rec.data && rec.data.enc))) changed = true; }
  // Locked while the answer was being opened: what came after the lock could not be opened, and the chats here are put
  // away. The deletions are not taken against them and since stays: the pull after unlocking takes the whole answer in.
  if (paused()) { setState('locked'); return false; }
  const gone = (r.deleted || []).filter(id => takeDelete(id));
  if (gone.length) changed = true;
  if (takeCarried()) changed = true;
  meta.since = r.now; saveMeta();
  if (changed) { writeChatsLocal(); emit('data-changed'); }
  // The chats another device deleted are told as a delete made here is: their shared links, which the server took back
  // with them, leave the list of links (features/shares.js).
  if (gone.length) emit('chats-deleted', gone);
  lastOk = Date.now(); pulled = true; setState('ok');
  return true;
}
async function pull() {
  if (!on || paused()) { if (on) setState('locked'); return; }
  if (busy) { again = true; return; }
  busy = true;
  let news = 'none';                                                   // 'taken', 'locked' (also after a relock), or none when it failed
  try { news = await takeNews() ? 'taken' : 'locked'; } catch (e) { setState(e.auth ? 'expired' : 'offline'); }
  finally { busy = false; }
  if (news === 'locked') return;
  if (again) { again = false; pull(); return; }
  schedule(0, news === 'taken');
}
// The steps of push. Each sends what was changed here since the last sync, and once the server has it, remembers
// that it went up (and, for the settings, the lock the server has now).
async function sendSettings() {
  const ss = setSig(), tag = lockTag(S);
  if (ss !== meta.set) { await api('PUT', '/settings', { data: await wireSettings() }); meta.set = ss; meta.lockSeen = tag; saveMeta(); }
}
async function sendProjects() {
  const ps = projSig();
  if (ps !== meta.proj) { await api('PUT', '/projects', { data: await wireProjects() }); meta.proj = ps; saveMeta(); }
}
// The chats changed here, as they go over the line (put), and the signature of each by its id (sigs). The chat that is
// being answered right now goes with a later push.
async function changedChats() {
  const sigs = {}, put = [];
  for (const c of app.chats) {
    if (!syncable(c) || streamingHere(c.id)) continue;
    const s = sigOf(c); if (meta.sig[c.id] !== s) { put.push(await wireChat(c)); sigs[c.id] = s; }
  }
  return { put, sigs };
}
// The changed chats and the ids of the chats deleted here, in one request after the other (uploadBatches says what goes
// together). After each request, sync remembers what the server now has.
async function sendChats(put, sigs) {
  const send = async (p, d) => {
    await api('POST', '/batch', { put: p, del: d });
    p.forEach(c => { meta.sig[c.id] = sigs[c.id]; }); d.forEach(id => { delete meta.sig[id]; }); saveMeta();
  };
  for (const batch of uploadBatches(put, deletedHere(meta.sig, app.chats), { tooBig: tellTooBig })) await send(batch.put, batch.del);
}
// Once per device: the chats of scheduled tasks that this device took in readable before it knew better (takeChat)
// are sent again, sealed. An older server wrote them that way while encryption was on.
function resendTaskChatsSealed() {
  if (!S.lock || meta.sealedTasks) return;
  app.chats.forEach(c => { if (c.taskId || (c.messages || []).some(m => m && m.task)) delete meta.sig[c.id]; });
  meta.sealedTasks = 1; saveMeta();
}
// The settings go up whole, over the server's. So when they wait to go up, the news is taken in first, unless the pull
// this push ends did that just now (merged): the saved passwords another device added or deleted are merged into them
// (keep), and a lock that another device set or removed is taken instead of being undone (settingsVerdict).
async function push(merged = false) {
  if (!on || paused()) return;
  if (busy) { again = true; return; }
  clearTimeout(timer); busy = true;
  try {
    if (merged !== true && setSig() !== meta.set && !(await takeNews())) return;
    await sendSettings();
    await sendProjects();
    resendTaskChatsSealed();
    const { put, sigs } = await changedChats();
    await sendChats(put, sigs);
    lastOk = Date.now(); setState('ok');
  } catch (e) { setState(e.auth ? 'expired' : 'offline'); if (!e.auth) timer = setTimeout(push, 20000); }
  finally { busy = false; }
  if (again) { again = false; pull(); }
}
// A chat over 95 MB stays in this browser. That is said once per chat while the page is open.
function tellTooBig(c) {
  if (toldTooBig.has(c.id)) return;
  toldTooBig.add(c.id);
  emit('notice', 'One chat is larger than 95 MB with its files and stays only in this browser. Remove big attachments to sync it.');
}
// A push in ms (one that waits is replaced by it). merged: a pull has just taken the news in, so the push does not.
function schedule(ms = 1500, merged = false) { if (!on || paused()) return; clearTimeout(timer); timer = setTimeout(() => push(merged), ms); }
// Sleutel was unlocked (ui/lock.js): sync goes on. What else this browser keeps sealed hears it once the pull that this
// starts has ended (features/kb.js): it then follows the lock as the server has it, not one changed elsewhere meanwhile.
async function resume() { if (on) await pull(); emit('unlocked'); }
async function signOut() {
  if (on) { try { await push(); } catch {} }
  forgetDevice();
}

// What the rest of the app uses of sync. fresh: this account's settings have arrived from the server.
export const SYNC = { init, pull, push, schedule, resume, signOut, forgetDevice, on: () => on, state: () => state, account: () => ACCT,
  api, open, wrap, paused, fresh: () => pulled };
