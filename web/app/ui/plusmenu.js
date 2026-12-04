// The + menu next to the message box.
import { I } from '../core/icons.js';
import { $ } from '../core/dom.js';
import { openMenu } from './menu.js';
import { nowOpen } from './navigation.js';

// The lines of the menu come from main.js, in groups: { heading, entries }, the heading left out when it is empty. A line
// is made by an entry of the feature it belongs to: a function that gets what is open now and gives one item of the menu,
// a list of them, or nothing when it has no place right now. A group without lines is left out with its heading. note, if
// there is one, gives the text under the menu, or nothing.
let groups = [], note = null;
export function setPlusMenu(list, noteOf) { groups = list; note = noteOf; }
export function openPlusMenu() {
  const open = nowOpen(), items = [];
  for (const { heading, entries } of groups) {
    const lines = entries.flatMap(entry => entry(open) || []);
    if (lines.length) items.push(...(heading ? [{ heading }] : []), ...lines);
  }
  openMenu($('attach'), items, { note: note ? note() : '' });
}
// The menu of one feature opens in the place of the + menu. Its first line leads back: to the + menu, or to the menu
// given as back when it is opened from a menu of its own.
export function subMenu(items, opts, back = openPlusMenu) { openMenu($('attach'), [{ label: 'Back', icon: I.back, run: back }, ...items], opts); }
