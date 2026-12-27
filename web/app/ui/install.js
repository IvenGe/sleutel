// The installable app: the install prompt, its row in Settings, the service worker, the shortcuts of the app icon, the
// address that opens one chat (?chat=<id>, from a notification when no window of Sleutel was open), and the words shared
// to Sleutel from another app (the share target of manifest.webmanifest).
import { $, el } from '../core/dom.js';
import { app } from '../core/app.js';
import { on } from '../core/events.js';
import { toast } from './toast.js';
import { openPanel } from './panel.js';
import { newChat, openChat, renderAll } from './navigation.js';
import { autosize } from './composer.js';
import { settingRow } from './controls.js';
import { refreshPart } from './settings-pages.js';

// installed: Sleutel was installed from this tab, which itself stays a tab of the browser.
let installEvt = null, installed = false;
window.addEventListener('beforeinstallprompt', e => { e.preventDefault(); installEvt = e; });
window.addEventListener('appinstalled', () => { installEvt = null; installed = true; toast('Sleutel is installed'); refreshPart(installSettings.box); });
export const isStandalone = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
export const isIos = () => /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
export async function installApp() {
  if (installEvt) { const ev = installEvt; installEvt = null; ev.prompt(); try { await ev.userChoice; } catch {} return; }
  openPanel('Install Sleutel', b => { const p = el('p', 'pn-note'); p.style.fontSize = '15px';
    p.textContent = isStandalone() ? 'Sleutel is already running as an installed app.' : isIos() ? 'In Safari: tap the Share button (the square with the arrow), then “Add to Home Screen”.' : 'In Chrome or Edge: open the browser menu (⋮) and choose “Install Sleutel” or “Add to Home screen”. On a computer you can also click the install icon at the right of the address bar.';
    b.appendChild(p); });
}
if ('serviceWorker' in navigator && location.protocol === 'https:') window.addEventListener('load', () => navigator.serviceWorker.register('/sw.js').catch(() => {}));
// Words shared from another app (a phone's Share): /?shared_title=…&shared_text=…&shared_url=…. The address is cleaned as
// soon as this module runs, before the page asks the server anything (main.js signs in after the modules ran): a request
// names the address of the page in its Referer (web/sw.js also tells the page of a share to name only this site there),
// and a reload does not bring the words twice.
const SHARED = ['shared_title', 'shared_text', 'shared_url'];
const sharedQ = (() => { try {
  const qp = new URLSearchParams(location.search);
  if (!SHARED.some(n => qp.has(n))) return null;
  history.replaceState(null, '', location.pathname);
  return qp;
} catch { return null; } })();
setTimeout(() => { try {
  const qp = new URLSearchParams(location.search);
  if (sharedQ) { const words = sharedWords(sharedQ); afterUnlock(() => putShared(words)); return; }
  if (qp.has('private') || qp.has('new')) { newChat(); if (qp.has('private')) { app.privateNext = true; renderAll(); } history.replaceState(null, '', location.pathname); }
} catch {} }, 0);
setTimeout(() => { try { const id = new URLSearchParams(location.search).get('chat'); if (id) { history.replaceState(null, '', location.pathname); openWhenThere(id); } } catch {} }, 0);
// The shared words open a new chat with them in its box, after what was written there and not sent, once Sleutel is
// unlocked; they become its draft, as typed words do, and nothing is sent until Send is pressed. They go in as the text of
// the box, never as markup.
// The words, trimmed and one per line: a link that the text holds already, and a title that the text starts with (apps
// often put the title, or the link, in the text as well), are left out.
function sharedWords(qp) {
  const [title, text, url] = SHARED.map(n => (qp.get(n) || '').trim());
  return [title && !text.startsWith(title) ? title : '', text, url && !text.includes(url) ? url : ''].filter(Boolean).join('\n');
}
function putShared(words) {
  newChat();
  const box = $('input'), own = box.value.trimEnd();
  if (words) box.value = own.trim() ? `${own}\n\n${words}` : words;
  autosize(); box.focus(); box.setSelectionRange(box.value.length, box.value.length);
}
// Runs fn once Sleutel can be used: at once, or once the passphrase dialog (#unlock) closed and stayed closed (closed
// while Sleutel is still locked, it opens again: ui/lock.js).
function afterUnlock(fn) {
  const lock = document.getElementById('unlock');
  if (!(lock && lock.open)) { fn(); return; }
  const closed = () => setTimeout(() => { if (lock.open) return; lock.removeEventListener('close', closed); fn(); }, 0);
  lock.addEventListener('close', closed);
}
// Opens chat id in front of everything but a question: Settings closes. A chat that this browser does not have yet
// opens when it arrives: with a pull from the server ('data-changed'), or once the chats are unlocked (the passphrase
// dialog #unlock closes). It is waited for half a minute from the moment Sleutel can be used (after the unlock, on a
// locked page), and no longer once the person went on meanwhile: another chat opened, or the message box changed.
export function openWhenThere(id) {
  const dlg = document.getElementById('settings'); if (dlg && dlg.open) dlg.close();
  const go = () => { if (!(app.chats || []).some(c => c.id === id)) return false; openChat(id); return true; };
  if (go()) return;
  const lock = document.getElementById('unlock'), box = document.getElementById('input');
  const now = () => ({ chat: app.currentId, text: box ? box.value : '', files: (app.pendingFiles || []).length });
  let was = now();
  const moved = () => app.currentId !== was.chat || (box ? box.value : '') !== was.text || (app.pendingFiles || []).length !== was.files;
  // locked: Sleutel was locked when this began, and its unlock is not taken in yet.
  let late = 0, over = false, locked = !!(lock && lock.open);
  const stop = () => { over = true; off(); clearTimeout(late); if (lock) lock.removeEventListener('close', unlocked); };
  // The dialog says it closed with the next frame the browser draws, which can come after the news of the pull that
  // unlocking starts: news that come once it is closed take the unlock in first.
  const again = () => { if (over) return; if (locked && !lock.open) unlocked(); else if (moved() || go()) stop(); };
  const count = () => { clearTimeout(late); late = setTimeout(stop, 30000); };
  // At the unlock the chat opens if it is here, in place of the chat that the unlock brings back (ui/lock.js): that is
  // not the person going on. Else the person is where the unlock left them, and it opens when it comes.
  const unlocked = () => { locked = false; if (!over && go()) { stop(); return; } was = now(); if (!over) count(); };
  const off = on('data-changed', again);
  if (lock) lock.addEventListener('close', unlocked);
  if (!(lock && lock.open)) count();
}
// Its part of Settings (General › This app): installing Sleutel as an app, only while it is not installed. An installed
// Sleutel leaves the box empty, and with it the section is left out.
export const installSettings = { box: 'setInstall', holds: ['installApp'], fill: box => {
  box.textContent = '';
  if (!installed && !isStandalone()) box.appendChild(settingRow({ name: 'Install as an app', desc: 'Sleutel opens in its own window and also works without a connection.',
    control: { label: 'Install', id: 'installApp', run: installApp } }).row);
} };
