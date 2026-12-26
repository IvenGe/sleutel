// Connectors: remote MCP servers that give the model tools.
import { I } from '../core/icons.js';
import { $, el, uid } from '../core/dom.js';
import { S } from '../core/settings.js';
import { SYNC } from '../core/sync.js';
import { saveSettings } from '../core/save.js';
import { toast, undoable } from '../ui/toast.js';
import { hostOf } from '../ui/steps.js';
import { openEditor } from '../ui/editor.js';
import { subMenu } from '../ui/plusmenu.js';
import { renderModes } from '../ui/modes.js';
import { sectionHead, settingList, switchEl } from '../ui/controls.js';
import { pageWith, refreshPart, refreshTab, setTab } from '../ui/settings-pages.js';
import { dropUndo, noteKept, saveSetting } from '../ui/settings-save.js';
import { toolsWhy } from './web.js';

// A sync pull gives the settings new objects (core/sync.js), so a menu, a row or an editor that is open across one finds
// its connector again by its id, as the settings hold it now. Gone: removed meanwhile, on another device.
const same = c => x => x === c || (!!c.id && x.id === c.id);
const find = c => S.connectors.find(same(c));
const GONE = 'This connector was removed meanwhile.';
const BOX = 'setConnectors';
const WORKS = 'Work with Anthropic and OpenAI models.';

