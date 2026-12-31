// The AI services Sleutel can talk to, and what is known about them without asking.
//
// Besides its name, address and models, a description says how the service wants to be spoken to:
//   format         the request format it speaks: 'anthropic' or 'chat' (see chat/formats/index.js)
//   serverTools    the format to use when a reply needs web search or connectors, which the service runs itself;
//                  absent when the service has no such tools
//   headers(key)   the headers of a request, with the key where this service wants it
//   onDevice       it runs on the user's own machine: no key, nothing leaves the device
//   noPdf(name)    it cannot read a PDF: the text the model gets in its place
//   quietEnd       its streams do not always say why they stopped, so a stream that just ends is a whole reply
//   reasoningBack  it wants the thinking of a round handed back together with the results of the tools
//   quick          what makes a short one-off call quick here (the name of a chat is asked that way)
//   lengthSetting  the name of the setting of Sleutel that limits how long its replies are (a cut-off reply names it)
//   listQuery      what is added to the address of its list of models
//   models(list, had)  what of the models it lists is offered for chatting, as { id, name, price }: list as the service
//                  gave it, had the models this person has of it now. Without it, every model it lists is offered.
//   generations    a model id as (version)(family): of a family only the newest version is shown at first
//   older          the ids that are shown only after "Show older and dated models", next to the older generations
//   keyCheck       the path that is asked whether a key works, where the list of models is given without one
//   catalog        its list of models is too long to ask for every time the page loads: the models the person took
//                  from it are kept with the settings, and the list is asked for only when they take another
//   about          what the service brings, in a few words: the line under its key field in Settings
//   keyOwner       who checks its keys, when that is not the service itself: 'Google refused this key.'
//   extra          added under "Add a service" with its key (features/services.js) rather than from a key field that is
//                  always there, and named in the menus only once it can be used
//   own            added by the person by its address (S.services): it can be used for as long as it is there, with
//                  the key it was given, if any (S.keys[its id])
//   pictures       of a service added by its address: the person's switch This model can see pictures (chat/vision.js)
//   toolset        the models that take Anthropic's computer toolset for the screen of a paired device (paired/actions.js)

