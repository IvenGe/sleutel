// Passwords & keys (Settings): every key and password Sleutel keeps, in one place. Its two boxes, from top to bottom:
//   setVault       the search over the page (#vaultSearch), and Keys Sleutel uses: the keys of the AI services, of the
//                  local model and of the connectors, each with where it is used, Copy, and Show, Replace and Remove
//   setPasswords   Saved passwords (logins and notes, kept only encrypted with the passphrase), and Safety: the
//                  switches of S.vaultOpts and where the passwords are kept
// A key is replaced and removed where Models & keys does it (features/services.js), a token in the editor of its
// connector: nothing about a key is done in two ways. Saved passwords are read and changed only through
// core/passwords.js. Between them stands the sandbox secrets section (sandbox/secrets.js), which comes later, and under
// them the move to and from other password managers (features/vault-import.js).
import { I } from '../core/icons.js';
import { $, el } from '../core/dom.js';
import { app } from '../core/app.js';
import { ACCT } from '../core/storage.js';
import { PIDS, PROVIDERS } from '../core/providers.js';
import { S } from '../core/settings.js';
import { SYNC } from '../core/sync.js';
import { canKeep, dropItem, listItems, putItem } from '../core/passwords.js';
import { confirmDialog, toast } from '../ui/toast.js';
import { showModal } from '../ui/dialog.js';
import { openEditor } from '../ui/editor.js';
import { keyFor } from '../ui/lock.js';
import { openSettingsAt, refreshPart } from '../ui/settings-pages.js';
import { saveSetting } from '../ui/settings-save.js';
import { settingList, settingRow, settingSection, switchEl } from '../ui/controls.js';
import { editConnector } from './connectors.js';
import { removeLabel, removeService, replaceKey } from './services.js';
import { openImport } from './vault-import.js';

const SHOW_MS = 20000;                    // Show shows a key or a password this long
const CLEAR_MS = 30000;                   // a copy is cleared from the clipboard after this long, when that is on
const TRUST_MS = 5 * 60000;               // a passphrase typed here is not asked again for this long
const show = (n, on) => { n.hidden = !on; n.style.display = on ? '' : 'none'; };     // as ui/controls.js hides a row
const lost = () => { const a = document.activeElement; return !a || a === document.body || !a.isConnected || !!a.closest('dialog:not([open])'); };
const synced = () => SYNC.on() || !!ACCT;

/* ---------------- the safety settings ---------------- */

// S.vaultOpts holds only what was switched; the rest is the default. It is made the first time a switch is used.
// warnSend has no switch on the page yet: the warning before a password is sent in a message comes later, with
// chat/send.js, and until a message is checked no switch may say that it is (see safetySection).
const DEFAULTS = { askPassphrase: false, clearClipboard: false, warnSend: true };
const opt = k => { const o = S.vaultOpts; return o && typeof o[k] === 'boolean' ? o[k] : DEFAULTS[k]; };
// What saveSetting writes and undoes, one per switch, so that Undo in the foot knows it (and its switch, by el.id).
const SETTING = Object.fromEntries([
  ['askPassphrase', 'vaultAskPass', 'Ask for my passphrase before showing or copying a password'],
  ['clearClipboard', 'vaultClearClip', 'Clear the clipboard after copying'],
  ['warnSend', 'vaultWarnSend', 'Warn before sending a password in a message'],
].map(([k, id, label]) => [k, { label, el: { id }, get: () => opt(k), set: v => { S.vaultOpts = { ...(S.vaultOpts || {}), [k]: !!v }; } }]));

/* ---------------- the passphrase, before a password shows ---------------- */

