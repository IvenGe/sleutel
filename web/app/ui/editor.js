// The editor dialog: a form with a title, fields, and Save and Delete. Enter saves, Esc cancels (asking first when
// something was changed), and a check that fails says so under the field it is about.
import { $, el, isSmall } from '../core/dom.js';
import { pbtn } from './panel.js';
import { openerNow, showModal } from './dialog.js';
import { confirmDialog } from './toast.js';

// A field is a line of text by default. Other kinds: type 'textarea' (mono: for scripts), 'select' (options: [value,
// label, unavailable]), 'checkbox', 'switch' (on or off, its name at the left), 'days' (Mon to Sun; its value is a list
// of day numbers, 1 for Monday), 'password' (hidden, with a button that shows it), or an input type such as 'number'.
// half: two fields share a row. show(values) decides whether a field is there, given what the other fields say now.
// What is typed is trimmed, except in a field with raw: a passphrase is kept as it was typed, spaces at its ends too.
// Between the fields: type 'heading' starts a group, type 'note' is a line of explanation (link: { label, to } ends it
// with a link to the field with id to; a label that is a function of the values is a line that follows every change,
// such as a summary), and type 'fold' is a group of fields (fields) that opens on a click, and by itself when one of
// them has a value or a message.
// onSave(values) checks what was typed and keeps it. It gives nothing when all is well, otherwise a message: under its
// field when it is [fieldId, text], in the line under the form when it is a text. It may give a promise of that, for a
// save the server has to take: the editor stays open, and busy (Save says Saving…), until it is kept, and with its
// message when it was not; that promise should end, also when the server does not answer. onDelete may ask first: the
// editor waits for it, stays open when it gives false, and shows a message it gives. deleteLabel names its button: Remove
// for what was added rather than made (a connector). actions: [label, fn(close,
// editor)] are extra buttons under the fields, or under the title with actionsAt 'top'; editor.changed() tells whether
// anything was changed since the editor opened, and editor.say(text) shows a message in the line. size: 's', 'm' (the
// default) or 'l'; the width of before (a number) still works: 660 and wider is 'l'.
const DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const SIZES = ['s', 'm', 'l'];
const plain = f => f.type === 'heading' || f.type === 'note' || f.type === 'fold';
const TYPED = 'textarea, select, input:not([type=checkbox]):not([type=radio]):not([type=button])';
let cur = null;          // the editor that is open: its fields, its callbacks and its state
let follow = null;       // for a moment after an editor closed: { address, stop }, see followUp
let wired = false;
// The editor that is open, for its keys and buttons: cur ends with the close event, which the browser sends with the
// next frame, but until then the focus can still be on Save, Delete or a field of the closed dialog (when what opened
// the editor was drawn anew by the save, as Also hide… is with its panel). A key in that moment is not for the editor
// that closed: Esc is for the dialog under it, and Enter on Save or Delete does not save or delete a second time.
const openOne = () => (cur && $('editor').open ? cur : null);

