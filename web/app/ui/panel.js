// A side panel with a title and a body, for the features that need room.
import { $, el } from '../core/dom.js';

export function openPanel(title, fill) { const d = $('panel'); $('pnTitle').textContent = title; const b = $('pnBody'); b.textContent = ''; fill(b); if (!d.open) d.showModal(); }
export const pbtn = (label, fn, cls = 'btn') => { const b = el('button', cls); b.type = 'button'; b.textContent = label; b.addEventListener('click', fn); return b; };
