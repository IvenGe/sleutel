// A short message at the bottom of the screen, and the "are you sure" dialog.
import { $ } from '../core/dom.js';

let toastT;
export function toast(msg) { const t = $('toast'); t.textContent = msg; t.classList.add('is-on'); clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove('is-on'), 3200); }
export function confirmDialog(title, text, action) {
  return new Promise(resolve => {
    const d = $('confirm'); $('cfTitle').textContent = title; $('cfText').textContent = text; $('cfYes').textContent = action;
    const done = v => { d.close(); $('cfYes').onclick = $('cfNo').onclick = d.oncancel = null; resolve(v); };
    $('cfYes').onclick = () => done(true); $('cfNo').onclick = () => done(false); d.oncancel = e => { e.preventDefault(); done(false); };
    d.showModal(); $('cfNo').focus();
  });
}
