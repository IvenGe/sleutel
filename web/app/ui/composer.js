// The message box: its height, the send button, and the files waiting to be sent or still being read.
import { I } from '../core/icons.js';
import { $, el } from '../core/dom.js';
import { app } from '../core/app.js';
import { letGo } from '../core/stored.js';
import { boxChanged, follow, setRepaint } from './drafts.js';

// Every change of the box (typed, written by a feature, a file added or taken off) is kept as the draft of its chat.
export function autosize() { const t = $('input'); t.style.height = 'auto'; t.style.height = Math.min(t.scrollHeight, innerHeight * .4) + 'px'; syncSend(); boxChanged(); }
// Whether a file of this box is still being read (ui/attachments.js addFiles): Send and Enter wait for it, so that the
// message never goes without it. Nothing is sent by itself once it is there.
export const readingHere = () => app.reading.some(e => e.list === app.pendingFiles && !e.gone);
export function syncSend() {
  const b = $('send'), busy = !!app.streaming, reading = !busy && readingHere();
  b.innerHTML = busy ? I.stop : I.up;
  b.setAttribute('aria-label', busy ? 'Stop reply' : 'Send message'); b.title = busy ? 'Stop reply' : reading ? 'The files are still being read' : 'Send message';
  b.disabled = !busy && (reading || (!$('input').value.trim() && !app.pendingFiles.length));
}
// The box follows what is open first (ui/drafts.js follow): a chat archived, deleted or put back, Private turned on or off.
export function renderChips() {
  const moved = follow();
  const box = $('chips'), had = box.contains(document.activeElement) ? document.activeElement.getAttribute('aria-label') : null;
  box.textContent = '';
  app.pendingFiles.forEach((f, i) => {
    const c = el('div', 'chip');
    if (f.preview) { const img = el('img'); img.src = f.preview; img.alt = ''; c.appendChild(img); } else c.insertAdjacentHTML('beforeend', `<span class="chip-ico">${I.doc}</span>`);
    const s = el('span'); s.textContent = f.name || 'Pasted image'; c.appendChild(s);
    const x = el('button', '', I.x); x.setAttribute('aria-label', `Remove ${f.name || 'attachment'}`);
    x.addEventListener('click', () => { const [off] = app.pendingFiles.splice(i, 1); if (off) letGo(off.block); renderChips(); syncSend(); });
    c.appendChild(x); box.appendChild(c);
  });
  // A file still being read: a chip of its own after the files that are there, not a .chip (that is a file that is read).
  // Remove takes it off at once; what is read of it then is let go (ui/attachments.js addFiles).
  for (const e of app.reading) {
    if (e.list !== app.pendingFiles || e.gone) continue;
    const c = el('div', 'chip-wait'); c.setAttribute('aria-busy', 'true');
    c.insertAdjacentHTML('beforeend', `<span class="chip-ico">${I.doc}</span>`);
    const s = el('span', 'chip-name'), n = el('span', 'chip-note'); s.textContent = e.name; n.textContent = 'Reading…';
    const x = el('button', '', I.x); x.setAttribute('aria-label', `Remove ${e.name}`);
    x.addEventListener('click', () => { e.gone = true; renderChips(); syncSend(); });
    c.append(s, n, x); box.appendChild(c);
  }
  // The chips are drawn again as each file is read: a Remove button that had the focus keeps it.
  if (had) { const b = [...box.querySelectorAll('button')].find(x => x.getAttribute('aria-label') === had); if (b) b.focus(); }
  if (moved) autosize(); else boxChanged();
}
// A draft that comes from elsewhere (another tab) is drawn and sized as the box is.
setRepaint(() => { renderChips(); autosize(); });
