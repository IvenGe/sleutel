// The pages of the Settings dialog: the rail of pages under the headings of their groups (on a phone the list of pages,
// with a way back to it from each page), every page with its sections, and the ways into Settings that open a page at
// one of its parts. Which pages there are, and what stands on them, comes from main.js.
import { I } from '../core/icons.js';
import { $, el, isSmall } from '../core/dom.js';
import { app } from '../core/app.js';
import { openSettings, paintStaticFields } from './settings.js';
import { dropUndo } from './settings-save.js';
import { sectionHead } from './controls.js';

// A page is { id, group, label, icon, desc, intro, index, when, sections }:
//   group     the heading in the rail that the page stands under
//   desc      what is on the page, in a few words: its second line in the list of pages on a phone
//   index     true for a long page: a list of its sections ('On this page') in the rail, and on a phone above the page
//   when      a function: the page and its button are left out as long as it gives false
//   sections  from top to bottom, each { heading, desc, parts, titles, when }; heading is null for a box that draws its
//             own sections. titles: the headings the boxes of the section draw themselves (ui/controls.js
//             settingSection), each [title, the id of the heading, when] (when, a function, may leave one out), so that
//             they are known before the page is ever drawn (settingsIndex, and the ways to them: pageWith). when: a
//             function: the section is left out while it gives false.
//             A part is one of
//               'fName'                       a block of the dialog: the one marked data-part around the element
//                                             with that id (else its field)
//               { field: 'fName', maxWidth }   the same block, kept narrow
//               { row: 'fMax' }                the row of fields that the element with that id stands in
//               { box, cls, holds, fill, mark } a box with that id (and class cls), which its feature fills with
//                                             fill(box) every time the page is shown; fill may return a Promise. holds
//                                             names the ids the fill draws (a string or a RegExp each), so that a way
//                                             to one of them finds the page before it is drawn. mark() gives (a promise
//                                             of) a few words for a mark on the page's button in the rail, '' for none
//                                             (paintMarks).
// A section is left out while it has no block of the dialog and its boxes have no fill or are empty after it; a page
// is left out only through when(). An unknown page, or one that is left out, shows General instead.
let pages = [], indexMade = '', indexHeads = [];  // indexMade: what the index lists; indexHeads: the headings it links to
let picked = null;                            // the heading of the index link last clicked, and how far that scrolled the page
const filling = new Map();                    // a box that is being filled: how many of its fills are running
const running = new Set();                    // the fills that are running, each { page, done }
export let setTab = ''; app.setTabNext = null;
// The page ids of before, which features, links and tests may still name.
export const PAGE_ALIAS = { memory: 'personal', auto: 'computer', privacy: 'security' };
const pageOf = id => pages.find(p => p.id === id);
const dlg = () => $('settings');
const listShown = () => dlg().classList.contains('is-index');
const visible = n => !!n && n.isConnected && n.getClientRects().length > 0;
const FOCUSABLE = 'input:not([type=hidden]):not([disabled]), select:not([disabled]), textarea:not([disabled]), button:not([disabled]), a[href], [tabindex]:not([tabindex="-1"])';

export function setSettingsPages(list) {
  pages = list.map(p => ({ ...p, sections: p.sections.map(s => ({ ...s, parts: s.parts.map(partOf) })) }));
  setTab = pages[0].id; build();
}

// Whichever way a part was given, from here on it is { name, nodes() } and for a box also { box, holds, fill }: what it
// is called (the id of its section's heading is made from it) and the elements it puts in its section.
function partOf(part) {
  if (typeof part === 'string') return block(part);
  if (part.box) return { name: part.box, box: part.box, holds: part.holds || [], fill: part.fill, mark: part.mark, nodes: () => { const b = el('div', 'set-box' + (part.cls ? ' ' + part.cls : '')); b.id = part.box; return [b]; } };
  if (part.row) return { name: part.row, nodes: () => { const r = $(part.row) && $(part.row).closest('.two'); return r ? [r] : []; } };
  return block(part.field, part.maxWidth);
}
const block = (id, maxWidth) => ({
  name: id,
  nodes() {
    const at = $(id), n = at && (at.closest('[data-part]') || at.closest('.field')); if (!n) return [];
    if (maxWidth) n.style.maxWidth = maxWidth;
    return [n];
  },
});

