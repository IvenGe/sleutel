// Appearance: accent colour, text size and the like.
import { el } from '../core/dom.js';
import { S } from '../core/settings.js';
import { saveSettings } from '../core/save.js';
import { pbtn } from './panel.js';
import { applyTheme } from './theme.js';
import { installApp, isStandalone } from './install.js';
import { openSettingsAt, refreshTab } from './settings-pages.js';

const ACCENTS = { gold: ['#d2a95a', '#8a6316'], blue: ['#7aa7f7', '#2c5fc4'], green: ['#62c08f', '#1d7a4b'], purple: ['#b394f2', '#6a43c4'], coral: ['#ee8e6f', '#b9502f'], gray: ['#bdb9b0', '#55524c'] };
const hexA = (h, a) => `rgba(${parseInt(h.slice(1, 3), 16)},${parseInt(h.slice(3, 5), 16)},${parseInt(h.slice(5, 7), 16)},${a})`;
export function applyLook() {
  const L = S.look || {}; let css = '';
  const a = L.accent && L.accent !== 'gold' && ACCENTS[L.accent];
  if (a) css += `:root{--accent:${a[0]};--accent-soft:${hexA(a[0], .15)};--accent-ink:#151515}:root[data-theme="light"]{--accent:${a[1]};--accent-soft:${hexA(a[1], .12)};--accent-ink:#ffffff}`;
  if (L.font === 'sans') css += '.prose,.prose h1,.prose h2,.prose h3,.prose h4,.greet,.cmp-body{font-family:var(--sans)}';
  const fs = { small: 15.5, large: 19, xl: 21 }[L.size]; if (fs) css += `.prose{font-size:${fs}px}.bubble{font-size:${fs - 1.5}px}#input{font-size:${Math.max(16, fs - 1.5)}px}`;
  const w = { wide: '62rem', full: 'none' }[L.width]; if (w) css += `.thread{max-width:${w}}.composer-wrap{max-width:${w === 'none' ? 'none' : '64rem'}}`;
  if (L.density === 'compact') css += '.thread{gap:12px}.prose{line-height:1.5}.chat-link{height:30px}.prose p{margin:.5em 0}';
  let st = document.getElementById('lookCss'); if (!st) { st = document.createElement('style'); st.id = 'lookCss'; document.head.appendChild(st); }
  st.textContent = css;
}
applyLook();
export function openAppearance() { openSettingsAt(appearanceSettings.box); }
// What stands on the Appearance page of Settings: a box filled by fillAppearance.
export const appearanceSettings = { box: 'setLook', fill: fillAppearance };
export function fillAppearance(body) {
  body.textContent = ''; {
    const L = S.look || (S.look = {});
    const group = (label, cur, opts, set) => {
      const w = el('div', 'field'), lab = el('label'), row = el('div', 'seg'); lab.textContent = label;
      opts.forEach(([v, name, sw]) => { const b = el('button', 'seg-btn' + (cur === v ? ' is-on' : '')); b.type = 'button'; if (sw) { const d = el('span', 'swatch'); d.style.background = sw; b.appendChild(d); } b.appendChild(document.createTextNode(name)); b.addEventListener('click', () => { set(v); saveSettings(); applyTheme(); refreshTab(); }); row.appendChild(b); });
      w.append(lab, row); body.appendChild(w);
    };
    const look = (key, def) => [L[key] || def, v => { if (v === def) delete L[key]; else L[key] = v; }];
    group('Theme', S.theme, [['dark', 'Dark'], ['light', 'Light'], ['system', 'Match system']], v => { S.theme = v; });
    group('Accent colour', ...(([c, s]) => [c, Object.entries(ACCENTS).map(([k, x]) => [k, k[0].toUpperCase() + k.slice(1), x[document.documentElement.dataset.theme === 'light' ? 1 : 0]]), s])(look('accent', 'gold')));
    group('Font of replies', ...(([c, s]) => [c, [['serif', 'Serif'], ['sans', 'Sans-serif']], s])(look('font', 'serif')));
    group('Text size', ...(([c, s]) => [c, [['small', 'Small'], ['normal', 'Normal'], ['large', 'Large'], ['xl', 'Extra large']], s])(look('size', 'normal')));
    group('Width of the chat', ...(([c, s]) => [c, [['normal', 'Normal'], ['wide', 'Wide'], ['full', 'Full width']], s])(look('width', 'normal')));
    group('Spacing', ...(([c, s]) => [c, [['comfortable', 'Comfortable'], ['compact', 'Compact']], s])(look('density', 'comfortable')));
    const n = el('p', 'pn-note'); n.textContent = 'Changes apply right away and are saved with your settings, so your other devices look the same.'; body.appendChild(n);
    if (!isStandalone()) { const h = el('div', 'set-sub'); h.textContent = 'Install as an app'; const t = el('p', 'pn-note'); t.textContent = 'Put Sleutel on your home screen or in your computer\'s app list. It opens in its own window and also without a connection.'; body.append(h, t, pbtn('Install Sleutel', installApp, 'btn')); }
  }
}
// Its part of Settings (Appearance › Accessibility: motion, contrast, popups). What it shows comes later; until then
// its section is left out.
export const accessibilitySettings = { box: 'setAccess' };