// The passphrase is asked before a saved password is shown, copied or edited when that is switched on (and only while
// encryption is on). It is checked as the unlock of ui/lock.js checks it (as typed, and else without the spaces at its
// ends): the key it makes opens the lock's check. Once it was typed it is not asked again for 5 minutes, as long as the
// app is not locked in between (a new key then).
let trusted = { until: 0, key: null };
async function opens(pass) { return !!S.lock && !!pass && !!(await keyFor(pass, S.lock)); }
function askFirst(verb) {
  if (!opt('askPassphrase') || !S.lock) return Promise.resolve(true);
  if (Date.now() < trusted.until && trusted.key === app.vaultKey) return Promise.resolve(true);
  return askPassphrase(verb);
}
// The dialog that asks for it, over Settings. Its button says what comes after (Show, Copy, Edit). Gives whether the
// passphrase was right; Cancel and Esc give false, and so does a close from elsewhere (the lock closes every dialog).
function checkDialog() {
  let d = $('vaultCheck'); if (d) return d;
  d = el('dialog'); d.id = 'vaultCheck'; d.setAttribute('aria-labelledby', 'vaultCheckTitle'); d.style.width = 'min(420px,calc(100vw - 32px))';
  d.innerHTML = '<form class="dlg" method="dialog" novalidate><div class="dlg-head"><h2 id="vaultCheckTitle">Type your passphrase</h2></div>'
    + '<div class="dlg-body"><div class="field"><label for="vaultCheckPass">Passphrase</label><input class="input" id="vaultCheckPass" type="password" autocomplete="current-password" aria-describedby="vaultCheckHelp">'
    + '<p class="key-status bad" id="vaultCheckErr" role="alert"></p><p class="help" id="vaultCheckHelp">Once typed, it is not asked again for 5 minutes.</p></div></div>'
    + '<div class="dlg-foot"><button class="btn" id="vaultCheckNo" type="button">Cancel</button><button class="btn btn-primary" id="vaultCheckGo" type="submit"></button></div></form>';
  document.body.appendChild(d);
  return d;
}
let asking = null;
function askPassphrase(verb) {
  if (asking) return asking;
  const d = checkDialog(), form = d.querySelector('form'), inp = $('vaultCheckPass'), err = $('vaultCheckErr'), go = $('vaultCheckGo');
  inp.value = ''; err.textContent = ''; go.textContent = verb; go.disabled = false;
  asking = new Promise(resolve => {
    const end = ok => {
      form.onsubmit = null; $('vaultCheckNo').onclick = null; d.oncancel = null; d.onclose = null;
      inp.value = ''; asking = null; if (d.open) d.close(); resolve(ok);
    };
    form.onsubmit = async e => {
      e.preventDefault(); if (go.disabled) return;
      go.disabled = true; err.textContent = '';
      const ok = await opens(inp.value);
      go.disabled = false;
      if (!d.open) return;
      if (ok) { trusted = { until: Date.now() + TRUST_MS, key: app.vaultKey }; end(true); return; }
      err.textContent = 'That passphrase does not unlock the vault.'; inp.select();
    };
    $('vaultCheckNo').onclick = () => end(false);
    d.oncancel = e => { e.preventDefault(); end(false); };
    // The browser sends the close a moment later: a close of an earlier question that comes once this one is open is left out.
    d.onclose = () => { if (!d.open) end(false); };
    showModal(d);
    inp.focus();
  });
  return asking;
}

/* ---------------- copying, and showing for a moment ---------------- */

// Copies text and says so. Where the browser has no clipboard for the page (an address without https), the old way
// of copying is tried, and the clipboard cannot be emptied later: with Clear the clipboard on, the toast says so. Else,
// with that switch on, it is emptied after 30 seconds, unless something was copied here since (with the switch on or
// off: a later copy is never emptied by the timer of an earlier one); a browser that is not in front empties it once
// it is.
const NO_CLEAR = 'On this address the clipboard cannot be cleared.';
let copies = 0;
async function copy(text, said) {
  let ok = false;
  try { await navigator.clipboard.writeText(text); ok = true; } catch { ok = copyByHand(text); }
  if (!ok) { toast('Could not copy: the browser did not allow it.'); return; }
  const n = ++copies;
  if (!opt('clearClipboard')) { toast(said); return; }
  if (!navigator.clipboard) { toast(`${said}. ${NO_CLEAR}`); return; }
  toast(said);
  setTimeout(() => {
    if (n !== copies) return;
    const wipe = () => n === copies && navigator.clipboard ? navigator.clipboard.writeText('') : Promise.resolve();
    wipe().catch(() => addEventListener('focus', () => { wipe().catch(() => {}); }, { once: true }));
  }, CLEAR_MS);
}
function copyByHand(text) {
  const had = document.activeElement, t = el('textarea', 'sr'), host = $('settings').open ? $('settings') : document.body;
  t.value = text; t.readOnly = true; host.appendChild(t); t.select();
  let ok = false; try { ok = document.execCommand('copy'); } catch {}
  t.remove(); if (had && had.isConnected) had.focus({ preventScroll: true });
  return ok;
}