export function openEditor({ title, fields, values = {}, saveLabel = 'Save', deleteLabel = 'Delete', onSave, onDelete, actions, actionsAt, size, width, opener = openerNow() }) {
  const d = $('editor'), body = $('edBody'), save = $('edSave');
  // A form that opens right after another one closed (From a Git repository, then the environment) goes back to what
  // opened the first one.
  const back = follow && (!usable(opener) || d.contains(opener)) ? follow.address : addressOf(opener);
  if (follow) follow.stop();
  $('edTitle').textContent = title; save.textContent = saveLabel; body.textContent = '';
  ['edSave', 'edCancel', 'edClose', 'edDelete'].forEach(id => $(id).removeAttribute('aria-disabled'));      // an earlier save may have left them so
  d.classList.remove(...SIZES.map(x => 'dlg-' + x)); d.classList.add('dlg-' + (SIZES.includes(size) ? size : width >= 660 ? 'l' : 'm'));
  const every = fields.flatMap(f => f.type === 'fold' ? [f, ...f.fields] : [f]), list = every.filter(f => !plain(f));
  const form = el('form'); form.id = 'edForm'; form.method = 'dialog'; form.noValidate = true;
  addFields(form, fields, values);
  const err = el('p', 'key-status bad'); err.setAttribute('role', 'alert');
  const acts = actions && actions.length ? el('div', 'ed-acts') : null;
  if (acts && actionsAt === 'top') body.append(acts, err, form); else body.append(form, ...(acts ? [acts] : []), err);

  const ed = cur = { list, onSave, onDelete, err, form, back, opener, busy: false, last: null };
  ed.values = () => Object.fromEntries(list.map(f => [f.id, valueOf(f, form)]));
  const start = JSON.stringify(ed.values());
  ed.changed = () => JSON.stringify(ed.values()) !== start;
  const close = () => { if (cur === ed && d.open) d.close(); };
  if (acts) actions.forEach(([label, fn]) => acts.appendChild(pbtn(label, () => fn(close, { changed: ed.changed, say: text => say(ed, text) }))));

  const fit = () => { const v = ed.values(); every.forEach(f => { if (f.show) fieldOf(form, f.id, 'edf-').hidden = !f.show(v); }); };
  if (every.some(f => f.show)) form.addEventListener('change', fit);
  fit();
  // Lines that follow what the fields say: after every key and every pick.
  const live = every.filter(f => f.type === 'note' && typeof f.label === 'function');
  const tell = () => { const v = ed.values(); live.forEach(f => { const n = fieldOf(form, f.id, 'edf-'), text = f.label(v); if (n.textContent !== text) n.textContent = text; }); };
  if (live.length) { form.addEventListener('input', tell); form.addEventListener('change', tell); tell(); }
  form.addEventListener('submit', e => { e.preventDefault(); submit(ed); });
  form.addEventListener('keydown', e => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey) && !e.isComposing) { e.preventDefault(); form.requestSubmit(save); } });
  form.addEventListener('input', e => unmark(e.target));            // a message under a field goes once the field is changed
  form.addEventListener('focusin', e => { ed.last = e.target; });
  $('edDelete').hidden = !onDelete; $('edDelete').textContent = deleteLabel;
  save.type = 'submit'; save.setAttribute('form', form.id);
  showModal(d, opener);
  wire(d);
  const first = list.find(f => !fieldOf(form, f.id, 'edf-').closest('[hidden], details:not([open])'));
  if (first) target(first.id, form).focus();
}

// The buttons and keys of the dialog, wired once; each acts on the editor that is open.
function wire(d) {
  if (wired) return;
  wired = true;
  $('edCancel').onclick = $('edClose').onclick = () => cancel();
  $('edDelete').onclick = () => remove();
  d.addEventListener('keydown', e => { if (e.key === 'Escape' && openOne() && !e.defaultPrevented && !e.isComposing) { e.preventDefault(); cancel(); } });
  // Other ways the browser closes a dialog (the back gesture of a phone) ask first as well, where they can be stopped.
  d.addEventListener('cancel', e => { if (cur && e.cancelable && (cur.busy || cur.changed())) { e.preventDefault(); cancel(); } });
  // The close of an earlier editor can come after the next one opened (the browser sends it a moment later): that
  // one stays as it is. Closed, the editor keeps nothing that was typed in a password field (a passphrase, a password,
  // a token): onSave had it already, and in the closed dialog it could be read, also while Sleutel is locked.
  d.addEventListener('close', () => {
    if (d.open) return;
    $('edBody').querySelectorAll('.ed-pass input').forEach(f => { f.value = ''; });
    const ed = cur; cur = null; if (ed) followUp(ed.back, ed.opener);
  });
}

