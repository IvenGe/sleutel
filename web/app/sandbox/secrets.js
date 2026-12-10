// Sandbox secrets (Settings › Passwords & keys): keys and passwords that commands in a sandbox may read, kept encrypted
// with your passphrase. A command gets them as variables (sandbox/envs.js runEnv), and what it prints shows them as
// [secret NAME] (hideSecrets). This module reads and changes them only through core/passwords.js.
import { $, el } from '../core/dom.js';
import { S } from '../core/settings.js';
import { SYNC } from '../core/sync.js';
import { ALL_ENVS, canKeep, dropItem, listItems, putItem } from '../core/passwords.js';
import { confirmDialog, toast } from '../ui/toast.js';
import { badge, sectionHead, settingList, settingRow } from '../ui/controls.js';
import { openEditor } from '../ui/editor.js';
import { openSettingsAt, refreshPart } from '../ui/settings-pages.js';
import { DEFAULT_ENV, envById, envName, envNet, sbxEnvs } from './envs.js';

// The name a variable can have (the server takes no other: runner/lib/spec.js), and the longest value it takes.
const NAME_RULE = /^[A-Za-z_][A-Za-z0-9_]{0,63}$/, VALUE_MAX = 8000;
const HOME = 'secretNew';                         // where the focus goes when the row it was on is gone
const rowId = x => 'secret-' + x.id;
const lost = () => { const a = document.activeElement; return !a || a === document.body || !a.isConnected; };

/* ---- where a secret is given ---- */
const envOf = id => id === DEFAULT_ENV ? null : envById(id);
// The line under its name: every environment, one of them, one that is gone (deleted, or not on this device yet), or none
// yet (an import without one: core/passwords.js).
function givenText(x) {
  if (!x.env) return 'No environment yet';
  if (x.env === ALL_ENVS) return 'All environments';
  if (x.env === DEFAULT_ENV) return 'Only “Default”';
  const e = envById(x.env);
  return e ? `Only “${envName(e)}”` : 'Only an environment that no longer exists';
}
// Does it reach a sandbox with the open internet, from where a command could send it anywhere?
function reachesOpen(x) {
  const all = [null, ...sbxEnvs()];
  return (x.env === ALL_ENVS ? all : x.env === DEFAULT_ENV ? [null] : all.filter(e => e && e.id === x.env)).some(e => envNet(e) === 'open');
}
// Two secrets with the same name may not reach the same environment: which of them would a command get? One given to
// none yet reaches none.
const overlaps = (a, b) => !!a && !!b && (a === ALL_ENVS || b === ALL_ENVS || a === b);
const OPEN_NOTE = 'Open internet: a command in that environment can send what it reads anywhere on the internet.';
const byName = (a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }) || givenText(a).localeCompare(givenText(b));

/* ---- drawing the page again ---- */
// After a change made here the page is drawn anew; the focus goes to what to gives (a function that finds it), when
// the control it was on went with the drawing. A dialog that closes first (the question, the editor) gives the focus
// back before that: the fill finds it lost and calls land.
let wish = null;
function land() {
  if (!wish) return;
  const w = wish; wish = null;
  if (Date.now() > w.until || !lost()) return;
  const to = w.to(); if (to) to.focus({ preventScroll: true });
}
const rows = () => [...document.querySelectorAll('#setSecrets .pn-row[id^="secret-"]')];
// The ⋯ of the row at a place of the list, or of the last row once the list got shorter; else + New secret.
const menuAt = at => () => { const r = rows(), row = r[Math.min(at, r.length - 1)]; return (row && row.querySelector('.row-menu')) || $(HOME); };

