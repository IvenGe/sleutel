// Sync with the Sleutel server: chats, projects and settings are kept the same on every device of this person.
import { $ } from './dom.js';
import { ACCT, LS_CHATS, LS_PROJ, LS_SYNC, read } from './storage.js';
import { app } from './app.js';
import { S } from './settings.js';
import { LS_VAULT, saveVault, seal, unseal, vaultTimer } from './vault.js';
import { saveProjects, saveSettingsLocal, writeChatsLocal } from './save.js';
import { toast } from '../ui/toast.js';
import { applyTheme, paintUser } from '../ui/theme.js';
import { ensureModel } from '../chat/models.js';
import { renderAll } from '../ui/navigation.js';
import { showUnlock } from '../ui/lock.js';

// The page sits behind Cloudflare Access. /api/me tells which e-mail address signed in; chats, projects and
// settings are then kept on the server per address, with this browser's storage as a cache for a fast start.
// With encryption on, everything sent is sealed with the passphrase key first: the server only ever sees ciphertext.
export const SYNC = (() => {
  const meta = Object.assign({ since: 0, sig: {}, set: '', proj: '' }, read(LS_SYNC, {}));
  let on = false, state = ACCT ? 'starting' : 'local', timer = null, busy = false, again = false, lastOk = 0, pulled = false, carry = [];
  const tooBig = new Set();
  const saveMeta = () => { try { localStorage.setItem(LS_SYNC, JSON.stringify(meta)); } catch {} };
  const hash = s => { let h = 0x811c9dc5; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193); } return (h >>> 0).toString(36) + '.' + s.length; };
  const lockTag = () => S.lock ? S.lock.salt : '';                     // a new passphrase or lock state re-sends everything
  const plainSet = () => { const { sideClosed, ...rest } = S; return rest; };   // the sidebar state stays per device
  const sigOf = c => hash(lockTag() + JSON.stringify(c));
  const setSig = () => hash(lockTag() + JSON.stringify(plainSet()));
  const projSig = () => hash(lockTag() + JSON.stringify(app.projects));
  const paused = () => !!S.lock && !app.vaultKey;                          // locked: nothing can be read or sent
  const wireSettings = async () => { const d = plainSet(); return S.lock ? { ...d, keys: {}, localKey: '', connectors: [], memory: { on: S.memory.on, items: [] }, vault: await seal({ keys: S.keys, localKey: S.localKey, connectors: S.connectors, memory: S.memory }, app.vaultKey) } : d; };
  const wireChat = async c => S.lock ? { id: c.id, updatedAt: c.updatedAt, enc: await seal(c, app.vaultKey) } : c;
  const wireProjects = async () => S.lock ? { enc: await seal(app.projects, app.vaultKey) } : app.projects;
  const open = async x => { if (x && x.enc) { if (!app.vaultKey) return null; try { return await unseal(x.enc, app.vaultKey); } catch { return null; } } return x; };
  async function api(method, path, body) {
    const r = await fetch('/api' + path, { method, credentials: 'same-origin', redirect: 'manual', cache: 'no-store',
      headers: body ? { 'content-type': 'application/json', 'x-sleutel': '1' } : {}, body: body ? JSON.stringify(body) : undefined });
    if (r.type === 'opaqueredirect' || r.status === 401) throw Object.assign(new Error('signed out'), { auth: true });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    const ct = r.headers.get('content-type') || '';
    if (!ct.includes('application/json')) throw Object.assign(new Error('no api'), { noApi: true });
    return r.json();
  }
  function paint(s) {
    state = s;
    if (typeof paintUser === 'function') paintUser();
    const st = $('syncState'); if (!st) return;
    const t = lastOk ? new Date(lastOk).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '';
    st.textContent = s === 'ok' ? `Synced${t ? ' at ' + t : ''}${S.lock ? ', encrypted' : ''}` : s === 'syncing' || s === 'starting' ? 'Syncing…' : s === 'locked' ? 'Locked. Unlock to sync.'
      : s === 'offline' ? 'Offline. Changes sync when the server can be reached.' : s === 'expired' ? 'Your session ended. Reload the page to sign in again.' : '';
    st.className = 'sync-state' + (s === 'offline' || s === 'expired' ? ' bad' : '');
  }
  function forget(email) { try { Object.keys(localStorage).filter(k => k.startsWith(`sleutel.u.${email}.`)).forEach(k => localStorage.removeItem(k)); } catch {} }
  function switchAccount(email) {
    try {
      if (!ACCT) {
        // First sign-in in this browser: what is already here becomes this account's and is uploaded.
        ['settings.v1', 'chats.v1', 'projects.v1', 'vault.v1'].forEach(n => {
          const v = localStorage.getItem('sleutel.' + n);
          if (v != null && localStorage.getItem(`sleutel.u.${email}.${n}`) == null) localStorage.setItem(`sleutel.u.${email}.${n}`, v);
          localStorage.removeItem('sleutel.' + n);
        });
      } else forget(ACCT);   // someone else signed in: the previous account's copy is on the server, drop it here
      localStorage.setItem('sleutel.account', email);
    } catch {}
    location.reload();
  }
  async function init() {
    if (location.protocol === 'file:') { paint('local'); return; }
    let me;
    try { me = await api('GET', '/me'); }
    catch (e) { paint(ACCT ? (e.auth ? 'expired' : 'offline') : 'local'); if (ACCT && !e.auth) setTimeout(init, 20000); return; }
    const email = String(me && me.email || '').toLowerCase();
    if (!email) { paint('local'); return; }
    if (email !== ACCT) { switchAccount(email); return; }
    on = true; paint(paused() ? 'locked' : 'syncing');
    if (app.chats.some(c => c._slim)) meta.since = 0;          // fetch the full copies of chats this browser had to shorten
    await pull();
    setInterval(() => { if (document.visibilityState === 'visible') pull(); }, 30000);
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') pull(); else push(); });
    window.addEventListener('online', () => pull());
  }
  // Settings from the server replace this device's, except the sidebar state; with encryption the keys come from the sealed vault.
  async function applySettings(sv, mergeKeys) {
    const side = S.sideClosed, mine = { keys: { ...S.keys }, localKey: S.localKey, connectors: S.connectors, memory: S.memory };
    const vault = sv.vault; delete sv.vault;
    if (!('lock' in sv)) delete S.lock;                                // encryption turned off elsewhere
    Object.assign(S, sv); S.sideClosed = side; if (!S.memory || !Array.isArray(S.memory.items)) S.memory = mine.memory || { on: true, items: [] };
    if (S.lock) {
      const v = vault && app.vaultKey ? await open({ enc: vault }) : null;
      if (v) { S.keys = v.keys || {}; S.localKey = v.localKey || ''; S.connectors = Array.isArray(v.connectors) ? v.connectors : []; if (v.memory) S.memory = v.memory; }
      else Object.assign(S, mine);
    }
    if (mergeKeys) S.keys = { ...mine.keys, ...S.keys };                // keep keys only this device had
    if (!S.lock && app.vaultKey) { app.vaultKey = null; clearTimeout(vaultTimer); try { localStorage.removeItem(LS_VAULT); } catch {} writeChatsLocal(); saveProjects(); }   // encryption turned off elsewhere
    saveSettingsLocal();
  }
  async function pull() {
    if (!on || paused()) { if (on) paint('locked'); return; }
    if (busy) { again = true; return; }
    busy = true;
    try {
      const r = await api('GET', '/sync?since=' + meta.since), first = !meta.since;
      let changed = false;
      if (r.settings && r.settings.data) {
        const sv = { ...r.settings.data }, dirty = setSig() !== meta.set;
        const lockMoved = JSON.stringify(sv.lock || null) !== JSON.stringify(S.lock || null);
        if (sv.lock && lockMoved && (!dirty || first)) {
          // Encryption was turned on, or the passphrase changed, on another device: unlock with that passphrase here.
          if (first) carry = app.chats.filter(c => !c.private && !c._slim);   // chats this device had before joining, merged after unlocking
          await applySettings(sv, false);
          app.vaultKey = null; clearTimeout(vaultTimer); app.chats = []; app.projects = []; app.currentId = null;
          try { localStorage.removeItem(LS_CHATS); localStorage.removeItem(LS_PROJ); localStorage.removeItem(LS_VAULT); } catch {}
          Object.assign(meta, { since: 0, sig: {}, set: '', proj: '' }); saveMeta();
          busy = false; renderAll(); paint('locked'); showUnlock(); return;
        }
        if (!dirty || first) {
          await applySettings(sv, first && dirty);
          if (!(first && dirty)) meta.set = setSig();
          applyTheme(); ensureModel(); changed = true;
        }
      }
      if (r.projects && r.projects.data !== undefined) {
        const pd = await open(r.projects.data);
        if (Array.isArray(pd)) {
          if (projSig() !== meta.proj) { const ids = new Set(app.projects.map(p => p.id)); pd.forEach(p => { if (!ids.has(p.id)) app.projects.push(p); }); }
          else { app.projects = pd; meta.proj = projSig(); }
          if (S.lock) saveVault(); else { try { localStorage.setItem(LS_PROJ, JSON.stringify(app.projects)); } catch {} }
          changed = true;
        }
      }
      for (const rec of r.chats || []) {
        const sc = await open(rec.data); if (!sc || !sc.id || !Array.isArray(sc.messages)) continue;
        if (app.streaming && app.streaming.chatId === sc.id) continue;
        const i = app.chats.findIndex(c => c.id === sc.id), lc = app.chats[i];
        if (lc && !lc._slim && meta.sig[sc.id] !== sigOf(lc) && (lc.updatedAt || 0) >= (sc.updatedAt || 0)) continue;   // newer edits here win
        sc.messages.forEach(m => { delete m.pending; });
        if (lc) app.chats[i] = sc; else app.chats.push(sc);
        // A chat that comes readable while encryption is on (an older server wrote the answers of scheduled tasks that
        // way) is not marked as sent: the next push sends it sealed, in place of the readable copy on the server.
        if (S.lock && !(rec.data && rec.data.enc)) delete meta.sig[sc.id]; else meta.sig[sc.id] = sigOf(sc);
        changed = true;
      }
      for (const id of r.deleted || []) {
        const i = app.chats.findIndex(c => c.id === id);
        if (i >= 0) {
          const lc = app.chats[i];
          if (!meta.sig[id] || meta.sig[id] === sigOf(lc)) {
            if (app.streaming && app.streaming.chatId === id) app.streaming.controller.abort();
            app.chats.splice(i, 1); if (app.currentId === id) app.currentId = null; changed = true;
          }
        }
        delete meta.sig[id];
      }
      if (carry.length) { carry.forEach(c => { if (!app.chats.some(x => x.id === c.id)) app.chats.push(c); }); carry = []; changed = true; }
      meta.since = r.now; saveMeta();
      if (changed) { writeChatsLocal(); renderAll(); }
      lastOk = Date.now(); pulled = true; paint('ok');
    } catch (e) { paint(e.auth ? 'expired' : 'offline'); }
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
        if (c.private || c._slim || (app.streaming && app.streaming.chatId === c.id)) continue;
        const s = sigOf(c); if (meta.sig[c.id] !== s) { put.push(await wireChat(c)); sigs[c.id] = s; }
      }
      const live = new Set(app.chats.map(c => c.id)), del = Object.keys(meta.sig).filter(id => !live.has(id));
      const send = async (p, d) => { await api('POST', '/batch', { put: p, del: d }); p.forEach(c => { meta.sig[c.id] = sigs[c.id]; }); d.forEach(id => { delete meta.sig[id]; }); saveMeta(); };
      let batch = [], size = 0;
      for (const c of put) {
        const n = JSON.stringify(c).length;
        if (n > 95e6) { if (!tooBig.has(c.id)) { tooBig.add(c.id); toast('One chat is larger than 95 MB with its files and stays only in this browser. Remove big attachments to sync it.'); } continue; }   // Cloudflare limit: 100 MB per request
        if (batch.length && size + n > 8e6) { await send(batch, []); batch = []; size = 0; }
        batch.push(c); size += n;
      }
      if (batch.length || del.length) await send(batch, del);
      lastOk = Date.now(); paint('ok');
    } catch (e) { paint(e.auth ? 'expired' : 'offline'); if (!e.auth) timer = setTimeout(push, 20000); }
    finally { busy = false; }
    if (again) { again = false; pull(); }
  }
  function schedule(ms = 1500) { if (!on || paused()) return; clearTimeout(timer); timer = setTimeout(push, ms); }
  function resume() { if (on) pull(); }
  async function signOut() {
    if (on) { try { await push(); } catch {} }
    forgetDevice();
  }
  function forgetDevice() { forget(ACCT); try { localStorage.removeItem('sleutel.account'); } catch {} location.href = '/cdn-cgi/access/logout'; }
  const wrap = async v => S.lock ? { enc: await seal(v, app.vaultKey) } : v;
  return { init, pull, push, schedule, resume, signOut, forgetDevice, on: () => on, state: () => state, account: () => ACCT, api, open, wrap, paused, fresh: () => pulled };   // fresh: this account's settings have arrived from the server
})();
