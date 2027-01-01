// The screen of this device stays on while Sleutel works (Settings › General › On this device): while a reply, its
// commands, a work plan or a discussion of agents are being made (#thread has aria-busy="true": chat/send.js and
// features/plan.js set it; or app.streaming, while another chat is open and its thread is not busy), the page is in view
// and the switch is on, the page holds a screen wake lock, so that a phone that would dim and lock its screen does not
// stop the browser in the middle of the work. It lets go when the work is done, when the switch is turned off, and 10
// minutes after the thread last changed (a reply that
// waits for an OK of a command lets the screen turn off; the next change of the thread asks again). The browser lets go
// of it by itself when the page is hidden: once the page is in view again and still busy, it is asked for again. A
// browser that refuses, or has no wake lock at all, changes nothing and says nothing. The switch is kept in this browser
// only ('on' or 'off'; without one, on where the pointer is a finger, off elsewhere), never synced; nothing is sent.
import { $ } from '../core/dom.js';
import { app } from '../core/app.js';
import { LSK } from '../core/storage.js';
import { coarse } from '../ui/composer.js';
import { settingRow, switchEl } from '../ui/controls.js';
import { saveSetting } from '../ui/settings-save.js';

const KEY = () => LSK('keepAwake');
const QUIET_MS = 10 * 60e3;
const can = () => !!navigator.wakeLock && typeof navigator.wakeLock.request === 'function';
export function keepAwake() {
  let v = '';
  try { v = localStorage.getItem(KEY()) || ''; } catch { /* no storage: the default */ }
  return v === 'on' ? true : v === 'off' ? false : coarse();
}
let lock = null, asking = false, quiet = false, quietT = 0;
// The end of a reply in a chat that is not open also reaches the observer: chat/send.js sets aria-busy of the thread
// and draws it again once app.streaming is null.
const busy = () => !!app.streaming || (!!$('thread') && $('thread').getAttribute('aria-busy') === 'true');
const wanted = () => can() && keepAwake() && busy() && !quiet && document.visibilityState === 'visible';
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
// A change of the thread: the 10 quiet minutes start again. The clock above the steps of a reply in the making (ui/
// steps.js) ticks every second and is no change of the work.
function changed(records) {
  if (records && records.every(r => { const n = r.target.nodeType === 1 ? r.target : r.target.parentElement; return !!n && !!n.closest('.is-timed'); })) return;
  quiet = false; clearTimeout(quietT);
  quietT = setTimeout(() => { quiet = true; follow(); }, QUIET_MS);
  follow();
}
// Started by main.js once its listeners are in place.
export function watchAwake() {
  const th = $('thread'); if (!th) return;
  new MutationObserver(changed).observe(th, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ['aria-busy'] });
  document.addEventListener('visibilitychange', follow);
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
