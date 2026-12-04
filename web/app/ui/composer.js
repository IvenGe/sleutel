// The message box: sending what is in it, its height, the send button, and the files waiting to be sent.
import { I } from '../core/icons.js';
import { $, el } from '../core/dom.js';
import { app } from '../core/app.js';
import { ready, S } from '../core/settings.js';
import { answer, postMessage } from '../chat/send.js';
import { toast } from './toast.js';
import { openSettings } from './settings.js';

// What is in the box is sent, with the files waiting to go along; while a reply is written, the button stops it.
export async function submit() {
  if (app.streaming) { app.streaming.controller.abort(); return; }
  const input = $('input'), text = input.value.trim();
  if (!text && !app.pendingFiles.length) return;
  if (!ready(S.provider)) { openSettings(); return; }
  if (!S.model) { toast('No model found on your local server. Load one there, then check the connection in Settings.'); return; }
  const chat = postMessage(text, app.pendingFiles);
  input.value = ''; autosize(); app.pendingFiles = [];
  await answer(chat);
}
export function autosize() { const t = $('input'); t.style.height = 'auto'; t.style.height = Math.min(t.scrollHeight, innerHeight * .4) + 'px'; syncSend(); }
export function syncSend() {
  const b = $('send'), busy = !!app.streaming;
  b.innerHTML = busy ? I.stop : I.up;
  b.setAttribute('aria-label', busy ? 'Stop reply' : 'Send message'); b.title = busy ? 'Stop reply' : 'Send message';
  b.disabled = !busy && !$('input').value.trim() && !app.pendingFiles.length;
}
export function renderChips() {
  const box = $('chips'); box.textContent = '';
  app.pendingFiles.forEach((f, i) => {
    const c = el('div', 'chip');
    if (f.preview) { const img = el('img'); img.src = f.preview; img.alt = ''; c.appendChild(img); } else c.insertAdjacentHTML('beforeend', `<span class="chip-ico">${I.doc}</span>`);
    const s = el('span'); s.textContent = f.name || 'Pasted image'; c.appendChild(s);
    const x = el('button', '', I.x); x.setAttribute('aria-label', `Remove ${f.name || 'attachment'}`);
    x.addEventListener('click', () => { app.pendingFiles.splice(i, 1); renderChips(); syncSend(); });
    c.appendChild(x); box.appendChild(c);
  });
}
