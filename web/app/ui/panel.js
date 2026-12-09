// A side panel with a title and a body, for the features that need room. Once it closes, the focus goes back to what
// opened it (ui/dialog.js): the button, or the button of the menu whose line opened it.
import { $, el } from '../core/dom.js';
import { openerNow, showModal } from './dialog.js';

// fill draws the body; a feature that draws it again (a log that comes in) calls this again, and the panel stays open.
export function openPanel(title, fill, opener = openerNow()) {
  const d = $('panel'); $('pnTitle').textContent = title; const b = $('pnBody'); b.textContent = ''; fill(b);
  if (!d.open) showModal(d, opener);
}
export const pbtn = (label, fn, cls = 'btn') => { const b = el('button', cls); b.type = 'button'; b.textContent = label; b.addEventListener('click', fn); return b; };
