// The AI services on the Models & keys page of Settings, in its three sections (what it knows before it asks anything
// is in features/findable.js; the key fields of Anthropic, OpenAI and DeepSeek and the local model are ui/settings.js's):
//   Your AI services   a row per service that can be used, with its state, Check and a menu (Replace key, Show key,
//                      Show in Passwords & keys, Remove; Change address and Turn off where it has an address), and
//                      OpenRouter with its models
//   Add a service      Gemini and OpenRouter with a key field each, and any other AI by its address
//   On this computer   the model servers Detect finds, each to use as the local model
// The agent programs ("harnesses") of the sandbox computer are shown on the Computer page (sandbox/agents.js), with
// what is found here.
// What is added or removed here is saved at once. Keys go where the other keys go (S.keys), so with encryption on they
// are sealed with them; the added services are kept in S.services (core/providers.js puts them among the providers).
// Passwords & keys (features/vault.js) lists the same keys, and replaces and removes them with replaceKey and
// removeService of this module: nothing about a key is done in two ways.
import { I } from '../core/icons.js';
import { $, el } from '../core/dom.js';
import { on } from '../core/events.js';
import { addressOf, ALL, fromCatalog, nameOfId, PIDS, PROVIDERS } from '../core/providers.js';
import { baseOf, keyOf, placeServices, ready, S } from '../core/settings.js';
import { claude } from '../core/claude-route.js';
import { saveSettings } from '../core/save.js';
import { SYNC } from '../core/sync.js';
import { sentenceOf } from '../core/server.js';
import { confirmDialog, toast } from '../ui/toast.js';
import { pbtn } from '../ui/panel.js';
import { openSettingsAt } from '../ui/settings-pages.js';
import { isUnsaved } from '../ui/settings-save.js';
import { badge, rowMenu, sectionHead, setStatus, settingList, settingRow } from '../ui/controls.js';
import { afterPaint, checkKey, forgetKey, keyProblem, keyRow, keysHelpFold, keyType, modelsOf, openKeyFor, repaintModels, showKey, turnOffLocal, useAsLocal,
  useLocal } from '../ui/settings.js';
import { allModels, ensureModel, fetchModels, tryKey } from '../chat/models.js';
import { explain, headers } from '../chat/api.js';
import { sbxCall, sbxWords } from '../sandbox/api.js';
import { envById, envSpec, sbxEnvs } from '../sandbox/envs.js';
import { CARDS, HARNESS_PROBE, harnessesFrom, harnessesIn, LOCAL_SERVERS, modelIdsOf, onThisComputer } from './findable.js';

/* ---------------- detecting ---------------- */

// A model server on this computer: { ...server, base, state: 'ok', models } when it lists its models to this page,
// { ...server, base, state: 'closed' } when something answers there but does not let this page read it, null otherwise.
async function probe(server) {
  const base = `http://localhost:${server.port}/v1`;
  try {
    const res = await fetch(base + '/models', { signal: AbortSignal.timeout(2500) });
    if (!res.ok) return null;
    return { ...server, base, state: 'ok', models: modelIdsOf(await res.json()) };
  } catch {
    if (!server.sure) return null;
    // An answer this page may not read still comes back as an opaque one; where nothing listens, the request fails.
    try { await fetch(base + '/models', { mode: 'no-cors', signal: AbortSignal.timeout(1500) }); return { ...server, base, state: 'closed' }; } catch { return null; }
  }
}

// What Detect found: the model servers on this computer (Models & keys) and the agent programs on the sandbox computer
// (Computer), kept while the page is open.
export const found = { servers: [], harnesses: [], asked: false, busy: false, note: '' };
let catalog = null;