// What Show shows, by the id of its row, and for how long: a list drawn anew shows it again until its time is up. All
// of it goes when Settings closes. The value stands in its row as plain text, not in a live region, which a screen
// reader would read out again each time the row is drawn anew: that it shows, and for how long, a toast says once.
const shown = new Map();                  // row id -> timer
const secrets = new Map();                // row id -> the key or password the row stands for, as the last fill drew it
function paintShown(row) {
  const main = row && row.querySelector('.pn-main'); if (!main) return;
  let code = main.querySelector('.vault-shown');
  const value = shown.has(row.id) ? secrets.get(row.id) : '';
  if (!value) { if (code) code.remove(); return; }
  if (!code) { code = el('code', 'vault-shown'); main.appendChild(code); }
  code.textContent = value;
}
function hide(id) { clearTimeout(shown.get(id)); shown.delete(id); paintShown($(id)); }
// what: 'Key', 'Token' or 'Password', for the toast.
function showFor(id, what) {
  clearTimeout(shown.get(id));
  shown.set(id, setTimeout(() => hide(id), SHOW_MS));
  paintShown($(id));
  toast(`${what} shown for 20 seconds`);
}
const toggle = (id, what) => shown.has(id) ? hide(id) : showFor(id, what);

// The editor keeps nothing of what it showed once it closed (saved, cancelled or deleted): its fields are emptied, so
// that no password, note or token stays in the page, also not after Lock now, which empties the fields of Settings
// only. Called right after the editor opened. The close of an earlier editor can come after this one opened (the
// browser sends it a moment later): it leaves these fields alone while they are still the ones on screen.
function forgetOnClose() {
  const d = $('editor'), fields = [...$('edBody').querySelectorAll('input, textarea')];
  const wipe = () => {
    if (d.open && fields.some(f => f.isConnected)) return;
    d.removeEventListener('close', wipe);
    for (const f of fields) f.value = '';
  };
  d.addEventListener('close', wipe);
}

/* ---------------- the search ---------------- */

// One search for the whole page: it leaves the rows of every list on it that hold what is typed (their names and where
// they are used, never a key or a password), and says No match in a list where none does.
let query = '', searchBox = null;
function searchField() {
  if (searchBox) { const i = searchBox.querySelector('input'); if (i.value !== query) i.value = query; return searchBox; }
  const l = el('label', 'list-search vault-search'), sr = el('span', 'sr'), inp = el('input'), label = 'Search keys and passwords';
  inp.type = 'search'; inp.id = 'vaultSearch'; inp.placeholder = label; inp.autocomplete = 'off'; inp.spellcheck = false; sr.textContent = label;
  l.insertAdjacentHTML('afterbegin', I.search.replace(/width="18" height="18"/, 'width="16" height="16"')); l.append(sr, inp);
  inp.addEventListener('input', () => { query = inp.value; find(); });
  inp.addEventListener('keydown', e => { if (e.key === 'Escape' && inp.value) { e.preventDefault(); inp.value = query = ''; find(); } });
  return searchBox = l;
}
function find() {
  const page = $('setVault') && $('setVault').closest('.set-sec'), q = query.trim().toLowerCase();
  if (!page) return;
  for (const wrap of page.querySelectorAll('.set-list-wrap')) {
    const list = wrap.querySelector('.set-list'), none = wrap.querySelector(':scope > .list-empty');
    if (!list) continue;                                  // an empty list keeps its own line
    let hits = 0;
    for (const row of list.querySelectorAll('.pn-row')) {
      // A row of another list (the sandbox secrets) is found by its name and the line under it, not by a value it shows.
      const words = row.dataset.words || [...row.querySelectorAll('.pn-main > b, .pn-main > span')].map(n => n.textContent).join(' ').toLowerCase();
      const hit = !q || words.includes(q);
      show(row, hit); if (hit) hits++;
    }
    show(list, hits > 0);
    if (none) { show(none, !hits); if (!hits) none.textContent = `No match for “${query.trim()}”`; }
  }
}
const wordsOf = (...parts) => parts.filter(Boolean).join(' ').toLowerCase();

