// What a merge with another device's copy kept aside (SYNC-DESIGN 5.2, 5.3): the chip "Kept aside: n" next to the title
// of the open chat, which opens a small list of those values with Use (puts the value back: an ordinary edit, which
// syncs) and Dismiss (the person's choice to drop it), and the same list in Settings › Data controls for the settings
// and the projects (S.asides). A dismissed aside stays as {id, dismissed}, which wins the union of every later merge.
import { $, el } from '../core/dom.js';
import { emit } from '../core/events.js';
import { app } from '../core/app.js';
import { S } from '../core/settings.js';
import { PROVIDERS } from '../core/providers.js';
import { current } from '../core/chats.js';
import { saveChats, saveProjects, saveSettings } from '../core/save.js';
import { SYNC } from '../core/sync.js';
import { fieldKind } from '../core/sync-rules.js';
import { sectionHead, settingList } from './controls.js';
import { toast } from './toast.js';

const isObj = x => !!x && typeof x === 'object' && !Array.isArray(x);
const idOf = x => (isObj(x) && (typeof x.id === 'string' || Number.isFinite(x.id)) ? String(x.id) : undefined);
// Keys that are no place for a value: a path of an aside comes from another device's copy.
const BAD = new Set(['__proto__', 'constructor', 'prototype']);
// The asides of a list that are still to decide on: a dismissed one is {id, dismissed} and has no path.
const liveAsides = list => (Array.isArray(list) ? list : []).filter(x => isObj(x) && typeof x.id === 'string' && !('dismissed' in x) && typeof x.path === 'string');
// The list with that aside dismissed, in its place, so that the order of the list stays.
const dismissIn = (list, id, at) => (Array.isArray(list) ? list : []).map(x => (isObj(x) && x.id === id ? { id, dismissed: at } : x));

/* ---- How an aside is named and shown ---- */

// A path as merge3 writes it ('keys.openai', 'skills#abc.name', '#p1.name' for a project), as its parts: {k} a key of an
// object, {i} the id of an item of a list.
function partsOf(path) {
  const out = []; let item = false, cur = '';
  const push = () => { if (item || cur !== '' || out.length) out.push(item ? { i: cur } : { k: cur }); };
  for (const ch of path) { if (ch === '.' || ch === '#') { push(); item = ch === '#'; cur = ''; } else cur += ch; }
  push();
  return out;
}
// Where a path of S.asides points: into the projects (their merge names them '#p1…' or 'projects#p1…'), else into the
// settings.
function rootOf(parts) {
  if (parts.length && 'i' in parts[0]) return { root: app.projects, parts, projects: true };
  if (parts.length > 1 && parts[0].k === 'projects' && 'i' in parts[1]) return { root: app.projects, parts: parts.slice(1), projects: true };
  return { root: S, parts, projects: false };
}
// The names a person knows: the fields of a chat, the settings of their own, the lists and the fields of their items.
const CHAT_FIELDS = { title: 'Title', brief: 'Summary', canvas: 'Canvas', plan: 'Work plan', pinned: 'Pinned', archived: 'Archived', projectId: 'Project',
  envId: 'Computer', taskId: 'Scheduled task', branchOf: 'Branched from', private: 'Private' };
const SETTINGS = { name: 'Your name', system: 'Instructions for every chat', localUrl: 'Local model address', localKey: 'Local model key', prices: 'Prices', apiKey: 'API key' };
const LISTS = { skills: 'Skill', connectors: 'Connector', prompts: 'Prompt', services: 'AI service', 'memory.items': 'Memory', 'council.agents': 'Agent',
  'sandbox.envs': 'Environment', kb: 'File', '': 'Project' };
