// The screen of this device stays on while Sleutel works (Settings › General › On this device). While there is work, the
// page is in view and the switch is on, the page holds a screen wake lock, so that a phone that would dim and lock its
// screen does not stop the browser in the middle of the work. Work is a reply, its commands, a work plan or a discussion
// of agents being made (app.streaming, also while another chat is open; #thread has aria-busy="true", set by
// chat/send.js and features/plan.js), and what goes on besides them (core/app.js app.work): the answers of other models
// to the same question (features/compare.js) and a Python run in this browser (features/python.js).
// It lets go when the work is done, when the switch is turned off, and after ten quiet minutes. The quiet minutes count
// from the last change of the work itself: a change of the thread on screen, a hold of work taken or let go
// ('work-changed'), or a piece of the reply being written (app.streaming.at, set by chat/send.js and features/plan.js as
// its text, a step or a result comes, also in a chat that is not on screen). When the quiet clock runs out while that
// piece is less than ten minutes old, it starts again for the rest of those ten minutes. A reply that waits for an OK of
// a command gets no pieces, so it lets the screen turn off ten minutes after its last one; the next change asks again.
// A piece that comes after such a quiet stretch is a change too, also in a chat that is not on screen: while the reply is
// still being written, the page looks for one every minute. While the passphrase is asked (ui/lock.js #unlock: Sleutel
// is locked) nothing of the work is in sight, and the lock is let go; once it is given, the lock is asked for again while
// the work goes on.
// The browser lets go of the lock by itself when the page is hidden: once the page is in view again and still busy, it
// is asked for again. A browser that refuses, or has no wake lock at all, changes nothing and says nothing. The switch
// is kept in this browser only ('on' or 'off'; without one, on where the pointer is a finger, off elsewhere), never
// synced; nothing is sent.
import { $ } from '../core/dom.js';
import { app } from '../core/app.js';
import { on } from '../core/events.js';
import { LSK } from '../core/storage.js';
import { coarse } from '../ui/composer.js';
import { settingRow, switchEl } from '../ui/controls.js';
import { saveSetting } from '../ui/settings-save.js';

const KEY = () => LSK('keepAwake');
const QUIET_MS = 10 * 60e3, LOOK_MS = 60e3;
const can = () => !!navigator.wakeLock && typeof navigator.wakeLock.request === 'function';
export function keepAwake() {
  let v = '';
  try { v = localStorage.getItem(KEY()) || ''; } catch { /* no storage: the default */ }
  return v === 'on' ? true : v === 'off' ? false : coarse();
}
let lock = null, asking = false, quiet = false, quietT = 0;
// The end of a reply in a chat that is not open also reaches the observer: chat/send.js sets aria-busy of the thread
// and draws it again once app.streaming is null.
const busy = () => !!app.streaming || (!!$('thread') && $('thread').getAttribute('aria-busy') === 'true') || app.work.size > 0;
const locked = () => !!$('unlock') && $('unlock').open;
const wanted = () => can() && keepAwake() && busy() && !quiet && !locked() && document.visibilityState === 'visible';
// Holds the lock while it is wanted, and lets go of it once it is not. A request that comes back when the lock is no
// longer wanted is let go at once.
async function follow() {
  if (!wanted()) {
    if (lock) { const l = lock; lock = null; try { await l.release(); } catch { /* gone already */ } }
    return;
  }
  if (lock || asking) return;
  asking = true;
  try {
    const l = await navigator.wakeLock.request('screen');
    if (!wanted() || lock) { try { await l.release(); } catch { /* gone already */ } return; }
    lock = l;
    l.addEventListener('release', () => { if (lock === l) lock = null; });
  } catch { /* refused (hidden, power saving, a policy): the screen does as it always does */ } finally { asking = false; }
}
// The quiet clock ran out: it starts again for the rest of ten minutes after the last piece of the reply being written,
// else the lock goes. While that reply is still written, the page looks every minute for a piece that came since.
function quietOver() {
  const at = app.streaming && app.streaming.at, left = typeof at === 'number' ? at + QUIET_MS - Date.now() : 0;
  if (left > 0) { quietT = setTimeout(quietOver, left); return; }
  quiet = true; follow();
  const since = Date.now();
  const look = () => {
    if (!quiet || !app.streaming) return;
    if (typeof app.streaming.at === 'number' && app.streaming.at > since) changed(); else quietT = setTimeout(look, LOOK_MS);
  };
  if (app.streaming) quietT = setTimeout(look, LOOK_MS);
}
// A change of the thread, or of the work ('work-changed'): the 10 quiet minutes start again. The clock above the steps of
// a reply in the making (ui/steps.js) ticks every second and is no change of the work.
function changed(records) {
  if (records && records.every(r => { const n = r.target.nodeType === 1 ? r.target : r.target.parentElement; return !!n && !!n.closest('.is-timed'); })) return;
  quiet = false; clearTimeout(quietT);
  quietT = setTimeout(quietOver, QUIET_MS);
  follow();
}
// Started by main.js once its listeners are in place.
export function watchAwake() {
  const th = $('thread'); if (!th) return;
  new MutationObserver(changed).observe(th, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ['aria-busy'] });
  document.addEventListener('visibilitychange', follow);
  // The passphrase asked or given: the lock follows at once (Lock now, the lock when idle, a lock from another device).
  const ask = $('unlock'); if (ask) new MutationObserver(() => follow()).observe(ask, { attributes: true, attributeFilter: ['open'] });
  on('work-changed', () => changed());
  changed();
}
// Its row in Settings › General › On this device (main.js), saved as every setting is (ui/settings-save.js, with Undo),
// but in this browser only (local: the foot never says that it syncs later). Without a wake lock in this browser the
// switch cannot be turned on.
const AWAKE = { label: 'Keep the screen on while Sleutel works', local: true, el: { id: 'keepAwake' }, get: () => can() && keepAwake(),
  set: v => { try { localStorage.setItem(KEY(), v ? 'on' : 'off'); } catch { /* not kept: the default holds */ } follow(); } };
export const awakeRow = () => settingRow({ name: AWAKE.label,
  desc: can() ? 'While a reply, its commands or a work plan are being made, the screen of this device stays on, so the browser does not stop them. It turns off as usual once they are done, or after 10 minutes without anything new.'
    : 'This browser cannot keep the screen on.',
  control: switchEl({ id: 'keepAwake', checked: AWAKE.get(), disabled: !can(), onChange: v => saveSetting(AWAKE, v) }) }).row;
