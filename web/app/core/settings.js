// The settings of this person (S): read from this browser when the page loads, brought up to date when they
// come from an older version, and saved after every change.
import { LS_SET, read } from './storage.js';
import { ALL, EFFORTS, PROVIDERS } from './providers.js';

export const S = Object.assign({ keys: {}, localUrl: '', localKey: '', effort: 'medium', effortOk: {}, provider: 'anthropic', name: '', theme: 'dark', system: '', maxTokens: 8192, autoTitle: true, fileHint: true, model: '', models: {}, sideClosed: false }, read(LS_SET, {}));

// What is missing is added, and what an older version saved is put in the form this version expects.
function bringUpToDate() {
  if (S.apiKey) { S.keys.anthropic = S.keys.anthropic || S.apiKey; }           // settings from the first version
  delete S.apiKey;
  if (Array.isArray(S.models)) S.models = { anthropic: S.models };
  if (S.lock) { S.keys = {}; S.localKey = ''; S.connectors = []; }             // with encryption on the keys are in the vault, never among the settings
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
}
bringUpToDate();
// Six features add their settings while their modules load, so in the order the modules load in, and that order changes
// with every import. Their keys get their place here, in the order they always had, so that settings are stored and
// sent with their keys in the same order as before. Each feature fills in its own a moment later; a key without a value
// is not stored.
for (const k of ['voice', 'spend', 'sandbox', 'prompts', 'mask', 'council']) if (!(k in S)) S[k] = undefined;

// Can a provider be used, with which key, and where is it?
export const ready = p => p === 'anthropic' ? true : p === 'local' ? !!S.localUrl : !!S.keys[p];
export const keyOf = p => p === 'local' ? S.localKey : p === 'anthropic' ? (S.keys[p] || 'included') : S.keys[p];
export const baseOf = p => p === 'local' ? S.localUrl.replace(/\/+$/, '') : PROVIDERS[p].base;
export const hasAnyKey = () => ALL.some(ready);
