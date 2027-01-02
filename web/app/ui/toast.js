// A short message at the edge of the screen (the toast), the Undo it offers after a delete, and the question asked before
// a step that cannot be undone.
import { $, el, isSmall } from '../core/dom.js';
import { I } from '../core/icons.js';
import { S } from '../core/settings.js';
import { SYNC } from '../core/sync.js';
import { showModal } from './dialog.js';

// The modal dialogs that are open, in the order they opened: the last one is on top. Such a dialog makes the rest of the
// page inert and draws over all of it, so the toast stands inside the top one, where it is seen and still read out
// (it keeps role=status). With no dialog open it stands in the body.
const T = $('toast'), opened = [...document.querySelectorAll('dialog[open]')];
const isModal = d => { try { return d.matches(':modal'); } catch { return true; } };
const topDialog = () => { for (let i = opened.length - 1; i >= 0; i--) if (opened[i].isConnected && opened[i].open && isModal(opened[i])) return opened[i]; return null; };
function place() {
  const home = topDialog() || document.body;
  if (!T || T.parentNode === home) return;
  home.appendChild(T);
  if (T.classList.contains('is-on')) position(T);        // a toast that shows keeps clear of what it now stands in
}
// A dialog that opens or closes moves the toast before the page is drawn again: a toast shown just before Settings
// closes stays in sight, one that is showing when a dialog opens is not left under it, and the next one is read out
// from where it already stands. A dialog taken out of the page while the toast is in it gives the toast back. The
// passphrase asked (#unlock: Sleutel locked, here or by another device) makes a delete that waits for its Undo: Lock now
// and the lock when idle made it before they sealed anything (ui/lock.js); a lock from elsewhere has put the secrets
// away by now, so the names of the mask found in the deleted text stay (it hides more, never less).
new MutationObserver(records => {
  for (const r of records) {
    const d = r.target; if (d.tagName !== 'DIALOG') continue;
    const at = opened.indexOf(d); if (at >= 0) opened.splice(at, 1);
    if (d.open) opened.push(d);
    // The passphrase asked: a toast that offers a step (toastAction, such as the one naming the chat whose reply is being
    // written) goes, its words too, as the rest of the page is hidden; a plain notice (Key not saved) stays to be read.
    if (d.open && d.id === 'unlock') {
      endUndo();
      const offered = !!T && T.classList.contains('is-act');
      dropAction();
      if (offered) { clearTimeout(toastT); T.classList.remove('is-on', 'is-act', 'is-stay', 'is-undo'); T.replaceChildren(); }
    }
  }
  place();
}).observe(document.body, { subtree: true, attributes: true, attributeFilter: ['open'] });
new MutationObserver(place).observe(document.body, { childList: true });