const ITEM_FIELDS = { name: 'name', instructions: 'instructions', text: '', role: 'role', base: 'address', url: 'address', key: 'key', title: 'title' };
// A key, a token or a password is shown by its last 4 characters only, and a short one not at all.
const SECRET = /key|token|secret|password|auth/i;
const isSecret = parts => (parts.length === 2 && parts[0].k === 'keys') || parts.some(p => 'k' in p && SECRET.test(p.k));
const short = s => { const t = String(s).replace(/\s+/g, ' ').trim(); return t.length > 120 ? t.slice(0, 119) + '…' : t; };
const quoted = s => `“${short(s)}”`;
// A value as the list shows it.
function shownOf(v, secret) {
  if (secret) return typeof v === 'string' && v.length >= 12 ? '…' + v.slice(-4) : '…';
  if (typeof v === 'string') return v.trim() ? quoted(v) : 'Empty';
  if (typeof v === 'boolean') return v ? 'Yes' : 'No';
  if (typeof v === 'number') return String(v);
  if (v == null) return 'None';
  // A whole item (a skill, a project, a canvas, a work plan) by its name; never what else it holds, such as its key.
  if (isObj(v)) { const n = [v.name, v.title, v.text].find(x => typeof x === 'string' && x.trim()); return n ? quoted(n) : 'An item without a name'; }
  if (Array.isArray(v)) return v.length === 1 ? '1 item' : `${v.length} items`;
  return 'A value';
}
// What another device's copy did to the value. A merge without a base (all of Release 1's) cannot tell which side
// changed: both had a value of their own, and the other one stands.
const reasonOf = a => a.why === 'removed-elsewhere' ? 'Removed on another device while this one had it'
  : a.why === 'no-base' ? 'This device had its own value when another device’s copy came; the other one stands' : 'Changed on two devices; the other one stands';
const whenOf = at => Number.isFinite(at) && at > 0 ? new Date(at).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }) : '';

// An aside of a chat: the field (a key of the chat) and the value. A project or a computer is named, not shown by id.
function chatWords(a) {
  const field = CHAT_FIELDS[a.path] || a.path, v = a.value;
  if (a.path === 'projectId') { const p = app.projects.find(x => x.id === v); return { label: field, shown: p ? quoted(p.name || 'Project') : v ? 'A project that is gone' : 'None' }; }
  if (a.path === 'envId') { const e = (isObj(S.sandbox) && Array.isArray(S.sandbox.envs) ? S.sandbox.envs : []).find(x => x.id === v); return { label: field, shown: e ? quoted(e.name || v) : v ? quoted(v) : 'None' }; }
  return { label: field, shown: shownOf(v, SECRET.test(a.path)) };
}
// An aside of the settings or the projects: the setting, or the list, the item (by its name here, or else in the value)
// and its field; for a key, the service.
function settingWords(a) {
  const { root, parts } = rootOf(partsOf(a.path));
  const words = [];
  let at = root, list = [];
  parts.forEach((p, n) => {
    if ('k' in p) { list.push(p.k); at = isObj(at) ? at[p.k] : undefined; return; }
    // A whole item that was removed elsewhere is named by its kind; its value (shownOf) says which one it is.
    const item = Array.isArray(at) ? at.find(x => idOf(x) === p.i) : undefined, whole = n === parts.length - 1;
    const name = isObj(item) && [item.name, item.title, item.text].find(y => typeof y === 'string' && y.trim());
    const kind = LISTS[list.join('.')] || list.join('.') || 'Item';
    words.push(name && !whole && kind !== 'Memory' ? `${kind} ${quoted(name)}` : kind);
    list = []; at = item;
  });
  let label;
  if (!parts.some(p => 'i' in p)) {
    const keys = parts.map(p => p.k);
    label = keys.length === 2 && keys[0] === 'keys' ? `${(PROVIDERS[keys[1]] && PROVIDERS[keys[1]].name) || keys[1]} key` : keys.length === 1 && SETTINGS[keys[0]] ? SETTINGS[keys[0]] : keys.join(' › ');
  } else {
    const tail = list.map(k => (k in ITEM_FIELDS ? ITEM_FIELDS[k] : k)).filter(Boolean).join(' › ');
    label = words.join(', ') + (tail ? ', ' + tail : '');
  }
  return { label, shown: shownOf(a.value, isSecret(parts)) };
}