/* ---------------- drawing the page again ---------------- */

// The page is drawn anew after a change made here. The control that had the focus has it again when it is drawn anew
// (by its id); else instead gets it (an element, its id, or a function that finds it), as on Models & keys.
async function repaint(instead) {
  const a = document.activeElement, id = a && a !== document.body ? a.id : '';
  await refreshPart('setVault');
  if (!lost()) return;
  const to = (id && $(id)) || (typeof instead === 'function' ? instead() : typeof instead === 'string' ? $(instead) : instead);
  if (to) to.focus({ preventScroll: true });
}
// A change that a dialog makes (Delete in the editor) is drawn when that dialog closes: the focus it should get then is
// noted here, and given by the fill that finds it lost, within a few seconds.
let wish = null;
function land() {
  if (!wish) return;
  if (Date.now() > wish.until) { wish = null; return; }
  if (!lost()) return;
  const to = wish.to(); wish = null;
  if (to) to.focus({ preventScroll: true });
}
const rowsOf = prefix => [...document.querySelectorAll(`#settings .pn-row[id^="${prefix}"]`)];
// The ⋯ of the row at a place of a list, or of the last row when the list got shorter.
const menuAt = (prefix, at) => { const rows = rowsOf(prefix), r = rows[Math.min(at, rows.length - 1)]; return r ? r.querySelector('.row-menu') : null; };
// Each row of a list gets the id of what it stands for (prefix + its data-key), and its ⋯ that id + '-more', so that a
// way into Settings finds the row, and the focus finds the ⋯ again when the list is drawn anew.
function named(wrap, prefix) {
  wrap.querySelectorAll('.pn-row[data-key]').forEach(r => { r.id = prefix + r.dataset.key; const m = r.querySelector('.row-menu'); if (m) m.id = r.id + '-more'; paintShown(r); });
  return wrap;
}

// Settings closing ends what was shown and what was searched; the Encryption row turning encryption on or off (here,
// on Security or on another device) draws this page anew when it is open.
let watching = false;
function watch() {
  if (watching) return; watching = true;
  $('settings').addEventListener('close', () => {
    for (const id of [...shown.keys()]) hide(id);
    query = ''; if (searchBox) searchBox.querySelector('input').value = '';
    // The browser sends this a moment after the dialog closed: Settings may be open again by then, drawn with what was
    // searched before, which goes as well.
    if ($('settings').open) find(); else secrets.clear();
  });
  const row = $('lockRow');
  if (row) new MutationObserver(() => {
    if (!$('settings').open) return;
    const was = document.activeElement && document.activeElement.id === 'vaultEncrypt';
    repaint(was ? 'vaultAdd' : null);
  }).observe(row, { attributes: true, attributeFilter: ['data-lock'] });
}

/* ---------------- Keys Sleutel uses ---------------- */

