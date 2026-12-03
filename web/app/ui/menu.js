// The popover menu: a list of choices next to the button that opened it.
import { I } from '../core/icons.js';
import { el } from '../core/dom.js';

export let menuEl = null, menuCleanup = null;
export function closeMenu() { if (menuEl) { menuEl.remove(); menuEl = null; menuCleanup && menuCleanup(); menuCleanup = null; } }
export function openMenu(anchor, items, opts = {}) {
  if (menuEl && menuEl._anchor === anchor) { closeMenu(); return; }
  closeMenu();
  const m = el('div', 'menu'); m.setAttribute('role', 'menu'); m._anchor = anchor;
  if (opts.intro) { const n = el('div', 'menu-intro'); n.textContent = opts.intro; m.appendChild(n); }
  items.forEach(it => {
    if (it.heading) { const h = el('div', 'menu-head'); h.textContent = it.heading; m.appendChild(h); return; }
    const b = el('button'); b.type = 'button'; b.setAttribute('role', 'menuitem');
    if (it.danger) b.classList.add('is-danger');
    if (it.icon) b.insertAdjacentHTML('beforeend', it.icon);
    const label = el('span'); label.textContent = it.label;
    if (it.sub) { const s = el('span', 'menu-sub'); s.textContent = it.sub; label.appendChild(s); }
    b.appendChild(label);
    if (it.badge) { const g = el('span', 'badge' + (it.warnBadge ? ' warn' : '')); g.textContent = it.badge; label.appendChild(g); }
    if (it.kbd) { const k = el('span', 'right'); k.textContent = it.kbd; k.style.fontSize = '12px'; b.appendChild(k); }
    if (it.right) { const r = el('span', 'right'); r.textContent = it.right; r.insertAdjacentHTML('beforeend', I.chev); b.appendChild(r); }
    if (it.checked) b.insertAdjacentHTML('beforeend', `<span class="check">${I.check}</span>`);
    b.addEventListener('click', () => { if (!it.keep) closeMenu(); it.run(); });
    m.appendChild(b);
  });
  if (opts.note) { const n = el('div', 'menu-note'); n.textContent = opts.note; m.appendChild(n); }
  document.body.appendChild(m);
  const r = anchor.getBoundingClientRect(), mr = m.getBoundingClientRect();
  let left = opts.alignRight ? r.right - mr.width : r.left;
  left = Math.max(8, Math.min(left, innerWidth - mr.width - 8));
  let top = r.bottom + 6;
  if (top + mr.height > innerHeight - 8) top = Math.max(8, r.top - mr.height - 6);
  m.style.left = left + 'px'; m.style.top = top + 'px';
  menuEl = m;
  const focusables = [...m.querySelectorAll('button')];
  (focusables.find(b => b.querySelector('.check')) || focusables[0])?.focus();
  const onDown = e => { if (!m.contains(e.target) && !anchor.contains(e.target)) closeMenu(); };
  const onKey = e => {
    if (e.key === 'Escape') { closeMenu(); anchor.focus(); }
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault(); const i = focusables.indexOf(document.activeElement);
      focusables[(i + (e.key === 'ArrowDown' ? 1 : -1) + focusables.length) % focusables.length].focus();
    }
  };
  document.addEventListener('pointerdown', onDown, true); document.addEventListener('keydown', onKey);
  opts.onOpen && opts.onOpen();
  menuCleanup = () => { document.removeEventListener('pointerdown', onDown, true); document.removeEventListener('keydown', onKey); opts.onClose && opts.onClose(); };
}
