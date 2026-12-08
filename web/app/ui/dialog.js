// Opening a dialog over the page, and giving the focus back to what opened it once it closes: the opener when it is
// still on the page, otherwise the message box on a computer (on a phone nothing, so that its keyboard stays down).
import { $, isSmall } from '../core/dom.js';

const usable = n => !!n && n !== document.body && n.isConnected && n.getClientRects().length > 0 && !n.closest('[inert], dialog:not([open])');
export function showModal(dialog, opener = document.activeElement) {
  if (dialog.open) return;
  dialog.showModal();
  dialog.addEventListener('close', () => {
    if (usable(opener)) opener.focus();
    else if (!isSmall()) $('input').focus();
  }, { once: true });
}
