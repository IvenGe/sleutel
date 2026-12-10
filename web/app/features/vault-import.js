// Moving passwords from and to other password managers (Settings › Passwords & keys, its last section). Import… reads
// the export file of another manager in this browser (features/vault-formats.js) and keeps the items picked from it;
// Export… writes a file that other managers import. Nothing leaves the browser: the file is read with a FileReader and
// written as a download. Saved passwords are read and kept only through core/passwords.js.
import { $, el } from '../core/dom.js';
import { PROVIDERS, PIDS } from '../core/providers.js';
import { S } from '../core/settings.js';
import { deriveKey, unseal } from '../core/vault.js';
import { canKeep, listItems, putItems } from '../core/passwords.js';
import { loadScript } from '../files/libs.js';
import { saveFile } from '../files/save.js';
import { badge, settingRow } from '../ui/controls.js';
import { openEditor } from '../ui/editor.js';
import { confirmDialog, toast } from '../ui/toast.js';
import { afterPaint, checkKey } from '../ui/settings.js';
import { openSettingsAt } from '../ui/settings-pages.js';
import { exportName, hostOf, isZip, keysIn, MAPPED, MAX_BYTES, readExport, SOURCES, together, toBitwardenCsv, toBitwardenJson, toBrowserCsv }
  from './vault-formats.js';

// The files the picker offers: the exports, and the files that are refused with what to do instead (an encrypted
// export, a database), which would otherwise never reach their message.
const ACCEPT = '.csv,.json,.zip,.1pux,.xml,.kdbx,.kdb,.pgp,.dash,.1pif,.html,.htm,.txt,.db';
// JSZip is loaded with the page (index.html); this pinned address is used only when that load failed.
const JSZIP = 'https://cdnjs.cloudflare.com/ajax/libs/jszip/3.10.1/jszip.min.js';
const LABEL = Object.fromEntries(SOURCES);
// How to make the export, for each 'From'.
const HOW = {
  bitwarden: 'In the Bitwarden web app choose Settings › Export (in the app: File › Export). Pick .json or .csv, not an encrypted format, and confirm with your master password.',
  '1password': 'In 1Password 8 choose File › Export (on Windows and Linux: the … menu at the top of the sidebar › Export), pick the account and choose 1PUX or CSV.',
  keepassxc: 'In KeePassXC choose Database › Export › XML File… or CSV File…. The XML file also tells which entries are in the Recycle Bin.',
  keepass: 'In KeePass choose File › Export…, then KeePass XML (2.x) or KeePass CSV (1.x). The XML file also tells which entries are in the Recycle Bin.',
  chrome: 'In Chrome open chrome://password-manager/settings and choose Export passwords › Download file. In Edge choose Settings › Passwords › More (…) › Export passwords.',
  firefox: 'Open about:logins in Firefox, choose ••• › Export Passwords…, and confirm with the password of your computer.',
  apple: 'In the Passwords app on a Mac choose File › Export All Passwords to File…. In Safari choose File › Export Browsing Data to File… and pick Passwords: the .zip it gives works too.',
  lastpass: 'In the LastPass browser extension choose Account › Fix a problem yourself › Export vault items › Export data for use anywhere, and confirm with your master password.',
  proton: 'In Proton Pass choose Settings › Export and pick ZIP or CSV, not PGP-encrypted.',
  dashlane: 'In the Dashlane web app choose My account › Settings › Export data › Export to CSV, and import the .zip. The phone apps give several .csv files: choose them together.',
  other: 'Save the list as CSV with a first row that names the columns, such as name, url, username, password and notes. Once it is read, say which column is what.',
};
const howTitle = from => `How to export from ${from === 'other' ? 'another app' : LABEL[from] || 'your password manager'}`;
const FIELD_NAMES = { name: 'Name', url: 'Website', user: 'Username', pass: 'Password', note: 'Note', totp: 'One-time code' };

/* ---------------- words ---------------- */

