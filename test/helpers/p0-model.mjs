// Today's page (P0) as a Node client: the sync decisions of the page as it is deployed today, so that the API tests
// can talk to the server the way that page does. P0 is what every browser runs until the page of Release 1 (P1)
// ships, and what a tab that was opened before the upgrade keeps running afterwards.
//
// The source is web/app/core/sync.js (lines 22 to 185), core/sync-merge.js, core/wire.js, core/seal.js,
// core/secrets.js, core/local.js, core/save.js and ui/lock.js at commit ed2a796, the base of the sync package. The
// code is copied, not imported: the page's own modules change in the steps that follow (sync-merge.js grows into
// sync-rules.js), while P0 stays what it is in the browsers out there. Do not "fix" anything here: a bug of today's
// page is part of what the server has to live with (the b64 of seal() that fails above about 125 KB, the deletes it
// infers when its store failed, the copy it puts over newer work, and so on).
//
// What the page does on its own with timers (a push 1.5 s after a change, a pull every 30 s, a retry after 20 s) is
// written down instead of done: schedule() sets `due`, and flush() runs the push that is due. A test thus decides
// when each request goes. Everything else is the page's code, line by line:
//
//   const dev = new P0Device({ url: api.url });     // a page that has nothing yet
//   await dev.init();                               // GET /api/me, then the first pull
//   dev.addChat(chat('chat-1')); await dev.flush(); // the person writes; the push that the change scheduled
//   const again = dev.reload();                     // the tab is closed and opened: what localStorage kept
//
// localStorage is modelled with a quota (in characters of keys and values, as Chrome counts it), so a store that
// is full behaves as it does in the browser: writeChatsLocal() falls back to the slim copy, then to nothing.
export const SOURCE = 'ed2a796:web/app/core/sync.js';

/* ---------------- core/seal.js (with today's b64: one call with every byte as an argument) ---------------- */
export const b64 = u => btoa(String.fromCharCode(...new Uint8Array(u))), unb64 = t => Uint8Array.from(atob(t), c => c.charCodeAt(0));
export async function deriveKey(pass, salt) {
  const raw = await crypto.subtle.importKey('raw', new TextEncoder().encode(pass), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey({ name: 'PBKDF2', salt: unb64(salt), iterations: 310000, hash: 'SHA-256' }, raw, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}
export async function seal(obj, key) { const iv = crypto.getRandomValues(new Uint8Array(12)); const data = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, new TextEncoder().encode(JSON.stringify(obj))); return { iv: b64(iv), data: b64(data) }; }
export async function unseal(blob, key) { const data = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(blob.iv) }, key, unb64(blob.data)); return JSON.parse(new TextDecoder().decode(data)); }

/* ---------------- core/secrets.js ---------------- */
const secretsIn = s => ({ keys: s.keys, localKey: s.localKey, connectors: s.connectors, memory: s.memory });
const withoutSecrets = s => ({ ...s, keys: {}, localKey: '', connectors: [], memory: { on: s.memory.on, items: [] } });

/* ---------------- core/sync-merge.js ---------------- */
export const hash = s => { let h = 0x811c9dc5; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193); } return (h >>> 0).toString(36) + '.' + s.length; };
export const lockTag = settings => settings.lock ? settings.lock.salt : '';
export const signature = (tag, value) => hash(tag + JSON.stringify(value));
export const syncedSettings = ({ sideClosed, ...rest }) => rest;
export function settingsVerdict(serverLock, localLock, dirty, first) {
  if (dirty && !first) return 'keep';
  if (serverLock && JSON.stringify(serverLock) !== JSON.stringify(localLock || null)) return 'relock';
  return dirty ? 'mix' : 'take';
}
export function settingsToTake(local, server) {
  const { vault, ...values } = server;
  values.sideClosed = local.sideClosed;
  const memory = 'memory' in values ? values.memory : local.memory;
  if (!memory || !Array.isArray(memory.items)) values.memory = local.memory || { on: true, items: [] };
  return { values, vault, lockOff: !('lock' in server) };
}
const secretsOf = settings => ({ keys: { ...settings.keys }, localKey: settings.localKey, connectors: settings.connectors, memory: settings.memory });
function secretsToUse(opened, mine) {
  if (!opened) return mine;
  const { keys, localKey, connectors, memory } = opened;
  return { keys: keys || {}, localKey: localKey || '', connectors: Array.isArray(connectors) ? connectors : [], ...(memory ? { memory } : {}) };
}
const keysOfBoth = (here, taken) => ({ ...here, ...taken });
function unknownTo(projects) { const ids = new Set(projects.map(p => p.id)); return p => !ids.has(p.id); }
export const isChat = x => !!(x && x.id && Array.isArray(x.messages));
export const syncable = chat => !chat.private && !chat._slim;
export const localChatWins = (local, server, synced, sigOf) =>
  !!local && !local._slim && synced !== sigOf(local) && (local.updatedAt || 0) >= (server.updatedAt || 0);
