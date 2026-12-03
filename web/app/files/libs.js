// Libraries that are only fetched when a file is made with them.
import { el } from '../core/dom.js';
import { LIBS } from '../chat/system.js';

/* ---- shared helpers for the other formats ---- */
const loaded = {};
export const loadScript = url => loaded[url] || (loaded[url] = new Promise((ok, no) => { const sc = el('script'); sc.src = url; sc.onload = ok; sc.onerror = () => { delete loaded[url]; sc.remove(); no(new Error('load')); }; document.head.appendChild(sc); }));
export const loadLib = async kind => { for (const u of LIBS[kind]) await loadScript(u); };