// A save that the server has to take keeps the editor open, and busy, until it is kept: what was typed is not lost
// when it is not.
async function submit(ed) {
  if (openOne() !== ed || ed.busy) return;
  clear(ed);
  let problem = ed.onSave(ed.values());
  if (problem && typeof problem.then === 'function') {
    const done = working(ed);
    try { problem = await problem; } catch { problem = 'It could not be saved. Try again.'; } finally { done(); }
  }
  if (cur !== ed) return;
  if (problem) { show(ed, problem); return; }
  if ($('editor').open) $('editor').close();
}
// While a save waits for the server, Save says 'Saving…' and the form is busy (aria-busy). The buttons of the dialog take
// no click meanwhile, Esc neither, so that what was typed is not lost while it may still be kept; they say so with
// aria-disabled, which leaves the focus where it is. The feature gives its save an end (features/tasks.js stops waiting
// after 20 seconds). Gives what puts it all back.
function working(ed) {
  const save = $('edSave'), label = save.textContent, buttons = [save, $('edCancel'), $('edClose'), $('edDelete')];
  ed.busy = true; ed.form.setAttribute('aria-busy', 'true'); save.textContent = 'Saving…';
  buttons.forEach(b => b.setAttribute('aria-disabled', 'true'));
  return () => {
    ed.busy = false; ed.form.removeAttribute('aria-busy');
    if (cur !== ed) return;      // another editor has the dialog now, with buttons of its own
    save.textContent = label; buttons.forEach(b => b.removeAttribute('aria-disabled'));
  };
}
async function cancel() {
  const ed = openOne();
  if (!ed || ed.busy) return;
  if (ed.changed()) {
    ed.busy = true;
    let discard;
    try { discard = await askDiscard(); } finally { ed.busy = false; }
    if (cur !== ed) return;
    if (!discard) { if (ed.last && ed.last.isConnected && !ed.last.closest('[hidden]')) ed.last.focus(); return; }
  }
  if (cur === ed && $('editor').open) $('editor').close();
}
// The question before what was typed is lost. Esc there means Keep editing, and is taken here rather than left to the
// browser: its request to close may go on to the editor under the question (dialogs opened with no click between them
// can be closed as one group), and the editor would close with what was typed.
async function askDiscard() {
  const q = $('confirm'), no = $('cfNo'), was = no.textContent;
  const esc = e => { if (e.key === 'Escape' && !e.isComposing) { e.preventDefault(); no.click(); } };
  no.textContent = 'Keep editing'; q.addEventListener('keydown', esc);
  try { return await confirmDialog('Discard your changes?', 'What you typed in this dialog is lost.', 'Discard'); }
  finally { no.textContent = was; q.removeEventListener('keydown', esc); }
}
// Delete may ask first; the editor closes once that is done, unless the answer was no (false), and then what was typed
// is still there. A delete that did not work says so (a text) and leaves the editor open as well.
async function remove() {
  const ed = openOne();
  if (!ed || ed.busy || !ed.onDelete) return;
  ed.busy = true;
  let result;
  try { result = await ed.onDelete(); } finally { ed.busy = false; }
  if (cur !== ed) return;
  if (typeof result === 'string') { clear(ed); say(ed, result); return; }
  if (result !== false && $('editor').open) $('editor').close();
}

// A message from a check: [fieldId, text] under that field, which gets the focus; a text, or a field that is not
// there right now, in the line.
function show(ed, problem) {
  const [id, text] = Array.isArray(problem) ? problem : [null, problem];
  const w = id != null && ed.list.some(f => f.id === id) ? fieldOf(ed.form, id, 'edf-') : null;
  if (!w || w.closest('[hidden]')) { say(ed, text); return; }
  const fold = w.closest('details');
  if (fold) fold.open = true;
  const n = fieldOf(ed.form, id, 'ed-'), p = el('p', 'ed-err'); p.id = `ed-${id}-err`; p.textContent = text;
  (n.closest('.checkline, .ed-pass') || n).after(p);
  n.setAttribute('aria-invalid', 'true'); n.setAttribute('aria-describedby', p.id);
  w.scrollIntoView({ block: 'nearest' });
  target(id, ed.form).focus({ preventScroll: true });
}
function say(ed, text) { ed.err.textContent = text; if (text) ed.err.scrollIntoView({ block: 'nearest' }); }
function clear(ed) { ed.err.textContent = ''; $('edBody').querySelectorAll('.ed-err').forEach(unmark); }
function unmark(n) {
  const w = n.closest && n.closest('.field'), p = w && w.querySelector(':scope > .ed-err');
  if (!p) return;
  p.remove();
  w.querySelectorAll('[aria-invalid]').forEach(x => { x.removeAttribute('aria-invalid'); x.removeAttribute('aria-describedby'); });
}
// A field of the editor, or the box around it (prefix 'edf-'), looked up in the editor's own form: an element elsewhere
// on the page with the same id (a reply could once have one) never stands in for it.
const fieldOf = (form, id, prefix) => form.querySelector('#' + CSS.escape(prefix + id));
// What gets the focus for a field: the field itself, or the first day of a row of days.
const target = (id, form) => { const n = fieldOf(form, id, 'ed-'); return n.matches('.ed-days') ? n.querySelector('input') : n; };

