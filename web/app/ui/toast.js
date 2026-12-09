// A short message at the edge of the screen (the toast), and the question asked before a step that cannot be undone.
import { $, el, isSmall } from '../core/dom.js';
import { I } from '../core/icons.js';
import { S } from '../core/settings.js';
import { showModal } from './dialog.js';

// The modal dialogs that are open, in the order they opened: the last one is on top. Such a dialog makes the rest of the
// page inert and draws over all of it, so the toast stands inside the top one, where it is seen and still read out
// (it keeps role=status). With no dialog open it stands in the body.
const T = $('toast'), opened = [...document.querySelectorAll('dialog[open]')];
const isModal = d => { try { return d.matches(':modal'); } catch { return true; } };
const topDialog = () => { for (let i = opened.length - 1; i >= 0; i--) if (opened[i].isConnected && opened[i].open && isModal(opened[i])) return opened[i]; return null; };
function place() {
  const home = topDialog() || document.body;
  if (T && T.parentNode !== home) home.appendChild(T);
}
// A dialog that opens or closes moves the toast before the page is drawn again: a toast shown just before Settings
// closes stays in sight, one that is showing when a dialog opens is not left under it, and the next one is read out
// from where it already stands. A dialog taken out of the page while the toast is in it gives the toast back.
new MutationObserver(records => {
  for (const r of records) {
    const d = r.target; if (d.tagName !== 'DIALOG') continue;
    const at = opened.indexOf(d); if (at >= 0) opened.splice(at, 1);
    if (d.open) opened.push(d);
  }
  place();
}).observe(document.body, { subtree: true, attributes: true, attributeFilter: ['open'] });
new MutationObserver(place).observe(document.body, { childList: true });

// On a computer the toast stands at the bottom centre, just above what stands there: the message box, which grows with
// its pills and lines (so this is measured each time a toast shows), or the foot of an open dialog that reaches down to
// there. Below a dialog that leaves room for it, and on the start screen, where the message box stands in the middle,
// it keeps to the bottom. On a phone it stands at the top (CSS), where it covers neither the message box nor the buttons
// of a dialog.
function bottomFor(t) {
  const d = topDialog(), low = 26;
  if (d) {
    const foot = d.querySelector('.dlg-foot'), room = innerHeight - d.getBoundingClientRect().bottom;
    if (!foot || room >= t.offsetHeight + low + 8) return low;
    const f = foot.getBoundingClientRect();
    return f.height ? Math.max(low, Math.round(innerHeight - f.top + 12)) : low;
  }
  const box = $('composer'), main = $('main');
  if (!box || (main && main.classList.contains('is-home'))) return low;
  const r = box.getBoundingClientRect();
  return r.height ? Math.max(low, Math.round(innerHeight - r.top + 12)) : low;
}
let toastT = 0, focusBefore = null;
// One toast at a time: a new one takes the place of the one showing. It goes away by itself after 3.2 s, or 4.5 s for a
// longer text; with Popups 'Stay until closed' (Settings › Appearance) it stays until it is closed or replaced.
export function toast(msg) {
  const t = T, text = String(msg), stay = !!(S.look && S.look.popups === 'stay');
  if (!t) return;
  place();
  clearTimeout(toastT);
  if (!t.contains(document.activeElement)) focusBefore = document.activeElement;
  if (stay) {
    const words = el('span', 'toast-text'), x = el('button', 'icon-btn toast-x', I.x);
    words.textContent = text; x.type = 'button'; x.setAttribute('aria-label', 'Close message'); x.title = 'Close message';
    x.addEventListener('click', closeToast);
    t.replaceChildren(words, x);
  } else t.textContent = text;
  t.classList.toggle('is-stay', stay);
  if (!isSmall()) t.style.setProperty('--toast-bottom', bottomFor(t) + 'px');
  t.classList.add('is-on');
  if (!stay) toastT = setTimeout(() => t.classList.remove('is-on'), text.length > 60 ? 4500 : 3200);
}
// Closed with its button: the focus goes back to where it was when the toast came, else to the message box on a computer.
function closeToast() {
  const t = T, had = t.contains(document.activeElement);
  clearTimeout(toastT); t.classList.remove('is-on');
  if (!had) return;
  const back = focusBefore;
  if (back && back !== document.body && back.isConnected && back.getClientRects().length && !back.closest('[inert], dialog:not([open])')) back.focus();
  else if (!isSmall() && !topDialog()) $('input').focus();
}

