// The request formats: the three ways a model service wants to be spoken to, and which one a provider speaks.
// All three have the same members, so whoever sends a message never asks which one it has in hand. A new format is
// a new module with these members and a line in FORMATS. Nothing in this folder touches the screen, what is stored
// or the settings: everything a format needs is handed to it, so Node can load and test it.
//
// A format:
//   id                   'anthropic', 'responses' or 'chat': the name under which the page remembers what worked
//   start(ctx) -> wire   one reply: the requests of all its rounds, and what comes back
//   ask(q) -> call       one question with one whole answer (the name of a chat, a router, an agent)
//
// ctx, what a reply is made from:
//   provider             the description of the service (core/providers.js), for its quirks
//   base, headers        its address, and the headers with the key
//   model                the model that answers
//   messages             the conversation as the page keeps it: [{ role, content: [blocks] }], already shortened
//   mask(part)           replaces private values in a part of a request
//   system               the instructions; '' for none
//   searches             how many web searches the reply may do; 0 for no web search
//   connectors           [{ name, url, token }]: tool servers the service calls itself
//   tools                [{ name, description, parameters }]: tools the page runs
//   maxTokens            the room for an answer, for a service that wants to be told
//   reply                where the wire reports what it reads:
//     text(t)              more text of the answer
//     step(st) -> st       a new step: { t: 'think', text } | { t: 'search', query, results } | { t: 'tool', server, name, input };
//                          the wire fills it in further as the stream goes on
//     call(name) -> st     the model begins to call a tool the page runs (name: of the tool, when the stream has told it
//                          yet): the step that shows it (the page makes it; the wire hands it back with the call)
//     show(st, input, name)   the input of that call is known (it may be told again, unchanged)
//     repaint()            a step changed
//     source(c)            a page the answer cites: { url, title }
//     usage(in, out)       the tokens of the reply so far
//     stop(reason)         why the model stopped: 'end_turn', 'stop', 'max_tokens', 'refusal', 'tool_use', ...
//
// A wire:
//   url, headers         where the requests go
//   variants(effort)     the forms a request can take, from the fullest to the plainest: [{ effort, fields }];
//                        effort is what that form asks of the model ('' when it asks nothing). A model that
//                        refuses one form is asked again in the next.
//   body(variant)        the JSON body of the next request
//   read(event)          takes one event of the stream; throws when the service reports an error
//   complete()           false when the stream ended before the reply did
//   calls()              the tools the model wants run: [{ id, name, input, st }], st being the step that shows the call;
//                        asked again in the same round, it gives the same calls
//   answer(calls, results, text)   takes the result of every call (and the text of this round); the next body carries them
//   paused()             the service stopped halfway and waits to be asked again; resume() takes its work so far
//                        into the next body
//   rewind()             the stream broke off: forget this round, it is asked for again
//
// q, a question:  { provider, base, headers, model, system, and text (one user message) or messages (with mask) }, and
//   room                 the tokens the answer may take, for a service that insists on being told (the others are not told)
//   limit                a cap on the answer that every service is told
//   temperature          sent when given
//   quick                a few words, fast: what the provider knows to make such a call quick goes along
// A call:  { url, headers, body, read(json) -> { text, usage: { in, out } } }. read takes an answer in the shape of
//   this format, the text without the thinking some models write into it. An answer whose text cannot be read is
//   thrown, with the tokens it cost (error.usage: see readAnswer in shared.js).
// wholeAnswer(json, quick) reads an answer the way the page has always read the answer of an agent or the name of a
//   chat, in the shape of either format (see shared.js); the helpers that ask the local model use read.
import { anthropic } from './anthropic.js';
import { responses } from './responses.js';
import { completions } from './completions.js';

export { wholeAnswer } from './shared.js';
export const FORMATS = { anthropic, responses, chat: completions };

// The format a provider is spoken to in. A service that runs web search and connectors itself may want another
// format when a reply needs them (OpenAI: the Responses API).
export function formatFor(provider, { searches = 0, connectors = [] } = {}) {
  return FORMATS[((searches || connectors.length) && provider.serverTools) || provider.format];
}
