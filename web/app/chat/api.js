// A request to an AI service: its headers, one question with one whole answer (or streamed as it is written), and
// what an error from the service means in plain words.
import { PROVIDERS } from '../core/providers.js';
import { baseOf, keyOf, ready, S } from '../core/settings.js';
import { claude } from '../core/claude-route.js';
import { splitThink } from '../core/message.js';
import { formatFor } from './formats/index.js';
import { PATIENCE, readEvents, silence } from './stream.js';
import { SIGNED_OUT_ELSEWHERE } from '../core/server.js';

// The headers of a call to p with key. A call to Claude through this site also carries what that road asks for.
export const headers = (p, key) => p === 'anthropic' ? { ...PROVIDERS[p].headers(key), ...(claude.road(key) || { headers: {} }).headers } : PROVIDERS[p].headers(key);
// What a request of a reply on the site's road to Claude adds to its options (chat/send.js, ask, askStream): it is not
// sent on to another address. Once the sign-in to this site ran out, its sign-in page (Cloudflare Access) answers with a
// redirect, which fetch would follow to a page it cannot read and take for a connection that dropped; unfollowed, it
// comes back as it is (opaqueredirect), as for the road finder and the page's own calls (core/claude-route.js askRoad,
// core/server.js), and apiError reads it as a sign-in that ran out. A request to a service at its own address goes as
// before. Nothing of it is part of what the request sends.
export const onRoad = p => p === 'anthropic' && (claude.road(S.keys.anthropic) || {}).site ? { redirect: 'manual' } : {};
// A call to Claude without a key of one's own waits until this page knows whether the site offers Claude
// (core/claude-route.js); when it does not, the call ends here with what the person can do. A call to a service that
// was turned off or removed while the question waited (an agent's next round, the final answer after a discussion)
// ends here too: its address is gone, which for the local model means this site, and its key was meant for it alone.
export async function settle(p) {
  if (p === 'anthropic' && !S.keys.anthropic) await claude.find();
  if (ready(p)) return;
  if (p === 'anthropic') {
    throw new Error('Claude needs an Anthropic key on this site. Add one in Settings, or pick a model of another service below the message box.');
  }
  const P = PROVIDERS[p];
  throw Object.assign(new Error(`${!P ? 'This AI service' : P.onDevice ? 'Your local model' : P.name} is no longer set up in Settings.`), { provider: p });
}
// One question to a model of provider p, one whole answer: { text, usage: { in, out } }, the text without the
// thinking some models write into it, and stop when the answer did not end whole: 'max_tokens' (cut off at the length
// limit) or 'refusal' (the service ended it). q: see chat/formats/index.js (model, system, text or messages, room,
// limit, temperature, quick), and signal to give up. An answer that is an error is thrown, as apiError makes it.
export async function ask(p, q) {
  await settle(p);
  const provider = PROVIDERS[p], call = formatFor(provider).ask({ ...q, provider, base: baseOf(p), headers: headers(p, keyOf(p)) });
  const res = await fetch(call.url, { method: 'POST', headers: call.headers, body: JSON.stringify(call.body), signal: q.signal, ...onRoad(p) });
  if (!res.ok) throw await apiError(res, p);
  const got = call.read(await res.json());
  return { text: splitThink(got.text).text, usage: got.usage, ...(got.stop ? { stop: got.stop } : {}) };
}
// One question to a model of provider p, its answer streamed as it is written (the canvas shows a rewrite as it comes):
// onText(text) gets the whole text so far, without the thinking some models write into it, each time more came. q as for
// ask: model, system, messages, mask, room and signal. Gives { text, usage: { in, out, cr, cw }, stop }, stop being
// 'max_tokens' (cut off at the length limit), 'refusal' (the service ended it) or '' (whole). It goes on the stream of the
// format (start) in its plainest form: no thinking, no effort, no web search, no tools; and once, with no form tried
// after another and nothing asked again, as a question is. A watchdog as a reply has (chat/send.js): nothing that came for
// the silence of the format (PATIENCE.silent, from before the request goes) ends it with 'No answer for <s> s', so that a
// service gone silent never keeps the canvas busy, nor app.asking up and with it Lock when idle (ui/lock.js). A stream
// that ended before the answer did is a connection that broke off: also one of a service that leaves the finish reason
// out (provider.quietEnd), when its closing frame (data: [DONE]) did not come either. Both are a TypeError, as a lost
// connection is; Stop through q.signal stays an AbortError. Any error once the request went carries what came: e.text and
// e.usage; and e.came once the service had answered, so that a break is not taken for a service that was never reached.
export async function askStream(p, q, onText = () => {}) {
  await settle(p);
  const provider = PROVIDERS[p], format = formatFor(provider);
  let raw = '', usage = { in: 0, out: 0 }, stop = '';
  const reply = {
    text: t => { raw += t; onText(splitThink(raw).text); },
    step: st => st, repaint() {}, source() {},
    usage: (tin, tout, kinds = {}) => { usage = { in: tin, out: tout, ...kinds }; },
    stop: reason => { stop = reason; },
  };
  const wire = format.start({ provider, base: baseOf(p), headers: headers(p, keyOf(p)), model: q.model, messages: q.messages, mask: q.mask || (x => x),
    unmask: t => t, system: q.system || '', turn: '', since: Infinity, searches: 0, connectors: [], tools: [], maxTokens: q.room, reply });
  const tries = wire.variants('');
  // The request has a signal of its own, which Stop (q.signal) and the watchdog both abort.
  const own = new AbortController(), follow = () => own.abort();
  if (q.signal) { if (q.signal.aborted) own.abort(); else q.signal.addEventListener('abort', follow, { once: true }); }
  const wait = provider.onDevice ? PATIENCE.silent.local : PATIENCE.silent[format.id];
  let silent = false, came = false, closed = false;
  const dog = silence(wait, () => { silent = true; own.abort(); });
  // The body of the stream as it is, noting its closing frame (data: [DONE]) once it went by, also when the frame came in
  // pieces; only at the start of a line, as the text of an event is JSON, which holds no line break of its own.
  // chat/stream.js readEvents leaves that frame out.
  const watched = body => {
    const dec = new TextDecoder(); let tail = '\n';
    return body.pipeThrough(new TransformStream({ transform(chunk, ctl) {
      const t = tail + dec.decode(chunk, { stream: true });
      if (/\ndata:[ \t]*\[DONE\]/.test(t)) closed = true;
      tail = t.slice(-24); ctl.enqueue(chunk);
    } }));
  };
  try {
    const res = await fetch(wire.url, { method: 'POST', headers: wire.headers, body: JSON.stringify(wire.body(tries[tries.length - 1])), signal: own.signal, ...onRoad(p) });
    if (!res.ok) throw await apiError(res, p);
    came = true;
    await readEvents(provider.quietEnd ? watched(res.body) : res.body, ev => wire.read(ev), dog.poke);
    // A service that leaves the finish reason out ends whole with its closing frame; without either it broke off.
    const whole = wire.complete() && (!provider.quietEnd || !!stop || closed);
    if (!whole && !own.signal.aborted) throw Object.assign(new Error('The stream ended before the answer was finished.'), { name: 'TypeError' });
  } catch (err) {
    const stopped = !!q.signal && q.signal.aborted;
    const e = silent && !stopped ? Object.assign(new Error(`No answer for ${wait % 1000 ? +(wait / 1000).toFixed(1) : wait / 1000} s`), { name: 'TypeError' }) : err;
    throw Object.assign(e, { text: splitThink(raw).text, usage }, came ? { came } : {});
  } finally {
    dog.stop();
    if (q.signal) q.signal.removeEventListener('abort', follow);
  }
  // The reasons for an answer that did not end whole: the length limit, and the context window of the model reached,
  // which cuts it off the same way; a refusal, and a service out of room on its side (DeepSeek), which ended it before
  // it was done.
  const ends = { max_tokens: 'max_tokens', model_context_window_exceeded: 'max_tokens', refusal: 'refusal', insufficient_system_resource: 'refusal' };
  return { text: splitThink(raw).text, usage, stop: ends[stop] || '' };
}
// An error answer as an Error: its message, status and provider, its type when the service named one (error.type, a
// short word: monthly_limit_error is the site's own limit of Claude, which explain() says as the server words it), and
// retryAfter, the seconds a busy service asked to wait (chat/stream.js busyWait), when its retry-after header can be read.
// Where it came from, when the page can tell: site false for an answer from another address than this page's (a service
// called at its own address: Anthropic with a key of one's own, also one typed in Settings and checked before it is
// saved), which is never the site's key (siteKeySays); page for a 429, 502, 503 or 504 on the site's road to Claude that
// is no JSON (the page of nginx in front of the API, which restarts during an update; a page of Cloudflare's or nginx's
// rate limiting in front of the site): this site did not answer properly, or refused for a moment, and Anthropic may
// never have been asked. auth for a sign-in to this site that ran out, read as core/server.js reads it: a redirect to the
// sign-in page that came back unfollowed (onRoad), or a 401 of this page's own address on the site's road to Claude whose
// body names no type of error (the API without a sign-in, api/lib/app.js). An AI added by its address, or a service whose
// address was moved, may stand behind the same nginx as this page: its 401 is its key's, with or without a type. What
// Anthropic says to a key always names its type, so its refusal of the site's key keeps its words (siteKeySays).
export async function apiError(res, p) {
  let detail = '', type = null, param = null, code = null, notJson = false;
  const word = x => (typeof x === 'string' && x.length <= 64 ? x : null);
  try {
    const got = await res.json(), j = Array.isArray(got) ? got[0] : got;      // Google answers some errors as a list of one
    detail = j?.error?.message || j?.message || '';
    type = word(j?.error?.type);
    // What the error names (OpenAI's param and code: 'model', 'audio_too_short'), for a caller that tells them apart
    // (features/voice.js: a model that is not there, a recording too short).
    param = word(j?.error?.param); code = word(j?.error?.code);
  } catch (err) { notJson = !!err && err.name === 'SyntaxError'; }
  const e = new Error(detail || `Request failed (${res.status})`); e.status = res.status; e.provider = p;
  if (type) e.type = type;
  if (param) e.param = param;
  if (code) e.code = code;
  let here = null;
  try { if (res.url && typeof location !== 'undefined' && location.origin) here = new URL(res.url).origin === location.origin; } catch {}
  if (here === false) e.site = false;
  if (here && notJson && p === 'anthropic' && [429, 502, 503, 504].includes(res.status)) e.page = true;
  if (res.type === 'opaqueredirect' || (here && res.status === 401 && !type && !!onRoad(p).redirect)) e.auth = true;
  const wait = retryAfterOf(res); if (wait != null) e.retryAfter = wait;
  return e;
}
// The retry-after header in seconds: a number of seconds, or an HTTP date as the seconds from now (never below 0). None
// for a value that is neither, or a header the page may not read (a service on another site that does not expose it).
function retryAfterOf(res) {
  let v = null; try { v = res.headers && res.headers.get('retry-after'); } catch {}
  const t = String(v == null ? '' : v).trim();
  if (!t) return null;
  if (/^\d+(\.\d+)?$/.test(t)) return +t;
  const at = Date.parse(t);
  return /[a-z]/i.test(t) && !isNaN(at) ? Math.max(0, Math.ceil((at - Date.now()) / 1000)) : null;
}
// The site's limit of messages to Claude a minute (api/lib/claude-route.js), and its own holds of answers
// (api/lib/ledger.js: eight answers at once, or answers still running that may use up the month's limit).
export const PER_MINUTE = /^Too many requests to Claude through this site in a minute\./;
const SITE_HOLDS = /^(Too many answers from Claude at once through this site\.|Your other answers from Claude through this site are still running )/;
// Whether an error on the site's road to Claude is the server's own sentence, not a busy Anthropic, which was never asked:
// a 503 (api/lib/ledger.js: it could not read, just now, the file of limits or what was used this month), or a 429 of the
// site's own limit of messages a minute or of its holds. explain() names the site, and so does the wait before the next
// try (send.js).
export const siteSays = (e, p) => !!e && (p || e.provider) === 'anthropic' && (e.status === 503 && /^The server could not read [^.]+ just now\. Try again in a moment\.$/.test(e.message || '')
  || e.status === 429 && (PER_MINUTE.test(e.message || '') || SITE_HOLDS.test(e.message || '')));