// Puts the parts of the dialog on their pages, and the buttons of the pages in the rail under the heading of their group.
function build() {
  const nav = $('setTabs'), body = $('setBody');
  let group = null;
  pages.forEach(page => {
    if (page.group && page.group !== group) { group = page.group; const h = el('h3', 'set-group'); h.textContent = group; h.dataset.group = group; nav.appendChild(h); }
    nav.appendChild(railButton(page));
    body.appendChild(pageNode(page));
  });
  body.querySelectorAll(':scope > [data-part]').forEach(n => { n.hidden = true; });     // a block that no page names stays out of sight
  $('setBack').innerHTML = I.back;
  $('setBack').addEventListener('click', () => showList(true));
  nav.addEventListener('keydown', railKeys);
  body.addEventListener('scroll', onScroll, { passive: true });
  matchMedia('(max-width:820px)').addEventListener('change', () => { if (!isSmall() && listShown() && dlg().open) showTab(setTab); else paintHead(); });     // wider than a phone: a page
  addEventListener('resize', () => { if (dlg().open) placeIndex(); });
  $('editor').addEventListener('close', () => { if (dlg().open) setTimeout(refreshTab, 0); });
}
// A button of the rail: the icon, the name of the page and, in the list of pages on a phone, what is on it.
function railButton(page) {
  const b = el('button', 'set-tab', page.icon.replace(/width="\d+" height="\d+"/, 'width="18" height="18"'));
  b.type = 'button'; b.id = 'tab-' + page.id; b.tabIndex = -1;
  b.setAttribute('aria-label', page.label); b.setAttribute('aria-controls', 'sec-' + page.id);
  const name = el('span', 'set-tab-name'), desc = el('span', 'set-tab-desc'); name.textContent = page.label; desc.textContent = page.desc || '';
  if (page.desc) { desc.id = b.id + '-d'; b.setAttribute('aria-describedby', desc.id); }     // the label is the name; the line under it is said after it
  b.append(name, desc);
  b.addEventListener('click', () => { showTab(page.id); if (isSmall()) $('setBack').focus(); });
  return b;
}
function pageNode(page) {
  const sec = el('section', 'set-sec'); sec.id = 'sec-' + page.id; sec.dataset.tab = page.id; sec.hidden = true; sec.setAttribute('aria-labelledby', 'h-' + page.id);
  const h = el('h3'); h.id = 'h-' + page.id; h.textContent = page.label;
  const intro = el('p', 'set-intro'); intro.textContent = page.intro;
  sec.append(h, intro);
  page.sections.forEach(s => sec.appendChild(sectionNode(s)));
  return sec;
}
// A section: its heading (named after its first part), a line that says what it is for, and its parts. A box that draws
// its own sections stands in a section without a heading.
function sectionNode(s) {
  const node = s.heading ? el('section', 'set-section') : el('div', 'set-plain');
  if (s.heading) {
    const head = el('div', 'set-section-head'), text = el('div'), t = el('h4', 'set-section-title');
    t.id = 'ss-' + s.parts[0].name; t.textContent = s.heading; text.appendChild(t);
    if (s.desc) { const d = el('p', 'set-section-desc'); d.textContent = s.desc; text.appendChild(d); }
    head.appendChild(text); node.appendChild(head); node.setAttribute('aria-labelledby', t.id);
  }
  s.parts.forEach(p => { p.els = p.nodes(); node.append(...p.els); });
  s.node = node;
  return node;
}

