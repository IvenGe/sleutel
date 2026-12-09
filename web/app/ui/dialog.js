// Opening a dialog over the page, and giving the focus back to what opened it once it closes: the opener when it is
// still on the page, or the control with its id that took its place, otherwise the message box on a computer (on a
// phone nothing, so that its keyboard stays down).
import { $, isSmall } from '../core/dom.js';
import { lastAnchor } from './menu.js';

// A button in the closed sidebar is still on the page, but out of sight: a phone closes the sidebar when Settings opens.
const usable = n => !!n && n !== document.body && n.isConnected && n.getClientRects().length > 0 && !n.closest('[inert], dialog:not([open]), .side-closed .side');
// A line of a menu that is picked goes with its menu before its work opens a dialog, and where the focus is then
// depends on the browser (one that does not focus a clicked button leaves it nowhere). So a dialog that a line opens,
// while its click is handled or right after, gets the button of that menu as its opener (lastAnchor).
let byLine = false;
document.addEventListener('click', e => {
  if (!(e.target instanceof Element) || !e.target.closest('.menu [role^="menuitem"]')) return;
  byLine = true;
  setTimeout(() => { byLine = false; });
}, true);
// What opens a dialog right now: the button of the menu whose line was just picked, or else what has the focus.
export function openerNow() {
  const a = byLine ? lastAnchor() : null;
  return usable(a) ? a : document.activeElement;
}
// What opened each dialog. A dialog has one listener for its close: the browser sends the close event a moment after
// the dialog closed, so a dialog that opens again in that moment (a door right after Settings closed) gets the event
// of the close before it, which must not move the focus.
const openers = new WeakMap();
export function showModal(dialog, opener = openerNow()) {
  if (dialog.open) return;
  if (!openers.has(dialog)) dialog.addEventListener('close', () => giveFocusBack(dialog));
  // In that moment the focus can still be on a field of the dialog that closed: what opened it before stays its opener.
  if (!openers.has(dialog) || !(opener && dialog.contains(opener))) openers.set(dialog, opener);
  dialog.showModal();
}
function giveFocusBack(dialog) {
  if (dialog.open) return;                    // the event of an earlier close, come after the dialog opened again
  const opener = openers.get(dialog);
  // The page under the dialog can draw its controls anew while the dialog is open (Settings does, after a sync, and
  // after a change on its page): an opener that is gone is found again by its id, which the new control has as well.
  const again = opener && !opener.isConnected && opener.id ? $(opener.id) : null;
  if (usable(opener)) opener.focus();
  else if (usable(again)) again.focus();
  else if (!isSmall()) $('input').focus();
  // Opened from the sidebar that has closed since: the button that shows it again, which is in sight and is the way
  // back to that opener, and brings up no keyboard.
  else if (opener && opener.closest('.side') && usable($('openSide'))) $('openSide').focus();
}
