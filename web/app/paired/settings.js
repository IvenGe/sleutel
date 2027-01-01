// Settings › Computer › Paired devices (design device-control 1.13): the devices of the account with what each last
// reported, each with its menu (Ask in Sleutel too, Rename…, Unpair…), Pair a device…, Get the Sleutel client, Pause all
// paired devices and the line about the server's updates. Nothing of it, and no question about it, while the server
// names no release of the Sleutel client (design 1.2).
import { $, el } from '../core/dom.js';
import { openMenu } from '../ui/menu.js';
import { confirmDialog, toast } from '../ui/toast.js';
import { openEditor } from '../ui/editor.js';
import { sectionHead, settingList, settingRow, settingSection, switchEl } from '../ui/controls.js';
import { changeList, forgetList, listFresh, listNow, pairedCall, pairedList, updaterStatus } from './api.js';
import { learnRelease, releaseNow } from './registry.js';
import { openPairDialog } from './pair.js';
import { atText as at, clonedLine, deviceLine, termsLine, untilText as until, updaterLine } from './words.js';

const ABOUT = 'Your own computers and phones, paired with Sleutel through the Sleutel client. A chat can use one when you switch it on in + › Computer. '
  + 'Nothing runs, is seen or typed on a device unless you allow it there, on the terms you set on that device; Sleutel cannot change those terms.';
const RELEASES = 'https://github.com/IvenGe/sleutel/releases/tag/client-v';
const GET_SUB = 'For Linux, Windows, Mac and Android, from the releases of Sleutel on GitHub';
const ASKS = [['never', 'No, the device asks'], ['risky', 'Before risky commands'], ['always', 'Before every command and action']];
const ASKS_INTRO = 'Sleutel can ask you here too, before it sends a command. The device still asks as you set it there.';
const ASKED = { never: name => `Sleutel adds no question for “${name}”; the device asks as you set it there.`,
  risky: name => `Sleutel asks you too before risky commands on “${name}”.`, always: name => `Sleutel asks you too before every command and action on “${name}”.` };
const optsId = id => 'pairedOpts-' + id;

// The section, after the environments of Settings › Computer (sandbox/settings.js fillSandbox draws it with the others).
// While it is not known whether the server names a release, there is none, and again() draws the page once it is.
export function pairedPart(again) {
  const v = releaseNow();
  if (v === null) { learnRelease().then(r => { if (r) again(); }); return []; }
  return v ? [section(v)] : [];
}

// Settings opened anew asks the server for the devices (how they stand changes by the minute); drawn again while it stays
// open (after a sync, a change of a setting) it shows the list it has, for 30 seconds.
let shown = false;
const watched = new WeakSet();
function section(version) {
  const sec = settingSection({ id: 'pairedDevices', title: 'Paired devices', count: countOf(listNow()), desc: ABOUT });
  const body = el('div', 'paired-body'); body.id = 'pairedBody';
  sec.appendChild(body);
  const fresh = !shown || !listFresh();
  shown = true;
  const d = $('settings');
  if (d && !watched.has(d)) { watched.add(d); new MutationObserver(() => { if (!d.open) shown = false; }).observe(d, { attributeFilter: ['open'] }); }
  body.dataset.version = version;
  fill(body);
  if (fresh) load(body);
  if (fresh || updates === undefined) readUpdates(body);
  return sec;
}
// Asks for the list, and draws it where the section still is. aria-busy says it is asking. A list that could not be had
// says why, in the words of paired/api.js (core/server.js serverWords), while no list came before.
async function load(body = $('pairedBody'), fresh = true) {
  if (!body) return;
  body.setAttribute('aria-busy', 'true');
  let failed = null;
  try { await pairedList(fresh); } catch (e) { failed = e; }
  if (!body.isConnected) return;
  body.removeAttribute('aria-busy');
  fill(body, failed && !listNow() ? failed : null);
}

// What the updater wrote last, read once each time Settings opens on this page.
let updates;
async function readUpdates(body) {
  updates = await updaterStatus();
  const n = body.isConnected ? body.querySelector('#pairedUpdates') : $('pairedUpdates');
  if (n) paintUpdates(n);
}
function paintUpdates(n) { const t = updaterLine(updates); n.textContent = t; n.hidden = !t; }