const count = (n, one, many) => `${n} ${n === 1 ? one : many}`;
const listed = parts => parts.length < 2 ? parts.join('') : `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}`;
const KINDS = [['login', 'login', 'logins'], ['note', 'note', 'notes'], ['secret', 'sandbox secret', 'sandbox secrets']];
const SKIPPED = { card: ['card', 'cards'], identity: ['identity', 'identities'], 'bank account': ['bank account', 'bank accounts'],
  'ID document': ['ID document', 'ID documents'], 'SSH key': ['SSH key', 'SSH keys'], 'Wi-Fi network': ['Wi-Fi network', 'Wi-Fi networks'],
  alias: ['e-mail alias', 'e-mail aliases'], document: ['document', 'documents'], 'no password': ['sign-in without a password', 'sign-ins without a password'],
  deleted: ['deleted item', 'deleted items'], empty: ['empty item', 'empty items'], 'damaged row': ['damaged row', 'damaged rows'], other: ['other item', 'other items'] };
// The reasons that are kinds of items Sleutel does not keep, which the summary explains.
const KIND_REASONS = ['card', 'identity', 'bank account', 'ID document', 'SSH key', 'Wi-Fi network', 'alias', 'document', 'other'];
// What the file holds, in one line: '214 logins and 12 notes. Skipped 3 cards and 1 identity: Sleutel keeps logins,
// notes and keys.'
function summary(r) {
  const n = kind => r.items.filter(x => x.kind === kind).length;
  const found = KINDS.filter(([k]) => n(k)).map(([k, one, many]) => count(n(k), one, many));
  const why = new Map();
  r.skipped.forEach(s => why.set(s.reason, (why.get(s.reason) || 0) + 1));
  const left = [...why].map(([reason, m]) => count(m, ...(SKIPPED[reason] || SKIPPED.other)));
  const head = found.length ? `${listed(found)}.` : 'Nothing in this file can be imported.';
  if (!left.length) return head;
  return `${head} Skipped ${listed(left)}${[...why.keys()].some(k => KIND_REASONS.includes(k)) ? ': Sleutel keeps logins, notes and keys.' : '.'}`;
}
// What the file could not give, said once.
function remarks(r, from) {
  const s = r.said, out = [];
  if (from !== 'other' && r.source && r.source !== 'other' && r.source !== from && LABEL[r.source]) out.push(`This looks like a ${LABEL[r.source]} export.`);
  if (s.deletedUnknown) out.push('This kind of file does not say which items were deleted, so deleted ones may be among these.');
  if (s.attachments) out.push(`${count(s.attachments, 'attachment was', 'attachments were')} not imported: Sleutel keeps no files.`);
  if (s.passkeys) out.push(`${count(s.passkeys, 'passkey', 'passkeys')} cannot be moved to another password manager. Make new ones on those websites.`);
  if (s.unreadable) out.push(`${count(s.unreadable, 'value was', 'values were')} left encrypted by the export and could not be read.`);
  if (s.ansi) out.push('The file is not UTF-8, so it was read as Windows text. Check the names for odd characters.');
  return out;
}
const nameOf = x => x.name || hostOf(x.url) || x.url || (x.kind === 'note' ? 'Untitled note' : 'Untitled');
const detailOf = x => x.kind === 'note' ? 'Note' : x.kind === 'secret' ? 'Sandbox secret' : [x.user || 'No username', hostOf(x.url)].filter(Boolean).join(' · ');
// A key as the preview shows it: its kind (sk-proj-) and its last 4 characters, never the whole key.
const shortKey = key => `${(/^[A-Za-z]+[-_.](?:[a-z0-9]+-){0,2}/.exec(key) || [key.slice(0, 4)])[0]}…${key.slice(-4)}`;
const builtIn = p => !!PROVIDERS[p] && !PROVIDERS[p].own && !PROVIDERS[p].onDevice;

/* ---------------- the section ---------------- */

