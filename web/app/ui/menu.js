// The popover menu: a list of choices next to the button that opened it. Each line shows what it does: an arrow when it
// opens a menu, a switch when it turns something on or off, a check mark on the choice of a pick-one list, nothing when
// it does its work or opens a dialog. A menu whose button is in an open dialog opens in that dialog.
import { I } from '../core/icons.js';
import { el } from '../core/dom.js';

export let menuEl = null, menuCleanup = null;
// Where the line picked last gives the focus back to: the button of its menu, or the returnTo that menu was opened with.
// A dialog that line opened gives the focus back there too.
let picked = null;
export const lastAnchor = () => picked;
// The line being picked, while it runs. A line that switches something draws its menu again, and that menu keeps this
// line in focus, where it was, instead of opening on its first line.
let picking = null;
// A line whose menu opens only after a wait (it asks the server or a service first) takes the line being picked along
// at its start and gives it to openMenu as opts.from, so that the menu it opens knows where it came from all the same.
export const heldPick = () => picking;
// The labels of the lines that led to a menu (its _path): a menu that a picked line opens has those of the line's menu
// and that line's label; a menu that a line draws again in its place (a switch) keeps those of the menu before; a Back
// line leads to the menu before, with one label less. A menu opened from anything else (its button, a key) has none.
// Esc in a menu with a back (opts.back) and a path goes back one level and puts the focus on the line it came from.
// One listener per dialog closes the menu in it when the dialog closes, however often a menu opens there.
const watched = new WeakSet();

const isButton = n => n.matches('button, [role=button]');
const canFocus = n => n.isConnected && n.getClientRects().length > 0 && !n.closest('[inert], dialog:not([open])');
// A part of the page can be drawn anew while a menu is open (a page of Settings filled again after a sync, the chat while
// a reply comes in): the button the menu opened at is then gone, and the one drawn in its place, which has the same id,
// stands in for it.
const live = n => n && (n.isConnected ? n : n.id ? document.getElementById(n.id) : null);

// back: the focus goes back to the button of the menu (or to its returnTo, or what stands in for it) when the menu had it.
// The line that had the focus goes with the menu, and the focus would fall to the top of the page; from the button, Tab
// goes on where it was, and what a picked line opens (a dialog, another menu) takes the focus from there. A dialog gives
// it back when it closes.
function shut(back) {
  if (!menuEl) return;
  const m = menuEl, anchor = m._anchor, to = live(m._returnTo);
  menuEl = null;
  if (back && m.contains(document.activeElement) && to && canFocus(to)) to.focus({ preventScroll: true });
  m.remove();
  if (isButton(anchor)) anchor.setAttribute('aria-expanded', 'false');
  menuCleanup && menuCleanup(); menuCleanup = null;
}
export function closeMenu() { shut(true); }

// A line of the menu. The kinds: { menu: true } opens a menu (an arrow, after the right text if there is one); { on }
// is a switch (role menuitemcheckbox, a switch at the right); { checked } in a menu opened with pick is a choice of a
// pick-one list (role menuitemradio, a check mark on the chosen one); { dialog: true } opens a dialog and never has an
// arrow. A line that still passes only right or checked keeps its arrow or its check mark until its feature says what
// kind it is. A title is shown where the pointer rests on the line (the id of a model, which its name leaves out).
function lineOf(it, pick) {
  const b = el('button'); b.type = 'button';
  if (it.title) b.title = it.title;
  const role = 'on' in it ? 'menuitemcheckbox' : pick && 'checked' in it ? 'menuitemradio' : 'menuitem';
  b.setAttribute('role', role);
  if (role !== 'menuitem') b.setAttribute('aria-checked', String(!!(role === 'menuitemcheckbox' ? it.on : it.checked)));
  if (it.menu) b.setAttribute('aria-haspopup', 'menu');
  else if (it.dialog) b.setAttribute('aria-haspopup', 'dialog');
  if (it.danger) b.classList.add('is-danger');
  if (it.disabled) b.setAttribute('aria-disabled', 'true');
  if (it.icon) b.insertAdjacentHTML('beforeend', it.icon);
  const label = el('span'); label.textContent = it.label;
  if (it.sub) { const s = el('span', 'menu-sub'); s.textContent = it.sub; label.appendChild(s); }
  b.appendChild(label);
  if (it.badge) { const g = el('span', 'badge' + (it.warnBadge ? ' warn' : '')); g.textContent = it.badge; label.appendChild(g); }
  if (it.kbd) { const k = el('span', 'right menu-kbd'); k.textContent = it.kbd; k.style.fontSize = '12px'; b.appendChild(k); }
  const arrow = !!it.menu || (!!it.right && !it.dialog && role !== 'menuitemcheckbox');
  if (it.right || arrow) {
    const r = el('span', 'right'); r.textContent = it.right || '';
    if (arrow) r.insertAdjacentHTML('beforeend', I.chev);
    b.appendChild(r);
  }
  if (role === 'menuitemcheckbox') { const s = el('span', 'menu-switch'); s.setAttribute('aria-hidden', 'true'); b.appendChild(s); }
  else if (it.checked) b.insertAdjacentHTML('beforeend', `<span class="check">${I.check}</span>`);
  return b;
}

