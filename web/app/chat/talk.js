// Talking to the service for one reply: what the service may do itself, the request in a form the model takes, the
// stream that comes back, a connection that drops, and the rounds in which the model calls the page's tools.
// The request format of the service (chat/formats) writes every request and reads every answer.
import { capEffort, PROVIDERS, toolsOk } from '../core/providers.js';
import { baseOf, keyOf, S } from '../core/settings.js';
import { saveSettings } from '../core/save.js';
import { emit } from '../core/events.js';
import { apiError, headers } from './api.js';
import { formatFor } from './formats/index.js';
import { readEvents } from './stream.js';
import { callStep, runCalls, showCall } from './tools.js';

// A step of a reply (chat/turn.js): web search and connectors, for a service that runs them itself.
export function serviceTools(turn) {
  const ok = toolsOk(turn.provider);
  turn.web = ok && (S.webSearch || S.research || turn.routeWeb);
  turn.connectors = ok ? S.connectors.filter(c => c.on && c.url) : [];
  if (!turn.routed && !ok && (S.webSearch || S.research || S.connectors.some(c => c.on))) emit('notice', 'Web search and connectors work with Claude and OpenAI models. This reply is written without them.');
}

// Where the format reports what it reads: into the reply, which is painted again soon after.
function replyTo(turn) {
  const { msg } = turn;
  const source = c => { if (c && /^https?:/i.test(c.url || '') && !msg.sources.some(x => x.url === c.url)) msg.sources.push({ url: c.url, title: c.title || c.url }); };
  return { text: t => { msg.content[0].text += t; turn.queue(); }, step: turn.step, repaint: turn.queue, source,
    call: name => turn.step(callStep(turn, name)), show: (st, input, name) => showCall(turn, st, input, name),
    usage: (tin, tout) => { msg.usage.in = tin; msg.usage.out = tout; }, stop: reason => { msg.stopReason = reason; } };
}

// Not every model knows every effort level. Try the full request first, then simpler ones, and remember what worked.
const FORM_REFUSED = /effort|think|reason|output_config|max_tokens|param|support|unknown|unrecognized|extra|invalid|summary/i;
function opener(turn, wire, format, effort) {
  const tries = wire.variants(effort), okKey = `${format.id}:${turn.model}:${effort}`;
  let vi = Math.min(S.effortOk[okKey] || 0, tries.length - 1);
  const open = async () => {
    for (;; vi++) {
      const res = await fetch(wire.url, { method: 'POST', headers: wire.headers, body: JSON.stringify(wire.body(tries[vi])), signal: turn.signal });
      if (res.ok) return res;
      const err = await apiError(res, turn.provider);
      if (vi >= tries.length - 1 || (res.status !== 400 && res.status !== 422) || !FORM_REFUSED.test(err.message)) throw err;
    }
  };
  const worked = () => { if (S.effortOk[okKey] !== vi) { S.effortOk[okKey] = vi; saveSettings(); } turn.msg.effort = tries[vi].effort; };
  return { open, worked };
}

// A stream that breaks off is asked for again; a refusal or a stop is not.
const droppedOff = (e, signal) => e.name !== 'AbortError' && !e.status && !signal.aborted && (e.name === 'TypeError' || /network|fetch|terminated|load failed|connection|stream|ended/i.test(e.message || ''));

// The step that sends (chat/turn.js): the reply is written, round after round, until the model is done.
export async function talk(turn) {
  const { msg, signal } = turn, prov = turn.provider;
  const effort = turn.routed ? capEffort(S.effort, turn.level) : S.effort;      // a reply the local model writes keeps level 3, which caps nothing
  const searches = turn.web ? (S.research ? 20 : turn.lean ? 3 : 5) : 0, connectors = turn.connectors.map(c => ({ name: c.name, url: c.url, token: c.token }));
  const format = formatFor(PROVIDERS[prov], { searches, connectors });
  const wire = format.start({ provider: PROVIDERS[prov], base: baseOf(prov), headers: headers(prov, keyOf(prov)), model: turn.model, messages: turn.sendChat.messages,
    mask: turn.hideRequest, system: turn.system, searches, connectors, tools: turn.tools, maxTokens: S.maxTokens, reply: replyTo(turn) });
  const { open, worked } = opener(turn, wire, format, effort);
  msg.usage = { in: 0, out: 0 };
  let drops = 0, toolRounds = 0;
  for (let round = 0; ; round++) {
    const textBefore = msg.content[0].text, stepsBefore = msg.steps.length, t0 = Date.now();
    try {
      const res = await open();
      if (round === 0) worked();
      await readEvents(res.body, ev => wire.read(ev));
      if (!wire.complete() && !signal.aborted) throw Object.assign(new Error('The stream ended before the reply was finished.'), { name: 'TypeError' });
    } catch (e) {
      if (!droppedOff(e, signal)) throw e;
      const secs = Math.round((Date.now() - t0) / 1000);
      if (drops >= 2) { e.dropped = secs; throw e; }
      drops++; msg.content[0].text = textBefore; msg.steps.length = stepsBefore; delete msg.stopReason; wire.rewind();
      turn.step({ t: 'route', label: 'The connection dropped, trying again', reason: `after ${secs} s, attempt ${drops + 1} of 3`, done: true });
      await new Promise(r => setTimeout(r, 1500 * drops));
      round--; continue;
    }
    // The model may ask for the tools it was offered: run them, hand the results over and let it go on.
    const calls = turn.tools.length ? wire.calls() : [];
    if (calls.length) {
      const { results, stop } = await runCalls(turn, calls, ++toolRounds);
      wire.answer(calls, results, msg.content[0].text.slice(textBefore.length));
      delete msg.stopReason;
      if (msg.content[0].text && !/\n\n$/.test(msg.content[0].text)) msg.content[0].text += '\n\n';
      if (stop) break;
      continue;
    }
    // A long search turn can pause; hand the work so far back and let the model continue.
    if (wire.paused() && round < 6) { wire.resume(); delete msg.stopReason; continue; }
    break;
  }
}