// After a connector was added, changed or removed, or put back by the Undo of its removal. In Settings, as in every list
// there, that is saved as it is, and the Undo the foot still offers for an earlier change goes (it may be about this
// connector); a removal has its own Undo, in the toast. The list is drawn anew.
function changed() {
  renderModes();
  if (!$('settings').open) { saveSettings(); return Promise.resolve(); }
  dropUndo(); noteKept(saveSettings());
  return refreshPart(BOX);
}
// The editor of a connector, where its token is set: Passwords & keys (features/vault.js) replaces a token here too.
// Closed, it keeps no token in its field (ui/editor.js).
export function editConnector(c) {
  openEditor({ title: c ? 'Edit connector' : 'Add a connector', saveLabel: c ? 'Save connector' : 'Add connector', deleteLabel: 'Remove', values: c || {},
    fields: [{ id: 'name', label: 'Name', placeholder: 'For example: github' },
      { id: 'url', label: 'Address of the MCP server', type: 'url', placeholder: 'https://mcp.example.com/mcp', help: 'Anthropic or OpenAI connects to this address from their own servers, so it has to be a public https address. A server on your own computer will not work.' },
      { id: 'token', label: 'Access token, if the server needs one', type: 'password', placeholder: 'Optional' }],
    onDelete: c ? () => removeConnector(c) : null,
    onSave: v => {
      v.name = v.name.toLowerCase().replace(/[^a-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '');
      if (!v.name) return 'Give the connector a short name.'; if (!/^https:\/\/\S+$/i.test(v.url)) return 'Fill in an address that starts with https://';
      const now = c && find(c); if (c && !now) return GONE;
      if (S.connectors.some(x => x !== now && x.name === v.name)) return 'Another connector already has this name.';
      if (now) Object.assign(now, v); else S.connectors.push({ id: uid(), on: true, ...v });
      changed(); toast('Connector saved');
    } });
}
// Remove takes the connector out at once, its access token with it, and the toast offers Undo (ui/toast.js), which puts
// it back in its place, token and all; the editor it came from closes. Until the removal is made (its Undo is over) the
// settings that go to the server keep it (SYNC.holdDoc). In Settings the focus goes to the connector that takes its
// place in the list, or the one before, or else to Add connector; after Undo to the connector's own ⋯.
function removeConnector(c) {
  const x = find(c); if (!x) { refreshPart(BOX); return GONE; }
  let at = -1, release = () => {};
  undoable('Connector removed', () => {
    at = S.connectors.indexOf(x);
    release = SYNC.holdDoc('settings', { path: ['connectors'], at, item: x });
    S.connectors.splice(at, 1);
    if ($('settings').open) keepFocus(homeOf(S.connectors[at] || S.connectors[at - 1]));
    changed();
  }, () => {
    if (!S.connectors.some(same(x))) S.connectors.splice(Math.min(at, S.connectors.length), 0, x);
    if ($('settings').open) keepFocus(homeOf(x));
    const drawn = changed(); release();
    // Undo can come after a Remove in Passwords & keys, whose Replace opens this editor too: that page shows it again.
    return $('settings').open && setTab !== pageWith(BOX) ? refreshTab() : drawn;
  }, () => release());
}
// The line of the + menu that opens the list of connectors. It says how many are on.
export const connectorsEntry = () => { const n = S.connectors.filter(k => k.on).length; return { label: 'Connectors', icon: I.plug, right: n ? `${n} on` : '', menu: true, run: openConnectorsMenu }; };
// Every connector that is on has a pill of its own, greyed out with a model that cannot use tools.
export const connectorPills = () => { const why = toolsWhy(); return S.connectors.filter(k => k.on).map(k => ({ text: k.name, off: !!why, title: why || 'Connector', remove() { const x = find(k); if (x) x.on = false; saveSettings(); renderModes(); } })); };
// A line switches its connector as the settings hold it now; one removed meanwhile switches nothing, and the menu drawn
// again leaves it out.
const flip = k => () => { const x = find(k); if (x) { x.on = !x.on; saveSettings(); renderModes(); } openConnectorsMenu(); };
export function openConnectorsMenu() {
  subMenu([
    ...S.connectors.map(k => ({ label: k.name, sub: hostOf(k.url), icon: I.plug, on: !!k.on, run: flip(k) })),
    { heading: 'Manage' },
    { label: 'Add a connector', icon: I.plus, dialog: true, run: () => editConnector(null) },
    ...(S.connectors.length ? [{ label: 'Edit a connector', icon: I.pen, menu: true, run: openEditConnectorsMenu }] : []),
  ], { note: 'Connectors are remote MCP servers that give the model tools, such as your own data or services. They work with Anthropic and OpenAI models.' });
}
function openEditConnectorsMenu() {
  subMenu(S.connectors.map(k => ({ label: k.name, icon: I.pen, dialog: true, run: () => { const x = find(k); if (x) editConnector(x); else { toast(GONE); openConnectorsMenu(); } } })), {}, openConnectorsMenu);
}

/* ---- Settings › Tools › Connectors ---- */
// The ⋯ of a connector's row, found again by its id once the list is drawn anew; its switch has an id of its own as well.
// Where the focus goes when a row goes: the ⋯ of the connector next to it, or else Add connector.
const NEW = 'connNew';
const menuId = c => 'connMenu-' + c.id;
const homeOf = next => next ? menuId(next) : NEW;
// The list is drawn anew after a change, and once more when an editor that was open over Settings closes. What was
// typed in its search stays, and so does the focus: on the control with the same id, or for a moment after a removal
// on the one that takes the place of the row that went (keepFocus).
let want = null;
const keepFocus = id => { want = { id, until: Date.now() + 3000 }; };
function redraw(box, draw) {
  const a = document.activeElement, old = box.querySelector('.list-search input'), query = old ? old.value : '';
  const had = box.contains(a) ? a.id : '', caret = old && old === a ? [old.selectionStart, old.selectionEnd] : null;
  draw();
  const search = box.querySelector('.list-search input');
  if (search && query) { search.value = query; search.dispatchEvent(new Event('input')); }
  if (search && caret) { search.focus(); search.setSelectionRange(...caret); return; }
  if (document.activeElement && document.activeElement !== document.body) return;
  const ids = [want && Date.now() < want.until ? want.id : '', had].filter(Boolean); want = null;
  const to = ids.length ? [...ids, NEW].map(id => $(id)).find(n => n && n.getClientRects().length > 0) : null;
  if (to) to.focus();
}
const onSetting = c => ({ label: `Connector “${c.name}”`, el: { id: 'connOn-' + c.id }, get: () => !!(find(c) || {}).on,
  set: v => { const x = find(c); if (x) x.on = !!v; renderModes(); } });
function connectorRow(c, next) {
  const on = switchEl({ id: 'connOn-' + c.id, checked: !!c.on, label: c.name,
    onChange: v => { if (find(c)) saveSetting(onSetting(c), v); else { toast(GONE); refreshPart(BOX); } } });
  // A row that goes while its editor or its question is open gives the focus to the row next to it (ui/dialog.js).
  return { key: c.id, name: c.name, detail: c.url, data: { home: homeOf(next) }, actions: [on],
    menu: [{ label: 'Edit', dialog: true, run: () => { const x = find(c); if (x) editConnector(x); else { toast(GONE); refreshPart(BOX); } } },
      { label: 'Remove', danger: true, dialog: true, run: () => removeConnector(c) }] };
}
// The line under the heading: which models can use connectors (a part of the page that draws its own section line).
function describe(box, text) {
  const words = box.closest('.set-section') && box.closest('.set-section').querySelector('.set-section-head > div'); if (!words) return;
  let d = words.querySelector('.set-section-desc');
  if (!d) { d = el('p', 'set-section-desc'); words.appendChild(d); }
  d.textContent = text;
}
function fillConnectors(box) {
  redraw(box, () => {
    box.textContent = '';
    describe(box, WORKS);
    // Add connector is made once, so that it keeps the focus while the list is drawn anew.
    sectionHead(box, { count: S.connectors.length });
    if (!$(NEW)) sectionHead(box, { action: { label: '+ Add connector', id: NEW, run: () => editConnector(null) } });
    const list = settingList({ id: BOX, columns: ['Connector'], search: 'Search connectors',
      rows: S.connectors.map((c, i, all) => connectorRow(c, all[i + 1] || all[i - 1])),
      empty: 'No connectors yet. Add a remote MCP server by its https address.' });
    list.querySelectorAll('.pn-row[data-key]').forEach(r => { const b = r.querySelector('.row-menu'); if (b) b.id = 'connMenu-' + r.dataset.key; });
    box.appendChild(list);
  });
}
// Its part of Settings (Tools › Connectors): every connector with its switch, the same as in + › Connectors, and its ⋯.
export const connectorsSettings = { box: BOX, holds: [/^conn(On|Menu)-/, NEW], fill: fillConnectors };