// A key as the row shows it: the start its kind of key has (sk-…), and its last 4 characters when it is long enough
// that they say little about the rest.
function masked(value, hint) {
  const start = String(hint || '').split('…')[0], head = start && value.startsWith(start) ? start : '';
  return head + '…' + (value.length >= 16 ? value.slice(-4) : '');
}
const USED = { anthropic: 'chats with Claude models', openai: 'chats with OpenAI models, pictures, speech to text' };
const usedBy = p => 'Used by: ' + (USED[p] || (PROVIDERS[p].own ? `chats with the models of ${PROVIDERS[p].name}` : `chats with ${PROVIDERS[p].name} models`));
// The keys Sleutel keeps: of the services (in the order of the model menu), of the local model, and of the connectors.
// A connector is found again by its id, or by its place when it has none (cid '').
function keysKept() {
  const out = [];
  for (const p of PIDS) {
    const v = S.keys && S.keys[p];
    if (typeof v === 'string' && v && PROVIDERS[p]) out.push({ key: p, p, name: PROVIDERS[p].name, value: v, hint: PROVIDERS[p].hint, used: usedBy(p), what: 'key' });
  }
  if (typeof S.localKey === 'string' && S.localKey) {
    out.push({ key: 'local', name: 'Local model', value: S.localKey, used: S.localUrl ? 'Used by: chats with your local model' : 'Not in use: the local model is off', what: 'key' });
  }
  (Array.isArray(S.connectors) ? S.connectors : []).forEach((c, i) => {
    if (c && typeof c.token === 'string' && c.token) {
      out.push({ key: 'connector-' + (c.id || i), cid: c.id || '', at: i, cname: c.name, name: `${c.name} connector`, value: c.token,
        used: c.on ? 'Used by: chats, while the connector is on' : 'Not in use: the connector is off', what: 'token' });
    }
  });
  return out;
}
const connectorOf = k => (Array.isArray(S.connectors) ? S.connectors : []).find((x, i) => !!x && (k.cid ? x.id === k.cid : i === k.at)) || null;
// The key a row stands for, as it is kept now: a row holds no key itself (see keyRow).
const keyOf = k => k.p ? S.keys && S.keys[k.p] : k.what === 'token' ? (connectorOf(k) || {}).token : S.localKey;
// Replace goes where the key is typed: the key field of the service on Models & keys (features/services.js), the key of
// the local model there, or the editor of the connector, with the token selected, so that what is pasted takes its place.
async function replace(k) {
  if (k.p) { await replaceKey(k.p); return; }
  if (k.what === 'token') {
    const c = connectorOf(k); if (!c) return;
    editConnector(c); forgetOnClose();
    const f = $('ed-token'); if (f) { f.focus(); f.select(); }
    return;
  }
  await openSettingsAt('fLocalKey');
  const f = $('fLocalKey'); if (f && document.activeElement === f) f.select();
}
// Remove asks what Models & keys asks, and removes the key there; this page is drawn anew without it, with the focus on
// the ⋯ of the row that took its place.
async function remove(k) {
  const at = rowsOf('vault-key-').findIndex(r => r.id === 'vault-key-' + k.key);
  await removeService(k.p);
  if (PROVIDERS[k.p] && S.keys[k.p]) return;                        // the answer was no
  await repaint(() => menuAt('vault-key-', at) || $('vaultSearch'));
}
// Copy takes the key as it is kept when it is clicked; one that went meanwhile is not copied, and the page is drawn anew.
function copyKey(k) {
  const v = keyOf(k);
  if (typeof v !== 'string' || !v) { toast('It is no longer saved.'); repaint('vaultSearch'); return; }
  copy(v, k.what === 'token' ? 'Token copied' : 'Key copied');
}
// A row and its buttons hold no key (value goes only into its line, masked, and into what Show shows), so that a row
// left in the page, with Settings closed or Sleutel locked, keeps none. Remove has the name Models & keys gives it.
function keyRow({ value, ...k }) {
  const id = 'vault-key-' + k.key, what = k.what === 'token' ? 'Token' : 'Key';
  secrets.set(id, value);
  return {
    key: k.key, name: k.name, detail: `${masked(value, k.hint)} · ${k.used}`, data: { words: wordsOf(k.name, k.used) },
    actions: [{ label: 'Copy', ariaLabel: k.what === 'token' ? `Copy the token of the ${k.cname} connector` : `Copy the ${k.name} key`, run: () => copyKey(k) }],
    menu: () => [
      { label: shown.has(id) ? 'Hide' : 'Show', run: () => toggle(id, what) },
      { label: 'Replace', run: () => replace(k) },
      ...(k.p ? [{ label: removeLabel(k.p), danger: true, run: () => remove(k) }] : []),
    ],
  };
}
function fillKeys(box) {
  watch();
  const search = searchField();
  for (const n of [...box.childNodes]) if (n !== search) n.remove();         // the search keeps the focus and what is typed
  if (search.parentNode !== box) box.prepend(search);
  [...secrets.keys()].filter(id => id.startsWith('vault-key-')).forEach(id => secrets.delete(id));
  const keys = keysKept(), sec = settingSection({ id: 'vaultKeys', title: 'Keys Sleutel uses', count: keys.length });
  sec.appendChild(named(settingList({ id: 'vaultKeys', columns: ['Key'], rows: keys.map(keyRow), search: false,
    empty: 'No keys yet. The keys of your AI services are added in Models & keys.' }), 'vault-key-'));
  box.appendChild(sec);
  find(); land();
}

