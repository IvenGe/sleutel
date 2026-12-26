// Opening a dialog over the page, and giving the focus back to what opened it once it closes: the opener when it is
// still on the page, or the control that took its place, otherwise the message box on a computer (on a phone nothing,
// so that its keyboard stays down).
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
// What opened each dialog, and where it stood (placeOf). A dialog has one listener for its close: the browser sends the
// close event a moment after the dialog closed, so a dialog that opens again in that moment (a door right after
// Settings closed) gets the event of the close before it, which must not move the focus.
const openers = new WeakMap();
// In that moment the person can be on their way: the browser gave the focus back as the dialog closed, and a key or a
// click took it on (Esc, then Tab at once, or the menu of a row opened again) before the close event came. closing: the
// dialogs that closed and whose close event has not come yet; wentOn: those of them after whose close the focus went
// to a control outside them. The browser's own giving back comes before the observer hears of the close, so it does
// not count; nor does a focus that a page gives in the same moment as the close (closeTo, a door of the palette).
const closing = new Set(), wentOn = new WeakSet();
new MutationObserver(records => {
  for (const { target: d } of records) {
    if (!openers.has(d)) continue;
    if (d.open || !d.isConnected) { closing.delete(d); wentOn.delete(d); } else closing.add(d);
  }
}).observe(document.body, { subtree: true, attributes: true, attributeFilter: ['open'] });
document.addEventListener('focusin', e => { for (const d of closing) if (!d.contains(e.target)) wentOn.add(d); }, true);
export function showModal(dialog, opener = openerNow()) {
  if (dialog.open) return;
  if (!openers.has(dialog)) dialog.addEventListener('close', () => giveFocusBack(dialog));
  // In that moment the focus can still be on a field of the dialog that closed: what opened it before stays its opener.
  if (!openers.has(dialog) || !(opener && dialog.contains(opener))) openers.set(dialog, { opener, place: placeOf(opener) });
  dialog.showModal();
}
// Closes a dialog through a door that leads elsewhere (a chat opened from Settings): once it has closed, the focus goes
// there (to), not back to what opened the dialog.
export function closeTo(dialog, to) {
  if (openers.has(dialog)) openers.set(dialog, { opener: to, place: placeOf(to) });
  dialog.close();
}
// The page under the dialog can draw its controls anew while the dialog is open (Settings does, after a sync, and after
// a change on its page), and then its opener is gone. So where the opener stands is noted when the dialog opens: its
// id, which the control drawn in its place has as well; else the row it is in (data-key) in the box with an id around
// that row, and its name, which the row drawn anew has again; and the control the page names for when that row is gone
// too (data-home, on the opener or around it), such as Refresh of Running now for a sandbox that has stopped.
const nameOf = n => n.getAttribute('aria-label') || n.textContent.trim();
function placeOf(n) {
  if (!(n instanceof Element) || !n.isConnected || n === document.body) return null;
  const row = n.closest('[data-key]'), box = row && row.parentElement ? row.parentElement.closest('[id]') : null, home = n.closest('[data-home]');
  return { id: n.id, box: box ? box.id : '', key: row && box ? row.dataset.key : null, self: row === n, tag: n.tagName,
    name: row && row !== n ? nameOf(n) : '', home: home ? home.dataset.home : '' };
}
// The control that took the place of an opener that is gone, when there is one in sight.
function standIn(p) {
  if (!p) return null;
  const byId = p.id ? $(p.id) : null;
  if (usable(byId)) return byId;
  const box = p.key == null ? null : $(p.box), row = box && [...box.querySelectorAll('[data-key]')].find(r => r.dataset.key === p.key);
  const twin = !row ? null : p.self ? row : [...row.querySelectorAll(p.tag)].find(n => nameOf(n) === p.name);
  if (usable(twin)) return twin;
  const home = p.home ? $(p.home) : null;
  return usable(home) ? home : null;
}
function giveFocusBack(dialog) {
  const went = wentOn.has(dialog); closing.delete(dialog); wentOn.delete(dialog);
  if (dialog.open) return;                    // the event of an earlier close, come after the dialog opened again
  // The focus went on to a control in sight after the dialog closed: the person is on their way, and it stays there.
  if (went && usable(document.activeElement) && !dialog.contains(document.activeElement)) return;
  const { opener, place } = openers.get(dialog) || {};
  const again = opener && !opener.isConnected ? standIn(place) : null;
  if (usable(opener)) opener.focus();
  else if (again) again.focus();
  // The focus already left the dialog for a control in sight (a key pressed in the moment before the close event, which
  // closed what the dialog stood on as well): it stays there, and does not pass through the message box on its way.
  else if (usable(document.activeElement) && !dialog.contains(document.activeElement)) { /* stays */ }
  else if (!isSmall()) $('input').focus();
  // Opened from the sidebar that has closed since: the button that shows it again, which is in sight and is the way
  // back to that opener, and brings up no keyboard.
  else if (opener && opener.closest('.side') && usable($('openSide'))) $('openSide').focus();
}
