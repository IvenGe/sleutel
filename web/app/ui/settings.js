// The Settings dialog: opening and closing it, the keys and the local model (saved by checking them), and the fields
// of the dialog that are bound to one setting each.
import { I } from '../core/icons.js';
import { $, el, isSmall } from '../core/dom.js';
import { emit } from '../core/events.js';
import { ACCT } from '../core/storage.js';
import { keyRefused, PIDS, PROVIDERS } from '../core/providers.js';
import { app } from '../core/app.js';
import { S, hasAnyKey, ready } from '../core/settings.js';
import { claude } from '../core/claude-route.js';
import { saveSettings } from '../core/save.js';
import { SYNC } from '../core/sync.js';
import { confirmDialog, toast } from './toast.js';
import { paintUser, setSide } from './theme.js';
import { ensureModel, fetchModels, refreshModels, tryKey } from '../chat/models.js';
import { explain, withoutRetry } from '../chat/api.js';
import { openSettingsAt, pageWith, refreshTab, setTab, showHome, showTab } from './settings-pages.js';
import { paintLock } from './lock.js';
import { showModal } from './dialog.js';
import { badge, moreFold, sectionHead, setStatus, settingRow } from './controls.js';
import { bindField, clearUnsaved, discardUnsaved, flushFields, isUnsaved, markUnsaved, noteKept, paintFields, resetFoot, unsavedIds, unsavedNames } from './settings-save.js';

// The services with a key field that is always there, under Add a service. Gemini and OpenRouter get theirs from
// features/services.js, which draws it with keyRow as well.
const fields = () => PIDS.filter(p => !PROVIDERS[p].extra);
const count = n => `${n} model${n === 1 ? '' : 's'}`;
// How many models a check of a key found. A service with a catalog (OpenRouter) gives the ones taken into the menu, of
// the hundreds it has, so its line says so, as its row does.
export const modelsOf = (p, n) => `${count(n)} ${PROVIDERS[p] && PROVIDERS[p].catalog ? 'in your menu' : 'available'}`;

/* ---------------- what the lines under the keys say ---------------- */

// What the status lines under the keys and under the local model say, by id: a line that a fill draws anew says it
// again, and the line of a key that is typed and not saved yet still says it when Settings opens again.
const said = new Map();
export function say(id, kind, text, action) {
  if (text || action || kind === 'busy') said.set(id, [kind, text, action]); else said.delete(id);
  const line = $(id); if (line) setStatus(line, kind, text, action);
}
// A status line is read out when its words change while it is on the page, not when it is drawn with them: what ends a
// check is said after the row that a fill draws anew is in the page and painted (a frame, then a tick).
export const afterPaint = fn => requestAnimationFrame(() => setTimeout(fn));
// fn once the row of key p is drawn and painted, unless another check, a save or a discard of that key came first.
const onceDrawn = (p, fn) => { const id = 'key-' + p, run = checks.get(id); return () => afterPaint(() => { if (checks.get(id) === run) fn(); }); };
// Save anyway goes with the words that take its place: the focus that it had goes to the Check button of its row, not
// to the page.
const refocus = id => { const a = document.activeElement, b = $(id); if ((!a || a === document.body) && b) b.focus({ preventScroll: true }); };
function forgetLines() {
  [...said.keys()].forEach(id => {
    if ((id === 'status-local' ? ['fLocal', 'fLocalKey'] : [id.replace(/^status-/, 'key-')]).some(isUnsaved)) return;
    said.delete(id); const line = $(id); if (line) setStatus(line, '', '');
  });
}

/* ---------------- the key fields ---------------- */

// Show keys shows every key field on the page as text, also the ones a fill draws later; Show key (in the menu of a
// service) shows one. Both end when Settings opens again.
let keysShown = false;
const shownKeys = new Set();
export const keyType = id => keysShown || shownKeys.has(id) ? 'text' : 'password';
function showKeys(on) {
  keysShown = on; shownKeys.clear();
  document.querySelectorAll('#settings input.is-key').forEach(f => { f.type = keyType(f.id); });
  const b = $('keyShow'); if (b) b.textContent = on ? 'Hide keys' : 'Show keys';
}
// Show key: the key of one service as text in its field, which is brought into view.
export function showKey(p) {
  shownKeys.add('key-' + p); const f = $('key-' + p); if (f) f.type = 'text';
  return openSettingsAt('key-' + p);
}

