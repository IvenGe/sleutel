// The pills above the message box that show what is switched on. A pill opens the menu of its line in the + menu, and
// its cross turns it off.
import { I } from '../core/icons.js';
import { $, el } from '../core/dom.js';
import { nowOpen } from './navigation.js';
import { openPillMenu } from './plusmenu.js';

// Which pills there are is not known here. main.js hands over pairs [maker, entry], in the order of the pills. A maker
// gets what is open now and gives nothing, one pill or a list of them. A pill is { text, off, title, remove }, and may
// have an icon and a removeLabel: off greys it out, title shows when the pointer is on it, remove is what its cross does
// and removeLabel names that cross ('Turn off <text>' when there is none). entry is the + menu line of the same feature:
// the pill opens that line's menu and shows its icon. A pill paired with null opens nothing; its text stays plain text.
let pairs = [];
export function setPills(list) { pairs = list; }

const sized = (svg, s) => svg.replace(/width="\d+" height="\d+"/, `width="${s}" height="${s}"`);
// The pills on the screen, by key. Drawing them again keeps the element of a pill that stays, so that a menu opened
// from it stays next to it, with the focus on the line that was used, and a pill with the focus keeps it.
let shown = new Map();
function drawPill(key, p, line) {
  let r = shown.get(key);
  if (!r || r.opens !== !!line) {
    r = { opens: !!line, w: el('span'), t: el(line ? 'button' : 'span', 'pill-text'), x: el('button', 'pill-x', sized(I.x, 12)) };
    const me = r;
    r.x.type = 'button'; r.x.addEventListener('click', () => me.p.remove());
    if (line) {
      r.t.type = 'button'; r.t.setAttribute('aria-haspopup', 'menu');
      r.t.addEventListener('click', () => openPillMenu(() => (shown.get(key) === me && me.w.isConnected ? me.t : null), me.p.off ? me.p.title || '' : '', me.line.run));
    }
    r.w.append(r.t, r.x);
  }
  r.p = p; r.line = line;
  r.w.className = 'pill' + (p.off ? ' is-off' : '');
  if (p.title) r.w.title = p.title; else r.w.removeAttribute('title');
  const icon = p.icon || (line && line.icon);
  r.t.innerHTML = icon ? sized(icon, 14) : ''; r.t.append(p.text);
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
    // A feature with one pill keeps its key when its text changes ('3 agents', '4 agents'); one of a list is known by its text.
    for (const p of [].concat(made)) { let key = Array.isArray(made) ? `${i}:${p.text}` : String(i); while (next.has(key)) key += '+'; next.set(key, drawPill(key, p, line)); }
  });
  shown = next;
  // Only what changed is moved: an element taken out of the page and put back would lose the focus.
  const want = [...next.values()].map(r => r.w);
  for (const n of [...box.children]) if (!want.includes(n)) n.remove();
  want.forEach((w, k) => { if (box.children[k] !== w) box.insertBefore(w, box.children[k] || null); });
}
