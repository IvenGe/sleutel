// Multi-agent: several agents discuss the question, then one final answer is written.
import { I } from '../core/icons.js';
import { $, uid } from '../core/dom.js';
import { ALL, keyOfModel, PROVIDERS } from '../core/providers.js';
import { baseOf, keyOf, ready, S } from '../core/settings.js';
import { current, splitThink } from '../core/chats.js';
import { saveSettings } from '../core/save.js';
import { toast } from '../ui/toast.js';
import { closeMenu, openMenu } from '../ui/menu.js';
import { modelList, modelName } from '../chat/models.js';
import { apiError, explain, headers } from '../chat/api.js';
import { toApiMessages } from '../chat/formats.js';
import { systemText } from '../chat/system.js';
import { MASK_HINT, maskFiles, maskMessages, maskOn, maskText, unmaskText } from './mask.js';
import { addSpend } from './costs.js';
import { openEditor } from '../ui/editor.js';
import { subMenu } from '../ui/plusmenu.js';
import { renderModes } from '../ui/modes.js';
import { openSettings } from '../ui/settings.js';

if (!S.council || typeof S.council !== 'object') S.council = { on: false, rounds: 2 };
const COUNCIL_ROLES = [
  { name: 'Analyst', role: 'Reason carefully and step by step. Give a thorough, well-founded answer and say what you assume.' },
  { name: 'Critic', role: 'Be a sharp but fair critic. Look for errors, weak assumptions, missing cases and risks, in the question and in the other answers. Point them out concretely and say how to fix them.' },
  { name: 'Pragmatist', role: 'Focus on what works in practice: concrete steps, trade-offs, costs, and what the user should actually do.' },
];
if (!Array.isArray(S.council.agents) || S.council.agents.length < 2) S.council.agents = COUNCIL_ROLES.map(r => ({ id: uid(), ...r, model: '' }));
// "Mix AI services": the agents are spread over ChatGPT (OpenAI), Claude (Anthropic) and DeepSeek, as far as there are keys.
// Paused while the privacy mask is on, so the conversation does not go to more companies than the chat model's.
const MIX_ORDER = ['openai', 'anthropic', 'deepseek'];
export const mixOn = () => !!S.council.mix && !S.mask.on;
export const canRead = (p, chat) => !(chat && p === 'deepseek' && chat.messages.some(m => (m.content || []).some(b => b.type === 'image' || b.type === 'document')));   // DeepSeek reads no images or PDFs
export function mixServices(chat) {
  const all = MIX_ORDER.filter(p => ready(p) && modelList(p).length && mixChosen(p)).sort((x, y) => (y === S.provider) - (x === S.provider));   // the chat model's service first
  const okay = all.filter(p => canRead(p, chat));
  return okay.length ? okay : all;
}
const mixChosen = p => !Array.isArray(S.council.svcs) || S.council.svcs.includes(p);   // which services take part (all by default)
export function bestModel(p) {
  const pick = S.council.svcModel && S.council.svcModel[p];
  if (pick && modelList(p).some(m => m.id === pick)) return pick;                        // the model you chose for this service
  return p === S.provider ? S.model : ((modelList(p).find(m => PROVIDERS[p].prefer.test(m.id)) || modelList(p)[0]) || { id: '' }).id;
}
function agentModel(a, i = 0, chat = null) {
  if (a.model) { const cut = a.model.indexOf('::'), p = a.model.slice(0, cut), id = a.model.slice(cut + 2); if (ALL.includes(p) && ready(p) && canRead(p, chat)) return { prov: p, model: id }; }
  if (mixOn()) { const l = mixServices(chat); if (l.length) { const p = l[i % l.length]; return { prov: p, model: bestModel(p) }; } }
  return { prov: S.provider, model: S.model };
}
export const svcName = p => p === 'openai' ? 'ChatGPT' : p === 'anthropic' ? 'Claude' : PROVIDERS[p].name;
export async function askOnce(chat, sendChat, prov, model, system, signal, maxTokens = 3000) {
  const masked = maskOn(chat, prov);
  if (masked) { sendChat = await maskFiles(chat, sendChat); const last = sendChat.messages.filter(m => m.role === 'user').pop(); if (last) last.content.forEach(b => { if (b.type === 'text') maskText(chat, b.text); }); }
  const sys = masked ? [maskText(chat, system), MASK_HINT].join('\n\n') : system;
  const msgs = maskMessages(chat, prov, toApiMessages(sendChat, prov));
  const res = prov === 'anthropic'
    ? await fetch(baseOf(prov) + '/messages', { method: 'POST', headers: headers(prov, keyOf(prov)), signal, body: JSON.stringify({ model, max_tokens: maxTokens, system: sys, messages: msgs }) })
    : await fetch(baseOf(prov) + '/chat/completions', { method: 'POST', headers: headers(prov, keyOf(prov)), signal, body: JSON.stringify({ model, stream: false, messages: [{ role: 'system', content: sys }, ...msgs] }) });
  if (!res.ok) throw await apiError(res, prov);
  const j = await res.json();
  try { const u = j.usage || {}; addSpend(prov, model, { in: (u.input_tokens || 0) + (u.cache_read_input_tokens || 0) + (u.cache_creation_input_tokens || 0) || u.prompt_tokens || 0, out: u.output_tokens || u.completion_tokens || 0 }); } catch {}
  const text = j.choices ? ((j.choices[0] && j.choices[0].message && j.choices[0].message.content) || '') : (j.content || []).filter(b => b.type === 'text').map(b => b.text).join('');
  return splitThink(text).text.trim();
}
export async function runCouncil(chat, sendChat, step, queue, signal) {
  const agents = S.council.agents.slice(0, 5), rounds = Math.min(3, Math.max(1, +S.council.rounds || 2)), panel = agents.map(a => a.name).join(', ');
  const base = systemText(chat, false, ''), said = [];
  for (let r = 1; r <= rounds; r++) {
    const prev = said.filter(x => x.round === r - 1);
    await Promise.all(agents.map(async (a, i) => {
      const { prov, model } = agentModel(a, i, sendChat);
      const st = step({ t: 'agent', who: a.name, round: r, label: `${a.name}, round ${r}`, reason: `${modelName(prov, model)}${prov !== 'local' ? ` (${svcName(prov)})` : ''}`, text: '' });
      const sys = [base, `You are "${a.name}", one of ${agents.length} AI agents (${panel}) on a panel that discusses the user's latest message before one final answer is written for the user. ${a.role}`,
        r === 1 || !prev.length ? "Give your own answer to the user's latest message. Be concise: at most about 250 words."
          : `This is round ${r} of ${rounds}. What the panel said in the previous round:\n\n${prev.map(x => `### ${x.name}\n${x.text}`).join('\n\n')}\n\nReact to the others: say where you agree or disagree and why, correct mistakes (your own too), then give your improved answer. Be concise: at most about 250 words.`].filter(Boolean).join('\n\n');
      try { const t = await askOnce(chat, sendChat, prov, model, sys, signal); if (t) { said.push({ round: r, name: a.name, text: t }); st.text = unmaskText(chat, t); } }
      catch (e) { if (e.name === 'AbortError') throw e; st.reason = `${modelName(prov, model)} could not answer: ${explain(e, prov)}`.slice(0, 180); }
      st.done = true; queue();
    }));
    if (!said.some(x => x.round === r)) break;
  }
  if (!said.length) return '';
  return `Before you answer, a panel of AI agents (${panel}) discussed the user's latest message. Their discussion:\n\n${said.map(x => `### ${x.name}, round ${x.round}\n${x.text}`).join('\n\n')}\n\nNow write the final answer for the user. Build on the strongest points, fix the errors the panel found, and where the agents disagree, say briefly which view you follow and why. Answer the user directly; mention the panel only where it helps.`;
}
export function openCouncilMenu() {
  const n = S.council.agents.length, r = S.council.rounds || 2, svcs = mixServices(current());
  const mixSub = S.mask.on ? 'Paused while Privacy mask is on: every agent uses your chat model' : svcs.length < 2 ? 'Add API keys for at least two of ChatGPT, Claude and DeepSeek' : `Agents take turns on ${svcs.map(svcName).join(', ')}`;
  subMenu([
    { label: 'Multi-agent discussion', sub: `${n} agents, ${r} round${r > 1 ? 's' : ''}, then one final answer`, icon: I.agents, checked: !!S.council.on, run: () => { S.council.on = !S.council.on; saveSettings(); renderModes(); openCouncilMenu(); } },
    { label: 'Rounds of discussion', right: String(r), icon: I.retry, run: () => { S.council.rounds = r % 3 + 1; saveSettings(); openCouncilMenu(); } },
    { label: 'Mix AI services', sub: mixSub, icon: I.globe, checked: !!S.council.mix, run: () => { S.council.mix = !S.council.mix; saveSettings(); renderModes(); openCouncilMenu(); } },
    ...(S.council.mix ? MIX_ORDER.map(p => ({ label: svcName(p), sub: !ready(p) ? 'Add an API key in Settings to use it' : mixChosen(p) ? `Takes part, with ${modelName(p, bestModel(p))}` : 'Not used in the discussion',
      checked: ready(p) && mixChosen(p), run: () => { if (ready(p)) openMixService(p); else { closeMenu(); openSettings(); $('key-' + p).focus(); } } })) : []),
    { heading: 'Agents' },
    ...S.council.agents.map((a, i) => { const m = agentModel(a, i, current()); return { label: a.name, sub: `${a.model ? '' : mixOn() && svcs.length > 1 ? 'Mixed: ' : 'Chat model: '}${modelName(m.prov, m.model)}${m.prov !== 'local' ? ` (${svcName(m.prov)})` : ''}`, icon: I.pen, run: () => openAgentMenu(a) }; }),
    ...(n < 5 ? [{ label: 'Add an agent', icon: I.plus, run: () => editAgent(null) }] : []),
  ], { note: `Each agent makes its own request in every round, so one question costs about ${n * r + 1} requests. The agents don't search the web; the final answer can. Agents on different models give the most different views.${mixOn() && svcs.length > 1 ? ' With Mix AI services on, your conversation goes to each of these companies.' : ''}` });
}
// The line of the + menu that opens the menu above.
export const councilEntry = () => ({ label: 'Multi-agent', sub: 'Several agents discuss, then one answer', icon: I.agents, right: S.council.on ? 'On' : ' ', run: openCouncilMenu });
// Multi-agent as a pill: how many agents, and whether they are spread over several AI services for the open chat.
export const councilPill = ({ chat }) => S.council.on && { text: `${S.council.agents.length} agents${mixOn() && mixServices(chat).length > 1 ? ', mixed' : ''}`,
  title: `Multi-agent: ${S.council.agents.map(a => a.name).join(', ')} discuss before the final answer${S.council.mix && S.mask.on ? '. Mixing AI services is paused while Privacy mask is on.' : ''}`,
  remove() { S.council.on = false; saveSettings(); renderModes(); } };
// The / command that switches Multi-agent.
export const agentsCommand = { name: 'agents', note: 'turn Multi-agent on or off', run: () => { S.council.on = !S.council.on; saveSettings(); renderModes(); toast(S.council.on ? 'Multi-agent on' : 'Multi-agent off'); } };
function openMixService(p) {
  const on = mixChosen(p), toggle = () => { const cur = Array.isArray(S.council.svcs) ? S.council.svcs.slice() : MIX_ORDER.slice(); S.council.svcs = on ? cur.filter(x => x !== p) : [...cur, p]; saveSettings(); renderModes(); openMixService(p); };
  const items = [{ label: 'Back', icon: I.back, run: openCouncilMenu },
    { label: `Use ${svcName(p)} in the discussion`, sub: `${PROVIDERS[p].name} gets the conversation when an agent is on this service`, icon: I.agents, checked: on, run: toggle },
    { heading: `Model for ${svcName(p)}` },
    { label: p === S.provider ? 'Same as the chat model' : 'Best default', checked: !(S.council.svcModel && S.council.svcModel[p]), run: () => { if (S.council.svcModel) delete S.council.svcModel[p]; saveSettings(); openMixService(p); } }];
  modelList(p).forEach(m => items.push({ label: m.name, sub: m.name !== m.id ? m.id : '', checked: !!(S.council.svcModel && S.council.svcModel[p] === m.id), run: () => { S.council.svcModel = { ...(S.council.svcModel || {}), [p]: m.id }; saveSettings(); openMixService(p); } }));
  openMenu($('attach'), items);
}
function openAgentMenu(a) {
  const items = [{ label: 'Back', icon: I.back, run: openCouncilMenu }, { label: 'Edit name and role', icon: I.pen, run: () => editAgent(a) },
    { heading: 'Model' }, { label: 'Same as the chat model', checked: !a.model, run: () => { a.model = ''; saveSettings(); openAgentMenu(a); } }];
  ALL.filter(ready).forEach(p => modelList(p).forEach(m => items.push({ label: m.name, sub: PROVIDERS[p].name, checked: a.model === keyOfModel(p, m.id), run: () => { a.model = keyOfModel(p, m.id); saveSettings(); openAgentMenu(a); } })));
  if (S.council.agents.length > 2) items.push({ label: 'Remove this agent', icon: I.trash, danger: true, run: () => { S.council.agents = S.council.agents.filter(x => x !== a); saveSettings(); openCouncilMenu(); } });
  openMenu($('attach'), items);
}
function editAgent(a) {
  openEditor({ title: a ? 'Edit agent' : 'New agent', saveLabel: a ? 'Save agent' : 'Add agent', values: a || {},
    fields: [{ id: 'name', label: 'Name', placeholder: 'For example: Security expert' },
      { id: 'role', label: 'How this agent thinks', type: 'textarea', placeholder: 'For example: Look at every answer from the point of view of security and privacy.', help: 'Each agent gets the whole conversation plus this role, and in later rounds also what the other agents said.' }],
    onSave: v => { if (!v.name) return 'Give the agent a name.'; if (!v.role) return 'Describe how this agent should think.'; if (a) Object.assign(a, v); else S.council.agents.push({ id: uid(), model: '', ...v }); saveSettings(); renderModes(); toast('Agent saved'); } });
}
