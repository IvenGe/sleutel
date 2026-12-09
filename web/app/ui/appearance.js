// Appearance: the theme, the accent colour, the text of the replies, and what makes the page easier to use (motion,
// contrast, how long a message at the edge of the screen stays, and the scroll when you send).
import { el } from '../core/dom.js';
import { I } from '../core/icons.js';
import { S } from '../core/settings.js';
import { applyTheme } from './theme.js';
import { segEl, selectEl, settingRow, switchEl } from './controls.js';
import { saveSetting } from './settings-save.js';
import { openSettingsAt } from './settings-pages.js';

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

// A setting of S.look, which is made only once something differs from its default: a value that is set back to its
// default is taken out again, so that settings that were never changed stay as they were. apply shows the change.
const lookSetting = (key, def, label, id, apply = applyTheme) => ({
  label, el: { id },
  get: () => (S.look && S.look[key] !== undefined ? S.look[key] : def),
  set: v => { if (v === def) { if (S.look) delete S.look[key]; } else (S.look || (S.look = {}))[key] = v; apply(); },
});
const THEME = { label: 'Theme', el: { id: 'lookTheme-on' }, get: () => S.theme, set: v => { S.theme = v; applyTheme(); } };
const ACCENT = lookSetting('accent', 'gold', 'Accent colour', 'lookAccent-on');
const FONT = lookSetting('font', 'serif', 'Font of replies', 'lookFont-on');
const SIZE = lookSetting('size', 'normal', 'Text size', 'lookSize-on');
const WIDTH = lookSetting('width', 'normal', 'Width of the chat', 'lookWidth-on');
const DENSITY = lookSetting('density', 'comfortable', 'Spacing', 'lookDensity-on');
const MOTION = lookSetting('motion', 'system', 'Motion', 'lookMotion-on');
const CONTRAST = lookSetting('contrast', 'system', 'Contrast', 'lookContrast-on');
// How long a toast stays (ui/toast.js reads it when it shows one), and whether sending scrolls (chat/send.js).
const POPUPS = lookSetting('popups', 'auto', 'Popups', 'lookPopups', () => {});
const SCROLL = lookSetting('scrollOnSend', true, 'Scroll to the bottom on send', 'lookScroll', () => {});

// A group of choices that saves the one picked. The button of the choice that is made carries the id the setting names,
// so that Undo gives the focus back to it (ui/settings-save.js).
function choices(id, setting, options, icons) {
  const mark = g => {
    const was = g.querySelector('#' + id + '-on'), on = g.querySelector('[aria-checked="true"]');
    if (was) was.removeAttribute('id');
    if (on) on.id = id + '-on';
  };
  const g = segEl({ id, value: setting.get(), options, icons, onChange: v => { mark(g); saveSetting(setting, v); } });
  mark(g);
  return g;
}
// A colour dot of the accent, in the colour of the theme that is shown (CSS picks one of the two).
const swatch = ([dark, light]) => { const s = el('span', 'swatch look-swatch'); s.style.setProperty('--sw', dark); s.style.setProperty('--sw-light', light); return s; };
const named = k => k[0].toUpperCase() + k.slice(1);
const row = (name, desc, control) => settingRow({ name, desc, control }).row;

// What stands on the Appearance page of Settings: the look, and below it what makes the page easier to use.
export const appearanceSettings = { box: 'setLook', holds: [/^look(Theme|Accent|Font|Size|Width|Density)/], fill: fillAppearance };
function fillAppearance(box) {
  box.textContent = '';
  box.append(
    row('Theme', 'Dark, light, or the same as your device.', choices('lookTheme', THEME, [['dark', 'Dark', I.moon], ['light', 'Light', I.sun], ['system', 'System', I.monitor]])),
    row('Accent colour', 'The colour of buttons, links and marks.', choices('lookAccent', ACCENT, Object.entries(ACCENTS).map(([k, c]) => [k, named(k), swatch(c)]), true)),
    row('Font of replies', 'Serif reads like a book, sans-serif like a screen.', choices('lookFont', FONT, [['serif', 'Serif'], ['sans', 'Sans-serif']])),
    row('Text size', 'Replies and the message box.', choices('lookSize', SIZE, [['small', 'Small'], ['normal', 'Normal'], ['large', 'Large'], ['xl', 'Extra large']])),
    row('Width of the chat', 'How wide the conversation runs on a large screen.', choices('lookWidth', WIDTH, [['normal', 'Normal'], ['wide', 'Wide'], ['full', 'Full width']])),
    row('Spacing', 'Room between messages and lines.', choices('lookDensity', DENSITY, [['comfortable', 'Comfortable'], ['compact', 'Compact']])));
}
// Appearance › Accessibility: motion, contrast, how long messages stay, and the scroll when you send.
export const accessibilitySettings = { box: 'setAccess', holds: [/^look(Motion|Contrast|Popups|Scroll)/], fill: fillAccess };
function fillAccess(box) {
  box.textContent = '';
  box.append(
    row('Motion', 'Reduce animations and moving parts, or follow your device.', choices('lookMotion', MOTION, [['system', 'System'], ['reduce', 'Reduce']])),
    row('Contrast', 'Stronger text and lines, or follow your device.', choices('lookContrast', CONTRAST, [['system', 'System'], ['more', 'More']])),
    row('Popups', 'Short messages at the edge of the screen go away by themselves, or stay until you close them.',
      selectEl({ id: 'lookPopups', value: POPUPS.get(), options: [['auto', 'Go away by themselves'], ['stay', 'Stay until closed']], onChange: v => saveSetting(POPUPS, v) })),
    row('Scroll to the bottom on send', 'Jump to your new message when you send it; off keeps your place in the chat.',
      switchEl({ id: 'lookScroll', checked: SCROLL.get(), onChange: v => saveSetting(SCROLL, v) })));
}