async function detectServers() { return (await Promise.all(LOCAL_SERVERS.map(probe))).filter(Boolean); }
// The agent programs of the sandbox computer in the default environment, asked of the server. Only when the computer
// is on: Detect starts no sandbox for someone who does not use one.
export async function detectHarnesses() {
  if (!SYNC.on() || !(S.sandbox && S.sandbox.on)) return { list: [], note: '' };
  const e = envById(S.sandbox.env || '');
  try {
    const r = await sbxCall('run', { session: 'terminal', command: HARNESS_PROBE, timeout: 30, internet: false, ...(e ? { env: envSpec(e) } : {}), files: [] });
    if (r.setup === 'running') return { list: [], note: 'The sandbox computer is still being set up. Look for agent programs again in a minute.' };
    if (r.setup === 'failed') return { list: [], note: 'The sandbox computer could not be set up, so it was not looked at.' };
    return { list: harnessesFrom(r.stdout).map(x => ({ ...x, env: e })), note: '' };
  } catch (err) {
    // In the words of the sandbox's places (sandbox/api.js sbxWords), a sentence of its own. A sentence the sandbox
    // computer said itself is given as it is, as the steps of a command give it: its 507s say what to do (the workspaces
    // a person may keep, a sandbox stopped for its disk: runner/lib/disk.js and run.js), where the words of a server
    // without room would not help. failed: nothing was looked at (sandbox/agents.js says only why).
    return { list: [], failed: true, note: 'The sandbox computer could not be asked. ' + (sentenceOf(err && err.said) ? err.said : sbxWords(err)) };
  }
}
// Detect on Models & keys: the model servers on this computer.
export async function detect() {
  if (found.busy) return;
  found.busy = true; found.note = 'Looking on this computer…'; repaint();
  const servers = await detectServers();
  Object.assign(found, { servers, asked: true, busy: false });
  const ok = servers.filter(s => s.state === 'ok').length, shut = servers.length - ok;
  found.note = `Found ${ok ? ok + ' model server' + (ok > 1 ? 's' : '') : 'no model server'} on this computer${shut ? ` (and ${shut} that does not let this page connect)` : ''}.`;
  repaint();
}
// The harnesses that are known: the ones Detect saw, then the ones environments bring that it did not see. An environment
// is known by its id: the settings hold new objects after every sync, and one Detect looked in may be renamed or deleted since.
export function allHarnesses() {
  const idOf = e => (e && e.id) || '';
  const seen = found.harnesses.filter(x => !x.env || envById(x.env.id)).map(x => ({ ...x, env: x.env ? envById(x.env.id) : null }));
  harnessesIn(sbxEnvs()).forEach(x => { if (!seen.some(y => y.harness === x.harness && idOf(y.env) === idOf(x.env))) seen.push(x); });
  return seen;
}

/* ---------------- what is typed, and what the rows say ---------------- */

// What is typed in the fields these fills draw (data-keep), by that name: a fill draws them anew, and what was typed
// stays until it was added. A typed key stays only while it is not saved (ui/settings.js shows the saved one).
const typed = new Map();
function keep(input, name) {
  input.dataset.keep = name;
  if (typed.has(name) && (!/^key-/.test(name) || isUnsaved(input.id))) input.value = typed.get(name);
  input.addEventListener('input', () => typed.set(name, input.value));
  return input;
}
const forget = (...names) => names.forEach(n => typed.delete(n));
// Locking empties the key fields and says Key not saved (ui/settings.js emptyKeyFields): a key typed here and not saved
// is forgotten as well, so that no fill puts it back in its field, while the app is locked or once it is unlocked. Every
// lock is counted (locks): a question to a service that was on its way across one saves nothing when it is answered,
// also when the app was unlocked again by then.
let locks = 0;
on('keys-emptied', () => { locks++; forget(...[...typed.keys()].filter(n => /^key-|^own-(key|edit)$/.test(n))); });
const lockedSince = lock => SYNC.paused() || locks !== lock;
const count = n => `${n} model${n === 1 ? '' : 's'}`;

// What a row of Your AI services says under it (a check, an add, a model of OpenRouter), by service: [kind, text,
// action]. A fill draws the row anew and says it again; it is forgotten when Settings closes.
const notes = new Map();
const runs = new Map();                       // the last check of each service: an earlier one that ends later says nothing
// A service that goes, here or on another device, while it is checked: that check says nothing when it ends, also when
// the service is added again (with the same key) before that, and the note of the service goes with it.
const endCheck = p => { runs.set(p, (runs.get(p) || 0) + 1); notes.delete(p); };
on('settings-replaced', () => { for (const p of [...runs.keys()]) if (!ready(p)) endCheck(p); });
let seen = null;                              // the services Your AI services showed: one that comes after is new
function note(p, kind, text, action) {
  notes.set(p, [kind, text, action]);
  const line = document.querySelector(`#setMine [data-svc="${p}"] > .key-status`); if (line) setStatus(line, kind, text, action);
}
// An edit of an added AI is closed with Settings; a save of it that has started goes on (saveEdit).
let watching = false;
function watchClose() {
  if (watching) return; watching = true;
  $('settings').addEventListener('close', () => { notes.clear(); seen = null; editing = null; ownNote = null; });
}

/* ---------------- Your AI services ---------------- */