// Fills the boxes of the page that is shown, and says when all of them are done. A feature calls this (or refreshPart,
// which names its part instead of a page) after a change that its part of the page shows. skipFocused: true leaves alone
// a box with the focus in it (the settings came back as they were); 'news' (another device's settings arrived) fills
// that box too, as what it shows may be gone, and gives the focus back to its control. A box whose control would not be
// found again (a field being typed in, a control without an id of its own) is filled once the focus moves to one that
// is, or leaves the box.
export function refreshTab(skipFocused) {
  const page = pageOf(setTab); if (!page) return Promise.resolve();
  const runs = [], had = document.activeElement;
  page.sections.forEach(s => s.parts.forEach(p => {
    const box = p.fill && $(p.box), here = !!box && box.contains(had), news = here && skipFocused === 'news', back = news ? backOf(had) : '';
    const home = back && had.closest('[data-home]') ? had.closest('[data-home]').dataset.home : '';
    if (news && !back) { fillWhenLeft(box); return; }
    if (!box || (here && skipFocused === true)) return;
    filling.set(box, (filling.get(box) || 0) + 1);
    const run = { page: page.id };
    run.done = new Promise(done => done(p.fill(box))).catch(e => { console.error(e); })      // a fill that fails leaves the others alone
      .finally(() => { const n = filling.get(box) - 1; if (n) filling.set(box, n); else filling.delete(box); running.delete(run); });
    if (back) run.done.then(() => giveBack(box, back, home));
    running.add(run); runs.push(run.done);
  }));
  paintSections(page); paintIndex(page);
  return Promise.all(runs).then(() => { if (setTab === page.id) { paintSections(page); paintIndex(page); } });
}
// Locked (ui/lock.js showUnlock), the boxes of every page are emptied: Settings is closed then, but a box would keep
// what it showed last (what is remembered, saved logins, connectors, the titles of chats) in the page, readable to
// whoever is at the device, and the heading of its section how many there are. They are filled again when their page
// is shown once Sleutel is unlocked.
export function emptyBoxes() {
  pages.forEach(p => p.sections.forEach(s => s.parts.forEach(part => {
    const box = part.fill && $(part.box);
    if (box) { box.textContent = ''; sectionHead(box, { count: null }); }
  })));
}
// A field that is typed in: what is typed there stays until the focus leaves it.
const NOT_TYPED = /^(checkbox|radio|button|submit|reset|range|color|file)$/i;
const typing = a => !!a && (a.tagName === 'TEXTAREA' || a.isContentEditable || (a.tagName === 'INPUT' && !NOT_TYPED.test(a.type)));
// The id by which the focus finds its control again once a fill has drawn the box anew: the control's own, or that of
// its group of choices, whose chosen one then gets it. A field being typed in has none, so that what is typed stays. Nor
// has a control without an id, or with one that settingRow (ui/controls.js) made up, as the next fill makes up another:
// the focus would go to another control, which the next key pressed would change.
const MADE_UP = /^row-/;
function backOf(a) {
  if (!a || typing(a) || !a.matches(FOCUSABLE)) return '';
  const n = a.closest('[role=radiogroup][id]') || a;
  return n.id && !MADE_UP.test(n.id) ? n.id : '';
}
// A box left alone while the focus is in it is filled once the focus moves to a control that a fill finds again, or
// leaves the box: a tick after it moved, so that a move to another window is no move.
const waiting = new WeakSet();
function fillWhenLeft(box) {
  if (waiting.has(box)) return;
  waiting.add(box);
  const moved = () => setTimeout(() => {
    const a = document.activeElement, inside = box.contains(a);
    if (!waiting.has(box) || (inside && !backOf(a))) return;
    waiting.delete(box); box.removeEventListener('focusout', moved);
    if (dlg().open && box.isConnected) refreshTab(inside ? 'news' : true);
  }, 0);
  box.addEventListener('focusout', moved);
}
// The focus that was in a box that news filled anew goes back to the control with the same id (or the chosen one of a
// group of choices) unless it went elsewhere already. When that control is gone (its row went: a reply forgot the fact,
// another device deleted it), to the control its row names for that (data-home, as ui/dialog.js does after a dialog),
// else to the first button or link of the box. Never to a switch, a choice or a field: the key that was pressed for the
// control that went would change a setting there (Space turns a switch off).
const CHANGES = '[role=switch], [role=radio], [role=menuitemradio], [role=slider], [aria-pressed]';
const harmless = n => visible(n) && n.matches('button:not([disabled]), a[href]') && !n.matches(CHANGES);
function giveBack(box, id, home) {
  const now = document.activeElement;
  if (now && now !== document.body && now.isConnected) return;
  const at = $(id), first = n => n && (n.matches(FOCUSABLE) ? n : n.querySelector('[tabindex="0"]') || [...n.querySelectorAll(FOCUSABLE)].find(visible));
  const to = [at && box.contains(at) ? first(at) : null].find(visible) || [home && $(home), ...box.querySelectorAll('button, a[href]')].find(n => n && harmless(n));
  if (to) to.focus({ preventScroll: true }); else focusPage();
}
// Resolves once no box of the page is being filled, also by a fill that started while it waited (the page filled again
// after a sync, say): a control that a door focuses before then would be drawn anew, and the focus lost.
async function filled(id) {
  for (let left; (left = [...running].filter(r => r.page === id)).length;) await Promise.all(left.map(r => r.done));
}
// A section shows while it has a block of the dialog in sight, or a box that is being filled or has something in it
// after its fill. A box that nothing fills leaves its section out.
// A box shows something when a child of it is not hidden, or it holds text: a list without rows and without an empty
// line is a hidden wrapper (ui/controls.js settingList), and its box counts as empty.
const holdsSomething = box => [...box.childNodes].some(n => n.nodeType === 1 ? !n.hidden : n.nodeType === 3 && n.data.trim() !== '');
function paintSections(page) {
  const shows = p => {
    if (!p.box) return p.els.some(n => !n.hidden);
    const box = p.fill && $(p.box);
    return !!box && (filling.has(box) || holdsSomething(box));
  };
  page.sections.forEach(s => { s.node.hidden = (!!s.when && !s.when()) || !s.parts.some(shows); });
}

