// The parts every Settings page is built from, so that each page looks and works the same: a row with a name, a line
// and one control; a switch, a select and a segmented control; a section head; a list with a search and a menu per
// row; a meter, a badge, a status line and a fold. No part writes a setting: a control tells its onChange the value.
import { I } from '../core/icons.js';
import { el, uid } from '../core/dom.js';
import { closeMenu, menuEl, openMenu } from './menu.js';

// The icons come in the size of the place they were first drawn for; a part draws them at its own size.
const sized = (svg, s) => svg.replace(/width="[\d.]+" height="[\d.]+"/, `width="${s}" height="${s}"`);
// A name, a line or a cell is text, or a node a feature made (a link in a description, a badge next to a name).
const put = (node, what) => { if (what instanceof Node) node.appendChild(what); else if (what != null) node.textContent = String(what); return node; };
const textOf = what => (what instanceof Node ? what.textContent : String(what ?? '')).trim();
const isAction = a => !!a && typeof a === 'object' && !(a instanceof Node) && 'label' in a;
const asNode = x => x instanceof Node ? x : document.createTextNode(String(x));
const isMenuKey = e => (e.key === 'F10' && e.shiftKey) || e.key === 'ContextMenu';
// Adds an id to aria-describedby (or another list of ids) once.
const tie = (node, attr, id) => { const ids = (node.getAttribute(attr) || '').split(/\s+/).filter(Boolean); if (!ids.includes(id)) node.setAttribute(attr, [...ids, id].join(' ')); };

// A small button with a verb. An action is { label, run, danger, ariaLabel, title, disabled, id }. A label that starts
// with '+ ' is drawn with the plus icon ('+ New task'); a ' ▾' at its end stands for the menu it opens, which draws
// its own arrow. run gets the button it was started from, so that it can mark it busy: its own, or the ⋯ of its row
// when it was picked from that menu (listRow). In the ⋯ a new text takes the place of the icon, so a run that can end
// up there says 'Running…' in a status line or a toast, and only disables its button.
function actionBtn(a, cls = '') {
  const b = el('button', ['btn btn-small', a.danger && 'btn-danger', cls].filter(Boolean).join(' ')); b.type = 'button';
  const words = String(a.label ?? '').replace(/\s*▾$/, ''), plus = /^\+\s+/.test(words);
  if (plus) b.insertAdjacentHTML('beforeend', sized(I.plus, 14));
  b.append(words.replace(/^\+\s+/, ''));
  if (a.ariaLabel) b.setAttribute('aria-label', a.ariaLabel);
  if (a.title) b.title = a.title;
  if (a.id) b.id = a.id;
  b.disabled = !!a.disabled;
  if (a.run) b.addEventListener('click', () => a.run(b));
  return b;
}

// openMenu puts its menu at the end of the page. While a modal dialog such as Settings is open, the rest of the page is
// inert and drawn under that dialog, so the menu of a part inside a dialog moves into the dialog, where it can be seen,
// clicked and focused. Esc in it closes the menu only, not the dialog; a menu still open goes when the dialog closes,
// through one listener per dialog, which holds no menu.
const watched = new WeakSet();
function intoDialog(m, anchor) {
  const d = anchor.closest('dialog[open]'); if (!d || d.contains(m)) return;
  d.appendChild(m);
  m.addEventListener('keydown', e => { if (e.key === 'Escape') e.preventDefault(); });
  if (!watched.has(d)) { watched.add(d); d.addEventListener('close', () => { if (menuEl && d.contains(menuEl)) closeMenu(); }); }
  // In the inert page openMenu could not focus its line: the focus goes to the one it chose, the checked line or else
  // the first, so that a pick-one list opens on the current choice here too.
  const lines = [...m.querySelectorAll('button:not(:disabled)')];
  const to = lines.find(l => l.querySelector('.check')) || lines[0]; if (to) to.focus();
}

