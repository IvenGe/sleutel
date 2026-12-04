// A request to an AI service: its headers, one question with one whole answer, and what an error from the
// service means in plain words.
import { PROVIDERS } from '../core/providers.js';
import { baseOf, keyOf, S } from '../core/settings.js';
import { formatFor, wholeAnswer } from './formats/index.js';

export const headers = (p, key) => PROVIDERS[p].headers(key);
// One question to a model of provider p, one whole answer: { text, usage: { in, out } }, the text without the
// thinking some models write into it. question: what the format writes the question from (see chat/formats/index.js:
// model, system, text or messages with mask, room, limit, temperature, quick), and
//   strict   the answer counts only in the shape of the format it was asked in (the helpers that ask the local model
//            have always read it so); without it, the answer is read as the page has always read one (wholeAnswer)
//   quiet    an answer that is an error is thrown at once, with its status only, without reading it (for a caller
//            that only needs to know that it failed)
//   signal   to give up
// An answer that is an error is thrown, as apiError makes it. An answer whose text cannot be read is thrown too, with
// the tokens it cost (error.usage).
export async function ask(p, { strict, quiet, signal, ...question }) {
  const provider = PROVIDERS[p], call = formatFor(provider).ask({ ...question, provider, base: baseOf(p), headers: headers(p, keyOf(p)) });
  const res = await fetch(call.url, { method: 'POST', headers: call.headers, body: JSON.stringify(call.body), signal });
  if (!res.ok) throw quiet ? Object.assign(new Error(`Request failed (${res.status})`), { status: res.status, provider: p }) : await apiError(res, p);
  const answer = await res.json();
  return strict ? call.read(answer) : wholeAnswer(answer, question.quick);
}
export async function apiError(res, p) {
  let detail = '';
  try { const j = await res.json(); detail = j?.error?.message || j?.message || ''; } catch {}
  const e = new Error(detail || `Request failed (${res.status})`); e.status = res.status; e.provider = p; return e;
}
export function explain(e, p) {
  p = p || e.provider;
  const P = PROVIDERS[p] || PROVIDERS.anthropic, detail = e.message ? ' ' + e.message : '';
  if (e.dropped != null) return `The connection to ${P.name} dropped while the reply was being written (after ${e.dropped} s), also after trying again twice. This mostly happens with very long thinking at Max effort or on an unstable connection. Choose Retry, or pick a lower effort under the message box.`;
  if (P.onDevice) {
    if (e.name === 'TypeError') return `Could not connect to your local model at ${S.localUrl || 'the address in Settings'}. Check that the server is running and that it lets this page connect: start Ollama with OLLAMA_ORIGINS=* or turn on “Enable CORS” in LM Studio's server settings.`;
    if (e.status === 404) return 'Your local server does not know this model or address.' + detail;
    return e.message || 'Your local model returned an error.';
  }
  if (e.status === 401) return `The ${P.name} key was rejected. Check the key in Settings.`;
  if (e.status === 402) return `Your ${P.name} account has no credit left. Add credit at ${P.name}, then choose Retry.`;
  if (e.status === 403) return 'This key is not allowed to do that.' + detail;
  if (e.status === 404) return 'This model is not available for your key. Pick another model below the message box.';
  if (e.status === 413) return 'The message is too large. Remove an attachment or start a new chat.';
  if (e.status === 429) return 'Rate or spending limit reached.' + detail;
  if (e.status === 529 || e.status === 503) return `${P.name}'s servers are busy right now. Wait a moment, then choose Retry.`;
  if (e.status >= 500) return `${P.name}'s API had a problem. Choose Retry to send the message again.`;
  if (e.name === 'TypeError') return `Could not reach ${P.host}. Check your internet connection, then choose Retry. If the connection is fine, ${P.name} may be refusing requests that come straight from a browser page.`;
  return e.message || 'Something went wrong. Choose Retry to send the message again.';
}
