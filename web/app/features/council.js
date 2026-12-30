// Multi-agent: several agents discuss the question, then one final answer is written. The agents of a round answer at
// the same time, and each step of the reply says who answers, with which model and where that runs. Its menu (+ ›
// Multi-agent) and its part of Settings (Modes › Multi-agent) are here too.
import { I } from '../core/icons.js';
import { app } from '../core/app.js';
import { el, uid } from '../core/dom.js';
import { ALL, keyOfModel, PIDS, PROVIDERS, tierOf } from '../core/providers.js';
import { ready, S } from '../core/settings.js';
import { current, plainText } from '../core/chats.js';
import { saveSettings } from '../core/save.js';
import { blockKind } from '../core/stored-rules.js';
import { confirmDialog, toast } from '../ui/toast.js';
import { allModels, modelList, modelName } from '../chat/models.js';
import { ask, explain } from '../chat/api.js';
import { ownSystem, ownTexts } from '../chat/system.js';
import { forgetSeen, heldStep, MASK_HINT, maskCount, maskFiles, maskLabel, maskMessages, maskOn, maskText, noteSent, readForNames, unmaskText } from './mask.js';
import { addSpend } from './costs.js';
import { longPrompt, priceOf } from '../core/prices.js';
import { perStep } from '../core/plan-count.js';
import { openEditor } from '../ui/editor.js';
import { subMenu } from '../ui/plusmenu.js';
import { renderModes } from '../ui/modes.js';
import { openKeyFor } from '../ui/settings.js';
import { openSettingsAt, refreshPart } from '../ui/settings-pages.js';
import { dropUndo, noteKept, saveSetting } from '../ui/settings-save.js';
import { menuEl } from '../ui/menu.js';
import { segEl, selectEl, settingList, settingRow, settingSection, switchEl } from '../ui/controls.js';
import { ON_DEVICE } from '../ui/step-lines.js';