const ADDED = 'Added. Pick it with the model button below the message box.';
// Choose a model: Settings closes (a key that is typed and not saved stays in its field, as with every close from code)
// and the model menu opens.
function chooseModel() {
  const d = $('settings');
  d.addEventListener('close', () => setTimeout(() => $('modelBtn').click(), 0), { once: true });
  d.close();
}
// The services that can be used, in the order of the model menu. Claude counts once this site has said whether it
// includes Claude, or with a key of one's own.
const inUse = () => ALL.filter(p => ready(p) && !(p === 'anthropic' && claude.state === 'asking' && !S.keys.anthropic));
function fillMine(box) {
  watchClose();
  box.textContent = '';
  const list = inUse();
  if (!seen) seen = new Set([...list, ...(claude.state === 'asking' ? ['anthropic'] : [])]);
  // The Choose a model of a note has an id of its own, so that the focus finds it again when the row is drawn anew.
  list.forEach(p => { if (!seen.has(p)) { seen.add(p); notes.set(p, ['ok', ADDED, { label: 'Choose a model', id: 'choose-' + p, run: chooseModel }]); } });
  // The one in the head of the section is made once, so that it keeps the focus while the list is drawn again (a check
  // that ends, a sync); it hides while there is nothing to choose.
  if (!$('mineChoose')) sectionHead(box, { action: { label: 'Choose a model', id: 'mineChoose', run: chooseModel } });
  const go = $('mineChoose'); if (go) go.hidden = !list.length;
  if (!list.length) { box.appendChild(settingList({ id: 'setMine', empty: 'No AI service yet. Add one below; Gemini has a free key.' })); return; }
  list.forEach(p => box.appendChild(mineRow(p)));
}
// What a row says about its service: how it is set up and how many models it gives.
function stateOf(p) {
  const P = PROVIDERS[p], n = p === 'local' || P.own ? (S.models[p] || []).length : allModels(p).length;
  if (p === 'local') return `Connected · ${S.localUrl} · ${n ? count(n) : 'no models yet'} · free`;
  if (P.own) return `${P.base} · ${count(n)}${S.keys[p] ? ' · with a key' : ''}`;
  if (p === 'openrouter') return `Key saved · ${count(routerMine().length)} in your menu`;
  if (p === 'anthropic' && !S.keys.anthropic) return `Included on this site · ${count(n)}`;
  return `Key saved · ${count(n)}`;
}
function mineRow(p) {
  const P = PROVIDERS[p], more = rowMenu(P.name, () => menuOf(p));
  more.id = `mine-${p}-more`;
  const { row, status } = settingRow({ name: P.name, desc: stateOf(p), control: [{ label: 'Check', run: () => checkService(p) }, more], id: 'mine-' + p, status: true });
  row.dataset.svc = p;
  if (P.own) { row.dataset.own = p; row.id = 'key-' + p; }          // where its key is kept: a way to its key (ui/settings.js openKeyFor) comes here
  if (p === 'openrouter') row.insertBefore(routerPart(), status);
  if (editing && editing.p === p) row.insertBefore(editRow(p), status);
  const n = notes.get(p); if (n) setStatus(status, ...n);
  return row;
}
// What Remove of a service is called: with Claude included on this site, Remove of the Anthropic key leaves Claude in
// use, so it says that only the key goes. Passwords & keys calls it the same.
export const removeLabel = p => p === 'anthropic' && claude.state === 'found' ? 'Remove my key' : 'Remove';
// The lines of a service's menu. A destructive line comes last and asks first (ui/controls.js rowMenu). A service whose
// key Sleutel keeps has a row in Passwords & keys as well, where the key can be copied: Show in Passwords & keys goes
// there (a service without a key of its own has no row there).
function menuOf(p) {
  const P = PROVIDERS[p], included = p === 'anthropic' && claude.state === 'found';
  const inVault = (p === 'local' ? S.localKey : S.keys[p]) ? [{ label: 'Show in Passwords & keys', run: () => openSettingsAt('vault-key-' + p) }] : [];
  if (p === 'local') return [{ label: 'Change address', run: () => openSettingsAt('fLocal') }, ...inVault, { label: 'Turn off', danger: true, run: turnOff }];
  if (P.own) return [{ label: 'Change address', run: () => editOwn(p, 'address') }, { label: S.keys[p] ? 'Replace key' : 'Add a key', run: () => editOwn(p, 'key') },
    ...inVault, { label: removeLabel(p), danger: true, run: () => removeOwn(p) }];
  if (included && !S.keys.anthropic) return [{ label: 'Use my own key', run: () => replaceKey(p) }];
  return [{ label: 'Replace key', run: () => replaceKey(p) }, { label: 'Show key', run: () => showKey(p) }, ...inVault,
    { label: removeLabel(p), danger: true, run: () => removeService(p) }];
}
// Replace key: where the key of the service is typed, focused, so that what is pasted takes its place: its key field
// with the key selected, or the field under the row of an added AI. Passwords & keys replaces a key this way too.
export async function replaceKey(p) {
  await openKeyFor(p);
  if (PROVIDERS[p] && PROVIDERS[p].own) { if ($('key-' + p)) editOwn(p, 'key'); return; }
  const f = $('key-' + p); if (f && document.activeElement === f) f.select();
}
// Where the focus goes when the row that had it is gone: the menu of the row that took its place, or of the one above,
// else the first key field.
function nextRow(p) {
  const at = [...document.querySelectorAll('#setMine [data-svc]')].findIndex(r => r.dataset.svc === p);
  return () => { const rows = [...document.querySelectorAll('#setMine [data-svc] .row-menu')]; return rows[Math.min(at, rows.length - 1)] || $('key-anthropic'); };
}
// Remove: the service goes with its key, after a question (an added AI with removeOwn). Passwords & keys removes a key
// this way too. Says when it is done, or the answer was no.
export async function removeService(p) {
  if (!PROVIDERS[p]) return;
  if (PROVIDERS[p].own) { await removeOwn(p); return; }
  const P = PROVIDERS[p], own = p === 'anthropic' && claude.state === 'found', n = routerMine().length;
  const text = own ? 'Your own key is removed from Sleutel; Claude stays included on this site. Your chats stay as they are.'
    : p === 'openrouter' ? `Its key and the ${n === 1 ? 'OpenRouter model' : n + ' OpenRouter models'} in your menu are removed from Sleutel. Your chats stay as they are.`
      : 'Its key is removed from Sleutel. Your chats stay as they are.';
  if (!await confirmDialog(own ? 'Remove your Anthropic key?' : `Remove ${P.name}?`, text, 'Remove')) return;
  const then = nextRow(p);
  endCheck(p); if (!own) seen && seen.delete(p);
  forgetKey(p, then);
  toast(own ? 'Anthropic key removed' : `${P.name} removed`);         // its row is gone: the toast says where it went
}
function turnOff() {
  const then = nextRow('local');
  endCheck('local'); seen && seen.delete('local');
  turnOffLocal(); toast('Local model turned off.');
  repaintModels(then);
}
// A service removed while it was checked, here or on another device: its note goes, and so does its row.
function gone(p) { notes.delete(p); repaintModels(nextRow(p)); }
// Locked while a service was asked (lock: the count of locks when it was): what it answered is not saved, and nothing
// is said about it (a check of a key on ui/settings.js does the same). Asked before gone(): a lock empties the keys,
// so a keyed service is not ready while locked, and must not be taken for one that was removed.
const lockedMeanwhile = (p, lock) => { if (!lockedSince(lock)) return false; note(p, '', ''); return true; };
// Check on a row: the service is asked again with what is kept (its key, the key this site includes, or the address),
// and the row says what it answered, with the number of models it gives, which the menu then has.
async function checkService(p) {
  const P = PROVIDERS[p], run = (runs.get(p) || 0) + 1, lock = locks; runs.set(p, run);
  note(p, 'busy', 'Checking');
  let list, text;
  try {
    if (p === 'local') { list = await fetchModels('local', S.localKey, S.localUrl); text = list.length ? `Connected. ${count(list.length)} found.` : 'Connected, but no models are loaded on the server yet.'; }
    else if (p === 'anthropic' && !S.keys.anthropic) {
      const site = await claude.find().then(() => claude.road(''));
      if (!site) throw Object.assign(new Error('This site does not include Claude.'), { status: 0 });
      list = await fetchModels(p, site.key, site.base); text = 'Included key works.';
    } else if (P.own) { list = await fetchModels(p, S.keys[p] || '', P.base); text = `Connected. ${count(list.length)} available.`; }
    else { list = await tryKey(p, S.keys[p], P.base); text = `Key works. ${modelsOf(p, list.length)}.`; }
  } catch (e) {
    if (runs.get(p) !== run || lockedMeanwhile(p, lock)) return;
    if (!ready(p)) { gone(p); return; }
    note(p, 'bad', p === 'local' ? (e.name === 'TypeError' ? `Could not connect to ${S.localUrl}.` : explain(e, 'local')) : P.own ? ownProblem(e, new URL(P.base).host, S.keys[p]) : keyProblem(e, p));
    return;
  }
  if (runs.get(p) !== run || lockedMeanwhile(p, lock)) return;
  if (!ready(p)) { gone(p); return; }
  if (list.length || p === 'local') S.models[p] = list;
  saveSettings(); ensureModel();
  // The row is drawn anew (its count) while its line still says Checking; what came of it is said once that line is on
  // the page, as a status line drawn with its words already in it is not read out.
  repaintModels().then(() => afterPaint(() => { if (runs.get(p) === run && (notes.get(p) || [])[0] === 'busy') note(p, 'ok', text); }));
}