// What Anthropic said to the key of this site, for someone without a key of their own (core/claude-route.js: a call
// without one goes by the site's road): the site's key was refused, has no credit left (402, or a 400 about the credit
// balance, which older accounts get), is over its limit at Anthropic, or is not offered the model. Only an answer of
// Anthropic itself, which names its type; what the site's road says of its own (a guard of the API, a sign-in that ran
// out, its own limits, whose sentences name the site) keeps its words, and so does an answer that came from Anthropic's
// own address (e.site false: a key typed in Settings, checked before it is saved). null for any other error.
function siteKeySays(e, p, status = e.status) {
  if (p !== 'anthropic' || !e.type || e.site === false || / this site\b/.test(e.message || '') || !(claude.road(S.keys.anthropic) || {}).site) return null;
  if (status === 401 || status === 403) return 'Anthropic refused the Claude key of this site. Tell whoever runs this site, or add an Anthropic key of your own in Settings to go on now.';
  if (status === 402 || (status === 400 && /credit balance/i.test(e.message || ''))) return 'Claude on this site has no credit left at Anthropic. Tell whoever runs this site, or add an Anthropic key of your own in Settings to go on now.';
  if (status === 429) return 'Claude on this site is over its limit at Anthropic right now. Wait a moment, then choose Retry, or add an Anthropic key of your own in Settings.';
  if (status === 404) return 'This model is not offered through this site. Pick another model below the message box.';
  return null;
}
// A 400 or 404 whose words say that the model asked for is not there (any more): not found, does not exist (DeepSeek's
// 'Model Not Exist'), not a valid model (OpenRouter's '… is not a valid model ID'), no such or unknown model, or a model
// deprecated, decommissioned, retired or no longer available. Those words have to follow the model itself: the word
// model, at most its id (bare, or in quotes or backticks), then the words ('The model `x` has been deprecated',
// 'models/gemini-pro is not found'). So a 400 about a feature, a parameter or a field of the model ('This model does
// not support image inputs.', 'This model's `functions` parameter is deprecated.', 'The model x does not support tools;
// the functions field was retired.') is never taken for one. Each part of it reads on without going back far: linear
// in the length of the message.
const MODEL_GONE = /\bmodels?\b(?:[:=]?\s*[`'"]?[\w./:@-]+[`'"]?)?\s+(?:(?:has been|was|is|is now)\s+)?(?:not found|does not exist|doesn't exist|not exists?|deprecated|decommissioned|retired|no longer available)\b|\b(?:no such|unknown) model\b|\bis not a valid model\b/i;
// The words a service gave with an error, without the 'Request failed (N)' that stands in for none; and words ended with
// a full stop when they end without one.
const saidOf = e => { const t = e && e.message ? String(e.message).trim() : ''; return /^Request failed \(\d+\)$/.test(t) ? '' : t; };
const withStop = t => (/[.!?]$/.test(t) ? t : t + '.');
// A 400 about the account rather than the message: its billing or quota, or the place it is used from (Gemini's 'User
// location is not supported for the API use.', a service not offered in the person's country or region). Changing the
// message cannot help; the account can be checked.
const ACCOUNT_400 = /\b(?:billing|hard limit|quota|location is not supported|not (?:available|supported) in your (?:country|region))\b/i;
export const modelGone = e => !!e && (e.status === 400 || e.status === 404) && MODEL_GONE.test(String(e.message || ''));
// what: what was refused, for the words of a 400 that is none of those said before it: 'message' (a question of a chat,
// a compared answer, an agent: the default) or another request that is no message of the person ('key': a key checked
// in Settings; 'picture': a picture of a reply, whose description Sleutel wrote; 'canvas': a rewrite of the canvas,
// whose request is back in its box; 'recording': a dictation), which gets the service's words and no advice about a
// message or its attachments.
export function explain(e, p, what = 'message') {
  p = p || e.provider;
  const P = PROVIDERS[p] || PROVIDERS.anthropic, detail = e.message ? ' ' + e.message : '';
  // A round that broke off is asked for again twice (chat/send.js), unless a tool that the service runs itself had been
  // used in it (toolRan): that tool may have done its work already.
  const again = e.toolRan ? `. Sleutel did not ask again, because a tool that ${P.name} runs itself had already been used in it.` : ', also after trying again twice.';
  if (e.silent != null) return `${P.name} sent nothing for ${e.silent} s${again} Choose Retry, or pick a lower effort under the message box.`;
  if (e.dropped != null) return `The connection to ${P.name} dropped while the reply was being written (after ${e.dropped} s)${again} This mostly happens with very long thinking at Max effort or on an unstable connection. Choose Retry, or pick a lower effort under the message box.`;
  if (P.onDevice) {
    if (e.name === 'TypeError') return `Could not connect to your local model at ${S.localUrl || 'the address in Settings'}. Check that the server is running and that it lets this page connect: start Ollama with OLLAMA_ORIGINS=* or turn on “Enable CORS” in LM Studio's server settings.`;
    if (e.status === 404) return 'Your local server does not know this model or address.' + detail;
    return e.message || 'Your local model returned an error.';
  }
  // A sign-in to this site that ran out (apiError): a reload signs in again, and keeps the chat, the reply and the draft
  // (ui/message-parts.js Reload opens this chat again; a private chat, which a reload ends, and the canvas say instead to
  // sign in from another tab).
  if (e.auth) return 'You are signed out of this site. Reload the page to sign in again, then choose Retry.';
  // A page of this site instead of an answer (apiError: nginx while the API restarts): the site's, not Anthropic's. A
  // page of 429 is said below, with the site's other 429s that name none of its limits.
  if (e.page && e.status !== 429) return `This site did not answer properly just now (error ${e.status}). Wait a moment, then choose Retry.`;
  // The site's monthly limit of Claude: the server's sentence says what was spent, when it starts again and what to do.
  if (e.status === 429 && e.type === 'monthly_limit_error' && e.message) return e.message;
  // The site's own limit of messages a minute, or its holds of answers, once the waits are over: the site's, not
  // Anthropic's; Retry is all there is.
  if (e.status === 429 && siteSays(e, p)) return PER_MINUTE.test(e.message) ? 'Too many messages to Claude through this site in a minute. Wait a moment, then choose Retry.'
    : e.message.replace(/ then try again\.$/, ' then choose Retry.');
  const site = siteKeySays(e, p); if (site) return site;
  // A model the service no longer offers (a 400 or 404 that says so) is said as a 404 of a model: another model is
  // needed, and Choose a model offers one (errorKindOf). On the site's road to Claude that is the site's own sentence; a
  // service whose models are a catalog the person took into the menu (OpenRouter) says so, and where to take it out.
  if (modelGone(e)) {
    if (P.catalog) return `${P.name} no longer offers this model. Pick another model below the message box; you can take it out of your menu in Settings › Models & keys.`;
    return siteKeySays(e, p, 404) || 'This model is not available for your key. Pick another model below the message box.';
  }
  if (e.status === 401 || (e.status === 400 && /api.?key/i.test(e.message || ''))) return `The ${P.name} key was rejected. Check the key in Settings.`;
  if (e.status === 402) return `Your ${P.name} account has no credit left. Add credit at ${P.name}, then choose Retry.`;
  // The service's words of a 403 end with a full stop, as they go on into what follows ('… Choose Try again …'); 'Request
  // failed (403)', which stands in for no words, is not said.
  if (e.status === 403) return 'This key is not allowed to do that.' + (saidOf(e) ? ' ' + withStop(saidOf(e)) : '');
  if (e.status === 404) return 'This model is not available for your key. Pick another model below the message box.';
  if (e.status === 413) return `The message is still too large for ${P.name}, also after leaving out and shortening what could be. Remove an attachment, or turn on the computer (+ › Computer): large files then go there.`;
  // One's own key over its limit at the service (the site's 429s, and Anthropic's to the site's key, are said above):
  // what to do, then the service's own words when it gave some, not the 'Request failed' that stands in for none. On the
  // site's road to Claude, a 429 that is none of those is the site's (a page of rate limiting in front of it, e.page, or
  // an answer of its own address): the person has no key there that could be over a limit. A key typed in Settings and
  // checked at Anthropic's own address (site false) is that key.
  if (e.status === 429) {
    const said = e.message && !/^Request failed \(\d+\)$/.test(e.message) ? ' ' + e.message : '';
    if (e.page || (onRoad(p).redirect && e.site !== false)) return `This site is refusing requests to Claude for a moment (error 429). Wait a minute, then choose Retry.${said}`;
    return `${P.name} is over a rate or spending limit of your key. Wait a minute, then choose Retry. If it keeps happening, check the limits of your ${P.name} account.${said}`;
  }
  // The site's road to Claude could not read, just now, what it needs to let a message go (what was used this month, the
  // file of limits): the server's sentence says so, with Retry under it, not a busy Anthropic (api/lib/ledger.js).
  if (siteSays(e, p)) return e.message;
  if (e.status === 529 || e.status === 503) return `${P.name}'s servers are busy right now. Wait a moment, then choose Retry.`;
  if (e.status >= 500) return `${P.name}'s API had a problem. Choose Retry to send the message again.`;
  // A request that never got an answer: a device that is offline says so. On the site's road to Claude it is this site
  // that could not be reached, which takes the page's own requests; the guess about requests straight from a browser
  // page goes for a service called at its own address.
  if (e.name === 'TypeError' && typeof navigator !== 'undefined' && navigator.onLine === false) return 'This device is offline. Choose Retry once it is back online.';
  if (e.name === 'TypeError' && p === 'anthropic' && (claude.road(S.keys.anthropic) || {}).site) return 'Could not reach this site. Check your internet connection, then choose Retry.';
  if (e.name === 'TypeError') return `Could not reach ${P.host}. Check your internet connection, then choose Retry. If the connection is fine, ${P.name} may be refusing requests that come straight from a browser page.`;
  // Any other 400 (those of a key, of a model that is gone and of the site's key are said above): the service refused the
  // message itself, a picture too large or a part it cannot read, and says so in its words; one whose words name an MCP
  // server could not reach a connector, which the person can check or turn off. Retry is all there is (errorKindOf). A
  // 400 about the account (ACCOUNT_400) says to check the account, wherever it came; a request that is no message of
  // the person (what) gets the service's words alone, with nothing about a message or an attachment.
  if (e.status === 400) {
    const said = saidOf(e), words = said ? `: ${withStop(said)}` : '.';
    // A 400 about the credit balance (older Anthropic accounts answer so where others answer 402) is no fault of the
    // message: it is said as the 402 of one's own key.
    if (/credit balance/i.test(said)) return `Your ${P.name} account has no credit left. Add credit at ${P.name}, then choose Retry.`;
    if (ACCOUNT_400.test(said)) return `${P.name} refused this for your account (error 400)${words} Check your ${P.name} account, then choose Retry.`;
    if (what !== 'message') return `${P.name} refused it (error 400)${words}`;
    if (/\bMCP server\b/i.test(said)) return `${P.name} could not reach a connector. Check its address in Settings › Tools › Connectors, or turn it off, then choose Retry. (${said})`;
    return `${P.name} refused this message (error 400)${words} Change the message or remove an attachment, then choose Retry.`;
  }
  return e.message || 'Something went wrong. Choose Retry to send the message again.';
}
// What the person can do about an error that explain() wrote, read from its text: 'key' (the key of the service),
// 'model' (another model), 'local' (the local model and its address), 'limit' (the site's key of Claude reached its
// monthly limit, or Anthropic refused it, holds it to its limit or has no credit left for it: a key of one's own),
// 'maskWait' and 'maskModel' (a message the privacy mask held, features/mask.js heldError: the wait for the local model,
// or the local model that reads), 'reload' (signed out of this site: the page loads again), or '' when Retry is all
// there is. It reads the text a reply keeps, so replies saved before get their step as well, and what is stored stays as
// it was.
export function errorKindOf(text) {
  const t = String(text || '');
  if (/^You are signed out of this site\./.test(t)) return 'reload';
  if (/^(You reached this month's spending limit for Claude on this site|Anthropic refused the Claude key of this site\.|Claude on this site (is over its limit|has no credit left) at Anthropic\b)/.test(t)) return 'limit';
  if (/^Your local model did not finish looking for names within /.test(t)) return 'maskWait';
  if (/^Your local model gave no usable answer when it looked for names/.test(t)) return 'maskModel';
  if (/^(Could not connect to your local model|Your local (model|server) )/.test(t)) return 'local';
  if (/^This model is not (available for your key|offered through this site)\.|^.+ no longer offers this model\. Pick another model |^This AI service is no longer set up/.test(t)) return 'model';
  if (/ key was rejected\. |^Claude needs an Anthropic key|^This key is not allowed|^.+ is no longer set up in Settings\.$/.test(t)) return 'key';
  return '';
}
// An error text without its advice to choose Retry, where there is no Retry: under a reply that is not the last
// (ui/message-parts.js errorNote), an agent that could not answer (features/council.js), a toast with a step of its own
// (features/voice.js, features/canvas.js). What is saved stays as it was.
export const withoutRetry = t => String(t || '').replace(/\s*(?:Wait a moment, then c|C)hoose Retry[^.]*\./g, '').replace(/,? then choose Retry/g, '').trim();
// Why a request failed, for a place with no Retry and no Reload of its own (a compared answer, an agent of + ›
// Multi-agent): a sign-in to this site that ran out is renewed in another tab, which keeps this page and a private chat,
// as the canvas says (features/canvas.js); a plain reload would end a private chat and open another one. Its words are
// those of core/server.js, which every part of the page that calls the Sleutel server uses.
export { SIGNED_OUT_ELSEWHERE };
export const signedOutWhy = (e, p) => e && e.auth ? SIGNED_OUT_ELSEWHERE : withoutRetry(explain(e, p));
