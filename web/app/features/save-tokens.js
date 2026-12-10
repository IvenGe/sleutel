// Save tokens: the menu where it is switched on and the models are chosen. The routing itself is in chat/router.js.
import { I } from '../core/icons.js';
import { el } from '../core/dom.js';
import { keyOfModel, PIDS, PROVIDERS } from '../core/providers.js';
import { ready, S } from '../core/settings.js';
import { saveSettings } from '../core/save.js';
import { closeMenu, openMenu } from '../ui/menu.js';
import { actButton } from '../ui/message.js';
import { modelList, modelName } from '../chat/models.js';
import { allowedOptions, describe, routerModel } from '../chat/router.js';
import { subMenu } from '../ui/plusmenu.js';
import { renderModes } from '../ui/modes.js';
import { openKeyFor } from '../ui/settings.js';
import { selectEl, settingRow, switchEl } from '../ui/controls.js';
import { saveSetting } from '../ui/settings-save.js';
import { retry } from '../chat/send.js';

// For the row under a reply (a list that main.js gives to ui/message.js). The local model answered because the
// router chose it: the same question can still go to the cloud model.
export const askCloud = ({ chat, m, isLast }) => isLast && m.routed === 'local' && S.provider !== 'local' && ready(S.provider)
  && actButton({ icon: I.up.replace('width="18" height="18"', 'width="15" height="15"'), text: `Ask ${modelName(S.provider, S.model)} instead`,
    title: 'Not good enough? Send this question to the cloud model', run: () => retry(chat, { forceFrontier: true }) });
// The models the router may send a question to, other than the local model, by name.
const allowedNames = () => { const c = allowedOptions().filter(o => o.prov !== 'local'); return c.length ? c.map(o => modelName(o.prov, o.model)).join(', ') : 'None yet, pick some'; };
// What the local model kept here so far, or '' before the first question.
function savedLine() {
  const total = S.saved.local + S.saved.frontier;
  return total ? `So far ${S.saved.local} of ${total} questions stayed on your computer${S.saved.trimmed ? `, and shortening saved about ${S.saved.trimmed.toLocaleString()} tokens` : ''}.` : '';
}
const noLocal = () => !ready('local') || !modelList('local').length;
// Its menu: the switches, the models the router may choose from (a menu of its own), and the local model that reads
// each question first (a pick-one list). Without a local model the way to connect one, and, while it is on all the same
// (switched on before the local model went, here or on another device), its switch, to switch it off.
export function openSaveMenu() {
  if (noLocal()) {
    subMenu([
      ...S.saveTokens ? [{ label: 'Save tokens', sub: 'On, but waiting for a local model', icon: I.leaf, on: true,
        run: () => { S.saveTokens = false; S.saveExtreme = false; saveSettings(); renderModes(); openSaveMenu(); } }] : [],
      { label: 'Connect a local model first', icon: I.key(16, 1.8), dialog: true, run: () => openKeyFor('local') }],
      { note: 'Save tokens needs a model on your own computer, for example through LM Studio or Ollama. It reads each question first and only passes on what it cannot handle.' });
    return;
  }
  const said = savedLine();
  subMenu([
    { label: 'Save tokens', sub: 'Easy questions stay on your computer', icon: I.leaf, on: !!S.saveTokens, run: () => { S.saveTokens = !S.saveTokens; if (!S.saveTokens) S.saveExtreme = false; saveSettings(); renderModes(); openSaveMenu(); } },
    { label: 'Extreme saving', sub: 'Your local model also shortens what goes to the cloud, and answers are kept brief', icon: I.leaf, on: !!S.saveExtreme, run: () => { S.saveExtreme = !S.saveExtreme; if (S.saveExtreme) S.saveTokens = true; saveSettings(); renderModes(); openSaveMenu(); } },
    { label: 'Models the router may choose from', sub: allowedNames(), icon: I.pen, menu: true, run: openAllowedMenu },
    { label: 'Search the web when needed', sub: 'Turns on web search for questions about current things', icon: I.globe, on: !!S.saveWeb, run: () => { S.saveWeb = !S.saveWeb; saveSettings(); openSaveMenu(); } },
    { heading: 'Local model that reads each question first' },
    ...modelList('local').map(m => ({ label: m.name, checked: m.id === routerModel(), run: () => { S.saveLocal = m.id; saveSettings(); openSaveMenu(); } })),
  ], { pick: true, focus: 'first', note: `The model next to the send button is used when you choose “Ask … instead”, and when no cloud model is allowed.${said ? ' ' + said : ''}` });
}
// The line of the + menu that opens the menu above.
export const saveTokensEntry = () => ({ label: 'Save tokens', sub: 'Your local model answers first', icon: I.leaf, right: S.saveTokens ? 'On' : '', menu: true, run: openSaveMenu });
// Save tokens as a pill. It is greyed out, with the reason, as long as no local model can answer first.
export const saveTokensPill = () => {
  if (!S.saveTokens) return;
  const can = ready('local') && S.provider !== 'local';
  return { text: S.saveExtreme ? 'Extreme saving' : 'Save tokens', off: !can,
    title: can ? 'Your local model answers first and passes on what it cannot handle' : S.provider === 'local' ? 'You already picked a local model, so everything stays on your computer' : 'Connect a local model in Settings to use this',
    remove() { S.saveTokens = false; S.saveExtreme = false; saveSettings(); renderModes(); } };
};
// The lines of the models the router may choose from, by service. Each model is a switch, and its menu stays open while
// they are switched; onPick gets the new list and saves it.
function allowedItems(onPick) {
  allowedOptions();
  const items = [];
  PIDS.filter(ready).forEach(p => { items.push({ heading: PROVIDERS[p].name }); modelList(p).forEach(m => { const k = keyOfModel(p, m.id);
    items.push({ label: m.name, sub: describe(p, m.id), on: S.allowed.includes(k), keep: true, run: () => onPick(S.allowed.includes(k) ? S.allowed.filter(x => x !== k) : [...S.allowed, k]) }); }); });
  return items;
}
const ALLOWED_NOTE = 'Your local model reads each question and picks the cheapest of these that will still answer it well, or answers itself. Your local model is always allowed.';
function openAllowedMenu() {
  subMenu(allowedItems(l => { S.allowed = l; saveSettings(); closeMenu(); openAllowedMenu(); }), { note: ALLOWED_NOTE }, openSaveMenu);
}

