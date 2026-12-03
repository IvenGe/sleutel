// A request to an AI service: its headers, and what an error from the service means in plain words.
import { PROVIDERS } from '../core/providers.js';
import { S } from '../core/settings.js';

export const headers = (p, key) => p === 'anthropic'
  ? { 'content-type': 'application/json', 'x-api-key': key, 'anthropic-version': '2023-06-01', 'anthropic-dangerous-direct-browser-access': 'true' }
  : key ? { 'content-type': 'application/json', 'authorization': 'Bearer ' + key } : { 'content-type': 'application/json' };
export async function apiError(res, p) {
  let detail = '';
  try { const j = await res.json(); detail = j?.error?.message || j?.message || ''; } catch {}
  const e = new Error(detail || `Request failed (${res.status})`); e.status = res.status; e.provider = p; return e;
}
export function explain(e, p) {
  p = p || e.provider;
  const P = PROVIDERS[p] || PROVIDERS.anthropic, detail = e.message ? ' ' + e.message : '';
  if (e.dropped != null) return `The connection to ${P.name} dropped while the reply was being written (after ${e.dropped} s), also after trying again twice. This mostly happens with very long thinking at Max effort or on an unstable connection. Choose Retry, or pick a lower effort under the message box.`;
  if (p === 'local') {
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
