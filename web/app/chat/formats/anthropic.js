// Anthropic's Messages API. A reply is a list of content blocks: text, thinking with a signature, tool calls and
// their results. Web search and connectors run at Anthropic, and a long turn can pause and be taken up again.
// See index.js for what a format is.
import { failed, joinTurns, picturesOf, pretty, same, showCommand, stepFor, textOf, TOOLSET_LATER, withTurn } from './shared.js';

// Two turns of one role in a row go as one, with the blocks of both in their order.
const messagesOf = list => joinTurns(list.filter(m => !(m.role === 'assistant' && !m.content.some(b => (b.text || '').trim())))
  .map(m => ({ role: m.role, content: m.content.map(b => b.type === 'text' ? { type: 'text', text: b.text } : { type: b.type, source: b.source }).filter(b => b.type !== 'text' || b.text.trim()) }))
  .filter(m => m.content.length), (a, b) => ({ role: a.role, content: [...a.content, ...b.content] }));

// Prompt caching. Anthropic reads the beginning of a request from its cache when an earlier request marked it
// (cache_control) and wrote it there; an entry lives five minutes from its last use. Input read from the cache costs a
// tenth, input written to it a quarter more (core/prices.js). A request marks two places, of the four it may:
//   - the end of the instructions, always: the tools and the instructions, which stay the same from turn to turn (the
//     note for this message goes with the question for that, ctx.turn), are read back from the second request on;
//   - the end of the newest user message (the person's last block, or the last result of a tool round; never the note
//     for this message, which the next turn does not send again): within a reply that runs more rounds, and when the
//     chat's previous request is less than CACHE_LIFE ago (ctx.since), where the next request is likely to come in time
//     to read it. A chat whose turns come further apart would pay for writing it and never read it back.
// A turn that paused is handed back as the model's turn: the mark goes on the user message before it. The marks are
// put on copies, so that what was asked stays as it was. A beginning shorter than the model's least is not cached and
// costs nothing more; the marks go all the same.
export const CACHE_LIFE = 5 * 60 * 1000;
const EPHEMERAL = { type: 'ephemeral' };
const markable = b => !!b && !(b.type === 'text' && !b.text) && !/thinking|tool_use/.test(b.type || '');
function marked(messages, noteAt) {
  const at = messages.map(m => m.role).lastIndexOf('user'); if (at < 0) return messages;
  const content = messages[at].content;
  let k = content.length - (at === noteAt ? 2 : 1);
  while (k >= 0 && !markable(content[k])) k--;
  if (k < 0) return messages;
  const copy = content.slice(); copy[k] = { ...content[k], cache_control: EPHEMERAL };
  return messages.map((m, i) => i === at ? { ...m, content: copy } : m);
}

// The result of one call as a tool_result block. A text goes as it always has. A result with pictures carries them as
// image blocks before its text; one that failed says is_error. A call of a member of Claude's computer toolset echoes
// the toolset's name on its result: the newest claude-api reference says "return one tool_result per call ..., each
// echoing "toolset_name": "computer"" (shared/tool-use-concepts.md:425) and "a result that omits it is rejected"
// (shared/model-migration.md:1999).
function resultOf(c, r) {
  const head = { type: 'tool_result', tool_use_id: c.id, ...(c.toolset ? { toolset_name: c.toolset } : {}) };
  if (!r || typeof r !== 'object') return { ...head, content: r };
  const pics = picturesOf(r), text = textOf(r);
  return { ...head, ...(failed(r) ? { is_error: true } : {}), content: pics.length
    ? [...pics.map(i => ({ type: 'image', source: { type: 'base64', media_type: i.type, data: i.data } })), ...(text ? [{ type: 'text', text }] : [])] : text };
}
// The calls of a turn of the computer toolset run in order, and the API wants every call after the first that failed
// answered as not run, with is_error and the exact text (TOOLSET_LATER), whatever the page made of it.
function resultsOf(calls, results) {
  let broke = false;
  return calls.map((c, k) => {
    if (c.toolset && broke) return { type: 'tool_result', tool_use_id: c.id, toolset_name: c.toolset, is_error: true, content: TOOLSET_LATER };
    if (c.toolset && failed(results[k])) broke = true;
    return resultOf(c, results[k]);
  });
}

// Adaptive thinking at the effort that was asked, then at a lower one, then the effort without thinking, then neither.
// The room for the answer grows with the effort, because thinking is paid from the same tokens.
function variants(effort, maxTokens) {
  const down = { xhigh: 'high', max: 'high' }[effort];
  const base = Math.max(256, +maxTokens || 8192), room = { low: 2000, medium: 6000, high: 16000, xhigh: 32000, max: 48000 }[effort] || 6000;
  const think = { type: 'adaptive', display: 'summarized' }, v = [{ thinking: think, output_config: { effort }, max_tokens: Math.min(64000, base + room) }];
  if (down) v.push({ thinking: think, output_config: { effort: down }, max_tokens: Math.min(64000, base + 16000) });
  v.push({ output_config: { effort: down || effort }, max_tokens: base }, { max_tokens: base });
  return v.map(fields => ({ effort: (fields.output_config && fields.output_config.effort) || '', fields }));
}