const JSON_BODY = { 'content-type': 'application/json' };
const bearer = key => key ? { ...JSON_BODY, 'authorization': 'Bearer ' + key } : { ...JSON_BODY };   // a local server often wants no key at all
const named = m => ({ id: m.id, name: m.display_name || m.id });
// A name for a model that has only an id: gemini-3.5-flash-lite -> Gemini 3.5 Flash Lite.
export const nameOfId = id => String(id).split('/').pop().split('-').map(w => /^\d/.test(w) ? w : w.charAt(0).toUpperCase() + w.slice(1)).join(' ');
const OPENAI_CHAT = /^(gpt-|o\d|chat)/, OPENAI_SKIP = /audio|image|tts|transcribe|whisper|embedding|moderation|codex|search|instruct|deep-research|-pro\b|computer-use/;
// Of the models of Gemini only those that write text in a chat; the newest version first.
const GEMINI_SKIP = /embedding|image|imagen|veo|tts|audio|live|aqa|robotics|computer-use|nano-banana|omni/;
const versionOf = id => parseFloat((/-(\d+(?:\.\d+)?)/.exec(id) || [])[1]) || 0;
// OpenRouter lists hundreds of models. What is offered are the ones this person took (S.models.openrouter, or else the
// first of the list below), each with the name and the price the list gives now: "MoonshotAI: Kimi K3.1 Pro" -> "Kimi K3.1 Pro".
const OPENROUTER_FIRST = [{ id: 'moonshotai/kimi-k3.1-pro', name: 'Kimi K3.1 Pro' }];
// A price per token as dollars per million tokens; none where the list gives none (or -1, for a price that varies).
const perMillion = x => { const n = parseFloat(x); return isFinite(n) && n >= 0 ? Math.round(n * 1e6 * 1000) / 1000 : null; };
// Whether a model sees pictures, where the catalog says what it takes (architecture.input_modalities): kept with the
// model the person took, for chat/vision.js. A catalog that says nothing adds nothing, so such a model sees none.
const picturesOf = m => (m.architecture && Array.isArray(m.architecture.input_modalities) ? { pictures: m.architecture.input_modalities.includes('image') } : {});
export const fromCatalog = m => {
  const price = m.pricing ? [perMillion(m.pricing.prompt), perMillion(m.pricing.completion)] : [null];
  return { id: m.id, name: String(m.name || m.id).replace(/^[^:]{1,40}:\s*/, ''), ...(price.every(x => x !== null) ? { price } : {}), ...picturesOf(m) };
};
export const PROVIDERS = {
  // Claude without a key of one's own goes through this site, when the site offers that: core/claude-route.js.
  anthropic: { name: 'Anthropic', about: 'Claude models.', host: 'api.anthropic.com', base: 'https://api.anthropic.com/v1', hint: 'sk-ant-…', keyUrl: 'https://console.anthropic.com/settings/keys',
    prefer: /sonnet/, dflt: /^claude-haiku-5-5/, small: /haiku/,
    fallback: [{ id: 'claude-haiku-5-5', name: 'Claude Haiku 5.5' }, { id: 'claude-sonnet-5', name: 'Claude Sonnet 5' }, { id: 'claude-opus-5', name: 'Claude Opus 5' }, { id: 'claude-haiku-4-5-20251001', name: 'Claude Haiku 4.5' }],
    format: 'anthropic', serverTools: 'anthropic', lengthSetting: 'Longest Claude reply', listQuery: '?limit=100',
    // The models that take the computer toolset (computer_toolset_20260801, GA, no beta header), from the newest
    // claude-api reference: Opus 5, 5.5 and 5.6 (shared/model-migration.md:1996; tool-use-concepts.md:425), Sonnet 5, 5.5
    // and 5.6 (model-migration.md:1282, :2184), Haiku 5.5 (:2337), Fable 5.1 and 5.2 and Mythos 5.1 and 5.2 (:2468;
    // platform-availability.md:40). Opus 5.5 and later, Sonnet 5.5 and later, Haiku 5.5, Fable 5.2 and Mythos 5.2 take no
    // other computer tool on the Claude API (error-codes.md:200-201). Sonnet 4.6 sends the beta computer_20251124 and
    // Haiku 4.5 computer_20250124 (model-migration.md:2188-2189, :2337); for Opus 4.5 to 4.7 the design read only the
    // beta computer_20251124: these get the neutral screen tool. The reference says nothing of the toolset on Opus 4.8,
    // Fable 5, Mythos 5 and Mythos Preview; the design counts them in, and a toolset refused with a 400 is sent again
    // with the screen tool and remembered for that model (paired/actions.js toolsetRefused), so a wrong guess costs one
    // refused request.
    toolset: /^claude-(fable|mythos|opus-5|sonnet-5|haiku-5|opus-4-8)/,
    headers: key => ({ ...JSON_BODY, 'x-api-key': key, 'anthropic-version': '2023-06-01', 'anthropic-dangerous-direct-browser-access': 'true' }) },
  openai: { name: 'OpenAI', about: 'GPT models, pictures and speech to text.', host: 'api.openai.com', base: 'https://api.openai.com/v1', hint: 'sk-…', keyUrl: 'https://platform.openai.com/api-keys',
    prefer: /-sol$|^chat-latest$/, small: /luna|nano|mini/,
    fallback: [{ id: 'gpt-6-sol', name: 'gpt-6-sol' }, { id: 'gpt-6-luna', name: 'gpt-6-luna' }, { id: 'gpt-5.6-terra', name: 'gpt-5.6-terra' }, { id: 'gpt-6-astra', name: 'gpt-6-astra' }],
    format: 'chat', serverTools: 'responses', headers: bearer,
    models: list => list.filter(m => OPENAI_CHAT.test(m.id) && !OPENAI_SKIP.test(m.id)).sort((a, b) => (b.created || 0) - (a.created || 0)).map(named),
    generations: /^gpt-(\d+(?:\.\d+)?)((?:-[a-z]+)*)$/, older: /-\d{4}-\d{2}-\d{2}$|live|realtime|preview|^gpt-\d+(\.\d+)?-chat-latest$/ },
  deepseek: { name: 'DeepSeek', about: 'Capable models at low prices.', host: 'api.deepseek.com', base: 'https://api.deepseek.com', hint: 'sk-…', keyUrl: 'https://platform.deepseek.com/api_keys',
    prefer: /flash/, small: /flash/,
    fallback: [{ id: 'deepseek-flash', name: 'deepseek-flash' }, { id: 'deepseek-v4-pro', name: 'deepseek-v4-pro' }],
    format: 'chat', headers: bearer, reasoningBack: true, quick: { thinking: { type: 'disabled' }, max_tokens: 40 } },
  // Gemini through its OpenAI-compatible address, with a free key from Google AI Studio. A PDF does not go along that way.
  gemini: { name: 'Gemini', about: 'A free key from Google AI Studio.', keyOwner: 'Google', host: 'generativelanguage.googleapis.com', base: 'https://generativelanguage.googleapis.com/v1beta/openai',
    hint: 'AIza…', keyUrl: 'https://aistudio.google.com/apikey', prefer: /^gemini-[\d.]+-flash$/, small: /lite/,
    fallback: [{ id: 'gemini-3.8-flash', name: 'Gemini 3.8 Flash' }, { id: 'gemini-3.5-flash-lite', name: 'Gemini 3.5 Flash Lite' }, { id: 'gemini-4-hydrogen', name: 'Gemini 4 Hydrogen' }, { id: 'gemini-4-neon', name: 'Gemini 4 Neon' }],
    format: 'chat', headers: bearer, extra: true,
    noPdf: name => `[The user attached the PDF "${name}", but PDF files cannot be sent to Gemini this way.]`,
    models: list => list.map(m => ({ ...m, id: String(m.id).replace(/^models\//, '') })).filter(m => /^gemini-/.test(m.id) && !GEMINI_SKIP.test(m.id))
      .sort((a, b) => versionOf(b.id) - versionOf(a.id)).map(m => ({ id: m.id, name: m.display_name || nameOfId(m.id) })),
    generations: /^gemini-(\d+(?:\.\d+)?)((?:-[a-z]+)*)$/, older: /preview|exp|-\d{2}-\d{2}$|-\d{3}$/ },
  // OpenRouter: one key for the models of many companies, Kimi K3.1 Pro of Moonshot AI first. The list of models needs
  // no key, so a key is checked by asking about the key itself.
  openrouter: { name: 'OpenRouter', about: 'Kimi K3.1 Pro and hundreds of other models with one key.', host: 'openrouter.ai', base: 'https://openrouter.ai/api/v1', hint: 'sk-or-…',
    keyUrl: 'https://openrouter.ai/settings/keys', keyCheck: '/key',
    prefer: /kimi-k3\.1-pro$/, small: /flash|lite|mini|nano|haiku|small/, fallback: OPENROUTER_FIRST,
    format: 'chat', headers: bearer, extra: true, catalog: true,
    models: (list, had) => (had && had.length ? had : OPENROUTER_FIRST).map(h => { const m = list.find(x => x.id === h.id); return m ? fromCatalog(m) : h; }) },
};
const BUILT_IN = Object.keys(PROVIDERS);
// What Settings says when a service refuses a key while it is checked (a chat says it its own way, chat/api.js explain).
// Where a message (or the note of a skipped command) goes, in the words of the questions before a key or a saved password
// goes out (chat/send.js, sandbox/tool.js): the model server set up for the local model, or the service by its name.
export const goesTo = p => { const v = PROVIDERS[p] || {}; return v.onDevice ? "your local model, the model server you set up" : `${v.name || "the AI service"}, an AI service`; };
export const keyRefused = p => `${(PROVIDERS[p] && (PROVIDERS[p].keyOwner || PROVIDERS[p].name)) || 'The service'} refused this key. Check that you copied all of it.`;
// The services on the internet: the ones above, then the ones the person added by their address (setOwnServices).
export const PIDS = [...BUILT_IN];
PROVIDERS.local = { name: 'Local model', host: 'your local server', base: '', prefer: /./, small: /$^/, fallback: [],
  format: 'chat', headers: bearer, onDevice: true, quietEnd: true,
  noPdf: name => `[The user attached the PDF "${name}", but this local model cannot read PDF files here.]` };
export const ALL = [...PIDS, 'local'];
// The services the Sleutel server calls itself, for scheduled tasks (api/lib/config.js).
export const SERVER_PIDS = ['anthropic', 'openai', 'deepseek'];

// An address as the person typed it, as the address of a service in the OpenAI format: a scheme where it lacks one
// (http for this computer and the local network, https for the rest), no slash at the end, no /chat/completions or
// /models that was copied along, and /v1 when there is no path. '' for what is not such an address.
const NEAR = /^(localhost|127(\.\d+){3}|\[::1\]|10(\.\d+){3}|192\.168(\.\d+){2}|172\.(1[6-9]|2\d|3[01])(\.\d+){2}|[a-z0-9-]+\.local|[a-z0-9-]+)(:\d+)?$/i;
export function addressOf(v) {
  v = String(v || '').trim(); if (!v) return '';
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(v)) { if (!/^https?:\/\//i.test(v)) return ''; }
  else v = (NEAR.test(v.split('/')[0]) ? 'http://' : 'https://') + v;
  let u; try { u = new URL(v); } catch { return ''; }
  if (u.username || u.password || u.search || u.hash) return '';            // a key goes in its own field, not in the address
  const path = u.pathname.replace(/\/+$/, '').replace(/(\/(chat\/completions|completions|models))+$/i, '');
  return u.origin + (path || '/v1');
}
// The services the person added (S.services, kept by features/services.js): { id: 'own-…', name, base }. What is not
// such a service is passed over.
export const OWN_ID = /^own-[a-z0-9]{4,12}$/;
const ownOk = s => !!s && typeof s === 'object' && OWN_ID.test(s.id) && typeof s.base === 'string' && addressOf(s.base) === s.base;
const ownProvider = s => ({ name: String(s.name || '').trim().slice(0, 60) || new URL(s.base).host, host: new URL(s.base).host, base: s.base, hint: '',
  prefer: /./, small: /$^/, fallback: [], format: 'chat', headers: bearer, quietEnd: true, extra: true, own: true, pictures: s.pictures === true });
// Puts the services the person added among the providers, in place of the ones that were there: PROVIDERS, PIDS and
// ALL are the same objects after this, so every module that imported them sees the change.
export function setOwnServices(list) {
  for (const p of Object.keys(PROVIDERS)) if (PROVIDERS[p].own) delete PROVIDERS[p];
  const own = (Array.isArray(list) ? list : []).filter(ownOk).filter((s, i, all) => all.findIndex(x => x.id === s.id) === i);
  own.forEach(s => { PROVIDERS[s.id] = ownProvider(s); });
  PIDS.splice(0, PIDS.length, ...BUILT_IN, ...own.map(s => s.id));
  ALL.splice(0, ALL.length, ...PIDS, 'local');
}
export const EFFORTS = [{ id: 'low', label: 'Low' }, { id: 'medium', label: 'Medium', badge: 'Default' }, { id: 'high', label: 'High' }, { id: 'xhigh', label: 'Extra' }, { id: 'max', label: 'Max', warn: 'Uses the most tokens' }];
// Rough price classes, read from the model name: 1 = small and cheap, 2 = middle, 3 = strongest (and anything unknown).
export const tierOf = id => /haiku|luna|nano|mini|flash|lite|small/i.test(id) ? 1 : /sonnet|terra|v4-pro|deepseek-chat|medium|^chat-latest$|^gpt-\d+(\.\d+)?$/i.test(id) ? 2 : 3;
const LEVEL = { light: 1, standard: 2, hard: 3 };
// Rough price order of the services, cheapest first.
export const COST = { deepseek: 0, gemini: 1, openai: 1, openrouter: 1, anthropic: 2 };
export const keyOfModel = (p, id) => `${p}::${id}`;
export const capEffort = (effort, level) => { const order = EFFORTS.map(e => e.id), cap = level === 1 ? 'low' : level === 2 ? 'medium' : 'max'; return order.indexOf(effort) > order.indexOf(cap) ? cap : effort; };
export const toolsOk = p => !!(PROVIDERS[p] && PROVIDERS[p].serverTools);      // web search and connectors, run by the service itself