function fillMove(box) {
  box.textContent = '';
  box.append(
    settingRow({ name: 'Import', desc: 'From Bitwarden, 1Password, KeePass or KeePassXC, your browser, LastPass, Proton Pass, Dashlane or Apple Passwords.',
      control: { label: 'Import…', id: 'vaultImport', run: () => openImport() } }).row,
    settingRow({ name: 'Export', desc: 'A file other password managers can import.', control: { label: 'Export…', id: 'vaultExport', run: () => openExport() } }).row);
}
// Its part of Settings (Passwords & keys, Move to and from other password managers), filled every time the page shows.
export const vaultMoveSettings = { box: 'setVaultMove', holds: ['vaultImport', 'vaultExport'], fill: fillMove };

/* ---------------- encryption first ---------------- */

// Passwords are only kept encrypted (core/passwords.js), so without encryption the dialog asks for it first. The button
// of the Encryption row (ui/lock.js) is the one way to turn it on: this presses it, and its passphrase form takes the
// place of this one. then: what comes once encryption is on.
function needEncryption(title, text, then) {
  openEditor({ title, size: 'l', saveLabel: 'Encrypt with a passphrase', fields: [{ id: 'vmLock', type: 'note', label: text }],
    onSave: () => {
      const b = document.querySelector('#lockRow[data-lock="off"] button.btn-primary');
      if (!b) { afterPaint(() => openSettingsAt('lockRow')); return; }
      if (then) whenEncrypted(then);
      b.click();
    } });
}
// Waits for the Encryption row to say that encryption is on, then goes on (once). It stops waiting when the passphrase
// form closes without being sent, and 15 seconds after it was sent (encryption takes a moment to turn on).
function whenEncrypted(then) {
  const row = $('lockRow'), d = $('editor');
  let sent = false, timer = 0;
  const onSubmit = () => { sent = true; };
  const onClose = () => { if (d.open) return; clearTimeout(timer); if (sent) timer = setTimeout(stop, 15000); else stop(); };
  const obs = new MutationObserver(() => { if (row.dataset.lock === 'on') { stop(); setTimeout(then); } });
  function stop() { obs.disconnect(); clearTimeout(timer); d.removeEventListener('submit', onSubmit, true); d.removeEventListener('close', onClose); }
  obs.observe(row, { attributes: true, attributeFilter: ['data-lock'] });
  d.addEventListener('submit', onSubmit, true);
  d.addEventListener('close', onClose);
}
// Something else may be open by then (a question, another form): the import waits for the next click instead.
const quiet = () => $('settings').open && !$('editor').open && !$('confirm').open;
const usable = n => !!n && n.isConnected && n.getClientRects().length > 0;

/* ---------------- import ---------------- */

export function openImport(opener) {
  if (!S.lock) {
    needEncryption('Import passwords', 'Sleutel keeps passwords only encrypted, with a passphrase that only you know. Turn encryption on first; then choose the file to import.',
      () => { if (quiet() && canKeep()) importDialog(usable($('vaultImport')) ? $('vaultImport') : undefined); });
    return;
  }
  if (!canKeep()) { toast('Unlock Sleutel first.'); return; }
  importDialog(opener instanceof Element ? opener : undefined);
}