/* ---------------- Saved passwords ---------------- */

// An address that may be opened from here: http or https, without a name and password in it. An address without a
// scheme (example.com, example.com:8443/login) is taken as https. '' for anything else (javascript:, mailto:, an app).
function siteOf(url) {
  const t = String(url || '').trim(); if (!t) return '';
  const scheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(t) || /^[a-z][a-z0-9+.-]*:(?!\d)/i.test(t);
  let u; try { u = new URL(scheme ? t : 'https://' + t); } catch { return ''; }
  return /^https?:$/.test(u.protocol) && !u.username && !u.password ? u.href : '';
}
const hostOf = url => { const s = siteOf(url); return s ? new URL(s).host : ''; };
const nameOf = x => x.name || hostOf(x.url) || x.url || (x.kind === 'note' ? 'Untitled note' : 'Untitled');
const byName = (a, b) => nameOf(a).localeCompare(nameOf(b), undefined, { sensitivity: 'base' });
// The item as it is kept now, or null when it went meanwhile (deleted on another device); then the page is drawn anew.
function now(x) {
  const y = listItems().find(i => i.id === x.id);
  if (!y) { toast('It is no longer saved.'); repaint('vaultAdd'); }
  return y || null;
}
// Opens the website of a login in a new tab, which gets no hold on this one.
function openSite(url) {
  const href = siteOf(url); if (!href) return;
  const a = el('a'); a.href = href; a.target = '_blank'; a.rel = 'noopener noreferrer'; a.click();
}