function addFields(box, fields, values) {
  let pair = null;
  fields.forEach(f => {
    const n = f.type === 'fold' ? foldNode(f, values) : plain(f) ? textNode(f) : fieldNode(f, values);
    if (!f.half || plain(f)) { pair = null; box.appendChild(n); return; }
    if (!pair || pair.children.length > 1) { pair = el('div', 'two ed-two'); box.appendChild(pair); }
    pair.appendChild(n);
  });
}
function textNode(f) {
  const t = el(f.type === 'heading' ? 'div' : 'p', f.type === 'heading' ? 'ed-sub' : 'pn-note'); t.id = 'edf-' + f.id;
  // A line that follows the fields is written once they are there (see openEditor), and read out when it changes.
  if (typeof f.label === 'function') t.setAttribute('aria-live', 'polite'); else t.textContent = f.label;
  if (f.type === 'heading') { t.setAttribute('role', 'heading'); t.setAttribute('aria-level', '3'); }
  if (f.link) {
    const a = el('a'); a.href = '#ed-' + f.link.to; a.textContent = f.link.label;
    a.addEventListener('click', e => { e.preventDefault(); reveal(f.link.to); });
    t.append(' ', a);
  }
  return t;
}
// A link in a note shows its field: the fold around it opens, and on a computer the field gets the focus (on a phone
// that would bring up the keyboard over it). The link is clicked while its editor is open: the field is in that form.
function reveal(id) {
  const form = cur && cur.form, w = form && fieldOf(form, id, 'edf-');
  if (!w) return;
  const fold = w.closest('details');
  if (fold) fold.open = true;
  w.scrollIntoView({ block: 'start' });
  if (!isSmall()) target(id, form).focus({ preventScroll: true });
}
function foldNode(f, values) {
  const d = el('details', 'ed-fold'), s = el('summary'); d.id = 'edf-' + f.id; s.textContent = f.label; d.appendChild(s);
  addFields(d, f.fields, values);
  d.open = f.fields.some(x => !plain(x) && filled(values[x.id]));
  return d;
}
const filled = v => v != null && v !== '' && v !== false && !(Array.isArray(v) && !v.length);
function fieldNode(f, values) {
  const w = el('div', 'field'), v = values[f.id]; w.id = 'edf-' + f.id;
  let inp;
  if (f.type === 'checkbox') {
    const l = el('label', 'checkline'); l.style.fontWeight = '400'; inp = el('input'); inp.type = 'checkbox'; inp.checked = !!v;
    l.append(inp, document.createTextNode(' ' + f.label)); w.appendChild(l);
  } else if (f.type === 'switch') {
    // The switch of the Settings rows (ui/controls.js), with its name at the left of it.
    const l = el('label'); l.htmlFor = 'ed-' + f.id; l.textContent = f.label;
    inp = el('input', 'switch'); inp.type = 'checkbox'; inp.setAttribute('role', 'switch'); inp.checked = !!v;
    w.classList.add('ed-switch'); w.append(l, inp);
  } else if (f.type === 'days') {
    const lab = el('div', 'label'); lab.id = 'edl-' + f.id; lab.textContent = f.label;
    inp = el('div', 'ed-days'); inp.setAttribute('role', 'group'); inp.setAttribute('aria-labelledby', lab.id);
    const on = new Set((Array.isArray(v) ? v : []).map(Number));
    DAYS.forEach((name, i) => {
      const l = el('label'), c = el('input'); c.type = 'checkbox'; c.value = String(i + 1); c.checked = on.has(i + 1);
      l.append(c, name); inp.appendChild(l);
    });
    w.append(lab, inp);
  } else {
    const lab = el('label'); lab.textContent = f.label; lab.htmlFor = 'ed-' + f.id;
    if (f.type === 'select') {
      inp = el('select');
      f.options.forEach(([value, text, off]) => { const o = el('option'); o.value = value; o.textContent = text; o.disabled = !!off; inp.appendChild(o); });
      inp.value = v != null && v !== '' ? v : f.options[0][0];
    } else {
      inp = el(f.type === 'textarea' ? 'textarea' : 'input', f.type === 'textarea' ? (f.mono ? 'code' : '') : 'input');
      if (f.type && f.type !== 'textarea') inp.type = f.type; if (f.type === 'textarea') inp.style.minHeight = (f.height || 130) + 'px';
      inp.placeholder = f.placeholder || ''; inp.value = v != null ? v : ''; inp.autocomplete = 'off'; inp.spellcheck = f.type === 'textarea' && !f.mono;
      Object.entries(f.attrs || {}).forEach(([k, x]) => inp.setAttribute(k, x));
    }
    w.append(lab, f.type === 'password' ? hidden(inp, f.id) : inp);
  }
  inp.id = 'ed-' + f.id;
  if (f.help) { const h = el('p', 'help'); h.textContent = f.help; w.appendChild(h); }
  return w;
}
// A password field, with a button that shows what was typed and hides it again.
function hidden(inp, id) {
  const box = el('div', 'ed-pass');
  const eye = pbtn('Show', () => { const show = inp.type === 'password'; inp.type = show ? 'text' : 'password'; eye.textContent = show ? 'Hide' : 'Show'; });
  eye.setAttribute('aria-controls', 'ed-' + id);
  box.append(inp, eye);
  return box;
}
function valueOf(f, form) {
  const n = fieldOf(form, f.id, 'ed-');
  if (f.type === 'checkbox' || f.type === 'switch') return n.checked;
  if (f.type === 'days') return [...n.querySelectorAll('input:checked')].map(c => Number(c.value));
  return f.raw ? n.value : n.value.trim();
}

