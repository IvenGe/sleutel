// Today's page (P0) as solid ships it, bae6b0b, as a Node client: the sync decisions of the page that a browser runs
// once it loaded the page of this server, so that the API tests can talk to the server the way that page does. It sits
// next to test/helpers/p0-model.mjs, the page of ed2a796 (the base of the sync package), which stands for main's page
// (4993912) as well: a tab opened before solid was deployed keeps running that one. Both are pages the server of
// Release 1 has to live with, and both stay as they are: the page part of SYNC (P1) replaces this one in the browsers,
// not in the tabs that are open.
//
// The source is web/app/core/sync.js, core/sync-merge.js, core/wire.js, core/seal.js, core/secrets.js, core/local.js,
// core/vault.js, core/save.js, core/account.js, core/server.js, core/storage.js, core/settings.js, core/chats.js,
// core/passwords.js, ui/lock.js and ui/syncstate.js at commit bae6b0b. Each block below names the file and the lines it
// copies. The code is copied, not imported, for the reason p0-model.mjs gives: the page's modules change in the steps
// that follow, while this page stays what it is in the browsers out there. Do not "fix" anything here: a bug of
// today's page is part of what the server has to live with. test/unit/p0-today.test.js runs the page's own modules of
// this checkout next to this copy, so that the two cannot drift apart unseen.
//
// What differs from the page of ed2a796 (p0-model.mjs), as far as the server can tell:
//   - seal() works in pieces (core/seal.js): a chat or a vault over about 125 KB is sealed and goes up; ed2a796 threw,
//     and its push failed as Offline, again every 20 seconds.
//   - The notes keep the lock the server had when this device last saw it (meta.lockSeen), and settingsVerdict knows
//     when it moved. Settings changed here no longer go up over a lock that another device turned on or off meanwhile:
//     ed2a796 kept them and sent them, so the account's lock went (lock-dropped-by-stale-device), or came back.
//   - A push of changed settings takes the news first (takeNews: a GET /sync before the PUT), so a lock set elsewhere
//     is taken (relock) instead of being undone. The settings, the projects and the chats of that push then stay here.
//   - A relock keeps the secrets of this device aside (kept) and takes them back once it is unlocked; it still drops
//     the chats and the projects of this device, and the changes not sent yet with them.
//   - With a lock, the vault also holds the names the privacy mask found, the saved passwords (merged item by item
//     with the server's vault on every pull) and the addresses the keys go to (core/secrets.js); the settings that can
//     be read keep the addresses.
//   - Events are named as the page names them now ('data-changed', not 'chats-changed'), and Lock now keeps the lists
//     of models.
// What stays as it was: no base on any upload, a delete inferred from the notes, the copy of the server taken over a
// change here when its updatedAt is newer, uploads in requests of 8 MB and nothing over 95 MB, 401 as "Your session
// ended" with no retry, any other failure as Offline with a retry of the push after 20 seconds.
//
// What the page does on its own with timers (a push 1.5 s after a change, a pull every 30 s, a retry after 20 s) is
// written down instead of done: schedule() sets `due`, and flush() runs it. A test thus decides when each request goes:
//
//   const dev = new P0Device({ url: api.url, account: EMAIL });   // a page with the data of this account
//   await dev.init();                                               // GET /api/me, then the first pull
//   dev.addChat(chatOf('chat-1')); await dev.flush();               // the person writes; the push that the change scheduled
//   dev.shown();                                                    // what Settings › Account says of sync
//   const again = dev.reload();                                     // the tab is closed and opened: what localStorage kept
import { Store, QUOTA, chatOf } from './p0-model.mjs';

export const SOURCE = 'bae6b0b:web/app/core/sync.js';
// The browser storage with its quota and a chat as the page writes it are those of p0-model.mjs: they are no code of
// the page, and the same storage can be handed to either model.
export { Store, QUOTA, chatOf };

/* ---------------- core/seal.js, lines 6 to 13: b64 in pieces of 32,768 bytes ---------------- */
export const b64 = u => { const a = new Uint8Array(u); let s = ''; for (let i = 0; i < a.length; i += 32768) s += String.fromCharCode.apply(null, a.subarray(i, i + 32768)); return btoa(s); };
export const unb64 = t => Uint8Array.from(atob(t), c => c.charCodeAt(0));
export async function deriveKey(pass, salt) {
  const raw = await crypto.subtle.importKey('raw', new TextEncoder().encode(pass), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey({ name: 'PBKDF2', salt: unb64(salt), iterations: 310000, hash: 'SHA-256' }, raw, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}
export async function seal(obj, key) { const iv = crypto.getRandomValues(new Uint8Array(12)); const data = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, new TextEncoder().encode(JSON.stringify(obj))); return { iv: b64(iv), data: b64(data) }; }
export async function unseal(blob, key) { const data = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(blob.iv) }, key, unb64(blob.data)); return JSON.parse(new TextDecoder().decode(data)); }

/* ---------------- core/secrets.js, lines 21 to 50 ---------------- */
export const addressesIn = s => ({ ...('localUrl' in s ? { localUrl: s.localUrl } : {}), ...('services' in s ? { services: s.services } : {}) });
const addressesFrom = vault => ({ ...(typeof vault.localUrl === 'string' ? { localUrl: vault.localUrl } : {}),
  ...(Array.isArray(vault.services) ? { services: vault.services } : {}) });
export const hasAddresses = vault => Object.keys(addressesFrom(Object(vault))).length > 0;
export const secretsIn = s => ({ keys: s.keys, localKey: s.localKey, connectors: s.connectors, memory: s.memory,
  ...('maskSeen' in s ? { maskSeen: s.maskSeen } : {}), ...('passwords' in s ? { passwords: s.passwords } : {}), ...addressesIn(s) });