// Clearing old tool results at Anthropic (design device-control 4.3, for a reply that offers the screen of a paired
// device: ctx.clear is the setting, paired/actions.js clearingFor) is a beta of its own: the newest claude-api reference
// still has it as beta context-management-2025-06-27 with a clear_tool_uses_20250919 edit in context_management.edits
// (shared/tool-use-concepts.md:447-451; its trigger, keep and clear_at_least as csharp/claude-api/README.md:33 and
// go/claude-api/README.md:208-216 write them). The header goes with the one of connectors when there are both.
const CLEARING_BETA = 'context-management-2025-06-27', CONNECTORS_BETA = 'mcp-client-2025-11-20';

function start(ctx) {
  const { reply } = ctx;
  const tools = [];
  if (ctx.searches) tools.push({ type: 'web_search_20250305', name: 'web_search', max_uses: ctx.searches });
  ctx.connectors.forEach(c => tools.push({ type: 'mcp_toolset', mcp_server_name: c.name }));
  // A tool the page runs is named and described; one of Anthropic's own types goes as it is: Claude's computer toolset is
  // one entry with a type and no name (claude-api shared/tool-use-concepts.md:425; paired/actions.js TOOLSET).
  ctx.tools.forEach(t => tools.push(t.type ? t : { name: t.name, description: t.description, input_schema: t.parameters }));
  const common = { model: ctx.model, stream: true, ...(ctx.system ? { system: [{ type: 'text', text: ctx.system, cache_control: EPHEMERAL }] } : {}), ...(tools.length ? { tools } : {}),
    ...(ctx.clear ? { context_management: ctx.clear } : {}) };
  const betas = [ctx.connectors.length ? CONNECTORS_BETA : '', ctx.clear ? CLEARING_BETA : ''].filter(Boolean);
  if (ctx.connectors.length) common.mcp_servers = ctx.connectors.map(c => ({ type: 'url', url: c.url, name: c.name, ...(c.token ? { authorization_token: c.token } : {}) }));
  // The note for this message goes at the end of the newest question (shared.js withTurn), through the mask with it.
  const talk = messagesOf(ctx.messages), asked = ctx.mask(withTurn(talk, ctx.turn));
  const noteAt = ctx.turn ? talk.map(m => m.role).lastIndexOf('user') : -1;     // the question that carries it
  const warm = ctx.since < CACHE_LIFE;               // the chat asked something a moment ago: its next request may read this one
  const byId = {};                                   // the id of a tool call -> its step
  let earlier = [];                                  // the rounds with tools that are done: what the model said, and the results it got
  let carry = [];                                    // the blocks of a turn that paused, to hand back
  let blocks = [];                                   // the content blocks of this round
  let stop = '';                                     // why this round stopped
  let tokensIn = 0, tokensOut = 0, outDone = 0, roundOut = 0;   // input tokens add up over the rounds; output tokens are counted per round
  let readIn = 0, wroteIn = 0;                       // of the input, what was read from the cache and what was written to it
  const kinds = () => ({ ...(readIn > 0 ? { cr: readIn } : {}), ...(wroteIn > 0 ? { cw: wroteIn } : {}) });
  // What the model wrote in this round, as it has to be handed back: without our own notes, and without empty text.
  const kept = () => blocks.filter(Boolean).map(({ _step, _json, ...b }) => b).filter(b => b.type !== 'text' || b.text);
  const next = () => { outDone += roundOut; roundOut = 0; blocks = []; stop = ''; };
  return {
    url: ctx.base + '/messages',
    headers: betas.length ? { ...ctx.headers, 'anthropic-beta': betas.join(',') } : ctx.headers,
    variants: effort => variants(effort, ctx.maxTokens),
    body: variant => {
      const messages = [...asked, ...earlier, ...(carry.length ? [{ role: 'assistant', content: carry }] : [])];
      return { ...common, ...variant.fields, messages: warm || earlier.length || carry.length ? marked(messages, noteAt) : messages };
    },
    read(ev) {
      if (ev.type === 'message_start') {
        const u = ev.message?.usage || {}; readIn += u.cache_read_input_tokens || 0; wroteIn += u.cache_creation_input_tokens || 0;
        tokensIn += (u.input_tokens || 0) + (u.cache_read_input_tokens || 0) + (u.cache_creation_input_tokens || 0); roundOut = 0; reply.usage(tokensIn, tokensOut, kinds());
      }
      else if (ev.type === 'content_block_start') {
        const b = JSON.parse(JSON.stringify(ev.content_block || {})); blocks[ev.index] = b; b._json = '';
        if (b.type === 'thinking') b._step = reply.step({ t: 'think', text: b.thinking || '' });
        else if (b.type === 'server_tool_use') b._step = byId[b.id] = reply.step(b.name === 'web_search' ? { t: 'search', query: '', results: [] } : { t: 'tool', server: '', name: b.name, input: '' });
        else if (b.type === 'mcp_tool_use') b._step = byId[b.id] = reply.step({ t: 'tool', server: b.server_name || '', name: b.name, input: '' });
        else if (b.type === 'tool_use') b._step = byId[b.id] = reply.step(stepFor(b.name, b.toolset_name));
        else if (b.type === 'web_search_tool_result') { const st = byId[b.tool_use_id]; if (st) { if (Array.isArray(b.content)) st.results = b.content.filter(r => r.type === 'web_search_result').map(r => ({ title: r.title || r.url, url: r.url })); else st.error = (b.content && b.content.error_code) || 'error'; st.done = true; } reply.repaint(); }
        else if (b.type === 'mcp_tool_result') { const st = byId[b.tool_use_id]; if (st) { st.output = (Array.isArray(b.content) ? b.content.map(c => c.text || '').join('\n') : String(b.content || '')).slice(0, 4000); st.error = b.is_error ? 'error' : ''; st.done = true; } reply.repaint(); }
        else if (b.type === 'text' && b.text) reply.text(b.text);
      }
      else if (ev.type === 'content_block_delta') {
        const d = ev.delta || {}, b = blocks[ev.index] || {};
        if (d.type === 'text_delta') { b.text = (b.text || '') + d.text; reply.text(d.text); }
        else if (d.type === 'thinking_delta') { b.thinking = (b.thinking || '') + (d.thinking || ''); if (b._step) b._step.text += d.thinking || ''; reply.repaint(); }
        else if (d.type === 'signature_delta') b.signature = (b.signature || '') + (d.signature || '');
        else if (d.type === 'input_json_delta') b._json += d.partial_json || '';
        else if (d.type === 'citations_delta') { (b.citations = b.citations || []).push(d.citation); reply.source(d.citation); }
      }
      else if (ev.type === 'content_block_stop') {
        const b = blocks[ev.index]; if (!b) return;
        if (b._json) { try { b.input = JSON.parse(b._json); } catch {} }
        if (b._step && b._step.t === 'search') b._step.query = (b.input && b.input.query) || '';
        else if (b._step && b._step.t === 'tool') b._step.input = pretty(b.input);
        else if (b._step && b._step.t === 'cmd') { if (!b.input) b.input = {}; showCommand(b._step, b.input, ctx.unmask); }
        if (b._step && b._step.t === 'think') b._step.done = true;
        reply.repaint();
      }
      else if (ev.type === 'message_delta') {
        if (ev.usage?.output_tokens != null) { roundOut = ev.usage.output_tokens; tokensOut = outDone + roundOut; reply.usage(tokensIn, tokensOut, kinds()); }
        if (ev.delta?.stop_reason) { stop = ev.delta.stop_reason; reply.stop(stop); }
      }
      // A busy service halfway says so as its HTTP answer would (chat/stream.js busyOf): overloaded is 529, a rate limit 429.
      else if (ev.type === 'error') { const e = new Error(ev.error?.message || 'The reply was interrupted.'), status = { overloaded_error: 529, rate_limit_error: 429 }[ev.error?.type]; if (status) e.status = status; throw e; }
    },
    complete: () => !!stop,
    // A tool call counts only when the model stopped to have it run.
    // A call of a member of the computer toolset says which toolset it is of (its block's toolset_name).
    calls: () => stop !== 'tool_use' ? [] : blocks.filter(b => b && b.type === 'tool_use')
      .map(b => ({ id: b.id, name: b.name, input: b.input || {}, st: b._step, ...(b.toolset_name ? { toolset: b.toolset_name } : {}) })),
    answer(calls, results) {
      earlier.push({ role: 'assistant', content: carry.concat(kept()) }, { role: 'user', content: resultsOf(calls, results) });
      carry = []; next();
    },
    paused: () => stop === 'pause_turn',
    resume() { carry = carry.concat(kept()); next(); },
    rewind() { roundOut = 0; blocks = []; stop = ''; },
  };
}

function ask(q) {
  const asked = q.text != null ? [{ role: 'user', content: q.text }] : (q.mask || same)(messagesOf(q.messages));
  return {
    url: q.base + '/messages', headers: q.headers,
    body: { model: q.model, max_tokens: q.limit || q.room, system: q.system, messages: asked },
    // What the answer says, and stop only when it did not end whole: cut off at the length limit (or at the context
    // window of the model, which cuts it off the same way), or refused.
    read(j) {
      const u = j.usage || {}, cr = u.cache_read_input_tokens || 0, cw = u.cache_creation_input_tokens || 0, why = j.stop_reason;
      return { text: (j.content || []).filter(b => b.type === 'text').map(b => b.text || '').join(''),
        usage: { in: (u.input_tokens || 0) + cr + cw, out: u.output_tokens || 0, ...(cr > 0 ? { cr } : {}), ...(cw > 0 ? { cw } : {}) },
        ...(why === 'max_tokens' || why === 'model_context_window_exceeded' ? { stop: 'max_tokens' } : why === 'refusal' ? { stop: 'refusal' } : {}) };
    },
  };
}

// noteApart: the note for this message goes with the question, so that the instructions stay the same (index.js).
export const anthropic = { id: 'anthropic', start, ask, noteApart: true };
