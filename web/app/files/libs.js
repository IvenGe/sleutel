// Libraries that are only fetched when a file is made with them.
import { el } from '../core/dom.js';
import { LIBS } from '../chat/system.js';

/* ---- shared helpers for the other formats ---- */
const loaded = {};
export const loadScript = url => loaded[url] || (loaded[url] = new Promise((ok, no) => { const sc = el('script'); sc.src = url; sc.onload = ok; sc.onerror = () => { delete loaded[url]; sc.remove(); no(new Error('load')); }; document.head.appendChild(sc); }));
export const loadLib = async kind => { for (const u of LIBS[kind]) await loadScript(u); };
// A file fetched as bytes, once (a font for a PDF). A failed fetch is tried again the next time.
const fetched = {};
export const loadBytes = url => fetched[url] || (fetched[url] = fetch(url).then(r => { if (!r.ok) throw new Error('load'); return r.arrayBuffer(); }).then(b => new Uint8Array(b))
  .catch(() => { delete fetched[url]; throw new Error('load'); }));
