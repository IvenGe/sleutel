// At a glance (Settings › General): what is set up, in one look, each with a button to the page where it is changed.
import { ALL, PROVIDERS } from '../core/providers.js';
import { S, ready } from '../core/settings.js';
import { claude } from '../core/claude-route.js';
import { SYNC } from '../core/sync.js';
import { settingRow } from '../ui/controls.js';
import { openSettingsTab } from '../ui/settings-pages.js';
import { envById, envName } from '../sandbox/envs.js';

// A button to a page of Settings.
const go = (label, page, id) => ({ label, id, run: () => openSettingsTab(page) });
// The AI services that can be used, said as the line under your name says them. Claude without a key of one's own
// counts once this site said that it offers Claude (core/claude-route.js).
function services() {
  const unsure = !S.keys.anthropic && claude.state === 'asking';
  return ALL.filter(p => ready(p) && !(p === 'anthropic' && unsure)).map(p => p === 'local' ? 'Local model connected'
    : p === 'anthropic' && !S.keys.anthropic ? 'Anthropic included' : PROVIDERS[p].own ? `${PROVIDERS[p].name} connected` : `${PROVIDERS[p].name} key saved`);
}
// The tools and modes that are on for every chat, in the order of their pages.
function switchedOn() {
  const on = [], count = (list, one, more) => { const n = (list || []).filter(k => k && k.on).length; if (n) on.push(`${n} ${n === 1 ? one : more}`); };
  if (S.readLinks !== false) on.push('Read links');
  if (S.research) on.push('Research'); else if (S.webSearch) on.push('Web search');
  count(S.skills, 'skill', 'skills'); count(S.connectors, 'connector', 'connectors');
  if (S.planMode) on.push('Work plan');
  if (S.council && S.council.on) on.push(`Multi-agent (${(S.council.agents || []).length} agents)`);
  if (S.compare && S.compare.on) on.push('Compare models');
  if (S.saveTokens) on.push('Save tokens');
  if (S.mask && S.mask.on) on.push('Privacy mask');
  return on;
}
// The computer: whether it is on, the environment of new chats and when it asks before a command runs.
function computer() {
  if (!SYNC.on()) return 'Needs the Sleutel server';
  const sb = S.sandbox || {}; if (!sb.on) return 'Off';
  const env = envById(sb.env || ''), ask = (env && env.approve) || sb.approve || 'never';
  return `On · new chats use “${envName(env)}” · ${ask === 'always' ? 'asks before every command' : ask === 'risky' ? 'asks before risky commands' : 'runs commands without asking'}`;
}
// What this browser keeps for Sleutel in its local storage (about a byte a character), against the 5 MB most browsers
// allow a site there: the line turns to the warning colour from 80%.
const MB = 1024 * 1024, LOCAL_MAX = 5 * MB;
function localSize() {
  let n = 0;
  try { for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i); n += k.length + (localStorage.getItem(k) || '').length; } } catch {}
  return n;
}
const sizeOf = n => n >= MB / 10 ? `${(n / MB).toFixed(1)} MB` : `${n > 0 ? Math.max(1, Math.round(n / 1024)) : 0} KB`;

function fillGlance(box) {
  box.textContent = '';
  const svc = services(), on = switchedOn(), used = localSize();
  const storage = settingRow({ name: 'Storage', desc: `${sizeOf(used)} of about 5 MB used in this browser`, control: go('Storage', 'storage', 'glanceStorage') });
  if (used >= 0.8 * LOCAL_MAX) storage.row.querySelector('.set-row-desc').classList.add('is-warn');
  box.append(
    settingRow({ name: 'AI services', desc: svc.length ? svc.join(' · ') : 'None yet. Add a key or connect a local model.', control: go('Models & keys', 'models', 'glanceModels') }).row,
    settingRow({ name: 'Switched on', desc: on.length ? on.join(' · ') : 'Nothing beyond the basics.', control: [go('Tools', 'tools', 'glanceTools'), go('Modes', 'modes', 'glanceModes')] }).row,
    settingRow({ name: 'Computer', desc: computer(), control: go('Computer', 'computer', 'glanceComputer') }).row,
    settingRow({ name: 'Encryption', desc: S.lock ? 'On: encrypted with your passphrase' : `Off: chats and keys are stored readable on this device${SYNC.on() ? ' and your server' : ''}`,
      control: go('Security', 'security', 'glanceSecurity') }).row,
    storage.row);
}
export const glanceSettings = { box: 'setGlance', holds: [/^glance/], fill: fillGlance };