export const emptySecrets = s => ({ keys: {}, localKey: '', connectors: [], memory: { on: s.memory.on, items: [] },
  ...('maskSeen' in s ? { maskSeen: {} } : {}), ...('passwords' in s ? { passwords: { items: [], gone: [] } } : {}) });
export const secretsFrom = vault => ({ keys: vault.keys || {}, localKey: vault.localKey || '',
  connectors: Array.isArray(vault.connectors) ? vault.connectors : [], ...(vault.memory ? { memory: vault.memory } : {}),
  ...(isStore(vault.maskSeen) ? { maskSeen: vault.maskSeen } : {}),
  ...('passwords' in Object(vault) ? { passwords: tidyPasswords(vault.passwords) } : {}), ...addressesFrom(vault) });
const isStore = x => !!x && typeof x === 'object' && !Array.isArray(x);
export const withoutSecrets = s => ({ ...s, ...emptySecrets(s) });
const usable = list => Array.isArray(list) ? list.filter(x => !!x && typeof x === 'object' && typeof x.id === 'string' && x.id !== '') : [];
export const tidyPasswords = p => ({ items: usable(p && p.items), gone: usable(p && p.gone) });

/* ---------------- core/sync-merge.js, lines 12 to 168 ---------------- */
export const hash = s => { let h = 0x811c9dc5; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193); } return (h >>> 0).toString(36) + '.' + s.length; };
export const lockTag = settings => settings.lock ? settings.lock.salt : '';
export const signature = (tag, value) => hash(tag + JSON.stringify(value));
export const syncedSettings = ({ sideClosed, ...rest }) => { if (!rest.lock) delete rest.passwords; return rest; };
export function settingsVerdict(serverLock, localLock, dirty, first, moved = false) {
  if (dirty && !first && !moved) return 'keep';
  if (serverLock && JSON.stringify(serverLock) !== JSON.stringify(localLock || null)) return 'relock';
  return dirty ? 'mix' : 'take';
}
export function settingsToTake(local, server) {
  const { vault, ...values } = server;
  delete values.passwords;
  values.sideClosed = local.sideClosed;
  const memory = 'memory' in values ? values.memory : local.memory;
  if (!memory || !Array.isArray(memory.items)) values.memory = local.memory || { on: true, items: [] };
  return { values, vault, lockOff: !('lock' in server) };
}
export const secretsOf = settings => ({ ...secretsIn(settings), keys: { ...settings.keys } });
export const secretsToUse = (opened, mine) => opened ? { ...addressesIn(mine), ...secretsFrom(opened) } : mine;
export const keysOfBoth = (here, taken) => ({ ...here, ...taken });
export const hasPasswords = x => !!x && typeof x === 'object' && 'passwords' in x;
export const mergesOnKeep = (serverLock, localLock) => !!localLock && JSON.stringify(serverLock) === JSON.stringify(localLock);
const FORGET_AFTER = 90 * 24 * 60 * 60 * 1000;
const tidied = p => secretsFrom({ passwords: p }).passwords;
const timeOf = t => Number.isFinite(t) ? t : 0;
const contents = (p, forgotten) => JSON.stringify([p.items.map(x => JSON.stringify([x.id, timeOf(x.updatedAt)])).sort(),
  p.gone.filter(g => !forgotten.has(g.id)).map(g => JSON.stringify([g.id, timeOf(g.at)])).sort()]);
export function mergePasswords(mine, theirs, now) {
  const here = tidied(mine), there = tidied(theirs), items = new Map(), gone = new Map(), forgotten = new Set();
  for (const x of [...here.items, ...there.items]) { const y = items.get(x.id); if (!y || timeOf(x.updatedAt) > timeOf(y.updatedAt)) items.set(x.id, x); }
  for (const g of [...here.gone, ...there.gone]) { const h = gone.get(g.id); if (!h || timeOf(g.at) > timeOf(h.at)) gone.set(g.id, g); }
  for (const [id, g] of gone) {
    if (items.has(id)) { if (timeOf(items.get(id).updatedAt) <= timeOf(g.at)) items.delete(id); else { gone.delete(id); continue; } }
    if (now - timeOf(g.at) > FORGET_AFTER) { gone.delete(id); forgotten.add(id); }
  }
  const passwords = { items: [...items.values()], gone: [...gone.values()] }, after = contents(passwords, forgotten);
  return { passwords, sendBack: contents(there, forgotten) !== after, gained: contents(here, forgotten) !== after };
}
export const projectsAfterPull = (here, theirs, changedHere) => changedHere ? here.concat(theirs.filter(unknownTo(here))) : theirs;
export function unknownTo(projects) { const ids = new Set(projects.map(p => p.id)); return p => !ids.has(p.id); }
export const isChat = x => !!(x && x.id && Array.isArray(x.messages));
export const syncable = chat => !chat.private && !chat._slim;
export const localChatWins = (local, server, synced, sigOf) =>
  !!local && !local._slim && synced !== sigOf(local) && (local.updatedAt || 0) >= (server.updatedAt || 0);