if (!S.council || typeof S.council !== 'object') S.council = { on: false, rounds: 2 };
const COUNCIL_ROLES = [
  { name: 'Analyst', role: 'Reason carefully and step by step. Give a thorough, well-founded answer and say what you assume.' },
  { name: 'Critic', role: 'Be a sharp but fair critic. Look for errors, weak assumptions, missing cases and risks, in the question and in the other answers. Point them out concretely and say how to fix them.' },
  { name: 'Pragmatist', role: 'Focus on what works in practice: concrete steps, trade-offs, costs, and what the user should actually do.' },
];
if (!Array.isArray(S.council.agents) || S.council.agents.length < 2) S.council.agents = COUNCIL_ROLES.map(r => ({ id: uid(), ...r, model: '' }));
const MAX_AGENTS = 5;
// More agents can come together (two devices that each add one merge their lists): the first MAX_AGENTS take part, and
// the words that count the requests say so first.
const firstOnly = n => (n > MAX_AGENTS ? `Only the first ${MAX_AGENTS} agents take part. ` : '');
// The names and roles of the agents that you wrote yourself: every agent gets them, so under the privacy mask the
// local model reads them for names before they go out (chat/send.js, hideNames).
export const agentTexts = () => S.council.on ? S.council.agents.slice(0, MAX_AGENTS).filter(a => !COUNCIL_ROLES.some(r => r.name === a.name && r.role === a.role)).map(a => `${a.name}\n${a.role}`) : [];
const roundsNow = () => Math.min(3, Math.max(1, +S.council.rounds || 2));
// What one reply asks of the models, as the work plan counts its steps (features/plan.js): the reply, and with
// Multi-agent on a request of every agent that takes part, in every round.
export const requestsPerStep = () => perStep({ on: !!S.council.on, agents: Math.min(S.council.agents.length, MAX_AGENTS), rounds: roundsNow() });
// A plan that waits for Start or Continue says what its steps will ask (features/plan.js paintPlan), and that changes
// with Multi-agent, its rounds and its agents. The places here that change them call this one function right after,
// as they draw nothing of the plan themselves, so that Start never asks more than its line said.
let countChanged = () => {};
export function onCountChange(fn) { countChanged = fn; }
// "Mix AI services": the agents are spread over OpenAI, Anthropic and DeepSeek, as far as there are keys, over the
// services set up from their card (Gemini, OpenRouter, an AI added by its address) once they are set up, and over the
// model on this computer once it is chosen: it is offered, never assumed, so that nobody's discussion changes by
// itself. Paused while the privacy mask is on, so the conversation does not go to more companies than the chat model's.
const MIX_FIRST = ['openai', 'anthropic', 'deepseek'];
const mixOrder = () => [...MIX_FIRST, ...PIDS.filter(p => PROVIDERS[p].extra && ready(p)), ...(ready('local') ? ['local'] : [])];
export const mixOn = () => !!S.council.mix && !S.mask.on;
export const canRead = (p, chat) => !(chat && p === 'deepseek' && chat.messages.some(m => (m.content || []).some(b => ['image', 'document'].includes(blockKind(b)))));   // DeepSeek reads no images or PDFs, also none kept on the Sleutel server
export function mixServices(chat) {
  const all = mixOrder().filter(p => ready(p) && modelList(p).length && mixChosen(p)).sort((x, y) => (y === S.provider) - (x === S.provider));   // the chat model's service first
  const okay = all.filter(p => canRead(p, chat));
  return okay.length ? okay : all;
}
// Which services take part: every service on the internet until one is left out, and the local model once chosen.
// S.council.svcs is written the first time a service is switched, starting from what took part until then.
const mixChosen = p => Array.isArray(S.council.svcs) ? S.council.svcs.includes(p) : p !== 'local';
function choose(p, on) {
  const now = Array.isArray(S.council.svcs) ? S.council.svcs.slice() : mixOrder().filter(x => x !== 'local');
  S.council.svcs = on ? [...new Set([...now, p])] : now.filter(x => x !== p);
}
// The model chosen for a service of the mix while its list still has it; '' for the best default, which it then gets.
const pickOf = p => { const x = (S.council.svcModel || {})[p]; return x && modelList(p).some(m => m.id === x) ? x : ''; };
export function bestModel(p) {
  const pick = pickOf(p);
  if (pick) return pick;                                                                    // the model you chose for this service
  return p === S.provider ? S.model : ((modelList(p).find(m => PROVIDERS[p].prefer.test(m.id)) || modelList(p)[0]) || { id: '' }).id;
}
function setSvcModel(p, id) {
  const all = { ...(S.council.svcModel || {}) };
  if (id) all[p] = id; else delete all[p];
  S.council.svcModel = all;
}
// The model chosen for an agent, { p, id }, while it can be used: its service is set up and still has it (also when the
// menus hide it as an older one). Else null, and the agent answers as one without a model of its own, as the chat model
// is repaired when its model goes (chat/models.js ensureModel). The choice is kept, and holds again once it is back.
function ownSeat(a) {
  const cut = a && a.model ? a.model.indexOf('::') : -1; if (cut < 1) return null;
  const p = a.model.slice(0, cut), id = a.model.slice(cut + 2);
  return ALL.includes(p) && ready(p) && allModels(p).some(m => m.id === id) ? { p, id } : null;
}
// The models of service p that an agent's select and menu offer: those of the model menu, and the agent's own model
// where that menu hides it as an older one, so that the model the agent answers on is always among them.
function modelsFor(a, p) {
  const l = modelList(p), own = ownSeat(a);
  return own && own.p === p && !l.some(m => m.id === own.id) ? [...l, { id: own.id, name: modelName(p, own.id) }] : l;
}
// Where an agent answers: on the model chosen for it, else on its turn in the mix, else on the chat model. how says which.
function agentModel(a, i = 0, chat = null) {
  const own = ownSeat(a);
  if (own && canRead(own.p, chat)) return { prov: own.p, model: own.id, how: 'own' };
  if (mixOn()) { const l = mixServices(chat); if (l.length) { const p = l[i % l.length]; return { prov: p, model: bestModel(p), how: 'mix' }; } }
  return { prov: S.provider, model: S.model, how: 'chat' };
}
// The name of a service, as Settings calls it; where a model runs: that service, or this computer.
export const svcName = p => (PROVIDERS[p] || { name: p }).name;
const placeOf = p => PROVIDERS[p] && PROVIDERS[p].onDevice ? ON_DEVICE : svcName(p);
const free = p => PROVIDERS[p] && PROVIDERS[p].onDevice ? ', free' : '';
// An agent's colour. An svg, like the icon of any other menu line, so that the first span of a line stays its label.
const dotOf = i => `<svg class="agent-dot" data-i="${i + 1}" aria-hidden="true"></svg>`;
// One question to a model, for an agent (and for compare, canvas and plan). tally: the count of a discussion, which the line
// under its reply shows (runCouncil). While the answer is on its way app.asking counts it: Lock when idle (ui/lock.js)
// waits for it, as a lock would drop an answer that is paid for.
export async function askOnce(...args) {
  app.asking++;
  try { return await askModel(...args); } finally { app.asking--; }
}
async function askModel(chat, sendChat, prov, model, system, signal, maxTokens = 3000, tally = null) {
  const masked = maskOn(chat, prov);
  if (masked) { sendChat = await maskFiles(chat, sendChat); const last = sendChat.messages.filter(m => m.role === 'user').pop(); if (last) last.content.forEach(b => { if (b.type === 'text') maskText(chat, b.text); }); }
  const sys = masked ? [maskText(chat, system), MASK_HINT].join('\n\n') : system;
  // Its instructions go with this very request (features/mask.js noteSent), noted as it is masked: the agents of a round
  // are asked at the same time, and chat/api.js ask waits before it masks, so a note made before ask could go with another.
  const { text, usage } = await ask(prov, { model, system: sys, messages: sendChat.messages, mask: part => { if (masked) noteSent(chat, sys); return maskMessages(chat, prov, part); }, room: maxTokens, signal });
  try { addSpend(prov, model, usage); } catch {}
  if (tally) tallied(tally, prov, model, usage);
  return text.trim();
}
// Adds what one request took to a tally: its tokens in and out, what of the input was read from a cache and written to it
// (cr, cw, only when there is any), and with by the same by model (by['<provider>::<model>']), so that the price of a
// discussion can be told (core/prices.js replyCost). top: the prompt of a request so long that some models cost more.
function tallied(tally, prov, model, usage) {
  const u = usage || {}, key = `${prov}::${model}`;
  const add = t => { t.n++; t.in += u.in || 0; t.out += u.out || 0; for (const k of ['cr', 'cw']) if (u[k] > 0) t[k] = (t[k] || 0) + u[k]; return t; };
  add(tally);
  if (tally.by) { const b = add(tally.by[key] || (tally.by[key] = { in: 0, out: 0, n: 0 })); if (longPrompt(model) && u.in > longPrompt(model)) b.top = Math.max(b.top || 0, u.in); }
}