// On a computer the toast stands at the bottom centre, just above what stands there: the message box, which grows with
// its pills and lines (so this is measured each time a toast shows), or the foot of an open dialog that reaches down to
// there. Below a dialog that leaves room for it, and on the start screen, where the message box stands in the middle,
// it keeps to the bottom. On a phone it stands at the top (CSS), clear of the message box, its pills and the buttons at
// the foot of a dialog, but under the head of a dialog that reaches up there (topFor).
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
// On a phone Settings fills the screen, and a long editor can reach the top too: the head of such a dialog (its title,
// Back and Close) stays in sight and can be tapped, so the toast stands just under it. Up there stand the voice bar
// (features/voice.js: what is read aloud, with its Stop; in the dialog that is open, or on the page) and, on the page,
// the Find bar under the title (ui/findbar.js): the toast stands just under the lowest of them that it would cover, so
// that Stop and the field of Find can still be reached. 0: where the CSS puts it.
function topFor(t) {
  t.style.removeProperty('--toast-top');
  const d = topDialog();
  const over = d ? [d.querySelector('.dlg-head'), d.querySelector('#voiceBar')] : [$('voiceBar'), document.querySelector('.find-bar:not([hidden])')];
  let top = parseFloat(getComputedStyle(t).top) || 0, moved = 0;
  // Twice: a toast moved under the one may then cover the other.
  for (let pass = 0; pass < 2; pass++) for (const e of over) {
    const h = e && e.getBoundingClientRect();
    if (h && h.height && h.top < top + t.offsetHeight + 8 && h.bottom > top - 8) moved = top = Math.max(top, Math.round(h.bottom + 8));
  }
  return moved;
}
// The voice bar comes or goes while a toast shows at the top (a reply read aloud while Try again is offered): the toast
// is placed again, under it. The same for the Find bar (Ctrl+F while Try again is offered; the bar only shows or hides,
// inside #main), and the toast goes back up once Find closes.
const atTop = () => !!T && T.classList.contains('is-on') && (isSmall() || T.classList.contains('is-act'));
const voiceBarIn = records => records.some(r => [...r.addedNodes, ...r.removedNodes].some(n => n.id === 'voiceBar'));
new MutationObserver(records => { if (atTop() && voiceBarIn(records)) position(T); }).observe(document.body, { childList: true });
const findBarIn = records => records.some(r => r.target.classList && r.target.classList.contains('find-bar'));
new MutationObserver(records => { if (atTop() && findBarIn(records)) position(T); })
  .observe($('main') || document.body, { subtree: true, attributes: true, attributeFilter: ['hidden'] });
// A toast with a step of its own (toastAction) stays up to two minutes: at every width it stands under the top bar, as on
// a phone (index.html .toast.is-act), so that on a computer it never lies over the buttons under the last reply.
function position(t) {
  if (!isSmall() && !t.classList.contains('is-act')) { t.style.setProperty('--toast-bottom', bottomFor(t) + 'px'); return; }
  const top = topFor(t);
  if (top) t.style.setProperty('--toast-top', top + 'px');
}
let toastT = 0, focusBefore = null;
const stays = () => !!(S.look && S.look.popups === 'stay');
const closeButton = () => {
  const x = el('button', 'icon-btn toast-x', I.x);
  x.type = 'button'; x.setAttribute('aria-label', 'Close message'); x.title = 'Close message';
  return x;
};
// One toast at a time: a new one takes the place of the one showing (and ends the Undo it offered: the delete is made).
// It goes away by itself after 3.2 s, or 4.5 s for a longer text; with Popups 'Stay until closed' (Settings › Appearance)
// it stays until it is closed or replaced.
export function toast(msg) {
  const t = T, text = String(msg), stay = stays();
  if (!t) return;
  endUndo(); endAction();
  place();
  clearTimeout(toastT);
  // The close button of the toast before goes with it: when it had the focus, the new close button takes it, or the
  // focus would fall to the top of the page.
  const had = t.contains(document.activeElement);
  if (!had) focusBefore = document.activeElement;
  if (stay) {
    const words = el('span', 'toast-text'), x = closeButton();
    words.textContent = text;
    x.addEventListener('click', closeToast);
    t.replaceChildren(words, x);
    if (had) x.focus({ preventScroll: true });
  } else t.textContent = text;
  t.classList.toggle('is-stay', stay); t.classList.remove('is-undo', 'is-act');
  position(t);
  t.classList.add('is-on');
  if (!stay) toastT = setTimeout(() => t.classList.remove('is-on'), text.length > 60 ? Math.min(15000, Math.max(4500, text.length * 45)) : 3200);
}
// Closed with its button: the focus goes back to where it was when the toast came, or else to where it was when it came
// to the toast (that first place can be gone: the row of a delete, the editor it was made in), else to the message box
// on a computer.
let cameFrom = null;
if (T) T.addEventListener('focusin', e => { if (!T.contains(e.relatedTarget)) cameFrom = e.relatedTarget; });
function closeToast() {
  const t = T, had = t.contains(document.activeElement);
  clearTimeout(toastT); t.classList.remove('is-on');
  if (!had) return;
  const back = focusBefore;
  if (usable(back)) back.focus();
  else if (usable(cameFrom)) cameFrom.focus();
  else if (!isSmall() && !topDialog()) $('input').focus();
}
const usable = n => !!n && n !== document.body && n.isConnected && n.getClientRects().length > 0 && !n.closest('[inert], dialog:not([open])');

