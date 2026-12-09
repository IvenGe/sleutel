// The passphrase lock: sealing what is kept in this browser, and opening it again.
import { $, el } from '../core/dom.js';
import { ACCT, LS_CHATS, LS_PROJ } from '../core/storage.js';
import { app } from '../core/app.js';
import { S } from '../core/settings.js';
import { b64, deriveKey, LS_VAULT, saveVault, seal, unseal, vaultTimer } from '../core/vault.js';
import { emptySecrets, secretsFrom, secretsIn } from '../core/secrets.js';
import { saveSettings } from '../core/save.js';
import { SYNC } from '../core/sync.js';
import { confirmDialog, toast } from './toast.js';
import { paintUser } from './theme.js';
import { ensureModel, refreshModels } from '../chat/models.js';
import { renderAll } from './navigation.js';
import { openEditor } from './editor.js';
import { paintAcctHelp } from './settings.js';

export function paintLock() {
  const row = $('lockRow'), help = $('lockHelp'); row.textContent = '';
  const btn = (t, cls, fn) => { const b = el('button', 'btn ' + (cls || '')); b.type = 'button'; b.textContent = t; b.addEventListener('click', fn); row.appendChild(b); };
  if (S.lock) {
    btn('Lock now', '', () => { $('settings').close(); lockNow(); });
    btn('Change passphrase', '', () => setPassphrase(true));
    btn('Turn encryption off', 'btn-danger', turnLockOff);
    help.textContent = 'Your chats, projects and API keys are stored encrypted (AES-256) on this device and unlocked with your passphrase. Lose the passphrase and they are gone.';
  } else {
    btn('Encrypt with a passphrase', 'btn-primary', () => setPassphrase(false));
    help.textContent = 'Encrypt your chats, projects and API keys on this device with a passphrase. You unlock them each time you open the app. The connection to the AI services is already encrypted (HTTPS); this protects what is stored here.';
  }
  paintAcctHelp();
}
function setPassphrase(change) {
  openEditor({ title: change ? 'Change passphrase' : 'Choose a passphrase', saveLabel: change ? 'Change' : 'Encrypt',
    fields: [{ id: 'p1', label: 'Passphrase', type: 'password', help: 'Use a long one you will remember. There is no way to recover it.' }, { id: 'p2', label: 'Repeat passphrase', type: 'password' }],
    onSave: v => { if (v.p1.length < 8) return 'Use at least 8 characters.'; if (v.p1 !== v.p2) return 'The two passphrases differ.'; enableLock(v.p1); } });
}
async function enableLock(pass) {
  const salt = b64(crypto.getRandomValues(new Uint8Array(16)));
  try {
    app.vaultKey = await deriveKey(pass, salt);
    S.lock = { salt, check: await seal({ ok: true }, app.vaultKey) };
    localStorage.setItem(LS_VAULT, JSON.stringify(await seal({ chats: app.chats.filter(c => !c.private), projects: app.projects, ...secretsIn(S) }, app.vaultKey)));
    localStorage.removeItem(LS_CHATS); localStorage.removeItem(LS_PROJ);
    saveSettings(); paintLock(); toast('Encryption is on');
  } catch (e) { console.error(e); toast('Encryption could not be turned on in this browser.'); }
}
async function turnLockOff() {
  if (!(await confirmDialog('Turn encryption off?', 'Your chats and keys will be stored readable again on this device.', 'Turn off'))) return;
  delete S.lock; app.vaultKey = null; localStorage.removeItem(LS_VAULT);
  try { localStorage.setItem(LS_CHATS, JSON.stringify(app.chats)); localStorage.setItem(LS_PROJ, JSON.stringify(app.projects)); } catch {}
  saveSettings(); paintLock(); toast('Encryption is off');
}
function lockNow() {
  clearTimeout(vaultTimer); saveVault(); setTimeout(() => { app.vaultKey = null; app.chats = []; app.projects = []; Object.assign(S, emptySecrets(S)); S.models = {}; app.currentId = null; renderAll(); paintUser(); showUnlock(); }, 200);
}
export function showUnlock() {
  const d = $('unlock'), inp = $('ulPass'), err = $('ulErr'); inp.value = ''; err.textContent = '';
  const go = async () => {
    err.textContent = ''; $('ulGo').disabled = true;
    try {
      const key = await deriveKey(inp.value, S.lock.salt); await unseal(S.lock.check, key);
      const v = JSON.parse(localStorage.getItem(LS_VAULT) || 'null'); const data = v ? await unseal(v, key) : {};
      app.vaultKey = key; app.chats = Array.isArray(data.chats) ? data.chats : []; app.projects = Array.isArray(data.projects) ? data.projects : []; Object.assign(S, secretsFrom(data));
      app.chats.forEach(c => c.messages.forEach(m => { delete m.pending; }));
      d.close(); ensureModel(); paintUser(); renderAll(); refreshModels(); $('input').focus(); SYNC.resume();
    } catch { err.textContent = 'That passphrase does not unlock the vault.'; }
    $('ulGo').disabled = false;
  };
  $('ulGo').onclick = go; inp.onkeydown = e => { if (e.key === 'Enter') go(); };
  d.oncancel = e => e.preventDefault();
  $('ulWipe').onclick = (SYNC.on() || ACCT) ? async () => { if (!(await confirmDialog('Forget this device?', 'This browser forgets its encrypted copy and signs you out. Your encrypted chats stay on your Sleutel server: sign in and unlock with your passphrase to get them back.', 'Forget and sign out'))) return; SYNC.forgetDevice(); } : async () => { if (!(await confirmDialog('Forget everything?', 'The encrypted chats, projects and keys on this device will be deleted. Without the passphrase there is no other way in.', 'Delete everything'))) return; localStorage.removeItem(LS_VAULT); delete S.lock; saveSettings(); d.close(); paintLock(); paintUser(); renderAll(); };
  d.showModal(); inp.focus();
}
// Its part of Settings (Security › Locking: locking when idle, set per device). What it shows comes later; until then
// its section is left out.
export const idleSettings = { box: 'setIdle' };
// Locks Sleutel after the time without use that this device chose. It does nothing until the locking comes.
export function wireIdleLock() {}