/* ---------------- OpenRouter's models ---------------- */

// The list of every model of OpenRouter, asked once when it is needed.
async function catalogOf() {
  if (catalog) return catalog;
  const res = await fetch(baseOf('openrouter') + '/models', { headers: headers('openrouter', keyOf('openrouter')) });
  if (!res.ok) throw new Error(`OpenRouter answered ${res.status}`);
  const j = await res.json();
  return catalog = (j && Array.isArray(j.data) ? j.data : []).filter(m => m && typeof m.id === 'string');
}
const catalogEntry = async id => { const m = (await catalogOf()).find(x => x.id === id); return m ? fromCatalog(m) : null; };
// The models of OpenRouter in the menu: the ones taken, or else the one it comes with (Kimi K3.1 Pro).
const routerMine = () => (S.models.openrouter || []).length ? S.models.openrouter.slice() : PROVIDERS.openrouter.fallback.slice();
async function addRouterModel(id) {
  id = String(id || '').trim();
  if (!id) { note('openrouter', 'bad', 'Write the id of a model of OpenRouter, for example deepseek/deepseek-v4-pro.'); return; }
  const mine = routerMine();
  if (mine.some(m => m.id === id)) { note('openrouter', 'bad', 'That model is in your menu already.'); return; }
  note('openrouter', 'busy', 'Looking it up');
  let m = null; try { m = await catalogEntry(id); } catch {}
  if (!m && catalog) { note('openrouter', 'bad', 'OpenRouter has no model with that id.'); return; }
  if (!ready('openrouter')) return;
  m = m || { id, name: nameOfId(id) };
  S.models.openrouter = [...routerMine(), m];
  saveSettings(); ensureModel();
  forget('router-model');
  // As after Check: the row is drawn anew while its line still says Looking it up, and then says what came of it.
  const done = `${m.name} added to your menu.`;
  repaintModels('svcRouterModel').then(() => afterPaint(() => { if ((notes.get('openrouter') || [])[0] === 'busy') note('openrouter', 'ok', done); }));
}
function dropRouterModel(id) {
  S.models.openrouter = routerMine().filter(m => m.id !== id);
  saveSettings(); ensureModel();
  repaintModels(() => document.querySelector('#setMine .svc-chip button') || $('svcRouterModel'));
}
// In the OpenRouter row: its models in the menu as chips (the last one cannot be taken out, only OpenRouter as a whole),
// Kimi K3.1 Pro to add back while it is not there, and a field to take another one from its list.
function routerPart() {
  const wrap = el('div', 'svc-more'), chips = el('div', 'svc-chips'), mine = routerMine(), kimi = CARDS.find(c => c.service === 'openrouter').model;
  mine.forEach(m => {
    const chip = el('span', 'svc-chip'), t = el('span'); t.textContent = m.name; chip.title = m.id; chip.appendChild(t);
    if (mine.length > 1) { const x = el('button', '', I.x); x.type = 'button'; x.setAttribute('aria-label', `Take ${m.name} out of the menu`); x.addEventListener('click', () => dropRouterModel(m.id)); chip.appendChild(x); }
    chips.appendChild(chip);
  });
  if (!mine.some(m => m.id === kimi.id)) {
    const back = el('button', 'svc-chip is-add', I.plus); back.type = 'button'; back.append(kimi.name);
    back.setAttribute('aria-label', `Add ${kimi.name} to the menu`); back.addEventListener('click', () => addRouterModel(kimi.id));
    chips.appendChild(back);
  }
  const field = el('div', 'key-field'), input = el('input', 'input'), list = el('datalist');
  input.id = 'svcRouterModel'; list.id = 'svcRouterList'; input.setAttribute('list', list.id); input.autocomplete = 'off'; input.spellcheck = false;
  input.placeholder = 'Another model of OpenRouter, for example deepseek/deepseek-v4-pro'; input.setAttribute('aria-label', 'Another model of OpenRouter');
  keep(input, 'router-model');
  input.addEventListener('focus', () => { if (!list.children.length) catalogOf().then(all => { all.forEach(m => { const o = el('option'); o.value = m.id; o.label = fromCatalog(m).name; list.appendChild(o); }); }, () => {}); }, { once: true });
  input.addEventListener('keydown', ev => { if (ev.key === 'Enter' && !ev.isComposing) { ev.preventDefault(); addRouterModel(input.value); } });
  const add = pbtn('Add model', () => addRouterModel(input.value), 'btn btn-small'); add.id = 'svcRouterAdd';
  field.append(input, add);
  wrap.append(chips, field, list);
  return wrap;
}