export const deleteApplies = (local, synced, sigOf) => !synced || synced === sigOf(local);
export function deletedHere(sigs, chats) { const live = new Set(chats.map(c => c.id)); return Object.keys(sigs).filter(id => !live.has(id)); }
function carriedBack(chats, carried) {
  const add = [];
  for (const c of carried) { const same = x => x.id === c.id; if (!chats.some(same) && !add.some(same)) add.push(c); }
  return add;
}
export const wireSize = c => JSON.stringify(c).length;
export function* uploadSteps(put, del, sizeOf = wireSize) {
  let batch = [], size = 0;
  for (const c of put) {
    const n = sizeOf(c);
    if (n > 95e6) { yield { tooBig: c }; continue; }
    if (batch.length && size + n > 8e6) { yield { put: batch, del: [] }; batch = []; size = 0; }
    batch.push(c); size += n;
  }
  if (batch.length || del.length) yield { put: batch, del };
}

/* ---------------- localStorage, with a quota ---------------- */
// Chrome gives a site about five million characters (keys and values counted together).
export const QUOTA = 5 * 1024 * 1024;
export class Store {
  constructor(items = {}, quota = Infinity) { this.items = { ...items }; this.quota = quota; this.refused = 0; }
  used(except) { let n = 0; for (const [k, v] of Object.entries(this.items)) if (k !== except) n += k.length + v.length; return n; }
  getItem(k) { return k in this.items ? this.items[k] : null; }
  setItem(k, v) {
    v = String(v);
    if (this.used(k) + k.length + v.length > this.quota) { this.refused++; throw Object.assign(new Error('The quota has been exceeded.'), { name: 'QuotaExceededError' }); }
    this.items[k] = v;
  }
  removeItem(k) { delete this.items[k]; }
  copy() { return new Store(this.items, this.quota); }
}
const read = (store, k, d) => { try { const v = store.getItem(k); return v == null ? d : JSON.parse(v); } catch { return d; } };

/* ---------------- the page ---------------- */
// The settings a new browser starts with (core/settings.js and what bringUpToDate adds; the skills are left empty).
export const DEFAULT_SETTINGS = () => ({ keys: {}, localUrl: '', localKey: '', effort: 'medium', effortOk: {}, provider: 'anthropic', name: '', theme: 'dark', system: '', maxTokens: 8192, autoTitle: true, fileHint: true, model: '', models: {}, sideClosed: false,
  skills: [], connectors: [], saved: { local: 0, frontier: 0 }, saveWeb: true, tierModels: {}, memory: { on: true, items: [] }, compare: { on: false, models: [] }, readLinks: true });

// A chat as the page writes it: a title, times and messages with content blocks.
export const chatOf = (id, texts = ['Hello', 'Hi there'], more = {}) => ({ id, title: 'Chat ' + id, pinned: false, createdAt: 1764000000000, updatedAt: 1764000000000,
  messages: texts.map((text, i) => ({ role: i % 2 ? 'assistant' : 'user', content: [{ type: 'text', text }], ...(i % 2 ? { model: 'claude-sonnet-5' } : {}) })), ...more });