// openMenu takes no tooltip or name of a line's own: a line that has them (an action that moved into ⋯) gets them here.
function nameLines(m, lines) {
  const btns = m.querySelectorAll('[role^=menuitem]');
  lines.filter(it => !it.heading).forEach((it, i) => {
    const b = btns[i]; if (!b) return;
    if (it.title) b.title = it.title;
    if (it.ariaLabel) b.setAttribute('aria-label', it.ariaLabel);
  });
}

// A button that opens a menu says so (aria-haspopup, and aria-expanded while its menu is open). It opens on a click,
// on Enter or Space (the keys of every button) and on Shift+F10 or the Menu key. Destructive lines go last, and
// openMenu draws them red. openMenu draws no greyed line, so a line marked disabled is left out, and a menu without
// lines does not open. items: the menu lines, or a function that makes them when the menu opens.
const openers = new WeakMap();
function menuButton(b, items) {
  b.setAttribute('aria-haspopup', 'menu'); b.setAttribute('aria-expanded', 'false');
  // A picked line goes with its menu while it has the focus, which would fall to the top of the page. It comes back to
  // this button instead, before the line runs: Tab goes on from here, and a question the line asks gives it back here.
  const onClose = () => {
    b.setAttribute('aria-expanded', 'false');
    if ((!document.activeElement || document.activeElement === document.body) && b.isConnected) b.focus({ preventScroll: true });
  };
  const open = () => {
    if (menuEl && menuEl._anchor === b) { closeMenu(); return; }
    const list = ((typeof items === 'function' ? items() : items) || []).filter(it => !it.disabled);
    const lines = [...list.filter(it => !it.danger), ...list.filter(it => it.danger)];
    if (!lines.some(it => !it.heading)) return;
    openMenu(b, lines, { alignRight: true, onOpen: () => b.setAttribute('aria-expanded', 'true'), onClose });
    if (menuEl && menuEl._anchor === b) { nameLines(menuEl, lines); intoDialog(menuEl, b); }
  };
  // A click on the button of an open menu closes it, as everywhere; the menu keys only open, and not while a run keeps
  // the button disabled (Shift+F10 also reaches it from elsewhere in its row).
  const openOnce = () => { if (!b.disabled && b.getAttribute('aria-expanded') !== 'true') open(); };
  b.addEventListener('click', open);
  b.addEventListener('keydown', e => { if (isMenuKey(e)) { e.preventDefault(); openOnce(); } });
  b.addEventListener('contextmenu', e => { e.preventDefault(); openOnce(); });
  openers.set(b, openOnce);
  return b;
}

// The ⋯ at the end of a row: 'Options for <name>', for what does not fit in the row.
export function rowMenu(name, items) {
  const b = el('button', 'icon-btn row-menu', I.more); b.type = 'button';
  const label = `Options for ${textOf(name)}`; b.setAttribute('aria-label', label); b.title = label;
  return menuButton(b, items);
}

// An on/off setting: a native checkbox drawn as a switch, so that Space toggles it and the tests can check() it.
// label names it where no row name does (a switch in a list row).
export function switchEl({ id, checked, label, describedBy, disabled, onChange } = {}) {
  const s = el('input', 'switch'); s.type = 'checkbox'; s.setAttribute('role', 'switch');
  if (id) s.id = id;
  s.checked = !!checked; s.disabled = !!disabled;
  if (label) s.setAttribute('aria-label', label);
  if (describedBy) s.setAttribute('aria-describedby', describedBy);
  if (onChange) s.addEventListener('change', () => onChange(s.checked));
  return s;
}

// Options are [value, label, flag] or plain values; onChange gets the value as it was given (a number stays a number).
const option = o => Array.isArray(o) ? o : [o, String(o)];