/* ---- the editor ---- */
// + New secret and Edit. A value is never shown again once it is kept: Edit leaves the field empty, and an empty value
// keeps the one there is. The value is kept as it was typed (raw), and the editor empties it when it closes.
function editSecret(was, opener = document.activeElement) {
  const where = [[ALL_ENVS, 'All environments'], [DEFAULT_ENV, 'Default'], ...sbxEnvs().map(e => [e.id, envName(e)])];
  // One given to no environment yet stays so until another place is chosen. The editor shows the first choice for an
  // empty value, so that one comes first.
  if (was && !was.env) where.unshift(['', 'No environment yet']);
  else if (was && !where.some(([id]) => id === was.env)) where.push([was.env, 'An environment that no longer exists', true]);
  const nameOf = v => NAME_RULE.test(v.name) ? v.name : 'NAME';
  // The variables of an environment that this secret would take the place of: a secret wins over a variable.
  const clash = v => {
    if (!NAME_RULE.test(v.name)) return '';
    const hit = sbxEnvs().filter(e => e.vars && Object.hasOwn(e.vars, v.name) && (v.env === ALL_ENVS || v.env === e.id));
    return hit.length ? ` It takes the place of the variable ${v.name} of ${hit.map(e => `“${envName(e)}”`).join(', ')}.` : '';
  };
  openEditor({ opener, size: 'm',
    title: was ? `Edit ${was.name}` : 'New sandbox secret', saveLabel: was ? 'Save secret' : 'Add secret',
    values: was ? { name: was.name, env: was.env } : { env: ALL_ENVS },
    fields: [
      { id: 'name', label: 'Name', placeholder: 'GITHUB_TOKEN', help: 'Letters, digits and _, not starting with a digit.', attrs: { maxlength: 64, autocapitalize: 'off' } },
      { id: 'pass', label: 'Value', type: 'password', raw: true, placeholder: was ? 'Leave empty to keep the value it has' : '',
        attrs: { maxlength: VALUE_MAX, autocomplete: 'off' }, help: `Hidden. At most ${VALUE_MAX} characters.` },
      { id: 'env', label: 'Give it to', type: 'select', options: where },
      { id: 'hWho', type: 'note', label: v => `Commands the model runs can read it. In what the model sees it is hidden as [secret ${nameOf(v)}]. At most 50 variables per environment, secrets included.${clash(v)}` },
    ],
    onSave: v => {
      const name = v.name, pass = $('ed-pass').value;
      if (!name) return ['name', 'Give it a name.'];
      if (!NAME_RULE.test(name)) return ['name', `“${name.slice(0, 40)}” cannot be the name of a variable. Use letters, digits and _, not starting with a digit.`];
      if (!was && !pass) return ['pass', 'Fill in the value.'];
      if (pass.length > VALUE_MAX) return ['pass', `The value is longer than ${VALUE_MAX} characters.`];
      if (pass.includes('\0')) return ['pass', 'The value has a zero byte in it, which a variable cannot hold.'];
      const other = listItems('secret').find(y => (!was || y.id !== was.id) && y.name === name && overlaps(y.env, v.env));
      if (other) return ['name', `${name} is already given to ${other.env === ALL_ENVS ? 'all environments' : `“${other.env === DEFAULT_ENV ? 'Default' : envName(envOf(other.env))}”`}. Give this one another name, or change that one.`];
      if (!canKeep()) return 'It could not be saved: encryption is off or Sleutel is locked.';
      const now = was && listItems('secret').find(y => y.id === was.id);
      if (was && !now) return 'This secret was deleted meanwhile.';
      if (!putItem({ ...(now || {}), kind: 'secret', name, env: v.env, pass: pass || (now ? now.pass : '') })) return 'It could not be saved.';
      toast(was ? 'Secret saved' : `${name} added. Commands get it from their next run.`);
    },
    onDelete: was ? async () => {
      const at = rows().findIndex(r => r.id === rowId(was));
      if (!await deleteSecret(was)) return false;
      wish = { until: Date.now() + 5000, to: menuAt(at) };
      return true;
    } : null,
  });
}
// Delete asks first, by the name the secret has then: another device may have renamed it. Says whether it is gone.
async function deleteSecret(x) {
  const nameNow = () => (listItems('secret').find(i => i.id === x.id) || x).name;
  if (!await confirmDialog(`Delete ${nameNow()}?`, 'Commands no longer get it.', 'Delete', { danger: true })) return false;
  const name = nameNow();
  if (!dropItem(x.id)) toast('It was deleted meanwhile.'); else toast(`${name} deleted`);
  return true;
}
// A row acts on the secret by its id, as it is kept when the button is pressed: another device may have changed it.
function kept(x) {
  const y = listItems('secret').find(i => i.id === x.id);
  if (!y) { toast('This secret was deleted meanwhile.'); wish = { until: Date.now() + 5000, to: () => $(HOME) }; refreshPart('setSecrets'); }
  return y || null;
}
async function deleteRow(x) {
  const at = rows().findIndex(r => r.id === rowId(x));
  const y = kept(x);
  if (!y || !await deleteSecret(y)) return;
  wish = { until: Date.now() + 5000, to: menuAt(at) };
  await refreshPart('setSecrets');
  land();
}
function secretRow({ pass, ...x }) {
  const open = reachesOpen(x), b = open ? badge('Open internet', 'warn') : null;
  if (b) b.title = OPEN_NOTE;                    // and in words under the list (fillSecrets), for every way of reading
  return { key: x.id, name: x.name, detail: givenText(x), data: { home: HOME, words: [x.name, givenText(x)].join(' ').toLowerCase() },
    actions: b ? [b] : [],
    menu: [{ label: 'Edit', dialog: true, run: () => { const y = kept(x); if (y) editSecret(y, $(rowId(x) + '-more')); } },
      { label: 'Delete', danger: true, run: () => deleteRow(x) }] };
}

