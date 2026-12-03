// The pages of the Settings dialog.
import { I } from '../core/icons.js';
import { $, el } from '../core/dom.js';
import { app } from '../core/app.js';
import { SYNC } from '../core/sync.js';
import { fillVoice } from '../features/voice.js';
import { fillMemory } from '../features/memory.js';
import { fillCosts } from '../features/costs.js';
import { fillTasks } from '../features/tasks.js';
import { fillShares } from '../features/shares.js';
import { fillSandbox } from '../sandbox/settings.js';
import { fillAppearance } from './appearance.js';
import { openSettings } from './settings.js';

export let setTab = 'general'; app.setTabNext = null;
const SET_TABS = [
  ['general', 'General', () => I.gear, 'Your name, instructions for every chat, replies and voice.'],
  ['models', 'Models & keys', () => I.key(16, 1.8), 'The AI services you use and the model on your own computer.'],
  ['look', 'Appearance', () => I.palette, 'Theme, colour, text size and width.'],
  ['memory', 'Memory', () => I.brain, 'What Sleutel remembers about you across chats.'],
  ['usage', 'Usage & costs', () => I.coin, 'What your use of the AI services costs.'],
  ['auto', 'Automation', () => I.clock, 'The sandbox computer and its environments, scheduled tasks and shared links.'],
  ['privacy', 'Privacy & data', () => I.shield, 'Encryption, backups and deleting your chats.'],
  ['account', 'Account', () => I.globe, 'Your account and sync between devices.'],
];
const DYNAMIC_TABS = ['look', 'memory', 'usage', 'auto'];
(function buildSettingsTabs() {
  const dlg = $('settings'), body = dlg.querySelector('.dlg-body'), wrap = el('div', 'set-wrap'), nav = el('nav', 'set-tabs');
  nav.id = 'setTabs'; nav.setAttribute('role', 'tablist'); nav.setAttribute('aria-label', 'Settings pages');
  body.classList.add('set-body'); body.replaceWith(wrap); wrap.append(nav, body);
  const field = id => $(id) && $(id).closest('.field');
  const nameF = field('fName'), themeF = field('fTheme'), pair = nameF.closest('.two');
  const voiceF = el('div', 'field'); voiceF.id = 'setVoice';
  const box = id => { const d = el('div'); d.id = id; return d; };
  const parts = {
    general: [nameF, field('fSystem'), $('fMax').closest('.two'), field('fFiles'), voiceF],
    models: [field('keyBlocks'), field('fLocal')],
    look: [box('setLook'), themeF],
    memory: [box('setMemory')],
    usage: [box('setUsage')],
    auto: [(() => { const h = el('div', 'set-sub'); h.textContent = 'Sandbox computer'; return h; })(), box('setSandbox'), (() => { const h = el('div', 'set-sub'); h.textContent = 'Scheduled tasks'; return h; })(), box('setTasks'), (() => { const h = el('div', 'set-sub'); h.textContent = 'Shared links'; return h; })(), box('setShares')],
    privacy: [field('lockRow'), field('exportBtn')],
    account: [$('acctField')],
  };
  themeF.hidden = true;
  body.querySelectorAll('hr.rule').forEach(x => x.remove());
  SET_TABS.forEach(([id, label, icon, intro]) => {
    const b = el('button', 'set-tab', icon()); b.type = 'button'; b.id = 'tab-' + id; b.setAttribute('role', 'tab'); b.appendChild(document.createTextNode(label));
    b.addEventListener('click', () => showTab(id)); nav.appendChild(b);
    const sec = el('section', 'set-sec'); sec.dataset.tab = id; sec.setAttribute('role', 'tabpanel');
    const h = el('h3'); h.textContent = label; const p = el('p', 'set-intro'); p.textContent = intro; sec.append(h, p);
    parts[id].forEach(n => n && sec.appendChild(n)); body.appendChild(sec);
  });
  if (pair && !pair.children.length) pair.remove();
  nameF.style.maxWidth = '420px';
  $('acctField').hidden = false;   // the Account tab is hidden instead when there is no account
})();
function paintTabs() {
  const acct = SYNC.on();
  $('tab-account').hidden = !acct;
  if (!acct && setTab === 'account') setTab = 'general';
}
export function refreshTab() {
  const t = setTab;
  if (t === 'look') fillAppearance($('setLook'));
  else if (t === 'memory') fillMemory($('setMemory'));
  else if (t === 'usage') fillCosts($('setUsage'));
  else if (t === 'auto') { fillSandbox($('setSandbox')); fillTasks($('setTasks')); fillShares($('setShares')); }
  else if (t === 'general') fillVoice($('setVoice'));
}
export function showTab(t) {
  paintTabs();
  if (t === 'account' && $('tab-account').hidden) t = 'general';
  setTab = t;
  document.querySelectorAll('#settings .set-sec').forEach(s => { s.hidden = s.dataset.tab !== t; });
  document.querySelectorAll('#setTabs .set-tab').forEach(b => { const on = b.id === 'tab-' + t; b.classList.toggle('is-on', on); b.setAttribute('aria-selected', on); });
  const live = DYNAMIC_TABS.includes(t) || t === 'account' || t === 'privacy';
  $('setCancel').hidden = live; $('setSave').textContent = live ? 'Done' : 'Save changes';
  $('setFootNote').textContent = live ? 'Changes on this page are saved right away.' : '';
  const body = document.querySelector('#settings .set-body'); if (body) body.scrollTop = 0;
  const on = $('tab-' + t); if (on && on.scrollIntoView) on.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  refreshTab();
}
export function openSettingsTab(t) { if ($('settings').open) showTab(t); else { app.setTabNext = t; openSettings(); } }
$('editor').addEventListener('close', () => { if ($('settings').open && DYNAMIC_TABS.includes(setTab)) setTimeout(refreshTab, 0); });
