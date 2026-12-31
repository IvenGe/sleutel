// OpenAI's Responses API, which OpenAI needs for the tools it runs itself (web search, connectors): the
// conversation is a list of input items, and what comes back is a list of output items. See index.js for what a
// format is.
import { answerOf } from '../../core/message.js';
import { commandStep, dataUrl, isScreenName, joinTurns, leaveOutOld, parseArgs, pictureParts, pretty, resultText, same, SHOT_LEFT_OUT, showCommand, stepFor, withTurn } from './shared.js';

// Two turns of one role in a row go as one, with the parts of both in their order.
const inputOf = list => joinTurns(list.filter(m => !(m.role === 'assistant' && !answerOf(m).trim())).map(m => m.role === 'assistant'
  ? { role: 'assistant', content: [{ type: 'output_text', text: answerOf(m) }] }
  : { role: 'user', content: m.content.filter(b => b.type !== 'text' || b.text.trim()).map(b => b.type === 'text' ? { type: 'input_text', text: b.text }
      : b.type === 'image' ? { type: 'input_image', image_url: dataUrl(b.source) }
      : { type: 'input_file', filename: b.fileName || 'document.pdf', file_data: dataUrl(b.source) }) }).filter(m => m.content.length), (a, b) => ({ role: a.role, content: [...a.content, ...b.content] }));

// The pictures of a round come as Chat Completions sends them (shared.js pictureParts): a user item after the round's
// outputs, with input_image as inputOf gives a picture of the person's. Pictures inside function_call_output are said to
// work, but the documentation the design was checked against does not have them, so they wait for that (design 4.3).
const asText = text => ({ type: 'input_text', text }), asImage = image_url => ({ type: 'input_image', image_url });

// Of the input of a response, what was read from the cache.
const cachedIn = u => (u && u.input_tokens_details && u.input_tokens_details.cached_tokens) || 0;

// The effort that was asked with a summary of the thinking, then without the summary, then a lower effort, then none.
function variants(effort) {
  const e1 = effort === 'max' ? 'xhigh' : effort, e2 = e1 === 'xhigh' ? 'high' : '';
  const v = [{ reasoning: { effort: e1, summary: 'auto' } }, { reasoning: { effort: e1 } }]; if (e2) v.push({ reasoning: { effort: e2 } }); v.push({});
  return v.map(fields => ({ effort: (fields.reasoning && fields.reasoning.effort) || '', fields }));
}