/* ---- its part of Settings (Modes › Save tokens): the same switches and choices as its menu ---- */
const SAVE = { label: 'Save tokens', el: { id: 'saveOn' }, get: () => ({ on: !!S.saveTokens, extreme: !!S.saveExtreme }),
  set: v => { S.saveTokens = !!v.on; S.saveExtreme = !!v.extreme; renderModes(); paintSave(); } };
const EXTREME = { label: 'Extreme saving', el: { id: 'saveExtreme' }, get: () => ({ on: !!S.saveTokens, extreme: !!S.saveExtreme }),
  set: v => { S.saveTokens = !!v.on; S.saveExtreme = !!v.extreme; renderModes(); paintSave(); } };
const ROUTER = { label: 'Local model that reads each question first', el: { id: 'saveRouter' }, get: () => S.saveLocal || '', set: v => { S.saveLocal = v; } };
const ALLOWED = { label: 'Models the router may choose from', el: { id: 'saveAllowed' }, get: () => (Array.isArray(S.allowed) ? S.allowed.slice() : S.allowed),
  set: v => { S.allowed = v; paintSave(); } };
const WEB = { label: 'Search the web when needed', el: { id: 'saveWeb' }, get: () => !!S.saveWeb, set: v => { S.saveWeb = !!v; } };
// The line of the switch while no local model can answer.
const waitingLine = () => S.saveTokens ? 'On, but no local model can answer now: every question goes to the model next to the send button.'
  : 'Off. It works once a local model is connected.';
// Extreme saving and the line of models show what is set now, after a change in another row; without a local model, the
// line of the switch says whether it is on. (Undo draws the whole part again.)
function paintSave() {
  const ex = document.getElementById('saveExtreme'), d = document.getElementById('saveAllowed-d'), w = document.getElementById('saveOn-d');
  if (ex) ex.checked = !!S.saveExtreme;
  if (d) d.textContent = allowedNames();
  if (w && noLocal()) w.textContent = waitingLine();
}
// The models the router may choose from, as switches in a menu at the Choose button, which stays open while they are
// switched. Each switch is saved as a change of Settings.
function chooseAllowed(btn) {
  openMenu(btn, allowedItems(l => { saveSetting(ALLOWED, l); closeMenu(); chooseAllowed(btn); }), { note: ALLOWED_NOTE, focus: 'first' });
}
function fillSave(box) {
  box.textContent = '';
  if (noLocal()) {
    // Switched on before the local model went (here or on another device): its switch stays, to switch it off.
    if (S.saveTokens) box.appendChild(settingRow({ name: 'Save tokens', desc: waitingLine(),
      control: switchEl({ id: 'saveOn', checked: true, onChange: v => saveSetting(SAVE, { on: v, extreme: v && !!S.saveExtreme }) }) }).row);
    box.appendChild(settingRow({ name: 'Needs a local model', desc: 'It reads each question first and passes on only what it cannot handle.',
      control: { label: 'Connect', id: 'saveConnect', run: () => openKeyFor('local') } }).row);
  } else {
    const on = switchEl({ id: 'saveOn', checked: !!S.saveTokens, onChange: v => saveSetting(SAVE, { on: v, extreme: v && !!S.saveExtreme }) });
    box.appendChild(settingRow({ name: 'Save tokens', desc: 'Your local model answers easy questions; the rest goes to the cloud model.', control: on }).row);
    box.appendChild(settingRow({ name: 'Extreme saving', desc: 'Your local model also shortens what goes to the cloud, and answers are kept brief.', sub: on,
      control: switchEl({ id: 'saveExtreme', checked: !!S.saveExtreme, onChange: v => saveSetting(EXTREME, { on: true, extreme: v }) }) }).row);
    box.appendChild(settingRow({ name: 'Local model that reads each question first',
      control: selectEl({ id: 'saveRouter', value: routerModel(), options: modelList('local').map(m => [m.id, m.name]), onChange: v => saveSetting(ROUTER, v) }) }).row);
    const pick = settingRow({ name: 'Models the router may choose from', desc: allowedNames(), control: { label: 'Choose', id: 'saveAllowed', run: b => chooseAllowed(b) } }).row;
    pick.querySelector('#saveAllowed').setAttribute('aria-haspopup', 'menu');
    box.appendChild(pick);
    box.appendChild(settingRow({ name: 'Search the web when needed', desc: 'Turns on web search for questions about current things.', sub: on,
      control: switchEl({ id: 'saveWeb', checked: !!S.saveWeb, onChange: v => saveSetting(WEB, v) }) }).row);
  }
  const said = savedLine();
  if (said) { const line = el('p', 'key-status'); line.id = 'saveCount'; line.textContent = said; box.appendChild(line); }
}
export const saveTokensSettings = { box: 'setSaveTokens', holds: [/^save/], fill: fillSave };
