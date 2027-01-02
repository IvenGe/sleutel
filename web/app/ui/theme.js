// Light and dark, and the fixed parts of the screen around the conversation.
import { I } from '../core/icons.js';
import { $, isSmall } from '../core/dom.js';
import { ACCT } from '../core/storage.js';
import { ALL, PROVIDERS } from '../core/providers.js';
import { app } from '../core/app.js';
import { ready, S } from '../core/settings.js';
import { claude } from '../core/claude-route.js';
import { current } from '../core/chats.js';
import { saveSettings } from '../core/save.js';
import { SYNC } from '../core/sync.js';
import { applyLook } from './appearance.js';

const sysLight = matchMedia('(prefers-color-scheme: light)');
// The colour of the browser's own bar: the background of the page in the theme that is shown.
const BAR = { dark: '#1b1a18', light: '#f4f3f0' };
// The theme, More contrast and Reduce motion as attributes of the page, which its CSS follows. 'System' leaves an
// attribute off, so that the device's own setting applies. The start script in index.html sets the same before the
// first paint; this keeps them up to date with every change, also when the device switches between light and dark.
export function applyTheme() {
  try { applyLook(); } catch {}
  const t = S.theme === 'system' ? (sysLight.matches ? 'light' : 'dark') : S.theme === 'light' ? 'light' : 'dark';
  const root = document.documentElement, L = S.look || {};
  root.dataset.theme = t;
  if (L.contrast === 'more') root.dataset.contrast = 'more'; else delete root.dataset.contrast;
  if (L.motion === 'reduce') root.dataset.motion = 'reduce'; else delete root.dataset.motion;
  const bar = document.querySelector('meta[name=theme-color]'); if (bar) bar.content = BAR[t];
}
sysLight.addEventListener('change', applyTheme);
export function paintChrome() {
  $('edClose').innerHTML = I.x;
  $('closeSide').innerHTML = I.panel; $('openSide').innerHTML = I.panel;
  $('brand').innerHTML = I.key(20) + '<span>Sleutel</span>';
  $('icoNew').innerHTML = I.plus; $('icoSearch').innerHTML = I.search; $('icoGear').innerHTML = I.gear;
  $('attach').innerHTML = I.plus; $('mic').innerHTML = I.mic; $('pnClose').innerHTML = I.x; $('setClose').innerHTML = I.x;
  $('greetMark').innerHTML = I.key(44, 1.6);
  $('kbdNew').textContent = /Mac|iPhone|iPad/.test(navigator.platform) ? '⇧⌘O' : 'Ctrl+Shift+O';
  $('modelBtn').insertAdjacentHTML('beforeend', I.chev);
}
export function paintUser() {
  const n = S.name.trim(), who = n || ACCT;
  $('userName').textContent = who || 'Settings';
  // The button at the foot of the sidebar opens Settings, whatever name it shows: it is called that, with the name after
  // it. What it says under the name (a key to add, offline) is its description (index.html).
  $('openSettings').setAttribute('aria-label', who ? `Settings, ${who}` : 'Settings');
  $('avatar').textContent = n ? n.split(/\s+/).map(p => p[0]).slice(0, 2).join('').toUpperCase() : ACCT ? ACCT[0].toUpperCase() : '?';
  const st = $('userState');
  // Claude without a key of one's own counts once this site said it offers Claude (core/claude-route.js); until then
  // nothing is claimed, and nothing is said to be missing either.
  const unsure = !S.keys.anthropic && claude.state === 'asking';
  const on = ALL.filter(p => ready(p) && !(p === 'anthropic' && unsure)), nKeys = on.length;
  st.textContent = !nKeys ? (unsure ? '' : 'Add API key') : nKeys === 1 ? (on[0] === 'local' ? 'Local model connected' : on[0] === 'anthropic' && !S.keys.anthropic ? 'Anthropic included' : PROVIDERS[on[0]].own ? `${PROVIDERS[on[0]].name} connected` : `${PROVIDERS[on[0]].name} key saved`) : `${nKeys} services connected`;
  st.classList.toggle('is-missing', !nKeys && !unsure);
  const sy = SYNC.state();
  if (sy === 'expired') { st.textContent = 'Session ended. Reload to sign in'; st.classList.add('is-missing'); }
  // Offline is what sync says after a round that got no answer, and after one the Sleutel server answered with an error
  // of its own (500 or more) or refused (400 to 499: a rate limit in front of it with 429, a firewall page with 403): then
  // the server is named, as on the Account page (core/sync-status.js), not the connection. A 507 is the server that
  // answered but has no room for the upload (a full disk, or the last room the server keeps), which the Account page says
  // in a row of its own: it is named as such, neither a server that is not answering nor a connection that is offline.
  // Offline is said only for a round that got no answer at all.
  else if (sy === 'offline' && (nKeys || unsure)) {
    const p = SYNC.problem(), n = p && Number.isFinite(p.status) ? p.status : 0;
    st.textContent = n === 507 ? 'Server has no room. Changes sync later' : n >= 500 ? 'Server not answering. Changes sync later'
      : n === 429 ? 'Server busy. Changes sync later' : n >= 400 ? 'Server refused. Changes sync later' : 'Offline. Changes sync later';
  }
  // The whole line also where a pointer rests on it (it goes on two lines when it needs them, index.html).
  st.title = st.textContent;
  $('keyHint').classList.toggle('is-on', !nKeys && !unsure);
  const h = new Date().getHours();
  const hello = h < 5 ? 'Still up' : h < 12 ? 'Good morning' : h < 18 ? 'Good afternoon' : 'Good evening';
  $('greetText').textContent = app.privateNext && !current() ? 'Private chat' : n ? `${hello}, ${n}` : hello;
}
// A closed sidebar is out of sight, and out of reach of Tab and of a screen reader as well. The focus that was in it
// goes to the button that opens it again, not to the top of the page.
export function setSide(closed) {
  const side = $('side'), had = closed && side.contains(document.activeElement);
  S.sideClosed = closed; $('app').classList.toggle('side-closed', closed); side.inert = closed;
  if (had) $('openSide').focus({ preventScroll: true });
  if (!isSmall()) saveSettings();
}
