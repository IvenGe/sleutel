// Small helpers for the page: find an element, make one, escape text for HTML, write the day of the device.

export const $ = id => document.getElementById(id);
export const el = (tag, cls, html) => { const e = document.createElement(tag); if (cls) e.className = cls; if (html != null) e.innerHTML = html; return e; };
export const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
// A phone: a narrow window, or a short one with a touch screen (a phone held sideways, 844x390), which index.html lays out
// as a phone too (script#startSide and the improve3 CSS): the sidebar opens over the chat and Settings shows its list.
// SMALL is that query, for a page that follows the change of it (matchMedia(SMALL).addEventListener('change', ...)).
export const SMALL = '(max-width:820px), (pointer:coarse) and (max-height:500px)';
export const isSmall = () => matchMedia(SMALL).matches;
// The day of a moment on this device's calendar, as 2027-01-01, for the names of files: the day the person sees, also
// in the hours after midnight when UTC (toISOString) is still on the day before, or west of it already on the next one.
export const localDay = (t = Date.now()) => { const d = new Date(t), two = n => String(n).padStart(2, '0'); return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`; };
export const esc = s => s.replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