// A key field as a row: '<Name> API key', what the service brings and Get a key (outside the label, so that the field
// is called '<Name> API key'), the field with its button, the badge Saved while a key is kept, and the status line
// #status-<p>. button: its label; run: what it does (Check key, or Add for Gemini and OpenRouter before they are added).
// Typing marks the key as not saved; Enter does what the button does.
export function keyRow(p, button, run) {
  const P = PROVIDERS[p], f = el('input', 'input is-key'), b = el('button', 'btn btn-small'), field = el('div', 'key-field');
  f.id = 'key-' + p; f.type = keyType(f.id); f.placeholder = P.hint; f.autocomplete = 'off'; f.spellcheck = false;
  b.type = 'button'; b.id = 'check-' + p; b.textContent = button;
  field.append(f, b);
  const get = el('a', 'key-get'); get.href = P.keyUrl; get.target = '_blank'; get.rel = 'noopener'; get.textContent = 'Get a key';
  const desc = document.createDocumentFragment(); desc.append(P.about + ' ', get);
  const { row, status } = settingRow({ name: `${P.name} API key`, desc, control: field, stacked: true, status: 'status-' + p });
  const name = row.querySelector('.set-row-name'), head = el('div', 'key-name'), saved = badge('Saved', 'ok');
  saved.id = 'saved-' + p; saved.hidden = !S.keys[p];
  name.replaceWith(head); head.append(name, saved);
  b.addEventListener('click', () => run());
  f.addEventListener('input', () => typedKey(p));
  f.addEventListener('keydown', e => { if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); run(); } });
  const was = said.get(status.id); if (was) setStatus(status, ...was);
  return row;
}
const paintBadge = p => { const b = $('saved-' + p); if (b) b.hidden = !S.keys[p]; };