export const deleteApplies = (local, synced, sigOf) => !synced || synced === sigOf(local);
export function deletedHere(sigs, chats) { const live = new Set(chats.map(c => c.id)); return Object.keys(sigs).filter(id => !live.has(id)); }
export function carriedBack(chats, carried) {
  const add = [];
  for (const c of carried) { const same = x => x.id === c.id; if (!chats.some(same) && !add.some(same)) add.push(c); }
  return add;
}
export const wireSize = c => JSON.stringify(c).length;
export function* uploadBatches(put, del, { tooBig, sizeOf = wireSize }) {
  let batch = [], size = 0;
  for (const c of put) {
    const n = sizeOf(c);
    if (n > 95e6) { tooBig(c); continue; }
    if (batch.length && size + n > 8e6) { yield { put: batch, del: [] }; batch = []; size = 0; }
    batch.push(c); size += n;
  }
  if (batch.length || del.length) yield { put: batch, del };
}

/* ---------------- ui/syncstate.js, lines 8 to 10: what Settings › Account says of sync ---------------- */
// encrypted: the page has a lock (S.lock) when it paints.
export function syncWords(s, lastOk, encrypted) {
  const t = lastOk ? new Date(lastOk).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '';
  return s === 'ok' ? `Synced${t ? ' at ' + t : ''}${encrypted ? ', encrypted' : ''}` : s === 'syncing' || s === 'starting' ? 'Syncing…' : s === 'locked' ? 'Locked. Unlock to sync.'
    : s === 'offline' ? 'Offline. Changes sync when the server can be reached.' : s === 'expired' ? 'Your session ended. Reload the page to sign in again.' : '';
}

/* ---------------- core/sync.js, line 78 ---------------- */
const allButPasswords = ({ passwords, ...rest }) => rest;

/* ---------------- core/storage.js, line 10 ---------------- */
const read = (store, k, d) => { try { const v = store.getItem(k); return v ? JSON.parse(v) : d; } catch { return d; } };

/* ---------------- core/settings.js, lines 7 and 10 to 30 ---------------- */
// The settings a new browser starts with: line 7 and what bringUpToDate adds. As in p0-model.mjs the skills are left
// empty (the page gives three examples), and the effort is not checked against the list of providers.js.
const INITIAL = () => ({ keys: {}, localUrl: '', localKey: '', effort: 'medium', effortOk: {}, provider: 'anthropic', name: '', theme: 'dark', system: '', maxTokens: 8192, autoTitle: true, fileHint: true, model: '', models: {}, sideClosed: false });
function bringUpToDate(S) {
  if (S.apiKey) { S.keys.anthropic = S.keys.anthropic || S.apiKey; }
  delete S.apiKey;
  if (Array.isArray(S.models)) S.models = { anthropic: S.models };
  if (S.lock) { S.keys = {}; S.localKey = ''; S.connectors = []; if ('passwords' in S) S.passwords = { items: [], gone: [] }; } else delete S.passwords;
  if (!Array.isArray(S.skills)) S.skills = [];
  if (!Array.isArray(S.connectors)) S.connectors = [];
  if (!S.saved || typeof S.saved !== 'object') S.saved = { local: 0, frontier: 0 };
  if (S.saveWeb === undefined) S.saveWeb = true;
  if (!S.tierModels || typeof S.tierModels !== 'object') S.tierModels = {};
  if (!S.memory || typeof S.memory !== 'object' || !Array.isArray(S.memory.items)) S.memory = { on: true, items: [] };
  if (!S.compare || typeof S.compare !== 'object') S.compare = { on: false, models: [] };
  if (S.readLinks === undefined) S.readLinks = true;
  return S;
}
export const DEFAULT_SETTINGS = () => bringUpToDate(INITIAL());

/* ---------------- core/vault.js, lines 21 to 25 ---------------- */
const ivIn = raw => { try { return String((raw && JSON.parse(raw).iv) || ''); } catch { return ''; } };
const FULL = 'Browser storage is full. Export and delete old chats to keep saving.';
/* ---------------- core/wire.js, line 19 ---------------- */
const MANY = 2000;
/* ---------------- ui/lock.js, line 216 ---------------- */
const NO_COPY = 'This device has no encrypted copy. Use Forget this device, then sign in and unlock to get your chats back.';
// ui/lock.js keyFor, lines 209 to 215: the passphrase as typed, and else without the spaces at its ends.
export async function keyFor(typed, lock) {
  for (const p of new Set([typed, typed.trim()])) {
    if (!p) continue;
    try { const key = await deriveKey(p, lock.salt); await unseal(lock.check, key); return key; } catch {}
  }
  return null;
}

