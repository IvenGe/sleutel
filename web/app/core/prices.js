// What the replies cost: the price of a model, and what tokens, a reply and a chat cost by it. Prices come from the lines
// below, from the lines the person wrote (Settings › Usage & costs › Prices, S.prices) and from a list a service already
// gave the page (S.models, OpenRouter); none is ever fetched. Nothing here touches the screen or the settings: what it
// needs is handed to it (own: the person's lines, listed: the lists of models), so Node loads and tests it.
import { PROVIDERS } from './providers.js';

// Per million tokens in dollars: input / output, and the price of input read from a cache as a third number. The Claude
// lines are by version, from the model and price table of Anthropic's claude-api reference (December 2026), and its
// prices of reading the cache. Claude Mythos 5.1 and 5.2 cost what Claude Fable 5.1 and 5.2 cost, and Claude Opus 5.6 and
// Sonnet 5.6 what Opus 5.5 and Sonnet 5.5 cost (cache reads $0.20 and $0.10), as that table lists.
export const PRICE_DEFAULT = `# Price per million tokens in dollars: input / output, and the price of cached input as a third number.
# The first line whose name the model's id holds wins, unless a digit or a later version follows the name there
# (claude-opus-5 takes claude-opus-5-20260101 but not claude-opus-5-5; gpt-5 takes gpt-5.1 but not gpt-50): put specific
# names first. A version without a line of its own takes the line of its family.
# Claude by version (Anthropic's prices of December 2026; Mythos 5.1 and 5.2 at the prices of Fable 5.1 and 5.2, Opus 5.6
# and Sonnet 5.6 at those of Opus 5.5 and Sonnet 5.5).
# Claude Haiku 5.5 costs 0.5 / 2.5 for a request over 100K tokens: the lower price is used, and the reply says "about".
claude-fable-5-2 = 8 / 40 / 0.2
claude-mythos-5-2 = 8 / 40 / 0.2
claude-fable-5-1 = 10 / 50 / 0.25
claude-mythos-5-1 = 10 / 50 / 0.25
claude-fable-5 = 10 / 50 / 1
claude-opus-5-6 = 4 / 20 / 0.2
claude-opus-5-5 = 4 / 20 / 0.2
claude-opus-5 = 5 / 25 / 0.5
claude-opus-4-8 = 5 / 25 / 0.5
claude-opus-4-7 = 5 / 25 / 0.5
claude-opus-4-6 = 5 / 25 / 0.5
claude-sonnet-5-6 = 2 / 10 / 0.1
claude-sonnet-5-5 = 2 / 10 / 0.1
claude-sonnet-5 = 2 / 10 / 0.2
claude-sonnet-4-6 = 3 / 15 / 0.3
claude-haiku-5-5 = 0.1 / 0.5 / 0.01
claude-haiku-4-5 = 1 / 5 / 0.1
# Claude by family, for a version without a line of its own: an estimate.
fable = 10 / 50
mythos = 10 / 50
opus = 5 / 25
sonnet = 3 / 15
haiku = 1 / 5
claude = 3 / 15
gemini-4-neon = 3 / 15
gemini-4-hydrogen = 1.5 / 7.5
gemini-4 = 4 / 20
flash-lite = 0.3 / 2.5
gemini = 0.83 / 4.13
kimi = 0.25 / 8.8
nano = 0.05 / 0.4
mini = 0.25 / 2
luna = 0.25 / 2
gpt = 1.25 / 10
deepseek-v4-pro = 0.55 / 2.2
deepseek = 0.28 / 0.42`;
// The table of before, which the Prices editor filled in as the person's own lines: a line of it among theirs is no
// price of theirs, so that an old copy never shadows a price above (claude-opus-5-5 is not 'opus = 5 / 25').
export const OLD_DEFAULT = `# Price per million tokens in dollars. The first line whose name appears in the model name is used.
# name = input / output
opus = 5 / 25
sonnet = 3 / 15
haiku = 1 / 5
claude = 3 / 15
gemini-4-neon = 3 / 15
gemini-4-hydrogen = 1.5 / 7.5
gemini-4 = 4 / 20
flash-lite = 0.3 / 2.5
gemini = 0.83 / 4.13
kimi = 0.25 / 8.8
nano = 0.05 / 0.4
mini = 0.25 / 2
luna = 0.25 / 2
gpt = 1.25 / 10
deepseek-v4-pro = 0.55 / 2.2
deepseek = 0.28 / 0.42`;
// The models that cost more for a request with a long prompt, and from how many tokens of prompt on: the price used is the
// lower one, so the price of such a reply is an estimate (roughCost). A reply of such a model keeps the prompt of its
// largest request as usage.top when it was that long (chat/send.js, features/council.js); longPrompt(model) says from
// how many tokens on, 0 for a model without such a price.
const LONGER = { 'claude-haiku-5-5': 1e5 };
export const longPrompt = model => { const id = idOf(model), x = Object.entries(LONGER).find(([name]) => holds(id, name)); return x ? x[1] : 0; };
// The family lines of Claude: a model priced by one of them has no line of its own, so its price is an estimate.
const FAMILY = new Set(['fable', 'mythos', 'opus', 'sonnet', 'haiku', 'claude']);