/* ---- Use: the value goes back where it was ---- */

// The object or list that holds the value of a path, and the last part: null when what held it is gone here (the skill
// was deleted since), so that the value has no place to go back to.
function spotOf(root, parts) {
  if (!parts.length) return null;
  let at = root;
  for (const p of parts.slice(0, -1)) {
    if ('i' in p) { at = Array.isArray(at) ? at.find(x => idOf(x) === p.i) : undefined; if (!isObj(at)) return null; continue; }
    if (!isObj(at) || BAD.has(p.k)) return null;
    at = at[p.k];
  }
  const last = parts[parts.length - 1];
  if ('i' in last ? !Array.isArray(at) : !isObj(at) || BAD.has(last.k)) return null;
  return { at, last };
}
// Puts the value in its spot: a field gets it, a list gets back a whole item that was removed on another device (where
// it was not added again meanwhile), at its end.
function putIn({ at, last }, value) {
  if ('i' in last) { if (!at.some(x => idOf(x) === last.i) && isObj(value)) at.push(structuredClone(value)); return; }
  if (value === undefined) delete at[last.k]; else at[last.k] = structuredClone(value);
}
// A field of a chat that a value may go back to: what a merge sets aside (a text, a choice, or a key it does not know),
// never the id, the messages, the asides, a time or a mark of this device.
const chatSpot = path => typeof path === 'string' && path !== '' && !BAD.has(path) && ['text', 'choice', 'unknown', 'derived'].includes(fieldKind(path));

/* ---- The rows, the same in the chat's list and in Settings ---- */

// A row of a list (ui/controls.js settingList): the field, the value and why it was kept aside, with Use and Dismiss.
// Their ids say which aside they act on, so that a list drawn anew (by a sync, by Settings) finds the focus again.
function rowOf(a, { label, shown }, pre, use, dismiss, canUse = true) {
  const detail = el('span', 'aside-detail'), val = el('span', 'aside-val'), why = el('span', 'aside-why'), when = whenOf(a.at);
  val.textContent = shown;
  why.textContent = reasonOf(a) + (canUse ? '' : '. What it was in is no longer here, so it cannot be put back') + (when ? ` · ${when}` : '');
  detail.append(val, why);
  return { key: a.id, name: label, detail, actions: [
    { label: 'Use', ariaLabel: `Use ${label}: ${shown}`, id: `${pre}U-${a.id}`, disabled: !canUse, run: use },
    { label: 'Dismiss', ariaLabel: `Dismiss ${label}: ${shown}`, id: `${pre}D-${a.id}`, run: dismiss },
  ] };
}
const NONE = 'Nothing is kept aside.';
// After a row went, the focus goes to the Use of the row that took its place (or of the last row), or to its Dismiss
// when its Use cannot be used; with no rows left, to the line that says nothing is left. That line can take the focus
// for this, so that a screen reader says it, and Tab goes on from there.
function focusAt(box, index) {
  const rows = [...box.querySelectorAll('.pn-row')], row = rows[Math.max(0, Math.min(index, rows.length - 1))];
  const to = row ? [...row.querySelectorAll('button')].find(b => !b.disabled) : box.querySelector('.list-empty');
  if (to) to.focus({ preventScroll: true });
}
const placeIn = (box, id) => [...box.querySelectorAll('.pn-row')].findIndex(r => r.dataset.key === id);
// columns: the name of the first column in Settings; the chat's small list has no row of names.
function listOf(id, rows, columns = []) {
  const wrap = settingList({ id, columns, rows, empty: NONE, search: 'Search what is kept aside' });
  const none = wrap.querySelector('.list-empty'); if (none) none.tabIndex = -1;
  return wrap;
}

/* ---- The chip of the open chat and its list ---- */

