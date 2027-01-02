// The message box: its height, the send button, and the files waiting to be sent or still being read.
import { I } from '../core/icons.js';
import { $, el } from '../core/dom.js';
import { app, replyHere } from '../core/app.js';
import { letGo } from '../core/stored.js';
import { LSK } from '../core/storage.js';
import { boxChanged, follow, setRepaint } from './drafts.js';
import { selectEl, settingRow } from './controls.js';
import { saveSetting } from './settings-save.js';
import { kb } from './shortcuts.js';

// Every change of the box (typed, written by a feature, a file added or taken off) is kept as the draft of its chat.
export function autosize() { const t = $('input'); t.style.height = 'auto'; t.style.height = Math.min(t.scrollHeight, innerHeight * .4) + 'px'; syncSend(); boxChanged(); }
// Whether a file of this box is still being read (ui/attachments.js addFiles): Send and Enter wait for it, so that the
// message never goes without it. Nothing is sent by itself once it is there.
export const readingHere = () => app.reading.some(e => e.list === app.pendingFiles && !e.gone);
// A Send with nothing to send (an empty box, or a file still being read) is marked aria-disabled, never disabled: a
// disabled button lets go of the focus, which then fell to the page each time a reply ended (Send is Stop while it is
// written). It keeps the focus and Tab's place; a click on it sends nothing (ui/events.js sendOff), and it looks as the
// disabled Send looked (index.html, improve4). Send is Stop reply only in the chat whose reply is being written: in
// another chat it is Send message, with the same rules (chat/send.js submit says there where the reply is written).
export const sendOff = () => $('send').getAttribute('aria-disabled') === 'true';
export function syncSend() {
  const b = $('send'), busy = replyHere(), reading = !busy && readingHere();
  b.innerHTML = busy ? I.stop : I.up;
  b.setAttribute('aria-label', busy ? 'Stop reply' : 'Send message'); b.title = busy ? 'Stop reply' : reading ? 'The files are still being read' : 'Send message';
  b.disabled = false;
  if (!busy && (reading || (!$('input').value.trim() && !app.pendingFiles.length))) b.setAttribute('aria-disabled', 'true'); else b.removeAttribute('aria-disabled');
}
// A pointer that is a finger: a phone or a tablet, where a focus in the message box opens the keyboard.
export const coarse = () => matchMedia('(pointer: coarse)').matches;
// What Enter does in the message box: a choice of this device, kept in this browser only (never a synced setting), as
// 'send' or 'newline'. Without one, Enter makes a new line where the pointer is a finger (the keyboard of a phone has no
// Shift+Enter that anyone finds; Send is at hand) and sends elsewhere. Shift+Enter always makes a new line, and
// Ctrl+Enter (⌘Enter on a Mac) always sends (ui/events.js). The keyboard of a phone is told which it is (enterkeyhint).
const ENTER = () => LSK('enterKey');
const enterChoice = () => { try { const v = localStorage.getItem(ENTER()); return v === 'send' || v === 'newline' ? v : ''; } catch { return ''; } };
export const enterSends = () => { const v = enterChoice(); return v ? v === 'send' : !coarse(); };
export function paintEnter() { $('input').setAttribute('enterkeyhint', enterSends() ? 'send' : 'enter'); }
// Its row in Settings › General › On this device (main.js), saved as every setting is (ui/settings-save.js, with Undo),
// but in this browser only (local: the foot never says that it syncs later).
const ENTER_KEY = { label: 'Enter key', local: true, el: { id: 'enterKey' }, get: () => enterSends() ? 'send' : 'newline',
  set: v => { try { localStorage.setItem(ENTER(), v === 'send' ? 'send' : 'newline'); } catch { /* not kept: the default holds */ } paintEnter(); } };
export const enterRow = () => settingRow({ name: 'Enter key',
  desc: `What Enter does in the message box. ${kb('Shift+Enter')} always makes a new line, and ${kb('Ctrl+Enter')} always sends.`,
  control: selectEl({ id: 'enterKey', value: ENTER_KEY.get(), options: [['send', 'Sends the message'], ['newline', 'Makes a new line']], onChange: v => saveSetting(ENTER_KEY, v) }) }).row;
