// The dialog Pair a device (design device-control 1.3): a pairing code with this server's address and its pairing link,
// the time the code has left, and, once a Sleutel client used it, that device's name and check code, to pair it or not.
// The dialog may be closed: the code keeps working, and the dialog shows it again until it expires or is used.
import { $, el } from '../core/dom.js';
import { showModal } from '../ui/dialog.js';
import { toast } from '../ui/toast.js';
import { forgetList, pairedCall } from './api.js';
import { checkText, leftText } from './words.js';

const ASK_EVERY = 2000;          // while the dialog shows a code, it asks this often whether a client used it
const KEPT = 'What commands print is kept in the chat, like any reply; screenshots are not kept. Turn on encryption (Settings › Security) to keep chats unreadable '
  + 'on the server.';
const CANCELLED = 'Nothing was paired, and the Sleutel client on that device was told so. To pair your own device, make a new code.';
const EXPIRED = 'This code has expired. Make a new one to pair a device.';

let code = null;     // the code shown last: { code, link, ends: by this browser's clock, minutes }
let turn = 0;        // each view has its turn: an answer that comes once the dialog moved on (or closed) is left alone
let timers = [];
let onPaired = null;
const later = (fn, ms) => { timers.push(setTimeout(fn, ms)); };
function stopTimers() { timers.forEach(clearTimeout); timers = []; }
function stop() { turn++; stopTimers(); }

function dialog() {
  let d = $('pairDlg'); if (d) return d;
  d = el('dialog'); d.id = 'pairDlg'; d.setAttribute('aria-labelledby', 'pairTitle'); d.style.width = 'min(480px,calc(100vw - 32px))';
  const box = el('div', 'dlg pair-dlg'), head = el('div', 'dlg-head'), h = el('h2'), body = el('div', 'dlg-body'), foot = el('div', 'dlg-foot');
  h.id = 'pairTitle'; h.textContent = 'Pair a device'; body.id = 'pairBody'; foot.id = 'pairFoot';
  head.appendChild(h); box.append(head, body, foot); d.appendChild(box);
  // The browser sends the close a moment later: one that comes once the dialog is open again is left out.
  d.addEventListener('close', () => { if (!d.open) stop(); });
  document.body.appendChild(d);
  return d;
}
function button(id, label, run, cls = 'btn') { const b = el('button', cls); b.type = 'button'; b.id = id; b.textContent = label; b.addEventListener('click', run); return b; }
const closeButton = () => button('pairClose', 'Close', () => $('pairDlg').close());
// A view of the dialog: its text and its buttons. What had the focus goes with the view before, so the focus goes to
// the control the view names, as long as it was in the dialog.
function show(nodes, buttons, to) {
  const d = $('pairDlg'), a = document.activeElement, had = !a || a === document.body || d.contains(a);
  $('pairBody').replaceChildren(...nodes); $('pairFoot').replaceChildren(...buttons);
  if (had && d.open && to) to.focus();
}
const para = (text, cls) => { const p = el('p', cls); p.textContent = text; return p; };

// Opens the dialog with the code that still works, or a new one. paired(device): what to do once a device is paired.
export function openPairDialog({ paired } = {}) {
  const d = dialog();
  onPaired = paired || null;
  if (!d.open) showModal(d);
  if (code && Date.now() < code.ends) { stop(); showCode(turn, 0); } else make();
}

async function make() {
  stop();
  const my = turn, close = closeButton();
  show([para('Making a pairing code…')], [close], close);
  let j;
  try { j = await pairedCall('code', {}); } catch (e) { if (my === turn) ended(my, e.message); return; }
  if (my !== turn) return;
  // The minutes are counted by the server's clock: this browser's can be minutes off.
  const life = Math.max(0, Number(j.expires) - (Number.isFinite(j.now) ? j.now : Date.now()));
  code = { code: String(j.code), link: typeof j.link === 'string' ? j.link : null, ends: Date.now() + life, minutes: Math.max(1, Math.round(life / 60000)) };
  showCode(my, ASK_EVERY);
}

