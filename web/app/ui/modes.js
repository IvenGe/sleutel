// The pills above the message box that show what is switched on.
import { I } from '../core/icons.js';
import { $, el } from '../core/dom.js';
import { toolsOk } from '../core/providers.js';
import { app } from '../core/app.js';
import { ready, S } from '../core/settings.js';
import { current, projectById } from '../core/chats.js';
import { saveChats, saveSettings } from '../core/save.js';
import { SYNC } from '../core/sync.js';
import { renderAll } from './navigation.js';
import { mixOn, mixServices } from '../features/council.js';
import { envGone, envName, envOfChat } from '../sandbox/envs.js';
import { envSummary } from '../sandbox/api.js';

export function renderModes() {
  const box = $('modes'); if (!box) return; box.textContent = '';
  const ok = toolsOk(S.provider), c = current(), pr = projectById(c ? c.projectId : app.draftProject || (c ? null : app.filterProject));
  const pill = (text, off, title, remove) => { const w = el('span', 'pill' + (off ? ' is-off' : '')); const t = el('span', 'pill-text'); t.textContent = text; w.appendChild(t); if (title) w.title = title; const x = el('button', '', I.x.replace('width="16" height="16"', 'width="12" height="12"')); x.setAttribute('aria-label', `Turn off ${text}`); x.addEventListener('click', remove); w.appendChild(x); box.appendChild(w); };
  const why = ok ? '' : 'Not available for this model. Works with Claude and OpenAI models.';
  if (pr) pill(pr.name, false, 'Project', () => { if (c) { delete c.projectId; saveChats(); } else { app.draftProject = null; app.filterProject = null; } renderAll(); });
  if (S.saveTokens) { const can = ready('local') && S.provider !== 'local'; pill(S.saveExtreme ? 'Extreme saving' : 'Save tokens', !can, can ? 'Your local model answers first and passes on what it cannot handle' : S.provider === 'local' ? 'You already picked a local model, so everything stays on your computer' : 'Connect a local model in Settings to use this', () => { S.saveTokens = false; S.saveExtreme = false; saveSettings(); renderModes(); }); }
  if (S.planMode) pill('Work plan', false, 'Your request is turned into a plan of steps that are done one by one', () => { S.planMode = false; saveSettings(); renderModes(); });
  if (S.council.on) pill(`${S.council.agents.length} agents${mixOn() && mixServices(current()).length > 1 ? ', mixed' : ''}`, false, `Multi-agent: ${S.council.agents.map(a => a.name).join(', ')} discuss before the final answer${S.council.mix && S.mask.on ? '. Mixing AI services is paused while Privacy mask is on.' : ''}`, () => { S.council.on = false; saveSettings(); renderModes(); });
  if (S.sandbox.on) { const env = envOfChat(c), gone = envGone(c); pill(gone ? 'Computer: environment gone' : env ? `Computer: ${envName(env)}` : 'Computer', !SYNC.on() || gone,
    !SYNC.on() ? 'Needs the Sleutel server' : gone ? 'The environment this chat ran in no longer exists. Pick another one in the + menu under Computer; until then no command runs.' : `Sleutel can run commands in an isolated Linux sandbox${env ? ` (${envSummary(env)})` : ''}`, () => { S.sandbox.on = false; saveSettings(); renderModes(); }); }
  if (S.compare.on) pill('Compare', false, 'Other models answer too, side by side', () => { S.compare.on = false; saveSettings(); renderModes(); });
  if (S.mask.on) pill('Privacy mask', false, 'Names, e-mails, numbers and your own words are replaced before anything goes to a cloud model', () => { S.mask.on = false; saveSettings(); renderModes(); });
  if (S.research) pill('Research', !ok, why, () => { S.research = false; saveSettings(); renderModes(); });
  else if (S.webSearch) pill('Web search', !ok, why, () => { S.webSearch = false; saveSettings(); renderModes(); });
  S.skills.filter(k => k.on).forEach(k => pill(k.name, false, 'Skill', () => { k.on = false; saveSettings(); renderModes(); }));
  S.connectors.filter(k => k.on).forEach(k => pill(k.name, !ok, why || 'Connector', () => { k.on = false; saveSettings(); renderModes(); }));
}
