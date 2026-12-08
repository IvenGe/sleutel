// The installable app: the install prompt, the service worker, and the shortcuts of the app icon.
import { el } from '../core/dom.js';
import { app } from '../core/app.js';
import { toast } from './toast.js';
import { openPanel } from './panel.js';
import { newChat, renderAll } from './navigation.js';

let installEvt = null;
window.addEventListener('beforeinstallprompt', e => { e.preventDefault(); installEvt = e; });
window.addEventListener('appinstalled', () => { installEvt = null; toast('Sleutel is installed'); });
export const isStandalone = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
const isIos = () => /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
export async function installApp() {
  if (installEvt) { const ev = installEvt; installEvt = null; ev.prompt(); try { await ev.userChoice; } catch {} return; }
  openPanel('Install Sleutel', b => { const p = el('p', 'pn-note'); p.style.fontSize = '15px';
    p.textContent = isStandalone() ? 'Sleutel is already running as an installed app.' : isIos() ? 'In Safari: tap the Share button (the square with the arrow), then “Add to Home Screen”.' : 'In Chrome or Edge: open the browser menu (⋮) and choose “Install Sleutel” or “Add to Home screen”. On a computer you can also click the install icon at the right of the address bar.';
    b.appendChild(p); });
}
if ('serviceWorker' in navigator && location.protocol === 'https:') window.addEventListener('load', () => navigator.serviceWorker.register('/sw.js').catch(() => {}));
setTimeout(() => { try { const qp = new URLSearchParams(location.search); if (qp.has('private') || qp.has('new')) { newChat(); if (qp.has('private')) { app.privateNext = true; renderAll(); } history.replaceState(null, '', location.pathname); } } catch {} }, 0);
// Its part of Settings (General › This app: installing Sleutel as an app). What it shows comes later; until then its
// section is left out.
export const installSettings = { box: 'setInstall' };