// The import dialog: the file, From, how to export, then what the file holds, item by item. st is what this dialog
// read: the bytes of the files (only while it is open), the reading, and a row per item with whether it is checked.
function importDialog(opener) {
  const st = { bytes: [], reading: null, rows: [], mapping: null, run: 0, busy: false, problem: '' };
  openEditor({ title: 'Import passwords', size: 'l', saveLabel: 'Import', opener,
    fields: [
      { id: 'file', label: 'Export file', type: 'file', attrs: { accept: ACCEPT, multiple: '' },
        help: 'A .csv, .json, .zip, .1pux or .xml file of up to 20 MB. It is read in this browser and sent nowhere.' },
      { id: 'from', label: 'From', type: 'select', options: SOURCES },
      { id: 'how', type: 'fold', label: howTitle('bitwarden'), fields: [{ id: 'howText', type: 'note', label: v => HOW[v.from] || HOW.other }] },
    ],
    onSave: () => importItems(st) });
  const box = el('div', 'vm-preview'), sum = el('p', 'vm-sum'), err = el('p', 'key-status bad'), body = el('div');
  box.id = 'vmPreview'; sum.id = 'vmSum'; sum.setAttribute('role', 'status'); err.id = 'vmErr'; err.setAttribute('role', 'alert'); body.id = 'vmBody';
  box.append(sum, err, body);
  $('edForm').appendChild(box);
  $('ed-file').addEventListener('change', e => readFiles(st, [...e.target.files]));
  let as = '';
  $('ed-from').addEventListener('change', e => {
    $('edf-how').querySelector('summary').textContent = howTitle(e.target.value);
    const now = e.target.value === 'other' ? 'other' : '';
    if (now !== as && st.bytes.length) { as = now; st.mapping = null; reread(st); } else { as = now; paint(st); }
  });
  // Closed, the dialog keeps nothing of the file: what it held could be read in the closed dialog, also while locked.
  const d = $('editor');
  const clean = () => {
    if (d.open) return;
    d.removeEventListener('close', clean);
    st.run++; st.bytes = []; st.reading = null; st.rows = [];
    if (box.isConnected) { box.textContent = ''; $('ed-file').value = ''; }
  };
  d.addEventListener('close', clean);
}

const readBytes = file => new Promise((ok, no) => {
  const r = new FileReader();
  r.onload = () => ok(new Uint8Array(r.result)); r.onerror = () => no(r.error);
  r.readAsArrayBuffer(file);
});
// JSZip for a zip (.zip, .1pux): there with the page, loaded here only when that load failed.
async function zipTool() {
  if (!window.JSZip) { try { await loadScript(JSZIP); } catch { return null; } }
  return window.JSZip || null;
}
async function readFiles(st, files) {
  const run = ++st.run;
  Object.assign(st, { bytes: [], reading: null, rows: [], mapping: null, problem: '', busy: false });
  if (!files.length) { paint(st); return; }
  const big = files.find(f => f.size > MAX_BYTES);
  if (big) { st.problem = `${big.name} is larger than 20 MB: that is no export of passwords. Choose the export file.`; paint(st); return; }
  st.busy = true; paint(st);
  try {
    const bytes = [];
    for (const f of files) bytes.push(await readBytes(f));
    if (run !== st.run) return;
    st.bytes = bytes;
    await parse(st, run);
  } catch {
    if (run === st.run) st.problem = 'The file could not be read. Choose it again.';
  } finally {
    if (run === st.run) { st.busy = false; paint(st); }
  }
}
// Reads the bytes again: after another mapping of the columns, or when From says another CSV (or no longer does).
async function reread(st) {
  const run = ++st.run, had = document.activeElement && document.activeElement.id;
  await parse(st, run);
  if (run !== st.run) return;
  paint(st);
  if (had && $(had)) $(had).focus();
}
async function parse(st, run) {
  const as = $('ed-from').value === 'other' ? 'other' : '', readings = [];
  for (const b of st.bytes) readings.push(await readExport(b, { JSZip: isZip(b) ? await zipTool() : undefined, DOMParser: window.DOMParser, as, mapping: st.mapping }));
  if (run !== st.run) return;
  st.reading = readings.find(r => r.refused) || together(readings);
  st.rows = st.reading.refused ? [] : rowsOf(st.reading);
}

// Each item of the file next to what Sleutel keeps already: the same one (Already here: not checked), the same login,
// note or secret with another password, one-time code or text (Changed: not checked either, as the saved one may be the
// newer), or a new one (checked). A login is the same by its website and username, a note by its name, a sandbox secret
// by its name and environment. Only what the file has a value for is compared, and a checked item that Sleutel has
// takes only the values that differ (keep): a browser's file, without one-time codes, leaves the code of a saved login
// as it is, and the name stays.
const lower = s => String(s || '').trim().toLowerCase();
const identity = x => x.kind === 'note' ? 'note|' + lower(x.name) : x.kind === 'secret' ? `secret|${x.name}|${x.env || ''}`
  : `login|${hostOf(x.url) || lower(x.url) || 'name:' + lower(x.name)}|${lower(x.user)}`;