// Under its button, or above it when there is no room under it. With room on neither side the menu stands next to its
// button at the height of the window, so that the button stays free for the click that closes the menu. With no room
// next to it either (a phone) it takes the larger room, under or above the button, and scrolls there; only a room too
// small for a few lines makes it cover the button. A menu in a dialog is fixed in that dialog, which the browser draws
// in its top layer, so it is placed in the window all the same.
function place(m, anchor, alignRight) {
  const r = anchor.getBoundingClientRect(), mr = m.getBoundingClientRect(), gap = 6, edge = 8, fewLines = 130;
  let left = alignRight ? r.right - mr.width : r.left, top = r.bottom + gap;
  if (top + mr.height > innerHeight - edge) {
    const sides = [r.right + gap, r.left - gap - mr.width];
    const side = (alignRight ? sides.reverse() : sides).find(x => x >= edge && x + mr.width <= innerWidth - edge);
    const under = innerHeight - edge - top, above = r.top - gap - edge;
    if (above >= mr.height) top = r.top - gap - mr.height;
    else if (side !== undefined) { left = side; top = Math.max(edge, Math.min(r.top, innerHeight - edge - mr.height)); }
    else if (Math.max(under, above) >= fewLines) { m.style.maxHeight = Math.max(under, above) + 'px'; if (above > under) top = edge; }
    else top = Math.max(edge, r.top - mr.height - gap);
  }
  left = Math.max(edge, Math.min(left, innerWidth - mr.width - edge));
  m.style.left = left + 'px'; m.style.top = top + 'px';
}

// Whether the middle of the button of a menu can be seen: inside the window, not scrolled out of the box it is in, and
// not under something that stays in place, such as the heading at the top of a page of Settings. The menu itself does
// not count.
function seen(anchor, m) {
  const r = anchor.getBoundingClientRect(), x = r.left + r.width / 2, y = r.top + r.height / 2;
  if (!r.width || !r.height || x < 0 || y < 0 || x >= innerWidth || y >= innerHeight) return false;
  const was = m.style.pointerEvents; m.style.pointerEvents = 'none';
  try { const hit = document.elementFromPoint(x, y); return !!hit && anchor.contains(hit); } finally { m.style.pointerEvents = was; }
}

// Scrolls the menu so that a line is in sight, and nothing around the menu.
function inSight(m, b) {
  if (b.offsetTop < m.scrollTop) m.scrollTop = b.offsetTop;
  else if (b.offsetTop + b.offsetHeight > m.scrollTop + m.clientHeight) m.scrollTop = b.offsetTop + b.offsetHeight - m.clientHeight;
}