const LINE = /^\s*([^#=]+?)\s*=\s*([\d.]+)\s*\/\s*([\d.]+)(?:\s*\/\s*([\d.]+))?/;
const flat = line => String(line).replace(/\s+/g, '').toLowerCase();
// A model id, or the name of a line, as the lines are matched: in lower case, and a version of Claude written with a dot
// (OpenRouter's anthropic/claude-opus-5.5) as Anthropic writes it (claude-opus-5-5), so that it takes the line of its
// version and not the line of claude-opus-5. The dots of other names stay (gpt-5.1, gemini-3.8-flash).
const idOf = v => String(v || '').toLowerCase().replace(/(claude-[a-z]+-\d+)\.(\d+)/g, '$1-$2');
const linesOf = text => String(text || '').split('\n').map(text => {
  const x = text.match(LINE);
  return x && { name: idOf(x[1]), input: +x[2], output: +x[3], ...(x[4] != null ? { cached: +x[4] } : {}), text };
}).filter(Boolean);
const DEFAULTS = linesOf(PRICE_DEFAULT), KNOWN = new Set([...String(PRICE_DEFAULT).split('\n'), ...String(OLD_DEFAULT).split('\n')].map(flat));
const OLD = new Set(String(OLD_DEFAULT).split('\n').map(flat));
// Whether the name of a line counts for a model: the id holds it, and no digit follows it there. A name that ends in a
// version number is not taken by a later version either (claude-opus-5 not by claude-opus-5-7), but by a dated id of
// its own version (claude-opus-5-20260101, a number of more than two digits).
function holds(id, name) {
  for (let at = id.indexOf(name); at >= 0; at = id.indexOf(name, at + 1)) {
    const after = id.slice(at + name.length);
    if (/^\d/.test(after)) continue;
    if (/\d$/.test(name) && /^-\d{1,2}(?!\d)/.test(after)) continue;
    return true;
  }
  return false;
}
const lineFor = (lines, model) => { const id = idOf(model); return lines.find(l => holds(id, l.name)) || null; };
// The person's own lines of a text: what is no line of the default tables, and no comment. The Prices editor saves these.
export const ownLines = text => String(text || '').split('\n').filter(l => LINE.test(l) && !KNOWN.has(flat(l))).map(l => l.trim()).join('\n');
// Whether a service is spoken to in Anthropic's format, which reads its cache at a tenth of the input price by default and
// writes it at 1.25 times the input price.
const claudeWire = prov => !!PROVIDERS[prov] && PROVIDERS[prov].format === 'anthropic';
const cachedOf = (prov, line) => line.cached != null ? line.cached : claudeWire(prov) ? +(line.input * 0.1).toFixed(6) : line.input;

// The price of a model: [in, out, how, cached], per million tokens in dollars. how says where it came from, for the line
// under the model in the costs (features/costs.js): 'free' (on this computer), 'yours' (a line of the person's), 'listed'
// (the price its service lists, OpenRouter), 'default' (a line above, also a line of the person's with the same price),
// 'family' (a Claude version without a line of its own, priced by its family: an estimate), 'none' (an AI added by its
// address without a line) or 'guess' (a model no line names). The person's lines win, then the list, then the lines above.
export function priceOf(prov, model, own = '', listed = null) {
  if (prov === 'local' || (PROVIDERS[prov] && PROVIDERS[prov].onDevice)) return [0, 0, 'free', 0];
  const dflt = lineFor(DEFAULTS, model), mine = lineFor(linesOf(own).filter(l => !OLD.has(flat(l.text))), model);
  if (mine) {
    const same = dflt && dflt.input === mine.input && dflt.output === mine.output && cachedOf(prov, dflt) === cachedOf(prov, mine);
    return [mine.input, mine.output, same ? 'default' : 'yours', cachedOf(prov, mine)];
  }
  const got = ((listed && listed[prov]) || []).find(m => m && m.id === model && Array.isArray(m.price));
  if (got) return [+got.price[0], +got.price[1], 'listed', cachedOf(prov, { input: +got.price[0] })];
  if (dflt) return [dflt.input, dflt.output, FAMILY.has(dflt.name) ? 'family' : 'default', cachedOf(prov, dflt)];
  return PROVIDERS[prov] && PROVIDERS[prov].own ? [0, 0, 'none', 0] : [2, 10, 'guess', cachedOf(prov, { input: 2 })];
}
const count = v => (Number.isFinite(+v) && +v > 0 ? +v : 0);
// What tokens cost in dollars: u is { in, out, cr, cw } (a usage, or a day of the costs): in is the whole prompt, of
// which cr was read from a cache and cw written to it (Anthropic). A record of before has neither: none was cached.
export function costOf(prov, model, u, own = '', listed = null) {
  const [pin, pout, , pcached] = priceOf(prov, model, own, listed), cr = count(u && u.cr), cw = count(u && u.cw);
  const rest = Math.max(0, count(u && u.in) - cr - cw);
  return (rest * pin + cw * pin * (claudeWire(prov) ? 1.25 : 1) + cr * pcached + count(u && u.out) * pout) / 1e6;
}
// The same, or null when no price is known for the model (a guess, or an added AI without a line).
export function knownCost(prov, model, u, own = '', listed = null) {
  const how = priceOf(prov, model, own, listed)[2];
  return how === 'guess' || how === 'none' ? null : costOf(prov, model, u, own, listed);
}

const used = u => !!u && typeof u === 'object' && (count(u.in) > 0 || count(u.out) > 0);
const keyed = k => { const c = String(k).indexOf('::'); return c < 0 ? null : { prov: k.slice(0, c), model: k.slice(c + 2) }; };
// What a reply was paid with: its own tokens at its model, and those of the agents of its discussion by model. null when
// that cannot be said: a reply of a scheduled task (the server counted it, and the key of the site may have paid), agents
// of a reply of before (they were not counted by model; all: their part is then left out instead), or nothing counted.
function partsOf(m, all = false) {
  if (!m || m.task) return null;
  const parts = [];
  if (used(m.usage)) parts.push({ prov: m.provider || 'anthropic', model: m.model, u: m.usage });
  const a = m.agents && typeof m.agents === 'object' ? m.agents : null;
  if (a && a.n > 0 && (!a.by || typeof a.by !== 'object')) { if (!all) return null; }
  else if (a && a.n > 0) for (const [k, u] of Object.entries(a.by)) { const x = keyed(k); if (x && used(u)) parts.push({ ...x, u }); }
  return parts.length ? parts : null;
}
const here = prov => prov === 'local' || !!(PROVIDERS[prov] && PROVIDERS[prov].onDevice);
// What a reply cost in dollars, by the prices of its models; null when no price is known for a part of it, when nothing of
// it is counted, or when all of it ran on this computer (its line says so, and costs nothing).
export function replyCost(m, own = '', listed = null) {
  const parts = partsOf(m);
  if (!parts || parts.every(p => here(p.prov))) return null;
  let sum = 0;
  for (const p of parts) { const v = knownCost(p.prov, p.model, p.u, own, listed); if (v == null) return null; sum += v; }
  return sum;
}
// Whether the price of tokens of a model is an estimate: it is priced by the family of the model, or the model costs more
// for a long prompt and a request was that long (u.top).
function rough(prov, model, u, own, listed) {
  if (priceOf(prov, model, own, listed)[2] === 'family') return true;
  const limit = longPrompt(model);
  return !!limit && count(u && u.top) > limit;
}
// Whether the price of a reply is an estimate: one of its parts is.
export const roughCost = (m, own = '', listed = null) => (partsOf(m) || []).some(p => rough(p.prov, p.model, p.u, own, listed));
// Every message of a chat, also those of its versions that are not shown (an earlier answer, the conversation after an
// earlier form of an edited question), each once.
function eachMessage(list, visit) {
  for (const m of Array.isArray(list) ? list : []) {
    if (!m || typeof m !== 'object') continue;
    visit(m);
    if (Array.isArray(m.versions)) m.versions.forEach((tail, k) => { if (k !== m.vi) eachMessage(tail, visit); });
  }
}
// What a chat cost so far, in dollars (sum), and whether that is an estimate (rough: a part of it is): every reply of
// every version, every answer of another model to compare with (features/compare.js keeps what each asked), and the
// request that named the chat (chat/send.js nameChat). What has no known price, the replies of scheduled tasks and the
// messages a branch copied from the chat it came from (chat/versions.js branchOf marks them: they were paid for there)
// are left out.
export function chatTotal(chat, own = '', listed = null) {
  let sum = 0, est = false;
  const add = (prov, model, u) => { const v = knownCost(prov, model, u, own, listed); if (v == null) return; sum += v; est = est || rough(prov, model, u, own, listed); };
  eachMessage(chat && chat.messages, m => {
    if (m.role !== 'assistant' || m.task || m.copied) return;
    for (const p of partsOf(m, true) || []) add(p.prov, p.model, p.u);
    for (const c of Array.isArray(m.compare) ? m.compare : []) if (c && used(c.usage)) add(c.prov, c.model, c.usage);
    const t = m.titleUsage;
    if (t && used(t)) add(t.provider, t.model, t);
  });
  return { sum, rough: est };
}
export const chatCost = (chat, own = '', listed = null) => chatTotal(chat, own, listed).sum;
export const money = v => '$' + (v < 0.995 ? v.toFixed(v < 0.1 ? 3 : 2) : v < 100 ? v.toFixed(2) : Math.round(v));
// A price as the line under a reply and the menu of a chat say it: under $0.001 as that, an estimate with "about".
export const priceText = (v, rough = false) => v < 0.001 ? 'under $0.001' : (rough ? 'about ' : '') + money(v);
