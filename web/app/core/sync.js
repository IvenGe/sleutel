// Sync with the Sleutel server: chats, projects and settings are kept the same on every device of this person.
// This module pulls and pushes. The calls to the server are in server.js, who is signed in is in account.js, the
// sealing of what goes over the line in wire.js, the copy in this browser in local.js, and the rules that say
// which version wins in sync-merge.js.
import { emit } from './events.js';
import { ACCT, LS_SYNC, read } from './storage.js';
import { app } from './app.js';
import { S } from './settings.js';
import { api } from './server.js';
import { addressIn, forgetDevice, switchAccount } from './account.js';
import { open, wireChat, wireProjects, wireSettings, wrap } from './wire.js';
import { dropLocalCopy, leaveVault, writeChatsLocal, writeProjectsLocal, writeSettingsLocal } from './local.js';
import { carriedBack, deleteApplies, deletedHere, isChat, keysOfBoth, localChatWins, lockTag, secretsOf, secretsToUse, settingsToTake, settingsVerdict,
  signature, syncable, syncedSettings, unknownTo, uploadSteps } from './sync-merge.js';

// The page sits behind Cloudflare Access. /api/me tells which e-mail address signed in; chats, projects and
// settings are then kept on the server per address, with this browser's storage as a cache for a fast start.
// With encryption on, everything sent is sealed with the passphrase key first: the server only ever sees ciphertext.

// What this browser remembers of the last sync: the server's clock at the last pull (since), and the signatures of
// every chat (sig), of the settings (set) and of the projects (proj) as they last went up or came down.
const meta = Object.assign({ since: 0, sig: {}, set: '', proj: '' }, read(LS_SYNC, {}));
const saveMeta = () => { try { localStorage.setItem(LS_SYNC, JSON.stringify(meta)); } catch {} };
// on: this account syncs. busy: a pull or a push is under way, and again: another one was asked for meanwhile.
// pulled: a pull has succeeded since the page loaded. carry: the chats this device had before it joined an
// encrypted account, kept until it is unlocked.
let on = false, state = ACCT ? 'starting' : 'local', timer = null, busy = false, again = false, lastOk = 0, pulled = false, carry = [];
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

