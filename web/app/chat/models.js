// Which models there are and which one is chosen.
import { $ } from '../core/dom.js';
import { ALL, EFFORTS, PROVIDERS } from '../core/providers.js';
import { baseOf, keyOf, ready, S } from '../core/settings.js';
import { saveSettings } from '../core/save.js';
import { apiError, headers } from './api.js';
import { renderModes } from '../ui/modes.js';

export const allModels = p => (S.models[p] && S.models[p].length ? S.models[p] : PROVIDERS[p].fallback);
// Hide dated snapshots, live/realtime models, old "chat-latest" aliases and older generations of the same family (gpt-5.6-luna when gpt-6-luna exists).
export function hiddenIds(p) {
  const list = allModels(p), hide = new Set();
  if (p !== 'openai') return hide;
  const best = {};
  list.forEach(m => { const x = m.id.match(/^gpt-(\d+(?:\.\d+)?)((?:-[a-z]+)*)$/); if (x) { const v = parseFloat(x[1]); if (!(x[2] in best) || v > best[x[2]]) best[x[2]] = v; } });
  list.forEach(m => {
    const id = m.id, x = id.match(/^gpt-(\d+(?:\.\d+)?)((?:-[a-z]+)*)$/);
    if (/-\d{4}-\d{2}-\d{2}$/.test(id) || /live|realtime|preview/.test(id) || /^gpt-\d+(\.\d+)?-chat-latest$/.test(id) || (x && parseFloat(x[1]) < best[x[2]])) hide.add(id);
  });
  return hide;
}
export const modelList = p => { if (S.allModels) return allModels(p); const h = hiddenIds(p); return allModels(p).filter(m => !h.has(m.id) || (p === S.provider && m.id === S.model)); };
export const modelName = (p, id) => ((PROVIDERS[p] ? allModels(p) : []).find(m => m.id === id) || {}).name || id || '';
export function ensureModel() {
  if (!PROVIDERS[S.provider]) S.provider = 'anthropic';
  if (!ready(S.provider)) { const p = ALL.find(ready); if (p) { S.provider = p; S.model = ''; } }
  const list = modelList(S.provider);
  const P = PROVIDERS[S.provider], dflt = P.dflt && list.find(m => P.dflt.test(m.id));
  // Default model (Claude Haiku 5.5) until the person picks one themselves. Older settings never stored whether the
  // model was picked by hand, so an automatic Sonnet choice from before is treated as untouched; any other pick is kept.
  if (dflt && !S.modelPicked && (!S.model || P.prefer.test(S.model))) S.model = dflt.id;
  if (!list.some(m => m.id === S.model)) S.model = ((dflt || list.find(m => P.prefer.test(m.id)) || list[0]) || { id: '' }).id;
  $('modelName').textContent = S.model ? modelName(S.provider, S.model) : 'No model found';
  $('effortName').textContent = (EFFORTS.find(e => e.id === S.effort) || EFFORTS[1]).label;
  if (typeof renderModes === 'function') renderModes();
}
const OPENAI_CHAT = /^(gpt-|o\d|chat)/, OPENAI_SKIP = /audio|image|tts|transcribe|whisper|embedding|moderation|codex|search|instruct|deep-research|-pro\b|computer-use/;
export async function fetchModels(p, key, base) {
  const res = await fetch((base || baseOf(p)) + '/models' + (p === 'anthropic' ? '?limit=100' : ''), { headers: headers(p, key) });
  if (!res.ok) throw await apiError(res, p);
  let list = (await res.json()).data || [];
  if (p === 'openai') list = list.filter(m => OPENAI_CHAT.test(m.id) && !OPENAI_SKIP.test(m.id)).sort((a, b) => (b.created || 0) - (a.created || 0));
  return list.map(m => ({ id: m.id, name: m.display_name || m.id }));
}
export async function refreshModels() {
  await Promise.all(ALL.filter(ready).map(async p => { try { const l = await fetchModels(p, keyOf(p)); if (l.length || p === 'local') S.models[p] = l; } catch {} }));
  ensureModel(); saveSettings();
}