// opts: intro and note (text above and under the lines), alignRight, onOpen and onClose, pick (the lines with checked
// are the choices of a pick-one list) and focus: 'checked' (the default) opens the menu on its checked line, the current
// choice; 'first' opens it on its first line, scrolled to the top, whatever is switched on further down. returnTo: where
// a picked line and Esc give the focus back to, when that is not the button: a menu opened with a key on another element.
// back: what its Back line does (ui/plusmenu.js subMenu); Esc in a menu opened from a line of another menu then does it,
// and the menu it leads to opens on the line that opened this one. A second Esc there closes as before. from: the line
// picked (heldPick) when the menu opens after a wait, by when that line is no longer being picked.
export function openMenu(anchor, items, opts = {}) {
  if (menuEl && menuEl._anchor === anchor) { closeMenu(); return; }
  closeMenu();
  // Under a modal dialog the rest of the page is inert: a menu there would be seen, but could not be clicked or focused.
  const host = anchor.closest('dialog[open]');
  const m = el('div', 'menu'); m.setAttribute('role', 'menu'); m._anchor = anchor; m._returnTo = opts.returnTo || anchor;
  // A screen reader in a menu reads only its lines: the text above them (why a greyed-out pill does nothing, say) is
  // the description of the menu, which it says as the focus enters.
  if (opts.intro) {
    const n = el('div', 'menu-intro'); n.id = 'menuIntro'; n.textContent = opts.intro; m.appendChild(n); m.setAttribute('aria-describedby', n.id);
  }
  const lines = [], kept = [];
  items.forEach(it => {
    if (it.heading) { const h = el('div', 'menu-head'); h.textContent = it.heading; m.appendChild(h); return; }
    const b = lineOf(it, opts.pick), at = lines.length;
    b._label = it.label;
    b.addEventListener('click', () => {
      picked = m._returnTo;
      const now = picking = { anchor, at, label: it.label, top: m.scrollTop, path: m._path, back: !!it.back };
      try { if (!it.keep) closeMenu(); it.run(); } finally { if (picking === now) picking = null; }
    });
    lines.push(b); kept.push(it); m.appendChild(b);
  });
  if (opts.note) { const n = el('div', 'menu-note'); n.textContent = opts.note; m.appendChild(n); }
  (host || document.body).appendChild(m);
  place(m, anchor, opts.alignRight);
  menuEl = m;
  if (isButton(anchor)) { anchor.setAttribute('aria-haspopup', 'menu'); anchor.setAttribute('aria-expanded', 'true'); }
  const pk = picking || opts.from || null;
  const again = pk && pk.anchor === anchor && kept[pk.at] && kept[pk.at].label === pk.label ? pk : null;
  m._path = !pk ? [] : again ? pk.path : pk.back ? pk.path.slice(0, -1) : [...pk.path, pk.label];
  picking = null;
  if (again) { m.scrollTop = again.top; lines[again.at].focus({ preventScroll: true }); inSight(m, lines[again.at]); }
  else if (opts.focus === 'first') { if (lines[0]) lines[0].focus({ preventScroll: true }); m.scrollTop = 0; }
  else (lines.find((b, i) => kept[i].checked && !('on' in kept[i])) || lines[0])?.focus();
  // A soft edge at the bottom says that more lines are below.
  const cue = () => m.classList.toggle('can-scroll', m.scrollHeight - m.clientHeight - m.scrollTop > 1);
  m.addEventListener('scroll', cue, { passive: true }); cue();
  // Esc in the menu is taken by the menu: a dialog it is in hears that and stays open.
  m.addEventListener('keydown', e => { if (e.key === 'Escape') e.preventDefault(); });
  // The button of the menu as the page has it now. One that stands in for it (live) takes its place from then on: the
  // menu goes with it, a click on it closes the menu, and it says that its menu is open.
  const button = () => {
    const b = live(m._anchor);
    if (b && b !== m._anchor) { m._anchor = b; if (isButton(b)) b.setAttribute('aria-expanded', 'true'); }
    return b;
  };
  // A click elsewhere puts the focus where it was clicked.
  const onDown = e => { const b = button(); if (!m.contains(e.target) && !(b && b.contains(e.target))) shut(false); };
  const onKey = e => {
    if (e.key === 'Escape' && opts.back && m._path.length) {
      // Back one level, as the Back line goes, on the line that opened this menu there.
      if (host) e.preventDefault();
      const path = m._path;
      closeMenu(); opts.back();
      const to = menuEl && menuEl !== m ? menuEl : null;
      if (to) {
        to._path = path.slice(0, -1);
        const line = [...to.querySelectorAll(':scope > button')].find(b => b._label === path[path.length - 1]);
        if (line) { line.focus({ preventScroll: true }); inSight(to, line); }
      }
      return;
    }
    if (e.key === 'Escape') { if (host) e.preventDefault(); closeMenu(); const to = live(m._returnTo); if (to) to.focus(); }
    if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && lines.length) {
      e.preventDefault();
      const i = lines.indexOf(document.activeElement), down = e.key === 'ArrowDown';
      lines[i < 0 ? (down ? 0 : lines.length - 1) : (i + (down ? 1 : -1) + lines.length) % lines.length].focus();
    }
  };
  // The box the button is in may scroll while the menu is open (a page of Settings, the chat): the menu goes with its
  // button, so that its lines never lie over another row, and closes once the button is out of sight. The scroll of the
  // menu itself, and of a box the button is not in, leave it where it is. So does a scroll once the button is gone with
  // nothing in its place, while the menu has the focus: closing the menu would drop the focus to the top of the page.
  const follow = e => {
    if (menuEl !== m || m.contains(e.target)) return;
    const b = button();
    if (!b) { if (!m.contains(document.activeElement)) closeMenu(); return; }
    if (e.target !== document && !(e.target instanceof Node && e.target.contains(b))) return;
    if (!seen(b, m)) { closeMenu(); return; }
    const top = m.scrollTop; m.style.maxHeight = ''; place(m, b, opts.alignRight); m.scrollTop = top; cue();
  };
  document.addEventListener('pointerdown', onDown, true); document.addEventListener('keydown', onKey);
  document.addEventListener('scroll', follow, { capture: true, passive: true });
  if (host && !watched.has(host)) { watched.add(host); host.addEventListener('close', () => { if (menuEl && host.contains(menuEl)) closeMenu(); }); }
  opts.onOpen && opts.onOpen();
  menuCleanup = () => {
    document.removeEventListener('pointerdown', onDown, true); document.removeEventListener('keydown', onKey);
    document.removeEventListener('scroll', follow, true);
    opts.onClose && opts.onClose();
  };
}