const countOf = l => (l && l.devices.length ? l.devices.length : null);
// The list (failed: why it could not be had), Pair a device… with Get the Sleutel client, the switch that pauses them
// all, and the line of the updates.
// The control that had the focus is drawn anew with the same id, and gets it back; the ⋯ of a row that went (unpaired
// here or elsewhere) gives it to the ⋯ of the row that took its place, else of the one before, else to Pair a device….
function fill(body, failed = null) {
  const a = document.activeElement, had = body.contains(a) ? a.id : '', menus = () => [...body.querySelectorAll('.pn-row .row-menu')];
  const place = had ? menus().indexOf(a) : -1;
  const l = listNow(), version = body.dataset.version, parts = [];
  if (!l && failed) parts.push(...failedLine(body, failed));
  else if (!l) parts.push(Object.assign(el('p', 'list-empty'), { textContent: 'Loading…' }));
  else {
    const list = settingList({ id: 'pairedDevices', columns: ['Device'], rows: l.devices.map(d => rowOf(d, l)), empty: 'No device is paired yet.', search: 'Search devices' });
    list.querySelectorAll('.pn-row').forEach(r => { const m = r.querySelector('.row-menu'); if (m) m.id = optsId(r.dataset.key); });
    parts.push(list);
  }
  const foot = el('div', 'pn-foot paired-foot'), pair = el('button', 'btn btn-small'), get = el('a', 'paired-get'), sub = el('p', 'paired-get-sub');
  pair.type = 'button'; pair.id = 'pairedPair'; pair.textContent = 'Pair a device…'; pair.setAttribute('aria-haspopup', 'dialog');
  pair.addEventListener('click', () => openPairDialog({ paired: afterPair }));
  get.id = 'pairedGet'; get.href = RELEASES + version; get.target = '_blank'; get.rel = 'noopener noreferrer'; get.textContent = 'Get the Sleutel client';
  sub.id = 'pairedGetSub'; sub.textContent = GET_SUB; get.setAttribute('aria-describedby', sub.id);
  foot.append(pair, get);
  parts.push(foot, sub);
  if (l) {
    const sw = switchEl({ id: 'pairedPause', checked: l.pausedAll, onChange: on => pauseAll(sw, on) });
    parts.push(settingRow({ name: 'Pause all paired devices', control: sw, desc: 'While on, Sleutel sends nothing to any of your devices.' }).row);
  }
  const line = el('p', 'paired-updates'); line.id = 'pairedUpdates'; line.setAttribute('role', 'status'); paintUpdates(line);
  parts.push(line);
  body.replaceChildren(...parts);
  sectionHead(body, { count: countOf(l) });
  if (!had) return;
  const now = menus(), back = $(had) && body.contains($(had)) ? $(had) : place < 0 ? null : now[place] || now[place - 1] || $('pairedPair');
  if (back) back.focus();
}
// The list that could not be had: why, as a status (a reader hears it when it takes the place of 'Loading…'), and Try
// again, which asks the server again without closing Settings. The focus then goes to the line that says why, drawn
// anew, or to the heading of the section once the list came, as Shared links do (features/shares.js failedLine; the
// button has its spacing too).
function failedLine(body, failed) {
  const p = Object.assign(el('p', 'list-empty'), { textContent: 'The paired devices could not be loaded. ' + failed.message }), again = el('button', 'btn btn-small shares-again');
  p.setAttribute('role', 'status');
  again.type = 'button'; again.id = 'pairedAgain'; again.textContent = 'Try again';
  again.addEventListener('click', async () => {
    await load(body, true);
    const to = body.isConnected && (body.querySelector('p.list-empty[role=status]') || $('ss-pairedDevices'));
    if (to) { to.tabIndex = -1; to.focus(); }
  });
  return [p, again];
}
// After a change: drawn at once as the change says, then as the server lists it.
function redraw() { const b = $('pairedBody'); if (b) { fill(b); load(b); } }

