// Which models there are and which one is chosen.
import { emit } from '../core/events.js';
import { ALL, PROVIDERS } from '../core/providers.js';
import { baseOf, keyOf, ready, S } from '../core/settings.js';
import { claude } from '../core/claude-route.js';
import { writeSettingsLocal } from '../core/local.js';
import { SYNC } from '../core/sync.js';
import { chooseModel } from '../core/sync-rules.js';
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
// The context window of a model, the most tokens a request to it may hold, as its service listed it (Anthropic's list
// gives max_input_tokens for each model); 0 when the list did not say (chat/send.js then cannot tell whether a refused
// request was too long).
export const maxInputOf = (p, id) => { const n = ((PROVIDERS[p] ? allModels(p) : []).find(m => m.id === id) || {}).max_input_tokens; return typeof n === 'number' && n > 0 ? n : 0; };
// The lists a choice is judged by (core/sync-rules.js chooseModel, SYNC-DESIGN 5.10): the models of each service, the
// one a choice falls back to first at the front (the default of the service, else the one it prefers, else the first it
// shows). Where this device never had the list of the chosen service (it fetches its own lists: they do not sync), the
// choice cannot be judged and stands, as a model of the list another device fetched is no wrong choice here.
function choiceLists(stored) {
  return p => {
    const P = PROVIDERS[p];
    if (!P) return [];
    if (p === stored.provider && stored.model && !P.catalog && !((S.models || {})[p] || []).length) return [];
    const shown = modelList(p), first = (P.dflt && shown.find(m => P.dflt.test(m.id))) || shown.find(m => P.prefer.test(m.id)) || shown[0];
    return first ? [first, ...allModels(p).filter(m => m.id !== first.id)] : allModels(p);
  };
}
// Makes the choice valid: a provider that can be used, and a model that provider has. Says so when it has checked,
// also when the choice stays as it was. Locked, the keys are sealed: a service is not given up for another one because
// its key is not there now. The choice is checked once the app is unlocked (ui/lock.js).
// The stored choice (S.provider and S.model, which sync) changes only when the person picks one: a service or a model
// this device cannot use now is replaced for now by one it can (chooseModel's auto), marked in S._auto with the choice
// it stands in for, which this device keeps for itself (core/sync-rules.js syncedSettings sends the stored choice while
// the fallback is in place). Each check starts again from the stored choice, so the person's choice comes back here
// once it can be used (a key arrives, a list holds the model again) (lock-resets-model).
export function ensureModel() {
  if (!PROVIDERS[S.provider]) S.provider = 'anthropic';
  if (SYNC.paused()) { emit('model-checked'); return; }
  const a = S._auto;
  if (a && typeof a === 'object' && a.stored && S.provider === a.provider && S.model === a.model) {
    S.provider = PROVIDERS[a.stored.provider] ? a.stored.provider : 'anthropic'; S.model = a.stored.model;
  }
  delete S._auto;
  const P = PROVIDERS[S.provider], dflt = P.dflt && modelList(S.provider).find(m => P.dflt.test(m.id));
  // Default model (Claude Haiku 5.5) until the person picks one themselves. Older settings never stored whether the
  // model was picked by hand, so an automatic Sonnet choice from before is treated as untouched; any other pick is kept.
  if (dflt && !S.modelPicked && (!S.model || P.prefer.test(S.model))) S.model = dflt.id;
  const stored = { provider: S.provider, model: S.model };
  const c = chooseModel({ stored, lists: choiceLists(stored), loaded: true, ready: ALL.filter(ready) });
  if (c.auto) { S._auto = { provider: c.provider, model: c.model, stored }; S.provider = c.provider; S.model = c.model; }
  emit('model-checked');
}
// The models of p that can be picked for a chat, as { id, name }, asked of the service with key (at base, when given),
// and max_input_tokens where the list gives it (maxInputOf).
export async function fetchModels(p, key, base) {
  const P = PROVIDERS[p], res = await fetch((base || baseOf(p)) + '/models' + (P.listQuery || ''), { headers: headers(p, key) });
  if (!res.ok) throw await apiError(res, p);
  const j = await res.json(), list = (j && Array.isArray(j.data) ? j.data : []).filter(m => m && typeof m.id === 'string');
  const most = m => Number.isInteger(m.max_input_tokens) && m.max_input_tokens > 0 ? { max_input_tokens: m.max_input_tokens } : {};
  return P.models ? P.models(list, S.models[p]) : list.map(m => ({ id: m.id, name: m.display_name || m.id, ...most(m) }));
}
// Whether key works at p: the models it gives. Where the list of models is given to anyone, the service is first asked
// about the key itself (core/providers.js: keyCheck).
export async function tryKey(p, key, base) {
  const P = PROVIDERS[p], at = base || baseOf(p);
  if (P.keyCheck) { const res = await fetch(at + P.keyCheck, { headers: headers(p, key) }); if (!res.ok) throw await apiError(res, p); }
  return fetchModels(p, key, at);
}
// The services that can be used are asked for their models. The lists are this device's own (they do not sync, so a
// list fetched anew is no change of the settings), and so is a model it falls back to for now: they are kept in this
// browser only. Only what the person chooses goes to the other devices (chooseModel's save). which (optional) says which
// of them to ask, as a test of the service (ui/lock.js: after Lock now only those without a list); without it, all.
export async function refreshModels(which) {
  await claude.find();                 // whether this site offers Claude decides whether Claude counts as ready
  await Promise.all(ALL.filter(p => ready(p) && !PROVIDERS[p].catalog && (typeof which !== 'function' || which(p))).map(async p => { try { const l = await fetchModels(p, keyOf(p)); if (l.length || p === 'local') S.models[p] = l; } catch {} }));
  ensureModel(); writeSettingsLocal();
}
