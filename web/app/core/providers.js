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

const JSON_BODY = { 'content-type': 'application/json' };
const bearer = key => key ? { ...JSON_BODY, 'authorization': 'Bearer ' + key } : { ...JSON_BODY };   // a local server often wants no key at all
export const PROVIDERS = {
  // Claude without a key of one's own goes through this site, when the site offers that: core/claude-route.js.
  anthropic: { name: 'Anthropic', host: 'api.anthropic.com', base: 'https://api.anthropic.com/v1', hint: 'sk-ant-…', keyUrl: 'https://console.anthropic.com/settings/keys', prefer: /sonnet/, dflt: /^claude-haiku-5-5/, small: /haiku/,
    fallback: [{ id: 'claude-haiku-5-5', name: 'Claude Haiku 5.5' }, { id: 'claude-sonnet-5', name: 'Claude Sonnet 5' }, { id: 'claude-opus-5', name: 'Claude Opus 5' }, { id: 'claude-haiku-4-5-20251001', name: 'Claude Haiku 4.5' }],
    format: 'anthropic', serverTools: 'anthropic', lengthSetting: 'Longest Claude reply',
    headers: key => ({ ...JSON_BODY, 'x-api-key': key, 'anthropic-version': '2023-06-01', 'anthropic-dangerous-direct-browser-access': 'true' }) },
  openai: { name: 'OpenAI', host: 'api.openai.com', base: 'https://api.openai.com/v1', hint: 'sk-…', keyUrl: 'https://platform.openai.com/api-keys', prefer: /-sol$|^chat-latest$/, small: /luna|nano|mini/,
    fallback: [{ id: 'gpt-6-sol', name: 'gpt-6-sol' }, { id: 'gpt-6-luna', name: 'gpt-6-luna' }, { id: 'gpt-5.6-terra', name: 'gpt-5.6-terra' }, { id: 'gpt-6-astra', name: 'gpt-6-astra' }],
    format: 'chat', serverTools: 'responses', headers: bearer },
  deepseek: { name: 'DeepSeek', host: 'api.deepseek.com', base: 'https://api.deepseek.com', hint: 'sk-…', keyUrl: 'https://platform.deepseek.com/api_keys', prefer: /flash/, small: /flash/,
    fallback: [{ id: 'deepseek-flash', name: 'deepseek-flash' }, { id: 'deepseek-v4-pro', name: 'deepseek-v4-pro' }],
    format: 'chat', headers: bearer, reasoningBack: true, quick: { thinking: { type: 'disabled' }, max_tokens: 40 } },
};
export const PIDS = Object.keys(PROVIDERS);                 // services that need a key
PROVIDERS.local = { name: 'Local model', host: 'your local server', base: '', prefer: /./, small: /$^/, fallback: [],
  format: 'chat', headers: bearer, onDevice: true, quietEnd: true,
  noPdf: name => `[The user attached the PDF "${name}", but this local model cannot read PDF files here.]` };
export const ALL = [...PIDS, 'local'];
export const EFFORTS = [{ id: 'low', label: 'Low' }, { id: 'medium', label: 'Medium', badge: 'Default' }, { id: 'high', label: 'High' }, { id: 'xhigh', label: 'Extra' }, { id: 'max', label: 'Max', warn: 'Uses the most tokens' }];
// Rough price classes, read from the model name: 1 = small and cheap, 2 = middle, 3 = strongest (and anything unknown).
export const tierOf = id => /haiku|luna|nano|mini|flash|lite|small/i.test(id) ? 1 : /sonnet|terra|v4-pro|deepseek-chat|medium|^chat-latest$|^gpt-\d+(\.\d+)?$/i.test(id) ? 2 : 3;
const LEVEL = { light: 1, standard: 2, hard: 3 };
// Rough price order of the services, cheapest first.
export const COST = { deepseek: 0, openai: 1, anthropic: 2 };
export const keyOfModel = (p, id) => `${p}::${id}`;
export const capEffort = (effort, level) => { const order = EFFORTS.map(e => e.id), cap = level === 1 ? 'low' : level === 2 ? 'medium' : 'max'; return order.indexOf(effort) > order.indexOf(cap) ? cap : effort; };
export const toolsOk = p => !!(PROVIDERS[p] && PROVIDERS[p].serverTools);      // web search and connectors, run by the service itself