// Shows one page: the pages that have no place right now are left out first, then the page is marked in the rail, put
// in the head on a phone, scrolled to the top and filled. Says when its boxes are filled.
export function showTab(t) {
  leaveOut();
  t = PAGE_ALIAS[t] || t;
  if (!pageOf(t) || $('tab-' + t).hidden) t = pages[0].id;
  setTab = t;
  dlg().classList.remove('is-index');
  markPage(t); paintHead();
  $('setBody').scrollTop = 0;
  const on = $('tab-' + t); if (visible(on)) on.scrollIntoView({ block: 'nearest' });
  return refreshTab();
}
function leaveOut() {
  pages.forEach(p => { if (p.when) $('tab-' + p.id).hidden = !p.when(); });
  document.querySelectorAll('#setTabs .set-group').forEach(h => { h.hidden = !pages.some(p => p.group === h.dataset.group && !$('tab-' + p.id).hidden); });
  paintMarks();
}
// The marks on the buttons of the rail (and the rows of the list of pages on a phone): a dot after the name of a page
// that a part of it asks one for, such as a scheduled task whose last run failed, with its words as the dot's title and
// in the button's name for a screen reader. The dot stands in the name, so that on a phone it takes no row of its own.
// A part that cannot say (it throws, or its promise fails) asks for none; of two paintings, the last one asked wins.
let paints = 0;
export function paintMarks() {
  const n = ++paints, marked = pages.filter(p => p.sections.some(s => s.parts.some(part => part.mark)));
  const said = page => Promise.all(page.sections.flatMap(s => s.parts).filter(part => part.mark)
    .map(part => new Promise(done => done(part.mark())).then(w => (typeof w === 'string' ? w.trim() : ''), () => '')));
  return Promise.all(marked.map(said)).then(all => {
    if (n !== paints) return;
    marked.forEach((page, i) => {
      const b = $('tab-' + page.id), name = b && b.querySelector('.set-tab-name'); if (!name) return;
      const words = all[i].filter(Boolean).join('; ');
      let dot = name.querySelector('.tab-mark');
      if (!words) { if (dot) dot.remove(); b.setAttribute('aria-label', page.label); return; }
      if (!dot) { dot = el('span', 'tab-mark'); dot.setAttribute('aria-hidden', 'true'); name.appendChild(dot); }
      dot.title = words; b.setAttribute('aria-label', `${page.label}, ${words}`);
    });
  });
}
function markPage(t) {
  document.querySelectorAll('#settings .set-sec').forEach(s => { s.hidden = s.dataset.tab !== t; s.classList.remove('is-scrolled'); });
  document.querySelectorAll('#setTabs .set-tab').forEach(b => {
    const on = b.id === 'tab-' + t; b.classList.toggle('is-on', on); b.tabIndex = on ? 0 : -1;
    if (on) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current');
  });
}
// On a phone a page that is open puts its name in the head, with a button back to the list of pages; the list itself,
// and every page on a computer, says Settings.
function paintHead() {
  const page = isSmall() && !listShown() ? pageOf(setTab) : null;
  $('setTitle').textContent = page ? page.label : 'Settings';
  $('setBack').hidden = !page;
}
// The list of pages on a phone, the home of Settings there, where no page is marked as shown. back: the way back from a
// page, which gives the focus to the row of that page; otherwise the first row gets it.
function showList(back) {
  leaveOut();
  dlg().classList.add('is-index'); paintHead();
  const rows = [...document.querySelectorAll('#setTabs .set-tab')].filter(b => !b.hidden);
  const row = (back && $('tab-' + setTab)) || rows[0];
  rows.forEach(b => { b.classList.remove('is-on'); b.removeAttribute('aria-current'); b.tabIndex = b === row ? 0 : -1; });
  if (row) row.focus();
}
// Where Settings opens when no page is asked for: on a phone the list of pages, on a computer General with the focus on
// its button in the rail.
export function showHome() {
  if (isSmall()) { showList(false); return Promise.resolve(); }
  const done = showTab(pages[0].id); focusPage();
  return done;
}
// The focus on the page that is shown: its button in the rail on a computer, the way back to the list on a phone.
function focusPage() { const b = isSmall() ? $('setBack') : $('tab-' + setTab); if (visible(b)) b.focus(); }
// Opens Settings on a page, or shows that page when Settings is open. Either way the focus goes to the page, as the rail
// puts it: a button on the page that is left (At a glance) would keep it out of sight. Says when the page is filled.
export function openSettingsTab(t) {
  if (dlg().open) { const done = showTab(t); focusPage(); return done; }
  app.setTabNext = t;
  const done = openSettings();
  focusPage();
  return done;
}

