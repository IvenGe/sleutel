// The pills above the message box that show what is switched on. A pill opens the menu of its line in the + menu, and
// its cross turns it off.
import { I } from '../core/icons.js';
import { $, el } from '../core/dom.js';
import { nowOpen } from './navigation.js';
import { openPillMenu } from './plusmenu.js';
import { toast } from './toast.js';

// Which pills there are is not known here. main.js hands over pairs [maker, entry], in the order of the pills. A maker
// gets what is open now and gives nothing, one pill or a list of them. A pill is { text, off, title, remove }, and may
// have an icon, a removeLabel, a key and bad: off greys it out, bad gives it the colour of an error (a paired device
// whose key two programs answer with), title shows when the pointer is on it, remove is what its cross
// does and removeLabel names that cross ('Turn off <text>' when there is none); key tells a pill of a list from the
// others when its text can change (a computer, sandbox/menu.js). entry is the + menu line of the same feature:
// the pill opens that line's menu and shows its icon. A pill paired with null opens nothing; its text stays plain text.
let pairs = [];
export function setPills(list) { pairs = list; }

const sized = (svg, s) => svg.replace(/width="\d+" height="\d+"/, `width="${s}" height="${s}"`);
// The pills on the screen, by key. Drawing them again keeps the element of a pill that stays, so that a menu opened
// from it stays next to it, with the focus on the line that was used, and a pill with the focus keeps it.
let shown = new Map();
// The text of a pill, by what it does: 'menu' opens the menu of its line; 'why' is the text of a greyed pill without a
// menu, which says why it is greyed when it is pressed, as a touch screen shows no tooltip; 'plain' does nothing.
function textOf(kind, r) {
  if (kind === 'plain') return el('span', 'pill-text');
  const t = el('button', 'pill-text'); t.type = 'button';
  if (kind === 'menu') {
    t.setAttribute('aria-haspopup', 'menu');
    const find = () => (shown.get(r.key) === r && r.w.isConnected ? r.t : null), why = () => (r.p.off ? r.p.title || '' : '');
    t.addEventListener('click', () => openPillMenu(find, why, r.line.run));
  } else t.addEventListener('click', () => toast(r.p.title));
  return t;
}
function drawPill(key, p, line) {
  let r = shown.get(key);
  if (!r) {
    r = { key, w: el('span'), x: el('button', 'pill-x', sized(I.x, 12)) };
    const me = r;
    r.x.type = 'button'; r.x.addEventListener('click', () => me.p.remove());
    r.w.append(r.x);
  }
  r.p = p; r.line = line;
  const kind = line ? 'menu' : p.off && p.title ? 'why' : 'plain';
  if (r.kind !== kind) { const t = textOf(kind, r); if (r.t) r.t.replaceWith(t); else r.w.prepend(t); r.t = t; r.kind = kind; }
  r.w.className = 'pill' + (p.off ? ' is-off' : '') + (p.bad ? ' is-bad' : '');
  // The title shows on the whole pill; on its text it is also what a screen reader says after the name, such as why a
  // greyed-out pill does nothing, which a title on the pill around it is not.
  for (const n of [r.w, r.t]) { if (p.title) n.title = p.title; else n.removeAttribute('title'); }
  // The text in a box of its own, which a long one (the name of a computer) can be cut short in, with an ellipsis.
  const icon = p.icon || (line && line.icon), name = el('span', 'pill-name'); name.textContent = p.text;
  r.t.innerHTML = icon ? sized(icon, 14) : ''; r.t.append(name);
  r.x.setAttribute('aria-label', p.removeLabel || `Turn off ${p.text}`);
  return r;
}
export function renderModes() {
  const box = $('modes'); if (!box) return;
  box.setAttribute('role', 'group'); box.setAttribute('aria-label', 'Switched on');
  const open = nowOpen(), next = new Map();
  pairs.forEach(([make, entry], i) => {
    const made = make(open);
    if (!made) return;
    const line = entry ? [].concat(entry(open) || []).find(l => l && l.run) || null : null;
    // A feature with one pill keeps its key when its text changes ('3 agents', '4 agents'); one of a list is known by its
    // own key, else by its text.
    for (const p of [].concat(made)) { let key = Array.isArray(made) ? `${i}:${p.key ?? p.text}` : String(i); while (next.has(key)) key += '+'; next.set(key, drawPill(key, p, line)); }
  });
  shown = next;
  // Only what changed is moved: an element taken out of the page and put back would lose the focus.
  const want = [...next.values()].map(r => r.w), old = [...box.children];
  const lost = old.find(n => !want.includes(n) && n.contains(document.activeElement));
  if (lost) handOn(lost, old, want);
  for (const n of old) if (!want.includes(n)) n.remove();
  want.forEach((w, k) => { if (box.children[k] !== w) box.insertBefore(w, box.children[k] || null); });
}
// A pill that goes while it has the focus (its cross was pressed, or its menu turned it off) hands the focus on before it
// goes, to the same part of the pill after it, or else of the one before it; left alone, the focus would fall to the top
// of the page. With no pill left, the keyboard goes on in the message box; after a click or a tap the focus is let go
// instead, so that a phone does not open its keyboard.
function handOn(lost, old, want) {
  const a = document.activeElement, part = a.classList.contains('pill-x') ? 'button.pill-x' : 'button.pill-text', i = old.indexOf(lost);
  const to = old.slice(i + 1).find(n => want.includes(n)) || old.slice(0, i).reverse().find(n => want.includes(n));
  const target = to ? to.querySelector(part) || to.querySelector('button') : a.matches(':focus-visible') ? $('input') : null;
  if (target) target.focus({ preventScroll: true });
}