/* ---------------- Add a service ---------------- */

// Gemini and OpenRouter: their key field, with Add until they are added and Check key after (ui/settings.js checks the
// key, keeps it and adds the service). The field shows the key that is kept, or what is typed and not saved.
function serviceRow(c) {
  const p = c.service, row = keyRow(p, ready(p) ? 'Check key' : 'Add', () => checkKey(p)), f = row.querySelector('input');
  row.dataset.card = c.id;
  f.value = S.keys[p] || '';
  keep(f, 'key-' + p);
  return row;
}
// Another AI by its address. Its three fields keep the names they always had (Address of the service, …), and say
// Address, Name and API key above them.
function ownRow() {
  const form = el('div', 'svc-form');
  const field = (id, name, type, label, text, placeholder) => {
    const box = el('div', 'svc-field'), l = el('label'), i = el('input', 'input' + (type === 'password' ? ' is-key' : ''));
    i.id = id; i.type = type === 'password' ? keyType(id) : type; i.placeholder = placeholder; i.autocomplete = 'off'; i.spellcheck = false;
    i.setAttribute('aria-label', label); l.htmlFor = id; l.textContent = text;
    keep(i, name);
    i.addEventListener('keydown', ev => { if (ev.key === 'Enter' && !ev.isComposing) { ev.preventDefault(); addOwn(); } });
    box.append(l, i); form.appendChild(box);
  };
  field('svcOwnAddress', 'own-address', 'url', 'Address of the service', 'Address', 'https://api.example.com/v1');
  field('svcOwnName', 'own-name', 'text', 'Name of the service', 'Name', 'My server');
  field('svcOwnKey', 'own-key', 'password', 'API key of the service', 'API key', 'Only if it asks for one');
  const add = pbtn('Add', () => addOwn(), 'btn btn-small'); add.id = 'svcOwnAdd';
  form.appendChild(add);
  const { row, status } = settingRow({ name: 'Another AI by its address', desc: 'Any AI service that works like the OpenAI API (most servers do).', control: form, stacked: true, status: 'svcOwnStatus' });
  if (ownNote) ownSay(...ownNote, status);
  return row;
}
// What the line under the form says: [kind, text, actions]. A question has two actions, each with an id, so that the
// focus finds it again when the form is drawn anew. A button of the line that has the focus goes with what the line
// said; the focus then goes to the address, where what went wrong is put right, or the next one is typed.
let ownNote = null;
function ownSay(kind, text, actions = [], line = $('svcOwnStatus')) {
  ownNote = text ? [kind, text, actions] : null;
  if (!line) return;
  const had = line.contains(document.activeElement);
  setStatus(line, kind, text, actions[0]);
  actions.slice(1).forEach(a => { const b = pbtn(a.label, a.run, 'btn btn-small'); if (a.id) b.id = a.id; line.appendChild(b); });
  if (had && !line.contains(document.activeElement)) { const f = $('svcOwnAddress'); if (f) f.focus({ preventScroll: true }); }
}
const ownProblem = (e, host, key) => e.name === 'TypeError' ? `Could not reach ${host}. Check the address, and that the service lets this page connect (CORS).`
  : e.status === 401 || e.status === 403 ? `${host} did not accept ${key ? 'the key' : 'a request without a key'}.`
    : e.status === 404 ? 'There is no list of models at that address. Most services want the address that ends in /v1.'
      : `${host} answered with an error${e.status ? ` (${e.status})` : ''}: ${e.message || 'nothing more was said'}`;