// Takes the server's settings in place of this device's. S is changed, never replaced: every part of the app holds
// on to it. mix: the keys only this device has are kept.
async function takeSettings(theirs, mix) {
  const mine = secretsOf(S), { values, vault, lockOff } = settingsToTake(S, theirs);
  if (lockOff) delete S.lock;
  Object.assign(S, values);
  if (S.lock) { const opened = vault && app.vaultKey ? await open({ enc: vault }) : null; Object.assign(S, secretsToUse(opened, mine)); }
  if (mix) S.keys = keysOfBoth(mine.keys, S.keys);
  if (!S.lock && app.vaultKey) { leaveVault(); schedule(); }          // encryption turned off elsewhere
  writeSettingsLocal();
}
function takeProjects(theirs) {
  // Changed here since the last sync: the list here only gains what it does not know. Otherwise the server's replaces it.
  if (projSig() !== meta.proj) { const isNew = unknownTo(app.projects); theirs.forEach(p => { if (isNew(p)) app.projects.push(p); }); }
  else { app.projects = theirs; meta.proj = projSig(); }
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

async function pull() {
  if (!on || paused()) { if (on) setState('locked'); return; }
  if (busy) { again = true; return; }
  busy = true;
  try {
    const r = await api('GET', '/sync?since=' + meta.since), first = !meta.since;
    let changed = false;
    if (r.settings && r.settings.data) {
      const theirs = { ...r.settings.data }, verdict = settingsVerdict(theirs.lock, S.lock, setSig() !== meta.set, first);
      if (verdict === 'relock') {
        // Encryption was turned on, or the passphrase changed, on another device: unlock with that passphrase here.
        if (first) carry = app.chats.filter(syncable);   // chats this device had before joining, merged after unlocking
        await takeSettings(theirs, false);
        dropLocalCopy();
        Object.assign(meta, { since: 0, sig: {}, set: '', proj: '' }); saveMeta();
        busy = false; emit('chats-changed'); setState('locked'); emit('passphrase-needed'); return;
      }
      if (verdict !== 'keep') {
        await takeSettings(theirs, verdict === 'mix');
        if (verdict !== 'mix') meta.set = setSig();
        emit('settings-replaced'); changed = true;
      }
    }
    if (r.projects && r.projects.data !== undefined) {
      const theirs = await open(r.projects.data);
      if (Array.isArray(theirs)) { takeProjects(theirs); changed = true; }
    }
    for (const rec of r.chats || []) { const theirs = await open(rec.data); if (isChat(theirs) && takeChat(theirs, !!(rec.data && rec.data.enc))) changed = true; }
    for (const id of r.deleted || []) if (takeDelete(id)) changed = true;
    if (takeCarried()) changed = true;
    meta.since = r.now; saveMeta();
    if (changed) { writeChatsLocal(); emit('chats-changed'); }
    lastOk = Date.now(); pulled = true; setState('ok');
  } catch (e) { setState(e.auth ? 'expired' : 'offline'); }
  finally { busy = false; }
  if (again) { again = false; pull(); return; }
  schedule(0);
}
async function push() {
  if (!on || paused()) return;
  if (busy) { again = true; return; }
  clearTimeout(timer); busy = true;
  try {
    const ss = setSig();
    if (ss !== meta.set) { await api('PUT', '/settings', { data: await wireSettings() }); meta.set = ss; saveMeta(); }
    const ps = projSig();
    if (ps !== meta.proj) { await api('PUT', '/projects', { data: await wireProjects() }); meta.proj = ps; saveMeta(); }
    // Once per device: the chats of scheduled tasks that this device took in readable before it knew better (above)
    // are sent again, sealed. An older server wrote them that way while encryption was on.
    if (S.lock && !meta.sealedTasks) { app.chats.forEach(c => { if (c.taskId || (c.messages || []).some(m => m && m.task)) delete meta.sig[c.id]; }); meta.sealedTasks = 1; saveMeta(); }
    const sigs = {}, put = [];
    for (const c of app.chats) {
      if (!syncable(c) || streamingHere(c.id)) continue;
      const s = sigOf(c); if (meta.sig[c.id] !== s) { put.push(await wireChat(c)); sigs[c.id] = s; }
    }
    const send = async (p, d) => {
      await api('POST', '/batch', { put: p, del: d });
      p.forEach(c => { meta.sig[c.id] = sigs[c.id]; }); d.forEach(id => { delete meta.sig[id]; }); saveMeta();
    };
    for (const step of uploadSteps(put, deletedHere(meta.sig, app.chats))) {
      if (!step.tooBig) { await send(step.put, step.del); continue; }
      if (toldTooBig.has(step.tooBig.id)) continue;
      toldTooBig.add(step.tooBig.id);
      emit('notice', 'One chat is larger than 95 MB with its files and stays only in this browser. Remove big attachments to sync it.');
    }
    lastOk = Date.now(); setState('ok');
  } catch (e) { setState(e.auth ? 'expired' : 'offline'); if (!e.auth) timer = setTimeout(push, 20000); }
  finally { busy = false; }
  if (again) { again = false; pull(); }
}
function schedule(ms = 1500) { if (!on || paused()) return; clearTimeout(timer); timer = setTimeout(push, ms); }
function resume() { if (on) pull(); }
async function signOut() {
  if (on) { try { await push(); } catch {} }
  forgetDevice();
}

// What the rest of the app uses of sync. fresh: this account's settings have arrived from the server.
export const SYNC = { init, pull, push, schedule, resume, signOut, forgetDevice, on: () => on, state: () => state, account: () => ACCT,
  api, open, wrap, paused, fresh: () => pulled };