let chipEl = null, popEl = null, popFor = '', drawnAs = '';
const LIST_ID = 'asideChat';
const opened = () => !!popEl && !popEl.hidden;
// The chip and its list stand right after the title of the chat; they are made the first time the title is painted.
function made() {
  if (chipEl) return true;
  const title = $('topTitleBtn'); if (!title) return false;
  chipEl = el('button', 'aside-chip'); chipEl.type = 'button'; chipEl.id = 'asideChip'; chipEl.hidden = true;
  chipEl.setAttribute('aria-haspopup', 'dialog'); chipEl.setAttribute('aria-expanded', 'false'); chipEl.setAttribute('aria-controls', 'asidePop');
  chipEl.title = 'What a merge with another device’s copy of this chat kept aside';
  popEl = el('div', 'aside-pop'); popEl.id = 'asidePop'; popEl.hidden = true;
  popEl.setAttribute('role', 'dialog'); popEl.setAttribute('aria-labelledby', 'ss-' + LIST_ID); popEl.setAttribute('aria-describedby', 'asidePopDesc');
  title.after(chipEl, popEl);
  chipEl.addEventListener('click', () => { if (opened()) closePop(true); else openPop(); });
  // Esc closes the list and gives the focus back to the chip; Tab out of it closes it too.
  popEl.addEventListener('keydown', e => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closePop(true); } });
  popEl.addEventListener('focusout', e => { const to = e.relatedTarget; if (opened() && to && !popEl.contains(to) && to !== chipEl) closePop(false); });
  document.addEventListener('pointerdown', e => { if (opened() && !popEl.contains(e.target) && !chipEl.contains(e.target)) closePop(false); }, true);
  addEventListener('resize', () => { if (opened()) placePop(); });
  return true;
}
// Under the chip, inside the window (on a phone the list is nearly as wide as the window).
function placePop() {
  const r = chipEl.getBoundingClientRect(), w = popEl.offsetWidth, edge = 8;
  popEl.style.left = Math.max(edge, Math.min(r.left, innerWidth - w - edge)) + 'px';
  popEl.style.top = Math.round(r.bottom + 6) + 'px';
}
function openPop() {
  const c = current(); if (!c) return;
  popFor = c.id; drawPop(c, liveAsides(c.asides));
  popEl.hidden = false; chipEl.setAttribute('aria-expanded', 'true');
  placePop(); focusAt(popEl, 0);
}
// back: the focus goes back to the chip (Esc, a click on it), or, once nothing is left and the chip goes too, to the
// title of the chat (or else the message box).
function closePop(back) {
  if (!popEl) return;
  const had = popEl.contains(document.activeElement);
  popEl.hidden = true; chipEl.setAttribute('aria-expanded', 'false'); popFor = ''; drawnAs = '';
  if (!back && !had) return;
  const to = !chipEl.hidden ? chipEl : [$('topTitleBtn'), $('input')].find(n => n && !n.disabled && n.getClientRects().length);
  if (to) to.focus({ preventScroll: true });
}
function drawPop(c, list) {
  const as = JSON.stringify([c.id, list.map(a => a.id)]);         // an aside's id is made from its path and value
  if (as === drawnAs) return;
  const had = popEl.contains(document.activeElement) ? document.activeElement.id : null, at = had ? placeIn(popEl, had.replace(/^ac[UD]-/, '')) : -1;
  drawnAs = as;
  const head = el('h2'); head.id = 'ss-' + LIST_ID; head.textContent = 'Kept aside';
  const desc = el('p'); desc.id = 'asidePopDesc';
  desc.textContent = 'What this chat had here when another device’s copy was merged in. Use puts a value back on every device; Dismiss drops it.';
  const rows = list.map(a => rowOf(a, chatWords(a), 'ac', () => useChat(c.id, a.id), () => dismissChat(c.id, a.id), chatSpot(a.path)));
  popEl.textContent = ''; popEl.append(head, desc, listOf(LIST_ID, rows));
  if (had && !$(had) && at >= 0) focusAt(popEl, at); else if (had && $(had)) $(had).focus({ preventScroll: true });
}
// The chip says how many values of the open chat are kept aside, as long as there are any; ui/thread.js paints it with
// the title. Its list follows what a sync or the person changed, and closes once nothing is left or another chat opens.
export function paintAsides(c = current()) {
  if (!made()) return;
  const list = c && !c.private ? liveAsides(c.asides) : [];
  chipEl.hidden = !list.length;
  chipEl.textContent = `Kept aside: ${list.length}`;
  if (!opened()) return;
  if (!list.length || !c || c.id !== popFor) { closePop(false); return; }
  drawPop(c, list);
}
const chatNow = id => app.chats.find(x => x.id === id) || null;
// Use: the value takes the place of the one that stood, as the person's own edit would (a name given this way counts as
// given by the person, as Rename does), and the aside is dismissed with it.
function useChat(id, asideId) {
  const c = chatNow(id), a = c && liveAsides(c.asides).find(x => x.id === asideId);
  if (!a || !chatSpot(a.path)) return paintAsides();
  const now = Date.now();
  if (a.value === undefined) delete c[a.path]; else c[a.path] = structuredClone(a.value);
  if (a.path === 'title') c.titled = true;
  if (a.path === 'archived' && c.archived) { c.archivedAt = now; c.pinned = false; if (app.currentId === c.id) app.currentId = null; }
  c.asides = dismissIn(c.asides, a.id, now);
  changed(c, 'Put back');
}
function dismissChat(id, asideId) {
  const c = chatNow(id); if (!c || !liveAsides(c.asides).some(x => x.id === asideId)) return paintAsides();
  c.asides = dismissIn(c.asides, asideId, Date.now());
  changed(c, 'Dismissed');
}
// The chat is saved and goes up as any edit does; the screen is told which chat changed (ui/navigation.js renderAll
// hears it, and paints the title, the list of chats and this chip anew).
function changed(c, words) { saveChats([c.id]); emit('data-changed', [c.id]); toast(words); }

