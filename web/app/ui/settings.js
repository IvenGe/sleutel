// The Settings dialog: keys and the local model.
import { I } from '../core/icons.js';
import { $, el, isSmall } from '../core/dom.js';
import { ACCT } from '../core/storage.js';
import { PIDS, PROVIDERS } from '../core/providers.js';
import { app } from '../core/app.js';
import { hasAnyKey, S } from '../core/settings.js';
import { claude } from '../core/claude-route.js';
import { saveSettings } from '../core/save.js';
import { SYNC } from '../core/sync.js';
import { toast } from './toast.js';
import { applyTheme, paintUser, setSide } from './theme.js';
import { ensureModel, fetchModels, refreshModels } from '../chat/models.js';
import { explain } from '../chat/api.js';
import { setTab, showTab } from './settings-pages.js';
import { paintLock } from './lock.js';
import { showModal } from './dialog.js';

// The services with a key field of their own here. The others are set up from their card (features/services.js), and
// this form leaves their keys alone.
const fields = () => PIDS.filter(p => !PROVIDERS[p].extra);
export function buildKeyBlocks() {
  const box = $('keyBlocks'); box.textContent = '';
  fields().forEach(p => {
    const P = PROVIDERS[p], blk = el('div', 'key-block');
    const label = `<label for="key-${p}">${P.name} <a href="${P.keyUrl}" target="_blank" rel="noopener" style="color:var(--accent);margin-left:6px">Get a key</a></label>`;
    const extra = p === 'anthropic' ? `<p class="key-status" id="included-anthropic" hidden>Included for everyone on this site. Leave this empty unless you want your own key.</p>` : '';
    blk.innerHTML = `${label}
      <div class="key-row"><input class="input" id="key-${p}" type="password" placeholder="${P.hint}" autocomplete="off" spellcheck="false"><button class="btn" type="button" id="check-${p}">Check key</button></div>
      ${extra}
      <p class="key-status" id="status-${p}" role="status"></p>`;
    box.appendChild(blk);
    blk.querySelector('button').addEventListener('click', () => checkKey(p));
  });
  paintClaudeKey();
}
// The Anthropic block as this site offers Claude (core/claude-route.js): with a key included for everyone, the field
// is for a key of one's own and may stay empty; otherwise it is a service like the others.
export function paintClaudeKey() {
  const included = claude.state === 'found', label = $('key-anthropic').closest('.key-block').querySelector('label a');
  label.hidden = included; $('included-anthropic').hidden = !included;
  $('key-anthropic').placeholder = included ? 'optional — a key is already included' : PROVIDERS.anthropic.hint;
  $('check-anthropic').textContent = included ? 'Check' : 'Check key';
}
export function paintAcctHelp() {
  const synced = SYNC.on() || !!ACCT;
  $('acctField').hidden = !synced; $('acctMail').textContent = ACCT;
  $('keysHelp').textContent = synced ? (S.lock ? 'Add a key for each service you want to use. Keys are encrypted with your passphrase and stored with your account on your Sleutel server, so they work on every device where you sign in and unlock. Each key is sent only to its own service.' : 'Add a key for each service you want to use. Keys are stored with your account on your Sleutel server, so they work on every device where you sign in. Each key is sent only to its own service.')
    : 'Add a key for each service you want to use. Keys are kept in this browser on this device and each one is sent only to its own service. Anyone who can use this browser profile can read them.';
  $('chatsHelp').textContent = synced ? (S.lock ? 'Chats sync with your account on your Sleutel server, encrypted with your passphrase: the server cannot read them. Private chats are never saved or exported.' : 'Chats sync with your account on your Sleutel server. Turn on encryption if the server should only see encrypted data. Private chats are never saved or exported.')
    : 'Chats are stored only in this browser. Export them to keep a backup or move to another device.';
  if (synced) $('lockHelp').textContent = S.lock
    ? 'Your chats, projects and API keys are encrypted (AES-256) with your passphrase before they are stored, on this device and on your Sleutel server. The server cannot read them. Unlock with the same passphrase on your other devices. Lose the passphrase and they are gone.'
    : 'Encrypt your chats, projects and API keys with a passphrase before they are stored, here and on your Sleutel server, so the server only keeps data it cannot read. Your other devices ask for the same passphrase.';
}
export function openSettings() {
  if (isSmall()) setSide(true);                                                     // on a phone the sidebar makes room for the dialog
  paintLock();
  fields().forEach(p => { const k = $('key-' + p); k.value = S.keys[p] || ''; k.type = 'password'; const st = $('status-' + p); st.textContent = ''; st.className = 'key-status'; });
  $('keyShow').textContent = 'Show keys';
  $('fLocal').value = S.localUrl; $('fLocalKey').value = S.localKey; $('fLocalKey').type = 'password'; $('status-local').textContent = ''; $('status-local').className = 'key-status';
  $('fName').value = S.name; $('fTheme').value = S.theme; $('fSystem').value = S.system; $('fMax').value = S.maxTokens; $('fTitles').checked = S.autoTitle; $('fFiles').checked = S.fileHint;
  paintAcctHelp(); SYNC.pull();
  showModal($('settings'));
  showTab(app.setTabNext || (hasAnyKey() ? 'general' : 'models')); app.setTabNext = null;
  if (!hasAnyKey() && setTab === 'models') $('key-anthropic').focus(); else $('setClose').focus();
}
// The last line of the + menu.
export const settingsEntry = () => ({ label: 'Settings', sub: 'Memory, usage and costs, appearance, voice, scheduled tasks', icon: I.gear, run: () => openSettings() });
const cleanLocal = v => { v = v.trim().replace(/\/+$/, ''); if (!v) return ''; if (!/^https?:\/\//i.test(v)) v = 'http://' + v; try { const u = new URL(v); if (u.pathname === '/' || u.pathname === '') v = u.origin + '/v1'; } catch {} return v; };
export async function checkLocal() {
  const ks = $('status-local'), url = cleanLocal($('fLocal').value);
  if (!url) { ks.textContent = 'Fill in the address of your local server first.'; ks.className = 'key-status bad'; return; }
  $('fLocal').value = url; ks.textContent = 'Connecting…'; ks.className = 'key-status';
  try { const list = await fetchModels('local', $('fLocalKey').value.trim(), url); S.models.local = list; ks.textContent = list.length ? `Connected. ${list.length} model${list.length === 1 ? '' : 's'} found: ${list.slice(0, 4).map(m => m.id).join(', ')}${list.length > 4 ? '…' : ''}` : 'Connected, but no models are loaded on the server yet.'; ks.className = 'key-status ' + (list.length ? 'ok' : 'bad'); }
  catch (e) { const was = S.localUrl; S.localUrl = url; ks.textContent = explain(e, 'local'); S.localUrl = was; ks.className = 'key-status bad'; }
}
// The buttons around the key fields: Show keys, and the Check button and the presets of the local model.
export function wireKeyFields() {
  $('keyShow').addEventListener('click', () => { const show = $('key-anthropic').type === 'password'; fields().forEach(p => { $('key-' + p).type = show ? 'text' : 'password'; }); $('fLocalKey').type = show ? 'text' : 'password'; $('keyShow').textContent = show ? 'Hide keys' : 'Show keys'; });
  $('check-local').addEventListener('click', checkLocal);
  document.querySelectorAll('[data-preset]').forEach(b => b.addEventListener('click', () => { $('fLocal').value = b.dataset.preset; const ks = $('status-local'); ks.textContent = b.dataset.preset ? '' : 'Local model turned off. Save changes to apply.'; ks.className = 'key-status'; if (b.dataset.preset) checkLocal(); }));
}
async function checkKey(p) {
  const key = $('key-' + p).value.trim(), ks = $('status-' + p);
  if (!key && p !== 'anthropic') { ks.textContent = 'Paste a key first.'; ks.className = 'key-status bad'; return; }
  ks.textContent = 'Checking…'; ks.className = 'key-status';
  // An empty Anthropic field checks the key this site includes, when the site has a road to Claude (core/claude-route.js).
  const site = key ? null : await claude.find().then(() => claude.road(''));
  if (!key && !site) { ks.textContent = 'Paste a key first.'; ks.className = 'key-status bad'; return; }
  try {
    const list = await fetchModels(p, key || site.key, site ? site.base : PROVIDERS[p].base); S.models[p] = list;
    ks.textContent = site ? 'Included key works.' : `Key works. ${list.length} models available.`; ks.className = 'key-status ok';
  } catch (e) { ks.textContent = explain(e, p); ks.className = 'key-status bad'; }
}
export function saveSettingsForm() {
  let keyChanged = false;
  fields().forEach(p => { const v = $('key-' + p).value.trim(); if (v !== (S.keys[p] || '')) keyChanged = true; if (v) S.keys[p] = v; else { delete S.keys[p]; if (p !== 'anthropic') delete S.models[p]; } });
  const lu = cleanLocal($('fLocal').value), lk = $('fLocalKey').value.trim();
  if (lu !== S.localUrl || lk !== S.localKey) { keyChanged = true; S.localUrl = lu; S.localKey = lk; if (!lu) delete S.models.local; }
  S.name = $('fName').value.trim(); S.theme = $('fTheme').value; S.system = $('fSystem').value;
  S.maxTokens = Math.min(64000, Math.max(256, parseInt($('fMax').value, 10) || 8192)); S.autoTitle = $('fTitles').checked; S.fileHint = $('fFiles').checked;
  saveSettings(); applyTheme(); paintUser(); ensureModel(); $('settings').close(); toast('Changes saved');
  if (keyChanged) refreshModels();
  $('input').focus();
}