const LOGIN = [
  { id: 'name', label: 'Name', placeholder: 'example.com' },
  { id: 'url', label: 'Website', type: 'url', placeholder: 'https://example.com/login' },
  { id: 'user', label: 'Username', placeholder: 'alex@example.com' },
  { id: 'pass', label: 'Password', type: 'password', attrs: { autocomplete: 'new-password' } },
  { id: 'note', label: 'Note', type: 'textarea', height: 70 },
];
const NOTE = [{ id: 'name', label: 'Title', placeholder: 'Wi-Fi at home' }, { id: 'note', label: 'Note', type: 'textarea', height: 160 }];
// Add and Edit: the editor with the fields of the kind of item. An item that is edited keeps what the editor does not
// show (a one-time code, what an import brought). opener: what the focus goes back to (the ⋯ of the row, also when the
// passphrase was asked in between). The editor trims what is typed; a password is kept as it was typed, because a
// space at either end is part of it. Once the editor closed, its fields are emptied (forgetOnClose).
function editItem(kind, was, opener = document.activeElement) {
  const note = kind === 'note';
  openEditor({ opener,
    title: was ? (note ? 'Edit note' : 'Edit password') : (note ? 'Add a note' : 'Add a password'), saveLabel: note ? 'Save note' : 'Save password',
    fields: note ? NOTE : LOGIN, values: was || {},
    onSave: v => {
      const pass = note ? '' : $('ed-pass').value;
      if (note && !v.name && !v.note) return ['note', 'Write the note, or give it a title.'];
      if (!note && !v.name && !v.url) return ['name', 'Give it a name, or the address of its website.'];
      if (!note && !pass.trim()) return ['pass', 'Fill in the password.'];
      if (!canKeep()) return 'It could not be saved: encryption is off or Sleutel is locked.';
      if (!putItem({ ...(was || {}), ...v, ...(note ? {} : { pass }), kind, name: v.name || hostOf(v.url) || v.url })) return 'It could not be saved.';
      toast(note ? 'Note saved' : 'Password saved');
    },
    onDelete: was ? async () => {
      const at = rowsOf('vault-item-').findIndex(r => r.id === 'vault-item-' + was.id);
      if (!await deleteItem(was)) return false;
      wish = { until: Date.now() + 5000, to: () => menuAt('vault-item-', at) || $('vaultAdd') };
      return true;
    } : null,
  });
  forgetOnClose();
}
// Delete asks first. Says whether the item was deleted.
async function deleteItem(x) {
  const name = nameOf(x), title = x.kind === 'note' ? `Delete the note “${name}”?` : `Delete the password of ${name}?`;
  if (!await confirmDialog(title, synced() ? 'It is deleted on all your devices.' : 'This cannot be undone.', 'Delete', { danger: true })) return false;
  if (!dropItem(x.id)) { toast('It is no longer saved.'); return true; }
  toast(x.kind === 'note' ? 'Note deleted' : 'Password deleted');
  return true;
}
async function deleteRow(x) {
  const at = rowsOf('vault-item-').findIndex(r => r.id === 'vault-item-' + x.id);
  if (await deleteItem(x)) await repaint(() => menuAt('vault-item-', at) || $('vaultAdd'));
}
// Copy, Show and Edit of a password or a note ask for the passphrase first when that is switched on.
async function copyItem(x) {
  const y = now(x); if (!y || !await askFirst('Copy')) return;
  if (y.kind === 'note') copy(y.note || '', 'Note copied'); else copy(y.pass || '', 'Password copied');
}
async function showItem(x) {
  const id = 'vault-item-' + x.id;
  if (shown.has(id)) { hide(id); return; }
  const y = now(x); if (!y || !await askFirst('Show')) return;
  secrets.set(id, y.pass || ''); showFor(id, 'Password');
}
async function editRow(x) { const opener = document.activeElement, y = now(x); if (y && await askFirst('Edit')) editItem(y.kind, y, opener); }
// A row and its buttons hold no password, note or code of the item (they go only into what Show shows): Copy, Show and
// Edit take the item as it is kept when they are used (now), so that a row left in the page keeps no secret.
function itemRow({ pass, note, totp, ...x }) {
  const id = 'vault-item-' + x.id, name = nameOf(x), hasPass = !!pass;
  secrets.set(id, x.kind === 'note' ? '' : pass || '');
  if (x.kind === 'note') {
    return { key: x.id, name, detail: 'Note', data: { words: wordsOf(name, 'note') },
      actions: [{ label: 'Copy', ariaLabel: `Copy the note ${name}`, disabled: !note, run: () => copyItem(x) }],
      menu: () => [{ label: 'Edit', run: () => editRow(x) }, { label: 'Delete', danger: true, run: () => deleteRow(x) }] };
  }
  return { key: x.id, name, detail: x.user || 'No username', data: { words: wordsOf(name, x.user, hostOf(x.url)) },
    actions: [{ label: 'Copy password', ariaLabel: `Copy password of ${name}`, disabled: !hasPass, run: () => copyItem(x) }],
    menu: () => [
      ...(x.user ? [{ label: 'Copy username', run: () => copy(x.user, 'Username copied') }] : []),
      ...(hasPass ? [{ label: shown.has(id) ? 'Hide password' : 'Show password', run: () => showItem(x) }] : []),
      { label: 'Edit', run: () => editRow(x) },
      ...(siteOf(x.url) ? [{ label: 'Open website', run: () => openSite(x.url) }] : []),
      { label: 'Delete', danger: true, run: () => deleteRow(x) },
    ] };
}
// Encrypt with a passphrase: the button of the Encryption row (ui/lock.js) is the one way to turn it on, so this one
// presses it; the page is drawn anew once encryption is on (watch).
function encrypt() {
  const b = document.querySelector('#lockRow[data-lock="off"] button.btn-primary');
  if (b && !S.lock) b.click(); else openSettingsAt('lockRow');
}
function itemsSection() {
  const title = 'Saved passwords';
  if (!S.lock) {
    const sec = settingSection({ id: 'vaultItems', title }), b = el('button', 'btn btn-small btn-primary');
    b.type = 'button'; b.id = 'vaultEncrypt'; b.textContent = 'Encrypt with a passphrase'; b.addEventListener('click', encrypt);
    sec.appendChild(settingRow({ name: 'Passwords need encryption', desc: 'Saved passwords are only kept encrypted with your passphrase.', control: b }).row);
    return sec;
  }
  if (!canKeep()) {
    const sec = settingSection({ id: 'vaultItems', title });
    sec.appendChild(settingRow({ name: 'Locked', desc: 'Unlock Sleutel with your passphrase to see your saved passwords.' }).row);
    return sec;
  }
  const items = listItems().filter(x => x.kind !== 'secret').sort(byName);
  // The last line opens the import from other password managers (features/vault-import.js).
  const add = [{ label: 'Add a password', run: () => editItem('login') }, { label: 'Add a note', run: () => editItem('note') },
    { label: 'Import from a password manager…', run: () => openImport() }];
  const sec = settingSection({ id: 'vaultItems', title, count: items.length, action: { label: '+ Add ▾', id: 'vaultAdd', menu: add } });
  sec.appendChild(named(settingList({ id: 'vaultItems', columns: ['Name'], rows: items.map(itemRow), search: false,
    empty: 'No saved passwords. Add one, or import them from another password manager.' }), 'vault-item-'));
  return sec;
}

