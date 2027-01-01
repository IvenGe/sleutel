// OpenAI-style chat completions, spoken by OpenAI, DeepSeek and local model servers: one list of messages,
// thinking as "reasoning" next to the text, tool calls that arrive in pieces. See index.js for what a format is.
import { answerOf } from '../../core/message.js';
import { asFilesStep, asScreenStep, commandStep, dataUrl, isFilesName, isScreenName, joinTurns, leaveOutOld, parseArgs, pictureParts, resultText, same, SHOT_LEFT_OUT, showCommand, withTurn } from './shared.js';

// Two turns of one role in a row go as one: two questions as one list of parts (a text alone becomes a part of its own,
// so that each question keeps its own part and the last one stays the last part), two replies as one text.
const partsOf = c => typeof c === 'string' ? [{ type: 'text', text: c }] : c;
const joined = (a, b) => a.role === 'assistant' ? { role: 'assistant', content: `${a.content}\n\n${b.content}` } : { role: a.role, content: [...partsOf(a.content), ...partsOf(b.content)] };
const turnsOf = (list, provider) => list.filter(m => !(m.role === 'assistant' && !m.content.some(b => (b.text || '').trim()))).map(m => {
  if (m.role === 'assistant') return { role: 'assistant', content: answerOf(m) };
  const parts = m.content.map(b =>
    b.type === 'text' ? { type: 'text', text: b.text }
    : b.type === 'image' ? { type: 'image_url', image_url: { url: dataUrl(b.source) } }
    : provider.noPdf ? { type: 'text', text: provider.noPdf(b.fileName || 'document.pdf') }
    : { type: 'file', file: { filename: b.fileName || 'document.pdf', file_data: dataUrl(b.source) } }).filter(x => x.type !== 'text' || x.text.trim());
  return { role: 'user', content: parts.length === 1 && parts[0].type === 'text' ? parts[0].text : parts };
}).filter(m => m.content.length);
const messagesOf = (list, provider) => joinTurns(turnsOf(list, provider), joined);

// Of the prompt, what was read from the cache: OpenAI says it in prompt_tokens_details, DeepSeek as its hits.
const cachedIn = u => (u && ((u.prompt_tokens_details && u.prompt_tokens_details.cached_tokens) || u.prompt_cache_hit_tokens)) || 0;

// Chat Completions takes no picture in a tool message: the pictures of a round come in one user message after its tool
// messages (shared.js pictureParts).
const asText = text => ({ type: 'text', text }), asImage = url => ({ type: 'image_url', image_url: { url } });

// Whether the arguments of a tool call, as they came, are whole JSON.
const whole = text => { try { JSON.parse(text); return true; } catch { return false; } };

// The effort that was asked (there is no "max" here), then a lower one, then none.
function variants(effort) {
  const e1 = effort === 'max' ? 'xhigh' : effort, e2 = e1 === 'xhigh' ? 'high' : '';
  const v = [{ reasoning_effort: e1 }]; if (e2) v.push({ reasoning_effort: e2 }); v.push({});
  return v.map(fields => ({ effort: fields.reasoning_effort || '', fields }));
}