// A pick-one setting with five or more values or long names: a native select, in a wrapper that draws the chevron.
// options: [value, label, disabled]. A value that is not among the options (a model no longer offered) shows no
// choice, as a select given such a value does: the first option does not pose as the setting, and choosing it is a
// change that is saved.
export function selectEl({ id, value, options = [], label, onChange } = {}) {
  const wrap = el('span', 'select-wrap'), sel = el('select'), opts = options.map(option);
  if (id) sel.id = id;
  if (label) sel.setAttribute('aria-label', label);
  for (const [v, text, off] of opts) { const o = el('option'); o.value = String(v); o.textContent = text ?? String(v); o.disabled = !!off; sel.appendChild(o); }
  sel.selectedIndex = opts.findIndex(([v]) => String(v) === String(value));
  if (onChange) sel.addEventListener('change', () => onChange(opts[sel.selectedIndex][0]));
  wrap.appendChild(sel);
  return wrap;
}

// A pick-one setting with two to four short values, or colour swatches at any count (icons: only the icon shows, and
// the label names the button). options: [value, label, icon], where icon is an icon of core/icons.js or a node. It is
// a radiogroup with a roving tabindex: Tab enters at the chosen value, and the arrows move and choose at once.
export function segEl({ id, value, options = [], label, icons, onChange } = {}) {
  const g = el('div', 'seg' + (icons ? ' is-icons' : '')), opts = options.map(option);
  g.setAttribute('role', 'radiogroup');
  if (id) g.id = id;
  if (label) g.setAttribute('aria-label', label);
  const btns = opts.map(([v, text, icon]) => {
    const b = el('button', 'seg-btn'); b.type = 'button'; b.setAttribute('role', 'radio'); b.dataset.value = String(v);
    if (icon instanceof Node) b.appendChild(icon); else if (icon) b.insertAdjacentHTML('beforeend', typeof icon === 'function' ? icon(16) : sized(String(icon), 16));
    if (icons) { b.setAttribute('aria-label', text); b.title = text; } else b.append(String(text ?? v));
    return b;
  });
  let chosen = opts.findIndex(([v]) => String(v) === String(value));
  const paint = () => btns.forEach((b, i) => {
    b.classList.toggle('is-on', i === chosen); b.setAttribute('aria-checked', String(i === chosen));
    b.tabIndex = i === chosen || (chosen < 0 && i === 0) ? 0 : -1;
  });
  const choose = i => { if (i === chosen) return; chosen = i; paint(); if (onChange) onChange(opts[i][0]); };
  btns.forEach((b, i) => b.addEventListener('click', () => choose(i)));
  g.addEventListener('keydown', e => {
    const at = btns.indexOf(e.target), step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key];
    if (at < 0 || e.altKey || e.ctrlKey || e.metaKey) return;
    const to = step ? (at + step + btns.length) % btns.length : e.key === 'Home' ? 0 : e.key === 'End' ? btns.length - 1 : -1;
    if (to < 0) return;
    e.preventDefault(); btns[to].focus(); choose(to);
  });
  g.append(...btns); paint();
  return g;
}

// The control a row's name is for: its field, select or group of choices, else its first button.
const FIELD = 'input:not([type=hidden]),select,textarea,[role=radiogroup]';
function controlOf(parts) {
  const els = parts.filter(p => p instanceof Element);
  for (const sel of [FIELD, 'button']) for (const p of els) { const c = p.matches(sel) ? p : p.querySelector(sel); if (c) return c; }
  return null;
}

// A nested row follows the switch of the row above it: dimmed, and its controls off, while that switch is off.
function follow(row, ctl, parent) {
  const own = [...ctl.querySelectorAll('input,select,textarea,button')], before = new Set(own.filter(c => c.disabled));
  const paint = () => { const off = !parent.checked; row.classList.toggle('is-off', off); own.forEach(c => { c.disabled = off || before.has(c); }); };
  parent.addEventListener('change', paint); paint();
}

