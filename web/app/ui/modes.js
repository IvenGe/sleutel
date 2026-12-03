// The pills above the message box that show what is switched on.
import { I } from '../core/icons.js';
import { $, el } from '../core/dom.js';
import { nowOpen } from './navigation.js';

// Which pills there are is not known here. A feature that can be switched on has a pill maker: it gets what is open now
// and gives nothing, one pill or a list of them. A pill is { text, off, title, remove }: off greys it out, title shows
// when the pointer is on it, and remove is what its cross does. main.js hands the makers over, in the order of the pills.
let makers = [];
export function setPills(list) { makers = list; }
function pill(p) {
  const w = el('span', 'pill' + (p.off ? ' is-off' : '')); const t = el('span', 'pill-text'); t.textContent = p.text; w.appendChild(t); if (p.title) w.title = p.title;
  const x = el('button', '', I.x.replace('width="16" height="16"', 'width="12" height="12"')); x.setAttribute('aria-label', `Turn off ${p.text}`); x.addEventListener('click', () => p.remove()); w.appendChild(x);
  return w;
}
export function renderModes() {
  const box = $('modes'); if (!box) return; box.textContent = '';
  const open = nowOpen();
  for (const make of makers) for (const p of [].concat(make(open) || [])) box.appendChild(pill(p));
}