const CONTENT = { login: ['pass', 'totp', 'note'], note: ['note'], secret: ['pass', 'note'] };
const contentOf = x => CONTENT[x.kind] || CONTENT.login;
// A one-time code as what makes it, whether it is written as an otpauth:// address or as its bare secret.
function codeOf(t) {
  const s = String(t || '').trim(), bare = v => v.replace(/[\s=]/g, '').toUpperCase();
  if (!/^otpauth:\/\//i.test(s)) return `totp|${bare(s)}|SHA1|6|30`;
  try {
    const u = new URL(s), q = u.searchParams;
    return `${u.host.toLowerCase()}|${bare(q.get('secret') || '')}|${(q.get('algorithm') || 'SHA1').toUpperCase()}|${q.get('digits') || 6}|${q.get('period') || 30}`;
  } catch { return s; }
}
const same = (k, a, b) => k === 'totp' ? codeOf(a) === codeOf(b) : a === (b || '');
const sameAs = (file, kept) => contentOf(file).every(k => !file[k] || same(k, file[k], kept[k]));
// What a Changed item has other than the saved one, in words.
const differs = r => contentOf(r.item).filter(k => r.item[k] && !same(k, r.item[k], r.was[k]))
  .map(k => k === 'pass' ? (r.item.kind === 'secret' ? 'value' : 'password') : k === 'totp' ? 'one-time code' : 'note');
const keep = r => r.was ? { ...r.was, ...Object.fromEntries(contentOf(r.item).filter(k => r.item[k] && !same(k, r.item[k], r.was[k])).map(k => [k, r.item[k]])),
  id: r.was.id } : { ...r.item };
function rowsOf(r) {
  const kept = new Map();
  listItems().forEach(x => { const k = identity(x); kept.set(k, [...(kept.get(k) || []), x]); });
  return r.items.map(item => {
    const same = kept.get(identity(item)) || [], equal = same.find(y => sameAs(item, y)), was = equal || same[0] || null;
    const state = equal ? 'here' : was ? 'changed' : 'new';
    // A key the file holds, for a service Sleutel has built in. A key Sleutel's own export marked is offered checked,
    // as long as Sleutel has none for that service; its item is then not checked (it is the key, not a password).
    const offers = keysIn(item).filter(k => builtIn(k.service)).map(k => ({ p: k.service, key: k.key, admin: k.admin, maybe: k.maybe,
      on: !!item.key && !k.admin && !(S.keys && S.keys[k.service]) }));
    return { item, was, state, on: state === 'new' && !item.key, offers };
  });
}

/* ---- the preview ---- */

function paint(st) {
  const sum = $('vmSum'), err = $('vmErr'), body = $('vmBody');
  if (!body) return;
  const r = st.reading, refused = st.problem || (r && r.refused) || '';
  body.textContent = '';
  err.textContent = $('ed-file-err') ? '' : refused;         // once Import was pressed, the message stands under the file field
  sum.textContent = st.busy ? 'Reading the file…' : r && !r.refused ? summary(r) : '';
  if (r && !r.refused && !st.busy) {
    const notes = remarks(r, $('ed-from').value);
    if (st.rows.some(x => x.state === 'changed')) notes.push('Items marked Changed differ from the ones Sleutel keeps: check them to replace those.');
    if (notes.length) { const ul = el('ul', 'vm-notes'); notes.forEach(t => { const li = el('li'); li.textContent = t; ul.appendChild(li); }); body.appendChild(ul); }
    if (r.format === 'other-csv' && r.columns) body.appendChild(mapping(st));
    if (st.rows.length) body.append(allLine(st), itemList(st));
  }
  counted(st);
}
// The columns of another CSV: a select per field Sleutel keeps. The columns not picked go into the note.
function mapping(st) {
  const r = st.reading, wrap = el('fieldset', 'vm-map'), legend = el('legend');
  legend.textContent = 'Which column is what. The other columns go into the note.';
  wrap.appendChild(legend);
  for (const f of MAPPED) {
    const w = el('div', 'field'), lab = el('label'), sel = el('select', 'input');
    lab.textContent = FIELD_NAMES[f]; lab.htmlFor = sel.id = 'vmMap-' + f;
    [['-1', 'None'], ...r.columns.map((c, i) => [String(i), c || `Column ${i + 1}`])].forEach(([value, text]) => {
      const o = el('option'); o.value = value; o.textContent = text; sel.appendChild(o);
    });
    sel.value = String(r.mapping[f] ?? -1);
    sel.addEventListener('change', () => {
      st.mapping = Object.fromEntries(MAPPED.map(k => [k, Number($('vmMap-' + k).value)]));
      reread(st);
    });
    w.append(lab, sel); wrap.appendChild(w);
  }
  return wrap;
}
function allLine(st) {
  const lab = el('label', 'checkline vm-all'), box = el('input');
  box.type = 'checkbox'; box.id = 'vmAll';
  box.addEventListener('change', () => {
    st.rows.forEach(r => { r.on = box.checked; });
    $('vmList').querySelectorAll('.vm-line > input').forEach(c => { c.checked = box.checked; });
    counted(st);
  });
  lab.append(box, ' All items');
  return lab;
}
function itemList(st) {
  const ul = el('ul', 'vm-list'); ul.id = 'vmList'; ul.setAttribute('aria-label', 'Items in the file');
  st.rows.forEach((row, i) => {
    const li = el('li', 'vm-item'), lab = el('label', 'vm-line'), box = el('input'), text = el('span', 'vm-text'), name = el('span', 'vm-name'), info = el('span', 'vm-info');
    box.type = 'checkbox'; box.checked = row.on; box.id = 'vmItem-' + i;
    box.addEventListener('change', () => { row.on = box.checked; counted(st); });
    name.textContent = nameOf(row.item); info.textContent = detailOf(row.item) + (row.state === 'changed' ? ` · other ${listed(differs(row))}` : '');
    text.append(name, info);
    lab.append(box, text);
    if (row.state === 'here') lab.appendChild(badge('Already here'));
    else if (row.state === 'changed') lab.appendChild(badge('Changed', 'warn'));
    li.appendChild(lab);
    row.offers.forEach(o => li.appendChild(offer(st, o)));
    ul.appendChild(li);
  });
  return ul;
}
// 'Use as <service> key' for a key the item holds: it is checked and kept the way a key typed in Models & keys is
// (useKeys). One key per service: checking one unchecks the others.
function offer(st, o) {
  const name = PROVIDERS[o.p].name, short = shortKey(o.key);
  if (o.admin || (S.keys && S.keys[o.p] === o.key)) {
    const p = el('p', 'vm-key vm-info');
    p.textContent = o.admin ? `${short} is an admin key, which cannot be used for chatting.` : `Sleutel uses this ${name} key already (${short}).`;
    return p;
  }
  const lab = el('label', 'checkline vm-key'), box = el('input'), info = el('span', 'vm-info');
  box.type = 'checkbox'; box.checked = o.on; box.dataset.service = o.p;
  box.addEventListener('change', () => {
    o.on = box.checked;
    if (o.on) st.rows.forEach(r => r.offers.forEach(x => { if (x !== o && x.p === o.p) x.on = false; }));
    $('vmList').querySelectorAll(`.vm-key input[data-service="${o.p}"]`).forEach(c => { if (c !== box) c.checked = false; });
  });
  info.textContent = o.maybe ? `${short}, perhaps ${/^[aeiou]/i.test(name) ? 'an' : 'a'} ${name} key` : short;
  lab.append(box, ` Use as ${name} key`, info);
  return lab;
}
// The Import button says how many items it keeps; All items shows whether all, some or none are checked.
function counted(st) {
  const n = st.rows.filter(r => r.on).length, all = $('vmAll'), save = $('edSave');
  if (all) { all.checked = n > 0 && n === st.rows.length; all.indeterminate = n > 0 && n < st.rows.length; }
  if (save && save.getAttribute('aria-disabled') !== 'true') save.textContent = n ? `Import ${count(n, 'item', 'items')}` : 'Import';
}

/* ---- keeping what was picked ---- */

// One save for all items (putItems), then the two messages, and the keys are checked and kept in Models & keys.
async function importItems(st) {
  if (st.busy) return 'Wait a moment: the file is being read.';
  const refused = st.problem || (st.reading ? st.reading.refused : 'Choose the export file of your password manager.');
  if (refused) { $('vmErr').textContent = ''; return ['file', refused]; }      // said once: under the file field
  const items = st.rows.filter(r => r.on).map(keep);
  let keys = st.rows.flatMap(r => r.offers.filter(o => o.on));
  if (!items.length && !keys.length) return 'Check the items to import.';
  if (!canKeep()) return 'It could not be saved: encryption is off or Sleutel is locked.';
  for (const k of keys.filter(x => S.keys && S.keys[x.p] && S.keys[x.p] !== x.key)) {
    const name = PROVIDERS[k.p].name;
    const yes = await confirmDialog(`Replace the ${name} key?`, `Sleutel already keeps a key for ${name}. The key from the file is checked, then takes its place.`, 'Replace key');
    if (!yes) keys = keys.filter(x => x !== k);
  }
  const kept = items.length ? putItems(items) : [];
  if (kept === false) return 'It could not be saved: encryption is off or Sleutel is locked.';
  const pw = kept.filter(x => x.kind !== 'note').length, notes = kept.length - pw;
  const said = !kept.length ? '' : !notes ? `Imported ${count(pw, 'password', 'passwords')}.` : !pw ? `Imported ${count(notes, 'note', 'notes')}.`
    : `Imported ${kept.length} passwords and notes.`;
  if (said) toast(said);
  // The reminder comes last, once the other messages had their time: the one of the import, and those of the check of
  // the keys (a service that a key adds says so).
  const remind = () => toast('Delete the export file now: it is not encrypted.');
  if (keys.length) afterPaint(() => useKeys(keys).then(() => setTimeout(remind, 4600)));
  else setTimeout(remind, said ? 3400 : 0);
}
// A key from the file goes where a typed key goes: into its field in Models & keys, which checks it with the service and
// keeps it when it works (ui/settings.js checkKey), or offers Save anyway. Ends when the checks have ended, or after 15
// seconds of waiting for a service.
async function useKeys(keys) {
  if (!$('settings').open) return;
  await openSettingsAt('key-' + keys[0].p);
  const checks = [];
  for (const { p, key } of keys) {
    const f = $('key-' + p);
    if (!f) continue;
    f.value = key;
    f.dispatchEvent(new Event('input', { bubbles: true }));
    checks.push(checkKey(p));
  }
  await Promise.race([Promise.allSettled(checks), new Promise(r => setTimeout(r, 15000))]);
}

/* ---------------- export ---------------- */

const FORMATS = [['bitwarden-json', 'Bitwarden (.json)'], ['bitwarden-csv', 'Bitwarden (.csv)'], ['browser-csv', 'Browser (.csv): Chrome, Edge, Firefox, Safari']];
// The keys of the AI services, as the export writes them: the name of the service and where its keys are made.
const keysToExport = () => PIDS.filter(p => S.keys && S.keys[p] && PROVIDERS[p])
  .map(p => ({ service: p, name: PROVIDERS[p].name, key: S.keys[p], url: PROVIDERS[p].keyUrl || PROVIDERS[p].base || '' }));
const browser = v => v.format === 'browser-csv';
// What the file will hold, as the choices stand.
function whatGoes(v) {
  const items = listItems(), n = kind => items.filter(x => x.kind === kind).length;
  if (browser(v)) {
    const logins = items.filter(x => x.kind === 'login'), web = logins.length - toBrowserCsv(logins).left;
    return web ? `It holds the ${count(web, 'password', 'passwords')} with a website. Notes, sandbox secrets and keys are left out.`
      : 'There are no passwords with a website to export.';
  }
  const parts = [count(n('login'), 'password', 'passwords'), count(n('note'), 'note', 'notes')].filter(t => !t.startsWith('0 '));
  if (v.secrets && n('secret')) parts.push(count(n('secret'), 'sandbox secret', 'sandbox secrets'));
  if (v.keys && keysToExport().length) parts.push(count(keysToExport().length, 'key', 'keys'));
  return parts.length ? `It holds ${listed(parts)}.` : 'There is nothing to export yet.';
}
// The passphrase is checked as the unlock of ui/lock.js checks it: the key it makes opens the lock's check.
async function opens(pass) {
  if (!S.lock || !pass) return false;
  try { await unseal(S.lock.check, await deriveKey(pass, S.lock.salt)); return true; } catch { return false; }
}

export function openExport() {
  if (!S.lock) {
    needEncryption('Export passwords', 'Sleutel keeps passwords only encrypted, so without encryption it has none to export. Turn encryption on, save or import your passwords, then export them.');
    return;
  }
  if (!canKeep()) { toast('Unlock Sleutel first.'); return; }
  openEditor({ title: 'Export passwords', saveLabel: 'Export',
    fields: [
      { id: 'format', label: 'Format', type: 'select', options: FORMATS },
      { id: 'what', type: 'note', label: whatGoes },
      { id: 'keys', label: 'Include the keys Sleutel uses', type: 'checkbox', show: v => !browser(v) },
      { id: 'secrets', label: 'Include sandbox secrets', type: 'checkbox', show: v => !browser(v) },
      { id: 'pass', label: 'Passphrase', type: 'password', attrs: { autocomplete: 'current-password' }, help: 'Type your passphrase to export.' },
    ],
    onSave: v => exportFile(v) });
}
// The files of the export as the choices stand: the items are read through core/passwords.js, the keys from Settings.
function exportFiles(v) {
  const items = listItems().filter(x => x.kind !== 'secret' || (v.secrets && !browser(v))), keys = v.keys && !browser(v) ? keysToExport() : [];
  if (!browser(v) && !items.length && !keys.length) return { files: [], keys };
  const files = v.format === 'bitwarden-json' ? [toBitwardenJson(items, keys)] : v.format === 'bitwarden-csv' ? [toBitwardenCsv(items, keys)]
    : toBrowserCsv(items).files.filter(f => f.trimEnd().includes('\n'));
  return { files, keys };
}
async function exportFile(v) {
  if (!exportFiles(v).files.length) return 'There is nothing to export.';
  const pass = $('ed-pass').value;          // as typed: a passphrase may start or end with a space, which the form trims
  if (!pass) return ['pass', 'Type your passphrase to export.'];
  if (!(await opens(pass))) return ['pass', 'That passphrase does not unlock the vault.'];
  const what = exportFiles(v).keys.length ? 'password and key' : 'password';
  if (!(await confirmDialog('Save an unencrypted file?', `Anyone who gets this file can read every ${what} in it. Import it right away, then delete it.`, 'Save file',
    { danger: true }))) return 'The file was not saved.';
  // Read again after the question: Sleutel may have been locked meanwhile, and then it writes nothing.
  const { files } = canKeep() ? exportFiles(v) : { files: [] };
  if (!files.length) return 'The file was not saved: Sleutel is locked.';
  const type = v.format === 'bitwarden-json' ? 'application/json' : 'text/csv;charset=utf-8', now = new Date();
  for (const [i, text] of files.entries()) {
    if (i) await new Promise(r => setTimeout(r, 250));      // a browser may stop downloads that come all at once
    saveFile(exportName(v.format, now, files.length > 1 ? i + 1 : 0), text, type);
  }
  toast('Passwords exported. Delete the file after importing it.');
}