// The address a client is to use: that of the pairing link, which the server made from the address it was reached at.
function addressOf(link) { try { return link ? new URL(link).origin : location.origin; } catch { return location.origin; } }
function showCode(my, first) {
  const c = code, address = addressOf(c.link);
  const value = (id, text, cls) => { const d = el('dd'), v = el('code', cls); v.id = id; v.textContent = text; d.appendChild(v); return d; };
  const term = text => { const t = el('dt'); t.textContent = text; return t; };
  const steps = el('ol', 'pair-steps'), install = el('li'), enter = el('li'), what = el('dl', 'pair-what');
  steps.id = 'pairSteps';
  install.textContent = 'Install the Sleutel client on the device and open it.';
  what.append(term('Address'), value('pairAddress', address, 'pair-address'), term('Code'), value('pairCode', c.code, 'pair-code'));
  enter.append(para('In the client, enter this address and code:'), what);
  if (c.link) { const l = el('code', 'pair-link'); l.id = 'pairLink'; l.textContent = c.link; enter.append(para('Or paste this pairing link into the client:'), l); }
  steps.append(install, enter);
  const works = para(`The code works once, for ${c.minutes} minute${c.minutes === 1 ? '' : 's'}. `), left = el('span');
  left.id = 'pairLeft'; works.appendChild(left); works.id = 'pairWorks';
  // Close has the focus, also when the code comes in after 'Making a pairing code…': a screen reader says the steps, the
  // address, the code, the link and the time left with it, which a description of the dialog (read once, as it opens)
  // would not.
  const close = closeButton(); close.setAttribute('aria-describedby', 'pairSteps pairWorks');
  show([steps, works, para(KEPT, 'help')], [close], close);
  tick(my); ask(my, first);
}
// The time left, each second; at its end the code is gone.
function tick(my) {
  if (my !== turn) return;
  const ms = code.ends - Date.now();
  if (ms <= 0) { ended(my, EXPIRED); return; }
  const n = $('pairLeft'); if (n) n.textContent = `(${leftText(ms)})`;
  later(() => tick(my), Math.min(1000, ms % 1000 || 1000));
}
// Whether a client used the code. No answer (the network) is asked again.
function ask(my, wait) {
  later(async () => {
    if (my !== turn) return;
    let j = null;
    try { j = await pairedCall('pending', { code: code.code }); } catch { j = null; }
    if (my !== turn) return;
    if (j && j.device && typeof j.device.id === 'string') showDevice(my, j.device);
    else if (j && j.expired) ended(my, EXPIRED);
    else ask(my, ASK_EVERY);
  }, wait);
}

// A client used the code: its name and check code, to compare with what the client shows. The question has the focus,
// so that it is read out and Enter does not pair by accident.
function showDevice(my, dev) {
  stopTimers();
  const name = typeof dev.name === 'string' && dev.name ? dev.name : 'Device', q = el('p', 'pair-ask'), check = el('b', 'pair-check');
  check.textContent = checkText(dev.check);
  q.id = 'pairAsk'; q.tabIndex = -1;
  q.append('Does the Sleutel client on that device show the check code ', check, '?');
  const no = button('pairNo', 'It does not, cancel', () => decide(my, dev, false)), yes = button('pairYes', `Pair “${name}”`, () => decide(my, dev, true), 'btn btn-primary');
  // Which device asks is said with the question, which has the focus.
  const who = para(`“${name}”${dev.osText ? ` (${dev.osText})` : ''} wants to pair.`); who.id = 'pairWho'; q.setAttribute('aria-describedby', 'pairWho');
  show([who, q], [no, yes], q);
}
let deciding = false;
async function decide(my, dev, pair) {
  if (my !== turn || deciding) return;
  deciding = true;
  ['pairYes', 'pairNo'].forEach(id => { const b = $(id); if (b) b.setAttribute('aria-disabled', 'true'); });
  let j = null, problem = '';
  try { j = await pairedCall(pair ? 'confirm' : 'cancel', { id: dev.id }); } catch (e) { problem = pair || e.status !== 404 ? e.message : ''; } finally { deciding = false; }
  if (my !== turn) return;
  forgetList();
  if (problem) { if (pair) code = null; ended(my, problem); return; }
  code = null;
  if (!pair) { ended(my, CANCELLED); return; }
  const name = typeof dev.name === 'string' && dev.name ? dev.name : 'Device';
  stop(); $('pairDlg').close();
  toast(`“${name}” is paired. Everything on it is off until you turn it on there, in the Sleutel client.`);
  if (onPaired) onPaired(j && j.device ? j.device : dev);
}

// The end of a code: expired, cancelled, or what the server said; New code makes another one.
function ended(my, text) {
  if (my !== turn) return;
  stopTimers();
  if (text === EXPIRED) code = null;
  // New code has the focus: the view changed while the dialog was open, so a screen reader says why with it.
  const why = para(text), again = button('pairNew', 'New code', () => make(), 'btn btn-primary');
  why.id = 'pairEnd'; again.setAttribute('aria-describedby', 'pairEnd');
  show([why], [closeButton(), again], again);
}
