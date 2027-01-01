// Saving tokens: a local model decides which model should answer, and can shorten the conversation first.
import { COST, keyOfModel, PIDS, PROVIDERS, tierOf, toolsOk } from '../core/providers.js';
import { ready, S } from '../core/settings.js';
import { answerOf, plainText } from '../core/chats.js';
import { localDay } from '../core/dom.js';
import { sigOf } from '../core/sync-rules.js';
import { allModels, modelList } from './models.js';
import { ask } from './api.js';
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
  // The day of the device: the one the person means by 'today', also in the hours after midnight when UTC is not there yet.
  const question = `Today is ${localDay()}.\n\n${lines.length ? `Conversation so far:\n${lines.join('\n')}\n\n` : ''}Latest message:\n${latest}${/qwen/i.test(model) ? ' /no_think' : ''}`;
  const { text } = await ask('local', { model, system: routerPrompt(options), text: question, limit: 1500, temperature: 0, signal });
  let d = null; const m = text.match(/\{[\s\S]*?\}/); if (m) { try { d = JSON.parse(m[0]); } catch {} }
  const word = String((d && (d.model || d.route)) || text).toLowerCase();
  let pick = options.find(o => o.key.toLowerCase() === word.trim()) || options.filter(o => word.includes(o.key.toLowerCase())).sort((x, y) => y.key.length - x.key.length)[0];
  if (!pick && /\blocal\b/i.test(word) && options[0].prov === 'local') pick = options[0];
  if (!pick) pick = options[options.length - 1];                                       // anything unclear goes to the strongest allowed model
  return { pick, web: pick.prov !== 'local' && !!(d ? d.web : /web|internet|search/i.test(text)), reason: String((d && d.reason) || '').slice(0, 120) };
}
const roughTokens = t => Math.ceil(t.length / 4);
const REFERS_BACK = /\b(that|this|it|those|above|previous|last|again|dat|dit|deze|die|daar\w*|hier\w*|ervan|erin|bovenstaande|vorige|laatste|opnieuw|het)\b/i;
// Extreme saving: the earlier conversation goes as notes the local model wrote (chat.brief: { n, text, sig }, the notes on
// the first n earlier messages, whose lines give sig). The notes are brought up to date while those messages are still the
// same; once one was edited away, or another version is shown, they are made anew from the whole earlier conversation, so
// that notes on what is no longer in the chat never go out (notes saved before sig was kept are made anew once).
// Gives the messages to send in place of the history, or why there are none: null when there is no question to answer,
// { why: 'short' } when what went before is too short to shorten, { why: 'longer' } when the notes would not be shorter.
export async function shortenHistory(chat, history, signal) {
  const latest = history[history.length - 1];
  if (!latest || latest.role !== 'user') return null;
  let earlier = history.slice(0, -1), kept = null;
  const text = plainText(latest), prev = earlier[earlier.length - 1];
  // Keep the last reply word for word when it is short, or when the new message points back at it ("make that a Word file").
  if (prev && prev.role === 'assistant' && answerOf(prev).trim() && (answerOf(prev).length <= 6000 || REFERS_BACK.test(text) || WANTS_FILE.test(text))) { kept = prev; earlier = earlier.slice(0, -1); }
  const line = m => `${m.role === 'user' ? 'User' : 'Assistant'}: ${(m.role === 'user' ? plainText(m) : answerOf(m)).slice(0, 6000)}${m.content.some(b => b.fileName) ? ` [attached: ${m.content.filter(b => b.fileName).map(b => b.fileName).join(', ')}]` : ''}`;
  const lines = earlier.map(line), full = lines.join('\n');
  if (full.length < 1600) return { why: 'short' };                                    // too short to be worth a summary
  const sigUpTo = n => sigOf(lines.slice(0, n));
  const was = chat.brief && chat.brief.text ? chat.brief : null;
  const had = was && typeof was.sig === 'string' && was.n <= earlier.length && sigUpTo(was.n) === was.sig ? was : null;
  let notes = had ? had.text : '';
  if (!had || had.n < earlier.length) {
    const fresh = lines.slice(had ? had.n : 0).join('\n');
    const model = routerModel();
    const question = `${had ? `Summary so far:\n${had.text}\n\nNew messages since then:\n` : 'Conversation:\n'}${fresh}${/qwen/i.test(model) ? ' /no_think' : ''}`;
    notes = (await ask('local', { model, system: BRIEF_PROMPT, text: question, limit: 2500, temperature: 0, signal })).text.trim();
    if (!notes) throw new Error('empty summary');
    chat.brief = { n: earlier.length, text: notes, sig: sigUpTo(earlier.length) };
  }
  if (notes.length > full.length * 0.8) return { why: 'longer' };                    // the notes would save nothing
  const head = `Notes on our conversation so far (shortened to save tokens):\n${notes}`;
  // The last reply goes as it is, and what the privacy mask knows of it goes with it: who wrote it, whether it came back
  // under the mask, and the mark of what the local model read of it (features/mask.js), so that it is not read for names
  // again.
  const copy = kept && { role: 'assistant', content: [{ type: 'text', text: answerOf(kept) }] };
  if (copy) ['provider', 'masked', 'namesRead', 'steps'].forEach(k => { if (kept[k] !== undefined) copy[k] = kept[k]; });
  const messages = kept
    ? [{ role: 'user', content: [{ type: 'text', text: head }] }, copy, latest]
    : [{ role: 'user', content: [...latest.content.filter(b => b.fileName), { type: 'text', text: `${head}\n\nMy message now:\n${text}` }] }];
  const keptText = kept ? answerOf(kept) : '';
  return { messages, before: roughTokens(full + keptText + text), after: roughTokens(notes + keptText + text) };
}