/* ---- Settings › Data controls › Kept aside ---- */

// What this part has in Settings: a box filled every time its page is shown. It shows while something is kept aside,
// and always while this device syncs, when it says that nothing is.
export const asidesSettings = { box: 'setAsides', fill: fillAsides };
function fillAsides(box) {
  const list = liveAsides(S.asides);
  box.textContent = '';
  sectionHead(box, { count: list.length || null });
  if (!list.length && !SYNC.on()) return;
  const rows = list.map(a => {
    const { root, parts } = rootOf(partsOf(a.path));
    return rowOf(a, settingWords(a), 'as', () => useSetting(a.id, box), () => dismissSetting(a.id, box), !!spotOf(root, parts));
  });
  box.appendChild(listOf('setAsides', rows, ['Setting']));
}
// The list drawn anew without a row, and the focus where that row was.
function again(box, at) { fillAsides(box); focusAt(box, at); }
// Use: the value goes back into the settings (or the projects), which are saved and go up as any change; the rest of
// the page that shows a setting is painted anew, as after settings from another device ('settings-replaced').
function useSetting(id, box) {
  const a = liveAsides(S.asides).find(x => x.id === id), at = placeIn(box, id);
  if (!a) { again(box, at); return; }
  const { root, parts, projects } = rootOf(partsOf(a.path)), spot = spotOf(root, parts);
  if (!spot) { again(box, at); toast('What it was in is no longer here'); return; }
  const was = S.system;
  putIn(spot, a.value);
  S.asides = dismissIn(S.asides, id, Date.now());
  saveSettings(); if (projects) saveProjects();
  // Instructions that change take the names the privacy mask found in them along, as when they are typed (ui/settings.js).
  if (a.path === 'system' && was !== S.system) emit('own-text-gone', was);
  again(box, at);
  emit('settings-replaced', false, [a.path, 'asides']);
  toast('Put back');
}
function dismissSetting(id, box) {
  const at = placeIn(box, id);
  if (liveAsides(S.asides).some(x => x.id === id)) { S.asides = dismissIn(S.asides, id, Date.now()); saveSettings(); toast('Dismissed'); }
  again(box, at);
}