function start(ctx) {
  const { reply } = ctx;
  const tools = [];
  if (ctx.searches) tools.push({ type: 'web_search' });
  ctx.connectors.forEach(c => tools.push({ type: 'mcp', server_label: c.name, server_url: c.url, require_approval: 'never', ...(c.token ? { authorization: c.token } : {}) }));
  ctx.tools.forEach(t => tools.push({ type: 'function', name: t.name, description: t.description, parameters: t.parameters }));
  const body = { model: ctx.model, stream: true, store: false, input: ctx.mask(withTurn(inputOf(ctx.messages), ctx.turn, 'input_text')), tools, ...(ctx.system ? { instructions: ctx.system } : {}) };
  const byId = {};                                   // the id of an output item -> its step
  let wanted = [];                                   // the function calls of this round: { call_id, name, arguments, st }
  let inDone = 0, outDone = 0, roundIn = 0, roundOut = 0;  // each round of tools is paid for: the rounds that were answered, and this one
  let readDone = 0, roundRead = 0;                   // of the input, what was read from the cache, the same way
  let ended = false;                                 // the response of this round said it is done (completed, or incomplete and why)
  const shots = [];                                  // the pictures the rounds brought, oldest first, as they stand in the input
  return {
    url: ctx.base + '/responses', headers: ctx.headers, variants,
    body: variant => ({ ...body, ...variant.fields }),
    read(ev) {
      const t = ev.type || '';
      if (t === 'response.output_text.delta' || t === 'response.refusal.delta') reply.text(ev.delta || '');
      else if (t === 'response.reasoning_summary_text.delta') { const k = `${ev.item_id}:${ev.summary_index}`; (byId[k] = byId[k] || reply.step({ t: 'think', text: '' })).text += ev.delta || ''; reply.repaint(); }
      else if (t === 'response.output_item.added' && ev.item && ev.item.type !== 'function_call') {
        if (ev.item.type === 'web_search_call') byId[ev.item.id] = reply.step({ t: 'search', query: '', results: [] });
        if (ev.item.type === 'mcp_call') byId[ev.item.id] = reply.step({ t: 'tool', server: ev.item.server_label || '', name: ev.item.name || '', input: '' });
      }
      else if (t === 'response.output_item.done' && ev.item && ev.item.type !== 'function_call') {
        const it = ev.item, st = byId[it.id]; if (!st) return;
        if (it.type === 'web_search_call') { const a = it.action || {}; st.query = a.query || (a.queries || []).join(', ') || a.url || ''; if (Array.isArray(a.sources)) st.results = a.sources.filter(x => x.url).map(x => ({ url: x.url, title: x.title || x.url })); }
        if (it.type === 'mcp_call') { st.input = pretty(it.arguments); st.output = String(it.output || '').slice(0, 4000); st.error = it.error ? 'error' : ''; }
        st.done = true; reply.repaint();
      }
      else if (t === 'response.output_item.added' && ev.item && ev.item.type === 'function_call') { byId[ev.item.id] = reply.step(stepFor(ev.item.name)); reply.repaint(); }
      else if (t === 'response.output_item.done' && ev.item && ev.item.type === 'function_call') wanted.push({ call_id: ev.item.call_id, name: ev.item.name, arguments: ev.item.arguments || '{}', st: byId[ev.item.id] });
      else if (t === 'response.output_text.annotation.added') { if (ev.annotation && ev.annotation.type === 'url_citation') reply.source(ev.annotation); }
      else if (t === 'response.completed' || t === 'response.incomplete') {
        ended = true;
        const r = ev.response || {}, u = r.usage || {}; roundIn = u.input_tokens || 0; roundOut = u.output_tokens || 0; roundRead = cachedIn(u);
        reply.usage(inDone + roundIn, outDone + roundOut, readDone + roundRead > 0 ? { cr: readDone + roundRead } : {});
        if (t === 'response.incomplete') reply.stop((r.incomplete_details && r.incomplete_details.reason) === 'max_output_tokens' ? 'max_tokens' : 'refusal');
      }
      else if (t === 'response.failed') throw new Error(ev.response?.error?.message || 'The reply failed.');
      else if (t === 'error') throw new Error(ev.message || ev.error?.message || 'The reply was interrupted.');
    },
    complete: () => ended,                           // a stream that just ends broke off: the round is asked for again
    // A call that the stream never announced has no step yet: it gets one here, with its command still to be filled in.
    calls: () => wanted.map(f => {
      const input = parseArgs(f.arguments);
      if (!f.st) f.st = reply.step(isScreenName(f.name) ? stepFor(f.name) : commandStep());
      else if (f.st.t === 'cmd') showCommand(f.st, input, ctx.unmask);
      return { id: f.call_id, name: f.name, input, st: f.st };
    }),
    answer(calls, results, text) {
      const parts = pictureParts(calls, results, asText, asImage);
      body.input.push(...(text ? [{ role: 'assistant', content: text }] : []),
        ...wanted.map(f => ({ type: 'function_call', call_id: f.call_id, name: f.name, arguments: f.arguments || '{}' })),
        ...calls.map((c, k) => ({ type: 'function_call_output', call_id: c.id, output: resultText(results[k]) })), ...(parts.length ? [{ role: 'user', content: parts }] : []));
      shots.push(...parts.filter(p => p.type === 'input_image')); leaveOutOld(shots, asText(SHOT_LEFT_OUT));
      wanted = []; inDone += roundIn; outDone += roundOut; readDone += roundRead; roundIn = roundOut = roundRead = 0; ended = false;
    },
    paused: () => false,
    resume() {},
    rewind() { wanted = []; roundIn = roundOut = roundRead = 0; ended = false; },
  };
}

function ask(q) {
  const asked = q.text != null ? [{ role: 'user', content: [{ type: 'input_text', text: q.text }] }] : (q.mask || same)(inputOf(q.messages));
  return {
    url: q.base + '/responses', headers: q.headers,
    body: { model: q.model, store: false, input: asked, instructions: q.system,
      ...(q.temperature != null ? { temperature: q.temperature } : {}), ...(q.limit ? { max_output_tokens: q.limit } : {}) },
    // What the answer says, and stop only for a response that is incomplete, by its reason, as a stream says it (start).
    read(j) {
      const u = j.usage || {}, parts = (j.output || []).filter(i => i.type === 'message').flatMap(i => i.content || []), cr = cachedIn(u);
      return { text: parts.filter(c => c.type === 'output_text').map(c => c.text || '').join(''), usage: { in: u.input_tokens || 0, out: u.output_tokens || 0, ...(cr > 0 ? { cr } : {}) },
        ...(j.status === 'incomplete' ? { stop: (j.incomplete_details && j.incomplete_details.reason) === 'max_output_tokens' ? 'max_tokens' : 'refusal' } : {}) };
    },
  };
}

// noteApart: false, the note for this message goes in the instructions (index.js); given as ctx.turn, it goes with the question.
export const responses = { id: 'responses', start, ask, noteApart: false };