export class P0Device {
  // url: the address of the API (without /api). account: the address this browser holds the data of ('' for a
  // browser that never signed in). store: its localStorage (a Store), or quota to start an empty one with that room.
  constructor({ url, name = 'P0', account = '', store, quota = Infinity, fetch: f = globalThis.fetch, headers = {} } = {}) {
    Object.assign(this, { url, name, fetch: f, headers });
    this.store = store || new Store({}, quota);
    if (account && this.store.getItem('sleutel.account') == null) this.store.items['sleutel.account'] = account;
    this.ACCT = this.store.getItem('sleutel.account') || '';
    const LSK = n => this.ACCT ? `sleutel.u.${this.ACCT}.${n}` : `sleutel.${n}`;
    this.LS = { SET: LSK('settings.v1'), CHATS: LSK('chats.v1'), PROJ: LSK('projects.v1'), SYNC: LSK('sync.v1'), VAULT: LSK('vault.v1') };
    // What the page reads when it loads (core/settings.js, core/app.js, core/sync.js line 22).
    this.S = Object.assign(DEFAULT_SETTINGS(), read(this.store, this.LS.SET, {}));
    if (this.S.lock) { this.S.keys = {}; this.S.localKey = ''; this.S.connectors = []; }
    this.chats = this.S.lock ? [] : read(this.store, this.LS.CHATS, []);
    this.projects = this.S.lock ? [] : read(this.store, this.LS.PROJ, []);
    this.meta = Object.assign({ since: 0, sig: {}, set: '', proj: '' }, read(this.store, this.LS.SYNC, {}));
    this.vaultKey = null; this.currentId = null; this.streaming = null;
    // What the page shows and does on its own, for the tests to read.
    this.on = false; this.state = this.ACCT ? 'starting' : 'local'; this.busy = false; this.again = false; this.lastOk = 0; this.pulled = false; this.carry = [];
    this.toldTooBig = new Set(); this.events = []; this.notices = []; this.log = []; this.due = null; this.background = []; this.reloaded = false; this.signedOut = false;
  }

  /* -- core/server.js: one call to the API -- */
  async api(method, path, body) {
    const text = body ? JSON.stringify(body) : undefined;
    let r;
    try { r = await this.fetch(this.url + '/api' + path, { method, redirect: 'manual', headers: { ...this.headers, ...(body ? { 'content-type': 'application/json', 'x-sleutel': '1' } : {}) }, body: text }); }
    catch (e) { this.log.push({ method, path, size: text ? text.length : 0, status: 0 }); throw e; }
    const answer = await r.text();
    this.log.push({ method, path, size: text ? text.length : 0, status: r.status, got: answer.length });
    if (r.status === 401 || (r.status >= 300 && r.status < 400)) throw Object.assign(new Error('signed out'), { auth: true });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    if (!(r.headers.get('content-type') || '').includes('application/json')) throw Object.assign(new Error('no api'), { noApi: true });
    return JSON.parse(answer);
  }

  /* -- core/events.js -- */
  emit(name, ...args) { this.events.push(name); if (name === 'notice') this.notices.push(args[0]); }
  setState(s) { this.state = s; this.emit('sync-state-changed', s, this.lastOk); }

  /* -- core/wire.js -- */
  async wrap(v) { return this.S.lock ? { enc: await seal(v, this.vaultKey) } : v; }
  async open(x) { if (x && x.enc) { if (!this.vaultKey) return null; try { return await unseal(x.enc, this.vaultKey); } catch { return null; } } return x; }
  async wireSettings() { const d = syncedSettings(this.S); return this.S.lock ? { ...withoutSecrets(d), vault: await seal(secretsIn(this.S), this.vaultKey) } : d; }
  async wireChat(c) { return this.S.lock ? { id: c.id, updatedAt: c.updatedAt, enc: await seal(c, this.vaultKey) } : c; }
  wireProjects() { return this.wrap(this.projects); }

  /* -- core/local.js, core/vault.js -- */
  saveVault() {
    if (!this.vaultKey) return;
    // The page waits 150 ms; here it is written at once, sealed as the page seals it.
    const key = this.vaultKey, data = { chats: this.chats.filter(c => !c.private), projects: this.projects, ...secretsIn(this.S) };
    this.vaultWrite = seal(data, key).then(v => { try { this.store.setItem(this.LS.VAULT, JSON.stringify(v)); } catch { this.emit('notice', 'Browser storage is full. Export and delete old chats to keep saving.'); } });
  }
  writeSettingsLocal() { try { this.store.setItem(this.LS.SET, JSON.stringify(this.S.lock ? withoutSecrets(this.S) : this.S)); if (this.S.lock) this.saveVault(); } catch {} }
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
  leaveVault() { this.vaultKey = null; this.store.removeItem(this.LS.VAULT); this.writeChatsLocal(); this.writeProjectsLocal(); }
  dropLocalCopy() {
    this.vaultKey = null; this.chats = []; this.projects = []; this.currentId = null;
    this.store.removeItem(this.LS.CHATS); this.store.removeItem(this.LS.PROJ); this.store.removeItem(this.LS.VAULT);
  }
  saveMeta() { try { this.store.setItem(this.LS.SYNC, JSON.stringify(this.meta)); } catch {} }