// A row: the setting's name and one line on the left, its control on the right. The name labels the control and the
// line describes it, so that a screen reader says both; a button keeps its verb as its name and is described by the
// row. control: a node, a list of nodes, or an action (a small button). sub: nested under the row above (give the
// parent's switch, and the row follows it). stacked: a wide control under the text. status: a status line under the
// row (true, or the id it keeps). danger: the row's buttons are red. id: the control's id, which the row is found by.
export function settingRow({ name, desc, control, id, sub, stacked, status, danger } = {}) {
  const parts = [].concat(control ?? []).map(c => isAction(c) ? actionBtn(c) : asNode(c));
  const target = controlOf(parts), key = id || (target && target.id) || 'row-' + uid();
  if (target && !target.id) target.id = key;
  const row = el('div', 'set-row' + (sub ? ' is-sub' : '') + (stacked ? ' is-stacked' : '')), text = el('div', 'set-row-text'), ctl = el('div', 'set-row-ctl');
  row.dataset.row = key;
  const labels = !!target && /^(INPUT|SELECT|TEXTAREA)$/.test(target.tagName);
  const n = put(el(labels ? 'label' : 'span', 'set-row-name'), name); n.id = key + '-n';
  if (labels) n.htmlFor = target.id;
  text.appendChild(n);
  if (target && target.matches('select,[role=radiogroup]') && !target.hasAttribute('aria-label')) target.setAttribute('aria-labelledby', n.id);
  if (target && target.tagName === 'BUTTON') tie(target, 'aria-describedby', n.id);
  if (desc != null && desc !== '') {
    const d = put(el('p', 'set-row-desc'), desc); d.id = key + '-d'; text.appendChild(d);
    if (target) tie(target, 'aria-describedby', d.id);
  }
  ctl.append(...parts); row.append(text, ctl);
  if (danger) ctl.querySelectorAll('.btn').forEach(b => b.classList.add('btn-danger'));
  if (sub instanceof Element) follow(row, ctl, sub);
  let st = null;
  if (status) { st = el('p', 'key-status'); st.setAttribute('role', 'status'); if (typeof status === 'string') st.id = status; row.appendChild(st); }
  return { row, status: st };
}

// A section with a heading, a count, a line under it and an action at its right, for a box of a page that draws its
// own sections (a null heading in the page data). Its rows and lists go into the section it returns. The heading's id
// is ss-<id>, which names the section and a list in it.
export function settingSection({ id, title, count, desc, action } = {}) {
  const s = el('section', 'set-section'), head = el('div', 'set-section-head'), words = el('div');
  const h = put(el('h4', 'set-section-title'), title); h.id = 'ss-' + (id || uid());
  s.setAttribute('aria-labelledby', h.id);
  words.appendChild(h);
  if (desc != null && desc !== '') words.appendChild(put(el('p', 'set-section-desc'), desc));
  head.appendChild(words); s.appendChild(head);
  sectionHead(s, { count, action });
  return s;
}

// The count and the action of the section that holds box: a fill sets them once it knows how many things it shows.
// count null takes the count away, action null the button; a key left out leaves what is there. An action with a
// menu ({ label: '+ New', menu: [lines] }) opens that menu. Gives the head, or null for a section without one.
export function sectionHead(box, opts = {}) {
  const sec = box && box.closest && box.closest('.set-section'), head = sec && sec.querySelector(':scope > .set-section-head');
  if (!head) return null;
  const h = head.querySelector('.set-section-title');
  if ('count' in opts && h) {
    const old = h.querySelector('.set-count');
    if (old) { const gap = old.previousSibling; if (gap && gap.nodeType === Node.TEXT_NODE && gap.data === ' ') gap.remove(); old.remove(); }
    if (opts.count != null) { const c = el('span', 'set-count'); c.textContent = `(${opts.count})`; h.append(' ', c); }
  }
  if ('action' in opts) {
    const old = head.querySelector(':scope > .set-action'); if (old) old.remove();
    const a = opts.action;
    if (a) {
      const b = actionBtn(a, 'set-action');
      if (a.menu) { b.insertAdjacentHTML('beforeend', sized(I.chev, 14)); menuButton(b, a.menu); }
      head.appendChild(b);
    }
  }
  return head;
}

// The search shows from this many rows on.
const SEARCH_FROM = 8;
// What the search leaves out is hidden twice: by the hidden attribute, which the Settings pages read to see whether a
// box shows anything, and by its own style, because a rule of the page that sets display (.pn-row{display:flex}, the
// grid of a list) wins over the attribute.
const show = (node, on) => { node.hidden = !on; node.style.display = on ? '' : 'none'; };

