// The Settings dialog: opening and closing it, the keys and the local model (saved by checking them), and the fields
// of the dialog that are bound to one setting each.
import { I } from '../core/icons.js';
import { $, el, isSmall } from '../core/dom.js';
import { ACCT } from '../core/storage.js';
import { PIDS, PROVIDERS } from '../core/providers.js';
import { app } from '../core/app.js';
import { S, hasAnyKey } from '../core/settings.js';
import { claude } from '../core/claude-route.js';
import { saveSettings } from '../core/save.js';
import { SYNC } from '../core/sync.js';
import { confirmDialog, toast } from './toast.js';
import { paintUser, setSide } from './theme.js';
import { ensureModel, fetchModels, refreshModels } from '../chat/models.js';
import { explain } from '../chat/api.js';
import { openSettingsAt, showHome, showTab } from './settings-pages.js';
import { paintLock } from './lock.js';
import { showModal } from './dialog.js';
import { bindField, clearUnsaved, discardUnsaved, flushFields, isUnsaved, markUnsaved, noteKept, paintFields, resetFoot, unsavedIds, unsavedNames } from './settings-save.js';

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
    const k = blk.querySelector('input');
    k.addEventListener('input', () => typedKey(p));
    k.addEventListener('keydown', e => { if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); checkKey(p); } });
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
  fields().forEach(p => { $('key-' + p).type = 'password'; if (!isUnsaved('key-' + p)) say($('status-' + p), ''); });
  $('keyShow').textContent = 'Show keys'; $('fLocalKey').type = 'password';
  if (!isUnsaved('fLocal') && !isUnsaved('fLocalKey')) say($('status-local'), '');
  paintStaticFields(); resetFoot();
  paintAcctHelp(); SYNC.pull();
  showModal($('settings'));
  const page = app.setTabNext; app.setTabNext = null;                                // the page a way into Settings asked for
  return page ? showTab(page) : showHome();
}
// The way into Settings at one of its parts, also from here: chat/send.js reaches Settings only through this module.
export { openSettingsAt };
// Where the gear and + › Settings open Settings: General (the list of pages on a phone), or the Anthropic key field as
// long as no service is ready, so that a first visit starts where Sleutel gets what it needs.
export const openSettingsHome = () => hasAnyKey() ? openSettings() : openKeyFor('anthropic');
// Opens Settings where a service gets what it needs to be used: the address of the local model, the key field of a
// service, or the row of an added AI, where its key is kept (the form to add one, when it is gone). Says when it is there.
export function openKeyFor(p) {
  const P = PROVIDERS[p];
  return openSettingsAt(p === 'local' ? 'fLocal' : P ? 'key-' + p : 'svcOwnAddress');
}
// The fields show what the settings hold: the keys and the local model, except what was typed there and not saved, and
// the fields bound to one setting each, except the one with the focus. The Encryption row shows the lock as it is now,
// which another device may have set or removed.
export function paintStaticFields() {
  const show = (id, v) => { const f = $(id); if (f && !isUnsaved(id) && f !== document.activeElement) f.value = v; };
  fields().forEach(p => show('key-' + p, S.keys[p] || ''));
  show('fLocal', S.localUrl); show('fLocalKey', S.localKey);
  paintFields(); paintLock();
}
// Locked: the keys leave the fields as they left the settings, also a key that was typed and not saved, here or on the
// card of a service, as it cannot be kept sealed, which is said. Unlocked, Settings shows the saved keys again when it opens.
export function emptyKeyFields() {
  const typed = unsavedIds().length > 0;
  discardUnsaved(); paintStaticFields();
  document.querySelectorAll('#settings input[type=password]').forEach(f => { f.value = ''; });
  if (typed) toast('Key not saved');
}
// The fields of the dialog that stand for one setting each save themselves (ui/settings-save.js).
export function bindStaticFields() {
  bindField($('fName'), { label: 'Your name', get: () => S.name, set: v => { S.name = v; paintUser(); }, parse: v => v.trim() });
  bindField($('fSystem'), { label: 'Instructions for every chat', get: () => S.system, set: v => { S.system = v; } });
  bindField($('fMax'), { label: 'Longest Claude reply', get: () => S.maxTokens, set: v => { S.maxTokens = v; }, min: 256, max: 64000, step: 256 });
  bindField($('fTitles'), { label: 'Name chats automatically', get: () => S.autoTitle, set: v => { S.autoTitle = v; } });
  bindField($('fFiles'), { label: 'Name the files in replies', get: () => S.fileHint, set: v => { S.fileHint = v; } });
}
// X, Esc and Done close Settings. A key or an address that was typed and not saved is not lost without a question; Keep
// editing goes back to it, also when it is on another page than the one shown.
let asking = false;
export async function closeSettingsDialog() {
  if (asking || !$('settings').open) return;
  if (unsavedIds().length) {
    asking = true;
    const no = $('cfNo'), was = no.textContent; no.textContent = 'Keep editing';
    let discard;
    try { discard = await confirmDialog(`Discard the ${unsavedNames()} you typed?`, 'It is not saved yet. To keep it, choose Keep editing, then Check key or Save key.', 'Discard'); }
    finally { no.textContent = was; asking = false; }
    if (!discard) { const first = unsavedIds()[0]; if (first) openSettingsAt(first); return; }
    discardUnsaved();
  }
  flushFields(); $('settings').close();
}
// Settings closed, also from code (Lock now, opening a chat, a door to elsewhere): what is being typed in a field is
// saved, and a key that was typed and not saved stays in its field for the next time, which is said. Lock now empties
// the key fields instead, and says it there (emptyKeyFields), once: the close comes after its key is gone.
export function settingsClosed() { flushFields(); if (unsavedIds().length && !SYNC.paused()) toast('Key not saved'); }
// The last line of the + menu.
export const settingsEntry = () => ({ label: 'Settings', sub: 'Models and keys, memory, appearance, privacy', icon: I.gear, run: () => openSettingsHome() });
const cleanLocal = v => { v = v.trim().replace(/\/+$/, ''); if (!v) return ''; if (!/^https?:\/\//i.test(v)) v = 'http://' + v; try { const u = new URL(v); if (u.pathname === '/' || u.pathname === '') v = u.origin + '/v1'; } catch {} return v; };
// A status line under a key or the address: its text and its kind ('ok', 'bad' or nothing).
const say = (st, text, kind) => { st.textContent = text; st.className = 'key-status' + (kind ? ' ' + kind : ''); };
// After a failed check the line offers to keep what was typed all the same.
function offerAnyway(st, keep) { const b = el('button', 'btn btn-small'); b.type = 'button'; b.textContent = 'Save anyway'; b.addEventListener('click', keep); st.append(' ', b); }
// A check takes a while, and the field can change meanwhile. Every check of a key ('key-openai') or of the local model
// ('local') gets a number, and so does every step that saves or discards what was typed there: a check that ends after
// such a step changes nothing. One that ends after the field was typed in again saves nothing either, and says so.
const checks = new Map();
const nextCheck = id => { const n = (checks.get(id) || 0) + 1; checks.set(id, n); return n; };
// A check that ends after Lock now saves nothing: unlocking puts the saved keys back over the locked app. What was typed
// is not kept either (Lock now empties the key fields, and said Key not saved), and its line no longer says Checking.
const lockedMeanwhile = st => { if (!SYNC.paused()) return false; say(st, ''); return true; };

// The local model: the address (and a key, when its server asks for one) is checked with its server, then saved.
export async function checkLocal() {
  const ks = $('status-local'), url = cleanLocal($('fLocal').value), key = $('fLocalKey').value.trim();
  if (!url) { say(ks, 'Fill in the address of your local server first.', 'bad'); return; }
  $('fLocal').value = url; say(ks, 'Connecting…');
  const run = nextCheck('local'), over = () => checks.get('local') !== run || lockedMeanwhile(ks) || localChanged(url, key);
  try {
    const list = await fetchModels('local', key, url);
    if (over()) return;
    keepLocal(url, key, list);
    say(ks, list.length ? `Connected and saved. ${list.length} model${list.length === 1 ? '' : 's'} found: ${list.slice(0, 4).map(m => m.id).join(', ')}${list.length > 4 ? '…' : ''}` : 'Connected and saved, but no models are loaded on the server yet.', list.length ? 'ok' : 'bad');
  } catch (e) {
    if (over()) return;
    const was = S.localUrl; S.localUrl = url; say(ks, explain(e, 'local'), 'bad'); S.localUrl = was;
    offerAnyway(ks, () => { if (localChanged(url, key)) return; keepLocal(url, key); say(ks, 'Address saved without a check.'); });
  }
}
// The address or its key is not what was checked any more: the line says so, and the fields stay marked as not saved.
function localChanged(url, key) {
  const now = $('fLocal').value.trim(); if (now === url && $('fLocalKey').value.trim() === key) return false;
  say($('status-local'), `The ${now === url ? 'key' : 'address'} changed since you checked it. Check it again.`);
  typedLocal('fLocal'); typedLocal('fLocalKey');
  return true;
}
function keepLocal(url, key, list) {
  nextCheck('local');
  S.localUrl = url; S.localKey = key; if (list) S.models.local = list; else if (!url) delete S.models.local;
  noteKept(saveSettings()); clearUnsaved('fLocal'); clearUnsaved('fLocalKey');
  paintUser(); ensureModel(); refreshModels();
}
// What is typed in the address or its key is not saved until it is checked (or Turn off empties it). Save key in the
// foot keeps it without a check.
function typedLocal(id) {
  const f = $(id), saved = () => (id === 'fLocal' ? S.localUrl : S.localKey) || '';
  if (f.value.trim() === saved()) { clearUnsaved(id); return; }
  markUnsaved(id, id === 'fLocal' ? 'local model address' : 'local model key',
    { discard: () => { nextCheck('local'); f.value = saved(); say($('status-local'), ''); }, save: saveLocalAsTyped });
}
function saveLocalAsTyped() {
  const url = cleanLocal($('fLocal').value); $('fLocal').value = url;
  keepLocal(url, $('fLocalKey').value.trim()); say($('status-local'), url ? 'Address saved without a check.' : 'Local model turned off.');
}
// The buttons around the key fields: Show keys, and the Check button and the presets of the local model. A preset fills
// in the address, checks it and saves it; Turn off empties it at once.
export function wireKeyFields() {
  $('keyShow').addEventListener('click', () => { const show = $('key-anthropic').type === 'password'; fields().forEach(p => { $('key-' + p).type = show ? 'text' : 'password'; }); $('fLocalKey').type = show ? 'text' : 'password'; $('keyShow').textContent = show ? 'Hide keys' : 'Show keys'; });
  $('check-local').addEventListener('click', checkLocal);
  ['fLocal', 'fLocalKey'].forEach(id => {
    $(id).addEventListener('input', () => typedLocal(id));
    $(id).addEventListener('keydown', e => { if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); checkLocal(); } });
  });
  document.querySelectorAll('[data-preset]').forEach(b => b.addEventListener('click', () => {
    $('fLocal').value = b.dataset.preset;
    if (b.dataset.preset) { checkLocal(); return; }
    keepLocal('', S.localKey); say($('status-local'), 'Local model turned off.');
  }));
}
// A key is saved by checking it with its service. A failed check says why and offers to save it all the same; an emptied
// field asks before the key is removed. With Claude included by this site, an empty Anthropic field checks that key.
async function checkKey(p) {
  const id = 'key-' + p, key = $(id).value.trim(), ks = $('status-' + p);
  if (!key && S.keys[p]) { removeKey(p); return; }
  if (!key && p !== 'anthropic') { say(ks, 'Paste a key first.', 'bad'); return; }
  const run = nextCheck(id), over = () => checks.get(id) !== run || lockedMeanwhile(ks) || keyChanged(p, key);
  say(ks, 'Checking…');
  // An empty Anthropic field checks the key this site includes, when the site has a road to Claude (core/claude-route.js).
  const site = key ? null : await claude.find().then(() => claude.road(''));
  if (over()) return;
  if (!key && !site) { say(ks, 'Paste a key first.', 'bad'); return; }
  try {
    const list = await fetchModels(p, key || site.key, site ? site.base : PROVIDERS[p].base);
    if (over()) return;
    S.models[p] = list;
    if (site) { say(ks, 'Included key works.', 'ok'); return; }
    keepKey(p, key); say(ks, `Key works and is saved. ${list.length} models available.`, 'ok');
  } catch (e) {
    if (over()) return;
    say(ks, explain(e, p), 'bad');
    if (key) offerAnyway(ks, () => { if (keyChanged(p, key)) return; keepKey(p, key); say(ks, 'Key saved without a check.'); });
  }
}
// The key in the field is not the one that was checked any more: the line says so, and the field stays marked.
function keyChanged(p, key) {
  if ($('key-' + p).value.trim() === key) return false;
  say($('status-' + p), 'The key changed since you checked it. Check it again.'); typedKey(p);
  return true;
}
function keepKey(p, key) { nextCheck('key-' + p); S.keys[p] = key; noteKept(saveSettings()); clearUnsaved('key-' + p); paintUser(); ensureModel(); refreshModels(); }
async function removeKey(p) {
  const P = PROVIDERS[p], ks = $('status-' + p);
  if (!(await confirmDialog(`Remove the ${P.name} key?`, 'Its key is removed from Sleutel. Your chats stay as they are.', 'Remove'))) return;
  nextCheck('key-' + p); delete S.keys[p]; if (p !== 'anthropic') delete S.models[p];
  noteKept(saveSettings()); clearUnsaved('key-' + p); say(ks, 'Key removed.');
  paintUser(); ensureModel(); refreshModels();
}
// A key that is typed is not saved yet: its page gets a dot and the foot says so, until it is checked, saved with Save key
// in the foot (without a check; an emptied field asks before the key is removed) or discarded.
function typedKey(p) {
  const f = $('key-' + p), saved = () => S.keys[p] || '';
  if (f.value.trim() === saved()) { clearUnsaved(f.id); return; }
  markUnsaved(f.id, `${PROVIDERS[p].name} key`, {
    discard: () => { nextCheck(f.id); f.value = saved(); say($('status-' + p), ''); },
    save: () => { const key = f.value.trim(); if (!key) { removeKey(p); return; } keepKey(p, key); say($('status-' + p), 'Key saved without a check.'); } });
}