// A row: the name, then what the device is and how it stands, then what it reported of its terms. A device whose key two
// programs answer with says only that, in red, and can only be unpaired.
function rowOf(d, l) {
  const cloned = d.state === 'cloned', name = d.name, detail = el('span', 'paired-detail'), first = el('span', cloned ? 'paired-bad' : 'paired-line');
  first.textContent = cloned ? clonedLine(name) : deviceLine(d, { pausedAll: l.pausedAll, at });
  detail.appendChild(first);
  const terms = cloned ? '' : termsLine(d.report, { phone: d.kind === 'phone' || d.os === 'android', until });
  if (terms) { const t = el('span', 'paired-terms'); t.textContent = 'On the device: ' + terms; detail.appendChild(t); }
  const unpairLine = { label: 'Unpair…', danger: true, dialog: true, run: () => unpair(d) };
  const menu = cloned ? [unpairLine] : [{ label: 'Ask in Sleutel too', menu: true, run: () => askMenu(d) }, { label: 'Rename…', dialog: true, run: () => rename(d) }, unpairLine];
  // A row that goes (unpaired) leaves the focus to Pair a device… (ui/dialog.js data-home).
  return { key: d.id, name, detail, menu, data: { home: 'pairedPair' } };
}

// Ask in Sleutel too: a pick-one list, opened from the row's ⋯ (design 1.13, 2.5). The server keeps the choice.
function askMenu(d) {
  const b = $(optsId(d.id)); if (!b) return;
  const now = ASKS.some(([v]) => v === d.pageAsks) ? d.pageAsks : 'never';
  openMenu(b, ASKS.map(([v, label]) => ({ label, checked: v === now, run: () => setAsks(d, v) })), { pick: true, alignRight: true, intro: ASKS_INTRO });
}
async function setAsks(d, v) {
  if (v === (d.pageAsks || 'never')) return;
  try { await pairedCall('asks', { id: d.id, pageAsks: v }); } catch (e) { toast(e.message); return; }
  changeList(l => { const x = l.devices.find(y => y.id === d.id); if (x) x.pageAsks = v; });
  toast(ASKED[v](d.name));
  redraw();
}

function rename(d) {
  openEditor({ title: `Rename “${d.name}”`, saveLabel: 'Rename', size: 's', values: { name: d.name },
    fields: [{ id: 'name', label: 'Name', attrs: { maxlength: 40, autocomplete: 'off', spellcheck: 'false' } }],
    onSave: async v => {
      const name = String(v.name || '').trim();
      if (!name) return ['name', 'Give it a name.'];
      if (name === d.name) return;
      let j;
      try { j = await pairedCall('rename', { id: d.id, name }); } catch (e) { return e.message; }
      const now = j && j.device && typeof j.device.name === 'string' ? j.device.name : name;
      changeList(l => { const x = l.devices.find(y => y.id === d.id); if (x) x.name = now; });
      redraw();
    } });
}

async function unpair(d) {
  const name = d.name;
  if (!await confirmDialog(`Unpair “${name}”?`, 'Sleutel can no longer reach it. The client on it stops what it is doing, deletes its key and says that it was unpaired.', 'Unpair', { danger: true })) return;
  try { await pairedCall('unpair', { id: d.id }); } catch (e) { toast(e.message); return; }
  changeList(l => { l.devices = l.devices.filter(x => x.id !== d.id); });
  toast(`“${name}” is unpaired. If that device is lost: its key no longer works. It never gave access to your chats.`);
  redraw();
}

// Pause all paired devices: the server refuses every job while it is on. When the server does not take it, the switch
// goes back and says why.
async function pauseAll(sw, on) {
  try { await pairedCall('pause', { on }); } catch (e) { sw.checked = !on; toast(e.message); return; }
  changeList(l => { l.pausedAll = on; });
  redraw();
}

// A device just paired: the list once the server lists it, and again for a few seconds until the client, which hears it
// is paired at its next poll, shows as online.
async function afterPair(dev) {
  forgetList();
  for (let i = 0; i < 6; i++) {
    const b = $('pairedBody'); if (!b) return;
    await load(b);
    const x = (listNow() ? listNow().devices : []).find(y => y.id === dev.id);
    if (!x || x.online) return;
    await new Promise(r => setTimeout(r, 1000));
  }
}