// The search above a long list. Esc in it first empties it, before it closes what the list is in.
function listSearch(label, find) {
  const l = el('label', 'list-search'), sr = el('span', 'sr'), inp = el('input');
  inp.type = 'search'; inp.placeholder = label; inp.autocomplete = 'off'; inp.spellcheck = false; sr.textContent = label;
  l.insertAdjacentHTML('afterbegin', sized(I.search, 16)); l.append(sr, inp);
  inp.addEventListener('input', () => find(inp.value));
  inp.addEventListener('keydown', e => { if (e.key === 'Escape' && inp.value) { e.preventDefault(); inp.value = ''; find(''); } });
  return l;
}

// The header row names the columns; the one of the actions only for a screen reader.
function listHead(columns, col) {
  const h = el('div', 'set-list-head'); h.setAttribute('role', 'row');
  const cell = what => { const c = el('span'); c.setAttribute('role', 'columnheader'); return put(c, what); };
  const acts = cell(null); acts.appendChild(put(el('span', 'sr'), 'Actions'));
  h.append(cell(columns[0]), ...(col ? [cell(columns[1])] : []), acts);
  return h;
}

// A row of a list: its name and a line of detail, its column, and its actions. At most two actions stand in the row
// (a node a feature made, such as a switch or a badge, always stands there); the others join the row's ⋯ menu, which
// Shift+F10 or the Menu key also opens from anywhere in the row. There an action keeps its name, its tooltip and its
// red; a disabled one is left out (see menuButton), and its run gets the ⋯ button (see actionBtn).
function listRow(r, col) {
  const row = el('div', 'pn-row'), main = el('div', 'pn-main'), acts = el('div', 'pn-acts');
  row.setAttribute('role', 'row'); main.setAttribute('role', 'cell'); acts.setAttribute('role', 'cell');
  if (r.key != null) row.dataset.key = r.key;
  for (const [k, v] of Object.entries(r.data || {})) row.dataset[k] = v;
  main.appendChild(put(el('b'), r.name));
  if (r.detail != null && r.detail !== '') main.appendChild(put(el('span'), r.detail));
  row.appendChild(main);
  if (col) { const c = el('div', 'pn-col'); c.setAttribute('role', 'cell'); row.appendChild(put(c, r.col)); }
  const extra = []; let shown = 0;
  for (const a of r.actions || []) {
    if (!isAction(a)) acts.appendChild(asNode(a));
    else if (shown < 2) { acts.appendChild(actionBtn(a)); shown++; }
    else if (!a.disabled) extra.push(a);
  }
  const more = r.menu;
  if (extra.length || typeof more === 'function' || (more || []).some(it => !it.disabled && !it.heading)) {
    const line = a => ({ label: a.label, danger: a.danger, title: a.title, ariaLabel: a.ariaLabel, run: () => { if (a.run) a.run(m); } });
    const m = rowMenu(r.name, () => [...extra.map(line), ...((typeof more === 'function' ? more() : more) || [])]);
    acts.appendChild(m);
    row.addEventListener('keydown', e => { if (isMenuKey(e) && !e.defaultPrevented) { e.preventDefault(); openers.get(m)(); } });
  }
  row.appendChild(acts);
  return row;
}