/* ---------------- the page ---------------- */
export class P0Device {
  // url: the address of the API (without /api). account: the address this browser holds the data of ('' for a
  // browser that never signed in). store: its localStorage (a Store), or quota to start an empty one with that room.
  constructor({ url, name = 'P0 bae6b0b', account = '', store, quota = Infinity, fetch: f = globalThis.fetch, headers = {} } = {}) {
    Object.assign(this, { url, name, fetch: f, headers });
    this.store = store || new Store({}, quota);
    if (account && this.store.getItem('sleutel.account') == null) this.store.items['sleutel.account'] = account;
    // core/storage.js lines 5 to 7, core/vault.js line 13
    this.ACCT = (() => { try { return this.store.getItem('sleutel.account') || ''; } catch { return ''; } })();
    const LSK = n => this.ACCT ? `sleutel.u.${this.ACCT}.${n}` : `sleutel.${n}`;
    this.LS = { SET: LSK('settings.v1'), CHATS: LSK('chats.v1'), PROJ: LSK('projects.v1'), SYNC: LSK('sync.v1'), VAULT: LSK('vault.v1') };
    // core/settings.js lines 7 and 31
    this.S = bringUpToDate(Object.assign(INITIAL(), read(this.store, this.LS.SET, {})));
    // core/chats.js lines 10 to 14
    this.chats = this.S.lock ? [] : read(this.store, this.LS.CHATS, []);
    if (!Array.isArray(this.chats)) this.chats = [];
    this.chats.forEach(c => c.messages.forEach(m => { delete m.pending; }));
    this.projects = this.S.lock ? [] : read(this.store, this.LS.PROJ, []);
    if (!Array.isArray(this.projects)) this.projects = [];
    // core/sync.js lines 26 to 35
    this.meta = Object.assign({ since: 0, sig: {}, set: '', proj: '' }, read(this.store, this.LS.SYNC, {}));
    if (typeof this.meta.lockSeen !== 'string') this.meta.lockSeen = lockTag(this.S);
    this.on = false; this.state = this.ACCT ? 'starting' : 'local'; this.busy = false; this.again = false; this.lastOk = 0; this.pulled = false; this.carry = []; this.kept = null;
    this.toldTooBig = new Set();
    // core/vault.js lines 17 to 20, core/wire.js lines 19 and 20
    this.writing = Promise.resolve(); this.vaultAddresses = null; this.asked = 0; this.written = 0; this.mine = '';
    this.sealedWith = new WeakMap(); this.toldMany = false;
    // core/app.js
    this.vaultKey = null; this.currentId = null; this.streaming = null;
    // What the page shows and does on its own, for the tests to read.
    this.events = []; this.notices = []; this.toasts = []; this.log = []; this.due = null; this.background = []; this.reloaded = false; this.signedOut = false;
  }

  /* -- core/server.js lines 6 to 14: one call to the API -- */
  async api(method, path, body) {
    const text = body ? JSON.stringify(body) : undefined;
    let r;
    try { r = await this.fetch(this.url + '/api' + path, { method, redirect: 'manual', headers: { ...this.headers, ...(body ? { 'content-type': 'application/json', 'x-sleutel': '1' } : {}) }, body: text }); }
    catch (e) { this.log.push({ method, path, size: text ? text.length : 0, status: 0 }); throw e; }
    const answer = await r.text();
    this.log.push({ method, path, size: text ? text.length : 0, status: r.status, got: answer.length });
    // r.type === 'opaqueredirect': the page asks with redirect: 'manual', so a redirect of the sign-in page comes as one.
    if (r.status === 401 || (r.status >= 300 && r.status < 400)) throw Object.assign(new Error('signed out'), { auth: true });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    if (!(r.headers.get('content-type') || '').includes('application/json')) throw Object.assign(new Error('no api'), { noApi: true });
    return JSON.parse(answer);
  }

  /* -- core/events.js, ui/toast.js -- */
  emit(name, ...args) { this.events.push(name); if (name === 'notice') this.notices.push(args[0]); }
  toast(text) { this.toasts.push(text); }
  // core/sync.js line 44
  setState(s) { this.state = s; this.emit('sync-state-changed', s, this.lastOk); }
  // ui/syncstate.js: the words Settings › Account shows now.
  shown() { return syncWords(this.state, this.lastOk, !!this.S.lock); }

