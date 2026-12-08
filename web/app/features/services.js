// AI services besides the three that have a key field, on the Models & keys page of Settings (what it knows before it
// asks anything is in features/findable.js):
//   Found on this computer  cards of services that are added with one key (Gemini with a free key from Google AI
//                           Studio, Kimi K3.1 Pro through OpenRouter), the model servers that Detect finds running on
//                           this computer, and the agent programs ("harnesses") on the sandbox computer
//   Add an AI by its address  any service that speaks the OpenAI format, with a key if it asks for one
// What is added or removed here is saved at once. Keys go where the other keys go (S.keys), so with encryption on they
// are sealed with them; the added services are kept in S.services (core/providers.js puts them among the providers).
import { I } from '../core/icons.js';
import { $, el } from '../core/dom.js';
import { addressOf, fromCatalog, nameOfId, PIDS, PROVIDERS } from '../core/providers.js';
import { baseOf, keyOf, placeServices, ready, S } from '../core/settings.js';
import { saveSettings } from '../core/save.js';
import { SYNC } from '../core/sync.js';
import { confirmDialog, toast } from '../ui/toast.js';
import { pbtn } from '../ui/panel.js';
import { refreshPart, repaintOpenPage } from '../ui/settings-pages.js';
import { clearUnsaved } from '../ui/settings-save.js';
import { ensureModel, fetchModels, tryKey } from '../chat/models.js';
import { explain, headers } from '../chat/api.js';
import { sbxCall } from '../sandbox/api.js';
import { envById, envName, envSpec, sbxEnvs } from '../sandbox/envs.js';
import { openTerminal } from '../sandbox/terminal.js';
import { CARDS, HARNESS_PROBE, harnessesFrom, harnessesIn, LOCAL_SERVERS, modelIdsOf } from './findable.js';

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

// What Detect found: kept while the page is open.
const found = { servers: [], harnesses: [], asked: false, busy: false, note: '' };
let tab = 'providers', catalog = null;

async function detectServers() { return (await Promise.all(LOCAL_SERVERS.map(probe))).filter(Boolean); }
// The agent programs of the sandbox computer in the default environment, asked of the server. Only when the computer
// is on: Detect starts no sandbox for someone who does not use one.
async function detectHarnesses() {
  if (!SYNC.on() || !(S.sandbox && S.sandbox.on)) return { list: [], note: '' };
  const e = envById(S.sandbox.env || '');
  try {
    const r = await sbxCall('run', { session: 'terminal', command: HARNESS_PROBE, timeout: 30, internet: false, ...(e ? { env: envSpec(e) } : {}), files: [] });
    if (r.setup === 'running') return { list: [], note: 'The sandbox computer is still being set up. Detect again in a minute.' };
    if (r.setup === 'failed') return { list: [], note: 'The sandbox computer could not be set up, so it was not looked at.' };
    return { list: harnessesFrom(r.stdout).map(x => ({ ...x, env: e })), note: '' };
  } catch (err) { return { list: [], note: `The sandbox computer could not be asked: ${err.message || 'no answer'}.` }; }
}
async function detect() {
  if (found.busy) return;
  found.busy = true; found.note = 'Looking on this computer and on the sandbox computer…'; repaint();
  const [servers, h] = await Promise.all([detectServers(), detectHarnesses()]);
  Object.assign(found, { servers, harnesses: h.list, asked: true, busy: false });
  const ok = servers.filter(s => s.state === 'ok').length, shut = servers.length - ok, nh = allHarnesses().length;
  found.note = [`Found ${ok ? ok + ' model server' + (ok > 1 ? 's' : '') : 'no model server'} on this computer${shut ? ` (and ${shut} that does not let this page connect)` : ''}` +
    `${SYNC.on() && S.sandbox && S.sandbox.on ? `, and ${nh ? nh + ' agent program' + (nh > 1 ? 's' : '') : 'no agent program'} on the sandbox computer` : ''}.`, h.note].filter(Boolean).join(' ');
  repaint();
}
// The harnesses that are known: the ones Detect saw, then the ones environments bring that it did not see.
function allHarnesses() {
  const seen = found.harnesses.slice();
  harnessesIn(sbxEnvs()).forEach(x => { if (!seen.some(y => y.harness === x.harness && (y.env || null) === x.env)) seen.push(x); });
  return seen;
}

