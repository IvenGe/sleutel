// The passphrase lock: sealing what is kept in this browser, and opening it again.
import { $, el } from '../core/dom.js';
import { ACCT, LS_CHATS, LS_PROJ } from '../core/storage.js';
import { app } from '../core/app.js';
import { placeServices, S } from '../core/settings.js';
import { b64, deriveKey, forgetKey, LS_VAULT, seal, unseal } from '../core/vault.js';
import { emptySecrets, secretsFrom, secretsIn } from '../core/secrets.js';
import { dropAllPasswords, itemCount } from '../core/passwords.js';
import { saveSettings } from '../core/save.js';
import { SYNC } from '../core/sync.js';
import { confirmDialog, toast } from './toast.js';
import { paintUser } from './theme.js';
import { ensureModel, refreshModels } from '../chat/models.js';
import { renderAll } from './navigation.js';
import { openEditor } from './editor.js';
import { emptyKeyFields, paintAcctHelp } from './settings.js';

// The Encryption row of Settings › Security, as the lock is now. It is drawn anew only when encryption was turned on or
// off, here or on another device (ui/settings.js paints it with the fields), and keeps the focus when it had it. Each
// button looks at the lock again when it is clicked: Lock now without a lock would empty this device, and its next push
// would empty the server.
export function paintLock() {
  const row = $('lockRow'), help = $('lockHelp'), state = S.lock ? 'on' : 'off';
  if (row.dataset.lock !== state) {
    const had = row.contains(document.activeElement); row.textContent = ''; row.dataset.lock = state;
    const btn = (t, cls, fn) => { const b = el('button', 'btn ' + (cls || '')); b.type = 'button'; b.textContent = t; b.addEventListener('click', fn); row.appendChild(b); };
    if (S.lock) {
      btn('Lock now', '', () => { if (!S.lock) { paintLock(); return; } $('settings').close(); lockNow(); });
      btn('Change passphrase', '', () => { if (S.lock) setPassphrase(true); else paintLock(); });
      btn('Turn encryption off', 'btn-danger', turnLockOff);
    } else btn('Encrypt with a passphrase', 'btn-primary', () => { if (S.lock) paintLock(); else setPassphrase(false); });
    if (had) row.firstElementChild.focus();
  }
  help.textContent = S.lock
    ? 'Your chats, projects and API keys are stored encrypted (AES-256) on this device and unlocked with your passphrase. Lose the passphrase and they are gone.'
    : 'Encrypt your chats, projects and API keys on this device with a passphrase. You unlock them each time you open the app. The connection to the AI services is already encrypted (HTTPS); this protects what is stored here.';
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
// Saved passwords are only kept encrypted (core/passwords.js): turning encryption off deletes them, here at once and, through
// the settings without a lock, on the other devices. The question says how many go; none is ever written readable.
async function turnLockOff() {
  const n = itemCount(), all = SYNC.on() || ACCT ? ' on all your devices' : '';
  const gone = !n ? '' : n === 1 ? `Your saved password is deleted${all}, because it is only kept encrypted. `
    : `Your ${n} saved passwords are deleted${all}, because they are only kept encrypted. `;
  const text = gone + 'Your chats and keys will be stored readable again on this device.';
  if (!(await confirmDialog('Turn encryption off?', text, n ? 'Delete passwords and turn off' : 'Turn off', { danger: true }))) return;
  dropAllPasswords();
  delete S.lock; app.vaultKey = null; localStorage.removeItem(LS_VAULT);
  try { localStorage.setItem(LS_CHATS, JSON.stringify(app.chats)); localStorage.setItem(LS_PROJ, JSON.stringify(app.projects)); } catch {}
  saveSettings(); paintLock(); toast('Encryption is off');
}
// The key goes at once: nothing that ends after the click (a check of a key, a pull) is saved or opened with it, and a
// write of the vault that was waiting is not done. What the app holds is sealed with the key in hand, then put away
// (showUnlock empties the fields of Settings). The lists of models stay: they are no secret (the settings that can be
// read hold them), and the models taken from the list of OpenRouter are not asked for again once the app is unlocked.
async function lockNow() {
  const key = app.vaultKey, vault = { chats: app.chats.filter(c => !c.private), projects: app.projects, ...secretsIn(S) };
  forgetKey();
  try { localStorage.setItem(LS_VAULT, JSON.stringify(await seal(vault, key))); }
  catch { toast('Browser storage is full. Export and delete old chats to keep saving.'); }
  app.chats = []; app.projects = []; Object.assign(S, emptySecrets(S));
  app.currentId = null; renderAll(); paintUser(); showUnlock();
}
// The passphrase is asked: after Lock now, when the page opens locked, or when another device turned encryption on or
// changed the passphrase. Settings closes, and no key is left in one of its fields to be read while locked (a key typed
// and not saved cannot be kept sealed: Key not saved says so).
export function showUnlock() {
  if ($('settings').open) $('settings').close();
  emptyKeyFields();
  const d = $('unlock'), inp = $('ulPass'), err = $('ulErr'); inp.value = ''; err.textContent = '';
  const go = async () => {
    err.textContent = ''; $('ulGo').disabled = true;
    try {
      const key = await deriveKey(inp.value, S.lock.salt); await unseal(S.lock.check, key);
      const v = JSON.parse(localStorage.getItem(LS_VAULT) || 'null'); const data = v ? await unseal(v, key) : {};
      app.vaultKey = key; app.chats = Array.isArray(data.chats) ? data.chats : []; app.projects = Array.isArray(data.projects) ? data.projects : []; Object.assign(S, secretsFrom(data));
      placeServices();                                   // the added AIs at the addresses the vault has (core/secrets.js)
      app.chats.forEach(c => c.messages.forEach(m => { delete m.pending; }));
      // The Encryption row of an open Settings shows the lock: one that another device set comes without news of the settings.
      d.close(); paintLock(); ensureModel(); paintUser(); renderAll(); refreshModels(); $('input').focus(); SYNC.resume();
    } catch { err.textContent = 'That passphrase does not unlock the vault.'; }
    $('ulGo').disabled = false;
  };
  $('ulGo').onclick = go; inp.onkeydown = e => { if (e.key === 'Enter') go(); };
  d.oncancel = e => e.preventDefault();
  // Unlocked, or the device forgotten: the passphrase does not stay in the field of the closed dialog.
  d.onclose = () => { inp.value = ''; };
  $('ulWipe').onclick = (SYNC.on() || ACCT) ? async () => { if (!(await confirmDialog('Forget this device?', 'This browser forgets its encrypted copy and signs you out. Your encrypted chats stay on your Sleutel server: sign in and unlock with your passphrase to get them back.', 'Forget and sign out'))) return; SYNC.forgetDevice(); } : async () => { if (!(await confirmDialog('Forget everything?', 'The encrypted chats, projects and keys on this device will be deleted. Without the passphrase there is no other way in.', 'Delete everything'))) return; localStorage.removeItem(LS_VAULT); delete S.lock; saveSettings(); d.close(); paintLock(); paintUser(); renderAll(); };
  d.showModal(); inp.focus();
}
// Its part of Settings (Security › Locking: locking when idle, set per device). What it shows comes later; until then
// its section is left out.
export const idleSettings = { box: 'setIdle' };
// Locks Sleutel after the time without use that this device chose. It does nothing until the locking comes.
export function wireIdleLock() {}
