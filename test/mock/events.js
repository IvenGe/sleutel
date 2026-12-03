'use strict';
// The events of the three kinds of stream a model service sends, in short: for tests that write a reply out event
// by event (test/ui/replies.test.js in the page, test/unit/formats.test.js without one).
const A = {          // Anthropic Messages
  start: (usage = { input_tokens: 10, output_tokens: 1 }) => ({ type: 'message_start', message: { id: 'msg_1', type: 'message', role: 'assistant', content: [], usage } }),
  open: (index, content_block) => ({ type: 'content_block_start', index, content_block }),
  delta: (index, delta) => ({ type: 'content_block_delta', index, delta }),
  block: (index, content_block, ...deltas) => [A.open(index, content_block), ...deltas.map(d => A.delta(index, d)), { type: 'content_block_stop', index }],
  text: text => ({ type: 'text_delta', text }), think: thinking => ({ type: 'thinking_delta', thinking }), sign: signature => ({ type: 'signature_delta', signature }),
  json: partial_json => ({ type: 'input_json_delta', partial_json }),
  cite: (url, title) => ({ type: 'citations_delta', citation: { type: 'web_search_result_location', url, title, cited_text: 'x' } }),
  said: (text, stop = 'end_turn', out = 5) => [A.start(), A.block(0, { type: 'text', text: '' }, A.text(text)), A.end(stop, out)],
  end: (stop_reason, output_tokens) => [{ type: 'message_delta', delta: { stop_reason }, usage: { output_tokens } }, { type: 'message_stop' }],
};
const C = {          // chat completions
  d: (delta, finish_reason = null) => ({ id: 'chatcmpl-1', object: 'chat.completion.chunk', choices: [{ index: 0, delta, finish_reason }] }),
  usage: (prompt_tokens, completion_tokens) => ({ choices: [], usage: { prompt_tokens, completion_tokens } }),
  call: (index, id, name, args) => ({ ...(index == null ? {} : { index }), ...(id ? { id, type: 'function' } : {}), function: { ...(name == null ? {} : { name }), ...(args == null ? {} : { arguments: args }) } }),
  DONE: 'data: [DONE]\n\n',
};
const R = {          // OpenAI Responses
  text: delta => ({ type: 'response.output_text.delta', delta }),
  added: item => ({ type: 'response.output_item.added', item }), done: item => ({ type: 'response.output_item.done', item }),
  think: (item_id, summary_index, delta) => ({ type: 'response.reasoning_summary_text.delta', item_id, summary_index, delta }),
  cite: annotation => ({ type: 'response.output_text.annotation.added', annotation }),
  completed: (input_tokens, output_tokens) => ({ type: 'response.completed', response: { status: 'completed', usage: { input_tokens, output_tokens } } }),
};
module.exports = { A, C, R };