  /* -- core/wire.js lines 11 to 36 -- */
  async wrap(v) { return this.S.lock ? { enc: await seal(v, this.vaultKey) } : v; }
  async open(x) { if (x && x.enc) { if (!this.vaultKey) return null; try { return await unseal(x.enc, this.vaultKey); } catch { return null; } } return x; }
  async sealedSecrets() {
    const key = this.vaultKey, text = JSON.stringify(secretsIn(this.S));
    const sig = b64(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))), last = this.sealedWith.get(key);
    const blob = last && last.sig === sig ? last.blob : await seal(JSON.parse(text), key);
    this.sealedWith.set(key, { sig, blob });
    const n = this.S.passwords && Array.isArray(this.S.passwords.items) ? this.S.passwords.items.length : 0;
    if (n > MANY && !this.toldMany) { this.toldMany = true; this.emit('notice', 'You keep over 2,000 passwords. Syncing them takes longer; consider deleting old ones.'); }
    return blob;
  }
  async wireSettings() { const d = syncedSettings(this.S); return this.S.lock ? { ...withoutSecrets(d), vault: await this.sealedSecrets() } : d; }
  async wireChat(c) { return this.S.lock ? { id: c.id, updatedAt: c.updatedAt, enc: await seal(c, this.vaultKey) } : c; }
  wireProjects() { return this.wrap(this.projects); }

  /* -- core/vault.js lines 25 to 66 -- */
  vaultContents() { return { chats: this.chats.filter(c => !c.private), projects: this.projects, ...secretsIn(this.S) }; }
  writeVault() {
    this.writing = this.writing.then(async () => {
      const key = this.vaultKey, upTo = this.asked;
      if (!key) return;
      try {
        const sealed = JSON.stringify(await seal(this.vaultContents(), key));
        if (this.vaultKey === key) { this.store.setItem(this.LS.VAULT, sealed); this.mine = ivIn(sealed); this.written = Math.max(this.written, upTo); }
      } catch { this.emit('notice', FULL); }
    });
  }
  // The page waits 150 ms so that changes in a row are sealed once (and seals at once when the addresses changed); here
  // the write is queued at once, and idle() waits for it. What it seals is read when its turn comes, as in the page.
  saveVault() {
    if (!this.vaultKey) return;
    this.asked++;
    this.vaultAddresses = JSON.stringify(addressesIn(this.S)); this.writeVault();
  }
  vaultOpened(raw) { this.mine = ivIn(raw); }
  async lockVault() {
    const stored = () => { try { return this.store.getItem(this.LS.VAULT); } catch { return null; } };
    const key = this.vaultKey, newest = this.asked > this.written || (!!this.mine && ivIn(stored()) === this.mine), what = key && newest ? this.vaultContents() : null;
    this.forgetKey();
    if (!what) return;
    try { const sealed = JSON.stringify(await seal(what, key)); this.store.setItem(this.LS.VAULT, sealed); this.mine = ivIn(sealed); }
    catch { this.emit('notice', FULL); }
  }
  // A write that waits finds no key when its turn comes, as the page's timer is cleared.
  forgetKey() { this.vaultKey = null; this.vaultAddresses = null; this.written = this.asked; }
  removeVault() { try { this.store.removeItem(this.LS.VAULT); } catch {} this.mine = ''; }

  /* -- core/local.js lines 11 to 37 -- */
  writeSettingsLocal() {
    let open = this.S;
    if (!this.S.lock && 'passwords' in this.S) { open = { ...this.S }; delete open.passwords; }
    try { this.store.setItem(this.LS.SET, JSON.stringify(this.S.lock ? withoutSecrets(this.S) : open)); } catch { return false; }
    if (this.S.lock) this.saveVault();
    return true;
  }
  writeProjectsLocal() { if (this.S.lock) this.saveVault(); else { try { this.store.setItem(this.LS.PROJ, JSON.stringify(this.projects)); } catch {} } }
  writeChatsLocal() {
    if (this.S.lock) { this.saveVault(); return 'all'; }
    const keep = this.chats.filter(c => !c.private);
    try { this.store.setItem(this.LS.CHATS, JSON.stringify(keep)); return 'all'; } catch {}
    const withoutFiles = c => ({ ...c, _slim: true, messages: c.messages.map(m => ({ ...m, content: m.content.map(b =>
      (b.type === 'image' || b.type === 'document') ? { type: 'text', text: `[Attachment "${b.fileName || 'file'}" was not kept in storage]`, fileName: b.fileName, dropped: true } : b) })) });
    const slim = keep.map(withoutFiles);
    try { this.store.setItem(this.LS.CHATS, JSON.stringify(slim)); return 'text'; } catch { return 'nothing'; }
  }
  leaveVault() { this.forgetKey(); this.removeVault(); this.writeChatsLocal(); this.writeProjectsLocal(); }
  dropLocalCopy() { try { this.store.removeItem(this.LS.CHATS); this.store.removeItem(this.LS.PROJ); } catch {} this.removeVault(); }
  // core/sync.js line 29
  saveMeta() { try { this.store.setItem(this.LS.SYNC, JSON.stringify(this.meta)); } catch {} }

  /* -- core/save.js lines 6 to 15: what a change by the person does -- */
  saveProjects() { this.writeProjectsLocal(); this.schedule(); }
  saveSettings() { const kept = this.writeSettingsLocal(); this.schedule(); return kept; }
  saveChats() {
    const kept = this.writeChatsLocal();
    if (kept === 'text' && !this.on) this.emit('notice', 'Browser storage is full. Attached files were not saved with the chat.');
    if (kept === 'nothing' && !this.on) this.emit('notice', 'Browser storage is full. Export and delete old chats to keep saving.');
    this.schedule();
    return kept;
  }

  /* -- core/account.js lines 28 to 47 -- */
  // The first sign-in adopts what the browser has; another address drops the previous one. The page then reloads:
  // here the device is marked, and reload() gives the page that comes up. (The text of project files, kept in
  // IndexedDB, is not modelled.)
  switchAccount(email) {
    const s = this.store;
    try {
      if (!this.ACCT) ['settings.v1', 'chats.v1', 'projects.v1', 'vault.v1'].forEach(n => {
        const v = s.getItem('sleutel.' + n);
        if (v != null && s.getItem(`sleutel.u.${email}.${n}`) == null) s.setItem(`sleutel.u.${email}.${n}`, v);
        s.removeItem('sleutel.' + n);
      });
      else Object.keys(s.items).filter(k => k.startsWith(`sleutel.u.${this.ACCT}.`)).forEach(k => s.removeItem(k));
      s.setItem('sleutel.account', email);
    } catch {}
    this.reloaded = true;
  }
  forgetDevice() {
    Object.keys(this.store.items).filter(k => k.startsWith(`sleutel.u.${this.ACCT}.`)).forEach(k => this.store.removeItem(k));
    this.store.removeItem('sleutel.account'); this.signedOut = true;
  }

  /* -- core/sync.js lines 37 to 41 -- */
  sigOf(c) { return signature(lockTag(this.S), c); }
  setSig() { return signature(lockTag(this.S), syncedSettings(this.S)); }
  projSig() { return signature(lockTag(this.S), this.projects); }
  paused() { return !!this.S.lock && !this.vaultKey; }
  streamingHere(id) { return this.streaming === id; }

  /* -- core/sync.js lines 46 to 57 (keepInStep, lines 61 to 65, is the test's: round() is its half-minute pull) -- */
  async init() {
    let me;
    try { me = await this.api('GET', '/me'); }
    catch (e) { this.setState(this.ACCT ? (e.auth ? 'expired' : 'offline') : 'local'); if (this.ACCT && !e.auth) this.due = { what: 'init', ms: 20000 }; return; }
    const email = String(me && me.email || '').toLowerCase();
    if (!email) { this.setState('local'); return; }
    if (email !== this.ACCT) { this.switchAccount(email); return; }
    this.on = true; this.setState(this.paused() ? 'locked' : 'syncing');
    if (this.chats.some(c => c._slim)) this.meta.since = 0;
    await this.pull();
  }

  /* -- core/sync.js lines 70 to 183 (allButPasswords, line 78, is above the class) -- */
  mergeSaved(opened) {
    if (!hasPasswords(this.S) && !hasPasswords(opened)) return { sendBack: false, gained: false };
    const { passwords, sendBack, gained } = mergePasswords(this.S.passwords, opened.passwords, Date.now());
    this.S.passwords = passwords;
    return { sendBack, gained };
  }
  async takeSettings(theirs, mix) {
    const S = this.S, lock = S.lock, opened = theirs.vault && this.vaultKey && mergesOnKeep(theirs.lock, lock) ? await this.open({ enc: theirs.vault }) : null;
    if (this.paused() || S.lock !== lock) return null;
    const mine = secretsOf(S), { values, lockOff } = settingsToTake(S, theirs);
    let sendBack = false;
    if (lockOff) delete S.lock;
    Object.assign(S, values);
    if (S.lock) {
      Object.assign(S, allButPasswords(secretsToUse(opened, mine)));
      if (opened) sendBack = this.mergeSaved(opened).sendBack || !hasAddresses(opened);
    }
    if (mix) S.keys = keysOfBoth(mine.keys, S.keys);
    if (!S.lock) delete S.passwords;
    if (!S.lock && this.vaultKey) { const key = this.vaultKey; this.leaveVault(); this.schedule(); this.emit('encryption-off-elsewhere', key); }
    this.writeSettingsLocal();
    return sendBack;
  }
  async keepSettings(theirs) {
    const canMerge = () => !!theirs.vault && !!this.vaultKey && mergesOnKeep(theirs.lock, this.S.lock);
    if (!canMerge()) return false;
    const opened = await this.open({ enc: theirs.vault });
    return !!opened && canMerge() && this.mergeSaved(opened).gained;
  }
  takeProjects(theirs) {
    const changedHere = this.projSig() !== this.meta.proj;
    this.projects = projectsAfterPull(this.projects, theirs, changedHere);
    if (!changedHere) this.meta.proj = this.projSig();
    this.writeProjectsLocal();
  }
  takeChat(theirs, sealed) {
    if (this.streamingHere(theirs.id)) return false;
    const i = this.chats.findIndex(c => c.id === theirs.id), mine = this.chats[i];
    if (localChatWins(mine, theirs, this.meta.sig[theirs.id], c => this.sigOf(c))) return false;
    theirs.messages.forEach(m => { delete m.pending; });
    if (mine) this.chats[i] = theirs; else this.chats.push(theirs);
    if (this.S.lock && !sealed) delete this.meta.sig[theirs.id]; else this.meta.sig[theirs.id] = this.sigOf(theirs);
    return true;
  }
  takeDelete(id) {
    const i = this.chats.findIndex(c => c.id === id);
    let gone = false;
    if (i >= 0 && deleteApplies(this.chats[i], this.meta.sig[id], c => this.sigOf(c))) {
      if (this.streamingHere(id)) { this.streaming = null; this.emit('reply-stopped', id); }
      this.chats.splice(i, 1); if (this.currentId === id) this.currentId = null; gone = true;
    }
    delete this.meta.sig[id];
    return gone;
  }
  takeCarried() {
    if (!this.carry.length) return false;
    carriedBack(this.chats, this.carry).forEach(c => this.chats.push(c)); this.carry = [];
    return true;
  }
  async relock(theirs, first) {
    if (first) this.carry = this.chats.filter(syncable);
    const key = this.vaultKey;
    await this.takeSettings(theirs, false);
    if (first) Object.assign(this.S, addressesIn(theirs));
    this.forgetKey(); this.chats = []; this.projects = []; this.currentId = null;
    const empty = emptySecrets(this.S);
    if (!this.kept) this.kept = Object.fromEntries(Object.keys(empty).map(k => [k, this.S[k]]));
    Object.assign(this.S, empty);
    this.dropLocalCopy();
    Object.assign(this.meta, { since: 0, sig: {}, set: '', proj: '', lockSeen: lockTag(theirs) }); this.saveMeta();
    this.emit('relocked', key);
  }
  takeKept() {
    if (!this.kept) return;
    const { keys, passwords, ...rest } = this.kept;
    this.kept = null;
    Object.assign(this.S, rest, { keys: keysOfBoth(keys, this.S.keys) });
    if (passwords) this.S.passwords = mergePasswords(passwords, this.S.passwords, Date.now()).passwords;
    this.writeSettingsLocal();
  }

  /* -- core/sync.js lines 188 to 255: the pull -- */
  async takeNews() {
    this.takeKept();
    const r = await this.api('GET', '/sync?since=' + this.meta.since), first = !this.meta.since;
    if (this.paused()) { this.setState('locked'); return false; }
    let changed = false;
    if (r.settings && r.settings.data) {
      const theirs = { ...r.settings.data }, moved = lockTag(theirs) !== this.meta.lockSeen, was = this.setSig();
      const verdict = settingsVerdict(theirs.lock, this.S.lock, was !== this.meta.set, first, moved);
      if (verdict === 'relock') {
        await this.relock(theirs, first);
        this.emit('data-changed'); this.setState('locked'); this.emit('passphrase-needed'); return false;
      }
      if (verdict === 'keep') {
        if (await this.keepSettings(theirs)) { this.writeSettingsLocal(); this.emit('settings-replaced'); }
      } else {
        const sendBack = await this.takeSettings(theirs, verdict === 'mix');
        if (this.paused()) { this.setState('locked'); return false; }
        if (sendBack !== null) {
          const now = this.setSig();
          if (sendBack) this.meta.set = ''; else if (verdict !== 'mix') this.meta.set = now;
          this.emit('settings-replaced', now === was); changed = true;
        }
      }
      this.meta.lockSeen = lockTag(theirs);
    }
    if (r.projects && r.projects.data !== undefined) {
      const theirs = await this.open(r.projects.data);
      if (Array.isArray(theirs)) { this.takeProjects(theirs); changed = true; }
    }
    for (const rec of r.chats || []) { const theirs = await this.open(rec.data); if (isChat(theirs) && this.takeChat(theirs, !!(rec.data && rec.data.enc))) changed = true; }
    if (this.paused()) { this.setState('locked'); return false; }
    const gone = (r.deleted || []).filter(id => this.takeDelete(id));
    if (gone.length) changed = true;
    if (this.takeCarried()) changed = true;
    this.meta.since = r.now; this.saveMeta();
    if (changed) { this.writeChatsLocal(); this.emit('data-changed'); }
    if (gone.length) this.emit('chats-deleted', gone);
    this.lastOk = Date.now(); this.pulled = true; this.setState('ok');
    return true;
  }
  async pull() {
    if (!this.on || this.paused()) { if (this.on) this.setState('locked'); return; }
    if (this.busy) { this.again = true; return; }
    this.busy = true;
    let news = 'none';
    try { news = await this.takeNews() ? 'taken' : 'locked'; } catch (e) { this.setState(e.auth ? 'expired' : 'offline'); }
    finally { this.busy = false; }
    if (news === 'locked') return;
    if (this.again) { this.again = false; this.later(this.pull()); return; }
    this.schedule(0, news === 'taken');
  }

  /* -- core/sync.js lines 258 to 318: the push -- */
  async sendSettings() {
    const ss = this.setSig(), tag = lockTag(this.S);
    if (ss !== this.meta.set) { await this.api('PUT', '/settings', { data: await this.wireSettings() }); this.meta.set = ss; this.meta.lockSeen = tag; this.saveMeta(); }
  }
  async sendProjects() {
    const ps = this.projSig();
    if (ps !== this.meta.proj) { await this.api('PUT', '/projects', { data: await this.wireProjects() }); this.meta.proj = ps; this.saveMeta(); }
  }
  async changedChats() {
    const sigs = {}, put = [];
    for (const c of this.chats) {
      if (!syncable(c) || this.streamingHere(c.id)) continue;
      const s = this.sigOf(c); if (this.meta.sig[c.id] !== s) { put.push(await this.wireChat(c)); sigs[c.id] = s; }
    }
    return { put, sigs };
  }
  async sendChats(put, sigs) {
    const send = async (p, d) => {
      await this.api('POST', '/batch', { put: p, del: d });
      p.forEach(c => { this.meta.sig[c.id] = sigs[c.id]; }); d.forEach(id => { delete this.meta.sig[id]; }); this.saveMeta();
    };
    for (const batch of uploadBatches(put, deletedHere(this.meta.sig, this.chats), { tooBig: c => this.tellTooBig(c) })) await send(batch.put, batch.del);
  }
  resendTaskChatsSealed() {
    if (!this.S.lock || this.meta.sealedTasks) return;
    this.chats.forEach(c => { if (c.taskId || (c.messages || []).some(m => m && m.task)) delete this.meta.sig[c.id]; });
    this.meta.sealedTasks = 1; this.saveMeta();
  }
  // merged: the pull this push ends took the news just now (schedule(0, true)); any other push of changed settings
  // takes it first. Settings first, then the projects, then the chats: a failure stops the rest.
  async push(merged = false) {
    if (!this.on || this.paused()) return;
    if (this.busy) { this.again = true; return; }
    this.due = null; this.busy = true;
    try {
      if (merged !== true && this.setSig() !== this.meta.set && !(await this.takeNews())) return;
      await this.sendSettings();
      await this.sendProjects();
      this.resendTaskChatsSealed();
      const { put, sigs } = await this.changedChats();
      await this.sendChats(put, sigs);
      this.lastOk = Date.now(); this.setState('ok');
    } catch (e) { this.setState(e.auth ? 'expired' : 'offline'); if (!e.auth) this.due = { what: 'push', ms: 20000, merged: false }; this.error = e; }
    finally { this.busy = false; }
    if (this.again) { this.again = false; this.later(this.pull()); }
  }
  tellTooBig(c) {
    if (this.toldTooBig.has(c.id)) return;
    this.toldTooBig.add(c.id);
    this.emit('notice', 'One chat is larger than 95 MB with its files and stays only in this browser. Remove big attachments to sync it.');
  }
  schedule(ms = 1500, merged = false) { if (!this.on || this.paused()) return; this.due = { what: 'push', ms, merged }; }
  async resume() { if (this.on) await this.pull(); this.emit('unlocked'); }
  async signOut() {
    if (this.on) { try { await this.push(); } catch {} }
    this.forgetDevice();
  }

  /* -- the timers, run by the test -- */
  later(p) { this.background.push(p); }
  // Waits for what the page started by itself (a pull asked for while another request was under way) and for the
  // writes of the vault.
  async idle() { while (this.background.length) await this.background.shift(); await this.writing; }
  // Runs what a timer would run now: the push that a change or a pull scheduled, or the retry after a failure.
  async flush() {
    await this.idle();
    const d = this.due; this.due = null;
    if (d && d.what === 'push') await this.push(d.merged);
    if (d && d.what === 'init') await this.init();
    await this.idle();
  }
  // A pull, and the push it schedules: what one turn of today's page sends.
  async round() { await this.pull(); await this.flush(); }

  /* -- what the person does (the modules of the page that change a chat, then saveChats) -- */
  chat(id) { return this.chats.find(c => c.id === id); }
  addChat(c) { this.chats.unshift(c); return this.saveChats(); }
  edit(id, fn, now = Date.now()) { const c = this.chat(id); fn(c); c.updatedAt = Math.max(now, (c.updatedAt || 0) + 1); return this.saveChats(); }
  say(id, text, now) { return this.edit(id, c => { c.messages.push({ role: c.messages.length % 2 ? 'assistant' : 'user', content: [{ type: 'text', text }] }); }, now); }
  // ui/chat-menu.js deleteChat: the chat leaves the list; the push infers the delete from meta.sig.
  remove(id) { this.chats = this.chats.filter(c => c.id !== id); if (this.currentId === id) this.currentId = null; return this.saveChats(); }
  changeSettings(fn) { fn(this.S); this.saveSettings(); }
  changeProjects(fn) { fn(this.projects); this.saveProjects(); }

  /* -- ui/lock.js -- */
  // 'off', 'on' (and unlocked) or 'locked' (line 28).
  lockState() { return !this.S.lock ? 'off' : this.vaultKey ? 'on' : 'locked'; }
  // enableLock, lines 106 to 148: key, lock and vault first; the vault written and read back; only then the key and the
  // lock taken, the settings saved (the next push sends the lock) and the readable copies removed. Says whether
  // encryption is on now; a step that fails changes nothing and toasts why. salt: for a test that needs a known one.
  async lockOn(pass, salt = b64(crypto.getRandomValues(new Uint8Array(16)))) {
    const was = this.lockState(), change = was === 'on';
    if (was === 'locked') return false;
    const failed = e => { const full = !!e && e.name === 'QuotaExceededError', what = change ? 'the passphrase was not changed' : 'encryption was not turned on';
      this.toast(full ? `Browser storage is full, so ${what}. Export and delete old chats, then try again.` : change ? 'The passphrase could not be changed in this browser.' : 'Encryption could not be turned on in this browser.'); return false; };
    let before, key, lock, vault;
    try {
      before = this.S.lock;
      key = await deriveKey(pass, salt);
      lock = { salt, check: await seal({ ok: true }, key) };
      vault = JSON.stringify(await seal({ chats: this.chats.filter(c => !c.private), projects: this.projects, ...secretsIn(this.S) }, key));
    } catch (e) { return failed(e); }
    if (this.S.lock !== before || this.lockState() !== was) return false;
    const old = this.store.getItem(this.LS.VAULT);
    const putBack = () => { try { if (old === null) this.store.removeItem(this.LS.VAULT); else this.store.setItem(this.LS.VAULT, old); } catch {} };
    try {
      this.store.setItem(this.LS.VAULT, vault);
      if (this.store.getItem(this.LS.VAULT) !== vault) throw new Error('The vault was not kept.');
    } catch (e) { putBack(); return failed(e); }
    const oldKey = this.vaultKey;
    this.forgetKey(); this.vaultKey = key; this.S.lock = lock;
    if (!this.saveSettings()) {
      putBack(); this.forgetKey(); this.vaultKey = oldKey;
      if (before) this.S.lock = before; else delete this.S.lock;
      this.saveSettings(); return failed({ name: 'QuotaExceededError' });
    }
    this.vaultOpened(vault);
    this.store.removeItem(this.LS.CHATS); this.store.removeItem(this.LS.PROJ);
    this.toast('Encryption is on');
    return true;
  }
  // turnLockOff, lines 152 to 173, once the person said yes: the saved passwords go (core/passwords.js line 68
  // dropAllPasswords), then the lock and the key, the chats are written readable, and the settings saved.
  lockOff() {
    if (this.lockState() !== 'on') return false;
    delete this.S.passwords;
    delete this.S.lock; this.leaveVault();
    this.saveSettings(); this.toast('Encryption is off');
    return true;
  }
  // lockNow, lines 179 to 185: what the app holds is sealed into the vault when that is the newest there is, the key
  // goes, and the chats, the projects and the secrets are put away. The lists of models stay.
  async lockNow() {
    await this.lockVault();
    this.chats = []; this.projects = []; Object.assign(this.S, emptySecrets(this.S));
    this.currentId = null;
  }
  // The unlock dialog's button (showUnlock's go, lines 228 to 258). Throws with the dialog's words when the passphrase
  // does not open the lock, or when this device synced before and its encrypted copy is gone. Waits for the pull that
  // unlocking starts (the page does not wait for it).
  async unlock(pass) {
    await this.idle();
    const lock = this.S.lock, key = lock ? await keyFor(pass, lock) : null;
    const raw = this.store.getItem(this.LS.VAULT), v = JSON.parse(raw || 'null');
    const synced = this.on || !!this.ACCT;
    if (!key || this.S.lock !== lock) throw new Error('That passphrase does not unlock the vault.');
    if (!v && synced && read(this.store, this.LS.SYNC, {}).since > 0) throw new Error(NO_COPY);
    if (this.vaultKey) return;
    const data = v ? await unseal(v, key) : {};
    this.vaultKey = key; this.vaultOpened(raw);
    this.chats = Array.isArray(data.chats) ? data.chats : []; this.projects = Array.isArray(data.projects) ? data.projects : [];
    Object.assign(this.S, secretsFrom(data));
    this.chats.forEach(c => c.messages.forEach(m => { delete m.pending; }));
    await this.resume();
  }

  // The tab is closed and opened again: a new page on what localStorage kept. It still has to init().
  reload(more = {}) { return new P0Device({ url: this.url, name: this.name, store: this.store, fetch: this.fetch, headers: this.headers, ...more }); }
}
