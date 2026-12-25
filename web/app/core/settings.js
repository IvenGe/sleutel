// The settings of this person (S): read from this browser when the page loads, brought up to date when they
// come from an older version, and saved after every change.
import { LS_SET, read } from './storage.js';
import { ALL, EFFORTS, PROVIDERS, setOwnServices } from './providers.js';
import { claude } from './claude-route.js';
import { sigOf, unconfirmedOf } from './sync-rules.js';

export const S = Object.assign({ keys: {}, localUrl: '', localKey: '', effort: 'medium', effortOk: {}, provider: 'anthropic', name: '', theme: 'dark', system: '', maxTokens: 8192, autoTitle: true, fileHint: true, model: '', models: {}, sideClosed: false }, read(LS_SET, {}));

// The agents of Multi-agent are known by their id: an editor or a menu that is open finds its agent again by it
// (features/council.js), and sync keeps each agent by it when the settings of another device come (core/sync.js). An
// older version kept them without one. Each such agent gets an id made of its name and role, so that every device gives
// the same agent the same id, and two agents that are alike get -2, -3 after it. Gives the list itself when every agent
// has an id, else a new list with new objects for the agents that got one.
const hasId = a => !a || typeof a !== 'object' || typeof a.id === 'string' || Number.isFinite(a.id);
export function withAgentIds(list) {
  if (!Array.isArray(list) || list.every(hasId)) return list;
  const taken = new Set(list.filter(a => a && typeof a === 'object' && hasId(a)).map(a => String(a.id))), made = new Map();
  return list.map(a => {
    if (hasId(a)) return a;
    const base = 'agent-' + sigOf([String(a.name ?? ''), String(a.role ?? '')]);
    let n = made.get(base) || 0, id;
    do { n++; id = n > 1 ? `${base}-${n}` : base; } while (taken.has(id));
    made.set(base, n); taken.add(id);
    const { id: _none, ...rest } = a;
    return { id, ...rest };
  });
}

// What is missing is added, and what an older version saved is put in the form this version expects.
function bringUpToDate() {
  if (S.apiKey) { S.keys.anthropic = S.keys.anthropic || S.apiKey; }           // settings from the first version
  delete S.apiKey;
  if (Array.isArray(S.models)) S.models = { anthropic: S.models };
  // With encryption on the keys and the saved passwords are in the vault, never among the settings. Without it there are
  // no saved passwords at all: they are only ever kept sealed. (S.passwords is made by core/passwords.js and taken from a vault.)
  if (S.lock) { S.keys = {}; S.localKey = ''; S.connectors = []; if ('passwords' in S) S.passwords = { items: [], gone: [] }; } else delete S.passwords;
  if (!EFFORTS.some(e => e.id === S.effort)) S.effort = 'medium';
  if (!Array.isArray(S.skills)) S.skills = [
    { id: 'plain', name: 'Plain language', on: false, instructions: 'Explain things in plain language. Use short sentences and everyday words. When a technical term is needed, define it the first time. Prefer a concrete example over an abstract description.' },
    { id: 'review', name: 'Code reviewer', on: false, instructions: 'When the user shares code, review it before anything else. List problems grouped by severity (bugs and security first, then correctness risks, then readability). For each problem give the line or function, why it matters, and the fix. End with the corrected code as a file.' },
    { id: 'coach', name: 'Study coach', on: false, instructions: 'Act as a study coach. After explaining a topic, check understanding with three practice questions in exam style, one at a time. Wait for the answer, say whether it is right, explain why, and adapt the next question to what the user got wrong.' },
  ];
  if (!Array.isArray(S.connectors)) S.connectors = [];
  if (!S.saved || typeof S.saved !== 'object') S.saved = { local: 0, frontier: 0 };
  if (S.saveWeb === undefined) S.saveWeb = true;
  if (!S.tierModels || typeof S.tierModels !== 'object') S.tierModels = {};
  if (!S.memory || typeof S.memory !== 'object' || !Array.isArray(S.memory.items)) S.memory = { on: true, items: [] };
  if (!S.compare || typeof S.compare !== 'object') S.compare = { on: false, models: [] };
  if (S.readLinks === undefined) S.readLinks = true;
  const agents = S.council && typeof S.council === 'object' ? withAgentIds(S.council.agents) : undefined;
  if (agents !== undefined && agents !== S.council.agents) S.council.agents = agents;
}
bringUpToDate();
// The services the person added by their address take their place among the providers: now, and again whenever the
// settings are replaced by those of another device (main.js).
export const placeServices = () => setOwnServices(S.services);
placeServices();

// Can a provider be used, with which key, and where is it? Claude goes to Anthropic itself with a key of one's own, and
// without one through this site when the site offers that (core/claude-route.js). A service added by its address can
// be used for as long as it is there, with or without a key.
// An address of the local model or of an added AI that this device took from settings that nothing vouched for is not
// used until the person confirms it (core/sync-rules.js unconfirmedOf, ui/lock.js): no key and no chat goes to it.
const claudeRoad = () => claude.road(S.keys.anthropic);
const unconfirmed = p => { const u = unconfirmedOf(S); return p === 'local' ? !!u.localUrl : !!u.services && Object.prototype.hasOwnProperty.call(u.services, p); };
export const ready = p => !!PROVIDERS[p] && !unconfirmed(p) && (p === 'anthropic' ? !!claudeRoad() : p === 'local' ? !!S.localUrl : PROVIDERS[p].own ? true : !!S.keys[p]);
export const keyOf = p => unconfirmed(p) ? '' : p === 'local' ? S.localKey : p === 'anthropic' ? (claudeRoad() || { key: '' }).key : S.keys[p] || '';
export const baseOf = p => p === 'local' ? S.localUrl.replace(/\/+$/, '') : p === 'anthropic' ? (claudeRoad() || PROVIDERS[p]).base : PROVIDERS[p].base;
export const hasAnyKey = () => ALL.some(ready);
