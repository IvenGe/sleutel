// The pages of the Settings dialog: the tabs, and showing one page at a time. Which pages there are comes from main.js.
import { $, el } from '../core/dom.js';
import { app } from '../core/app.js';
import { openSettings, paintStaticFields } from './settings.js';
import { dropUndo } from './settings-save.js';

// A page is { id, label, icon, intro, parts, when }.
//   parts  what stands on the page, from top to bottom. A part is one of
//            'fName'                               the field of the dialog around the element with that id
//            { field: 'fName', hidden, maxWidth }  the same field, kept out of sight or kept narrow
//            { row: 'fMax' }                       the whole row of fields that the element stands in
//            { box, cls, heading, fill }           a new box with that id (and class cls), under a heading if it has one,
//                                                  that a feature fills with fill(box) every time the page is shown
//   when   a function: the page and its tab are left out as long as it gives false.
let pages = [];
export let setTab = ''; app.setTabNext = null;
const pageOf = id => pages.find(p => p.id === id);
export function setSettingsPages(list) { pages = list.map(p => ({ ...p, parts: p.parts.map(partOf) })); setTab = pages[0].id; build(); }

// Whichever way a part was given, from here on it is { nodes(rows), fill() }: the elements it puts on the page, and what
// fills it again. A field that leaves a row of fields puts that row in rows, so that a row left empty can go.
function partOf(part) {
  if (typeof part === 'string') return field({ field: part });
  return part.box ? box(part) : part.row ? row(part) : field(part);
}
const field = ({ field: id, hidden, maxWidth }) => ({
  nodes(rows) {
    const at = $(id); if (!at) return [];
    const f = at.closest('[data-part]') || at.closest('.field'), two = f.closest('.two'); if (two && two !== f) rows.add(two);
    f.hidden = !!hidden; if (maxWidth) f.style.maxWidth = maxWidth;
    return [f];
  },
  fill() {},
});
const row = ({ row: id }) => ({ nodes: () => $(id) ? [$(id).closest('.two')] : [], fill() {} });
const box = ({ box: id, cls, heading, fill }) => ({
  nodes() {
    const b = el('div', cls); b.id = id; if (!heading) return [b];
    const h = el('div', 'set-sub'); h.textContent = heading; return [h, b];
  },
  fill: () => { if (fill) fill($(id)); },
});

// Puts the parts of the dialog on pages, with tabs at the side.
function build() {
  const body = $('setBody'), nav = $('setTabs'), rows = new Set();
  nav.setAttribute('role', 'tablist');
  pages.forEach(page => {
    const b = el('button', 'set-tab', page.icon); b.type = 'button'; b.id = 'tab-' + page.id; b.setAttribute('role', 'tab'); b.appendChild(document.createTextNode(page.label));
    b.addEventListener('click', () => showTab(page.id)); nav.appendChild(b);
    const sec = el('section', 'set-sec'); sec.dataset.tab = page.id; sec.setAttribute('role', 'tabpanel');
    const h = el('h3'); h.textContent = page.label; const p = el('p', 'set-intro'); p.textContent = page.intro; sec.append(h, p);
    page.parts.forEach(part => sec.append(...part.nodes(rows))); body.appendChild(sec);
  });
  rows.forEach(two => { if (!two.children.length) two.remove(); });
  $('editor').addEventListener('close', () => { if ($('settings').open) setTimeout(refreshTab, 0); });
}
// Fills the boxes of the page that is shown. A feature calls this after a change that its part of the page shows.
export function refreshTab() { const page = pageOf(setTab); if (page) page.parts.forEach(part => part.fill()); }
// Shows one page: the pages that have no place right now are left out first, then the page is marked, scrolled to the
// top and filled.
export function showTab(t) {
  leaveOut();
  const tab = $('tab-' + t); if (tab && tab.hidden) t = pages[0].id;      // a page that is left out right now: the first page instead
  setTab = t;
  markPage(t); toTop(t);
  refreshTab();
}
function leaveOut() { pages.forEach(p => { if (p.when) $('tab-' + p.id).hidden = !p.when(); }); }
function markPage(t) {
  document.querySelectorAll('#settings .set-sec').forEach(s => { s.hidden = s.dataset.tab !== t; });
  document.querySelectorAll('#setTabs .set-tab').forEach(b => { const on = b.id === 'tab-' + t; b.classList.toggle('is-on', on); b.setAttribute('aria-selected', on); });
}
function toTop(t) {
  const body = document.querySelector('#settings .set-body'); if (body) body.scrollTop = 0;
  const on = $('tab-' + t); if (on && on.scrollIntoView) on.scrollIntoView({ block: 'nearest', inline: 'nearest' });
}
export function openSettingsTab(t) { if ($('settings').open) showTab(t); else { app.setTabNext = t; openSettings(); } }

// Which page holds a part, only main.js says. A feature therefore names its own part, by the id of its box (or of a field
// of the dialog), never a page: pageWith gives the id of the page that holds the element with that id.
export function pageWith(id) { const sec = $(id) && $(id).closest('#settings .set-sec'); return sec ? sec.dataset.tab : undefined; }
// Opens Settings on the page that holds this part.
export function openSettingsAt(id) { const page = pageWith(id); if (page) openSettingsTab(page); }
// Shows what the settings hold now on the page that is open: after Undo, after a change made elsewhere, and when another
// device's settings arrived, which also ends the offer to undo. The field with the focus and typed keys are left alone.
export function repaintOpenPage() { dropUndo(); if (!$('settings').open) return; paintStaticFields(); refreshTab(); }
// Fills the page again if Settings is open on the page that holds this part: what a feature calls after a change that its
// part shows (an environment saved, a task run).
export function refreshPart(id) { if ($('settings').open && pageWith(id) === setTab) refreshTab(); }
