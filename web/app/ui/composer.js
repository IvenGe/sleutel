// The message box: its height, the send button, and the files waiting to be sent.
import { I } from '../core/icons.js';
import { $, el } from '../core/dom.js';
import { app } from '../core/app.js';
import { letGo } from '../core/stored.js';
import { boxChanged, follow, setRepaint } from './drafts.js';

// Every change of the box (typed, written by a feature, a file added or taken off) is kept as the draft of its chat.
export function autosize() { const t = $('input'); t.style.height = 'auto'; t.style.height = Math.min(t.scrollHeight, innerHeight * .4) + 'px'; syncSend(); boxChanged(); }
export function syncSend() {
  const b = $('send'), busy = !!app.streaming;
  b.innerHTML = busy ? I.stop : I.up;
  b.setAttribute('aria-label', busy ? 'Stop reply' : 'Send message'); b.title = busy ? 'Stop reply' : 'Send message';
  b.disabled = !busy && !$('input').value.trim() && !app.pendingFiles.length;
}
// The box follows what is open first (ui/drafts.js follow): a chat archived, deleted or put back, Private turned on or off.
export function renderChips() {
  const moved = follow();
  const box = $('chips'); box.textContent = '';
  app.pendingFiles.forEach((f, i) => {
    const c = el('div', 'chip');
    if (f.preview) { const img = el('img'); img.src = f.preview; img.alt = ''; c.appendChild(img); } else c.insertAdjacentHTML('beforeend', `<span class="chip-ico">${I.doc}</span>`);
    const s = el('span'); s.textContent = f.name || 'Pasted image'; c.appendChild(s);
    const x = el('button', '', I.x); x.setAttribute('aria-label', `Remove ${f.name || 'attachment'}`);
    x.addEventListener('click', () => { const [off] = app.pendingFiles.splice(i, 1); if (off) letGo(off.block); renderChips(); syncSend(); });
    c.appendChild(x); box.appendChild(c);
  });
  if (moved) autosize(); else boxChanged();
}
// A draft that comes from elsewhere (another tab) is drawn and sized as the box is.
setRepaint(() => { renderChips(); autosize(); });