// After a Remove (the × of a chip, or of a chip still being read), once the chips are drawn again: the focus goes to the
// Remove of the chip now in its place, else of the one before, else to the message box, or on a phone to the + button,
// where no keyboard opens by itself. at: the place of the Remove that was pressed among the Removes of the box.
const removesOf = () => [...$('chips').querySelectorAll('.chip-x')];
function removed(at) {
  const rm = removesOf(), to = rm[at] || rm[at - 1];
  if (to) to.focus(); else (coarse() ? $('attach') : $('input')).focus();
}
// The lines of a text, as a person counts them: a line break at its very end starts no line of its own.
export const linesOf = text => String(text || '').replace(/(?:\r\n|\r|\n)$/, '').split(/\r\n|\r|\n/).length;
// A text pasted into the box that became an attachment (ui/events.js pasted, ui/attachments.js addFiles): its text and
// its lines, or null for any other file. Its entry says pasted; one that a draft kept (ui/drafts.js keeps a name and a
// block) is known by its name and its block, as the paste made them.
const PASTED = /^Pasted text(?: \d+)?\.txt$/;
export function pastedOf(f) {
  const b = f && f.block, name = (f && f.name) || '';
  if (!b || b.type !== 'text' || typeof b.text !== 'string' || !(f.pasted || PASTED.test(name))) return null;
  const head = `<file name="${name}">\n`, tail = '\n</file>';
  if (!b.text.startsWith(head) || !b.text.endsWith(tail) || b.text.length < head.length + tail.length) return null;
  const text = b.text.slice(head.length, b.text.length - tail.length);
  return { text, lines: Number.isInteger(f.lines) ? f.lines : linesOf(text) };
}
// Put it in the box: the pasted text goes back into the message box where its cursor is (at the end of what it holds
// when it had none: a box filled by the page has its cursor there), as typed text, and its chip goes.
function putBack(f) {
  const p = pastedOf(f), at = app.pendingFiles.indexOf(f), t = $('input');
  if (!p || at < 0) return;
  app.pendingFiles.splice(at, 1); letGo(f.block);
  const start = t.selectionStart ?? t.value.length, end = t.selectionEnd ?? start;
  t.focus(); t.setSelectionRange(start, end);
  if (!document.execCommand('insertText', false, p.text)) t.setRangeText(p.text, start, end, 'end');
  renderChips(); autosize();
}
// The box follows what is open first (ui/drafts.js follow): a chat archived, deleted or put back, Private turned on or off.
// A pasted text's chip says how many lines it has, and has Put it in the box.
export function renderChips() {
  const moved = follow();
  const box = $('chips'), had = box.contains(document.activeElement) ? document.activeElement.getAttribute('aria-label') : null;
  box.textContent = '';
  app.pendingFiles.forEach((f, i) => {
    const p = pastedOf(f), c = el('div', p ? 'chip is-pasted' : 'chip');
    if (f.preview) { const img = el('img'); img.src = f.preview; img.alt = ''; c.appendChild(img); } else c.insertAdjacentHTML('beforeend', `<span class="chip-ico">${I.doc}</span>`);
    const s = el('span'); s.textContent = p ? `${f.name.replace(/\.txt$/, '')} · ${p.lines.toLocaleString('en-US')} ${p.lines === 1 ? 'line' : 'lines'}` : f.name || 'Pasted image'; c.appendChild(s);
    if (p) {
      // Its name says what it does; the words of its chip say which text, as each Remove names its file.
      const put = el('button', 'chip-put'); put.type = 'button'; put.textContent = 'Put it in the box';
      s.id = 'chipName' + i; put.setAttribute('aria-describedby', s.id);
      put.setAttribute('aria-label', 'Put the pasted text back in the message box');
      put.addEventListener('click', () => putBack(f)); c.appendChild(put);
    }
    const x = el('button', 'chip-x', I.x); x.setAttribute('aria-label', `Remove ${f.name || 'attachment'}`);
    x.addEventListener('click', () => { const at = removesOf().indexOf(x), [off] = app.pendingFiles.splice(i, 1); if (off) letGo(off.block); renderChips(); syncSend(); removed(at); });
    c.appendChild(x); box.appendChild(c);
  });
  // A file still being read: a chip of its own after the files that are there, not a .chip (that is a file that is read).
  // Remove takes it off at once; what is read of it then is let go (ui/attachments.js addFiles).
  for (const e of app.reading) {
    if (e.list !== app.pendingFiles || e.gone) continue;
    const c = el('div', 'chip-wait'); c.setAttribute('aria-busy', 'true');
    c.insertAdjacentHTML('beforeend', `<span class="chip-ico">${I.doc}</span>`);
    const s = el('span', 'chip-name'), n = el('span', 'chip-note'); s.textContent = e.name; n.textContent = 'Reading…';
    const x = el('button', 'chip-x', I.x); x.setAttribute('aria-label', `Remove ${e.name}`);
    x.addEventListener('click', () => { const at = removesOf().indexOf(x); e.gone = true; renderChips(); syncSend(); removed(at); });
    c.append(s, n, x); box.appendChild(c);
  }
  // The chips are drawn again as each file is read: a Remove button that had the focus keeps it.
  if (had) { const b = [...box.querySelectorAll('button')].find(x => x.getAttribute('aria-label') === had); if (b) b.focus(); }
  if (moved) autosize(); else boxChanged();
}
// A draft that comes from elsewhere (another tab) is drawn and sized as the box is.
setRepaint(() => { renderChips(); autosize(); });