export function buildKeyBlocks() {
  const box = $('keyBlocks'); box.textContent = '';
  fields().forEach(p => box.appendChild(keyRow(p, 'Check key', () => checkKey(p))));
  // With Claude included by this site, the Anthropic field is for a key of one's own (paintClaudeKey).
  const note = el('p', 'set-row-desc'); note.id = 'included-anthropic'; note.hidden = true;
  note.textContent = 'Included for everyone on this site. Leave this empty unless you want your own key.';
  $('key-anthropic').closest('.set-row').querySelector('.set-row-text').appendChild(note);
  sectionHead(box, { action: { label: 'Show keys', id: 'keyShow', run: () => showKeys(!keysShown) } });
  paintClaudeKey();
}
// The Anthropic row as this site offers Claude (core/claude-route.js): with a key included for everyone, the field is
// for a key of one's own and may stay empty; otherwise it is a service like the others.
export function paintClaudeKey() {
  const f = $('key-anthropic'); if (!f) return;
  const included = claude.state === 'found', ids = (f.getAttribute('aria-describedby') || '').split(/\s+/).filter(x => x && x !== 'included-anthropic');
  f.closest('.set-row').querySelector('.key-get').hidden = included; $('included-anthropic').hidden = !included;
  f.setAttribute('aria-describedby', [...ids, ...(included ? ['included-anthropic'] : [])].join(' '));
  f.placeholder = included ? 'optional — a key is already included' : PROVIDERS.anthropic.hint;
  $('check-anthropic').textContent = included ? 'Check' : 'Check key';
  repaintModels();                    // Your AI services shows Claude as included, or not, now that it is known
}
// The help on where keys are kept, in the fold at the end of Add a service (features/services.js puts it there). The
// fold is made once, so that it stays open while the section is drawn again.
const keysHelp = el('p'); keysHelp.id = 'keysHelp';
let keysFold = null;
export const keysHelpFold = () => keysFold || (keysFold = moreFold(keysHelp, 'Where your keys are kept'));
export function paintAcctHelp() {
  const synced = SYNC.on() || !!ACCT;
  $('acctField').hidden = !synced; $('acctMail').textContent = ACCT;
  // With encryption on, only what core/secrets.js names is sealed among the settings: the rest stays readable.
  $('acctHelp').textContent = S.lock ? 'Chats, projects and settings, including your API keys, are stored with this account on your Sleutel server. Your chats, projects, API keys, saved passwords, connectors and memory are encrypted with your passphrase: the server cannot read them. Your other settings, such as your name and the instructions for every chat, are not encrypted. Sign in with the same e-mail address on another device and unlock with your passphrase, and everything is there.'
    : 'Chats, projects and settings, including your API keys, are stored with this account on your Sleutel server. Sign in with the same e-mail address on another device and everything is there.';
  keysHelp.textContent = synced ? (S.lock ? 'Add a key for each service you want to use. Keys are encrypted with your passphrase and stored with your account on your Sleutel server, so they work on every device where you sign in and unlock. Each key is sent only to its own service.' : 'Add a key for each service you want to use. Keys are stored with your account on your Sleutel server, so they work on every device where you sign in. Each key is sent only to its own service.')
    : 'Add a key for each service you want to use. Keys are kept in this browser on this device and each one is sent only to its own service. Anyone who can use this browser profile can read them.';
  $('chatsHelp').textContent = synced ? (S.lock ? 'Chats sync with your account on your Sleutel server, encrypted with your passphrase: the server cannot read them. Private chats are never saved or exported.' : 'Chats sync with your account on your Sleutel server. Turn on encryption if the server should only see encrypted data. Private chats are never saved or exported.')
    : 'Chats are stored only in this browser. Export them to keep a backup or move to another device.';
  if (synced) $('lockHelp').textContent = S.lock
    ? 'Your chats, projects and API keys are encrypted (AES-256) with your passphrase before they are stored, on this device and on your Sleutel server. The server cannot read them. Unlock with the same passphrase on your other devices. Lose the passphrase and they are gone.'
    : 'Encrypt your chats, projects and API keys with a passphrase before they are stored, here and on your Sleutel server, so the server only keeps data it cannot read. Your other devices ask for the same passphrase.';
}
export function openSettings() {
  if (isSmall()) setSide(true);                                                     // on a phone the sidebar makes room for the dialog
  showKeys(false); forgetLines();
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
// service, or the row of an added AI under Your AI services (the form to add one, when it is gone). Says when it is there.
export function openKeyFor(p) {
  const P = PROVIDERS[p];
  return openSettingsAt(p === 'local' ? 'fLocal' : P ? 'key-' + p : 'svcOwnAddress');
}
// The fields show what the settings hold: the keys and the local model, except what was typed there and not saved, and
// the fields bound to one setting each, except the one with the focus. The Encryption row shows the lock as it is now,
// which another device may have set or removed.
export function paintStaticFields() {
  const show = (id, v) => { const f = $(id); if (f && !isUnsaved(id) && f !== document.activeElement) f.value = v; };
  fields().forEach(p => { show('key-' + p, S.keys[p] || ''); paintBadge(p); });
  show('fLocal', S.localUrl); show('fLocalKey', S.localKey);
  paintTurnOff();
  paintFields(); paintLock();
}
// Locked: the keys leave the fields as they left the settings, also a key that was typed and not saved, here, on the
// card of a service or in the forms of an added AI (Another AI and its Replace key, which features/services.js draws
// and keeps what is typed in, until it hears that the keys were emptied), as it cannot be kept sealed, which is said.
// Unlocked, Settings shows the saved keys again when it opens.
export function emptyKeyFields() {
  const typed = unsavedIds().length > 0 || [...document.querySelectorAll('#svcOwnKey, #svcEdit.is-key')].some(f => f.value.trim() !== '');
  discardUnsaved(); showKeys(false); paintStaticFields();
  document.querySelectorAll('#settings input.is-key, #settings input[type=password]').forEach(f => { f.value = ''; });
  emit('keys-emptied');
  if (typed) toast('Key not saved');
}
// Models & keys shows what a key, an address or a service changed, where Settings shows that page: its boxes are filled
// again, and the control that had the focus keeps it (found again by its id, with the cursor where it stood), or else
// instead gets it (an id, or a function that finds the element after the fill).
export async function repaintModels(instead) {
  if (!$('settings').open || pageWith('setMine') !== setTab) return;
  const a = document.activeElement, id = a && a !== document.body ? a.id : '';
  let at = null; try { if (a && a.tagName === 'INPUT') at = [a.selectionStart, a.selectionEnd]; } catch {}
  await refreshTab();
  const now = document.activeElement;
  if (now && now !== document.body && now.isConnected) return;
  const back = id && $(id), to = back || (typeof instead === 'function' ? instead() : instead && $(instead));
  if (!to) return;
  to.focus({ preventScroll: true });
  if (back && at && at[0] != null) try { to.setSelectionRange(at[0], at[1]); } catch {}
}
// The fields of the dialog that stand for one setting each save themselves (ui/settings-save.js).
export function bindStaticFields() {
  bindField($('fName'), { label: 'Your name', get: () => S.name, set: v => { S.name = v; paintUser(); }, parse: v => v.trim() });
  // Instructions that change take the names the privacy mask found in them along (features/mask.js hears it).
  bindField($('fSystem'), { label: 'Instructions for every chat', get: () => S.system, set: v => { if (v !== S.system) emit('own-text-gone', S.system); S.system = v; } });
  bindField($('fMax'), { label: 'Longest Claude reply', get: () => S.maxTokens, set: v => { S.maxTokens = v; }, min: 256, max: 64000, step: 256 });
  bindField($('fTitles'), { label: 'Name chats automatically', get: () => S.autoTitle, set: v => { S.autoTitle = v; } });
  bindField($('fFiles'), { label: 'Ask models to name the files they write', get: () => S.fileHint, set: v => { S.fileHint = v; } });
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
export const settingsEntry = () => ({ label: 'Settings', sub: 'Models and keys, memory, appearance, privacy', icon: I.gear, dialog: true,
  run: () => openSettingsHome() });
const cleanLocal = v => { v = v.trim().replace(/\/+$/, ''); if (!v) return ''; if (!/^https?:\/\//i.test(v)) v = 'http://' + v; try { const u = new URL(v); if (u.pathname === '/' || u.pathname === '') v = u.origin + '/v1'; } catch {} return v; };
// A check takes a while, and the field can change meanwhile. Every check of a key ('key-openai') or of the local model
// ('local') gets a number, and so does every step that saves or discards what was typed there: a check that ends after
// such a step changes nothing. One that ends after the field was typed in again saves nothing either, and says so.
const checks = new Map();
const nextCheck = id => { const n = (checks.get(id) || 0) + 1; checks.set(id, n); return n; };
// A check that ends after Lock now saves nothing: unlocking puts the saved keys back over the locked app. What was typed
// is not kept either (Lock now empties the key fields, and said Key not saved), and its line no longer says Checking.
const lockedMeanwhile = line => { if (!SYNC.paused()) return false; say(line, '', ''); return true; };

/* ---------------- the local model ---------------- */

// The local model's block of the dialog: index.html holds its controls, so that the page data finds it by #fLocal, and
// here they become rows. The address with Check connection, the presets and the status line; the key with its own
// label; how to let this page connect, in a fold.
function localRows() {
  const block = $('fLocal').closest('[data-part]'), presets = block.querySelector('.preset-row'), help = $('localHelp');
  const address = el('div', 'key-field'), key = el('div', 'key-field');
  address.append($('fLocal'), $('check-local')); key.append($('fLocalKey'));
  const { row } = settingRow({ name: 'Local model', desc: 'The address of a model server on this computer, such as Ollama or LM Studio.', control: [address, presets], stacked: true, status: 'status-local' });
  const { row: keyRow2 } = settingRow({ name: 'API key, only if your server asks for one', control: key, stacked: true });
  block.textContent = ''; block.append(row, keyRow2, moreFold(help, 'If it does not connect'));
}
// Turn off (the preset without an address) is there only while a local model is connected.
function paintTurnOff() { const b = document.querySelector('[data-preset=""]'); if (b) b.hidden = !S.localUrl; }

// The local model: the address (and a key, when its server asks for one) is checked with its server, then saved. Says
// whether it was saved.
export async function checkLocal() {
  const url = cleanLocal($('fLocal').value), key = $('fLocalKey').value.trim();
  if (!url) { say('status-local', 'bad', 'Fill in the address of your local server first.'); return false; }
  $('fLocal').value = url; say('status-local', 'busy', 'Connecting');
  const run = nextCheck('local'), over = () => checks.get('local') !== run || lockedMeanwhile('status-local') || localChanged(url, key);
  try {
    const list = await fetchModels('local', key, url);
    if (over()) return false;
    keepLocal(url, key, list);
    say('status-local', list.length ? 'ok' : 'warn', list.length ? `Connected and saved. ${count(list.length)} found: ${list.slice(0, 4).map(m => m.id).join(', ')}${list.length > 4 ? '…' : ''}` : 'Connected and saved, but no models are loaded on the server yet.');
    return true;
  } catch (e) {
    if (over()) return false;
    // That the server does not let this page connect is the most likely cause: the fold under the key says what to do.
    const was = S.localUrl; S.localUrl = url; const why = e.name === 'TypeError' ? `Could not connect to ${url}.` : explain(e, 'local'); S.localUrl = was;
    say('status-local', 'bad', why, { label: 'Save anyway', run: () => {
      if (localChanged(url, key)) return;
      keepLocal(url, key); say('status-local', '', 'Address saved without a check.'); refocus('check-local');
    } });
    return false;
  }
}
// The address or its key is not what was checked any more: the line says so, and the fields stay marked as not saved.
function localChanged(url, key) {
  const now = $('fLocal').value.trim(); if (now === url && $('fLocalKey').value.trim() === key) return false;
  say('status-local', '', `The ${now === url ? 'key' : 'address'} changed since you checked it. Check it again.`);
  typedLocal('fLocal'); typedLocal('fLocalKey');
  return true;
}
function keepLocal(url, key, list) {
  nextCheck('local');
  S.localUrl = url; S.localKey = key; if (list) S.models.local = list; else if (!url) delete S.models.local;
  noteKept(saveSettings()); clearUnsaved('fLocal'); clearUnsaved('fLocalKey');
  paintTurnOff(); paintUser(); ensureModel(); refreshModels();
  repaintModels();
}
// What is typed in the address or its key is not saved until it is checked (or Turn off empties it). Save key in the
// foot keeps it without a check.
function typedLocal(id) {
  const f = $(id), saved = () => (id === 'fLocal' ? S.localUrl : S.localKey) || '';
  if (f.value.trim() === saved()) { clearUnsaved(id); return; }
  markUnsaved(id, id === 'fLocal' ? 'local model address' : 'local model key',
    { discard: () => { nextCheck('local'); f.value = saved(); say('status-local', '', ''); }, save: saveLocalAsTyped });
}
function saveLocalAsTyped() {
  const url = cleanLocal($('fLocal').value); $('fLocal').value = url;
  keepLocal(url, $('fLocalKey').value.trim()); say('status-local', '', url ? 'Address saved without a check.' : 'Local model turned off.');
}
// Turn off: there is no local model from now on (its key stays in its field, for the next address).
export function turnOffLocal() { $('fLocal').value = ''; keepLocal('', S.localKey); say('status-local', '', 'Local model turned off.'); }
// A model server Detect found becomes the local model at once, with the models it listed. It answered without a key,
// so the key of the server that was the local model before is not sent to it.
export function useLocal(url, list, name) {
  $('fLocal').value = url; $('fLocalKey').value = '';
  keepLocal(url, '', list);
  say('status-local', 'ok', `${name} is your local model now.`);
}
// An address on this computer, given under Another AI by its address, becomes the local model: it is filled in here,
// checked and saved, as a preset is, and the local model comes into view. Says whether it was saved.
export function useAsLocal(url, key) {
  $('fLocal').value = url; $('fLocalKey').value = key;
  typedLocal('fLocal'); typedLocal('fLocalKey');
  const done = checkLocal();
  openSettingsAt('fLocal');
  return done;
}
// The buttons around the local model: Check connection, Enter in its fields, and the presets. A preset fills in the
// address, checks it and saves it; Turn off empties it at once.
export function wireKeyFields() {
  localRows();
  $('check-local').addEventListener('click', checkLocal);
  ['fLocal', 'fLocalKey'].forEach(id => {
    $(id).addEventListener('input', () => typedLocal(id));
    $(id).addEventListener('keydown', e => { if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); checkLocal(); } });
  });
  document.querySelectorAll('[data-preset]').forEach(b => b.addEventListener('click', () => {
    if (!b.dataset.preset) { turnOffLocal(); $('fLocal').focus(); return; }          // the button hides: the address keeps the focus
    $('fLocal').value = b.dataset.preset; checkLocal();
  }));
  paintTurnOff();
}

/* ---------------- keys ---------------- */

// Why a key did not pass its check, said where it was typed: the service refused it (a chat says that its own way,
// chat/api.js explain), the service could not be reached, or what explain makes of the rest, without its advice to
// choose Retry: the line has Check key and Save anyway, no Retry (chat/api.js withoutRetry).
export function keyProblem(e, p) {
  if (e.status === 401 || (e.status === 400 && /api.?key/i.test(e.message || ''))) return keyRefused(p);
  if (e.name === 'TypeError') return `Could not reach ${PROVIDERS[p].name}. Try again in a moment.`;
  return withoutRetry(explain(e, p, 'key'));
}
// A key is saved by checking it with its service. A failed check says why and offers to save it all the same; an emptied
// field asks before the key is removed. With Claude included by this site, an empty Anthropic field checks that key.
export async function checkKey(p) {
  const id = 'key-' + p, line = 'status-' + p, key = $(id).value.trim();
  if (!key && S.keys[p]) { removeKey(p); return; }
  if (!key && p !== 'anthropic') { say(line, 'bad', 'Paste a key first.'); return; }
  const run = nextCheck(id), over = () => checks.get(id) !== run || lockedMeanwhile(line) || keyChanged(p, key);
  say(line, 'busy', 'Checking');
  // An empty Anthropic field checks the key this site includes, when the site has a road to Claude (core/claude-route.js).
  const site = key ? null : await claude.find().then(() => claude.road(''));
  if (over()) return;
  if (!key && !site) { say(line, 'bad', 'Paste a key first.'); return; }
  try {
    const list = site ? await fetchModels(p, site.key, site.base) : await tryKey(p, key, PROVIDERS[p].base);
    if (over()) return;
    if (site) { S.models[p] = list; say(line, 'ok', 'Included key works.'); return; }
    keepKey(p, key, list).then(onceDrawn(p, () => say(line, 'ok', `Key works and is saved. ${modelsOf(p, list.length)}.`)));
  } catch (e) {
    if (over()) return;
    // Save anyway has an id, so that it keeps the focus when the row of Gemini or OpenRouter is drawn anew, until the
    // words that take its place are said.
    const anyway = () => {
      if (keyChanged(p, key)) return;
      keepKey(p, key).then(onceDrawn(p, () => { say(line, '', 'Key saved without a check.'); refocus('check-' + p); }));
    };
    say(line, 'bad', keyProblem(e, p), key && { label: 'Save anyway', id: 'anyway-' + p, run: anyway });
  }
}
// The key in the field is not the one that was checked any more: the line says so, and the field stays marked.
function keyChanged(p, key) {
  const f = $('key-' + p); if (!f || f.value.trim() === key) return false;
  say('status-' + p, '', 'The key changed since you checked it. Check it again.'); typedKey(p);
  return true;
}
// Keeps a key, with the models it gives when they are known. A service that was not ready before is added by it, which
// a toast repeats, as the person may close Settings before reading it.
function keepKey(p, key, list) {
  const added = !ready(p);
  nextCheck('key-' + p); S.keys[p] = key; if (list) S.models[p] = list;
  noteKept(saveSettings()); clearUnsaved('key-' + p); paintBadge(p);
  paintUser(); ensureModel(); refreshModels();
  if (added) toast(`${PROVIDERS[p].name} added. Pick it with the model button below the message box.`);
  return repaintModels();
}
async function removeKey(p) {
  const own = p === 'anthropic' && claude.state === 'found';            // Claude stays, with the key this site includes
  if (!(await confirmDialog(own ? 'Remove your Anthropic key?' : `Remove the ${PROVIDERS[p].name} key?`,
    own ? 'Your own key is removed from Sleutel; Claude stays included on this site. Your chats stay as they are.' : 'Its key is removed from Sleutel. Your chats stay as they are.', 'Remove'))) return;
  forgetKey(p);
}
// Takes a key away, with the models it gave (the list of Claude stays while this site includes it), and says so once the
// row of the key is drawn anew. instead: where the focus goes when the control that had it is gone (see repaintModels).
export function forgetKey(p, instead) {
  nextCheck('key-' + p); delete S.keys[p]; if (p !== 'anthropic') delete S.models[p];
  noteKept(saveSettings()); clearUnsaved('key-' + p); paintBadge(p);
  shownKeys.delete('key-' + p);                                       // Show key showed that key; the next one is hidden again
  const f = $('key-' + p); if (f) { f.value = ''; f.type = keyType(f.id); }
  paintUser(); ensureModel(); refreshModels();
  repaintModels(instead).then(onceDrawn(p, () => say('status-' + p, '', 'Key removed.')));
}
// A key that is typed is not saved yet: its page gets a dot and the foot says so, until it is checked, saved with Save key
// in the foot (without a check; an emptied field asks before the key is removed) or discarded. The field may have been
// drawn anew since (Gemini and OpenRouter), so it is looked up each time; as after a check, what Save key comes to is
// said once its row is drawn anew.
function typedKey(p) {
  const id = 'key-' + p, f = () => $(id), saved = () => S.keys[p] || '';
  if (!f() || f().value.trim() === saved()) { clearUnsaved(id); return; }
  markUnsaved(id, `${PROVIDERS[p].name} key`, {
    discard: () => { nextCheck(id); if (f()) f().value = saved(); say('status-' + p, '', ''); },
    save: () => {
      const key = f() ? f().value.trim() : ''; if (!key) { removeKey(p); return; }
      keepKey(p, key).then(onceDrawn(p, () => say('status-' + p, '', 'Key saved without a check.')));
    } });
}