let adding = false;                           // an add that is asking the service: Add waits for it
// An AI added by its address: its list of models is asked first, so that what is added works. An address on this
// computer is asked about first: as the local model it is free and private, which another AI is not. asked: the address
// that question was answered for ('Add as another AI').
async function addOwn(asked) {
  const v = id => ($(id) || { value: '' }).value, name = v('svcOwnName'), key = v('svcOwnKey').trim(), base = addressOf(v('svcOwnAddress'));
  if (!base) { ownSay('bad', 'Write the address of the service, for example https://api.example.com/v1. A key goes in its own field.'); return; }
  if (S.localUrl && addressOf(S.localUrl) === base) { ownSay('', 'This is your local model already.'); return; }
  if (PIDS.some(p => PROVIDERS[p].base === base)) { ownSay('bad', 'That service is in Sleutel already.'); return; }
  if (onThisComputer(base) && asked !== base) {
    ownSay('warn', 'This address is on your computer. Use it as your local model? Then it is free, private, used by Save tokens and left alone by the privacy mask.',
      [{ label: 'Use as local model', id: 'svcOwnLocal', run: () => useOwnAsLocal(base, key) },
        { label: 'Add as another AI', id: 'svcOwnOther', run: () => addOwn(base) }]);
    return;
  }
  if (adding) return;
  const host = new URL(base).host, lock = locks;
  ownSay('busy', 'Connecting'); adding = true;
  let list;
  try { list = await fetchModels('local', key, base); }
  catch (e) { if (lockedSince(lock)) ownSay('', ''); else ownSay('bad', ownProblem(e, host, key)); return; }
  finally { adding = false; }
  // Locked meanwhile: the AI is not added, also not once the app was unlocked again: in the locked app its key could not
  // be sealed (unlocking would leave it without one), and the lock said Key not saved when a key was typed. The address
  // and the name stay in the form.
  if (lockedSince(lock)) { ownSay('', ''); return; }
  if (!list.length) { ownSay('bad', `${host} answered, but lists no models.`); return; }
  const id = 'own-' + Math.random().toString(36).slice(2, 8).padEnd(6, '0');
  S.services = [...(Array.isArray(S.services) ? S.services : []), { id, name: String(name || '').trim().slice(0, 60) || host, base }];
  if (key) S.keys[id] = key;
  S.models[id] = list;
  placeServices(); saveSettings(); ensureModel();
  forget('own-address', 'own-name', 'own-key');                        // the form is empty for the next one
  const done = `${PROVIDERS[id].name} added: ${count(list.length)}.`;
  toast(`${done} Pick one with the model button below the message box.`);
  // As after Check: the form is drawn anew while its line still says Connecting, and then that line says what came of it.
  repaintModels('svcOwnAddress').then(() => afterPaint(() => { if (ownNote && ownNote[0] === 'busy') ownSay('ok', done); }));
}
// Use as local model: the address goes to the local model, where it is checked and saved (ui/settings.js); the form is
// emptied once it is.
async function useOwnAsLocal(base, key) {
  ownSay('', '');
  if (await useAsLocal(base, key)) { forget('own-address', 'own-name', 'own-key'); repaintModels(); }
}
async function removeOwn(id) {
  const P = PROVIDERS[id]; if (!P) return;
  if (!await confirmDialog(`Remove ${P.name}?`, 'It is removed from Sleutel with its key. Your chats stay as they are.', 'Remove')) return;
  const then = nextRow(id);
  if (editing && editing.p === id) endEditing();
  S.services = (S.services || []).filter(s => s.id !== id); delete S.keys[id]; delete S.models[id];
  endCheck(id);
  placeServices(); saveSettings(); ensureModel();
  toast(`${P.name} removed`);
  repaintModels(then);
}
// Change address and Replace key of an added AI: a field under its row, which is checked with the service before it is
// saved. Esc, Cancel, another edit and Remove end the edit and leave the service as it was, also while its save is
// asking the service: that save then changes nothing. A save that has started goes on when Settings closes, and a
// toast says how it went.
let editing = null;                           // { p, what: 'address' | 'key', busy: its save is asking, ended }
function editOwn(p, what) {
  endEditing();
  editing = { p, what }; forget('own-edit');
  repaintModels().then(() => { const f = $('svcEdit'); if (f) { f.focus(); f.select(); } });
}
// The edit that is open ends here. A save of it that is still asking the service is let go, and its row says so.
function endEditing() {
  if (editing && editing.busy) { editing.ended = true; note(editing.p, '', 'Not changed.'); }
  editing = null;
}
function editRow(p) {
  const P = PROVIDERS[p], what = editing.what, field = el('div', 'key-field'), input = el('input', 'input' + (what === 'key' ? ' is-key' : ''));
  input.id = 'svcEdit'; input.type = what === 'key' ? keyType(input.id) : 'url'; input.autocomplete = 'off'; input.spellcheck = false;
  input.value = what === 'address' ? P.base : '';
  input.placeholder = what === 'address' ? 'https://api.example.com/v1' : 'Empty for a service without a key';
  keep(input, 'own-edit');
  input.addEventListener('keydown', ev => {
    if (ev.key === 'Enter' && !ev.isComposing) { ev.preventDefault(); saveEdit(p); }
    if (ev.key === 'Escape') { ev.preventDefault(); endEdit(p); }
  });
  field.append(input, pbtn('Save', () => saveEdit(p), 'btn btn-small'));
  const { row } = settingRow({ name: what === 'address' ? `New address of ${P.name}` : `New API key of ${P.name}`, control: [field, { label: 'Cancel', run: () => endEdit(p) }], stacked: true, sub: true });
  return row;
}
function endEdit(p) { endEditing(); forget('own-edit'); return repaintModels(`mine-${p}-more`); }
// Whether the row of a service is on the page Settings shows; where it is not, a toast says what its line says.
const rowShown = p => { const r = document.querySelector(`#setMine [data-svc="${p}"]`); return !!r && $('settings').open && r.getClientRects().length > 0; };
async function saveEdit(p) {
  const P = PROVIDERS[p], mine = editing, input = $('svcEdit');
  if (!P || !mine || mine.p !== p || mine.busy || !input) return;          // once at a time: Enter again waits for the answer
  const what = mine.what, typedNow = input.value;
  const base = what === 'address' ? addressOf(typedNow) : P.base, key = what === 'key' ? typedNow.trim() : S.keys[p] || '';
  if (!base) { note(p, 'bad', 'Write the address of the service, for example https://api.example.com/v1. A key goes in its own field.'); return; }
  if (base !== P.base && PIDS.some(q => PROVIDERS[q].base === base)) { note(p, 'bad', 'That service is in Sleutel already.'); return; }
  note(p, 'busy', 'Connecting'); mine.busy = true;
  const host = new URL(base).host, lock = locks;
  let list = [], problem = '';
  try { list = await fetchModels('local', key, base); if (!list.length) problem = `${host} answered, but lists no models.`; }
  catch (e) { problem = ownProblem(e, host, key); }
  mine.busy = false;
  if (mine.ended || !PROVIDERS[p]) return;                                   // the edit ended meanwhile: nothing changes
  // Locked meanwhile, also when unlocked again by now: nothing changes either. A new key could not be sealed, unlocking
  // would put the saved one back under a notice that said it was saved, and the lock said Key not saved.
  if (lockedSince(lock)) { if (editing === mine) editing = null; note(p, '', 'Not changed.'); return; }
  const open = editing === mine, field = $('svcEdit'), named = what === 'address' ? `The new address of ${P.name}` : `The new API key of ${P.name}`;
  if (open && field && field.value !== typedNow) { note(p, '', `The ${what} changed while it was checked. Save it again.`); return; }
  if (problem) { note(p, 'bad', problem); if (!rowShown(p)) toast(`${named} was not saved. ${problem}`); return; }
  if (what === 'address') { S.services = (S.services || []).map(s => s.id === p ? { ...s, base } : s); placeServices(); }
  else if (key) S.keys[p] = key; else delete S.keys[p];
  S.models[p] = list; saveSettings(); ensureModel();
  if (!rowShown(p)) toast(`${named} is saved.`);
  // As after Check: the row is drawn anew while its line still says Connecting, and then says what came of it.
  const done = `Saved. ${count(list.length)} available.`;
  (open ? endEdit(p) : repaintModels()).then(() => afterPaint(() => { if ((notes.get(p) || [])[0] === 'busy') note(p, 'ok', done); }));
}
// The rows are drawn anew. The fold at the end is made once and stays where it is, open or closed, and with the focus
// when it has it.
function fillServices(box) {
  const fold = keysHelpFold();
  [...box.childNodes].forEach(n => { if (n !== fold) n.remove(); });
  box.prepend(...CARDS.map(serviceRow), ownRow());
  if (fold.parentNode !== box) box.append(fold);
}