/* ---- the discussion ---- */
// The reply the discussion is for. chat/send.js puts it last in the chat before anything is asked, and notes on it
// who writes it (provider, model) and where Save tokens sent the question (routed: 'local' for this computer, 'cloud'
// for the cloud model the local model picked).
const replyOf = chat => { const m = chat && chat.messages[chat.messages.length - 1]; return m && m.role === 'assistant' && m.pending ? m : null; };
// Where each agent answers in this discussion. When the local model keeps the question on this computer, nothing of
// it goes to a service on the internet: an agent that would ask one answers with the local model instead. When it sends
// the question to a cloud model that costs no more than the chat model (noDearer), often a cheaper one for an easy
// question, the agents that would answer on the chat model answer on that model too, as the reply is written there
// ('route'). A dearer one (a hard question, a picture, research, a local model that did not answer) writes the reply
// only: the agents stay on the chat model, so that Save tokens never makes a discussion cost more. An agent with a model
// of its own, or on its turn in Mix AI services, keeps that model: you chose it for that agent or that service, and
// + › Multi-agent names it. One whose service cannot read the conversation (DeepSeek and a picture) keeps the chat model,
// as in the mix.
function seatsOf(agents, sendChat, reply) {
  const P = reply && PROVIDERS[reply.provider];
  const here = !!P && reply.routed === 'local' && !!P.onDevice;
  const cloud = !!P && reply.routed === 'cloud' && !P.onDevice && !!reply.model && canRead(reply.provider, sendChat) && noDearer(reply.provider, reply.model)
    && !dearerWhenLong(reply.model, sendChat);
  return agents.map((a, i) => {
    const s = agentModel(a, i, sendChat);
    if (here && !PROVIDERS[s.prov].onDevice) return { prov: reply.provider, model: reply.model };
    return cloud && onChatModel(s, sendChat) ? { prov: reply.provider, model: reply.model, how: 'route' } : s;
  });
}
// Whether model id of service p costs no more than the chat model, to read and to write, by the prices of Usage & costs
// (core/prices.js priceOf: yours, then the list's, then the default lines), as for a new agent (newAgentModel). A name
// says little of the price: every Gemini model has 'mini' in its name, and on OpenRouter Kimi K3.1 Pro and Claude Opus 5
// are of one size by their names (core/providers.js tierOf). Only where a price is not known does the size decide, and
// then only a smaller model counts as cheaper: one of the same size can cost far more.
function noDearer(p, id) {
  const [a, b, h] = priceOf(p, id, S.prices, S.models), [c, d, k] = priceOf(S.provider, S.model, S.prices, S.models);
  const known = x => x !== 'guess' && x !== 'none';
  return known(h) && known(k) ? a <= c && b <= d : tierOf(id) < tierOf(S.model);
}
// Whether a pick costs more for this conversation than its price line says (core/prices.js longPrompt: Claude Haiku 5.5
// costs more past 100K tokens) while the chat model has no such price at that length: then the agents stay on the chat
// model. The size is counted roughly from the messages as they are kept, which counts pictures and steps too: it errs
// towards keeping the chat model, never towards a dearer pick.
function dearerWhenLong(model, chat) {
  const size = JSON.stringify((chat && chat.messages) || []).length / 4, past = m => longPrompt(m) > 0 && size > longPrompt(m);
  return past(model) && !past(S.model);
}
// Whether a seat is that of an agent on the chat model, which follows a cloud route (seatsOf): one without a model of its
// own, also on its turn in a mix of fewer than two services. Such a mix mixes nothing ('Needs two services'), and its turn
// on the chat model's service is the chat model, as + › Multi-agent says ('Chat model: …'). A turn on another model, or
// in a mix of two services or more, is the turn the mix gives that agent, and stays.
const onChatModel = (s, chat) => s.how === 'chat' || (s.how === 'mix' && s.prov === S.provider && s.model === S.model && mixServices(chat).length < 2);
// Under the privacy mask the local model looks for names before anything leaves this computer. chat/send.js does that
// when the model that writes the reply is on a service. When that model runs on this computer nothing was looked at,
// and an agent on a service would send the names of the whole conversation as they are. Then the discussion looks,
// once, before its first request: in all it has not read yet of what the agents get (features/mask.js readForNames):
// every message, also of the earlier turns that stayed here, your own instructions, those of the project and of the
// agents, and the files.
async function hideNames(chat, sendChat, reply, seats, step, queue, signal) {
  if (maskOn(chat, reply ? reply.provider : S.provider) || !seats.some(s => maskOn(chat, s.prov)) || !S.mask.detect || !ready('local')) return;
  const st = step({ t: 'route', label: 'Masking private values', reason: '' });
  const before = maskCount(chat), say = t => { st.reason = t; queue(); }, mine = [...ownTexts(chat), ...agentTexts()];
  await maskFiles(chat, chat, say);                     // reads the PDFs on this device, so that their names can be looked for
  let note;
  try { note = await readForNames(chat, signal, { msgs: [...new Set([...chat.messages, ...sendChat.messages])], mine, files: true, say }); }
  catch (e) { heldStep(st, e); queue(); throw e; }
  sendChat.messages.forEach(m => { if (!m.pending) maskText(chat, plainText(m)); });
  mine.forEach(t => maskText(chat, t));
  const now = maskCount(chat);
  st.label = maskLabel(now, note);
  st.reason = [now > before ? `${now - before} new` : '', note].filter(Boolean).join(', '); st.done = true; queue();
}
// What an agent on this computer said goes on to the agents of the next round and to the final answer. When one of those
// is on a service under the mask, the local model reads it for names first, as it reads a reply written on this
// computer, and a step says so and what it could not read.
async function hideSaid(chat, heard, seats, reply, more, step, queue, signal) {
  const onward = (more && seats.some(s => maskOn(chat, s.prov))) || maskOn(chat, reply ? reply.provider : S.provider);
  const here = heard.filter((x, i) => x && PROVIDERS[seats[i].prov] && PROVIDERS[seats[i].prov].onDevice).map(x => x.text);
  if (!onward || !here.length || !S.mask.detect || !ready('local')) return;
  const st = step({ t: 'route', label: 'Masking private values', reason: '' });
  let note;
  try { note = await readForNames(chat, signal, { texts: here, keep: false, say: t => { st.reason = t; queue(); }, reading: 'your local model looks for names in what was said' }); }
  catch (e) { heldStep(st, e); queue(); throw e; }
  st.label = 'Looked for names in what was said'; st.reason = note; st.done = true; queue();
}
// Why an agent could not answer, without the advice to choose Retry: the discussion went on without it. A model that its
// service does not have is chosen anew where it was chosen, in + › Multi-agent: the agent's own, or the one of its
// service in the mix. Only the chat model is picked below the message box; an agent on the model Save tokens picked
// ('route') is told as one on the chat model, as the reply on that model is.
function whyNot(e, prov, a, how) {
  let why = explain(e, prov).replace(/\s*(?:Wait a moment, then c|C)hoose Retry[^.]*\./g, '').replace(/,? then choose Retry/g, '').trim();
  const at = how === 'own' ? a.name : how === 'mix' ? svcName(prov) : '';
  if (at && e.status === 404) {
    why = why.replace(/\s*Pick another model below the message box\./, '');
    why = `${why}${/[.!?]$/.test(why) ? '' : '.'} Choose another model for ${at} in + › Multi-agent.`;
  }
  return why.slice(0, 300);
}
export async function runCouncil(chat, sendChat, step, queue, signal) {
  const agents = S.council.agents.slice(0, MAX_AGENTS), rounds = roundsNow(), panel = agents.map(a => a.name).join(', ');
  const reply = replyOf(chat), seats = seatsOf(agents, sendChat, reply), mine = [];
  // Each agent's model and where it runs are named as the discussion starts, so that a service removed during it keeps
  // its name in the steps.
  const named = seats.map(s => ({ name: modelName(s.prov, s.model), place: placeOf(s.prov) }));
  // What the discussion asks, for the line under its reply (ui/message-parts.js usageNote): how many requests, their
  // tokens, and whether an agent sends the conversation to a service that is not on this computer.
  const tally = reply ? (reply.agents = { n: 0, in: 0, out: 0, away: seats.some(s => !PROVIDERS[s.prov].onDevice), by: {} }) : null;
  await hideNames(chat, sendChat, reply, seats, step, queue, signal);
  // An agent gets your own instructions, what is remembered, the project's and the skills' (chat/system.js ownSystem),
  // and none of the hints for files, pictures, code or research: it only talks the question over, and the final answer,
  // which keeps every hint, is the one that saves files, shows pictures, runs code and searches the web. Every request of
  // an agent is shorter for it. Under the mask askModel masks all of it, as these are the texts the local model read for
  // names (ownTexts).
  const base = ownSystem(chat), said = [];
  try {
    for (let r = 1; r <= rounds; r++) {
      const prev = said.filter(x => x.round === r - 1), heard = [];      // heard[i]: what agent i said in this round
      await Promise.all(agents.map(async (a, i) => {
        const { prov, model, how } = seats[i], { name, place } = named[i];
        const st = step({ t: 'agent', who: a.name, idx: i + 1, round: r, rounds, model: name, place, label: `${a.name}, round ${r}`, reason: `${name} · ${place}`, text: '' });
        mine.push(st);
        const sys = [base, `You are "${a.name}", one of ${agents.length} AI agents (${panel}) on a panel that discusses the user's latest message before one final answer is written for the user. ${a.role}`,
          r === 1 || !prev.length ? "Give your own answer to the user's latest message. Be concise: at most about 250 words."
            : `This is round ${r} of ${rounds}. What the panel said in the previous round:\n\n${prev.map(x => `### ${x.name}\n${x.text}`).join('\n\n')}\n\nReact to the others: say where you agree or disagree and why, correct mistakes (your own too), then give your improved answer. Be concise: at most about 250 words.`].filter(Boolean).join('\n\n');
        try {
          const t = await askOnce(chat, sendChat, prov, model, sys, signal, 3000, tally);
          if (t) { heard[i] = { round: r, name: a.name, text: t }; st.text = unmaskText(chat, t); } else st.failed = 'It gave an empty answer.';
        } catch (e) { if (e.name === 'AbortError') throw e; st.failed = whyNot(e, prov, a, how); }
        if (st.failed) st.reason = `${name} could not answer: ${st.failed}`.slice(0, 180);      // what a version of the app from before st.failed shows
        st.done = true; queue();
      }));
      // In the order of the agents, not in the order their answers came in: what the next round and the final answer
      // read is then the same however fast each service was.
      heard.forEach(x => { if (x) said.push(x); });
      if (!said.some(x => x.round === r)) break;
      await hideSaid(chat, heard, seats, reply, r < rounds, step, queue, signal);
    }
  } catch (e) {
    if (e.name === 'AbortError') mine.forEach(st => { if (!st.done) st.stopped = true; });       // stopped: the agents still at work did not answer
    throw e;
  }
  // The final answer is written by the model of the reply, which the steps name before it starts. A version of the app
  // from before this kind of step draws it as a tool, 'Used <name>'.
  const by = reply || { provider: S.provider, model: S.model }, model = modelName(by.provider, by.model), place = placeOf(by.provider);
  step({ t: 'agent-final', model, place, name: `${model} (${place}) for the final answer` });
  if (!said.length) return '';
  return `Before you answer, a panel of AI agents (${panel}) discussed the user's latest message. Their discussion:\n\n${said.map(x => `### ${x.name}, round ${x.round}\n${x.text}`).join('\n\n')}\n\nNow write the final answer for the user. Build on the strongest points, fix the errors the panel found, and where the agents disagree, say briefly which view you follow and why. Answer the user directly; mention the panel only where it helps.`;
}

/* ---- the agents: kept in S.council.agents ---- */
const sameAgent = a => x => x === a || (!!a.id && x.id === a.id);
const byId = id => S.council.agents.find(x => x.id === id);
// The ⋯ of an agent's row in Settings, found again by its id once the part is drawn anew.
const menuId = id => 'councilMenu-' + id;
// Writes the agents. In Settings, as in every list there, an agent added, edited or removed is saved as it is, without
// Undo, and an Undo still offered for an earlier change goes (it may be about this agent). The part is then drawn anew;
// focus: the agent whose ⋯ gets the focus that went with the old part. An agent that is removed, or whose name or role
// changed, takes the names the privacy mask found in what it was along (features/mask.js forgetSeen); one that comes
// back is read again.
function setAgents(list, inSettings, focus) {
  const text = a => `${a.name}\n${a.role}`, now = new Set(list.map(text));
  forgetSeen(S.council.agents.map(text).filter(t => !now.has(t)));
  S.council.agents = list; renderModes(); countChanged();
  if (!inSettings) { saveSettings(); return; }
  dropUndo(); noteKept(saveSettings());
  refreshPart(councilSettings.box).then(() => { const b = focus && document.getElementById(menuId(focus.id)); if (b) b.focus(); });
}
// The model a new agent starts on ('<provider>::<model>'): the small model of the chat model's service, found as the
// name of a chat is asked of it (chat/send.js nameChat), so that a discussion costs less. None ('', no model of its own)
// with Mix AI services on, where the agent takes its turn in the mix; for a chat model on this computer, which costs
// nothing; and when the service has no small model or the chat model is that one. From then on it is the agent's own
// model, as one chosen in its menu: it stays on that service when the chat model moves to another one, and its line in
// + › Multi-agent names it.
// The small model is found by its name, and on OpenRouter a name says nothing of the price: of the models taken from
// its list, one called Flash can cost more than the chat model (Gemini 3.8 Flash reads at over three times the price of
// Kimi K3.1 Pro). So it is taken only when it costs less to read and no more to write, by the prices of Usage & costs
// (core/prices.js priceOf: yours, then the list's, then the default lines), as the help under the role promises; not
// when either price is not known.
function newAgentModel() {
  const p = S.provider, P = PROVIDERS[p];
  if (mixOn() || !P || P.onDevice || !ready(p)) return '';
  const small = modelList(p).find(m => P.small.test(m.id));
  if (!small || small.id === S.model) return '';
  const [sIn, sOut, sHow] = priceOf(p, small.id, S.prices, S.models), [cIn, cOut, cHow] = priceOf(p, S.model, S.prices, S.models);
  const known = h => h !== 'guess' && h !== 'none';
  return known(sHow) && known(cHow) && sIn < cIn && sOut <= cOut ? keyOfModel(p, small.id) : '';
}
function editAgent(a, inSettings = false) {
  // A new agent gets its model as the editor opens, so that the help under its role names the model it is saved with.
  const model = a ? '' : newAgentModel(), seat = model ? ownSeat({ model }) : null;
  const help = `Each agent gets the whole conversation plus this role, and in later rounds also what the other agents said.${seat
    ? ` A new agent answers on ${modelName(seat.p, seat.id)}, the small model of ${svcName(seat.p)}, so that a discussion costs less: choose another model in its menu.` : ''}`;
  openEditor({ title: a ? 'Edit agent' : 'New agent', saveLabel: a ? 'Save agent' : 'Add agent', values: a || {},
    fields: [{ id: 'name', label: 'Name', placeholder: 'For example: Security expert' },
      { id: 'role', label: 'How this agent thinks', type: 'textarea', placeholder: 'For example: Look at every answer from the point of view of security and privacy.', help }],
    onSave: v => {
      if (!v.name) return 'Give the agent a name.'; if (!v.role) return 'Describe how this agent should think.';
      setAgents(a ? S.council.agents.map(x => sameAgent(a)(x) ? { ...x, ...v } : x) : [...S.council.agents, { id: uid(), model, ...v }], inSettings);
      toast('Agent saved');
    } });
}
// Removing an agent asks first. The focus then goes to the agent that takes its place in the list, or the one before:
// its line in the menu, its ⋯ in Settings. From the menu, the menu comes back: the agents that are left, or, when the
// answer was no, this agent's menu on the line that asked.
async function removeAgent(a, inSettings = false) {
  const yes = await confirmDialog(`Remove ${a.name}?`, 'It no longer takes part in discussions. Your chats stay as they are.', 'Remove agent', { danger: true });
  const at = S.council.agents.findIndex(sameAgent(a)), left = S.council.agents.filter(x => !sameAgent(a)(x)), next = left[at] || left[at - 1];
  if (yes) { setAgents(left, inSettings, next); if (inSettings) toast('Agent removed'); }
  if (!inSettings) { if (yes) openCouncilMenu(next && next.name); else openAgentMenu(a, 'Remove this agent'); }
}

/* ---- + › Multi-agent ---- */
// What an agent's line says about its model: the chat model, its turn in the mix, or the model chosen for it.
function seatLine(a, i, chat) {
  const s = agentModel(a, i, chat), same = s.prov === S.provider && s.model === S.model;
  return `${s.how === 'own' ? '' : same ? 'Chat model: ' : 'Mixed: '}${modelName(s.prov, s.model)} · ${placeOf(s.prov)}${free(s.prov)}`;
}
function mixLine(svcs) {
  // An agent with a model of its own keeps it under the mask, as a new agent does with its small model (newAgentModel),
  // also once the chat model is on another service: its line above names where it answers.
  if (S.mask.on) return 'Paused while Privacy mask is on: an agent without a model of its own uses your chat model';
  if (svcs.length > 1) return `Agents take turns on ${svcs.map(svcName).join(', ')}`;
  return mixOrder().filter(p => ready(p) && modelList(p).length).length > 1 ? 'Needs two services: switch on another one below'
    : 'Needs two services: add a key, connect a local model or add an AI by its address';
}
const connectLocal = () => ({ label: 'Connect a local model', sub: 'Free, and nothing leaves this computer', icon: I.key(16, 1.8), dialog: true, run: () => openKeyFor('local') });
// A service in the mix: what it does in the discussion, and its menu; without a key, the way to its key. One that is
// chosen but has no model to offer takes no part (mixServices): its line says so and leads to its connection.
function serviceLine(p) {
  if (!ready(p)) return p === 'local' ? connectLocal() : { label: svcName(p), sub: 'Add a key to use it', dialog: true, run: () => openKeyFor(p) };
  if (mixChosen(p) && !modelList(p).length) return { label: svcName(p), sub: 'No models found. Check the connection', dialog: true, run: () => openKeyFor(p) };
  return { label: svcName(p), sub: mixChosen(p) ? `Takes part, with ${modelName(p, bestModel(p))}${free(p)}` : 'Not used in the discussion', menu: true, run: () => openMixService(p) };
}
// at: the label of the line that gets the focus when the menu comes back: the line whose list a choice was made in, or
// the agent that took the place of one that was removed.
export function openCouncilMenu(at) {
  const chat = current(), n = S.council.agents.length, r = roundsNow(), svcs = mixServices(chat), seats = Math.min(n, MAX_AGENTS);
  const cloud = svcs.filter(p => !PROVIDERS[p].onDevice);
  // The note says what one question asks, and with Work plan on what a plan of 10 steps asks, with the agents that take
  // part: at most MAX_AGENTS, as runCouncil and the line of the plan count them (with more listed, it says so first, as
  // the sum would not add up for the agents in the list). It says so while Multi-agent is off too, for when it is
  // switched on.
  // With Save tokens on it says that an agent without a model of its own follows the model the local model picks, unless
  // that costs more than the chat model (seatsOf, noDearer); not in a mix of two services or more, where such an agent
  // takes its turn in the mix instead.
  // Save tokens picks nothing for a chat model on this computer, nor without a model on this computer to pick with.
  const follows = S.saveTokens && !PROVIDERS[S.provider].onDevice && ready('local') && onChatModel(agentModel({ model: '' }, 0, chat), chat);
  subMenu([
    { label: 'Multi-agent discussion', sub: `${n} agents, ${r} round${r > 1 ? 's' : ''}, then one final answer`, icon: I.agents, on: !!S.council.on, run: () => { S.council.on = !S.council.on; saveSettings(); renderModes(); countChanged(); openCouncilMenu(); } },
    { label: 'Rounds of discussion', right: String(r), icon: I.retry, menu: true, run: openRoundsMenu },
    { heading: 'Agents' },
    ...S.council.agents.map((a, i) => ({ label: a.name, sub: seatLine(a, i, chat), icon: dotOf(i), menu: true, run: () => openAgentMenu(a) })),
    ...(n < MAX_AGENTS ? [{ label: 'Add an agent', icon: I.plus, dialog: true, run: () => editAgent(null) }] : []),
    { heading: 'AI services' },
    { label: 'Mix AI services', sub: mixLine(svcs), icon: I.globe, on: !!S.council.mix, run: () => { S.council.mix = !S.council.mix; saveSettings(); renderModes(); openCouncilMenu(); } },
    ...(S.council.mix ? mixOrder().filter(p => p !== 'local').map(serviceLine) : []),
    ...(!ready('local') ? [connectLocal()] : S.council.mix ? [serviceLine('local')] : []),
    { label: 'Settings', sub: 'Modes › Multi-agent', icon: I.gear, dialog: true, run: () => openSettingsAt(councilSettings.box) },
  ], { note: `${firstOnly(n)}Each agent makes its own request in every round, so one question costs about ${seats * r + 1} requests.${S.planMode ? ` With Work plan on, every step is discussed too: a plan of 10 steps costs about ${10 * (seats * r + 1) + 1} requests.` : ''}${follows ? ' With Save tokens on, an agent without a model of its own answers on the model it picks, unless it costs more than the chat model.' : ''} The agents don't search the web; the final answer can. Agents on different models give the most different views.${mixOn() && cloud.length > 1 ? ' With Mix AI services on, your conversation goes to each of these companies.' : ''}` });
  if (typeof at === 'string') focusLine(at);
}
// The line of the open menu with this label gets the focus, scrolled into sight. Its label is the text of its first
// span, before its sub.
function focusLine(label) {
  const named = b => { const s = b.querySelector(':scope > span'); return !!s && !!s.firstChild && s.firstChild.textContent === label; };
  const line = menuEl && [...menuEl.querySelectorAll('[role^="menuitem"]')].find(named);
  if (line) { line.focus({ preventScroll: true }); line.scrollIntoView({ block: 'nearest' }); }
}
// How many rounds: a pick-one list. A choice goes back to the menu above, which shows it, on the line of the rounds.
function openRoundsMenu() {
  const r = roundsNow(), pick = n => () => { S.council.rounds = n; saveSettings(); countChanged(); openCouncilMenu('Rounds of discussion'); };
  subMenu([
    { label: '1 round', sub: 'Each agent answers once', checked: r === 1, run: pick(1) },
    { label: '2 rounds', sub: 'Agents react to each other once', checked: r === 2, run: pick(2) },
    { label: '3 rounds', sub: 'Agents react to each other twice', checked: r === 3, run: pick(3) },
  ], { pick: true }, openCouncilMenu);
}
// A service in the mix: whether it takes part, and with which model.
function openMixService(p) {
  const name = svcName(p), on = mixChosen(p), picked = pickOf(p);
  const again = () => { saveSettings(); renderModes(); openMixService(p); };
  subMenu([
    { label: `Use ${name} in the discussion`, sub: PROVIDERS[p].onDevice ? 'Free, and nothing leaves this computer' : `${name} gets the conversation when an agent is on this service`, icon: I.agents, on, run: () => { choose(p, !on); again(); } },
    { heading: `Model for ${name}` },
    { label: p === S.provider ? 'Same as the chat model' : 'Best default', checked: !picked, run: () => { setSvcModel(p, ''); again(); } },
    ...modelList(p).map(m => ({ label: m.name, sub: m.name !== m.id ? m.id : '', checked: picked === m.id, run: () => { setSvcModel(p, m.id); again(); } })),
  ], { pick: true, focus: 'first' }, openCouncilMenu);
}
// An agent: its name and role, its model (the chat model, the local model or a model of a service that is ready),
// and, with three agents or more, removing it. Without a model of its own, the agent takes the chat model, or its turn
// when Mix AI services is on: the first choice says which. at: as for openCouncilMenu.
function openAgentMenu(a, at) {
  // A choice goes to the agent as the settings hold it now, as the menu may have stayed open across a sync pull; when
  // the agent was removed meanwhile, the list of agents comes back instead.
  const pick = key => () => {
    const x = S.council.agents.find(sameAgent(a)); if (!x) { openCouncilMenu(); return; }
    x.model = key; saveSettings(); renderModes(); openAgentMenu(x);
  };
  const turn = agentModel({ ...a, model: '' }, Math.max(0, S.council.agents.findIndex(sameAgent(a))), current());
  const seat = `${modelName(turn.prov, turn.model)} · ${placeOf(turn.prov)}${free(turn.prov)}`;
  const mixed = turn.how === 'mix' && !(turn.prov === S.provider && turn.model === S.model), own = !!ownSeat(a);
  // What is checked is what the agent answers on: its own model while it can be used, else the first line.
  const line = (p, m) => ({ label: m.name, checked: own && a.model === keyOfModel(p, m.id), run: pick(keyOfModel(p, m.id)) });
  const local = !ready('local') ? [connectLocal()] : modelsFor(a, 'local').length ? modelsFor(a, 'local').map(m => line('local', m))
    : [{ label: 'No models found. Check the connection', dialog: true, run: () => openKeyFor('local') }];
  subMenu([
    { label: 'Edit name and role', icon: I.pen, dialog: true, run: () => editAgent(a) },
    { heading: 'Model' },
    { label: 'Same as the chat model', sub: mixed ? `With Mix AI services on: ${seat}` : seat, checked: !own, run: pick('') },
    { heading: 'On your computer' }, ...local,
    ...ALL.filter(p => !PROVIDERS[p].onDevice && ready(p) && modelsFor(a, p).length)
      .flatMap(p => [{ heading: svcName(p) }, ...modelsFor(a, p).map(m => line(p, m))]),
    ...(S.council.agents.length > 2 ? [{ label: 'Remove this agent', icon: I.trash, danger: true, dialog: true, run: () => removeAgent(a) }] : []),
  ], { pick: true, focus: 'first' }, openCouncilMenu);
  if (typeof at === 'string') focusLine(at);
}
// The line of the + menu that opens the menu above.
export const councilEntry = () => ({ label: 'Multi-agent', sub: 'Several agents discuss, then one answer', icon: I.agents,
  right: S.council.on ? 'On' : '', menu: true, run: openCouncilMenu });
// Multi-agent as a pill: how many agents, and whether they are spread over several AI services for the open chat.
export const councilPill = ({ chat }) => S.council.on && { text: `${S.council.agents.length} agents${mixOn() && mixServices(chat).length > 1 ? ', mixed' : ''}`,
  title: `Multi-agent: ${S.council.agents.map(a => a.name).join(', ')} discuss before the final answer${S.council.mix && S.mask.on ? '. Mixing AI services is paused while Privacy mask is on.' : ''}`,
  remove() { S.council.on = false; saveSettings(); renderModes(); countChanged(); } };
// The / command that switches Multi-agent.
export const agentsCommand = { name: 'agents', note: 'turn Multi-agent on or off', run: () => { S.council.on = !S.council.on; saveSettings(); renderModes(); countChanged(); toast(S.council.on ? 'Multi-agent on' : 'Multi-agent off'); } };

/* ---- Settings › Modes › Multi-agent ---- */
// The settings of the part, each saved through the save rule of Settings (Saved, with Undo, in the foot).
const ON = { label: 'Multi-agent discussion', get: () => !!S.council.on, set: v => { S.council.on = !!v; renderModes(); countChanged(); } };
const ROUNDS = { label: 'Rounds of discussion', get: roundsNow, set: v => { S.council.rounds = v; paintCost(); countChanged(); } };
const MIX = { label: 'Mix AI services', get: () => !!S.council.mix, set: v => { S.council.mix = !!v; renderModes(); paintSeats(); } };
const agentModelSetting = (id, name) => ({ label: `Model for ${name}`, el: { id: 'councilModel-' + id }, get: () => (byId(id) || {}).model || '',
  set: v => { const x = byId(id); if (x) x.model = v; renderModes(); } });
const useSetting = p => ({ label: `Use ${svcName(p)} in the discussion`, el: { id: 'councilUse-' + p }, get: () => mixChosen(p),
  set: v => { choose(p, !!v); renderModes(); paintSeats(); } });
const svcModelSetting = p => ({ label: `Model for ${svcName(p)}`, el: { id: 'councilSvcModel-' + p }, get: () => (S.council.svcModel || {})[p] || '',
  set: v => { setSvcModel(p, v); renderModes(); paintSeats(); } });
// The agents that take part: at most MAX_AGENTS, as the note of + › Multi-agent counts them, and says so with more.
const costText = () => `Several agents discuss, then one final answer. ${firstOnly(S.council.agents.length)}About ${Math.min(S.council.agents.length, MAX_AGENTS) * roundsNow() + 1} requests per question; agents on your computer cost nothing.`;
function paintCost() { const d = document.getElementById('councilOn-d'); if (d) d.textContent = costText(); }
// The first choice of an agent's model, none of its own: with Mix AI services on it says where the agent then answers, as
// its line in + › Multi-agent and its menu do; else that is the chat model.
function seatLabel(a, i) {
  const t = agentModel({ ...a, model: '' }, i, current());
  return t.how === 'mix' && !(t.prov === S.provider && t.model === S.model) ? `Mixed: ${modelName(t.prov, t.model)} · ${placeOf(t.prov)}`
    : 'Same as the chat model';
}
// After a change to the mix, the first choice of each agent's select says anew where the agent answers.
function paintSeats() {
  S.council.agents.forEach((a, i) => {
    const s = document.getElementById('councilModel-' + a.id); if (s && s.options[0]) s.options[0].text = seatLabel(a, i);
  });
}
// Every model an agent can have: the chat model, the models on this computer and those of each service that is ready.
// The select shows what the agent answers on: while the model chosen for it cannot be used (its service is removed or
// turned off, or no longer has it), the first choice, which the agent then follows.
function modelOptions(a, i) {
  const opts = [['', seatLabel(a, i)]];
  if (ready('local')) modelsFor(a, 'local').forEach(m => opts.push([keyOfModel('local', m.id), `${m.name} · ${ON_DEVICE}`]));
  ALL.filter(p => !PROVIDERS[p].onDevice && ready(p))
    .forEach(p => modelsFor(a, p).forEach(m => opts.push([keyOfModel(p, m.id), `${m.name} · ${svcName(p)}`])));
  return opts;
}
function agentRow(a, i) {
  const name = el('span', 'agent-name'); name.insertAdjacentHTML('beforeend', dotOf(i)); name.append(a.name);
  const model = selectEl({ id: 'councilModel-' + a.id, value: ownSeat(a) ? a.model : '', options: modelOptions(a, i), label: `Model for ${a.name}`,
    onChange: v => saveSetting(agentModelSetting(a.id, a.name), v) });
  return { key: a.id, name, detail: a.role, col: model,
    menu: [{ label: 'Edit name and role', run: () => editAgent(a, true) }, ...(S.council.agents.length > 2 ? [{ label: 'Remove this agent', danger: true, run: () => removeAgent(a, true) }] : [])] };
}
// A service of the mix, nested under its switch: whether it takes part and with which model, or the way to its key.
function serviceRow(p, mix) {
  const name = svcName(p);
  if (!ready(p)) return settingRow({ name, desc: 'Use in the discussion', sub: mix, control: { label: p === 'local' ? 'Connect' : 'Add a key to use it', run: () => openKeyFor(p) } }).row;
  const use = switchEl({ id: 'councilUse-' + p, checked: mixChosen(p), label: `Use ${name} in the discussion`, onChange: v => saveSetting(useSetting(p), v) });
  const model = selectEl({ id: 'councilSvcModel-' + p, value: pickOf(p), label: `Model for ${name}`, onChange: v => saveSetting(svcModelSetting(p), v),
    options: [['', p === S.provider ? 'Same as the chat model' : 'Best default'], ...modelList(p).map(m => [m.id, m.name])] });
  return settingRow({ name, desc: 'Use in the discussion', sub: mix, control: [use, model] }).row;
}
function fillCouncil(box) {
  box.textContent = '';
  const n = S.council.agents.length;
  box.appendChild(settingRow({ name: 'Multi-agent discussion', desc: costText(), control: switchEl({ id: 'councilOn', checked: !!S.council.on, onChange: v => saveSetting(ON, v) }) }).row);
  box.appendChild(settingRow({ name: 'Rounds of discussion', desc: '1: each agent answers once. 2: they react to each other once. 3: twice.',
    control: segEl({ id: 'councilRounds', value: roundsNow(), options: [[1, '1'], [2, '2'], [3, '3']], onChange: v => saveSetting(ROUNDS, v) }) }).row);
  const agents = settingSection({ id: 'councilAgents', title: 'Agents', count: n, action: n < MAX_AGENTS ? { label: '+ Add agent', run: () => editAgent(null, true) } : null });
  const list = settingList({ id: 'councilAgents', columns: ['Agent', 'Model'], rows: S.council.agents.map(agentRow) });
  list.querySelectorAll('.pn-row[data-key]').forEach(r => { const b = r.querySelector('.row-menu'); if (b) b.id = menuId(r.dataset.key); });
  agents.appendChild(list);
  if (!ready('local')) agents.appendChild(settingRow({ name: 'No local model', desc: 'Connect a local model to use it for agents: free, and nothing leaves this computer.', control: { label: 'Connect', run: () => openKeyFor('local') } }).row);
  box.appendChild(agents);
  const services = settingSection({ id: 'councilServices', title: 'AI services' });
  const mix = switchEl({ id: 'councilMix', checked: !!S.council.mix, onChange: v => saveSetting(MIX, v) });
  services.appendChild(settingRow({ name: 'Mix AI services', desc: 'Agents take turns on different services. Paused while Privacy mask is on.', control: mix }).row);
  for (const p of [...mixOrder().filter(x => x !== 'local'), 'local']) services.appendChild(serviceRow(p, mix));
  box.appendChild(services);
}
export const councilSettings = { box: 'setCouncil', holds: [/^council/, 'ss-councilAgents', 'ss-councilServices'], fill: fillCouncil };
