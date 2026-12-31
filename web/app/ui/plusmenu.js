// The + menu next to the message box, and the menus of its lines, which the pills above the box open too.
import { I } from '../core/icons.js';
import { $ } from '../core/dom.js';
import { menuEl, openMenu } from './menu.js';
import { nowOpen } from './navigation.js';

// The lines of the menu come from main.js, in groups: { heading, entries }, the heading left out when it is empty. A line
// is made by an entry of the feature it belongs to: a function that gets what is open now and gives one item of the menu,
// a list of them, or nothing when it has no place right now. A group without lines is left out with its heading. note, if
// there is one, gives the text under the menu, or nothing.
let groups = [], note = null;
export function setPlusMenu(list, noteOf) { groups = list; note = noteOf; }
export function openPlusMenu() {
  pill = null;
  const open = nowOpen(), items = [];
  for (const { heading, entries } of groups) {
    const lines = entries.flatMap(entry => entry(open) || []);
    if (lines.length) items.push(...(heading ? [{ heading }] : []), ...lines);
  }
  // It opens on its first line, at the top, whatever is switched on further down.
  openMenu($('attach'), items, { note: note ? note() : '', focus: 'first' });
}
// The lines the menu would show now, without its headings: each line with group, the heading it stands under ('' or ' '
// for none). The palette of Ctrl+K (ui/palette.js) finds and runs them.
export function plusLines() {
  const open = nowOpen(), out = [];
  for (const { heading, entries } of groups) for (const line of entries.flatMap(entry => entry(open) || [])) if (line && !line.heading) out.push({ ...line, group: heading });
  return out;
}

// A pill opens the menu of its line here next to itself (ui/modes.js). While that menu, and the menus it leads to, are
// open, pill is { find, why }: find gives the button of the pill as it is now (the pills are drawn again when something
// is switched), and why gives why the pill is greyed out now, which its menu says at the top, where touch screens can
// read it: a line of the menu, or a pull, may have taken the reason away. A menu that closes without another one opening
// at the pill forgets it, and so does a pill that is gone.
let pill = null;
export function openPillMenu(find, why, run) {
  const from = pill = { find, why };
  try { run(); } finally { if (pill === from && !(menuEl && menuEl._anchor === find())) pill = null; }
}

// The menu of one feature opens in the place of the + menu, or at its pill. Its first line leads back: to the + menu, or
// to the menu given as back when it is opened from a menu of its own. It opens on Back, unless it is a pick-one list
// (pick), which opens on the current choice, or its feature asks for another focus. Opened from a line of the menu before
// it, Esc goes back there as Back does (ui/menu.js); at its pill, Esc closes it, with the focus on the pill.
export function subMenu(items, opts = {}, back = openPlusMenu) {
  const from = pill, at = from && from.find(), again = from && !at ? running : null;
  if (!at) pill = null;
  // The reason of a greyed-out pill comes first; a menu that gives the same reason itself says it once.
  const reason = at ? from.why() : '', why = reason ? { intro: reason + (opts.intro && opts.intro !== reason ? ' ' + opts.intro : '') } : {};
  const onClose = () => {
    if (opts.onClose) opts.onClose();
    // A line that switches something closes the menu and opens it again at once; only a menu that stays closed forgets.
    if (at) queueMicrotask(() => { if (pill === from && !(menuEl && menuEl._anchor === from.find())) pill = null; });
  };
  let k = 0;
  const lines = [{ label: 'Back', icon: I.back, run: back, back: true }, ...items].map(it => it.heading ? it : runs(it, k++));
  openMenu(at || $('attach'), lines, { focus: opts.pick ? 'checked' : 'first', ...opts, ...why, onClose, ...(at ? {} : { back }) });
  // The line that turned its pill off keeps the focus in the menu drawn again at the + button, as it would at the pill.
  const b = again && menuEl && menuEl.querySelectorAll(':scope > button')[again.k];
  if (b && lines.filter(it => !it.heading)[again.k].label === again.label) b.focus();
}
// The line of such a menu that runs now, by its place among the lines and its label. When it switches its feature off,
// the pill is gone, so the menu is drawn again at the + button: there the line is known by these two.
let running = null;
function runs(it, k) {
  return { ...it, run: () => { const was = running; running = { k, label: it.label }; try { it.run(); } finally { running = was; } } };
}