/* ---------------- On this computer ---------------- */

const DETECT_HELP = 'Detect looks for model servers on this computer (your browser may ask whether this page may do that).';
// Detect stands at the top of the section, made once, so that it keeps the focus while it looks; its help goes under the
// words of the section head, next to it. The help and the line that says what it found are made once as well, so that a
// screen reader hears what changes in them.
let help = null, foundLine = null;
function fillFound(box) {
  if (!help) {
    help = el('p', 'set-section-desc'); help.id = 'svcDetectHelp'; help.textContent = DETECT_HELP;
    foundLine = el('p', 'key-status'); foundLine.id = 'svcFound'; foundLine.setAttribute('role', 'status');
  }
  let go = $('svcDetect');
  if (!go) { sectionHead(box, { action: { label: 'Detect', id: 'svcDetect', title: DETECT_HELP, run: () => detect() } }); go = $('svcDetect'); }
  if (go) { go.textContent = found.busy ? 'Detecting…' : 'Detect'; go.setAttribute('aria-disabled', String(found.busy)); go.setAttribute('aria-describedby', help.id); }
  const ok = found.servers.filter(s => s.state === 'ok').length;
  setStatus(foundLine, found.busy ? 'busy' : ok ? 'ok' : '', found.note);
  box.textContent = '';
  const words = go && go.parentNode && go.parentNode.querySelector(':scope > div');
  if (words) { if (help.parentNode !== words) words.appendChild(help); } else box.append(help);
  box.append(foundLine);
  if (!found.servers.length) return;
  const head = el('h5', 'set-sub'); head.textContent = `Found on this computer (${found.servers.length})`;
  box.append(head, ...found.servers.map(serverRow));
}
function serverRow(s) {
  const n = (s.models || []).length, here = s.state === 'ok' && S.localUrl.replace(/\/+$/, '') === s.base;
  const desc = s.state === 'ok' ? `${s.base} · ${n ? `${count(n)}: ${s.models.slice(0, 4).join(', ')}${n > 4 ? '…' : ''}` : 'no models loaded yet'}`
    : `Something answers at ${s.base}, but it does not let this page connect. ${s.opening || ''}`.trim();
  // The badge takes the id of the Use button it replaces, so that the focus stays in the row (ui/settings.js repaintModels).
  const mark = here && badge('In use', 'ok'); if (mark) { mark.id = 'server-' + s.port; mark.tabIndex = -1; }
  const control = s.state !== 'ok' ? [] : mark || { label: 'Use', run: () => useServer(s) };
  const { row } = settingRow({ name: `${s.name} on this computer`, desc, control, id: 'server-' + s.port });
  row.dataset.server = String(s.port);
  return row;
}
// A model server Detect found becomes the local model, in one click.
function useServer(s) { useLocal(s.base, s.models.map(id => ({ id, name: id })), s.name); }
const repaint = () => { const b = $('setFound'); if (b && b.isConnected) fillFound(b); };

// Its parts of Settings (Models & keys), filled every time their page is shown. holds names the fields they draw, so
// that a way to an added AI, to the key of Gemini or OpenRouter, or to the address of an AI to add finds the page.
export const serviceListSettings = { box: 'setMine', holds: [/^key-own-/, /^mine-/], fill: fillMine };
export const servicesSettings = { box: 'setServices', holds: [/^key-/, 'svcOwnAddress', 'keysHelp'], fill: fillServices };
export const foundSettings = { box: 'setFound', holds: ['fLocal', 'fLocalKey', 'check-local', 'svcDetect'], fill: fillFound };
