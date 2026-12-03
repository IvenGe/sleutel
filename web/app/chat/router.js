// Saving tokens: a local model decides which model should answer, and can shorten the conversation first.
import { COST, keyOfModel, PIDS, PROVIDERS, tierOf, toolsOk } from '../core/providers.js';
import { baseOf, keyOf, ready, S } from '../core/settings.js';
import { answerOf, plainText, splitThink } from '../core/chats.js';
import { allModels, modelList } from './models.js';
import { apiError, headers } from './api.js';
import { WANTS_FILE } from './system.js';

export const routerModel = () => { const l = modelList('local'); return (l.find(m => m.id === S.saveLocal) || l[0] || { id: '' }).id; };
export const describe = (p, id) => { const t = tierOf(id); return `${t === 1 ? 'small, cheap and fast' : t === 2 ? 'mid-sized, medium price' : 'large, strongest, most expensive'}${toolsOk(p) ? ', can search the web' : ', no web search'}`; };
function routerPrompt(options) {
  const lines = options.map((o, i) => `${i + 1}. "${o.key}" — ${o.prov === 'local' ? 'runs on the user\'s own computer: free and private, but no internet, limited reasoning, knowledge may be out of date' : `${PROVIDERS[o.prov].name} cloud model, ${describe(o.prov, o.model)}`}`);
  return `You are the router of a chat app. The user allows only these models, listed from cheapest to most expensive:
${lines.join('\n')}

Pick the cheapest model that will still give a good answer to the user's latest message.
A local model is fine for greetings, simple stable facts, rewriting, translating or summarising text the user supplied, simple code, simple maths, brainstorming and everyday advice.
A small cloud model is fine for lookups, short answers that must be right, and simple work that is too long or fiddly for a local model.
A mid-sized model is right for normal coding and debugging, documents, analysis, explanations of specialised topics and anything with several steps.
The strongest model is for difficult reasoning or maths, subtle code problems, architecture and design decisions, legal, medical, financial or security advice where a mistake would matter, long important documents, and follow-ups to a conversation already at that level.
Set "web" to true whenever a good answer depends on current or online information (news, prices, versions, schedules, weather, recent events, "latest", "now", "today", a specific website); then pick a model that can search the web. When you hesitate between two models, pick the stronger one.

Reply with JSON only, nothing else: {"model":"<one key from the list>","web":true or false,"reason":"at most 12 words, in the user's language"}`;
}
const BRIEF_PROMPT = `You shorten a chat conversation so that another AI model can answer the user's next message without reading the whole conversation. Write a compact summary of the conversation so far.
Keep every fact, decision, name, number, requirement, preference and open question. Keep short code, commands and exact wording the user may refer to literally; describe long code or documents briefly (what they are, what they do, what was changed). Drop greetings, repetition and wording that adds nothing. Do not answer the user. Do not add anything new.
Write in the language of the conversation, as plain notes, at most about 250 words.`;
export function allowedOptions() {
  if (!Array.isArray(S.allowed)) S.allowed = modelList(S.provider === 'local' ? PIDS.find(ready) || 'anthropic' : S.provider).map(m => keyOfModel(S.provider === 'local' ? PIDS.find(ready) || 'anthropic' : S.provider, m.id));
  const opts = [];
  if (ready('local') && routerModel()) opts.push({ key: routerModel(), prov: 'local', model: routerModel(), tier: 0, cost: -1 });
  S.allowed.forEach(k => { const cut = k.indexOf('::'), p = k.slice(0, cut), id = k.slice(cut + 2); if (PIDS.includes(p) && ready(p) && allModels(p).some(m => m.id === id) && !opts.some(o => o.key === id)) opts.push({ key: id, prov: p, model: id, tier: tierOf(id), cost: COST[p] == null ? 9 : COST[p] }); });
  return opts.sort((x, y) => (x.tier - y.tier) || (x.cost - y.cost));
}
export async function routeQuestion(history, signal, options) {
  const model = routerModel();
  const lines = history.slice(-7).map(m => `${m.role === 'user' ? 'User' : 'Assistant'}: ${(m.role === 'user' ? plainText(m) : answerOf(m)).slice(0, 1200)}`);
  const latest = lines.pop() || '';
  const ask = `Today is ${new Date().toISOString().slice(0, 10)}.\n\n${lines.length ? `Conversation so far:\n${lines.join('\n')}\n\n` : ''}Latest message:\n${latest}${/qwen/i.test(model) ? ' /no_think' : ''}`;
  const res = await fetch(baseOf('local') + '/chat/completions', { method: 'POST', headers: headers('local', keyOf('local')), signal,
    body: JSON.stringify({ model, stream: false, temperature: 0, max_tokens: 1500, messages: [{ role: 'system', content: routerPrompt(options) }, { role: 'user', content: ask }] }) });
  if (!res.ok) throw await apiError(res, 'local');
  const j = await res.json(), text = splitThink((j.choices && j.choices[0] && j.choices[0].message && j.choices[0].message.content) || '').text;
  let d = null; const m = text.match(/\{[\s\S]*?\}/); if (m) { try { d = JSON.parse(m[0]); } catch {} }
  const word = String((d && (d.model || d.route)) || text).toLowerCase();
  let pick = options.find(o => o.key.toLowerCase() === word.trim()) || options.filter(o => word.includes(o.key.toLowerCase())).sort((x, y) => y.key.length - x.key.length)[0];
  if (!pick && /\blocal\b/i.test(word) && options[0].prov === 'local') pick = options[0];
  if (!pick) pick = options[options.length - 1];                                       // anything unclear goes to the strongest allowed model
  return { pick, web: pick.prov !== 'local' && !!(d ? d.web : /web|internet|search/i.test(text)), reason: String((d && d.reason) || '').slice(0, 120) };
}
const roughTokens = t => Math.ceil(t.length / 4);
const REFERS_BACK = /\b(that|this|it|those|above|previous|last|again|dat|dit|deze|die|daar\w*|hier\w*|ervan|erin|bovenstaande|vorige|laatste|opnieuw|het)\b/i;
export async function shortenHistory(chat, history, signal) {
  const latest = history[history.length - 1];
  if (!latest || latest.role !== 'user') return null;
  let earlier = history.slice(0, -1), kept = null;
  const text = plainText(latest), prev = earlier[earlier.length - 1];
  // Keep the last reply word for word when it is short, or when the new message points back at it ("make that a Word file").
  if (prev && prev.role === 'assistant' && answerOf(prev).trim() && (answerOf(prev).length <= 6000 || REFERS_BACK.test(text) || WANTS_FILE.test(text))) { kept = prev; earlier = earlier.slice(0, -1); }
  const line = m => `${m.role === 'user' ? 'User' : 'Assistant'}: ${(m.role === 'user' ? plainText(m) : answerOf(m)).slice(0, 6000)}${m.content.some(b => b.fileName) ? ` [attached: ${m.content.filter(b => b.fileName).map(b => b.fileName).join(', ')}]` : ''}`;
  const full = earlier.map(line).join('\n');
  if (full.length < 1600) return null;                                                // too short to be worth a summary
  const had = chat.brief && chat.brief.text ? chat.brief : null;
  let notes = had ? had.text : '';
  if (!had || had.n < earlier.length) {
    const fresh = earlier.slice(had ? had.n : 0).map(line).join('\n');
    const model = routerModel();
    const res = await fetch(baseOf('local') + '/chat/completions', { method: 'POST', headers: headers('local', keyOf('local')), signal,
      body: JSON.stringify({ model, stream: false, temperature: 0, max_tokens: 2500, messages: [{ role: 'system', content: BRIEF_PROMPT },
        { role: 'user', content: `${had ? `Summary so far:\n${had.text}\n\nNew messages since then:\n` : 'Conversation:\n'}${fresh}${/qwen/i.test(model) ? ' /no_think' : ''}` }] }) });
    if (!res.ok) throw await apiError(res, 'local');
    const j = await res.json(); notes = splitThink((j.choices && j.choices[0] && j.choices[0].message && j.choices[0].message.content) || '').text.trim();
    if (!notes) throw new Error('empty summary');
    chat.brief = { n: earlier.length, text: notes };
  }
  if (notes.length > full.length * 0.8) return null;                                  // the summary saved nothing
  const head = `Notes on our conversation so far (shortened to save tokens):\n${notes}`;
  const messages = kept
    ? [{ role: 'user', content: [{ type: 'text', text: head }] }, { role: 'assistant', content: [{ type: 'text', text: answerOf(kept) }] }, latest]
    : [{ role: 'user', content: [...latest.content.filter(b => b.fileName), { type: 'text', text: `${head}\n\nMy message now:\n${text}` }] }];
  const keptText = kept ? answerOf(kept) : '';
  return { messages, before: roughTokens(full + keptText + text), after: roughTokens(notes + keptText + text) };
}
