// The menu of the model button: the model that answers and how hard it thinks.
import { I } from '../core/icons.js';
import { $ } from '../core/dom.js';
import { ALL, EFFORTS, PROVIDERS } from '../core/providers.js';
import { ready, S } from '../core/settings.js';
import { saveSettings } from '../core/save.js';
import { closeMenu, openMenu } from './menu.js';
import { ensureModel, hiddenIds, modelList } from '../chat/models.js';
import { openSettings } from './settings.js';

function openEffortMenu() {
  openMenu($('modelBtn'), EFFORTS.map(e => ({ label: e.label, badge: e.badge || e.warn, warnBadge: !!e.warn, checked: e.id === S.effort,
    run: () => { S.effort = e.id; ensureModel(); saveSettings(); $('input').focus(); } })),
    { alignRight: true, intro: 'Higher effort means more thorough replies, but takes longer and costs more tokens.', note: 'Models that lack a level get the nearest one they support. Models without thinking ignore this.' });
}
function openModelMenu() {
  const items = [{ label: 'Effort', right: (EFFORTS.find(e => e.id === S.effort) || EFFORTS[1]).label, keep: true, run: () => { closeMenu(); openEffortMenu(); } }];
  ALL.forEach(p => {
    if (PROVIDERS[p].extra && !ready(p)) return;              // a service set up from its card shows up once it is set up
    items.push({ heading: PROVIDERS[p].name });
    if (!ready(p)) { items.push({ label: p === 'local' ? 'Connect a local model' : `Add ${/^[aeiou]/i.test(PROVIDERS[p].name) ? 'an' : 'a'} ${PROVIDERS[p].name} key`, icon: I.key(16, 1.8), run: () => { openSettings(); $(p === 'local' ? 'fLocal' : 'key-' + p).focus(); } }); return; }
    if (!modelList(p).length) { items.push({ label: 'No models found. Check the connection', run: () => { openSettings(); if (p === 'local') $('fLocal').focus(); } }); return; }
    modelList(p).forEach(m => items.push({ label: m.name, sub: m.name !== m.id ? m.id : '', checked: p === S.provider && m.id === S.model,
      run: () => { S.provider = p; S.model = m.id; S.modelPicked = true; ensureModel(); saveSettings(); $('input').focus(); } }));
    const hidden = hiddenIds(p).size;
    if (hidden) items.push({ label: S.allModels ? 'Hide older and dated models' : `Show ${hidden} older and dated models`, icon: I.chev, keep: true, run: () => { S.allModels = !S.allModels; saveSettings(); closeMenu(); $('modelBtn').click(); } });
  });
  openMenu($('modelBtn'), items, { alignRight: true, note: 'The model you pick answers your next message. You can switch in the middle of a chat.' });
}
export function wireModelButton() { $('modelBtn').addEventListener('click', openModelMenu); }
