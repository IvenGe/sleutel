// Small helpers for the page: find an element, make one, escape text for HTML.

export const $ = id => document.getElementById(id);
export const el = (tag, cls, html) => { const e = document.createElement(tag); if (cls) e.className = cls; if (html != null) e.innerHTML = html; return e; };
export const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
export const isSmall = () => matchMedia('(max-width:820px)').matches;
export const esc = s => s.replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