/* ---- Undo of a delete ---- */
// A delete that can be undone (a skill, a prompt, a connector, a remembered fact): the item goes at once (remove), and
// the toast says so with Undo and Close message. Exactly one of restore (Undo) and commit (the delete is made: what it
// takes along, the item's place in what goes to the server) runs, once. One Undo at a time: a new one ends the one
// before. It lasts 8 s, not while the pointer rests on the toast or the focus is in it, and 3 s at least once they leave;
// with Popups 'Stay until closed' until the toast is closed or replaced; never more than 2 minutes, after which the delete
// is made and the toast keeps its words without Undo. Ctrl+Z outside a text field is its Undo (ui/shortcuts.js). The
// toast never takes the focus; after Undo the focus goes back to what had it when the delete was asked for, once that is
// there again and no dialog opened since stands over it, else from the toast to where it came to the toast from in that
// dialog, or to the message box on a computer.
// UNDO_MOST: by then a delete is made or undone at the latest, in a page that still runs (features/projects.js counts on
// it for the files of a project whose page stopped before it made the delete).
const UNDO_MS = 8000, UNDO_REST = 3000;
export const UNDO_MOST = 120000;
// The key of Undo as this computer writes it (as ui/shortcuts.js writes the keys, which imports this file).
const UNDO_KEY = /Mac|iPhone|iPad/.test(navigator.platform) ? '⌘Z' : 'Ctrl+Z';
let pending = null;            // { restore, commit, focusId, left, until, timer, most }
const tryRun = f => { try { return f(); } catch (e) { console.error(e); return undefined; } };
// Says whether u is the Undo that shows, and if so forgets it: what runs next for it runs once.
function settle(u) {
  if (!u || pending !== u) return false;
  pending = null; clearTimeout(u.timer); clearTimeout(u.most);
  return true;
}
export function undoable(label, remove, restore, commit = () => {}) {
  endUndo(); endAction();
  const a = document.activeElement, focusId = a && a !== document.body && !(T && T.contains(a)) ? a.id || '' : '';
  remove();
  // Set only now: a toast that remove() itself caused (a full storage) is replaced by this one and ends nothing.
  const u = { restore, commit, focusId, left: UNDO_MS, until: 0, timer: 0, most: 0 };
  pending = u;
  const t = T; if (!t) { endUndo(); return; }
  place(); clearTimeout(toastT);
  const had = t.contains(document.activeElement);
  if (!had) focusBefore = document.activeElement;
  const words = el('span', 'toast-text'), back = el('button', 'toast-undo'), x = closeButton();
  words.textContent = label;
  back.type = 'button'; back.textContent = 'Undo'; back.title = `Undo (${UNDO_KEY})`;
  back.addEventListener('click', () => { if (pending === u) undoNow(); });
  x.addEventListener('click', () => { if (pending === u) endUndo(); closeToast(); });
  t.replaceChildren(words, back, x);
  if (had) x.focus({ preventScroll: true });
  t.classList.remove('is-act'); t.classList.add('is-stay', 'is-undo');
  position(t);
  t.classList.add('is-on');
  u.most = setTimeout(() => overdue(u), UNDO_MOST);
  if (!stays()) run(u);
}
// The time of an Undo runs while the pointer and the focus are elsewhere.
function run(u) {
  if (pending !== u || u.timer || T.matches(':hover') || T.contains(document.activeElement)) return;
  u.until = Date.now() + u.left; u.timer = setTimeout(() => { if (settle(u)) { T.classList.remove('is-on', 'is-undo'); tryRun(() => u.commit(false)); } }, u.left);
}
function hold(u) {
  if (!u || pending !== u || !u.timer) return;
  clearTimeout(u.timer); u.timer = 0; u.left = Math.max(u.until - Date.now(), UNDO_REST);
}
if (T) {
  T.addEventListener('pointerenter', () => { hold(pending); holdAction(acting); });
  T.addEventListener('focusin', () => { hold(pending); holdAction(acting); });
  T.addEventListener('pointerleave', () => { if (pending && !stays()) run(pending); if (acting) runAction(acting); });
  T.addEventListener('focusout', e => { if (!T.contains(e.relatedTarget)) setTimeout(() => { if (pending && !stays()) run(pending); if (acting) runAction(acting); }); });
}
// Two minutes on: the delete is made. The toast keeps its words and Close message, as a toast that stays does; one that
// goes by itself goes a moment later.
function overdue(u) {
  if (!settle(u)) return;
  T.classList.remove('is-undo');
  const b = T.querySelector('.toast-undo'); if (b) b.remove();
  if (!stays()) toastT = setTimeout(() => T.classList.remove('is-on'), 3200);
  tryRun(() => u.commit(false));
}
// The delete that shows with Undo is made: its time is over, Close, another toast or Undo, a question, the page left or
// hidden, Sleutel locked. The toast goes first. commit hears atOnce: true when nothing may wait for a later moment (the
// page goes or is hidden, Lock now seals what is here next): what the delete takes along is done then, not after the
// round of sync it asks for (features/projects.js, skills.js, memory.js wait for that round otherwise).
export function endUndo(atOnce = false) {
  const u = pending;
  if (!settle(u)) return;
  if (T) T.classList.remove('is-on', 'is-undo');
  tryRun(() => u.commit(atOnce === true));
}
// What a delete takes along (the names the mask found in the item, a project's files and its chats) is decided once the
// round of sync that its release asks for has ended, with an account: another device may have changed the item while
// Undo showed, and the merge in that round brings it back (an edit outweighs a delete the server never got), which this
// page cannot know before. decide(how) runs then, with how: 'merged' (that round ended well: the merge has run), or
// 'unmerged' (it stopped: offline, refused); at once with 'now' when the delete is made at once (atOnce, endUndo) or
// without sync; and with 'locked' when Sleutel is locked by then (from elsewhere: Lock now makes the delete at once):
// the settings are sealed and put away, so the names found in it stay (the mask hides more, never less).
export function afterRound(atOnce, decide) {
  const round = !atOnce && SYNC.account() && SYNC.on() && !SYNC.paused() ? SYNC.push() : null;
  const end = () => tryRun(() => decide(SYNC.paused() ? 'locked' : !round ? 'now' : SYNC.state() === 'ok' ? 'merged' : 'unmerged'));
  if (round) round.then(end, end); else end();
}
// Undo of the delete that shows: false when none does. The toast goes first, so that a toast restore() gives is seen.
export function undoNow() {
  const u = pending;
  if (!settle(u)) return false;
  T.classList.remove('is-on', 'is-undo'); clearTimeout(toastT);
  // The focus leaves the toast that went, so that what restore() draws again can take it.
  if (T.contains(document.activeElement)) document.activeElement.blur();
  Promise.resolve(tryRun(u.restore)).catch(e => console.error(e)).then(() => {
    const n = u.focusId && document.getElementById(u.focusId), a = document.activeElement, d = topDialog();
    // What had the focus at the delete gets it again, unless a dialog opened since stands over it (the palette, Settings):
    // then it goes back where it came to the toast from in that dialog. Without a dialog, the message box on a computer.
    if (usable(n) && (!d || d.contains(n))) n.focus();
    else if (a && a !== document.body && !T.contains(a)) return;
    else if (d) { if (usable(cameFrom) && d.contains(cameFrom)) cameFrom.focus(); }
    else if (!isSmall()) $('input').focus();
  });
  return true;
}
/* ---- A toast with a step of its own ---- */
// A toast whose words come with one thing to do about them (Try again, after a dictation that could not be turned into
// text: features/voice.js): the words, a button with label, and Close message, in the look and with the rules of the
// Undo toast. It stays until it is closed, replaced or used, two minutes at most; that time stops while the pointer rests
// on it or the focus is in it, and 3 s at least are left once they go. The button runs run once and closes the toast.
// It never takes the focus (when the close button of the toast before had it, the new one takes it, as toast() does),
// and a toast after it takes its place, as one does today. Sleutel locking ends it: what it offered may not outlast the
// lock. gone runs once when it ends without its step (closed, replaced, its time over, the lock), never when the step is
// used: what the step would have used can go with it (features/voice.js lets the recording go). It runs just after the
// toast ended, also when another toast took its place, so it shows no toast of its own. A toast that ended keeps no
// button of its step, nor what that button's step holds. Gives { close }, which closes it while it is still the one
// that shows.
const ACT_MOST = 120000;
let acting = null;             // { left, until, timer, gone }
function endAction(used = false) {
  const a = acting; if (!a) return false;
  acting = null; clearTimeout(a.timer);
  const gone = used ? null : a.gone; a.gone = null;
  if (gone) queueMicrotask(() => tryRun(gone));
  return true;
}
function dropAction() {
  if (!endAction() || !T) return;
  T.classList.remove('is-on', 'is-act');
  const go = T.querySelector('.toast-act'); if (go) go.remove();
}
function runAction(a) {
  if (acting !== a || a.timer || T.matches(':hover') || T.contains(document.activeElement)) return;
  a.until = Date.now() + a.left; a.timer = setTimeout(() => { if (acting === a) dropAction(); }, a.left);
}
function holdAction(a) {
  if (!a || acting !== a || !a.timer) return;
  clearTimeout(a.timer); a.timer = 0; a.left = Math.max(a.until - Date.now(), UNDO_REST);
}
export function toastAction(msg, label, run, gone = () => {}) {
  const t = T;
  if (!t) return { close() {} };
  endUndo(); endAction();
  place(); clearTimeout(toastT);
  const had = t.contains(document.activeElement);
  if (!had) focusBefore = document.activeElement;
  const a = { left: ACT_MOST, until: 0, timer: 0, gone };
  acting = a;
  const words = el('span', 'toast-text'), go = el('button', 'toast-undo toast-act'), x = closeButton();
  words.textContent = String(msg);
  go.type = 'button'; go.textContent = label;
  go.addEventListener('click', () => { if (acting !== a) return; endAction(true); closeToast(); t.classList.remove('is-act'); go.remove(); tryRun(run); });
  x.addEventListener('click', () => { if (acting === a) endAction(); closeToast(); t.classList.remove('is-act'); go.remove(); });
  t.replaceChildren(words, go, x);
  if (had) x.focus({ preventScroll: true });
  t.classList.remove('is-undo'); t.classList.add('is-stay', 'is-act');
  position(t);
  t.classList.add('is-on');
  runAction(a);
  return { close: () => { if (acting === a) dropAction(); } };
}

// A page that is left (a reload, another address) or hidden (another tab, the phone's home screen) makes the delete: the
// Undo would otherwise be lost with the page, and with it the delete's place in what goes to the server.
addEventListener('pagehide', () => endUndo(true));
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') endUndo(true); });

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
// Enter by accident does nothing. A delete that waits for its Undo is made first: what is asked (Sign out?, Delete all
// chats?) goes on from the delete, not from a toast it would hide.
export function confirmDialog(title, text, action, { danger, alt, cancel } = {}) {
  endUndo();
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