// The first verb of a step that cannot be undone, which makes its button red: Delete, Remove, Forget, Reset, Sign out,
// Stop, Clear, Turn … off, Discard.
const DANGER = /^(delete|remove|forget|reset|sign out|stop|clear|discard)\b|^turn\b.*\boff\b/i;
let asking = null;                           // the question on screen: what ends it at once, as Cancel
// The browser sends the close event of a dialog a moment after the dialog closed. A question that is answered sends
// that event itself, at once, so that ui/dialog.js gives the focus back to what asked before the answer is given (and
// the caller can move the focus on from there); the browser's own event, which comes after the answer, is left out, or
// it would take the focus back from where the caller put it.
let echoes = 0;
addEventListener('close', e => { if (e.isTrusted && echoes > 0 && e.target.id === 'confirm') { echoes--; e.stopImmediatePropagation(); } }, true);
// Asks before a step: title, a line of text and the button that does it (action). Gives true (that button), false
// (Cancel or Esc) or 'alt' (a second way, given as alt), the moment it is chosen. danger: a red button, which the first
// verb of action decides when it is not given; cancel: another name for Cancel. The focus starts on Cancel, so that
// Enter by accident does nothing.
export function confirmDialog(title, text, action, { danger, alt, cancel } = {}) {
  if (asking) asking();
  const d = $('confirm'), yes = $('cfYes'), no = $('cfNo'), other = $('cfAlt');
  return new Promise(resolve => {
    const red = danger ?? DANGER.test(String(action ?? '').trim()), was = no.textContent;
    let answer = false, over = false;
    $('cfTitle').textContent = title; $('cfText').textContent = text; yes.textContent = action;
    yes.classList.toggle('btn-danger-solid', !!red); yes.classList.toggle('btn-primary', !red);
    if (other) { other.textContent = alt || ''; other.hidden = !alt; }
    if (cancel) no.textContent = cancel;
    const choose = v => {
      if (over) return; over = true; answer = v;
      if (!d.open) return end();
      d.close(); echoes++; d.dispatchEvent(new Event('close'));      // ui/dialog.js gives the focus back, then onClose answers
    };
    const onKey = e => { if (e.key === 'Escape' && !e.isComposing) { e.preventDefault(); choose(false); } };
    // A close from elsewhere (code that closes every dialog) answers Cancel. The close of an earlier question can arrive
    // after this one opened: only a close that leaves the dialog shut counts.
    const onClose = () => { if (!d.open) end(); };
    const end = () => {
      if (asking === stop) asking = null;
      yes.onclick = no.onclick = d.oncancel = null; d.removeEventListener('keydown', onKey); d.removeEventListener('close', onClose);
      if (other) { other.onclick = null; other.hidden = true; }
      if (cancel) no.textContent = was;
      resolve(answer);
    };
    // A question asked while another is open: the first one ends as Cancel, and its dialog is used for the new one.
    const stop = () => { over = true; answer = false; end(); if (d.open) d.close(); };
    yes.onclick = () => choose(true); no.onclick = () => choose(false);
    if (other) other.onclick = () => choose('alt');
    d.oncancel = e => { e.preventDefault(); choose(false); };
    d.addEventListener('keydown', onKey);
    asking = stop;
    showModal(d);
    d.addEventListener('close', onClose);
    no.focus();
  });
}