/* ---------------- adding and removing ---------------- */

const has = (p, id) => { const l = S.models[p] || []; return l.length ? l.some(m => m.id === id) : PROVIDERS[p].fallback.some(m => m.id === id); };
const cardAdded = c => ready(c.service) && (!c.model || has(c.service, c.model.id));
const keyPlace = () => S.lock ? 'API key (encrypted with your other keys)' : 'API key (stored with your other keys)';
const say = (st, text, kind) => { st.textContent = text; st.className = 'key-status' + (kind ? ' ' + kind : ''); };
function changed(note) { saveSettings(); ensureModel(); if (note) toast(note); refreshPart('setServices'); }

async function addCard(c, input, st) {
  const key = input ? input.value.trim() : S.keys[c.service];
  if (!key) { say(st, 'Paste a key first.', 'bad'); return; }
  say(st, 'Checking the key…');
  try {
    const list = await tryKey(c.service, key);
    S.keys[c.service] = key;
    if (c.model) {
      // The model of the card joins the models of this service in the menu, with the name and price the service gives it.
      const mine = (S.models[c.service] || []).filter(m => m.id !== c.model.id);
      S.models[c.service] = [list.find(m => m.id === c.model.id) || await catalogEntry(c.model.id).catch(() => null) || c.model, ...mine];
    } else S.models[c.service] = list;
    changed(`${c.title} added. Pick it with the model button below the message box.`);
  } catch (e) { say(st, explain(e, c.service), 'bad'); }
}
async function removeService(p, title) {
  if (!await confirmDialog(`Remove ${title}?`, `The key is removed from Sleutel${S.models[p] && p === 'openrouter' ? ', and so are the OpenRouter models in your menu' : ''}. Your chats stay as they are.`, 'Remove')) return;
  delete S.keys[p]; delete S.models[p];
  changed(`${title} removed`);
}
// The list of every model of OpenRouter, asked once when it is needed.
async function catalogOf() {
  if (catalog) return catalog;
  const res = await fetch(baseOf('openrouter') + '/models', { headers: headers('openrouter', keyOf('openrouter')) });
  if (!res.ok) throw new Error(`OpenRouter answered ${res.status}`);
  const j = await res.json();
  return catalog = (j && Array.isArray(j.data) ? j.data : []).filter(m => m && typeof m.id === 'string');
}
const catalogEntry = async id => { const m = (await catalogOf()).find(x => x.id === id); return m ? fromCatalog(m) : null; };
async function addRouterModel(input, st) {
  const id = input.value.trim(); if (!id) { say(st, 'Write the id of a model of OpenRouter, for example deepseek/deepseek-v4-pro.', 'bad'); return; }
  const mine = routerMine();
  if (mine.some(m => m.id === id)) { say(st, 'That model is in your menu already.', 'bad'); return; }
  say(st, 'Looking it up…');
  let m = null; try { m = await catalogEntry(id); } catch {}
  if (!m && catalog) { say(st, 'OpenRouter has no model with that id.', 'bad'); return; }
  S.models.openrouter = [...mine, m || { id, name: nameOfId(id) }];
  changed(`${(m || { name: id }).name} added to your menu`);
}
// The models of OpenRouter in the menu: the ones taken, or else the first one it comes with.
const routerMine = () => (S.models.openrouter || []).length ? S.models.openrouter.slice() : PROVIDERS.openrouter.fallback.slice();
function dropRouterModel(id) {
  S.models.openrouter = routerMine().filter(m => m.id !== id);
  changed();
}

