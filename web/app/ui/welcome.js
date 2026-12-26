// The welcome of an account without chats, under the greeting of the start screen: where its chats are kept, and a few
// ways to start. Once it is hidden, or a saved chat is seen, it never comes back in this browser for this account.
import { $, el, isSmall } from '../core/dom.js';
import { I } from '../core/icons.js';
import { app } from '../core/app.js';
import { on } from '../core/events.js';
import { LSK } from '../core/storage.js';
import { S } from '../core/settings.js';
import { SYNC } from '../core/sync.js';
import { installApp, isStandalone } from './install.js';
import { menuEl } from './menu.js';
import { nowOpen } from './navigation.js';

// The plain word 'hidden', written and read as it is (core/storage.js read() would parse it as JSON).
const KEY = LSK('welcome');
const hidden = () => { try { return localStorage.getItem(KEY) === 'hidden'; } catch { return false; } };
const hideForGood = () => { try { localStorage.setItem(KEY, 'hidden'); } catch {} };
// starters: lines of the + menu that main.js hands over (functions of what is open, as the + menu has them); the last
// one is the computer, shown only once sandbox() gave the server's status of the sandbox (sandbox/api.js sbxLoad).
// computer: null while that was not asked, then whether the server has the sandbox.
// gone: put away for good, so that nothing is asked again at the next change of the screen.
let starters = null, sandbox = () => Promise.resolve(null), computer = null, heard = false, drawn = '', gone = false, watch = null;
const locked = () => !!S.lock && !app.vaultKey;
// Whether it is known that this account has no chat. With an account (also before the server has said who signed in)
// only after the first pull of this page load, so that a new device of an account with chats does not show it for a
// moment; without one, once the page has heard from the server that nobody signed in (the first sign-in reloads the
// page before that).
const known = () => (SYNC.account() ? SYNC.fresh() : heard);

export function setWelcome({ starters: list, sandbox: ask }) {
  starters = list; sandbox = ask;
  watch = new MutationObserver(paint); watch.observe($('main'), { attributes: true, attributeFilter: ['class'] });
  paint();
}
on('sync-state-changed', () => { heard = true; paint(); });
on('data-changed', () => paint());
on('chats-deleted', () => paint());
on('keys-emptied', () => paint());
on('unlocked', () => paint());

// Shows the welcome while it has its place, and takes it away when not; a saved chat puts it away for good. It is drawn
// anew only when what it says changes, so that a button keeps the focus.
function paint() {
  if (!starters || gone) return;
  const saved = (app.chats || []).some(c => !c.private), box = $('welcome');
  if (saved) hideForGood();
  if (saved || hidden()) { gone = true; watch.disconnect(); if (box) box.remove(); return; }
  if (locked() || app.privateNext || !known()) { if (box) box.remove(); drawn = ''; return; }
  if (computer === null && SYNC.on()) { computer = false; sandbox().then(st => { computer = !!st; if (computer) paint(); }, () => {}); }
  const acct = SYNC.account(), open = nowOpen();
  const where = (acct ? `Your chats are kept on this Sleutel server, signed in as ${acct}.` : 'Your chats are kept in this browser.')
    + (S.lock ? ' They are encrypted with your passphrase.' : '');
  const lines = [...(computer ? starters : starters.slice(0, -1)).flatMap(entry => [].concat(entry(open) || [])),
    ...(isStandalone() ? [] : [{ label: 'Install as an app', icon: I.install, run: installApp }])].filter(x => x && x.label && x.run);
  const made = JSON.stringify([where, lines.map(x => x.label)]);
  if (box && made === drawn) return;
  drawn = made;
  const had = box && box.contains(document.activeElement) ? document.activeElement.textContent.trim() : null;
  const w = el('div', 'welcome'); w.id = 'welcome';
  const p = el('p', 'welcome-where'); p.textContent = where;
  const start = el('p', 'welcome-start'); start.id = 'welcomeStart'; start.textContent = 'Start with:';
  const row = el('div', 'welcome-starters'); row.setAttribute('role', 'group'); row.setAttribute('aria-labelledby', start.id);
  for (const x of lines) {
    const b = el('button', 'welcome-btn'); b.type = 'button';
    if (x.icon) b.insertAdjacentHTML('beforeend', x.icon);
    const t = el('span'); t.textContent = x.label; b.appendChild(t);
    // A line that opens a menu (Add to project, Computer) says so, as in the + menu. That menu opens at the + button: Esc,
    // and a dialog that one of its lines opens, give the focus back to this starter instead.
    if (x.menu) b.setAttribute('aria-haspopup', 'menu');
    b.addEventListener('click', () => { x.run(); if (x.menu && menuEl && menuEl._anchor === $('attach')) menuEl._returnTo = b; });
    row.appendChild(b);
  }
  const hide = el('button', 'welcome-hide'); hide.type = 'button'; hide.textContent = 'Hide'; hide.setAttribute('aria-label', 'Hide the welcome');
  hide.addEventListener('click', () => { hideForGood(); paint(); if (!isSmall()) $('input').focus(); });
  w.append(p, start, row, hide);
  if (box) box.replaceWith(w); else $('homeSub').after(w);
  if (had) { const again = [...w.querySelectorAll('button')].find(b => b.textContent.trim() === had); if (again) again.focus({ preventScroll: true }); }
}