function start(ctx) {
  const { reply, provider } = ctx;
  const body = { model: ctx.model, stream: true, stream_options: { include_usage: true }, messages: [...(ctx.system ? [{ role: 'system', content: ctx.system }] : []), ...ctx.mask(withTurn(messagesOf(ctx.messages, provider), ctx.turn))] };
  if (ctx.tools.length) body.tools = ctx.tools.map(t => ({ type: 'function', function: { name: t.name, description: t.description, parameters: t.parameters } }));
  let wanted = [];                                   // the tool calls of this round, as they arrive: { id, name, args, st }
  let thought = '';                                  // the thinking of this round
  let thinking = null;                               // the step that thinking is written to; text closes it, and so does the end of a round of tools
  let stop = '';                                     // why this round stopped
  let inDone = 0, outDone = 0, roundIn = 0, roundOut = 0;  // each round of tools is paid for: the rounds that were answered, and this one
  let readDone = 0, roundRead = 0;                   // of the prompt, what was read from the cache, the same way
  const shots = [];                                  // the pictures the rounds brought, oldest first, as they stand in the body
  return {
    url: ctx.base + '/chat/completions', headers: ctx.headers, variants,
    body: variant => ({ ...body, ...variant.fields }),
    read(ev) {
      if (ev.error) throw new Error(ev.error.message || 'The reply was interrupted.');
      if (ev.usage) {
        roundIn = ev.usage.prompt_tokens || 0; roundOut = ev.usage.completion_tokens || 0; roundRead = cachedIn(ev.usage);
        reply.usage(inDone + roundIn, outDone + roundOut, readDone + roundRead > 0 ? { cr: readDone + roundRead } : {});
      }
      const ch = ev.choices && ev.choices[0]; if (!ch) return;
      const d = ch.delta || {}, rc = d.reasoning_content || d.reasoning;
      if (Array.isArray(d.tool_calls)) d.tool_calls.forEach(tc => {
        const k = tc.index || 0, c = wanted[k] || (wanted[k] = { id: '', name: '', args: '', st: reply.step(commandStep()) });
        if (tc.id) c.id = tc.id;
        if (tc.function) { if (tc.function.name) c.name += tc.function.name; if (tc.function.arguments) c.args += tc.function.arguments; }
        reply.repaint();
      });
      if (typeof rc === 'string' && rc) { thought += rc; if (!thinking) thinking = reply.step({ t: 'think', text: '' }); thinking.text += rc; reply.repaint(); }
      if (d.content) { if (thinking) { thinking.done = true; thinking = null; } reply.text(d.content); }
      if (ch.finish_reason) { stop = ch.finish_reason === 'length' ? 'max_tokens' : ch.finish_reason === 'content_filter' ? 'refusal' : ch.finish_reason; reply.stop(stop); }
    },
    // A stream may end without a finish reason at a service that is known to leave it out, and after tool calls whose
    // arguments are all whole JSON. Arguments that are empty or cut off say the stream broke off inside (or right before)
    // them: that round is asked for again, not run as a command without its input.
    complete: () => !!stop || !!provider.quietEnd || (wanted.length > 0 && wanted.every(c => !c || whole(c.args))),
    calls: () => wanted.filter(Boolean).map(c => {
      const input = parseArgs(c.args);
      if (isScreenName(c.name)) asScreenStep(c.st); else if (isFilesName(c.name)) asFilesStep(c.st); else showCommand(c.st, input, ctx.unmask);
      return { id: c.id, name: c.name, input, st: c.st };
    }),
    answer(calls, results, text) {
      const said = wanted.filter(Boolean).map(c => ({ id: c.id, type: 'function', function: { name: c.name, arguments: c.args || '{}' } }));
      const parts = pictureParts(calls, results, asText, asImage);
      body.messages.push({ role: 'assistant', content: text || null, tool_calls: said, ...(provider.reasoningBack && thought ? { reasoning_content: thought } : {}) },
        ...calls.map((c, k) => ({ role: 'tool', tool_call_id: c.id, content: resultText(results[k]) })), ...(parts.length ? [{ role: 'user', content: parts }] : []));
      shots.push(...parts.filter(p => p.type === 'image_url')); leaveOutOld(shots, asText(SHOT_LEFT_OUT));
      wanted = []; thought = ''; stop = ''; inDone += roundIn; outDone += roundOut; readDone += roundRead; roundIn = roundOut = roundRead = 0;
      if (thinking) { thinking.done = true; thinking = null; }      // the next round thinks in a step of its own
    },
    paused: () => false,
    resume() {},
    rewind() { wanted = []; thought = ''; thinking = null; stop = ''; roundIn = roundOut = roundRead = 0; },
  };
}

function ask(q) {
  const asked = q.text != null ? [{ role: 'user', content: q.text }] : (q.mask || same)(messagesOf(q.messages, q.provider));
  return {
    url: q.base + '/chat/completions', headers: q.headers,
    // A quick call has always gone out without "stream": false, and with what the provider says makes it quick.
    body: { model: q.model, ...(q.quick ? {} : { stream: false }), ...(q.temperature != null ? { temperature: q.temperature } : {}),
      ...(q.limit ? { max_tokens: q.limit } : {}), messages: [{ role: 'system', content: q.system }, ...asked], ...(q.quick ? q.provider.quick : {}) },
    // What the answer says, and stop only when it did not end whole, in the words of a stream (start): length is the length limit,
    // content_filter a refusal, and so is insufficient_system_resource (DeepSeek ran out of room and ended it before it was done).
    read(j) {
      const u = j.usage || {}, first = j.choices && j.choices[0], cr = cachedIn(u), why = first && first.finish_reason;
      return { text: (first && first.message && first.message.content) || '', usage: { in: u.prompt_tokens || 0, out: u.completion_tokens || 0, ...(cr > 0 ? { cr } : {}) },
        ...(why === 'length' ? { stop: 'max_tokens' } : why === 'content_filter' || why === 'insufficient_system_resource' ? { stop: 'refusal' } : {}) };
    },
  };
}

// Its name is "chat": under that name the page remembers which form of a request a model accepted.
// noteApart: false, the note for this message goes in the instructions (index.js); given as ctx.turn, it goes with the question.
export const completions = { id: 'chat', start, ask, noteApart: false };