// An AI added by its address: its list of models is asked first, so that what is added works.
async function addOwn(name, address, key, st) {
  const base = addressOf(address);
  if (!base) { say(st, 'Write the address of the service, for example https://api.example.com/v1. A key goes in its own field.', 'bad'); return; }
  if (PIDS.some(p => PROVIDERS[p].base === base)) { say(st, 'That service is in Sleutel already.', 'bad'); return; }
  const host = new URL(base).host;
  say(st, 'Connecting…');
  let list;
  try { list = await fetchModels('local', key, base); }
  catch (e) {
    say(st, e.name === 'TypeError' ? `Could not reach ${host}. Check the address, and that the service lets this page connect (CORS).`
      : e.status === 401 || e.status === 403 ? `${host} did not accept ${key ? 'the key' : 'a request without a key'}.`
      : e.status === 404 ? 'There is no list of models at that address. Most services want the address that ends in /v1.'
      : `${host} answered with an error${e.status ? ` (${e.status})` : ''}: ${e.message || 'nothing more was said'}`, 'bad');
    return;
  }
  if (!list.length) { say(st, `${host} answered, but lists no models.`, 'bad'); return; }
  const id = 'own-' + Math.random().toString(36).slice(2, 8).padEnd(6, '0');
  S.services = [...(Array.isArray(S.services) ? S.services : []), { id, name: String(name || '').trim().slice(0, 60) || host, base }];
  if (key) S.keys[id] = key;
  S.models[id] = list;
  placeServices();
  changed(`${PROVIDERS[id].name} added: ${list.length} model${list.length > 1 ? 's' : ''}. Pick one with the model button below the message box.`);
  return true;
}
async function removeOwn(id) {
  const P = PROVIDERS[id]; if (!P) return;
  if (!await confirmDialog(`Remove ${P.name}?`, 'It is removed from Sleutel with its key. Your chats stay as they are.', 'Remove')) return;
  S.services = (S.services || []).filter(s => s.id !== id); delete S.keys[id]; delete S.models[id];
  placeServices();
  changed(`${P.name} removed`);
}
// A model server Detect found becomes the local model.
// It answered without a key, so the key of the server that was the local model before is not sent to it.
function useServer(s) {
  S.localUrl = s.base; S.localKey = ''; S.models.local = s.models.map(id => ({ id, name: id }));
  clearUnsaved('fLocal'); clearUnsaved('fLocalKey');                    // what was typed there gives way to the server that was picked
  changed(`${s.name} is your local model now`); repaintOpenPage();       // the address field shows it, from the settings
}

/* ---------------- the page ---------------- */