// The rail is one stop for Tab: the arrow keys, Home and End move between its buttons (and the index of a long page),
// and Enter or Space opens the page.
function railKeys(e) {
  if (!['ArrowUp', 'ArrowDown', 'Home', 'End'].includes(e.key)) return;
  const items = [...$('setTabs').querySelectorAll('.set-tab, .set-index a')].filter(visible), i = items.indexOf(document.activeElement);
  if (i < 0) return;
  e.preventDefault();
  const next = items[e.key === 'Home' ? 0 : e.key === 'End' ? items.length - 1 : (i + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length];
  items.forEach(x => { x.tabIndex = x === next ? 0 : -1; }); next.focus();
}
// The index of a long page: its sections that are in sight, in the rail right after the button of the page and on the
// page under its intro, of which one shows (placeIndex; on a phone always the one on the page). A click brings the
// heading of that section to the top. It is made anew only when those sections change.
const titleOf = h => [...h.childNodes].filter(n => n.nodeType === 3).map(n => n.textContent).join('').trim();
function paintIndex(page) {
  const sec = page && page.index ? $('sec-' + page.id) : null;
  const heads = sec ? [...sec.querySelectorAll('.set-section-title[id]')].filter(h => !h.closest('[hidden]')) : [];
  const made = heads.length < 2 ? '' : page.id + ':' + heads.map(h => h.id + '=' + titleOf(h)).join(',');
  if (made !== indexMade) {
    indexMade = made; indexHeads = made ? heads : []; picked = null;
    document.querySelectorAll('#settings .set-index').forEach(n => n.remove());
    if (made) { $('tab-' + page.id).after(indexNav(heads, true)); sec.querySelector('.set-intro').after(indexNav(heads, false)); }
  } else if (made) indexHeads = heads;                     // the same sections drawn anew: the index follows their new headings
  placeIndex(); markSection();
}
function indexNav(heads, rail) {
  const nav = el('nav', 'set-index'); nav.setAttribute('aria-label', 'On this page');
  heads.forEach(h => {
    const a = el('a'); a.href = '#' + h.id; a.textContent = titleOf(h);
    if (rail) a.tabIndex = -1;
    // The heading of the section gets the focus, as after a link to a place on a page: a screen reader says where it
    // went, and Tab goes on in that section instead of back at the link.
    // A page drawn anew has new headings with the same ids: the link finds the one that stands there now.
    a.addEventListener('click', e => {
      e.preventDefault(); const x = $(h.id) || h;
      (x.closest('.set-section') || x).scrollIntoView({ block: 'start' });
      x.tabIndex = -1; x.focus({ preventScroll: true });
      picked = { head: x, top: $('setBody').scrollTop }; markSection();
    });
    nav.appendChild(a);
  });
  return nav;
}
// The index stands in the rail while the rail has room for it beside every page; otherwise it stands on the page under
// the intro, as on a phone, so that the rail never has to scroll for it. With 17 pages the rail is about full.
function placeIndex() {
  const d = dlg(), rail = $('setTabs');
  d.classList.remove('index-on-page');
  if (!isSmall() && rail.querySelector('.set-index') && rail.scrollHeight > rail.clientHeight) d.classList.add('index-on-page');
}
// The index marks the section in view: the one whose link was clicked, until the page is scrolled on; else the last one
// whose top has come up to the head of the page (64px: the head and a little), or the last one of all once the page is
// scrolled to its end, as a short last section never gets to the top.
function markSection() {
  if (!indexHeads.length) return;
  const body = $('setBody'), line = body.getBoundingClientRect().top + 64, end = body.scrollHeight - body.clientHeight;
  if (picked && Math.abs(body.scrollTop - picked.top) > 1) picked = null;
  let at = 0;
  if (picked) at = Math.max(0, indexHeads.findIndex(h => h.id === picked.head.id));
  else if (end > 2 && body.scrollTop >= end - 2) at = indexHeads.length - 1;
  else indexHeads.forEach((h, i) => { const x = $(h.id) || h; if ((x.closest('.set-section') || x).getBoundingClientRect().top <= line) at = i; });
  document.querySelectorAll('#settings .set-index a').forEach(a => a.classList.toggle('is-here', a.getAttribute('href') === '#' + indexHeads[at].id));
}
// Once the page is scrolled, its head gets a line under it, and the index marks the section that is now in view.
function onScroll() { const sec = $('sec-' + setTab); if (sec) sec.classList.toggle('is-scrolled', $('setBody').scrollTop > 8); markSection(); }

// Which page holds a part, only main.js says. A feature therefore names its own part, by an id (or the element), never
// a page: pageWith gives the id of the page that holds it, looking first at what is on the pages, and then at what
// their boxes draw when they are filled (holds), so that a part that is not drawn yet is found as well.
export function pageWith(target) {
  const node = typeof target === 'string' ? $(target) : target, sec = node && node.closest && node.closest('#settings .set-sec');
  if (sec) return sec.dataset.tab;
  const id = typeof target === 'string' ? target : node && node.id, part = id && holder(id);
  return part ? part.page.id : undefined;
}
// The box (and its section and page) that says it draws the element with this id, or a heading of it (titles).
function holder(id) {
  for (const page of pages) for (const s of page.sections) {
    for (const p of s.parts) if (p.box === id || (p.holds || []).some(h => typeof h === 'string' ? h === id : h.test(id))) return { page, section: s, part: p };
    if ((s.titles || []).some(t => t[1] === id)) return { page, section: s, part: s.parts.find(p => p.box) || s.parts[0] };
  }
  return null;
}
// What Settings holds now, for a search over it (ui/palette.js): the pages that show, in the order of the rail, each
// with the sections it shows, [{ id, label, sections: [{ title, to }] }] (to: the id of its heading, for
// openSettingsAt). A section's own heading and the headings its boxes draw, known also before the page was ever drawn.
export function settingsIndex() {
  const on = x => !x.when || x.when();
  return pages.filter(on).map(page => ({ id: page.id, label: page.label, sections: page.sections.filter(on).flatMap(s => [
    ...(s.heading ? [{ title: s.heading, to: 'ss-' + s.parts[0].name }] : []),
    ...(s.titles || []).filter(([, , when]) => !when || when()).map(([title, to]) => ({ title, to }))]) }));
}
// Opens Settings at a part: on its page, once that page is filled, the part is brought into view, its first control
// gets the focus and its row is marked for a moment. A part that is not there gives way to its section, and that to
// the top of the page. Says when it is done.
export async function openSettingsAt(target) {
  const page = pageWith(target);
  await openSettingsTab(page || pages[0].id);
  if (!page || setTab !== page) return;
  await filled(page);
  if (setTab !== page || !dlg().open) return;
  const id = typeof target === 'string' ? target : target && target.id, part = id ? holder(id) : null;
  let at = typeof target === 'string' ? $(target) : target;
  if (!visible(at)) at = part && visible(part.section.node) ? part.section.node : null;
  if (!at) { $('setBody').scrollTop = 0; focusPage(); return; }
  // A part taller than half the page comes in at its top, under the heading of its section, so that its first control
  // is in sight; a smaller part comes to the middle. A first control further down is then brought into sight as well.
  const tall = at.offsetHeight > $('setBody').clientHeight / 2;
  (tall && at.closest('.set-section') || at).scrollIntoView({ block: tall ? 'start' : 'center' });
  const ctl = at.matches(FOCUSABLE) ? at : [...at.querySelectorAll(FOCUSABLE)].find(visible);
  if (ctl) { ctl.focus({ preventScroll: true }); ctl.scrollIntoView({ block: 'nearest' }); }
  flash(at.closest('.pn-row, .set-row, .key-block, .svc-card, .svc-own-row, .svc-form, [data-part], .set-section') || at);
}
// A part marked again while its mark still shows keeps the new mark its full time: the timer of the first one goes.
const flashing = new WeakMap();
function flash(n) {
  clearTimeout(flashing.get(n));
  n.classList.remove('is-flash'); void n.offsetWidth; n.classList.add('is-flash');
  flashing.set(n, setTimeout(() => n.classList.remove('is-flash'), 1200));
}
// Fills the page again if Settings shows the page that holds this part: what a feature calls after a change that its
// part shows (an environment saved, a task run). how is refreshTab's skipFocused: 'news' for a change that came from
// elsewhere while the page is shown (a reply that remembered something), so that the focus stays where it is.
export function refreshPart(id, how) { return dlg().open && pageWith(id) === setTab ? refreshTab(how) : Promise.resolve(); }
// Shows what the settings hold now on the page that is open: after Undo, after a change made elsewhere, and when another
// device's settings arrived, which also ends the offer to undo. same: the settings came back from the server as they
// were here (this device's own, on the pull after its push), and the offer to undo stays: the box with the focus is then
// left alone. The field that is typed in and typed keys are left alone in every case (refreshTab).
export function repaintOpenPage(same = false) {
  if (same !== true) dropUndo();
  if (!dlg().open) return;
  paintStaticFields(); refreshTab(same === true || 'news');
}