// Back to what opened the editor. ui/dialog.js focuses it when it is still on the page, but a page under the editor
// can draw its rows anew when the editor closes (Settings does), or while it is open (the list at the side, for news
// from the server), and then that button is gone. Its stand-in is the control with the same data-key (a row of the list
// at the side, also after a rename), else the control of the same kind, with the same text, as many places down in
// the same box; when the box has no such control (Delete took the last row of a list), the first control of the box,
// which a way into Settings focuses too. For a moment after the close, whenever the focus is lost, the stand-in gets
// it; so it does when ui/dialog.js could only put the focus in the message box, which is no place the person chose. A
// click or a key ends that moment.
const usable = n => !!n && n !== document.body && n.isConnected && n.getClientRects().length > 0 && !n.closest('[inert], dialog:not([open])');
const CONTROL = 'button, a[href], input:not([type=hidden]), select, textarea, summary, [tabindex]:not([tabindex="-1"])';
const lost = () => { const a = document.activeElement; return !a || a === document.body || !a.isConnected || !!a.closest('dialog:not([open])'); };
const keyOf = n => `${n.textContent.trim()}|${n.getAttribute('aria-label') || ''}`;
function addressOf(n) {
  if (!usable(n) || n.closest('#editor')) return null;
  if (n.id) return { id: n.id };
  const box = n.parentElement.closest('[id]');
  if (!box || box === document.body) return null;
  if (n.dataset.key) return { scope: box.id, dataKey: n.dataset.key };
  const key = keyOf(n), same = [...box.querySelectorAll(n.tagName)].filter(x => keyOf(x) === key);
  return { scope: box.id, tag: n.tagName, key, nth: same.indexOf(n) };
}
function standIn(a) {
  if (a.id) return usable($(a.id)) ? $(a.id) : null;
  const fit = n => usable(n) && !(isSmall() && n.matches(TYPED)) ? n : null;       // on a phone a text field would bring up the keyboard
  if (a.dataKey) return fit([...($(a.scope)?.querySelectorAll('[data-key]') || [])].find(x => x.dataset.key === a.dataKey));
  const box = $(a.scope), same = box ? [...box.querySelectorAll(a.tag)].filter(x => keyOf(x) === a.key) : [];
  const n = same[Math.min(a.nth, same.length - 1)];
  return fit(n);
}
function firstIn(a) {
  const box = a.scope ? $(a.scope) : null;
  return (box && [...box.querySelectorAll(CONTROL)].find(n => usable(n) && !n.disabled && !(isSmall() && n.matches(TYPED)))) || null;
}
function followUp(address, opener) {
  if (!address) return;
  let fallback = !usable(opener) && document.activeElement === $('input');
  const fix = () => { if (!lost() && !fallback) return; fallback = false; const n = standIn(address) || firstIn(address); if (n) n.focus(); };
  const obs = new MutationObserver(fix);
  let timer = 0;
  const stop = () => {
    obs.disconnect(); clearTimeout(timer); removeEventListener('pointerdown', stop, true); removeEventListener('keydown', stop, true);
    if (follow && follow.stop === stop) follow = null;
  };
  obs.observe(document.body, { childList: true, subtree: true });
  addEventListener('pointerdown', stop, true); addEventListener('keydown', stop, true);
  timer = setTimeout(stop, 3000);
  follow = { address, stop };
  fix();
}