function card(c) {
  const box = el('div', 'svc-card'), added = cardAdded(c), st = el('p', 'key-status');
  box.dataset.card = c.id; st.setAttribute('role', 'status');
  const top = el('div', 'svc-top'), title = el('span', 'svc-title'); title.textContent = c.title; top.appendChild(title);
  const text = el('p', 'svc-text'); text.append(c.text + ' (');
  const a = el('a'); a.href = c.link; a.target = '_blank'; a.rel = 'noopener'; a.textContent = c.link.replace(/^https:\/\//, ''); text.append(a, ')');
  box.append(top, text);
  if (added) {
    const state = el('span', 'svc-state', I.check); state.append('Added'); top.append(state, pbtn('Remove', () => removeService(c.service, PROVIDERS[c.service].name), 'btn btn-small'));
  } else {
    const row = el('div', 'key-row');
    let input = null;
    if (!S.keys[c.service]) {
      input = el('input', 'input'); input.type = 'password'; input.placeholder = keyPlace(); input.autocomplete = 'off'; input.spellcheck = false;
      input.dataset.keep = c.id; input.setAttribute('aria-label', `${c.title}: API key`);
      input.addEventListener('keydown', ev => { if (ev.key === 'Enter') { ev.preventDefault(); addCard(c, input, st); } });
      row.appendChild(input);
    }
    row.appendChild(pbtn(input ? 'Add' : `Add ${c.model ? c.model.name : c.title}`, () => addCard(c, input, st)));
    box.appendChild(row);
  }
  box.appendChild(st);
  if (c.service === 'openrouter' && S.keys.openrouter) box.appendChild(routerModels());
  return box;
}
// The models of OpenRouter in the menu, and a field to take another one from its list.
function routerModels() {
  const wrap = el('div', 'svc-more'), chips = el('div', 'svc-chips'), mine = routerMine();
  mine.forEach(m => {
    const chip = el('span', 'svc-chip'), t = el('span'); t.textContent = m.name; chip.title = m.id; chip.appendChild(t);
    if (mine.length > 1) { const x = el('button', '', I.x); x.type = 'button'; x.setAttribute('aria-label', `Take ${m.name} out of the menu`); x.addEventListener('click', () => dropRouterModel(m.id)); chip.appendChild(x); }
    chips.appendChild(chip);
  });
  const row = el('div', 'key-row'), input = el('input', 'input'), list = el('datalist'), st = el('p', 'key-status');
  list.id = 'svcRouterList'; input.setAttribute('list', list.id); input.placeholder = 'Another model of OpenRouter, for example deepseek/deepseek-v4-pro'; input.autocomplete = 'off'; input.spellcheck = false;
  input.dataset.keep = 'router-model'; input.setAttribute('aria-label', 'Another model of OpenRouter'); st.setAttribute('role', 'status');
  input.addEventListener('focus', () => { if (!list.children.length) catalogOf().then(all => { all.forEach(m => { const o = el('option'); o.value = m.id; o.label = fromCatalog(m).name; list.appendChild(o); }); }, () => {}); }, { once: true });
  input.addEventListener('keydown', ev => { if (ev.key === 'Enter') { ev.preventDefault(); addRouterModel(input, st); } });
  row.append(input, pbtn('Add model', () => addRouterModel(input, st)));
  const label = el('p', 'svc-text'); label.textContent = 'In your menu:';
  wrap.append(label, chips, row, list, st);
  return wrap;
}
function serverCard(s) {
  const box = el('div', 'svc-card'), top = el('div', 'svc-top'), title = el('span', 'svc-title'), text = el('p', 'svc-text');
  box.dataset.server = String(s.port); title.textContent = `${s.name} on this computer`; top.appendChild(title);
  if (s.state === 'ok') {
    text.textContent = `${s.base} · ${s.models.length ? `${s.models.length} model${s.models.length > 1 ? 's' : ''}: ${s.models.slice(0, 4).join(', ')}${s.models.length > 4 ? '…' : ''}` : 'no models loaded yet'}`;
    if (S.localUrl === s.base) { const state = el('span', 'svc-state', I.check); state.append('In use'); top.appendChild(state); }
    else top.appendChild(pbtn('Use', () => useServer(s), 'btn btn-small'));
  } else text.textContent = `Something answers at ${s.base}, but it does not let this page connect. ${s.opening || ''}`;
  box.append(top, text);
  return box;
}
function harnessCard({ harness: h, env, at }) {
  const box = el('div', 'svc-card'), top = el('div', 'svc-top'), title = el('span', 'svc-title'), text = el('p', 'svc-text');
  box.dataset.harness = h.cmd; title.textContent = h.name; top.append(title, pbtn('Open terminal', () => openTerminal(env || null, null), 'btn btn-small'));
  text.textContent = `${at ? `${at}, ` : ''}on the sandbox computer, environment “${envName(env)}”.${h.example ? ` Try ${h.example} in the terminal; it needs its own key in the variables of the environment.` : ''}`;
  box.append(top, text);
  return box;
}
function noHarness() {
  const p = el('p', 'svc-text');
  p.textContent = !SYNC.on() ? 'Agent programs such as Claude Code, Codex or Gemini CLI run on the sandbox computer of your Sleutel server. Open Sleutel through its own web address to use it.'
    : !(S.sandbox && S.sandbox.on) ? 'Agent programs such as Claude Code, Codex or Gemini CLI run on the sandbox computer. Turn the computer on (+ › Computer), then choose Detect.'
    : found.asked ? 'No agent program found. Add one to an environment as an npm package, for example @anthropic-ai/claude-code, @openai/codex or @google/gemini-cli, then choose Detect.'
    : 'Choose Detect to look for agent programs such as Claude Code, Codex or Gemini CLI on the sandbox computer.';
  return p;
}
export function fillServices(box) {
  const kept = {}; box.querySelectorAll('input[data-keep]').forEach(i => { if (i.value) kept[i.dataset.keep] = i.value; });     // what is being typed survives a repaint
  box.textContent = '';
  const providers = [...CARDS.map(card), ...found.servers.map(serverCard)], harnesses = allHarnesses();
  const head = el('div', 'set-sub'); head.textContent = 'Found on this computer';
  const bar = el('div', 'svc-bar'), seg = el('div', 'seg'); seg.setAttribute('role', 'tablist');
  [['providers', `Providers (${providers.length})`], ['harnesses', `Harnesses (${harnesses.length})`]].forEach(([id, label]) => {
    const b = el('button', 'seg-btn' + (tab === id ? ' is-on' : '')); b.type = 'button'; b.textContent = label; b.dataset.tab = id;
    b.setAttribute('role', 'tab'); b.setAttribute('aria-selected', tab === id);
    b.addEventListener('click', () => { tab = id; repaint(); }); seg.appendChild(b);
  });
  const go = pbtn(found.busy ? 'Detecting…' : 'Detect', detect, 'btn btn-small'); go.id = 'svcDetect'; go.disabled = found.busy;
  bar.append(seg, go);
  const note = el('p', 'key-status'); note.id = 'svcFound'; note.setAttribute('role', 'status'); note.textContent = found.note;
  const cards = el('div', 'svc-cards'); cards.setAttribute('role', 'tabpanel');
  if (tab === 'providers') cards.append(...providers); else if (harnesses.length) cards.append(...harnesses.map(harnessCard)); else cards.appendChild(noHarness());
  const help = el('p', 'help'); help.textContent = 'Detect looks for model servers on this computer (your browser may ask whether this page may do that) and for agent programs on the sandbox computer.';
  box.append(head, bar, note, cards, help, ownPart());
  box.querySelectorAll('input[data-keep]').forEach(i => { if (kept[i.dataset.keep]) i.value = kept[i.dataset.keep]; });
}
function ownPart() {
  const wrap = el('div'), head = el('div', 'set-sub'), help = el('p', 'help'), form = el('div', 'svc-form'), st = el('p', 'key-status'), list = el('div', 'svc-own');
  head.textContent = 'Add an AI by its address';
  help.textContent = 'Any service that speaks the OpenAI format: a server in your network, or a service on the internet. Your messages go only to that address, and the key only with them.';
  const field = (keep, label, type, placeholder, cls) => { const i = el('input', 'input' + (cls ? ' ' + cls : '')); i.type = type; i.placeholder = placeholder; i.autocomplete = 'off'; i.spellcheck = false; i.dataset.keep = keep; i.setAttribute('aria-label', label); return i; };
  const name = field('own-name', 'Name of the service', 'text', 'Name, for example My server'), address = field('own-address', 'Address of the service', 'url', 'https://api.example.com/v1'),
    key = field('own-key', 'API key of the service', 'password', 'API key, if it asks for one', 'svc-key');
  const add = pbtn('Add', async () => { add.disabled = true; try { if (await addOwn(name.value, address.value, key.value.trim(), st)) { name.value = address.value = key.value = ''; } } finally { add.disabled = false; } }, 'btn');
  add.id = 'svcOwnAdd';
  [name, address, key].forEach(i => i.addEventListener('keydown', ev => { if (ev.key === 'Enter') { ev.preventDefault(); add.click(); } }));
  form.append(address, name, key, add); st.id = 'svcOwnStatus'; st.setAttribute('role', 'status');
  PIDS.filter(p => PROVIDERS[p].own).forEach(p => {
    const P = PROVIDERS[p], row = el('div', 'svc-own-row'), t = el('span', 'svc-own-name'), sub = el('span', 'svc-own-sub'), n = (S.models[p] || []).length;
    t.textContent = P.name; sub.textContent = `${P.base} · ${n} model${n === 1 ? '' : 's'}${S.keys[p] ? ' · with a key' : ''}`;
    row.dataset.own = p; row.append(t, sub, pbtn('Remove', () => removeOwn(p), 'btn btn-small'));
    list.appendChild(row);
  });
  wrap.append(head, help, form, st, list);
  return wrap;
}
const repaint = () => { const b = $('setServices'); if (b && b.isConnected) fillServices(b); };
// Its part of Settings: a box that is filled every time its page is shown.
export const servicesSettings = { box: 'setServices', cls: 'field', fill: fillServices };