/* ---- the section ---- */
// Encryption is turned on by the Encryption row of Security (ui/lock.js), which this button presses: the page is drawn
// anew once it is on (features/vault.js watches that row). When that row is not there to press, Security opens at it.
function encrypt() {
  if (S.lock) return;
  const b = document.querySelector('#lockRow[data-lock="off"] button.btn-primary');
  if (b) b.click(); else openSettingsAt('lockRow');
}
function fillSecrets(box) {
  // The focus on a control of the section (its + New secret stands in the head, above the box) goes back to it after
  // the drawing; from Encrypt with a passphrase, which is gone once encryption is on, to + New secret.
  const had = document.activeElement, sec = box.closest('.set-section') || box;
  const back = had && sec.contains(had) ? (had.id === 'secretEncrypt' ? HOME : had.id) : '';
  box.textContent = '';
  if (!SYNC.on()) {
    sectionHead(box, { count: null, action: null });
    box.appendChild(settingRow({ name: 'Sandbox secrets need the Sleutel server.', desc: 'Commands run in a sandbox on your server. Open Sleutel through its own web address to give them keys.' }).row);
  } else if (!S.lock) {
    sectionHead(box, { count: null, action: null });
    const b = el('button', 'btn btn-small btn-primary'); b.type = 'button'; b.id = 'secretEncrypt'; b.textContent = 'Encrypt with a passphrase';
    b.dataset.home = HOME; b.addEventListener('click', encrypt);
    box.appendChild(settingRow({ name: 'Sandbox secrets need encryption', desc: 'They are only kept encrypted with your passphrase.', control: b }).row);
  } else if (!canKeep()) {
    sectionHead(box, { count: null, action: null });
    box.appendChild(settingRow({ name: 'Locked', desc: 'Unlock Sleutel with your passphrase to see your sandbox secrets.' }).row);
  } else {
    const items = listItems('secret').sort(byName);
    sectionHead(box, { count: items.length, action: { label: '+ New secret', id: HOME, run: () => editSecret(null, $(HOME)) } });
    const list = box.appendChild(settingList({ id: 'setSecrets', columns: ['Secret'], rows: items.map(secretRow), search: false,
      empty: 'No sandbox secrets. Add a key that commands in a sandbox need, such as GITHUB_TOKEN: it stays out of what the model sees.' }));
    // Each row has the id of its secret, and its ⋯ that id + '-more', so that the focus finds them again after a drawing.
    list.querySelectorAll('.pn-row[data-key]').forEach(r => { r.id = 'secret-' + r.dataset.key; const m = r.querySelector('.row-menu'); if (m) m.id = r.id + '-more'; });
    // What the badge Open internet means, in words that a keyboard, a touch screen and a screen reader all reach.
    if (items.some(reachesOpen)) box.appendChild(el('p', 'pn-note')).textContent = OPEN_NOTE;
  }
  // The page is drawn anew when a dialog closes over it (Settings does that after the editor): the focus that was here
  // goes back to the same control.
  if (back && lost() && $(back) && sec.contains($(back))) $(back).focus({ preventScroll: true });
  land();
}

// Its part of Settings (Passwords & keys), filled every time the page is shown. holds names what it draws, so that a
// way to a secret or its button finds the page before it is drawn.
export const secretsSettings = { box: 'setSecrets', fill: fillSecrets, holds: [/^secret-/, HOME, 'secretEncrypt'] };
