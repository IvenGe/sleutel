// Save tokens: the menu where it is switched on and the models are chosen. The routing itself is in chat/router.js.
import { I } from '../core/icons.js';
import { $ } from '../core/dom.js';
import { keyOfModel, PIDS, PROVIDERS } from '../core/providers.js';
import { ready, S } from '../core/settings.js';
import { saveSettings } from '../core/save.js';
import { closeMenu } from '../ui/menu.js';
import { actButton } from '../ui/message.js';
import { modelList, modelName } from '../chat/models.js';
import { allowedOptions, describe, routerModel } from '../chat/router.js';
import { subMenu } from '../ui/plusmenu.js';
import { renderModes } from '../ui/modes.js';
import { openSettings } from '../ui/settings.js';
import { retry } from '../chat/send.js';

// For the row under a reply (a list that main.js gives to ui/message.js). The local model answered because the
// router chose it: the same question can still go to the cloud model.
export const askCloud = ({ chat, m, isLast }) => isLast && m.routed === 'local' && S.provider !== 'local' && ready(S.provider)
  && actButton({ icon: I.up.replace('width="18" height="18"', 'width="15" height="15"'), text: `Ask ${modelName(S.provider, S.model)} instead`,
    title: 'Not good enough? Send this question to the cloud model', run: () => retry(chat, { forceFrontier: true }) });
export function openSaveMenu() {
  if (!ready('local') || !modelList('local').length) {
    subMenu([{ label: 'Connect a local model first', icon: I.key(16, 1.8), run: () => { openSettings(); $('fLocal').focus(); } }],
      { note: 'Save tokens needs a model on your own computer, for example through LM Studio or Ollama. It reads each question first and only passes on what it cannot handle.' });
    return;
  }
  const total = S.saved.local + S.saved.frontier;
  subMenu([
    { label: 'Save tokens', sub: 'Easy questions stay on your computer', icon: I.leaf, checked: !!S.saveTokens, run: () => { S.saveTokens = !S.saveTokens; if (!S.saveTokens) S.saveExtreme = false; saveSettings(); renderModes(); openSaveMenu(); } },
    { label: 'Extreme saving', sub: 'Your local model also shortens what goes to the cloud, and answers are kept brief', icon: I.leaf, checked: !!S.saveExtreme, run: () => { S.saveExtreme = !S.saveExtreme; if (S.saveExtreme) S.saveTokens = true; saveSettings(); renderModes(); openSaveMenu(); } },
    { label: 'Models the router may choose from', sub: (() => { const c = allowedOptions().filter(o => o.prov !== 'local'); return c.length ? c.map(o => modelName(o.prov, o.model)).join(', ') : 'None yet, pick some'; })(), icon: I.pen, right: ' ', run: openAllowedMenu },
    { label: 'Search the web when needed', sub: 'Turns on web search for questions about current things', icon: I.globe, checked: !!S.saveWeb, run: () => { S.saveWeb = !S.saveWeb; saveSettings(); openSaveMenu(); } },
    { heading: 'Local model that reads each question first' },
    ...modelList('local').map(m => ({ label: m.name, checked: m.id === routerModel(), run: () => { S.saveLocal = m.id; saveSettings(); openSaveMenu(); } })),
  ], { note: `The model next to the send button is used when you choose “Ask … instead”, and when no cloud model is allowed.${total ? ` So far ${S.saved.local} of ${total} questions stayed on your computer${S.saved.trimmed ? `, and shortening saved about ${S.saved.trimmed.toLocaleString()} tokens` : ''}.` : ''}` });
}
// The line of the + menu that opens the menu above.
export const saveTokensEntry = () => ({ label: 'Save tokens', sub: 'Your local model answers first', icon: I.leaf, right: S.saveTokens ? 'On' : ' ', run: openSaveMenu });
// Save tokens as a pill. It is greyed out, with the reason, as long as no local model can answer first.
export const saveTokensPill = () => {
  if (!S.saveTokens) return;
  const can = ready('local') && S.provider !== 'local';
  return { text: S.saveExtreme ? 'Extreme saving' : 'Save tokens', off: !can,
    title: can ? 'Your local model answers first and passes on what it cannot handle' : S.provider === 'local' ? 'You already picked a local model, so everything stays on your computer' : 'Connect a local model in Settings to use this',
    remove() { S.saveTokens = false; S.saveExtreme = false; saveSettings(); renderModes(); } };
};
function openAllowedMenu() {
  allowedOptions();
  const items = [];
  PIDS.filter(ready).forEach(p => { items.push({ heading: PROVIDERS[p].name }); modelList(p).forEach(m => { const k = keyOfModel(p, m.id); items.push({ label: m.name, sub: describe(p, m.id), checked: S.allowed.includes(k), keep: true, run: () => { S.allowed = S.allowed.includes(k) ? S.allowed.filter(x => x !== k) : [...S.allowed, k]; saveSettings(); closeMenu(); openAllowedMenu(); } }); }); });
  subMenu(items, { note: 'Your local model reads each question and picks the cheapest of these that will still answer it well, or answers itself. Your local model is always allowed.' }, openSaveMenu);
}
// Its part of Settings (Modes › Save tokens). What it shows comes later; until then its section is left out.
export const saveTokensSettings = { box: 'setSaveTokens' };
