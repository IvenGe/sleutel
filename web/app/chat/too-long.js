// A refusal of a service because a request is longer than the model's context window, read from what the service gives
// in a form meant for programs, never from the words of its message, and how much smaller the request goes again then
// (chat/send.js open()). Nothing here touches the page, so Node can load and test it.

// The road of the simpler forms of a request (chat/send.js open(), formats/index.js variants): a 400 or 422 whose
// words name a parameter is asked again in the next form. Such a refusal is not taken for one of the length.
export const VARIANT = /effort|think|reason|output_config|max_tokens|param|support|unknown|unrecognized|extra|invalid|summary/i;

// The error object of an answer as the service wrote it (Google answers some errors as a list of one), or {}.
function errorOf(body) {
  const j = Array.isArray(body) ? body[0] : body, e = j && typeof j === 'object' ? j.error : null;
  return e && typeof e === 'object' && !Array.isArray(e) ? e : {};
}

// What a refused request may have been, by the kind of its request format ('anthropic', 'responses' or 'chat'), the
// status of the answer and its body as JSON:
//   'count'  Claude: a 400 invalid_request_error that the road of the simpler forms does not take. It may be a request
//            longer than the model takes: count_tokens says how long it was (Anthropic asks not to read that from the
//            words "prompt is too long" or their numbers), and the model's max_input_tokens, from the list of models,
//            how much it takes.
//   'half'   OpenAI and the services in the format of chat completions: a 400 with error.code context_length_exceeded.
//            The request goes again at half the size.
//   ''       anything else: the error stands, as before.
export function tooLongOf(kind, status, body) {
  if (status !== 400) return '';
  const e = errorOf(body);
  if (kind === 'anthropic') return e.type === 'invalid_request_error' && !VARIANT.test(typeof e.message === 'string' ? e.message : '') ? 'count' : '';
  if (kind === 'chat' || kind === 'responses') return e.code === 'context_length_exceeded' ? 'half' : '';
  return '';
}

// What count_tokens is asked with: the model, the instructions, the messages and the tools of the refused body, as they
// went (masked as they went, under the privacy mask), and the servers of the connectors that its tools name, without
// which the count does not know them. Nothing else of it goes.
export function countBody(body) {
  const out = { model: body.model, messages: body.messages };
  for (const k of ['system', 'tools', 'mcp_servers']) if (Array.isArray(body[k]) ? body[k].length : body[k]) out[k] = body[k];
  return out;
}

// The most the next request may hold, in characters as sandbox/fit.js weighs them, after size went as tokens of a
// context window of most tokens: size × most / tokens, less a tenth, as the characters of a request are no exact
// measure of its tokens. 0 when it fitted the window (the refusal was about something else) or a number is not known.
export function smallerFor(size, tokens, most) {
  const n = x => typeof x === 'number' && isFinite(x) && x > 0;
  return n(size) && n(tokens) && n(most) && tokens > most ? Math.floor(size * most * 0.9 / tokens) : 0;
}
