// The pages of the Settings dialog: the tabs, and showing one page at a time. Which pages there are comes from main.js.
import { $, el } from '../core/dom.js';
import { app } from '../core/app.js';
import { openSettings } from './settings.js';

// A page is { id, label, icon, intro, parts, live, when }.
//   parts  what stands on the page, from top to bottom. A part is one of
//            'fName'                               the field of the dialog around the element with that id
//            { field: 'fName', hidden, maxWidth }  the same field, kept out of sight or kept narrow
//            { row: 'fMax' }                       the whole row of fields that the element stands in
//            { box, cls, heading, fill }           a new box with that id (and class cls), under a heading if it has one,
//                                                  that a feature fills with fill(box) every time the page is shown
//   live   what is changed on the page is saved right away. The dialog has nothing to save or cancel there, and the page
//          is filled again when the editor dialog closes on top of it, because that may have changed what it shows.
//   when   a function: the page and its tab are left out as long as it gives false.
let pages = [];
export let setTab = ''; app.setTabNext = null;
const pageOf = id => pages.find(p => p.id === id);
export function setSettingsPages(list) { pages = list; setTab = pages[0].id; build(); }

// The elements that make up one part. A field that leaves a row of fields is remembered, so that an empty row can go.
function nodesOf(part, rows) {
  if (part.box) {
    const box = el('div', part.cls); box.id = part.box;
    if (!part.heading) return [box];
    const h = el('div', 'set-sub'); h.textContent = part.heading; return [h, box];
  }
  const at = $(typeof part === 'string' ? part : part.row || part.field); if (!at) return [];
  if (part.row) return [at.closest('.two')];
  const field = at.closest('.field'), row = field.closest('.two'); if (row) rows.add(row);
  field.hidden = !!part.hidden; if (part.maxWidth) field.style.maxWidth = part.maxWidth;
  return [field];
}
// Turns the one long form of the dialog into tabs at the side and a page for each.
function build() {
  const body = $('settings').querySelector('.dlg-body'), wrap = el('div', 'set-wrap'), nav = el('nav', 'set-tabs'), rows = new Set();
  nav.id = 'setTabs'; nav.setAttribute('role', 'tablist'); nav.setAttribute('aria-label', 'Settings pages');
  body.classList.add('set-body'); body.replaceWith(wrap); wrap.append(nav, body);
  body.querySelectorAll('hr.rule').forEach(x => x.remove());
  pages.forEach(page => {
    const b = el('button', 'set-tab', page.icon); b.type = 'button'; b.id = 'tab-' + page.id; b.setAttribute('role', 'tab'); b.appendChild(document.createTextNode(page.label));
    b.addEventListener('click', () => showTab(page.id)); nav.appendChild(b);
    const sec = el('section', 'set-sec'); sec.dataset.tab = page.id; sec.setAttribute('role', 'tabpanel');
    const h = el('h3'); h.textContent = page.label; const p = el('p', 'set-intro'); p.textContent = page.intro; sec.append(h, p);
    page.parts.forEach(part => sec.append(...nodesOf(part, rows))); body.appendChild(sec);
  });
  rows.forEach(row => { if (!row.children.length) row.remove(); });
  $('editor').addEventListener('close', () => { const page = pageOf(setTab); if ($('settings').open && page && page.live) setTimeout(refreshTab, 0); });
}
// Fills the boxes of the page that is shown. A feature calls this after a change that its part of the page shows.
export function refreshTab() { const page = pageOf(setTab); if (page) page.parts.forEach(part => { if (part.fill) part.fill($(part.box)); }); }
// Shows one page: the pages that have no place right now are left out first, then the page is marked, the foot of the
// dialog set, the page scrolled to the top and filled.
export function showTab(t) {
  leaveOut();
  const tab = $('tab-' + t); if (tab && tab.hidden) t = pages[0].id;      // a page that is left out right now: the first page instead
  setTab = t;
  markPage(t); setFoot(pageOf(t)); toTop(t);
  refreshTab();
}
function leaveOut() { pages.forEach(p => { if (p.when) $('tab-' + p.id).hidden = !p.when(); }); }
function markPage(t) {
  document.querySelectorAll('#settings .set-sec').forEach(s => { s.hidden = s.dataset.tab !== t; });
  document.querySelectorAll('#setTabs .set-tab').forEach(b => { const on = b.id === 'tab-' + t; b.classList.toggle('is-on', on); b.setAttribute('aria-selected', on); });
}
// On a live page there is nothing to save or cancel.
function setFoot(page) {
  const live = !!(page && page.live);
  $('setCancel').hidden = live; $('setSave').textContent = live ? 'Done' : 'Save changes';
  $('setFootNote').textContent = live ? 'Changes on this page are saved right away.' : '';
}
function toTop(t) {
  const body = document.querySelector('#settings .set-body'); if (body) body.scrollTop = 0;
  const on = $('tab-' + t); if (on && on.scrollIntoView) on.scrollIntoView({ block: 'nearest', inline: 'nearest' });
}
export function openSettingsTab(t) { if ($('settings').open) showTab(t); else { app.setTabNext = t; openSettings(); } }
// Opens Settings on the page that holds a part, named by the id of its box. Which page that is, only main.js says, so a
// feature that leads to its own part uses this rather than the id of a page.
export function openSettingsAt(box) { const page = pages.find(p => p.parts.some(part => part.box === box)); if (page) openSettingsTab(page.id); }
