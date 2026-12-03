// The + menu next to the message box.
import { I } from '../core/icons.js';
import { $ } from '../core/dom.js';
import { openMenu } from './menu.js';
import { nowOpen } from './navigation.js';

// The lines of the menu come from main.js, in four groups: top (without a heading), tools, web, and end (under a blank
// heading). A line is made by an entry of the feature it belongs to: a function that gets what is open now and gives one
// item of the menu, a list of them, or nothing when it has no place right now. note, if there is one, gives the text
// under the menu, or nothing.
const GROUPS = [['top', ''], ['tools', 'Tools'], ['web', 'Web'], ['end', ' ']];
let menu = {};
export function setPlusMenu(groups) { menu = groups; }
export function openPlusMenu() {
  const open = nowOpen(), items = [];
  for (const [group, heading] of GROUPS) {
    const lines = (menu[group] || []).flatMap(entry => entry(open) || []);
    if (lines.length) items.push(...(heading ? [{ heading }] : []), ...lines);
  }
  openMenu($('attach'), items, { note: menu.note ? menu.note() : '' });
}
// The menu of one feature opens in the place of the + menu. Its first line leads back.
export function subMenu(items, opts) { openMenu($('attach'), [{ label: 'Back', icon: I.back, run: openPlusMenu }, ...items], opts); }