// A list of things in a section: a header row, a row per thing (see listRow), a search above it from 8 rows on, and
// the empty line in its place when there is nothing. columns: ['Task', 'Next run'], or one name for a list without a
// column. rows: [{ key, name, detail, col, actions, menu, data }] (data: more data-* attributes of the row). id: the
// box the list is in, whose heading (ss-<id>) names the table. A table may hold only rows, so the search and the empty
// line stand next to it, and what comes back is the wrapper that holds the three. Without rows and without an empty
// line there is nothing to show, and the wrapper is hidden, so that the box counts as empty.
export function settingList({ id, columns = [], rows = [], empty = '', search = 'Search' } = {}) {
  const wrap = el('div', 'set-list-wrap'), none = el('p', 'list-empty');
  if (!rows.length) { if (textOf(empty)) wrap.appendChild(put(none, empty)); else show(wrap, false); return wrap; }
  const col = columns.length > 1, list = el('div', 'set-list' + (col ? '' : ' no-col'));
  list.setAttribute('role', 'table');
  if (id) list.setAttribute('aria-labelledby', 'ss-' + id);
  if (columns.length) list.appendChild(listHead(columns, col));
  const lines = rows.map(r => listRow(r, col)), words = rows.map(r => [r.name, r.detail, r.col].map(textOf).join(' ').toLowerCase());
  list.append(...lines);
  const find = q => {
    const want = q.trim(), low = want.toLowerCase(); let shown = 0;
    lines.forEach((l, i) => { const hit = !low || words[i].includes(low); show(l, hit); if (hit) shown++; });
    show(list, shown > 0); show(none, !shown);
    if (!shown) none.textContent = `No match for “${want}”`;
  };
  if (search && rows.length >= SEARCH_FROM) wrap.appendChild(listSearch(search === true ? 'Search' : String(search), find));
  show(none, false);
  wrap.append(list, none);
  return wrap;
}

// A bar for 'x of y'. label names the bar; text is the line above it ('$3.20 of your $10.00 monthly budget'). It is in
// the warning colour from warnAt on (in the unit of value) and red over max.
export function meterEl({ label, text, value = 0, max = 0, warnAt } = {}) {
  const row = el('div', 'meter-row'), m = el('div', 'meter'), bar = el('i');
  const v = Number(value) || 0, top = Number(max) || 0, part = top > 0 ? Math.min(1, Math.max(0, v / top)) : 0;
  if (text != null && text !== '') row.appendChild(put(el('p'), text));
  m.setAttribute('role', 'meter'); m.setAttribute('aria-valuemin', '0'); m.setAttribute('aria-valuemax', String(top));
  m.setAttribute('aria-valuenow', String(Math.min(Math.max(v, 0), top)));
  if (label) m.setAttribute('aria-label', label);
  if (top > 0 && v > top) m.classList.add('is-over'); else if (warnAt != null && v >= warnAt) m.classList.add('is-warn');
  bar.style.width = +(part * 100).toFixed(1) + '%';
  m.appendChild(bar); row.appendChild(m);
  return row;
}

// A state next to a name ('In use', 'Saved'), not a coloured text that looks like a link. kind: 'ok' or 'warn'.
export function badge(text, kind) {
  const b = el('span', 'badge' + (kind ? ' is-' + kind : '')); b.textContent = text;
  return b;
}

// Writes a result into a status line. kind: 'ok' (with a check mark), 'warn', 'bad' (with a cross), 'busy' (its text
// ends in '…') or nothing. An action ({ label, run }) stands in the line as a small button: Save anyway, Choose a
// model. Without text or action the line is emptied, so that it hides.
const KINDS = ['ok', 'warn', 'bad', 'busy'];
export function setStatus(line, kind, text, action) {
  // Only the kind changes: a class a page gave its line stays.
  line.classList.remove(...KINDS); line.classList.add('key-status'); if (KINDS.includes(kind)) line.classList.add(kind);
  if (!line.getAttribute('role')) line.setAttribute('role', 'status');
  line.textContent = '';
  const words = text == null ? '' : String(text);
  if (!words && !action && kind !== 'busy') return line;
  const mark = kind === 'ok' ? I.check : kind === 'bad' ? I.x : '';
  if (mark) line.insertAdjacentHTML('beforeend', sized(mark, 14));
  line.append(kind === 'busy' && !words.endsWith('…') ? words + '…' : words);
  if (action) line.appendChild(actionBtn(action));
  return line;
}

// Longer help, folded under its row and closed. text: a string, or the node that holds it already (#keysHelp moves in
// with its id).
export function moreFold(text, summary = 'More about this') {
  const d = el('details', 'set-more'), s = el('summary'); s.textContent = summary;
  d.append(s, text instanceof Node ? text : put(el('p'), text));
  return d;
}
