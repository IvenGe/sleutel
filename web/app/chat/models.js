// Which models there are and which one is chosen.
import { emit } from '../core/events.js';
import { ALL, PROVIDERS } from '../core/providers.js';
import { baseOf, keyOf, ready, S } from '../core/settings.js';
import { claude } from '../core/claude-route.js';
import { saveSettings } from '../core/save.js';
import { SYNC } from '../core/sync.js';
import { apiError, headers } from './api.js';

export const allModels = p => (S.models[p] && S.models[p].length ? S.models[p] : PROVIDERS[p].fallback);
// Hidden at first, where the service says how (core/providers.js: generations, older): dated snapshots, live and preview
// models, old aliases, and older generations of the same family (gpt-5.6-luna when gpt-6-luna exists).
export function hiddenIds(p) {
  const list = allModels(p), hide = new Set(), { generations: gen, older } = PROVIDERS[p] || {};
  if (!gen) return hide;
  const best = {};
  list.forEach(m => { const x = m.id.match(gen); if (x) { const v = parseFloat(x[1]); if (!(x[2] in best) || v > best[x[2]]) best[x[2]] = v; } });
  list.forEach(m => {
    const id = m.id, x = id.match(gen);
    if ((older && older.test(id)) || (x && parseFloat(x[1]) < best[x[2]])) hide.add(id);
  });
  return hide;
}
export const modelList = p => { if (S.allModels) return allModels(p); const h = hiddenIds(p); return allModels(p).filter(m => !h.has(m.id) || (p === S.provider && m.id === S.model)); };
export const modelName = (p, id) => ((PROVIDERS[p] ? allModels(p) : []).find(m => m.id === id) || {}).name || id || '';
// Makes the choice valid: a provider that can be used, and a model that provider has. Says so when it has checked,
// also when the choice stays as it was. Locked, the keys are sealed: a service is not given up for another one because
// its key is not there now. The choice is checked once the app is unlocked (ui/lock.js).
export function ensureModel() {
  if (!PROVIDERS[S.provider]) S.provider = 'anthropic';
  if (SYNC.paused()) { emit('model-checked'); return; }
  if (!ready(S.provider)) { const p = ALL.find(ready); if (p) { S.provider = p; S.model = ''; } }
  const list = modelList(S.provider);
  const P = PROVIDERS[S.provider], dflt = P.dflt && list.find(m => P.dflt.test(m.id));
  // Default model (Claude Haiku 5.5) until the person picks one themselves. Older settings never stored whether the
  // model was picked by hand, so an automatic Sonnet choice from before is treated as untouched; any other pick is kept.
  if (dflt && !S.modelPicked && (!S.model || P.prefer.test(S.model))) S.model = dflt.id;
  if (!list.some(m => m.id === S.model)) S.model = ((dflt || list.find(m => P.prefer.test(m.id)) || list[0]) || { id: '' }).id;
  emit('model-checked');
}
// The models of p that can be picked for a chat, as { id, name }, asked of the service with key (at base, when given).
export async function fetchModels(p, key, base) {
  const P = PROVIDERS[p], res = await fetch((base || baseOf(p)) + '/models' + (P.listQuery || ''), { headers: headers(p, key) });
  if (!res.ok) throw await apiError(res, p);
  const j = await res.json(), list = (j && Array.isArray(j.data) ? j.data : []).filter(m => m && typeof m.id === 'string');
  return P.models ? P.models(list, S.models[p]) : list.map(m => ({ id: m.id, name: m.display_name || m.id }));
}
// Whether key works at p: the models it gives. Where the list of models is given to anyone, the service is first asked
// about the key itself (core/providers.js: keyCheck).
export async function tryKey(p, key, base) {
  const P = PROVIDERS[p], at = base || baseOf(p);
  if (P.keyCheck) { const res = await fetch(at + P.keyCheck, { headers: headers(p, key) }); if (!res.ok) throw await apiError(res, p); }
  return fetchModels(p, key, at);
}
export async function refreshModels() {
  await claude.find();                 // whether this site offers Claude decides whether Claude counts as ready
  await Promise.all(ALL.filter(p => ready(p) && !PROVIDERS[p].catalog).map(async p => { try { const l = await fetchModels(p, keyOf(p)); if (l.length || p === 'local') S.models[p] = l; } catch {} }));
  ensureModel(); saveSettings();
}