  /* -- core/save.js: what a change by the person does -- */
  saveProjects() { this.writeProjectsLocal(); this.schedule(); }
  saveSettings() { this.writeSettingsLocal(); this.schedule(); }
  saveChats() {
    const kept = this.writeChatsLocal();
    if (kept === 'text' && !this.on) this.emit('notice', 'Browser storage is full. Attached files were not saved with the chat.');
    if (kept === 'nothing' && !this.on) this.emit('notice', 'Browser storage is full. Export and delete old chats to keep saving.');
    this.schedule();
    return kept;
  }

  /* -- core/sync.js -- */
  sigOf(c) { return signature(lockTag(this.S), c); }
  setSig() { return signature(lockTag(this.S), syncedSettings(this.S)); }
  projSig() { return signature(lockTag(this.S), this.projects); }
  paused() { return !!this.S.lock && !this.vaultKey; }
  streamingHere(id) { return this.streaming === id; }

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
  // core/account.js: the first sign-in adopts what the browser has; another address drops the previous one. The page
  // then reloads: here the device is marked, and reload() gives the page that comes up.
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

  async takeSettings(theirs, mix) {
    const S = this.S, mine = secretsOf(S), { values, vault, lockOff } = settingsToTake(S, theirs);
    if (lockOff) delete S.lock;
    Object.assign(S, values);
    if (S.lock) { const opened = vault && this.vaultKey ? await this.open({ enc: vault }) : null; Object.assign(S, secretsToUse(opened, mine)); }
    if (mix) S.keys = keysOfBoth(mine.keys, S.keys);
    if (!S.lock && this.vaultKey) { this.leaveVault(); this.schedule(); }
    this.writeSettingsLocal();
  }
  takeProjects(theirs) {
    if (this.projSig() !== this.meta.proj) { const isNew = unknownTo(this.projects); theirs.forEach(p => { if (isNew(p)) this.projects.push(p); }); }
    else { this.projects = theirs; this.meta.proj = this.projSig(); }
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

  async pull() {
    if (!this.on || this.paused()) { if (this.on) this.setState('locked'); return; }
    if (this.busy) { this.again = true; return; }
    this.busy = true;
    try {
      const r = await this.api('GET', '/sync?since=' + this.meta.since), first = !this.meta.since;
      let changed = false;
      if (r.settings && r.settings.data) {
        const theirs = { ...r.settings.data }, verdict = settingsVerdict(theirs.lock, this.S.lock, this.setSig() !== this.meta.set, first);
        if (verdict === 'relock') {
          if (first) this.carry = this.chats.filter(syncable);
          await this.takeSettings(theirs, false);
          this.dropLocalCopy();
          Object.assign(this.meta, { since: 0, sig: {}, set: '', proj: '' }); this.saveMeta();
          this.busy = false; this.emit('chats-changed'); this.setState('locked'); this.emit('passphrase-needed'); return;
        }
        if (verdict !== 'keep') {
          await this.takeSettings(theirs, verdict === 'mix');
          if (verdict !== 'mix') this.meta.set = this.setSig();
          this.emit('settings-replaced'); changed = true;
        }
      }
      if (r.projects && r.projects.data !== undefined) {
        const theirs = await this.open(r.projects.data);
        if (Array.isArray(theirs)) { this.takeProjects(theirs); changed = true; }
      }
      for (const rec of r.chats || []) { const theirs = await this.open(rec.data); if (isChat(theirs) && this.takeChat(theirs, !!(rec.data && rec.data.enc))) changed = true; }
      for (const id of r.deleted || []) if (this.takeDelete(id)) changed = true;
      if (this.takeCarried()) changed = true;
      this.meta.since = r.now; this.saveMeta();
      if (changed) { this.writeChatsLocal(); this.emit('chats-changed'); }
      this.lastOk = Date.now(); this.pulled = true; this.setState('ok');
    } catch (e) { this.setState(e.auth ? 'expired' : 'offline'); }
    finally { this.busy = false; }
    if (this.again) { this.again = false; this.later(this.pull()); return; }
    this.schedule(0);
  }
  async push() {
    if (!this.on || this.paused()) return;
    if (this.busy) { this.again = true; return; }
    this.due = null; this.busy = true;
    try {
      const ss = this.setSig();
      if (ss !== this.meta.set) { await this.api('PUT', '/settings', { data: await this.wireSettings() }); this.meta.set = ss; this.saveMeta(); }
      const ps = this.projSig();
      if (ps !== this.meta.proj) { await this.api('PUT', '/projects', { data: await this.wireProjects() }); this.meta.proj = ps; this.saveMeta(); }
      if (this.S.lock && !this.meta.sealedTasks) { this.chats.forEach(c => { if (c.taskId || (c.messages || []).some(m => m && m.task)) delete this.meta.sig[c.id]; }); this.meta.sealedTasks = 1; this.saveMeta(); }
      const sigs = {}, put = [];
      for (const c of this.chats) {
        if (!syncable(c) || this.streamingHere(c.id)) continue;
        const s = this.sigOf(c); if (this.meta.sig[c.id] !== s) { put.push(await this.wireChat(c)); sigs[c.id] = s; }
      }
      const send = async (p, d) => {
        await this.api('POST', '/batch', { put: p, del: d });
        p.forEach(c => { this.meta.sig[c.id] = sigs[c.id]; }); d.forEach(id => { delete this.meta.sig[id]; }); this.saveMeta();
      };
      for (const step of uploadSteps(put, deletedHere(this.meta.sig, this.chats))) {
        if (!step.tooBig) { await send(step.put, step.del); continue; }
        if (this.toldTooBig.has(step.tooBig.id)) continue;
        this.toldTooBig.add(step.tooBig.id);
        this.emit('notice', 'One chat is larger than 95 MB with its files and stays only in this browser. Remove big attachments to sync it.');
      }
      this.lastOk = Date.now(); this.setState('ok');
    } catch (e) { this.setState(e.auth ? 'expired' : 'offline'); if (!e.auth) this.due = { what: 'push', ms: 20000 }; this.error = e; }
    finally { this.busy = false; }
    if (this.again) { this.again = false; this.later(this.pull()); }
  }
  schedule(ms = 1500) { if (!this.on || this.paused()) return; this.due = { what: 'push', ms }; }
  resume() { if (this.on) return this.pull(); }
  async signOut() {
    if (this.on) { try { await this.push(); } catch {} }
    this.forgetDevice();
  }

  /* -- the timers, run by the test -- */
  later(p) { this.background.push(p); }
  // Waits for the pulls the page started by itself (a pull asked for while another request was under way).
  async idle() { while (this.background.length) await this.background.shift(); if (this.vaultWrite) await this.vaultWrite; }
  // Runs what a timer would run now: the push that a change or a pull scheduled, or the retry after a failure.
  async flush() {
    await this.idle();
    const d = this.due; this.due = null;
    if (d && d.what === 'push') await this.push();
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
  async lockOn(pass) {
    const salt = b64(crypto.getRandomValues(new Uint8Array(16)));
    this.vaultKey = await deriveKey(pass, salt);
    this.S.lock = { salt, check: await seal({ ok: true }, this.vaultKey) };
    this.store.setItem(this.LS.VAULT, JSON.stringify(await seal({ chats: this.chats.filter(c => !c.private), projects: this.projects, keys: this.S.keys, localKey: this.S.localKey, connectors: this.S.connectors, memory: this.S.memory }, this.vaultKey)));
    this.store.removeItem(this.LS.CHATS); this.store.removeItem(this.LS.PROJ);
    this.saveSettings();
  }
  lockOff() {
    delete this.S.lock; this.vaultKey = null; this.store.removeItem(this.LS.VAULT);
    try { this.store.setItem(this.LS.CHATS, JSON.stringify(this.chats)); this.store.setItem(this.LS.PROJ, JSON.stringify(this.projects)); } catch {}
    this.saveSettings();
  }
  lockNow() {
    this.saveVault(); this.vaultKey = null; this.chats = []; this.projects = []; this.S.keys = {}; this.S.localKey = ''; this.S.connectors = []; this.S.models = {}; this.S.memory = { on: this.S.memory.on, items: [] }; this.currentId = null;
  }
  // The unlock dialog's button. Throws when the passphrase does not open the lock (the dialog says so).
  async unlock(pass) {
    await this.idle();
    const key = await deriveKey(pass, this.S.lock.salt); await unseal(this.S.lock.check, key);
    const v = read(this.store, this.LS.VAULT, null), data = v ? await unseal(v, key) : {};
    this.vaultKey = key; this.chats = Array.isArray(data.chats) ? data.chats : []; this.projects = Array.isArray(data.projects) ? data.projects : []; this.S.keys = data.keys || {}; this.S.localKey = data.localKey || ''; this.S.connectors = Array.isArray(data.connectors) ? data.connectors : []; if (data.memory) this.S.memory = data.memory;
    this.chats.forEach(c => c.messages.forEach(m => { delete m.pending; }));
    await this.resume();
  }

  // The tab is closed and opened again: a new page on what localStorage kept. It still has to init().
  reload(more = {}) { return new P0Device({ url: this.url, name: this.name, store: this.store, fetch: this.fetch, headers: this.headers, ...more }); }
}