/* ---------------- Safety ---------------- */

// Where saved passwords are kept: in this browser, and on the Sleutel server when this browser syncs with one; sealed
// with the passphrase in both places.
function whereText() {
  const at = synced() ? 'in this browser and on your Sleutel server' : 'in this browser';
  return S.lock ? `${at[0].toUpperCase()}${at.slice(1)}, encrypted with your passphrase. Never sent to an AI service.`
    : `Nowhere yet: once encryption is on, ${at}, encrypted with your passphrase. Never sent to an AI service.`;
}
function switchRow(k, desc, off) {
  const s = SETTING[k], sw = switchEl({ id: s.el.id, checked: opt(k), disabled: off, onChange: v => saveSetting(s, v) });
  return settingRow({ name: s.label, desc, control: sw }).row;
}
// The switch of the warning before a password is sent (warnSend) joins these once a message is checked for one.
function safetySection() {
  const sec = settingSection({ id: 'vaultSafety', title: 'Safety' });
  sec.append(
    switchRow('askPassphrase', S.lock ? 'Once typed, it is not asked again for 5 minutes.' : 'Once encryption is on. Once typed, it is not asked again for 5 minutes.', !S.lock),
    switchRow('clearClipboard', navigator.clipboard ? 'After 30 seconds.' : `After 30 seconds, on an https address. ${NO_CLEAR}`),
    settingRow({ name: 'Where they are kept', desc: whereText(), control: { label: 'Security', id: 'vaultWhere', run: () => openSettingsAt('lockRow') } }).row);
  return sec;
}
function fillPasswords(box) {
  watch();
  box.textContent = '';
  [...secrets.keys()].filter(id => id.startsWith('vault-item-')).forEach(id => secrets.delete(id));
  box.append(itemsSection(), safetySection());
  find(); land();
}

// Its parts of Settings (Passwords & keys), filled every time their page is shown. holds names what they draw, so that
// a way to a key, a password or a switch finds the page before it is drawn.
export const vaultSettings = { box: 'setVault', holds: [/^vault-key-/, 'vaultSearch', 'ss-vaultKeys'], fill: fillKeys };
export const passwordsSettings = { box: 'setPasswords', fill: fillPasswords,
  holds: [/^vault-item-/, 'vaultAdd', 'vaultEncrypt', 'vaultAskPass', 'vaultClearClip', 'vaultWhere', 'ss-vaultItems', 'ss-vaultSafety'] };
